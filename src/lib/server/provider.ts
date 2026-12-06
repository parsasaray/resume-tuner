/**
 * The AI provider the server uses for extraction, analysis and regeneration.
 */
import { config } from '../config';
import { getAiProvider, getMockScenario, type AiProvider } from '../ai';
import { mockProvider } from '../ai/mockProvider';

/**
 * Normally this is just getAiProvider(). One exception, for browser tests:
 * Playwright runs the app with AI_PROVIDER=heuristic and RT_TEST_MODE=1, and
 * sets a mock scenario (fail, invalid output, slow ...) through
 * POST /api/test/control. While such a scenario is active we answer with the
 * mock provider, which behaves exactly like the heuristic one except for the
 * scripted scenario. With scenario 'normal' (or outside test mode) nothing changes.
 */
export function getServerAiProvider(): AiProvider {
  if (config.testMode && config.aiProvider === 'heuristic' && getMockScenario() !== 'normal') return mockProvider;
  return getAiProvider();
}
