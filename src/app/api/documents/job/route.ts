import { type NextRequest } from 'next/server';
import { assertContentLength, pasteJobText, readUploadedFile, uploadJobFile } from '@/lib/server/documents';
import { json, readJson, withSession } from '@/lib/server/http';
import { jobPasteSchema } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Multipart `file`, or JSON { text } for a pasted posting. */
export function POST(request: NextRequest) {
  return withSession(request, async (session) => {
    if (request.headers.get('content-type')?.includes('application/json')) {
      const { text } = await readJson(request, jobPasteSchema);
      return json(await pasteJobText(session.id, text));
    }
    assertContentLength(request.headers, 'JOB_POSTING');
    const file = await readUploadedFile(request, 'JOB_POSTING');
    return json(await uploadJobFile(session.id, file));
  });
}
