/**
 * Database rows to API DTOs. List columns are JSON text in SQLite; they are
 * parsed here and nowhere else.
 */
import type { Course, Document, JobPosting, ProjectIdea, Recommendation, Requirement, ResumeEntry, MissingItem, MatchResult } from '@prisma/client';
import {
  PROJECT_LABEL,
  PROJECT_STATUS_LABELS,
  type CourseDTO,
  type CourseStatus,
  type DocumentDTO,
  type DocumentKind,
  type Effort,
  type EvidenceDTO,
  type JobDTO,
  type MatchResultDTO,
  type MatchStatus,
  type MissingItemDTO,
  type MissingType,
  type Priority,
  type ProjectIdeaDTO,
  type ProjectStatus,
  type RecSection,
  type RecStatus,
  type RecommendationDTO,
  type RequirementDTO,
  type ResumeEntryDTO,
  type ResumeSectionKey,
} from '../types';

type Origin = 'EXTRACTED' | 'USER';

/** Parses a JSON list column; a damaged value reads as an empty list. */
export function parseList<T = string>(value: string | null | undefined): T[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** `savedText` is the stored job text, used to report the length of a pasted posting. */
export function toDocumentDTO(doc: Document, savedText?: string | null): DocumentDTO {
  return {
    id: doc.id,
    kind: doc.kind as DocumentKind,
    source: doc.source as DocumentDTO['source'],
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    updatedAt: doc.updatedAt.toISOString(),
    ...(doc.source === 'PASTE' && typeof savedText === 'string' ? { textLength: savedText.length } : {}),
  };
}

export function toEntryDTO(entry: ResumeEntry): ResumeEntryDTO {
  return {
    id: entry.id,
    section: entry.section as ResumeSectionKey,
    text: entry.text,
    position: entry.position,
    origin: entry.origin as Origin,
  };
}

export function toCourseDTO(course: Course): CourseDTO {
  return {
    id: course.id,
    code: course.code,
    title: course.title,
    units: course.units,
    term: course.term,
    grade: course.grade,
    status: course.status as CourseStatus,
    position: course.position,
    origin: course.origin as Origin,
  };
}

export function toRequirementDTO(requirement: Requirement): RequirementDTO {
  return {
    id: requirement.id,
    text: requirement.text,
    priority: requirement.priority as Priority,
    position: requirement.position,
    origin: requirement.origin as Origin,
  };
}

export function toJobDTO(job: JobPosting, requirements: Requirement[]): JobDTO {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    requirements: [...requirements].sort((a, b) => a.position - b.position).map(toRequirementDTO),
  };
}

export function toMatchDTO(match: MatchResult): MatchResultDTO {
  return {
    id: match.id,
    requirementId: match.requirementId,
    requirementText: match.requirementText,
    priority: match.priority as Priority,
    status: match.status as MatchStatus,
    reason: match.reason,
    evidenceType: match.evidenceType as MatchResultDTO['evidenceType'],
    evidenceText: match.evidenceText,
  };
}

export function toMissingItemDTO(item: MissingItem): MissingItemDTO {
  return {
    id: item.id,
    type: item.type as MissingType,
    name: item.name,
    courseLabel: item.courseLabel,
    requirementTexts: parseList(item.requirementTexts),
    coversRequired: item.coversRequired,
  };
}

export function toRecommendationDTO(rec: Recommendation & { missingItem: MissingItem }): RecommendationDTO {
  return {
    id: rec.id,
    missingItemId: rec.missingItemId,
    itemName: rec.missingItem.name,
    itemType: rec.missingItem.type as MissingType,
    section: rec.section as RecSection,
    suggestedWording: rec.suggestedWording,
    wording: rec.wording,
    evidence: parseList<EvidenceDTO>(rec.evidence),
    requirementTexts: parseList(rec.missingItem.requirementTexts),
    status: rec.status as RecStatus,
    coversRequired: rec.coversRequired,
    coverageCount: rec.coverageCount,
    relevanceScore: rec.relevanceScore,
    rank: rec.rank,
  };
}

export function toProjectDTO(idea: ProjectIdea): ProjectIdeaDTO {
  const status = idea.status as ProjectStatus;
  return {
    id: idea.id,
    title: idea.title,
    description: idea.description,
    courseLabels: parseList(idea.courseLabels),
    requirementTexts: parseList(idea.requirementTexts),
    effort: idea.effort as Effort,
    status,
    completedDescription: idea.completedDescription,
    // FR-29: every idea is "Suggested - Not Completed" until the student confirms completion.
    label: status === 'COMPLETED' ? PROJECT_STATUS_LABELS.COMPLETED : PROJECT_LABEL,
  };
}
