'use client';

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { captureError } from '@/lib/sentry';

export const SAVE_FAILED = 'Kunde inte spara. Försök igen.';

/**
 * Says so when a save is not accepted. A library write answers `'refused'` rather
 * than rejecting, so both count as a failure. A write still waiting for the
 * network stays pending and says nothing: offline is not an error.
 */
export function useReportedSave() {
  const { show: toast } = useToast();
  return useCallback(async (write: Promise<unknown>): Promise<boolean> => {
    try {
      if ((await write) !== 'refused') return true;
    } catch (err) {
      console.error('Save failed:', err);
      captureError(err, { scope: 'watchlist', kind: 'reportedSave' });
    }
    toast(SAVE_FAILED);
    return false;
  }, [toast]);
}
