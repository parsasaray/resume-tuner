import { type NextRequest } from 'next/server';
import { deleteCourse, updateCourse } from '@/lib/server/extracted';
import { json, paramId, readJson, withSession, type IdContext } from '@/lib/server/http';
import { courseUpdateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function PATCH(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    const id = await paramId(ctx);
    const patch = await readJson(request, courseUpdateSchema);
    return json({ course: await updateCourse(session.id, id, patch) });
  });
}

export function DELETE(request: NextRequest, ctx: IdContext) {
  return withSession(request, async (session) => {
    await deleteCourse(session.id, await paramId(ctx));
    return json({ deleted: true });
  });
}
