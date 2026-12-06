import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/parsing', () => ({
  parseResume: vi.fn(() => [{ section: 'SKILLS', text: 'Python' }]),
  parseTranscript: vi.fn(() => [{ code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: 'A' }]),
  parseJobPosting: vi.fn(() => ({ title: 'Intern', company: 'Acme', requirements: [{ text: 'Python', priority: 'REQUIRED' }] })),
}));

import { getAiProvider, resetAiProviderCache } from '@/lib/ai';
import { createHeuristicProvider } from '@/lib/ai/heuristicProvider';
import { parseJobPosting, parseResume, parseTranscript } from '@/lib/parsing';
import { baselineContext } from '../matching/baseline';
import { toMatchInput } from '@/lib/analysis/matcher';

describe('heuristic provider', () => {
  const provider = createHeuristicProvider();

  it('delegates extraction to the rule-based parsers', async () => {
    await expect(provider.extractResume('r')).resolves.toEqual([{ section: 'SKILLS', text: 'Python' }]);
    await expect(provider.extractTranscript('t')).resolves.toHaveLength(1);
    await expect(provider.extractJob('j')).resolves.toMatchObject({ title: 'Intern' });
    expect(parseResume).toHaveBeenCalledWith('r');
    expect(parseTranscript).toHaveBeenCalledWith('t');
    expect(parseJobPosting).toHaveBeenCalledWith('j');
  });

  it('matches deterministically and writes no wordings or ideas', async () => {
    const input = toMatchInput(baselineContext());
    const first = await provider.matchRequirements(input);
    expect(await provider.matchRequirements(input)).toEqual(first);
    expect(first[0]).toMatchObject({ requirementId: 'r-python', resumeEntryIds: ['e-python', 'e-weather'], courseIds: [] });
    await expect(provider.writeRecommendationWordings({ items: [], resumeTexts: [] })).resolves.toEqual([]);
    await expect(
      provider.suggestProjectIdeas({ supportPairs: [], resumeBackedRequirements: [], existingProjectTitles: [], avoidTitles: [], count: 3 }),
    ).resolves.toEqual([]);
  });
});

describe('getAiProvider', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAiProviderCache();
  });

  it('chooses by config and caches per name', () => {
    vi.stubEnv('AI_PROVIDER', 'heuristic');
    const a = getAiProvider();
    expect(a.name).toBe('heuristic');
    expect(getAiProvider()).toBe(a);
    vi.stubEnv('AI_PROVIDER', 'mock');
    expect(getAiProvider().name).toBe('mock');
    vi.stubEnv('AI_PROVIDER', 'anthropic');
    expect(getAiProvider().name).toBe('anthropic');
  });
});
