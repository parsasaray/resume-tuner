import { type NextRequest } from 'next/server';
import { createResumeEntry } from '@/lib/server/extracted';
import { json, readJson, withSession } from '@/lib/server/http';
import { resumeEntryCreateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    const input = await readJson(request, resumeEntryCreateSchema);
    return json({ entry: await createResumeEntry(session.id, input) }, 201);
  });
}
