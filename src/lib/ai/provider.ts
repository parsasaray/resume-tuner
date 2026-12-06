/**
 * The AI provider contract.
 *
 * Everything a provider returns is UNTRUSTED. Callers must pass provider output
 * through the fact guards (src/lib/analysis/factGuard.ts, wordingGuard.ts,
 * projects.ts) before storing or showing it. A provider never decides what is
 * true; it only proposes, and the guards keep what the documents support.
 *
 * Implementations:
 *   - heuristicProvider.ts  deterministic, offline (default when no API key)
 *   - anthropicProvider.ts  Claude, structured JSON validated with Zod
 *   - mockProvider.ts       scripted behaviour for tests
 */
import type { CourseStatus, Effort, Priority, ResumeSectionKey } from '../types';

/* ---------- extraction ---------- */

export interface ParsedResumeEntry {
  section: ResumeSectionKey;
  text: string;
}

export interface ParsedCourse {
  code: string;
  title: string;
  units: number | null;
  term: string | null;
  /** Null when the transcript shows no grade yet. */
  grade: string | null;
}

export interface ParsedRequirement {
  text: string;
  priority: Priority;
}

export interface ParsedJob {
  title: string | null;
  company: string | null;
  requirements: ParsedRequirement[];
}

/* ---------- matching ---------- */

export interface MatchRequirementInput {
  id: string;
  text: string;
  priority: Priority;
}
export interface MatchResumeEntryInput {
  id: string;
  section: ResumeSectionKey;
  text: string;
}
export interface MatchCourseInput {
  id: string;
  code: string;
  title: string;
  /** Not Credited courses are filtered out before a provider is called. */
  status: Exclude<CourseStatus, 'NOT_CREDITED'>;
}
export interface MatchInput {
  requirements: MatchRequirementInput[];
  resumeEntries: MatchResumeEntryInput[];
  courses: MatchCourseInput[];
}
/** A provider's proposal for one requirement. Ids are checked by the fact guard. */
export interface RawMatch {
  requirementId: string;
  /** Resume entries that show the requirement (may be empty). */
  resumeEntryIds: string[];
  /** Courses that show the requirement (may be empty). */
  courseIds: string[];
  /** One sentence. */
  reason: string;
}

/* ---------- recommendation wording ---------- */

export interface WordingItemInput {
  /** Missing item id. */
  id: string;
  type: 'COURSE' | 'SKILL' | 'LAB_OR_PROJECT_COURSE';
  name: string;
  section: 'RELEVANT_COURSEWORK' | 'SKILLS' | 'PROJECTS';
  course: { code: string; title: string; status: Exclude<CourseStatus, 'NOT_CREDITED'> };
  /** Posting wording of the requirements this item supports. */
  requirementTexts: string[];
}
export interface WordingInput {
  items: WordingItemInput[];
  /** Text of every resume entry, for vocabulary only. */
  resumeTexts: string[];
}
export interface RawWording {
  itemId: string;
  wording: string;
}

/* ---------- project ideas ---------- */

export interface ProjectSupportPair {
  course: { id: string; code: string; title: string };
  requirement: { id: string; text: string };
}
export interface ProjectInput {
  /** Every (course, requirement) pair where the course supports the requirement. */
  supportPairs: ProjectSupportPair[];
  /** Requirements already shown on the resume; an idea may also cover these. */
  resumeBackedRequirements: { id: string; text: string }[];
  /** Titles of projects already on the resume: never suggest these. */
  existingProjectTitles: string[];
  /** Titles suggested before (rejected or kept): never suggest these again. */
  avoidTitles: string[];
  count: number;
}
export interface RawProjectIdea {
  title: string;
  description: string;
  courseIds: string[];
  requirementIds: string[];
  effort: Effort;
}

/* ---------- provider ---------- */

export interface AiProvider {
  readonly name: 'heuristic' | 'anthropic' | 'mock';

  /** Input text has already been privacy-filtered. */
  extractResume(text: string): Promise<ParsedResumeEntry[]>;
  extractTranscript(text: string): Promise<ParsedCourse[]>;
  extractJob(text: string): Promise<ParsedJob>;

  /** One RawMatch per requirement. Matching is by meaning, not only exact words. */
  matchRequirements(input: MatchInput): Promise<RawMatch[]>;

  /**
   * Optional one-line wordings. Returning [] (or omitting an item) means
   * "use the deterministic template wording" for that item.
   */
  writeRecommendationWordings(input: WordingInput): Promise<RawWording[]>;

  /**
   * Optional project ideas. Returning fewer than `count` valid ideas makes the
   * engine top up with deterministic template ideas.
   */
  suggestProjectIdeas(input: ProjectInput): Promise<RawProjectIdea[]>;
}

/**
 * Thrown by a provider when its output is still invalid after one corrective
 * retry. The analysis runner turns it into the AI_INVALID_OUTPUT error.
 */
export class AiOutputError extends Error {
  constructor(
    message: string,
    readonly operation: string,
  ) {
    super(message);
    this.name = 'AiOutputError';
  }
}

/** Thrown when the AI service itself fails (network, rate limit, refusal ...). */
export class AiServiceError extends Error {
  constructor(
    message: string,
    readonly operation: string,
  ) {
    super(message);
    this.name = 'AiServiceError';
  }
}
