import { type NextRequest } from 'next/server';
import { deleteResumeEntry, updateResumeEntry } from '@/lib/server/extracted';
import { json, paramId, readJson, withSession, type IdContext } from '@/lib/server/http';
import { resumeEntryUpdateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function PATCH(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    const id = await paramId(ctx);
    const patch = await readJson(request, resumeEntryUpdateSchema);
    return json({ entry: await updateResumeEntry(session.id, id, patch) });
  });
}

export function DELETE(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    await deleteResumeEntry(session.id, await paramId(ctx));
    return json({ deleted: true });
  });
}
