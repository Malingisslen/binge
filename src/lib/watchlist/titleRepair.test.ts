import { describe, it, expect, vi } from 'vitest';
import {
  selectTitleRepairs, buildTitleRepair, runTitleRepair,
  type RepairDetail, type TitleRepairIo,
} from './titleRepair';
import type { WatchlistItem, TMDBMovie, TMDBTVShow } from '@/types';

const NOW = Date.UTC(2027, 0, 1);
const DAY = 24 * 60 * 60 * 1000;

const item = (over: Partial<WatchlistItem>): WatchlistItem => ({
  tmdbId: 1, mediaType: 'tv', title: 'Finns', releaseYear: 2020, totalSeasons: 2,
  tmdbFieldsRefreshedAt: new Date(NOW - DAY), ...over,
} as WatchlistItem);

const show = (over: Partial<TMDBTVShow> = {}): RepairDetail => ({
  mediaType: 'tv',
  detail: {
    id: 1, name: 'Severance', original_name: 'Severance', poster_path: '/p.jpg',
    first_air_date: '2022-02-18', number_of_seasons: 2, status: 'Returning Series',
    genres: [{ id: 18, name: 'Drama' }], episode_run_time: [], ...over,
  } as TMDBTVShow,
});

function io(over: Partial<TitleRepairIo> = {}) {
  const writes: string[] = [];
  const base: TitleRepairIo = {
    fetchDetail: async () => show(),
    write: async batch => { writes.push(...batch.map(w => w.docId)); },
    isAllowed: () => true,
    stamp: () => 'STAMP',
    onWriteError: vi.fn(),
    onGiveUp: vi.fn(),
    now: () => NOW,
    wait: async () => {},
    ...over,
  };
  return { writes, base };
}

describe('selectTitleRepairs', () => {
  it('takes blank rows and old stamps, blank first, and skips fresh ones', () => {
    const fresh = item({ tmdbId: 1 });
    const old = item({ tmdbId: 2, tmdbFieldsRefreshedAt: new Date(NOW - 91 * DAY) });
    const blank = item({ tmdbId: 3, title: undefined as unknown as string });
    expect(selectTitleRepairs([fresh, old, blank], NOW, new Set()).map(i => i.tmdbId)).toEqual([3, 2]);
  });
});

describe('buildTitleRepair', () => {
  it('writes only TMDB-derived fields, never activity or user data', () => {
    const blank = item({ title: '', releaseYear: 2022, totalSeasons: 2, tmdbFieldsRefreshedAt: null });
    expect(buildTitleRepair(blank, show(), NOW, 'STAMP')).toEqual({
      title: 'Severance', posterPath: '/p.jpg', genreIds: [18],
      tmdbStatus: 'Returning Series', tmdbFieldsRefreshedAt: 'STAMP',
    });
  });

  it('fills year and season count only when missing', () => {
    const blank = item({ title: '', releaseYear: null, totalSeasons: null });
    expect(buildTitleRepair(blank, show(), NOW, 'STAMP')).toMatchObject({ releaseYear: 2022, totalSeasons: 2 });
  });

  it('uses the movie title and runtime', () => {
    const blank = item({ mediaType: 'movie', title: '' });
    const movie: RepairDetail = {
      mediaType: 'movie',
      detail: { id: 1, title: 'Dune', original_title: 'Dune', poster_path: null, runtime: 155 } as TMDBMovie,
    };
    expect(buildTitleRepair(blank, movie, NOW, 'STAMP')).toMatchObject({ title: 'Dune', posterPath: null, runtime: 155 });
  });

  it('writes nothing when TMDB gives no title', () => {
    expect(buildTitleRepair(item({ title: '' }), show({ name: '', original_name: '' }), NOW, 'STAMP')).toBeNull();
  });
});

describe('runTitleRepair', () => {
  const blanks = (n: number) => Array.from({ length: n }, (_, i) => item({ tmdbId: i + 1, title: '' }));

  it('repairs several hundred rows with at most four fetches at a time', async () => {
    let active = 0;
    let peak = 0;
    const { writes, base } = io({
      fetchDetail: async () => {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return show();
      },
    });
    await runTitleRepair(blanks(400), new Set(), base);
    expect(writes).toHaveLength(400);
    expect(peak).toBe(4);
  });

  it('retries a rate-limited row once', async () => {
    let calls = 0;
    const { writes, base } = io({
      fetchDetail: async () => {
        if (calls++ === 0) throw new Error('TMDB API error: 429');
        return show();
      },
    });
    await runTitleRepair(blanks(1), new Set(), base);
    expect(writes).toHaveLength(1);
  });

  it('says how many rows it gave up on', async () => {
    const { writes, base } = io({ fetchDetail: async () => { throw new Error('down'); } });
    await runTitleRepair(blanks(3), new Set(), base);
    expect(writes).toHaveLength(0);
    expect(base.onGiveUp).toHaveBeenCalledWith(3);
  });

  it('drops rows already waiting for their batch when permission is lost', async () => {
    let fetched = 0;
    const { writes, base } = io({
      isAllowed: () => fetched < 10,
      fetchDetail: async () => { fetched++; return show(); },
    });
    await runTitleRepair(blanks(10), new Set(), base);
    expect(writes).toHaveLength(0);
  });

  it('stops writing once the session may no longer write', async () => {
    let allowed = true;
    const { writes, base } = io({
      isAllowed: () => allowed,
      fetchDetail: async () => { allowed = false; return show(); },
    });
    await runTitleRepair(blanks(10), new Set(), base);
    expect(writes).toHaveLength(0);
  });

  it('writes in batches, not one render-triggering write per title', async () => {
    const sizes: number[] = [];
    const { base } = io({ write: async batch => { sizes.push(batch.length); } });
    await runTitleRepair(blanks(60), new Set(), base);
    expect(sizes).toEqual([25, 25, 10]);
  });

  it('redoes a refused batch row by row, so one removed title fails alone', async () => {
    const written: string[] = [];
    const { base } = io({
      write: async batch => {
        if (batch.some(w => w.docId === 'tv_1')) throw new Error('not-found');
        written.push(...batch.map(w => w.docId));
      },
    });
    await runTitleRepair(blanks(3), new Set(), base);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(written).toEqual(['tv_2', 'tv_3']);
    expect(base.onWriteError).toHaveBeenCalledTimes(1);
  });

  it('does not take the same row twice in a session', async () => {
    const attempted = new Set<string>();
    const rows = blanks(2);
    await runTitleRepair(rows, attempted, io().base);
    expect(selectTitleRepairs(rows, NOW, attempted)).toEqual([]);
  });
});
