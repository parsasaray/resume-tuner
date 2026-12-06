/**
 * Shared analysis bookkeeping used by both analysis.ts and workspace.ts:
 * the runs active in this process, the "stuck run" timeout check and the
 * summary DTO.
 */
import type { Analysis } from '@prisma/client';
import { prisma } from '../db';
import { config } from '../config';
import { errors, type AppError } from '../errors';
import { RUNNING_STATUSES, type AnalysisStatus, type AnalysisSummaryDTO } from '../types';
import { getAnalysisTimeoutMs } from './testControl';

/** A run that outlives its time limit by this much is failed even if this process still tracks it. */
const STUCK_RUN_GRACE_MS = 5_000;

export interface ActiveRun {
  promise: Promise<void>;
  /** Set when the run must stop writing (timed out, replaced or deleted). */
  cancelled: boolean;
}

const store = globalThis as typeof globalThis & { __rtActiveRuns?: Map<string, ActiveRun> };

export function activeRuns(): Map<string, ActiveRun> {
  if (!store.__rtActiveRuns) store.__rtActiveRuns = new Map();
  return store.__rtActiveRuns;
}

export function isRunningStatus(status: string): boolean {
  return RUNNING_STATUSES.includes(status as AnalysisStatus);
}

/** Stores a failure. Only a run that is still running can fail, so a finished result is never overwritten. */
export async function storeFailure(analysisId: string, error: AppError, failedStep: string | null): Promise<void> {
  await prisma.analysis.updateMany({
    where: { id: analysisId, status: { in: [...RUNNING_STATUSES] } },
    data: {
      status: 'FAILED',
      errorCode: error.code,
      errorMessage: error.message,
      errorAction: error.action,
      failedStep,
      completedAt: new Date(),
    },
  });
}

/**
 * FR-19: a run still marked running after the time limit (for example after a
 * server restart) is reported and stored as FAILED with the timeout error.
 */
export async function refreshTimedOut(analysis: Analysis, now: Date = new Date()): Promise<Analysis> {
  if (!isRunningStatus(analysis.status)) return analysis;
  const elapsed = now.getTime() - analysis.startedAt.getTime();
  const limit = getAnalysisTimeoutMs();
  const active = activeRuns().get(analysis.id);
  const stuck = elapsed > limit + STUCK_RUN_GRACE_MS || (elapsed > limit && !active);
  if (!stuck) return analysis;
  if (active) active.cancelled = true;
  const step = analysis.status === 'QUEUED' ? null : analysis.status;
  await storeFailure(analysis.id, errors.analysisTimeout(config.analysisTimeoutMs), step);
  return (await prisma.analysis.findUnique({ where: { id: analysis.id } })) ?? analysis;
}

export async function latestAnalysis(sessionId: string, now: Date = new Date()): Promise<Analysis | null> {
  const analysis = await prisma.analysis.findFirst({ where: { sessionId }, orderBy: { createdAt: 'desc' } });
  return analysis ? refreshTimedOut(analysis, now) : null;
}

export function toSummaryDTO(analysis: Analysis): AnalysisSummaryDTO {
  const error =
    analysis.status === 'FAILED' && analysis.errorCode
      ? { code: analysis.errorCode, message: analysis.errorMessage ?? '', action: analysis.errorAction ?? '' }
      : null;
  return {
    id: analysis.id,
    status: analysis.status as AnalysisStatus,
    stale: analysis.stale,
    startedAt: analysis.startedAt.toISOString(),
    completedAt: analysis.completedAt ? analysis.completedAt.toISOString() : null,
    error,
  };
}
