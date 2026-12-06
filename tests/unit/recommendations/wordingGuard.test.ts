import { describe, expect, it } from 'vitest';
import { identifyMissingItems } from '@/lib/analysis/missing';
import { templateWording } from '@/lib/analysis/recommendations';
import type { AnalysisCourse } from '@/lib/analysis/types';
import { contextNeutralWords, guardWording } from '@/lib/analysis/wordingGuard';
import { baselineMatches, courses, resumeA } from './fixtures';

const allowed = {
  texts: ['embedded development', 'CMPE 146', 'Embedded Systems', 'CMPE 146 Embedded Systems'],
};

describe('guardWording rejects', () => {
  it.each([
    ['an invented percentage', 'Embedded development (CMPE 146 Embedded Systems, 50%)'],
    ['an invented count', 'Embedded development across 3 projects in CMPE 146'],
    ['an invented tool: AWS', 'Embedded development with AWS (CMPE 146)'],
    ['an invented tool: C++', 'Embedded development in C++ (CMPE 146 Embedded Systems)'],
    ['an invented tool: Kubernetes', 'Embedded Systems coursework including Kubernetes'],
    ['a leadership claim', 'Led a team in CMPE 146 Embedded Systems'],
    ['an improvement claim', 'Improved embedded development in CMPE 146'],
    ['an award claim', 'Awarded for CMPE 146 Embedded Systems coursework'],
    ['an expertise claim', 'Expert in embedded development'],
    ['more than one line', 'CMPE 146 Embedded Systems\nEmbedded development'],
    ['empty text', '   '],
  ])('%s', (_label, wording) => {
    const result = guardWording(wording, allowed);
    expect(result.ok).toBe(false);
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it('text over 300 characters', () => {
    const long = Array.from({ length: 30 }, () => 'embedded development').join(' ');
    expect(long.length).toBeGreaterThan(300);
    expect(guardWording(long, allowed).ok).toBe(false);
  });

  it('the fabricated mock wording', () => {
    expect(guardWording('Improved throughput by 50% with AWS and C++; led a team', allowed).ok).toBe(false);
  });
});

describe('guardWording accepts', () => {
  it.each([
    'CMPE 146 Embedded Systems',
    'Embedded development (CMPE 146 Embedded Systems coursework)',
    'Relevant coursework: CMPE 146 Embedded Systems, covering embedded development',
    'Embedded Systems (CMPE146) course work in embedded development',
  ])('%s', (wording) => {
    expect(guardWording(wording, allowed)).toEqual({ ok: true, reasons: [] });
  });

  it('"(in progress)" when the course is In Progress', () => {
    const neutral = contextNeutralWords('COURSE', { title: 'Embedded Systems', status: 'IN_PROGRESS' });
    expect(guardWording('CMPE 146 Embedded Systems (in progress)', { ...allowed, neutral })).toEqual({ ok: true, reasons: [] });
  });

  it('accented course titles', () => {
    const texts = ['génie logiciel', 'GL 101', 'Génie Logiciel'];
    expect(guardWording('GL 101 Génie Logiciel coursework', { texts }).ok).toBe(true);
  });

  it('allows a claim-like word when the posting itself uses it', () => {
    const texts = ['advanced algorithms', 'CS 255', 'Advanced Algorithms'];
    expect(guardWording('Advanced algorithms (CS 255 Advanced Algorithms coursework)', { texts }).ok).toBe(true);
  });

  it('accepts every template wording for the baseline and for in-progress, lab and project courses', () => {
    const extra: AnalysisCourse[] = [
      ...courses,
      { id: 'cap', code: 'CMPE 195A', title: 'Senior Capstone Project', status: 'IN_PROGRESS' },
    ];
    const matches = [
      ...baselineMatches,
      { ...baselineMatches[1], requirementId: 'r7', requirementText: 'Real-time OS (RTOS), 2+ years', supportingCourseIds: ['cap'], courseId: 'cap' },
    ];
    const items = identifyMissingItems({ matches, courses: extra, resumeEntries: resumeA });
    expect(items.length).toBeGreaterThanOrEqual(8);
    for (const item of items) {
      const course = extra.find((c) => c.id === item.courseId);
      if (!course) throw new Error('course missing');
      const wording = templateWording(item, course);
      const result = guardWording(wording, {
        texts: [item.name, course.code, course.title, item.courseLabel, ...item.requirementTexts],
        neutral: contextNeutralWords(item.type, course),
      });
      expect(result, wording).toEqual({ ok: true, reasons: [] });
    }
  });
});

describe('guardWording status and kind words (FR-25)', () => {
  const ds = { texts: ['data structures', 'CMPE 126', 'Data Structures', 'CMPE 126 Data Structures'] };
  const inProgress = { ...ds, neutral: contextNeutralWords('SKILL', { title: 'Data Structures', status: 'IN_PROGRESS' }) };
  const completed = { ...allowed, neutral: contextNeutralWords('COURSE', { title: 'Embedded Systems', status: 'COMPLETED' }) };

  it.each([
    ['"completed" for an In Progress course', 'Data structures (CMPE 126 Data Structures coursework), completed', inProgress],
    ['an invented project', 'Completed data structures project', inProgress],
    ['"project" for a skill from a non-project course', 'Data structures project (CMPE 126 Data Structures)', inProgress],
    ['"in progress" for a Completed course', 'CMPE 146 Embedded Systems (in progress)', completed],
    ['"completed" with no status given', 'CMPE 146 Embedded Systems, completed', allowed],
  ])('rejects %s', (_label, wording, ctx) => {
    expect(guardWording(wording, ctx).ok).toBe(false);
  });

  it('allows "completed" for a Completed course and "project" for a capstone', () => {
    expect(guardWording('CMPE 146 Embedded Systems, completed', completed).ok).toBe(true);
    const cap = contextNeutralWords('COURSE', { title: 'Senior Capstone', status: 'IN_PROGRESS' });
    expect(guardWording('CMPE 195A Senior Capstone project (in progress)', { texts: ['CMPE 195A', 'Senior Capstone'], neutral: cap }).ok).toBe(true);
  });
});

describe('guardWording non-ASCII digits and letters (FR-25)', () => {
  const ds = { texts: ['data structures', 'CMPE 126', 'Data Structures', 'CMPE 126 Data Structures'] };
  it.each([
    ['fullwidth digits', 'Data structures \uff15\uff10\uff05'],
    ['Arabic-Indic digits', 'Data structures \u0665\u0660'],
    ['a Cyrillic tool name', 'Data structures with \u0421++'],
  ])('rejects %s', (_label, wording) => {
    expect(guardWording(wording, ds).ok).toBe(false);
  });

  it('still accepts a fullwidth form of a number that is in the documents', () => {
    expect(guardWording('CMPE \uff11\uff12\uff16 Data Structures', ds).ok).toBe(true);
  });
});
