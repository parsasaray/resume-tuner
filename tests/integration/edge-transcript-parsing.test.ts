/**
 * Adversarial probes for the transcript pipeline (FR-5 to FR-9): realistic unofficial
 * transcripts written as PDFs, uploaded through the route handler, then checked course by
 * course, against the analysis (Not Credited never supports a requirement) and against every
 * table and response body (no student ID, birth date or address survives).
 *
 * Probes written with it.fails document defects found by this suite; each one passes today
 * only because the expected behaviour is not met.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { makeCellPdf, makeTextPdf } from '../fixtures/helpers';
import type { CourseDTO, DocumentDTO } from '@/lib/types';
import { Client, byCode, dumpDatabase, resetTestState, routes } from './helpers';

afterEach(resetTestState);

type TranscriptUpload = { document: DocumentDTO; courses: CourseDTO[] };
type Row = Pick<CourseDTO, 'code' | 'title' | 'units' | 'term' | 'grade' | 'status'>;

async function uploadTranscript(text: string, client = new Client()) {
  if (!client.cookie) await client.start();
  const res = await client.upload<TranscriptUpload>('transcript', 'transcript.pdf', await makeTextPdf(text));
  expect(res.status, res.text).toBe(200);
  return { client, courses: res.body.courses };
}

async function uploadCells(rows: string[][], client = new Client()) {
  if (!client.cookie) await client.start();
  const res = await client.upload<TranscriptUpload>('transcript', 'transcript.pdf', await makeCellPdf(rows));
  expect(res.status, res.text).toBe(200);
  return { client, courses: res.body.courses };
}

/** A PDF whose rows are drawn as runs at explicit x positions (a two-column page). */
async function uploadPositioned(lines: Array<Array<[number, string]>>, client = new Client()) {
  if (!client.cookie) await client.start();
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  pdf.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([792, 612]);
  let y = 560;
  for (const line of lines) {
    for (const [x, text] of line) page.drawText(text, { x, y, size: 9, font });
    y -= 14;
  }
  const res = await client.upload<TranscriptUpload>('transcript', 'transcript.pdf', Buffer.from(await pdf.save()));
  expect(res.status, res.text).toBe(200);
  return { client, courses: res.body.courses };
}

function rows(courses: CourseDTO[]): Row[] {
  return courses.map(({ code, title, units, term, grade, status }) => ({ code, title, units, term, grade, status }));
}

/** Searches every table and every JSON body this client received. */
async function expectNoneStored(client: Client, values: string[]) {
  const db = await dumpDatabase();
  const ws = await client.workspace();
  const extracted = await client.call(routes.extracted.GET, '/api/extracted');
  const everything = [db, ws.text, extracted.text, ...client.bodies].join('\n');
  for (const value of values) expect(everything, `"${value}" was stored or returned`).not.toContain(value);
}

/** Resume + pasted posting with one required skill, then the analysis. */
async function analyzeAgainst(client: Client, requirement: string) {
  const resume = await client.upload('resume', 'r.pdf', await makeTextPdf('Alex Chen\nSkills\nPython\nOther\nIEEE Member'));
  expect(resume.status, resume.text).toBe(200);
  const job = await client.paste(`Job title: Intern\nCompany: Acme Devices\nRequired: ${requirement}.`);
  expect(job.status, job.text).toBe(200);
  const analysis = await client.runAnalysis();
  const match = analysis.matches.find((m) => m.requirementText.toLowerCase() === requirement.toLowerCase());
  expect(match, JSON.stringify(analysis.matches)).toBeTruthy();
  return { analysis, match: match! };
}

/* ------------------------------------------------------------------ */
/* 1. Pipe-separated (fixture style)                                   */
/* ------------------------------------------------------------------ */

describe('T1 pipe-separated transcript', () => {
  const T1 = [
    'San Jose State University - Unofficial Transcript',
    'Alex Chen',
    'Student ID: 555443333',
    'Birth date: 2001-07-15',
    'Home address: 742 Evergreen Terrace',
    'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
    'CMPE 126 | Data Structures | 3 units | Fall 2026 | [no grade]',
    'CMPE 140 | Digital Logic Lab | 1 unit | Spring 2026 | B-',
    'MATH 30 | Calculus | 3 units | Spring 2025 | F',
    'EE 90 | Circuits | 3 units | Spring 2025 | W',
    'EE 91 | Circuits II | 3 units | Spring 2025 | WU',
    'EE 92 | Circuits III | 3 units | Spring 2025 | NC',
    'CMPE 120 | Computer Organization | 3.0 | Spring 2026 | ',
    'CMPE 124 | Digital Design | 3 | Spring 2026 | In Progress',
  ].join('\n');

  it('extracts code, title, units, term, grade and status of every row', async () => {
    const { courses } = await uploadTranscript(T1);
    expect(rows(courses)).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A', status: 'COMPLETED' },
      { code: 'CMPE 126', title: 'Data Structures', units: 3, term: 'Fall 2026', grade: null, status: 'IN_PROGRESS' },
      { code: 'CMPE 140', title: 'Digital Logic Lab', units: 1, term: 'Spring 2026', grade: 'B-', status: 'COMPLETED' },
      { code: 'MATH 30', title: 'Calculus', units: 3, term: 'Spring 2025', grade: 'F', status: 'NOT_CREDITED' },
      { code: 'EE 90', title: 'Circuits', units: 3, term: 'Spring 2025', grade: 'W', status: 'NOT_CREDITED' },
      { code: 'EE 91', title: 'Circuits II', units: 3, term: 'Spring 2025', grade: 'WU', status: 'NOT_CREDITED' },
      { code: 'EE 92', title: 'Circuits III', units: 3, term: 'Spring 2025', grade: 'NC', status: 'NOT_CREDITED' },
      { code: 'CMPE 120', title: 'Computer Organization', units: 3, term: 'Spring 2026', grade: null, status: 'IN_PROGRESS' },
      { code: 'CMPE 124', title: 'Digital Design', units: 3, term: 'Spring 2026', grade: null, status: 'IN_PROGRESS' },
    ]);
  });

  it('stores and returns none of the student ID, birth date or address', async () => {
    const { client } = await uploadTranscript(T1);
    await expectNoneStored(client, ['555443333', '2001-07-15', '742 Evergreen', 'Evergreen Terrace']);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Whitespace columns with earned units and grade points            */
/* ------------------------------------------------------------------ */

describe('T2 whitespace columns (attempted, earned, grade, points)', () => {
  const T2 = [
    'Unofficial Transcript   Printed 12/01/2026',
    'Name: Alex Chen   Student ID: 010203040',
    'Course Description Attempted Earned Grade Points',
    'Fall 2025',
    'CMPE 131 Software Engineering I 3.00 3.00 A 12.000',
    'CS-146 Data Structures and Algorithms 3.00 3.00 B+ 9.900',
    'CS 46B Introduction to Data Structures 4.00 4.00 A- 14.800',
    'MATH 30P Calculus Preparation 3.00 0.00 NC 0.000',
    'PHYS 50 Physics I 4.00 4.00 C 8.000',
    'CMPE 30 Programming in C 3.00 3.00 C+ 6.900',
    'CS 151 Object-Oriented Design 3.00 0.00 W 0.000',
    'CS 152 Programming Paradigms 3.00 0.00 WU 0.000',
    'CS 154 Formal Languages 3.00 0.00 F 0.000',
    'Term GPA: 2.95 Term Totals 29.00 20.00 53.600',
  ].join('\n');

  it('reads every course and skips the header, GPA and totals rows', async () => {
    const { courses } = await uploadTranscript(T2);
    const t = null;
    expect(rows(courses).map((r) => ({ ...r, term: null }))).toEqual([
      { code: 'CMPE 131', title: 'Software Engineering I', units: 3, term: t, grade: 'A', status: 'COMPLETED' },
      { code: 'CS 146', title: 'Data Structures and Algorithms', units: 3, term: t, grade: 'B+', status: 'COMPLETED' },
      { code: 'CS 46B', title: 'Introduction to Data Structures', units: 4, term: t, grade: 'A-', status: 'COMPLETED' },
      { code: 'MATH 30P', title: 'Calculus Preparation', units: 3, term: t, grade: 'NC', status: 'NOT_CREDITED' },
      { code: 'PHYS 50', title: 'Physics I', units: 4, term: t, grade: 'C', status: 'COMPLETED' },
      { code: 'CMPE 30', title: 'Programming in C', units: 3, term: t, grade: 'C+', status: 'COMPLETED' },
      { code: 'CS 151', title: 'Object-Oriented Design', units: 3, term: t, grade: 'W', status: 'NOT_CREDITED' },
      { code: 'CS 152', title: 'Programming Paradigms', units: 3, term: t, grade: 'WU', status: 'NOT_CREDITED' },
      { code: 'CS 154', title: 'Formal Languages', units: 3, term: t, grade: 'F', status: 'NOT_CREDITED' },
    ]);
  });

  // Fixed defect (FR-6 term): guardExtractedCourses used to rebuild each course from its own line
  // without the heading, so every stored course had term null.
  it('the "Fall 2025" heading above the table becomes each course term', async () => {
    const { courses } = await uploadTranscript(T2);
    expect(courses.map((c) => c.term)).toEqual(Array(9).fill('Fall 2025'));
  });

  it('keeps the 9-digit ID out of every table and body', async () => {
    const { client } = await uploadTranscript(T2);
    await expectNoneStored(client, ['010203040']);
  });

  // DEFECT: "3.00 CR" is read as "3.00 credits" (UNITS_RE accepts "cr" as a unit word), so the CR
  // grade disappears, the course becomes In Progress and "3.00" leaks into the title.
  it('a CR grade after the units column is kept and the course is Completed (FR-6)', async () => {
    const { courses } = await uploadTranscript(['Spring 2026', 'ENGR 10W Technical Writing 3.00 3.00 CR 0.000', 'CS 49J Programming in Java 3.0 CR'].join('\n'));
    expect(rows(courses)).toEqual([
      { code: 'ENGR 10W', title: 'Technical Writing', units: 3, term: 'Spring 2026', grade: 'CR', status: 'COMPLETED' },
      { code: 'CS 49J', title: 'Programming in Java', units: 3, term: 'Spring 2026', grade: 'CR', status: 'COMPLETED' },
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Term headings above groups of courses                            */
/* ------------------------------------------------------------------ */

describe('T3 term headings', () => {
  it('a term printed in the row is kept', async () => {
    const { courses } = await uploadTranscript(
      ['Fall 2024', 'CMPE 110 Electronics for Computing Systems 3.0 A Summer 2025', 'CMPE 120 | Computer Organization | 3 | Spring 2026 | B'].join('\n'),
    );
    expect(courses.map((c) => c.term)).toEqual(['Summer 2025', 'Spring 2026']);
  });

  // Fixed defect (FR-6 term): heading terms used to be dropped by guardExtractedCourses (see T2).
  it('applies each heading to the courses below it, and a row term beats the heading', async () => {
    const { courses } = await uploadTranscript(
      [
        'Fall 2024',
        'CMPE 30 Programming in C 3.0 A',
        'MATH 42 Discrete Math 3.0 B-',
        'Spring 2025 Term',
        'CMPE 50 Object-Oriented Concepts 3.0 A',
        'Semester: Fall 2025',
        'CMPE 102 Assembly Language Programming 3.0 B',
        'CMPE 110 Electronics for Computing Systems 3.0 A Summer 2025',
      ].join('\n'),
    );
    expect(courses.map((c) => [c.code, c.term])).toEqual([
      ['CMPE 30', 'Fall 2024'],
      ['MATH 42', 'Fall 2024'],
      ['CMPE 50', 'Spring 2025'],
      ['CMPE 102', 'Fall 2025'],
      ['CMPE 110', 'Summer 2025'],
    ]);
  });

  // Heading variants ("Summer 2025 Session", "2024 Fall") are probed in tests/unit/edge/transcript-parsing.test.ts.
});

/* ------------------------------------------------------------------ */
/* 4-6. Codes, plus/minus grades, every grade kind                     */
/* ------------------------------------------------------------------ */

describe('T4 hyphenated and suffixed codes', () => {
  it('normalises CS-146, CS 46B, ENGR 10W, MATH 30P, CMPE146', async () => {
    const { courses } = await uploadTranscript(
      [
        'CS-146 Data Structures and Algorithms 3.0 A Fall 2025',
        'CS 46B Introduction to Data Structures 4.0 B Fall 2025',
        'ENGR 10W Technical Writing 3.0 A- Fall 2025',
        'MATH 30P Calculus Preparation 3.0 B+ Fall 2025',
        'CMPE146 Embedded Systems 3.0 A Fall 2025',
        'CS 100W Technical Writing Workshop 3.0 A- Fall 2025',
        'MATH 129A Linear Algebra I 3.0 C Fall 2025',
      ].join('\n'),
    );
    expect(courses.map((c) => `${c.code}|${c.title}|${c.grade}`)).toEqual([
      'CS 146|Data Structures and Algorithms|A',
      'CS 46B|Introduction to Data Structures|B',
      'ENGR 10W|Technical Writing|A-',
      'MATH 30P|Calculus Preparation|B+',
      'CMPE 146|Embedded Systems|A',
      'CS 100W|Technical Writing Workshop|A-',
      'MATH 129A|Linear Algebra I|C',
    ]);
  });

  // DEFECT: "CMPE 180-92" (a real SJSU code) becomes code "CMPE 180" and title "-92 Data Structures".
  it('a dash-number section code "CMPE 180-92" keeps its whole code', async () => {
    const { courses } = await uploadTranscript('CMPE 180-92 Data Structures and Algorithms in C++ 3.0 B Fall 2025');
    expect(courses[0].code).toBe('CMPE 180-92');
    expect(courses[0].title).toBe('Data Structures and Algorithms in C++');
  });
});

describe('T5/T6 grades and statuses', () => {
  const T6 = [
    'Fall 2025',
    'CS 101 Grade A Plus 3.0 A+',
    'CS 102 Grade A Minus 3.0 A-',
    'CS 103 Grade B Plus 3.0 B+',
    'CS 104 Grade C Minus 3.0 C-',
    'CS 105 Grade D Plus 3.0 D+',
    'CS 106 Grade D Minus 3.0 D-',
    'KIN 8 Beginning Badminton 1.0 P',
    'KIN 9 Beginning Tennis 1.0 NP',
    'CS 160 Software Engineering 3.0 I',
    'CS 171 Machine Learning 3.0 RD',
    'CS 174 Server-side Web Programming 3.0 AU',
    'CS 166 Information Security 3.0 IP',
    'CS 175 Mobile Device Development 3.0',
    'CS 176 Cloud Computing 3.0 In Progress',
    'CS 177 Robotics 3.0 --',
    'EE 98 Intro to Circuits 3.0 F',
    'EE 99 Circuits Lab 1.0 W',
    'EE 97 Signals 3.0 WU',
    'EE 96 Systems 3.0 NC',
  ].join('\n');

  it('maps every grade to the status FR-6 and the SPEC decision give', async () => {
    const { courses } = await uploadTranscript(T6);
    expect(courses.map((c) => [c.code, c.grade, c.status])).toEqual([
      ['CS 101', 'A+', 'COMPLETED'],
      ['CS 102', 'A-', 'COMPLETED'],
      ['CS 103', 'B+', 'COMPLETED'],
      ['CS 104', 'C-', 'COMPLETED'],
      ['CS 105', 'D+', 'COMPLETED'],
      ['CS 106', 'D-', 'COMPLETED'],
      ['KIN 8', 'P', 'COMPLETED'],
      ['KIN 9', 'NP', 'COMPLETED'],
      ['CS 160', 'I', 'COMPLETED'],
      ['CS 171', 'RD', 'COMPLETED'],
      ['CS 174', 'AU', 'COMPLETED'],
      ['CS 166', null, 'IN_PROGRESS'],
      ['CS 175', null, 'IN_PROGRESS'],
      ['CS 176', null, 'IN_PROGRESS'],
      ['CS 177', null, 'IN_PROGRESS'],
      ['EE 98', 'F', 'NOT_CREDITED'],
      ['EE 99', 'W', 'NOT_CREDITED'],
      ['EE 97', 'WU', 'NOT_CREDITED'],
      ['EE 96', 'NC', 'NOT_CREDITED'],
    ]);
    expect(courses.every((c) => c.units !== null)).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 7. Transfer and test credit                                         */
/* ------------------------------------------------------------------ */

describe('T7 transfer and test credit sections', () => {
  const T7 = [
    'Spring 2025',
    'CMPE 50 Object-Oriented Concepts 3.0 A',
    'Transfer Credit',
    'De Anza College',
    'MATH 1A Calculus I 5.0 A',
    'ENGL 1A Composition 4.0 B',
    'Test Credit',
    'AP Calculus BC 5.0 P',
    'AP Computer Science A 3.0 P',
    'Total Transfer Units 17.00',
  ].join('\n');

  it('reads transfer courses and never turns AP lines or totals into courses', async () => {
    const { courses } = await uploadTranscript(T7);
    expect(courses.map((c) => `${c.code}|${c.title}|${c.units}|${c.grade}`)).toEqual([
      'CMPE 50|Object-Oriented Concepts|3|A',
      'MATH 1A|Calculus I|5|A',
      'ENGL 1A|Composition|4|B',
    ]);
  });

  it('transfer courses are not given the term of the heading above the transfer section', async () => {
    // Passes today only because heading terms are dropped (T2); the parser itself leaks the term,
    // see the unit probe "transfer section ends the heading term".
    const { courses } = await uploadTranscript(T7);
    expect(byCode(courses, 'MATH 1A').term).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* 8. Repeated courses and trailing annotations                        */
/* ------------------------------------------------------------------ */

describe('T8 repeated courses', () => {
  it('keeps both attempts of a repeated course, each with its own term and grade', async () => {
    const { courses } = await uploadTranscript(
      ['CMPE 30 Programming in C 3.0 F Fall 2023', 'CMPE 30 Programming in C 3.0 B Spring 2024'].join('\n'),
    );
    expect(rows(courses)).toEqual([
      { code: 'CMPE 30', title: 'Programming in C', units: 3, term: 'Fall 2023', grade: 'F', status: 'NOT_CREDITED' },
      { code: 'CMPE 30', title: 'Programming in C', units: 3, term: 'Spring 2024', grade: 'B', status: 'COMPLETED' },
    ]);
  });

  // DEFECT (FR-6/FR-7): a repeat marker after the grade ("F 0.000 R", "F *", "W Withdrew")
  // hides the grade, so a failed or withdrawn course becomes In Progress.
  it('a repeat/withdraw marker after the grade keeps the course Not Credited', async () => {
    const { courses } = await uploadTranscript(
      [
        'Fall 2023',
        'CS 154 Formal Languages 3.00 0.00 F 0.000 R',
        'CS 155 Design of Algorithms 3.0 F *',
        'EE 90 Circuits 3.0 W Withdrew',
        'CMPE 30 Programming in C 3.0 B Spring 2024 Repeated',
      ].join('\n'),
    );
    expect(courses.map((c) => [c.code, c.grade, c.status])).toEqual([
      ['CS 154', 'F', 'NOT_CREDITED'],
      ['CS 155', 'F', 'NOT_CREDITED'],
      ['EE 90', 'W', 'NOT_CREDITED'],
      ['CMPE 30', 'B', 'COMPLETED'],
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* 9. GPA and unit totals, other non-course lines                      */
/* ------------------------------------------------------------------ */

describe('T9 non-course lines', () => {
  it('ignores GPA, totals, page numbers, headers and the name', async () => {
    const { courses } = await uploadTranscript(
      [
        'SAN JOSE STATE UNIVERSITY',
        'UNOFFICIAL TRANSCRIPT',
        'Alex Chen',
        'Program: BS Computer Engineering',
        'Course Title Units Grade',
        'CMPE 146 Embedded Systems 3.0 A Fall 2026',
        'TERM GPA: 3.20 TERM TOTALS 30.00 24.00 70.00',
        'CUM GPA: 3.40 Units Attempted 60.00 Earned 54.00',
        'Cumulative GPA 3.40',
        'Total Units 54.00',
        'Units Earned: 54.0 GPA Units: 50.0 Points: 170.0',
        'MAJOR GPA 3.50',
        'Term Totals: 12.0 12.0 42.0 3.50',
        'In Progress Units 6.0',
        'Page 1 of 2',
        'PAGE 2 OF 2',
        'End of Unofficial Transcript',
      ].join('\n'),
    );
    expect(courses.map((c) => c.code)).toEqual(['CMPE 146']);
  });
});

/* ------------------------------------------------------------------ */
/* 10. Two-column layouts                                              */
/* ------------------------------------------------------------------ */

describe('T10 two-column layout', () => {
  it('splits two courses drawn side by side on one baseline', async () => {
    const { courses } = await uploadPositioned([
      [[30, 'CMPE 102'], [80, 'Assembly Language'], [230, '3.0'], [270, 'A'], [410, 'CMPE 110'], [460, 'Electronics'], [610, '3.0'], [650, 'W']],
      [[30, 'MATH 129A'], [80, 'Linear Algebra'], [230, '3.0'], [270, 'NC'], [410, 'CMPE 148'], [460, 'Computer Networks I'], [610, '3.0'], [650, 'B+']],
    ]);
    expect(courses.map((c) => [c.code, c.title, c.grade, c.status])).toEqual([
      ['CMPE 102', 'Assembly Language', 'A', 'COMPLETED'],
      ['CMPE 110', 'Electronics', 'W', 'NOT_CREDITED'],
      ['MATH 129A', 'Linear Algebra', 'NC', 'NOT_CREDITED'],
      ['CMPE 148', 'Computer Networks I', 'B+', 'COMPLETED'],
    ]);
  });

  // DEFECT: a two-column term layout ("Fall 2024" over the left column, "Spring 2025" over the right)
  // gives every course term null.
  it('two term headings on one line give each column its own term', async () => {
    const { courses } = await uploadPositioned([
      [[30, 'Fall 2024'], [410, 'Spring 2025']],
      [[30, 'CMPE 102'], [80, 'Assembly Language'], [230, '3.0'], [270, 'A'], [410, 'CMPE 110'], [460, 'Electronics'], [610, '3.0'], [650, 'B']],
    ]);
    expect(courses.map((c) => c.term)).toEqual(['Fall 2024', 'Spring 2025']);
  });
});

/* ------------------------------------------------------------------ */
/* 11. Personal identifiers in many places                             */
/* ------------------------------------------------------------------ */

describe('T11 personal identifiers', () => {
  it('removes IDs, birth dates and addresses labelled in many ways, including mid-line', async () => {
    const text = [
      'Name: Alex Chen Campus ID 87654321 Program: BSCMPE',
      'Student ID Number: 012-345-678',
      'D.O.B. 01.02.2002',
      'Emplid 246813579 Birthdate 3/4/2001',
      'Date of Birth: January 2, 2002',
      'Permanent Address: 77 Oak Avenue',
      'Name: Alex Chen Address: 18 Willow Lane, San Jose, CA 95112 Program: CMPE',
      'Home Address:',
      '900 Maple Drive',
      'Santa Clara, CA 95050',
      'Student Number: S7654321',
      'SID# 123-45-6789',
      'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
    ].join('\n');
    const { client, courses } = await uploadTranscript(text);
    expect(rows(courses)).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A', status: 'COMPLETED' },
    ]);
    await expectNoneStored(client, [
      '87654321',
      '012-345-678',
      '01.02.2002',
      '246813579',
      '3/4/2001',
      'January 2, 2002',
      '77 Oak',
      '18 Willow',
      '95112',
      '900 Maple',
      '95050',
      'S7654321',
      '123-45-6789',
    ]);
    // The document row never keeps the file name or the file.
    const doc = (await client.workspace()).body.documents.transcript;
    expect(doc?.originalName).toBe('Unofficial transcript.pdf');
  });

  it('a transcript file name holding the student ID is not stored', async () => {
    const client = new Client();
    await client.start();
    const res = await client.upload('transcript', 'chen_555443333_transcript.pdf', await makeTextPdf('CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A'));
    expect(res.status, res.text).toBe(200);
    await expectNoneStored(client, ['555443333']);
  });

  // redactPersonalInfo misses "ID 12345678" and "Born 02 Jan 2002" without colons, but only the
  // course list is stored, so nothing leaks. Regression guard for that design.
  it('pipe-separated header "ID 12345678 | Born 02 Jan 2002" is removed', async () => {
    const { client } = await uploadTranscript(
      ['Alex Chen | ID 12345678 | Born 02 Jan 2002', 'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A'].join('\n'),
    );
    await expectNoneStored(client, ['12345678', '02 Jan 2002']);
  });

  // redactPersonalInfo misses these labels too; again only courses are stored, so nothing leaks.
  it('addresses labelled "Mailing addr:", "Residence:", "Street:", "Address Line 1:" are removed', async () => {
    const { client } = await uploadTranscript(
      [
        'Mailing addr: 77 Oak Avenue',
        'Residence: 100 Example Street',
        'Street: 5 Pine Road',
        'Local Address Line 1: 12 Elm Way',
        'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
      ].join('\n'),
    );
    await expectNoneStored(client, ['77 Oak Avenue', '100 Example Street', '5 Pine Road', '12 Elm Way']);
  });
});

/* ------------------------------------------------------------------ */
/* 12. Integer units and the analysis (FR-7)                           */
/* ------------------------------------------------------------------ */

describe('T12 Not Credited courses never support a requirement (FR-7)', () => {
  it('an F course in whitespace columns supports nothing', async () => {
    const { client } = await uploadTranscript(['Fall 2024', 'CS 154 Formal Languages 3.00 0.00 F 0.000'].join('\n'));
    const { match } = await analyzeAgainst(client, 'Formal Languages');
    expect(match.status).toBe('NOT_FOUND');
    expect(match.evidenceText ?? '').not.toContain('CS 154');
  });

  it('a Completed course in the same layout does support it (control)', async () => {
    const { client } = await uploadTranscript(['Fall 2024', 'CS 154 Formal Languages 3.00 3.00 A 12.000'].join('\n'));
    const { match } = await analyzeAgainst(client, 'Formal Languages');
    expect(match.status).toBe('TRANSCRIPT_ONLY');
    expect(match.evidenceText).toContain('CS 154');
  });

  // DEFECT (FR-7): with integer units ("3 NC"), the units and grade are folded into the title,
  // the grade is lost, the course is In Progress and it is used as evidence.
  it('an NC course with integer units ("Circuits III 3 NC") supports nothing', async () => {
    const { client, courses } = await uploadTranscript(['Spring 2025', 'EE 92 Circuits III 3 NC'].join('\n'));
    expect(rows(courses)).toEqual([
      { code: 'EE 92', title: 'Circuits III', units: 3, term: 'Spring 2025', grade: 'NC', status: 'NOT_CREDITED' },
    ]);
    const { match } = await analyzeAgainst(client, 'Circuits III');
    expect(match.status).toBe('NOT_FOUND');
  });

  // DEFECT (FR-7): a failed course with a repeat marker is In Progress and becomes evidence.
  it('a failed course marked "F *" supports nothing', async () => {
    const { client } = await uploadTranscript(['Fall 2024', 'CS 154 Formal Languages 3.0 F *'].join('\n'));
    const { match } = await analyzeAgainst(client, 'Formal Languages');
    expect(match.status).toBe('NOT_FOUND');
  });
});

/* ------------------------------------------------------------------ */
/* 13. Cell-positioned whitespace columns                              */
/* ------------------------------------------------------------------ */

describe('T13 cell-positioned columns (runs drawn right to left)', () => {
  it('rebuilds each row in x order when the code is the first column', async () => {
    const { courses } = await uploadCells([
      ['Course', 'Title', 'Units', 'Grade'],
      ['CMPE 131', 'Software Eng I', '3.00', 'A'],
      ['CMPE 133', 'Software Eng II', '3.00', 'NC'],
      ['CMPE 195A', 'Senior Project I', '2.00', ''],
    ]);
    expect(courses.map((c) => [c.code, c.title, c.units, c.grade, c.status])).toEqual([
      ['CMPE 131', 'Software Eng I', 3, 'A', 'COMPLETED'],
      ['CMPE 133', 'Software Eng II', 3, 'NC', 'NOT_CREDITED'],
      ['CMPE 195A', 'Senior Project I', 2, null, 'IN_PROGRESS'],
    ]);
  });

  // DEFECT (FR-5/FR-6): a table whose first column is the term ("Fall 2025 CMPE 131 ...") is
  // rejected with NO_COURSES_FOUND: CODE_RE only accepts a code at the very start of the line.
  it('rebuilds each row in x order and parses it', async () => {
    const { courses } = await uploadCells([
      ['Term', 'Course', 'Title', 'Units', 'Grade'],
      ['Fall 2025', 'CMPE 131', 'Software Engineering I', '3.00', 'A'],
      ['Fall 2025', 'CMPE 133', 'Software Engineering II', '3.00', 'NC'],
      ['Spring 2026', 'CMPE 195A', 'Senior Project I', '2.00', ''],
    ]);
    expect(rows(courses)).toEqual([
      { code: 'CMPE 131', title: 'Software Engineering I', units: 3, term: 'Fall 2025', grade: 'A', status: 'COMPLETED' },
      { code: 'CMPE 133', title: 'Software Engineering II', units: 3, term: 'Fall 2025', grade: 'NC', status: 'NOT_CREDITED' },
      { code: 'CMPE 195A', title: 'Senior Project I', units: 2, term: 'Spring 2026', grade: null, status: 'IN_PROGRESS' },
    ]);
  });
});
