import { type NextRequest } from 'next/server';
import { json, paramId, readJson, withSession, type IdContext } from '@/lib/server/http';
import { updateProject } from '@/lib/server/review';
import { projectPatchSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function PATCH(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    const id = await paramId(ctx);
    const patch = await readJson(request, projectPatchSchema);
    return json({ project: await updateProject(session.id, id, patch) });
  });
}
