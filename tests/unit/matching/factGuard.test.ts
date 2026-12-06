import { describe, expect, it } from 'vitest';
import type { RawMatch } from '@/lib/ai/provider';
import {
  courseLabel,
  guardExtractedCourses,
  guardExtractedJob,
  guardExtractedResume,
  guardMatches,
} from '@/lib/analysis/factGuard';
import { baselineContext } from './baseline';

function raw(requirementId: string, resumeEntryIds: string[], courseIds: string[], reason = ''): RawMatch {
  return { requirementId, resumeEntryIds, courseIds, reason };
}

describe('guardMatches (fact guard rejection)', () => {
  it('drops fabricated ids and recomputes the status', () => {
    const ctx = baselineContext();
    const [, , , , pcb] = guardMatches(
      [raw('r-pcb', ['invented-entry'], ['invented-course'], 'Your PCB course covers this.')],
      ctx,
    );
    expect(pcb).toMatchObject({ status: 'NOT_FOUND', evidenceText: null, supportingCourseIds: [] });
    expect(pcb.reason).toBe('No resume entry or credited course shows this requirement.');
  });

  it('never uses HEADER entries as evidence', () => {
    const [python] = guardMatches([raw('r-python', ['e-name'], [])], baselineContext());
    expect(python.status).toBe('NOT_FOUND');
  });

  it('drops Not Credited course ids', () => {
    const [, embedded] = guardMatches([raw('r-embedded', [], ['c-ee90', 'c-146'])], baselineContext());
    expect(embedded).toMatchObject({ status: 'TRANSCRIPT_ONLY', courseId: 'c-146', supportingCourseIds: ['c-146'] });
  });

  it('returns exactly one match per requirement, in requirement order, even when the provider skips or repeats', () => {
    const ctx = baselineContext();
    const results = guardMatches(
      [raw('r-ds', [], ['c-126']), raw('r-ds', [], []), raw('unknown-req', ['e-python'], [])],
      ctx,
    );
    expect(results.map((r) => r.requirementId)).toEqual(ctx.requirements.map((r) => r.id));
    expect(results[3].status).toBe('TRANSCRIPT_ONLY');
    expect(results[0].status).toBe('NOT_FOUND');
  });

  it('prefers a Skills entry as evidence', () => {
    const [python] = guardMatches([raw('r-python', ['e-weather', 'e-python'], [])], baselineContext());
    expect(python).toMatchObject({ resumeEntryId: 'e-python', evidenceText: 'Python' });
  });

  it('keeps the provider reason (first sentence) only when nothing was dropped and the status holds', () => {
    const ctx = baselineContext();
    const [python] = guardMatches([raw('r-python', ['e-python'], [], 'Python is listed in Skills. Extra text.')], ctx);
    expect(python.reason).toBe('Python is listed in Skills.');

    const [, embedded] = guardMatches(
      [raw('r-embedded', ['fake'], ['c-146'], 'Your embedded project shows this.')],
      ctx,
    );
    expect(embedded.reason).toBe('CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.');
  });

  it('courseLabel joins code and title', () => {
    expect(courseLabel({ code: ' CMPE 146 ', title: 'Embedded Systems ' })).toBe('CMPE 146 Embedded Systems');
  });
});

describe('extraction guards', () => {
  const resumeText = 'Alex Chen\nSkills\nPython\nProjects\nWeather   Dashboard - Built a Python dashboard.';

  it('keeps resume entries that occur in the source (whitespace and case insensitive)', () => {
    const kept = guardExtractedResume(
      [
        { section: 'SKILLS', text: 'python' },
        { section: 'PROJECTS', text: 'Weather Dashboard - built a python dashboard.' },
        { section: 'SKILLS', text: 'Kubernetes' },
        { section: 'OTHER', text: '   ' },
      ],
      resumeText,
    );
    expect(kept.map((e) => e.text)).toEqual(['python', 'Weather Dashboard - built a python dashboard.']);
  });

  it('keeps courses only when their code occurs in the source', () => {
    const transcript = 'CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A\nCMPE126 | Data Structures | 3 units';
    const kept = guardExtractedCourses(
      [
        { code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' },
        { code: 'CMPE 126', title: 'Data Structures', units: 3, term: null, grade: null },
        { code: 'CMPE 999', title: 'Embedded Systems', units: 3, term: null, grade: 'A' },
        { code: 'CMPE 146', title: 'Quantum Computing', units: 3, term: null, grade: 'A' },
      ],
      transcript,
    );
    expect(kept.map((c) => `${c.code} ${c.title}`)).toEqual(['CMPE 146 Embedded Systems', 'CMPE 126 Data Structures']);
  });

  it('keeps job fields and requirements that occur in the posting', () => {
    const posting = 'Job title: Embedded Software Intern\nCompany: Acme Devices\nRequired: Python; embedded development.';
    const job = guardExtractedJob(
      {
        title: 'Embedded Software Intern',
        company: 'Globex',
        requirements: [
          { text: 'Python', priority: 'REQUIRED' },
          { text: 'Embedded Development', priority: 'REQUIRED' },
          { text: 'AWS', priority: 'PREFERRED' },
        ],
      },
      posting,
    );
    expect(job).toEqual({
      title: 'Embedded Software Intern',
      company: null,
      requirements: [
        { text: 'Python', priority: 'REQUIRED' },
        { text: 'Embedded Development', priority: 'REQUIRED' },
      ],
    });
  });
});
