// Curated "Se först" data: for a film or series, what to watch before it, in order.
// TMDB has no relationship across the movie/TV boundary and none for "needed to
// understand" (see companions.ts), so this is written by hand and checked against TMDB
// when added: a wrong id ships a wrong title, and no structural test can catch that.
// Run `node scripts/verify-watch-first.mjs` after editing.
//
// A graph, not flat lists: each title names only what it DIRECTLY needs (EDGES), and the
// list a person sees is computed by following the edges all the way back. The level of a
// title on the list is its weakest link: a title reached only through a "nice" edge is
// "Bra att ha sett" however firmly that title is needed by the one that led to it, so a
// small optional detour never inflates the "Bör ses" list. An edge marked `narrow` (only a
// scene or a few episodes are needed) is not followed further back.
//
// Level rule for one edge: a direct continuation, or two fixed guides that agree, is `must`
// ("Bör ses"); a single guide is `nice` ("Bra att ha sett"). `tier` is stored; an edge that
// also names its `guides` or `continuation` is checked against that rule by the tests.
// Tiers written before the sources were recorded follow the guides read on 2026-11-28.
// Reason texts are spoiler-free: why it matters, never what happens.
//
// The data lives in watchFirst.marvel.ts, watchFirst.starwars.ts and watchFirst.fastfurious.ts, one file per universe,
// and watchFirst.chains.ts for film series generated from TMDB collections.
// scripts/verify-watch-first.mjs reads the movie(), show() and season() rows of every data file by shape.

import { CHAIN_EDGES, CHAIN_NODES } from './watchFirst.chains';
import { key, type Need, type Node, type WatchFirstEntry, type WatchFirstPrereq, type WatchFirstRef, type WatchFirstTier } from './watchFirst.model';
import { FAST_NODES, FAST_EDGES } from './watchFirst.fastfurious';
import { MARVEL_NODES, MARVEL_EDGES } from './watchFirst.marvel';
import { STAR_WARS_NODES, STAR_WARS_EDGES } from './watchFirst.starwars';

export type { WatchFirstTier, WatchFirstRef, WatchFirstPrereq, WatchFirstEntry } from './watchFirst.model';
export { ruleTier, need } from './watchFirst.model';
export type { Need, Node } from './watchFirst.model';

export const NODES: Node[] = [...MARVEL_NODES, ...STAR_WARS_NODES, ...FAST_NODES, ...CHAIN_NODES];

/** What each title directly needs. The keys of this map are the titles that get a list. */
export const EDGES: Record<string, Need[]> = { ...MARVEL_EDGES, ...STAR_WARS_EDGES, ...FAST_EDGES, ...CHAIN_EDGES };

const byKey = new Map(NODES.map((n) => [key(n.ref), n]));

function prereqRow(
  node: Node, tier: WatchFirstTier, reason: string, note?: string, via?: string[], narrow?: boolean,
  links?: { neededBy: string[]; direct: boolean },
): WatchFirstPrereq {
  return {
    ...node.ref, tier, label: node.label, year: node.year, lane: node.lane, reason,
    ...(node.seasonEpisodes != null && node.ref.season != null ? { seasonEpisodes: node.seasonEpisodes } : {}),
    ...(note ? { note } : {}),
    ...(narrow ? { narrow } : {}),
    ...(via && via.length > 0 ? { via } : {}),
    ...(links && links.neededBy.length > 0 ? { neededBy: links.neededBy } : {}),
    ...(links?.direct ? { direct: true } : {}),
  };
}

/** Release date of a listed title, the order a strand is read in. */
export function releaseDateOf(ref: WatchFirstRef): string {
  const n = byKey.get(key(ref));
  return n?.readOrder ?? n?.date ?? '';
}

const STRENGTH: Record<WatchFirstTier, number> = { nice: 1, must: 2 };

/** The level of the weaker of two links: a chain is only as firm as its softest link. */
const weakest = (a: WatchFirstTier, b: WatchFirstTier): WatchFirstTier => (STRENGTH[a] <= STRENGTH[b] ? a : b);

/**
 * Builds the list for one target by following every edge back from it. A title keeps the
 * firmest level any path gives it, a path being as firm as its weakest edge, and the
 * title's own prerequisites are followed from there unless it is `narrow`. "Bör ses" comes
 * first, then "Bra att ha sett", each in release order.
 */
export function buildEntry(
  targetKey: string,
  graph: { edges: Record<string, Need[]>; nodes: Map<string, Node> } = { edges: EDGES, nodes: byKey },
): WatchFirstEntry | undefined {
  const { edges, nodes } = graph;
  const target = nodes.get(targetKey);
  if (!target || !edges[targetKey]) return undefined;

  interface Reached {
    need: Need;
    /** Level the title shows at: the firmest of every way it was reached. */
    tier: WatchFirstTier;
    /** Level its own prerequisites inherit: only whole-title arrivals, as a narrow one stops here. */
    expand?: WatchFirstTier;
    parents: Set<string>;
    parentKeys: Set<string>;
    direct: boolean;
  }
  const reached = new Map<string, Reached>();
  const work: string[] = [targetKey];
  while (work.length > 0) {
    const from = work.shift() as string;
    const fromTier: WatchFirstTier = from === targetKey ? 'must' : reached.get(from)?.expand ?? 'nice';
    const fromReached = from === targetKey ? undefined : reached.get(from);
    if (from !== targetKey && !fromReached?.expand) continue;
    for (const need of edges[from] ?? []) {
      if (need.to === targetKey) continue;
      const tier = weakest(fromTier, need.tier);
      const parent = from === targetKey ? null : nodes.get(from)?.label ?? null;
      const known = reached.get(need.to);
      const expandHere = need.narrow ? undefined : tier;
      if (!known) {
        reached.set(need.to, {
          need, tier, expand: expandHere, parents: new Set(parent ? [parent] : []), parentKeys: new Set(parent ? [from] : []), direct: parent == null,
        });
        work.push(need.to);
        continue;
      }
      if (parent) { known.parents.add(parent); known.parentKeys.add(from); }
      else known.direct = true;
      let changed = false;
      if (STRENGTH[tier] > STRENGTH[known.tier]) { known.tier = tier; known.need = need; changed = true; }
      if (expandHere && (!known.expand || STRENGTH[expandHere] > STRENGTH[known.expand])) {
        known.expand = expandHere;
        changed = true;
      }
      if (changed) work.push(need.to);
    }
  }

  const dates = new Map([...nodes].map(([id, n]) => [id, n.readOrder ?? n.date]));
  const byDate = (a: WatchFirstPrereq, b: WatchFirstPrereq): number =>
    (dates.get(key(a)) ?? '').localeCompare(dates.get(key(b)) ?? '');

  // "Krävs för X" is only said about a title the target does not need directly.
  const rows = [...reached.entries()].map(([to, r]) =>
    prereqRow(nodes.get(to) as Node, r.tier, r.need.reason, r.need.note, r.direct ? [] : [...r.parents], r.need.narrow,
      { neededBy: [...r.parentKeys], direct: r.direct }));
  const musts = rows.filter((p) => p.tier === 'must').sort(byDate);
  const nices = rows.filter((p) => p.tier === 'nice').sort(byDate);

  return {
    target: target.ref, targetLabel: target.label, targetYear: target.year, universe: target.universe,
    prereqs: [...musts, ...nices],
  };
}

export const WATCH_FIRST: WatchFirstEntry[] = Object.keys(EDGES)
  .map((t) => buildEntry(t))
  .filter((e): e is WatchFirstEntry => e != null);

/** The list for a title. `season` is only consulted for series. */
export function watchFirstFor(
  mediaType: 'movie' | 'tv',
  id: number,
  season?: number,
): WatchFirstEntry | undefined {
  return WATCH_FIRST.find((e) =>
    e.target.mediaType === mediaType &&
    e.target.id === id &&
    (mediaType === 'movie' || e.target.season === season),
  );
}

/** Seasons that have an entry for a series, ascending. */
export function watchFirstSeasons(id: number): number[] {
  return WATCH_FIRST
    .filter((e) => e.target.mediaType === 'tv' && e.target.id === id && e.target.season != null)
    .map((e) => e.target.season as number)
    .sort((a, b) => a - b);
}

/**
 * Which season's list a series page shows: the first listed season the user has not yet
 * moved past. A finished season (its episode count is known from the lists) moves on to the
 * next listed one, so someone who just finished Loki S1 sees S2's list. Past the last listed
 * season, the last one stays on screen.
 */
export function pickWatchFirstSeason(
  id: number,
  lastWatchedSeason: number | null | undefined,
  lastWatchedEpisode?: number | null,
): number | undefined {
  const seasons = watchFirstSeasons(id);
  if (seasons.length === 0) return undefined;
  if (lastWatchedSeason == null) return seasons[0];
  const episodes = NODES.find((n) => n.ref.mediaType === 'tv' && n.ref.id === id && n.ref.season === lastWatchedSeason)
    ?.seasonEpisodes;
  const finished = episodes != null && (lastWatchedEpisode ?? 0) >= episodes;
  const reached = finished ? lastWatchedSeason + 1 : lastWatchedSeason;
  return seasons.find((x) => x >= reached) ?? seasons[seasons.length - 1];
}

export interface SeenState {
  status?: string | null;
  mediaType?: string;
  lastWatchedSeason?: number | null;
  lastWatchedEpisode?: number | null;
}

export type PrereqState = 'seen' | 'started' | 'in-list' | 'unseen';

/**
 * Whether a prerequisite counts as seen. A film is seen at status 'sedd'; a season is
 * seen once the progress mark has passed it, or reached its last episode. A started but
 * unfinished season is 'started' and does NOT count as seen.
 */
export function prereqState(item: SeenState | null | undefined, p: WatchFirstPrereq): PrereqState {
  if (!item) return 'unseen';
  if (p.mediaType === 'movie') {
    if (item.status === 'sedd') return 'seen';
    return item.status === 'vill_se' ? 'in-list' : 'unseen';
  }
  if (item.status === 'sedd') return 'seen';
  const s = item.lastWatchedSeason;
  if (s == null) return item.status === 'sedd' ? 'seen' : item.status === 'vill_se' ? 'in-list' : 'unseen';
  if (p.season == null) return item.status === 'sedd' ? 'seen' : 'started';
  if (s > p.season) return 'seen';
  if (s === p.season) {
    const done = p.seasonEpisodes != null && (item.lastWatchedEpisode ?? 0) >= p.seasonEpisodes;
    return done ? 'seen' : 'started';
  }
  return 'unseen';
}

/** How many `must` titles are still unseen. */
/** Whether a row counts as done: seen, or, for a title where only part is needed, any progress. */
export function isDone(p: WatchFirstPrereq, state: PrereqState): boolean {
  return state === 'seen' || (p.narrow === true && state === 'started');
}

export function unseenMustCount(
  entry: WatchFirstEntry,
  getItem: (mediaType: 'movie' | 'tv', id: number) => SeenState | null | undefined,
): number {
  return entry.prereqs.filter((p) => p.tier === 'must' && !isDone(p, prereqState(getItem(p.mediaType, p.id), p))).length;
}
