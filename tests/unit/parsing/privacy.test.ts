import { describe, expect, it } from 'vitest';
import { containsPersonalInfo, extractText, parseTranscript, redactPersonalInfo } from '@/lib/parsing';
import { FIXTURE_TEXT, readFixture } from '../../fixtures/helpers';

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
