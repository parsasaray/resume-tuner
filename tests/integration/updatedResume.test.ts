/**
 * Updated resume regressions (FR-37 to FR-39): downloads and saves never carry an item
 * that is not currently approved, and resumes with many header lines can still be edited.
 */
import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { afterEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/db';
import { RESUME_OUT_OF_SYNC_ACTION, RESUME_OUT_OF_SYNC_MESSAGE } from '@/lib/server/updatedResume';
import type { UpdatedResumeDTO } from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline, type Result } from './helpers';

afterEach(resetTestState);

type ResumeRes = { updatedResume: UpdatedResumeDTO };

const createResume = (client: Client) => client.call<ResumeRes>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
const getResume = (client: Client) => client.call<{ updatedResume: UpdatedResumeDTO | null }>(routes.updatedResume.GET, '/api/updated-resume');
const patchResume = (client: Client, content: unknown) =>
  client.call<ResumeRes>(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } });
const docx = (client: Client) => client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
const pdf = (client: Client) => client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const docxText = async (b: Buffer) => collapse((await mammoth.extractRawText({ buffer: b })).value);
const pdfText = async (b: Buffer) => collapse((await extractText(new Uint8Array(b), { mergePages: true })).text);

async function analysedWithTwoAccepted() {
  const baseline = await setupBaseline();
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  const [a, b] = analysis.recommendations;
  await baseline.client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true });
  await baseline.client.patchRecommendation(b.id, { status: 'ACCEPTED', affirmed: true });
  const created = await createResume(baseline.client);
  expect(created.status, created.text).toBe(201);
  return { client: baseline.client, a, b, created: created.body.updatedResume };
}

function expectOutOfSync(result: Result) {
  const error = expectError(result, 409, 'RESUME_OUT_OF_SYNC');
  expect(error.message).toBe(RESUME_OUT_OF_SYNC_MESSAGE);
  expect(error.action).toBe(RESUME_OUT_OF_SYNC_ACTION);
}

describe('downloads and saves follow the current approvals', () => {
  it('a recommendation Rejected after Create is refused in both downloads until the resume is rebuilt', async () => {
    const { client, b } = await analysedWithTwoAccepted();
    expect((await docx(client)).status).toBe(200);

    await client.patchRecommendation(b.id, { status: 'REJECTED' });
    expect((await getResume(client)).body.updatedResume?.outOfSync).toBe(true);
    expectOutOfSync(await docx(client));
    expectOutOfSync(await pdf(client));

    const rebuilt = await createResume(client);
    expect(rebuilt.status).toBe(201);
    const items = rebuilt.body.updatedResume.content.sections.flatMap((s) => s.items);
    expect(items.some((i) => i.source?.id === b.id)).toBe(false);
    expect((await docx(client)).status).toBe(200);
    expect((await pdf(client)).status).toBe(200);
  });

  it('a recommendation moved back to Pending is refused too', async () => {
    const { client, a } = await analysedWithTwoAccepted();
    await client.patchRecommendation(a.id, { status: 'PENDING' });
    expectOutOfSync(await docx(client));
    expectOutOfSync(await pdf(client));
  });

  it('reworded after Create: downloads are refused, and the rebuilt files carry the new wording (FR-33)', async () => {
    const { client, a } = await analysedWithTwoAccepted();
    const wording = 'Digital design fundamentals from lab coursework';
    const reworded = await client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true, wording });
    expect(reworded.status, reworded.text).toBe(200);
    expectOutOfSync(await docx(client));
    expectOutOfSync(await pdf(client));

    await createResume(client);
    expect(await docxText((await docx(client)).body)).toContain(wording);
    expect(await pdfText((await pdf(client)).body)).toContain(wording);
  });

  it('saving preview edits is refused while out of sync, so the saved preview cannot keep a rejected item', async () => {
    const { client, b, created } = await analysedWithTwoAccepted();
    await client.patchRecommendation(b.id, { status: 'REJECTED' });
    const content = structuredClone(created.content);
    content.sections[0].heading = 'Schooling';
    expectOutOfSync(await patchResume(client, content));
    expect((await getResume(client)).body.updatedResume?.content.sections[0].heading).not.toBe('Schooling');
  });
});

describe('header lines (FR-38)', () => {
  it('a resume with 11 name and contact lines can save a preview edit and download it', async () => {
    const baseline = await setupBaseline();
    const { client } = baseline;
    const existing = baseline.entries.filter((e) => e.section === 'HEADER').length;
    for (let i = existing; i < 11; i += 1) {
      const res = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'HEADER', text: `Contact line ${i + 1}` } });
      expect(res.status, res.text).toBe(201);
    }
    const analysis = await client.runAnalysis();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const created = await createResume(client);
    expect(created.status, created.text).toBe(201);
    const content = structuredClone(created.body.updatedResume.content);
    expect(content.header.length).toBeGreaterThanOrEqual(11);

    const skills = content.sections.findIndex((s) => s.key === 'SKILLS');
    content.sections[skills].heading = 'Technical Skills';
    const saved = await patchResume(client, content);
    expect(saved.status, saved.text).toBe(200);
    expect(await docxText((await docx(client)).body)).toContain('Technical Skills');
  });

  it('a heading over the limit is refused with a plain message that names the field', async () => {
    const { client, created } = await analysedWithTwoAccepted();
    const content = structuredClone(created.content);
    content.sections[0].heading = 'H'.repeat(81);
    const error = expectError(await patchResume(client, content), 400, 'VALIDATION');
    expect(error.message).toBe('A section heading must be 80 characters or fewer.');
  });

  it('the name and contact section is capped at 200 lines, so the updated resume can always hold it', async () => {
    const baseline = await setupBaseline();
    const { client } = baseline;
    const other = baseline.entries.find((e) => e.section !== 'HEADER')!;
    const { sessionId } = await prisma.resumeEntry.findUniqueOrThrow({ where: { id: other.id } });
    const existing = baseline.entries.filter((e) => e.section === 'HEADER').length;
    await prisma.resumeEntry.createMany({
      data: Array.from({ length: 200 - existing }, (_, i) => ({ sessionId, section: 'HEADER', text: `Line ${i}`, position: 1000 + i, origin: 'USER' })),
    });

    const add = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'HEADER', text: 'Line 201' } });
    expect(expectError(add, 400, 'VALIDATION').message).toBe('The name and contact section can hold at most 200 lines.');
    const move = await client.call(routes.entry.PATCH, `/api/resume-entries/${other.id}`, { method: 'PATCH', id: other.id, json: { section: 'HEADER' } });
    expectError(move, 400, 'VALIDATION');
    const elsewhere = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'OTHER', text: 'Still fine' } });
    expect(elsewhere.status, elsewhere.text).toBe(201);
    expect(await prisma.resumeEntry.count({ where: { sessionId, section: 'HEADER' } })).toBe(200);
  });
});
