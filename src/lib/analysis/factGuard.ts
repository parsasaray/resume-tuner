/**
 * The fact guard for matches and extraction. Provider output is untrusted:
 * only ids and text that really exist in the student's documents survive.
 */
import type { ParsedCourse, ParsedJob, ParsedResumeEntry, RawMatch } from '../ai/provider';
import { containsCourseCode, firstSentence, normalizeText } from '../text/normalize';
import { SECTION_LABELS, type MatchStatus, type ResumeSectionKey } from '../types';
import {
  courseLabel,
  isEligibleCourse,
  type AnalysisCourse,
  type AnalysisResumeEntry,
  type GuardedMatch,
  type MatchContext,
} from './types';

export { courseLabel };
export type { GuardedMatch, MatchContext };

/** Which resume section makes the best evidence; Skills first (ARCHITECTURE guard rules). */
const SECTION_PREFERENCE: ResumeSectionKey[] = ['SKILLS', 'PROJECTS', 'EXPERIENCE', 'EDUCATION', 'OTHER'];

const NOT_FOUND_REASON = 'No resume entry or credited course shows this requirement.';
const MAX_QUOTED = 100;

function quote(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_QUOTED ? `${flat.slice(0, MAX_QUOTED - 3).trimEnd()}...` : flat;
}

function onResumeReason(entry: AnalysisResumeEntry): string {
  return `Your resume lists "${quote(entry.text)}" under ${SECTION_LABELS[entry.section]}.`;
}

function transcriptOnlyReason(course: AnalysisCourse): string {
  return `${courseLabel(course)} on your transcript covers this, but your resume does not mention it.`;
}

/** Best entry: preferred section first, then the shortest (most specific) text, then input order. */
function bestEntry(entries: AnalysisResumeEntry[]): AnalysisResumeEntry {
  return [...entries].sort((a, b) => {
    const bySection = SECTION_PREFERENCE.indexOf(a.section) - SECTION_PREFERENCE.indexOf(b.section);
    return bySection !== 0 ? bySection : a.text.length - b.text.length;
  })[0];
}

/** Best course: Completed before In Progress, then transcript order. */
function bestCourse(courses: AnalysisCourse[]): AnalysisCourse {
  return courses.find((c) => c.status === 'COMPLETED') ?? courses[0];
}

function impliedStatus(raw: RawMatch): MatchStatus {
  if (raw.resumeEntryIds.length > 0) return 'ON_RESUME';
  if (raw.courseIds.length > 0) return 'TRANSCRIPT_ONLY';
  return 'NOT_FOUND';
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

/** Exactly one GuardedMatch per requirement, in requirement order. */
export function guardMatches(raw: RawMatch[], ctx: MatchContext): GuardedMatch[] {
  // HEADER entries are never evidence; Not Credited courses never support anything (FR-7).
  const entriesById = new Map(ctx.resumeEntries.filter((e) => e.section !== 'HEADER').map((e) => [e.id, e]));
  const coursesById = new Map(ctx.courses.filter(isEligibleCourse).map((c) => [c.id, c]));
  const rawByRequirement = new Map<string, RawMatch>();
  for (const item of raw) {
    if (!rawByRequirement.has(item.requirementId)) rawByRequirement.set(item.requirementId, item);
  }

  return ctx.requirements.map((requirement) => {
    const proposal = rawByRequirement.get(requirement.id) ?? null;
    const proposedEntryIds = unique(proposal?.resumeEntryIds ?? []);
    const proposedCourseIds = unique(proposal?.courseIds ?? []);
    const entries = proposedEntryIds.flatMap((id) => entriesById.get(id) ?? []);
    // Keep transcript order for supporting courses so results are stable.
    const courses = ctx.courses.filter((c) => coursesById.has(c.id) && proposedCourseIds.includes(c.id));

    const base = {
      requirementId: requirement.id,
      requirementText: requirement.text,
      priority: requirement.priority,
      supportingCourseIds: courses.map((c) => c.id),
    };

    let match: GuardedMatch;
    if (entries.length > 0) {
      const entry = bestEntry(entries);
      match = { ...base, status: 'ON_RESUME', reason: onResumeReason(entry), evidenceType: 'RESUME_ENTRY', resumeEntryId: entry.id, courseId: null, evidenceText: entry.text };
    } else if (courses.length > 0) {
      const course = bestCourse(courses);
      match = { ...base, status: 'TRANSCRIPT_ONLY', reason: transcriptOnlyReason(course), evidenceType: 'COURSE', resumeEntryId: null, courseId: course.id, evidenceText: courseLabel(course) };
    } else {
      return { ...base, status: 'NOT_FOUND', reason: NOT_FOUND_REASON, evidenceType: null, resumeEntryId: null, courseId: null, evidenceText: null };
    }

    // The provider's own reason is kept only when nothing it cited was dropped and the status stands.
    const nothingDropped = entries.length === proposedEntryIds.length && courses.length === proposedCourseIds.length;
    const providerReason = proposal ? firstSentence(proposal.reason) : '';
    if (proposal && providerReason && nothingDropped && impliedStatus(proposal) === match.status) {
      match.reason = providerReason;
    }
    return match;
  });
}

/* ---------- extraction guards ---------- */

/** Lowercase, single-spaced, for "does this text occur in the source" checks. */
function flat(text: string): string {
  return normalizeText(text);
}

function occursIn(source: string, text: string): boolean {
  const needle = flat(text);
  return needle.length > 0 && source.includes(needle);
}

/** Keeps only extracted items whose text really occurs in the source text. */
export function guardExtractedResume(entries: ParsedResumeEntry[], sourceText: string): ParsedResumeEntry[] {
  const source = flat(sourceText);
  return entries.filter((entry) => occursIn(source, entry.text));
}

/** A course survives only when its code occurs in the source (and its title too, when it has one). */
export function guardExtractedCourses(courses: ParsedCourse[], sourceText: string): ParsedCourse[] {
  const source = flat(sourceText);
  return courses.filter(
    (course) => containsCourseCode(sourceText, course.code) && (course.title.trim() === '' || occursIn(source, course.title)),
  );
}

/** Drops requirements, title and company that do not occur in the posting. */
export function guardExtractedJob(job: ParsedJob, sourceText: string): ParsedJob {
  const source = flat(sourceText);
  return {
    title: job.title && occursIn(source, job.title) ? job.title : null,
    company: job.company && occursIn(source, job.company) ? job.company : null,
    requirements: job.requirements.filter((r) => occursIn(source, r.text)),
  };
}
