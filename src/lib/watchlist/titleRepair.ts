// The monthly tmdbFieldsSweep deletes a watchlist doc's title and poster once their
// stamp is old (TMDB terms: no caching past six months). Library lists render from the
// doc alone, so without this a swept title stays blank until its own page is opened.
// Runs on library load and re-fetches what is missing or old enough to be swept soon.
//
// No Firebase import: the TMDB fetch and the Firestore write are injected.

import { needsTmdbFieldsRefresh, planTmdbFieldsRefresh } from '@/lib/watchlist/tmdbFieldsRefresh';
import { preferOriginalTitle } from '@/lib/utils/preferOriginalTitle';
import { mediaTypeDocId } from '@/lib/mediaTypeDocId';
import type { MediaType, TMDBMovie, TMDBTVShow, WatchlistItem } from '@/types';

// Half of the TMDB client's eight slots, so the visible page is not queued behind this.
const CONCURRENCY = 4;
// A second pass after a pause picks up what TMDB rate-limited the first time.
export const RETRY_DELAY_MS = 5_000;
// Every write re-renders the whole library, and one write per title left hundreds queued
// behind the renders. Batches keep the number of re-renders small.
export const WRITE_BATCH = 25;

export interface TitleWrite {
  docId: string;
  payload: Record<string, unknown>;
}

export type RepairDetail =
  | { mediaType: 'movie'; detail: TMDBMovie }
  | { mediaType: 'tv'; detail: TMDBTVShow };

export interface TitleRepairIo {
  fetchDetail(mediaType: MediaType, tmdbId: number): Promise<RepairDetail>;
  /**
   * One atomic batch. Must be UPDATEs, never merge-sets: a title removed meanwhile may
   * not come back.
   */
  write(writes: TitleWrite[]): Promise<void>;
  /** Asked again after every fetch: the account may have changed or started deleting. */
  isAllowed(): boolean;
  /** serverTimestamp() sentinel. */
  stamp(): unknown;
  onWriteError(err: unknown): void;
  /** Rows whose TMDB fetch failed in both passes. */
  onGiveUp(count: number): void;
  now(): number;
  wait(ms: number): Promise<void>;
}

/** Blank rows first, so what the user can see is filled before the quiet refreshes. */
export function selectTitleRepairs(
  items: WatchlistItem[],
  now: number,
  attempted: ReadonlySet<string>,
): WatchlistItem[] {
  const due = items.filter(i =>
    !attempted.has(mediaTypeDocId(i.mediaType, i.tmdbId))
    && (!i.title || needsTmdbFieldsRefresh(i.tmdbFieldsRefreshedAt, now)));
  return [...due.filter(i => !i.title), ...due.filter(i => i.title)];
}

/**
 * TMDB-derived fields only. Providers have their own stamp and repair path. Year and
 * season count are filled only when the doc has none. Null when TMDB gave no title:
 * stamping such a doc would mark a blank row as fresh.
 */
export function buildTitleRepair(
  item: WatchlistItem,
  fetched: RepairDetail,
  now: number,
  stamp: unknown,
): Record<string, unknown> | null {
  const detail = fetched.detail;
  const title = fetched.mediaType === 'movie'
    ? preferOriginalTitle(fetched.detail.title, fetched.detail.original_title)
    : preferOriginalTitle(fetched.detail.name, fetched.detail.original_name);
  if (!title) return null;

  const runtime = fetched.mediaType === 'movie'
    ? fetched.detail.runtime
    : fetched.detail.episode_run_time?.[0];

  const payload = planTmdbFieldsRefresh(
    // A blank row is repaired whatever its stamp says.
    { tmdbFieldsRefreshedAt: item.title ? item.tmdbFieldsRefreshedAt : null, providersCheckedAt: null },
    {
      title,
      posterPath: detail.poster_path ?? null,
      genreIds: detail.genres?.map(g => g.id),
      tmdbStatus: fetched.mediaType === 'tv' ? fetched.detail.status : undefined,
      runtime: runtime ?? undefined,
    },
    now,
    stamp,
  );
  if (!payload) return null;

  const date = fetched.mediaType === 'movie' ? fetched.detail.release_date : fetched.detail.first_air_date;
  const year = date ? Number(date.slice(0, 4)) : NaN;
  if (item.releaseYear == null && year > 0) payload.releaseYear = year;
  if (fetched.mediaType === 'tv' && item.totalSeasons == null && fetched.detail.number_of_seasons) {
    payload.totalSeasons = fetched.detail.number_of_seasons;
  }
  return payload;
}

/**
 * Repairs the given rows. Marks every row as attempted before the first await. A batch
 * that fails is redone one row at a time, so a removed title cannot fail the others.
 */
export async function runTitleRepair(
  items: WatchlistItem[],
  attempted: Set<string>,
  io: TitleRepairIo,
): Promise<void> {
  items.forEach(i => attempted.add(mediaTypeDocId(i.mediaType, i.tmdbId)));

  let pending: TitleWrite[] = [];
  const flush = () => {
    const batch = pending;
    pending = [];
    if (batch.length === 0 || !io.isAllowed()) return;
    // Not awaited: offline, a Firestore write only settles once the server answers,
    // and waiting would stall the remaining fetches.
    void io.write(batch).catch(err => {
      if (batch.length === 1) return io.onWriteError(err);
      if (!io.isAllowed()) return;
      batch.forEach(w => void io.write([w]).catch(io.onWriteError));
    });
  };

  const pass = async (queue: WatchlistItem[]): Promise<WatchlistItem[]> => {
    const failed: WatchlistItem[] = [];
    let next = 0;
    const worker = async () => {
      while (next < queue.length && io.isAllowed()) {
        const item = queue[next++];
        let fetched: RepairDetail;
        try {
          fetched = await io.fetchDetail(item.mediaType, item.tmdbId);
        } catch {
          failed.push(item);
          continue;
        }
        if (!io.isAllowed()) return;
        const payload = buildTitleRepair(item, fetched, io.now(), io.stamp());
        if (!payload) continue;
        pending.push({ docId: mediaTypeDocId(item.mediaType, item.tmdbId), payload });
        if (pending.length >= WRITE_BATCH) flush();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    flush();
    return failed;
  };

  const failed = await pass(items);
  if (failed.length === 0) return;
  await io.wait(RETRY_DELAY_MS);
  const stillFailed = await pass(failed);
  if (stillFailed.length > 0) io.onGiveUp(stillFailed.length);
}
