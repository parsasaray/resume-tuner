/**
 * FR-41: once source information changes, the analysis is Out of Date and
 * read-only until it is run again.
 */
import type { Analysis, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { errors } from '../errors';
import { RUNNING_STATUSES, type AnalysisStatus } from '../types';

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Marks the session's analysis stale. Also applies to a run still in progress,
 * so results that finish after a change are already Out of Date.
 */
export async function markStale(sessionId: string, db: Db = prisma, now: Date = new Date()): Promise<void> {
  await db.analysis.updateMany({ where: { sessionId, stale: false }, data: { stale: true, staleAt: now } });
}

export function assertFresh(analysis: Pick<Analysis, 'stale'>): void {
  if (analysis.stale) throw errors.analysisStale();
}

/**
 * The analysis that review, regeneration and the updated resume act on:
 * it must exist, be COMPLETED and not be stale (409 otherwise).
 */
export async function requireCurrentAnalysis(sessionId: string): Promise<Analysis> {
  const analysis = await prisma.analysis.findFirst({ where: { sessionId }, orderBy: { createdAt: 'desc' } });
  if (!analysis) throw errors.analysisNotFound();
  if (RUNNING_STATUSES.includes(analysis.status as AnalysisStatus)) throw errors.analysisRunning();
  if (analysis.status !== 'COMPLETED') throw errors.analysisNotFound();
  assertFresh(analysis);
  return analysis;
}
