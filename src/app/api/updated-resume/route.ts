import { type NextRequest } from 'next/server';
import { json, readJson, withSession } from '@/lib/server/http';
import { createUpdatedResume, getUpdatedResume, saveUpdatedResume } from '@/lib/server/updatedResume';
import { updatedResumePatchSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Creates (or rebuilds) the updated resume from the current approvals. */
export function POST(request: NextRequest) {
  return withSession(request, async (session) => json({ updatedResume: await createUpdatedResume(session.id) }, 201));
}

export function GET(request: NextRequest) {
  return withSession(request, async (session) => json({ updatedResume: await getUpdatedResume(session.id) }));
}

/** Saves preview edits (FR-38). */
export function PATCH(request: NextRequest) {
  return withSession(request, async (session) => {
    const { content } = await readJson(request, updatedResumePatchSchema);
    return json({ updatedResume: await saveUpdatedResume(session.id, content) });
  });
}
