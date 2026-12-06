import { describe, expect, it } from 'vitest';
import { AiOutputError, AiServiceError } from '@/lib/ai/provider';
import { identifyMissingItems } from '@/lib/analysis/missing';
import {
  generateRecommendations,
  rankRecommendations,
  sectionFor,
  templateWording,
} from '@/lib/analysis/recommendations';
import type { AnalysisCourse, MissingItemDraft } from '@/lib/analysis/types';
import { baselineMatches, courses, fakeProvider, resumeA, transcriptOnly } from './fixtures';

const baselineItems = () => identifyMissingItems({ matches: baselineMatches, courses, resumeEntries: resumeA });
const input = (items: MissingItemDraft[], courseList: AnalysisCourse[] = courses) => ({
  items,
  courses: courseList,
  resumeEntries: resumeA,
});

describe('sectionFor and templateWording', () => {
  it('maps types to sections (FR-24)', () => {
    expect(sectionFor('COURSE')).toBe('RELEVANT_COURSEWORK');
    expect(sectionFor('SKILL')).toBe('SKILLS');
    expect(sectionFor('LAB_OR_PROJECT_COURSE')).toBe('PROJECTS');
  });

  it('writes the documented templates', () => {
    const items = baselineItems();
    const get = (name: string) => {
      const item = items.find((i) => i.name === name);
      if (!item) throw new Error(name);
      return { item, course: courses.find((c) => c.id === item.courseId) as AnalysisCourse };
    };
    const c146 = get('CMPE 146 Embedded Systems');
    expect(templateWording(c146.item, c146.course)).toBe('CMPE 146 Embedded Systems');
    const c126 = get('CMPE 126 Data Structures');
    expect(templateWording(c126.item, c126.course)).toBe('CMPE 126 Data Structures (in progress)');
    const skill = get('embedded development');
    expect(templateWording(skill.item, skill.course)).toBe('Embedded development (CMPE 146 Embedded Systems coursework)');
    const lab = get('CMPE 140 Digital Logic Lab');
    expect(templateWording(lab.item, lab.course)).toBe('CMPE 140 Digital Logic Lab: course lab work in digital logic');
  });
});

describe('generateRecommendations', () => {
  it('makes one recommendation per baseline missing item with section, evidence and one line (TC-032, TC-034)', async () => {
    const items = baselineItems();
    const recs = await generateRecommendations(fakeProvider(), input(items));
    expect(recs).toHaveLength(6);
    expect(new Set(recs.map((r) => r.missingKey))).toEqual(new Set(items.map((i) => i.key)));
    for (const rec of recs) {
      const item = items.find((i) => i.key === rec.missingKey) as MissingItemDraft;
      expect(rec.section).toBe(sectionFor(item.type));
      expect(rec.suggestedWording).not.toMatch(/\n/);
      expect(rec.suggestedWording.length).toBeGreaterThan(0);
      expect(rec.suggestedWording.length).toBeLessThanOrEqual(300);
      expect(rec.wordingSource).toBe('TEMPLATE');
      expect(rec.evidence).toEqual([{ type: 'COURSE', label: item.courseLabel }]);
      expect(rec.relevanceScore).toBeGreaterThanOrEqual(0);
      expect(rec.relevanceScore).toBeLessThanOrEqual(100);
    }
    expect(recs.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('returns nothing when nothing is missing, without calling the provider', async () => {
    const provider = fakeProvider();
    expect(await generateRecommendations(provider, input([]))).toEqual([]);
    expect(provider.wordingCalls).toBe(0);
  });

  it('keeps guarded provider wording and replaces fabricated wording (TC-033)', async () => {
    const items = baselineItems();
    const skill = items.find((i) => i.name === 'embedded development') as MissingItemDraft;
    const course = items.find((i) => i.name === 'CMPE 146 Embedded Systems') as MissingItemDraft;
    const lab = items.find((i) => i.type === 'LAB_OR_PROJECT_COURSE') as MissingItemDraft;
    const provider = fakeProvider({
      wordings: [
        { itemId: skill.key, wording: 'Embedded development through CMPE 146 Embedded Systems coursework' },
        { itemId: course.key, wording: 'Improved throughput by 50% with AWS and C++; led a team' },
        { itemId: lab.key, wording: 'CMPE 140 Digital Logic Lab\nled a team' },
      ],
    });
    const recs = await generateRecommendations(provider, input(items));
    const byKey = Object.fromEntries(recs.map((r) => [r.missingKey, r]));
    expect(byKey[skill.key].wordingSource).toBe('AI');
    expect(byKey[skill.key].suggestedWording).toBe('Embedded development through CMPE 146 Embedded Systems coursework');
    expect(byKey[course.key]).toMatchObject({ wordingSource: 'TEMPLATE', suggestedWording: 'CMPE 146 Embedded Systems' });
    expect(byKey[lab.key].wordingSource).toBe('TEMPLATE');
    const all = recs.map((r) => r.suggestedWording).join(' | ');
    for (const banned of ['50%', 'C++', 'AWS', 'led a team']) expect(all).not.toContain(banned);
  });

  it('propagates provider errors', async () => {
    const items = baselineItems();
    const failing = (error: Error) => fakeProvider({ wordings: () => Promise.reject(error) });
    await expect(generateRecommendations(failing(new AiOutputError('bad', 'wordings')), input(items))).rejects.toBeInstanceOf(AiOutputError);
    await expect(generateRecommendations(failing(new AiServiceError('down', 'wordings')), input(items))).rejects.toBeInstanceOf(AiServiceError);
  });

  it('makes no recommendation without an eligible supporting course', async () => {
    const items = baselineItems().map((i) => (i.courseId === 'c146' ? { ...i, courseId: 'm30' } : i));
    const recs = await generateRecommendations(fakeProvider(), input(items));
    expect(recs).toHaveLength(4);
  });
});

describe('ranking (FR-27)', () => {
  it('puts Required first, then wider coverage, then Skill, Course, Lab', () => {
    const ranked = rankRecommendations([
      { id: 'a', coversRequired: false, coverageCount: 3, type: 'SKILL' as const, name: 'a' },
      { id: 'b', coversRequired: true, coverageCount: 1, type: 'LAB_OR_PROJECT_COURSE' as const, name: 'b' },
      { id: 'c', coversRequired: true, coverageCount: 2, type: 'COURSE' as const, name: 'c' },
      { id: 'd', coversRequired: true, coverageCount: 1, type: 'SKILL' as const, name: 'd' },
      { id: 'e', coversRequired: true, coverageCount: 1, type: 'COURSE' as const, name: 'e' },
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['c', 'd', 'e', 'b', 'a']);
  });

  it('orders the TC-035 case: Required before Preferred-only, wider coverage first', async () => {
    const extra: AnalysisCourse[] = [
      ...courses,
      { id: 'c150', code: 'CMPE 150', title: 'Operating Systems', status: 'COMPLETED' },
    ];
    const matches = [
      ...baselineMatches,
      transcriptOnly('r6', 'operating systems', 'PREFERRED', ['c150']),
      // CMPE 150 also covers data structures, so it covers two Preferred requirements.
    ].map((m) => (m.requirementId === 'r4' ? { ...m, supportingCourseIds: ['c126', 'c150'] } : m));
    const items = identifyMissingItems({ matches, courses: extra, resumeEntries: resumeA });
    const recs = await generateRecommendations(fakeProvider(), input(items, extra));
    const names = recs.map((r) => items.find((i) => i.key === r.missingKey)?.name);
    expect(names).toEqual([
      'digital logic',
      'embedded development',
      'CMPE 146 Embedded Systems',
      'CMPE 140 Digital Logic Lab',
      'CMPE 150 Operating Systems',
      'data structures',
      'operating systems',
      'CMPE 126 Data Structures',
    ]);
    const firstPreferred = recs.findIndex((r) => !r.coversRequired);
    expect(recs.slice(0, firstPreferred).every((r) => r.coversRequired)).toBe(true);
    expect(recs.slice(firstPreferred).every((r) => !r.coversRequired)).toBe(true);
    for (let i = 1; i < recs.length; i += 1) {
      expect(recs[i].relevanceScore).toBeLessThanOrEqual(recs[i - 1].relevanceScore);
    }
  });
});
