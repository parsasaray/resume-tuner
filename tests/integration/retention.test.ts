/**
 * Delete My Data and 24-hour cleanup (FR-42), the test control route, and the
 * full workflow (TC-058).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { cleanupExpiredSessions } from '@/lib/server/retention';
import type { UpdatedResumeDTO } from '@/lib/types';
import { Client, PII, dumpDatabase, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

const HOUR = 60 * 60 * 1000;

async function rowCounts(sessionId: string) {
  const analyses = await prisma.analysis.findMany({ where: { sessionId }, select: { id: true } });
  const analysisIds = analyses.map((a) => a.id);
  return {
    session: await prisma.session.count({ where: { id: sessionId } }),
    documents: await prisma.document.count({ where: { sessionId } }),
    entries: await prisma.resumeEntry.count({ where: { sessionId } }),
    courses: await prisma.course.count({ where: { sessionId } }),
    jobs: await prisma.jobPosting.count({ where: { sessionId } }),
    requirements: await prisma.requirement.count({ where: { sessionId } }),
    analyses: analyses.length,
    matches: await prisma.matchResult.count({ where: { analysisId: { in: analysisIds } } }),
    missing: await prisma.missingItem.count({ where: { analysisId: { in: analysisIds } } }),
    recommendations: await prisma.recommendation.count({ where: { analysisId: { in: analysisIds } } }),
    ideas: await prisma.projectIdea.count({ where: { analysisId: { in: analysisIds } } }),
    resumes: await prisma.updatedResume.count({ where: { sessionId } }),
  };
}

const ZERO = { session: 0, documents: 0, entries: 0, courses: 0, jobs: 0, requirements: 0, analyses: 0, matches: 0, missing: 0, recommendations: 0, ideas: 0, resumes: 0 };

async function fullSession() {
  const baseline = await setupBaseline();
  const analysis = await baseline.client.runAnalysis();
  await baseline.client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
  await baseline.client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
  const sessionId = (await baseline.client.workspace()).body.sessionId;
  return { ...baseline, analysis, sessionId };
}

describe('Delete My Data (FR-42, TC-055)', () => {
  it('removes every row and file of the session and clears the cookie', async () => {
    const { client, sessionId } = await fullSession();
    const dir = path.join(config.storageDir, sessionId);
    expect(existsSync(dir)).toBe(true);
    const oldCookie = client.cookie;

    const res = await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
    expect(res.headers.get('set-cookie')).toMatch(/rt_session=;.*Max-Age=0/i);
    expect(client.cookie).toBeNull();

    expect(await rowCounts(sessionId)).toEqual(ZERO);
    expect(existsSync(dir)).toBe(false);

    // Reload with the old cookie: nothing can be retrieved.
    client.cookie = oldCookie;
    expectError(await client.workspace(), 401, 'NO_SESSION');
    expectError(await client.call(routes.resumeOriginal.GET, '/api/documents/resume/original'), 401, 'NO_SESSION');
    // A new session starts empty.
    const fresh = await client.start();
    expect(fresh.body.sessionId).not.toBe(sessionId);
    expect(fresh.body.resumeEntries).toEqual([]);
  });

  it('works with no session at all', async () => {
    const res = await new Client().call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
  });

  it('does not touch other sessions', async () => {
    const a = await fullSession();
    const b = await fullSession();
    await a.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect((await rowCounts(b.sessionId)).recommendations).toBe(6);
    expect(existsSync(path.join(config.storageDir, b.sessionId))).toBe(true);
  });
});

describe('24-hour cleanup (FR-42, TC-056)', () => {
  it('keeps a session idle for 23 h 59 min and removes it after 24 h 1 min, with its files', async () => {
    const { sessionId } = await fullSession();
    // Relative to now, so the opportunistic sweep (real clock) never removes it first.
    const last = new Date(Date.now() - HOUR);
    await prisma.session.update({ where: { id: sessionId }, data: { lastActivityAt: last } });

    await cleanupExpiredSessions(new Date(last.getTime() + 23 * HOUR + 59 * 60_000));
    expect((await rowCounts(sessionId)).session).toBe(1);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(true);

    await cleanupExpiredSessions(new Date(last.getTime() + 24 * HOUR + 60_000));
    expect(await rowCounts(sessionId)).toEqual(ZERO);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(false);
  });

  it('a request from a session idle past 24 h deletes it instead of reviving it, even when the sweep is skipped', async () => {
    const client = new Client();
    const { body } = await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    // Make the opportunistic sweep think it just ran, so only the session check can catch this.
    (globalThis as { __rtLastSweep?: number }).__rtLastSweep = Date.now() + HOUR;
    try {
      await prisma.session.update({ where: { id: body.sessionId }, data: { lastActivityAt: new Date(Date.now() - 24 * HOUR - 60_000) } });
      expectError(await client.call(routes.extracted.GET, '/api/extracted'), 401, 'NO_SESSION');
      expect(await prisma.session.count({ where: { id: body.sessionId } })).toBe(0);
      expect(await prisma.resumeEntry.count({ where: { sessionId: body.sessionId } })).toBe(0);
      expect(existsSync(path.join(config.storageDir, body.sessionId))).toBe(false);
    } finally {
      (globalThis as { __rtLastSweep?: number }).__rtLastSweep = 0;
    }
  });

  it('activity resets the clock', async () => {
    const { client, sessionId } = await fullSession();
    await prisma.session.update({ where: { id: sessionId }, data: { lastActivityAt: new Date(Date.now() - 23 * HOUR) } });
    await client.workspace(); // touches lastActivityAt
    await cleanupExpiredSessions(new Date(Date.now() + 2 * HOUR));
    expect((await rowCounts(sessionId)).session).toBe(1);
  });

  it('the test control route can set lastActivityAt and run the cleanup at a given time', async () => {
    const { client, sessionId } = await fullSession();
    const last = Date.now() - HOUR;
    const iso = (offset: number) => new Date(last + offset).toISOString();
    const set = await client.testControl({ setLastActivityAt: iso(0) });
    expect(set.status, set.text).toBe(200);
    const keep = await client.testControl({ runCleanupAt: iso(23 * HOUR + 59 * 60_000) });
    expect((await rowCounts(sessionId)).session).toBe(1);
    expect((keep.body as { cleaned: number }).cleaned).toBeGreaterThanOrEqual(0);
    await client.testControl({ runCleanupAt: iso(24 * HOUR + 60_000) });
    expect((await rowCounts(sessionId)).session).toBe(0);
    expectError(await client.workspace(), 401, 'NO_SESSION');
  });

  it('the test control route validates its body', async () => {
    const client = new Client();
    await client.start();
    expectError(await client.testControl({ scenario: 'explode' }), 400, 'VALIDATION');
    expectError(await client.testControl({ runCleanupAt: 'yesterday' }), 400, 'VALIDATION');
  });
});

describe('full workflow (TC-058)', () => {
  it('reset, upload, review, run, accept, complete, create, preview, download, delete', async () => {
    const client = new Client();
    await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    await client.start();
    expect((await client.uploadFixture('resume', 'resume_A.pdf')).status).toBe(200);
    expect((await client.uploadFixture('transcript', 'transcript_A.pdf')).status).toBe(200);
    expect((await client.uploadFixture('job', 'job_A.txt')).status).toBe(200);

    const ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(true);
    expect(ws.body.resumeEntries).toHaveLength(6);
    expect(ws.body.courses).toHaveLength(7);

    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    const rec = analysis.recommendations[0];
    expect((await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true })).status).toBe(200);
    const idea = analysis.projectIdeas[0];
    expect((await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' })).status).toBe(200);

    const created = await client.call<{ updatedResume: UpdatedResumeDTO }>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
    expect(created.status).toBe(201);
    const added = created.body.updatedResume.content.sections.flatMap((s) => s.items.filter((i) => i.added).map((i) => i.text));
    expect(added).toEqual(expect.arrayContaining([rec.wording, `${idea.title}: Built a Python sensor logger.`]));
    expect(added).toHaveLength(2); // only approved additions

    const preview = await client.call<{ updatedResume: UpdatedResumeDTO | null }>(routes.updatedResume.GET, '/api/updated-resume');
    expect(preview.body.updatedResume?.changes.filter((c) => c.kind === 'ADDED_ITEM')).toHaveLength(2);

    const docx = await client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
    const pdf = await client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');
    expect(docx.status).toBe(200);
    expect(pdf.status).toBe(200);
    expect(docx.body.length).toBeGreaterThan(1000);
    expect(pdf.body.length).toBeGreaterThan(500);

    const stored = await dumpDatabase();
    for (const value of PII) expect(stored).not.toContain(value);

    const sessionId = ws.body.sessionId;
    await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(await rowCounts(sessionId)).toEqual(ZERO);
  });
});
