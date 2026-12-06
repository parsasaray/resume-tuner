/**
 * Server-side configuration, read from environment variables on each access so
 * tests can adjust it. Do not import this file from client components.
 */
import path from 'node:path';
import { ANALYSIS_TIMEOUT_SECONDS, MAX_FILE_BYTES, MAX_JOB_TEXT_CHARS, RETENTION_HOURS } from './types';

export type AiProviderName = 'heuristic' | 'anthropic' | 'mock';

function resolveProvider(): AiProviderName {
  const explicit = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (explicit === 'heuristic' || explicit === 'anthropic' || explicit === 'mock') return explicit;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return 'anthropic';
  return 'heuristic';
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const config = {
  maxFileBytes: MAX_FILE_BYTES,
  maxJobTextChars: MAX_JOB_TEXT_CHARS,

  /** Folder for uploaded files. It is outside ./public and never served. */
  get storageDir(): string {
    return path.resolve(process.cwd(), process.env.STORAGE_DIR ?? path.join('storage', 'uploads'));
  },

  /** FR-19: an analysis that runs longer than this fails with a retryable error. */
  get analysisTimeoutMs(): number {
    return positiveInt(process.env.ANALYSIS_TIMEOUT_MS, ANALYSIS_TIMEOUT_SECONDS * 1000);
  },

  /** FR-42: sessions idle for longer than this are deleted. */
  get retentionMs(): number {
    return positiveInt(process.env.RETENTION_MS, RETENTION_HOURS * 60 * 60 * 1000);
  },

  get aiProvider(): AiProviderName {
    return resolveProvider();
  },

  get anthropicModel(): string {
    return process.env.ANTHROPIC_MODEL?.trim() || 'claude-opus-5-5';
  },

  /** Enables /api/test/* controls used by automated tests. Never set in production. */
  get testMode(): boolean {
    return process.env.RT_TEST_MODE === '1';
  },

  sessionCookieName: 'rt_session',
};
