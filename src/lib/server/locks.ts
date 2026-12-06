/**
 * A per-session lock inside this Node process. Actions that check-then-write
 * (start an analysis, regenerate ideas, replace a document) run one at a time
 * per session, so a double click cannot create two runs (TC-059).
 */
const store = globalThis as typeof globalThis & { __rtSessionLocks?: Map<string, Promise<unknown>> };

function locks(): Map<string, Promise<unknown>> {
  if (!store.__rtSessionLocks) store.__rtSessionLocks = new Map();
  return store.__rtSessionLocks;
}

export async function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks().get(sessionId) ?? Promise.resolve();
  // Wait for the previous holder whether it succeeded or failed.
  const run = previous.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  locks().set(sessionId, tail);
  try {
    return await run;
  } finally {
    // Forget the entry when nobody queued behind us.
    if (locks().get(sessionId) === tail) locks().delete(sessionId);
  }
}
