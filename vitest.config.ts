import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

// RT_TEST_ID gives a test run its own database and storage folder, so several runs can go at once.
const suffix = process.env.RT_TEST_ID ? `-${process.env.RT_TEST_ID}` : '';

const testEnv = {
  DATABASE_URL: `file:./test-integration${suffix}.db`,
  STORAGE_DIR: `.tmp/test-storage${suffix}`,
  AI_PROVIDER: 'heuristic',
  RT_TEST_MODE: '1',
};

export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          env: testEnv,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          env: testEnv,
          globalSetup: ['tests/setup/integration-global.ts'],
          // One worker: the integration tests share a single SQLite file.
          pool: 'forks',
          poolOptions: { forks: { singleFork: true } },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'component',
          environment: 'jsdom',
          include: ['tests/component/**/*.test.tsx'],
          setupFiles: ['tests/setup/component.ts'],
        },
      },
    ],
  },
});
