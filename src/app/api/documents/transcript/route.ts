import { type NextRequest } from 'next/server';
import { assertContentLength, readUploadedFile, uploadTranscript } from '@/lib/server/documents';
import { json, withSession } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    assertContentLength(request.headers, 'TRANSCRIPT');
    const file = await readUploadedFile(request, 'TRANSCRIPT');
    return json(await uploadTranscript(session.id, file));
  });
}
