/**
 * Settings that automated tests may change at runtime through POST /api/test/control
 * (only when config.testMode). Stored on globalThis so they survive dev module reloads.
 */
import { config } from '../config';

interface TestOverrides {
  analysisTimeoutMs: number | null;
}

const store = globalThis as typeof globalThis & { __rtTestOverrides?: TestOverrides };

function overrides(): TestOverrides {
  if (!store.__rtTestOverrides) store.__rtTestOverrides = { analysisTimeoutMs: null };
  return store.__rtTestOverrides;
}

/** FR-19 time limit; a test-mode override wins over the configured value. */
export function getAnalysisTimeoutMs(): number {
  const override = overrides().analysisTimeoutMs;
  return config.testMode && override !== null ? override : config.analysisTimeoutMs;
}

/** null restores the configured value. */
export function setAnalysisTimeoutOverride(ms: number | null): void {
  overrides().analysisTimeoutMs = ms;
}
