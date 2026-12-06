import { describe, expect, it } from 'vitest';
import { identifyMissingItems } from '@/lib/analysis/missing';
import { templateWording } from '@/lib/analysis/recommendations';
import type { AnalysisCourse } from '@/lib/analysis/types';
import { guardWording } from '@/lib/analysis/wordingGuard';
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
    'CMPE 146 Embedded Systems (in progress)',
  ])('%s', (wording) => {
    expect(guardWording(wording, allowed)).toEqual({ ok: true, reasons: [] });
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
      });
      expect(result, wording).toEqual({ ok: true, reasons: [] });
    }
  });
});
