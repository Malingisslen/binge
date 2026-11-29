import { describe, it, expect } from 'vitest';
import {
  ruleTier, WATCH_FIRST, NODES, EDGES, buildEntry, watchFirstFor, pickWatchFirstSeason, prereqState, unseenMustCount, isDone,
  type WatchFirstPrereq, type WatchFirstEntry,
} from './watchFirst';

const keyOf = (r: { mediaType: string; id: number; season?: number }) => `${r.mediaType}:${r.id}:${r.season ?? ''}`;
const nodeKeys = new Set(NODES.map((n) => keyOf(n.ref)));

describe('watch-first graph invariants', () => {
  it('has one node per title and one list per target', () => {
    expect(nodeKeys.size).toBe(NODES.length);
    const targets = WATCH_FIRST.map((e) => keyOf(e.target));
    expect(new Set(targets).size).toBe(targets.length);
  });

  it('every edge starts and ends at a known node, and never points at itself', () => {
    for (const [from, needs] of Object.entries(EDGES)) {
      expect(nodeKeys.has(from)).toBe(true);
      for (const n of needs) {
        expect(nodeKeys.has(n.to)).toBe(true);
        expect(n.to).not.toBe(from);
        expect(n.reason.trim().length).toBeGreaterThan(0);
        expect(n.reason.length).toBeLessThanOrEqual(110);
      }
    }
  });

  it('has no cycle among "must" edges, so every closure ends', () => {
    const visiting = new Set<string>();
    const done = new Set<string>();
    const walk = (k: string) => {
      expect(visiting.has(k)).toBe(false);
      if (done.has(k)) return;
      visiting.add(k);
      for (const n of EDGES[k] ?? []) if (n.tier === 'must') walk(n.to);
      visiting.delete(k);
      done.add(k);
    };
    Object.keys(EDGES).forEach(walk);
  });

  it('a need is never released after the title that needs it', () => {
    const date = new Map(NODES.map((n) => [keyOf(n.ref), n.date]));
    for (const [from, needs] of Object.entries(EDGES)) {
      for (const n of needs) expect((date.get(n.to) ?? '') <= (date.get(from) ?? '')).toBe(true);
    }
  });

  it('puts every "must" before every "nice", each group in release order, with no title twice', () => {
    const date = new Map(NODES.map((n) => [keyOf(n.ref), n.date]));
    for (const e of WATCH_FIRST) {
      const keys = e.prereqs.map(keyOf);
      expect(new Set(keys).size).toBe(keys.length);
      const firstNice = e.prereqs.findIndex((p) => p.tier === 'nice');
      if (firstNice !== -1) expect(e.prereqs.slice(firstNice).every((p) => p.tier === 'nice')).toBe(true);
      for (const group of [e.prereqs.filter((p) => p.tier === 'must'), e.prereqs.filter((p) => p.tier === 'nice')]) {
        const dates = group.map((p) => date.get(keyOf(p)) ?? '');
        expect([...dates].sort()).toEqual(dates);
      }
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

  it('gives every season prerequisite an episode count', () => {
    for (const e of WATCH_FIRST) {
      for (const p of e.prereqs) {
        if (p.season != null && p.tier === 'must') expect(p.seasonEpisodes).toBeGreaterThan(0);
      }
    }
  });
});

describe('narrow needs', () => {
  it('stops the closure: one episode of Mandalorian season 2 does not pull in all of season 1', () => {
    const ahsoka = watchFirstFor('tv', 114461, 1)!;
    const mando = ahsoka.prereqs.filter((p) => p.id === 82856);
    expect(mando.map((p) => p.season)).toEqual([2]);
    expect(mando[0].narrow).toBe(true);
  });

  it('counts any progress in a narrow title as done, but not in a whole one', () => {
    const narrow: WatchFirstPrereq = { mediaType: 'tv', id: 2, season: 2, seasonEpisodes: 8, tier: 'must', label: 'S', year: 2000, lane: 'L', reason: 'x', narrow: true };
    expect(isDone(narrow, 'started')).toBe(true);
    expect(isDone({ ...narrow, narrow: undefined }, 'started')).toBe(false);
    expect(isDone(narrow, 'unseen')).toBe(false);
  });
});

describe('cumulative lists', () => {
  it('a title that needs Endgame also gets what Endgame needs, and says who needs it', () => {
    const entry = buildEntry('movie:299534:')!;
    const labels = entry.prereqs.filter((p) => p.tier === 'must').map((p) => p.label);
    expect(labels).toContain('Avengers: Infinity War');
    expect(labels).toContain('Guardians of the Galaxy');
    const guardians = entry.prereqs.find((p) => p.label === 'Guardians of the Galaxy')!;
    expect(guardians.via).toEqual(['Avengers: Infinity War']);
    // Endgame itself needs The Avengers, so that row says nothing about who else needs it.
    expect(entry.prereqs.find((p) => p.label === 'The Avengers')!.via).toBeUndefined();
  });

  // Decided with Malin 2026-11-29 (replaces "nice titles do not pull in their own prerequisites"):
  // what a "nice" title needs comes along, but only as "Bra att ha sett".
  it('what sits behind a "nice" link is "Bra att ha sett", the weakest link deciding', () => {
    const entry = watchFirstFor('movie', 453395)!;
    const tierOf = (label: string) => entry.prereqs.find((p) => p.label === label)?.tier;
    // WandaVision is a "must" and names Infinity War as "nice"; Infinity War needs Guardians as "must".
    expect(tierOf('Avengers: Infinity War')).toBe('nice');
    expect(tierOf('Guardians of the Galaxy')).toBe('nice');
    expect(tierOf('Avengers: Endgame')).toBe('nice');
    expect(tierOf('Thor: The Dark World')).toBe('nice');
    expect(entry.prereqs.filter((p) => p.tier === 'must').map((p) => p.label)).toEqual([
      'Doctor Strange', 'WandaVision',
    ]);
  });

  it('a title keeps its own level when it is both a direct need and behind another title', () => {
    const entry = watchFirstFor('tv', 84958, 2)!;
    expect(entry.prereqs.find((p) => p.label === 'Loki · säsong 1')!.tier).toBe('must');
    expect(entry.prereqs.find((p) => p.label === 'The Avengers')!.tier).toBe('nice');
  });

  it('a "narrow" title does not bring its own prerequisites along', () => {
    const entry = watchFirstFor('tv', 84958, 2)!;
    expect(entry.prereqs.some((p) => p.label === 'Guardians of the Galaxy')).toBe(false);
    expect(entry.prereqs.some((p) => p.label === 'Avengers: Infinity War' && p.narrow)).toBe(true);
  });

  it('says who needed a "nice" title when it came from another title on the list', () => {
    const entry = watchFirstFor('movie', 453395)!;
    const ultron = entry.prereqs.find((p) => p.label === 'Avengers: Age of Ultron')!;
    expect(ultron.tier).toBe('nice');
    expect([...(ultron.via ?? [])].sort()).toEqual(['Avengers: Infinity War', 'WandaVision']);
    expect(entry.prereqs.find((p) => p.label.startsWith('Spider-Man'))!.via).toBeUndefined();
  });

  it('a title already needed is never also listed as "nice"', () => {
    for (const e of WATCH_FIRST) {
      const mustKeys = new Set(e.prereqs.filter((p) => p.tier === 'must').map(keyOf));
      for (const p of e.prereqs.filter((q) => q.tier === 'nice')) expect(mustKeys.has(keyOf(p))).toBe(false);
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

const film: WatchFirstPrereq = { mediaType: 'movie', id: 1, tier: 'must', label: 'F', year: 2000, lane: 'L', reason: 'x' };
const s2: WatchFirstPrereq = { mediaType: 'tv', id: 2, season: 2, seasonEpisodes: 8, tier: 'must', label: 'S', year: 2000, lane: 'L', reason: 'x' };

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
      target: { mediaType: 'movie', id: 9 }, targetLabel: 'T', targetYear: 2000, universe: 'T',
      prereqs: [film, { ...film, id: 3 }, { ...film, id: 4, tier: 'nice' }],
    };
    const items: Record<string, { status: string }> = { movie_1: { status: 'sedd' } };
    expect(unseenMustCount(entry, (m, id) => items[`${m}_${id}`])).toBe(1);
  });
});

describe('level rule', () => {
  it('a direct continuation, or two guides that agree, is "must"; one guide is "nice"', () => {
    expect(ruleTier({ continuation: true })).toBe('must');
    expect(ruleTier({ guides: ['A', 'B'] })).toBe('must');
    expect(ruleTier({ guides: ['A'] })).toBe('nice');
    expect(ruleTier({})).toBeUndefined();
  });

  it('an edge that names its sources has the level the rule gives it', () => {
    for (const needs of Object.values(EDGES)) {
      for (const n of needs) {
        const expected = ruleTier(n);
        if (expected) expect(n.tier).toBe(expected);
      }
    }
  });

  it('every edge that says "direct continuation" is marked as one', () => {
    const wording = /fortsätter direkt|direkt fortsättning|bygger direkt på|fortsätter där/;
    for (const needs of Object.values(EDGES)) {
      for (const n of needs.filter((x) => wording.test(x.reason))) expect(n.continuation).toBe(true);
    }
  });
});

describe('lanes', () => {
  it('every title sits in a strand, and a list holds titles of one universe', () => {
    for (const n of NODES) expect(n.lane.trim().length).toBeGreaterThan(0);
    const universe = new Map(NODES.map((n) => [keyOf(n.ref), n.universe]));
    for (const e of WATCH_FIRST) {
      for (const p of e.prereqs) expect(universe.get(keyOf(p))).toBe(e.universe);
    }
  });
});
