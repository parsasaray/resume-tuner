import { type NextRequest } from 'next/server';
import { handle, json, withSession } from '@/lib/server/http';
import { clearSessionCookie, createSession, deleteSessionData, getSession, setSessionCookie, touch } from '@/lib/server/session';
import { getWorkspace } from '@/lib/server/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Creates the session when there is none (sets the cookie) and returns the workspace. */
export function POST(request: NextRequest) {
  return handle(request, async () => {
    const existing = await getSession(request);
    if (existing) {
      await touch(existing.id);
      return json(await getWorkspace(existing.id));
    }
    const { session, token } = await createSession();
    const response = json(await getWorkspace(session.id));
    setSessionCookie(response, token);
    return response;
  });
}

export function GET(request: NextRequest) {
  return withSession(request, async (session) => json(await getWorkspace(session.id)));
}

/** FR-42 Delete My Data. Works even with no session. */
export function DELETE(request: NextRequest) {
  return handle(request, async () => {
    const session = await getSession(request);
    if (session) await deleteSessionData(session.id);
    const response = json({ deleted: true });
    clearSessionCookie(response);
    return response;
  });
}
