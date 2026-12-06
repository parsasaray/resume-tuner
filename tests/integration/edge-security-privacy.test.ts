/**
 * Adversarial probes: cross-session isolation, hostile input, error-body hygiene,
 * cache headers, private storage, Delete My Data (also mid-run), the 24-hour
 * retention boundary and console logging during a full run.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { cleanupExpiredSessions } from '@/lib/server/retention';
import { getSession } from '@/lib/server/session';
import type { AnalysisDTO, UpdatedResumeDTO, WorkspaceDTO } from '@/lib/types';
import { FIXTURE_TEXT, makeTextPdf, readFixture } from '../fixtures/helpers';
import { Client, PII, dumpDatabase, expectError, resetTestState, routes, setupBaseline, type Result } from './helpers';

afterEach(resetTestState);

const HOUR = 60 * 60 * 1000;

/** Every error body seen by these probes, scanned at the end of each test that collects them. */
function assertCleanError(res: Result) {
  expect(res.text).not.toMatch(/\n\s+at\s/); // stack frame
  expect(res.text).not.toMatch(/(\/Users\/|\/home\/|[A-Z]:\\\\|node_modules|\.ts:\d+)/);
  expect(res.text).not.toMatch(/\b(SELECT|INSERT|UPDATE|DELETE)\b.*\b(FROM|INTO|SET|WHERE)\b/i);
  expect(res.text).not.toMatch(/prisma|sqlite|PrismaClient/i);
  expect(res.text).not.toContain(config.storageDir);
}

async function fullSession() {
  const baseline = await setupBaseline();
  const analysis = await baseline.client.runAnalysis();
  const acc = await baseline.client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
  expect(acc.status, acc.text).toBe(200);
  const created = await baseline.client.call<{ updatedResume: UpdatedResumeDTO }>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
  expect(created.status, created.text).toBe(201);
  const ws = await baseline.client.workspace();
  return { ...baseline, analysis, sessionId: ws.body.sessionId, workspace: ws.body };
}

async function allRowCount(): Promise<number> {
  return JSON.parse(await dumpDatabase()).reduce((n: number, t: unknown[]) => n + t.length, 0);
}

async function sessionRowsAnywhere(sessionId: string): Promise<number> {
  const analyses = await prisma.analysis.findMany({ where: { sessionId }, select: { id: true } });
  const ids = analyses.map((a) => a.id);
  const counts = await Promise.all([
    prisma.session.count({ where: { id: sessionId } }),
    prisma.document.count({ where: { sessionId } }),
    prisma.resumeEntry.count({ where: { sessionId } }),
    prisma.course.count({ where: { sessionId } }),
    prisma.jobPosting.count({ where: { sessionId } }),
    prisma.requirement.count({ where: { sessionId } }),
    prisma.updatedResume.count({ where: { sessionId } }),
    prisma.matchResult.count({ where: { analysisId: { in: ids } } }),
    prisma.missingItem.count({ where: { analysisId: { in: ids } } }),
    prisma.recommendation.count({ where: { analysisId: { in: ids } } }),
    prisma.projectIdea.count({ where: { analysisId: { in: ids } } }),
  ]);
  return counts.reduce((a, b) => a + b, 0) + analyses.length;
}

/** Rows whose parent analysis no longer exists (an orphan means data survived a delete). */
async function orphanRows(): Promise<number> {
  const live = new Set((await prisma.analysis.findMany({ select: { id: true } })).map((a) => a.id));
  const tables = await Promise.all([
    prisma.matchResult.findMany({ select: { analysisId: true } }),
    prisma.missingItem.findMany({ select: { analysisId: true } }),
    prisma.recommendation.findMany({ select: { analysisId: true } }),
    prisma.projectIdea.findMany({ select: { analysisId: true } }),
  ]);
  return tables.flat().filter((r) => !live.has(r.analysisId)).length;
}

/* ------------------------------------------------------------------ */
/* Cross-session isolation                                              */
/* ------------------------------------------------------------------ */

describe('cross-session isolation', () => {
  it('session B cannot edit or delete session A entries, courses or requirements', async () => {
    const a = await setupBaseline();
    const b = new Client();
    await b.start();
    const entry = a.entries[0];
    const course = a.courses[0];
    const requirement = a.job.requirements[0];
    const probes: Result[] = [
      await b.call(routes.entry.PATCH, `/api/resume-entries/${entry.id}`, { method: 'PATCH', id: entry.id, json: { text: 'HACKED' } }),
      await b.call(routes.entry.DELETE, `/api/resume-entries/${entry.id}`, { method: 'DELETE', id: entry.id }),
      await b.call(routes.course.PATCH, `/api/courses/${course.id}`, { method: 'PATCH', id: course.id, json: { title: 'HACKED' } }),
      await b.call(routes.course.DELETE, `/api/courses/${course.id}`, { method: 'DELETE', id: course.id }),
      await b.call(routes.requirement.PATCH, `/api/requirements/${requirement.id}`, { method: 'PATCH', id: requirement.id, json: { text: 'HACKED' } }),
      await b.call(routes.requirement.DELETE, `/api/requirements/${requirement.id}`, { method: 'DELETE', id: requirement.id }),
    ];
    for (const res of probes) {
      expectError(res, 404, 'NOT_FOUND');
      assertCleanError(res);
    }
    const ws = (await a.client.workspace()).body;
    expect(ws.resumeEntries.map((e) => e.text)).toContain(entry.text);
    expect(ws.courses.find((c) => c.id === course.id)?.title).toBe(course.title);
    expect(ws.job?.requirements.find((r) => r.id === requirement.id)?.text).toBe(requirement.text);
    expect(JSON.stringify(ws)).not.toContain('HACKED');
  });

  it('session B cannot read A analysis by id nor change A recommendations or projects', async () => {
    const a = await fullSession();
    const b = await setupBaseline();
    await b.client.runAnalysis();
    const rec = a.analysis.recommendations[1];
    const idea = a.analysis.projectIdeas[0];
    const byId = await b.client.call(routes.analysisId.GET, `/api/analysis/${a.analysis.id}`, { id: a.analysis.id });
    expect(byId.status, byId.text).toBe(404);
    expect(byId.text).not.toContain(a.analysis.recommendations[0].suggestedWording);
    expectError(await b.client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true }), 404, 'NOT_FOUND');
    expectError(await b.client.patchRecommendation(rec.id, { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await b.client.patchRecommendation(rec.id, { wording: 'HACKED' }), 404, 'NOT_FOUND');
    expectError(await b.client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'HACKED' }), 404, 'NOT_FOUND');
    expectError(await b.client.patchProject(idea.id, { status: 'REJECTED' }), 404, 'NOT_FOUND');
    const mine = (await a.client.analysis()).body.analysis as AnalysisDTO;
    expect(mine.recommendations.find((r) => r.id === rec.id)?.status).toBe('PENDING');
    expect(mine.projectIdeas.find((p) => p.id === idea.id)?.status).toBe('PENDING');
    expect(JSON.stringify(mine)).not.toContain('HACKED');
  });

  it('no list or download in session B ever contains session A ids', async () => {
    const a = await fullSession();
    const b = new Client();
    await b.start();
    await b.uploadFixture('job', 'job_B.txt');
    const aIds = [
      a.sessionId,
      a.analysis.id,
      ...a.entries.map((e) => e.id),
      ...a.courses.map((c) => c.id),
      ...a.analysis.recommendations.map((r) => r.id),
      ...a.analysis.projectIdeas.map((p) => p.id),
    ];
    const reads = [
      await b.workspace(),
      await b.call(routes.extracted.GET, '/api/extracted'),
      await b.analysis(),
      await b.call(routes.updatedResume.GET, '/api/updated-resume'),
    ];
    for (const res of reads) {
      expect(res.status, res.text).toBe(200);
      for (const id of aIds) expect(res.text).not.toContain(id);
    }
    expect((reads[2].body as { analysis: unknown }).analysis).toBeNull();
    expect((reads[3].body as { updatedResume: unknown }).updatedResume).toBeNull();
    // B has no resume: the original download is 404, not A's file.
    expectError(await b.call(routes.resumeOriginal.GET, '/api/documents/resume/original'), 404, 'NOT_FOUND');
    for (const handler of [routes.docx.GET, routes.pdf.GET]) {
      const res = await b.call(handler, '/api/updated-resume/x');
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.headers.get('content-type')).toContain('application/json');
    }
  });

  it('the session id from a workspace cannot be used as a cookie', async () => {
    const a = await fullSession();
    const thief = new Client();
    thief.cookie = a.sessionId;
    expectError(await thief.workspace(), 401, 'NO_SESSION');
    // Nor can the stored token hash.
    const row = await prisma.session.findUnique({ where: { id: a.sessionId } });
    thief.cookie = row!.tokenHash;
    expectError(await thief.workspace(), 401, 'NO_SESSION');
  });

  it('extra keys like sessionId or id in a body cannot move or forge rows', async () => {
    const a = await setupBaseline();
    const b = new Client();
    const bws = (await b.start()).body;
    const entry = a.entries[1];
    const res = await a.client.call(routes.entry.PATCH, `/api/resume-entries/${entry.id}`, {
      method: 'PATCH',
      id: entry.id,
      json: { text: 'Moved?', sessionId: bws.sessionId, id: 'forged-id' },
    });
    expect(res.status, res.text).toBe(200);
    const row = await prisma.resumeEntry.findUnique({ where: { id: entry.id } });
    expect(row?.sessionId).not.toBe(bws.sessionId);
    const created = await a.client.call<{ entry: { id: string } }>(routes.entries.POST, '/api/resume-entries', {
      method: 'POST',
      json: { section: 'SKILLS', text: 'Go', sessionId: bws.sessionId, id: 'forged-id-2', origin: 'EXTRACTED' },
    });
    expect(created.status, created.text).toBe(201);
    expect(created.body.entry.id).not.toBe('forged-id-2');
    expect((await prisma.resumeEntry.findUnique({ where: { id: created.body.entry.id } }))?.sessionId).not.toBe(bws.sessionId);
    expect((await b.workspace()).body.resumeEntries).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Cookies                                                              */
/* ------------------------------------------------------------------ */

const SESSION_ROUTES: [string, (c: Client) => Promise<Result>][] = [
  ['GET session', (c) => c.workspace()],
  ['GET extracted', (c) => c.call(routes.extracted.GET, '/api/extracted')],
  ['GET original', (c) => c.call(routes.resumeOriginal.GET, '/api/documents/resume/original')],
  ['POST resume', (c) => c.uploadFixture('resume', 'resume_A.pdf')],
  ['POST transcript', (c) => c.uploadFixture('transcript', 'transcript_A.pdf')],
  ['POST job paste', (c) => c.paste(FIXTURE_TEXT.job_A)],
  ['POST entry', (c) => c.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'x' } })],
  ['PATCH entry', (c) => c.call(routes.entry.PATCH, '/api/resume-entries/abc', { method: 'PATCH', id: 'abc', json: { text: 'x' } })],
  ['DELETE entry', (c) => c.call(routes.entry.DELETE, '/api/resume-entries/abc', { method: 'DELETE', id: 'abc' })],
  ['POST course', (c) => c.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CS 1', title: 'X' } })],
  ['PATCH course', (c) => c.call(routes.course.PATCH, '/api/courses/abc', { method: 'PATCH', id: 'abc', json: { title: 'x' } })],
  ['DELETE course', (c) => c.call(routes.course.DELETE, '/api/courses/abc', { method: 'DELETE', id: 'abc' })],
  ['PATCH job', (c) => c.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: 'x' } })],
  ['POST requirement', (c) => c.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'x', priority: 'REQUIRED' } })],
  ['PATCH requirement', (c) => c.call(routes.requirement.PATCH, '/api/requirements/abc', { method: 'PATCH', id: 'abc', json: { text: 'x' } })],
  ['DELETE requirement', (c) => c.call(routes.requirement.DELETE, '/api/requirements/abc', { method: 'DELETE', id: 'abc' })],
  ['POST analysis', (c) => c.startAnalysis()],
  ['GET analysis', (c) => c.analysis()],
  ['GET analysis id', (c) => c.call(routes.analysisId.GET, '/api/analysis/abc', { id: 'abc' })],
  ['PATCH recommendation', (c) => c.patchRecommendation('abc', { status: 'REJECTED' })],
  ['PATCH project', (c) => c.patchProject('abc', { status: 'REJECTED' })],
  ['POST regenerate', (c) => c.call(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' })],
  ['POST updated resume', (c) => c.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' })],
  ['GET updated resume', (c) => c.call(routes.updatedResume.GET, '/api/updated-resume')],
  ['PATCH updated resume', (c) => c.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content: {} } })],
  ['GET docx', (c) => c.call(routes.docx.GET, '/api/updated-resume/docx')],
  ['GET pdf', (c) => c.call(routes.pdf.GET, '/api/updated-resume/pdf')],
];

describe('cookies', () => {
  const badCookies: [string, string | null][] = [
    ['no cookie', null],
    ['garbage', 'garbage'],
    ['64 zeros', '0'.repeat(64)],
    ['SQL fragment', "' OR 1=1 --"],
    ['path', '../../etc/passwd'],
    ['uppercase hex', 'A'.repeat(64)],
  ];
  for (const [label, cookie] of badCookies) {
    it(`every session route answers 401 NO_SESSION with ${label}`, async () => {
      const before = await prisma.session.count();
      for (const [name, call] of SESSION_ROUTES) {
        const c = new Client();
        c.cookie = cookie;
        const res = await call(c);
        expect(res.status, `${name}: ${res.text}`).toBe(401);
        expectError(res, 401, 'NO_SESSION');
        assertCleanError(res);
        expect(res.headers.get('set-cookie') ?? '').not.toMatch(/rt_session=[a-f0-9]{64}/);
      }
      // No session was created by any of them.
      expect(await prisma.session.count()).toBe(before);
    });
  }

  it('a deleted session cookie stops working everywhere', async () => {
    const a = await fullSession();
    const old = a.client.cookie;
    await a.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    for (const [name, call] of SESSION_ROUTES) {
      const c = new Client();
      c.cookie = old;
      const res = await call(c);
      expect(res.status, `${name}: ${res.text}`).toBe(401);
    }
    // POST /api/session with the old cookie makes a new, empty session instead of reviving the old one.
    const c = new Client();
    c.cookie = old;
    const fresh = await c.start();
    expect(fresh.body.sessionId).not.toBe(a.sessionId);
    expect(c.cookie).not.toBe(old);
    expect(fresh.body.resumeEntries).toEqual([]);
  });

  it('the session cookie is httpOnly, SameSite=Lax, path / and a 64-hex token', async () => {
    const c = new Client();
    const res = await c.start();
    const header = res.headers.get('set-cookie') ?? '';
    expect(header).toMatch(/rt_session=[a-f0-9]{64}/);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=lax/i);
    expect(header).toMatch(/Path=\//i);
    // The DB never stores the raw token.
    expect(await dumpDatabase()).not.toContain(c.cookie!);
    // dumpDatabase masks the token hashes, so check that column directly too.
    const hashes = (await prisma.session.findMany({ select: { tokenHash: true } })).map((r) => r.tokenHash);
    expect(hashes).not.toContain(c.cookie!);
    expect(hashes.join('\n')).not.toContain(c.cookie!);
  });

  it('two cookies in one header: a valid one after a garbage one still resolves only to its own session', async () => {
    const a = await setupBaseline();
    const req = new NextRequest('http://localhost/api/session', { headers: { cookie: `rt_session=junk; rt_session=${a.client.cookie}` } });
    const session = await getSession(req);
    // Either rejected or resolved to A; never to anyone else.
    if (session) expect(session.id).toBe((await a.client.workspace()).body.sessionId);
  });
});

/* ------------------------------------------------------------------ */
/* Hostile input                                                        */
/* ------------------------------------------------------------------ */

const NASTY = [
  `Robert'); DROP TABLE ResumeEntry;--`,
  `" OR ""="`,
  `../../../../etc/passwd`,
  `..\\..\\windows\\system32`,
  `<script>alert(1)</script>`,
  `%00%2e%2e%2f`,
  `‮evil`,
];

describe('hostile ids', () => {
  const ids = [...NASTY, 'a'.repeat(65), '', ' ', 'abc/def', 'abc%2Fdef', '__proto__', 'constructor'];
  it('every [id] route answers 400 or 404 with a clean body for hostile ids', async () => {
    const a = await fullSession();
    const before = await allRowCount();
    for (const id of ids) {
      const calls: Result[] = [
        await a.client.call(routes.entry.PATCH, '/api/resume-entries/x', { method: 'PATCH', id, json: { text: 'x' } }),
        await a.client.call(routes.entry.DELETE, '/api/resume-entries/x', { method: 'DELETE', id }),
        await a.client.call(routes.course.PATCH, '/api/courses/x', { method: 'PATCH', id, json: { title: 'x' } }),
        await a.client.call(routes.course.DELETE, '/api/courses/x', { method: 'DELETE', id }),
        await a.client.call(routes.requirement.PATCH, '/api/requirements/x', { method: 'PATCH', id, json: { text: 'x' } }),
        await a.client.call(routes.requirement.DELETE, '/api/requirements/x', { method: 'DELETE', id }),
        await a.client.call(routes.analysisId.GET, '/api/analysis/x', { id }),
        await a.client.patchRecommendation(id, { status: 'REJECTED' }),
        await a.client.patchProject(id, { status: 'REJECTED' }),
      ];
      for (const res of calls) {
        expect([400, 404], `${JSON.stringify(id)}: ${res.text}`).toContain(res.status);
        assertCleanError(res);
      }
    }
    expect(await allRowCount()).toBe(before);
  });
});

describe('hostile bodies', () => {
  it('invalid JSON is 400 BAD_REQUEST with a clean body on every JSON route', async () => {
    const a = await setupBaseline();
    const raw = (handler: Parameters<Client['call']>[0], p: string, method: string, body: string, id = '') =>
      handler(new NextRequest(`http://localhost${p}`, { method, body, headers: { cookie: `rt_session=${a.client.cookie}`, 'content-type': 'application/json' } }), {
        params: Promise.resolve({ id }),
      });
    const entryId = a.entries[1].id;
    for (const bad of ['{', '{"text":', "{'a':1}", 'undefined', '\u0000']) {
      const responses = [
        await raw(routes.entries.POST, '/api/resume-entries', 'POST', bad),
        await raw(routes.entry.PATCH, `/api/resume-entries/${entryId}`, 'PATCH', bad, entryId),
        await raw(routes.courses.POST, '/api/courses', 'POST', bad),
        await raw(routes.job.PATCH, '/api/job', 'PATCH', bad),
        await raw(routes.requirements.POST, '/api/requirements', 'POST', bad),
        await raw(routes.jobDoc.POST, '/api/documents/job', 'POST', bad),
        await raw(routes.updatedResume.PATCH, '/api/updated-resume', 'PATCH', bad),
      ];
      for (const response of responses) {
        const text = await response.text();
        expect(response.status, `${JSON.stringify(bad)}: ${text}`).toBe(400);
        const body = JSON.parse(text);
        expect(['BAD_REQUEST', 'VALIDATION']).toContain(body.error.code);
        assertCleanError({ status: response.status, body, text, headers: response.headers });
      }
    }
  });

  it('arrays, numbers, null and strings where an object is expected are 400 VALIDATION', async () => {
    const a = await setupBaseline();
    for (const body of [[], [{ section: 'SKILLS', text: 'x' }], 42, null, 'x', true]) {
      const res = await a.client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: body });
      // `null` serializes to "null" and parses to null.
      expect(res.status, `${JSON.stringify(body)}: ${res.text}`).toBe(400);
      assertCleanError(res);
      const req = await a.client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: body });
      expect(req.status, req.text).toBe(400);
      const paste = await a.client.call(routes.jobDoc.POST, '/api/documents/job', { method: 'POST', json: body });
      expect(paste.status, paste.text).toBe(400);
    }
  });

  it('__proto__ and constructor keys do not pollute prototypes or reach the database', async () => {
    const a = await setupBaseline();
    const payloads = [
      '{"section":"SKILLS","text":"Rust","__proto__":{"polluted":"yes"}}',
      '{"section":"SKILLS","text":"Zig","constructor":{"prototype":{"polluted":"yes"}}}',
      '{"__proto__":{"section":"SKILLS","text":"Proto only"}}',
    ];
    for (const payload of payloads) {
      const res = await routes.entries.POST(
        new NextRequest('http://localhost/api/resume-entries', {
          method: 'POST',
          body: payload,
          headers: { cookie: `rt_session=${a.client.cookie}`, 'content-type': 'application/json' },
        }),
      );
      expect([201, 400]).toContain(res.status);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined();
    const texts = (await a.client.workspace()).body.resumeEntries.map((e) => e.text);
    expect(texts).not.toContain('Proto only');
    expect(await dumpDatabase()).not.toContain('polluted');
  });

  it('quotes, SQL fragments and path separators in every text field are stored verbatim and harmless', async () => {
    const a = await setupBaseline();
    const before = await prisma.session.count();
    for (const text of NASTY) {
      const e = await a.client.call<{ entry: { id: string; text: string } }>(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text } });
      expect(e.status, e.text).toBe(201);
      expect(e.body.entry.text).toBe(text.trim());
      const c = await a.client.call<{ course: { code: string; title: string } }>(routes.courses.POST, '/api/courses', {
        method: 'POST',
        json: { code: 'CS 1', title: text, term: text, grade: 'A' },
      });
      expect([201, 400], c.text).toContain(c.status);
      assertCleanError(c);
      const r = await a.client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text, priority: 'PREFERRED' } });
      expect(r.status, r.text).toBe(201);
      const j = await a.client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: text, company: text } });
      expect(j.status, j.text).toBe(200);
    }
    // Tables are intact and no other session appeared or vanished.
    expect(await prisma.session.count()).toBe(before);
    expect(await prisma.resumeEntry.count()).toBeGreaterThan(0);
    const ws = (await a.client.workspace()).body;
    for (const text of NASTY) expect(ws.resumeEntries.map((x) => x.text)).toContain(text.trim());
  });

  it('a huge JSON body is refused with a validation error, not a crash', async () => {
    const a = await setupBaseline();
    const huge = 'x'.repeat(2_000_000);
    const entry = await a.client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: huge } });
    expectError(entry, 400, 'VALIDATION');
    expect(entry.text.length).toBeLessThan(2000);
    const paste = await a.client.paste(huge);
    expect(paste.status).toBe(400);
    expect(paste.text.length).toBeLessThan(2000);
    const many = await a.client.call(routes.updatedResume.PATCH, '/api/updated-resume', {
      method: 'PATCH',
      json: { content: { header: Array.from({ length: 100_000 }, () => 'x'), sections: [] } },
    });
    expect(many.status).toBeGreaterThanOrEqual(400);
    expect(many.status).toBeLessThan(500);
  });

  it('JSON sent to an upload route and multipart sent to a JSON route are refused cleanly', async () => {
    const a = await setupBaseline();
    const json = await a.client.call(routes.resume.POST, '/api/documents/resume', { method: 'POST', json: { file: 'resume_A.pdf' } });
    expectError(json, 400, 'NO_FILE');
    const tr = await a.client.call(routes.transcript.POST, '/api/documents/transcript', { method: 'POST', json: { file: 'x' } });
    expectError(tr, 400, 'NO_FILE');
    const form = new FormData();
    form.append('section', 'SKILLS');
    form.append('text', 'x');
    const mp = await a.client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', form });
    expect(mp.status).toBe(400);
    assertCleanError(mp);
    // The baseline survives every refusal.
    expect((await a.client.workspace()).body.resumeEntries.length).toBe(a.entries.length);
  });

  it('a file field sent as a string, or under another field name, is NO_FILE', async () => {
    const a = await setupBaseline();
    const form = new FormData();
    form.append('file', '/etc/passwd');
    expectError(await a.client.call(routes.resume.POST, '/api/documents/resume', { method: 'POST', form }), 400, 'NO_FILE');
    const other = new FormData();
    other.append('upload', new File([new Uint8Array(readFixture('resume_A.pdf'))], 'resume_A.pdf'));
    expectError(await a.client.call(routes.resume.POST, '/api/documents/resume', { method: 'POST', form: other }), 400, 'NO_FILE');
  });

  it('route modules export only the documented HTTP methods (Next answers 405 for the rest)', () => {
    const expected: Record<string, string[]> = {
      session: ['DELETE', 'GET', 'POST'],
      resume: ['POST'],
      resumeOriginal: ['GET'],
      transcript: ['POST'],
      jobDoc: ['POST'],
      extracted: ['GET'],
      entries: ['POST'],
      entry: ['DELETE', 'PATCH'],
      courses: ['POST'],
      course: ['DELETE', 'PATCH'],
      job: ['PATCH'],
      requirements: ['POST'],
      requirement: ['DELETE', 'PATCH'],
      analysis: ['GET', 'POST'],
      analysisId: ['GET'],
      recommendation: ['PATCH'],
      project: ['PATCH'],
      regenerate: ['POST'],
      updatedResume: ['GET', 'PATCH', 'POST'],
      docx: ['GET'],
      pdf: ['GET'],
      testControl: ['POST'],
    };
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
    for (const [name, mod] of Object.entries(routes)) {
      const exported = methods.filter((m) => typeof (mod as Record<string, unknown>)[m] === 'function').sort();
      expect(exported, name).toEqual(expected[name]);
      expect((mod as Record<string, unknown>).dynamic, name).toBe('force-dynamic');
      expect((mod as Record<string, unknown>).runtime, name).toBe('nodejs');
    }
  });
});

/* ------------------------------------------------------------------ */
/* Test control route                                                   */
/* ------------------------------------------------------------------ */

describe('test control route', () => {
  it('answers 404 and changes nothing unless RT_TEST_MODE=1', async () => {
    const a = await fullSession();
    const saved = process.env.RT_TEST_MODE;
    try {
      for (const value of [undefined, '0', 'true', 'yes', '']) {
        if (value === undefined) delete process.env.RT_TEST_MODE;
        else process.env.RT_TEST_MODE = value;
        const res = await a.client.testControl({ scenario: 'fail-always', runCleanupAt: new Date(Date.now() + 100 * HOUR).toISOString(), setLastActivityAt: new Date(0).toISOString() });
        expectError(res, 404, 'NOT_FOUND');
        // Even invalid bodies are 404, so the route's existence is not revealed.
        expectError(await a.client.testControl({ scenario: 'explode' }), 404, 'NOT_FOUND');
        expectError(await new Client().testControl({}), 404, 'NOT_FOUND');
      }
    } finally {
      process.env.RT_TEST_MODE = saved;
    }
    expect(await prisma.session.count({ where: { id: a.sessionId } })).toBe(1);
    const row = await prisma.session.findUnique({ where: { id: a.sessionId } });
    expect(row!.lastActivityAt.getTime()).toBeGreaterThan(Date.now() - HOUR);
  });

  it('setLastActivityAt only ever changes the caller\'s own session', async () => {
    const a = await fullSession();
    const b = await fullSession();
    const res = await b.client.testControl({ setLastActivityAt: new Date(Date.now() - 2 * HOUR).toISOString() });
    expect(res.status, res.text).toBe(200);
    const rowA = await prisma.session.findUnique({ where: { id: a.sessionId } });
    expect(rowA!.lastActivityAt.getTime()).toBeGreaterThan(Date.now() - HOUR);
  });
});

/* ------------------------------------------------------------------ */
/* Storage and caching                                                  */
/* ------------------------------------------------------------------ */

describe('private storage', () => {
  it('stored files live outside public/ and the app folder tree that Next serves, under random names', async () => {
    const a = await fullSession();
    const publicDir = path.resolve(process.cwd(), 'public');
    expect(config.storageDir.startsWith(publicDir + path.sep)).toBe(false);
    expect(config.storageDir.startsWith(path.resolve(process.cwd(), 'src') + path.sep)).toBe(false);
    expect(config.storageDir.startsWith(path.resolve(process.cwd(), '.next') + path.sep)).toBe(false);
    const files = readdirSync(path.join(config.storageDir, a.sessionId));
    expect(files.length).toBe(2); // resume + job posting; the transcript is never written
    for (const f of files) {
      expect(f).toMatch(/^[a-f0-9]{32}\.(pdf|docx|txt)$/);
      expect(f).not.toMatch(/resume_A|job_A|transcript/);
    }
    // The stored names never leave the server.
    const docs = await prisma.document.findMany({ where: { sessionId: a.sessionId } });
    const names = docs.map((d) => d.storedName).filter(Boolean) as string[];
    expect(names.length).toBe(2);
    for (const body of a.client.bodies) for (const n of names) expect(body).not.toContain(n);
  });

  it('a file name that is a path is display-only: nothing is written outside the session folder', async () => {
    const c = new Client();
    const { body } = await c.start();
    const evil = '../../../../../tmp/rt-evil-probe.pdf';
    const res = await c.upload<{ document: { originalName: string } }>('resume', evil, readFixture('resume_A.pdf'));
    expect(res.status, res.text).toBe(200);
    expect(existsSync('/tmp/rt-evil-probe.pdf')).toBe(false);
    expect(existsSync(path.resolve(config.storageDir, evil))).toBe(false);
    const files = readdirSync(path.join(config.storageDir, body.sessionId));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[a-f0-9]{32}\.pdf$/);
    // The original download uses a fixed name, never the client's path.
    const dl = await c.call(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toBe('attachment; filename="original-resume.pdf"');
    expect(Buffer.compare(dl.body as Buffer, readFixture('resume_A.pdf'))).toBe(0);
  });

  it('a file name with quotes and CRLF cannot inject headers or break error bodies', async () => {
    const c = new Client();
    await c.start();
    const res = await c.upload('resume', 'a"\r\nSet-Cookie: x=1\r\n.exe', Buffer.from('MZ binary'));
    expect(res.status).toBe(415);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('x=1');
    expect(() => JSON.parse(res.text)).not.toThrow();
    assertCleanError(res);
  });

  it('a transcript file name holding a student ID is never stored', async () => {
    const c = new Client();
    const { body } = await c.start();
    const res = await c.upload('transcript', 'transcript_123456789_2002-01-02.pdf', readFixture('transcript_A.pdf'));
    expect(res.status, res.text).toBe(200);
    const dump = await dumpDatabase();
    for (const p of PII) expect(dump).not.toContain(p);
    expect(existsSync(path.join(config.storageDir, body.sessionId))).toBe(false);
  });
});

describe('cache headers', () => {
  it('every private JSON response and download is Cache-Control: no-store', async () => {
    const a = await fullSession();
    const responses: [string, Result][] = [
      ['session', await a.client.workspace()],
      ['extracted', await a.client.call(routes.extracted.GET, '/api/extracted')],
      ['analysis', await a.client.analysis()],
      ['analysis id', await a.client.call(routes.analysisId.GET, `/api/analysis/${a.analysis.id}`, { id: a.analysis.id })],
      ['updated resume', await a.client.call(routes.updatedResume.GET, '/api/updated-resume')],
      ['original', await a.client.call(routes.resumeOriginal.GET, '/api/documents/resume/original')],
      ['docx', await a.client.call(routes.docx.GET, '/api/updated-resume/docx')],
      ['pdf', await a.client.call(routes.pdf.GET, '/api/updated-resume/pdf')],
      ['upload', await a.client.uploadFixture('job', 'job_A.txt')],
    ];
    for (const [name, res] of responses) {
      expect(res.status, `${name}: ${res.text.slice(0, 200)}`).toBeLessThan(300);
      expect(res.headers.get('cache-control'), name).toMatch(/no-store/);
    }
    for (const [name, res] of responses.slice(5, 8)) {
      expect(res.headers.get('content-disposition'), name).toMatch(/^attachment;/);
      expect(res.headers.get('x-content-type-options'), name).toBe('nosniff');
    }
  });

  it('a new session response (which carries the cookie) is not cacheable', async () => {
    const res = await new Client().start();
    expect(res.headers.get('cache-control')).toMatch(/no-store/);
  });
});

/* ------------------------------------------------------------------ */
/* Delete My Data                                                       */
/* ------------------------------------------------------------------ */

describe('Delete My Data', () => {
  it('removes every row in every table and every file, and nothing of other sessions', async () => {
    const other = await fullSession();
    const otherRows = await sessionRowsAnywhere(other.sessionId);
    const a = await fullSession();
    await a.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(await sessionRowsAnywhere(a.sessionId)).toBe(0);
    expect(await orphanRows()).toBe(0);
    expect(existsSync(path.join(config.storageDir, a.sessionId))).toBe(false);
    expect(await sessionRowsAnywhere(other.sessionId)).toBe(otherRows);
    // Deleting twice is still fine.
    const again = await a.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(again.status).toBe(200);
  });

  it('while an analysis is running: nothing is written afterwards and the old cookie is dead', async () => {
    const a = await setupBaseline();
    const sessionId = (await a.client.workspace()).body.sessionId;
    await a.client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 250 } });
    const started = await a.client.startAnalysis();
    expect(started.status, started.text).toBe(202);
    const old = a.client.cookie;
    const del = await a.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    expect(del.status).toBe(200);
    await waitForAnalysisRun(started.body.analysis.id);
    expect(await sessionRowsAnywhere(sessionId)).toBe(0);
    expect(await orphanRows()).toBe(0);
    expect(existsSync(path.join(config.storageDir, sessionId))).toBe(false);
    const c = new Client();
    c.cookie = old;
    expectError(await c.analysis(), 401, 'NO_SESSION');
    expectError(await c.call(routes.analysisId.GET, `/api/analysis/${started.body.analysis.id}`, { id: started.body.analysis.id }), 401, 'NO_SESSION');
  });

  it('an upload racing with Delete My Data leaves no file or row behind', async () => {
    const a = new Client();
    const { body } = await a.start();
    const upload = a.uploadFixture('resume', 'resume_A.pdf');
    const del = new Client();
    del.cookie = a.cookie;
    await del.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    await upload.catch(() => undefined);
    const dir = path.join(config.storageDir, body.sessionId);
    expect(await sessionRowsAnywhere(body.sessionId)).toBe(0);
    // No uploaded bytes survive: a file saved before the delete is removed when its transaction fails.
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });

  it('an upload racing with Delete My Data answers a clean error, never a raw database error', async () => {
    const a = new Client();
    await a.start();
    const upload = a.uploadFixture('resume', 'resume_A.pdf');
    const del = new Client();
    del.cookie = a.cookie;
    await del.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    const res = await upload;
    if (res.status >= 400) assertCleanError(res);
  });
});

/* ------------------------------------------------------------------ */
/* Retention boundary                                                   */
/* ------------------------------------------------------------------ */

describe('24-hour retention boundary (TC-056)', () => {
  async function idleSession() {
    const s = await fullSession();
    const last = new Date(Date.now() - HOUR);
    await prisma.session.update({ where: { id: s.sessionId }, data: { lastActivityAt: last } });
    return { ...s, last };
  }

  it('keeps a session at 23 h 59 min 59.999 s idle, with its files', async () => {
    const s = await idleSession();
    await cleanupExpiredSessions(new Date(s.last.getTime() + 24 * HOUR - 1));
    expect(await prisma.session.count({ where: { id: s.sessionId } })).toBe(1);
    expect(existsSync(path.join(config.storageDir, s.sessionId))).toBe(true);
  });

  it('removes a session idle 24 h plus one millisecond, with every row and file', async () => {
    const s = await idleSession();
    await cleanupExpiredSessions(new Date(s.last.getTime() + 24 * HOUR + 1));
    expect(await sessionRowsAnywhere(s.sessionId)).toBe(0);
    expect(await orphanRows()).toBe(0);
    expect(existsSync(path.join(config.storageDir, s.sessionId))).toBe(false);
  });

  // Exactly 24 h is the last moment a session is still kept: ARCHITECTURE.md says retention removes
  // sessions "older than config.retentionMs", and FR-42 / TC-056 say removed "after" 24 hours.
  it('keeps a session idle exactly 24 h (removal is strictly after 24 h, TC-056)', async () => {
    const s = await idleSession();
    await cleanupExpiredSessions(new Date(s.last.getTime() + 24 * HOUR));
    expect(await prisma.session.count({ where: { id: s.sessionId } })).toBe(1);
    expect(existsSync(path.join(config.storageDir, s.sessionId))).toBe(true);
  });

  it('a request from a session idle exactly 24 h is still served (removal is strictly after 24 h)', async () => {
    const s = await idleSession();
    const req = new NextRequest('http://localhost/api/session', { headers: { cookie: `rt_session=${s.client.cookie}` } });
    const session = await getSession(req, new Date(s.last.getTime() + 24 * HOUR));
    expect(session?.id).toBe(s.sessionId);
  });

  it('getSession at 24 h + 1 ms deletes the session and its files instead of returning it', async () => {
    const s = await idleSession();
    const req = new NextRequest('http://localhost/api/session', { headers: { cookie: `rt_session=${s.client.cookie}` } });
    expect(await getSession(req, new Date(s.last.getTime() + 24 * HOUR + 1))).toBeNull();
    expect(await sessionRowsAnywhere(s.sessionId)).toBe(0);
    expect(existsSync(path.join(config.storageDir, s.sessionId))).toBe(false);
  });

  it('the sweep removes only expired sessions, not fresh ones', async () => {
    const old = await idleSession();
    const fresh = await fullSession();
    await cleanupExpiredSessions(new Date(old.last.getTime() + 24 * HOUR + 1));
    expect(await prisma.session.count({ where: { id: old.sessionId } })).toBe(0);
    expect(await prisma.session.count({ where: { id: fresh.sessionId } })).toBe(1);
    expect(existsSync(path.join(config.storageDir, fresh.sessionId))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Logging                                                              */
/* ------------------------------------------------------------------ */

describe('console output', () => {
  it('a full run, including error paths, never logs document text, wording or personal data', async () => {
    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(' '));
      }),
    );
    try {
      const s = await fullSession();
      const ideas = s.analysis.projectIdeas;
      await s.client.patchProject(ideas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
      await s.client.call(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' });
      await s.client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
      await s.client.call(routes.docx.GET, '/api/updated-resume/docx');
      await s.client.call(routes.pdf.GET, '/api/updated-resume/pdf');
      // Error paths that carry document text.
      await s.client.upload('resume', 'secret-resume.pdf', Buffer.from('NOT A PDF Weather Dashboard 123456789'));
      await s.client.upload('transcript', 'bad.pdf', await makeTextPdf('Alex Chen\nStudent ID: 123456789'));
      await s.client.paste('Required: Python. Home address: 100 Example Street');
      await s.client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'NOPE', text: 'Weather Dashboard secret' } });
      await s.client.testControl({ scenario: 'fail-always' });
      await s.client.call(routes.entry.PATCH, `/api/resume-entries/${s.entries[1].id}`, { method: 'PATCH', id: s.entries[1].id, json: { text: 'Java' } });
      const started = await s.client.startAnalysis();
      if (started.status === 202) await waitForAnalysisRun(started.body.analysis.id);
      await s.client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const all = logged.join('\n');
    const secrets = [
      ...PII,
      'Alex Chen',
      'Weather Dashboard',
      'Embedded Systems',
      'Embedded Software Intern',
      'Acme Devices',
      'sensor logger',
      'Digital Logic',
      'Test Intern',
      'NOT A PDF',
      'secret-resume',
      'Java',
    ];
    for (const secret of secrets) expect(all, `logged "${secret}"`).not.toContain(secret);
  });

  it('an unexpected error logs only its type and answers a clean 500', async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    const original = prisma.resumeEntry.findMany;
    try {
      const c = new Client();
      await c.start();
      (prisma.resumeEntry as unknown as { findMany: unknown }).findMany = () => {
        throw new Error(`at /Users/x/secret.ts:1 SELECT * FROM ResumeEntry WHERE text = 'Weather Dashboard'`);
      };
      const res = await c.workspace();
      expect(res.status).toBe(500);
      expect((res.body as unknown as { error: { code: string } }).error.code).toBe('INTERNAL');
      assertCleanError(res);
      expect(res.text).not.toContain('Weather Dashboard');
    } finally {
      (prisma.resumeEntry as unknown as { findMany: unknown }).findMany = original;
      spy.mockRestore();
    }
    expect(logged.join('\n')).not.toMatch(/Weather Dashboard|SELECT|secret\.ts/);
  });
});

/* ------------------------------------------------------------------ */
/* Stored data hygiene                                                  */
/* ------------------------------------------------------------------ */

describe('stored data hygiene', () => {
  it('after a full run no table holds the student ID, birth date or home address', async () => {
    await fullSession();
    const dump = await dumpDatabase();
    for (const p of PII) expect(dump).not.toContain(p);
  });

  it('every response body of a full run is free of PII and server paths', async () => {
    const s = await fullSession();
    for (const body of s.client.bodies) {
      for (const p of PII) expect(body).not.toContain(p);
      expect(body).not.toContain(config.storageDir);
      expect(body).not.toContain(process.cwd());
    }
    const ws: WorkspaceDTO = s.workspace;
    expect(ws.documents.transcript?.originalName).not.toMatch(/123456789/);
  });
});
