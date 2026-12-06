import { defineConfig, devices } from '@playwright/test';

// E2E_PORT lets several test runs use separate servers, databases and build folders at once.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const SUFFIX = PORT === 3100 ? '' : `-${PORT}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    // A production build runs first (see scripts/e2e-server.mjs).
    timeout: 600_000,
    env: {
      PORT: String(PORT),
      NEXT_DIST_DIR: `.next-e2e${SUFFIX}`,
      DATABASE_URL: `file:./test-e2e${SUFFIX}.db`,
      STORAGE_DIR: `.tmp/e2e-storage${SUFFIX}`,
      AI_PROVIDER: 'heuristic',
      RT_TEST_MODE: '1',
    },
  },
});
