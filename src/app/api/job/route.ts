import { type NextRequest } from 'next/server';
import { updateJob } from '@/lib/server/extracted';
import { json, readJson, withSession } from '@/lib/server/http';
import { jobUpdateSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// .partial() keeps omitted fields undefined (the shared schema turns them into null).
const patchSchema = jobUpdateSchema.partial();

export function PATCH(request: NextRequest) {
  return withSession(request, async (session) => {
    const patch = await readJson(request, patchSchema);
    return json({ job: await updateJob(session.id, patch) });
  });
}
