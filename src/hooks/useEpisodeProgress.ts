'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { fsdb, lazySubscribe } from '@/lib/firebase/db';
import { useAuth } from '@/contexts/AuthContext';
import { mediaTypeDocId } from '@/lib/mediaTypeDocId';
import type { EpisodeProgress } from '@/types';

// BIN-560 Phase 4: episodeProgress is a TV-ONLY concept (movies have no episodes),
// so the namespaced doc id is always `tv_${tmdbId}` — hardcoded, never threaded.

export function useEpisodeProgress(tmdbId: number) {
  const { uid } = useAuth();
  const [progress, setProgress] = useState<EpisodeProgress | null>(null);
  const [progressLoading, setProgressLoading] = useState(true);

  // Read through a ref so markSeasonWatched keeps its identity across snapshots
  // (the memoised episode rows depend on it).
  const progressRef = useRef(progress);
  useEffect(() => { progressRef.current = progress; }, [progress]);

  useEffect(() => {
    // Another show's ticks must never decide what this one still needs written.
    progressRef.current = null;
    if (!uid) { setProgress(null); setProgressLoading(false); return; }
    setProgressLoading(true);
    return lazySubscribe(({ db, doc, onSnapshot }) =>
      onSnapshot(doc(db, 'users', uid, 'episodeProgress', mediaTypeDocId('tv', tmdbId)), (snap) => {
        if (snap.exists()) {
          const raw = snap.data();
          // Filter out corrupted dot-notation keys (e.g. "seasons.1.5") from old bug
          if (raw.seasons && typeof raw.seasons === 'object') {
            setProgress(raw as EpisodeProgress);
          } else {
            setProgress({ tmdbId: raw.tmdbId ?? tmdbId, seasons: {} } as EpisodeProgress);
          }
        } else {
          setProgress(null);
        }
        setProgressLoading(false);
      }));
  }, [uid, tmdbId]);

  const isWatched = useCallback((season: number, episode: number): boolean => {
    return progress?.seasons?.[String(season)]?.[String(episode)]?.watched ?? false;
  }, [progress]);

  const markEpisodeWatched = useCallback(async (season: number, episode: number, watched: boolean) => {
    if (!uid) return;
    const { db, doc, setDoc, serverTimestamp } = await fsdb();
    const ref = doc(db, 'users', uid, 'episodeProgress', mediaTypeDocId('tv', tmdbId));
    await setDoc(ref, {
      tmdbId,
      mediaType: 'tv',
      seasons: {
        [String(season)]: {
          [String(episode)]: {
            watched,
            watchedAt: watched ? serverTimestamp() : null,
          },
        },
      },
    }, { merge: true });
  }, [uid, tmdbId]);

  const markSeasonWatched = useCallback(async (season: number, episodeCount: number) => {
    if (!uid) return;
    const { db, doc, setDoc, serverTimestamp } = await fsdb();
    const ref = doc(db, 'users', uid, 'episodeProgress', mediaTypeDocId('tv', tmdbId));
    const seasonData: Record<string, { watched: boolean; watchedAt: unknown }> = {};
    // An episode already ticked keeps the date it was watched.
    const saved = progressRef.current?.seasons?.[String(season)];
    for (let i = 1; i <= episodeCount; i++) {
      if (saved?.[String(i)]?.watched) continue;
      seasonData[String(i)] = { watched: true, watchedAt: serverTimestamp() };
    }
    // Never write an empty map: merge treats it as a value and would erase the season.
    if (Object.keys(seasonData).length === 0) return;
    await setDoc(ref, {
      tmdbId,
      mediaType: 'tv',
      seasons: { [String(season)]: seasonData },
    }, { merge: true });
  }, [uid, tmdbId]);

  // BIN-495: unmark a whole season in ONE Firestore write (mirrors
  // markSeasonWatched) instead of N parallel per-episode setDoc merges.
  const markSeasonUnwatched = useCallback(async (season: number, episodeNumbers: number[]) => {
    if (!uid) return;
    const { db, doc, setDoc } = await fsdb();
    const ref = doc(db, 'users', uid, 'episodeProgress', mediaTypeDocId('tv', tmdbId));
    const seasonData: Record<string, { watched: boolean; watchedAt: unknown }> = {};
    for (const ep of episodeNumbers) {
      seasonData[String(ep)] = { watched: false, watchedAt: null };
    }
    await setDoc(ref, {
      tmdbId,
      mediaType: 'tv',
      seasons: { [String(season)]: seasonData },
    }, { merge: true });
  }, [uid, tmdbId]);

  const getSeasonProgress = useCallback((season: number, episodeCount?: number): { watched: number; total: number } => {
    const seasonData = progress?.seasons?.[String(season)];
    if (!seasonData || typeof seasonData !== 'object') return { watched: 0, total: episodeCount ?? 0 };
    const entries = Object.values(seasonData);
    return {
      watched: entries.filter(e => e && typeof e === 'object' && e.watched).length,
      total: episodeCount ?? entries.length,
    };
  }, [progress]);

  const getTotalProgress = useCallback((): number => {
    if (!progress?.seasons) return 0;
    let total = 0;
    for (const seasonData of Object.values(progress.seasons)) {
      if (seasonData && typeof seasonData === 'object') {
        for (const ep of Object.values(seasonData)) {
          if (ep && typeof ep === 'object' && ep.watched) total++;
        }
      }
    }
    return total;
  }, [progress]);

  return { progress, progressLoading, isWatched, markEpisodeWatched, markSeasonWatched, markSeasonUnwatched, getSeasonProgress, getTotalProgress };
}
