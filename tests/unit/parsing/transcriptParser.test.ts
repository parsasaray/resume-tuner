import { describe, expect, it } from 'vitest';
import { extractText, gradeToStatus, normalizeGrade, parseTranscript, redactPersonalInfo } from '@/lib/parsing';
import { FIXTURE_TEXT, readFixture } from '../../fixtures/helpers';

const EXPECTED = [
  { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' },
  { code: 'CMPE 126', title: 'Data Structures', units: 3, term: 'Fall 2026', grade: null },
  { code: 'CMPE 140', title: 'Digital Logic Lab', units: 1, term: 'Spring 2026', grade: 'B' },
  { code: 'MATH 30', title: 'Calculus', units: 3, term: 'Spring 2025', grade: 'F' },
  { code: 'EE 90', title: 'Circuits', units: 3, term: 'Spring 2025', grade: 'W' },
  { code: 'EE 91', title: 'Circuits II', units: 3, term: 'Spring 2025', grade: 'WU' },
  { code: 'EE 92', title: 'Circuits III', units: 3, term: 'Spring 2025', grade: 'NC' },
];

describe('parseTranscript (FR-6)', () => {
  it('extracts the seven courses of transcript_A', () => {
    expect(parseTranscript(FIXTURE_TEXT.transcript_A)).toEqual(EXPECTED);
  });

  it('extracts them from the real PDF after privacy filtering', async () => {
    const raw = await extractText(readFixture('transcript_A.pdf'), 'pdf', 'TRANSCRIPT');
    expect(parseTranscript(redactPersonalInfo(raw).text)).toEqual(EXPECTED);
  });

  it('gives the statuses of TC-007', () => {
    expect(parseTranscript(FIXTURE_TEXT.transcript_A).map((c) => gradeToStatus(c.grade))).toEqual([
      'COMPLETED',
      'IN_PROGRESS',
      'COMPLETED',
      'NOT_CREDITED',
      'NOT_CREDITED',
      'NOT_CREDITED',
      'NOT_CREDITED',
    ]);
  });

  it('parses whitespace-separated rows', () => {
    const text = [
      'Unofficial Transcript',
      'Course Title Units Grade',
      'CMPE 146 Embedded Systems 3.0 A',
      'CS 46B Introduction to Data Structures 4 units Spring 2024 B+',
      'PHYS 50 Physics I 4.0',
      'CMPE150 Operating Systems 3 units Fall 2026 In Progress',
      'Term GPA 3.50 Units 10.0',
      'Total Units 14',
    ].join('\n');
    expect(parseTranscript(text)).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: null, grade: 'A' },
      { code: 'CS 46B', title: 'Introduction to Data Structures', units: 4, term: 'Spring 2024', grade: 'B+' },
      { code: 'PHYS 50', title: 'Physics I', units: 4, term: null, grade: null },
      { code: 'CMPE 150', title: 'Operating Systems', units: 3, term: 'Fall 2026', grade: null },
    ]);
  });

  it('ignores names, ID lines, headers, totals and GPA', () => {
    expect(parseTranscript('Alex Chen\nStudent ID: 123456789\nGPA 3.8\nTOTAL 14 units\nFall 2026')).toEqual([]);
  });
});

describe('gradeToStatus and normalizeGrade', () => {
  it.each(['F', 'W', 'WU', 'NC', 'f', 'wu', ' nc '])('"%s" is Not Credited', (grade) => {
    expect(gradeToStatus(grade)).toBe('NOT_CREDITED');
  });

  it.each([null, undefined, '', '  ', '[no grade]', 'IP', 'In Progress', '-', '--', 'N/A', 'TBD'])('%s is In Progress', (grade) => {
    expect(gradeToStatus(grade)).toBe('IN_PROGRESS');
    expect(normalizeGrade(grade)).toBeNull();
  });

  it.each(['A', 'B', 'C-', 'A+', 'P', 'CR', 'b'])('"%s" is Completed', (grade) => {
    expect(gradeToStatus(grade)).toBe('COMPLETED');
  });

  it('upper-cases and trims grades', () => {
    expect(normalizeGrade(' b+ ')).toBe('B+');
  });
});

describe('parseTranscript review fixes', () => {
  it('finds the grade among extra numeric columns (attempted, earned, grade, points)', () => {
    expect(parseTranscript('MATH 42 Discrete Math 3.00 0.00 F 0.000\nCMPE 146 Embedded Systems 3.00 3.00 A 12.000')).toEqual([
      { code: 'MATH 42', title: 'Discrete Math', units: 3, term: null, grade: 'F' },
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: null, grade: 'A' },
    ]);
    expect(gradeToStatus('F')).toBe('NOT_CREDITED');
  });

  it('takes a grade written before the units out of the title', () => {
    expect(parseTranscript('CS 46B Data Structures A 3.0')).toEqual([
      { code: 'CS 46B', title: 'Data Structures', units: 3, term: null, grade: 'A' },
    ]);
  });

  it('keeps title words that only look like grades', () => {
    expect(parseTranscript('CS 49C Programming in C 3.0\nPHYS 50 Physics I 4.0').map((course) => [course.title, course.grade])).toEqual([
      ['Programming in C', null],
      ['Physics I', null],
    ]);
  });

  it('applies a term heading to the courses under it until the next heading', () => {
    const text = [
      'Fall 2025',
      'CMPE 146 Embedded Systems 3.00 3.00 A 12.000',
      'MATH 42 Discrete Math 3.00 0.00 F 0.000',
      'Spring 2026 Term',
      'CMPE 126 Data Structures 3.0 B',
      'EE 90 Circuits 3 units Summer 2026 A',
    ].join('\n');
    expect(parseTranscript(text).map((course) => [course.code, course.term])).toEqual([
      ['CMPE 146', 'Fall 2025'],
      ['MATH 42', 'Fall 2025'],
      ['CMPE 126', 'Spring 2026'],
      ['EE 90', 'Summer 2026'],
    ]);
  });

  it('reads hyphenated course codes', () => {
    expect(parseTranscript('CMPE-146 Embedded Systems 3 units Fall 2026 A')).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' },
    ]);
  });

  it('splits two courses merged onto one line by a two-column layout', () => {
    expect(parseTranscript('CMPE 146 Embedded Systems 3.0 A MATH 42 Discrete Math 3.0 B')).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: null, grade: 'A' },
      { code: 'MATH 42', title: 'Discrete Math', units: 3, term: null, grade: 'B' },
    ]);
  });
});

describe('grade markers, integer units and term layouts', () => {
  it('keeps the grade before a repeat marker, but not before stray title text', () => {
    expect(parseTranscript('CS 154 Formal Languages 3.0 F R')[0]).toMatchObject({ grade: 'F', units: 3 });
    expect(parseTranscript('CS 154 Formal Languages 3.0 F Honors Section')[0].grade).toBeNull();
  });

  it('a title ending in a number with nothing after it is unchanged', () => {
    expect(parseTranscript('MATH 31 Calculus 2')[0]).toMatchObject({ title: 'Calculus 2', units: null, grade: null });
  });

  it('a lowercase "cr" is still a unit word', () => {
    expect(parseTranscript('CS 46A Intro to Programming 4 cr A')[0]).toMatchObject({ units: 4, grade: 'A' });
  });

  it('two term headings on one line give each column its own term; the next single heading resets both', () => {
    const text = ['Fall 2024 Spring 2025', 'CMPE 102 Assembly Language 3.0 A CMPE 110 Electronics 3.0 B', 'Fall 2025', 'CMPE 120 Computer Organization 3.0 A CMPE 124 Digital Design 3.0 B'].join('\n');
    expect(parseTranscript(text).map((c) => c.term)).toEqual(['Fall 2024', 'Spring 2025', 'Fall 2025', 'Fall 2025']);
  });
});
