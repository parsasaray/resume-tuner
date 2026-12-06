/**
 * Plain-text extraction for uploaded files. PDF via unpdf, DOCX via mammoth,
 * TXT as UTF-8. Line breaks are preserved; PDF lines are rebuilt from the
 * position of each text item so one transcript row stays one line.
 */
import mammoth from 'mammoth';
import { getDocumentProxy } from 'unpdf';
import { AppError, errors } from '../errors';
import type { DocumentKind } from '../types';
import type { FileKind } from './validateUpload';

/** One positioned piece of text from a PDF page. */
export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Normalizes line endings, trims each line and drops blank lines. */
export function cleanLines(text: string): string {
  return text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[\t  ]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Groups items into lines by their baseline (y) and orders each line by x.
 * Items whose baselines differ by less than ~40% of the font height share a line.
 */
export function itemsToLines(items: PdfTextItem[]): string[] {
  const sorted = items.filter((item) => item.str.length > 0).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfTextItem[][] = [];
  for (const item of sorted) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2, (item.height || 10) * 0.4);
    if (row && Math.abs(row[0].y - item.y) <= tolerance) row.push(item);
    else rows.push([item]);
  }
  return rows.map(joinRow).filter((line) => line.length > 0);
}

function joinRow(row: PdfTextItem[]): string {
  const cells = [...row].sort((a, b) => a.x - b.x);
  let line = '';
  let lastEnd: number | null = null;
  for (const cell of cells) {
    // A visible gap between two runs becomes a space.
    const gap = lastEnd === null ? 0 : cell.x - lastEnd;
    if (line && gap > (cell.height || 10) * 0.15 && !line.endsWith(' ') && !cell.str.startsWith(' ')) line += ' ';
    line += cell.str;
    lastEnd = cell.x + cell.width;
  }
  return line.replace(/\s+/g, ' ').trim();
}

async function extractPdf(buffer: Buffer): Promise<string> {
  // pdf.js takes ownership of the array, so pass a copy.
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw)) continue;
      items.push({
        str: raw.str,
        x: raw.transform[4],
        y: raw.transform[5],
        width: raw.width,
        height: raw.height || Math.abs(raw.transform[3]),
      });
    }
    pages.push(itemsToLines(items).join('\n'));
  }
  // Free pdf.js page caches; extraction is already complete if this fails.
  await pdf.cleanup().catch(() => undefined);
  return pages.join('\n');
}

async function extractDocx(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

function extractTxt(buffer: Buffer): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
}

/** Plain text with line breaks preserved. Throws errors.unreadableFile(kind) or errors.noTextFound(kind). */
export async function extractText(buffer: Buffer, fileKind: FileKind, docKind: DocumentKind): Promise<string> {
  let raw: string;
  try {
    if (fileKind === 'pdf') raw = await extractPdf(buffer);
    else if (fileKind === 'docx') raw = await extractDocx(buffer);
    else raw = extractTxt(buffer);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw errors.unreadableFile(docKind);
  }
  const text = cleanLines(raw);
  if (text.length === 0) {
    // A blank text file is simply empty; a PDF/DOCX with no text is likely a scan (FR-2).
    throw fileKind === 'txt' ? errors.emptyFile(docKind) : errors.noTextFound(docKind);
  }
  return text;
}
