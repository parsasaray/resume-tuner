/**
 * Typed browser client for the Resume Tuner API.
 * Every failure is thrown as an ApiError carrying a plain-language message and next action.
 */
import { NETWORK_ERROR } from '../errors';
import type {
  AnalysisDTO,
  ApiErrorBody,
  CourseDTO,
  DocumentDTO,
  JobDTO,
  Priority,
  ProjectIdeaDTO,
  ProjectStatus,
  RecStatus,
  RecommendationDTO,
  RequirementDTO,
  ResumeDocument,
  ResumeEntryDTO,
  ResumeSectionKey,
  UpdatedResumeDTO,
  WorkspaceDTO,
} from '../types';

export class ApiError extends Error {
  readonly code: string;
  readonly action: string;
  readonly status: number;

  constructor(body: ApiErrorBody, status: number) {
    super(body.message);
    this.name = 'ApiError';
    this.code = body.code;
    this.action = body.action;
    this.status = status;
  }

  toBody(): ApiErrorBody {
    return { code: this.code, message: this.message, action: this.action };
  }
}

/** Converts anything thrown into the { message, action } pair shown to the student. */
export function toErrorBody(error: unknown): ApiErrorBody {
  if (error instanceof ApiError) return error.toBody();
  return NETWORK_ERROR;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(NETWORK_ERROR, 0);
  }
  if (response.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const body = (payload as { error?: ApiErrorBody } | null)?.error;
    throw new ApiError(
      body ?? {
        code: 'UNEXPECTED',
        message: 'Something went wrong and the action was not completed.',
        action: 'Try again. If it keeps happening, reload the page.',
      },
      response.status,
    );
  }
  return payload as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

function fileForm(file: File): RequestInit {
  const form = new FormData();
  form.append('file', file);
  return { method: 'POST', body: form };
}

export interface CourseInput {
  code: string;
  title: string;
  units?: number | string | null;
  term?: string | null;
  grade?: string | null;
}

export const api = {
  /* session */
  /** Creates the session if needed and returns the whole workspace. */
  startSession: () => request<WorkspaceDTO>('/api/session', json('POST')),
  getWorkspace: () => request<WorkspaceDTO>('/api/session'),
  deleteMyData: () => request<{ deleted: true }>('/api/session', { method: 'DELETE' }),

  /* documents */
  uploadResume: (file: File) =>
    request<{ document: DocumentDTO; entries: ResumeEntryDTO[] }>('/api/documents/resume', fileForm(file)),
  uploadTranscript: (file: File) =>
    request<{ document: DocumentDTO; courses: CourseDTO[] }>('/api/documents/transcript', fileForm(file)),
  uploadJobFile: (file: File) => request<{ document: DocumentDTO; job: JobDTO }>('/api/documents/job', fileForm(file)),
  pasteJobText: (text: string) =>
    request<{ document: DocumentDTO; job: JobDTO }>('/api/documents/job', json('POST', { text })),

  /* resume entries */
  createResumeEntry: (input: { section: ResumeSectionKey; text: string }) =>
    request<{ entry: ResumeEntryDTO }>('/api/resume-entries', json('POST', input)),
  updateResumeEntry: (id: string, input: { section?: ResumeSectionKey; text?: string }) =>
    request<{ entry: ResumeEntryDTO }>(`/api/resume-entries/${id}`, json('PATCH', input)),
  deleteResumeEntry: (id: string) => request<{ deleted: true }>(`/api/resume-entries/${id}`, { method: 'DELETE' }),

  /* courses */
  createCourse: (input: CourseInput) => request<{ course: CourseDTO }>('/api/courses', json('POST', input)),
  updateCourse: (id: string, input: Partial<CourseInput>) =>
    request<{ course: CourseDTO }>(`/api/courses/${id}`, json('PATCH', input)),
  deleteCourse: (id: string) => request<{ deleted: true }>(`/api/courses/${id}`, { method: 'DELETE' }),

  /* job posting and requirements */
  updateJob: (input: { title?: string | null; company?: string | null }) =>
    request<{ job: JobDTO }>('/api/job', json('PATCH', input)),
  createRequirement: (input: { text: string; priority: Priority }) =>
    request<{ requirement: RequirementDTO }>('/api/requirements', json('POST', input)),
  updateRequirement: (id: string, input: { text?: string; priority?: Priority }) =>
    request<{ requirement: RequirementDTO }>(`/api/requirements/${id}`, json('PATCH', input)),
  deleteRequirement: (id: string) => request<{ deleted: true }>(`/api/requirements/${id}`, { method: 'DELETE' }),

  /* analysis */
  startAnalysis: () => request<{ analysis: AnalysisDTO }>('/api/analysis', json('POST')),
  getAnalysis: () => request<{ analysis: AnalysisDTO | null }>('/api/analysis'),

  /* review */
  updateRecommendation: (id: string, input: { status?: RecStatus; affirmed?: boolean; wording?: string }) =>
    request<{ recommendation: RecommendationDTO }>(`/api/recommendations/${id}`, json('PATCH', input)),
  updateProject: (id: string, input: { status?: ProjectStatus; confirmed?: boolean; description?: string }) =>
    request<{ project: ProjectIdeaDTO }>(`/api/projects/${id}`, json('PATCH', input)),
  regenerateProjects: () =>
    request<{ projectIdeas: ProjectIdeaDTO[]; projectNote: string | null }>('/api/projects/regenerate', json('POST')),

  /* updated resume */
  createUpdatedResume: () => request<{ updatedResume: UpdatedResumeDTO }>('/api/updated-resume', json('POST')),
  getUpdatedResume: () => request<{ updatedResume: UpdatedResumeDTO | null }>('/api/updated-resume'),
  saveUpdatedResume: (content: ResumeDocument) =>
    request<{ updatedResume: UpdatedResumeDTO }>('/api/updated-resume', json('PATCH', { content })),
};

export const DOWNLOAD_URLS = {
  docx: '/api/updated-resume/docx',
  pdf: '/api/updated-resume/pdf',
  originalResume: '/api/documents/resume/original',
} as const;
