import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useEpisodeProgress } from './useEpisodeProgress';

const setDoc = vi.hoisted(() => vi.fn(async () => {}));
const saved = vi.hoisted(() => ({ seasons: {} as Record<string, Record<string, { watched: boolean }>> }));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ uid: 'u1' }) }));
vi.mock('@/lib/firebase/db', () => ({
  fsdb: async () => ({ db: {}, doc: () => ({}), setDoc, serverTimestamp: () => 'now' }),
  lazySubscribe: (start: (sdk: unknown) => unknown) => {
    start({
      db: {},
      doc: () => ({}),
      onSnapshot: (_ref: unknown, next: (snap: unknown) => void) => {
        next({ exists: () => true, data: () => ({ tmdbId: 1, seasons: saved.seasons }) });
        return () => {};
      },
    });
    return () => {};
  },
}));

async function markSeason(episodeCount: number) {
  const { result } = renderHook(() => useEpisodeProgress(1));
  await waitFor(() => expect(result.current.progressLoading).toBe(false));
  await act(async () => { await result.current.markSeasonWatched(2, episodeCount); });
}

describe('useEpisodeProgress — markSeasonWatched', () => {
  beforeEach(() => { setDoc.mockClear(); saved.seasons = {}; });

  it('writes only the episodes not yet ticked, so earlier watch dates stay', async () => {
    saved.seasons = { '2': { '1': { watched: true }, '2': { watched: false } } };
    await markSeason(3);

    expect(setDoc).toHaveBeenCalledWith(
      expect.anything(),
      {
        tmdbId: 1,
        mediaType: 'tv',
        seasons: { '2': { '2': { watched: true, watchedAt: 'now' }, '3': { watched: true, watchedAt: 'now' } } },
      },
      { merge: true },
    );
  });

  it('writes nothing when every episode is already ticked', async () => {
    saved.seasons = { '2': { '1': { watched: true }, '2': { watched: true } } };
    await markSeason(2);

    expect(setDoc).not.toHaveBeenCalled();
  });
});
