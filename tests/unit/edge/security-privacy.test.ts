/**
 * Pure library probes: storage path guards, id validation and error hygiene.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { config } from '@/lib/config';
import { deleteFile, readFile, saveFile } from '@/lib/server/storage';
import { errorResponse, paramId } from '@/lib/server/http';
import { hashToken } from '@/lib/server/session';

describe('storage path guards', () => {
  const badSessions = ['../x', '..', 'a/b', 'a\\b', '', 'a'.repeat(65), '%2e%2e'];
  for (const s of badSessions) {
    it(`refuses session id ${JSON.stringify(s)}`, async () => {
      await expect(saveFile(s, Buffer.from('x'), 'txt')).rejects.toThrow();
      await expect(readFile(s, `${'a'.repeat(32)}.txt`)).rejects.toThrow();
    });
  }
  const badNames = ['../../etc/passwd', 'resume_A.pdf', `${'a'.repeat(32)}.exe`, `${'a'.repeat(32)}.pdf/../x`, `/${'a'.repeat(32)}.pdf`];
  for (const n of badNames) {
    it(`refuses stored name ${JSON.stringify(n)}`, async () => {
      await expect(readFile('session1', n)).rejects.toThrow();
      await expect(deleteFile('session1', n)).rejects.toThrow();
    });
  }
  it('the storage folder is outside public/', () => {
    expect(config.storageDir.startsWith(path.resolve(process.cwd(), 'public') + path.sep)).toBe(false);
  });
});

describe('paramId', () => {
  for (const id of ['../x', "' OR 1=1", 'a b', '', 'a'.repeat(65), 'a/b', 'a\u0000b']) {
    it(`rejects ${JSON.stringify(id)} with a clean 400`, async () => {
      await expect(paramId({ params: Promise.resolve({ id }) })).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    });
  }
  it('accepts a cuid', async () => {
    await expect(paramId({ params: Promise.resolve({ id: 'clx1abc_DEF-9' }) })).resolves.toBe('clx1abc_DEF-9');
  });
});

describe('error hygiene', () => {
  it('an unknown error becomes a generic 500 without its message or stack', async () => {
    const err = new Error('SELECT * FROM x WHERE text = "Weather Dashboard" /Users/me/app.ts:1');
    const res = errorResponse(err);
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toMatch(/SELECT|Weather|\/Users\/|at /);
  });
  it('a thrown non-Error value is handled', async () => {
    const res = errorResponse({ toString: () => 'secret' });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
  it('session tokens are stored only as a SHA-256 hex digest', () => {
    const h = hashToken('a'.repeat(64));
    expect(h).toMatch(/^[a-f0-9]{64}$/);
    expect(h).not.toBe('a'.repeat(64));
  });
});
