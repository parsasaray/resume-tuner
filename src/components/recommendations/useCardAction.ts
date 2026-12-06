'use client';

import { useState } from 'react';
import { ApiError, toErrorBody } from '@/lib/client/api';
import { refreshAll } from '@/lib/client/hooks';
import type { ApiErrorBody } from '@/lib/types';

/**
 * Runs one API action at a time for a card: tracks which action is busy,
 * keeps the last error, and keeps a short message for the aria-live region.
 */
export function useCardAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [message, setMessage] = useState('');

  async function run(name: string, action: () => Promise<void>, doneMessage: string): Promise<boolean> {
    setBusy(name);
    setError(null);
    setMessage('');
    try {
      await action();
      setMessage(doneMessage);
      return true;
    } catch (caught) {
      setError(toErrorBody(caught));
      // The results changed elsewhere (another tab): refetch so the page shows Out of Date and goes read-only (FR-41).
      if (caught instanceof ApiError && (caught.code === 'ANALYSIS_STALE' || caught.code === 'ANALYSIS_RUNNING')) {
        void refreshAll();
      }
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, error, message, run };
}
