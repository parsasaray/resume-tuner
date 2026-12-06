import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';

/**
 * Creates a fresh SQLite database for the integration tests.
 * The test database is a throwaway file, so it is simply deleted and recreated;
 * no destructive Prisma command is needed. RT_TEST_ID (see vitest.config.ts)
 * selects a separate database so several runs can go at once.
 */
export default function setup() {
  const suffix = process.env.RT_TEST_ID ? `-${process.env.RT_TEST_ID}` : '';
  const name = `test-integration${suffix}.db`;
  const env = { ...process.env, DATABASE_URL: `file:./${name}` };
  rmSync(`prisma/${name}`, { force: true });
  rmSync(`prisma/${name}-journal`, { force: true });
  rmSync(`.tmp/test-storage${suffix}`, { recursive: true, force: true });
  execSync('npx prisma db push --skip-generate', { env, stdio: 'pipe' });
}
