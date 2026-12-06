/**
 * Integration test helpers: call route handlers directly with NextRequest and
 * carry the session cookie between calls like a browser would.
 */
import { NextRequest } from 'next/server';
import { expect } from 'vitest';
import { readFixture } from '../fixtures/helpers';
import { setMockScenario } from '@/lib/ai';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { setAnalysisTimeoutOverride } from '@/lib/server/testControl';
import type { AnalysisDTO, ApiErrorBody, CourseDTO, JobDTO, ResumeEntryDTO, WorkspaceDTO } from '@/lib/types';

import * as sessionRoute from '@/app/api/session/route';
import * as resumeRoute from '@/app/api/documents/resume/route';
import * as resumeOriginalRoute from '@/app/api/documents/resume/original/route';
import * as transcriptRoute from '@/app/api/documents/transcript/route';
import * as jobDocRoute from '@/app/api/documents/job/route';
import * as extractedRoute from '@/app/api/extracted/route';
import * as entriesRoute from '@/app/api/resume-entries/route';
import * as entryRoute from '@/app/api/resume-entries/[id]/route';
import * as coursesRoute from '@/app/api/courses/route';
import * as courseRoute from '@/app/api/courses/[id]/route';
import * as jobRoute from '@/app/api/job/route';
import * as requirementsRoute from '@/app/api/requirements/route';
import * as requirementRoute from '@/app/api/requirements/[id]/route';
import * as analysisRoute from '@/app/api/analysis/route';
import * as analysisIdRoute from '@/app/api/analysis/[id]/route';
import * as recommendationRoute from '@/app/api/recommendations/[id]/route';
import * as projectRoute from '@/app/api/projects/[id]/route';
import * as regenerateRoute from '@/app/api/projects/regenerate/route';
import * as updatedResumeRoute from '@/app/api/updated-resume/route';
import * as docxRoute from '@/app/api/updated-resume/docx/route';
import * as pdfRoute from '@/app/api/updated-resume/pdf/route';
import * as testControlRoute from '@/app/api/test/control/route';

export const routes = {
  session: sessionRoute,
  resume: resumeRoute,
  resumeOriginal: resumeOriginalRoute,
  transcript: transcriptRoute,
  jobDoc: jobDocRoute,
  extracted: extractedRoute,
  entries: entriesRoute,
  entry: entryRoute,
  courses: coursesRoute,
  course: courseRoute,
  job: jobRoute,
  requirements: requirementsRoute,
  requirement: requirementRoute,
  analysis: analysisRoute,
  analysisId: analysisIdRoute,
  recommendation: recommendationRoute,
  project: projectRoute,
  regenerate: regenerateRoute,
  updatedResume: updatedResumeRoute,
  docx: docxRoute,
  pdf: pdfRoute,
  testControl: testControlRoute,
};

type Handler = (request: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response> | Response;

export interface Result<T = unknown> {
  status: number;
  body: T;
  /** Raw text of the body (for privacy scans). */
  text: string;
  headers: Headers;
}

export const PII = ['123456789', '2002-01-02', '100 Example Street'] as const;

/** A browser-like client: one cookie jar, every response body is remembered for privacy scans. */
export class Client {
  cookie: string | null = null;
  readonly bodies: string[] = [];

  private request(path: string, init: { method: string; json?: unknown; form?: FormData; headers?: Record<string, string> }) {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set('cookie', `rt_session=${this.cookie}`);
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    } else if (init.form) {
      body = init.form;
    }
    return new NextRequest(`http://localhost${path}`, { method: init.method, headers, body });
  }

  private remember(response: Response) {
    const setCookie = response.headers.get('set-cookie');
    const match = setCookie ? /rt_session=([^;]*)/.exec(setCookie) : null;
    if (match) this.cookie = match[1] ? match[1] : null;
  }

  async call<T = unknown>(
    handler: Handler,
    path: string,
    init: { method?: string; json?: unknown; form?: FormData; id?: string; headers?: Record<string, string> } = {},
  ): Promise<Result<T>> {
    const request = this.request(path, { method: init.method ?? 'GET', json: init.json, form: init.form, headers: init.headers });
    const response = await handler(request, { params: Promise.resolve({ id: init.id ?? '' }) });
    this.remember(response);
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) {
      const buffer = Buffer.from(await response.arrayBuffer());
      return { status: response.status, body: buffer as T, text: buffer.toString('latin1'), headers: response.headers };
    }
    const text = await response.text();
    this.bodies.push(text);
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T, text, headers: response.headers };
  }

  /* ---------- convenience wrappers ---------- */

  start() {
    return this.call<WorkspaceDTO>(routes.session.POST, '/api/session', { method: 'POST' });
  }
  workspace() {
    return this.call<WorkspaceDTO>(routes.session.GET, '/api/session');
  }
  upload<T = unknown>(kind: 'resume' | 'transcript' | 'job', fileName: string, buffer: Buffer, type = '') {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(buffer)], fileName, { type }));
    const handler = kind === 'resume' ? routes.resume.POST : kind === 'transcript' ? routes.transcript.POST : routes.jobDoc.POST;
    return this.call<T>(handler, `/api/documents/${kind}`, { method: 'POST', form });
  }
  uploadFixture<T = unknown>(kind: 'resume' | 'transcript' | 'job', name: string) {
    return this.upload<T>(kind, name, readFixture(name));
  }
  paste(text: string) {
    return this.call<{ document: unknown; job: JobDTO }>(routes.jobDoc.POST, '/api/documents/job', {
      method: 'POST',
      json: { text },
    });
  }
  startAnalysis() {
    return this.call<{ analysis: AnalysisDTO }>(routes.analysis.POST, '/api/analysis', { method: 'POST' });
  }
  analysis() {
    return this.call<{ analysis: AnalysisDTO | null }>(routes.analysis.GET, '/api/analysis');
  }
  /** Starts the analysis, waits for the background run, returns the finished analysis. */
  async runAnalysis(): Promise<AnalysisDTO> {
    const started = await this.startAnalysis();
    expect(started.status, started.text).toBe(202);
    await waitForAnalysisRun(started.body.analysis.id);
    const { body } = await this.analysis();
    return body.analysis as AnalysisDTO;
  }
  patchRecommendation(id: string, json: unknown) {
    return this.call<{ recommendation: { status: string; wording: string } }>(routes.recommendation.PATCH, `/api/recommendations/${id}`, {
      method: 'PATCH',
      json,
      id,
    });
  }
  patchProject(id: string, json: unknown) {
    return this.call<{ project: { status: string; completedDescription: string | null; label: string } }>(
      routes.project.PATCH,
      `/api/projects/${id}`,
      { method: 'PATCH', json, id },
    );
  }
  testControl(json: unknown) {
    return this.call(routes.testControl.POST, '/api/test/control', { method: 'POST', json });
  }
}

export interface Baseline {
  client: Client;
  entries: ResumeEntryDTO[];
  courses: CourseDTO[];
  job: JobDTO;
}

/** A session with resume_A.pdf, transcript_A.pdf and job_A.txt (or the given files). */
export async function setupBaseline(options: { resume?: string; transcript?: string; job?: string } = {}): Promise<Baseline> {
  const client = new Client();
  await client.start();
  const resume = await client.uploadFixture<{ entries: ResumeEntryDTO[] }>('resume', options.resume ?? 'resume_A.pdf');
  expect(resume.status, resume.text).toBe(200);
  const transcript = await client.uploadFixture<{ courses: CourseDTO[] }>('transcript', options.transcript ?? 'transcript_A.pdf');
  expect(transcript.status, transcript.text).toBe(200);
  const job = await client.uploadFixture<{ job: JobDTO }>('job', options.job ?? 'job_A.txt');
  expect(job.status, job.text).toBe(200);
  return { client, entries: resume.body.entries, courses: transcript.body.courses, job: job.body.job };
}

export function expectError(result: Result, status: number, code: string): ApiErrorBody {
  const body = result.body as { error?: ApiErrorBody };
  expect(result.status, result.text).toBe(status);
  expect(body.error?.code).toBe(code);
  expect(body.error?.message).toBeTruthy();
  expect(body.error?.action).toBeTruthy();
  return body.error as ApiErrorBody;
}

/** Restores the default test state between tests. */
export function resetTestState() {
  setMockScenario('normal');
  setAnalysisTimeoutOverride(null);
}

/** Every stored row of every table, as JSON text, for privacy scans. */
export async function dumpDatabase(): Promise<string> {
  const tables = await Promise.all([
    prisma.session.findMany(),
    prisma.document.findMany(),
    prisma.resumeEntry.findMany(),
    prisma.course.findMany(),
    prisma.jobPosting.findMany(),
    prisma.requirement.findMany(),
    prisma.analysis.findMany(),
    prisma.matchResult.findMany(),
    prisma.missingItem.findMany(),
    prisma.recommendation.findMany(),
    prisma.projectIdea.findMany(),
    prisma.updatedResume.findMany(),
  ]);
  // Machine-made values (random ids, token hashes, random stored file names, byte sizes) are
  // masked: they are not document content, and a random hex name such as "8b95112..." would
  // otherwise make a "this ZIP code is stored nowhere" check fail by chance.
  return JSON.stringify(tables, (key, value) =>
    typeof value !== 'object' && value !== null && MACHINE_KEYS.test(key) ? '<machine>' : value,
  );
}

const MACHINE_KEYS = /^(id|tokenHash|storedName|sizeBytes)$|Id$/;

export function byText<T extends { text: string }>(items: T[], text: string): T {
  const found = items.find((i) => i.text === text);
  if (!found) throw new Error(`No item with text "${text}" in ${JSON.stringify(items.map((i) => i.text))}`);
  return found;
}

export function byCode(courses: CourseDTO[], code: string): CourseDTO {
  const found = courses.find((c) => c.code === code);
  if (!found) throw new Error(`No course ${code}`);
  return found;
}
