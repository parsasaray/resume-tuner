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
