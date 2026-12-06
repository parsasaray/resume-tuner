import { type NextRequest } from 'next/server';
import { getAnalysisById } from '@/lib/server/analysis';
import { json, paramId, withSession, type IdContext } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => json({ analysis: await getAnalysisById(session.id, await paramId(ctx)) }));
}
