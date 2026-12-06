/**
 * Adversarial probes of the review workflow (FR-27 to FR-36, FR-41), through the API.
 * Every probe stays as a regression test; probes that expose a defect are it.fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setMockScenario } from '@/lib/ai';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { getServerAiProvider } from '@/lib/server/provider';
import type { AnalysisDTO, ProjectIdeaDTO, ProjectStatus, RecStatus, RecommendationDTO, UpdatedResumeDTO } from '@/lib/types';
import { makeTextPdf } from '../fixtures/helpers';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(() => {
  vi.restoreAllMocks();
  resetTestState();
});

type RegenRes = { projectIdeas: ProjectIdeaDTO[]; projectNote: string | null };
const regenerate = (client: Client) => client.call<RegenRes>(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' });
const createResume = (client: Client) =>
  client.call<{ updatedResume: UpdatedResumeDTO }>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });

async function analysed(options?: Parameters<typeof setupBaseline>[0]) {
  const baseline = await setupBaseline(options);
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  return { ...baseline, analysis };
}

async function current(client: Client): Promise<AnalysisDTO> {
  const res = await client.analysis();
  expect(res.status, res.text).toBe(200);
  return res.body.analysis as AnalysisDTO;
}

/** Counts and canCreateResume must always agree with the item statuses. */
function expectConsistent(a: AnalysisDTO) {
  const recCounts: Record<RecStatus, number> = { PENDING: 0, ACCEPTED: 0, REJECTED: 0 };
  for (const r of a.recommendations) recCounts[r.status] += 1;
  const projCounts: Record<ProjectStatus, number> = { PENDING: 0, PLANNED: 0, REJECTED: 0, COMPLETED: 0 };
  for (const p of a.projectIdeas) projCounts[p.status] += 1;
  expect(a.counts.recommendations).toEqual(recCounts);
  expect(a.counts.projects).toEqual(projCounts);
  expect(a.canCreateResume).toBe(!a.stale && (recCounts.ACCEPTED > 0 || projCounts.COMPLETED > 0));
}

const active = (ideas: ProjectIdeaDTO[]) => ideas.filter((i) => i.status !== 'REJECTED');
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------------ */
/* Recommendation transitions                                          */
/* ------------------------------------------------------------------ */

describe('recommendation transitions', () => {
  const moves: [string, Record<string, unknown>, RecStatus][] = [
    ['pending', { status: 'PENDING' }, 'PENDING'],
    ['accepted', { status: 'ACCEPTED', affirmed: true }, 'ACCEPTED'],
    ['rejected', { status: 'REJECTED' }, 'REJECTED'],
  ];

  it('every ordered pair of statuses (including repeats) works, and counts follow every step', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    for (const [, fromJson, from] of moves) {
      for (const [, toJson, to] of moves) {
        const a = await client.patchRecommendation(rec.id, fromJson);
        expect(a.status, a.text).toBe(200);
        expect(a.body.recommendation.status).toBe(from);
        const b = await client.patchRecommendation(rec.id, toJson);
        expect(b.status, b.text).toBe(200);
        expect(b.body.recommendation.status).toBe(to);
        const now = await current(client);
        expect(now.recommendations.find((r) => r.id === rec.id)!.status).toBe(to);
        expectConsistent(now);
      }
    }
  });

  it('leaving Accepted clears the stored affirmation; accepting again sets it', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    expect((await prisma.recommendation.findUnique({ where: { id: rec.id } }))!.affirmedAt).not.toBeNull();
    await client.patchRecommendation(rec.id, { status: 'REJECTED' });
    expect((await prisma.recommendation.findUnique({ where: { id: rec.id } }))!.affirmedAt).toBeNull();
    await client.patchRecommendation(rec.id, { status: 'PENDING' });
    expect((await prisma.recommendation.findUnique({ where: { id: rec.id } }))!.affirmedAt).toBeNull();
    // Re-accepting from Rejected still needs the box.
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED' }), 400, 'AFFIRMATION_REQUIRED');
  });

  it('accepting everything then rejecting everything: counts and canCreateResume follow', async () => {
    const { client, analysis } = await analysed();
    for (const rec of analysis.recommendations) await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    let now = await current(client);
    expect(now.counts.recommendations.ACCEPTED).toBe(analysis.recommendations.length);
    expect(now.canCreateResume).toBe(true);
    for (const rec of analysis.recommendations) await client.patchRecommendation(rec.id, { status: 'REJECTED' });
    now = await current(client);
    expect(now.counts.recommendations.REJECTED).toBe(analysis.recommendations.length);
    expect(now.canCreateResume).toBe(false);
    expectConsistent(now);
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
  });

  it('a status change on one recommendation leaves every other recommendation untouched', async () => {
    const { client, analysis } = await analysed();
    const [first, ...rest] = analysis.recommendations;
    await client.patchRecommendation(first.id, { status: 'ACCEPTED', affirmed: true, wording: 'Embedded development' });
    const now = await current(client);
    for (const r of rest) expect(now.recommendations.find((x) => x.id === r.id)).toEqual(r);
  });

  it('accepting does not change the rank order or the suggested wording', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[analysis.recommendations.length - 1];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true, wording: 'My own words' });
    const now = await current(client);
    expect(now.recommendations.map((r) => r.id)).toEqual(analysis.recommendations.map((r) => r.id));
    const after = now.recommendations.find((r) => r.id === rec.id)!;
    expect(after.suggestedWording).toBe(rec.suggestedWording);
    expect(after.wording).toBe('My own words');
  });
});

/* ------------------------------------------------------------------ */
/* Recommendation payloads                                             */
/* ------------------------------------------------------------------ */

describe('recommendation payload validation', () => {
  it('missing or non-true affirmation is refused and changes nothing (wording included)', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    for (const json of [
      { status: 'ACCEPTED' },
      { status: 'ACCEPTED', affirmed: false },
      { status: 'ACCEPTED', wording: 'Changed while refusing' },
    ]) {
      expectError(await client.patchRecommendation(rec.id, json), 400, 'AFFIRMATION_REQUIRED');
    }
    const now = (await current(client)).recommendations.find((r) => r.id === rec.id)!;
    expect(now.status).toBe('PENDING');
    expect(now.wording).toBe(rec.wording);
  });

  it('wrong types are refused with VALIDATION and change nothing', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    for (const json of [
      { status: 'ACCEPTED', affirmed: 'true' },
      { status: 'ACCEPTED', affirmed: 1 },
      { status: 'ACCEPTED', affirmed: null },
      { status: 1 },
      { status: null },
      { status: 'accepted', affirmed: true },
      { status: 'COMPLETED' },
      { status: 'PLANNED' },
      { status: '' },
      { wording: 5 },
      { wording: null },
      { wording: ['a'] },
      [],
      'ACCEPTED',
      42,
    ]) {
      const res = await client.patchRecommendation(rec.id, json);
      expectError(res, 400, 'VALIDATION');
    }
    const now = (await current(client)).recommendations.find((r) => r.id === rec.id)!;
    expect(now).toEqual(rec);
  });

  it('invalid JSON is refused with BAD_REQUEST', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const res = await client.call(routes.recommendation.PATCH, `/api/recommendations/${rec.id}`, {
      method: 'PATCH',
      id: rec.id,
      headers: { 'content-type': 'application/json' },
      // Raw invalid body through a FormData-less path: build the request by hand.
    });
    // An empty body counts as {} (no-op).
    expect(res.status).toBe(200);
    const { NextRequest } = await import('next/server');
    const raw = new NextRequest(`http://localhost/api/recommendations/${rec.id}`, {
      method: 'PATCH',
      headers: { cookie: `rt_session=${client.cookie}`, 'content-type': 'application/json' },
      body: '{"status": "ACCEPTED",',
    });
    const response = await routes.recommendation.PATCH(raw, { params: Promise.resolve({ id: rec.id }) });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('BAD_REQUEST');
  });

  it('an empty object is a harmless no-op', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const res = await client.patchRecommendation(rec.id, {});
    expect(res.status, res.text).toBe(200);
    expect(res.body.recommendation.status).toBe('PENDING');
    expect(res.body.recommendation.wording).toBe(rec.wording);
  });

  it('extra fields are ignored: rank, evidence, section, status-only fields cannot be forged', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const res = await client.patchRecommendation(rec.id, {
      status: 'REJECTED',
      rank: 99,
      section: 'PROJECTS',
      evidence: [],
      suggestedWording: 'forged',
      affirmedAt: '2020-01-01T00:00:00Z',
      id: 'other',
      analysisId: 'other',
    });
    expect(res.status, res.text).toBe(200);
    const now = (await current(client)).recommendations.find((r) => r.id === rec.id)!;
    expect(now).toEqual({ ...rec, status: 'REJECTED' });
  });

  it('an unknown id, a project id and another session\'s id are all 404', async () => {
    const { client, analysis } = await analysed();
    const other = await analysed();
    expectError(await client.patchRecommendation('nope', { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await client.patchRecommendation(analysis.projectIdeas[0].id, { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await client.patchRecommendation(other.analysis.recommendations[0].id, { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await client.patchProject(analysis.recommendations[0].id, { status: 'PLANNED' }), 404, 'NOT_FOUND');
    expectError(await client.patchProject(other.analysis.projectIdeas[0].id, { status: 'PLANNED' }), 404, 'NOT_FOUND');
    // The other session's items are untouched.
    const theirs = await current(other.client);
    expect(theirs.recommendations[0].status).toBe('PENDING');
    expect(theirs.projectIdeas[0].status).toBe('PENDING');
  });

  it('without a session cookie review actions are refused', async () => {
    const { analysis } = await analysed();
    const stranger = new Client();
    const res = await stranger.patchRecommendation(analysis.recommendations[0].id, { status: 'REJECTED' });
    expect(res.status).toBe(401);
    const res2 = await regenerate(stranger);
    expect(res2.status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* Wording boundaries                                                  */
/* ------------------------------------------------------------------ */

describe('recommendation wording boundaries (FR-33)', () => {
  const cases: [string, string, 'ok' | 'TEXT_BLANK' | 'TEXT_TOO_LONG', string?][] = [
    ['0 characters', '', 'TEXT_BLANK'],
    ['whitespace only', ' \t\n  ', 'TEXT_BLANK'],
    ['1 character', 'P', 'ok', 'P'],
    ['300 characters', 'a'.repeat(300), 'ok', 'a'.repeat(300)],
    ['301 characters', 'a'.repeat(301), 'TEXT_TOO_LONG'],
    ['300 after trimming surrounding spaces', `  ${'b'.repeat(300)}  `, 'ok', 'b'.repeat(300)],
    ['emoji (150 x 2 UTF-16 units = 300)', '\u{1F600}'.repeat(150), 'ok', '\u{1F600}'.repeat(150)],
    ['combining characters (150 x e + U+0301)', 'é'.repeat(150), 'ok', 'é'.repeat(150)],
    ['combining characters over the limit', 'é'.repeat(151), 'TEXT_TOO_LONG'],
  ];

  it.each(cases)('%s', async (_name, wording, expected, saved) => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const res = await client.patchRecommendation(rec.id, { wording });
    if (expected === 'ok') {
      expect(res.status, res.text).toBe(200);
      expect(res.body.recommendation.wording).toBe(saved);
    } else {
      const error = expectError(res, 400, expected);
      if (expected === 'TEXT_TOO_LONG') expect(error.action).toContain('300');
      const now = (await current(client)).recommendations.find((r) => r.id === rec.id)!;
      expect(now.wording).toBe(rec.wording);
    }
  });

  it('wording with newlines is saved, and the updated resume keeps it on one line', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    const res = await client.patchRecommendation(rec.id, { wording: 'Embedded\ndevelopment\r\nfirmware', status: 'ACCEPTED', affirmed: true });
    expect(res.status, res.text).toBe(200);
    const resume = await createResume(client);
    expect(resume.status, resume.text).toBe(201);
    const added = resume.body.updatedResume.content.sections.flatMap((s) => s.items).filter((i) => i.added);
    expect(added.length).toBe(1);
    expect(added[0].text).not.toMatch(/[\r\n]/);
    expect(added[0].text).toContain('Embedded development firmware');
  });

  it('wording can be edited in every status, and the status is kept', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    for (const [json, status] of [
      [{}, 'PENDING'],
      [{ status: 'ACCEPTED', affirmed: true }, 'ACCEPTED'],
      [{ status: 'REJECTED' }, 'REJECTED'],
    ] as const) {
      await client.patchRecommendation(rec.id, json);
      const res = await client.patchRecommendation(rec.id, { wording: `Edited while ${status}` });
      expect(res.status, res.text).toBe(200);
      expect(res.body.recommendation.status).toBe(status);
      expect(res.body.recommendation.wording).toBe(`Edited while ${status}`);
    }
  });

  it('an over-long wording sent with a valid accept is refused as a whole (status not changed)', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true, wording: 'x'.repeat(301) }), 400, 'TEXT_TOO_LONG');
    expectError(await client.patchRecommendation(rec.id, { status: 'REJECTED', wording: '   ' }), 400, 'TEXT_BLANK');
    const now = await current(client);
    expect(now.recommendations.find((r) => r.id === rec.id)!.status).toBe('PENDING');
    expect(now.canCreateResume).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Project idea transitions and payloads                               */
/* ------------------------------------------------------------------ */

describe('project idea transitions (FR-31, FR-34)', () => {
  const complete = { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' };
  const moves: [Record<string, unknown>, ProjectStatus][] = [
    [{ status: 'PENDING' }, 'PENDING'],
    [{ status: 'PLANNED' }, 'PLANNED'],
    [{ status: 'REJECTED' }, 'REJECTED'],
    [complete, 'COMPLETED'],
  ];

  it('every ordered pair of statuses (including repeats) works; counts follow; leaving Completed clears it', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    for (const [fromJson, from] of moves) {
      for (const [toJson, to] of moves) {
        const a = await client.patchProject(idea.id, fromJson);
        expect(a.status, a.text).toBe(200);
        expect(a.body.project.status).toBe(from);
        const b = await client.patchProject(idea.id, toJson);
        expect(b.status, b.text).toBe(200);
        expect(b.body.project.status).toBe(to);
        if (to === 'COMPLETED') {
          expect(b.body.project.completedDescription).toBe('Built a Python sensor logger.');
          expect(b.body.project.label).not.toBe('Suggested - Not Completed');
        } else {
          expect(b.body.project.completedDescription).toBeNull();
          expect(b.body.project.label).toBe('Suggested - Not Completed');
          const row = await prisma.projectIdea.findUnique({ where: { id: idea.id } });
          expect(row!.confirmedAt).toBeNull();
        }
        expectConsistent(await current(client));
      }
    }
  });

  it('completion needs confirmed === true and a description; nothing changes on refusal', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    for (const [json, code] of [
      [{ status: 'COMPLETED' }, 'COMPLETION_CONFIRMATION_REQUIRED'],
      [{ status: 'COMPLETED', confirmed: false, description: 'Built it.' }, 'COMPLETION_CONFIRMATION_REQUIRED'],
      [{ status: 'COMPLETED', description: 'Built it.' }, 'COMPLETION_CONFIRMATION_REQUIRED'],
      [{ status: 'COMPLETED', confirmed: true }, 'DESCRIPTION_REQUIRED'],
      [{ status: 'COMPLETED', confirmed: true, description: '' }, 'DESCRIPTION_REQUIRED'],
      [{ status: 'COMPLETED', confirmed: true, description: ' \n\t ' }, 'DESCRIPTION_REQUIRED'],
      [{ status: 'COMPLETED', confirmed: true, description: 'd'.repeat(301) }, 'TEXT_TOO_LONG'],
    ] as const) {
      const res = await client.patchProject(idea.id, json);
      expect(res.status, res.text).toBe(400);
      expect((res.body as unknown as { error: { code: string } }).error.code).toBe(code);
    }
    const now = await current(client);
    expect(now.projectIdeas.find((p) => p.id === idea.id)!.status).toBe('PENDING');
    expect(now.canCreateResume).toBe(false);
  });

  it('wrong types are VALIDATION errors', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    for (const json of [
      { status: 'COMPLETED', confirmed: 'true', description: 'Built it.' },
      { status: 'COMPLETED', confirmed: 1, description: 'Built it.' },
      { status: 'COMPLETED', confirmed: true, description: 7 },
      { status: 'ACCEPTED' },
      { status: 'completed', confirmed: true, description: 'x' },
      { status: null },
      [],
      true,
    ]) {
      expectError(await client.patchProject(idea.id, json), 400, 'VALIDATION');
    }
    expect((await current(client)).projectIdeas.find((p) => p.id === idea.id)).toEqual(idea);
  });

  it('extra fields cannot forge title, courses, label or completion', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    const res = await client.patchProject(idea.id, {
      status: 'PLANNED',
      title: 'Forged',
      label: 'Completed',
      completedDescription: 'forged',
      courseLabels: [],
      confirmedAt: '2020-01-01T00:00:00Z',
    });
    expect(res.status, res.text).toBe(200);
    expect((await current(client)).projectIdeas.find((p) => p.id === idea.id)).toEqual({ ...idea, status: 'PLANNED' });
  });

  const descriptions: [string, string, 'ok' | 'DESCRIPTION_REQUIRED' | 'TEXT_TOO_LONG', string?][] = [
    ['1 character', 'B', 'ok', 'B'],
    ['300 characters', 'c'.repeat(300), 'ok', 'c'.repeat(300)],
    ['301 characters', 'c'.repeat(301), 'TEXT_TOO_LONG'],
    ['with newlines', 'Built a\nlogger.', 'ok', 'Built a\nlogger.'],
    ['emoji 300 units', '\u{1F680}'.repeat(150), 'ok', '\u{1F680}'.repeat(150)],
    ['combining 302 units', 'ä'.repeat(151), 'TEXT_TOO_LONG'],
  ];
  it.each(descriptions)('completion description: %s', async (_n, description, expected, saved) => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    const res = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description });
    if (expected === 'ok') {
      expect(res.status, res.text).toBe(200);
      expect(res.body.project.completedDescription).toBe(saved);
    } else {
      expectError(res, 400, expected);
    }
  });

  it('a Completed project description can be edited alone, with the same limits, and stays Completed', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, complete);
    const ok = await client.patchProject(idea.id, { description: 'Built a better logger.' });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.project.status).toBe('COMPLETED');
    expect(ok.body.project.completedDescription).toBe('Built a better logger.');
    expectError(await client.patchProject(idea.id, { description: 'x'.repeat(301) }), 400, 'TEXT_TOO_LONG');
    expectError(await client.patchProject(idea.id, { description: '  ' }), 400, 'TEXT_BLANK');
    expect((await current(client)).projectIdeas.find((p) => p.id === idea.id)!.completedDescription).toBe('Built a better logger.');
  });

  it('Planned ideas never count for canCreateResume and never reach the resume', async () => {
    const { client, analysis } = await analysed();
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'PLANNED' });
    let now = await current(client);
    expect(now.canCreateResume).toBe(false);
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
    await client.patchProject(analysis.projectIdeas[0].id, complete);
    now = await current(client);
    expect(now.canCreateResume).toBe(true);
    const resume = await createResume(client);
    expect(resume.status, resume.text).toBe(201);
    const text = JSON.stringify(resume.body.updatedResume.content);
    for (const idea of analysis.projectIdeas.slice(1)) expect(text).not.toContain(idea.title);
  });
});

/* ------------------------------------------------------------------ */
/* Regeneration                                                        */
/* ------------------------------------------------------------------ */

describe('regenerating project ideas (FR-28 to FR-30)', () => {
  it('again and again until nothing new is left: no title repeats, 3 to 5 active or a note, never crashes', async () => {
    const { client, analysis } = await analysed();
    const seen = new Set(analysis.projectIdeas.map((i) => norm(i.title)));
    let ideas = analysis.projectIdeas;
    let exhausted = false;
    for (let round = 0; round < 40 && !exhausted; round++) {
      const res = await regenerate(client);
      expect(res.status, res.text).toBe(200);
      const fresh = res.body.projectIdeas.filter((i) => !ideas.some((old) => old.id === i.id));
      for (const f of fresh) {
        expect(seen.has(norm(f.title)), `repeated title ${f.title}`).toBe(false);
        seen.add(norm(f.title));
        expect(f.label).toBe('Suggested - Not Completed');
        expect(f.courseLabels.length).toBeGreaterThan(0);
        expect(f.requirementTexts.length).toBeGreaterThan(0);
      }
      expect(active(res.body.projectIdeas).length).toBeLessThanOrEqual(5);
      if (active(res.body.projectIdeas).length < 3) expect(res.body.projectNote).toBeTruthy();
      if (fresh.length === 0) {
        exhausted = true;
        expect(res.body.projectNote).toBeTruthy();
        // The previous Pending ideas are kept rather than leaving nothing.
        expect(res.body.projectIdeas.map((i) => i.id)).toEqual(ideas.map((i) => i.id));
      }
      ideas = res.body.projectIdeas;
      expectConsistent(await current(client));
    }
    expect(exhausted).toBe(true);
  });

  it('one more regeneration after exhaustion still keeps the Pending ideas and the note', async () => {
    const { client } = await analysed();
    let last: RegenRes | null = null;
    for (let i = 0; i < 40; i++) {
      const res = await regenerate(client);
      expect(res.status).toBe(200);
      if (last && res.body.projectIdeas.map((p) => p.id).join() === last.projectIdeas.map((p) => p.id).join()) {
        const again = await regenerate(client);
        expect(again.body.projectIdeas.map((p) => p.id)).toEqual(res.body.projectIdeas.map((p) => p.id));
        expect(again.body.projectNote).toBeTruthy();
        expect((await current(client)).projectNote).toBe(again.body.projectNote);
        return;
      }
      last = res.body;
    }
    throw new Error('never exhausted');
  });

  it('with a mix of Pending, Planned, Rejected and Completed only Pending ideas are replaced; others are byte-identical', async () => {
    const { client, analysis } = await analysed();
    const [a, b, c] = analysis.projectIdeas;
    await client.patchProject(a.id, { status: 'PLANNED' });
    await client.patchProject(b.id, { status: 'REJECTED' });
    await client.patchProject(c.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' });
    const before = await current(client);
    const kept = before.projectIdeas.filter((p) => p.status !== 'PENDING');
    for (let round = 0; round < 4; round++) {
      const res = await regenerate(client);
      expect(res.status, res.text).toBe(200);
      for (const k of kept) expect(res.body.projectIdeas.find((p) => p.id === k.id)).toEqual(k);
      const titles = res.body.projectIdeas.filter((p) => p.status !== 'REJECTED' || p.id === b.id).map((p) => norm(p.title));
      expect(titles.filter((t) => t === norm(b.title)).length).toBe(1);
      const act = active(res.body.projectIdeas).length;
      expect(act).toBeLessThanOrEqual(5);
      if (act < 3) expect(res.body.projectNote).toBeTruthy();
      expectConsistent(await current(client));
    }
  });

  it('all ideas Rejected: regeneration tops up to three new ideas and no rejected title returns', async () => {
    const { client, analysis } = await analysed();
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'REJECTED' });
    const rejected = new Set(analysis.projectIdeas.map((i) => norm(i.title)));
    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    const fresh = res.body.projectIdeas.filter((p) => p.status === 'PENDING');
    expect(fresh.length === 0 ? !!res.body.projectNote : fresh.length >= 3 || !!res.body.projectNote).toBe(true);
    for (const f of fresh) expect(rejected.has(norm(f.title))).toBe(false);
    expect(fresh.length).toBeLessThanOrEqual(5);
  });

  it('five kept ideas (Planned/Completed): regeneration adds nothing and keeps 5 active', async () => {
    const { client, analysis } = await analysed();
    // Make sure there are five ideas to keep.
    let ideas = analysis.projectIdeas;
    while (ideas.length < 5) {
      const pending = ideas.filter((i) => i.status === 'PENDING');
      for (const p of pending) await client.patchProject(p.id, { status: 'PLANNED' });
      const res = await regenerate(client);
      ideas = res.body.projectIdeas;
      if (res.body.projectIdeas.every((i) => i.status !== 'PENDING')) break;
    }
    for (const p of ideas.filter((i) => i.status === 'PENDING')) await client.patchProject(p.id, { status: 'PLANNED' });
    const planned = (await current(client)).projectIdeas.filter((i) => i.status === 'PLANNED');
    if (planned.length > 5) {
      // More than five planned is itself a 3-to-5 violation.
      throw new Error(`more than five active ideas: ${planned.length}`);
    }
    const res = await regenerate(client);
    expect(res.status).toBe(200);
    expect(active(res.body.projectIdeas).length).toBe(planned.length);
  });

  it('a rejected idea that is set back to Pending can be replaced, and then never returns', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, { status: 'REJECTED' });
    await client.patchProject(idea.id, { status: 'PENDING' });
    const res = await regenerate(client);
    expect(res.status).toBe(200);
    for (let i = 0; i < 5; i++) {
      const again = await regenerate(client);
      expect(again.body.projectIdeas.filter((p) => norm(p.title) === norm(idea.title)).length).toBeLessThanOrEqual(0);
    }
  });

  it('regeneration never leaves fewer active ideas than it started with while grounded ideas exist (3 to 5 rule)', async () => {
    const { client } = await analysed();
    for (let round = 0; round < 40; round++) {
      const before = active((await current(client)).projectIdeas).length;
      const res = await regenerate(client);
      expect(res.status).toBe(200);
      const after = active(res.body.projectIdeas).length;
      // If at least three ideas were showing, a regeneration must not drop below three.
      if (before >= 3) expect(after, `round ${round}: ${before} -> ${after}; note=${res.body.projectNote}`).toBeGreaterThanOrEqual(3);
      if (res.body.projectNote) break;
    }
  });
});

/* ------------------------------------------------------------------ */
/* Concurrency                                                         */
/* ------------------------------------------------------------------ */

describe('parallel requests', () => {
  it('accept and reject the same recommendation at once: one wins, the row is consistent', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const results = await Promise.all([
      client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true }),
      client.patchRecommendation(rec.id, { status: 'REJECTED' }),
      client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true }),
      client.patchRecommendation(rec.id, { status: 'PENDING' }),
    ]);
    for (const r of results) expect(r.status, r.text).toBe(200);
    const row = (await prisma.recommendation.findUnique({ where: { id: rec.id } }))!;
    expect(row.status === 'ACCEPTED').toBe(row.affirmedAt !== null);
    expectConsistent(await current(client));
  });

  it('every recommendation and project changed in parallel: all land, counts exact', async () => {
    const { client, analysis } = await analysed();
    await Promise.all([
      ...analysis.recommendations.map((r, i) =>
        client.patchRecommendation(r.id, i % 2 ? { status: 'REJECTED' } : { status: 'ACCEPTED', affirmed: true }),
      ),
      ...analysis.projectIdeas.map((p, i) =>
        client.patchProject(p.id, i % 2 ? { status: 'PLANNED' } : { status: 'COMPLETED', confirmed: true, description: `Built idea ${i}.` }),
      ),
    ]);
    const now = await current(client);
    expectConsistent(now);
    expect(now.counts.recommendations.ACCEPTED).toBe(Math.ceil(analysis.recommendations.length / 2));
    expect(now.counts.projects.COMPLETED).toBe(Math.ceil(analysis.projectIdeas.length / 2));
  });

  it('complete and plan the same project at once: the row stays consistent', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await Promise.all([
      client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' }),
      client.patchProject(idea.id, { status: 'PLANNED' }),
      client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built it twice.' }),
    ]);
    const row = (await prisma.projectIdea.findUnique({ where: { id: idea.id } }))!;
    expect(row.status === 'COMPLETED').toBe(row.completedDescription !== null && row.confirmedAt !== null);
  });

  it('three regenerations at once run one at a time: no duplicate titles, at most five active', async () => {
    const { client } = await analysed();
    const results = await Promise.all([regenerate(client), regenerate(client), regenerate(client)]);
    for (const r of results) expect(r.status, r.text).toBe(200);
    const now = await current(client);
    const titles = now.projectIdeas.map((p) => norm(p.title));
    expect(new Set(titles).size).toBe(titles.length);
    expect(active(now.projectIdeas).length).toBeLessThanOrEqual(5);
    expect(active(now.projectIdeas).length).toBeGreaterThanOrEqual(3);
    expectConsistent(now);
  });

  it('an idea Planned while a regeneration is running waits for it, so never more than five ideas are active', async () => {
    const { client, analysis } = await analysed();
    const pending = analysis.projectIdeas;
    expect(pending.length).toBeGreaterThanOrEqual(3);
    const provider = getServerAiProvider();
    const original = provider.suggestProjectIdeas.bind(provider);
    let patches: Promise<{ status: number }>[] = [];
    vi.spyOn(provider, 'suggestProjectIdeas').mockImplementation(async (input) => {
      if (patches.length === 0) {
        // The student plans every Pending idea while the regeneration request is in flight.
        patches = pending.map((p) => client.patchProject(p.id, { status: 'PLANNED' }));
      }
      return original(input);
    });
    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    expect(active(res.body.projectIdeas).length).toBeLessThanOrEqual(5);
    // The queued patches run after the regeneration, when the old Pending ideas are gone.
    const settled = await Promise.all(patches);
    expect(settled.map((r) => r.status)).toEqual(pending.map(() => 404));
    const now = await current(client);
    expect(active(now.projectIdeas).length).toBeLessThanOrEqual(5);
    expectConsistent(now);
  });

  it('even a write that bypasses the lock during regeneration cannot push active ideas past five', async () => {
    const { client, analysis } = await analysed();
    const pending = analysis.projectIdeas;
    expect(pending.length).toBeGreaterThanOrEqual(3);
    const provider = getServerAiProvider();
    const original = provider.suggestProjectIdeas.bind(provider);
    let once = false;
    vi.spyOn(provider, 'suggestProjectIdeas').mockImplementation(async (input) => {
      if (!once) {
        once = true;
        await prisma.projectIdea.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { status: 'PLANNED' } });
      }
      return original(input);
    });
    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    const kept = res.body.projectIdeas.filter((i) => i.status === 'PLANNED');
    expect(kept.map((i) => i.id).sort()).toEqual(pending.map((p) => p.id).sort());
    expect(active(res.body.projectIdeas).length).toBeLessThanOrEqual(5);
    expectConsistent(await current(client));
  });
});

/* ------------------------------------------------------------------ */
/* Out of Date, running, failed                                        */
/* ------------------------------------------------------------------ */

describe('review actions while the analysis is not current (FR-41)', () => {
  async function expectAllRefused(client: Client, analysis: AnalysisDTO, status: number, code: string) {
    const rec = analysis.recommendations[0];
    const idea = analysis.projectIdeas[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true }), status, code);
    expectError(await client.patchRecommendation(rec.id, { status: 'REJECTED' }), status, code);
    expectError(await client.patchRecommendation(rec.id, { status: 'PENDING' }), status, code);
    expectError(await client.patchRecommendation(rec.id, { wording: 'Edited' }), status, code);
    expectError(await client.patchRecommendation(rec.id, {}), status, code);
    expectError(await client.patchProject(idea.id, { status: 'PLANNED' }), status, code);
    expectError(await client.patchProject(idea.id, { status: 'REJECTED' }), status, code);
    expectError(await client.patchProject(idea.id, { status: 'PENDING' }), status, code);
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' }), status, code);
    expectError(await client.patchProject(idea.id, { description: 'Edited' }), status, code);
    expectError(await regenerate(client), status, code);
    expectError(await createResume(client), status, code);
  }

  it('Out of Date (resume entry edited): every action refused; results still readable; nothing changed', async () => {
    const { client, analysis, entries } = await analysed();
    await client.patchRecommendation(analysis.recommendations[1].id, { status: 'ACCEPTED', affirmed: true });
    const python = entries.find((e) => e.text === 'Python')!;
    const edit = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', id: python.id, json: { text: 'Java' } });
    expect(edit.status, edit.text).toBe(200);
    await expectAllRefused(client, analysis, 409, 'ANALYSIS_STALE');
    const now = await current(client);
    expect(now.stale).toBe(true);
    expect(now.canCreateResume).toBe(false);
    expect(now.counts.recommendations.ACCEPTED).toBe(1);
    expect(now.recommendations[0].status).toBe('PENDING');
    expect(now.recommendations[0].wording).toBe(analysis.recommendations[0].wording);
    expectConsistent(now);
  });

  it('Out of Date (requirement added) is refused too, also for a stranger-looking id', async () => {
    const { client, analysis } = await analysed();
    const add = await client.call(routes.requirements.POST, '/api/requirements', {
      method: 'POST',
      json: { text: 'operating systems', priority: 'PREFERRED' },
    });
    expect(add.status, add.text).toBe(201);
    expectError(await client.patchRecommendation('nope', { status: 'REJECTED' }), 409, 'ANALYSIS_STALE');
    await expectAllRefused(client, analysis, 409, 'ANALYSIS_STALE');
  });

  it('while a new run is in progress every action is refused with ANALYSIS_RUNNING; old ids are gone afterwards', async () => {
    const { client, analysis } = await analysed();
    setMockScenario('slow', { delayMs: 1500 });
    const started = await client.startAnalysis();
    expect(started.status, started.text).toBe(202);
    await expectAllRefused(client, analysis, 409, 'ANALYSIS_RUNNING');
    await waitForAnalysisRun(started.body.analysis.id);
    const now = await current(client);
    expect(now.status).toBe('COMPLETED');
    expectConsistent(now);
    expectError(await client.patchRecommendation(analysis.recommendations[0].id, { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await client.patchProject(analysis.projectIdeas[0].id, { status: 'PLANNED' }), 404, 'NOT_FOUND');
  });

  it('after a failed run every action is refused (no results to act on) with a usable message', async () => {
    const { client, analysis } = await analysed();
    setMockScenario('fail-always');
    const started = await client.startAnalysis();
    expect(started.status, started.text).toBe(202);
    await waitForAnalysisRun(started.body.analysis.id);
    const now = await current(client);
    expect(now.status).toBe('FAILED');
    expect(now.canCreateResume).toBe(false);
    await expectAllRefused(client, analysis, 404, 'ANALYSIS_NOT_FOUND');
  });

  it('before any analysis, review actions are refused with ANALYSIS_NOT_FOUND', async () => {
    const { client } = await setupBaseline();
    expectError(await client.patchRecommendation('x', { status: 'REJECTED' }), 404, 'ANALYSIS_NOT_FOUND');
    expectError(await client.patchProject('x', { status: 'PLANNED' }), 404, 'ANALYSIS_NOT_FOUND');
    expectError(await regenerate(client), 404, 'ANALYSIS_NOT_FOUND');
  });

  it('re-running after Out of Date gives fresh Pending items and canCreateResume false', async () => {
    const { client, analysis, entries } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const python = entries.find((e) => e.text === 'Python')!;
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', id: python.id, json: { text: 'Python' } });
    const rerun = await client.runAnalysis();
    expect(rerun.stale).toBe(false);
    expect(rerun.counts.recommendations.ACCEPTED).toBe(0);
    expect(rerun.canCreateResume).toBe(false);
    expectConsistent(rerun);
  });
});

/* ------------------------------------------------------------------ */
/* Ranking and scale                                                   */
/* ------------------------------------------------------------------ */

function expectRanked(recs: RecommendationDTO[]) {
  recs.forEach((r, i) => expect(r.rank).toBe(i + 1));
  for (let i = 1; i < recs.length; i++) {
    const a = recs[i - 1];
    const b = recs[i];
    if (a.coversRequired !== b.coversRequired) expect(a.coversRequired).toBe(true);
    else expect(a.coverageCount).toBeGreaterThanOrEqual(b.coverageCount);
  }
}

/** A pronounceable letters-only word unique per index (no digits, no real-word collisions). */
function word(i: number): string {
  const a = 'bcdfghjklmnpqrstvwxz';
  return `zo${a[Math.floor(i / 20) % 20]}${a[i % 20]}ex`;
}

async function sessionWith(transcriptLines: string[], jobText: string, resumeText?: string) {
  const client = new Client();
  await client.start();
  const resume = resumeText
    ? await client.upload('resume', 'resume.pdf', await makeTextPdf(resumeText))
    : await client.uploadFixture('resume', 'resume_A.pdf');
  expect(resume.status, resume.text).toBe(200);
  const transcript = await client.upload('transcript', 'transcript.pdf', await makeTextPdf(['Alex Chen', ...transcriptLines].join('\n')));
  expect(transcript.status, transcript.text).toBe(200);
  const job = await client.paste(jobText);
  expect(job.status, job.text).toBe(200);
  return client;
}

describe('ranking (FR-27) and scale', () => {
  it('baseline ranking holds and ties are broken the same way every run', async () => {
    const one = await analysed();
    const two = await analysed();
    expectRanked(one.analysis.recommendations);
    expect(one.analysis.recommendations.map((r) => r.itemName)).toEqual(two.analysis.recommendations.map((r) => r.itemName));
  });

  it('60 requirements and 80 courses: finishes quickly, every recommendation grounded, ranked, review works', async () => {
    const courses: string[] = [];
    for (let i = 0; i < 60; i++) courses.push(`ZZ ${100 + i} | ${word(i)} Studies | 3 units | Fall 2025 | A`);
    // 20 extra courses: 10 cover two requirements each, 10 unrelated.
    for (let i = 0; i < 10; i++) courses.push(`YY ${200 + i} | ${word(i)} and ${word(i + 30)} Seminar | 3 units | Spring 2026 | B`);
    for (let i = 0; i < 10; i++) courses.push(`XX ${300 + i} | ${word(100 + i)} Topics | 3 units | Spring 2026 | A`);
    const required = Array.from({ length: 30 }, (_, i) => word(i));
    const preferred = Array.from({ length: 30 }, (_, i) => word(i + 30));
    const job = ['Job title: Scale Intern', 'Company: Big Co', `Required: ${required.join('; ')}.`, `Preferred: ${preferred.join('; ')}.`].join('\n');
    const client = await sessionWith(courses, job);
    const extracted = await client.call<{ courses: unknown[]; job: { requirements: unknown[] } }>(routes.extracted.GET, '/api/extracted');
    expect(extracted.body.courses.length).toBe(80);
    expect(extracted.body.job.requirements.length).toBe(60);

    const started = Date.now();
    const analysis = await client.runAnalysis();
    const elapsed = Date.now() - started;
    expect(analysis.status).toBe('COMPLETED');
    expect(elapsed).toBeLessThan(15_000);
    expect(analysis.matches.length).toBe(60);
    expect(analysis.gaps.length).toBe(0);
    expect(analysis.recommendations.length).toBe(analysis.missingItems.length);
    for (const r of analysis.recommendations) expect(r.evidence.length).toBeGreaterThan(0);
    expectRanked(analysis.recommendations);
    // The seminar courses cover two requirements and must rank above single-coverage Required courses? Only within the same group.
    const seminar = analysis.recommendations.find((r) => r.itemName.includes('YY 200'));
    expect(seminar?.coverageCount).toBe(2);
    expect(seminar?.coversRequired).toBe(true);
    expect(analysis.recommendations.some((r) => r.itemName.includes('XX 30'))).toBe(false);
    const titles = analysis.projectIdeas.map((p) => norm(p.title));
    expect(new Set(titles).size).toBe(titles.length);
    expect(analysis.projectIdeas.length).toBeGreaterThanOrEqual(3);
    expect(analysis.projectIdeas.length).toBeLessThanOrEqual(5);

    // Review at scale.
    await Promise.all(analysis.recommendations.map((r) => client.patchRecommendation(r.id, { status: 'ACCEPTED', affirmed: true })));
    const now = await current(client);
    expect(now.counts.recommendations.ACCEPTED).toBe(analysis.recommendations.length);
    expectConsistent(now);
    const regen = await regenerate(client);
    expect(regen.status, regen.text).toBe(200);
    const resume = await createResume(client);
    expect(resume.status, resume.text).toBe(201);
  }, 60_000);

  it('zero courses: analysis completes, no course recommendations, no project ideas, a note; regenerate is safe', async () => {
    const { client, courses } = await setupBaseline();
    for (const c of courses) {
      const del = await client.call(routes.course.DELETE, `/api/courses/${c.id}`, { method: 'DELETE', id: c.id });
      expect(del.status, del.text).toBe(200);
    }
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.recommendations.length).toBe(0);
    expect(analysis.projectIdeas.length).toBe(0);
    expect(analysis.projectNote).toBeTruthy();
    expect(analysis.canCreateResume).toBe(false);
    expectConsistent(analysis);
    const regen = await regenerate(client);
    expect(regen.status, regen.text).toBe(200);
    expect(regen.body.projectIdeas).toEqual([]);
    expect(regen.body.projectNote).toBeTruthy();
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
  });

  it('every course Not Credited: no recommendation or project idea cites them', async () => {
    const { client, courses } = await setupBaseline();
    for (const c of courses) {
      const res = await client.call(routes.course.PATCH, `/api/courses/${c.id}`, { method: 'PATCH', id: c.id, json: { grade: 'F' } });
      expect(res.status, res.text).toBe(200);
    }
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    const text = JSON.stringify({ r: analysis.recommendations, p: analysis.projectIdeas });
    for (const c of courses) expect(text).not.toContain(c.code);
    expect(analysis.projectIdeas.length).toBe(0);
    expect(analysis.projectNote).toBeTruthy();
    expectConsistent(analysis);
    const regen = await regenerate(client);
    expect(regen.status).toBe(200);
    expect(regen.body.projectIdeas).toEqual([]);
  });

  it('a resume with only a header: analysis completes; accepted items create their sections; header kept', async () => {
    const client = await sessionWith(
      [
        'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
        'CMPE 140 | Digital Logic Lab | 1 unit | Spring 2026 | B',
      ],
      'Job title: Embedded Intern\nCompany: Acme\nRequired: embedded development; digital logic.',
      'Alex Chen\nalex.chen@example.com',
    );
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.recommendations.length).toBeGreaterThan(0);
    for (const r of analysis.recommendations) await client.patchRecommendation(r.id, { status: 'ACCEPTED', affirmed: true });
    const idea = analysis.projectIdeas[0];
    if (idea) await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a logic analyser.' });
    const resume = await createResume(client);
    expect(resume.status, resume.text).toBe(201);
    const content = resume.body.updatedResume.content;
    expect(JSON.stringify(content)).toContain('Alex Chen');
    const keys = content.sections.map((s) => s.key);
    const wanted = new Set(analysis.recommendations.map((r) => (r.section === 'RELEVANT_COURSEWORK' ? 'EDUCATION' : r.section)));
    if (idea) wanted.add('PROJECTS');
    for (const k of wanted) expect(keys).toContain(k);
    const added = content.sections.flatMap((s) => s.items).filter((i) => i.added);
    expect(added.length).toBe(analysis.recommendations.length + (idea ? 1 : 0));
  });
});
