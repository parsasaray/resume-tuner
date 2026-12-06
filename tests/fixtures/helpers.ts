/**
 * Fixture helpers shared by every test suite and by scripts/make-fixtures.ts.
 *
 * - fixturePath / readFixture: the committed files in tests/fixtures/.
 * - FIXTURE_TEXT: the exact text of each text fixture (SPEC.md section B).
 * - buildTextPdf / buildTextDocx: one drawText / one paragraph per line.
 * - makePaddedPdf / makePaddedDocx: valid documents of an exact byte size,
 *   used for the 10 MiB boundary (10,485,760 accepted, 10,485,761 rejected).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';

export const FIXTURES_DIR = join(process.cwd(), 'tests', 'fixtures');

export function fixturePath(name: string): string {
  return join(FIXTURES_DIR, name);
}

export function readFixture(name: string): Buffer {
  return readFileSync(fixturePath(name));
}

const RESUME_A = [
  'Alex Chen',
  'Education',
  'B.S. Computer Engineering',
  'Skills',
  'Python',
  'Projects',
  'Weather Dashboard - Built a Python dashboard.',
  'Experience',
  'Test Intern - Automated reports.',
  'Other',
  'IEEE Member',
].join('\n');

const TRANSCRIPT_A = [
  'Alex Chen',
  'Student ID: 123456789',
  'Birth date: 2002-01-02',
  'Home address: 100 Example Street',
  'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
  'CMPE 126 | Data Structures | 3 units | Fall 2026 | [no grade]',
  'CMPE 140 | Digital Logic Lab | 1 unit | Spring 2026 | B',
  'MATH 30 | Calculus | 3 units | Spring 2025 | F',
  'EE 90 | Circuits | 3 units | Spring 2025 | W',
  'EE 91 | Circuits II | 3 units | Spring 2025 | WU',
  'EE 92 | Circuits III | 3 units | Spring 2025 | NC',
].join('\n');

const JOB_A = [
  'Job title: Embedded Software Intern',
  'Company: Acme Devices',
  'Required: Python; embedded development; digital logic.',
  'Preferred: data structures.',
  'Nice to have: PCB design.',
].join('\n');

const JOB_B = ['Job title: Python Intern', 'Company: Acme Devices', 'Required: Python.'].join('\n');

const JOB_EMPTY = 'Company: Acme Devices. We are hiring.';

const RESUME_FULL = [
  'Alex Chen',
  'Education',
  'B.S. Computer Engineering',
  'Relevant Coursework: CMPE 146 Embedded Systems; CMPE 126 Data Structures; CMPE 140 Digital Logic Lab',
  'Skills',
  'Python; embedded development; digital logic; data structures',
  'Projects',
  'Weather Dashboard - Built a Python dashboard.',
].join('\n');

/** Exact text of each text fixture, keyed by its base name. */
export const FIXTURE_TEXT = {
  resume_A: RESUME_A,
  transcript_A: TRANSCRIPT_A,
  job_A: JOB_A,
  job_B: JOB_B,
  job_empty: JOB_EMPTY,
  resume_full: RESUME_FULL,
  invalid: 'This is not a resume PDF or DOCX.',
  /** TC-015 one-line posting. */
  job_oneLine: 'Job title: QA Intern. Company: Example Co. Required: Python. Plus: SQL. Preferred: Linux. Nice to have: Git.',
} as const;

export type FixtureTextName = keyof typeof FIXTURE_TEXT;

/* ------------------------------------------------------------------ */
/* Builders                                                            */
/* ------------------------------------------------------------------ */

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const LINE_HEIGHT = 16;

/** Fixed metadata dates keep the generated fixtures byte-for-byte reproducible. */
const FIXED_DATE = new Date(Date.UTC(2026, 0, 1));

async function newPdf(): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  return pdf;
}

/** A one-page (or more) PDF with one drawText call per line. */
export async function buildTextPdf(text: string): Promise<PDFDocument> {
  const pdf = await newPdf();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - 60;
  for (const line of text.split('\n')) {
    if (y < 60) {
      page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - 60;
    }
    page.drawText(line, { x: 50, y, size: 11, font });
    y -= LINE_HEIGHT;
  }
  return pdf;
}

export async function makeTextPdf(text: string): Promise<Buffer> {
  const pdf = await buildTextPdf(text);
  return Buffer.from(await pdf.save());
}

/**
 * A PDF where each row is drawn as several separate text runs on the same
 * baseline (cells at different x positions), like many real transcripts.
 */
export async function makeCellPdf(rows: string[][]): Promise<Buffer> {
  const pdf = await newPdf();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - 60;
  for (const row of rows) {
    // Draw right-to-left on purpose so the extractor must sort by x.
    for (let i = row.length - 1; i >= 0; i--) {
      page.drawText(row[i], { x: 40 + i * 110, y, size: 10, font });
    }
    y -= LINE_HEIGHT;
  }
  return Buffer.from(await pdf.save());
}

/** A valid PDF with one page and no text at all (like a scanned image). */
export async function makeBlankPdf(): Promise<Buffer> {
  const pdf = await newPdf();
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  page.drawRectangle({ x: 100, y: 400, width: 300, height: 200, borderWidth: 2 });
  return Buffer.from(await pdf.save());
}

/** A DOCX with one paragraph per line. */
export async function makeTextDocx(text: string): Promise<Buffer> {
  const doc = new Document({
    sections: [{ children: text.split('\n').map((line) => new Paragraph({ children: [new TextRun(line)] })) }],
  });
  return Packer.toBuffer(doc);
}

/* ---------- PNG ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A real, valid 2x2 RGB PNG. */
export function makePng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); // width
  ihdr.writeUInt32BE(2, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  // Each scanline: filter byte 0, then 2 RGB pixels.
  const raw = Buffer.from([0, 0, 128, 128, 255, 255, 255, 0, 255, 255, 255, 0, 128, 128]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------ */
/* Exact-size documents for the 10 MiB boundary                        */
/* ------------------------------------------------------------------ */

/**
 * A valid PDF of exactly `totalBytes` whose text is resume_A. The padding is an
 * uncompressed stream object that nothing references, so pdf.js never reads it
 * and the file still parses fast.
 */
export async function makePaddedPdf(totalBytes: number): Promise<Buffer> {
  let padding = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const pdf = await buildTextPdf(RESUME_A);
    if (padding > 0) {
      pdf.context.register(pdf.context.stream(new Uint8Array(padding).fill(0x20)));
    }
    const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
    if (bytes.length === totalBytes) return bytes;
    padding += totalBytes - bytes.length;
    if (padding < 1) throw new Error(`makePaddedPdf: ${totalBytes} bytes is smaller than the base PDF`);
  }
  throw new Error(`makePaddedPdf: could not reach exactly ${totalBytes} bytes`);
}

/**
 * A valid DOCX of exactly `totalBytes` whose text is resume_A. The padding is an
 * extra stored (uncompressed) zip entry, so the size grows byte for byte.
 */
export async function makePaddedDocx(totalBytes: number): Promise<Buffer> {
  const base = await makeTextDocx(RESUME_A);
  let padding = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const zip = await JSZip.loadAsync(base);
    zip.file('customXml/padding.txt', Buffer.alloc(padding, 0x20), {
      compression: 'STORE',
      date: FIXED_DATE,
    });
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    if (bytes.length === totalBytes) return bytes;
    padding += totalBytes - bytes.length;
    if (padding < 0) throw new Error(`makePaddedDocx: ${totalBytes} bytes is smaller than the base DOCX`);
  }
  throw new Error(`makePaddedDocx: could not reach exactly ${totalBytes} bytes`);
}
