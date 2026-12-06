'use client';

/**
 * Runs one change against the API: blocks double submits, keeps the API error
 * for display next to the form, refreshes all cached data on success (so the
 * Out of Date state stays correct, FR-41) and announces the result.
 */
import { useCallback, useRef, useState } from 'react';
import { toErrorBody } from '@/lib/client/api';
import { refreshAll } from '@/lib/client/hooks';
import type { ApiErrorBody } from '@/lib/types';
import { useAnnounce } from './announce';

/** Refetches workspace, analysis and updated resume; a failed refetch must not hide a saved change. */
export async function safeRefreshAll(): Promise<void> {
  try {
    await refreshAll();
  } catch {
    // The next load shows the current data anyway.
  }
}

export function useSave() {
  const announce = useAnnounce();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const inFlight = useRef(false);

  const save = useCallback(
    async (action: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setBusy(true);
      setError(null);
      try {
        await action();
        await safeRefreshAll();
        announce(successMessage);
        return true;
      } catch (caught) {
        setError(toErrorBody(caught));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [announce],
  );

  const clearError = useCallback(() => setError(null), []);
  return { busy, error, save, clearError };
}
