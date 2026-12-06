import { type NextRequest } from 'next/server';
import { createRequirement } from '@/lib/server/extracted';
import { json, readJson, withSession } from '@/lib/server/http';
import { requirementCreateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    const input = await readJson(request, requirementCreateSchema);
    return json({ requirement: await createRequirement(session.id, input) }, 201);
  });
}
