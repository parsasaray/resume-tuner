/**
 * Shared vocabulary for Resume Tuner: status values, user-facing constants,
 * request schemas (Zod) and the DTO shapes every API route returns.
 * This file is imported by both server and client code, so it must stay free
 * of server-only imports.
 */
import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

/** 10 MB upload limit, interpreted as 10 MiB (10,485,760 bytes). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_JOB_TEXT_CHARS = 20_000;
export const MAX_WORDING_CHARS = 300;
export const MAX_ENTRY_CHARS = 500;
export const MAX_REQUIREMENT_CHARS = 200;
export const ANALYSIS_TIMEOUT_SECONDS = 120;
export const RETENTION_HOURS = 24;

/* ------------------------------------------------------------------ */
/* Status vocabularies                                                 */
/* ------------------------------------------------------------------ */

export const DOCUMENT_KINDS = ['RESUME', 'TRANSCRIPT', 'JOB_POSTING'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  RESUME: 'Resume',
  TRANSCRIPT: 'Unofficial transcript',
  JOB_POSTING: 'Job posting',
};

export const RESUME_SECTIONS = ['HEADER', 'EDUCATION', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'OTHER'] as const;
export type ResumeSectionKey = (typeof RESUME_SECTIONS)[number];
/** The five sections of FR-3. HEADER (name and contact line) is kept apart. */
export const CONTENT_SECTIONS = ['EDUCATION', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'OTHER'] as const;
export const SECTION_LABELS: Record<ResumeSectionKey, string> = {
  HEADER: 'Name and contact',
  EDUCATION: 'Education',
  SKILLS: 'Skills',
  PROJECTS: 'Projects',
  EXPERIENCE: 'Experience',
  OTHER: 'Other',
};

export const COURSE_STATUSES = ['COMPLETED', 'IN_PROGRESS', 'NOT_CREDITED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];
export const COURSE_STATUS_LABELS: Record<CourseStatus, string> = {
  COMPLETED: 'Completed',
  IN_PROGRESS: 'In Progress',
  NOT_CREDITED: 'Not Credited',
};
/** Grades that earn no credit (FR-6). */
export const NOT_CREDITED_GRADES = ['F', 'W', 'WU', 'NC'] as const;

export const PRIORITIES = ['REQUIRED', 'PREFERRED'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = { REQUIRED: 'Required', PREFERRED: 'Preferred' };

export const MATCH_STATUSES = ['ON_RESUME', 'TRANSCRIPT_ONLY', 'NOT_FOUND'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];
export const MATCH_STATUS_LABELS: Record<MatchStatus, string> = {
  ON_RESUME: 'On Resume',
  TRANSCRIPT_ONLY: 'Transcript Only',
  NOT_FOUND: 'Not Found',
};

export const MISSING_TYPES = ['COURSE', 'SKILL', 'LAB_OR_PROJECT_COURSE'] as const;
export type MissingType = (typeof MISSING_TYPES)[number];
export const MISSING_TYPE_LABELS: Record<MissingType, string> = {
  COURSE: 'Course',
  SKILL: 'Skill',
  LAB_OR_PROJECT_COURSE: 'Lab or Project Course',
};

export const REC_SECTIONS = ['RELEVANT_COURSEWORK', 'SKILLS', 'PROJECTS'] as const;
export type RecSection = (typeof REC_SECTIONS)[number];
export const REC_SECTION_LABELS: Record<RecSection, string> = {
  RELEVANT_COURSEWORK: 'Relevant Coursework (under Education)',
  SKILLS: 'Skills',
  PROJECTS: 'Projects',
};

export const REC_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED'] as const;
export type RecStatus = (typeof REC_STATUSES)[number];
export const REC_STATUS_LABELS: Record<RecStatus, string> = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
};

export const PROJECT_STATUSES = ['PENDING', 'PLANNED', 'REJECTED', 'COMPLETED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  PENDING: 'Pending',
  PLANNED: 'Planned',
  REJECTED: 'Rejected',
  COMPLETED: 'Completed',
};

export const EFFORTS = ['UNDER_1_WEEK', 'ONE_TO_FOUR_WEEKS', 'OVER_4_WEEKS'] as const;
export type Effort = (typeof EFFORTS)[number];
export const EFFORT_LABELS: Record<Effort, string> = {
  UNDER_1_WEEK: 'Under 1 week',
  ONE_TO_FOUR_WEEKS: '1 to 4 weeks',
  OVER_4_WEEKS: 'Over 4 weeks',
};

export const ANALYSIS_STATUSES = [
  'QUEUED',
  'COMPARING',
  'IDENTIFYING_GAPS',
  'GENERATING_RECOMMENDATIONS',
  'GENERATING_PROJECTS',
  'COMPLETED',
  'FAILED',
] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];
export const RUNNING_STATUSES: readonly AnalysisStatus[] = [
  'QUEUED',
  'COMPARING',
  'IDENTIFYING_GAPS',
  'GENERATING_RECOMMENDATIONS',
  'GENERATING_PROJECTS',
];
/** The progress rows shown while an analysis runs, in order. */
export const ANALYSIS_STEPS: { key: AnalysisStatus; label: string }[] = [
  { key: 'COMPARING', label: 'Comparing qualifications' },
  { key: 'IDENTIFYING_GAPS', label: 'Identifying gaps' },
  { key: 'GENERATING_RECOMMENDATIONS', label: 'Generating recommendations' },
  { key: 'GENERATING_PROJECTS', label: 'Suggesting project ideas' },
];

/* ------------------------------------------------------------------ */
/* Exact user-facing text required by the specification                */
/* ------------------------------------------------------------------ */

export const AI_NOTICE = 'Suggestions are generated by AI. You are responsible for the accuracy of your resume.';
export const LAYOUT_NOTICE =
  'The original resume layout is not preserved. The updated resume uses a standard single-column layout.';
export const STALE_LABEL = 'Out of Date';
export const STALE_MESSAGE = 'Your source information changed. Run the analysis again to update these results.';
export const ACCEPT_AFFIRMATION = 'This accurately represents my experience';
export const COMPLETE_AFFIRMATION = 'I completed this project';
export const PROJECT_LABEL = 'Suggested - Not Completed';
export const NOTHING_MISSING_MESSAGE = 'Your resume already covers the relevant transcript content.';
export const NO_REQUIREMENTS_MESSAGE =
  'No requirements were found in this job posting. Add a requirement or use a different posting before running the analysis.';

/* ------------------------------------------------------------------ */
/* Request schemas                                                     */
/* ------------------------------------------------------------------ */

const trimmed = (max: number, what: string) =>
  z
    .string({ required_error: `${what} is required.` })
    .trim()
    .min(1, `${what} cannot be blank.`)
    .max(max, `${what} must be ${max} characters or fewer.`);

export const resumeEntryCreateSchema = z.object({
  section: z.enum(RESUME_SECTIONS),
  text: trimmed(MAX_ENTRY_CHARS, 'Entry text'),
});
export const resumeEntryUpdateSchema = resumeEntryCreateSchema.partial().refine((v) => Object.keys(v).length > 0, {
  message: 'Nothing to update.',
});

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const courseCreateSchema = z.object({
  code: trimmed(20, 'Course code'),
  title: trimmed(120, 'Course title'),
  units: z
    .union([z.number(), z.string().trim()])
    .nullish()
    .transform((v) => (v === null || v === undefined || v === '' ? null : Number(v)))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 30), 'Units must be a number from 0 to 30.'),
  term: optionalText(40),
  grade: optionalText(10),
});
export const courseUpdateSchema = courseCreateSchema.partial().refine((v) => Object.keys(v).length > 0, {
  message: 'Nothing to update.',
});

export const requirementCreateSchema = z.object({
  text: trimmed(MAX_REQUIREMENT_CHARS, 'Requirement'),
  priority: z.enum(PRIORITIES),
});
export const requirementUpdateSchema = requirementCreateSchema.partial().refine((v) => Object.keys(v).length > 0, {
  message: 'Nothing to update.',
});

export const jobPasteSchema = z.object({ text: z.string() });
export const jobUpdateSchema = z.object({ title: optionalText(150), company: optionalText(150) });

export const recommendationPatchSchema = z.object({
  status: z.enum(REC_STATUSES).optional(),
  /** Must be true to accept (FR-32). */
  affirmed: z.boolean().optional(),
  wording: z.string().optional(),
});

export const projectPatchSchema = z.object({
  status: z.enum(PROJECT_STATUSES).optional(),
  /** Must be true to mark Completed (FR-34). */
  confirmed: z.boolean().optional(),
  description: z.string().optional(),
});

/* ------------------------------------------------------------------ */
/* Updated resume document                                             */
/* ------------------------------------------------------------------ */

/** Longest section heading or sub-label in the updated resume (the preview fields use it as maxLength). */
export const MAX_RESUME_LABEL_CHARS = 80;
/** Most header lines in the updated resume, and most resume entries a student can put in one section. */
export const MAX_RESUME_LIST_LINES = 200;
/**
 * Most items per section in the updated resume. The builder appends accepted recommendations and completed
 * projects to up to MAX_RESUME_LIST_LINES original entries, so this leaves headroom for those additions (FR-38).
 */
export const MAX_RESUME_SECTION_ITEMS = 1000;

export const resumeItemSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().max(MAX_ENTRY_CHARS, `Each resume line must be ${MAX_ENTRY_CHARS} characters or fewer.`),
  /** True for items added by Resume Tuner (highlighted in the preview). */
  added: z.boolean(),
  /** Optional sub-label; consecutive items with the same group render under it (e.g. "Relevant Coursework"). Blank prints nothing. */
  group: z.string().max(MAX_RESUME_LABEL_CHARS, `A sub-label must be ${MAX_RESUME_LABEL_CHARS} characters or fewer.`).optional(),
  source: z.object({ type: z.enum(['RECOMMENDATION', 'PROJECT']), id: z.string() }).optional(),
});
export type ResumeItem = z.infer<typeof resumeItemSchema>;

export const resumeSectionSchema = z.object({
  id: z.string().min(1).max(80),
  key: z.enum(['EDUCATION', 'SKILLS', 'PROJECTS', 'EXPERIENCE', 'OTHER']),
  heading: z
    .string()
    .trim()
    .min(1, 'A section heading cannot be blank.')
    .max(MAX_RESUME_LABEL_CHARS, `A section heading must be ${MAX_RESUME_LABEL_CHARS} characters or fewer.`),
  /** True when Resume Tuner created this section because the original had none. */
  created: z.boolean(),
  items: z.array(resumeItemSchema).max(MAX_RESUME_SECTION_ITEMS, `A section can hold at most ${MAX_RESUME_SECTION_ITEMS} lines.`),
});
export type ResumeSection = z.infer<typeof resumeSectionSchema>;

export const resumeDocumentSchema = z.object({
  /** Name and contact lines, top of the page. */
  // The builder copies every HEADER entry, so this limit must cover what it can produce (FR-38).
  header: z
    .array(z.string().max(MAX_ENTRY_CHARS, `Each name and contact line must be ${MAX_ENTRY_CHARS} characters or fewer.`))
    .max(MAX_RESUME_LIST_LINES, `The name and contact area can hold at most ${MAX_RESUME_LIST_LINES} lines.`),
  sections: z.array(resumeSectionSchema).max(12, 'The resume can hold at most 12 sections.'),
});
export type ResumeDocument = z.infer<typeof resumeDocumentSchema>;

export const updatedResumePatchSchema = z.object({ content: resumeDocumentSchema });

export interface ChangeItem {
  kind: 'ADDED_ITEM' | 'CREATED_SECTION' | 'SKIPPED_DUPLICATE';
  /** Section heading the change applies to. */
  section: string;
  text: string;
  sourceType?: 'RECOMMENDATION' | 'PROJECT';
  sourceId?: string;
}

/* ------------------------------------------------------------------ */
/* DTOs returned by the API                                            */
/* ------------------------------------------------------------------ */

export interface ApiErrorBody {
  code: string;
  /** What happened, in plain language. */
  message: string;
  /** What the student can do next. */
  action: string;
}
export interface ApiErrorResponse {
  error: ApiErrorBody;
}

export interface DocumentDTO {
  id: string;
  kind: DocumentKind;
  source: 'UPLOAD' | 'PASTE';
  originalName: string | null;
  mimeType: string;
  sizeBytes: number;
  updatedAt: string;
  /** Pasted job text only: how many characters are saved (after privacy filtering). */
  textLength?: number | null;
}

export interface ResumeEntryDTO {
  id: string;
  section: ResumeSectionKey;
  text: string;
  position: number;
  origin: 'EXTRACTED' | 'USER';
}

export interface CourseDTO {
  id: string;
  code: string;
  title: string;
  units: number | null;
  term: string | null;
  grade: string | null;
  status: CourseStatus;
  position: number;
  origin: 'EXTRACTED' | 'USER';
}

export interface RequirementDTO {
  id: string;
  text: string;
  priority: Priority;
  position: number;
  origin: 'EXTRACTED' | 'USER';
}

export interface JobDTO {
  id: string;
  title: string | null;
  company: string | null;
  requirements: RequirementDTO[];
}

export type ReadinessGap = 'RESUME' | 'TRANSCRIPT' | 'JOB_POSTING' | 'REQUIREMENTS';
export interface ReadinessDTO {
  canRun: boolean;
  missing: ReadinessGap[];
  /** Why Run Analysis is unavailable, or a short "ready" line. */
  message: string;
}

export interface AnalysisSummaryDTO {
  id: string;
  status: AnalysisStatus;
  stale: boolean;
  startedAt: string;
  completedAt: string | null;
  error: ApiErrorBody | null;
}

export interface WorkspaceDTO {
  sessionId: string;
  documents: { resume: DocumentDTO | null; transcript: DocumentDTO | null; job: DocumentDTO | null };
  resumeEntries: ResumeEntryDTO[];
  courses: CourseDTO[];
  job: JobDTO | null;
  readiness: ReadinessDTO;
  analysis: AnalysisSummaryDTO | null;
  /** heuristic | anthropic | mock */
  aiProvider: string;
}

export interface MatchResultDTO {
  id: string;
  requirementId: string | null;
  requirementText: string;
  priority: Priority;
  status: MatchStatus;
  reason: string;
  evidenceType: 'RESUME_ENTRY' | 'COURSE' | null;
  evidenceText: string | null;
}

export type StatusCounts = Record<MatchStatus, number>;
export interface SummaryCountsDTO {
  required: StatusCounts;
  preferred: StatusCounts;
}

export interface MissingItemDTO {
  id: string;
  type: MissingType;
  name: string;
  courseLabel: string;
  requirementTexts: string[];
  coversRequired: boolean;
}

export interface EvidenceDTO {
  type: 'COURSE' | 'RESUME_ENTRY';
  label: string;
}

export interface RecommendationDTO {
  id: string;
  missingItemId: string;
  itemName: string;
  itemType: MissingType;
  section: RecSection;
  suggestedWording: string;
  wording: string;
  evidence: EvidenceDTO[];
  requirementTexts: string[];
  status: RecStatus;
  coversRequired: boolean;
  coverageCount: number;
  relevanceScore: number;
  rank: number;
}

export interface ProjectIdeaDTO {
  id: string;
  title: string;
  description: string;
  courseLabels: string[];
  requirementTexts: string[];
  effort: Effort;
  status: ProjectStatus;
  completedDescription: string | null;
  /** "Suggested - Not Completed" until the student confirms completion. */
  label: string;
}

export interface ReviewCountsDTO {
  recommendations: Record<RecStatus, number>;
  projects: Record<ProjectStatus, number>;
}

export interface AnalysisStepDTO {
  key: AnalysisStatus;
  label: string;
  state: 'DONE' | 'IN_PROGRESS' | 'WAITING' | 'FAILED';
}

export interface AnalysisDTO extends AnalysisSummaryDTO {
  provider: string;
  steps: AnalysisStepDTO[];
  summary: SummaryCountsDTO;
  matches: MatchResultDTO[];
  missingItems: MissingItemDTO[];
  /** Requirements with status Not Found, listed separately (FR-22). */
  gaps: MatchResultDTO[];
  nothingMissing: boolean;
  recommendations: RecommendationDTO[];
  projectIdeas: ProjectIdeaDTO[];
  projectNote: string | null;
  counts: ReviewCountsDTO;
  /** FR-36: at least one Accepted recommendation or Completed project, and not stale. */
  canCreateResume: boolean;
}

export interface UpdatedResumeDTO {
  id: string;
  content: ResumeDocument;
  changes: ChangeItem[];
  /** True when approvals changed after this resume was created. */
  outOfSync: boolean;
  updatedAt: string;
}

export interface ExtractedDTO {
  documents: WorkspaceDTO['documents'];
  resumeEntries: ResumeEntryDTO[];
  courses: CourseDTO[];
  job: JobDTO | null;
}
