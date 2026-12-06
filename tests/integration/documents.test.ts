/**
 * Session creation, uploads (FR-1, FR-2, FR-5, FR-10), extraction (FR-3, FR-6,
 * FR-11) and privacy filtering (FR-9).
 */
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE_TEXT, makePaddedDocx, makePaddedPdf, makePng, makeTextPdf, readFixture } from '../fixtures/helpers';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { MAX_FILE_BYTES, type CourseDTO, type DocumentDTO, type JobDTO, type ResumeEntryDTO, type WorkspaceDTO } from '@/lib/types';
import { Client, PII, byCode, dumpDatabase, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type ResumeUpload = { document: DocumentDTO; entries: ResumeEntryDTO[] };
type TranscriptUpload = { document: DocumentDTO; courses: CourseDTO[] };
type JobUpload = { document: DocumentDTO; job: JobDTO };

describe('session', () => {
  it('POST creates a session, sets an httpOnly cookie and stores only the token hash', async () => {
    const client = new Client();
    const res = await client.start();
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/rt_session=[a-f0-9]{64}/);
    expect(cookie.toLowerCase()).toContain('httponly');
    expect(cookie.toLowerCase()).toContain('samesite=lax');
    expect(res.body.readiness.canRun).toBe(false);
    expect(res.body.documents).toEqual({ resume: null, transcript: null, job: null });

    const row = await prisma.session.findUnique({ where: { id: res.body.sessionId } });
    expect(row?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.tokenHash).not.toBe(client.cookie);

    // A second POST reuses the same session.
    const again = await client.start();
    expect(again.body.sessionId).toBe(res.body.sessionId);
  });

  it('GET without a session is 401 NO_SESSION; protected routes too', async () => {
    const client = new Client();
    expectError(await client.workspace(), 401, 'NO_SESSION');
    expectError(await client.analysis(), 401, 'NO_SESSION');
    expectError(await client.uploadFixture('resume', 'resume_A.pdf'), 401, 'NO_SESSION');
  });

  it('touches lastActivityAt on authenticated requests', async () => {
    const client = new Client();
    const { body } = await client.start();
    // An hour ago, not days: the opportunistic sweep must not delete the session first.
    const past = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.session.update({ where: { id: body.sessionId }, data: { lastActivityAt: past } });
    await client.call(routes.extracted.GET, '/api/extracted');
    const row = await prisma.session.findUnique({ where: { id: body.sessionId } });
    expect(row!.lastActivityAt.getTime()).toBeGreaterThan(past.getTime());
  });
});

describe('resume upload (FR-1, FR-2, FR-3)', () => {
  it('TC-001/TC-003: accepts resume_A.pdf and resume_A.docx with separate entries per section', async () => {
    for (const name of ['resume_A.pdf', 'resume_A.docx']) {
      const client = new Client();
      await client.start();
      const res = await client.uploadFixture<ResumeUpload>('resume', name);
      expect(res.status, res.text).toBe(200);
      expect(res.body.document.originalName).toBe(name);
      const pairs = res.body.entries.map((e) => [e.section, e.text]);
      expect(pairs).toEqual([
        ['HEADER', 'Alex Chen'],
        ['EDUCATION', 'B.S. Computer Engineering'],
        ['SKILLS', 'Python'],
        ['PROJECTS', 'Weather Dashboard - Built a Python dashboard.'],
        ['EXPERIENCE', 'Test Intern - Automated reports.'],
        ['OTHER', 'IEEE Member'],
      ]);
    }
  });

  it('stores the file under a random name outside public/, and the original downloads unchanged', async () => {
    const client = new Client();
    const { body } = await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    const doc = await prisma.document.findFirst({ where: { sessionId: body.sessionId, kind: 'RESUME' } });
    expect(doc?.storedName).toMatch(/^[a-f0-9]{32}\.pdf$/);
    expect(doc?.storedName).not.toContain('resume_A');
    const dir = path.join(config.storageDir, body.sessionId);
    expect(readdirSync(dir)).toEqual([doc!.storedName]);
    expect(path.resolve(dir).startsWith(path.resolve('public'))).toBe(false);

    const original = await client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(original.status).toBe(200);
    expect(original.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(Buffer.compare(original.body, readFixture('resume_A.pdf'))).toBe(0);
  });

  it('TC-002: rejects image, empty, corrupt, scanned and oversized files and keeps the accepted resume', async () => {
    const client = new Client();
    const { body } = await client.start();
    const first = await client.uploadFixture<ResumeUpload>('resume', 'resume_A.pdf');
    const before = first.body.document;

    expectError(await client.upload('resume', 'image.png', makePng(), 'image/png'), 415, 'WRONG_FILE_TYPE');
    expectError(await client.uploadFixture('resume', 'empty.pdf'), 400, 'EMPTY_FILE');
    expectError(await client.uploadFixture('resume', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    expectError(await client.uploadFixture('resume', 'scanned.pdf'), 422, 'NO_TEXT_FOUND');
    expectError(await client.uploadFixture('resume', 'invalid.txt'), 415, 'WRONG_FILE_TYPE');
    const tooBig = await makePaddedPdf(MAX_FILE_BYTES + 1);
    expectError(await client.upload('resume', 'big.pdf', tooBig, 'application/pdf'), 413, 'FILE_TOO_LARGE');

    const ws = await client.workspace();
    expect(ws.body.documents.resume).toEqual(before);
    expect(ws.body.resumeEntries.map((e) => e.text)).toContain('Python');
    expect(readdirSync(path.join(config.storageDir, body.sessionId))).toHaveLength(1);
  });

  it('TC-002: a valid resume of exactly 10 MiB (PDF and DOCX) is accepted', async () => {
    const client = new Client();
    await client.start();
    const pdf = await client.upload<ResumeUpload>('resume', 'exact.pdf', await makePaddedPdf(MAX_FILE_BYTES));
    expect(pdf.status, pdf.text).toBe(200);
    expect(pdf.body.document.sizeBytes).toBe(MAX_FILE_BYTES);
    const docx = await client.upload<ResumeUpload>('resume', 'exact.docx', await makePaddedDocx(MAX_FILE_BYTES));
    expect(docx.status, docx.text).toBe(200);
    expectError(await client.upload('resume', 'big.docx', await makePaddedDocx(MAX_FILE_BYTES + 1)), 413, 'FILE_TOO_LARGE');
  });

  it('rejects a Content-Length far above the limit before reading the body', async () => {
    const client = new Client();
    await client.start();
    const form = new FormData();
    form.append('file', new File([new Uint8Array(10)], 'x.pdf'));
    const res = await client.call(routes.resume.POST, '/api/documents/resume', {
      method: 'POST',
      form,
      headers: { 'content-length': String(MAX_FILE_BYTES * 3) },
    });
    expectError(res, 413, 'FILE_TOO_LARGE');
  });

  it('a request without a file is NO_FILE', async () => {
    const client = new Client();
    await client.start();
    const res = await client.call(routes.resume.POST, '/api/documents/resume', { method: 'POST', form: new FormData() });
    expectError(res, 400, 'NO_FILE');
  });

  it('replacing the resume deletes the old stored file', async () => {
    const client = new Client();
    const { body } = await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.uploadFixture('resume', 'resume_A.docx');
    const files = readdirSync(path.join(config.storageDir, body.sessionId));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.docx$/);
  });
});

describe('transcript upload (FR-5, FR-6, FR-9)', () => {
  it('TC-005/TC-007: extracts every course with code, title, units, term, grade and status', async () => {
    const client = new Client();
    await client.start();
    const res = await client.uploadFixture<TranscriptUpload>('transcript', 'transcript_A.pdf');
    expect(res.status, res.text).toBe(200);
    const rows = res.body.courses.map((c) => [c.code, c.title, c.units, c.term, c.grade, c.status]);
    expect(rows).toEqual([
      ['CMPE 146', 'Embedded Systems', 3, 'Fall 2026', 'A', 'COMPLETED'],
      ['CMPE 126', 'Data Structures', 3, 'Fall 2026', null, 'IN_PROGRESS'],
      ['CMPE 140', 'Digital Logic Lab', 1, 'Spring 2026', 'B', 'COMPLETED'],
      ['MATH 30', 'Calculus', 3, 'Spring 2025', 'F', 'NOT_CREDITED'],
      ['EE 90', 'Circuits', 3, 'Spring 2025', 'W', 'NOT_CREDITED'],
      ['EE 91', 'Circuits II', 3, 'Spring 2025', 'WU', 'NOT_CREDITED'],
      ['EE 92', 'Circuits III', 3, 'Spring 2025', 'NC', 'NOT_CREDITED'],
    ]);
  });

  it('FR-9: never stores or returns a student ID typed into a file name', async () => {
    const client = new Client();
    const { body } = await client.start();
    const transcript = await client.upload<TranscriptUpload>('transcript', 'Alex_Chen_SID-A1234567_123456789_transcript.pdf', readFixture('transcript_A.pdf'));
    expect(transcript.status, transcript.text).toBe(200);
    expect(transcript.body.document.originalName).toBe('Unofficial transcript.pdf');
    const resume = await client.upload<ResumeUpload>('resume', 'Alex_Chen_123456789_resume.pdf', readFixture('resume_A.pdf'));
    expect(resume.status, resume.text).toBe(200);
    expect(resume.body.document.originalName).not.toContain('123456789');
    expect(resume.body.document.originalName).toContain('resume.pdf');
    const job = await client.upload<JobUpload>('job', '123-45-6789.txt', readFixture('job_A.txt'));
    expect(job.status, job.text).toBe(200);
    expect(job.body.document.originalName).not.toContain('6789');
    const docs = await prisma.document.findMany({ where: { sessionId: body.sessionId } });
    const stored = JSON.stringify(docs);
    for (const value of ['123456789', 'A1234567', '123-45-6789']) expect(stored).not.toContain(value);
  });

  it('reports how many characters of a pasted posting were saved', async () => {
    const client = new Client();
    await client.start();
    const text = 'Embedded Software Intern\nRequired: Python and C.';
    const res = await client.paste(text);
    expect(res.status, res.text).toBe(200);
    const pasted = res.body.document as DocumentDTO;
    expect(pasted.textLength).toBe(text.length);
    const ws = await client.workspace();
    expect(ws.body.documents.job?.textLength).toBe(text.length);
    // A file upload has no text length.
    const file = await client.uploadFixture<JobUpload>('job', 'job_A.txt');
    expect(file.body.document.textLength).toBeUndefined();
  });

  it('never writes the transcript file to disk', async () => {
    const client = new Client();
    const { body } = await client.start();
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const doc = await prisma.document.findFirst({ where: { sessionId: body.sessionId, kind: 'TRANSCRIPT' } });
    expect(doc?.storedName).toBeNull();
    expect(existsSync(path.join(config.storageDir, body.sessionId))).toBe(false);
  });

  it('TC-006: rejects DOCX, PNG, empty, corrupt and oversized files and keeps the previous transcript', async () => {
    const client = new Client();
    await client.start();
    const first = await client.uploadFixture<TranscriptUpload>('transcript', 'transcript_A.pdf');
    expectError(await client.uploadFixture('transcript', 'transcript_A.docx'), 415, 'WRONG_FILE_TYPE');
    expectError(await client.upload('transcript', 'image.png', makePng()), 415, 'WRONG_FILE_TYPE');
    expectError(await client.uploadFixture('transcript', 'empty.pdf'), 400, 'EMPTY_FILE');
    expectError(await client.uploadFixture('transcript', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    expectError(await client.uploadFixture('transcript', 'scanned.pdf'), 422, 'NO_TEXT_FOUND');
    expectError(await client.upload('transcript', 'big.pdf', await makePaddedPdf(MAX_FILE_BYTES + 1)), 413, 'FILE_TOO_LARGE');
    // A readable PDF with no course rows is refused too.
    expectError(await client.uploadFixture('transcript', 'resume_A.pdf'), 422, 'NO_COURSES_FOUND');

    const ws = await client.workspace();
    expect(ws.body.documents.transcript).toEqual(first.body.document);
    expect(ws.body.courses).toHaveLength(7);
  });

  it('TC-011: privacy filtering end to end; the three PII strings appear in no table and no response', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    await client.call(routes.extracted.GET, '/api/extracted');
    const rec = analysis.recommendations[0];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
    const docx = await client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
    const pdf = await client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');

    const stored = await dumpDatabase();
    const responses = client.bodies.join('\n');
    for (const value of PII) {
      expect(stored).not.toContain(value);
      expect(responses).not.toContain(value);
      expect(docx.body.toString('latin1')).not.toContain(value);
      expect(pdf.body.toString('latin1')).not.toContain(value);
    }
  });

  it('privacy filtering also applies to pasted job text', async () => {
    const client = new Client();
    await client.start();
    const res = await client.paste('Job title: Intern\nStudent ID: 123456789\nRequired: Python.');
    expect(res.status).toBe(200);
    expect(await dumpDatabase()).not.toContain('123456789');
  });
});

describe('job posting (FR-10, FR-11)', () => {
  it('TC-012/TC-014: paste, TXT, PDF and DOCX all give the same title, company and requirements', async () => {
    const expected = [
      ['Python', 'REQUIRED'],
      ['embedded development', 'REQUIRED'],
      ['digital logic', 'REQUIRED'],
      ['data structures', 'PREFERRED'],
      ['PCB design', 'PREFERRED'],
    ];
    const client = new Client();
    await client.start();
    const results: JobDTO[] = [];
    const pasted = await client.paste(FIXTURE_TEXT.job_A);
    expect(pasted.status, pasted.text).toBe(200);
    results.push(pasted.body.job);
    for (const name of ['job_A.txt', 'job_A.pdf', 'job_A.docx']) {
      const res = await client.uploadFixture<JobUpload>('job', name);
      expect(res.status, res.text).toBe(200);
      results.push(res.body.job);
    }
    for (const job of results) {
      expect(job.title).toBe('Embedded Software Intern');
      expect(job.company).toBe('Acme Devices');
      expect(job.requirements.map((r) => [r.text, r.priority])).toEqual(expected);
    }
    // Only the uploaded file is kept; a pasted posting stores no file.
    const ws = await client.workspace();
    expect(ws.body.documents.job?.source).toBe('UPLOAD');
  });

  it('TC-015: one-line posting with Plus, Preferred and Nice to have', async () => {
    const client = new Client();
    await client.start();
    const res = await client.paste(FIXTURE_TEXT.job_oneLine);
    expect(res.body.job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['Python', 'REQUIRED'],
      ['SQL', 'PREFERRED'],
      ['Linux', 'PREFERRED'],
      ['Git', 'PREFERRED'],
    ]);
  });

  it('TC-013: 20,000 characters accepted, 20,001 rejected, bad files rejected, earlier posting kept', async () => {
    const client = new Client();
    await client.start();
    const base = `${FIXTURE_TEXT.job_B}\n`;
    const exact = base + 'x'.repeat(20_000 - base.length);
    expect(exact.length).toBe(20_000);
    const ok = await client.paste(exact);
    expect(ok.status, ok.text).toBe(200);
    const kept = ok.body.job;

    const tooLong = await client.paste(`${exact}y`);
    const error = expectError(tooLong, 400, 'JOB_TEXT_TOO_LONG');
    expect(error.message).toContain('20,001');
    expectError(await client.paste('   '), 400, 'JOB_TEXT_EMPTY');
    expectError(await client.upload('job', 'image.png', makePng()), 415, 'WRONG_FILE_TYPE');
    expectError(await client.upload('job', 'empty.txt', Buffer.alloc(0)), 400, 'EMPTY_FILE');
    expectError(await client.uploadFixture('job', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    expectError(await client.upload('job', 'big.docx', await makePaddedDocx(MAX_FILE_BYTES + 1)), 413, 'FILE_TOO_LARGE');

    const ws = await client.workspace();
    expect(ws.body.job?.id).toBe(kept.id);
    expect(ws.body.job?.requirements.map((r) => r.text)).toEqual(['Python']);
  });

  it('a job PDF built at test time also parses', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<JobUpload>('job', 'b.pdf', await makeTextPdf(FIXTURE_TEXT.job_B));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Python Intern');
  });
});

describe('extracted data', () => {
  it('GET /api/extracted returns documents, entries, courses and the job', async () => {
    const { client } = await setupBaseline();
    const res = await client.call<WorkspaceDTO>(routes.extracted.GET, '/api/extracted');
    expect(res.status).toBe(200);
    expect(res.body.documents.resume?.kind).toBe('RESUME');
    expect(res.body.documents.transcript?.kind).toBe('TRANSCRIPT');
    expect(res.body.documents.job?.kind).toBe('JOB_POSTING');
    expect(res.body.resumeEntries).toHaveLength(6);
    expect(byCode(res.body.courses, 'CMPE 146').status).toBe('COMPLETED');
    expect(res.body.job?.requirements).toHaveLength(5);
  });
});
