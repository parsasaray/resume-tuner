/**
 * Editing extracted data (FR-4, FR-8, FR-12), readiness (FR-13, FR-14) and
 * the Out of Date rule (FR-41).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE_TEXT, makeTextPdf } from '../fixtures/helpers';
import { prisma } from '@/lib/db';
import { NO_REQUIREMENTS_MESSAGE, STALE_MESSAGE, type CourseDTO, type JobDTO, type RequirementDTO, type ResumeEntryDTO } from '@/lib/types';
import { Client, byCode, byText, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type EntryRes = { entry: ResumeEntryDTO };
type CourseRes = { course: CourseDTO };
type RequirementRes = { requirement: RequirementDTO };

describe('resume entries (FR-4)', () => {
  it('FR-38: every section is capped at 200 entries, so the updated resume can always hold it', async () => {
    const { client, entries } = await setupBaseline();
    const { sessionId } = await prisma.resumeEntry.findUniqueOrThrow({ where: { id: entries[0].id } });
    await prisma.resumeEntry.createMany({
      data: Array.from({ length: 200 - (await prisma.resumeEntry.count({ where: { sessionId, section: 'PROJECTS' } })) }, (_, i) => ({
        sessionId,
        section: 'PROJECTS',
        text: `Archive ${i + 1}`,
        position: 9000 + i,
        origin: 'USER',
      })),
    });
    const add = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'PROJECTS', text: 'One more' } });
    expectError(add, 400, 'VALIDATION');
    expect((add.body as { error: { message: string } }).error.message).toBe('A resume section can hold at most 200 lines.');
    expect(await prisma.resumeEntry.count({ where: { sessionId, section: 'PROJECTS' } })).toBe(200);
    // Moving an entry into the full section is refused too; another section still takes new lines.
    const skill = await prisma.resumeEntry.findFirstOrThrow({ where: { sessionId, section: 'SKILLS' } });
    const move = await client.call(routes.entry.PATCH, `/api/resume-entries/${skill.id}`, { method: 'PATCH', json: { section: 'PROJECTS' }, id: skill.id });
    expectError(move, 400, 'VALIDATION');
    const other = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'Rust' } });
    expect(other.status, other.text).toBe(201);
  });

  it('TC-004: edit, delete and add entries; the stored original file is unchanged', async () => {
    const { client, entries } = await setupBaseline();
    const original = await client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');
    const python = byText(entries, 'Python');
    const ieee = byText(entries, 'IEEE Member');

    const edit = await client.call<EntryRes>(routes.entry.PATCH, `/api/resume-entries/${python.id}`, {
      method: 'PATCH',
      json: { text: 'Python 3' },
      id: python.id,
    });
    expect(edit.status).toBe(200);
    expect(edit.body.entry.text).toBe('Python 3');

    const del = await client.call(routes.entry.DELETE, `/api/resume-entries/${ieee.id}`, { method: 'DELETE', id: ieee.id });
    expect(del.body).toEqual({ deleted: true });

    const add = await client.call<EntryRes>(routes.entries.POST, '/api/resume-entries', {
      method: 'POST',
      json: { section: 'SKILLS', text: 'C++' },
    });
    expect(add.status).toBe(201);
    expect(add.body.entry).toMatchObject({ section: 'SKILLS', text: 'C++', origin: 'USER' });

    const ws = await client.workspace();
    const texts = ws.body.resumeEntries.map((e) => e.text);
    expect(texts).toContain('Python 3');
    expect(texts).toContain('C++');
    expect(texts).not.toContain('IEEE Member');

    const after = await client.call<Buffer>(routes.resumeOriginal.GET, '/api/documents/resume/original');
    expect(Buffer.compare(after.body, original.body)).toBe(0);
  });

  it('refuses blank text and unknown ids; cannot touch another session', async () => {
    const { client, entries } = await setupBaseline();
    const blank = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: '  ' } });
    expectError(blank, 400, 'VALIDATION');
    const missing = await client.call(routes.entry.PATCH, '/api/resume-entries/nope', { method: 'PATCH', json: { text: 'x' }, id: 'nope' });
    expectError(missing, 404, 'NOT_FOUND');

    const other = new Client();
    await other.start();
    const id = entries[0].id;
    const res = await other.call(routes.entry.DELETE, `/api/resume-entries/${id}`, { method: 'DELETE', id });
    expectError(res, 404, 'NOT_FOUND');
  });
});

describe('courses (FR-8)', () => {
  it('TC-009: edit a title, delete a course, add a course; status follows the grade', async () => {
    const { client, courses } = await setupBaseline();
    const cmpe146 = byCode(courses, 'CMPE 146');
    const ee90 = byCode(courses, 'EE 90');

    const edit = await client.call<CourseRes>(routes.course.PATCH, `/api/courses/${cmpe146.id}`, {
      method: 'PATCH',
      json: { title: 'Embedded Software' },
      id: cmpe146.id,
    });
    expect(edit.body.course).toMatchObject({ code: 'CMPE 146', title: 'Embedded Software', status: 'COMPLETED' });

    await client.call(routes.course.DELETE, `/api/courses/${ee90.id}`, { method: 'DELETE', id: ee90.id });

    const add = await client.call<CourseRes>(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    expect(add.status).toBe(201);
    expect(add.body.course).toMatchObject({ code: 'CMPE 150', units: 3, term: 'Fall 2026', grade: 'B', status: 'COMPLETED', origin: 'USER' });

    const ws = await client.workspace();
    expect(ws.body.courses.map((c) => c.code)).toEqual(['CMPE 146', 'CMPE 126', 'CMPE 140', 'MATH 30', 'EE 91', 'EE 92', 'CMPE 150']);
  });

  it('recomputes the status on every edit (FR-6)', async () => {
    const { client, courses } = await setupBaseline();
    const course = byCode(courses, 'CMPE 126');
    const patch = (grade: string | null) =>
      client.call<CourseRes>(routes.course.PATCH, `/api/courses/${course.id}`, { method: 'PATCH', json: { grade }, id: course.id });
    expect((await patch('A-')).body.course.status).toBe('COMPLETED');
    expect((await patch('nc')).body.course).toMatchObject({ grade: 'NC', status: 'NOT_CREDITED' });
    expect((await patch('[no grade]')).body.course).toMatchObject({ grade: null, status: 'IN_PROGRESS' });
    expect((await patch(null)).body.course.status).toBe('IN_PROGRESS');
  });

  it('TC-010: a blank course code is refused with a message; the fixed course saves', async () => {
    const { client } = await setupBaseline();
    const blank = await client.call(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: '   ', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    const error = expectError(blank, 400, 'VALIDATION');
    expect(error.message).toBe('Course code cannot be blank.');
    const fixed = await client.call<CourseRes>(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    expect(fixed.status).toBe(201);

    // Editing an existing course to a blank code is refused too.
    const id = fixed.body.course.id;
    const edit = await client.call(routes.course.PATCH, `/api/courses/${id}`, { method: 'PATCH', json: { code: '' }, id });
    expectError(edit, 400, 'VALIDATION');
  });
});

describe('job posting and requirements (FR-12, FR-13)', () => {
  it('TC-016: edit text and priority, delete, add', async () => {
    const { client, job } = await setupBaseline();
    const pcb = byText(job.requirements, 'PCB design');
    const logic = byText(job.requirements, 'digital logic');

    const edit = await client.call<RequirementRes>(routes.requirement.PATCH, `/api/requirements/${pcb.id}`, {
      method: 'PATCH',
      json: { text: 'PCB layout', priority: 'REQUIRED' },
      id: pcb.id,
    });
    expect(edit.body.requirement).toMatchObject({ text: 'PCB layout', priority: 'REQUIRED' });
    await client.call(routes.requirement.DELETE, `/api/requirements/${logic.id}`, { method: 'DELETE', id: logic.id });
    const add = await client.call<RequirementRes>(routes.requirements.POST, '/api/requirements', {
      method: 'POST',
      json: { text: 'C++', priority: 'REQUIRED' },
    });
    expect(add.status).toBe(201);

    const ws = await client.workspace();
    expect(ws.body.job?.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['Python', 'REQUIRED'],
      ['embedded development', 'REQUIRED'],
      ['data structures', 'PREFERRED'],
      ['PCB layout', 'REQUIRED'],
      ['C++', 'REQUIRED'],
    ]);
  });

  it('PATCH /api/job edits the title and company, keeping omitted fields', async () => {
    const { client } = await setupBaseline();
    const res = await client.call<{ job: JobDTO }>(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: 'Firmware Intern' } });
    expect(res.status).toBe(200);
    expect(res.body.job).toMatchObject({ title: 'Firmware Intern', company: 'Acme Devices' });
  });

  it('adding a requirement without a job posting explains what to do', async () => {
    const client = new Client();
    await client.start();
    const res = await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Python', priority: 'REQUIRED' } });
    expectError(res, 400, 'VALIDATION');
  });
});

describe('readiness (FR-13, FR-14)', () => {
  it('TC-019: unavailable with no files, resume only, resume and transcript; available with all three', async () => {
    const client = new Client();
    const empty = await client.start();
    expect(empty.body.readiness).toMatchObject({ canRun: false, missing: ['RESUME', 'TRANSCRIPT', 'JOB_POSTING'] });
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    await client.uploadFixture('resume', 'resume_A.pdf');
    let ws = await client.workspace();
    expect(ws.body.readiness).toMatchObject({ canRun: false, missing: ['TRANSCRIPT', 'JOB_POSTING'] });
    expect(ws.body.readiness.message).toContain('unofficial transcript');
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    await client.uploadFixture('transcript', 'transcript_A.pdf');
    ws = await client.workspace();
    expect(ws.body.readiness).toMatchObject({ canRun: false, missing: ['JOB_POSTING'] });
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    await client.uploadFixture('job', 'job_A.txt');
    ws = await client.workspace();
    expect(ws.body.readiness).toMatchObject({ canRun: true, missing: [] });
  });

  it('TC-017: deleting every requirement blocks the analysis with the no-requirements message', async () => {
    const { client, job } = await setupBaseline();
    for (const r of job.requirements) {
      await client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id });
    }
    const ws = await client.workspace();
    expect(ws.body.readiness).toEqual({ canRun: false, missing: ['REQUIREMENTS'], message: NO_REQUIREMENTS_MESSAGE });
    expectError(await client.startAnalysis(), 409, 'ANALYSIS_NOT_READY');

    await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Python', priority: 'REQUIRED' } });
    expect((await client.workspace()).body.readiness.canRun).toBe(true);
  });

  it('TC-018: job_empty gives no requirements; adding Required Python makes the analysis available', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const pasted = await client.paste(FIXTURE_TEXT.job_empty);
    expect(pasted.status).toBe(200);
    expect(pasted.body.job.requirements).toEqual([]);
    let ws = await client.workspace();
    expect(ws.body.readiness.missing).toEqual(['REQUIREMENTS']);
    expect(ws.body.readiness.message).toBe(NO_REQUIREMENTS_MESSAGE);

    await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Python', priority: 'REQUIRED' } });
    ws = await client.workspace();
    expect(ws.body.readiness.canRun).toBe(true);
  });
});

describe('Out of Date (FR-41)', () => {
  async function analysed() {
    const baseline = await setupBaseline();
    const analysis = await baseline.client.runAnalysis();
    expect(analysis.stale).toBe(false);
    return { ...baseline, analysis };
  }

  async function isStale(client: Client) {
    return (await client.analysis()).body.analysis?.stale;
  }

  it('a no-op edit does not mark the analysis stale', async () => {
    const { client, entries, courses, job } = await analysed();
    const python = byText(entries, 'Python');
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: 'Python' }, id: python.id });
    const course = byCode(courses, 'CMPE 146');
    await client.call(routes.course.PATCH, `/api/courses/${course.id}`, { method: 'PATCH', json: { grade: 'A', title: 'Embedded Systems' }, id: course.id });
    const req = job.requirements[0];
    await client.call(routes.requirement.PATCH, `/api/requirements/${req.id}`, { method: 'PATCH', json: { priority: req.priority }, id: req.id });
    await client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { company: 'Acme Devices' } });
    expect(await isStale(client)).toBe(false);
  });

  const changes: [string, (b: Awaited<ReturnType<typeof analysed>>) => Promise<unknown>][] = [
    ['editing a resume entry', ({ client, entries }) => {
      const e = byText(entries, 'Python');
      return client.call(routes.entry.PATCH, `/api/resume-entries/${e.id}`, { method: 'PATCH', json: { text: 'Java' }, id: e.id });
    }],
    ['adding a resume entry', ({ client }) => client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'Git' } })],
    ['deleting a resume entry', ({ client, entries }) => {
      const e = byText(entries, 'IEEE Member');
      return client.call(routes.entry.DELETE, `/api/resume-entries/${e.id}`, { method: 'DELETE', id: e.id });
    }],
    ['editing a course', ({ client, courses }) => {
      const c = byCode(courses, 'CMPE 146');
      return client.call(routes.course.PATCH, `/api/courses/${c.id}`, { method: 'PATCH', json: { grade: 'B' }, id: c.id });
    }],
    ['adding a course', ({ client }) => client.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CS 46B', title: 'Data Structures II' } })],
    ['deleting a course', ({ client, courses }) => {
      const c = byCode(courses, 'EE 90');
      return client.call(routes.course.DELETE, `/api/courses/${c.id}`, { method: 'DELETE', id: c.id });
    }],
    ['editing a requirement', ({ client, job }) => {
      const r = job.requirements[4];
      return client.call(routes.requirement.PATCH, `/api/requirements/${r.id}`, { method: 'PATCH', json: { priority: 'REQUIRED' }, id: r.id });
    }],
    ['adding a requirement', ({ client }) => client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Linux', priority: 'PREFERRED' } })],
    ['deleting a requirement', ({ client, job }) => {
      const r = job.requirements[4];
      return client.call(routes.requirement.DELETE, `/api/requirements/${r.id}`, { method: 'DELETE', id: r.id });
    }],
    ['editing the job title', ({ client }) => client.call(routes.job.PATCH, '/api/job', { method: 'PATCH', json: { title: 'Other' } })],
    ['replacing the resume', ({ client }) => client.uploadFixture('resume', 'resume_A.docx')],
    ['replacing the transcript', ({ client }) => client.uploadFixture('transcript', 'transcript_A.pdf')],
    ['replacing the job posting', ({ client }) => client.paste(FIXTURE_TEXT.job_A)],
  ];

  for (const [name, change] of changes) {
    it(`${name} marks the analysis Out of Date`, async () => {
      const baseline = await analysed();
      await change(baseline);
      const res = await baseline.client.analysis();
      expect(res.body.analysis?.stale).toBe(true);
      expect(res.body.analysis?.canCreateResume).toBe(false);
      expect((await baseline.client.workspace()).body.analysis?.stale).toBe(true);
    });
  }

  it('a rejected upload does not mark the analysis stale (FR-2)', async () => {
    const { client } = await analysed();
    await client.uploadFixture('transcript', 'corrupt.pdf');
    await client.paste('');
    expect(await isStale(client)).toBe(false);
  });

  it('TC-053: stale results refuse review actions, regeneration, creating and downloading; a new run uses Java', async () => {
    const { client, entries, analysis } = await analysed();
    const rec = analysis.recommendations[0];
    await client.patchRecommendation(rec.id, { status: 'ACCEPTED', affirmed: true });
    expect((await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' })).status).toBe(201);

    const python = byText(entries, 'Python');
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: 'Java' }, id: python.id });

    const stale = (await client.analysis()).body.analysis!;
    expect(stale.stale).toBe(true);
    expect(stale.matches.length).toBe(5); // still viewable

    const error = expectError(await client.patchRecommendation(rec.id, { status: 'REJECTED' }), 409, 'ANALYSIS_STALE');
    expect(error.message).toBe(STALE_MESSAGE);
    expectError(await client.patchProject(stale.projectIdeas[0].id, { status: 'PLANNED' }), 409, 'ANALYSIS_STALE');
    expectError(await client.call(routes.regenerate.POST, '/api/projects/regenerate', { method: 'POST' }), 409, 'ANALYSIS_STALE');
    expectError(await client.call(routes.updatedResume.POST, '/api/updated-resume', { method: 'POST' }), 409, 'ANALYSIS_STALE');
    expectError(await client.call(routes.docx.GET, '/api/updated-resume/docx'), 409, 'ANALYSIS_STALE');
    expectError(await client.call(routes.pdf.GET, '/api/updated-resume/pdf'), 409, 'ANALYSIS_STALE');
    // Viewing the existing updated resume is still allowed.
    expect((await client.call(routes.updatedResume.GET, '/api/updated-resume')).status).toBe(200);

    const fresh = await client.runAnalysis();
    expect(fresh.stale).toBe(false);
    // The Skills entry now says Java, so Python is only backed by the Weather Dashboard project line.
    const pythonMatch = fresh.matches.find((m) => m.requirementText === 'Python');
    expect(pythonMatch?.evidenceText).toBe('Weather Dashboard - Built a Python dashboard.');
  });

  it('TC-054: replacing the transcript makes the results stale and a new run uses only the replacement', async () => {
    const { client } = await analysed();
    const replacement = await client.upload<{ courses: CourseDTO[] }>(
      'transcript',
      'other.pdf',
      await makeTextPdf('Alex Chen\nCMPE 150 | Operating Systems | 3 units | Fall 2026 | A'),
    );
    expect(replacement.status, replacement.text).toBe(200);
    expect(replacement.body.courses.map((c) => c.code)).toEqual(['CMPE 150']);
    expect(await isStale(client)).toBe(true);

    const fresh = await client.runAnalysis();
    expect(fresh.matches.every((m) => m.evidenceText === null || !m.evidenceText.includes('CMPE 146'))).toBe(true);
    expect(fresh.missingItems.every((i) => i.courseLabel.startsWith('CMPE 150'))).toBe(true);
    const courseCount = await prisma.course.count({ where: { sessionId: (await client.workspace()).body.sessionId } });
    expect(courseCount).toBe(1);
  });
});
