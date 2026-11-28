import { describe, it, expect } from 'vitest';
import {
  WATCH_FIRST, watchFirstFor, pickWatchFirstSeason, prereqState, unseenMustCount,
  type WatchFirstPrereq, type WatchFirstEntry,
} from './watchFirst';

const key = (r: { mediaType: string; id: number; season?: number }) => `${r.mediaType}_${r.id}_${r.season ?? ''}`;

describe('WATCH_FIRST invariants', () => {
  it('has one list per target', () => {
    const keys = WATCH_FIRST.map((e) => key(e.target));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('puts every "must" before every "nice", so the numbering is continuous', () => {
    for (const e of WATCH_FIRST) {
      const firstNice = e.prereqs.findIndex((p) => p.tier === 'nice');
      if (firstNice === -1) continue;
      expect(e.prereqs.slice(firstNice).every((p) => p.tier === 'nice')).toBe(true);
    }
  });

  it('never lists a title as its own prerequisite, only an earlier season of the same show', () => {
    for (const e of WATCH_FIRST) {
      for (const p of e.prereqs) {
        if (p.mediaType === e.target.mediaType && p.id === e.target.id) {
          expect(p.season ?? 0).toBeLessThan(e.target.season ?? 0);
        }
      }
    }
  });

  it('gives every season prerequisite an episode count, and every row a reason and year', () => {
    for (const e of WATCH_FIRST) {
      for (const p of e.prereqs) {
        if (p.season != null) expect(p.seasonEpisodes).toBeGreaterThan(0);
        expect(p.reason.trim().length).toBeGreaterThan(0);
        expect(p.reason.length).toBeLessThanOrEqual(110);
        expect(p.year).toBeGreaterThan(1900);
      }
    }
  });

  it('has no cycles and no two lists that order the same pair oppositely', () => {
    const pos = new Map<string, number>();
    for (const e of WATCH_FIRST) {
      const keys = e.prereqs.map(key);
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          pos.set(`${keys[i]}>${keys[j]}`, 1);
          expect(pos.has(`${keys[j]}>${keys[i]}`)).toBe(false);
        }
      }
    }
  });
});

describe('watchFirstFor', () => {
  it('matches a film by id and a series by id plus season', () => {
    expect(watchFirstFor('movie', 453395)).toBeDefined();
    expect(watchFirstFor('tv', 84958, 2)?.prereqs.length).toBeGreaterThan(1);
    expect(watchFirstFor('tv', 84958, 3)).toBeUndefined();
  });
  it('does not confuse a film and a show that share a number (BIN-560)', () => {
    expect(watchFirstFor('movie', 84958)).toBeUndefined();
  });
});

describe('pickWatchFirstSeason', () => {
  it('starts at the first listed season and follows progress', () => {
    expect(pickWatchFirstSeason(84958, null)).toBe(1);
    expect(pickWatchFirstSeason(84958, 1, 3)).toBe(1);
    expect(pickWatchFirstSeason(84958, 1, 6)).toBe(2);
    expect(pickWatchFirstSeason(84958, 2)).toBe(2);
    expect(pickWatchFirstSeason(84958, 5)).toBe(2);
    expect(pickWatchFirstSeason(1, null)).toBeUndefined();
  });
});

const film: WatchFirstPrereq = { mediaType: 'movie', id: 1, tier: 'must', label: 'F', year: 2000, reason: 'x' };
const s2: WatchFirstPrereq = { mediaType: 'tv', id: 2, season: 2, seasonEpisodes: 8, tier: 'must', label: 'S', year: 2000, reason: 'x' };

describe('prereqState', () => {
  it('films: only status sedd counts as seen', () => {
    expect(prereqState({ status: 'sedd' }, film)).toBe('seen');
    expect(prereqState({ status: 'avbruten' }, film)).toBe('unseen');
    expect(prereqState({ status: 'vill_se' }, film)).toBe('in-list');
    expect(prereqState(null, film)).toBe('unseen');
  });
  it('seasons: seen once progress passed it or reached its last episode', () => {
    expect(prereqState({ lastWatchedSeason: 3, lastWatchedEpisode: 1 }, s2)).toBe('seen');
    expect(prereqState({ lastWatchedSeason: 2, lastWatchedEpisode: 8 }, s2)).toBe('seen');
    expect(prereqState({ lastWatchedSeason: 2, lastWatchedEpisode: 7 }, s2)).toBe('started');
    expect(prereqState({ lastWatchedSeason: 1, lastWatchedEpisode: 8 }, s2)).toBe('unseen');
    expect(prereqState({ status: 'sedd', lastWatchedSeason: 1, lastWatchedEpisode: 2 }, s2)).toBe('seen');
  });
});

describe('unseenMustCount', () => {
  it('counts only unseen "must" rows', () => {
    const entry: WatchFirstEntry = {
      target: { mediaType: 'movie', id: 9 }, universe: 'T',
      prereqs: [film, { ...film, id: 3 }, { ...film, id: 4, tier: 'nice' }],
    };
    const items: Record<string, { status: string }> = { movie_1: { status: 'sedd' } };
    expect(unseenMustCount(entry, (m, id) => items[`${m}_${id}`])).toBe(1);
  });
});
