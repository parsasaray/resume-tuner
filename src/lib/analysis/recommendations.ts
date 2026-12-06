/**
 * RecommendationEngine: one recommendation per missing item (FR-24 to FR-27).
 * The provider may propose wordings; only wordings that pass the fact guard are kept.
 */
import type { AiProvider, RawWording, WordingInput, WordingItemInput } from '../ai/provider';
import { capitalizeFirst, containsPhrase, squash } from '../text/normalize';
import type { CourseStatus, EvidenceDTO, MissingType, RecSection, ResumeSectionKey } from '../types';
import { MAX_WORDING_CHARS } from '../types';
import { courseLabel, isEligibleCourse } from './types';
import type { MissingItemDraft, RecommendationDraft } from './types';
import { contextNeutralWords, guardWording } from './wordingGuard';

export type { RecommendationDraft } from './types';

type CourseRow = { id: string; code: string; title: string; status: CourseStatus };
type EligibleCourse = CourseRow & { status: Exclude<CourseStatus, 'NOT_CREDITED'> };

/** FR-24 decision: Course -> Relevant Coursework, Skill -> Skills, Lab or Project Course -> Projects. */
export function sectionFor(type: MissingType): RecSection {
  if (type === 'SKILL') return 'SKILLS';
  if (type === 'LAB_OR_PROJECT_COURSE') return 'PROJECTS';
  return 'RELEVANT_COURSEWORK';
}

/** "digital logic", "digital logic and data structures", "a, b and c". */
function joinList(texts: string[]): string {
  if (texts.length <= 1) return texts.join('');
  return `${texts.slice(0, -1).join(', ')} and ${texts[texts.length - 1]}`;
}

/** Drops trailing requirements until the line fits the wording limit (FR-33). */
function fitList(build: (list: string) => string, texts: string[]): string {
  for (let n = texts.length; n >= 1; n -= 1) {
    const line = build(joinList(texts.slice(0, n)));
    if (line.length <= MAX_WORDING_CHARS) return line;
  }
  return build(texts[0] ?? '').slice(0, MAX_WORDING_CHARS).trim();
}

/** Deterministic wording that only restates the course and requirement (always passes guardWording). */
export function templateWording(
  item: MissingItemDraft,
  course: { code: string; title: string; status: CourseStatus },
): string {
  const label = courseLabel(course);
  const inProgress = course.status === 'IN_PROGRESS';
  const requirements = item.requirementTexts.map(squash).filter(Boolean);
  if (item.type === 'COURSE') return `${label}${inProgress ? ' (in progress)' : ''}`.slice(0, MAX_WORDING_CHARS);
  if (item.type === 'SKILL') {
    const suffix = inProgress ? 'coursework, in progress' : 'coursework';
    return `${capitalizeFirst(squash(item.name))} (${label} ${suffix})`.slice(0, MAX_WORDING_CHARS);
  }
  // Lab or Project Course: name the kind of work the course title implies.
  const kind = /\b(lab|labs|laboratory|laboratories)\b/i.test(course.title) ? 'course lab work' : 'course project work';
  const topics = requirements.length > 0 ? requirements : [squash(course.title)];
  const progress = inProgress ? ' (in progress)' : '';
  return fitList((list) => `${label}: ${kind} in ${list}${progress}`, topics);
}

/** The only words a wording may use: the course, the requirements and the item name (FR-25). */
function allowedTexts(item: MissingItemDraft, course: CourseRow): string[] {
  return [item.name, course.code, course.title, courseLabel(course), ...item.requirementTexts];
}

const TYPE_ORDER: Record<MissingType, number> = { SKILL: 0, COURSE: 1, LAB_OR_PROJECT_COURSE: 2 };
const SECTION_TYPE: Record<RecSection, MissingType> = {
  SKILLS: 'SKILL',
  RELEVANT_COURSEWORK: 'COURSE',
  PROJECTS: 'LAB_OR_PROJECT_COURSE',
};

/** Reads the optional tie-breakers (type and name) from whatever shape is being ranked. */
function tieBreakers(item: object): { type: number; name: string } {
  const record = item as Record<string, unknown>;
  let type: MissingType | undefined;
  if (typeof record.type === 'string' && record.type in TYPE_ORDER) type = record.type as MissingType;
  else if (typeof record.section === 'string' && record.section in SECTION_TYPE) {
    type = SECTION_TYPE[record.section as RecSection];
  }
  const nameSource = record.name ?? record.missingKey ?? '';
  const name = typeof nameSource === 'string' ? nameSource.replace(/^[A-Z_]+:/, '').toLowerCase() : '';
  return { type: type === undefined ? 1 : TYPE_ORDER[type], name };
}

/** FR-27: Required first, then wider coverage, then Skill, Course, Lab, then name. Stable. */
export function rankRecommendations<T extends { coversRequired: boolean; coverageCount: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index, tie: tieBreakers(item) }))
    .sort((a, b) => {
      if (a.item.coversRequired !== b.item.coversRequired) return a.item.coversRequired ? -1 : 1;
      if (a.item.coverageCount !== b.item.coverageCount) return b.item.coverageCount - a.item.coverageCount;
      if (a.tie.type !== b.tie.type) return a.tie.type - b.tie.type;
      if (a.tie.name !== b.tie.name) return a.tie.name < b.tie.name ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

/**
 * 0 to 100, never higher for a lower-ranked item: Required is worth 50, each covered
 * requirement 8 (up to 5), and the type 0 to 6. Each step outweighs everything below it.
 */
function relevanceScore(coversRequired: boolean, coverageCount: number, type: MissingType): number {
  const typeBonus = (2 - TYPE_ORDER[type]) * 3;
  return (coversRequired ? 50 : 0) + Math.min(coverageCount, 5) * 8 + typeBonus;
}

function wordingInputItem(item: MissingItemDraft, course: EligibleCourse): WordingItemInput {
  return {
    id: item.key,
    type: item.type,
    name: item.name,
    section: sectionFor(item.type),
    course: { code: course.code, title: course.title, status: course.status },
    requirementTexts: item.requirementTexts,
  };
}

function firstWordings(raw: RawWording[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const w of raw) if (!map.has(w.itemId) && typeof w.wording === 'string') map.set(w.itemId, w.wording);
  return map;
}

function buildDraft(item: MissingItemDraft, course: EligibleCourse, proposed: string | undefined) {
  const candidate = proposed?.trim() ?? '';
  const allowed = { texts: allowedTexts(item, course), neutral: contextNeutralWords(item.type, course) };
  // FR-25: a Skill wording must keep the posting's word for the skill.
  const keepsPostingWord = item.type !== 'SKILL' || containsPhrase(candidate, item.name);
  const useAi = candidate !== '' && keepsPostingWord && guardWording(candidate, allowed).ok;
  const evidence: EvidenceDTO[] = [{ type: 'COURSE', label: courseLabel(course) }]; // FR-26
  const coverageCount = item.requirementIds.length;
  return {
    type: item.type,
    name: item.name,
    draft: {
      missingKey: item.key,
      section: sectionFor(item.type),
      suggestedWording: useAi ? candidate : templateWording(item, course),
      wordingSource: useAi ? 'AI' : 'TEMPLATE',
      evidence,
      coversRequired: item.coversRequired,
      coverageCount,
      relevanceScore: relevanceScore(item.coversRequired, coverageCount, item.type),
      rank: 0,
    } satisfies RecommendationDraft,
  };
}

/**
 * One recommendation per missing item, ranked (rank starts at 1). Provider errors
 * (AiOutputError, AiServiceError) propagate to the analysis runner.
 */
export async function generateRecommendations(
  provider: AiProvider,
  input: {
    items: MissingItemDraft[];
    courses: CourseRow[];
    resumeEntries: { section: ResumeSectionKey; text: string }[];
  },
): Promise<RecommendationDraft[]> {
  const byId = new Map(input.courses.map((c) => [c.id, c]));
  // No eligible supporting course means no evidence, so no recommendation (FR-26).
  const usable = input.items.flatMap((item) => {
    const course = byId.get(item.courseId);
    return course && isEligibleCourse(course) ? [{ item, course: course as EligibleCourse }] : [];
  });
  if (usable.length === 0) return [];

  const wordingInput: WordingInput = {
    items: usable.map(({ item, course }) => wordingInputItem(item, course)),
    resumeTexts: input.resumeEntries.filter((e) => e.section !== 'HEADER').map((e) => e.text),
  };
  const proposals = firstWordings(await provider.writeRecommendationWordings(wordingInput));

  const built = usable.map(({ item, course }) => buildDraft(item, course, proposals.get(item.key)));
  const ranked = rankRecommendations(
    built.map((b) => ({ ...b, coversRequired: b.draft.coversRequired, coverageCount: b.draft.coverageCount })),
  ).map((b, index) => ({ ...b.draft, rank: index + 1 }));
  // FR-27: the score never rises down the ranked list, even past the coverage cap.
  for (let i = 1; i < ranked.length; i += 1) {
    ranked[i].relevanceScore = Math.min(ranked[i].relevanceScore, ranked[i - 1].relevanceScore);
  }
  return ranked;
}
