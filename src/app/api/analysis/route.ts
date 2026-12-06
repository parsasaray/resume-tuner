import { type NextRequest } from 'next/server';
import { getAnalysisDTO, startAnalysis } from '@/lib/server/analysis';
import { json, withSession } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Starts the analysis in the background (or returns the running one). */
export function POST(request: NextRequest) {
  return withSession(request, async (session) => json({ analysis: await startAnalysis(session.id) }, 202));
}

export function GET(request: NextRequest) {
  return withSession(request, async (session) => json({ analysis: await getAnalysisDTO(session.id) }));
}
