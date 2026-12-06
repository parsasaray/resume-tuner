/**
 * The fact guard for matches and extraction. Provider output is untrusted:
 * only ids and text that really exist in the student's documents survive.
 */
import type { ParsedCourse, ParsedJob, ParsedResumeEntry, RawMatch } from '../ai/provider';
import { parseResume } from '../parsing/resumeParser';
import { normalizeGrade, parseCourseLine, parseTranscript } from '../parsing/transcriptParser';
import { firstSentence, normalizeCourseCode, normalizeText } from '../text/normalize';
import { SECTION_LABELS, type MatchStatus, type ResumeSectionKey } from '../types';
import {
  courseLabel,
  isEligibleCourse,
  type AnalysisCourse,
  type AnalysisResumeEntry,
  type GuardedMatch,
  type MatchContext,
} from './types';
import { guardWording } from './wordingGuard';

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

/** Neutral words a reason may use to connect the requirement to its evidence. */
const REASON_WORDS = 'you your resume lists listed list mentions mentioned shows show covers covered transcript course under section entry';

/** Things that look like course codes ("CMPE 146", "MATH30"). */
const CODE_LIKE = /\b([A-Za-z]{2,6})\s?(\d{1,4}[A-Za-z]{0,2})\b/g;

/**
 * A provider reason survives only when it passes guardWording against the requirement and the kept
 * evidence (no invented tools, numbers or claims) and names no course other than the kept ones.
 */
function reasonIsSupported(reason: string, requirementText: string, entries: AnalysisResumeEntry[], courses: AnalysisCourse[]): boolean {
  const keptCodes = new Set(courses.map((c) => normalizeCourseCode(c.code)));
  for (const m of reason.matchAll(CODE_LIKE)) {
    if (!keptCodes.has(normalizeCourseCode(`${m[1]}${m[2]}`))) return false;
  }
  const texts = [
    requirementText,
    REASON_WORDS,
    ...entries.flatMap((e) => [e.text, SECTION_LABELS[e.section]]),
    ...courses.map((c) => courseLabel(c)),
  ];
  return guardWording(reason, { texts }).ok;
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

    // The provider's own reason is kept only when nothing it cited was dropped, the status stands,
    // and the sentence states nothing beyond the requirement and the kept evidence.
    const nothingDropped = entries.length === proposedEntryIds.length && courses.length === proposedCourseIds.length;
    const providerReason = proposal ? firstSentence(proposal.reason) : '';
    if (
      proposal &&
      providerReason &&
      nothingDropped &&
      impliedStatus(proposal) === match.status &&
      reasonIsSupported(providerReason, requirement.text, entries, courses)
    ) {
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

/** Words only (keeps + # and inner dots for "C++", "C#", "node.js"); a sentence-ending dot is dropped. */
function phraseForm(text: string): string {
  return flat(text)
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .replace(/\.+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Padded phrase form (whole-phrase checks, so "Java" does not occur in "JavaScript"), built once per document so each check is a single substring search. */
function paddedPhrase(text: string): string {
  return ` ${phraseForm(text)} `;
}

/** Whole-phrase occurrence of `needle` in a haystack already turned into paddedPhrase form. */
function inPadded(padded: string, needle: string): boolean {
  const n = phraseForm(needle);
  return n.length > 0 && padded.includes(` ${n} `);
}

/**
 * Keeps only extracted items whose text really occurs in the source text (as a whole phrase).
 * Text that occurs only in the header block (before the first section heading) is always HEADER,
 * whatever section the provider gave it, so a name or contact line never becomes evidence.
 * The source, body and header texts are normalised once, so a long document stays fast.
 */
export function guardExtractedResume(entries: ParsedResumeEntry[], sourceText: string): ParsedResumeEntry[] {
  const source = paddedPhrase(sourceText);
  const parsed = parseResume(sourceText);
  const headers = parsed.filter((e) => e.section === 'HEADER').map((e) => paddedPhrase(e.text));
  const body = paddedPhrase(
    parsed
      .filter((e) => e.section !== 'HEADER')
      .map((e) => e.text)
      .join('\n'),
  );
  return entries
    .filter((entry) => inPadded(source, entry.text))
    .map((entry) => {
      if (entry.section === 'HEADER') return entry;
      const inHeader = headers.some((h) => inPadded(h, entry.text));
      return inHeader && !inPadded(body, entry.text) ? { ...entry, section: 'HEADER' as const } : entry;
    });
}

interface SourceRow {
  row: ParsedCourse;
  /** The line in paddedPhrase form, for the title check. */
  line: string;
}

function rowKey(course: ParsedCourse): string {
  return `${normalizeCourseCode(course.code)}|${course.title}|${course.grade ?? ''}`;
}

/**
 * Every course row of the transcript, keyed by normalised code, in line order. Each line is parsed once.
 * A row with no term of its own takes the term parseTranscript gives it, so a term printed once as a
 * heading (and the parser's other term rules) applies to the rows under it (FR-6).
 */
function indexRows(sourceText: string): Map<string, SourceRow[]> {
  const parserTerms = new Map<string, (string | null)[]>();
  for (const course of parseTranscript(sourceText)) {
    const list = parserTerms.get(rowKey(course)) ?? [];
    list.push(course.term);
    parserTerms.set(rowKey(course), list);
  }
  const index = new Map<string, SourceRow[]>();
  for (const line of sourceText.split(/\r?\n/)) {
    const parsed = parseCourseLine(line);
    if (!parsed) continue;
    const term = parserTerms.get(rowKey(parsed))?.shift() ?? null;
    const row = parsed.term === null && term ? { ...parsed, term } : parsed;
    const code = normalizeCourseCode(row.code);
    const list = index.get(code) ?? [];
    list.push({ row, line: paddedPhrase(line) });
    index.set(code, list);
  }
  return index;
}

/** The source row for a proposed course: same code, title on the same line, same grade. Values come from the row. */
function courseFromRow(course: ParsedCourse, index: Map<string, SourceRow[]>): ParsedCourse | null {
  const proposedGrade = normalizeGrade(course.grade);
  for (const { row, line } of index.get(normalizeCourseCode(course.code)) ?? []) {
    if (course.title.trim() !== '' && !inPadded(line, course.title)) continue;
    if (row.grade !== proposedGrade) continue;
    return row;
  }
  return null;
}

/**
 * Checks each proposed course against its own transcript row (FR-6, FR-7): the code and title must be on
 * the same line and the proposed grade must be that line's grade, so an F/W/WU/NC row can never come back
 * as Completed or In Progress. Code, title, units, term and grade are taken from the row (a heading term
 * applies to the rows under it). If any proposed course fails, the provider's list is not trusted and the
 * rule-based parse is returned instead.
 */
export function guardExtractedCourses(courses: ParsedCourse[], sourceText: string): ParsedCourse[] {
  const index = indexRows(sourceText);
  const rows: ParsedCourse[] = [];
  for (const course of courses) {
    const row = courseFromRow(course, index);
    if (!row) return parseTranscript(sourceText);
    rows.push(row);
  }
  return rows;
}

/** Drops requirements, title and company that do not occur in the posting. */
export function guardExtractedJob(job: ParsedJob, sourceText: string): ParsedJob {
  const source = paddedPhrase(sourceText);
  return {
    title: job.title && inPadded(source, job.title) ? job.title : null,
    company: job.company && inPadded(source, job.company) ? job.company : null,
    requirements: job.requirements.filter((r) => inPadded(source, r.text)),
  };
}
