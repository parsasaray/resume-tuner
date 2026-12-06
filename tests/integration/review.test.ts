/**
 * Review (FR-30 to FR-35) and the updated resume (FR-36 to FR-39).
 */
import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resumeToLines } from '@/lib/resume/builder';
import { toWinAnsi } from '@/lib/resume/pdf';
import { PROJECT_LABEL, type AnalysisDTO, type ProjectIdeaDTO, type ReviewCountsDTO, type UpdatedResumeDTO } from '@/lib/types';
import { getServerAiProvider } from '@/lib/server/provider';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(() => {
  vi.restoreAllMocks();
  resetTestState();
});

type ResumeRes = { updatedResume: UpdatedResumeDTO };
type RegenRes = { projectIdeas: ProjectIdeaDTO[]; projectNote: string | null };

async function analysed(options?: Parameters<typeof setupBaseline>[0]) {
  const baseline = await setupBaseline(options);
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  return { ...baseline, analysis };
}

const createResume = (client: Client) => client.call<ResumeRes>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
const getResume = (client: Client) => client.call<{ updatedResume: UpdatedResumeDTO | null }>(routes.updatedResume.GET, '/api/updated-resume');
const regenerate = (client: Client) => client.call<RegenRes>(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' });

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

async function docxLines(buffer: Buffer): Promise<string> {
  return collapse((await mammoth.extractRawText({ buffer })).value);
}
async function pdfLines(buffer: Buffer): Promise<string> {
  return collapse((await extractText(new Uint8Array(buffer), { mergePages: true })).text);
}

describe('recommendation status (FR-31 to FR-33)', () => {
  it('TC-041: accepting needs the affirmation in the same request', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED' }), 400, 'AFFIRMATION_REQUIRED');
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: false }), 400, 'AFFIRMATION_REQUIRED');
    const ok = await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    expect(ok.status).toBe(200);
    expect(ok.body.recommendation.status).toBe('ACCEPTED');
  });

  it('TC-040: every recommendation status can be chosen at any time', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[1];
    for (const [json, expected] of [
      [{ status: 'REJECTED' }, 'REJECTED'],
      [{ status: 'PENDING' }, 'PENDING'],
      [{ status: 'ACCEPTED', affirmed: true }, 'ACCEPTED'],
      [{ status: 'REJECTED' }, 'REJECTED'],
    ] as const) {
      const res = await client.patchRecommendation(rec.id, json);
      expect(res.body.recommendation.status).toBe(expected);
    }
  });

  it('TC-042: wording of 300 characters is saved and used in the resume; 301 is refused', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    const exact = `Embedded development ${'x'.repeat(300 - 'Embedded development '.length)}`;
    expect(exact.length).toBe(300);
    const tooLong = await client.patchRecommendation(rec.id, { wording: `${exact}y` });
    const error = expectError(tooLong, 400, 'TEXT_TOO_LONG');
    expect(error.message).toContain('301');
    expect(error.action).toContain('300');
    expectError(await client.patchRecommendation(rec.id, { wording: '   ' }), 400, 'TEXT_BLANK');

    const saved = await client.patchRecommendation(rec.id, { wording: exact, status: 'ACCEPTED', affirmed: true });
    expect(saved.body.recommendation.wording).toBe(exact);
    const resume = await createResume(client);
    const skills = resume.body.updatedResume.content.sections.find((s) => s.key === 'SKILLS')!;
    expect(skills.items.map((i) => i.text)).toContain(exact);
  });
});

describe('project ideas (FR-30, FR-31, FR-34)', () => {
  it('TC-043/TC-044: completing needs the checkbox and a 1 to 300 character description', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED' }), 400, 'COMPLETION_CONFIRMATION_REQUIRED');
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', description: 'Built a Python sensor logger.' }), 400, 'COMPLETION_CONFIRMATION_REQUIRED');
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true }), 400, 'DESCRIPTION_REQUIRED');
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: ' ' }), 400, 'DESCRIPTION_REQUIRED');
    const err = expectError(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'a'.repeat(301) }), 400, 'TEXT_TOO_LONG');
    expect(err.message).toContain('301');

    const ok300 = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'b'.repeat(300) });
    expect(ok300.status).toBe(200);
    const done = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    expect(done.body.project).toMatchObject({ status: 'COMPLETED', completedDescription: 'Built a Python sensor logger.', label: 'Completed' });

    // Leaving Completed clears the confirmation and the label returns.
    const planned = await client.patchProject(idea.id, { status: 'PLANNED' });
    expect(planned.body.project).toMatchObject({ status: 'PLANNED', completedDescription: null, label: PROJECT_LABEL });
  });

  it('TC-040: every project status can be chosen', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[1];
    for (const status of ['PLANNED', 'REJECTED', 'PENDING'] as const) {
      expect((await client.patchProject(idea.id, { status })).body.project.status).toBe(status);
    }
    const done = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Done it.' });
    expect(done.body.project.status).toBe('COMPLETED');
  });

  it('TC-039: regeneration replaces only Pending ideas; rejected ideas never return; statuses are kept', async () => {
    const { client, analysis } = await analysed();
    const [rejected, pending, planned] = analysis.projectIdeas;
    await client.patchProject(rejected.id, { status: 'REJECTED' });
    await client.patchProject(planned.id, { status: 'PLANNED' });
    const pendingBefore = analysis.projectIdeas.filter((i) => i.id !== rejected.id && i.id !== planned.id);
    const seenTitles = new Set(analysis.projectIdeas.map((i) => i.title));

    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    const ideas = res.body.projectIdeas;
    expect(ideas.find((i) => i.id === rejected.id)?.status).toBe('REJECTED');
    expect(ideas.find((i) => i.id === planned.id)?.status).toBe('PLANNED');
    expect(ideas.find((i) => i.id === pending.id)).toBeUndefined();
    const fresh = ideas.filter((i) => i.status === 'PENDING');
    expect(fresh).toHaveLength(pendingBefore.length);
    for (const idea of fresh) {
      expect(seenTitles.has(idea.title)).toBe(false);
      expect(idea.label).toBe(PROJECT_LABEL);
    }
    const active = ideas.filter((i) => i.status !== 'REJECTED');
    expect(active.length).toBeGreaterThanOrEqual(3);
    expect(active.length).toBeLessThanOrEqual(5);

    // Five more rounds: still never a title seen before, never the rejected one.
    for (const idea of ideas) seenTitles.add(idea.title);
    for (let round = 0; round < 5; round += 1) {
      const next = await regenerate(client);
      const newOnes = next.body.projectIdeas.filter((i) => i.status === 'PENDING' && !seenTitles.has(i.title));
      const repeats = next.body.projectIdeas.filter((i) => i.status === 'PENDING' && seenTitles.has(i.title));
      // Either new titles, or (if templates ran out) the old Pending ones were kept with a note.
      if (newOnes.length === 0) expect(next.body.projectNote).toBeTruthy();
      else expect(repeats).toHaveLength(0);
      expect(next.body.projectIdeas.some((i) => i.title === rejected.title && i.status !== 'REJECTED')).toBe(false);
      for (const idea of next.body.projectIdeas) seenTitles.add(idea.title);
    }
  });

  it('FR-30: a provider idea that is a rejected title with one word dropped does not come back', async () => {
    const { client, analysis } = await analysed();
    const rejected = analysis.projectIdeas.find((i) => i.title.split(' ').length === 4);
    if (!rejected) throw new Error('expected a four-word template title');
    await client.patchProject(rejected.id, { status: 'REJECTED' });
    const words = rejected.title.split(' ');
    const nearCopy = [words[0], ...words.slice(2)].join(' ');
    const provider = getServerAiProvider();
    const spy = vi.spyOn(provider, 'suggestProjectIdeas').mockImplementation(async (input) => {
      const pair = input.supportPairs.find(
        (p) => rejected.courseLabels.includes(`${p.course.code} ${p.course.title}`) && rejected.requirementTexts.includes(p.requirement.text),
      );
      if (!pair) throw new Error('no support pair for the rejected idea');
      return [{ title: nearCopy, description: rejected.description, courseIds: [pair.course.id], requirementIds: [pair.requirement.id], effort: rejected.effort }];
    });

    const res = await regenerate(client);
    expect(res.status, res.text).toBe(200);
    expect(spy).toHaveBeenCalled();
    expect(res.body.projectIdeas.map((i) => i.title)).not.toContain(nearCopy);
  });

  it('regeneration tops up to three active ideas when most were rejected, and never exceeds five', async () => {
    const { client, analysis } = await analysed();
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'REJECTED' });
    const res = await regenerate(client);
    const active = res.body.projectIdeas.filter((i) => i.status !== 'REJECTED');
    expect(active.length).toBeGreaterThanOrEqual(3);
    expect(active.length).toBeLessThanOrEqual(5);
    const rejectedTitles = analysis.projectIdeas.map((i) => i.title);
    for (const idea of active) expect(rejectedTitles).not.toContain(idea.title);
  });
});

describe('review counts (FR-35)', () => {
  it('TC-045: counts match exactly', async () => {
    const { client, analysis } = await analysed();
    const [r1, r2, r3] = analysis.recommendations;
    await client.patchRecommendation(r1.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(r2.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(r3.id, { status: 'REJECTED' });
    const [p1, p2] = analysis.projectIdeas;
    await client.patchProject(p1.id, { status: 'PLANNED' });
    await client.patchProject(p2.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });

    const after = (await client.analysis()).body.analysis!;
    const expected: ReviewCountsDTO = {
      recommendations: { PENDING: 3, ACCEPTED: 2, REJECTED: 1 },
      projects: { PENDING: analysis.projectIdeas.length - 2, PLANNED: 1, REJECTED: 0, COMPLETED: 1 },
    };
    expect(after.counts).toEqual(expected);
  });
});

describe('updated resume (FR-36 to FR-39)', () => {
  it('TC-046/TC-051: unavailable with nothing approved (Planned does not count); available after one accept', async () => {
    const { client, analysis } = await analysed();
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'PLANNED' });
    let current = (await client.analysis()).body.analysis!;
    expect(current.canCreateResume).toBe(false);
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
    expectError(await client.call(routes.docx.GET, '/api/updated-resume/docx'), 409, 'RESUME_NOT_AVAILABLE');
    expectError(await client.call(routes.pdf.GET, '/api/updated-resume/pdf'), 409, 'RESUME_NOT_AVAILABLE');
    expect((await getResume(client)).body.updatedResume).toBeNull();

    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    current = (await client.analysis()).body.analysis!;
    expect(current.canCreateResume).toBe(true);
    expect((await createResume(client)).status).toBe(201);

    // Withdrawing the approval makes downloads refused again.
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'PENDING' });
    expectError(await client.call(routes.docx.GET, '/api/updated-resume/docx'), 409, 'RESUME_NOT_AVAILABLE');
  });

  it('TC-047: original entries unchanged; accepted and completed items in the right sections; others absent', async () => {
    const { client, analysis } = await analysed();
    const course = analysis.recommendations.find((r) => r.section === 'RELEVANT_COURSEWORK')!;
    const skill = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    const rejected = analysis.recommendations.find((r) => r.section === 'PROJECTS')!;
    await client.patchRecommendation(course.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(skill.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(rejected.id, { status: 'REJECTED' });
    const [completed, planned, rejectedIdea] = analysis.projectIdeas;
    await client.patchProject(completed.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    await client.patchProject(planned.id, { status: 'PLANNED' });
    await client.patchProject(rejectedIdea.id, { status: 'REJECTED' });

    const res = await createResume(client);
    expect(res.status, res.text).toBe(201);
    const { content, changes, outOfSync } = res.body.updatedResume;
    expect(outOfSync).toBe(false);
    expect(content.header).toEqual(['Alex Chen']);
    const section = (key: string) => content.sections.find((s) => s.key === key)!;
    const originals = content.sections.flatMap((s) => s.items.filter((i) => !i.added).map((i) => i.text));
    expect(originals).toEqual(['B.S. Computer Engineering', 'Python', 'Weather Dashboard - Built a Python dashboard.', 'Test Intern - Automated reports.', 'IEEE Member']);

    expect(section('EDUCATION').items.find((i) => i.added)?.text).toBe(course.wording);
    expect(section('EDUCATION').items.find((i) => i.added)?.group).toBe('Relevant Coursework');
    expect(section('SKILLS').items.find((i) => i.added)?.text).toBe(skill.wording);
    expect(section('PROJECTS').items.filter((i) => i.added).map((i) => i.text)).toEqual([`${completed.title}: Built a Python sensor logger.`]);

    const all = JSON.stringify(content);
    expect(all).not.toContain(rejected.wording);
    expect(all).not.toContain(planned.title);
    expect(all).not.toContain(rejectedIdea.title);
    for (const pending of analysis.recommendations.filter((r) => ![course.id, skill.id, rejected.id].includes(r.id))) {
      expect(content.sections.flatMap((s) => s.items).some((i) => i.source?.id === pending.id)).toBe(false);
    }
    expect(changes.filter((c) => c.kind === 'ADDED_ITEM')).toHaveLength(3);
  });

  it('TC-048: an item already on the resume is not duplicated; a missing target section is created', async () => {
    const { client, entries } = await analysed();
    // Remove the Projects section entirely and re-run, then accept the lab recommendation that targets it.
    const weather = entries.find((e) => e.section === 'PROJECTS')!;
    await client.call(routes.entry.DELETE, `/api/resume-entries/${weather.id}`, { method: 'DELETE', id: weather.id });
    const fresh = await client.runAnalysis();
    const skill2 = fresh.recommendations.find((r) => r.section === 'SKILLS')!;
    const lab = fresh.recommendations.find((r) => r.section === 'PROJECTS')!;
    await client.patchRecommendation(skill2.id, { wording: 'Python', status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(lab.id, { status: 'ACCEPTED', affirmed: true });

    const res = await createResume(client);
    const { content, changes } = res.body.updatedResume;
    const skills = content.sections.find((s) => s.key === 'SKILLS')!;
    expect(skills.items.filter((i) => i.text === 'Python')).toHaveLength(1);
    expect(changes.some((c) => c.kind === 'SKIPPED_DUPLICATE' && c.text === 'Python')).toBe(true);
    const projects = content.sections.find((s) => s.key === 'PROJECTS')!;
    expect(projects.created).toBe(true);
    expect(projects.items.map((i) => i.text)).toEqual([lab.wording]);
    expect(changes.some((c) => c.kind === 'CREATED_SECTION')).toBe(true);
  });

  it('TC-049/TC-050: a preview edit is saved and appears in both downloads, which hold the same content', async () => {
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    await client.patchProject(analysis.projectIdeas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    const created = await createResume(client);
    const content = structuredClone(created.body.updatedResume.content);
    const skills = content.sections.find((s) => s.key === 'SKILLS')!;
    skills.heading = 'Technical Skills';

    const saved = await client.call<ResumeRes>(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } });
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body.updatedResume.content.sections.find((s) => s.key === 'SKILLS')?.heading).toBe('Technical Skills');
    expect((await getResume(client)).body.updatedResume?.content.sections.find((s) => s.key === 'SKILLS')?.heading).toBe('Technical Skills');

    const docx = await client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
    expect(docx.status).toBe(200);
    expect(docx.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(docx.headers.get('content-disposition')).toBe('attachment; filename="resume-tuner-updated-resume.docx"');
    const pdf = await client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toBe('attachment; filename="resume-tuner-updated-resume.pdf"');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const docxText = await docxLines(docx.body);
    const pdfText = await pdfLines(pdf.body);
    const lines = resumeToLines(saved.body.updatedResume.content);
    expect(lines).toContain('Technical Skills');
    let docxFrom = 0;
    let pdfFrom = 0;
    for (const line of lines) {
      const d = docxText.indexOf(collapse(line), docxFrom);
      const p = pdfText.indexOf(collapse(toWinAnsi(line)), pdfFrom);
      expect(d, `DOCX missing "${line}"`).toBeGreaterThanOrEqual(0);
      expect(p, `PDF missing "${line}"`).toBeGreaterThanOrEqual(0);
      docxFrom = d + collapse(line).length;
      pdfFrom = p + collapse(toWinAnsi(line)).length;
    }
  });

  it('PATCH validates the content; rebuild replaces preview edits; outOfSync follows approvals', async () => {
    const { client, analysis } = await analysed();
    expectError(await client.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content: { header: [], sections: [] } } }), 409, 'RESUME_NOT_AVAILABLE');
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    expectError(await client.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content: { header: [], sections: [] } } }), 404, 'NO_UPDATED_RESUME');

    const created = await createResume(client);
    const content = structuredClone(created.body.updatedResume.content);
    content.sections[0].heading = '';
    expectError(await client.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } }), 400, 'VALIDATION');
    content.sections[0].heading = 'Schooling';
    await client.call(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } });

    await client.patchRecommendation(analysis.recommendations[1].id, { status: 'ACCEPTED', affirmed: true });
    expect((await getResume(client)).body.updatedResume?.outOfSync).toBe(true);
    const rebuilt = await createResume(client);
    expect(rebuilt.status).toBe(201);
    expect(rebuilt.body.updatedResume.outOfSync).toBe(false);
    expect(rebuilt.body.updatedResume.content.sections[0].heading).toBe('Education');
    expect(rebuilt.body.updatedResume.id).toBe(created.body.updatedResume.id);
  });
});

describe('analysis DTO after review', () => {
  it('canCreateResume turns true with one Completed project alone', async () => {
    const { client, analysis } = await analysed();
    await client.patchProject(analysis.projectIdeas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' });
    const after: AnalysisDTO = (await client.analysis()).body.analysis!;
    expect(after.canCreateResume).toBe(true);
  });
});
