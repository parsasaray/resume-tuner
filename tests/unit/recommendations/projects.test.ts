import { describe, expect, it } from 'vitest';
import type { RawProjectIdea } from '@/lib/ai/provider';
import { AiServiceError } from '@/lib/ai/provider';
import {
  MAX_PROJECT_IDEAS,
  MIN_PROJECT_IDEAS,
  generateProjectIdeas,
  guardProjectIdeas,
  isSameIdea,
  projectEntryTitle,
} from '@/lib/analysis/projects';
import type { ProjectContext } from '@/lib/analysis/types';
import { baselineMatches, baselineProjectContext, courses, fakeProvider, notFound, resumeA } from './fixtures';

const good: RawProjectIdea = {
  title: 'Embedded Sensor Logger',
  description: 'Build a sensor logger that applies embedded development ideas from Embedded Systems.',
  courseIds: ['c146'],
  requirementIds: ['r2'],
  effort: 'ONE_TO_FOUR_WEEKS',
};

describe('isSameIdea', () => {
  it('compares normalized titles and token similarity', () => {
    expect(isSameIdea('Weather Dashboard', 'weather  dashboard!')).toBe(true);
    expect(isSameIdea('Weather Dashboards', 'Weather Dashboard')).toBe(true);
    expect(isSameIdea('Embedded Development Visualizer', 'Embedded Development Simulator')).toBe(false);
    expect(isSameIdea('', '')).toBe(false);
  });
});

describe('guardProjectIdeas', () => {
  const ctx = baselineProjectContext();
  const guard = (idea: Partial<RawProjectIdea>) => guardProjectIdeas([{ ...good, ...idea }], ctx);

  it('keeps a grounded idea and fills labels', () => {
    expect(guard({})).toEqual([
      {
        title: 'Embedded Sensor Logger',
        description: good.description,
        courseIds: ['c146'],
        courseLabels: ['CMPE 146 Embedded Systems'],
        requirementIds: ['r2'],
        requirementTexts: ['embedded development'],
        effort: 'ONE_TO_FOUR_WEEKS',
      },
    ]);
  });

  it('allows an On Resume requirement next to a course-supported one', () => {
    expect(guard({ requirementIds: ['r2', 'r1'] })).toHaveLength(1);
  });

  it.each<[string, Partial<RawProjectIdea>]>([
    ['a Not Credited course', { courseIds: ['c146', 'm30'] }],
    ['an unrelated course', { courseIds: ['c146', 'c126'] }],
    ['an unknown course', { courseIds: ['nope'] }],
    ['a NOT_FOUND requirement', { requirementIds: ['r2', 'r5'] }],
    ['no course', { courseIds: [] }],
    ['no requirement', { requirementIds: [] }],
    ['only an On Resume requirement', { requirementIds: ['r1'] }],
    ['an "I built" claim', { description: 'I built a sensor logger for embedded development in Embedded Systems.' }],
    ['a "Completed" claim', { description: 'Completed a sensor logger for embedded development in Embedded Systems.' }],
    ['a past-tense title', { title: 'Built Embedded Sensor Logger' }],
    ['a non-imperative description', { description: 'A sensor logger that uses embedded development ideas.' }],
    ['a short title', { title: 'Abc' }],
    ['a long title', { title: 'Embedded '.repeat(12) }],
    ['a short description', { description: 'Build it.' }],
    ['a long description', { description: `Build ${'a sensor logger '.repeat(25)}` }],
    ['the resume project title', { title: 'Weather Dashboard' }],
  ])('rejects %s', (_label, idea) => {
    expect(guard(idea)).toEqual([]);
  });

  it('rejects avoided titles and duplicates inside the batch', () => {
    expect(guardProjectIdeas([good], baselineProjectContext(['embedded sensor logger']))).toEqual([]);
    expect(guardProjectIdeas([good, { ...good, title: 'Embedded Sensor Loggers' }], ctx)).toHaveLength(1);
  });
});

describe('guardProjectIdeas: resume projects worded differently (FR-29, TC-038)', () => {
  const withProject = (text: string): ProjectContext => ({
    ...baselineProjectContext(),
    resumeEntries: [...resumeA.filter((e) => e.section !== 'PROJECTS'), { section: 'PROJECTS', text }],
  });

  it('cuts the entry title at a parenthesis or comma', () => {
    expect(projectEntryTitle('Weather Dashboard (Python, Flask)')).toBe('Weather Dashboard');
    expect(projectEntryTitle('Weather Dashboard, Python and Flask')).toBe('Weather Dashboard');
  });

  it.each<[string, string]>([
    ['Weather Dashboard - Built a Python dashboard.', 'Python Weather Dashboard'],
    ['Weather Dashboard (Python, Flask)', 'Weather Dashboard'],
    ['Weather Dashboard (Python, Flask)', 'Embedded Weather Dashboard'],
    ['Smart Home - Built an Embedded Sensor Logger with alerts.', 'Embedded Sensor Logger'],
  ])('resume "%s" blocks idea "%s"', (entry, title) => {
    expect(guardProjectIdeas([{ ...good, title }], withProject(entry))).toEqual([]);
  });

  it('a one-word resume project title does not block every related idea', () => {
    expect(guardProjectIdeas([{ ...good, title: 'Embedded Robot Logger' }], withProject('Robot'))).toHaveLength(1);
  });
});

describe('guardProjectIdeas: near-copies of rejected ideas (FR-30, TC-039)', () => {
  const embedded = { ...good, title: 'Embedded Starter Kit' };
  it('blocks a rejected title with a word dropped or added', () => {
    const ctx = { ...baselineProjectContext(['Embedded Development Starter Kit']), rejectedTitles: ['Embedded Development Starter Kit'] };
    expect(guardProjectIdeas([embedded], ctx)).toEqual([]);
    const ctx2 = { ...baselineProjectContext(['Embedded Starter Kit']), rejectedTitles: ['Embedded Starter Kit'] };
    expect(guardProjectIdeas([{ ...good, title: 'Embedded Development Starter Kit' }], ctx2)).toEqual([]);
  });

  it('keeps the looser test for titles that were only shown, not rejected', () => {
    expect(guardProjectIdeas([embedded], baselineProjectContext(['Embedded Development Starter Kit']))).toHaveLength(1);
  });
});

describe('generateProjectIdeas', () => {
  it('gives 3 to 5 grounded, buildable baseline ideas with no Weather Dashboard (TC-036, TC-038)', async () => {
    const ctx = baselineProjectContext();
    const { ideas, note } = await generateProjectIdeas(fakeProvider(), ctx, MAX_PROJECT_IDEAS);
    expect(ideas.length).toBeGreaterThanOrEqual(MIN_PROJECT_IDEAS);
    expect(ideas.length).toBeLessThanOrEqual(MAX_PROJECT_IDEAS);
    expect(note).toBeNull();
    // Every idea passes the guard again, and the batch spreads across all three eligible courses.
    expect(guardProjectIdeas(ideas, ctx)).toHaveLength(ideas.length);
    expect(new Set(ideas.flatMap((i) => i.courseIds))).toEqual(new Set(['c146', 'c126', 'c140']));
    for (const idea of ideas) {
      expect(isSameIdea(idea.title, 'Weather Dashboard')).toBe(false);
      expect(idea.description).toMatch(/^(Build|Create|Design)\b/);
      expect(idea.requirementTexts).not.toContain('PCB design');
      expect(idea.courseLabels.join(' ')).not.toMatch(/MATH|EE /);
      const expected = idea.courseIds.length >= 3 ? ['OVER_4_WEEKS'] : idea.courseIds.length === 2
        ? ['ONE_TO_FOUR_WEEKS'] : ['UNDER_1_WEEK', 'ONE_TO_FOUR_WEEKS'];
      expect(expected).toContain(idea.effort);
    }
  });

  it('is deterministic for the same inputs and changes when avoidTitles changes', async () => {
    const first = await generateProjectIdeas(fakeProvider(), baselineProjectContext(), 5);
    const again = await generateProjectIdeas(fakeProvider(), baselineProjectContext(), 5);
    expect(again).toEqual(first);
    const next = await generateProjectIdeas(fakeProvider(), baselineProjectContext([first.ideas[0].title]), 5);
    expect(next.ideas.map((i) => i.title)).not.toContain(first.ideas[0].title);
  });

  it('never repeats an avoided title over five regeneration rounds (TC-039)', async () => {
    const avoid: string[] = [];
    for (let round = 0; round < 5; round += 1) {
      const { ideas } = await generateProjectIdeas(fakeProvider(), baselineProjectContext([...avoid]), 5);
      expect(ideas).toHaveLength(5);
      for (const idea of ideas) expect(avoid.some((t) => isSameIdea(t, idea.title))).toBe(false);
      avoid.push(...ideas.map((i) => i.title));
    }
    expect(new Set(avoid).size).toBe(25);
  });

  it('never suggests a rejected idea again, even if the provider proposes it', async () => {
    const rejected = 'Embedded Sensor Logger';
    const provider = fakeProvider({ ideas: [good] });
    const { ideas } = await generateProjectIdeas(provider, baselineProjectContext([rejected]), 3);
    expect(ideas).toHaveLength(3);
    expect(ideas.some((i) => isSameIdea(i.title, rejected))).toBe(false);
  });

  it('puts guarded provider ideas first and drops a Weather Dashboard duplicate', async () => {
    const provider = fakeProvider({
      ideas: [{ ...good, title: 'Weather Dashboard' }, good],
    });
    const { ideas } = await generateProjectIdeas(provider, baselineProjectContext(), 4);
    expect(ideas[0].title).toBe('Embedded Sensor Logger');
    expect(ideas).toHaveLength(4);
    expect(ideas.some((i) => isSameIdea(i.title, 'Weather Dashboard'))).toBe(false);
  });

  it('returns only the number of new ideas asked for', async () => {
    const { ideas, note } = await generateProjectIdeas(fakeProvider(), baselineProjectContext(), 2);
    expect(ideas).toHaveLength(2);
    expect(note).toBeNull();
  });

  it('suggests nothing, with a note, when no credited course relates to the posting (TC-037)', async () => {
    const provider = fakeProvider({ ideas: [{ ...good, requirementIds: ['r5'] }] });
    const ctx: ProjectContext = {
      matches: [notFound('r5', 'PCB design', 'REQUIRED')],
      courses,
      resumeEntries: resumeA,
      avoidTitles: [],
    };
    const result = await generateProjectIdeas(provider, ctx, 5);
    expect(result.ideas).toEqual([]);
    expect(result.note).toMatch(/No project ideas could be suggested/);
  });

  it('says so when fewer than three grounded ideas remain', async () => {
    const titles: string[] = [];
    // Exhaust the templates for the baseline, then ask again.
    for (let round = 0; round < 20; round += 1) {
      const { ideas } = await generateProjectIdeas(fakeProvider(), baselineProjectContext([...titles]), 5);
      if (ideas.length === 0) break;
      titles.push(...ideas.map((i) => i.title));
    }
    const last = await generateProjectIdeas(fakeProvider(), baselineProjectContext(titles), 5);
    expect(last.ideas).toEqual([]);
    expect(last.note).toMatch(/project ideas could be based on your courses/);
  });

  it('propagates provider errors', async () => {
    const provider = fakeProvider({ ideas: () => Promise.reject(new AiServiceError('down', 'projects')) });
    await expect(generateProjectIdeas(provider, baselineProjectContext(), 5)).rejects.toBeInstanceOf(AiServiceError);
  });

  it('keeps baseline matches untouched', () => {
    expect(baselineMatches).toHaveLength(5);
  });
});
