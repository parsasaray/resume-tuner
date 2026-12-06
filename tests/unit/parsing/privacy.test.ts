import { describe, expect, it } from 'vitest';
import { containsPersonalInfo, extractText, parseTranscript, redactPersonalInfo } from '@/lib/parsing';
import { FIXTURE_TEXT, makeCellPdf, readFixture } from '../../fixtures/helpers';

const COURSE_ROWS = FIXTURE_TEXT.transcript_A.split('\n').slice(4);
const ROW = 'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A';

describe('redactPersonalInfo (FR-9)', () => {
  it('removes the student ID, birth date and address from transcript_A', () => {
    const { text, removed } = redactPersonalInfo(FIXTURE_TEXT.transcript_A);
    expect(text).not.toContain('123456789');
    expect(text).not.toContain('2002-01-02');
    expect(text).not.toContain('100 Example Street');
    expect(text).not.toMatch(/Student ID|Birth date|Home address/i);
    expect(removed).toEqual({ studentId: 1, birthDate: 1, address: 1 });
    expect(text).toBe(['Alex Chen', ...COURSE_ROWS].join('\n'));
    expect(containsPersonalInfo(text)).toBe(false);
  });

  it('works on text extracted from the PDF and keeps all seven courses', async () => {
    const raw = await extractText(readFixture('transcript_A.pdf'), 'pdf', 'TRANSCRIPT');
    expect(containsPersonalInfo(raw)).toBe(true);
    const { text } = redactPersonalInfo(raw);
    expect(containsPersonalInfo(text)).toBe(false);
    expect(parseTranscript(text)).toHaveLength(7);
  });

  it.each([
    ['SID: 012345678', 'studentId'],
    ['SID 87654321', 'studentId'],
    ['Student No. 1234567', 'studentId'],
    ['Student Number: 7654321', 'studentId'],
    ['ID Number: A1234567', 'studentId'],
    ['Campus ID: 00123456', 'studentId'],
    ['987654321', 'studentId'],
    ['123-45-6789', 'studentId'],
    ['DOB: 01/02/2002', 'birthDate'],
    ['D.O.B. 2002-01-02', 'birthDate'],
    ['Date of Birth: January 2, 2002', 'birthDate'],
    ['Birthday: Jan 2 2002', 'birthDate'],
    ['Address: 100 Example Street', 'address'],
    ['Mailing Address: PO Box 12, San Jose, CA 95112', 'address'],
    ['Permanent address: 42 Oak Ave Apt 3', 'address'],
    ['100 Example Street', 'address'],
    ['42 N. Main St', 'address'],
    ['San Jose, CA 95112', 'address'],
  ] as const)('removes "%s"', (line, category) => {
    const { text, removed } = redactPersonalInfo(`Alex Chen\n${line}\n${ROW}`);
    expect(removed[category]).toBeGreaterThan(0);
    expect(text).toBe(`Alex Chen\n${ROW}`);
    expect(containsPersonalInfo(line)).toBe(true);
  });

  it('keeps the name when personal fields share its line', () => {
    expect(redactPersonalInfo('Alex Chen   Student ID: 123456789   DOB: 2002-01-02').text).toBe('Alex Chen');
  });

  it('never touches course rows, units, terms or years', () => {
    const rows = [
      ...COURSE_ROWS,
      'CMPE 146 Embedded Systems 3.0 A',
      'CS 46B Introduction to Data Structures 4 units Spring 2024 B+',
      'Term GPA 3.50 Cumulative Units 64.0',
      'Fall 2026',
    ].join('\n');
    expect(redactPersonalInfo(rows).text).toBe(rows);
    expect(containsPersonalInfo(rows)).toBe(false);
  });

  it('does not flag the resume or job fixtures, or contact lines', () => {
    for (const text of [FIXTURE_TEXT.resume_A, FIXTURE_TEXT.resume_full, FIXTURE_TEXT.job_A, FIXTURE_TEXT.job_oneLine]) {
      expect(containsPersonalInfo(text)).toBe(false);
      expect(redactPersonalInfo(text).text).toBe(text);
    }
    const contact = 'alex@example.com | (408) 555-0100 | linkedin.com/in/alexchen';
    expect(redactPersonalInfo(contact).text).toBe(contact);
  });

  it('does not flag ids, timestamps or JSON that hold no personal data', () => {
    const json = JSON.stringify({ id: 'clx9a8b7c6d5e4f3g2h1', createdAt: '2026-12-05T10:00:00.000Z', size: 1234567890 });
    expect(containsPersonalInfo(json)).toBe(false);
  });

  it('keeps sentences that use the word "address"', () => {
    const line = 'Built a parser to address slow reports.';
    expect(redactPersonalInfo(line).text).toBe(line);
  });
});

describe('redactPersonalInfo review fixes', () => {
  it('removes an ID and birth date when PDF header fields are joined with single spaces', async () => {
    const pdf = await makeCellPdf([
      ['Name: Alex Chen', '', 'Student ID: 12345678'],
      ['Program: CMPE', '', 'Date of Birth: 01/02/2002'],
      ['CMPE 146', 'Embedded Systems', '3 units', 'Fall 2026', 'A'],
    ]);
    const raw = await extractText(pdf, 'pdf', 'TRANSCRIPT');
    expect(raw).toContain('Name: Alex Chen Student ID: 12345678');
    const { text, removed } = redactPersonalInfo(raw);
    expect(text).not.toContain('12345678');
    expect(text).not.toContain('01/02/2002');
    expect(text).not.toMatch(/Student ID|Date of Birth/i);
    expect(text.split('\n')).toEqual(['Name: Alex Chen', 'Program: CMPE', 'CMPE 146 Embedded Systems 3 units Fall 2026 A']);
    expect(removed.studentId).toBe(1);
    expect(removed.birthDate).toBe(1);
    expect(containsPersonalInfo(text)).toBe(false);
  });

  it.each([
    ['Name: Alex Chen Birth date: 2002-01-02', 'Name: Alex Chen'],
    ['Alex Chen DOB: January 2, 2002', 'Alex Chen'],
    ['Alex Chen DOB 2 Jan 2002 Program: CMPE', 'Alex Chen Program: CMPE'],
    ['Alex Chen SID 87654321 Program: CMPE', 'Alex Chen Program: CMPE'],
    ['Alex Chen Home address: 100 Example Street', 'Alex Chen'],
  ])('removes the value from "%s" and keeps the other fields', (line, kept) => {
    expect(redactPersonalInfo(line).text).toBe(kept);
    expect(containsPersonalInfo(line)).toBe(true);
  });

  it('keeps an email address label', () => {
    const line = 'Alex Chen Email address: alex@example.com';
    expect(redactPersonalInfo(line).text).toBe(line);
  });

  it('never cuts course rows whose title ends in a street word', () => {
    const rows = [
      'POLS 150 The Supreme Court 3.0 A',
      'FIN 171 Wall Street Finance 3.0 B',
      'HIST 140 The Silk Road 3 units Fall 2025 B',
      'CMPE-146 Embedded Systems Square Way 3 units Fall 2026 A',
    ].join('\n');
    expect(redactPersonalInfo(rows).text).toBe(rows);
    expect(containsPersonalInfo(rows)).toBe(false);
    expect(parseTranscript(rows).map((course) => course.code)).toEqual(['POLS 150', 'FIN 171', 'HIST 140', 'CMPE 146']);
  });

  it('keeps a resume bullet with a number before a street word', () => {
    const line = 'Organized 2 Annual Canned Food Drive events';
    expect(redactPersonalInfo(line).text).toBe(line);
    expect(containsPersonalInfo(line)).toBe(false);
  });

  it('still removes a street address mid-line when a city/state/ZIP follows', () => {
    expect(redactPersonalInfo('Alex Chen 100 Example Street\nSan Jose, CA 95112').text).toBe('Alex Chen');
    expect(redactPersonalInfo('Alex Chen | 42 Oak Ave Apt 3').text).toBe('Alex Chen');
  });
});
