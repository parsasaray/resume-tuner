/**
 * AnalysisController (SPEC section D): validateInputs, then compare
 * qualifications, identify gaps, generate and rank recommendations, and
 * suggest project ideas.
 *
 * One analysis per session: starting a run replaces the previous one. The run
 * happens in the background (the request returns 202 at once), moves through
 * the ANALYSIS_STEPS statuses, is bounded by the FR-19 time limit and writes
 * its results in one transaction at the end, so a failed run stores nothing.
 */
import type { Analysis, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { config } from '../config';
import { AppError, errors } from '../errors';
import { AiOutputError, type AiProvider } from '../ai';
import { matchRequirements } from '../analysis/matcher';
import { identifyMissingItems } from '../analysis/missing';
import { generateProjectIdeas, MAX_PROJECT_IDEAS } from '../analysis/projects';
import { generateRecommendations } from '../analysis/recommendations';
import type { GuardedMatch, MissingItemDraft, ProjectIdeaDraft, RecommendationDraft } from '../analysis/types';
import {
  ANALYSIS_STEPS,
  MATCH_STATUSES,
  PROJECT_STATUSES,
  REC_STATUSES,
  type AnalysisDTO,
  type AnalysisStatus,
  type AnalysisStepDTO,
  type CourseStatus,
  type Priority,
  type ResumeSectionKey,
  type ReviewCountsDTO,
  type StatusCounts,
  type SummaryCountsDTO,
} from '../types';
import { activeRuns, isRunningStatus, latestAnalysis, refreshTimedOut, storeFailure, toSummaryDTO, type ActiveRun } from './analysisState';
import { toMatchDTO, toMissingItemDTO, toProjectDTO, toRecommendationDTO } from './dto';
import { withSessionLock } from './locks';
import { getServerAiProvider } from './provider';
import { getAnalysisTimeoutMs } from './testControl';
import { getReadiness } from './workspace';

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

/** AnalysisController.validateInputs: FR-14 readiness, or 409 ANALYSIS_NOT_READY. */
export async function validateInputs(sessionId: string): Promise<void> {
  const readiness = await getReadiness(sessionId);
  if (!readiness.canRun) throw errors.analysisNotReady(readiness.message);
}

interface AnalysisInputs {
  requirements: { id: string; text: string; priority: Priority }[];
  resumeEntries: { id: string; section: ResumeSectionKey; text: string }[];
  courses: { id: string; code: string; title: string; status: CourseStatus }[];
}

async function loadInputs(sessionId: string): Promise<AnalysisInputs> {
  const [requirements, resumeEntries, courses] = await Promise.all([
    prisma.requirement.findMany({ where: { sessionId }, orderBy: { position: 'asc' } }),
    prisma.resumeEntry.findMany({ where: { sessionId }, orderBy: { position: 'asc' } }),
    prisma.course.findMany({ where: { sessionId }, orderBy: { position: 'asc' } }),
  ]);
  return {
    requirements: requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority as Priority })),
    resumeEntries: resumeEntries.map((e) => ({ id: e.id, section: e.section as ResumeSectionKey, text: e.text })),
    courses: courses.map((c) => ({ id: c.id, code: c.code, title: c.title, status: c.status as CourseStatus })),
  };
}

/* ------------------------------------------------------------------ */
/* Running                                                             */
/* ------------------------------------------------------------------ */

class AnalysisTimeoutError extends Error {
  constructor() {
    super('The analysis took longer than the time limit.');
    this.name = 'AnalysisTimeoutError';
  }
}

/** Thrown inside a run that was cancelled (timed out, replaced or deleted); never stored. */
class RunCancelledError extends Error {
  constructor() {
    super('The analysis run was cancelled.');
    this.name = 'RunCancelledError';
  }
}

/** Plain-language error stored for a failed run (FR-19, FR-43). */
export function toAnalysisError(error: unknown): AppError {
  if (error instanceof AnalysisTimeoutError) return errors.analysisTimeout(config.analysisTimeoutMs);
  if (error instanceof AiOutputError || (error instanceof Error && error.name === 'AiOutputError')) {
    return errors.aiInvalidOutput();
  }
  return errors.analysisFailed();
}

interface RunResults {
  matches: GuardedMatch[];
  items: MissingItemDraft[];
  recommendations: RecommendationDraft[];
  ideas: ProjectIdeaDraft[];
  projectNote: string | null;
}

interface RunContext {
  analysisId: string;
  run: ActiveRun;
  /** The step in progress, stored with a failure. */
  step: AnalysisStatus | null;
}

async function setStep(ctx: RunContext, step: AnalysisStatus): Promise<void> {
  if (ctx.run.cancelled) throw new RunCancelledError();
  ctx.step = step;
  const updated = await prisma.analysis.updateMany({ where: { id: ctx.analysisId, status: { not: 'FAILED' } }, data: { status: step } });
  // The row is gone (replaced, or Delete My Data) or already failed: stop quietly.
  if (updated.count === 0) throw new RunCancelledError();
}

async function computeResults(ctx: RunContext, provider: AiProvider, inputs: AnalysisInputs): Promise<RunResults> {
  await setStep(ctx, 'COMPARING');
  const matches = await matchRequirements(provider, inputs); // FR-15, FR-16

  await setStep(ctx, 'IDENTIFYING_GAPS');
  const items = identifyMissingItems({ matches, courses: inputs.courses, resumeEntries: inputs.resumeEntries }); // FR-20

  await setStep(ctx, 'GENERATING_RECOMMENDATIONS');
  const recommendations = await generateRecommendations(provider, {
    items,
    courses: inputs.courses,
    resumeEntries: inputs.resumeEntries,
  }); // FR-24 to FR-27

  await setStep(ctx, 'GENERATING_PROJECTS');
  const { ideas, note } = await generateProjectIdeas(
    provider,
    { matches, courses: inputs.courses, resumeEntries: inputs.resumeEntries, avoidTitles: [] },
    MAX_PROJECT_IDEAS,
  ); // FR-28, FR-29
  return { matches, items, recommendations, ideas, projectNote: note };
}

/** ProjectIdea rows for a batch of drafts (also used by regeneration). */
export function projectRows(analysisId: string, ideas: ProjectIdeaDraft[], batch: number, firstPosition: number) {
  return ideas.map((idea, index) => ({
    analysisId,
    title: idea.title,
    description: idea.description,
    courseIds: JSON.stringify(idea.courseIds),
    courseLabels: JSON.stringify(idea.courseLabels),
    requirementIds: JSON.stringify(idea.requirementIds),
    requirementTexts: JSON.stringify(idea.requirementTexts),
    effort: idea.effort,
    status: 'PENDING',
    batch,
    position: firstPosition + index,
  }));
}

async function writeResults(tx: Prisma.TransactionClient, analysisId: string, results: RunResults, live: LiveIds): Promise<void> {
  await tx.matchResult.createMany({
    data: results.matches.map((m, position) => ({
      analysisId,
      requirementId: liveOrNull(m.requirementId, live.requirements),
      requirementText: m.requirementText,
      priority: m.priority,
      status: m.status,
      reason: m.reason,
      evidenceType: m.evidenceType,
      resumeEntryId: liveOrNull(m.resumeEntryId, live.entries),
      courseId: liveOrNull(m.courseId, live.courses),
      evidenceText: m.evidenceText,
      supportingCourseIds: JSON.stringify(m.supportingCourseIds.filter((id) => live.courses.has(id))),
      position,
    })),
  });

  const itemIds = new Map<string, string>();
  for (const [position, item] of results.items.entries()) {
    const row = await tx.missingItem.create({
      data: {
        analysisId,
        type: item.type,
        name: item.name,
        courseId: liveOrNull(item.courseId, live.courses),
        courseLabel: item.courseLabel,
        requirementIds: JSON.stringify(item.requirementIds),
        requirementTexts: JSON.stringify(item.requirementTexts),
        coversRequired: item.coversRequired,
        position,
      },
    });
    itemIds.set(item.key, row.id);
  }

  // FR-24 / FR-26: exactly one recommendation per missing item, never one without an item.
  await tx.recommendation.createMany({
    data: results.recommendations.flatMap((rec) => {
      const missingItemId = itemIds.get(rec.missingKey);
      if (!missingItemId) return [];
      return [
        {
          analysisId,
          missingItemId,
          section: rec.section,
          suggestedWording: rec.suggestedWording,
          wording: rec.suggestedWording,
          evidence: JSON.stringify(rec.evidence),
          coversRequired: rec.coversRequired,
          coverageCount: rec.coverageCount,
          relevanceScore: rec.relevanceScore,
          rank: rec.rank,
          wordingSource: rec.wordingSource,
        },
      ];
    }),
  });

  const ideas = results.ideas.map((idea) => ({
    ...idea,
    courseIds: idea.courseIds.filter((id) => live.courses.has(id)),
    requirementIds: idea.requirementIds.filter((id) => live.requirements.has(id)),
  }));
  await tx.projectIdea.createMany({ data: projectRows(analysisId, ideas, 1, 0) });
}

/** Ids of the session's rows that still exist when the results are written. */
interface LiveIds {
  requirements: Set<string>;
  entries: Set<string>;
  courses: Set<string>;
}

/**
 * FR-41: the student may delete or replace a course, entry or requirement while the
 * run is going. Links to rows that no longer exist are dropped (the text snapshots
 * stay), so the run still completes and shows as Out of Date instead of failing on
 * a foreign key.
 */
async function readLiveIds(tx: Prisma.TransactionClient, sessionId: string): Promise<LiveIds> {
  const [requirements, entries, courses] = await Promise.all([
    tx.requirement.findMany({ where: { sessionId }, select: { id: true } }),
    tx.resumeEntry.findMany({ where: { sessionId }, select: { id: true } }),
    tx.course.findMany({ where: { sessionId }, select: { id: true } }),
  ]);
  return {
    requirements: new Set(requirements.map((r) => r.id)),
    entries: new Set(entries.map((e) => e.id)),
    courses: new Set(courses.map((c) => c.id)),
  };
}

function liveOrNull(id: string | null | undefined, live: Set<string>): string | null {
  return id && live.has(id) ? id : null;
}

/** Writes everything at once, only if the run is still the live, running analysis. */
async function finish(ctx: RunContext, results: RunResults): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const current = await tx.analysis.findUnique({ where: { id: ctx.analysisId }, select: { status: true, sessionId: true } });
    if (ctx.run.cancelled || !current || !isRunningStatus(current.status)) throw new RunCancelledError();
    await writeResults(tx, ctx.analysisId, results, await readLiveIds(tx, current.sessionId));
    await tx.analysis.update({
      where: { id: ctx.analysisId },
      data: {
        status: 'COMPLETED',
        nothingMissing: results.items.length === 0, // FR-23
        projectNote: results.projectNote,
        suggestedTitles: JSON.stringify(results.ideas.map((i) => i.title)),
        completedAt: new Date(),
        // `stale` is left alone: a change made during the run already marked it (FR-41).
      },
    });
  });
}

function timeoutAfter(ms: number, run: ActiveRun): { promise: Promise<never>; clear: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      run.cancelled = true;
      reject(new AnalysisTimeoutError());
    }, ms);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

async function executeRun(analysisId: string, run: ActiveRun): Promise<void> {
  const ctx: RunContext = { analysisId, run, step: null };
  const timeout = timeoutAfter(getAnalysisTimeoutMs(), run);
  try {
    const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
    if (!analysis) return;
    const inputs = await loadInputs(analysis.sessionId);
    const provider = getServerAiProvider();
    const work = computeResults(ctx, provider, inputs).then((results) => finish(ctx, results));
    work.catch(() => undefined); // the timeout may win the race; never leave a rejection unhandled
    await Promise.race([work, timeout.promise]);
  } catch (error) {
    if (error instanceof RunCancelledError) return;
    run.cancelled = true;
    // Log the type only: provider messages can quote document text.
    console.warn('[analysis] run failed:', error instanceof Error ? error.name : typeof error);
    await storeFailure(analysisId, toAnalysisError(error), ctx.step).catch(() => undefined);
  } finally {
    timeout.clear();
  }
}

/**
 * Runs one analysis to completion or failure. Never throws. startAnalysis calls
 * this without awaiting it; tests can await waitForAnalysisRun.
 */
export function runAnalysis(analysisId: string): Promise<void> {
  const existing = activeRuns().get(analysisId);
  if (existing) return existing.promise;
  const run: ActiveRun = { promise: Promise.resolve(), cancelled: false };
  run.promise = executeRun(analysisId, run).finally(() => {
    if (activeRuns().get(analysisId) === run) activeRuns().delete(analysisId);
  });
  activeRuns().set(analysisId, run);
  return run.promise;
}

/** Tests: resolves when the background run (if any) has finished. */
export async function waitForAnalysisRun(analysisId: string): Promise<void> {
  await activeRuns().get(analysisId)?.promise;
}

/** Stops background runs of a session that is being replaced or deleted. */
function cancelRuns(analyses: Pick<Analysis, 'id'>[]): void {
  for (const { id } of analyses) {
    const run = activeRuns().get(id);
    if (run) run.cancelled = true;
  }
}

/**
 * Starts an analysis, or returns the one already running, so a double click
 * or a refresh never starts two (TC-059). Replaces the previous analysis.
 */
export async function startAnalysis(sessionId: string): Promise<AnalysisDTO> {
  const analysis = await withSessionLock(sessionId, async () => {
    const latest = await latestAnalysis(sessionId);
    if (latest && isRunningStatus(latest.status)) return { analysis: latest, started: false };
    await validateInputs(sessionId);
    const previous = await prisma.analysis.findMany({ where: { sessionId }, select: { id: true } });
    cancelRuns(previous);
    const created = await prisma.$transaction(async (tx) => {
      // One analysis per session: results, recommendations, ideas and the updated resume go with it (cascade).
      await tx.analysis.deleteMany({ where: { sessionId } });
      return tx.analysis.create({ data: { sessionId, status: 'QUEUED', provider: getServerAiProvider().name } });
    });
    return { analysis: created, started: true };
  });
  if (analysis.started) void runAnalysis(analysis.analysis.id); // background: not awaited
  return buildAnalysisDTO(analysis.analysis);
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

function emptyCounts(): StatusCounts {
  return Object.fromEntries(MATCH_STATUSES.map((s) => [s, 0])) as StatusCounts;
}

function countBy<K extends string>(keys: readonly K[], values: string[]): Record<K, number> {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const value of values) if (value in counts) counts[value as K] += 1;
  return counts;
}

/** FR-19 progress rows. */
export function buildSteps(analysis: Pick<Analysis, 'status' | 'failedStep'>): AnalysisStepDTO[] {
  const order = ANALYSIS_STEPS.map((s) => s.key);
  const status = analysis.status as AnalysisStatus;
  const current =
    status === 'COMPLETED' ? order.length : status === 'FAILED' ? Math.max(0, order.indexOf(analysis.failedStep as AnalysisStatus)) : order.indexOf(status);
  return ANALYSIS_STEPS.map((step, index) => {
    let state: AnalysisStepDTO['state'] = 'WAITING';
    if (index < current) state = 'DONE';
    else if (index === current) state = status === 'FAILED' ? 'FAILED' : 'IN_PROGRESS';
    return { key: step.key, label: step.label, state };
  });
}

export async function buildAnalysisDTO(analysis: Analysis): Promise<AnalysisDTO> {
  const [matches, missingItems, recommendations, projectIdeas] = await Promise.all([
    prisma.matchResult.findMany({ where: { analysisId: analysis.id }, orderBy: { position: 'asc' } }),
    prisma.missingItem.findMany({ where: { analysisId: analysis.id }, orderBy: { position: 'asc' } }),
    prisma.recommendation.findMany({ where: { analysisId: analysis.id }, include: { missingItem: true }, orderBy: { rank: 'asc' } }),
    prisma.projectIdea.findMany({ where: { analysisId: analysis.id }, orderBy: { position: 'asc' } }),
  ]);

  const summary: SummaryCountsDTO = { required: emptyCounts(), preferred: emptyCounts() };
  for (const m of matches) {
    const bucket = m.priority === 'REQUIRED' ? summary.required : summary.preferred;
    bucket[m.status as keyof StatusCounts] += 1;
  }
  const counts: ReviewCountsDTO = {
    recommendations: countBy(REC_STATUSES, recommendations.map((r) => r.status)),
    projects: countBy(PROJECT_STATUSES, projectIdeas.map((p) => p.status)),
  };
  const completed = analysis.status === 'COMPLETED';
  const matchDTOs = matches.map(toMatchDTO);

  return {
    ...toSummaryDTO(analysis),
    provider: analysis.provider,
    steps: buildSteps(analysis),
    summary,
    matches: matchDTOs,
    missingItems: missingItems.map(toMissingItemDTO),
    gaps: matchDTOs.filter((m) => m.status === 'NOT_FOUND'), // FR-22
    nothingMissing: completed && analysis.nothingMissing,
    recommendations: recommendations.map(toRecommendationDTO),
    projectIdeas: projectIdeas.map(toProjectDTO),
    projectNote: analysis.projectNote,
    counts,
    // FR-36: something approved, and the results are current.
    canCreateResume: completed && !analysis.stale && (counts.recommendations.ACCEPTED > 0 || counts.projects.COMPLETED > 0),
  };
}

/** The session's latest analysis (a stuck run is reported as timed out), or null. */
export async function getAnalysisDTO(sessionId: string, now: Date = new Date()): Promise<AnalysisDTO | null> {
  const analysis = await latestAnalysis(sessionId, now);
  return analysis ? buildAnalysisDTO(analysis) : null;
}

export async function getAnalysisById(sessionId: string, analysisId: string, now: Date = new Date()): Promise<AnalysisDTO> {
  const analysis = await prisma.analysis.findFirst({ where: { id: analysisId, sessionId } });
  if (!analysis) throw errors.analysisNotFound();
  return buildAnalysisDTO(await refreshTimedOut(analysis, now));
}
