'use client';

import { useState } from 'react';
import { toErrorBody } from '@/lib/client/api';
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
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, error, message, run };
}
