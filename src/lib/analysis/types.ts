/**
 * Types shared by the analysis modules (matcher, fact guard, missing items,
 * recommendations, project ideas). Already written: import from here and
 * re-export from your own module where docs/ARCHITECTURE.md lists the type.
 */
import type {
  CourseStatus,
  Effort,
  EvidenceDTO,
  MatchStatus,
  MissingType,
  Priority,
  RecSection,
  ResumeSectionKey,
} from '../types';

export interface AnalysisRequirement {
  id: string;
  text: string;
  priority: Priority;
}
export interface AnalysisResumeEntry {
  id: string;
  section: ResumeSectionKey;
  text: string;
}
export interface AnalysisCourse {
  id: string;
  code: string;
  title: string;
  status: CourseStatus;
}

/** Everything the matcher may look at. `courses` holds ALL courses, including Not Credited ones. */
export interface MatchContext {
  requirements: AnalysisRequirement[];
  resumeEntries: AnalysisResumeEntry[];
  courses: AnalysisCourse[];
}

/** A match that has passed the fact guard. One per requirement. */
export interface GuardedMatch {
  requirementId: string;
  requirementText: string;
  priority: Priority;
  status: MatchStatus;
  /** One sentence. */
  reason: string;
  evidenceType: 'RESUME_ENTRY' | 'COURSE' | null;
  resumeEntryId: string | null;
  courseId: string | null;
  /** The resume entry text, or "CMPE 146 Embedded Systems". Null when Not Found. */
  evidenceText: string | null;
  /** Every eligible (Completed or In Progress) course that supports the requirement. */
  supportingCourseIds: string[];
}

export interface MissingItemDraft {
  /** Stable key: `${type}:${normalized name}`. */
  key: string;
  type: MissingType;
  name: string;
  courseId: string;
  courseLabel: string;
  requirementIds: string[];
  requirementTexts: string[];
  coversRequired: boolean;
}

export interface RecommendationDraft {
  missingKey: string;
  section: RecSection;
  suggestedWording: string;
  wordingSource: 'AI' | 'TEMPLATE';
  evidence: EvidenceDTO[];
  coversRequired: boolean;
  coverageCount: number;
  /** 0 to 100, consistent with the rank order. */
  relevanceScore: number;
  /** 1 = first. */
  rank: number;
}

export interface ProjectIdeaDraft {
  title: string;
  description: string;
  courseIds: string[];
  courseLabels: string[];
  requirementIds: string[];
  requirementTexts: string[];
  effort: Effort;
}

export interface ProjectContext {
  matches: GuardedMatch[];
  courses: AnalysisCourse[];
  resumeEntries: { section: ResumeSectionKey; text: string }[];
  /** Titles of ideas suggested before (rejected or kept): never suggest these again. */
  avoidTitles: string[];
}

/** "CMPE 146 Embedded Systems" */
export function courseLabel(course: { code: string; title: string }): string {
  return `${course.code.trim()} ${course.title.trim()}`.trim();
}

/** Completed and In Progress courses count; Not Credited courses never do (FR-7). */
export function isEligibleCourse(course: { status: CourseStatus }): boolean {
  return course.status === 'COMPLETED' || course.status === 'IN_PROGRESS';
}
