'use client';

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';

/**
 * Says so when an episode tick is not saved: a refused write used to leave the
 * box as it was with nothing on screen. Rethrows, so a loop of writes stops at
 * the first failure and error reporting still sees it.
 */
export function useReportedEpisodeWrite<A extends unknown[]>(write: (...args: A) => Promise<void>) {
  const { show: toast } = useToast();
  return useCallback(async (...args: A) => {
    try {
      await write(...args);
    } catch (err) {
      toast('Kunde inte spara avsnittet. Försök igen.');
      throw err;
    }
  }, [write, toast]);
}
