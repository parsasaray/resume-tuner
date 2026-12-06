import { describe, expect, it } from 'vitest';
import { isAppError } from '@/lib/errors';
import { validateUpload } from '@/lib/parsing';
import type { DocumentKind } from '@/lib/types';
import { makePaddedDocx, makePaddedPdf, readFixture } from '../../fixtures/helpers';

const TEN_MIB = 10 * 1024 * 1024;

function errorCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (isAppError(error)) return error.code;
    throw error;
  }
  return 'OK';
}

function check(docKind: DocumentKind, fileName: string, buffer: Buffer, mimeType?: string): string {
  return errorCode(() => validateUpload({ docKind, fileName, buffer, mimeType }));
}

describe('validateUpload: valid uploads (FR-1, FR-5, FR-10)', () => {
  it('accepts a resume as PDF or DOCX', () => {
    expect(validateUpload({ docKind: 'RESUME', fileName: 'resume_A.pdf', buffer: readFixture('resume_A.pdf') })).toEqual({
      fileKind: 'pdf',
      mimeType: 'application/pdf',
    });
    const docx = validateUpload({ docKind: 'RESUME', fileName: 'resume_A.docx', buffer: readFixture('resume_A.docx') });
    expect(docx.fileKind).toBe('docx');
  });

  it('accepts a transcript as PDF', () => {
    expect(check('TRANSCRIPT', 'transcript_A.pdf', readFixture('transcript_A.pdf'))).toBe('OK');
  });

  it('accepts a job posting as TXT, PDF or DOCX', () => {
    for (const name of ['job_A.txt', 'job_A.pdf', 'job_A.docx']) {
      expect(check('JOB_POSTING', name, readFixture(name))).toBe('OK');
    }
    const txt = validateUpload({ docKind: 'JOB_POSTING', fileName: 'job_A.txt', buffer: readFixture('job_A.txt') });
    expect(txt).toEqual({ fileKind: 'txt', mimeType: 'text/plain' });
  });

  it('uses the MIME type when the file name has no extension', () => {
    expect(check('RESUME', 'resume', readFixture('resume_A.pdf'), 'application/pdf')).toBe('OK');
  });

  it('matches extensions case-insensitively', () => {
    expect(check('RESUME', 'RESUME_A.PDF', readFixture('resume_A.pdf'))).toBe('OK');
  });
});

describe('validateUpload: wrong type (FR-2)', () => {
  it.each<DocumentKind>(['RESUME', 'TRANSCRIPT', 'JOB_POSTING'])('rejects a PNG for %s', (kind) => {
    expect(check(kind, 'image.png', readFixture('image.png'), 'image/png')).toBe('WRONG_FILE_TYPE');
  });

  it('rejects DOCX and TXT for the transcript', () => {
    expect(check('TRANSCRIPT', 'transcript_A.docx', readFixture('transcript_A.docx'))).toBe('WRONG_FILE_TYPE');
    expect(check('TRANSCRIPT', 'job_A.txt', readFixture('job_A.txt'))).toBe('WRONG_FILE_TYPE');
  });

  it('rejects TXT for the resume', () => {
    expect(check('RESUME', 'invalid.txt', readFixture('invalid.txt'))).toBe('WRONG_FILE_TYPE');
  });

  it('names the file in the message and gives a next action (FR-43)', () => {
    let message = '';
    let action = '';
    try {
      validateUpload({ docKind: 'RESUME', fileName: 'image.png', buffer: readFixture('image.png') });
    } catch (error) {
      if (isAppError(error)) {
        message = error.message;
        action = error.action;
      }
    }
    expect(message).toContain('image.png');
    expect(action).toContain('PDF or DOCX');
  });
});

describe('validateUpload: empty, corrupt and missing files', () => {
  it.each<DocumentKind>(['RESUME', 'TRANSCRIPT', 'JOB_POSTING'])('rejects empty.pdf for %s', (kind) => {
    expect(check(kind, 'empty.pdf', readFixture('empty.pdf'))).toBe('EMPTY_FILE');
  });

  it.each<DocumentKind>(['RESUME', 'TRANSCRIPT', 'JOB_POSTING'])('rejects corrupt.pdf for %s as unreadable', (kind) => {
    expect(check(kind, 'corrupt.pdf', readFixture('corrupt.pdf'))).toBe('UNREADABLE_FILE');
  });

  it('rejects a .docx that is not a Word document', () => {
    expect(check('RESUME', 'fake.docx', readFixture('resume_A.pdf'))).toBe('UNREADABLE_FILE');
  });

  it('rejects a .txt with binary content', () => {
    expect(check('JOB_POSTING', 'binary.txt', readFixture('image.png'))).toBe('UNREADABLE_FILE');
  });

  it('rejects an empty TXT job posting', () => {
    expect(check('JOB_POSTING', 'empty.txt', Buffer.alloc(0))).toBe('EMPTY_FILE');
  });

  it('reports a missing buffer as no file', () => {
    expect(check('RESUME', 'x.pdf', undefined as unknown as Buffer)).toBe('NO_FILE');
  });

  it('checks emptiness before type', () => {
    expect(check('RESUME', 'empty.png', Buffer.alloc(0))).toBe('EMPTY_FILE');
  });
});

describe('validateUpload: 10 MiB boundary', () => {
  it('accepts a PDF of exactly 10 MiB and rejects one byte more', async () => {
    const exact = await makePaddedPdf(TEN_MIB);
    const over = await makePaddedPdf(TEN_MIB + 1);
    expect(exact.length).toBe(10_485_760);
    expect(over.length).toBe(10_485_761);
    for (const kind of ['RESUME', 'TRANSCRIPT', 'JOB_POSTING'] as const) {
      expect(check(kind, 'big.pdf', exact)).toBe('OK');
      expect(check(kind, 'big.pdf', over)).toBe('FILE_TOO_LARGE');
    }
  }, 30_000);

  it('accepts a DOCX of exactly 10 MiB and rejects one byte more', async () => {
    const exact = await makePaddedDocx(TEN_MIB);
    const over = await makePaddedDocx(TEN_MIB + 1);
    expect(exact.length).toBe(10_485_760);
    expect(over.length).toBe(10_485_761);
    expect(check('RESUME', 'big.docx', exact)).toBe('OK');
    expect(check('RESUME', 'big.docx', over)).toBe('FILE_TOO_LARGE');
    expect(check('JOB_POSTING', 'big.docx', over)).toBe('FILE_TOO_LARGE');
  }, 30_000);

  it('checks size before type', () => {
    expect(check('RESUME', 'huge.png', Buffer.alloc(TEN_MIB + 1, 1))).toBe('FILE_TOO_LARGE');
  });
});
