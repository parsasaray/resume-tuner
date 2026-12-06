/**
 * Plain-text extraction for uploaded files. PDF via unpdf, DOCX via mammoth,
 * TXT as UTF-8. Line breaks are preserved; PDF lines are rebuilt from the
 * position of each text item so one transcript row stays one line.
 */
import JSZip from 'jszip';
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

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

/** The text lines of a Word header part, one per paragraph, without field results such as PAGE numbers. */
export function headerLines(xml: string): string[] {
  const lines: string[] = [];
  const withoutSimpleFields = xml.replace(/<w:fldSimple\b[^>]*\/>|<w:fldSimple\b[\s\S]*?<\/w:fldSimple>/g, '');
  for (const paragraph of withoutSimpleFields.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []) {
    let depth = 0;
    let line = '';
    for (const token of paragraph.matchAll(/<w:fldChar\b[^>]*w:fldCharType="(begin|end)"[^>]*\/?>|<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>/g)) {
      if (token[1] === 'begin') depth += 1;
      else if (token[1] === 'end') depth = Math.max(0, depth - 1);
      else if (depth === 0) line += token[2] === undefined ? ' ' : decodeXml(token[2]);
    }
    const text = line.replace(/\s+/g, ' ').trim();
    if (text && !/^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(text)) lines.push(text);
  }
  return lines;
}

/**
 * The default page header of the first section ("Alex Chen | alex@example.com" in many resume
 * templates). mammoth reads only the body, so the header part is read from the zip. Footers and
 * first-page or even-page headers are ignored.
 */
async function docxHeaderLines(buffer: Buffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(buffer);
  const documentXml = (await zip.file('word/document.xml')?.async('string')) ?? '';
  const sectPr = /<w:sectPr\b[\s\S]*?<\/w:sectPr>/.exec(documentXml)?.[0] ?? '';
  const ref = /<w:headerReference\b(?=[^>]*w:type="default")[^>]*r:id="([^"]+)"/.exec(sectPr)?.[1];
  let target = 'header1.xml';
  if (ref) {
    const rels = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? '';
    const rel = new RegExp(`<Relationship\\b(?=[^>]*Id="${ref.replace(/[^\w-]/g, '')}")[^>]*Target="([^"]+)"`).exec(rels);
    if (rel) target = rel[1].replace(/^\/?word\//, '');
  }
  const headerXml = await zip.file(`word/${target}`)?.async('string');
  return headerXml ? headerLines(headerXml) : [];
}

async function extractDocx(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  const body = result.value;
  let header: string[] = [];
  try {
    header = await docxHeaderLines(buffer);
  } catch {
    header = [];
  }
  const bodyLines = new Set(body.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()));
  const extra = header.filter((line) => !bodyLines.has(line));
  return extra.length > 0 ? `${extra.join('\n')}\n${body}` : body;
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
