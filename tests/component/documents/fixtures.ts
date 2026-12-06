import type { DocumentDTO, JobDTO, ReadinessDTO, WorkspaceDTO } from '@/lib/types';

export function doc(kind: DocumentDTO['kind'], name: string | null, source: DocumentDTO['source'] = 'UPLOAD'): DocumentDTO {
  return {
    id: `doc-${kind}`,
    kind,
    source,
    originalName: name,
    mimeType: 'application/pdf',
    sizeBytes: 1000,
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

export const READY: ReadinessDTO = { canRun: true, missing: [], message: 'Ready to run the analysis.' };

export const baselineJob: JobDTO = {
  id: 'job-1',
  title: 'Embedded Software Intern',
  company: 'Acme Devices',
  requirements: [
    { id: 'req-1', text: 'Python', priority: 'REQUIRED', position: 0, origin: 'EXTRACTED' },
    { id: 'req-2', text: 'PCB design', priority: 'PREFERRED', position: 1, origin: 'EXTRACTED' },
  ],
};

/** A complete workspace for resume_A + transcript_A + job_A. Override parts per test. */
export function makeWorkspace(overrides: Partial<WorkspaceDTO> = {}): WorkspaceDTO {
  return {
    sessionId: 's1',
    documents: {
      resume: doc('RESUME', 'resume_A.pdf'),
      transcript: doc('TRANSCRIPT', 'transcript_A.pdf'),
      job: doc('JOB_POSTING', 'job_A.txt'),
    },
    resumeEntries: [
      { id: 'e-h', section: 'HEADER', text: 'Alex Chen', position: 0, origin: 'EXTRACTED' },
      { id: 'e-1', section: 'SKILLS', text: 'Python', position: 1, origin: 'EXTRACTED' },
      { id: 'e-2', section: 'OTHER', text: 'IEEE Member', position: 2, origin: 'EXTRACTED' },
    ],
    courses: [
      {
        id: 'c-1',
        code: 'CMPE 146',
        title: 'Embedded Systems',
        units: 3,
        term: 'Fall 2026',
        grade: 'A',
        status: 'COMPLETED',
        position: 0,
        origin: 'EXTRACTED',
      },
      {
        id: 'c-2',
        code: 'MATH 30',
        title: 'Calculus',
        units: 3,
        term: 'Spring 2025',
        grade: 'F',
        status: 'NOT_CREDITED',
        position: 1,
        origin: 'EXTRACTED',
      },
    ],
    job: baselineJob,
    readiness: READY,
    analysis: null,
    aiProvider: 'heuristic',
    ...overrides,
  };
}
