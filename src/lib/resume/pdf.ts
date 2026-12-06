/**
 * PDF export of the updated resume (FR-39) with pdf-lib and the standard Helvetica fonts.
 * Same traversal and order as the DOCX (resumeToBlocks); long lines wrap and long resumes paginate.
 * Added items are not highlighted here; the highlight exists only in the preview.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ResumeDocument } from '../types';
import { resumeToBlocks, type ResumeBlock } from './builder';

/** US Letter in points, 1 inch margins. */
const PAGE = { width: 612, height: 792, margin: 72 };
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const BULLET_INDENT = 14;
const INK = rgb(0.1, 0.1, 0.1);

/** Common typographic characters mapped to ASCII before the WinAnsi check. */
const ASCII_SUBSTITUTES: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"',
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '―': '-', '−': '-',
  '•': '-', '‣': '-', '⁃': '-', '●': '-', '▪': '-', '·': '-',
  '…': '...', ' ': ' ', ' ': ' ', '​': '', '﻿': '',
};

/** Printable ASCII plus Latin-1: used when no font character set is supplied. */
const WIN_ANSI_FALLBACK: ReadonlySet<number> = new Set(
  [...Array(0x7f - 0x20).keys()].map((i) => i + 0x20).concat([...Array(0x100 - 0xa0).keys()].map((i) => i + 0xa0)),
);

/**
 * Makes text safe for the standard (WinAnsi) fonts: smart quotes, dashes and bullets become
 * ASCII, and any other character the font cannot encode becomes "?". Never throws.
 */
export function toWinAnsi(text: string, supported: ReadonlySet<number> = WIN_ANSI_FALLBACK): string {
  return Array.from(text, (ch) => {
    const sub = ASCII_SUBSTITUTES[ch];
    if (sub !== undefined) return sub;
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20) return ' ';
    return supported.has(code) ? ch : '?';
  }).join('');
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

interface BlockStyle {
  font: keyof Fonts;
  size: number;
  before: number;
  after: number;
  center?: boolean;
  bullet?: boolean;
  rule?: boolean;
}

const STYLES: Record<ResumeBlock['kind'], BlockStyle> = {
  name: { font: 'bold', size: 18, before: 0, after: 4, center: true },
  contact: { font: 'regular', size: 10, before: 0, after: 2, center: true },
  heading: { font: 'bold', size: 12, before: 12, after: 6, rule: true },
  group: { font: 'italic', size: 10.5, before: 3, after: 2 },
  item: { font: 'regular', size: 10.5, before: 0, after: 2, bullet: true },
};

/** Splits a word that is wider than the line into pieces that fit. */
function splitLongWord(word: string, font: PDFFont, size: number, width: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const ch of word) {
    if (current && font.widthOfTextAtSize(current + ch, size) > width) {
      pieces.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

/** Greedy word wrap to `width` points. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const rawWord of text.split(' ').filter(Boolean)) {
    const words = font.widthOfTextAtSize(rawWord, size) > width ? splitLongWord(rawWord, font, size, width) : [rawWord];
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Tracks the current page and vertical position, adding pages as needed. */
class PageWriter {
  private page: PDFPage;
  private y: number;

  constructor(private readonly pdf: PDFDocument) {
    this.page = this.newPage();
    this.y = PAGE.height - PAGE.margin;
  }

  private newPage(): PDFPage {
    return this.pdf.addPage([PAGE.width, PAGE.height]);
  }

  /** Moves down by `height`, starting a new page when the line would cross the bottom margin. */
  reserve(height: number): void {
    if (this.y - height < PAGE.margin) {
      this.page = this.newPage();
      this.y = PAGE.height - PAGE.margin;
    }
    this.y -= height;
  }

  space(height: number): void {
    // Spacing at the very top of a page is skipped.
    if (this.y < PAGE.height - PAGE.margin) this.y -= height;
  }

  text(value: string, x: number, font: PDFFont, size: number): void {
    this.page.drawText(value, { x, y: this.y, font, size, color: INK });
  }

  rule(): void {
    const y = this.y - 3;
    this.page.drawLine({ start: { x: PAGE.margin, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 0.75, color: INK });
    this.y -= 3;
  }
}

function drawBlock(writer: PageWriter, block: ResumeBlock, fonts: Fonts, charset: ReadonlySet<number>): void {
  const style = STYLES[block.kind];
  const font = fonts[style.font];
  const indent = style.bullet ? BULLET_INDENT : 0;
  const lineHeight = style.size * 1.3;
  const lines = wrapText(toWinAnsi(block.text, charset), font, style.size, CONTENT_WIDTH - indent);
  writer.space(style.before);
  lines.forEach((line, index) => {
    writer.reserve(lineHeight);
    if (style.bullet && index === 0) writer.text('-', PAGE.margin + 2, font, style.size);
    const x = style.center
      ? PAGE.margin + (CONTENT_WIDTH - font.widthOfTextAtSize(line, style.size)) / 2
      : PAGE.margin + indent;
    writer.text(line, x, font, style.size);
  });
  if (style.rule) writer.rule();
  writer.space(style.after);
}

export async function renderPdf(doc: ResumeDocument): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Updated resume');
  pdf.setCreator('Resume Tuner');
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
  };
  // The three Helvetica faces share one WinAnsi character set.
  const charset = new Set(fonts.regular.getCharacterSet());
  const writer = new PageWriter(pdf);
  for (const block of resumeToBlocks(doc)) drawBlock(writer, block, fonts, charset);
  return Buffer.from(await pdf.save());
}
