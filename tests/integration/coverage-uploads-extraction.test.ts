/**
 * Coverage pass for FR-1 to FR-9 (TC-001 to TC-011) through the route handlers:
 * single resume and transcript, failed uploads leave everything as it was,
 * extraction rows, editing entries and courses, course statuses used by the
 * analysis, and privacy filtering of uploaded transcripts.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE_TEXT, buildTextPdf, makePng, makeTextDocx, makeTextPdf } from '../fixtures/helpers';
import { config } from '@/lib/config';
import { prisma } from '@/lib/db';
import { MAX_FILE_BYTES, type CourseDTO, type DocumentDTO, type ResumeEntryDTO } from '@/lib/types';
import { Client, byCode, byText, dumpDatabase, expectError, resetTestState, routes, setupBaseline } from './helpers';

afterEach(resetTestState);

type ResumeUpload = { document: DocumentDTO; entries: ResumeEntryDTO[] };
type TranscriptUpload = { document: DocumentDTO; courses: CourseDTO[] };
type EntryRes = { entry: ResumeEntryDTO };
type CourseRes = { course: CourseDTO };

/** A valid transcript_A PDF of exactly `totalBytes` (unreferenced padding stream). */
async function paddedTranscriptPdf(totalBytes: number): Promise<Buffer> {
  let padding = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const pdf = await buildTextPdf(FIXTURE_TEXT.transcript_A);
    if (padding > 0) pdf.context.register(pdf.context.stream(new Uint8Array(padding).fill(0x20)));
    const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
    if (bytes.length === totalBytes) return bytes;
    padding += totalBytes - bytes.length;
  }
  throw new Error(`could not build a ${totalBytes}-byte transcript PDF`);
}

async function sessionId(client: Client): Promise<string> {
  return (await client.workspace()).body.sessionId;
}

describe('FR-1: one resume per session', () => {
  it('TC-001: uploading resume_A.pdf then resume_A.docx keeps exactly one resume document and one set of entries', async () => {
    const client = new Client();
    await client.start();
    expect((await client.uploadFixture('resume', 'resume_A.pdf')).status).toBe(200);
    const second = await client.uploadFixture<ResumeUpload>('resume', 'resume_A.docx');
    expect(second.status, second.text).toBe(200);
    const id = await sessionId(client);
    expect(await prisma.document.count({ where: { sessionId: id, kind: 'RESUME' } })).toBe(1);
    const ws = await client.workspace();
    expect(ws.body.documents.resume?.originalName).toBe('resume_A.docx');
    expect(ws.body.resumeEntries.filter((e) => e.text === 'Python')).toHaveLength(1);
    expect(ws.body.resumeEntries).toHaveLength(6);
  });
});

describe('FR-2: a rejected upload leaves every document as it was', () => {
  it('FR-2: a bad resume keeps the student\'s entry edits, the stored file bytes, the transcript and the job', async () => {
    const { client, entries } = await setupBaseline();
    const python = byText(entries, 'Python');
    await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: 'Python 3' }, id: python.id });
    const before = await client.workspace();
    const id = before.body.sessionId;
    const dir = path.join(config.storageDir, id);
    const filesBefore = readdirSync(dir).sort();
    const bytesBefore = filesBefore.map((f) => readFileSync(path.join(dir, f)));

    expectError(await client.upload('resume', 'photo.png', makePng(), 'image/png'), 415, 'WRONG_FILE_TYPE');
    expectError(await client.uploadFixture('resume', 'empty.pdf'), 400, 'EMPTY_FILE');
    expectError(await client.uploadFixture('resume', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    expectError(await client.upload('resume', 'big.pdf', Buffer.alloc(MAX_FILE_BYTES + 1, 0x25)), 413, 'FILE_TOO_LARGE');

    const after = await client.workspace();
    expect(after.body.documents).toEqual(before.body.documents);
    expect(after.body.resumeEntries).toEqual(before.body.resumeEntries);
    expect(after.body.courses).toEqual(before.body.courses);
    expect(after.body.job).toEqual(before.body.job);
    const filesAfter = readdirSync(dir).sort();
    expect(filesAfter).toEqual(filesBefore);
    filesAfter.forEach((f, i) => expect(Buffer.compare(readFileSync(path.join(dir, f)), bytesBefore[i])).toBe(0));
  });

  it('FR-2/FR-5: a bad transcript keeps the student\'s course edits and leaves the resume untouched', async () => {
    const { client, courses } = await setupBaseline();
    const ee90 = byCode(courses, 'EE 90');
    await client.call(routes.course.DELETE, `/api/courses/${ee90.id}`, { method: 'DELETE', id: ee90.id });
    const before = await client.workspace();

    expectError(await client.uploadFixture('transcript', 'transcript_A.docx'), 415, 'WRONG_FILE_TYPE');
    expectError(await client.uploadFixture('transcript', 'empty.pdf'), 400, 'EMPTY_FILE');
    expectError(await client.uploadFixture('transcript', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');

    const after = await client.workspace();
    expect(after.body.courses).toEqual(before.body.courses);
    expect(after.body.courses).toHaveLength(6);
    expect(after.body.documents).toEqual(before.body.documents);
    expect(after.body.resumeEntries).toEqual(before.body.resumeEntries);
  });

  it('FR-2/FR-43: the API error for each rejected resume names the reason and the next step', async () => {
    const client = new Client();
    await client.start();
    const png = expectError(await client.upload('resume', 'photo.png', makePng()), 415, 'WRONG_FILE_TYPE');
    expect(png.message).toContain('"photo.png"');
    expect(png.action).toContain('PDF or DOCX');
    const empty = expectError(await client.uploadFixture('resume', 'empty.pdf'), 400, 'EMPTY_FILE');
    expect(empty.message).toBe('This resume file is empty.');
    const big = expectError(await client.upload('resume', 'big.pdf', Buffer.alloc(MAX_FILE_BYTES + 1, 0x25)), 413, 'FILE_TOO_LARGE');
    expect(big.message).toContain('10 MB');
    const scanned = expectError(await client.uploadFixture('resume', 'scanned.pdf'), 422, 'NO_TEXT_FOUND');
    expect(scanned.message).toContain('scanned image');
    expect(scanned.action).toContain('text-based');
  });

  it('FR-2: a rejected first upload creates no document at all', async () => {
    const client = new Client();
    await client.start();
    expectError(await client.uploadFixture('resume', 'corrupt.pdf'), 422, 'UNREADABLE_FILE');
    const id = await sessionId(client);
    expect(await prisma.document.count({ where: { sessionId: id } })).toBe(0);
    expect((await client.workspace()).body.documents.resume).toBeNull();
  });
});

describe('FR-5: transcript upload and the 10 MiB boundary', () => {
  it('FR-5/TC-006: a valid transcript of exactly 10,485,760 bytes is accepted with all seven courses', async () => {
    const client = new Client();
    await client.start();
    const exact = await paddedTranscriptPdf(MAX_FILE_BYTES);
    expect(exact.length).toBe(10_485_760);
    const res = await client.upload<TranscriptUpload>('transcript', 'exact.pdf', exact);
    expect(res.status, res.text).toBe(200);
    expect(res.body.courses).toHaveLength(7);
  }, 30_000);

  it('FR-1/FR-5: an exactly-10 MiB upload with a realistic multipart Content-Length is not refused early', async () => {
    const client = new Client();
    await client.start();
    const exact = await paddedTranscriptPdf(MAX_FILE_BYTES);
    const form = new FormData();
    form.append('file', new File([new Uint8Array(exact)], 'exact.pdf', { type: 'application/pdf' }));
    const res = await client.call<TranscriptUpload>(routes.transcript.POST, '/api/documents/transcript', {
      method: 'POST',
      form,
      headers: { 'content-length': String(MAX_FILE_BYTES + 512) },
    });
    expect(res.status, res.text).toBe(200);
    expect(res.body.courses).toHaveLength(7);
  }, 30_000);

  it('FR-5/TC-006: a valid transcript of 10,485,761 bytes is rejected and the previous transcript is kept', async () => {
    const client = new Client();
    await client.start();
    const first = await client.uploadFixture<TranscriptUpload>('transcript', 'transcript_A.pdf');
    const over = await paddedTranscriptPdf(MAX_FILE_BYTES + 1);
    expect(over.length).toBe(10_485_761);
    expectError(await client.upload('transcript', 'over.pdf', over), 413, 'FILE_TOO_LARGE');
    expect((await client.workspace()).body.documents.transcript).toEqual(first.body.document);
  }, 30_000);

  it('FR-5: replacing the transcript keeps exactly one transcript document and only the new courses', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const next = await client.upload<TranscriptUpload>('transcript', 'next.pdf', await makeTextPdf('CMPE 150 | Operating Systems | 3 units | Fall 2026 | A'));
    expect(next.status, next.text).toBe(200);
    const id = await sessionId(client);
    expect(await prisma.document.count({ where: { sessionId: id, kind: 'TRANSCRIPT' } })).toBe(1);
    expect((await client.workspace()).body.courses.map((c) => c.code)).toEqual(['CMPE 150']);
  });
});

describe('FR-3: each resume entry is stored separately', () => {
  it('TC-003: resume_A is stored as one ResumeEntry row per entry, in the right sections', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('resume', 'resume_A.pdf');
    const id = await sessionId(client);
    const rows = await prisma.resumeEntry.findMany({ where: { sessionId: id }, orderBy: { position: 'asc' } });
    expect(rows.map((r) => [r.section, r.text])).toEqual([
      ['HEADER', 'Alex Chen'],
      ['EDUCATION', 'B.S. Computer Engineering'],
      ['SKILLS', 'Python'],
      ['PROJECTS', 'Weather Dashboard - Built a Python dashboard.'],
      ['EXPERIENCE', 'Test Intern - Automated reports.'],
      ['OTHER', 'IEEE Member'],
    ]);
  });

  it('FR-3: a DOCX Skills line with several skills becomes one stored entry per skill', async () => {
    const client = new Client();
    await client.start();
    const docx = await makeTextDocx(['Alex Chen', 'Skills', 'Python, SQL; Git', 'Experience', 'Intern, Acme - Built tools, tests.'].join('\n'));
    const res = await client.upload<ResumeUpload>('resume', 'r.docx', docx);
    expect(res.status, res.text).toBe(200);
    expect(res.body.entries.filter((e) => e.section === 'SKILLS').map((e) => e.text)).toEqual(['Python', 'SQL', 'Git']);
    expect(res.body.entries.filter((e) => e.section === 'EXPERIENCE').map((e) => e.text)).toEqual(['Intern, Acme - Built tools, tests.']);
  });
});

describe('FR-4: editing extracted resume entries', () => {
  it('FR-4: an entry can be moved to another section', async () => {
    const { client, entries } = await setupBaseline();
    const ieee = byText(entries, 'IEEE Member');
    const res = await client.call<EntryRes>(routes.entry.PATCH, `/api/resume-entries/${ieee.id}`, {
      method: 'PATCH',
      json: { section: 'EXPERIENCE' },
      id: ieee.id,
    });
    expect(res.status, res.text).toBe(200);
    expect(res.body.entry).toMatchObject({ section: 'EXPERIENCE', text: 'IEEE Member' });
  });

  it('FR-4: editing an entry to blank text is refused with a message and the entry keeps its text', async () => {
    const { client, entries } = await setupBaseline();
    const python = byText(entries, 'Python');
    const res = await client.call(routes.entry.PATCH, `/api/resume-entries/${python.id}`, { method: 'PATCH', json: { text: '   ' }, id: python.id });
    const error = expectError(res, 400, 'VALIDATION');
    expect(error.message).toBe('Entry text cannot be blank.');
    expect((await client.workspace()).body.resumeEntries.map((e) => e.text)).toContain('Python');
  });

  it('FR-4: an unknown section is refused', async () => {
    const { client } = await setupBaseline();
    const res = await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'HOBBIES', text: 'Chess' } });
    expect(res.status).toBe(400);
  });

  it('FR-4/TC-004: edits are saved trimmed and the stored original file on disk is byte-for-byte unchanged', async () => {
    const { client, entries } = await setupBaseline();
    const id = await sessionId(client);
    const dir = path.join(config.storageDir, id);
    const file = readdirSync(dir).find((f) => f.endsWith('.pdf'));
    if (!file) throw new Error('stored resume PDF not found');
    const before = readFileSync(path.join(dir, file));
    const python = byText(entries, 'Python');
    const edit = await client.call<EntryRes>(routes.entry.PATCH, `/api/resume-entries/${python.id}`, {
      method: 'PATCH',
      json: { text: '  Python 3  ' },
      id: python.id,
    });
    expect(edit.body.entry.text).toBe('Python 3');
    await client.call(routes.entries.POST, '/api/resume-entries', { method: 'POST', json: { section: 'SKILLS', text: 'C++' } });
    expect(Buffer.compare(readFileSync(path.join(dir, file)), before)).toBe(0);
    expect(Buffer.compare(before, readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'resume_A.pdf')))).toBe(0);
  });
});

describe('FR-6: status computed from the grade on every path', () => {
  it.each([
    ['F', 'NOT_CREDITED'],
    ['w', 'NOT_CREDITED'],
    ['WU', 'NOT_CREDITED'],
    ['nc', 'NOT_CREDITED'],
    [null, 'IN_PROGRESS'],
    ['', 'IN_PROGRESS'],
    ['IP', 'IN_PROGRESS'],
    ['TBD', 'IN_PROGRESS'],
    ['B', 'COMPLETED'],
    ['P', 'COMPLETED'],
  ])('FR-6: a course added with grade %s is %s', async (grade, status) => {
    const { client } = await setupBaseline();
    const res = await client.call<CourseRes>(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade },
    });
    expect(res.status, res.text).toBe(201);
    expect(res.body.course.status).toBe(status);
  });
});

describe('FR-7: only Completed and In Progress courses count', () => {
  it('FR-7: changing CMPE 146 to grade F makes embedded development Not Found on the next run', async () => {
    const { client, courses } = await setupBaseline();
    const course = byCode(courses, 'CMPE 146');
    await client.call(routes.course.PATCH, `/api/courses/${course.id}`, { method: 'PATCH', json: { grade: 'F' }, id: course.id });
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'embedded development');
    expect(match?.status).toBe('NOT_FOUND');
    expect(analysis.missingItems.some((i) => i.courseLabel.startsWith('CMPE 146'))).toBe(false);
    // Still shown in the course list (FR-7: shown but ignored).
    expect((await client.workspace()).body.courses.find((c) => c.code === 'CMPE 146')?.status).toBe('NOT_CREDITED');
  });

  it('FR-7: an In Progress course (CMPE 126, no grade) supports data structures', async () => {
    const { client } = await setupBaseline();
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'data structures');
    expect(analysis.status, JSON.stringify({ status: analysis.status, reqs: analysis.matches.map((m) => m.requirementText) })).toBe('COMPLETED');
    expect(match?.status).toBe('TRANSCRIPT_ONLY');
    expect(match?.evidenceText).toContain('CMPE 126');
  });

  it('FR-7: changing MATH 30 from F to A makes it support a Calculus requirement', async () => {
    const { client, courses } = await setupBaseline();
    await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'Calculus', priority: 'REQUIRED' } });
    const first = await client.runAnalysis();
    expect(first.matches.find((m) => m.requirementText === 'Calculus')?.status).toBe('NOT_FOUND');
    const math = byCode(courses, 'MATH 30');
    await client.call(routes.course.PATCH, `/api/courses/${math.id}`, { method: 'PATCH', json: { grade: 'A' }, id: math.id });
    const second = await client.runAnalysis();
    const calculus = second.matches.find((m) => m.requirementText === 'Calculus');
    expect(calculus?.status).toBe('TRANSCRIPT_ONLY');
    expect(calculus?.evidenceText).toContain('MATH 30');
  });
});

describe('FR-8: editing courses', () => {
  it('FR-8: units 0 and 30 are accepted, 31 and -1 and text are refused with a message', async () => {
    const { client } = await setupBaseline();
    const add = (units: unknown) =>
      client.call<CourseRes>(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CMPE 150', title: 'Operating Systems', units } });
    expect((await add(0)).status).toBe(201);
    expect((await add(30)).status).toBe(201);
    for (const bad of [31, -1, 'three']) {
      const error = expectError(await add(bad), 400, 'VALIDATION');
      expect(error.message).toBe('Units must be a number from 0 to 30.');
    }
  });

  it('FR-8: a blank course title is refused with a message', async () => {
    const { client } = await setupBaseline();
    const res = await client.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: 'CMPE 150', title: ' ' } });
    expect(expectError(res, 400, 'VALIDATION').message).toBe('Course title cannot be blank.');
  });

  it('TC-010: the corrected course is usable by the analysis (CMPE 150 Operating Systems supports operating systems)', async () => {
    const { client } = await setupBaseline();
    expectError(
      await client.call(routes.courses.POST, '/api/courses', { method: 'POST', json: { code: '', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' } }),
      400,
      'VALIDATION',
    );
    await client.call(routes.courses.POST, '/api/courses', {
      method: 'POST',
      json: { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: 'B' },
    });
    await client.call(routes.requirements.POST, '/api/requirements', { method: 'POST', json: { text: 'operating systems', priority: 'PREFERRED' } });
    const analysis = await client.runAnalysis();
    const match = analysis.matches.find((m) => m.requirementText === 'operating systems');
    expect(match?.status).toBe('TRANSCRIPT_ONLY');
    expect(match?.evidenceText).toBe('CMPE 150 Operating Systems');
  });

  it('FR-8: another session cannot edit or delete my course; unknown ids are 404', async () => {
    const { courses } = await setupBaseline();
    const other = new Client();
    await other.start();
    const id = courses[0].id;
    expectError(await other.call(routes.course.PATCH, `/api/courses/${id}`, { method: 'PATCH', json: { title: 'X' }, id }), 404, 'NOT_FOUND');
    expectError(await other.call(routes.course.DELETE, `/api/courses/${id}`, { method: 'DELETE', id }), 404, 'NOT_FOUND');
    expect(await prisma.course.findUnique({ where: { id } })).not.toBeNull();
  });
});

describe('FR-9: personal information on an uploaded transcript is never stored', () => {
  it('FR-9: alternative ID, birth date and address formats in a transcript PDF are stored nowhere and returned nowhere', async () => {
    const client = new Client();
    await client.start();
    const text = [
      'Alex Chen',
      'SID: 87654321',
      'Date of Birth: January 2, 2002',
      'Mailing Address: 42 Oak Ave Apt 3, San Jose, CA 95112',
      'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
    ].join('\n');
    const res = await client.upload<TranscriptUpload>('transcript', 'other.pdf', await makeTextPdf(text));
    expect(res.status, res.text).toBe(200);
    expect(res.body.courses.map((c) => c.code)).toEqual(['CMPE 146']);
    const stored = await dumpDatabase();
    for (const value of ['87654321', 'January 2, 2002', '42 Oak Ave', '95112']) {
      expect(stored).not.toContain(value);
      expect(client.bodies.join('\n')).not.toContain(value);
    }
  });

  it('TC-011: the transcript Document row stores no file and no extracted text containing PII', async () => {
    const client = new Client();
    await client.start();
    await client.uploadFixture('transcript', 'transcript_A.pdf');
    const id = await sessionId(client);
    const doc = await prisma.document.findFirst({ where: { sessionId: id, kind: 'TRANSCRIPT' } });
    expect(doc?.storedName).toBeNull();
    const row = JSON.stringify(doc);
    for (const value of ['123456789', '2002-01-02', '100 Example Street', 'Student ID', 'Birth date', 'Home address']) {
      expect(row).not.toContain(value);
    }
  });
});
