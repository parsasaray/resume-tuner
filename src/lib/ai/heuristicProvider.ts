/**
 * The default provider: deterministic and offline. Extraction uses the
 * rule-based parsers; matching uses the concept table in semanticMatch.ts.
 * It writes no wordings and no project ideas, so the recommendation engine
 * falls back to its templates.
 */
import { parseJobPosting, parseResume, parseTranscript } from '@/lib/parsing';
import type {
  AiProvider,
  MatchInput,
  ParsedCourse,
  ParsedJob,
  ParsedResumeEntry,
  RawMatch,
  RawProjectIdea,
  RawWording,
} from './provider';
import { matchByMeaning } from './semanticMatch';

export function createHeuristicProvider(): AiProvider {
  return {
    name: 'heuristic',
    async extractResume(text: string): Promise<ParsedResumeEntry[]> {
      return parseResume(text);
    },
    async extractTranscript(text: string): Promise<ParsedCourse[]> {
      return parseTranscript(text);
    },
    async extractJob(text: string): Promise<ParsedJob> {
      return parseJobPosting(text);
    },
    async matchRequirements(input: MatchInput): Promise<RawMatch[]> {
      return matchByMeaning(input);
    },
    async writeRecommendationWordings(): Promise<RawWording[]> {
      return [];
    },
    async suggestProjectIdeas(): Promise<RawProjectIdea[]> {
      return [];
    },
  };
}

export const heuristicProvider: AiProvider = createHeuristicProvider();
