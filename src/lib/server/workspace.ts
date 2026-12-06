/**
 * Read models for the Documents step: WorkspaceDTO, ReadinessDTO, ExtractedDTO.
 */
import { config } from '../config';
import { prisma } from '../db';
import { NO_REQUIREMENTS_MESSAGE, type ExtractedDTO, type ReadinessDTO, type ReadinessGap, type WorkspaceDTO } from '../types';
import { latestAnalysis, toSummaryDTO } from './analysisState';
import { toCourseDTO, toDocumentDTO, toEntryDTO, toJobDTO } from './dto';

const GAP_NAMES: Record<Exclude<ReadinessGap, 'REQUIREMENTS'>, string> = {
  RESUME: 'resume',
  TRANSCRIPT: 'unofficial transcript',
  JOB_POSTING: 'job posting',
};

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** FR-14: Run Analysis needs a resume, a transcript and a job posting with at least one requirement. */
export function readinessFrom(input: {
  hasResume: boolean;
  hasTranscript: boolean;
  hasJob: boolean;
  requirementCount: number;
}): ReadinessDTO {
  const missing: ReadinessGap[] = [];
  if (!input.hasResume) missing.push('RESUME');
  if (!input.hasTranscript) missing.push('TRANSCRIPT');
  if (!input.hasJob) missing.push('JOB_POSTING');
  // FR-13: a posting with no requirements blocks the analysis.
  if (input.hasJob && input.requirementCount === 0) missing.push('REQUIREMENTS');

  if (missing.length === 0) return { canRun: true, missing, message: 'Everything is in place. You can run the analysis.' };
  const documents = missing.filter((m): m is Exclude<ReadinessGap, 'REQUIREMENTS'> => m !== 'REQUIREMENTS');
  const message =
    documents.length > 0
      ? `Add your ${joinNames(documents.map((m) => GAP_NAMES[m]))} to run the analysis.`
      : NO_REQUIREMENTS_MESSAGE;
  return { canRun: false, missing, message };
}

export async function getReadiness(sessionId: string): Promise<ReadinessDTO> {
  const [documents, requirementCount] = await Promise.all([
    prisma.document.findMany({ where: { sessionId }, select: { kind: true } }),
    prisma.requirement.count({ where: { sessionId } }),
  ]);
  const kinds = new Set(documents.map((d) => d.kind));
  const job = await prisma.jobPosting.findUnique({ where: { sessionId }, select: { id: true } });
  return readinessFrom({
    hasResume: kinds.has('RESUME'),
    hasTranscript: kinds.has('TRANSCRIPT'),
    hasJob: kinds.has('JOB_POSTING') && !!job,
    requirementCount,
  });
}

export async function getExtracted(sessionId: string): Promise<ExtractedDTO> {
  const [documents, entries, courses, job] = await Promise.all([
    prisma.document.findMany({ where: { sessionId } }),
    prisma.resumeEntry.findMany({ where: { sessionId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
    prisma.course.findMany({ where: { sessionId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
    prisma.jobPosting.findUnique({ where: { sessionId }, include: { requirements: true } }),
  ]);
  const byKind = (kind: string) => {
    const doc = documents.find((d) => d.kind === kind);
    return doc ? toDocumentDTO(doc, kind === 'JOB_POSTING' ? job?.rawText : null) : null;
  };
  return {
    documents: { resume: byKind('RESUME'), transcript: byKind('TRANSCRIPT'), job: byKind('JOB_POSTING') },
    resumeEntries: entries.map(toEntryDTO),
    courses: courses.map(toCourseDTO),
    job: job ? toJobDTO(job, job.requirements) : null,
  };
}

export async function getWorkspace(sessionId: string): Promise<WorkspaceDTO> {
  const [extracted, readiness, analysis] = await Promise.all([
    getExtracted(sessionId),
    getReadiness(sessionId),
    latestAnalysis(sessionId),
  ]);
  return {
    sessionId,
    ...extracted,
    readiness,
    analysis: analysis ? toSummaryDTO(analysis) : null,
    aiProvider: config.aiProvider,
  };
}
