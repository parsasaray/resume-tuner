/**
 * QualificationMatcher.identifyGaps: finds the courses and skills that the
 * transcript supports but the resume does not show (FR-20, FR-21).
 */
import { containsCourseCode, containsPhrase, normalizeText } from '../text/normalize';
import type { CourseStatus, MissingType, ResumeSectionKey } from '../types';
import { courseLabel, isEligibleCourse } from './types';
import type { GuardedMatch, MissingItemDraft } from './types';

export type { MissingItemDraft } from './types';

type CourseRow = { id: string; code: string; title: string; status: CourseStatus };
type ResumeRow = { section: ResumeSectionKey; text: string };

/** FR-21: a title with Lab, Laboratory, Project or Capstone is a Lab or Project Course. */
export function isLabOrProjectCourse(title: string): boolean {
  return /\b(lab|labs|laboratory|laboratories|project|projects|capstone)\b/i.test(title);
}

export function missingKey(type: MissingType, name: string): string {
  return `${type}:${normalizeText(name)}`;
}

/** The header (name, contact line) is never evidence, so it is not searched either. */
function contentEntries(entries: ResumeRow[]): ResumeRow[] {
  return entries.filter((e) => e.section !== 'HEADER');
}

/** FR-20 decision: a course is on the resume when its code OR its title appears anywhere. */
function courseOnResume(course: CourseRow, entries: ResumeRow[]): boolean {
  return entries.some((e) => containsCourseCode(e.text, course.code) || containsPhrase(e.text, course.title));
}

interface CourseSupport {
  course: CourseRow;
  matches: GuardedMatch[];
}

/** Every eligible course that supports at least one requirement, in first-seen order. */
function collectSupport(matches: GuardedMatch[], courses: CourseRow[]): CourseSupport[] {
  const byId = new Map(courses.map((c) => [c.id, c]));
  const support = new Map<string, CourseSupport>();
  for (const match of matches) {
    if (match.status === 'NOT_FOUND') continue;
    for (const courseId of match.supportingCourseIds) {
      const course = byId.get(courseId);
      if (!course || !isEligibleCourse(course)) continue; // FR-7
      const entry = support.get(courseId) ?? { course, matches: [] };
      if (!entry.matches.includes(match)) entry.matches.push(match);
      support.set(courseId, entry);
    }
  }
  return [...support.values()];
}

function courseItem(support: CourseSupport): MissingItemDraft {
  const { course, matches } = support;
  const type: MissingType = isLabOrProjectCourse(course.title) ? 'LAB_OR_PROJECT_COURSE' : 'COURSE';
  const label = courseLabel(course);
  return {
    key: missingKey(type, label),
    type,
    name: label,
    courseId: course.id,
    courseLabel: label,
    requirementIds: matches.map((m) => m.requirementId),
    requirementTexts: matches.map((m) => m.requirementText),
    coversRequired: matches.some((m) => m.priority === 'REQUIRED'),
  };
}

/** The course behind a Transcript Only match: its evidence course, else the first eligible supporter. */
function skillCourse(match: GuardedMatch, byId: Map<string, CourseRow>): CourseRow | null {
  const ids = [match.courseId, ...match.supportingCourseIds].filter((id): id is string => Boolean(id));
  for (const id of ids) {
    const course = byId.get(id);
    if (course && isEligibleCourse(course)) return course;
  }
  return null;
}

function skillItem(match: GuardedMatch, course: CourseRow): MissingItemDraft {
  return {
    key: missingKey('SKILL', match.requirementText),
    type: 'SKILL',
    name: match.requirementText, // the posting's own wording (FR-25)
    courseId: course.id,
    courseLabel: courseLabel(course),
    requirementIds: [match.requirementId],
    requirementTexts: [match.requirementText],
    coversRequired: match.priority === 'REQUIRED',
  };
}

export function identifyMissingItems(input: {
  matches: GuardedMatch[];
  courses: CourseRow[];
  resumeEntries: ResumeRow[];
}): MissingItemDraft[] {
  const entries = contentEntries(input.resumeEntries);
  const byId = new Map(input.courses.map((c) => [c.id, c]));
  const items: MissingItemDraft[] = [];
  const seen = new Set<string>();
  const add = (item: MissingItemDraft) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    items.push(item);
  };

  for (const support of collectSupport(input.matches, input.courses)) {
    if (!courseOnResume(support.course, entries)) add(courseItem(support));
  }
  // FR-20: a skill is missing when its requirement is Transcript Only.
  for (const match of input.matches) {
    if (match.status !== 'TRANSCRIPT_ONLY') continue;
    const course = skillCourse(match, byId);
    if (course) add(skillItem(match, course));
  }
  return items;
}
