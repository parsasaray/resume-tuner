import { type NextRequest } from 'next/server';
import { createCourse } from '@/lib/server/extracted';
import { json, readJson, withSession } from '@/lib/server/http';
import { courseCreateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    const input = await readJson(request, courseCreateSchema);
    return json({ course: await createCourse(session.id, input) }, 201);
  });
}
