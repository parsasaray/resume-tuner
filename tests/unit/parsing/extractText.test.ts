import { describe, expect, it } from 'vitest';
import { isAppError } from '@/lib/errors';
import { extractText, itemsToLines, parseTranscript, validateUpload } from '@/lib/parsing';
import { FIXTURE_TEXT, makeCellPdf, makePaddedDocx, makePaddedPdf, makeTextPdf, readFixture } from '../../fixtures/helpers';

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (isAppError(error)) return error.code;
    throw error;
  }
  return 'OK';
}

describe('extractText', () => {
  it('extracts resume_A from PDF and DOCX line by line', async () => {
    expect(await extractText(readFixture('resume_A.pdf'), 'pdf', 'RESUME')).toBe(FIXTURE_TEXT.resume_A);
    expect(await extractText(readFixture('resume_A.docx'), 'docx', 'RESUME')).toBe(FIXTURE_TEXT.resume_A);
  });

  it('keeps each transcript row on one line', async () => {
    expect(await extractText(readFixture('transcript_A.pdf'), 'pdf', 'TRANSCRIPT')).toBe(FIXTURE_TEXT.transcript_A);
  });

  it('extracts job_A from TXT, PDF and DOCX', async () => {
    expect(await extractText(readFixture('job_A.txt'), 'txt', 'JOB_POSTING')).toBe(FIXTURE_TEXT.job_A);
    expect(await extractText(readFixture('job_A.pdf'), 'pdf', 'JOB_POSTING')).toBe(FIXTURE_TEXT.job_A);
    expect(await extractText(readFixture('job_A.docx'), 'docx', 'JOB_POSTING')).toBe(FIXTURE_TEXT.job_A);
  });

  it('extracts resume_full', async () => {
    expect(await extractText(readFixture('resume_full.pdf'), 'pdf', 'RESUME')).toBe(FIXTURE_TEXT.resume_full);
  });

  it('rebuilds a row drawn as several separate text runs on one baseline', async () => {
    const pdf = await makeCellPdf([
      ['Course', 'Title', 'Units', 'Term', 'Grade'],
      ['CMPE 146', 'Embedded Systems', '3 units', 'Fall 2026', 'A'],
      ['CMPE 126', 'Data Structures', '3.0', 'Fall 2026', 'IP'],
    ]);
    const text = await extractText(pdf, 'pdf', 'TRANSCRIPT');
    expect(text.split('\n')).toEqual([
      'Course Title Units Term Grade',
      'CMPE 146 Embedded Systems 3 units Fall 2026 A',
      'CMPE 126 Data Structures 3.0 Fall 2026 IP',
    ]);
    expect(parseTranscript(text)).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' },
      { code: 'CMPE 126', title: 'Data Structures', units: 3, term: 'Fall 2026', grade: null },
    ]);
  });

  it('groups items with slightly different baselines and orders them by x', () => {
    const lines = itemsToLines([
      { str: 'A', x: 400, y: 700.4, width: 8, height: 10 },
      { str: 'CMPE 146', x: 40, y: 700, width: 45, height: 10 },
      { str: 'Embedded Systems', x: 150, y: 699.7, width: 90, height: 10 },
      { str: 'Next row', x: 40, y: 684, width: 40, height: 10 },
    ]);
    expect(lines).toEqual(['CMPE 146 Embedded Systems A', 'Next row']);
  });

  it('joins touching runs without inventing a space', () => {
    expect(
      itemsToLines([
        { str: 'Embed', x: 10, y: 100, width: 30, height: 10 },
        { str: 'ded', x: 40, y: 100, width: 15, height: 10 },
      ]),
    ).toEqual(['Embedded']);
  });

  it('throws noTextFound for a scanned PDF with no text', async () => {
    expect(await errorCode(extractText(readFixture('scanned.pdf'), 'pdf', 'TRANSCRIPT'))).toBe('NO_TEXT_FOUND');
  });

  it('throws unreadableFile for garbage', async () => {
    expect(await errorCode(extractText(readFixture('corrupt.pdf'), 'pdf', 'RESUME'))).toBe('UNREADABLE_FILE');
    expect(await errorCode(extractText(Buffer.from('%PDF-1.7 garbage'), 'pdf', 'RESUME'))).toBe('UNREADABLE_FILE');
    expect(await errorCode(extractText(readFixture('image.png'), 'docx', 'RESUME'))).toBe('UNREADABLE_FILE');
    expect(await errorCode(extractText(Buffer.from([0xff, 0xfe, 0xfd]), 'txt', 'JOB_POSTING'))).toBe('UNREADABLE_FILE');
  });

  it('treats a whitespace-only TXT as empty', async () => {
    expect(await errorCode(extractText(Buffer.from('  \n\n '), 'txt', 'JOB_POSTING'))).toBe('EMPTY_FILE');
  });

  it('normalizes Windows line endings and a BOM in TXT', async () => {
    const text = await extractText(Buffer.from('﻿Job title: X\r\n\r\nRequired: Y\r\n'), 'txt', 'JOB_POSTING');
    expect(text).toBe('Job title: X\nRequired: Y');
  });

  it('parses a 10 MiB padded PDF and DOCX quickly', async () => {
    const pdf = await makePaddedPdf(10 * 1024 * 1024);
    const docx = await makePaddedDocx(10 * 1024 * 1024);
    expect(validateUpload({ docKind: 'RESUME', fileName: 'big.pdf', buffer: pdf }).fileKind).toBe('pdf');
    expect(validateUpload({ docKind: 'RESUME', fileName: 'big.docx', buffer: docx }).fileKind).toBe('docx');
    expect(await extractText(pdf, 'pdf', 'RESUME')).toBe(FIXTURE_TEXT.resume_A);
    expect(await extractText(docx, 'docx', 'RESUME')).toBe(FIXTURE_TEXT.resume_A);
  }, 30_000);

  it('reads multi-page PDFs', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`);
    const text = await extractText(await makeTextPdf(lines.join('\n')), 'pdf', 'RESUME');
    expect(text.split('\n')).toEqual(lines);
  });
});

describe('Word page header lines', () => {
  it('keeps the text of each header paragraph and skips PAGE fields and page numbers', async () => {
    const { headerLines } = await import('@/lib/parsing/extractText');
    const xml =
      '<w:hdr><w:p><w:r><w:t>Alex</w:t></w:r><w:r><w:t xml:space="preserve"> Chen</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>alex@example.com &amp; (408) 555-0199</w:t></w:r></w:p>' +
      '<w:p><w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>' +
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' +
      '<w:p><w:r><w:t>Page 3 of 4</w:t></w:r></w:p><w:p></w:p></w:hdr>';
    expect(headerLines(xml)).toEqual(['Alex Chen', 'alex@example.com & (408) 555-0199']);
  });
});
