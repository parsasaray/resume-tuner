import { type NextRequest } from 'next/server';
import { json, withSession } from '@/lib/server/http';
import { getExtracted } from '@/lib/server/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET(request: NextRequest) {
  return withSession(request, async (session) => json(await getExtracted(session.id)));
}
