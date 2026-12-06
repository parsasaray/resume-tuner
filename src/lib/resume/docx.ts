/**
 * DOCX export of the updated resume (FR-39): one standard single-column layout.
 * Uses the same traversal as resumeToLines, so the DOCX holds exactly those lines.
 * Added items are not highlighted here; the highlight exists only in the preview.
 */
import { AlignmentType, BorderStyle, Document, Packer, Paragraph, TextRun } from 'docx';
import type { ResumeDocument } from '../types';
import { resumeToBlocks, type ResumeBlock } from './builder';

const FONT = 'Calibri';
/** 1 inch in twentieths of a point. */
const INCH = 1440;
/** US Letter in twips. */
const LETTER = { width: 12240, height: 15840 };

function blockParagraph(block: ResumeBlock): Paragraph {
  switch (block.kind) {
    case 'name':
      return new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 60 },
        children: [new TextRun({ text: block.text, bold: true, size: 36, font: FONT })],
      });
    case 'contact':
      return new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [new TextRun({ text: block.text, size: 20, font: FONT })],
      });
    case 'heading':
      return new Paragraph({
        spacing: { before: 240, after: 80 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '333333', space: 1 } },
        children: [new TextRun({ text: block.text, bold: true, size: 24, font: FONT })],
      });
    case 'group':
      return new Paragraph({
        spacing: { before: 60, after: 40 },
        children: [new TextRun({ text: block.text, italics: true, size: 21, font: FONT })],
      });
    case 'item':
      return new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 40 },
        children: [new TextRun({ text: block.text, size: 21, font: FONT })],
      });
  }
}

export async function renderDocx(doc: ResumeDocument): Promise<Buffer> {
  const document = new Document({
    creator: 'Resume Tuner',
    title: 'Updated resume',
    sections: [
      {
        properties: {
          page: {
            size: LETTER,
            margin: { top: INCH, right: INCH, bottom: INCH, left: INCH },
          },
        },
        children: resumeToBlocks(doc).map(blockParagraph),
      },
    ],
  });
  return Packer.toBuffer(document);
}
