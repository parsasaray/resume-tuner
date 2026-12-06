/**
 * Pure library probes for odd upload files: validation and text extraction.
 */
import { describe, expect, it } from 'vitest';
import { makeTextPdf } from '../../fixtures/helpers';
import { claimedKind, extractText, validateUpload } from '@/lib/parsing';
import { looksLikeDocx, looksLikePdf, looksLikeText } from '@/lib/parsing/validateUpload';
import { MAX_FILE_BYTES } from '@/lib/types';

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'THROWN';
  }
}

describe('claimedKind', () => {
  it('uses the last extension, case-insensitively, ignoring surrounding spaces', () => {
    expect(claimedKind('a.docx.pdf')).toBe('pdf');
    expect(claimedKind('a.pdf.docx')).toBe('docx');
    expect(claimedKind('  A.PDF  ')).toBe('pdf');
    expect(claimedKind('a.pdf.exe')).toBeNull();
  });
  it('falls back to the MIME type only when there is no extension', () => {
    expect(claimedKind('noext', 'application/pdf')).toBe('pdf');
    expect(claimedKind('noext', 'TEXT/PLAIN; charset=utf-8')).toBe('txt');
    expect(claimedKind('photo.png', 'application/pdf')).toBeNull();
  });
});

describe('content sniffing', () => {
  it('looksLikeText refuses UTF-16, Latin-1 and NUL bytes but accepts a UTF-8 BOM', () => {
    expect(looksLikeText(Buffer.from([0xff, 0xfe, 0x41, 0x00]))).toBe(false);
    expect(looksLikeText(Buffer.from('café', 'latin1'))).toBe(false);
    expect(looksLikeText(Buffer.from('a\u0000b'))).toBe(false);
    expect(looksLikeText(Buffer.from([0xef, 0xbb, 0xbf, 0x41]))).toBe(true);
  });
  it('looksLikePdf finds the header within the first 1 KB only', () => {
    expect(looksLikePdf(Buffer.concat([Buffer.alloc(100, 0x20), Buffer.from('%PDF-1.4')]))).toBe(true);
    expect(looksLikePdf(Buffer.concat([Buffer.alloc(2000, 0x20), Buffer.from('%PDF-1.4')]))).toBe(false);
  });
  it('looksLikeDocx needs the zip signature', () => {
    expect(looksLikeDocx(Buffer.from('word/document.xml'))).toBe(false);
  });
});

describe('validateUpload order: empty, too large, wrong type, unreadable', () => {
  it('a 0-byte file with a wrong extension is EMPTY_FILE (empty comes first)', () => {
    expect(codeOf(() => validateUpload({ docKind: 'RESUME', fileName: 'a.png', buffer: Buffer.alloc(0) }))).toBe('EMPTY_FILE');
  });
  it('an oversized file with a wrong extension is FILE_TOO_LARGE (size comes before type)', () => {
    expect(codeOf(() => validateUpload({ docKind: 'RESUME', fileName: 'a.png', buffer: Buffer.alloc(MAX_FILE_BYTES + 1) }))).toBe(
      'FILE_TOO_LARGE',
    );
  });
  it('exactly MAX_FILE_BYTES passes the size check', () => {
    const buffer = Buffer.alloc(MAX_FILE_BYTES, 0x20);
    buffer.write('%PDF-1.4', 0);
    expect(codeOf(() => validateUpload({ docKind: 'TRANSCRIPT', fileName: 't.pdf', buffer }))).toBeNull();
  });
});

describe('extractText on odd content', () => {
  it('strips a UTF-8 BOM and normalizes CR, CRLF and tabs', async () => {
    const text = await extractText(Buffer.from('﻿a\r\nb\rc\t\td', 'utf8'), 'txt', 'JOB_POSTING');
    expect(text).toBe('a\nb\nc d');
  });
  it('a whitespace-only TXT is EMPTY_FILE and a whitespace-only PDF is NO_TEXT_FOUND', async () => {
    await expect(extractText(Buffer.from(' \n\t\r\n'), 'txt', 'JOB_POSTING')).rejects.toMatchObject({ code: 'EMPTY_FILE' });
    await expect(extractText(await makeTextPdf('    '), 'pdf', 'RESUME')).rejects.toMatchObject({ code: 'NO_TEXT_FOUND' });
  });
  it('a truncated PDF never throws a raw library error', async () => {
    const pdf = await makeTextPdf('Python');
    for (const cut of [10, 100, Math.floor(pdf.length / 2), pdf.length - 10]) {
      try {
        await extractText(pdf.subarray(0, cut), 'pdf', 'RESUME');
      } catch (error) {
        expect(['UNREADABLE_FILE', 'NO_TEXT_FOUND']).toContain((error as { code?: string }).code);
      }
    }
  });
});
