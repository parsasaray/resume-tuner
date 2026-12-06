/**
 * Pure probes of the resume builder and renderers (FR-37, FR-39): duplicate rules at the edges,
 * canonical line order, wrapping without losing characters, and safe substitution.
 */
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extractText } from 'unpdf';
import { describe, expect, it } from 'vitest';
import { approvalSignature, buildUpdatedResume, resumeToLines, type BuildResumeInput } from '@/lib/resume/builder';
import { renderDocx } from '@/lib/resume/docx';
import { renderPdf, toWinAnsi, wrapText } from '@/lib/resume/pdf';
import type { ResumeDocument } from '@/lib/types';

const entries: BuildResumeInput['resumeEntries'] = [
  { id: 'h1', section: 'HEADER', text: 'Alex Chen', position: 0 },
  { id: 'e1', section: 'EDUCATION', text: 'B.S. Computer Engineering', position: 1 },
  { id: 'e2', section: 'EDUCATION', text: 'Relevant Coursework: CMPE 146 Embedded Systems', position: 2 },
  { id: 's1', section: 'SKILLS', text: 'Python', position: 3 },
  { id: 'p1', section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.', position: 4 },
];

function build(recs: BuildResumeInput['acceptedRecommendations'], projects: BuildResumeInput['completedProjects'] = [], base = entries) {
  return buildUpdatedResume({ resumeEntries: base, acceptedRecommendations: recs, completedProjects: projects });
}

const skill = (id: string, wording: string) => ({ id, section: 'SKILLS' as const, wording });
const course = (id: string, wording: string) => ({ id, section: 'RELEVANT_COURSEWORK' as const, wording });

describe('duplicates that equal or nearly equal an existing entry are skipped', () => {
  for (const wording of ['Python', 'python', 'PYTHON', 'Python.', 'Python;', '  Python  ', 'Ｐｙｔｈｏｎ', 'Python\t']) {
    it(`skill "${wording}" vs existing "Python"`, () => {
      const { content, changes } = build([skill('r1', wording)]);
      expect(content.sections.flatMap((s) => s.items).filter((i) => i.added)).toHaveLength(0);
      expect(changes).toEqual([expect.objectContaining({ kind: 'SKIPPED_DUPLICATE', sourceId: 'r1' })]);
    });
  }

  for (const wording of ['CMPE 146 Embedded Systems', 'CMPE 146 Embedded Systems (in progress)', 'CMPE-146 Embedded Systems', 'Embedded Systems']) {
    it(`course "${wording}" already named in Education is skipped`, () => {
      const { changes } = build([course('c1', wording)]);
      expect(changes.map((c) => c.kind)).toEqual(['SKIPPED_DUPLICATE']);
    });
  }

  it('a completed project whose "Title: description" equals an existing entry is skipped', () => {
    const base = [...entries, { id: 'p2', section: 'PROJECTS' as const, text: 'Logger: Built a logger.', position: 5 }];
    const { changes } = build([], [{ id: 'x', title: 'Logger', completedDescription: 'Built a logger.' }], base);
    expect(changes.map((c) => c.kind)).toEqual(['SKIPPED_DUPLICATE']);
  });

  it('a genuinely new item next to a near-duplicate is still added', () => {
    const { content } = build([skill('r1', 'Python programming')]);
    expect(content.sections.find((s) => s.key === 'SKILLS')!.items.map((i) => i.text)).toEqual(['Python', 'Python programming']);
  });

  it('two approvals with the same wording add one item', () => {
    const { content, changes } = build([skill('r1', 'Embedded C'), skill('r2', 'embedded c')]);
    expect(content.sections.find((s) => s.key === 'SKILLS')!.items.filter((i) => i.added)).toHaveLength(1);
    expect(changes.map((c) => c.kind)).toEqual(['ADDED_ITEM', 'SKIPPED_DUPLICATE']);
  });

  it('a blank wording is never added', () => {
    const { content, changes } = build([skill('r1', '   ')]);
    expect(content.sections.flatMap((s) => s.items).filter((i) => i.added)).toHaveLength(0);
    expect(changes).toEqual([]);
  });
});

describe('structure', () => {
  it('original entries keep exact text and order; created sections are flagged and listed', () => {
    const base = entries.filter((e) => e.section === 'HEADER');
    const { content, changes } = build([course('c1', 'CMPE 126 Data Structures'), skill('s1', 'Embedded C')], [{ id: 'p', title: 'Logger', completedDescription: 'Built it.' }], base);
    expect(content.sections.map((s) => [s.key, s.created])).toEqual([
      ['EDUCATION', true],
      ['SKILLS', true],
      ['PROJECTS', true],
    ]);
    expect(changes.filter((c) => c.kind === 'CREATED_SECTION')).toHaveLength(3);
    expect(resumeToLines(content)).toEqual(['Alex Chen', 'Education', 'Relevant Coursework', 'CMPE 126 Data Structures', 'Skills', 'Embedded C', 'Projects', 'Logger: Built it.']);
  });

  it('grouped course items stay one run under a single sub-label', () => {
    const base = [...entries, { id: 'e3', section: 'EDUCATION' as const, text: 'Dean\'s List', position: 2.5 }];
    const { content } = build([course('a', 'CMPE 126 Data Structures'), course('b', 'CMPE 140 Digital Logic Lab')], [], base);
    const lines = resumeToLines(content);
    expect(lines.filter((l) => l === 'Relevant Coursework')).toHaveLength(1);
    const i = lines.indexOf('Relevant Coursework');
    expect(lines.slice(i + 1, i + 3)).toEqual(['CMPE 126 Data Structures', 'CMPE 140 Digital Logic Lab']);
  });

  it('a resume with no entries at all and one approval yields one created section', () => {
    const { content } = build([skill('s', 'Embedded C')], [], []);
    expect(resumeToLines(content)).toEqual(['Skills', 'Embedded C']);
  });

  it('approvalSignature is order independent and changes with any wording or description', () => {
    const a = { acceptedRecommendations: [{ id: '1', wording: 'A' }, { id: '2', wording: 'B' }], completedProjects: [{ id: 'p', completedDescription: 'D' }] };
    const b = { acceptedRecommendations: [{ id: '2', wording: 'B' }, { id: '1', wording: 'A' }], completedProjects: [{ id: 'p', completedDescription: 'D' }] };
    expect(approvalSignature(a)).toBe(approvalSignature(b));
    expect(approvalSignature({ ...a, completedProjects: [{ id: 'p', completedDescription: 'D2' }] })).not.toBe(approvalSignature(a));
    expect(approvalSignature({ ...a, acceptedRecommendations: [{ id: '1', wording: 'A ' }] })).not.toBe(approvalSignature(a));
    expect(approvalSignature({ acceptedRecommendations: [], completedProjects: [] })).not.toBe(approvalSignature(a));
  });
});

describe('renderers', () => {
  const doc = (items: string[]): ResumeDocument => ({
    header: ['Alex Chen', 'alex@example.com'],
    sections: [{ id: 's', key: 'EXPERIENCE', heading: 'Experience', created: false, items: items.map((text, i) => ({ id: `i${i}`, text, added: false })) }],
  });

  it('wrapText never exceeds the width and never loses a character', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (const text of ['W'.repeat(500), 'short words '.repeat(40).trim(), `${'a'.repeat(300)} b ${'c'.repeat(150)}`]) {
      const lines = wrapText(text, font, 10.5, 454);
      for (const line of lines) expect(font.widthOfTextAtSize(line, 10.5)).toBeLessThanOrEqual(454);
      expect(lines.join('').replace(/ /g, '')).toBe(text.replace(/ /g, ''));
    }
  });

  it('toWinAnsi never throws and maps each unsupported code point to one "?"', () => {
    expect(toWinAnsi('A🚀B')).toBe('A?B');
    expect(toWinAnsi('中文')).toBe('??');
    expect(toWinAnsi('“x” – y…')).toBe('"x" - y...');
    expect(toWinAnsi('a\tb')).toBe('a b');
  });

  it('PDF and DOCX hold the same lines for a dense 40-item document of 500-character items', async () => {
    const items = Array.from({ length: 40 }, (_, i) => `Entry ${i} ${'alpha beta gamma delta '.repeat(25)}`.slice(0, 500));
    const content = doc(items);
    const lines = resumeToLines(content);
    const d = await renderDocx(content);
    const paragraphs = (await mammoth.extractRawText({ buffer: d })).value.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    expect(paragraphs).toEqual(lines);
    const p = await renderPdf(content);
    const { text, totalPages } = await extractText(new Uint8Array(p), { mergePages: true });
    expect(totalPages).toBeGreaterThan(1);
    const flat = text.replace(/\s+/g, '');
    let from = 0;
    for (const line of lines) {
      const at = flat.indexOf(line.replace(/\s+/g, ''), from);
      expect(at, line.slice(0, 40)).toBeGreaterThanOrEqual(from);
      from = at + 1;
    }
  });

  it('renders an empty document without throwing', async () => {
    const empty: ResumeDocument = { header: [], sections: [] };
    expect((await renderDocx(empty)).length).toBeGreaterThan(0);
    expect((await renderPdf(empty)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
