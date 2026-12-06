'use client';

import { useEffect } from 'react';
import useSWR, { mutate as globalMutate } from 'swr';
import { RUNNING_STATUSES, type AnalysisDTO, type UpdatedResumeDTO, type WorkspaceDTO } from '../types';
import { api, type ApiError } from './api';

// Coming back to the tab is handled by useRefreshOnReturn (below), not by SWR's revalidateOnFocus,
// whose 2 s request de-duplication would skip a quick switch back to this tab.
const FOCUS = { revalidateOnFocus: false } as const;

/**
 * Refetches everything when the student comes back to this tab or window, so a change made in
 * another tab (for example one that made the analysis Out of Date, FR-41) shows up here at once.
 * globalMutate always refetches, so even a switch back within a second is noticed. The paired
 * focus and visibilitychange events of one switch cause one refresh.
 */
export function useRefreshOnReturn() {
  useEffect(() => {
    let last = 0;
    const onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - last < 300) return;
      last = now;
      void refreshAll().catch(() => undefined);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, []);
}

export const KEYS = {
  workspace: 'workspace',
  analysis: 'analysis',
  updatedResume: 'updated-resume',
} as const;

// One POST /api/session at a time. Two parallel calls without a cookie would create two sessions.
let sessionStart: Promise<WorkspaceDTO> | null = null;

function startSessionOnce(): Promise<WorkspaceDTO> {
  if (!sessionStart) {
    sessionStart = api.startSession().finally(() => {
      sessionStart = null;
    });
  }
  return sessionStart;
}

/**
 * Runs a data load that needs the session cookie. On a first visit straight to a deep link the
 * load can race the session creation and get NO_SESSION; then it waits for the session (created
 * once, shared with useWorkspace) and tries again, so the student never sees "session not found"
 * for a session that is being created. A session that really expired is replaced the same way,
 * and the workspace cache gets the new, empty workspace.
 */
async function withSession<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if ((error as ApiError | undefined)?.code !== 'NO_SESSION') throw error;
    const workspace = await startSessionOnce();
    void globalMutate(KEYS.workspace, workspace, { revalidate: false });
    return load();
  }
}

/** The session plus all documents and extracted data. Creates the session on first load. */
export function useWorkspace() {
  const swr = useSWR<WorkspaceDTO, ApiError>(KEYS.workspace, () => startSessionOnce(), FOCUS);
  return { workspace: swr.data, error: swr.error, isLoading: swr.isLoading, refresh: () => swr.mutate() };
}

export function isRunning(analysis: AnalysisDTO | null | undefined): boolean {
  return !!analysis && RUNNING_STATUSES.includes(analysis.status);
}

/** The latest analysis. Polls once a second while it is running. */
export function useAnalysis() {
  const swr = useSWR<AnalysisDTO | null, ApiError>(KEYS.analysis, () => withSession(async () => (await api.getAnalysis()).analysis), {
    ...FOCUS,
    refreshInterval: (latest) => (isRunning(latest) ? 1000 : 0),
  });
  return {
    analysis: swr.data ?? null,
    error: swr.error,
    isLoading: swr.isLoading,
    refresh: () => swr.mutate(),
    /** Replace the cached analysis without refetching (after a PATCH returned fresh data). */
    set: (next: AnalysisDTO | null) => swr.mutate(next, { revalidate: false }),
  };
}

export function useUpdatedResume() {
  const swr = useSWR<UpdatedResumeDTO | null, ApiError>(
    KEYS.updatedResume,
    () => withSession(async () => (await api.getUpdatedResume()).updatedResume),
    FOCUS,
  );
  return {
    updatedResume: swr.data ?? null,
    error: swr.error,
    isLoading: swr.isLoading,
    refresh: () => swr.mutate(),
    set: (next: UpdatedResumeDTO | null) => swr.mutate(next, { revalidate: false }),
  };
}

/** Refetch everything, e.g. after source data changed (which can make the analysis Out of Date). */
export function refreshAll() {
  return Promise.all([globalMutate(KEYS.workspace), globalMutate(KEYS.analysis), globalMutate(KEYS.updatedResume)]);
}

/** Forget all cached data, e.g. after Delete My Data. */
export function clearAll() {
  return Promise.all([
    globalMutate(KEYS.workspace, undefined, { revalidate: false }),
    globalMutate(KEYS.analysis, undefined, { revalidate: false }),
    globalMutate(KEYS.updatedResume, undefined, { revalidate: false }),
  ]);
}
