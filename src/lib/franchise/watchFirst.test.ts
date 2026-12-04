import { describe, it, expect } from 'vitest';
import {
  ruleTier, need, WATCH_FIRST, NODES, EDGES, buildEntry, watchFirstFor, pickWatchFirstSeason, prereqState, unseenMustCount, isDone,
  type WatchFirstPrereq, type WatchFirstEntry, type Need, type Node,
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
    // Infinity War needs it, and so do Guardians Vol. 2 and Age of Ultron (optional for Endgame, but still titles that need it).
    expect([...(guardians.via ?? [])].sort()).toEqual(['Avengers: Age of Ultron', 'Avengers: Infinity War', 'Guardians of the Galaxy Vol. 2']);
    // Endgame itself needs The Avengers, so that row says nothing about who else needs it.
    expect(entry.prereqs.find((p) => p.label === 'The Avengers')!.via).toBeUndefined();
  });

  // Decided with Malin 2026-11-29: what a "nice" title needs comes along, but only as "Bra att ha sett".
  const fake = (id: number): Node => ({ ref: { mediaType: 'movie', id }, label: `T${id}`, year: 2000 + id, date: `${2000 + id}-01-01`, universe: 'Marvel', lane: 'L' });
  const K = (id: number) => `movie:${id}:`;
  const graphOf = (edges: Record<string, Need[]>, ids: number[]) => ({ edges, nodes: new Map(ids.map((i) => [K(i), fake(i)])) });
  const tierIn = (e: WatchFirstEntry | undefined, id: number) => e?.prereqs.find((p) => p.id === id)?.tier;

  it('what sits behind a "nice" link is "Bra att ha sett", the weakest link deciding', () => {
    const g = graphOf({
      [K(1)]: [need(K(2), 'r', { guides: ['A'] })],
      [K(2)]: [need(K(3), 'r', { continuation: true })],
    }, [1, 2, 3]);
    const e = buildEntry(K(1), g);
    expect(tierIn(e, 2)).toBe('nice');
    expect(tierIn(e, 3)).toBe('nice');
  });

  it('a title reached first through a nice path and later through a must path upgrades what sits behind it', () => {
    const g = graphOf({
      [K(1)]: [need(K(2), 'r', { guides: ['A'] }), need(K(3), 'r', { continuation: true })],
      [K(2)]: [need(K(4), 'r', { continuation: true })],
      [K(3)]: [need(K(2), 'r', { continuation: true })],
    }, [1, 2, 3, 4]);
    const e = buildEntry(K(1), g);
    expect(tierIn(e, 2)).toBe('must');
    expect(tierIn(e, 4)).toBe('must');
  });

  it('a "narrow" title does not bring its own prerequisites along', () => {
    const g = graphOf({
      [K(1)]: [need(K(2), 'r', { continuation: true, narrow: true, note: 'n' })],
      [K(2)]: [need(K(3), 'r', { continuation: true })],
    }, [1, 2, 3]);
    const e = buildEntry(K(1), g);
    expect(e?.prereqs.find((p) => p.id === 2)?.narrow).toBe(true);
    expect(e?.prereqs.some((p) => p.id === 3)).toBe(false);
  });

  it('says who needed a title when it came from another title on the list, and nothing for a direct need', () => {
    const g = graphOf({
      [K(1)]: [need(K(2), 'r', { continuation: true })],
      [K(2)]: [need(K(3), 'r', { continuation: true })],
    }, [1, 2, 3]);
    const e = buildEntry(K(1), g)!;
    expect(e.prereqs.find((p) => p.id === 3)?.via).toEqual(['T2']);
    expect(e.prereqs.find((p) => p.id === 2)?.via).toBeUndefined();
  });

  it('on the real Marvel data, a nice link keeps Endgame behind it at nice', () => {
    const e = watchFirstFor('movie', 453395)!;
    expect(e.prereqs.find((p) => p.label === 'WandaVision')?.tier).toBe('nice');
    expect(e.prereqs.find((p) => p.label === 'Doctor Strange')?.tier).toBe('must');
  });

  it('the rule: continuation is must, two guides are must, one guide is nice, none throws', () => {
    expect(ruleTier({ continuation: true })).toBe('must');
    expect(ruleTier({ guides: ['A', 'B'] })).toBe('must');
    expect(ruleTier({ guides: ['A'] })).toBe('nice');
    expect(ruleTier({ optionalGuides: ['A'] })).toBe('nice');
    expect(ruleTier({ optionalGuides: ['A', 'B'] })).toBe('nice');
    expect(ruleTier({ guides: ['A'], optionalGuides: ['B'] })).toBe('nice');
    expect(ruleTier({ mentionedGuides: ['A'] })).toBe('nice');
    expect(ruleTier({})).toBeUndefined();
    expect(need('x', 'r', { mentioned: ['A'] }).tier).toBe('nice');
    expect(need('x', 'r', { optional: ['A'] }).tier).toBe('nice');
    expect(need('x', 'r', { continuation: true }).tier).toBe('must');
    expect(need('x', 'r', { guides: ['A'] }).tier).toBe('nice');
    expect(() => need('x', 'r')).toThrow();
  });

  it('a title already needed is never also listed as "nice"', () => {
    for (const e of WATCH_FIRST) {
      const mustKeys = new Set(e.prereqs.filter((p) => p.tier === 'must').map(keyOf));
      for (const p of e.prereqs.filter((q) => q.tier === 'nice')) expect(mustKeys.has(keyOf(p))).toBe(false);
    }
  });
});

describe('film series chains', () => {
  it('each Harry Potter film needs every film before it, as "Bör ses", in release order', () => {
    const last = watchFirstFor('movie', 12445)!;
    expect(last.prereqs.map((p) => p.id)).toEqual([671, 672, 673, 674, 675, 767, 12444]);
    expect(last.prereqs.every((p) => p.tier === 'must')).toBe(true);
    expect(last.prereqs[0].label).toBe('Harry Potter and the Philosopher’s Stone');
    expect(last.prereqs[6].label).toBe('Harry Potter and the Deathly Hallows: Part 1');
    expect(last.universe).toBe('Harry Potter');
  });

  it('Fast X needs the story chain as "Bör ses" and the opening films and Tokyo Drift as "Bra att ha sett"', () => {
    const fastX = watchFirstFor('movie', 385687)!;
    const tier = (id: number) => fastX.prereqs.find((p) => p.id === id)?.tier;
    expect([13804, 51497, 82992, 168259, 337339, 385128].map(tier)).toEqual(Array(6).fill('must'));
    expect([9799, 584, 9615].map(tier)).toEqual(Array(3).fill('nice'));
    expect(fastX.prereqs.find((p) => p.id === 168259)?.neededBy).toContain('movie:337339:');
    expect(fastX.prereqs.some((p) => p.id === 384018)).toBe(false);
    const furious7 = watchFirstFor('movie', 168259)!;
    expect(furious7.prereqs.map((p) => p.id).filter((id) => [9615, 82992].includes(id))).toEqual([82992, 9615]);
  });

  it('the first film of a series has no list, and the series do not mix', () => {
    expect(watchFirstFor('movie', 671)).toBeUndefined();
    expect(watchFirstFor('movie', 120)).toBeUndefined();
    expect(watchFirstFor('movie', 49051)).toBeUndefined();
    expect(watchFirstFor('movie', 57158)!.prereqs.map((p) => p.id)).toEqual([49051]);
    const hobbit = watchFirstFor('movie', 122917)!;
    expect(hobbit.prereqs.map((p) => p.id)).toEqual([49051, 57158]);
    expect(watchFirstFor('movie', 122)!.prereqs.map((p) => p.id)).toEqual([120, 121]);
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
