/**
 * Adversarial probes for the three upload routes (FR-1, FR-2, FR-5, FR-10, FR-41, FR-43):
 * hostile and odd files, odd file names, odd requests, size boundaries, repeats and races.
 *
 * Every rejected upload must: return the right code with a plain message and action,
 * leave the previous document and its rows untouched, leave no orphan file in storage,
 * and never expose a stack trace or a server path.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Document, Header, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import JSZip from 'jszip';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE_TEXT, buildTextPdf, makePng, makeTextDocx, makeTextPdf } from '../fixtures/helpers';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { MAX_FILE_BYTES, type CourseDTO, type DocumentDTO, type DocumentKind, type JobDTO, type ResumeEntryDTO } from '@/lib/types';
import { Client, expectError, resetTestState, routes, setupBaseline, type Result } from './helpers';

afterEach(resetTestState);

type ResumeUpload = { document: DocumentDTO; entries: ResumeEntryDTO[] };
type TranscriptUpload = { document: DocumentDTO; courses: CourseDTO[] };
type JobUpload = { document: DocumentDTO; job: JobDTO };
type Kind = 'resume' | 'transcript' | 'job';

const DOC_KIND: Record<Kind, DocumentKind> = { resume: 'RESUME', transcript: 'TRANSCRIPT', job: 'JOB_POSTING' };
const HANDLER = { resume: routes.resume.POST, transcript: routes.transcript.POST, job: routes.jobDoc.POST };

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

async function sessionId(client: Client): Promise<string> {
  const { body } = await client.workspace();
  return body.sessionId;
}

function storedFiles(id: string): string[] {
  const dir = path.join(config.storageDir, id);
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

/** Everything a failed upload must leave as it was. */
async function snapshot(id: string) {
  const [documents, entries, courses, jobs, requirements, analyses] = await Promise.all([
    prisma.document.findMany({ where: { sessionId: id }, orderBy: { kind: 'asc' } }),
    prisma.resumeEntry.findMany({ where: { sessionId: id }, orderBy: { position: 'asc' } }),
    prisma.course.findMany({ where: { sessionId: id }, orderBy: { position: 'asc' } }),
    prisma.jobPosting.findMany({ where: { sessionId: id } }),
    prisma.requirement.findMany({ where: { sessionId: id }, orderBy: { position: 'asc' } }),
    prisma.analysis.findMany({ where: { sessionId: id } }),
  ]);
  return JSON.stringify({ documents, entries, courses, jobs, requirements, analyses, files: storedFiles(id) });
}

/** No stack trace, no file path, no library error text in a response. */
function expectNoLeak(result: Result) {
  expect(result.text).not.toMatch(/\/Users\/|node_modules|[A-Za-z]:\\|\.tsx?:\d|\.js:\d|\n\s+at |Error:|storage|uploads\//);
}

/** Rejected with `status`/`code`, previous state untouched, no orphan files, no leak. */
async function expectRejectedCleanly(client: Client, kind: Kind, result: Result, status: number, code: string, before: string) {
  const error = expectError(result, status, code);
  expectNoLeak(result);
  const id = await sessionId(client);
  expect(await snapshot(id)).toBe(before);
  return error;
}

function form(fields: Array<[string, string | File]>): FormData {
  const f = new FormData();
  for (const [name, value] of fields) f.append(name, value);
  return f;
}

function file(buffer: Buffer, name: string, type = ''): File {
  return new File([new Uint8Array(buffer)], name, { type });
}

/** Builds a raw PDF from object bodies (no pdf-lib), with a correct xref. */
function rawPdf(objects: string[], trailerExtra = ''): Buffer {
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function onePagePdf(content: string, extraObjects: string[] = [], trailerExtra = ''): Buffer {
  return rawPdf(
    [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      ...extraObjects,
    ],
    trailerExtra,
  );
}

/** A PDF protected with a user password (standard security handler, RC4 40-bit). */
function encryptedPdf(): Buffer {
  return onePagePdf(
    'BT /F1 12 Tf 50 700 Td (Python) Tj ET',
    [`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -44 >>`],
    `/Encrypt 6 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]`,
  );
}

/** A valid PDF of exactly `totalBytes` holding `text` (padding is an unreferenced stream). */
async function paddedPdf(text: string, totalBytes: number): Promise<Buffer> {
  let padding = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const pdf = await buildTextPdf(text);
    if (padding > 0) pdf.context.register(pdf.context.stream(new Uint8Array(padding).fill(0x20)));
    const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
    if (bytes.length === totalBytes) return bytes;
    padding += totalBytes - bytes.length;
  }
  throw new Error(`paddedPdf: could not reach ${totalBytes}`);
}

/** A valid DOCX of exactly `totalBytes` holding `text`. */
async function paddedDocx(text: string, totalBytes: number): Promise<Buffer> {
  const base = await makeTextDocx(text);
  let padding = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const zip = await JSZip.loadAsync(base);
    zip.file('customXml/padding.txt', Buffer.alloc(padding, 0x20), { compression: 'STORE', date: new Date(Date.UTC(2026, 0, 1)) });
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    if (bytes.length === totalBytes) return bytes;
    padding += totalBytes - bytes.length;
  }
  throw new Error(`paddedDocx: could not reach ${totalBytes}`);
}

/** A UTF-8 TXT of exactly `totalBytes`: the text, then trailing spaces. */
function paddedTxt(text: string, totalBytes: number): Buffer {
  const head = Buffer.from(`${text}\n`, 'utf8');
  return Buffer.concat([head, Buffer.alloc(totalBytes - head.length, 0x20)]);
}

async function zipOf(entries: Record<string, string>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) zip.file(name, content, { date: new Date(Date.UTC(2026, 0, 1)) });
  return zip.generateAsync({ type: 'nodebuffer' });
}

const JOB_A = FIXTURE_TEXT.job_A;
const RESUME_A = FIXTURE_TEXT.resume_A;
const TRANSCRIPT_A = FIXTURE_TEXT.transcript_A;

/* ------------------------------------------------------------------ */
/* Hostile PDFs                                                        */
/* ------------------------------------------------------------------ */

describe('hostile PDFs', () => {
  it('a password-protected PDF resume is UNREADABLE_FILE and the old resume stays', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'locked.pdf', encryptedPdf(), 'application/pdf');
    const error = await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
    expect(error.message).toMatch(/password/i);
  });

  it('a password-protected PDF transcript is UNREADABLE_FILE and the old transcript stays', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('transcript', 'locked.pdf', encryptedPdf(), 'application/pdf');
    await expectRejectedCleanly(client, 'transcript', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a password-protected PDF job posting is UNREADABLE_FILE and the old posting stays', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('job', 'locked.pdf', encryptedPdf(), 'application/pdf');
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a hand-built unencrypted PDF with real text is accepted (control for the raw builder)', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<JobUpload>('job', 'raw.pdf', onePagePdf('BT /F1 12 Tf 50 700 Td (Required: Python.) Tj ET'));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.requirements.map((r) => r.text.toLowerCase())).toContain('python');
  });

  it('a PDF cut to its first 20 bytes is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const pdf = await makeTextPdf(RESUME_A);
    const res = await client.upload('resume', 'cut.pdf', pdf.subarray(0, 20));
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a PDF truncated in the middle is rejected with a reason (or read), never a 500', async () => {
    const { client } = await setupBaseline();
    const id = await sessionId(client);
    const before = await snapshot(id);
    const pdf = await makeTextPdf(RESUME_A);
    const res = await client.upload('resume', 'half.pdf', pdf.subarray(0, Math.floor(pdf.length / 2)));
    expectNoLeak(res);
    expect([200, 422]).toContain(res.status);
    if (res.status === 422) {
      expect(['UNREADABLE_FILE', 'NO_TEXT_FOUND']).toContain((res.body as { error: { code: string } }).error.code);
      expect(await snapshot(id)).toBe(before);
    } else {
      expect(storedFiles(id)).toHaveLength(1);
    }
  });

  it('a "%PDF-" header followed by junk is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const junk = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x41)]);
    const res = await client.upload('transcript', 'junk.pdf', junk);
    await expectRejectedCleanly(client, 'transcript', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a PDF whose only text is whitespace is NO_TEXT_FOUND', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const pdf = await makeTextPdf('      \n   \n\t');
    const res = await client.upload('resume', 'blank-text.pdf', pdf);
    await expectRejectedCleanly(client, 'resume', res, 422, 'NO_TEXT_FOUND', before);
  });

  it('a raw PDF that draws only spaces is NO_TEXT_FOUND for the job posting', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('job', 'spaces.pdf', onePagePdf('BT /F1 12 Tf 50 700 Td (        ) Tj ET'));
    await expectRejectedCleanly(client, 'job', res, 422, 'NO_TEXT_FOUND', before);
  });

  function resumeLines(pages: number): string {
    const lines: string[] = [];
    // About 44 lines per page in buildTextPdf.
    for (let i = 0; i < pages * 44; i++) lines.push(i === 0 ? 'Alex Chen' : i === 1 ? 'Skills' : `Skill number ${i}`);
    return lines.join('\n');
  }

  function transcriptLines(pages: number): string {
    const rows: string[] = ['Alex Chen'];
    for (let i = 0; i < pages * 44; i++) rows.push(`CMPE ${100 + (i % 800)} | Course ${i} | 3 units | Fall 2026 | A`);
    return rows.join('\n');
  }

  /** Runs `fn` and reports the longest time the event loop was blocked meanwhile. */
  async function maxEventLoopBlock<T>(fn: () => Promise<T>): Promise<{ value: T; blockedMs: number }> {
    let last = performance.now();
    let blockedMs = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      blockedMs = Math.max(blockedMs, now - last);
      last = now;
    }, 20);
    try {
      const value = await fn();
      blockedMs = Math.max(blockedMs, performance.now() - last);
      return { value, blockedMs };
    } finally {
      clearInterval(timer);
    }
  }

  it('a 60-page resume PDF is accepted with every line as an entry and one stored file', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const res = await client.upload<ResumeUpload>('resume', 'long.pdf', await makeTextPdf(resumeLines(60)));
    expectNoLeak(res);
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.body.entries.length).toBeGreaterThan(2000);
    expect(storedFiles(id)).toHaveLength(1);
  }, 60_000);

  it('a 40-page transcript PDF is accepted with every course row', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<TranscriptUpload>('transcript', 'long.pdf', await makeTextPdf(transcriptLines(40)));
    expectNoLeak(res);
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    expect(res.body.courses).toHaveLength(40 * 44);
  }, 60_000);

  // Fixed defect: guardExtractedResume used to rescan the whole source for every entry (quadratic,
  // synchronous), so a 200-page resume (well under 10 MiB) froze the server.
  it('a 200-page resume PDF does not freeze the server for more than 5 seconds', async () => {
    const client = new Client();
    await client.start();
    const pdf = await makeTextPdf(resumeLines(200));
    expect(pdf.length).toBeLessThan(MAX_FILE_BYTES);
    const { value: res, blockedMs } = await maxEventLoopBlock(() => client.upload('resume', 'long.pdf', pdf));
    expect(res.status).toBe(200);
    expect(blockedMs).toBeLessThan(5_000);
  }, 120_000);

  // Fixed defect: guardExtractedCourses used to scan every transcript line for every proposed course.
  it('a 200-page transcript PDF does not freeze the server for more than 5 seconds', async () => {
    const client = new Client();
    await client.start();
    const pdf = await makeTextPdf(transcriptLines(200));
    expect(pdf.length).toBeLessThan(MAX_FILE_BYTES);
    const { value: res, blockedMs } = await maxEventLoopBlock(() => client.upload('transcript', 'long.pdf', pdf));
    expect(res.status).toBe(200);
    expect(blockedMs).toBeLessThan(5_000);
  }, 120_000);

  it('a PNG named .pdf is UNREADABLE_FILE, not accepted', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'photo.pdf', makePng(), 'application/pdf');
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });
});

/* ------------------------------------------------------------------ */
/* Hostile DOCX                                                        */
/* ------------------------------------------------------------------ */

describe('hostile DOCX', () => {
  it('a valid zip without word/document.xml is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const zip = await zipOf({ '[Content_Types].xml': '<Types/>', 'hello.txt': 'Python' });
    const res = await client.upload('resume', 'notword.docx', zip);
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a zip that only mentions word/document.xml in another entry name is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const zip = await zipOf({ 'word/document.xml.bak': '<x/>', 'word/_rels/document.xml.rels': '<Relationships/>' });
    const res = await client.upload('resume', 'decoy.docx', zip);
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a zip whose word/document.xml is not XML is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const zip = await zipOf({ 'word/document.xml': 'this is <<< not xml' });
    const res = await client.upload('job', 'broken.docx', zip);
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('an RTF renamed to .docx is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const rtf = Buffer.from('{\\rtf1\\ansi\\deff0 {\\fonttbl {\\f0 Times;}} Alex Chen\\par Skills\\par Python\\par}');
    const res = await client.upload('resume', 'resume.docx', rtf);
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a legacy .doc (OLE) renamed to .docx is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(2048, 0)]);
    const res = await client.upload('job', 'posting.docx', ole);
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a .doc file is WRONG_FILE_TYPE for the resume', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'resume.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]));
    const error = await expectRejectedCleanly(client, 'resume', res, 415, 'WRONG_FILE_TYPE', before);
    expect(error.action).toMatch(/PDF or DOCX/);
  });

  it('a DOCX with no text at all is NO_TEXT_FOUND', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'empty.docx', await makeTextDocx(''));
    await expectRejectedCleanly(client, 'resume', res, 422, 'NO_TEXT_FOUND', before);
  });

  it('a DOCX resume whose sections are laid out in a table still yields separate entries', async () => {
    const client = new Client();
    await client.start();
    const cell = (text: string) => new TableCell({ children: text.split('\n').map((t) => new Paragraph({ children: [new TextRun(t)] })) });
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun('Alex Chen')] }),
            new Table({
              rows: [
                new TableRow({ children: [cell('Skills'), cell('Python\nC++')] }),
                new TableRow({ children: [cell('Experience'), cell('Test Intern - Automated reports.')] }),
              ],
            }),
          ],
        },
      ],
    });
    const res = await client.upload<ResumeUpload>('resume', 'table.docx', await Packer.toBuffer(doc));
    expect(res.status, res.text).toBe(200);
    const texts = res.body.entries.map((e) => `${e.section}:${e.text}`);
    expect(texts).toContain('SKILLS:Python');
    expect(texts).toContain('EXPERIENCE:Test Intern - Automated reports.');
  });

  it('a DOCX resume with its skills inside a text box keeps those skills', async () => {
    const client = new Client();
    await client.start();
    const base = await makeTextDocx('Alex Chen\nEducation\nB.S. Computer Engineering\nSkills\nTEXTBOX_PLACEHOLDER');
    const zip = await JSZip.loadAsync(base);
    const xml = await zip.file('word/document.xml')!.async('string');
    const textbox =
      '<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:200pt;height:50pt"><v:textbox>' +
      '<w:txbxContent><w:p><w:r><w:t>Rust</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>';
    const patched = xml.replace(/<w:r>(?:(?!<w:r>).)*?TEXTBOX_PLACEHOLDER.*?<\/w:r>/s, textbox);
    expect(patched).not.toBe(xml);
    zip.file('word/document.xml', patched);
    const res = await client.upload<ResumeUpload>('resume', 'textbox.docx', await zip.generateAsync({ type: 'nodebuffer' }));
    expect(res.status, res.text).toBe(200);
    expect(res.body.entries.map((e) => e.text)).toContain('Rust');
  });

  // DEFECT: mammoth.extractRawText ignores Word page headers, so a name typed in the header of a
  // common resume template never becomes a HEADER entry and is missing from the updated resume.
  it('FR-3: a DOCX resume whose name and contact line sit in the Word page header keeps them as Name and contact', async () => {
    const client = new Client();
    await client.start();
    const doc = new Document({
      sections: [
        {
          headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun('Alex Chen')] })] }) },
          children: ['Education', 'B.S. Computer Engineering', 'Skills', 'Python'].map((t) => new Paragraph({ children: [new TextRun(t)] })),
        },
      ],
    });
    const res = await client.upload<ResumeUpload>('resume', 'header.docx', await Packer.toBuffer(doc));
    expect(res.status, res.text).toBe(200);
    // Control: the body is read.
    expect(res.body.entries.map((e) => e.text)).toContain('Python');
    // Header-only control should pass; this is a probe of the page header.
    expect(res.body.entries.some((e) => e.section === 'HEADER' && e.text === 'Alex Chen')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* TXT encodings                                                       */
/* ------------------------------------------------------------------ */

describe('TXT job postings in odd encodings', () => {
  it('UTF-8 with a BOM is accepted and the BOM does not reach the title', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<JobUpload>('job', 'bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JOB_A)]));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Embedded Software Intern');
    expect(JSON.stringify(res.body)).not.toContain('\uFEFF');
  });

  it('CRLF line endings give the same requirements as LF', async () => {
    const client = new Client();
    await client.start();
    const lf = await client.upload<JobUpload>('job', 'lf.txt', Buffer.from(JOB_A));
    const crlf = await client.upload<JobUpload>('job', 'crlf.txt', Buffer.from(JOB_A.replace(/\n/g, '\r\n')));
    expect(crlf.status, crlf.text).toBe(200);
    const shape = (j: JobDTO) => j.requirements.map((r) => `${r.priority}:${r.text}`).sort();
    expect(shape(crlf.body.job)).toEqual(shape(lf.body.job));
    expect(JSON.stringify(crlf.body.job)).not.toContain('\\r');
  });

  it('old-Mac CR-only line endings are split into lines', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<JobUpload>('job', 'cr.txt', Buffer.from(JOB_A.replace(/\n/g, '\r')));
    expect(res.status, res.text).toBe(200);
    expect(res.body.job.title).toBe('Embedded Software Intern');
  });

  it('UTF-16 TXT (Windows "Unicode") is refused as unreadable per ARCHITECTURE, old posting kept', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JOB_A, 'utf16le')]);
    const res = await client.upload('job', 'utf16.txt', utf16, 'text/plain');
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('Latin-1 TXT is refused as unreadable per ARCHITECTURE, old posting kept', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('job', 'latin1.txt', Buffer.from(`${JOB_A}\nCaf\u00e9 r\u00e9sum\u00e9`, 'latin1'));
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('TXT with a NUL byte is UNREADABLE_FILE, old posting kept', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('job', 'nul.txt', Buffer.from(`${JOB_A}\u0000more`));
    await expectRejectedCleanly(client, 'job', res, 422, 'UNREADABLE_FILE', before);
  });

  it('TXT of only whitespace and newlines is EMPTY_FILE, old posting kept', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('job', 'blank.txt', Buffer.from(' \r\n\t\n   \n'));
    await expectRejectedCleanly(client, 'job', res, 400, 'EMPTY_FILE', before);
  });

  it('a TXT resume is WRONG_FILE_TYPE (resume is PDF or DOCX only)', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'resume.txt', Buffer.from(RESUME_A), 'text/plain');
    await expectRejectedCleanly(client, 'resume', res, 415, 'WRONG_FILE_TYPE', before);
  });

  it('a DOCX transcript is WRONG_FILE_TYPE (transcript is PDF only)', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('transcript', 'transcript.docx', await makeTextDocx(TRANSCRIPT_A));
    await expectRejectedCleanly(client, 'transcript', res, 415, 'WRONG_FILE_TYPE', before);
  });
});

/* ------------------------------------------------------------------ */
/* File names                                                          */
/* ------------------------------------------------------------------ */

describe('odd file names', () => {
  async function resumeNamed(name: string, type = '') {
    const client = new Client();
    await client.start();
    const res = await client.upload<ResumeUpload>('resume', name, await makeTextPdf(RESUME_A), type);
    return { client, res, id: await sessionId(client) };
  }

  it('a 1,000-character name is accepted and stored as at most 200 characters', async () => {
    const { res, id } = await resumeNamed(`${'a'.repeat(1000)}.pdf`);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect(res.body.document.originalName!.length).toBeLessThanOrEqual(200);
    expect(storedFiles(id)).toEqual([expect.stringMatching(/^[a-f0-9]{32}\.pdf$/)]);
  });

  it('a Unicode name is kept as typed', async () => {
    const { res } = await resumeNamed('résumé 履歴書 🎓.pdf');
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.originalName).toBe('résumé 履歴書 🎓.pdf');
  });

  it('a file part with an empty file name is refused with a plain error and nothing changes', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', '', await makeTextPdf(RESUME_A), 'application/pdf');
    expect([400, 415]).toContain(res.status);
    expectNoLeak(res);
    expect(await snapshot(await sessionId(client))).toBe(before);
  });

  it('"../../../etc/passwd.pdf" never escapes the session storage folder', async () => {
    const { res, id } = await resumeNamed('../../../etc/passwd.pdf');
    expect(res.status, res.text).toBe(200);
    expect(storedFiles(id)).toEqual([expect.stringMatching(/^[a-f0-9]{32}\.pdf$/)]);
    expect(existsSync(path.join(config.storageDir, '..', 'etc'))).toBe(false);
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'RESUME' } } });
    expect(doc!.storedName).toMatch(/^[a-f0-9]{32}\.pdf$/);
  });

  it('a Windows path name "C:\\\\Users\\\\x\\\\resume.pdf" is accepted and stored under a random name', async () => {
    const { res, id } = await resumeNamed('C:\\Users\\x\\resume.pdf');
    expect(res.status, res.text).toBe(200);
    expect(storedFiles(id)).toEqual([expect.stringMatching(/^[a-f0-9]{32}\.pdf$/)]);
  });

  it('quotes, semicolons and angle brackets in the name do not break the response', async () => {
    const { res } = await resumeNamed('a"b\';<script>x</script>.pdf');
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.originalName).toContain('<script>');
  });

  it('a newline or control characters in the name are stripped from the stored name', async () => {
    const { res } = await resumeNamed('line1\nline2\r\u0007.pdf');
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.originalName).not.toMatch(/[\u0000-\u001f]/);
  });

  it('the downloaded original uses a fixed safe file name whatever the upload was called', async () => {
    const { client, res } = await resumeNamed('evil"\r\nSet-Cookie: x=1.pdf');
    expect(res.status, res.text).toBe(200);
    const original = await client.call(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(original.status).toBe(200);
    expect(original.headers.get('content-disposition')).toBe('attachment; filename="original-resume.pdf"');
    expect(original.headers.get('set-cookie')).toBeNull();
  });

  it('a double extension "resume.pdf.docx" holding a PDF is judged by its last extension (UNREADABLE_FILE)', async () => {
    const { res } = await resumeNamed('resume.pdf.docx');
    expectError(res, 422, 'UNREADABLE_FILE');
  });

  it('a double extension "resume.docx.pdf" holding a PDF is accepted', async () => {
    const { res } = await resumeNamed('resume.docx.pdf');
    expect(res.status, res.text).toBe(200);
  });

  it('"resume.pdf.exe" is WRONG_FILE_TYPE and names the file', async () => {
    const { res } = await resumeNamed('resume.pdf.exe');
    const error = expectError(res, 415, 'WRONG_FILE_TYPE');
    expect(error.message).toContain('resume.pdf.exe');
  });

  it('an upper-case extension and a trailing space are accepted', async () => {
    const { res } = await resumeNamed('RESUME.PDF ');
    expect(res.status, res.text).toBe(200);
  });

  it('a student ID typed into the resume file name is not stored (FR-9)', async () => {
    const { res, id } = await resumeNamed('Alex 123456789 resume.pdf');
    expect(res.status, res.text).toBe(200);
    expect(res.text).not.toContain('123456789');
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'RESUME' } } });
    expect(doc!.originalName).not.toContain('123456789');
  });

  it('the transcript file name is never stored, whatever it is called', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<TranscriptUpload>('transcript', '../ID 123456789 <x>.pdf', await makeTextPdf(TRANSCRIPT_A));
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.originalName).toBe('Unofficial transcript.pdf');
  });
});

/* ------------------------------------------------------------------ */
/* MIME type disagreements                                             */
/* ------------------------------------------------------------------ */

describe('MIME type that disagrees with the content', () => {
  it('a real PDF named .pdf but sent as image/png is accepted (extension and content agree)', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<ResumeUpload>('resume', 'resume.pdf', await makeTextPdf(RESUME_A), 'image/png');
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.mimeType).toBe('application/pdf');
  });

  it('a real PDF named .png but sent as application/pdf is WRONG_FILE_TYPE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload('resume', 'resume.png', await makeTextPdf(RESUME_A), 'application/pdf');
    await expectRejectedCleanly(client, 'resume', res, 415, 'WRONG_FILE_TYPE', before);
  });

  it('a PDF with no extension but a DOCX MIME type is UNREADABLE_FILE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.upload(
      'resume',
      'resume',
      await makeTextPdf(RESUME_A),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    await expectRejectedCleanly(client, 'resume', res, 422, 'UNREADABLE_FILE', before);
  });

  it('a TXT job file sent with a MIME parameter (text/plain; charset=utf-8) and no extension is accepted', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<JobUpload>('job', 'posting', Buffer.from(JOB_A), 'text/plain; charset=utf-8');
    expect(res.status, res.text).toBe(200);
  });

  it('a DOCX resume stored and reported with the canonical DOCX MIME type, whatever the browser sent', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload<ResumeUpload>('resume', 'resume.docx', await makeTextDocx(RESUME_A), 'application/octet-stream');
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });
});

/* ------------------------------------------------------------------ */
/* Malformed requests                                                  */
/* ------------------------------------------------------------------ */

describe('malformed upload requests', () => {
  for (const kind of ['resume', 'transcript', 'job'] as const) {
    it(`${kind}: the wrong multipart field name is NO_FILE`, async () => {
      const { client } = await setupBaseline();
      const before = await snapshot(await sessionId(client));
      const res = await client.call(HANDLER[kind], `/api/documents/${kind}`, {
        method: 'POST',
        form: form([['document', file(await makeTextPdf(RESUME_A), 'x.pdf')]]),
      });
      await expectRejectedCleanly(client, kind, res, 400, 'NO_FILE', before);
    });

    it(`${kind}: the file field sent as a plain string is NO_FILE`, async () => {
      const { client } = await setupBaseline();
      const before = await snapshot(await sessionId(client));
      const res = await client.call(HANDLER[kind], `/api/documents/${kind}`, { method: 'POST', form: form([['file', 'hello']]) });
      await expectRejectedCleanly(client, kind, res, 400, 'NO_FILE', before);
    });

    it(`${kind}: no body at all is NO_FILE`, async () => {
      const { client } = await setupBaseline();
      const before = await snapshot(await sessionId(client));
      const res = await client.call(HANDLER[kind], `/api/documents/${kind}`, { method: 'POST' });
      await expectRejectedCleanly(client, kind, res, 400, 'NO_FILE', before);
    });

    it(`${kind}: a multipart content type with a garbage body is NO_FILE`, async () => {
      const { client } = await setupBaseline();
      const before = await snapshot(await sessionId(client));
      const request = new NextRequest(`http://localhost/api/documents/${kind}`, {
        method: 'POST',
        headers: { cookie: `rt_session=${client.cookie}`, 'content-type': 'multipart/form-data; boundary=XYZ' },
        body: 'this is not multipart at all',
      });
      const response = await HANDLER[kind](request);
      const text = await response.text();
      const res: Result = { status: response.status, body: JSON.parse(text), text, headers: response.headers };
      await expectRejectedCleanly(client, kind, res, 400, 'NO_FILE', before);
    });

    it(`${kind}: a multipart part with a filename but no content is EMPTY_FILE`, async () => {
      const { client } = await setupBaseline();
      const before = await snapshot(await sessionId(client));
      const name = kind === 'job' ? 'empty.txt' : 'empty.pdf';
      const res = await client.upload(kind, name, Buffer.alloc(0));
      await expectRejectedCleanly(client, kind, res, 400, 'EMPTY_FILE', before);
    });
  }

  it('resume: a JSON body is NO_FILE with a plain message', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.call(routes.resume.POST, '/api/documents/resume', { method: 'POST', json: { text: RESUME_A } });
    await expectRejectedCleanly(client, 'resume', res, 400, 'NO_FILE', before);
  });

  it('transcript: a JSON body is NO_FILE with a plain message', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.call(routes.transcript.POST, '/api/documents/transcript', { method: 'POST', json: { text: TRANSCRIPT_A } });
    await expectRejectedCleanly(client, 'transcript', res, 400, 'NO_FILE', before);
  });

  it('job: malformed JSON is BAD_REQUEST and the posting stays', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const request = new NextRequest('http://localhost/api/documents/job', {
      method: 'POST',
      headers: { cookie: `rt_session=${client.cookie}`, 'content-type': 'application/json' },
      body: '{"text": "unterminated',
    });
    const response = await routes.jobDoc.POST(request);
    const text = await response.text();
    const res: Result = { status: response.status, body: JSON.parse(text), text, headers: response.headers };
    await expectRejectedCleanly(client, 'job', res, 400, 'BAD_REQUEST', before);
  });

  it('job: JSON with a non-string text is a VALIDATION error and the posting stays', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.call(routes.jobDoc.POST, '/api/documents/job', { method: 'POST', json: { text: 42 } });
    await expectRejectedCleanly(client, 'job', res, 400, 'VALIDATION', before);
  });

  it('two files in one request: only one document is stored and only one file is kept', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const first = await makeTextPdf(RESUME_A);
    const second = await makeTextPdf(FIXTURE_TEXT.resume_full);
    const res = await client.call<ResumeUpload>(routes.resume.POST, '/api/documents/resume', {
      method: 'POST',
      form: form([
        ['file', file(first, 'first.pdf')],
        ['file', file(second, 'second.pdf')],
      ]),
    });
    expect(res.status, res.text).toBe(200);
    expect(res.body.document.originalName).toBe('first.pdf');
    expect(storedFiles(id)).toHaveLength(1);
    expect(await prisma.document.count({ where: { sessionId: id } })).toBe(1);
  });

  it('a Content-Length far above the limit is FILE_TOO_LARGE before the body is read', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.call(routes.resume.POST, '/api/documents/resume', {
      method: 'POST',
      form: form([['file', file(await makeTextPdf(RESUME_A), 'small.pdf')]]),
      headers: { 'content-length': String(50 * 1024 * 1024) },
    });
    await expectRejectedCleanly(client, 'resume', res, 413, 'FILE_TOO_LARGE', before);
  });

  it('a non-numeric Content-Length is ignored and the real size decides', async () => {
    const client = new Client();
    await client.start();
    const res = await client.call(routes.resume.POST, '/api/documents/resume', {
      method: 'POST',
      form: form([['file', file(await makeTextPdf(RESUME_A), 'small.pdf')]]),
      headers: { 'content-length': 'banana' },
    });
    expect(res.status, res.text).toBe(200);
  });

  it('a Content-Length that understates a too-large body still ends in FILE_TOO_LARGE', async () => {
    const { client } = await setupBaseline();
    const before = await snapshot(await sessionId(client));
    const res = await client.call(routes.resume.POST, '/api/documents/resume', {
      method: 'POST',
      form: form([['file', file(Buffer.alloc(MAX_FILE_BYTES + 5000, 0x20), 'big.pdf')]]),
      headers: { 'content-length': '100' },
    });
    await expectRejectedCleanly(client, 'resume', res, 413, 'FILE_TOO_LARGE', before);
  });

  it('an upload without a session is NO_SESSION and writes no file', async () => {
    const client = new Client();
    const res = await client.upload('resume', 'resume.pdf', await makeTextPdf(RESUME_A));
    expectError(res, 401, 'NO_SESSION');
    expectNoLeak(res);
  });
});

/* ------------------------------------------------------------------ */
/* 10 MiB boundary for every kind                                      */
/* ------------------------------------------------------------------ */

describe('10 MiB boundary (10 MB means 10 MiB)', () => {
  const sizes = [
    { label: 'minus one', delta: -1, ok: true },
    { label: 'exactly', delta: 0, ok: true },
    { label: 'plus one', delta: 1, ok: false },
  ];
  const cases: Array<{ kind: Kind; ext: string; build: (n: number) => Promise<Buffer> }> = [
    { kind: 'resume', ext: 'pdf', build: (n) => paddedPdf(RESUME_A, n) },
    { kind: 'resume', ext: 'docx', build: (n) => paddedDocx(RESUME_A, n) },
    { kind: 'transcript', ext: 'pdf', build: (n) => paddedPdf(TRANSCRIPT_A, n) },
    { kind: 'job', ext: 'pdf', build: (n) => paddedPdf(JOB_A, n) },
    { kind: 'job', ext: 'docx', build: (n) => paddedDocx(JOB_A, n) },
    { kind: 'job', ext: 'txt', build: async (n) => paddedTxt(JOB_A, n) },
  ];

  for (const c of cases) {
    for (const s of sizes) {
      it(`${c.kind} ${c.ext} at 10 MiB ${s.label} is ${s.ok ? 'accepted' : 'FILE_TOO_LARGE'}`, async () => {
        const { client } = await setupBaseline();
        const id = await sessionId(client);
        const before = await snapshot(id);
        const buffer = await c.build(MAX_FILE_BYTES + s.delta);
        expect(buffer.length).toBe(MAX_FILE_BYTES + s.delta);
        const res = await client.upload(c.kind, `big.${c.ext}`, buffer);
        if (s.ok) {
          expect(res.status, res.text.slice(0, 300)).toBe(200);
          const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: DOC_KIND[c.kind] } } });
          expect(doc!.sizeBytes).toBe(MAX_FILE_BYTES + s.delta);
          // Exactly one file per stored kind (resume + job); transcripts are never stored.
          expect(storedFiles(id)).toHaveLength(2);
        } else {
          const error = await expectRejectedCleanly(client, c.kind, res, 413, 'FILE_TOO_LARGE', before);
          expect(error.message).toMatch(/10 MB/);
        }
      }, 60_000);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Repeats, races, uploads during an analysis                          */
/* ------------------------------------------------------------------ */

describe('repeats and races', () => {
  it('the same resume uploaded twice leaves one document, one file, and no duplicated entries', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const pdf = await makeTextPdf(RESUME_A);
    const first = await client.upload<ResumeUpload>('resume', 'r.pdf', pdf);
    const second = await client.upload<ResumeUpload>('resume', 'r.pdf', pdf);
    expect(second.status).toBe(200);
    expect(second.body.entries.map((e) => e.text)).toEqual(first.body.entries.map((e) => e.text));
    expect(await prisma.resumeEntry.count({ where: { sessionId: id } })).toBe(first.body.entries.length);
    expect(storedFiles(id)).toHaveLength(1);
  });

  it('the same transcript uploaded twice leaves one course list', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const pdf = await makeTextPdf(TRANSCRIPT_A);
    const first = await client.upload<TranscriptUpload>('transcript', 't.pdf', pdf);
    await client.upload<TranscriptUpload>('transcript', 't.pdf', pdf);
    expect(await prisma.course.count({ where: { sessionId: id } })).toBe(first.body.courses.length);
    expect(storedFiles(id)).toHaveLength(0);
  });

  it('the same job file uploaded twice leaves one posting and one file', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    await client.upload('job', 'j.txt', Buffer.from(JOB_A));
    await client.upload('job', 'j.txt', Buffer.from(JOB_A));
    expect(await prisma.jobPosting.count({ where: { sessionId: id } })).toBe(1);
    expect(storedFiles(id)).toHaveLength(1);
  });

  it('two different resumes racing: one wins completely, entries match the winner, one file left', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const [a, b] = await Promise.all([
      client.upload<ResumeUpload>('resume', 'a.pdf', await makeTextPdf(RESUME_A)),
      client.upload<ResumeUpload>('resume', 'b.pdf', await makeTextPdf(FIXTURE_TEXT.resume_full)),
    ]);
    expect(a.status, a.text).toBe(200);
    expect(b.status, b.text).toBe(200);
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'RESUME' } } });
    const winner = doc!.originalName === 'a.pdf' ? a : b;
    const stored = await prisma.resumeEntry.findMany({ where: { sessionId: id }, orderBy: { position: 'asc' } });
    expect(stored.map((e) => e.text)).toEqual(winner.body.entries.map((e) => e.text));
    expect(storedFiles(id)).toEqual([doc!.storedName]);
  });

  it('two different job files racing: one posting, its own requirements, one file left', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    await Promise.all([
      client.upload<JobUpload>('job', 'a.txt', Buffer.from(JOB_A)),
      client.upload<JobUpload>('job', 'b.txt', Buffer.from(FIXTURE_TEXT.job_B)),
    ]);
    const jobs = await prisma.jobPosting.findMany({ where: { sessionId: id }, include: { requirements: true } });
    expect(jobs).toHaveLength(1);
    expect(await prisma.requirement.count({ where: { sessionId: id } })).toBe(jobs[0].requirements.length);
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'JOB_POSTING' } } });
    expect(storedFiles(id)).toEqual([doc!.storedName]);
  });

  it('a job paste racing a job file upload: one posting, one document, files consistent', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    await Promise.all([client.upload('job', 'a.txt', Buffer.from(JOB_A)), client.paste(FIXTURE_TEXT.job_B)]);
    expect(await prisma.jobPosting.count({ where: { sessionId: id } })).toBe(1);
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'JOB_POSTING' } } });
    expect(storedFiles(id)).toEqual(doc!.storedName ? [doc!.storedName] : []);
  });

  it('two transcripts racing: the course list belongs to exactly one of them', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const other = 'Alex Chen\nCS 46B | Intro to Data Structures | 3 units | Fall 2025 | B';
    await Promise.all([
      client.upload('transcript', 'a.pdf', await makeTextPdf(TRANSCRIPT_A)),
      client.upload('transcript', 'b.pdf', await makeTextPdf(other)),
    ]);
    const codes = (await prisma.course.findMany({ where: { sessionId: id } })).map((c) => c.code).sort();
    expect([['CS 46B'], ['CMPE 126', 'CMPE 140', 'CMPE 146', 'EE 90', 'EE 91', 'EE 92', 'MATH 30']]).toContainEqual(codes);
  });

  it('a good upload racing a bad upload of the same kind: the good one lands, nothing orphaned', async () => {
    const client = new Client();
    await client.start();
    const id = await sessionId(client);
    const [good, bad] = await Promise.all([
      client.upload<ResumeUpload>('resume', 'good.pdf', await makeTextPdf(RESUME_A)),
      client.upload('resume', 'bad.pdf', Buffer.from('NOT A PDF')),
    ]);
    expect(good.status).toBe(200);
    expectError(bad, 422, 'UNREADABLE_FILE');
    const doc = await prisma.document.findUnique({ where: { sessionId_kind: { sessionId: id, kind: 'RESUME' } } });
    expect(doc!.originalName).toBe('good.pdf');
    expect(storedFiles(id)).toEqual([doc!.storedName]);
  });
});

describe('uploads while an analysis is running', () => {
  it('a new resume uploaded during a run is accepted and the finished run is Out of Date (FR-41)', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 } });
    const started = await client.startAnalysis();
    expect(started.status, started.text).toBe(202);
    const res = await client.upload<ResumeUpload>('resume', 'new.pdf', await makeTextPdf(FIXTURE_TEXT.resume_full));
    expect(res.status, res.text).toBe(200);
    await waitForAnalysisRun(started.body.analysis.id);
    const { body } = await client.analysis();
    expect(body.analysis!.stale).toBe(true);
  });

  it('a new transcript uploaded during a run leaves the finished run Out of Date and does not crash it', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 } });
    const started = await client.startAnalysis();
    const res = await client.upload('transcript', 'new.pdf', await makeTextPdf(TRANSCRIPT_A));
    expect(res.status, res.text).toBe(200);
    await waitForAnalysisRun(started.body.analysis.id);
    const { body } = await client.analysis();
    expect(body.analysis!.status).toBe('COMPLETED');
    expect(body.analysis!.stale).toBe(true);
  });

  it('a rejected upload during a run does not mark the analysis Out of Date', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 } });
    const started = await client.startAnalysis();
    const bad = await client.upload('job', 'bad.pdf', Buffer.from('NOT A PDF'));
    expectError(bad, 422, 'UNREADABLE_FILE');
    await waitForAnalysisRun(started.body.analysis.id);
    const { body } = await client.analysis();
    expect(body.analysis!.status).toBe('COMPLETED');
    expect(body.analysis!.stale).toBe(false);
  });

  it('a rejected upload after a finished run leaves the results current', async () => {
    const { client } = await setupBaseline();
    await client.runAnalysis();
    for (const [kind, name, buffer] of [
      ['resume', 'x.png', makePng()],
      ['transcript', 'x.pdf', Buffer.from('NOT A PDF')],
      ['job', 'x.txt', Buffer.alloc(0)],
    ] as Array<[Kind, string, Buffer]>) {
      const res = await client.upload(kind, name, buffer);
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    const { body } = await client.analysis();
    expect(body.analysis!.stale).toBe(false);
  });
});

describe('no orphan files after any rejected upload', () => {
  it('a burst of mixed bad uploads leaves exactly the two original stored files', async () => {
    const { client } = await setupBaseline();
    const id = await sessionId(client);
    const files = storedFiles(id);
    expect(files).toHaveLength(2);
    const bad: Array<[Kind, string, Buffer]> = [
      ['resume', 'a.pdf', Buffer.from('NOT A PDF')],
      ['resume', 'a.docx', await zipOf({ 'x.txt': 'y' })],
      ['resume', 'a.pdf', encryptedPdf()],
      ['resume', 'a.pdf', await makeTextPdf('   ')],
      ['job', 'a.txt', Buffer.from([0xff, 0xfe, 0x41, 0x00])],
      ['job', 'a.pdf', await makeTextPdf(' ')],
      ['transcript', 'a.pdf', await makeTextPdf('No courses here at all.')],
      ['transcript', 'a.pdf', encryptedPdf()],
    ];
    for (const [kind, name, buffer] of bad) {
      const res = await client.upload(kind, name, buffer);
      expect(res.status, `${kind} ${name}: ${res.text}`).toBeGreaterThanOrEqual(400);
      expectNoLeak(res);
    }
    expect(storedFiles(id)).toEqual(files);
  });
});
