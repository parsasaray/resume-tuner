/**
 * startDownload fetches the file first, so a refused download is an error the page can show
 * (not a navigation to a raw JSON page), and a good one is saved under the server's file name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/client/api';
import { fileNameFrom, startDownload } from '@/components/resume/download';

const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, assign });
  URL.createObjectURL = vi.fn(() => 'blob:resume');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('startDownload', () => {
  it('throws the server error body on a refused download and never navigates', async () => {
    const body = { error: { code: 'RESUME_OUT_OF_SYNC', message: 'Your approvals changed.', action: 'Rebuild first.' } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 409, headers: { 'content-type': 'application/json' } })));
    const error = await startDownload('/api/updated-resume/pdf').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).toBody()).toEqual(body.error);
    expect((error as ApiError).status).toBe(409);
    expect(assign).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('gives a plain error when the refusal has no JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 500 })));
    const error = (await startDownload('/api/updated-resume/docx').catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('UNEXPECTED');
    expect(error.message).toBeTruthy();
    expect(error.action).toBeTruthy();
  });

  it('saves a good response through a temporary link with the server file name', async () => {
    const headers = { 'content-disposition': 'attachment; filename="resume-tuner-updated-resume.pdf"' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('%PDF', { status: 200, headers })));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('resume-tuner-updated-resume.pdf');
      expect(this.href).toBe('blob:resume');
    });
    await startDownload('/api/updated-resume/pdf');
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it('reads the file name from Content-Disposition, falling back to the URL', () => {
    expect(fileNameFrom('attachment; filename="a.docx"', '/x/y')).toBe('a.docx');
    expect(fileNameFrom(null, '/api/updated-resume/docx')).toBe('docx');
  });
});
