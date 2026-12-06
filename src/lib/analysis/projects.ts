/**
 * Project ideas (FR-28 to FR-30). Every idea is grounded in a (course, requirement)
 * pair that the analysis matched, is written as something to build, and is never a
 * project the student already has or was shown before.
 */
import type { AiProvider, ProjectInput, ProjectSupportPair, RawProjectIdea } from '../ai/provider';
import { containsPhrase, normalizeText, similarity, squash, tokenSet } from '../text/normalize';
import { EFFORTS } from '../types';
import type { Effort, ResumeSectionKey } from '../types';
import { courseLabel, isEligibleCourse } from './types';
import type { AnalysisCourse, GuardedMatch, ProjectContext, ProjectIdeaDraft } from './types';

export type { ProjectContext, ProjectIdeaDraft } from './types';

/** A ProjectContext that may also name the ideas the student Rejected (FR-30): those get a stricter check. */
export type ProjectGuardContext = ProjectContext & { rejectedTitles?: string[] };

export const MIN_PROJECT_IDEAS = 3;
export const MAX_PROJECT_IDEAS = 5;

const TITLE_MIN = 4;
const TITLE_MAX = 80;
const DESCRIPTION_MIN = 20;
const DESCRIPTION_MAX = 300;

/* ------------------------------------------------------------------ */
/* Titles                                                              */
/* ------------------------------------------------------------------ */

function titleKey(title: string): string {
  return normalizeText(title).replace(/[^a-z0-9+#]+/g, ' ').trim();
}

/** Same idea: equal normalized titles, or token similarity of 0.8 or more. */
export function isSameIdea(a: string, b: string): boolean {
  const ka = titleKey(a);
  const kb = titleKey(b);
  if (!ka || !kb) return false;
  return ka === kb || similarity(a, b) >= 0.8;
}

/** "Weather Dashboard - Built a Python dashboard." / "Weather Dashboard (Python, Flask)" -> "Weather Dashboard" (FR-29). */
export function projectEntryTitle(text: string): string {
  return squash(text.split(/\s+[-–—]\s+|:|\s*–\s*|\(|,/)[0] ?? '');
}

function projectEntryTexts(entries: { section: ResumeSectionKey; text: string }[]): string[] {
  return entries.filter((e) => e.section === 'PROJECTS').map((e) => e.text);
}

function existingProjectTitles(entries: { section: ResumeSectionKey; text: string }[]): string[] {
  return projectEntryTexts(entries).map(projectEntryTitle).filter(Boolean);
}

/** True when every content token of `inner` is in `outer` and `inner` has at least two (so "Robot" blocks nothing). */
function tokensContained(inner: string, outer: string): boolean {
  const a = tokenSet(inner);
  const b = tokenSet(outer);
  return a.size >= 2 && [...a].every((t) => b.has(t));
}

/** FR-29: the idea is the resume's own project, worded a little differently. */
function isResumeProject(entryText: string, ideaTitle: string): boolean {
  const entryTitle = projectEntryTitle(entryText);
  if (entryTitle && (isSameIdea(entryTitle, ideaTitle) || tokensContained(entryTitle, ideaTitle))) return true;
  return tokenSet(ideaTitle).size >= 2 && containsPhrase(entryText, ideaTitle);
}

/** FR-30: a rejected idea with a word dropped or added is still the rejected idea. */
function isRejectedIdea(rejected: string, ideaTitle: string): boolean {
  return isSameIdea(rejected, ideaTitle) || tokensContained(rejected, ideaTitle) || tokensContained(ideaTitle, rejected);
}

/* ------------------------------------------------------------------ */
/* Guard                                                               */
/* ------------------------------------------------------------------ */

/** Words an idea description may start with: it must read as something to build. */
const IMPERATIVE_STARTS = new Set([
  'build', 'create', 'design', 'develop', 'implement', 'write', 'make', 'prototype', 'program', 'construct',
  'assemble', 'simulate', 'model', 'code', 'set', 'add', 'extend', 'port', 'benchmark', 'compare', 'profile',
  'test', 'analyze', 'visualize', 'automate', 'plan', 'wire', 'combine', 'turn', 'put',
]);
const PAST_TENSE_STARTS = new Set([
  'built', 'created', 'designed', 'developed', 'implemented', 'completed', 'finished', 'wrote', 'made', 'led',
  'launched', 'shipped', 'delivered', 'deployed', 'programmed', 'constructed',
]);
/** FR-29 / AI rule 6: never claim the project is already done. */
const DONE_CLAIM =
  /\b(i|we)\s+(have\s+|had\s+)?(built|created|designed|developed|implemented|completed|finished|made|wrote|led|shipped|deployed)\b|\b(completed|finished|shipped)\b/i;

function firstWord(text: string): string {
  return (normalizeText(text).match(/[a-z]+/) ?? [''])[0];
}

function readsAsSomethingToBuild(title: string, description: string): boolean {
  if (DONE_CLAIM.test(title) || DONE_CLAIM.test(description)) return false;
  if (PAST_TENSE_STARTS.has(firstWord(title))) return false;
  return IMPERATIVE_STARTS.has(firstWord(description));
}

interface GuardLookups {
  courses: Map<string, AnalysisCourse>;
  matches: Map<string, GuardedMatch>;
  blocked: string[];
  resumeProjects: string[];
  rejected: string[];
}

function lookups(ctx: ProjectGuardContext): GuardLookups {
  return {
    courses: new Map(ctx.courses.filter(isEligibleCourse).map((c) => [c.id, c])),
    matches: new Map(ctx.matches.map((m) => [m.requirementId, m])),
    blocked: [...existingProjectTitles(ctx.resumeEntries), ...ctx.avoidTitles],
    resumeProjects: projectEntryTexts(ctx.resumeEntries),
    rejected: ctx.rejectedTitles ?? [],
  };
}

function effortFor(courseCount: number, small: boolean): Effort {
  if (courseCount >= 3) return 'OVER_4_WEEKS';
  if (courseCount === 2) return 'ONE_TO_FOUR_WEEKS';
  return small ? 'UNDER_1_WEEK' : 'ONE_TO_FOUR_WEEKS';
}

/** Checks one idea against every FR-28/FR-29 rule; returns null when any rule fails. */
function guardOne(raw: RawProjectIdea, look: GuardLookups, taken: string[]): ProjectIdeaDraft | null {
  const title = squash(raw.title ?? '');
  const description = squash(raw.description ?? '');
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) return null;
  if (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) return null;
  if (!readsAsSomethingToBuild(title, description)) return null;

  const requirementIds = [...new Set(raw.requirementIds ?? [])];
  const courseIds = [...new Set(raw.courseIds ?? [])];
  if (requirementIds.length === 0 || courseIds.length === 0) return null;

  const matches = requirementIds.map((id) => look.matches.get(id));
  if (matches.some((m) => !m || m.status === 'NOT_FOUND')) return null; // FR-22
  const listed = matches as GuardedMatch[];

  const courses = courseIds.map((id) => look.courses.get(id));
  if (courses.some((c) => !c)) return null; // unknown or Not Credited (FR-7)
  // Every course must support at least one listed requirement (no padding, TC-037).
  if (!courseIds.every((id) => listed.some((m) => m.supportingCourseIds.includes(id)))) return null;

  if ([...look.blocked, ...taken].some((t) => isSameIdea(t, title))) return null;
  if (look.resumeProjects.some((text) => isResumeProject(text, title))) return null; // FR-29
  if (look.rejected.some((t) => isRejectedIdea(t, title))) return null; // FR-30

  const effort = EFFORTS.includes(raw.effort) ? raw.effort : effortFor(courseIds.length, true);
  return {
    title,
    description,
    courseIds,
    courseLabels: (courses as AnalysisCourse[]).map(courseLabel),
    requirementIds,
    requirementTexts: listed.map((m) => m.requirementText),
    effort,
  };
}

/** Keeps only ideas that pass every rule (grounded, buildable, new, no duplicates in the batch). */
export function guardProjectIdeas(raw: RawProjectIdea[], ctx: ProjectGuardContext): ProjectIdeaDraft[] {
  const look = lookups(ctx);
  const kept: ProjectIdeaDraft[] = [];
  for (const idea of raw) {
    const draft = guardOne(idea, look, kept.map((k) => k.title));
    if (draft) kept.push(draft);
  }
  return kept;
}

/* ------------------------------------------------------------------ */
/* Grounded pairs                                                      */
/* ------------------------------------------------------------------ */

interface Pair {
  course: AnalysisCourse;
  match: GuardedMatch;
}

/** Every (eligible course, matched requirement) pair, interleaved so consecutive pairs use different courses. */
function supportPairs(ctx: ProjectContext): Pair[] {
  const courses = new Map(ctx.courses.filter(isEligibleCourse).map((c) => [c.id, c]));
  const byCourse = new Map<string, Pair[]>();
  for (const match of ctx.matches) {
    if (match.status === 'NOT_FOUND') continue;
    for (const id of new Set(match.supportingCourseIds)) {
      const course = courses.get(id);
      if (!course) continue;
      byCourse.set(id, [...(byCourse.get(id) ?? []), { course, match }]);
    }
  }
  const groups = [...byCourse.values()];
  const longest = Math.max(0, ...groups.map((g) => g.length));
  const pairs: Pair[] = [];
  for (let i = 0; i < longest; i += 1) for (const g of groups) if (g[i]) pairs.push(g[i]);
  return pairs;
}

function toSupportPair(p: Pair): ProjectSupportPair {
  return {
    course: { id: p.course.id, code: p.course.code, title: p.course.title },
    requirement: { id: p.match.requirementId, text: p.match.requirementText },
  };
}

/* ------------------------------------------------------------------ */
/* Template ideas                                                      */
/* ------------------------------------------------------------------ */

/** First `max` words, so long requirement texts do not swamp titles and descriptions. */
function words(text: string, max: number): string {
  return squash(text).split(' ').slice(0, max).join(' ');
}

function titleCase(text: string): string {
  return text.replace(/(^|\s)([a-z])/g, (_m, space: string, ch: string) => `${space}${ch.toUpperCase()}`);
}

/** Builds a title within 80 characters, trimming each requirement to fewer words if needed. */
function fitTitle(reqs: string[], suffix: string): string {
  for (const max of [4, 3, 2, 1]) {
    const parts = reqs.map((r) => titleCase(words(r, max)));
    const head = parts.length > 2 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join(' and ');
    const title = `${head} ${suffix}`;
    if (title.length <= TITLE_MAX) return title;
  }
  return suffix;
}

interface Words {
  req: string;
  subject: string;
}

interface SinglePattern {
  suffix: string;
  small: boolean;
  /** Also lists a requirement the resume already shows (for example Python). */
  usesResumeSkill?: boolean;
  describe: (w: Words) => string;
}

/** At least eight patterns per (course, requirement) pair, each a concrete thing to build. */
const SINGLE_PATTERNS: SinglePattern[] = [
  { suffix: 'Starter Kit', small: true, describe: ({ req, subject }) =>
    `Build a starter kit of small ${req} exercises based on ${subject} topics, each with a short README and a working example.` },
  { suffix: 'Visualizer', small: false, describe: ({ req, subject }) =>
    `Build an interactive visualizer that walks through ${req} ideas from ${subject} step by step, with inputs the user can change.` },
  { suffix: 'Command-Line Tool', small: true, usesResumeSkill: true, describe: ({ req, subject }) =>
    `Build a command-line tool that applies ${req} techniques from ${subject} to sample input files and prints a clear report.` },
  { suffix: 'Reference Library', small: false, describe: ({ req, subject }) =>
    `Build a small reference library for ${req} drawn from ${subject}, with automated tests and usage examples in a README.` },
  { suffix: 'Simulator', small: false, describe: ({ req, subject }) =>
    `Build a simulator for a ${subject} problem involving ${req} that shows how the result changes as you adjust the inputs.` },
  { suffix: 'Quiz App', small: true, describe: ({ req, subject }) =>
    `Build a quiz app with practice questions on ${req} drawn from ${subject}, scoring each answer and explaining the solution.` },
  { suffix: 'Benchmark Study', small: false, describe: ({ req, subject }) =>
    `Build a benchmark that compares two ${req} approaches covered in ${subject}, then chart the results and summarize the trade-offs.` },
  { suffix: 'Debugging Challenges', small: true, describe: ({ req, subject }) =>
    `Create a set of broken ${req} examples based on ${subject} exercises, then write the fixes and tests that show each one works.` },
  { suffix: 'Web Demo', small: false, usesResumeSkill: true, describe: ({ req, subject }) =>
    `Build a small web demo that explains one ${req} concept from ${subject} with an interactive example and a short write-up.` },
  { suffix: 'Design Notebook', small: true, describe: ({ req, subject }) =>
    `Design a step-by-step notebook that solves a few ${subject} problems with ${req}, explaining each decision along the way.` },
];

/** Patterns that combine two pairs (two courses). Suffixes have two words so combined titles stay distinct. */
const COMBO_PATTERNS: { suffix: string; describe: (a: Words, b: Words) => string }[] = [
  { suffix: 'Integration Project', describe: (a, b) =>
    `Build a project that combines ${a.req} from ${a.subject} with ${b.req} from ${b.subject}, documenting how the two parts connect.` },
  { suffix: 'Data Dashboard', describe: (a, b) =>
    `Build a dashboard that applies ${a.req} (${a.subject}) and ${b.req} (${b.subject}) to one shared data set, with tests for each part.` },
  { suffix: 'Working Prototype', describe: (a, b) =>
    `Build a working prototype where ${a.req} ideas from ${a.subject} feed into ${b.req} work from ${b.subject}, plus a short demo.` },
  { suffix: 'Shared Toolkit', describe: (a, b) =>
    `Build a toolkit with one module for ${a.req} based on ${a.subject} and one for ${b.req} based on ${b.subject}, behind a common interface.` },
];

/** Patterns that combine three pairs (three courses): bigger, over 4 weeks. */
const TRIPLE_PATTERNS: { suffix: string; describe: (w: Words[]) => string }[] = [
  { suffix: 'Capstone System', describe: (w) =>
    `Build a larger system that brings together ${w[0].req} (${w[0].subject}), ${w[1].req} (${w[1].subject}) and ${w[2].req} (${w[2].subject}), with a design document and tests.` },
  { suffix: 'Portfolio Platform', describe: (w) =>
    `Build a portfolio platform with one feature each for ${w[0].req}, ${w[1].req} and ${w[2].req}, grounded in ${w[0].subject}, ${w[1].subject} and ${w[2].subject}.` },
];

function wordsOf(p: Pair): Words {
  return { req: words(p.match.requirementText, 8), subject: words(p.course.title, 8) };
}

function singleIdea(pattern: SinglePattern, pair: Pair, resumeSkill: GuardedMatch | undefined): RawProjectIdea {
  let description = pattern.describe(wordsOf(pair));
  const requirementIds = [pair.match.requirementId];
  if (pattern.usesResumeSkill && resumeSkill) {
    const extra = ` Use your ${words(resumeSkill.requirementText, 4)} background from your resume.`;
    if (description.length + extra.length <= DESCRIPTION_MAX) {
      description += extra;
      requirementIds.push(resumeSkill.requirementId);
    }
  }
  return {
    title: fitTitle([pair.match.requirementText], pattern.suffix),
    description,
    courseIds: [pair.course.id],
    requirementIds,
    effort: effortFor(1, pattern.small),
  };
}

function multiIdea(pairs: Pair[], suffix: string, description: string): RawProjectIdea {
  return {
    title: fitTitle(pairs.map((p) => p.match.requirementText), suffix),
    description,
    courseIds: pairs.map((p) => p.course.id),
    requirementIds: pairs.map((p) => p.match.requirementId),
    effort: effortFor(pairs.length, false),
  };
}

/** Groups of `size` pairs with all-different courses and all-different requirements, in a stable order. */
function distinctGroups(pairs: Pair[], size: number): Pair[][] {
  const groups: Pair[][] = [];
  const walk = (start: number, chosen: Pair[]) => {
    if (chosen.length === size) {
      groups.push(chosen);
      return;
    }
    for (let i = start; i < pairs.length; i += 1) {
      const p = pairs[i];
      const clash = chosen.some((c) => c.course.id === p.course.id || c.match.requirementId === p.match.requirementId);
      if (!clash) walk(i + 1, [...chosen, p]);
    }
  };
  walk(0, []);
  return groups.slice(0, 12); // plenty of variety without a combinatorial blow-up
}

/**
 * Every template idea, in a fixed order: at each level, one single-pair idea per pair,
 * then the matching two-course and three-course ideas. Avoided titles are skipped later,
 * so each regeneration moves on to the next unused level.
 */
function templateIdeas(ctx: ProjectContext, pairs: Pair[]): RawProjectIdea[] {
  const onResume = ctx.matches.filter((m) => m.status === 'ON_RESUME');
  const twos = distinctGroups(pairs, 2);
  const threes = distinctGroups(pairs, 3);
  const levels = Math.max(SINGLE_PATTERNS.length, COMBO_PATTERNS.length, TRIPLE_PATTERNS.length);
  const ideas: RawProjectIdea[] = [];
  for (let level = 0; level < levels; level += 1) {
    const single = SINGLE_PATTERNS[level];
    if (single) pairs.forEach((p, i) => ideas.push(singleIdea(single, p, onResume[i % Math.max(onResume.length, 1)])));
    const combo = COMBO_PATTERNS[level];
    if (combo) for (const [a, b] of twos) ideas.push(multiIdea([a, b], combo.suffix, combo.describe(wordsOf(a), wordsOf(b))));
    const triple = TRIPLE_PATTERNS[level];
    if (triple) for (const g of threes) ideas.push(multiIdea(g, triple.suffix, triple.describe(g.map(wordsOf))));
  }
  return ideas;
}

/* ------------------------------------------------------------------ */
/* Generation                                                          */
/* ------------------------------------------------------------------ */

function shortfallNote(found: number, wanted: number, hasPairs: boolean): string | null {
  if (!hasPairs) return 'No project ideas could be suggested because none of your credited courses relate to this posting.';
  if (found >= Math.min(wanted, MIN_PROJECT_IDEAS)) return null;
  if (found === 0) return 'No new project ideas could be based on your courses and this posting.';
  return `Only ${found} project idea${found === 1 ? '' : 's'} could be based on your courses and this posting.`;
}

/**
 * Provider ideas first (guarded), then template ideas until `count` NEW ideas are found
 * or no grounded idea is left. Provider errors propagate to the caller.
 */
export async function generateProjectIdeas(
  provider: AiProvider,
  ctx: ProjectGuardContext,
  count: number,
): Promise<{ ideas: ProjectIdeaDraft[]; note: string | null }> {
  const wanted = Math.max(0, Math.min(Math.floor(count), MAX_PROJECT_IDEAS));
  const pairs = supportPairs(ctx);
  if (pairs.length === 0) return { ideas: [], note: shortfallNote(0, wanted, false) };
  if (wanted === 0) return { ideas: [], note: null };

  const input: ProjectInput = {
    supportPairs: pairs.map(toSupportPair),
    resumeBackedRequirements: ctx.matches
      .filter((m) => m.status === 'ON_RESUME')
      .map((m) => ({ id: m.requirementId, text: m.requirementText })),
    existingProjectTitles: existingProjectTitles(ctx.resumeEntries),
    avoidTitles: ctx.avoidTitles,
    count: wanted,
  };
  const ideas = guardProjectIdeas(await provider.suggestProjectIdeas(input), ctx).slice(0, wanted);

  if (ideas.length < wanted) {
    const topUpCtx = { ...ctx, avoidTitles: [...ctx.avoidTitles, ...ideas.map((i) => i.title)] };
    ideas.push(...guardProjectIdeas(templateIdeas(ctx, pairs), topUpCtx).slice(0, wanted - ideas.length));
  }
  return { ideas, note: shortfallNote(ideas.length, wanted, true) };
}
