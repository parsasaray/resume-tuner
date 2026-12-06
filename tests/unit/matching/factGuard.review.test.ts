/** Regression tests for the fact-guard review findings (course rows, provider reasons, resume extraction). */
import { describe, expect, it } from 'vitest';
import type { RawMatch } from '@/lib/ai/provider';
import { guardExtractedCourses, guardExtractedJob, guardExtractedResume, guardMatches } from '@/lib/analysis/factGuard';
import { gradeToStatus } from '@/lib/parsing/transcriptParser';
import { baselineContext } from './baseline';

function raw(requirementId: string, resumeEntryIds: string[], courseIds: string[], reason = ''): RawMatch {
  return { requirementId, resumeEntryIds, courseIds, reason };
}

const TRANSCRIPT = [
  'Student: Alex Chen',
  'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A',
  'CMPE 126 | Data Structures | 3 units | Spring 2027 | [no grade]',
  'MATH 30 | Calculus | 3 units | Fall 2025 | F',
  'EE 90 | Circuits | 3 units | Fall 2025 | W',
].join('\n');

describe('guardExtractedCourses checks each course against its own row (FR-6, FR-7)', () => {
  it('keeps correct proposals and takes the values from the row', () => {
    const kept = guardExtractedCourses(
      [
        { code: 'CMPE146', title: 'embedded systems', units: 4, term: null, grade: 'A' },
        { code: 'MATH 30', title: 'Calculus', units: 3, term: 'Fall 2025', grade: 'F' },
      ],
      TRANSCRIPT,
    );
    expect(kept).toEqual([
      { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' },
      { code: 'MATH 30', title: 'Calculus', units: 3, term: 'Fall 2025', grade: 'F' },
    ]);
  });

  it.each([
    ['a missing grade on an F row', { code: 'MATH 30', title: 'Calculus', units: 3, term: null, grade: null }],
    ['a passing grade on a W row', { code: 'EE 90', title: 'Circuits', units: 3, term: null, grade: 'A' }],
    ['a title from another row', { code: 'CMPE 146', title: 'Calculus', units: 3, term: null, grade: 'A' }],
  ])('never trusts %s: falls back to the rule-based parse', (_label, proposal) => {
    const kept = guardExtractedCourses([proposal], TRANSCRIPT);
    expect(kept.map((c) => [c.code, gradeToStatus(c.grade)])).toEqual([
      ['CMPE 146', 'COMPLETED'],
      ['CMPE 126', 'IN_PROGRESS'],
      ['MATH 30', 'NOT_CREDITED'],
      ['EE 90', 'NOT_CREDITED'],
    ]);
  });

  it('picks the matching row when a course was retaken', () => {
    const text = 'MATH 30 | Calculus | 3 units | Fall 2025 | F\nMATH 30 | Calculus | 3 units | Spring 2026 | B';
    const kept = guardExtractedCourses(
      [
        { code: 'MATH 30', title: 'Calculus', units: 3, term: null, grade: 'F' },
        { code: 'MATH 30', title: 'Calculus', units: 3, term: null, grade: 'B' },
      ],
      text,
    );
    expect(kept.map((c) => `${c.term} ${c.grade}`)).toEqual(['Fall 2025 F', 'Spring 2026 B']);
  });
});

describe('guardMatches checks the provider reason (FR-17, AI safety)', () => {
  it('drops a reason that invents tools, numbers or claims', () => {
    const [python] = guardMatches(
      [raw('r-python', ['e-python'], [], 'You used Python with AWS and C++ for 3 years and led a team of 5 engineers.')],
      baselineContext(),
    );
    expect(python.status).toBe('ON_RESUME');
    expect(python.reason).toBe('Your resume lists "Python" under Skills.');
  });

  it('drops a reason that cites a Not Credited course', () => {
    const [, embedded] = guardMatches(
      [raw('r-embedded', [], ['c-146'], 'CMPE 146 and your A in MATH 30 Calculus show strong embedded development.')],
      baselineContext(),
    );
    expect(embedded.status).toBe('TRANSCRIPT_ONLY');
    expect(embedded.reason).toBe('CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.');
  });

  it('keeps a reason that only restates the requirement and kept evidence', () => {
    const [, embedded] = guardMatches(
      [raw('r-embedded', [], ['c-146'], 'CMPE 146 Embedded Systems covers embedded development.')],
      baselineContext(),
    );
    expect(embedded.reason).toBe('CMPE 146 Embedded Systems covers embedded development.');
  });
});

describe('guardExtractedResume (FR-3)', () => {
  const resume = 'Alex Chen\nalex@example.com\nSkills\nJavaScript\nProjects\nWeather Dashboard - Drew charts with D3.';

  it('matches whole phrases only, so "Java" does not survive from "JavaScript"', () => {
    const kept = guardExtractedResume(
      [
        { section: 'SKILLS', text: 'Java' },
        { section: 'SKILLS', text: 'AWS' },
        { section: 'SKILLS', text: 'JavaScript' },
      ],
      resume,
    );
    expect(kept).toEqual([{ section: 'SKILLS', text: 'JavaScript' }]);
  });

  it('forces header-block text to HEADER so it is never evidence', () => {
    const kept = guardExtractedResume(
      [
        { section: 'SKILLS', text: 'Alex Chen' },
        { section: 'OTHER', text: 'alex@example.com' },
        { section: 'PROJECTS', text: 'Weather Dashboard - Drew charts with D3.' },
      ],
      resume,
    );
    expect(kept.map((e) => e.section)).toEqual(['HEADER', 'HEADER', 'PROJECTS']);
  });

  it('guardExtractedJob also matches whole phrases', () => {
    const job = guardExtractedJob(
      { title: null, company: null, requirements: [{ text: 'Java', priority: 'REQUIRED' }, { text: 'JavaScript', priority: 'REQUIRED' }] },
      'Required: JavaScript',
    );
    expect(job.requirements.map((r) => r.text)).toEqual(['JavaScript']);
  });
});
