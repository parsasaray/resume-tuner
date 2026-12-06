/**
 * npm run cleanup: deletes every session idle for more than 24 hours (FR-42),
 * with its stored files. Safe to run from cron.
 */
import { prisma } from '../src/lib/db';
import { cleanupExpiredSessions } from '../src/lib/server/retention';

async function main(): Promise<void> {
  const removed = await cleanupExpiredSessions(new Date());
  console.log(`Removed ${removed} expired session${removed === 1 ? '' : 's'}.`);
}

main()
  .catch((error: unknown) => {
    console.error('Cleanup failed:', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
