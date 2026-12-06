/**
 * Review actions: recommendation and project idea status changes (FR-31 to
 * FR-34) and regenerating project ideas (FR-30). All of them need a
 * completed, current analysis.
 */
import type { z } from 'zod';
import { prisma } from '../db';
import { errors } from '../errors';
import { AiOutputError } from '../ai';
import { generateProjectIdeas, MAX_PROJECT_IDEAS, MIN_PROJECT_IDEAS } from '../analysis/projects';
import type { GuardedMatch } from '../analysis/types';
import {
  MAX_WORDING_CHARS,
  type CourseStatus,
  type MatchStatus,
  type Priority,
  type ProjectIdeaDTO,
  type RecommendationDTO,
  type ResumeSectionKey,
  type projectPatchSchema,
  type recommendationPatchSchema,
} from '../types';
import { projectRows } from './analysis';
import { parseList, toProjectDTO, toRecommendationDTO } from './dto';
import { withSessionLock } from './locks';
import { getServerAiProvider } from './provider';
import { requireCurrentAnalysis } from './stale';

type RecommendationPatch = z.output<typeof recommendationPatchSchema>;
type ProjectPatch = z.output<typeof projectPatchSchema>;

/** 1 to 300 characters after trimming (FR-33, FR-34). */
function checkedText(value: string | undefined, what: string): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (!text) throw errors.textBlank(what);
  if (text.length > MAX_WORDING_CHARS) throw errors.textTooLong(what, text.length);
  return text;
}

/* ---------- recommendations ---------- */

export async function updateRecommendation(sessionId: string, id: string, patch: RecommendationPatch): Promise<RecommendationDTO> {
  // Under the session lock, so the stale check and the write cannot interleave with a regeneration.
  return withSessionLock(sessionId, () => applyRecommendationPatch(sessionId, id, patch));
}

async function applyRecommendationPatch(sessionId: string, id: string, patch: RecommendationPatch): Promise<RecommendationDTO> {
  const analysis = await requireCurrentAnalysis(sessionId);
  const rec = await prisma.recommendation.findFirst({ where: { id, analysisId: analysis.id } });
  if (!rec) throw errors.notFound('recommendation');

  const wording = checkedText(patch.wording, 'recommendation wording');
  const data: { wording?: string; status?: string; affirmedAt?: Date | null } = {};
  if (wording !== undefined) data.wording = wording;
  if (patch.status === 'ACCEPTED') {
    // FR-32: accepting needs "This accurately represents my experience" in the same request.
    if (patch.affirmed !== true) throw errors.affirmationRequired();
    data.status = 'ACCEPTED';
    data.affirmedAt = new Date();
  } else if (patch.status) {
    data.status = patch.status;
    data.affirmedAt = null;
  }

  const updated = await prisma.recommendation.update({ where: { id }, data, include: { missingItem: true } });
  return toRecommendationDTO(updated);
}

/* ---------- project ideas ---------- */

function completionData(patch: ProjectPatch): { status: string; completedDescription: string; confirmedAt: Date } {
  // FR-34: the checkbox first, then a description of 1 to 300 characters.
  if (patch.confirmed !== true) throw errors.completionConfirmationRequired();
  if (patch.description === undefined || !patch.description.trim()) throw errors.descriptionRequired();
  const description = checkedText(patch.description, 'project description') as string;
  return { status: 'COMPLETED', completedDescription: description, confirmedAt: new Date() };
}

export async function updateProject(sessionId: string, id: string, patch: ProjectPatch): Promise<ProjectIdeaDTO> {
  // Under the session lock, so a status change cannot land while a regeneration is replacing Pending ideas (FR-30).
  return withSessionLock(sessionId, () => applyProjectPatch(sessionId, id, patch));
}

async function applyProjectPatch(sessionId: string, id: string, patch: ProjectPatch): Promise<ProjectIdeaDTO> {
  const analysis = await requireCurrentAnalysis(sessionId);
  const idea = await prisma.projectIdea.findFirst({ where: { id, analysisId: analysis.id } });
  if (!idea) throw errors.notFound('project idea');

  let data: { status?: string; completedDescription?: string | null; confirmedAt?: Date | null } = {};
  if (patch.status === 'COMPLETED') {
    data = completionData(patch);
  } else if (patch.status) {
    // Leaving Completed clears the confirmation.
    data = { status: patch.status, completedDescription: null, confirmedAt: null };
  } else if (patch.description !== undefined && idea.status === 'COMPLETED') {
    data = { completedDescription: checkedText(patch.description, 'project description') };
  }

  const updated = await prisma.projectIdea.update({ where: { id }, data });
  return toProjectDTO(updated);
}

/* ---------- regeneration ---------- */

/**
 * FR-30: how many new ideas to ask for. As many as were Pending, and at least
 * enough for three active (non-rejected) ideas, never more than five active.
 */
export function regenerationCount(pending: number, keptActive: number): number {
  const wanted = Math.max(pending, MIN_PROJECT_IDEAS - keptActive);
  return Math.max(0, Math.min(wanted, MAX_PROJECT_IDEAS - keptActive));
}

async function regenerationContext(sessionId: string, analysisId: string, avoidTitles: string[], rejectedTitles: string[]) {
  const [matchRows, courses, entries] = await Promise.all([
    prisma.matchResult.findMany({ where: { analysisId }, orderBy: { position: 'asc' } }),
    prisma.course.findMany({ where: { sessionId }, orderBy: { position: 'asc' } }),
    prisma.resumeEntry.findMany({ where: { sessionId }, orderBy: { position: 'asc' } }),
  ]);
  // A current (non-stale) analysis means these rows still match what was analysed.
  const matches: GuardedMatch[] = matchRows
    .filter((m) => m.requirementId)
    .map((m) => ({
      requirementId: m.requirementId as string,
      requirementText: m.requirementText,
      priority: m.priority as Priority,
      status: m.status as MatchStatus,
      reason: m.reason,
      evidenceType: m.evidenceType as GuardedMatch['evidenceType'],
      resumeEntryId: m.resumeEntryId,
      courseId: m.courseId,
      evidenceText: m.evidenceText,
      supportingCourseIds: parseList(m.supportingCourseIds),
    }));
  return {
    matches,
    courses: courses.map((c) => ({ id: c.id, code: c.code, title: c.title, status: c.status as CourseStatus })),
    resumeEntries: entries.map((e) => ({ section: e.section as ResumeSectionKey, text: e.text })),
    avoidTitles,
    rejectedTitles,
  };
}

export async function regenerateProjects(sessionId: string): Promise<{ projectIdeas: ProjectIdeaDTO[]; projectNote: string | null }> {
  return withSessionLock(sessionId, async () => {
    const analysis = await requireCurrentAnalysis(sessionId);
    const ideas = await prisma.projectIdea.findMany({ where: { analysisId: analysis.id }, orderBy: { position: 'asc' } });
    const pending = ideas.filter((i) => i.status === 'PENDING');
    const keptActive = ideas.filter((i) => i.status === 'PLANNED' || i.status === 'COMPLETED').length;
    const count = regenerationCount(pending.length, keptActive);

    // Every title ever suggested in this analysis, so rejected and replaced ideas never return.
    const avoidTitles = [...new Set([...parseList(analysis.suggestedTitles), ...ideas.map((i) => i.title)])];
    let result: Awaited<ReturnType<typeof generateProjectIdeas>>;
    try {
      // Rejected ideas get a stricter check than other past titles, so a near-copy cannot come back (FR-30).
      const rejectedTitles = ideas.filter((i) => i.status === 'REJECTED').map((i) => i.title);
      const ctx = await regenerationContext(sessionId, analysis.id, avoidTitles, rejectedTitles);
      result = await generateProjectIdeas(getServerAiProvider(), ctx, count);
    } catch (error) {
      throw error instanceof AiOutputError ? errors.aiInvalidOutput() : errors.analysisFailed();
    }

    let note = result.note;
    await prisma.$transaction(async (tx) => {
      // Re-read inside the transaction: never go past five active ideas, even if a status changed meanwhile.
      const now = await tx.projectIdea.findMany({ where: { analysisId: analysis.id } });
      const keptNow = now.filter((i) => i.status === 'PLANNED' || i.status === 'COMPLETED').length;
      const inserted = result.ideas.slice(0, Math.max(0, MAX_PROJECT_IDEAS - keptNow));
      if (inserted.length < result.ideas.length) note = null;
      // With no new idea to offer, keep the Pending ones instead of leaving the student with nothing.
      if (inserted.length > 0) {
        await tx.projectIdea.deleteMany({ where: { analysisId: analysis.id, status: 'PENDING' } });
        const batch = Math.max(1, ...now.map((i) => i.batch)) + 1;
        const firstPosition = Math.max(-1, ...now.map((i) => i.position)) + 1;
        await tx.projectIdea.createMany({ data: projectRows(analysis.id, inserted, batch, firstPosition) });
      }
      await tx.analysis.update({
        where: { id: analysis.id },
        data: {
          projectNote: note,
          suggestedTitles: JSON.stringify([...avoidTitles, ...inserted.map((i) => i.title)]),
        },
      });
    });

    const current = await prisma.projectIdea.findMany({ where: { analysisId: analysis.id }, orderBy: { position: 'asc' } });
    return { projectIdeas: current.map(toProjectDTO), projectNote: note };
  });
}
