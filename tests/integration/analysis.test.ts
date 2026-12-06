/**
 * The analysis (FR-15 to FR-30): baseline results, missing items,
 * recommendations, project ideas, failures, retry, timeout and double start.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { makeTextPdf } from '../fixtures/helpers';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import {
  ANALYSIS_STEPS,
  NOTHING_MISSING_MESSAGE,
  PROJECT_LABEL,
  type AnalysisDTO,
  type RequirementDTO,
} from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

async function replaceRequirements(client: Client, requirements: RequirementDTO[], next: { text: string; priority: 'REQUIRED' | 'PREFERRED' }[]) {
  for (const r of requirements) {
    await client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id });
  }
  for (const r of next) {
    await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: r });
  }
}

describe('baseline analysis (TC-020 to TC-036)', () => {
  let analysis: AnalysisDTO;

  it('TC-020/TC-023: gives the baseline table with evidence and one-sentence reasons', async () => {
    const { client } = await setupBaseline();
    analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.error).toBeNull();
    expect(analysis.matches.map((m) => [m.requirementText, m.priority, m.status, m.evidenceText])).toEqual([
      ['Python', 'REQUIRED', 'ON_RESUME', 'Python'],
      ['embedded development', 'REQUIRED', 'TRANSCRIPT_ONLY', 'CMPE 146 Embedded Systems'],
      ['digital logic', 'REQUIRED', 'TRANSCRIPT_ONLY', 'CMPE 140 Digital Logic Lab'],
      ['data structures', 'PREFERRED', 'TRANSCRIPT_ONLY', 'CMPE 126 Data Structures'],
      ['PCB design', 'PREFERRED', 'NOT_FOUND', null],
    ]);
    for (const m of analysis.matches) {
      expect(m.reason.trim().length).toBeGreaterThan(0);
      expect(m.reason.match(/[.!?](\s|$)/g)?.length ?? 1).toBe(1);
    }
    expect(analysis.matches[0].evidenceType).toBe('RESUME_ENTRY');
    expect(analysis.matches[1].evidenceType).toBe('COURSE');
    expect(analysis.matches[4].reason).toMatch(/no resume entry or credited course/i);
  });

  it('TC-024: the summary counts, separately for Required and Preferred', () => {
    expect(analysis.summary).toEqual({
      required: { ON_RESUME: 1, TRANSCRIPT_ONLY: 2, NOT_FOUND: 0 },
      preferred: { ON_RESUME: 0, TRANSCRIPT_ONLY: 1, NOT_FOUND: 1 },
    });
  });

  it('TC-025: progress steps come from ANALYSIS_STEPS and are all Done', () => {
    expect(analysis.steps.map((s) => s.key)).toEqual(ANALYSIS_STEPS.map((s) => s.key));
    expect(analysis.steps.every((s) => s.state === 'DONE')).toBe(true);
  });

  it('TC-027/TC-029/TC-030: six missing items with types, supporting course and requirements; PCB design is a gap', () => {
    const items = analysis.missingItems.map((i) => [i.type, i.name, i.courseLabel, i.requirementTexts]);
    expect(items).toHaveLength(6);
    expect(items).toEqual(
      expect.arrayContaining([
        ['COURSE', 'CMPE 146 Embedded Systems', 'CMPE 146 Embedded Systems', ['embedded development']],
        ['COURSE', 'CMPE 126 Data Structures', 'CMPE 126 Data Structures', ['data structures']],
        ['LAB_OR_PROJECT_COURSE', 'CMPE 140 Digital Logic Lab', 'CMPE 140 Digital Logic Lab', ['digital logic']],
        ['SKILL', 'embedded development', 'CMPE 146 Embedded Systems', ['embedded development']],
        ['SKILL', 'digital logic', 'CMPE 140 Digital Logic Lab', ['digital logic']],
        ['SKILL', 'data structures', 'CMPE 126 Data Structures', ['data structures']],
      ]),
    );
    expect(analysis.gaps.map((g) => g.requirementText)).toEqual(['PCB design']);
    expect(analysis.nothingMissing).toBe(false);
  });

  it('TC-032/TC-033/TC-034: exactly one recommendation per missing item, with evidence and no invented claims', () => {
    expect(analysis.recommendations).toHaveLength(6);
    expect(new Set(analysis.recommendations.map((r) => r.missingItemId)).size).toBe(6);
    const sections = Object.fromEntries(analysis.recommendations.map((r) => [r.itemName + '|' + r.itemType, r.section]));
    expect(sections['CMPE 146 Embedded Systems|COURSE']).toBe('RELEVANT_COURSEWORK');
    expect(sections['embedded development|SKILL']).toBe('SKILLS');
    expect(sections['CMPE 140 Digital Logic Lab|LAB_OR_PROJECT_COURSE']).toBe('PROJECTS');
    for (const rec of analysis.recommendations) {
      expect(rec.evidence.length).toBeGreaterThan(0);
      expect(rec.evidence[0].type).toBe('COURSE');
      expect(rec.wording).not.toMatch(/\n/);
      expect(rec.wording.length).toBeLessThanOrEqual(300);
      for (const banned of ['50%', 'C++', 'AWS', 'led a team']) expect(rec.wording).not.toContain(banned);
      expect(rec.status).toBe('PENDING');
      expect(rec.requirementTexts).not.toContain('PCB design');
    }
    expect(analysis.recommendations.some((r) => r.wording.toLowerCase().includes('embedded development'))).toBe(true);
  });

  it('FR-27: Required-covering recommendations come first and ranks are 1..n', () => {
    const recs = analysis.recommendations;
    expect(recs.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    const firstPreferred = recs.findIndex((r) => !r.coversRequired);
    expect(recs.slice(firstPreferred).every((r) => !r.coversRequired)).toBe(true);
    for (let i = 1; i < recs.length; i += 1) expect(recs[i - 1].relevanceScore).toBeGreaterThanOrEqual(recs[i].relevanceScore);
  });

  it('TC-036/TC-038: 3 to 5 project ideas, none a Weather Dashboard, all labeled Suggested - Not Completed', () => {
    expect(analysis.projectIdeas.length).toBeGreaterThanOrEqual(3);
    expect(analysis.projectIdeas.length).toBeLessThanOrEqual(5);
    for (const idea of analysis.projectIdeas) {
      expect(idea.title.length).toBeGreaterThan(0);
      expect(idea.description.length).toBeGreaterThan(0);
      expect(idea.courseLabels.length).toBeGreaterThan(0);
      expect(idea.requirementTexts.length).toBeGreaterThan(0);
      expect(['UNDER_1_WEEK', 'ONE_TO_FOUR_WEEKS', 'OVER_4_WEEKS']).toContain(idea.effort);
      expect(idea.label).toBe(PROJECT_LABEL);
      expect(idea.status).toBe('PENDING');
      expect(idea.title.toLowerCase()).not.toContain('weather dashboard');
      expect(idea.requirementTexts).not.toContain('PCB design');
      for (const label of idea.courseLabels) expect(label).toMatch(/^(CMPE 146|CMPE 126|CMPE 140)/);
    }
    expect(analysis.projectNote).toBeNull();
    expect(analysis.counts.projects.PENDING).toBe(analysis.projectIdeas.length);
    expect(analysis.counts.recommendations).toEqual({ PENDING: 6, ACCEPTED: 0, REJECTED: 0 });
    expect(analysis.canCreateResume).toBe(false);
  });

  it('GET /api/analysis/[id] returns the same analysis; another id is 404', async () => {
    const { client } = await setupBaseline();
    const run = await client.runAnalysis();
    const byId = await client.call<{ analysis: AnalysisDTO }>(routes.analysisId.GET, `/api/analysis/${run.id}`, { id: run.id });
    expect(byId.body.analysis.id).toBe(run.id);
    expect(byId.body.analysis.matches).toHaveLength(5);
    const other = await client.call(routes.analysisId.GET, '/api/analysis/unknown', { id: 'unknown' });
    expectError(other, 404, 'ANALYSIS_NOT_FOUND');
  });
});

describe('other analysis cases', () => {
  it('TC-008: Not Credited courses stay visible but support nothing', async () => {
    const { client, job, courses } = await setupBaseline();
    await replaceRequirements(client, job.requirements, [
      { text: 'Calculus', priority: 'REQUIRED' },
      { text: 'Circuits', priority: 'REQUIRED' },
      { text: 'Circuits II', priority: 'REQUIRED' },
      { text: 'Circuits III', priority: 'REQUIRED' },
    ]);
    const analysis = await client.runAnalysis();
    expect(analysis.matches.map((m) => m.status)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect(analysis.recommendations).toHaveLength(0);
    expect(analysis.missingItems).toHaveLength(0);
    const ws = await client.workspace();
    expect(ws.body.courses.filter((c) => c.status === 'NOT_CREDITED')).toHaveLength(4);
    expect(courses).toHaveLength(7);
  });

  it('TC-021: quantum cryptography is Not Found with no invented evidence', async () => {
    const { client, job } = await setupBaseline();
    const pcb = job.requirements.find((r) => r.text === 'PCB design')!;
    await client.call(routes.requirement.PATCH, `/api/requirements/${pcb.id}`, {
      method: 'PATCH',
      json: { text: 'quantum cryptography' },
      id: pcb.id,
    });
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'quantum cryptography')!;
    expect(match).toMatchObject({ status: 'NOT_FOUND', evidenceType: null, evidenceText: null });
    expect(analysis.gaps.map((g) => g.requirementText)).toEqual(['quantum cryptography']);
  });

  it('TC-028: with resume_full, courses and skills already on the resume are not missing', async () => {
    const { client } = await setupBaseline({ resume: 'resume_full.pdf' });
    const analysis = await client.runAnalysis();
    expect(analysis.matches.slice(0, 4).every((m) => m.status === 'ON_RESUME')).toBe(true);
    expect(analysis.missingItems).toEqual([]);
    expect(analysis.recommendations).toEqual([]);
    expect(analysis.nothingMissing).toBe(true);
  });

  it('TC-031: resume_full + transcript_A + job_B: nothing is missing', async () => {
    const { client } = await setupBaseline({ resume: 'resume_full.pdf', job: 'job_B.txt' });
    const analysis = await client.runAnalysis();
    expect(analysis.matches.map((m) => m.status)).toEqual(['ON_RESUME']);
    expect(analysis.nothingMissing).toBe(true);
    expect(analysis.missingItems).toHaveLength(0);
    expect(NOTHING_MISSING_MESSAGE.length).toBeGreaterThan(0); // the UI shows this message when nothingMissing
  });

  it('TC-035: Required-covering recommendations rank before Preferred-only ones', async () => {
    const { client } = await setupBaseline();
    await client.call(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    await client.call(routes.requirements.POST, '/api/requirements', {
      method: 'POST',
      json: { text: 'operating systems', priority: 'PREFERRED' },
    });
    const analysis = await client.runAnalysis();
    const recs = analysis.recommendations;
    expect(recs.some((r) => r.itemName.includes('CMPE 150'))).toBe(true);
    const lastRequired = Math.max(...recs.map((r, i) => (r.coversRequired ? i : -1)));
    const firstPreferred = recs.findIndex((r) => !r.coversRequired);
    expect(lastRequired).toBeLessThan(firstPreferred);
    for (let i = 1; i < recs.length; i += 1) {
      if (recs[i].coversRequired === recs[i - 1].coversRequired) {
        expect(recs[i - 1].coverageCount).toBeGreaterThanOrEqual(recs[i].coverageCount);
      }
    }
  });

  it('TC-037: only PCB design and no related course: no ideas claim anything, and a note explains', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.upload('transcript', 't.pdf', await makeTextPdf('Alex Chen\nHIST 10 | World History | 3 units | Fall 2025 | A'));
    await client.paste('Job title: Hardware Intern\nCompany: Example Co\nRequired: PCB design.');
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.projectIdeas).toEqual([]);
    expect(analysis.projectNote).toMatch(/project ideas/i);
    expect(analysis.recommendations).toEqual([]);
  });
});

describe('failures, retry and timeout (FR-19, TC-026, TC-059)', () => {
  it('AI failure stores a plain error and no partial results; retry works with the uploads kept', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'fail-always' });
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    expect(failed.error?.code).toBe('ANALYSIS_FAILED');
    expect(failed.error?.action).toMatch(/Retry/);
    expect(failed.matches).toEqual([]);
    expect(failed.recommendations).toEqual([]);
    expect(failed.steps[0].state).toBe('FAILED');
    expect(await prisma.matchResult.count({ where: { analysisId: failed.id } })).toBe(0);

    await client.testControl({ scenario: 'normal' });
    const retried = await client.runAnalysis();
    expect(retried.status).toBe('COMPLETED');
    expect(retried.matches).toHaveLength(5);
    // The failed run was replaced.
    expect(await prisma.analysis.count({ where: { id: failed.id } })).toBe(0);
  });

  it('fail-once: the first run fails, the retry succeeds without changing anything', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'fail-once' });
    expect((await client.runAnalysis()).status).toBe('FAILED');
    expect((await client.runAnalysis()).status).toBe('COMPLETED');
  });

  it('invalid output once is corrected by the retry inside generateStructured', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'invalid-once' });
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.matches).toHaveLength(5);
  });

  it('invalid output twice gives AI_INVALID_OUTPUT; a retry then succeeds', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'invalid-always' });
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    expect(failed.error?.code).toBe('AI_INVALID_OUTPUT');
    expect(failed.error?.message).toMatch(/could not verify/);
    expect(failed.matches).toEqual([]);

    await client.testControl({ scenario: 'normal' });
    expect((await client.runAnalysis()).status).toBe('COMPLETED');
  });

  it('TC-026: a run slower than the time limit fails with ANALYSIS_TIMEOUT and stores nothing; retry works', async () => {
    const { client } = await setupBaseline();
    const control = await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 400 }, analysisTimeoutMs: 100 });
    expect(control.status).toBe(200);
    const started = await client.startAnalysis();
    const id = started.body.analysis.id;
    await waitForAnalysisRun(id);
    const failed = (await client.analysis()).body.analysis!;
    expect(failed.status).toBe('FAILED');
    expect(failed.error?.code).toBe('ANALYSIS_TIMEOUT');
    expect(failed.steps.find((s) => s.state === 'FAILED')?.key).toBe('COMPARING');

    // Let the slow provider call finish: it must not write results into the failed run.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(await prisma.matchResult.count({ where: { analysisId: id } })).toBe(0);
    expect((await client.analysis()).body.analysis?.status).toBe('FAILED');

    await client.testControl({ scenario: 'normal', analysisTimeoutMs: null });
    expect((await client.runAnalysis()).status).toBe('COMPLETED');
  });

  it('a run left "running" past the time limit (e.g. after a restart) is reported as timed out', async () => {
    const { client } = await setupBaseline();
    const ws = await client.workspace();
    const stuck = await prisma.analysis.create({
      data: { sessionId: ws.body.sessionId, status: 'COMPARING', provider: 'heuristic', startedAt: new Date(Date.now() - 10 * 60_000) },
    });
    const res = await client.analysis();
    expect(res.body.analysis?.id).toBe(stuck.id);
    expect(res.body.analysis?.status).toBe('FAILED');
    expect(res.body.analysis?.error?.code).toBe('ANALYSIS_TIMEOUT');
    const row = await prisma.analysis.findUnique({ where: { id: stuck.id } });
    expect(row?.status).toBe('FAILED');
  });

  it('TC-059: a double click starts one run; both requests see the same analysis', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 150 } });
    const [a, b] = await Promise.all([client.startAnalysis(), client.startAnalysis()]);
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(a.body.analysis.id).toBe(b.body.analysis.id);
    // A refresh while running returns the running analysis too.
    const during = await client.startAnalysis();
    expect(during.body.analysis.id).toBe(a.body.analysis.id);
    expect(['QUEUED', 'COMPARING']).toContain(during.body.analysis.status);
    await waitForAnalysisRun(a.body.analysis.id);

    const ws = await client.workspace();
    expect(await prisma.analysis.count({ where: { sessionId: ws.body.sessionId } })).toBe(1);
    const done = (await client.analysis()).body.analysis!;
    expect(done.status).toBe('COMPLETED');
    expect(done.recommendations).toHaveLength(6);
    expect(await prisma.recommendation.count({ where: { analysisId: done.id } })).toBe(6);
  });

  it('a change made while the analysis runs leaves the finished analysis stale', async () => {
    const { client, entries } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 150 } });
    const started = await client.startAnalysis();
    const ieee = entries.find((e) => e.text === 'IEEE Member')!;
    await client.call(routes.entry.DELETE, `/api/resume-entries/${ieee.id}`, { method: 'DELETE', id: ieee.id });
    await waitForAnalysisRun(started.body.analysis.id);
    const done = (await client.analysis()).body.analysis!;
    expect(done.status).toBe('COMPLETED');
    expect(done.stale).toBe(true);
  });

  it('FR-41: deleting a course used as evidence while the run is going completes the run as stale, not failed', async () => {
    const { client, courses, entries } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 150 } });
    const started = await client.startAnalysis();
    const used = courses.filter((c) => c.status !== 'NOT_CREDITED');
    for (const course of used) {
      const res = await client.call(routes.course.DELETE, `/api/courses/${course.id}`, { method: 'DELETE', id: course.id });
      expect(res.status, res.text).toBe(200);
    }
    for (const entry of entries) {
      await client.call(routes.entry.DELETE, `/api/resume-entries/${entry.id}`, { method: 'DELETE', id: entry.id });
    }
    await waitForAnalysisRun(started.body.analysis.id);
    const done = (await client.analysis()).body.analysis!;
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.stale).toBe(true);
    const gone = new Set([...used.map((c) => c.id), ...entries.map((e) => e.id)]);
    const rows = await prisma.matchResult.findMany({ where: { analysisId: done.id } });
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(gone.has(row.courseId ?? '')).toBe(false);
      expect(gone.has(row.resumeEntryId ?? '')).toBe(false);
    }
  });

  it('review actions are refused while the analysis runs', async () => {
    const { client } = await setupBaseline();
    const first = await client.runAnalysis();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 150 } });
    const started = await client.startAnalysis();
    expectError(await client.call(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' }), 409, 'ANALYSIS_RUNNING');
    // The previous analysis was replaced, so its recommendations are gone.
    expect(await prisma.recommendation.count({ where: { analysisId: first.id } })).toBe(0);
    await waitForAnalysisRun(started.body.analysis.id);
  });

  it('the fabricate scenario is stopped by the fact guards', async () => {
    const { client, courses } = await setupBaseline();
    const notCredited = courses.filter((c) => c.status === 'NOT_CREDITED').map((c) => c.id);
    await client.testControl({ scenario: 'fabricate', scenarioOptions: { fabricatedIds: notCredited } });
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.matches.map((m) => m.status)).toEqual(['ON_RESUME', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'NOT_FOUND']);
    const text = JSON.stringify(analysis);
    for (const banned of ['50%', 'AWS', 'led a team', 'CMPE 999', 'Calculus', 'Circuits']) expect(text).not.toContain(banned);
    expect(analysis.projectIdeas.every((p) => !p.title.toLowerCase().includes('weather dashboard'))).toBe(true);
  });
});
