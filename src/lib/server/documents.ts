/**
 * DocumentParser (SPEC section D): upload flow for the resume, the transcript
 * and the job posting.
 *
 * Flow: validate, extract text, redact personal information (FR-9), extract
 * entries through the AI provider with the extraction guard (the rule-based
 * parser is the fallback), then replace the previous document and its rows in
 * one transaction. Any failure before the transaction leaves everything as it
 * was (FR-2). Transcript files are never written to disk.
 */
import type { Document, Prisma } from '@prisma/client';
import { AppError, errors } from '../errors';
import { prisma } from '../db';
import type { ParsedCourse, ParsedJob, ParsedResumeEntry } from '../ai';
import { guardExtractedCourses, guardExtractedJob, guardExtractedResume } from '../analysis/factGuard';
import {
  extractText,
  gradeToStatus,
  normalizeGrade,
  parseJobPosting,
  parseResume,
  parseTranscript,
  redactPersonalInfo,
  validateUpload,
  type FileKind,
} from '../parsing';
import {
  MAX_ENTRY_CHARS,
  MAX_FILE_BYTES,
  MAX_JOB_TEXT_CHARS,
  MAX_REQUIREMENT_CHARS,
  MAX_RESUME_LIST_LINES,
  RESUME_SECTIONS,
  type CourseDTO,
  type DocumentDTO,
  type DocumentKind,
  type JobDTO,
  type ResumeEntryDTO,
} from '../types';
import { toCourseDTO, toDocumentDTO, toEntryDTO, toJobDTO } from './dto';
import { withSessionLock } from './locks';
import { getServerAiProvider } from './provider';
import { markStale } from './stale';
import { deleteFile, saveFile } from './storage';

export interface UploadedFile {
  /** Display only; never used in a path. */
  name: string;
  type: string | null;
  buffer: Buffer;
}

type Tx = Prisma.TransactionClient;

/** Multipart overhead allowance before a Content-Length is "far above" the limit. */
const CONTENT_LENGTH_SLACK = 1024 * 1024;

/* ------------------------------------------------------------------ */
/* Request helpers                                                     */
/* ------------------------------------------------------------------ */

/** Rejects a body that is clearly too large before reading it (ARCHITECTURE upload note). */
export function assertContentLength(headers: Headers, kind: DocumentKind): void {
  const length = Number(headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_FILE_BYTES + CONTENT_LENGTH_SLACK) throw errors.fileTooLarge(kind);
}

/** Reads the multipart `file` field. */
export async function readUploadedFile(request: Request, kind: DocumentKind): Promise<UploadedFile> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw errors.noFile(kind);
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw errors.noFile(kind);
  return { name: file.name || 'upload', type: file.type || null, buffer: Buffer.from(await file.arrayBuffer()) };
}

/**
 * Keeps at most 200 characters of the display name, strips control characters and
 * removes a student ID, birth date or address typed into the name (FR-9).
 */
function displayName(name: string): string {
  const plain = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return redactPersonalInfo(plain).text.trim() || 'upload';
}

/** FR-9: the transcript's own file name is never stored; it may hold the student ID in any form. */
const TRANSCRIPT_DISPLAY_NAME = 'Unofficial transcript.pdf';

/* ------------------------------------------------------------------ */
/* Extraction: provider first, guard, rule-based fallback              */
/* ------------------------------------------------------------------ */

/** Provider errors are not fatal here: the rule-based parser takes over. */
async function tryProvider<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

async function extractResumeEntries(text: string): Promise<ParsedResumeEntry[]> {
  const provider = getServerAiProvider();
  const proposed = await tryProvider(() => provider.extractResume(text));
  const guarded = proposed ? guardExtractedResume(proposed, text) : [];
  const entries = guarded.length > 0 ? guarded : parseResume(text);
  return entries
    .filter((e) => (RESUME_SECTIONS as readonly string[]).includes(e.section))
    .flatMap((e) => splitLongText(e.text.replace(/\s+/g, ' ').trim()).map((text) => ({ section: e.section, text })))
    .filter((e) => e.text.length > 0);
}

/**
 * Splits a line longer than MAX_ENTRY_CHARS into pieces that each fit, so no uploaded text is dropped (FR-3, FR-37).
 * Cuts at the last sentence end, else the last space, else hard at the limit.
 */
export function splitLongText(text: string, limit: number = MAX_ENTRY_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1);
    const sentence = window.lastIndexOf('. ');
    const space = window.lastIndexOf(' ');
    let cut: number;
    if (sentence > 0) cut = sentence + 1;
    else if (space > 0) cut = space;
    else cut = limit;
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

async function extractCourses(text: string): Promise<ParsedCourse[]> {
  const provider = getServerAiProvider();
  const proposed = await tryProvider(() => provider.extractTranscript(text));
  const guarded = proposed ? guardExtractedCourses(proposed, text) : [];
  return guarded.length > 0 ? guarded : parseTranscript(text);
}

function dedupeRequirements(job: ParsedJob): ParsedJob {
  const seen = new Set<string>();
  const requirements = job.requirements
    .map((r) => ({ ...r, text: r.text.replace(/\s+/g, ' ').trim().slice(0, MAX_REQUIREMENT_CHARS) }))
    .filter((r) => {
      const key = r.text.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return { ...job, requirements };
}

async function extractJob(text: string): Promise<ParsedJob> {
  const provider = getServerAiProvider();
  const proposed = await tryProvider(() => provider.extractJob(text));
  const guarded = proposed ? guardExtractedJob(proposed, text) : null;
  // "Nothing usable" means no requirements: then the rule-based parser decides.
  const job = guarded && guarded.requirements.length > 0 ? guarded : parseJobPosting(text);
  return dedupeRequirements(job);
}

/** Validate, extract text, redact. Throws AppError on any problem (FR-2). */
async function readDocumentText(kind: DocumentKind, file: UploadedFile): Promise<{ text: string; fileKind: FileKind; mimeType: string }> {
  const { fileKind, mimeType } = validateUpload({ docKind: kind, fileName: file.name, mimeType: file.type, buffer: file.buffer });
  const raw = await extractText(file.buffer, fileKind, kind);
  return { text: redactPersonalInfo(raw).text, fileKind, mimeType };
}

/* ------------------------------------------------------------------ */
/* Replacing a document                                                */
/* ------------------------------------------------------------------ */

interface DocumentInput {
  kind: DocumentKind;
  source: 'UPLOAD' | 'PASTE';
  originalName: string | null;
  storedName: string | null;
  mimeType: string;
  sizeBytes: number;
}

async function upsertDocument(tx: Tx, sessionId: string, input: DocumentInput): Promise<Document> {
  const data = { ...input };
  return tx.document.upsert({
    where: { sessionId_kind: { sessionId, kind: input.kind } },
    create: { sessionId, ...data },
    update: data,
  });
}

/**
 * Saves the new file (if any), runs `write` in a transaction, then deletes the
 * old file. If the transaction fails, the new file is removed and nothing changed.
 */
async function replaceDocument<T>(
  sessionId: string,
  kind: DocumentKind,
  file: { buffer: Buffer; fileKind: FileKind } | null,
  write: (tx: Tx, storedName: string | null) => Promise<T>,
): Promise<T> {
  return withSessionLock(sessionId, async () => {
    const previous = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId, kind } } });
    const storedName = file ? await saveFile(sessionId, file.buffer, file.fileKind) : null;
    let result: T;
    try {
      result = await prisma.$transaction(async (tx) => {
        const value = await write(tx, storedName);
        await markStale(sessionId, tx); // FR-41: replacing a document makes the analysis Out of Date
        return value;
      });
    } catch (error) {
      await deleteFile(sessionId, storedName).catch(() => undefined);
      throw error;
    }
    if (previous?.storedName && previous.storedName !== storedName) {
      await deleteFile(sessionId, previous.storedName).catch(() => undefined);
    }
    return result;
  });
}

/* ------------------------------------------------------------------ */
/* Public upload functions                                             */
/* ------------------------------------------------------------------ */

/** Header lines past MAX_RESUME_LIST_LINES go to Other, so the updated resume can always hold the header. */
function capHeader(entries: ParsedResumeEntry[]): ParsedResumeEntry[] {
  let headers = 0;
  return entries.map((e) => (e.section === 'HEADER' && ++headers > MAX_RESUME_LIST_LINES ? { ...e, section: 'OTHER' } : e));
}

export async function uploadResume(sessionId: string, file: UploadedFile): Promise<{ document: DocumentDTO; entries: ResumeEntryDTO[] }> {
  const { text, fileKind, mimeType } = await readDocumentText('RESUME', file);
  const parsed = await extractResumeEntries(text);
  return replaceDocument(sessionId, 'RESUME', { buffer: file.buffer, fileKind }, async (tx, storedName) => {
    const document = await upsertDocument(tx, sessionId, {
      kind: 'RESUME',
      source: 'UPLOAD',
      originalName: displayName(file.name),
      storedName,
      mimeType,
      sizeBytes: file.buffer.length,
    });
    await tx.resumeEntry.deleteMany({ where: { sessionId } });
    await tx.resumeEntry.createMany({
      data: capHeader(parsed).map((e, position) => ({ sessionId, section: e.section, text: e.text, position, origin: 'EXTRACTED' })),
    });
    const entries = await tx.resumeEntry.findMany({ where: { sessionId }, orderBy: { position: 'asc' } });
    return { document: toDocumentDTO(document), entries: entries.map(toEntryDTO) };
  });
}

function noCoursesFound(): AppError {
  return new AppError(
    'NO_COURSES_FOUND',
    422,
    "We couldn't find any courses in this transcript.",
    'Upload your unofficial transcript as a text-based PDF. Your previous transcript was kept.',
  );
}

export async function uploadTranscript(sessionId: string, file: UploadedFile): Promise<{ document: DocumentDTO; courses: CourseDTO[] }> {
  const { text, mimeType } = await readDocumentText('TRANSCRIPT', file);
  const parsed = await extractCourses(text);
  if (parsed.length === 0) throw noCoursesFound();
  // storedName stays null: the transcript holds the student ID, birth date and address, so it is not kept.
  return replaceDocument(sessionId, 'TRANSCRIPT', null, async (tx) => {
    const document = await upsertDocument(tx, sessionId, {
      kind: 'TRANSCRIPT',
      source: 'UPLOAD',
      originalName: TRANSCRIPT_DISPLAY_NAME,
      storedName: null,
      mimeType,
      sizeBytes: file.buffer.length,
    });
    await tx.course.deleteMany({ where: { sessionId } });
    await tx.course.createMany({
      data: parsed.map((c, position) => {
        const grade = normalizeGrade(c.grade);
        return {
          sessionId,
          code: c.code.trim(),
          title: c.title.trim(),
          units: c.units,
          term: c.term,
          grade,
          status: gradeToStatus(grade), // FR-6
          position,
          origin: 'EXTRACTED',
        };
      }),
    });
    const courses = await tx.course.findMany({ where: { sessionId }, orderBy: { position: 'asc' } });
    return { document: toDocumentDTO(document), courses: courses.map(toCourseDTO) };
  });
}

async function saveJob(
  sessionId: string,
  text: string,
  doc: Omit<DocumentInput, 'kind' | 'storedName'>,
  file: { buffer: Buffer; fileKind: FileKind } | null,
): Promise<{ document: DocumentDTO; job: JobDTO }> {
  const parsed = await extractJob(text);
  return replaceDocument(sessionId, 'JOB_POSTING', file, async (tx, storedName) => {
    const document = await upsertDocument(tx, sessionId, { ...doc, kind: 'JOB_POSTING', storedName });
    // Requirements go with the old posting (cascade).
    await tx.jobPosting.deleteMany({ where: { sessionId } });
    const job = await tx.jobPosting.create({
      data: { sessionId, title: parsed.title, company: parsed.company, rawText: text },
    });
    await tx.requirement.createMany({
      data: parsed.requirements.map((r, position) => ({
        sessionId,
        jobPostingId: job.id,
        text: r.text,
        priority: r.priority,
        position,
        origin: 'EXTRACTED',
      })),
    });
    const requirements = await tx.requirement.findMany({ where: { jobPostingId: job.id } });
    return { document: toDocumentDTO(document, text), job: toJobDTO(job, requirements) };
  });
}

export async function uploadJobFile(sessionId: string, file: UploadedFile): Promise<{ document: DocumentDTO; job: JobDTO }> {
  const { text, fileKind, mimeType } = await readDocumentText('JOB_POSTING', file);
  return saveJob(
    sessionId,
    text,
    { source: 'UPLOAD', originalName: displayName(file.name), mimeType, sizeBytes: file.buffer.length },
    { buffer: file.buffer, fileKind },
  );
}

/** FR-10: pasted text, up to 20,000 characters inclusive. */
export async function pasteJobText(sessionId: string, rawText: string): Promise<{ document: DocumentDTO; job: JobDTO }> {
  if (!rawText.trim()) throw errors.jobTextEmpty();
  if (rawText.length > MAX_JOB_TEXT_CHARS) throw errors.jobTextTooLong(rawText.length);
  const text = redactPersonalInfo(rawText).text;
  return saveJob(
    sessionId,
    text,
    { source: 'PASTE', originalName: null, mimeType: 'text/plain', sizeBytes: Buffer.byteLength(rawText, 'utf8') },
    null,
  );
}

/** The stored original resume file, for download. */
export async function getOriginalResume(sessionId: string): Promise<{ document: Document } | null> {
  const document = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId, kind: 'RESUME' } } });
  return document?.storedName ? { document } : null;
}
