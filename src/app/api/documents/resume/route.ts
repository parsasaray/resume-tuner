import { type NextRequest } from 'next/server';
import { assertContentLength, readUploadedFile, uploadResume } from '@/lib/server/documents';
import { json, withSession } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    assertContentLength(request.headers, 'RESUME');
    const file = await readUploadedFile(request, 'RESUME');
    return json(await uploadResume(session.id, file));
  });
}
