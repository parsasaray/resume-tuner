/**
 * Coverage: stale analysis (FR-41, TC-053, TC-054), Delete My Data and the
 * 24-hour cleanup (FR-42, TC-055, TC-056), privacy and storage rules, every API
 * route in the brief, and plain-language errors (FR-43, TC-057). Route handlers
 * are called directly; times are passed in, never read from the wall clock for
 * the boundary itself.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_TEXT, makePng, makeTextPdf, readFixture } from '../fixtures/helpers';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { cleanupExpiredSessions } from '@/lib/server/retention';
import { NO_REQUIREMENTS_MESSAGE, STALE_MESSAGE, type ApiErrorBody, type UpdatedResumeDTO } from '@/lib/types';
import * as healthRoute from '@/app/api/health/route';
import { Client, PII, byText, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function analysed(options: Parameters<typeof setupBaseline>[0] = {}) {
  const baseline = await setupBaseline(options);
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  expect(analysis.stale).toBe(false);
  const sessionId = (await baseline.client.workspace()).body.sessionId;
  return { ...baseline, analysis, sessionId };
}

function expectStale(result: { status: number; body: unknown; text: string }) {
  const error = expectError(result as never, 409, 'ANALYSIS_STALE');
  expect(error.message).toBe(STALE_MESSAGE);
  expect(error.action).toBe('Run the analysis again, then repeat this action.');
}

/* ------------------------------------------------------------------ */
/* FR-41                                                                */
/* ------------------------------------------------------------------ */

describe('FR-41 Out of Date: what it blocks', () => {
  it('FR-41: a stale analysis refuses Accept (even with the affirmation), wording edits, Complete, Reject of a project and editing the updated resume', async () => {
    const { client, analysis, entries } = await analysed();
    const rec = analysis.recommendations[0];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    const created = await client.call<{ updatedResume: UpdatedResumeDTO }>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
    expect(created.status).toBe(201);

    const ieee = byText(entries, 'IEEE Member');
    await client.call(routes.entry.DELETE, `/api/resume-entries/${ieee.id}`, { method: 'DELETE', id: ieee.id });

    const other = analysis.recommendations[1];
    expectStale(await client.patchRecommendation(other.id, { status: 'ACCEPTED', affirmed: true }));
    expectStale(await client.patchRecommendation(other.id, { wording: 'CMPE 146 Embedded Systems' }));
    expectStale(await client.patchRecommendation(rec.id, { status: 'PENDING' }));
    const idea = analysis.projectIdeas[0];
    expectStale(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' }));
    expectStale(await client.patchProject(idea.id, { status: 'REJECTED' }));
    expectStale(
      await client.call(routes.updatedResume.PATCH, '/api/updated-resume', {
        method: 'PATCH',
        json: { content: created.body.updatedResume.content },
      }),
    );

    // Nothing changed in the database while stale.
    const rows = await prisma.recommendation.findMany({ where: { id: { in: [rec.id, other.id] } } });
    expect(rows.find((r) => r.id === rec.id)?.status).toBe('ACCEPTED');
    expect(rows.find((r) => r.id === other.id)?.status).toBe('PENDING');
    expect((await prisma.projectIdea.findUnique({ where: { id: idea.id } }))?.status).toBe('PENDING');

    // The analysis summary on the workspace says it is stale and cannot create a resume.
    const ws = await client.workspace();
    expect(ws.body.analysis?.stale).toBe(true);
  });

  it('FR-41: running the analysis again clears Out of Date and unblocks review actions', async () => {
    const { client, entries } = await analysed();
    const python = byText(entries, 'Python');
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: 'Python 3' }, id: python.id });
    expect((await client.analysis()).body.analysis?.stale).toBe(true);

    const fresh = await client.runAnalysis();
    expect(fresh.stale).toBe(false);
    const accepted = await client.patchRecommendation(fresh.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    expect(accepted.status, accepted.text).toBe(200);
    expect(accepted.body.recommendation.status).toBe('ACCEPTED');
    expect((await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' })).status).toBe(201);
  });

  it('FR-41: editing the job company marks the analysis Out of Date', async () => {
    const { client } = await analysed();
    const res = await client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { company: 'Other Co' } });
    expect(res.status, res.text).toBe(200);
    expect((await client.analysis()).body.analysis?.stale).toBe(true);
  });

  it('FR-41: a refused edit (validation error) does not mark the analysis Out of Date', async () => {
    const { client, entries } = await analysed();
    const python = byText(entries, 'Python');
    const res = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: '   ' }, id: python.id });
    expect(res.status).toBe(400);
    expect((await client.analysis()).body.analysis?.stale).toBe(false);
  });

  it('FR-41: replacing the resume makes results stale and a new run uses only the replacement resume', async () => {
    const { client, sessionId } = await analysed();
    const replacement = await client.upload('resume', 'new.pdf', await makeTextPdf('Alex Chen\nSkills\nRust'));
    expect(replacement.status, replacement.text).toBe(200);
    expect((await client.analysis()).body.analysis?.stale).toBe(true);

    const fresh = await client.runAnalysis();
    expect(fresh.stale).toBe(false);
    const python = fresh.matches.find((m) => m.requirementText === 'Python');
    expect(python?.status).toBe('NOT_FOUND');
    expect(fresh.matches.every((m) => !m.evidenceText?.includes('Weather Dashboard'))).toBe(true);
    const texts = (await prisma.resumeEntry.findMany({ where: { sessionId } })).map((e) => e.text);
    expect(texts).not.toContain('Python');
    expect(texts).toContain('Rust');
  });

  it('FR-41: replacing the job posting makes results stale and a new run uses only the new requirements', async () => {
    const { client } = await analysed();
    const res = await client.paste(FIXTURE_TEXT.job_B);
    expect(res.status, res.text).toBe(200);
    expect((await client.analysis()).body.analysis?.stale).toBe(true);
    const fresh = await client.runAnalysis();
    expect(fresh.matches.map((m) => m.requirementText)).toEqual(['Python']);
  });
});

/* ------------------------------------------------------------------ */
/* FR-42                                                                */
/* ------------------------------------------------------------------ */

describe('FR-42 Delete My Data (TC-055)', () => {
  it('TC-055: after Delete My Data the old cookie retrieves nothing from any route', async () => {
    const { client, analysis, sessionId } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
    const oldCookie = client.cookie;
    const del = await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(del.body).toEqual({ deleted: true });
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(false);
    expect(await prisma.session.count({ where: { id: sessionId } })).toBe(0);

    client.cookie = oldCookie;
    const id = analysis.recommendations[0].id;
    const probes = [
      client.call(routes.extracted.GET, '/api/extracted'),
      client.analysis(),
      client.call(routes.analysisId.GET, `/api/analysis/${analysis.id}`, { id: analysis.id }),
      client.call(routes.updatedResume.GET, '/api/updated-resume'),
      client.call(routes.docx.GET, '/api/updated-resume/docx'),
      client.call(routes.pdf.GET, '/api/updated-resume/pdf'),
      client.call(routes.resumeOriginal.GET, '/api/documents/resume/original'),
      client.patchRecommendation(id, { status: 'REJECTED' }),
    ];
    for (const result of await Promise.all(probes)) expectError(result, 401, 'NO_SESSION');
  });

  it('FR-42: deleting twice is harmless and the second call still answers { deleted: true }', async () => {
    const { client } = await analysed();
    await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    const again = await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ deleted: true });
  });
});

describe('FR-42 24-hour cleanup boundaries (TC-056)', () => {
  async function idleSession() {
    const { sessionId } = await analysed();
    // Relative to now so the opportunistic sweep (real clock) cannot remove it first.
    const last = new Date(Date.now() - HOUR);
    await prisma.session.update({ where: { id: sessionId }, data: { lastActivityAt: last } });
    return { sessionId, last: last.getTime() };
  }

  it('FR-42 / TC-056: idle 24 h minus 1 ms is kept, with its files', async () => {
    const { sessionId, last } = await idleSession();
    await cleanupExpiredSessions(new Date(last + DAY - 1));
    expect(await prisma.session.count({ where: { id: sessionId } })).toBe(1);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(true);
  });

  it('FR-42 / TC-056: idle 24 h plus 1 ms is removed, with files, rows and analysis', async () => {
    const { sessionId, last } = await idleSession();
    await cleanupExpiredSessions(new Date(last + DAY + 1));
    expect(await prisma.session.count({ where: { id: sessionId } })).toBe(0);
    expect(await prisma.analysis.count({ where: { sessionId } })).toBe(0);
    expect(await prisma.resumeEntry.count({ where: { sessionId } })).toBe(0);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(false);
  });

  // Boundary decided from the documents: ARCHITECTURE.md (retention.ts) deletes sessions whose
  // lastActivityAt is "older than config.retentionMs", and FR-42 / TC-056 say "after 24 hours" and
  // "removed after it". Exactly 24 h is therefore not yet expired; 24 h + 1 ms is (test above).
  it('FR-42 / TC-056: idle exactly 24 h is kept until it is older than 24 h (strict "after")', async () => {
    const { sessionId, last } = await idleSession();
    await cleanupExpiredSessions(new Date(last + DAY));
    expect(await prisma.session.count({ where: { id: sessionId } })).toBe(1);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Privacy and storage                                                  */
/* ------------------------------------------------------------------ */

describe('Privacy brief: nothing sensitive stored or logged; storage rules', () => {
  it('Privacy: uploads, failed uploads, analysis and downloads log no file contents, extracted text or personal data', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const { client, analysis } = await analysed();
      await client.uploadFixture('resume', 'corrupt.pdf');
      await client.upload('transcript', 'image.png', makePng());
      await client.paste('');
      await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
      await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
      await client.call(routes.docx.GET, '/api/updated-resume/docx');
      await client.call(routes.pdf.GET, '/api/updated-resume/pdf');
      const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
      for (const secret of [...PII, 'Weather Dashboard', 'Test Intern', 'Embedded Software Intern', 'IEEE Member', '%PDF-']) {
        expect(logged).not.toContain(secret);
      }
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it('Privacy: the job posting file is stored under a random .txt name in the session folder, outside public/', async () => {
    const client = new Client();
    const { body } = await client.start();
    const res = await client.upload('job', 'acme-job.txt', readFixture('job_A.txt'));
    expect(res.status, res.text).toBe(200);
    const doc = await prisma.document.findFirst({ where: { sessionId: body.sessionId, kind: 'JOB_POSTING' } });
    expect(doc?.storedName).toMatch(/^[a-f0-9]{32}\.txt$/);
    const dir = path.join(config.storageDir, body.sessionId);
    expect(readdirSync(dir)).toEqual([doc!.storedName]);
    expect(path.resolve(dir).startsWith(path.resolve('public') + path.sep)).toBe(false);
  });

  it('Privacy: a pasted job posting is not written to disk as a file', async () => {
    const client = new Client();
    const { body } = await client.start();
    expect((await client.paste(FIXTURE_TEXT.job_A)).status).toBe(200);
    expect(existsSync(path.join(config.storageDir, body.sessionId))).toBe(false);
  });

  it('Privacy: the stored original resume is only served to its own session', async () => {
    const owner = new Client();
    await owner.start();
    await owner.uploadFixture('resume', 'resume_A.pdf');
    const stranger = new Client();
    await stranger.start();
    const res = await stranger.call(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.text).not.toContain('%PDF-');
  });
});

/* ------------------------------------------------------------------ */
/* API routes                                                           */
/* ------------------------------------------------------------------ */

describe('API routes brief: session rules', () => {
  it('API: every protected route answers 401 NO_SESSION with a plain message when there is no session', async () => {
    const client = new Client();
    const id = 'abc123';
    const calls = [
      client.workspace(),
      client.uploadFixture('resume', 'resume_A.pdf'),
      client.uploadFixture('transcript', 'transcript_A.pdf'),
      client.paste(FIXTURE_TEXT.job_A),
      client.call(routes.resumeOriginal.GET, '/api/documents/resume/original'),
      client.call(routes.extracted.GET, '/api/extracted'),
      client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'Git' } }),
      client.call(routes.entry.PATCH, `/api/resume-entries/${id}`, { method: 'PATCH', json: { text: 'Git' }, id }),
      client.call(routes.entry.DELETE, `/api/resume-entries/${id}`, { method: 'DELETE', id }),
      client.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CS 1', title: 'Intro' } }),
      client.call(routes.course.PATCH, `/api/courses/${id}`, { method: 'PATCH', json: { title: 'X' }, id }),
      client.call(routes.course.DELETE, `/api/courses/${id}`, { method: 'DELETE', id }),
      client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: 'X' } }),
      client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Git', priority: 'REQUIRED' } }),
      client.call(routes.requirement.PATCH, `/api/requirements/${id}`, { method: 'PATCH', json: { text: 'Git' }, id }),
      client.call(routes.requirement.DELETE, `/api/requirements/${id}`, { method: 'DELETE', id }),
      client.startAnalysis(),
      client.analysis(),
      client.call(routes.analysisId.GET, `/api/analysis/${id}`, { id }),
      client.patchRecommendation(id, { status: 'REJECTED' }),
      client.patchProject(id, { status: 'PLANNED' }),
      client.call(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' }),
      client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' }),
      client.call(routes.updatedResume.GET, '/api/updated-resume'),
      client.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content: {} } }),
      client.call(routes.docx.GET, '/api/updated-resume/docx'),
      client.call(routes.pdf.GET, '/api/updated-resume/pdf'),
    ];
    for (const result of await Promise.all(calls)) {
      const error = expectError(result, 401, 'NO_SESSION');
      expect(error.message).toContain('24 hours');
    }
  });

  it('API: GET /api/health works without a session', async () => {
    const res = await healthRoute.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, aiProvider: 'heuristic' });
  });

  it('API: POST /api/test/control is 404 outside test mode', async () => {
    const client = new Client();
    await client.start();
    const before = process.env.RT_TEST_MODE;
    process.env.RT_TEST_MODE = '0';
    try {
      expectError(await client.testControl({ scenario: 'fail-always' }), 404, 'NOT_FOUND');
    } finally {
      process.env.RT_TEST_MODE = before;
    }
  });
});

/* ------------------------------------------------------------------ */
/* FR-43                                                                */
/* ------------------------------------------------------------------ */

describe('FR-43 plain-language errors end to end (TC-057)', () => {
  function plain(error: ApiErrorBody) {
    expect(error.message).toMatch(/[.!]$/);
    expect(error.action).toMatch(/\.$/);
    expect(error.message).not.toMatch(/Error:|undefined|stack|prisma|zod|ENOENT/i);
  }

  it('TC-057: a wrong file type names the file, the allowed types and says the previous file was kept', async () => {
    const client = new Client();
    await client.start();
    const error = expectError(await client.upload('resume', 'photo.png', makePng()), 415, 'WRONG_FILE_TYPE');
    expect(error.message).toBe('"photo.png" is not a supported file type for the resume.');
    expect(error.action).toBe('Upload the resume as a PDF or DOCX file. Your previous resume was kept.');
  });

  it('TC-057: an unreadable file says it may be damaged and what to do', async () => {
    const client = new Client();
    await client.start();
    const error = expectError(await client.uploadFixture('resume', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    expect(error.message).toMatch(/^We couldn't read this resume file\./);
    expect(error.action).toMatch(/upload a working copy/);
    plain(error);
  });

  it('TC-057: an empty posting (blank paste and empty TXT) explains what to do', async () => {
    const client = new Client();
    await client.start();
    const pasted = expectError(await client.paste('   '), 400, 'JOB_TEXT_EMPTY');
    expect(pasted.message).toBe('The job posting text is empty.');
    expect(pasted.action).toBe('Paste the text of the job posting, or upload it as a file.');
    const file = expectError(await client.upload('job', 'empty.txt', Buffer.alloc(0)), 400, 'EMPTY_FILE');
    expect(file.message).toBe('This job posting file is empty.');
    plain(file);
    // A posting with text but no requirements (job_empty) is accepted with the no-requirements warning.
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const noReqs = await client.uploadFixture<{ job: { requirements: unknown[] } }>('job', 'job_empty.txt');
    expect(noReqs.status).toBe(200);
    expect(noReqs.body.job.requirements).toEqual([]);
    const ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(false);
    expect(ws.body.readiness.message).toBe(NO_REQUIREMENTS_MESSAGE);
    expect(NO_REQUIREMENTS_MESSAGE).toMatch(/Add a requirement or use a different posting/);
  });

  it('TC-057: a timeout gives the plain 120-second message with Retry', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 }, analysisTimeoutMs: 50 });
    const started = await client.startAnalysis();
    await waitForAnalysisRun(started.body.analysis.id);
    const failed = (await client.analysis()).body.analysis!;
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toEqual({
      code: 'ANALYSIS_TIMEOUT',
      message: 'The analysis took longer than 120 seconds and was stopped.',
      action: 'Select Retry to run it again. Your uploaded documents are still here.',
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
  });

  it('FR-43: an empty body, a malformed id and an unknown id each get a plain message and next step', async () => {
    const client = new Client();
    await client.start();
    const emptyBody = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST' });
    // An empty body counts as {} and fails validation in plain words.
    plain(expectError(emptyBody, 400, 'VALIDATION'));
    plain(expectError(await client.call(routes.entry.PATCH, '/api/resume-entries/x', { method: 'PATCH', json: { text: 'a' }, id: '../x' }), 400, 'BAD_REQUEST'));
    const missing = expectError(
      await client.call(routes.course.DELETE, '/api/courses/doesnotexist', { method: 'DELETE', id: 'doesnotexist' }),
      404,
      'NOT_FOUND',
    );
    expect(missing.message).toMatch(/no longer exists\.$/);
    expect(missing.action).toBe('Reload the page to see the current information.');
  });

  it('FR-43: a transcript with no course rows is refused with a plain message and next step', async () => {
    const client = new Client();
    await client.start();
    plain(expectError(await client.uploadFixture('transcript', 'resume_A.pdf'), 422, 'NO_COURSES_FOUND'));
  });

  it('FR-43: a refused wording of 301 characters explains the 300-character limit; 300 is accepted', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const error = expectError(await client.patchRecommendation(rec.id, { wording: 'a'.repeat(301) }), 400, 'TEXT_TOO_LONG');
    expect(error.message).toContain('301 characters');
    expect(error.message).toContain('300-character limit');
    expect((await client.patchRecommendation(rec.id, { wording: 'a'.repeat(300) })).status).toBe(200);
  });

  it('FR-43: a pasted posting of 20,001 characters states both numbers; 20,000 is accepted', async () => {
    const client = new Client();
    await client.start();
    const base = FIXTURE_TEXT.job_A + '\n';
    const error = expectError(await client.paste(base + 'x'.repeat(20_001 - base.length)), 400, 'JOB_TEXT_TOO_LONG');
    expect(error.message).toBe('The pasted job posting has 20,001 characters, which is over the 20,000-character limit.');
    expect((await client.paste(base + 'x'.repeat(20_000 - base.length))).status).toBe(200);
  });
});

describe('TC-059 robustness', () => {
  it('TC-059: uploading the same files twice keeps one document of each kind and no duplicate rows', async () => {
    const { client, sessionId } = await analysed();
    expect((await client.uploadFixture('resume', 'resume_A.pdf')).status).toBe(200);
    expect((await client.uploadFixture('transcript', 'transcript_A.pdf')).status).toBe(200);
    expect((await client.uploadFixture('job', 'job_A.txt')).status).toBe(200);
    expect(await prisma.document.count({ where: { sessionId } })).toBe(3);
    expect(await prisma.resumeEntry.count({ where: { sessionId } })).toBe(6);
    expect(await prisma.course.count({ where: { sessionId } })).toBe(7);
    expect(await prisma.requirement.count({ where: { sessionId } })).toBe(5);
    expect(readdirSync(path.join(config.storageDir, sessionId))).toHaveLength(2); // resume + job file, no leftovers
    const fresh = await client.runAnalysis();
    expect(fresh.recommendations).toHaveLength(6);
    expect(await prisma.analysis.count({ where: { sessionId } })).toBe(1);
  });

  it('TC-059: a failed AI call is recoverable: retry succeeds and the uploads are unchanged', async () => {
    const { client, sessionId } = await analysed();
    const before = await prisma.resumeEntry.count({ where: { sessionId } });
    await client.testControl({ scenario: 'fail-once' });
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    expect(failed.error?.action).toMatch(/Retry/);
    expect(await prisma.resumeEntry.count({ where: { sessionId } })).toBe(before);
    const retried = await client.runAnalysis();
    expect(retried.status).toBe('COMPLETED');
    expect(retried.recommendations).toHaveLength(6);
  });
});
