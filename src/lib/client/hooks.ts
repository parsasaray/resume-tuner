'use client';

import useSWR, { mutate as globalMutate } from 'swr';
import { RUNNING_STATUSES, type AnalysisDTO, type UpdatedResumeDTO, type WorkspaceDTO } from '../types';
import { api, type ApiError } from './api';

export const KEYS = {
  workspace: 'workspace',
  analysis: 'analysis',
  updatedResume: 'updated-resume',
} as const;

/** The session plus all documents and extracted data. Creates the session on first load. */
export function useWorkspace() {
  const swr = useSWR<WorkspaceDTO, ApiError>(KEYS.workspace, () => api.startSession(), {
    revalidateOnFocus: false,
  });
  return { workspace: swr.data, error: swr.error, isLoading: swr.isLoading, refresh: () => swr.mutate() };
}

export function isRunning(analysis: AnalysisDTO | null | undefined): boolean {
  return !!analysis && RUNNING_STATUSES.includes(analysis.status);
}

/** The latest analysis. Polls once a second while it is running. */
export function useAnalysis() {
  const swr = useSWR<AnalysisDTO | null, ApiError>(KEYS.analysis, async () => (await api.getAnalysis()).analysis, {
    revalidateOnFocus: false,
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
    async () => (await api.getUpdatedResume()).updatedResume,
    { revalidateOnFocus: false },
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
