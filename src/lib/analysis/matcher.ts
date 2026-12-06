/**
 * QualificationMatcher.compare (FR-15, FR-16): gives every requirement one
 * status, On Resume, Transcript Only or Not Found, backed by evidence the
 * fact guard has checked.
 */
import type { AiProvider, MatchCourseInput, MatchInput } from '../ai/provider';
import { guardMatches } from './factGuard';
import { isEligibleCourse, type GuardedMatch, type MatchContext } from './types';

export type { GuardedMatch, MatchContext };

/** What the provider is allowed to see: no Not Credited courses (FR-7), no HEADER lines. */
export function toMatchInput(ctx: MatchContext): MatchInput {
  return {
    requirements: ctx.requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority })),
    resumeEntries: ctx.resumeEntries
      .filter((e) => e.section !== 'HEADER')
      .map((e) => ({ id: e.id, section: e.section, text: e.text })),
    courses: ctx.courses
      .filter(isEligibleCourse)
      .map((c) => ({ id: c.id, code: c.code, title: c.title, status: c.status as MatchCourseInput['status'] })),
  };
}

/** Filters out Not Credited courses and HEADER entries, asks the provider, applies the guard. */
export async function matchRequirements(provider: AiProvider, ctx: MatchContext): Promise<GuardedMatch[]> {
  if (ctx.requirements.length === 0) return [];
  const raw = await provider.matchRequirements(toMatchInput(ctx));
  return guardMatches(raw, ctx);
}
