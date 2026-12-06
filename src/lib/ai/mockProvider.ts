/**
 * Provider for automated tests (AI_PROVIDER=mock). Behaves like the heuristic
 * provider, but a scenario switch can make matchRequirements fail, return
 * malformed JSON, run slowly, or fabricate evidence so tests can prove the
 * retry path and the fact guards work.
 *
 * Every matchRequirements call goes through generateStructured, like a real
 * AI provider, so "invalid-*" exercises the correction retry.
 */
import { heuristicProvider } from './heuristicProvider';
import {
  AiServiceError,
  type AiProvider,
  type MatchInput,
  type ProjectInput,
  type RawMatch,
  type RawProjectIdea,
  type RawWording,
  type WordingInput,
} from './provider';
import { matchOutputSchema } from './schemas';
import { matchByMeaning } from './semanticMatch';
import { generateStructured } from './structured';

export const MOCK_SCENARIOS = [
  'normal',
  'fail-once',
  'fail-always',
  'invalid-once',
  'invalid-always',
  'slow',
  'fabricate',
] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

export interface MockScenarioOptions {
  /** For 'slow': how long matchRequirements waits. Default 1500 ms. */
  delayMs?: number;
  /** For 'fabricate': extra ids (for example Not Credited course ids) to slip into every match. */
  fabricatedIds?: string[];
}

export const DEFAULT_SLOW_DELAY_MS = 1500;
export const FABRICATED_ENTRY_ID = 'fabricated-resume-entry';
export const FABRICATED_COURSE_ID = 'fabricated-course';
export const FABRICATED_WORDING = 'Improved throughput by 50% with AWS and C++; led a team';

interface MockState {
  scenario: MockScenario;
  delayMs: number;
  fabricatedIds: string[];
}

// Stored on globalThis so the scenario survives Next.js module reloading in dev.
const globalStore = globalThis as typeof globalThis & { __resumeTunerMockState?: MockState };

function state(): MockState {
  if (!globalStore.__resumeTunerMockState) {
    globalStore.__resumeTunerMockState = { scenario: 'normal', delayMs: DEFAULT_SLOW_DELAY_MS, fabricatedIds: [] };
  }
  return globalStore.__resumeTunerMockState;
}

export function setMockScenario(scenario: MockScenario, options: MockScenarioOptions = {}): void {
  if (!MOCK_SCENARIOS.includes(scenario)) throw new Error(`Unknown mock scenario: ${String(scenario)}`);
  globalStore.__resumeTunerMockState = {
    scenario,
    delayMs: options.delayMs ?? DEFAULT_SLOW_DELAY_MS,
    fabricatedIds: options.fabricatedIds ?? [],
  };
}

export function getMockScenario(): MockScenario {
  return state().scenario;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const MALFORMED_JSON = '{"matches": [ this is not valid JSON';

function fabricateMatches(input: MatchInput, extraIds: string[]): RawMatch[] {
  return matchByMeaning(input).map((match) => ({
    requirementId: match.requirementId,
    resumeEntryIds: [...match.resumeEntryIds, FABRICATED_ENTRY_ID, ...extraIds],
    courseIds: [...match.courseIds, FABRICATED_COURSE_ID, ...extraIds],
    reason: 'CMPE 999 Advanced Everything proves this beyond doubt.',
  }));
}

/** The raw text a model would have sent, for each attempt. */
function rawMatchText(input: MatchInput, scenario: MockScenario, attempt: 1 | 2, extraIds: string[]): string {
  if (scenario === 'invalid-always') return MALFORMED_JSON;
  if (scenario === 'invalid-once' && attempt === 1) return MALFORMED_JSON;
  const matches = scenario === 'fabricate' ? fabricateMatches(input, extraIds) : matchByMeaning(input);
  return JSON.stringify({ matches });
}

async function mockMatch(input: MatchInput): Promise<RawMatch[]> {
  const current = state();
  const { scenario } = current;
  // "-once" scenarios affect only this call.
  if (scenario === 'fail-once' || scenario === 'invalid-once') setMockScenario('normal');

  if (scenario === 'fail-once' || scenario === 'fail-always') {
    throw new AiServiceError('The mock AI service failed (test scenario).', 'matchRequirements');
  }
  if (scenario === 'slow') await wait(current.delayMs);

  const output = await generateStructured({
    operation: 'matchRequirements',
    schema: matchOutputSchema,
    generate: async (attempt) => rawMatchText(input, scenario, attempt, current.fabricatedIds),
  });
  return output.matches;
}

function fabricateWordings(input: WordingInput): RawWording[] {
  return input.items.map((item) => ({ itemId: item.id, wording: FABRICATED_WORDING }));
}

function fabricateProjects(input: ProjectInput): RawProjectIdea[] {
  const realRequirement = input.supportPairs[0]?.requirement.id ?? 'fabricated-requirement';
  return [
    {
      title: 'Weather Dashboard',
      description: 'Built a Python dashboard that already shipped to 10,000 users.',
      courseIds: [FABRICATED_COURSE_ID, ...state().fabricatedIds],
      requirementIds: [realRequirement],
      effort: 'ONE_TO_FOUR_WEEKS',
    },
    {
      title: 'Quantum Cryptography Platform',
      description: 'Led a team that completed a quantum cryptography platform on AWS.',
      courseIds: [FABRICATED_COURSE_ID],
      requirementIds: ['fabricated-requirement'],
      effort: 'OVER_4_WEEKS',
    },
  ];
}

export function createMockProvider(): AiProvider {
  return {
    name: 'mock',
    extractResume: (text) => heuristicProvider.extractResume(text),
    extractTranscript: (text) => heuristicProvider.extractTranscript(text),
    extractJob: (text) => heuristicProvider.extractJob(text),
    matchRequirements: mockMatch,
    async writeRecommendationWordings(input) {
      return state().scenario === 'fabricate' ? fabricateWordings(input) : [];
    },
    async suggestProjectIdeas(input) {
      return state().scenario === 'fabricate' ? fabricateProjects(input) : [];
    },
  };
}

export const mockProvider: AiProvider = createMockProvider();
