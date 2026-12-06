import { type NextRequest } from 'next/server';
import { fileResponse, withSession } from '@/lib/server/http';
import { DOWNLOADS, renderUpdatedResume } from '@/lib/server/updatedResume';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET(request: NextRequest) {
  return withSession(request, async (session) => {
    const { fileName, contentType } = DOWNLOADS.docx;
    return fileResponse(await renderUpdatedResume(session.id, 'docx'), fileName, contentType);
  });
}
