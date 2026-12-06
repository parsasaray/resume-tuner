/**
 * Adversarial probes of the analysis run itself (FR-14, FR-19, FR-41, FR-43, TC-019,
 * TC-026, TC-053, TC-054, TC-059): missing prerequisites, concurrent starts, edits,
 * replacements and Delete My Data while a run is in flight, provider failures,
 * invalid output and stalls at each step, the time limit, and runs left "running"
 * by a server restart.
 *
 * Runs are held at a chosen step with a fake provider that waits on a gate, so the
 * mid-run cases are deterministic (no sleeps to "hit" a step).
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AiProvider, RawMatch, RawProjectIdea, RawWording } from '@/lib/ai';
import { AiServiceError, generateStructured } from '@/lib/ai';
import { heuristicProvider } from '@/lib/ai/heuristicProvider';
import { matchOutputSchema, projectIdeasOutputSchema, wordingOutputSchema } from '@/lib/ai/schemas';
import { prisma } from '@/lib/db';
import { getAnalysisDTO, waitForAnalysisRun } from '@/lib/server/analysis';
import { activeRuns } from '@/lib/server/analysisState';
import { getAnalysisTimeoutMs } from '@/lib/server/testControl';
import { NO_REQUIREMENTS_MESSAGE, STALE_MESSAGE, type AnalysisDTO, type AnalysisStatus, type CourseDTO } from '@/lib/types';
import { readFixture } from '../fixtures/helpers';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

/* ------------------------------------------------------------------ */
/* Fake provider plumbing                                              */
/* ------------------------------------------------------------------ */

const fake = vi.hoisted(() => ({ provider: null as unknown }));

vi.mock('@/lib/server/provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/provider')>();
  return {
    ...actual,
    getServerAiProvider: () => (fake.provider as AiProvider | null) ?? actual.getServerAiProvider(),
  };
});

afterEach(() => {
  fake.provider = null;
  resetTestState();
});

type Step = 'match' | 'wording' | 'projects';
const STEP_STATUS: Record<Step, AnalysisStatus> = {
  match: 'COMPARING',
  wording: 'GENERATING_RECOMMENDATIONS',
  projects: 'GENERATING_PROJECTS',
};
const STEPS: Step[] = ['match', 'wording', 'projects'];
const STEP_ORDER: AnalysisStatus[] = ['COMPARING', 'IDENTIFYING_GAPS', 'GENERATING_RECOMMENDATIONS', 'GENERATING_PROJECTS'];

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}
function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A provider that behaves like the heuristic one except at `step`. */
function providerWith(step: Step, behaviour: () => Promise<void>): AiProvider {
  const base = heuristicProvider;
  return {
    ...base,
    name: 'mock',
    async matchRequirements(input): Promise<RawMatch[]> {
      if (step === 'match') await behaviour();
      return base.matchRequirements(input);
    },
    async writeRecommendationWordings(input): Promise<RawWording[]> {
      if (step === 'wording') await behaviour();
      return base.writeRecommendationWordings(input);
    },
    async suggestProjectIdeas(input): Promise<RawProjectIdea[]> {
      if (step === 'projects') await behaviour();
      return base.suggestProjectIdeas(input);
    },
  };
}

/** Holds the first call at `step` until released; later calls (a retry) pass straight through. */
function gatedProvider(step: Step) {
  const reached = deferred();
  const release = deferred();
  let calls = 0;
  const provider = providerWith(step, async () => {
    calls += 1;
    if (calls > 1) return;
    reached.resolve();
    await release.promise;
  });
  return { provider, reached: reached.promise, release: release.resolve };
}

function failingProvider(step: Step, error: () => Error = () => new AiServiceError('fake failure', step)): AiProvider {
  return providerWith(step, async () => {
    throw error();
  });
}

/** Every provider call at `step` goes through generateStructured; the first `badAttempts` raw answers are malformed. */
function invalidOutputProvider(step: Step, badAttempts: 1 | 2): AiProvider {
  const base = heuristicProvider;
  const malformed = '{"oops": [ not json';
  return {
    ...base,
    name: 'mock',
    async matchRequirements(input) {
      if (step !== 'match') return base.matchRequirements(input);
      const out = await generateStructured({
        operation: 'matchRequirements',
        schema: matchOutputSchema,
        generate: async (attempt) => (attempt <= badAttempts ? malformed : JSON.stringify({ matches: await base.matchRequirements(input) })),
      });
      return out.matches;
    },
    async writeRecommendationWordings(input) {
      if (step !== 'wording') return base.writeRecommendationWordings(input);
      const out = await generateStructured({
        operation: 'writeRecommendationWordings',
        schema: wordingOutputSchema,
        generate: async (attempt) =>
          attempt <= badAttempts ? malformed : JSON.stringify({ wordings: await base.writeRecommendationWordings(input) }),
      });
      return out.wordings;
    },
    async suggestProjectIdeas(input) {
      if (step !== 'projects') return base.suggestProjectIdeas(input);
      const out = await generateStructured({
        operation: 'suggestProjectIdeas',
        schema: projectIdeasOutputSchema,
        generate: async (attempt) => (attempt <= badAttempts ? malformed : JSON.stringify({ ideas: await base.suggestProjectIdeas(input) })),
      });
      return out.ideas;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Assertions                                                          */
/* ------------------------------------------------------------------ */

async function sessionIdOf(client: Client): Promise<string> {
  return (await client.workspace()).body.sessionId;
}

async function resultRowCounts(analysisId: string) {
  const [matches, items, recs, ideas, resumes] = await Promise.all([
    prisma.matchResult.count({ where: { analysisId } }),
    prisma.missingItem.count({ where: { analysisId } }),
    prisma.recommendation.count({ where: { analysisId } }),
    prisma.projectIdea.count({ where: { analysisId } }),
    prisma.updatedResume.count({ where: { analysisId } }),
  ]);
  return { matches, items, recs, ideas, resumes };
}

async function expectNoResultRows(analysisId: string) {
  expect(await resultRowCounts(analysisId)).toEqual({ matches: 0, items: 0, recs: 0, ideas: 0, resumes: 0 });
}

/** The baseline result set (resume_A + transcript_A + job_A), exactly once. */
async function expectOneBaselineResultSet(analysis: AnalysisDTO) {
  expect(analysis.status).toBe('COMPLETED');
  expect(analysis.matches).toHaveLength(5);
  const counts = await resultRowCounts(analysis.id);
  expect(counts.matches).toBe(5);
  expect(counts.items).toBe(6);
  expect(counts.recs).toBe(6);
  expect(counts.ideas).toBe(analysis.projectIdeas.length);
  expect(counts.ideas).toBeGreaterThanOrEqual(3);
  expect(counts.ideas).toBeLessThanOrEqual(5);
}

function expectStepsFailedAt(analysis: AnalysisDTO, failed: AnalysisStatus) {
  const at = STEP_ORDER.indexOf(failed);
  expect(analysis.steps.map((s) => s.state)).toEqual(STEP_ORDER.map((_, i) => (i < at ? 'DONE' : i === at ? 'FAILED' : 'WAITING')));
}

function expectRetryableError(analysis: AnalysisDTO, code: string) {
  expect(analysis.status).toBe('FAILED');
  expect(analysis.error?.code).toBe(code);
  expect(analysis.error?.message).toBeTruthy();
  expect(analysis.error?.action).toMatch(/Retry/);
  expect(analysis.error?.action).toMatch(/documents are still here/);
  // Plain language: no stack traces, class names or provider internals.
  expect(`${analysis.error?.message} ${analysis.error?.action}`).not.toMatch(/Error:|undefined|null|stack|fake failure|json/i);
}

async function current(client: Client): Promise<AnalysisDTO> {
  const res = await client.analysis();
  expect(res.status, res.text).toBe(200);
  return res.body.analysis as AnalysisDTO;
}

async function retryCompletes(client: Client): Promise<AnalysisDTO> {
  fake.provider = null;
  resetTestState();
  const again = await client.runAnalysis();
  await expectOneBaselineResultSet(again);
  expect(again.stale).toBe(false);
  expect(again.error).toBeNull();
  return again;
}

/* ------------------------------------------------------------------ */
/* Prerequisites (FR-14, TC-019)                                       */
/* ------------------------------------------------------------------ */

describe('starting without the prerequisites', () => {
  it('no session: 401 NO_SESSION and nothing is created', async () => {
    const before = await prisma.analysis.count();
    const res = await new Client().startAnalysis();
    expectError(res, 401, 'NO_SESSION');
    expect(await prisma.analysis.count()).toBe(before);
  });

  const combos: { name: string; resume: boolean; transcript: boolean; job: boolean; missing: string }[] = [
    { name: 'nothing', resume: false, transcript: false, job: false, missing: 'resume, unofficial transcript and job posting' },
    { name: 'resume only', resume: true, transcript: false, job: false, missing: 'unofficial transcript and job posting' },
    { name: 'transcript only', resume: false, transcript: true, job: false, missing: 'resume and job posting' },
    { name: 'job only', resume: false, transcript: false, job: true, missing: 'resume and unofficial transcript' },
    { name: 'resume and transcript', resume: true, transcript: true, job: false, missing: 'job posting' },
    { name: 'resume and job', resume: true, transcript: false, job: true, missing: 'unofficial transcript' },
    { name: 'transcript and job', resume: false, transcript: true, job: true, missing: 'resume' },
  ];
  for (const combo of combos) {
    it(`${combo.name}: 409 ANALYSIS_NOT_READY naming exactly what is missing, and no analysis row`, async () => {
      const client = new Client();
      await client.start();
      if (combo.resume) expect((await client.uploadFixture('resume', 'resume_A.pdf')).status).toBe(200);
      if (combo.transcript) expect((await client.uploadFixture('transcript', 'transcript_A.pdf')).status).toBe(200);
      if (combo.job) expect((await client.uploadFixture('job', 'job_A.txt')).status).toBe(200);
      const error = expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
      expect(error.message).toContain(`Add your ${combo.missing} to run the analysis.`);
      expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(0);
      expect((await client.workspace()).body.readiness.canRun).toBe(false);
    });
  }

  it('a posting with no requirements: 409 with the no-requirements message', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const job = await client.paste(readFixture('job_empty.txt').toString('utf8'));
    expect(job.status, job.text).toBe(200);
    const error = expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
    expect(error.message).toContain(NO_REQUIREMENTS_MESSAGE);
    expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(0);
  });

  it('a refused start keeps the previous (stale) analysis and its rows untouched', async () => {
    const { client, job } = await setupBaseline();
    const first = await client.runAnalysis();
    for (const r of job.requirements) {
      await client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id });
    }
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
    const after = await current(client);
    expect(after.id).toBe(first.id);
    expect(after.status).toBe('COMPLETED');
    expect(after.stale).toBe(true);
    expect((await resultRowCounts(first.id)).recs).toBe(6);
  });
});

/* ------------------------------------------------------------------ */
/* Concurrent starts (TC-059)                                          */
/* ------------------------------------------------------------------ */

describe('starting more than once', () => {
  it('ten simultaneous starts give one run, one row and one result set', async () => {
    const { client } = await setupBaseline();
    const gate = gatedProvider('match');
    fake.provider = gate.provider;
    const results = await Promise.all(Array.from({ length: 10 }, () => client.startAnalysis()));
    const ids = new Set(results.map((r) => r.body.analysis.id));
    for (const r of results) expect(r.status, r.text).toBe(202);
    expect(ids.size).toBe(1);
    await gate.reached;
    gate.release();
    const [id] = [...ids];
    await waitForAnalysisRun(id);
    expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(1);
    await expectOneBaselineResultSet(await current(client));
  });

  it('ten simultaneous starts after a finished run replace it exactly once', async () => {
    const { client } = await setupBaseline();
    const first = await client.runAnalysis();
    const results = await Promise.all(Array.from({ length: 10 }, () => client.startAnalysis()));
    const ids = [...new Set(results.map((r) => r.body.analysis.id))];
    for (const r of results) expect(r.status, r.text).toBe(202);
    expect(ids).not.toContain(first.id);
    // With the instant offline provider a queued click may arrive after the new run already
    // finished and start another one (one analysis per session replaces it). Whatever happens,
    // exactly one analysis and one result set remain.
    for (const id of ids) await waitForAnalysisRun(id);
    expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(1);
    await expectNoResultRows(first.id);
    const final = await current(client);
    for (const id of ids) if (id !== final.id) await expectNoResultRows(id);
    await expectOneBaselineResultSet(final);
  });

  for (const step of STEPS) {
    it(`a start while the run is at ${STEP_STATUS[step]} returns the running analysis with that step in progress`, async () => {
      const { client } = await setupBaseline();
      const gate = gatedProvider(step);
      fake.provider = gate.provider;
      const started = await client.startAnalysis();
      await gate.reached;
      const again = await client.startAnalysis();
      expect(again.status).toBe(202);
      expect(again.body.analysis.id).toBe(started.body.analysis.id);
      expect(again.body.analysis.status).toBe(STEP_STATUS[step]);
      const at = STEP_ORDER.indexOf(STEP_STATUS[step]);
      expect(again.body.analysis.steps.map((s) => s.state)).toEqual(
        STEP_ORDER.map((_, i) => (i < at ? 'DONE' : i === at ? 'IN_PROGRESS' : 'WAITING')),
      );
      // Nothing is written until the run finishes.
      await expectNoResultRows(started.body.analysis.id);
      expect(again.body.analysis.matches).toEqual([]);
      gate.release();
      await waitForAnalysisRun(started.body.analysis.id);
      await expectOneBaselineResultSet(await current(client));
    });
  }
});

/* ------------------------------------------------------------------ */
/* Source data changing during a run (FR-41)                           */
/* ------------------------------------------------------------------ */

type Mutation = { name: string; run: (client: Client, b: Awaited<ReturnType<typeof setupBaseline>>) => Promise<void> };

const mutations: Mutation[] = [
  {
    name: 'edit a resume entry',
    run: async (client, b) => {
      const python = b.entries.find((e) => e.text === 'Python')!;
      const res = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: 'Java' }, id: python.id });
      expect(res.status, res.text).toBe(200);
    },
  },
  {
    name: 'delete a resume entry',
    run: async (client, b) => {
      const python = b.entries.find((e) => e.text === 'Python')!;
      expect((await client.call(routes.entry.DELETE, `/api/resume-entries/${python.id}`, { method: 'DELETE', id: python.id })).status).toBe(200);
    },
  },
  {
    name: 'add a course',
    run: async (client) => {
      const res = await client.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CMPE 180', title: 'PCB design' } });
      expect(res.status, res.text).toBeLessThan(300);
    },
  },
  {
    name: 'delete an evidence course',
    run: async (client, b) => {
      const c = b.courses.find((x) => x.code === 'CMPE 146')!;
      expect((await client.call(routes.course.DELETE, `/api/courses/${c.id}`, { method: 'DELETE', id: c.id })).status).toBe(200);
    },
  },
  {
    name: 'edit a requirement',
    run: async (client, b) => {
      const r = b.job.requirements[0];
      const res = await client.call(routes.requirement.PATCH, `/api/requirements/${r.id}`, { method: 'PATCH', json: { text: 'quantum cryptography' }, id: r.id });
      expect(res.status, res.text).toBe(200);
    },
  },
  {
    name: 'delete a requirement',
    run: async (client, b) => {
      const r = b.job.requirements[0];
      expect((await client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id })).status).toBe(200);
    },
  },
  {
    name: 'edit the job title',
    run: async (client) => {
      expect((await client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: 'Other title' } })).status).toBe(200);
    },
  },
  {
    name: 'replace the resume',
    run: async (client) => {
      expect((await client.uploadFixture('resume', 'resume_full.pdf')).status).toBe(200);
    },
  },
  {
    name: 'replace the transcript',
    run: async (client) => {
      expect((await client.uploadFixture('transcript', 'transcript_A.pdf')).status).toBe(200);
    },
  },
  {
    name: 'replace the job posting by pasting',
    run: async (client) => {
      expect((await client.paste(readFixture('job_B.txt').toString('utf8'))).status).toBe(200);
    },
  },
];

/** Every link in the stored results points at a row that still exists. */
async function expectNoDanglingLinks(analysisId: string, sessionId: string) {
  const [entries, courses, requirements, matches, items] = await Promise.all([
    prisma.resumeEntry.findMany({ where: { sessionId }, select: { id: true } }),
    prisma.course.findMany({ where: { sessionId }, select: { id: true } }),
    prisma.requirement.findMany({ where: { sessionId }, select: { id: true } }),
    prisma.matchResult.findMany({ where: { analysisId } }),
    prisma.missingItem.findMany({ where: { analysisId } }),
  ]);
  const live = new Set([...entries, ...courses, ...requirements].map((r) => r.id));
  for (const m of matches) {
    for (const id of [m.resumeEntryId, m.courseId, m.requirementId]) if (id) expect(live.has(id)).toBe(true);
    for (const id of JSON.parse(m.supportingCourseIds) as string[]) expect(live.has(id)).toBe(true);
  }
  for (const i of items) if (i.courseId) expect(live.has(i.courseId)).toBe(true);
}

describe('changing source data while the run is in flight', () => {
  for (const mutation of mutations) {
    it(`${mutation.name} at GENERATING_RECOMMENDATIONS: the run completes Out of Date, no dangling links, a rerun is current`, async () => {
      const baseline = await setupBaseline();
      const { client } = baseline;
      const gate = gatedProvider('wording');
      fake.provider = gate.provider;
      const started = await client.startAnalysis();
      await gate.reached;
      await mutation.run(client, baseline);
      gate.release();
      await waitForAnalysisRun(started.body.analysis.id);
      const done = await current(client);
      expect(done.error).toBeNull();
      expect(done.status).toBe('COMPLETED');
      expect(done.stale).toBe(true);
      expect(done.canCreateResume).toBe(false);
      await expectNoDanglingLinks(done.id, await sessionIdOf(client));
      // Read-only while Out of Date.
      const rec = done.recommendations[0];
      if (rec) {
        const refused = expectError(await client.patchRecommendation(rec.id, { action: 'reject' }), 409, 'ANALYSIS_STALE');
        expect(refused.message).toBe(STALE_MESSAGE);
      }
      fake.provider = null;
      const rerun = await client.runAnalysis();
      expect(rerun.status).toBe('COMPLETED');
      expect(rerun.stale).toBe(false);
      expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(1);
    });
  }

  for (const step of STEPS) {
    it(`an edit at ${STEP_STATUS[step]} leaves the finished run Out of Date`, async () => {
      const baseline = await setupBaseline();
      const gate = gatedProvider(step);
      fake.provider = gate.provider;
      const started = await baseline.client.startAnalysis();
      await gate.reached;
      await mutations[0].run(baseline.client, baseline);
      gate.release();
      await waitForAnalysisRun(started.body.analysis.id);
      const done = await current(baseline.client);
      expect(done.status).toBe('COMPLETED');
      expect(done.stale).toBe(true);
    });
  }

  it('TC-053: after editing Python to Java mid-run, the rerun uses Java', async () => {
    const baseline = await setupBaseline();
    const gate = gatedProvider('match');
    fake.provider = gate.provider;
    const started = await baseline.client.startAnalysis();
    await gate.reached;
    await mutations[0].run(baseline.client, baseline);
    gate.release();
    await waitForAnalysisRun(started.body.analysis.id);
    fake.provider = null;
    const rerun = await baseline.client.runAnalysis();
    // "Python" is still on the resume through the Weather Dashboard project, but not as the edited entry.
    const python = rerun.matches.find((m) => m.requirementText === 'Python')!;
    expect(python.evidenceText).not.toBe('Python');
    expect(rerun.matches.some((m) => m.evidenceText === 'Java')).toBe(false);
    const javaEntry = baseline.entries.find((e) => e.text === 'Python')!;
    const row = await prisma.matchResult.findFirst({ where: { analysisId: rerun.id, requirementText: 'Python' } });
    expect(row?.resumeEntryId ?? null).not.toBe(javaEntry.id);
  });

  it('TC-054: replacing the transcript mid-run, the rerun uses only the replacement courses', async () => {
    const baseline = await setupBaseline();
    const gate = gatedProvider('match');
    fake.provider = gate.provider;
    const started = await baseline.client.startAnalysis();
    await gate.reached;
    const replaced = await baseline.client.uploadFixture<{ courses: CourseDTO[] }>('transcript', 'transcript_A.pdf');
    expect(replaced.status).toBe(200);
    gate.release();
    await waitForAnalysisRun(started.body.analysis.id);
    fake.provider = null;
    const rerun = await baseline.client.runAnalysis();
    const newIds = new Set(replaced.body.courses.map((c) => c.id));
    const oldIds = new Set(baseline.courses.map((c) => c.id));
    const rows = await prisma.matchResult.findMany({ where: { analysisId: rerun.id } });
    for (const row of rows) {
      if (row.courseId) {
        expect(newIds.has(row.courseId)).toBe(true);
        expect(oldIds.has(row.courseId)).toBe(false);
      }
    }
  });

  it('an edit during a run that then fails: the retry is current (not Out of Date)', async () => {
    const baseline = await setupBaseline();
    const gate = gatedProvider('match');
    let calls = 0;
    fake.provider = {
      ...gate.provider,
      async writeRecommendationWordings() {
        calls += 1;
        throw new AiServiceError('boom', 'wording');
      },
    } satisfies AiProvider;
    const started = await baseline.client.startAnalysis();
    await gate.reached;
    await mutations[0].run(baseline.client, baseline);
    gate.release();
    await waitForAnalysisRun(started.body.analysis.id);
    const failed = await current(baseline.client);
    expect(calls).toBe(1);
    expectRetryableError(failed, 'ANALYSIS_FAILED');
    fake.provider = null;
    const retry = await baseline.client.runAnalysis();
    expect(retry.status).toBe('COMPLETED');
    expect(retry.stale).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Delete My Data during a run (FR-42)                                 */
/* ------------------------------------------------------------------ */

describe('Delete My Data while the run is in flight', () => {
  for (const step of STEPS) {
    it(`at ${STEP_STATUS[step]}: the run stops quietly and nothing of the session is left in any table`, async () => {
      const { client } = await setupBaseline();
      const sessionId = await sessionIdOf(client);
      const gate = gatedProvider(step);
      fake.provider = gate.provider;
      const started = await client.startAnalysis();
      const id = started.body.analysis.id;
      await gate.reached;
      const del = await client.call(routes.session.DELETE, '/api/session', { method: 'DELETE' });
      expect(del.status).toBe(200);
      gate.release();
      await waitForAnalysisRun(id);
      expect(activeRuns().has(id)).toBe(false);
      expect(await prisma.session.count({ where: { id: sessionId } })).toBe(0);
      expect(await prisma.analysis.count({ where: { sessionId } })).toBe(0);
      expect(await prisma.document.count({ where: { sessionId } })).toBe(0);
      expect(await prisma.resumeEntry.count({ where: { sessionId } })).toBe(0);
      expect(await prisma.course.count({ where: { sessionId } })).toBe(0);
      expect(await prisma.requirement.count({ where: { sessionId } })).toBe(0);
      await expectNoResultRows(id);
      // The old cookie is gone; a later start is a plain 401.
      expectError(await client.startAnalysis(), 401, 'NO_SESSION');
    });
  }
});

/* ------------------------------------------------------------------ */
/* Provider failures, invalid output and stalls at each step (FR-19)   */
/* ------------------------------------------------------------------ */

describe('provider problems at each step', () => {
  for (const step of STEPS) {
    it(`service failure at ${STEP_STATUS[step]}: ANALYSIS_FAILED at that step, no rows, retry works without re-uploading`, async () => {
      const { client, entries, courses } = await setupBaseline();
      fake.provider = failingProvider(step);
      const failed = await client.runAnalysis();
      expectRetryableError(failed, 'ANALYSIS_FAILED');
      expectStepsFailedAt(failed, STEP_STATUS[step]);
      expect(failed.matches).toEqual([]);
      expect(failed.recommendations).toEqual([]);
      expect(failed.projectIdeas).toEqual([]);
      expect(failed.canCreateResume).toBe(false);
      await expectNoResultRows(failed.id);
      const ws = await client.workspace();
      expect(ws.body.resumeEntries).toHaveLength(entries.length);
      expect(ws.body.courses).toHaveLength(courses.length);
      expect(ws.body.analysis?.status).toBe('FAILED');
      expect(ws.body.readiness.canRun).toBe(true);
      await retryCompletes(client);
    });

    it(`an unexpected (non-AI) exception at ${STEP_STATUS[step]} is still a retryable failure`, async () => {
      const { client } = await setupBaseline();
      fake.provider = failingProvider(step, () => new TypeError("Cannot read properties of undefined (reading 'x')"));
      const failed = await client.runAnalysis();
      expectRetryableError(failed, 'ANALYSIS_FAILED');
      expectStepsFailedAt(failed, STEP_STATUS[step]);
      await expectNoResultRows(failed.id);
      await retryCompletes(client);
    });

    it(`invalid JSON once at ${STEP_STATUS[step]} is corrected and the run completes`, async () => {
      const { client } = await setupBaseline();
      fake.provider = invalidOutputProvider(step, 1);
      const done = await client.runAnalysis();
      expect(done.error).toBeNull();
      await expectOneBaselineResultSet(done);
    });

    it(`invalid JSON twice at ${STEP_STATUS[step]}: AI_INVALID_OUTPUT at that step, no rows, retry works`, async () => {
      const { client } = await setupBaseline();
      fake.provider = invalidOutputProvider(step, 2);
      const failed = await client.runAnalysis();
      expectRetryableError(failed, 'AI_INVALID_OUTPUT');
      expectStepsFailedAt(failed, STEP_STATUS[step]);
      await expectNoResultRows(failed.id);
      await retryCompletes(client);
    });

    it(`a stall at ${STEP_STATUS[step]} past the time limit: ANALYSIS_TIMEOUT at that step; the late answer writes nothing`, async () => {
      const { client } = await setupBaseline();
      const gate = gatedProvider(step);
      fake.provider = gate.provider;
      await client.testControl({ analysisTimeoutMs: 150 });
      const started = await client.startAnalysis();
      const id = started.body.analysis.id;
      await waitForAnalysisRun(id);
      const failed = await current(client);
      expect(failed.id).toBe(id);
      expectRetryableError(failed, 'ANALYSIS_TIMEOUT');
      expectStepsFailedAt(failed, STEP_STATUS[step]);
      // The stalled provider answers late: still failed, still nothing stored.
      gate.release();
      await wait(50);
      expect((await current(client)).status).toBe('FAILED');
      await expectNoResultRows(id);
      await retryCompletes(client);
    });
  }

  it('a stalled run whose late answer arrives during the retry does not touch the retry', async () => {
    const { client } = await setupBaseline();
    const gate = gatedProvider('match');
    fake.provider = gate.provider;
    await client.testControl({ analysisTimeoutMs: 150 });
    const first = await client.startAnalysis();
    await waitForAnalysisRun(first.body.analysis.id);
    expect((await current(client)).error?.code).toBe('ANALYSIS_TIMEOUT');
    await client.testControl({ analysisTimeoutMs: null });
    // Retry, held at the wording step; then let the old run's provider call return.
    const retryGate = gatedProvider('wording');
    const inner = retryGate.provider;
    fake.provider = { ...inner, matchRequirements: gate.provider.matchRequirements } satisfies AiProvider;
    const retry = await client.startAnalysis();
    await retryGate.reached;
    gate.release();
    await wait(20);
    retryGate.release();
    await waitForAnalysisRun(retry.body.analysis.id);
    expect(await prisma.analysis.count({ where: { sessionId: await sessionIdOf(client) } })).toBe(1);
    await expectNoResultRows(first.body.analysis.id);
    await expectOneBaselineResultSet(await current(client));
  });
});

/* ------------------------------------------------------------------ */
/* The time limit (FR-19, TC-026)                                      */
/* ------------------------------------------------------------------ */

describe('the time limit around the run time', () => {
  it('limit well below a 400 ms run: ANALYSIS_TIMEOUT', async () => {
    const { client } = await setupBaseline();
    fake.provider = providerWith('match', () => wait(400));
    await client.testControl({ analysisTimeoutMs: 150 });
    const failed = await client.runAnalysis();
    expectRetryableError(failed, 'ANALYSIS_TIMEOUT');
    expect(failed.error?.message).toMatch(/took longer than 120 seconds/);
    await wait(300);
    await expectNoResultRows(failed.id);
  });

  it('limit well above a 400 ms run: COMPLETED with one result set', async () => {
    const { client } = await setupBaseline();
    fake.provider = providerWith('match', () => wait(400));
    await client.testControl({ analysisTimeoutMs: 5_000 });
    const done = await client.runAnalysis();
    expect(done.error).toBeNull();
    await expectOneBaselineResultSet(done);
  });

  it('a timeout restored to null after a timed-out run lets the retry use the configured limit', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ analysisTimeoutMs: 100 });
    expect(getAnalysisTimeoutMs()).toBe(100);
    await client.testControl({ analysisTimeoutMs: null });
    expect(getAnalysisTimeoutMs()).toBe(120_000);
  });
});

/* ------------------------------------------------------------------ */
/* Server restart: a run left marked running                           */
/* ------------------------------------------------------------------ */

describe('a run left "running" by a server restart', () => {
  const running: AnalysisStatus[] = ['QUEUED', 'COMPARING', 'IDENTIFYING_GAPS', 'GENERATING_RECOMMENDATIONS', 'GENERATING_PROJECTS'];

  for (const status of running) {
    it(`stuck at ${status} with an old start: reported FAILED with the timeout error at that step; POST starts a fresh run`, async () => {
      const { client } = await setupBaseline();
      const sessionId = await sessionIdOf(client);
      const stuck = await prisma.analysis.create({
        data: { sessionId, status, provider: 'heuristic', startedAt: new Date(Date.now() - 10 * 60_000) },
      });
      // The workspace (first thing the UI loads) already reports it truthfully.
      const ws = await client.workspace();
      expect(ws.body.analysis?.id).toBe(stuck.id);
      expect(ws.body.analysis?.status).toBe('FAILED');
      expect(ws.body.analysis?.error?.code).toBe('ANALYSIS_TIMEOUT');
      const reported = await current(client);
      expectRetryableError(reported, 'ANALYSIS_TIMEOUT');
      expectStepsFailedAt(reported, status === 'QUEUED' ? 'COMPARING' : status);
      // Retry straight away, without re-uploading.
      const again = await client.runAnalysis();
      expect(again.id).not.toBe(stuck.id);
      await expectOneBaselineResultSet(again);
      expect(await prisma.analysis.count({ where: { sessionId } })).toBe(1);
    });
  }

  it('POST /api/analysis alone (no GET first) replaces a stuck run instead of returning it', async () => {
    const { client } = await setupBaseline();
    const sessionId = await sessionIdOf(client);
    const stuck = await prisma.analysis.create({
      data: { sessionId, status: 'GENERATING_PROJECTS', provider: 'heuristic', startedAt: new Date(Date.now() - 10 * 60_000) },
    });
    const started = await client.startAnalysis();
    expect(started.status).toBe(202);
    expect(started.body.analysis.id).not.toBe(stuck.id);
    await waitForAnalysisRun(started.body.analysis.id);
    await expectOneBaselineResultSet(await current(client));
  });

  it('GET /api/analysis/[id] on a stuck run also reports and stores the timeout', async () => {
    const { client } = await setupBaseline();
    const sessionId = await sessionIdOf(client);
    const stuck = await prisma.analysis.create({
      data: { sessionId, status: 'COMPARING', provider: 'heuristic', startedAt: new Date(Date.now() - 10 * 60_000) },
    });
    const res = await client.call<{ analysis: AnalysisDTO }>(routes.analysisId.GET, `/api/analysis/${stuck.id}`, { id: stuck.id });
    expect(res.body.analysis.status).toBe('FAILED');
    expect((await prisma.analysis.findUnique({ where: { id: stuck.id } }))?.errorCode).toBe('ANALYSIS_TIMEOUT');
  });

  it('a dead run is still "running" exactly at the limit and FAILED 1 ms after it', async () => {
    const { client } = await setupBaseline();
    const sessionId = await sessionIdOf(client);
    const startedAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.analysis.create({ data: { sessionId, status: 'COMPARING', provider: 'heuristic', startedAt } });
    const limit = getAnalysisTimeoutMs();
    const atLimit = await getAnalysisDTO(sessionId, new Date(startedAt.getTime() + limit));
    expect(atLimit?.status).toBe('COMPARING');
    const after = await getAnalysisDTO(sessionId, new Date(startedAt.getTime() + limit + 1));
    expect(after?.status).toBe('FAILED');
    expect(after?.error?.code).toBe('ANALYSIS_TIMEOUT');
  });

  it('a live run seen far past its limit is cancelled and failed; its late answer does not overwrite FAILED', async () => {
    const { client } = await setupBaseline();
    const sessionId = await sessionIdOf(client);
    const gate = gatedProvider('wording');
    fake.provider = gate.provider;
    const started = await client.startAnalysis();
    const id = started.body.analysis.id;
    await gate.reached;
    const future = new Date(Date.now() + getAnalysisTimeoutMs() + 60_000);
    const seen = await getAnalysisDTO(sessionId, future);
    expect(seen?.status).toBe('FAILED');
    expect(seen?.error?.code).toBe('ANALYSIS_TIMEOUT');
    expectStepsFailedAt(seen!, 'GENERATING_RECOMMENDATIONS');
    gate.release();
    await waitForAnalysisRun(id);
    const after = await current(client);
    expect(after.status).toBe('FAILED');
    await expectNoResultRows(id);
  });
});

/* ------------------------------------------------------------------ */
/* Out of Date after a finished run (FR-41)                            */
/* ------------------------------------------------------------------ */

describe('results from before a change are Out of Date', () => {
  for (const mutation of mutations) {
    it(`${mutation.name} after completion marks the results Out of Date and read-only`, async () => {
      const baseline = await setupBaseline();
      const done = await baseline.client.runAnalysis();
      expect(done.stale).toBe(false);
      await mutation.run(baseline.client, baseline);
      const after = await current(baseline.client);
      expect(after.id).toBe(done.id);
      expect(after.stale).toBe(true);
      expect(after.canCreateResume).toBe(false);
      expect((await baseline.client.workspace()).body.analysis?.stale).toBe(true);
      expectError(
        await baseline.client.patchRecommendation(done.recommendations[0].id, { action: 'reject' }),
        409,
        'ANALYSIS_STALE',
      );
      // The old results are still viewable.
      expect(after.matches).toHaveLength(5);
    });
  }

  it('a failed replacement upload (corrupt PDF) changes nothing, so the results stay current', async () => {
    const { client } = await setupBaseline();
    const done = await client.runAnalysis();
    const res = await client.uploadFixture('resume', 'corrupt.pdf');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await current(client)).stale).toBe(false);
    expect((await current(client)).id).toBe(done.id);
  });

  it('a rejected edit (blank text) changes nothing, so the results stay current', async () => {
    const { client, entries } = await setupBaseline();
    await client.runAnalysis();
    const python = entries.find((e) => e.text === 'Python')!;
    const res = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: '   ' }, id: python.id });
    expect(res.status).toBe(400);
    expect((await current(client)).stale).toBe(false);
  });

  it('an edit to a row of another session is refused and does not mark this session stale', async () => {
    const a = await setupBaseline();
    const b = await setupBaseline();
    await a.client.runAnalysis();
    const bPython = b.entries.find((e) => e.text === 'Python')!;
    const res = await a.client.call(routes.entry.PATCH, `/api/resume-entries/${bPython.id}`, {
      method: 'PATCH',
      json: { text: 'Java' },
      id: bPython.id,
    });
    expect(res.status).toBe(404);
    expect((await current(a.client)).stale).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Messages and logs                                                   */
/* ------------------------------------------------------------------ */

describe('what the student and the logs are told', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // The timeout message states the limit really applied (getAnalysisTimeoutMs), not the default 120 s;
  // .env.example documents ANALYSIS_TIMEOUT_MS.
  it('with ANALYSIS_TIMEOUT_MS=300 the timeout message states the limit actually applied, not "120 seconds"', async () => {
    const { client } = await setupBaseline();
    vi.stubEnv('ANALYSIS_TIMEOUT_MS', '300');
    expect(getAnalysisTimeoutMs()).toBe(300);
    fake.provider = providerWith('match', () => wait(600));
    const failed = await client.runAnalysis();
    expect(failed.error?.code).toBe('ANALYSIS_TIMEOUT');
    expect(failed.error?.message).not.toMatch(/120 seconds/);
    expect(failed.error?.message).toBe('The analysis took longer than 300 milliseconds and was stopped.');
  });

  it('a provider error quoting document text is neither logged nor stored nor shown', async () => {
    const { client } = await setupBaseline();
    const secret = 'SECRET-DOCUMENT-TEXT-123 Python from the resume';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fake.provider = failingProvider('wording', () => new AiServiceError(secret, 'writeRecommendationWordings'));
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(logged).not.toContain('SECRET-DOCUMENT-TEXT');
    expect(JSON.stringify(failed)).not.toContain('SECRET-DOCUMENT-TEXT');
    const row = await prisma.analysis.findUnique({ where: { id: failed.id } });
    expect(JSON.stringify(row)).not.toContain('SECRET-DOCUMENT-TEXT');
  });

  it('the in-process run registry is empty once every run has settled', async () => {
    const { client } = await setupBaseline();
    fake.provider = failingProvider('projects');
    const failed = await client.runAnalysis();
    expect(activeRuns().has(failed.id)).toBe(false);
    fake.provider = null;
    const done = await client.runAnalysis();
    expect(activeRuns().has(done.id)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* The time limit firing while the results are being written           */
/* ------------------------------------------------------------------ */

describe('the time limit firing inside the final write', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a timeout during the result transaction leaves one consistent outcome (FAILED with no rows, or COMPLETED with no error)', async () => {
    const { client } = await setupBaseline();
    const inWrite = deferred();
    const releaseWrite = deferred();
    const original = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    let held = false;
    // Replaced by hand, not with vi.spyOn: PrismaClient is a Proxy, and vi.restoreAllMocks leaves
    // `$transaction` undefined on the shared client, which broke every later test file.
    const restoreTransaction = () => {
      Object.defineProperty(prisma, '$transaction', { value: original, writable: true, configurable: true, enumerable: true });
    };
    onTestFinished(restoreTransaction);
    Object.defineProperty(prisma, '$transaction', { writable: true, configurable: true, enumerable: true, value: ((arg: unknown, options?: unknown) => {
      if (typeof arg !== 'function' || held) return original(arg, options);
      const fn = arg as (tx: unknown) => Promise<unknown>;
      return original(async (tx: Record<string, unknown>) => {
        const matchResult = tx.matchResult as { createMany: (a: unknown) => Promise<unknown> } | undefined;
        if (!matchResult || held) return fn(tx);
        const proxy = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop !== 'matchResult') return Reflect.get(target, prop, receiver);
            return {
              ...matchResult,
              createMany: async (a: unknown) => {
                if (!held) {
                  held = true;
                  inWrite.resolve();
                  await releaseWrite.promise;
                }
                return matchResult.createMany(a);
              },
            };
          },
        });
        return fn(proxy);
      }, options);
    }) as never });

    // The start transaction (deleteMany + create) also goes through $transaction; it has no
    // matchResult access before create, so it passes. Only the final write is held.
    await client.testControl({ analysisTimeoutMs: 300 });
    const started = await client.startAnalysis();
    const id = started.body.analysis.id;
    await inWrite.promise;
    // Let the time limit fire while the write is held open.
    await wait(450);
    releaseWrite.resolve();
    await waitForAnalysisRun(id);
    await wait(50);
    const row = await prisma.analysis.findUnique({ where: { id } });
    const counts = await resultRowCounts(id);
    const dto = await current(client);
    if (row?.status === 'FAILED') {
      expect(counts).toEqual({ matches: 0, items: 0, recs: 0, ideas: 0, resumes: 0 });
      expect(dto.error?.code).toBe('ANALYSIS_TIMEOUT');
    } else {
      expect(row?.status).toBe('COMPLETED');
      expect(row?.errorCode).toBeNull();
      expect(row?.failedStep).toBeNull();
      expect(dto.error).toBeNull();
      expect(counts.matches).toBe(5);
    }
  });
});
