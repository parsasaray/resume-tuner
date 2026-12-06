/**
 * Chooses the AI provider from config.aiProvider (AI_PROVIDER, or "anthropic"
 * when an API key is set, else "heuristic"). One instance per provider name.
 */
import { config, type AiProviderName } from '../config';
import { createAnthropicProvider } from './anthropicProvider';
import { createHeuristicProvider } from './heuristicProvider';
import { createMockProvider } from './mockProvider';
import type { AiProvider } from './provider';

const cache = new Map<AiProviderName, AiProvider>();

function create(name: AiProviderName): AiProvider {
  if (name === 'anthropic') return createAnthropicProvider();
  if (name === 'mock') return createMockProvider();
  return createHeuristicProvider();
}

export function getAiProvider(): AiProvider {
  const name = config.aiProvider;
  let provider = cache.get(name);
  if (!provider) {
    provider = create(name);
    cache.set(name, provider);
  }
  return provider;
}

/** Tests: forget cached providers so a changed AI_PROVIDER takes effect. */
export function resetAiProviderCache(): void {
  cache.clear();
}

export type * from './provider';
export { AiOutputError, AiServiceError } from './provider';
export { generateStructured } from './structured';
export { getMockScenario, setMockScenario, type MockScenario } from './mockProvider';
