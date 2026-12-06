/**
 * Pure probes for the rule-based transcript parser (FR-6). Lines first go through
 * redactPersonalInfo, as in the upload flow. it marks a defect found by this suite.
 */
import { describe, expect, it } from 'vitest';
import { redactPersonalInfo } from '@/lib/parsing/privacy';
import { gradeToStatus, parseTranscript } from '@/lib/parsing/transcriptParser';

function parse(text: string) {
  return parseTranscript(redactPersonalInfo(text).text).map((c) => ({ ...c, status: gradeToStatus(c.grade) }));
}

describe('course rows that parse correctly', () => {
  it.each([
    ['CMPE 131 Software Engineering I 3.00 3.00 A 12.000', 'CMPE 131', 'Software Engineering I', 3, 'A'],
    ['CS-146 Data Structures and Algorithms 3.00 3.00 B+ 9.900', 'CS 146', 'Data Structures and Algorithms', 3, 'B+'],
    ['PHYS 50 Physics I 4.00 4.00 C 8.000', 'PHYS 50', 'Physics I', 4, 'C'],
    ['CMPE 30 Programming in C 3.00 3.00 C+ 6.900', 'CMPE 30', 'Programming in C', 3, 'C+'],
    ['CS 154 Formal Languages 3.00 0.00 F 0.000', 'CS 154', 'Formal Languages', 3, 'F'],
    ['EE 91 Circuits II 3 credits WU', 'EE 91', 'Circuits II', 3, 'WU'],
    ['CS 46A Intro to Programming 4 units A', 'CS 46A', 'Intro to Programming', 4, 'A'],
    ['KIN 9 Beginning Tennis 1.00 0.00 NP 0.000', 'KIN 9', 'Beginning Tennis', 1, 'NP'],
    ['CS 176 Cloud Computing 3.00 In Progress', 'CS 176', 'Cloud Computing', 3, null],
    ['CMPE 120 | Computer Organization | 3 | Spring 2026 | NC', 'CMPE 120', 'Computer Organization', 3, 'NC'],
  ])('%s', (line, code, title, units, grade) => {
    const [course] = parse(line);
    expect(course).toMatchObject({ code, title, units, grade });
  });

  it('a merged two-column line yields both courses with their own grades', () => {
    expect(parse('CMPE 102 Assembly Language 3.0 A MATH 129A Linear Algebra 3.0 NC').map((c) => [c.code, c.grade])).toEqual([
      ['CMPE 102', 'A'],
      ['MATH 129A', 'NC'],
    ]);
  });

  it.each([
    'TERM GPA: 3.20 TERM TOTALS 30.00 24.00 70.00',
    'CUM GPA: 3.40 Units Attempted 60.00 Earned 54.00',
    'Total Transfer Units 12.00',
    'Units Earned: 54.0 GPA Units: 50.0 Points: 170.0',
    'MAJOR GPA 3.50',
    'Term Totals: 12.0 12.0 42.0 3.50',
    'In Progress Units 6.0',
    'PAGE 1 OF 2',
    'AP Calculus BC 5.0 P',
    'Student ID: 123456789',
    'SID 12345678',
    'DOB 01/02/2002',
  ])('non-course line "%s" is not a course', (line) => {
    expect(parse(line)).toEqual([]);
  });
});

describe('defects', () => {
  // UNITS_RE treats "CR" as a unit word ("3.0 cr"), so the CR grade is swallowed.
  it('a CR grade after the units is kept (FR-6)', () => {
    expect(parse('CS 49J Programming in Java 3.0 CR')[0]).toMatchObject({ title: 'Programming in Java', grade: 'CR', status: 'COMPLETED' });
  });

  it('ENGR 10W ... 3.00 3.00 CR 0.000 keeps a clean title and the CR grade', () => {
    expect(parse('ENGR 10W Technical Writing 3.00 3.00 CR 0.000')[0]).toMatchObject({ title: 'Technical Writing', grade: 'CR' });
  });

  // Anything after the grade other than numbers hides the grade; F/W become In Progress (FR-7).
  it.each([
    ['CS 154 Formal Languages 3.00 0.00 F 0.000 R', 'F'],
    ['CS 154 Formal Languages 3.0 F *', 'F'],
    ['CS 154 Formal Languages 3.00 0.00 F 0.000 (Repeated)', 'F'],
    ['EE 90 Circuits 3.0 W Withdrew', 'W'],
  ])('annotation after the grade: %s', (line, grade) => {
    expect(parse(line)[0]).toMatchObject({ grade, status: 'NOT_CREDITED' });
  });

  // An integer units column without a unit word is not recognised; the units and grade join the title.
  it.each([
    ['EE 92 Circuits III 3 NC', 'Circuits III', 'NC'],
    ['MATH 30 Calculus F 3', 'Calculus', 'F'],
    ['CMPE 146 Embedded Systems 3 A', 'Embedded Systems', 'A'],
  ])('integer units: %s', (line, title, grade) => {
    expect(parse(line)[0]).toMatchObject({ title, grade, units: 3 });
  });

  // A heading the parser does not know leaves the previous heading's term in force: a wrong term.
  it('"Summer 2025 Session" heading replaces the previous heading term', () => {
    const courses = parse(['Spring 2025', 'CMPE 50 Object-Oriented Concepts 3.0 A', 'Summer 2025 Session', 'MATH 129A Linear Algebra I 3.0 B'].join('\n'));
    expect(courses.map((c) => c.term)).toEqual(['Spring 2025', 'Summer 2025']);
  });

  it('registrar headings "2024 Fall", "Fall Semester 2025", "Fall 2026 - Regular Academic Session" set the term', () => {
    const courses = parse(
      [
        '2024 Fall',
        'CMPE 30 Programming in C 3.0 A',
        'Fall Semester 2025',
        'CMPE 102 Assembly Language 3.0 B',
        'Fall 2026 - Regular Academic Session',
        'CMPE 146 Embedded Systems 3.0 A',
      ].join('\n'),
    );
    expect(courses.map((c) => c.term)).toEqual(['Fall 2024', 'Fall 2025', 'Fall 2026']);
  });

  it('transfer section ends the heading term', () => {
    const courses = parse(['Spring 2025', 'CMPE 50 Object-Oriented Concepts 3.0 A', 'Transfer Credit', 'De Anza College', 'MATH 1A Calculus I 5.0 A'].join('\n'));
    expect(courses.map((c) => c.term)).toEqual(['Spring 2025', null]);
  });

  it('a row that starts with the term column is a course', () => {
    expect(parse('Fall 2025 CMPE 131 Software Engineering I 3.00 A')).toEqual([
      expect.objectContaining({ code: 'CMPE 131', title: 'Software Engineering I', term: 'Fall 2025', grade: 'A' }),
    ]);
  });

  it('dash-number code "CMPE 180-92" is kept whole', () => {
    expect(parse('CMPE 180-92 Data Structures 3.0 B')[0]).toMatchObject({ code: 'CMPE 180-92', title: 'Data Structures' });
  });
});
