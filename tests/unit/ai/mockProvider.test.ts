import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The mock provider delegates extraction to the parsing area; keep these tests independent of it.
vi.mock('@/lib/parsing', () => ({
  parseResume: vi.fn(() => [{ section: 'SKILLS', text: 'Python' }]),
  parseTranscript: vi.fn(() => []),
  parseJobPosting: vi.fn(() => ({ title: null, company: null, requirements: [] })),
}));

import { AiOutputError, AiServiceError } from '@/lib/ai/provider';
import {
  createMockProvider,
  FABRICATED_WORDING,
  getMockScenario,
  setMockScenario,
} from '@/lib/ai/mockProvider';
import { matchRequirements, toMatchInput } from '@/lib/analysis/matcher';
import { baselineContext } from '../matching/baseline';

const provider = createMockProvider();
const input = () => toMatchInput(baselineContext());

describe('mock provider scenarios', () => {
  beforeEach(() => setMockScenario('normal'));
  afterEach(() => {
    vi.useRealTimers();
    setMockScenario('normal');
  });

  it('normal behaves like the heuristic matcher', async () => {
    const results = await matchRequirements(provider, baselineContext());
    expect(results.map((r) => r.status)).toEqual(['ON_RESUME', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'NOT_FOUND']);
    await expect(provider.writeRecommendationWordings({ items: [], resumeTexts: [] })).resolves.toEqual([]);
    await expect(provider.extractResume('Python')).resolves.toEqual([{ section: 'SKILLS', text: 'Python' }]);
  });

  it('stores the scenario on globalThis', () => {
    setMockScenario('fail-always');
    const store = globalThis as unknown as { __resumeTunerMockState: { scenario: string } };
    expect(store.__resumeTunerMockState.scenario).toBe('fail-always');
    expect(getMockScenario()).toBe('fail-always');
  });

  it('fail-once fails the next call only, then resets to normal', async () => {
    setMockScenario('fail-once');
    await expect(provider.matchRequirements(input())).rejects.toBeInstanceOf(AiServiceError);
    expect(getMockScenario()).toBe('normal');
    await expect(provider.matchRequirements(input())).resolves.toHaveLength(5);
  });

  it('fail-always keeps failing', async () => {
    setMockScenario('fail-always');
    await expect(provider.matchRequirements(input())).rejects.toBeInstanceOf(AiServiceError);
    await expect(provider.matchRequirements(input())).rejects.toBeInstanceOf(AiServiceError);
  });

  it('invalid-once recovers through the correction retry and then resets', async () => {
    setMockScenario('invalid-once');
    await expect(provider.matchRequirements(input())).resolves.toHaveLength(5);
    expect(getMockScenario()).toBe('normal');
  });

  it('invalid-always ends in AiOutputError', async () => {
    setMockScenario('invalid-always');
    await expect(provider.matchRequirements(input())).rejects.toBeInstanceOf(AiOutputError);
    expect(getMockScenario()).toBe('invalid-always');
  });

  it('slow waits the default 1500 ms, or a configured delay', async () => {
    vi.useFakeTimers();
    setMockScenario('slow');
    let done = false;
    const pending = provider.matchRequirements(input()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(done).toBe(true);

    setMockScenario('slow', { delayMs: 5000 });
    done = false;
    const second = provider.matchRequirements(input()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(done).toBe(true);
  });

  it('fabricate invents evidence that the fact guard rejects', async () => {
    setMockScenario('fabricate', { fabricatedIds: ['c-ee90', 'e-name'] });
    const rawMatches = await provider.matchRequirements(input());
    expect(rawMatches[4].courseIds).toContain('c-ee90');
    expect(rawMatches[4].resumeEntryIds).toContain('e-name');

    const results = await matchRequirements(provider, baselineContext());
    expect(results.map((r) => r.status)).toEqual(['ON_RESUME', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'TRANSCRIPT_ONLY', 'NOT_FOUND']);
    expect(results.flatMap((r) => r.supportingCourseIds)).not.toContain('c-ee90');
    expect(results.map((r) => r.reason).join(' ')).not.toContain('CMPE 999');

    const wordings = await provider.writeRecommendationWordings({
      items: [
        {
          id: 'm1',
          type: 'COURSE',
          name: 'CMPE 146 Embedded Systems',
          section: 'RELEVANT_COURSEWORK',
          course: { code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' },
          requirementTexts: ['embedded development'],
        },
      ],
      resumeTexts: [],
    });
    expect(wordings).toEqual([{ itemId: 'm1', wording: FABRICATED_WORDING }]);
    const ideas = await provider.suggestProjectIdeas({
      supportPairs: [],
      resumeBackedRequirements: [],
      existingProjectTitles: ['Weather Dashboard'],
      avoidTitles: [],
      count: 3,
    });
    expect(ideas.length).toBeGreaterThan(0);
  });

  it('rejects an unknown scenario', () => {
    expect(() => setMockScenario('chaos' as never)).toThrow();
  });
});
