import { type NextRequest } from 'next/server';
import { getOriginalResume } from '@/lib/server/documents';
import { fileResponse, withSession } from '@/lib/server/http';
import { readFile } from '@/lib/server/storage';
import { errors } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The uploaded resume exactly as it was received (it is never modified). */
export function GET(request: NextRequest) {
  return withSession(request, async (session) => {
    const original = await getOriginalResume(session.id);
    if (!original?.document.storedName) throw errors.notFound('resume file');
    const { storedName, mimeType } = original.document;
    const extension = storedName.split('.').pop();
    return fileResponse(await readFile(session.id, storedName), `original-resume.${extension}`, mimeType);
  });
}
