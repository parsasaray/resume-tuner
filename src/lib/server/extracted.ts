/**
 * Editing extracted data: resume entries (FR-4), courses (FR-8), the job
 * posting and its requirements (FR-12). Every real change marks the analysis
 * Out of Date (FR-41); saving the same values again does not.
 */
import type { z } from 'zod';
import { prisma } from '../db';
import { errors } from '../errors';
import { gradeToStatus, normalizeGrade } from '../parsing';
import type {
  courseCreateSchema,
  courseUpdateSchema,
  jobUpdateSchema,
  requirementCreateSchema,
  requirementUpdateSchema,
  resumeEntryCreateSchema,
  resumeEntryUpdateSchema,
} from '../types';
import { MAX_RESUME_LIST_LINES, type CourseDTO, type JobDTO, type RequirementDTO, type ResumeEntryDTO } from '../types';
import { toCourseDTO, toEntryDTO, toJobDTO, toRequirementDTO } from './dto';
import { markStale } from './stale';

type EntryCreate = z.output<typeof resumeEntryCreateSchema>;
type EntryUpdate = z.output<typeof resumeEntryUpdateSchema>;
type CourseCreate = z.output<typeof courseCreateSchema>;
type CourseUpdate = z.output<typeof courseUpdateSchema>;
type RequirementCreate = z.output<typeof requirementCreateSchema>;
type RequirementUpdate = z.output<typeof requirementUpdateSchema>;
type JobUpdate = Partial<z.output<typeof jobUpdateSchema>>;

/** Only the keys whose value differs from the current row. */
function changedFields<T extends object>(current: T, patch: Partial<T>): Partial<T> {
  const changes: Partial<T> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const value = patch[key];
    if (value !== undefined && value !== current[key]) changes[key] = value;
  }
  return changes;
}

async function nextPosition(count: Promise<{ _max: { position: number | null } }>): Promise<number> {
  const result = await count;
  return (result._max.position ?? -1) + 1;
}

/* ---------- resume entries ---------- */

/** The updated resume holds at most MAX_RESUME_LIST_LINES header lines, so the HEADER section is capped too. */
async function requireHeaderRoom(sessionId: string): Promise<void> {
  const count = await prisma.resumeEntry.count({ where: { sessionId, section: 'HEADER' } });
  if (count >= MAX_RESUME_LIST_LINES) {
    throw errors.validation(
      `The name and contact section can hold at most ${MAX_RESUME_LIST_LINES} lines.`,
      'Remove a name and contact line, or put this text in another section.',
    );
  }
}

/** Every other section is capped at MAX_RESUME_LIST_LINES entries too, so the updated resume can always hold it. */
async function requireSectionRoom(sessionId: string, section: string): Promise<void> {
  if (section === 'HEADER') return requireHeaderRoom(sessionId);
  const count = await prisma.resumeEntry.count({ where: { sessionId, section: section as EntryCreate['section'] } });
  if (count >= MAX_RESUME_LIST_LINES) {
    throw errors.validation(
      `A resume section can hold at most ${MAX_RESUME_LIST_LINES} lines.`,
      'Remove a line from this section, or put this text in another section.',
    );
  }
}

export async function createResumeEntry(sessionId: string, input: EntryCreate): Promise<ResumeEntryDTO> {
  await requireSectionRoom(sessionId, input.section);
  const position = await nextPosition(prisma.resumeEntry.aggregate({ where: { sessionId }, _max: { position: true } }));
  const entry = await prisma.$transaction(async (tx) => {
    const created = await tx.resumeEntry.create({ data: { sessionId, ...input, position, origin: 'USER' } });
    await markStale(sessionId, tx);
    return created;
  });
  return toEntryDTO(entry);
}

async function findEntry(sessionId: string, id: string) {
  const entry = await prisma.resumeEntry.findFirst({ where: { id, sessionId } });
  if (!entry) throw errors.notFound('resume entry');
  return entry;
}

export async function updateResumeEntry(sessionId: string, id: string, patch: EntryUpdate): Promise<ResumeEntryDTO> {
  const entry = await findEntry(sessionId, id);
  const changes = changedFields(entry, patch);
  if (Object.keys(changes).length === 0) return toEntryDTO(entry); // a no-op edit keeps the analysis current
  if (changes.section !== undefined) await requireSectionRoom(sessionId, changes.section);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.resumeEntry.update({ where: { id }, data: changes });
    await markStale(sessionId, tx);
    return row;
  });
  return toEntryDTO(updated);
}

export async function deleteResumeEntry(sessionId: string, id: string): Promise<void> {
  await findEntry(sessionId, id);
  await prisma.$transaction(async (tx) => {
    await tx.resumeEntry.delete({ where: { id } });
    await markStale(sessionId, tx);
  });
}

/* ---------- courses ---------- */

export async function createCourse(sessionId: string, input: CourseCreate): Promise<CourseDTO> {
  const position = await nextPosition(prisma.course.aggregate({ where: { sessionId }, _max: { position: true } }));
  const grade = normalizeGrade(input.grade);
  const course = await prisma.$transaction(async (tx) => {
    const created = await tx.course.create({
      data: {
        sessionId,
        code: input.code,
        title: input.title,
        units: input.units,
        term: input.term,
        grade,
        status: gradeToStatus(grade), // FR-6: status always follows the grade
        position,
        origin: 'USER',
      },
    });
    await markStale(sessionId, tx);
    return created;
  });
  return toCourseDTO(course);
}

async function findCourse(sessionId: string, id: string) {
  const course = await prisma.course.findFirst({ where: { id, sessionId } });
  if (!course) throw errors.notFound('course');
  return course;
}

export async function updateCourse(sessionId: string, id: string, patch: CourseUpdate): Promise<CourseDTO> {
  const course = await findCourse(sessionId, id);
  const normalized = { ...patch, grade: patch.grade === undefined ? undefined : normalizeGrade(patch.grade) };
  const changes = changedFields(course, normalized);
  if (Object.keys(changes).length === 0) return toCourseDTO(course);
  const grade = changes.grade !== undefined ? changes.grade : course.grade;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.course.update({ where: { id }, data: { ...changes, status: gradeToStatus(grade) } });
    await markStale(sessionId, tx);
    return row;
  });
  return toCourseDTO(updated);
}

export async function deleteCourse(sessionId: string, id: string): Promise<void> {
  await findCourse(sessionId, id);
  await prisma.$transaction(async (tx) => {
    await tx.course.delete({ where: { id } });
    await markStale(sessionId, tx);
  });
}

/* ---------- job posting and requirements ---------- */

async function requireJob(sessionId: string) {
  const job = await prisma.jobPosting.findUnique({ where: { sessionId } });
  if (!job) {
    throw errors.validation('There is no job posting yet.', 'Paste or upload a job posting first, then add requirements.');
  }
  return job;
}

export async function updateJob(sessionId: string, patch: JobUpdate): Promise<JobDTO> {
  const job = await requireJob(sessionId);
  const changes = changedFields(job, patch);
  const row =
    Object.keys(changes).length === 0
      ? job
      : await prisma.$transaction(async (tx) => {
          const updated = await tx.jobPosting.update({ where: { id: job.id }, data: changes });
          await markStale(sessionId, tx);
          return updated;
        });
  const requirements = await prisma.requirement.findMany({ where: { jobPostingId: job.id } });
  return toJobDTO(row, requirements);
}

export async function createRequirement(sessionId: string, input: RequirementCreate): Promise<RequirementDTO> {
  const job = await requireJob(sessionId);
  const position = await nextPosition(
    prisma.requirement.aggregate({ where: { jobPostingId: job.id }, _max: { position: true } }),
  );
  const requirement = await prisma.$transaction(async (tx) => {
    const created = await tx.requirement.create({
      data: { sessionId, jobPostingId: job.id, text: input.text, priority: input.priority, position, origin: 'USER' },
    });
    await markStale(sessionId, tx);
    return created;
  });
  return toRequirementDTO(requirement);
}

async function findRequirement(sessionId: string, id: string) {
  const requirement = await prisma.requirement.findFirst({ where: { id, sessionId } });
  if (!requirement) throw errors.notFound('requirement');
  return requirement;
}

export async function updateRequirement(sessionId: string, id: string, patch: RequirementUpdate): Promise<RequirementDTO> {
  const requirement = await findRequirement(sessionId, id);
  const changes = changedFields(requirement, patch);
  if (Object.keys(changes).length === 0) return toRequirementDTO(requirement);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.requirement.update({ where: { id }, data: changes });
    await markStale(sessionId, tx);
    return row;
  });
  return toRequirementDTO(updated);
}

export async function deleteRequirement(sessionId: string, id: string): Promise<void> {
  await findRequirement(sessionId, id);
  await prisma.$transaction(async (tx) => {
    await tx.requirement.delete({ where: { id } });
    await markStale(sessionId, tx);
  });
}
