import { type NextRequest } from 'next/server';
import { json, paramId, readJson, withSession, type IdContext } from '@/lib/server/http';
import { updateRecommendation } from '@/lib/server/review';
import { recommendationPatchSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function PATCH(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    const id = await paramId(ctx);
    const patch = await readJson(request, recommendationPatchSchema);
    return json({ recommendation: await updateRecommendation(session.id, id, patch) });
  });
}
