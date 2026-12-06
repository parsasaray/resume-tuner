import { type NextRequest } from 'next/server';
import { json, withSession } from '@/lib/server/http';
import { regenerateProjects } from '@/lib/server/review';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => json(await regenerateProjects(session.id)));
}
