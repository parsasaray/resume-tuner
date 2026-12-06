/**
 * Coverage review for FR-31 to FR-40 (TC-040 to TC-052): edge cases and
 * boundaries the main review suite does not pin down.
 */
import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { afterEach, describe, expect, it } from 'vitest';
import { readFixture } from '../fixtures/helpers';
import { resumeToLines } from '@/lib/resume/builder';
import { toWinAnsi } from '@/lib/resume/pdf';
import type { AnalysisDTO, ResumeDocument, ResumeEntryDTO, UpdatedResumeDTO } from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type ResumeRes = { updatedResume: UpdatedResumeDTO };

async function analysed() {
  const baseline = await setupBaseline();
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  return { ...baseline, analysis };
}

const createResume = (client: Client) => client.call<ResumeRes>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
const saveResume = (client: Client, content: unknown) =>
  client.call<ResumeRes>(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } });
const docx = (client: Client) => client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
const pdf = (client: Client) => client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');
const current = async (client: Client) => (await client.analysis()).body.analysis as AnalysisDTO;

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const docxText = async (b: Buffer) => collapse((await mammoth.extractRawText({ buffer: b })).value);
const pdfText = async (b: Buffer) => collapse((await extractText(new Uint8Array(b), { mergePages: true })).text);

function allItems(content: ResumeDocument) {
  return content.sections.flatMap((s) => s.items);
}

describe('FR-31: statuses can be changed at any time', () => {
  it('FR-31: a recommendation goes Accepted -> Rejected -> Pending -> Accepted, and the DTO shows each at once', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expect(rec.status).toBe('PENDING');
    const steps: [unknown, string][] = [
      [{ status: 'ACCEPTED', affirmed: true }, 'ACCEPTED'],
      [{ status: 'REJECTED' }, 'REJECTED'],
      [{ status: 'PENDING' }, 'PENDING'],
      [{ status: 'ACCEPTED', affirmed: true }, 'ACCEPTED'],
    ];
    for (const [json, expected] of steps) {
      const res = await client.patchRecommendation(rec.id, json);
      expect(res.status, res.text).toBe(200);
      expect(res.body.recommendation.status).toBe(expected);
      expect((await current(client)).recommendations.find((r) => r.id === rec.id)?.status).toBe(expected);
    }
  });

  it('FR-31: every project idea starts Pending and can move Completed -> Rejected -> Planned -> Pending', async () => {
    const { client, analysis } = await analysed();
    expect(analysis.projectIdeas.every((p) => p.status === 'PENDING')).toBe(true);
    expect(analysis.recommendations.every((r) => r.status === 'PENDING')).toBe(true);
    const idea = analysis.projectIdeas[0];
    const steps: [unknown, string][] = [
      [{ status: 'COMPLETED', confirmed: true, description: 'Built it.' }, 'COMPLETED'],
      [{ status: 'REJECTED' }, 'REJECTED'],
      [{ status: 'PLANNED' }, 'PLANNED'],
      [{ status: 'PENDING' }, 'PENDING'],
    ];
    for (const [json, expected] of steps) {
      const res = await client.patchProject(idea.id, json);
      expect(res.status, res.text).toBe(200);
      expect((await current(client)).projectIdeas.find((p) => p.id === idea.id)?.status).toBe(expected);
    }
  });

  it('FR-31: statuses outside each vocabulary are refused', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const idea = analysis.projectIdeas[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'PLANNED' }), 400, 'VALIDATION');
    expectError(await client.patchRecommendation(rec.id, { status: 'COMPLETED' }), 400, 'VALIDATION');
    expectError(await client.patchRecommendation(rec.id, { status: 'accepted', affirmed: true }), 400, 'VALIDATION');
    expectError(await client.patchProject(idea.id, { status: 'ACCEPTED' }), 400, 'VALIDATION');
    const after = await current(client);
    expect(after.recommendations.find((r) => r.id === rec.id)?.status).toBe('PENDING');
    expect(after.projectIdeas.find((p) => p.id === idea.id)?.status).toBe('PENDING');
  });

  it('FR-31: an unknown id, or an id from another session, is 404 and changes nothing', async () => {
    const a = await analysed();
    const b = await analysed();
    expectError(await a.client.patchRecommendation('does-not-exist', { status: 'REJECTED' }), 404, 'NOT_FOUND');
    expectError(await a.client.patchProject('does-not-exist', { status: 'PLANNED' }), 404, 'NOT_FOUND');
    const foreignRec = b.analysis.recommendations[0];
    const foreignIdea = b.analysis.projectIdeas[0];
    expectError(await a.client.patchRecommendation(foreignRec.id, { status: 'ACCEPTED', affirmed: true }), 404, 'NOT_FOUND');
    expectError(await a.client.patchProject(foreignIdea.id, { status: 'PLANNED' }), 404, 'NOT_FOUND');
    const bNow = await current(b.client);
    expect(bNow.recommendations.find((r) => r.id === foreignRec.id)?.status).toBe('PENDING');
    expect(bNow.projectIdeas.find((p) => p.id === foreignIdea.id)?.status).toBe('PENDING');
  });
});

describe('FR-32: accept needs the affirmation', () => {
  it('FR-32: re-accepting after a rejection needs the affirmation again', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchRecommendation(rec.id, { status: 'REJECTED' });
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED' }), 400, 'AFFIRMATION_REQUIRED');
    expect((await current(client)).recommendations.find((r) => r.id === rec.id)?.status).toBe('REJECTED');
  });

  it('FR-32: only the boolean true counts as the affirmation', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: 'true' }), 400, 'VALIDATION');
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: 1 }), 400, 'VALIDATION');
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: null }), 400, 'VALIDATION');
    expect((await current(client)).recommendations.find((r) => r.id === rec.id)?.status).toBe('PENDING');
  });

  it('FR-32: a refused accept saves nothing from the same request (wording stays as it was)', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expectError(await client.patchRecommendation(rec.id, { status: 'ACCEPTED', wording: 'Changed wording' }), 400, 'AFFIRMATION_REQUIRED');
    const after = (await current(client)).recommendations.find((r) => r.id === rec.id)!;
    expect(after.wording).toBe(rec.wording);
    expect(after.status).toBe('PENDING');
  });

  it('FR-32: the affirmation alone (no status) does not accept', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    const res = await client.patchRecommendation(rec.id, { affirmed: true });
    expect(res.status).toBe(200);
    expect(res.body.recommendation.status).toBe('PENDING');
    expect((await current(client)).canCreateResume).toBe(false);
  });
});

describe('FR-33: wording edits (300 characters)', () => {
  it('FR-33: wording is trimmed; 300 characters with surrounding spaces is accepted, 301 after trimming is refused', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    const exact = 'w'.repeat(300);
    const ok = await client.patchRecommendation(rec.id, { wording: `   ${exact}   ` });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.recommendation.wording).toBe(exact);
    const err = expectError(await client.patchRecommendation(rec.id, { wording: `  ${'w'.repeat(301)}  ` }), 400, 'TEXT_TOO_LONG');
    expect(err.message).toContain('301');
    expect(err.message).toContain('300');
    expect((await current(client)).recommendations.find((r) => r.id === rec.id)?.wording).toBe(exact);
  });

  it('FR-33: a 1-character wording is the lower boundary; empty is refused', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    expectError(await client.patchRecommendation(rec.id, { wording: '' }), 400, 'TEXT_BLANK');
    const ok = await client.patchRecommendation(rec.id, { wording: 'Q' });
    expect(ok.status).toBe(200);
    expect(ok.body.recommendation.wording).toBe('Q');
  });

  it('FR-33: wording edited after accepting is the wording used in the rebuilt resume', async () => {
    const { client, analysis } = await analysed();
    const rec = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    const first = await createResume(client);
    expect(allItems(first.body.updatedResume.content).map((i) => i.text)).toContain(rec.wording);

    const edited = await client.patchRecommendation(rec.id, { wording: 'Embedded development coursework' });
    expect(edited.body.recommendation.status).toBe('ACCEPTED');
    const again = await createResume(client);
    const texts = allItems(again.body.updatedResume.content).map((i) => i.text);
    expect(texts).toContain('Embedded development coursework');
    expect(texts).not.toContain(rec.wording);
  });
});

describe('FR-34: completing a project idea (300 characters)', () => {
  it('FR-34: re-completing after leaving Completed needs the checkbox again', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    await client.patchProject(idea.id, { status: 'PENDING' });
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', description: 'Built a Python sensor logger.' }), 400, 'COMPLETION_CONFIRMATION_REQUIRED');
    expectError(await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: 'true', description: 'x' }), 400, 'VALIDATION');
  });

  it('FR-34: a 300-character description with surrounding spaces is trimmed and accepted; it reaches the resume verbatim', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    const exact = `Built ${'d'.repeat(294)}`;
    expect(exact.length).toBe(300);
    const ok = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: `  ${exact}  ` });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.project.completedDescription).toBe(exact);
    const resume = await createResume(client);
    const projects = resume.body.updatedResume.content.sections.find((s) => s.key === 'PROJECTS')!;
    expect(projects.items.filter((i) => i.added).map((i) => i.text)).toEqual([`${idea.title}: ${exact}`]);
  });

  it('FR-34: editing the description of a Completed idea keeps the 300 limit (301 refused, 300 accepted)', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' });
    const err = expectError(await client.patchProject(idea.id, { description: 'e'.repeat(301) }), 400, 'TEXT_TOO_LONG');
    expect(err.message).toContain('301');
    const ok = await client.patchProject(idea.id, { description: 'e'.repeat(300) });
    expect(ok.status).toBe(200);
    expect(ok.body.project).toMatchObject({ status: 'COMPLETED', completedDescription: 'e'.repeat(300) });
    expectError(await client.patchProject(idea.id, { description: '   ' }), 400, 'TEXT_BLANK');
  });

  it('FR-34: a description sent for a Planned idea does not complete it and keeps it off the resume', async () => {
    const { client, analysis } = await analysed();
    const [planned, other] = analysis.projectIdeas;
    await client.patchProject(planned.id, { status: 'PLANNED' });
    const res = await client.patchProject(planned.id, { description: 'Built a Python sensor logger.', confirmed: true });
    expect(res.status).toBe(200);
    expect(res.body.project.status).toBe('PLANNED');
    expect(res.body.project.completedDescription).toBeNull();
    expect((await current(client)).canCreateResume).toBe(false);
    await client.patchProject(other.id, { status: 'COMPLETED', confirmed: true, description: 'Built a logger.' });
    const resume = await createResume(client);
    expect(JSON.stringify(resume.body.updatedResume.content)).not.toContain(planned.title);
  });
});

describe('FR-35: review counts', () => {
  it('FR-35: right after the analysis every item is counted as Pending and every other count is 0', async () => {
    const { analysis } = await analysed();
    expect(analysis.counts).toEqual({
      recommendations: { PENDING: analysis.recommendations.length, ACCEPTED: 0, REJECTED: 0 },
      projects: { PENDING: analysis.projectIdeas.length, PLANNED: 0, REJECTED: 0, COMPLETED: 0 },
    });
    expect(analysis.recommendations.length).toBeGreaterThan(0);
  });

  it('FR-35: counts follow every change, including moves back', async () => {
    const { client, analysis } = await analysed();
    const n = analysis.projectIdeas.length;
    const r = analysis.recommendations.length;
    const [r1, r2] = analysis.recommendations;
    const [p1, p2, p3] = analysis.projectIdeas;
    await client.patchRecommendation(r1.id, { status: 'REJECTED' });
    await client.patchRecommendation(r2.id, { status: 'REJECTED' });
    await client.patchProject(p1.id, { status: 'REJECTED' });
    await client.patchProject(p2.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' });
    await client.patchProject(p3.id, { status: 'PLANNED' });
    expect((await current(client)).counts).toEqual({
      recommendations: { PENDING: r - 2, ACCEPTED: 0, REJECTED: 2 },
      projects: { PENDING: n - 3, PLANNED: 1, REJECTED: 1, COMPLETED: 1 },
    });
    await client.patchRecommendation(r2.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchProject(p2.id, { status: 'PENDING' });
    expect((await current(client)).counts).toEqual({
      recommendations: { PENDING: r - 2, ACCEPTED: 1, REJECTED: 1 },
      projects: { PENDING: n - 2, PLANNED: 1, REJECTED: 1, COMPLETED: 0 },
    });
  });
});

describe('FR-36: Create Updated Resume gating', () => {
  it('FR-36: Rejected items alone do not enable it; one Completed project does; leaving Completed disables it again', async () => {
    const { client, analysis } = await analysed();
    for (const rec of analysis.recommendations) await client.patchRecommendation(rec.id, { status: 'REJECTED' });
    for (const idea of analysis.projectIdeas) await client.patchProject(idea.id, { status: 'REJECTED' });
    expect((await current(client)).canCreateResume).toBe(false);
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');

    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built it.' });
    expect((await current(client)).canCreateResume).toBe(true);
    expect((await createResume(client)).status).toBe(201);

    await client.patchProject(idea.id, { status: 'PLANNED' });
    expect((await current(client)).canCreateResume).toBe(false);
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
    expectError(await pdf(client), 409, 'RESUME_NOT_AVAILABLE');
  });
});

describe('FR-37: resume content', () => {
  it('FR-37: original entries keep their exact text, and edited extracted entries are what the resume uses', async () => {
    const { client, entries } = await analysed();
    const python = entries.find((e) => e.text === 'Python')!;
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', id: python.id, json: { text: 'Python 3' } });
    const fresh = await client.runAnalysis();
    await client.patchRecommendation(fresh.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const { content } = (await createResume(client)).body.updatedResume;
    const originals = allItems(content).filter((i) => !i.added).map((i) => i.text);
    expect(originals).toEqual(['B.S. Computer Engineering', 'Python 3', 'Weather Dashboard - Built a Python dashboard.', 'Test Intern - Automated reports.', 'IEEE Member']);
  });

  it('FR-37: a Pending-only recommendation set and Rejected projects never appear even when other items are approved', async () => {
    const { client, analysis } = await analysed();
    const accepted = analysis.recommendations[0];
    await client.patchRecommendation(accepted.id, { status: 'ACCEPTED', affirmed: true });
    const [rejectedIdea, pendingIdea] = analysis.projectIdeas;
    await client.patchProject(rejectedIdea.id, { status: 'REJECTED' });
    const { content, changes } = (await createResume(client)).body.updatedResume;
    const added = allItems(content).filter((i) => i.added);
    expect(added.map((i) => i.source)).toEqual([{ type: 'RECOMMENDATION', id: accepted.id }]);
    const text = JSON.stringify(content);
    expect(text).not.toContain(rejectedIdea.title);
    expect(text).not.toContain(pendingIdea.title);
    expect(changes.filter((c) => c.kind === 'ADDED_ITEM')).toHaveLength(1);
  });

  it('FR-37: a Projects recommendation whose wording equals an existing project entry is skipped as a duplicate', async () => {
    const { client, analysis } = await analysed();
    const lab = analysis.recommendations.find((r) => r.section === 'PROJECTS')!;
    await client.patchRecommendation(lab.id, { wording: 'Weather Dashboard - Built a Python dashboard.', status: 'ACCEPTED', affirmed: true });
    const { content, changes } = (await createResume(client)).body.updatedResume;
    const projects = content.sections.find((s) => s.key === 'PROJECTS')!;
    expect(projects.items.map((i) => i.text)).toEqual(['Weather Dashboard - Built a Python dashboard.']);
    expect(projects.created).toBe(false);
    expect(changes).toEqual([expect.objectContaining({ kind: 'SKIPPED_DUPLICATE', text: 'Weather Dashboard - Built a Python dashboard.' })]);
  });

  it('FR-37: with no Education section, an accepted course creates Education with the Relevant Coursework group', async () => {
    const { client, entries } = await analysed();
    const edu = entries.find((e) => e.section === 'EDUCATION')!;
    await client.call(routes.entry.DELETE, `/api/resume-entries/${edu.id}`, { method: 'DELETE', id: edu.id });
    const fresh = await client.runAnalysis();
    const course = fresh.recommendations.find((r) => r.section === 'RELEVANT_COURSEWORK')!;
    await client.patchRecommendation(course.id, { status: 'ACCEPTED', affirmed: true });
    const { content, changes } = (await createResume(client)).body.updatedResume;
    const education = content.sections.find((s) => s.key === 'EDUCATION')!;
    expect(education.created).toBe(true);
    expect(education.items).toEqual([expect.objectContaining({ text: course.wording, added: true, group: 'Relevant Coursework' })]);
    expect(changes.some((c) => c.kind === 'CREATED_SECTION' && c.section === 'Education')).toBe(true);
  });

  it('FR-37 / FR-39: the uploaded original is byte-for-byte unchanged after create, edit and both downloads', async () => {
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const created = await createResume(client);
    const content = structuredClone(created.body.updatedResume.content);
    content.sections[0].heading = 'Schooling';
    expect((await saveResume(client, content)).status).toBe(200);
    expect((await docx(client)).status).toBe(200);
    expect((await pdf(client)).status).toBe(200);
    const original = await client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(original.status).toBe(200);
    expect(Buffer.compare(original.body, readFixture('resume_A.pdf'))).toBe(0);
    const extracted = await client.call<{ resume: { entries: ResumeEntryDTO[] } }>(routes.extracted.GET, '/api/extracted');
    expect(extracted.text).not.toContain('Schooling');
  });
});

describe('FR-38: preview editing', () => {
  it('FR-38: edits to a header line, an original item and an added item all reach both downloads', async () => {
    const { client, analysis } = await analysed();
    const skill = analysis.recommendations.find((r) => r.section === 'SKILLS')!;
    await client.patchRecommendation(skill.id, { status: 'ACCEPTED', affirmed: true });
    const created = await createResume(client);
    const content = structuredClone(created.body.updatedResume.content);
    content.header[0] = 'Alexandra Chen';
    const skills = content.sections.find((s) => s.key === 'SKILLS')!;
    skills.items.find((i) => !i.added)!.text = 'Python 3.12';
    skills.items.find((i) => i.added)!.text = 'Embedded firmware coursework';
    const saved = await saveResume(client, content);
    expect(saved.status, saved.text).toBe(200);

    const [d, p] = await Promise.all([docx(client).then((r) => docxText(r.body)), pdf(client).then((r) => pdfText(r.body))]);
    for (const text of [d, p]) {
      expect(text).toContain('Alexandra Chen');
      expect(text).toContain('Python 3.12');
      expect(text).toContain('Embedded firmware coursework');
      expect(text).not.toContain(skill.wording);
    }
    for (const line of resumeToLines(saved.body.updatedResume.content)) {
      expect(d).toContain(collapse(line));
      expect(p).toContain(collapse(toWinAnsi(line)));
    }
  });

  it('FR-38: preview item text is limited to 500 characters (500 saved, 501 refused)', async () => {
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const content = structuredClone((await createResume(client)).body.updatedResume.content);
    content.sections[0].items[0].text = 'z'.repeat(501);
    expectError(await saveResume(client, content), 400, 'VALIDATION');
    content.sections[0].items[0].text = 'z'.repeat(500);
    expect((await saveResume(client, content)).status).toBe(200);
  });

  it('FR-38: a resume with many header lines can still be edited and saved unchanged from the preview', async () => {
    const { client } = await analysed();
    for (let i = 1; i <= 11; i += 1) {
      const res = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'HEADER', text: `Contact line ${i}` } });
      expect(res.status, res.text).toBe(201);
    }
    const fresh = await client.runAnalysis();
    await client.patchRecommendation(fresh.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const created = await createResume(client);
    expect(created.status, created.text).toBe(201);
    expect(created.body.updatedResume.content.header.length).toBe(12);
    // Saving the preview exactly as the server built it must not be refused.
    const saved = await saveResume(client, created.body.updatedResume.content);
    expect(saved.status, saved.text).toBe(200);
  });
});

describe('FR-39: downloads', () => {
  it('FR-39 / TC-051: downloads are refused before the resume has been created, even with an approval', async () => {
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    expectError(await docx(client), 404, 'NO_UPDATED_RESUME');
    expectError(await pdf(client), 404, 'NO_UPDATED_RESUME');
  });

  it('FR-39: downloads are refused while the analysis is Out of Date', async () => {
    const { client, analysis, entries } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    expect((await createResume(client)).status).toBe(201);
    const python = entries.find((e) => e.text === 'Python')!;
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', id: python.id, json: { text: 'Java' } });
    expectError(await docx(client), 409, 'ANALYSIS_STALE');
    expectError(await pdf(client), 409, 'ANALYSIS_STALE');
    expectError(await createResume(client), 409, 'ANALYSIS_STALE');
  });

  it('FR-39 / TC-050: DOCX and PDF hold exactly the same words', async () => {
    const { client, analysis } = await analysed();
    for (const rec of analysis.recommendations) await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchProject(analysis.projectIdeas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built a Python sensor logger.' });
    expect((await createResume(client)).status).toBe(201);
    const d = await docxText((await docx(client)).body);
    const p = await pdfText((await pdf(client)).body);
    const words = (s: string) => s.replace(/[-•]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
    expect(words(p)).toBe(words(d));
  });
});
