import { describe, expect, it } from 'vitest';
import { buildUpdatedResume, renderDocx, renderPdf, resumeToLines, toWinAnsi } from '@/lib/resume';
import type { ResumeDocument } from '@/lib/types';
import { RESUME_A_ENTRIES, docxText, expectAllInOrder, pdfText } from './helpers';

function sampleDoc(): ResumeDocument {
  return buildUpdatedResume({
    resumeEntries: [...RESUME_A_ENTRIES, { id: 'c', section: 'HEADER', text: 'alex@example.edu | San Jose, CA', position: 0.5 }],
    acceptedRecommendations: [
      { id: 'r1', section: 'SKILLS', wording: 'Embedded development (CMPE 146 Embedded Systems coursework)' },
      { id: 'r2', section: 'RELEVANT_COURSEWORK', wording: 'CMPE 146 Embedded Systems' },
      { id: 'r3', section: 'RELEVANT_COURSEWORK', wording: 'CMPE 126 Data Structures (in progress)' },
    ],
    completedProjects: [
      {
        id: 'p1',
        title: 'Python Sensor Logger',
        // Long enough to wrap in the PDF.
        completedDescription:
          'Built a Python sensor logger that reads temperature values from a microcontroller over a serial link and stores them for later plotting and review.',
      },
    ],
  }).content;
}

describe('DOCX download', () => {
  it('contains every line of resumeToLines in order', async () => {
    const doc = sampleDoc();
    const buffer = await renderDocx(doc);
    expect(buffer.subarray(0, 2).toString()).toBe('PK');
    expect(expectAllInOrder(await docxText(buffer), resumeToLines(doc))).toEqual([]);
  });
});

describe('PDF download', () => {
  it('contains every line of resumeToLines in order', async () => {
    const doc = sampleDoc();
    const buffer = await renderPdf(doc);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    const { text, pages } = await pdfText(buffer);
    expect(pages).toBe(1);
    expect(expectAllInOrder(text, resumeToLines(doc))).toEqual([]);
  });

  it('replaces characters outside WinAnsi without throwing', async () => {
    const doc: ResumeDocument = {
      header: ['Zoë Ångström — “Résumé”'],
      sections: [
        {
          id: 's',
          key: 'SKILLS',
          heading: 'Skills • Tools',
          created: false,
          items: [
            { id: 'a', text: 'C++ – Rust’s ownership → safety', added: false },
            { id: 'b', text: '日本語 and emoji \u{1F680} ok', added: false },
            { id: 'c', text: 'Tab\there\u0007bell', added: false },
          ],
        },
      ],
    };
    const buffer = await renderPdf(doc);
    const { text } = await pdfText(buffer);
    const expected = resumeToLines(doc).map((line) => toWinAnsi(line));
    expect(expected).toContain("C++ - Rust's ownership ? safety");
    expect(expected).toContain('??? and emoji ? ok');
    expect(expectAllInOrder(text, expected)).toEqual([]);
    // The DOCX keeps the original characters.
    expect(expectAllInOrder(await docxText(await renderDocx(doc)), resumeToLines(doc))).toEqual([]);
  });

  it('paginates a 200-item resume', async () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ id: `i${i}`, text: `Experience entry number ${i + 1}`, added: false }));
    const doc: ResumeDocument = {
      header: ['Alex Chen'],
      sections: [{ id: 's', key: 'EXPERIENCE', heading: 'Experience', created: false, items }],
    };
    const { text, pages } = await pdfText(await renderPdf(doc));
    expect(pages).toBeGreaterThan(3);
    expect(expectAllInOrder(text, resumeToLines(doc))).toEqual([]);
    expect(text).toContain('Experience entry number 200');
  });
});

describe('DOCX and PDF together', () => {
  it('hold the same content in the same order', async () => {
    const doc = sampleDoc();
    const lines = resumeToLines(doc);
    const [docx, pdf] = await Promise.all([renderDocx(doc).then(docxText), renderPdf(doc).then(pdfText)]);
    expect(expectAllInOrder(docx, lines)).toEqual([]);
    expect(expectAllInOrder(pdf.text, lines)).toEqual([]);
    // Neither file contains text the document does not have (bullets aside).
    const words = (s: string) => s.replace(/[-•]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
    expect(words(docx)).toBe(words(lines.join(' ')));
    expect(words(pdf.text)).toBe(words(lines.join(' ')));
  });

  it('carries an edited heading into both files (TC-049)', async () => {
    const doc = sampleDoc();
    const skills = doc.sections.find((s) => s.key === 'SKILLS');
    if (!skills) throw new Error('Skills section missing');
    skills.heading = 'Technical Skills';
    skills.items[0].text = 'Python 3';
    const docx = await docxText(await renderDocx(doc));
    const pdf = (await pdfText(await renderPdf(doc))).text;
    for (const text of [docx, pdf]) {
      expect(text).toContain('Technical Skills');
      expect(text).toContain('Python 3');
      expect(expectAllInOrder(text, resumeToLines(doc))).toEqual([]);
    }
  });

  it('renders a document with no header and no sections', async () => {
    const empty: ResumeDocument = { header: [], sections: [] };
    await expect(renderDocx(empty)).resolves.toBeInstanceOf(Buffer);
    await expect(renderPdf(empty)).resolves.toBeInstanceOf(Buffer);
  });
});
