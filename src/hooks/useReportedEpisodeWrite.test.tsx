import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useReportedEpisodeWrite } from './useReportedEpisodeWrite';

const show = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ show }) }));

describe('useReportedEpisodeWrite', () => {
  beforeEach(() => show.mockClear());

  it('tells the viewer when the write is refused, and still rejects', async () => {
    const refused = new Error('permission-denied');
    const { result } = renderHook(() => useReportedEpisodeWrite(vi.fn().mockRejectedValue(refused)));

    await expect(result.current()).rejects.toBe(refused);
    expect(show).toHaveBeenCalledWith('Kunde inte spara avsnittet. Försök igen.');
  });

  it('says nothing when the write goes through, and passes the arguments on', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useReportedEpisodeWrite(write));

    await result.current(21, 13, true);
    expect(write).toHaveBeenCalledWith(21, 13, true);
    expect(show).not.toHaveBeenCalled();
  });
});
