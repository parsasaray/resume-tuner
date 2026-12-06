/**
 * FR-42: sessions idle for more than 24 hours are deleted with their files.
 * The clock is a parameter so tests can control it (TC-056).
 */
import { config } from '../config';
import { prisma } from '../db';
import { deleteSessionFiles } from './storage';

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const OPPORTUNISTIC_GAP_MS = 60 * 1000;

/** Deletes every session whose lastActivityAt is older than config.retentionMs. Returns how many. */
export async function cleanupExpiredSessions(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - config.retentionMs);
  const expired = await prisma.session.findMany({ where: { lastActivityAt: { lt: cutoff } }, select: { id: true } });
  for (const { id } of expired) {
    await deleteSessionFiles(id);
    // Rows go by cascade. deleteMany does not fail if a parallel sweep got there first.
    await prisma.session.deleteMany({ where: { id, lastActivityAt: { lt: cutoff } } });
  }
  return expired.length;
}

// Kept on globalThis so dev hot reloads do not start a second timer.
const store = globalThis as typeof globalThis & { __rtLastSweep?: number; __rtSweepTimer?: NodeJS.Timeout };

/** Runs the sweep at most once a minute, from ordinary requests. Never throws. */
export async function maybeCleanupExpiredSessions(now: Date = new Date()): Promise<void> {
  const last = store.__rtLastSweep ?? 0;
  if (now.getTime() - last < OPPORTUNISTIC_GAP_MS) return;
  store.__rtLastSweep = now.getTime();
  try {
    await cleanupExpiredSessions(now);
  } catch (error) {
    console.error('[retention] cleanup failed:', error instanceof Error ? error.name : typeof error);
  }
}

/** Called once from src/instrumentation.ts: sweep now, then every 10 minutes. Never throws. */
export function startRetentionTimer(): void {
  if (store.__rtSweepTimer) return;
  const sweep = () => {
    cleanupExpiredSessions().catch((error: unknown) => {
      console.error('[retention] cleanup failed:', error instanceof Error ? error.name : typeof error);
    });
  };
  sweep();
  store.__rtSweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
  store.__rtSweepTimer.unref?.();
}
