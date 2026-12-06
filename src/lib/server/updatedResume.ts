/**
 * The updated resume (FR-36 to FR-39): create or rebuild it from the current
 * approvals, show it, save preview edits, and render the SAVED content as
 * DOCX or PDF. The uploaded original is never touched.
 */
import type { Analysis, UpdatedResume } from '@prisma/client';
import { prisma } from '../db';
import { errors } from '../errors';
import { approvalSignature, buildUpdatedResume } from '../resume/builder';
import { renderDocx } from '../resume/docx';
import { renderPdf } from '../resume/pdf';
import {
  resumeDocumentSchema,
  type ChangeItem,
  type RecSection,
  type ResumeDocument,
  type ResumeSectionKey,
  type UpdatedResumeDTO,
} from '../types';
import { latestAnalysis } from './analysisState';
import { parseList } from './dto';
import { requireCurrentAnalysis } from './stale';

export const DOWNLOADS = {
  docx: {
    fileName: 'resume-tuner-updated-resume.docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  pdf: { fileName: 'resume-tuner-updated-resume.pdf', contentType: 'application/pdf' },
} as const;
export type DownloadFormat = keyof typeof DOWNLOADS;

/** Accepted recommendations (rank order) and Completed projects. Pending, Rejected and Planned never count. */
async function approvals(analysisId: string) {
  const [recommendations, projects] = await Promise.all([
    prisma.recommendation.findMany({ where: { analysisId, status: 'ACCEPTED' }, orderBy: { rank: 'asc' } }),
    prisma.projectIdea.findMany({ where: { analysisId, status: 'COMPLETED' }, orderBy: { position: 'asc' } }),
  ]);
  return {
    acceptedRecommendations: recommendations.map((r) => ({ id: r.id, section: r.section as RecSection, wording: r.wording })),
    completedProjects: projects.map((p) => ({ id: p.id, title: p.title, completedDescription: p.completedDescription ?? p.description })),
  };
}

type Approvals = Awaited<ReturnType<typeof approvals>>;

function hasApprovals(a: Approvals): boolean {
  return a.acceptedRecommendations.length > 0 || a.completedProjects.length > 0;
}

function parseContent(value: string): ResumeDocument {
  try {
    return JSON.parse(value) as ResumeDocument;
  } catch {
    return { header: [], sections: [] };
  }
}

function toDTO(row: UpdatedResume, current: Approvals): UpdatedResumeDTO {
  return {
    id: row.id,
    content: parseContent(row.content),
    changes: parseList<ChangeItem>(row.changes),
    outOfSync: row.sourceSignature !== approvalSignature(current),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** FR-36 gate: a current analysis with at least one approval. */
async function requireApprovedAnalysis(sessionId: string): Promise<{ analysis: Analysis; current: Approvals }> {
  const analysis = await requireCurrentAnalysis(sessionId);
  const current = await approvals(analysis.id);
  if (!hasApprovals(current)) throw errors.resumeNotAvailable();
  return { analysis, current };
}

// The error lives in errors.ts; re-exported here for existing imports.
export { RESUME_OUT_OF_SYNC_ACTION, RESUME_OUT_OF_SYNC_MESSAGE } from '../errors';

/**
 * The saved row, refused when it was built from different approvals than the current ones:
 * the stored content may hold items that are no longer approved, and must never reach a file.
 */
async function requireInSyncRow(analysisId: string, current: Approvals): Promise<UpdatedResume> {
  const row = await requireResumeRow(analysisId);
  if (row.sourceSignature !== approvalSignature(current)) throw errors.resumeOutOfSync();
  return row;
}

/** Creates the updated resume, or rebuilds it (replacing preview edits) from the current approvals. */
export async function createUpdatedResume(sessionId: string): Promise<UpdatedResumeDTO> {
  const { analysis, current } = await requireApprovedAnalysis(sessionId);
  const entries = await prisma.resumeEntry.findMany({ where: { sessionId }, orderBy: { position: 'asc' } });
  const { content, changes } = buildUpdatedResume({
    resumeEntries: entries.map((e) => ({ id: e.id, section: e.section as ResumeSectionKey, text: e.text, position: e.position })),
    ...current,
  });
  const data = { content: JSON.stringify(content), changes: JSON.stringify(changes), sourceSignature: approvalSignature(current) };
  const row = await prisma.updatedResume.upsert({
    where: { analysisId: analysis.id },
    create: { sessionId, analysisId: analysis.id, ...data },
    update: data,
  });
  return toDTO(row, current);
}

/** The latest analysis's updated resume, or null. Viewing works even when Out of Date. */
export async function getUpdatedResume(sessionId: string): Promise<UpdatedResumeDTO | null> {
  const analysis = await latestAnalysis(sessionId);
  if (!analysis) return null;
  const row = await prisma.updatedResume.findUnique({ where: { analysisId: analysis.id } });
  return row ? toDTO(row, await approvals(analysis.id)) : null;
}

async function requireResumeRow(analysisId: string): Promise<UpdatedResume> {
  const row = await prisma.updatedResume.findUnique({ where: { analysisId } });
  if (!row) throw errors.noUpdatedResume();
  return row;
}

/** FR-38: saves preview edits. The content is validated by the route with updatedResumePatchSchema. */
export async function saveUpdatedResume(sessionId: string, content: ResumeDocument): Promise<UpdatedResumeDTO> {
  const { analysis, current } = await requireApprovedAnalysis(sessionId);
  await requireInSyncRow(analysis.id, current);
  const row = await prisma.updatedResume.update({
    where: { analysisId: analysis.id },
    data: { content: JSON.stringify(content) },
  });
  return toDTO(row, current);
}

/** FR-39: renders the SAVED content (preview edits included), only while it matches the current approvals. */
export async function renderUpdatedResume(sessionId: string, format: DownloadFormat): Promise<Buffer> {
  const { analysis, current } = await requireApprovedAnalysis(sessionId);
  const row = await requireInSyncRow(analysis.id, current);
  const parsed = resumeDocumentSchema.safeParse(parseContent(row.content));
  // Content built by the builder can exceed the edit limits (e.g. many header lines); render it as stored.
  const content = parsed.success ? parsed.data : parseContent(row.content);
  return format === 'docx' ? renderDocx(content) : renderPdf(content);
}
