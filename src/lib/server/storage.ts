/**
 * Private file storage for uploaded resume and job posting files.
 * Files live under config.storageDir/<sessionId>/<random>.<ext>, outside
 * public/, and are never served directly. The client's file name is never
 * part of a path (SPEC section C, privacy).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile as fsReadFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import type { FileKind } from '../parsing';

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const STORED_NAME_RE = /^[a-f0-9]{32}\.(pdf|docx|txt)$/;

function sessionDir(sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error('Invalid session id for storage.');
  return path.join(config.storageDir, sessionId);
}

function filePath(sessionId: string, storedName: string): string {
  if (!STORED_NAME_RE.test(storedName)) throw new Error('Invalid stored file name.');
  return path.join(sessionDir(sessionId), storedName);
}

/** Saves the bytes under a random name and returns that name. */
export async function saveFile(sessionId: string, buffer: Buffer, fileKind: FileKind): Promise<string> {
  const storedName = `${randomBytes(16).toString('hex')}.${fileKind}`;
  await mkdir(sessionDir(sessionId), { recursive: true });
  await writeFile(filePath(sessionId, storedName), buffer, { mode: 0o600 });
  return storedName;
}

export async function readFile(sessionId: string, storedName: string): Promise<Buffer> {
  return fsReadFile(filePath(sessionId, storedName));
}

/** Deletes one file; a missing file is not an error. */
export async function deleteFile(sessionId: string, storedName: string | null | undefined): Promise<void> {
  if (!storedName) return;
  try {
    await unlink(filePath(sessionId, storedName));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function deleteSessionFiles(sessionId: string): Promise<void> {
  await rm(sessionDir(sessionId), { recursive: true, force: true });
}
