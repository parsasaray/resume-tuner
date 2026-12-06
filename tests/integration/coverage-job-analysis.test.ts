/**
 * Coverage for FR-10 to FR-19 through the route handlers: job posting input and
 * limits, requirement editing, readiness, statuses, evidence, summary, progress,
 * failure, the 120-second time limit and retry without uploading again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_TEXT, makePaddedPdf, makeTextDocx, makeTextPdf } from '../fixtures/helpers';
import { prisma } from '@/lib/db';
import { waitForAnalysisRun } from '@/lib/server/analysis';
import { latestAnalysis, refreshTimedOut } from '@/lib/server/analysisState';
import { MAX_FILE_BYTES, NO_REQUIREMENTS_MESSAGE, type JobDTO, type RequirementDTO } from '@/lib/types';
import { Client, byText, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type JobUpload = { document: unknown; job: JobDTO };
type RequirementRes = { requirement: RequirementDTO };

function addRequirement(client: Client, text: string, priority: 'REQUIRED' | 'PREFERRED' = 'REQUIRED') {
  return client.call<RequirementRes>(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text, priority } });
}
function patchRequirement(client: Client, id: string, json: unknown) {
  return client.call<RequirementRes>(routes.requirement.PATCH, `/api/requirements/${id}`, { method: 'PATCH', json, id });
}
function deleteRequirement(client: Client, id: string) {
  return client.call(routes.requirement.DELETE, `/api/requirements/${id}`, { method: 'DELETE', id });
}

/** A valid UTF-8 job posting of exactly `bytes` bytes. */
function jobTextOfBytes(bytes: number): Buffer {
  const head = Buffer.from(`${FIXTURE_TEXT.job_B}\n`, 'utf8');
  return Buffer.concat([head, Buffer.alloc(bytes - head.length, 0x20)]);
}

describe('FR-10: job posting input and limits', () => {
  it('FR-10: a TXT job posting of exactly 10 MiB is accepted and parsed; 10 MiB + 1 byte is refused and the earlier posting is kept', async () => {
    const client = new Client();
    await client.start();
    const ok = await client.upload<JobUpload>('job', 'big.txt', jobTextOfBytes(MAX_FILE_BYTES));
    expect(ok.status, ok.text.slice(0, 300)).toBe(200);
    expect(ok.body.job.title).toBe('Python Intern');
    expect(ok.body.job.requirements.map((r) => [r.text, r.priority])).toEqual([['Python', 'REQUIRED']]);

    const tooBig = await client.upload('job', 'bigger.txt', jobTextOfBytes(MAX_FILE_BYTES + 1));
    expectError(tooBig, 413, 'FILE_TOO_LARGE');
    const ws = await client.workspace();
    expect(ws.body.job?.id).toBe(ok.body.job.id);
  });

  it('FR-10: a PDF job posting of exactly 10 MiB is accepted; 10 MiB + 1 byte is FILE_TOO_LARGE and the earlier posting is kept', async () => {
    const client = new Client();
    await client.start();
    const first = await client.uploadFixture<JobUpload>('job', 'job_A.txt');
    expect(first.status).toBe(200);
    const exact = await client.upload<JobUpload>('job', 'exact.pdf', await makePaddedPdf(MAX_FILE_BYTES));
    expect(exact.status, exact.text.slice(0, 300)).toBe(200);
    const over = await client.upload('job', 'over.pdf', await makePaddedPdf(MAX_FILE_BYTES + 1));
    const error = expectError(over, 413, 'FILE_TOO_LARGE');
    expect(error.message).toBe('This job posting file is larger than the 10 MB limit.');
    expect((await client.workspace()).body.job?.id).toBe(exact.body.job.id);
  });

  it('FR-10 (TC-013): exactly 20,000 pasted characters are stored whole; 20,001 are refused with the count and the 20,000 posting is kept', async () => {
    const client = new Client();
    await client.start();
    const head = 'Job title: Data Intern\nCompany: Example Co\nRequired: SQL; Python.\n';
    const exact = head + 'z'.repeat(20_000 - head.length);
    expect(exact.length).toBe(20_000);
    const ok = await client.paste(exact);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.job.requirements.map((r) => r.text)).toEqual(['SQL', 'Python']);

    const over = await client.paste(exact + 'z');
    const error = expectError(over, 400, 'JOB_TEXT_TOO_LONG');
    expect(error.message).toContain('20,001');
    expect(error.message).toContain('20,000');
    expect(error.action).toMatch(/previous job posting was kept/);
    const ws = await client.workspace();
    expect(ws.body.job?.id).toBe(ok.body.job.id);
    expect(ws.body.documents.job?.source).toBe('PASTE');
  });

  // Reviewed and not a defect: FR-10 / TC-013 say "20,000 characters" without defining a character.
  // The server and the on-screen counter (UploadCards) both count UTF-16 code units, so what the
  // student sees always matches what is enforced. This pins that one consistent measure.
  it('FR-10: the limit counts the same units as the on-screen counter, also for emoji and math letters', async () => {
    const client = new Client();
    await client.start();
    const head = 'Job title: Math Intern\nRequired: Python.\n\n'; // 42 units
    const exact = head + '\u{1D465}'.repeat((20_000 - head.length) / 2); // one math letter = two UTF-16 units
    expect(exact.length).toBe(20_000);
    const ok = await client.paste(exact);
    expect(ok.status, ok.text.slice(0, 300)).toBe(200);
    expectError(await client.paste(exact + '\u{1D465}'), 400, 'JOB_TEXT_TOO_LONG');
    expect((await client.workspace()).body.job?.id).toBe(ok.body.job.id);
  });

  it('FR-10: a blank paste is refused with JOB_TEXT_EMPTY and a next action; the earlier posting is kept', async () => {
    const client = new Client();
    await client.start();
    const first = await client.paste(FIXTURE_TEXT.job_A);
    const error = expectError(await client.paste('\n\t   \n'), 400, 'JOB_TEXT_EMPTY');
    expect(error.action).toMatch(/Paste|upload/);
    expect((await client.workspace()).body.job?.id).toBe(first.body.job.id);
  });

  it('FR-10: a DOCX and a PDF job posting built at test time are parsed the same as the pasted text (TC-012)', async () => {
    const client = new Client();
    await client.start();
    for (const [name, buffer] of [
      ['job.docx', await makeTextDocx(FIXTURE_TEXT.job_oneLine)],
      ['job.pdf', await makeTextPdf(FIXTURE_TEXT.job_oneLine)],
    ] as const) {
      const res = await client.upload<JobUpload>('job', name, buffer);
      expect(res.status, res.text).toBe(200);
      expect(res.body.job.requirements.map((r) => [r.text, r.priority])).toEqual([
        ['Python', 'REQUIRED'],
        ['SQL', 'PREFERRED'],
        ['Linux', 'PREFERRED'],
        ['Git', 'PREFERRED'],
      ]);
    }
  });
});

describe('FR-12: editing requirements', () => {
  it('FR-12: switching only the priority keeps the text; switching back works too', async () => {
    const { client, job } = await setupBaseline();
    const python = byText(job.requirements, 'Python');
    const toPreferred = await patchRequirement(client, python.id, { priority: 'PREFERRED' });
    expect(toPreferred.status).toBe(200);
    expect(toPreferred.body.requirement).toMatchObject({ text: 'Python', priority: 'PREFERRED' });
    const back = await patchRequirement(client, python.id, { priority: 'REQUIRED' });
    expect(back.body.requirement).toMatchObject({ text: 'Python', priority: 'REQUIRED' });
  });

  it('FR-12: requirement text is trimmed; 200 characters are saved, 201 and blank text are refused with a message', async () => {
    const { client, job } = await setupBaseline();
    const trimmed = await addRequirement(client, '   Rust   ');
    expect(trimmed.status).toBe(201);
    expect(trimmed.body.requirement.text).toBe('Rust');

    const ok = await addRequirement(client, 'r'.repeat(200));
    expect(ok.status, ok.text).toBe(201);
    const tooLong = expectError(await addRequirement(client, 'r'.repeat(201)), 400, 'VALIDATION');
    expect(tooLong.message).toMatch(/200 characters/);
    expectError(await addRequirement(client, '   '), 400, 'VALIDATION');

    const pcb = byText(job.requirements, 'PCB design');
    expectError(await patchRequirement(client, pcb.id, { text: '' }), 400, 'VALIDATION');
    expectError(await patchRequirement(client, pcb.id, { priority: 'OPTIONAL' }), 400, 'VALIDATION');
    expectError(await patchRequirement(client, pcb.id, {}), 400, 'VALIDATION');
    const ws = await client.workspace();
    expect(byText(ws.body.job!.requirements, 'PCB design').priority).toBe('PREFERRED');
  });

  it('FR-12: unknown ids are 404 and another session cannot edit or delete my requirements', async () => {
    const { client, job } = await setupBaseline();
    const python = byText(job.requirements, 'Python');
    const other = new Client();
    await other.start();
    expect((await patchRequirement(other, python.id, { text: 'Hacked' })).status).toBe(404);
    expect((await deleteRequirement(other, python.id)).status).toBe(404);
    expect((await patchRequirement(client, 'missing-id', { text: 'x' })).status).toBe(404);
    const ws = await client.workspace();
    expect(byText(ws.body.job!.requirements, 'Python').priority).toBe('REQUIRED');
  });

  it('FR-12 (TC-016): the edited requirements are what the next analysis uses', async () => {
    const { client, job } = await setupBaseline();
    await patchRequirement(client, byText(job.requirements, 'PCB design').id, { text: 'PCB layout', priority: 'REQUIRED' });
    await deleteRequirement(client, byText(job.requirements, 'digital logic').id);
    await addRequirement(client, 'C++', 'REQUIRED');
    const analysis = await client.runAnalysis();
    expect(analysis.status).toBe('COMPLETED');
    expect(analysis.matches.map((m) => [m.requirementText, m.priority, m.status])).toEqual([
      ['Python', 'REQUIRED', 'ON_RESUME'],
      ['embedded development', 'REQUIRED', 'TRANSCRIPT_ONLY'],
      ['data structures', 'PREFERRED', 'TRANSCRIPT_ONLY'],
      ['PCB layout', 'REQUIRED', 'NOT_FOUND'],
      ['C++', 'REQUIRED', 'NOT_FOUND'],
    ]);
    expect(analysis.summary).toEqual({
      required: { ON_RESUME: 1, TRANSCRIPT_ONLY: 1, NOT_FOUND: 2 },
      preferred: { ON_RESUME: 0, TRANSCRIPT_ONLY: 1, NOT_FOUND: 0 },
    });
  });
});

describe('FR-13 and FR-14: readiness', () => {
  it('FR-13 (TC-017): after deleting every requirement, using a different posting makes the analysis available again', async () => {
    const { client, job } = await setupBaseline();
    for (const r of job.requirements) await deleteRequirement(client, r.id);
    const blocked = await client.workspace();
    expect(blocked.body.readiness).toEqual({ canRun: false, missing: ['REQUIREMENTS'], message: NO_REQUIREMENTS_MESSAGE });
    const refused = expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
    expect(refused.message).toContain(NO_REQUIREMENTS_MESSAGE);

    const replaced = await client.uploadFixture<JobUpload>('job', 'job_B.txt');
    expect(replaced.status).toBe(200);
    const ws = await client.workspace();
    expect(ws.body.readiness).toMatchObject({ canRun: true, missing: [] });
    expect((await client.startAnalysis()).status).toBe(202);
  });

  it('FR-13: replacing a good posting with one that has no requirements blocks the analysis with the exact message', async () => {
    const { client } = await setupBaseline();
    expect((await client.workspace()).body.readiness.canRun).toBe(true);
    const pasted = await client.paste(FIXTURE_TEXT.job_empty);
    expect(pasted.status).toBe(200);
    expect(pasted.body.job.requirements).toEqual([]);
    const ws = await client.workspace();
    expect(ws.body.readiness).toEqual({ canRun: false, missing: ['REQUIREMENTS'], message: NO_REQUIREMENTS_MESSAGE });
    expect(NO_REQUIREMENTS_MESSAGE).toBe(
      'No requirements were found in this job posting. Add a requirement or use a different posting before running the analysis.',
    );
  });

  it('FR-14: any one missing document blocks the analysis (no resume; no transcript), and the server refuses to start', async () => {
    const noResume = new Client();
    await noResume.start();
    await noResume.uploadFixture('transcript', 'transcript_A.pdf');
    await noResume.uploadFixture('job', 'job_A.txt');
    expect((await noResume.workspace()).body.readiness).toMatchObject({ canRun: false, missing: ['RESUME'] });
    expectError(await noResume.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    const noTranscript = new Client();
    await noTranscript.start();
    await noTranscript.uploadFixture('resume', 'resume_A.pdf');
    await noTranscript.uploadFixture('job', 'job_A.txt');
    expect((await noTranscript.workspace()).body.readiness).toMatchObject({ canRun: false, missing: ['TRANSCRIPT'] });
    expectError(await noTranscript.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
  });

  it('FR-14: a resume, transcript and posting with no requirements is still not ready (missing REQUIREMENTS)', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    await client.uploadFixture('job', 'job_empty.txt');
    expect((await client.workspace()).body.readiness).toMatchObject({ canRun: false, missing: ['REQUIREMENTS'] });
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');
  });
});

describe('FR-15 to FR-18: statuses, meaning, evidence and summary', () => {
  it('FR-15: a requirement shown by both a resume entry and a course is On Resume with the resume entry as evidence', async () => {
    const { client } = await setupBaseline();
    await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'Embedded development' } });
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'embedded development')!;
    expect(match).toMatchObject({ status: 'ON_RESUME', evidenceType: 'RESUME_ENTRY', evidenceText: 'Embedded development' });
  });

  it('FR-16: an added course matches a requirement by meaning (OS ~ Operating Systems) and is cited as code and title', async () => {
    const { client } = await setupBaseline();
    await client.call(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    await addRequirement(client, 'OS', 'PREFERRED');
    const analysis = await client.runAnalysis();
    const os = analysis.matches.find((m) => m.requirementText === 'OS')!;
    expect(os).toMatchObject({ status: 'TRANSCRIPT_ONLY', evidenceType: 'COURSE', evidenceText: 'CMPE 150 Operating Systems' });
    expect(analysis.summary.preferred).toEqual({ ON_RESUME: 0, TRANSCRIPT_ONLY: 2, NOT_FOUND: 1 });
  });

  it('FR-17/FR-18: every result has requirement, priority, status, a one-sentence reason; summary counts equal the results', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    for (const m of analysis.matches) {
      expect(m.requirementText.length).toBeGreaterThan(0);
      expect(['REQUIRED', 'PREFERRED']).toContain(m.priority);
      expect(['ON_RESUME', 'TRANSCRIPT_ONLY', 'NOT_FOUND']).toContain(m.status);
      expect(m.reason).not.toMatch(/\n/);
      expect(m.reason.match(/[.!?](\s|$)/g)?.length ?? 0).toBe(1);
      if (m.status === 'NOT_FOUND') expect([m.evidenceType, m.evidenceText]).toEqual([null, null]);
      else expect(m.evidenceText).toBeTruthy();
      if (m.status === 'TRANSCRIPT_ONLY') expect(m.evidenceText).toMatch(/^[A-Z]+ \d+[A-Z]? .+/);
    }
    for (const priority of ['REQUIRED', 'PREFERRED'] as const) {
      const bucket = priority === 'REQUIRED' ? analysis.summary.required : analysis.summary.preferred;
      for (const status of ['ON_RESUME', 'TRANSCRIPT_ONLY', 'NOT_FOUND'] as const) {
        expect(bucket[status]).toBe(analysis.matches.filter((m) => m.priority === priority && m.status === status).length);
      }
    }
  });
});

describe('FR-19: progress, failure, the 120-second limit and retry', () => {
  it('FR-19 (TC-025): while running, GET /api/analysis reports a running status and an In progress step', async () => {
    const { client } = await setupBaseline();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 } });
    const started = await client.startAnalysis();
    expect(started.status).toBe(202);
    await vi.waitFor(
      async () => {
        const { body } = await client.analysis();
        expect(body.analysis?.status).toBe('COMPARING');
        expect(body.analysis?.steps.map((s) => s.state)).toEqual(['IN_PROGRESS', 'WAITING', 'WAITING', 'WAITING']);
        expect(body.analysis?.matches).toEqual([]);
      },
      { timeout: 2_000, interval: 20 },
    );
    await waitForAnalysisRun(started.body.analysis.id);
    const done = (await client.analysis()).body.analysis!;
    expect(done.status).toBe('COMPLETED');
    expect(done.steps.every((s) => s.state === 'DONE')).toBe(true);
  });

  it('FR-19: a run is not timed out at exactly 120 seconds, and is timed out at 120 seconds + 1 ms', async () => {
    const { client } = await setupBaseline();
    const ws = await client.workspace();
    const startedAt = new Date('2026-11-01T10:00:00.000Z');
    const row = await prisma.analysis.create({
      data: { sessionId: ws.body.sessionId, status: 'COMPARING', provider: 'heuristic', startedAt },
    });
    const atLimit = await refreshTimedOut(row, new Date(startedAt.getTime() + 120_000));
    expect(atLimit.status).toBe('COMPARING');
    expect(atLimit.errorCode).toBeNull();

    const pastLimit = await latestAnalysis(ws.body.sessionId, new Date(startedAt.getTime() + 120_001));
    expect(pastLimit?.status).toBe('FAILED');
    expect(pastLimit?.errorCode).toBe('ANALYSIS_TIMEOUT');
    expect(pastLimit?.errorMessage).toBe('The analysis took longer than 120 seconds and was stopped.');
    expect(pastLimit?.errorAction).toBe('Select Retry to run it again. Your uploaded documents are still here.');
    expect(pastLimit?.failedStep).toBe('COMPARING');
  });

  it('FR-19 (TC-026): after an AI failure, Retry runs on the same uploads: documents, entries, courses and requirements are unchanged', async () => {
    const { client } = await setupBaseline();
    const before = await client.workspace();
    await client.testControl({ scenario: 'fail-always' });
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    expect(failed.error?.message).toBe('The analysis could not be completed because the AI service returned an error.');
    expect(failed.error?.action).toBe('Select Retry to run it again. Your uploaded documents are still here.');

    const afterFailure = await client.workspace();
    expect(afterFailure.body.documents).toEqual(before.body.documents);
    expect(afterFailure.body.resumeEntries).toEqual(before.body.resumeEntries);
    expect(afterFailure.body.courses).toEqual(before.body.courses);
    expect(afterFailure.body.job).toEqual(before.body.job);
    expect(afterFailure.body.readiness.canRun).toBe(true);
    expect(afterFailure.body.analysis?.status).toBe('FAILED');
    expect(afterFailure.body.analysis?.error?.code).toBe('ANALYSIS_FAILED');

    await client.testControl({ scenario: 'normal' });
    const retried = await client.runAnalysis();
    expect(retried.status).toBe('COMPLETED');
    expect(retried.summary).toEqual({
      required: { ON_RESUME: 1, TRANSCRIPT_ONLY: 2, NOT_FOUND: 0 },
      preferred: { ON_RESUME: 0, TRANSCRIPT_ONLY: 1, NOT_FOUND: 1 },
    });
  });

  it('FR-19 (TC-026): after a timeout, the stored error says 120 seconds and Retry works with the uploads kept', async () => {
    const { client } = await setupBaseline();
    const before = await client.workspace();
    await client.testControl({ scenario: 'slow', scenarioOptions: { delayMs: 300 }, analysisTimeoutMs: 50 });
    const failed = await client.runAnalysis();
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toEqual({
      code: 'ANALYSIS_TIMEOUT',
      message: 'The analysis took longer than 120 seconds and was stopped.',
      action: 'Select Retry to run it again. Your uploaded documents are still here.',
    });
    expect(failed.matches).toEqual([]);
    expect((await client.workspace()).body.documents).toEqual(before.body.documents);

    await client.testControl({ scenario: 'normal', analysisTimeoutMs: null });
    const retried = await client.runAnalysis();
    expect(retried.status).toBe('COMPLETED');
    expect(retried.matches).toHaveLength(5);
  });
});
