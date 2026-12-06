import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { config } from '@/lib/config';
import { errors } from '@/lib/errors';
import { getMockScenario, setMockScenario } from '@/lib/ai';
import { MOCK_SCENARIOS } from '@/lib/ai/mockProvider';
import { handle, json, readJson } from '@/lib/server/http';
import { cleanupExpiredSessions } from '@/lib/server/retention';
import { getSession } from '@/lib/server/session';
import { prisma } from '@/lib/db';
import { getAnalysisTimeoutMs, setAnalysisTimeoutOverride } from '@/lib/server/testControl';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const isoDate = z.string().datetime({ offset: true });

const controlSchema = z.object({
  scenario: z.enum(MOCK_SCENARIOS).optional(),
  scenarioOptions: z
    .object({ delayMs: z.number().int().min(0).max(600_000).optional(), fabricatedIds: z.array(z.string()).optional() })
    .optional(),
  /** null restores the configured time limit. */
  analysisTimeoutMs: z.number().int().positive().max(600_000).nullable().optional(),
  /** Sets lastActivityAt of the caller's session (without touching it afterwards). */
  setLastActivityAt: isoDate.optional(),
  /** Runs the 24-hour cleanup as if the clock said this time. */
  runCleanupAt: isoDate.optional(),
});

/** Test-only switches for browser tests (AI failure, invalid output, slowness, expiry). 404 outside test mode. */
export function POST(request: NextRequest) {
  return handle(request, async () => {
    if (!config.testMode) throw errors.notFound('page');
    const body = await readJson(request, controlSchema);
    if (body.scenario) setMockScenario(body.scenario, body.scenarioOptions);
    if (body.analysisTimeoutMs !== undefined) setAnalysisTimeoutOverride(body.analysisTimeoutMs);
    if (body.setLastActivityAt) {
      const session = await getSession(request);
      if (!session) throw errors.noSession();
      await prisma.session.update({ where: { id: session.id }, data: { lastActivityAt: new Date(body.setLastActivityAt) } });
    }
    const cleaned = body.runCleanupAt ? await cleanupExpiredSessions(new Date(body.runCleanupAt)) : null;
    return json({ ok: true, scenario: getMockScenario(), analysisTimeoutMs: getAnalysisTimeoutMs(), cleaned });
  });
}
