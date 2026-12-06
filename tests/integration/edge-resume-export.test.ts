/**
 * Adversarial probes for the updated resume and its two downloads (FR-36 to FR-39).
 * Every download is read back (DOCX with mammoth, PDF with unpdf) and compared with the SAVED
 * content in canonical order (resumeToBlocks). Expected failures (it.fails) are reported defects.
 */
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterEach, describe, expect, it } from 'vitest';
import { readFixture } from '../fixtures/helpers';
import { prisma } from '@/lib/db';
import { resumeToBlocks, resumeToLines } from '@/lib/resume/builder';
import { toWinAnsi } from '@/lib/resume/pdf';
import { MAX_RESUME_SECTION_ITEMS, type AnalysisDTO, type ResumeDocument, type UpdatedResumeDTO } from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline, type Result } from './helpers';

afterEach(resetTestState);

type ResumeRes = { updatedResume: UpdatedResumeDTO };

const createResume = (client: Client) => client.call<ResumeRes>(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' });
const getResume = (client: Client) => client.call<{ updatedResume: UpdatedResumeDTO | null }>(routes.updatedResume.GET, '/api/updated-resume');
const patchResume = (client: Client, content: unknown) =>
  client.call<ResumeRes>(routes.updatedResume.PATCH, '/api/updated-resume', { method: 'PATCH', json: { content } });
const docx = (client: Client) => client.call<Buffer>(routes.docx.GET, '/api/updated-resume/docx');
const pdf = (client: Client) => client.call<Buffer>(routes.pdf.GET, '/api/updated-resume/pdf');
const original = (client: Client) => client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');

const noSpace = (s: string) => s.replace(/\s+/g, '');

async function docxParagraphs(buffer: Buffer): Promise<string[]> {
  const { value } = await mammoth.extractRawText({ buffer });
  return value
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

async function pdfInfo(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const proxy = await getDocumentProxy(new Uint8Array(buffer));
  const { text, totalPages } = await extractText(proxy, { mergePages: true });
  return { text, pages: totalPages };
}

/** Characters XML 1.0 allows; anything else makes Word refuse the file. */
const XML_INVALID = /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/u;

function expectFileHeaders(result: Result, type: string, fileName: string) {
  expect(result.status, result.text.slice(0, 300)).toBe(200);
  expect(result.headers.get('content-type')).toBe(type);
  expect(result.headers.get('content-disposition')).toBe(`attachment; filename="${fileName}"`);
  expect(result.headers.get('content-length')).toBe(String((result.body as Buffer).length));
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(result.headers.get('x-content-type-options')).toBe('nosniff');
}

/**
 * Both downloads succeed, open, and hold exactly the saved content in the same order.
 * DOCX: one paragraph per canonical line, exact. PDF: the same lines (WinAnsi-substituted), with
 * a "-" bullet before each item; whitespace ignored because wrapping turns spaces into line breaks.
 */
async function expectDownloadsMatch(client: Client, saved?: ResumeDocument): Promise<{ pages: number; lines: string[] }> {
  const content = saved ?? (await getResume(client)).body.updatedResume!.content;
  const lines = resumeToLines(content);
  const d = await docx(client);
  expectFileHeaders(d, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'resume-tuner-updated-resume.docx');
  const zip = await JSZip.loadAsync(d.body);
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(XML_INVALID.test(xml), 'document.xml holds characters invalid in XML').toBe(false);
  expect(await docxParagraphs(d.body)).toEqual(lines);

  const p = await pdf(client);
  expectFileHeaders(p, 'application/pdf', 'resume-tuner-updated-resume.pdf');
  expect((p.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const info = await pdfInfo(p.body);
  const expected = resumeToBlocks(content)
    .map((b) => (b.kind === 'item' ? '-' : '') + noSpace(toWinAnsi(b.text)))
    .join('');
  expect(noSpace(info.text)).toBe(expected);
  return { pages: info.pages, lines };
}

interface Setup {
  client: Client;
  analysis: AnalysisDTO;
}

/** Baseline session, optional entry surgery before the run, then a completed analysis. */
async function analysed(prepare?: (client: Client, sessionId: string, entries: { id: string; section: string; text: string }[]) => Promise<void>): Promise<Setup> {
  const baseline = await setupBaseline();
  if (prepare) {
    const { sessionId } = await prisma.resumeEntry.findUniqueOrThrow({ where: { id: baseline.entries[0].id } });
    await prepare(baseline.client, sessionId, baseline.entries);
  }
  const analysis = await baseline.client.runAnalysis();
  expect(analysis.status).toBe('COMPLETED');
  return { client: baseline.client, analysis };
}

async function acceptAll(client: Client, analysis: AnalysisDTO) {
  for (const rec of analysis.recommendations) {
    const res = await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    expect(res.status, res.text).toBe(200);
  }
}

async function completeAll(client: Client, analysis: AnalysisDTO) {
  for (const idea of analysis.projectIdeas) {
    const res = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: `Built ${idea.title.toLowerCase()} as described.` });
    expect(res.status, res.text).toBe(200);
  }
}

async function created(client: Client): Promise<UpdatedResumeDTO> {
  const res = await createResume(client);
  expect(res.status, res.text).toBe(201);
  return res.body.updatedResume;
}

const addedItems = (doc: ResumeDocument) => doc.sections.flatMap((s) => s.items).filter((i) => i.added);

/* ------------------------------------------------------------------ */

describe('creating from combinations of approvals', () => {
  it('one accepted recommendation only', async () => {
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const resume = await created(client);
    expect(addedItems(resume.content).map((i) => i.source?.id)).toEqual([analysis.recommendations[0].id]);
    await expectDownloadsMatch(client);
  });

  it('one completed project only (no recommendations) goes under Projects as "Title: description"', async () => {
    const { client, analysis } = await analysed();
    const idea = analysis.projectIdeas[0];
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a sensor logger in Python.' });
    const resume = await created(client);
    const added = addedItems(resume.content);
    expect(added).toHaveLength(1);
    expect(added[0].text).toBe(`${idea.title}: Built a sensor logger in Python.`);
    expect(resume.content.sections.find((s) => s.items.includes(added[0]))?.key).toBe('PROJECTS');
    await expectDownloadsMatch(client);
  });

  it('every recommendation accepted and every project completed', async () => {
    const { client, analysis } = await analysed();
    await acceptAll(client, analysis);
    await completeAll(client, analysis);
    const resume = await created(client);
    const ids = new Set(addedItems(resume.content).map((i) => i.source?.id));
    const skipped = new Set(resume.changes.filter((c) => c.kind === 'SKIPPED_DUPLICATE').map((c) => c.sourceId));
    for (const id of [...analysis.recommendations.map((r) => r.id), ...analysis.projectIdeas.map((p) => p.id)]) {
      expect(ids.has(id) || skipped.has(id), id).toBe(true);
    }
    await expectDownloadsMatch(client);
  });

  it('Pending, Rejected and Planned items never appear', async () => {
    const { client, analysis } = await analysed();
    const [a, b, c] = analysis.recommendations;
    await client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true });
    if (b) await client.patchRecommendation(b.id, { status: 'REJECTED' });
    if (analysis.projectIdeas[0]) await client.patchProject(analysis.projectIdeas[0].id, { status: 'PLANNED' });
    if (analysis.projectIdeas[1]) await client.patchProject(analysis.projectIdeas[1].id, { status: 'REJECTED' });
    const resume = await created(client);
    const sources = addedItems(resume.content).map((i) => i.source?.id);
    expect(sources).toEqual([a.id]);
    const { lines } = await expectDownloadsMatch(client);
    for (const other of [b, c].filter(Boolean)) expect(lines).not.toContain(other.wording);
    for (const idea of analysis.projectIdeas) expect(lines.join('\n')).not.toContain(idea.title);
  });

  it('two recommendations edited to the same wording add the item once', async () => {
    const { client, analysis } = await analysed();
    const skillRecs = analysis.recommendations.filter((r) => r.section === 'SKILLS');
    const recs = skillRecs.length >= 2 ? skillRecs : analysis.recommendations;
    const [a, b] = recs;
    expect(b).toBeTruthy();
    const accA = await client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true });
    expect(accA.status).toBe(200);
    const accB = await client.patchRecommendation(b.id, { status: 'ACCEPTED', affirmed: true, wording: accA.body.recommendation.wording });
    if (accB.status !== 200) return; // the wording guard may refuse; nothing to check then
    const resume = await created(client);
    const texts = resume.content.sections.flatMap((s) => s.items).map((i) => i.text.toLowerCase());
    expect(texts.filter((t) => t === accA.body.recommendation.wording.toLowerCase())).toHaveLength(1);
    await expectDownloadsMatch(client);
  });

  it('a resume missing Education, Skills and Projects gets those sections created', async () => {
    const { client, analysis } = await analysed(async (c, _sid, entries) => {
      for (const e of entries.filter((x) => ['EDUCATION', 'SKILLS', 'PROJECTS'].includes(x.section))) {
        const res = await c.call(routes.entry.DELETE, `/api/resume-entries/${e.id}`, { method: 'DELETE', id: e.id });
        expect(res.status, res.text).toBeLessThan(300);
      }
    });
    await acceptAll(client, analysis);
    if (analysis.projectIdeas[0]) {
      await client.patchProject(analysis.projectIdeas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built a small logger.' });
    }
    const resume = await created(client);
    const createdKeys = resume.content.sections.filter((s) => s.created).map((s) => s.key);
    expect(createdKeys.length).toBeGreaterThan(0);
    for (const key of createdKeys) expect(key).toMatch(/EDUCATION|SKILLS|PROJECTS/);
    expect(resume.changes.filter((c) => c.kind === 'CREATED_SECTION')).toHaveLength(createdKeys.length);
    // Created sections hold only added items.
    for (const s of resume.content.sections.filter((x) => x.created)) expect(s.items.every((i) => i.added)).toBe(true);
    await expectDownloadsMatch(client);
  });

  it('a resume with no name and contact lines still downloads, starting with a heading', async () => {
    const { client, analysis } = await analysed(async (c, _sid, entries) => {
      for (const e of entries.filter((x) => x.section === 'HEADER')) {
        await c.call(routes.entry.DELETE, `/api/resume-entries/${e.id}`, { method: 'DELETE', id: e.id });
      }
    });
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const resume = await created(client);
    expect(resume.content.header).toEqual([]);
    const { lines } = await expectDownloadsMatch(client);
    expect(lines[0]).toBe(resume.content.sections[0].heading);
  });

  it('a resume with 150 entries keeps every entry in order and paginates the PDF', async () => {
    const { client, analysis } = await analysed(async (_c, sessionId) => {
      await prisma.resumeEntry.createMany({
        data: Array.from({ length: 150 }, (_, i) => ({
          sessionId,
          section: 'EXPERIENCE',
          text: `Role ${i + 1} - Shipped feature number ${i + 1} for the team.`,
          position: 5000 + i,
          origin: 'USER',
        })),
      });
    });
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const resume = await created(client);
    const exp = resume.content.sections.find((s) => s.key === 'EXPERIENCE')!;
    const roles = exp.items.filter((i) => i.text.startsWith('Role '));
    expect(roles.map((i) => i.text)).toEqual(Array.from({ length: 150 }, (_, i) => `Role ${i + 1} - Shipped feature number ${i + 1} for the team.`));
    const { pages } = await expectDownloadsMatch(client);
    expect(pages).toBeGreaterThan(2);
  });

  it('a section with 200 original entries plus an added item can still save a preview edit (FR-38)', async () => {
    const { client, analysis } = await analysed(async (_c, sessionId) => {
      await prisma.resumeEntry.createMany({
        data: Array.from({ length: 200 }, (_, i) => ({
          sessionId,
          section: 'PROJECTS',
          text: `Archive ${i + 1} - Wrote notes ${i + 1}.`,
          position: 5000 + i,
          origin: 'USER',
        })),
      });
    });
    const idea = analysis.projectIdeas[0];
    expect(idea).toBeTruthy();
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a small logger.' });
    const resume = await created(client);
    // Downloads of the built content still work...
    await expectDownloadsMatch(client);
    // ...but saving the unchanged preview (or any one-word edit) is refused: "A section can hold at most 200 lines."
    const content = structuredClone(resume.content);
    content.sections[0].heading = 'Renamed';
    const saved = await patchResume(client, content);
    expect(saved.status, saved.text).toBe(200);
  });
});

/* ------------------------------------------------------------------ */

describe('editing the preview through the API, then downloading', () => {
  async function ready() {
    const { client, analysis } = await analysed();
    await acceptAll(client, analysis);
    if (analysis.projectIdeas[0]) {
      await client.patchProject(analysis.projectIdeas[0].id, { status: 'COMPLETED', confirmed: true, description: 'Built a sensor logger in Python.' });
    }
    const resume = await created(client);
    return { client, resume };
  }

  async function saveAndCheck(client: Client, content: ResumeDocument) {
    const saved = await patchResume(client, content);
    expect(saved.status, saved.text).toBe(200);
    const stored = (await getResume(client)).body.updatedResume!;
    expect(stored.outOfSync).toBe(false);
    expect(stored.content).toEqual(saved.body.updatedResume.content);
    await expectDownloadsMatch(client, stored.content);
    return stored.content;
  }

  it('one session survives a long sequence of edits at the schema limits', async () => {
    const { client, resume } = await ready();
    const base = structuredClone(resume.content);

    // Rename: Skills -> Technical Skills (TC-049).
    let c = structuredClone(base);
    const skills = c.sections.find((s) => s.key === 'SKILLS')!;
    skills.heading = 'Technical Skills';
    expect((await saveAndCheck(client, c)).sections.find((s) => s.key === 'SKILLS')!.heading).toBe('Technical Skills');

    // An 80-character heading is accepted, 81 refused; blank and whitespace-only are refused.
    c = structuredClone(base);
    c.sections[0].heading = 'H'.repeat(80);
    await saveAndCheck(client, c);
    for (const heading of ['H'.repeat(81), '', '   ', '\t\n']) {
      const bad = structuredClone(base);
      bad.sections[0].heading = heading;
      expectError(await patchResume(client, bad), 400, 'VALIDATION');
    }

    // A heading with surrounding spaces is saved trimmed.
    c = structuredClone(base);
    c.sections[0].heading = '  Spaced Heading  ';
    expect((await saveAndCheck(client, c)).sections[0].heading).toBe('Spaced Heading');

    // 500-character items: many words (wrap) and one unbroken word (split), 501 refused.
    c = structuredClone(base);
    const words = Array.from({ length: 100 }, (_, i) => `w${String(i).padStart(3, '0')}`).join(' ');
    c.sections[0].items[0].text = words.slice(0, 500);
    c.sections[1].items[0].text = 'X'.repeat(500);
    expect(c.sections[0].items[0].text.length).toBeLessThanOrEqual(500);
    await saveAndCheck(client, c);
    const tooLong = structuredClone(base);
    tooLong.sections[0].items[0].text = 'Y'.repeat(501);
    expectError(await patchResume(client, tooLong), 400, 'VALIDATION');
    const tooLongHeader = structuredClone(base);
    tooLongHeader.header[0] = 'Z'.repeat(501);
    expectError(await patchResume(client, tooLongHeader), 400, 'VALIDATION');

    // Unicode: emoji, CJK, right-to-left, combining marks, zero-width joiners.
    c = structuredClone(base);
    c.header[0] = 'Alex Chen 陈 🚀';
    c.sections[0].items[0].text = 'Built 📈 dashboards ✅ 👩🏽‍💻';
    c.sections[1].items[0].text = '机器学习 と 日本語 テキスト 한국어';
    c.sections[0].heading = 'تعليم עברית';
    if (c.sections[2]) c.sections[2].items[0].text = 'Café résumé naïve — “quoted” • bullet… ½';
    await saveAndCheck(client, c);

    // Tabs, newlines, carriage returns and control characters inside items.
    c = structuredClone(base);
    c.sections[0].items[0].text = 'Tab\there\nnew line\r\nwindows\u000bvt\u000cff';
    c.sections[1].items[0].text = 'Null\u0000Bell\u0007Esc\u001bDel\u007f end';
    await saveAndCheck(client, c);

    // Markup and XML special characters are kept as literal text.
    c = structuredClone(base);
    c.sections[0].items[0].text = '<script>alert("x")</script> & <b>bold</b> \'quote\' ]]> <![CDATA[x]]>';
    c.sections[0].heading = '<Skills & "Tools">';
    c.header[0] = 'Alex & Co <alex@example.com>';
    const saved = await saveAndCheck(client, c);
    const lines = await docxParagraphs((await docx(client)).body);
    expect(lines).toContain('<script>alert("x")</script> & <b>bold</b> \'quote\' ]]> <![CDATA[x]]>');
    expect(saved.sections[0].heading).toBe('<Skills & "Tools">');

    // Remove items, remove whole sections, reorder sections and items.
    c = structuredClone(base);
    c.sections[0].items = c.sections[0].items.slice(1);
    c.sections = c.sections.filter((_, i) => i !== 1);
    c.sections.reverse();
    for (const s of c.sections) s.items.reverse();
    await saveAndCheck(client, c);

    // Remove every section and every header line.
    await saveAndCheck(client, { header: [], sections: [] });

    // Back to the original structure: still downloads.
    await saveAndCheck(client, base);
  });

  it('blank items and blank group labels are dropped in both files the same way', async () => {
    const { client, resume } = await ready();
    const c = structuredClone(resume.content);
    c.sections[0].items.push({ id: 'blank-1', text: '   ', added: false });
    c.sections[0].items.push({ id: 'grp-1', text: 'Grouped item', added: false, group: '   ' });
    c.header.push('', '  ');
    await saveAndCheck(client, c);
  });

  it('a section that grows to 200 items of 500 characters still renders every word', async () => {
    const { client, resume } = await ready();
    const c = structuredClone(resume.content);
    c.sections[0].items = Array.from({ length: 200 }, (_, i) => ({
      id: `big-${i}`,
      text: `Item${i} ${'lorem ipsum dolor sit amet '.repeat(18)}`.slice(0, 500),
      added: false,
    }));
    const stored = await saveAndCheck(client, c);
    expect(stored.sections[0].items).toHaveLength(200);
    const tooMany = structuredClone(c);
    for (let i = 200; i <= MAX_RESUME_SECTION_ITEMS; i += 1) {
      tooMany.sections[0].items.push({ id: `big-${i}`, text: 'one more', added: false });
    }
    expectError(await patchResume(client, tooMany), 400, 'VALIDATION');
  });

  it('DEFECT: XML-invalid code points (U+FFFE, U+FFFF, lone surrogate) do not produce a DOCX Word refuses', async () => {
    const { client, resume } = await ready();
    const c = structuredClone(resume.content);
    c.sections[0].items[0].text = 'Bad￾chars￿here \uD800 lone';
    const saved = await patchResume(client, c);
    expect(saved.status, saved.text).toBe(200);
    const d = await docx(client);
    expect(d.status).toBe(200);
    const xml = await (await JSZip.loadAsync(d.body)).file('word/document.xml')!.async('string');
    expect(xml.match(new RegExp(XML_INVALID.source, "gu"))?.map((ch) => ch.codePointAt(0)!.toString(16))).toBeUndefined();
    const p = await pdf(client);
    expect(p.status).toBe(200);
  });

  it('malformed patches are refused and leave the saved content unchanged', async () => {
    const { client, resume } = await ready();
    const before = (await getResume(client)).body.updatedResume!.content;
    const bads: unknown[] = [
      null,
      {},
      { header: [], sections: 'x' },
      { header: [], sections: [{ ...resume.content.sections[0], key: 'HEADER' }] },
      { header: [], sections: [{ ...resume.content.sections[0], id: '' }] },
      { header: [], sections: Array.from({ length: 13 }, (_, i) => ({ ...resume.content.sections[0], id: `s${i}` })) },
      { header: Array.from({ length: 201 }, () => 'x'), sections: [] },
      { header: [], sections: [{ ...resume.content.sections[0], items: [{ id: 'a', text: 5, added: false }] }] },
      { header: [], sections: [{ ...resume.content.sections[0], items: [{ id: 'a', text: 'ok', added: false, group: 'G'.repeat(81) }] }] },
    ];
    for (const content of bads) {
      const res = await patchResume(client, content);
      expectError(res, 400, 'VALIDATION');
    }
    expect((await getResume(client)).body.updatedResume!.content).toEqual(before);
  });
});

/* ------------------------------------------------------------------ */

describe('approvals changed after creation', () => {
  async function withOneEach() {
    const { client, analysis } = await analysed();
    const [a, b] = analysis.recommendations;
    const idea = analysis.projectIdeas[0];
    await client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true });
    await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a sensor logger in Python.' });
    const resume = await created(client);
    return { client, analysis, a, b, idea, resume };
  }

  const expectBlocked = async (client: Client, code: string) => {
    expectError(await docx(client), 409, code);
    expectError(await pdf(client), 409, code);
  };

  it('accepting one more makes it out of sync, blocks downloads and saves, and Rebuild adds it', async () => {
    const { client, b, resume } = await withOneEach();
    await client.patchRecommendation(b.id, { status: 'ACCEPTED', affirmed: true });
    expect((await getResume(client)).body.updatedResume!.outOfSync).toBe(true);
    await expectBlocked(client, 'RESUME_OUT_OF_SYNC');
    expectError(await patchResume(client, resume.content), 409, 'RESUME_OUT_OF_SYNC');
    const rebuilt = await created(client);
    expect(rebuilt.outOfSync).toBe(false);
    const ids = addedItems(rebuilt.content).map((i) => i.source?.id);
    const skipped = rebuilt.changes.some((ch) => ch.sourceId === b.id && ch.kind === 'SKIPPED_DUPLICATE');
    expect(ids.includes(b.id) || skipped).toBe(true);
    await expectDownloadsMatch(client);
  });

  it('a Completed project moved to Planned is blocked, and the rebuild leaves it out', async () => {
    const { client, idea } = await withOneEach();
    await client.patchProject(idea.id, { status: 'PLANNED' });
    await expectBlocked(client, 'RESUME_OUT_OF_SYNC');
    const rebuilt = await created(client);
    expect(addedItems(rebuilt.content).some((i) => i.source?.id === idea.id)).toBe(false);
    const { lines } = await expectDownloadsMatch(client);
    expect(lines.join('\n')).not.toContain(idea.title);
  });

  it('a Completed project re-completed with a new description is out of sync and the rebuild carries it', async () => {
    const { client, idea } = await withOneEach();
    const res = await client.patchProject(idea.id, { status: 'COMPLETED', confirmed: true, description: 'Built a different logger in C.' });
    expect(res.status, res.text).toBe(200);
    await expectBlocked(client, 'RESUME_OUT_OF_SYNC');
    await created(client);
    const { lines } = await expectDownloadsMatch(client);
    expect(lines).toContain(`${idea.title}: Built a different logger in C.`);
    expect(lines.join('\n')).not.toContain('Built a sensor logger in Python.');
  });

  it('withdrawing every approval refuses Rebuild and both downloads with RESUME_NOT_AVAILABLE', async () => {
    const { client, a, idea } = await withOneEach();
    await client.patchRecommendation(a.id, { status: 'REJECTED' });
    await client.patchProject(idea.id, { status: 'REJECTED' });
    expectError(await createResume(client), 409, 'RESUME_NOT_AVAILABLE');
    await expectBlocked(client, 'RESUME_NOT_AVAILABLE');
    expectError(await patchResume(client, { header: [], sections: [] }), 409, 'RESUME_NOT_AVAILABLE');
  });

  it('withdrawing then restoring the same approval returns to in sync and keeps preview edits', async () => {
    const { client, a, resume } = await withOneEach();
    const c = structuredClone(resume.content);
    c.sections[0].heading = 'Kept Heading';
    expect((await patchResume(client, c)).status).toBe(200);
    await client.patchRecommendation(a.id, { status: 'PENDING' });
    await expectBlocked(client, 'RESUME_OUT_OF_SYNC');
    await client.patchRecommendation(a.id, { status: 'ACCEPTED', affirmed: true });
    const now = (await getResume(client)).body.updatedResume!;
    expect(now.outOfSync).toBe(false);
    expect(now.content.sections[0].heading).toBe('Kept Heading');
    await expectDownloadsMatch(client);
  });

  it('an edited resume entry marks the analysis stale and refuses downloads, saves and rebuilds', async () => {
    const baseline = await setupBaseline();
    const { client } = baseline;
    const analysis = await client.runAnalysis();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const resume = await created(client);
    const entry = baseline.entries.find((e) => e.section === 'EXPERIENCE')!;
    const edit = await client.call(routes.entry.PATCH, `/api/resume-entries/${entry.id}`, { method: 'PATCH', id: entry.id, json: { text: 'Test Intern - Automated weekly reports.' } });
    expect(edit.status, edit.text).toBe(200);
    await expectBlocked(client, 'ANALYSIS_STALE');
    expectError(await patchResume(client, resume.content), 409, 'ANALYSIS_STALE');
    expectError(await createResume(client), 409, 'ANALYSIS_STALE');
    // Viewing still works.
    expect((await getResume(client)).body.updatedResume?.id).toBe(resume.id);
  });

  it('a new analysis run hides the old updated resume; downloads are refused until a new one is created', async () => {
    const { client } = await withOneEach();
    const second = await client.runAnalysis();
    expect(second.status).toBe('COMPLETED');
    expect((await getResume(client)).body.updatedResume).toBeNull();
    expect((await docx(client)).status).toBeGreaterThanOrEqual(400);
    expect((await pdf(client)).status).toBeGreaterThanOrEqual(400);
  });

  it('downloads without a session or before any resume are refused with a JSON error, not a file', async () => {
    const anon = new Client();
    const d = await docx(anon);
    expect(d.status).toBeGreaterThanOrEqual(400);
    expect(d.headers.get('content-type')).toContain('application/json');
    const { client, analysis } = await analysed();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    const p = await pdf(client);
    expect(p.status).toBeGreaterThanOrEqual(400);
    expect(p.headers.get('content-type')).toContain('application/json');
  });
});

/* ------------------------------------------------------------------ */

describe('the uploaded original', () => {
  it('stays byte-for-byte unchanged through create, edits, rebuilds and downloads (PDF upload)', async () => {
    const { client, analysis } = await analysed();
    const fixture = readFixture('resume_A.pdf');
    const before = await original(client);
    expect(before.status).toBe(200);
    expect(Buffer.compare(before.body, fixture)).toBe(0);
    await acceptAll(client, analysis);
    const resume = await created(client);
    const c = structuredClone(resume.content);
    c.sections[0].items[0].text = 'Edited <script> & 🚀';
    await patchResume(client, c);
    await expectDownloadsMatch(client);
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'REJECTED' });
    await created(client);
    await expectDownloadsMatch(client);
    const after = await original(client);
    expect(Buffer.compare(after.body, fixture)).toBe(0);
  });

  it('stays byte-for-byte unchanged for a DOCX upload', async () => {
    const baseline = await setupBaseline({ resume: 'resume_A.docx' });
    const { client } = baseline;
    const analysis = await client.runAnalysis();
    await client.patchRecommendation(analysis.recommendations[0].id, { status: 'ACCEPTED', affirmed: true });
    await created(client);
    await expectDownloadsMatch(client);
    const after = await original(client);
    expect(Buffer.compare(after.body, readFixture('resume_A.docx'))).toBe(0);
  });
});
