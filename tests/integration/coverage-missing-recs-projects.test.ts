/**
 * Coverage for FR-20 to FR-30 (TC-027 to TC-039) through the real route handlers:
 * missing items, gaps, nothing-missing, recommendations, evidence, ranking, project ideas,
 * labels, duplicates, regeneration and rejected exclusion.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isSameIdea } from '@/lib/analysis/projects';
import { prisma } from '@/lib/db';
import { PROJECT_LABEL, type AnalysisDTO, type ProjectIdeaDTO, type ResumeEntryDTO } from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type RegenRes = { projectIdeas: ProjectIdeaDTO[]; projectNote: string | null };
const regenerate = (client: Client) => client.call<RegenRes>(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' });

async function addEntry(client: Client, section: string, text: string) {
  const res = await client.call<{ entry: ResumeEntryDTO }>(routes.entries.POST, '/api/resume-entries', {
    method: 'POST',
    json: { section, text },
  });
  expect(res.status, res.text).toBe(201);
  return res.body.entry;
}

async function addRequirement(client: Client, text: string, priority: 'REQUIRED' | 'PREFERRED') {
  const res = await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text, priority } });
  expect(res.status, res.text).toBe(201);
}

async function addCourse(client: Client, code: string, title: string, grade = 'B') {
  const res = await client.call(routes.courses.POST, '/api/courses', {
    method: 'POST',
    json: { code, title, units: 3, term: 'Fall 2026', grade },
  });
  expect(res.status, res.text).toBe(201);
}

describe('FR-20 to FR-23: missing items, gaps, nothing missing', () => {
  it('TC-027: the analysis stores exactly six missing items and six recommendations, none from Not Credited courses', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    expect(await prisma.missingItem.count({ where: { analysisId: analysis.id } })).toBe(6);
    expect(await prisma.recommendation.count({ where: { analysisId: analysis.id } })).toBe(6);
    const text = JSON.stringify(analysis.missingItems);
    for (const code of ['MATH 30', 'EE 90', 'EE 91', 'EE 92']) expect(text).not.toContain(code);
    expect(analysis.missingItems.filter((i) => i.type === 'SKILL').map((i) => i.name).sort()).toEqual([
      'data structures',
      'digital logic',
      'embedded development',
    ]);
  });

  it('FR-20: a course whose code alone is on the resume is not a missing course', async () => {
    const { client } = await setupBaseline();
    await addEntry(client, 'EDUCATION', 'Relevant Coursework: CMPE 146');
    const analysis = await client.runAnalysis();
    const courseNames = analysis.missingItems.filter((i) => i.type !== 'SKILL').map((i) => i.name);
    expect(courseNames).not.toContain('CMPE 146 Embedded Systems');
    expect(courseNames).toEqual(expect.arrayContaining(['CMPE 126 Data Structures', 'CMPE 140 Digital Logic Lab']));
  });

  it('FR-22/TC-030: a Required Not Found requirement is a gap with no missing item, recommendation or project idea', async () => {
    const { client } = await setupBaseline();
    await addRequirement(client, 'quantum cryptography', 'REQUIRED');
    const analysis = await client.runAnalysis();
    expect(analysis.gaps.map((g) => [g.requirementText, g.priority, g.status])).toEqual([
      ['PCB design', 'PREFERRED', 'NOT_FOUND'],
      ['quantum cryptography', 'REQUIRED', 'NOT_FOUND'],
    ]);
    const all = [
      ...analysis.missingItems.flatMap((i) => [i.name, ...i.requirementTexts]),
      ...analysis.recommendations.flatMap((r) => [r.itemName, r.wording, ...r.requirementTexts]),
      ...analysis.projectIdeas.flatMap((p) => [p.title, p.description, ...p.requirementTexts]),
    ].join(' | ').toLowerCase();
    expect(all).not.toContain('quantum');
    expect(all).not.toContain('pcb');
    expect(analysis.recommendations).toHaveLength(6);
  });

  it('FR-23: nothing missing is reported even while a Not Found gap remains listed', async () => {
    const { client } = await setupBaseline({ resume: 'resume_full.pdf' });
    const analysis = await client.runAnalysis();
    expect(analysis.nothingMissing).toBe(true);
    expect(analysis.missingItems).toEqual([]);
    expect(analysis.recommendations).toEqual([]);
    expect(analysis.gaps.map((g) => g.requirementText)).toEqual(['PCB design']);
    expect(analysis.canCreateResume).toBe(false);
  });

  it('FR-23: nothingMissing is false whenever at least one item is missing', async () => {
    const { client } = await setupBaseline({ resume: 'resume_full.pdf' });
    await addCourse(client, 'CMPE 150', 'Operating Systems');
    await addRequirement(client, 'operating systems', 'PREFERRED');
    const analysis = await client.runAnalysis();
    expect(analysis.missingItems.length).toBeGreaterThan(0);
    expect(analysis.nothingMissing).toBe(false);
  });
});

describe('FR-24 to FR-27: recommendations', () => {
  it('FR-25: the skill wording uses the posting word (OS) when the course says Operating Systems', async () => {
    const { client } = await setupBaseline();
    await addCourse(client, 'CMPE 150', 'Operating Systems');
    await addRequirement(client, 'OS', 'PREFERRED');
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'OS');
    expect(match?.status).toBe('TRANSCRIPT_ONLY');
    const skill = analysis.recommendations.find((r) => r.itemType === 'SKILL' && r.itemName === 'OS');
    expect(skill).toBeDefined();
    expect(skill?.wording.startsWith('OS')).toBe(true);
    expect(skill?.section).toBe('SKILLS');
  });

  it('FR-26/TC-034: every recommendation cites its missing item course, which is a credited course on the transcript', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const ws = await client.workspace();
    const credited = ws.body.courses.filter((c) => c.status !== 'NOT_CREDITED').map((c) => `${c.code} ${c.title}`);
    for (const rec of analysis.recommendations) {
      const item = analysis.missingItems.find((i) => i.id === rec.missingItemId);
      expect(item).toBeDefined();
      expect(rec.evidence).toEqual([{ type: 'COURSE', label: item?.courseLabel }]);
      expect(credited).toContain(rec.evidence[0].label);
      expect(rec.wording).toBe(rec.suggestedWording);
    }
  });

  it('FR-24/TC-032: Course, Skill and Lab recommendations go to Relevant Coursework, Skills and Projects', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const expected = { COURSE: 'RELEVANT_COURSEWORK', SKILL: 'SKILLS', LAB_OR_PROJECT_COURSE: 'PROJECTS' } as const;
    for (const rec of analysis.recommendations) expect(rec.section).toBe(expected[rec.itemType]);
    expect(new Set(analysis.recommendations.map((r) => r.itemType))).toEqual(new Set(['COURSE', 'SKILL', 'LAB_OR_PROJECT_COURSE']));
  });

  it('FR-27: the baseline order is Required first, wider coverage first, ranks 1..6 in list order', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const recs = analysis.recommendations;
    expect(recs.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(recs.map((r) => r.coversRequired)).toEqual([true, true, true, true, false, false]);
    expect(recs.slice(4).map((r) => r.itemName).sort()).toEqual(['CMPE 126 Data Structures', 'data structures']);
  });

  it('TC-059: running the analysis twice never duplicates recommendations', async () => {
    const { client } = await setupBaseline();
    const first = await client.runAnalysis();
    const second = await client.runAnalysis();
    expect(second.recommendations).toHaveLength(6);
    expect(new Set(second.recommendations.map((r) => r.missingItemId)).size).toBe(6);
    expect(await prisma.recommendation.count({ where: { analysisId: second.id } })).toBe(6);
    expect(await prisma.recommendation.count({ where: { analysisId: first.id } })).toBe(0);
  });
});

describe('FR-28 to FR-30: project ideas', () => {
  it('FR-28: every idea lists only credited courses and only requirements that are not Not Found', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const notFound = analysis.matches.filter((m) => m.status === 'NOT_FOUND').map((m) => m.requirementText);
    const known = analysis.matches.map((m) => m.requirementText);
    for (const idea of analysis.projectIdeas) {
      for (const label of idea.courseLabels) expect(['CMPE 146 Embedded Systems', 'CMPE 126 Data Structures', 'CMPE 140 Digital Logic Lab']).toContain(label);
      for (const req of idea.requirementTexts) {
        expect(known).toContain(req);
        expect(notFound).not.toContain(req);
      }
      expect(idea.description.length).toBeLessThanOrEqual(300);
    }
  });

  it('FR-29: an idea title already on the resume as a project is never suggested', async () => {
    const { client } = await setupBaseline();
    const first = await client.runAnalysis();
    const taken = first.projectIdeas[0].title;
    await addEntry(client, 'PROJECTS', `${taken} - Built it for fun.`);
    const second = await client.runAnalysis();
    expect(second.projectIdeas.length).toBeGreaterThanOrEqual(3);
    expect(second.projectIdeas.some((i) => isSameIdea(i.title, taken))).toBe(false);
    for (const idea of second.projectIdeas) expect(idea.label).toBe(PROJECT_LABEL);
  });

  it('FR-29: Planned and Rejected ideas keep the Suggested - Not Completed label', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const [a, b] = analysis.projectIdeas;
    expect((await client.patchProject(a.id, { status: 'PLANNED' })).body.project.label).toBe(PROJECT_LABEL);
    expect((await client.patchProject(b.id, { status: 'REJECTED' })).body.project.label).toBe(PROJECT_LABEL);
  });

  it('FR-30: a Completed idea survives regeneration with its confirmed description', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const idea = analysis.projectIdeas[0];
    const done = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    expect(done.status, done.text).toBe(200);
    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    const kept = res.body.projectIdeas.find((i) => i.id === idea.id);
    expect(kept).toMatchObject({ status: 'COMPLETED', completedDescription: 'Built a Python sensor logger.' });
    const active = res.body.projectIdeas.filter((i) => i.status !== 'REJECTED');
    expect(active.length).toBeGreaterThanOrEqual(3);
    expect(active.length).toBeLessThanOrEqual(5);
  });

  it('FR-30: with every idea Planned there is nothing Pending to replace, so the list is unchanged', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'PLANNED' });
    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    expect(res.body.projectIdeas.map((i) => [i.id, i.status])).toEqual(analysis.projectIdeas.map((i) => [i.id, 'PLANNED']));
  });

  it('FR-30/TC-039: a rejected title never comes back across three regenerations and stays Rejected', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const rejected = analysis.projectIdeas[0];
    await client.patchProject(rejected.id, { status: 'REJECTED' });
    for (let round = 0; round < 3; round += 1) {
      const res = await regenerate(client);
      expect(res.status, res.text).toBe(200);
      const others = res.body.projectIdeas.filter((i) => i.id !== rejected.id);
      expect(others.some((i) => isSameIdea(i.title, rejected.title))).toBe(false);
      expect(res.body.projectIdeas.find((i) => i.id === rejected.id)?.status).toBe('REJECTED');
    }
  });

  it('FR-30: regeneration persists: GET /api/analysis returns the regenerated list', async () => {
    const { client } = await setupBaseline();
    await client.runAnalysis();
    const res = await regenerate(client);
    const after = (await client.analysis()).body.analysis as AnalysisDTO;
    expect(after.projectIdeas.map((i) => i.id)).toEqual(res.body.projectIdeas.map((i) => i.id));
    expect(after.projectNote).toBe(res.body.projectNote);
  });

  it('FR-30: regeneration is refused while the analysis is Out of Date', async () => {
    const { client } = await setupBaseline();
    await client.runAnalysis();
    await addEntry(client, 'SKILLS', 'Git');
    expectError(await regenerate(client), 409, 'ANALYSIS_STALE');
  });

  it('FR-30: regeneration without any analysis is refused with an explanation', async () => {
    const { client } = await setupBaseline();
    const res = await regenerate(client);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const body = res.body as { error?: { message?: string; action?: string } };
    expect(body.error?.message).toBeTruthy();
    expect(body.error?.action).toBeTruthy();
  });
});
