import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const TEST_DB = 'prisma/test-integration.db';

/**
 * Creates a fresh SQLite database for the integration tests.
 * The test database is a throwaway file, so it is simply deleted and recreated;
 * no destructive Prisma command is needed.
 */
export default function setup() {
  const env = { ...process.env, DATABASE_URL: 'file:./test-integration.db' };
  rmSync(TEST_DB, { force: true });
  rmSync(`${TEST_DB}-journal`, { force: true });
  rmSync('.tmp/test-storage', { recursive: true, force: true });
  execSync('npx prisma db push --skip-generate', { env, stdio: 'pipe' });
}
