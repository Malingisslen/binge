// Curated "Se först" lists: for a film or series, what to watch before it, in order.
// TMDB has no relationship across the movie/TV boundary and none for "needed to
// understand" (see companions.ts), so lists are written by hand and VERIFIED against TMDB
// when added: a wrong id ships a wrong title in the list, and no structural test can
// catch that. Run `node scripts/verify-watch-first.mjs` after editing.
//
// Array order IS the watch order. All `must` rows come before all `nice` rows, so the two
// groups share one continuous numbering. Lists are explicit, never computed: a flattened
// list is what a person reading it needs, and it is checked by watchFirst.test.ts.
//
// Reason texts are spoiler-free by rule: they say WHY the title matters, never what happens.
// Verified against TMDB 2026-11-28, by hand: the script is not part of CI.
// Keys of each row stay in the order id, season, seasonEpisodes, tier, label, year, because
// the script reads rows by that shape.

export type WatchFirstTier = 'must' | 'nice';

export interface WatchFirstRef {
  mediaType: 'movie' | 'tv';
  id: number;
  /** Series only. Omitted = the series as a whole. */
  season?: number;
}

export interface WatchFirstPrereq extends WatchFirstRef {
  tier: WatchFirstTier;
  label: string;
  year: number;
  /** One short, spoiler-free Swedish sentence. */
  reason: string;
  /** Required when `season` is set: decides when a season counts as seen. */
  seasonEpisodes?: number;
}

export interface WatchFirstEntry {
  target: WatchFirstRef;
  universe: string;
  prereqs: WatchFirstPrereq[];
}

const AVENGERS: WatchFirstPrereq = {
  mediaType: 'movie', id: 24428, tier: 'must', label: 'The Avengers', year: 2012,
  reason: 'Här möts hjältarna och universumets stora hot introduceras.',
};
const ENDGAME: WatchFirstPrereq = {
  mediaType: 'movie', id: 299534, tier: 'must', label: 'Avengers: Endgame', year: 2019,
  reason: 'Händelserna här är utgångspunkten för det som följer.',
};
const LOKI_S1: WatchFirstPrereq = {
  mediaType: 'tv', id: 84958, season: 1, seasonEpisodes: 6, tier: 'must', label: 'Loki · säsong 1', year: 2021,
  reason: 'Säsong 2 fortsätter direkt där den slutar.',
};
const MANDO_S1: WatchFirstPrereq = {
  mediaType: 'tv', id: 82856, season: 1, seasonEpisodes: 8, tier: 'must', label: 'The Mandalorian · säsong 1', year: 2019,
  reason: 'Introducerar huvudpersonerna.',
};
const MANDO_S2: WatchFirstPrereq = {
  mediaType: 'tv', id: 82856, season: 2, seasonEpisodes: 8, tier: 'must', label: 'The Mandalorian · säsong 2', year: 2020,
  reason: 'Bygger vidare på säsong 1 och leder till nästa serie.',
};

export const WATCH_FIRST: WatchFirstEntry[] = [
  {
    target: { mediaType: 'tv', id: 84958, season: 1 },
    universe: 'Marvel',
    prereqs: [AVENGERS, ENDGAME],
  },
  {
    target: { mediaType: 'tv', id: 84958, season: 2 },
    universe: 'Marvel',
    prereqs: [
      AVENGERS,
      ENDGAME,
      LOKI_S1,
      {
        mediaType: 'movie', id: 640146, tier: 'nice', label: 'Ant-Man and the Wasp: Quantumania', year: 2023,
        reason: 'Introducerar en figur som spelar roll i säsongen.',
      },
    ],
  },
  {
    target: { mediaType: 'tv', id: 85271, season: 1 },
    universe: 'Marvel',
    prereqs: [ENDGAME],
  },
  {
    target: { mediaType: 'movie', id: 453395 },
    universe: 'Marvel',
    prereqs: [
      ENDGAME,
      {
        mediaType: 'tv', id: 85271, season: 1, seasonEpisodes: 9, tier: 'must', label: 'WandaVision', year: 2021,
        reason: 'Filmen bygger på det som händer i serien.',
      },
      {
        mediaType: 'movie', id: 634649, tier: 'nice', label: 'Spider-Man: No Way Home', year: 2021,
        reason: 'Förklarar hur multiversum öppnades.',
      },
    ],
  },
  {
    target: { mediaType: 'tv', id: 82856, season: 3 },
    universe: 'Star Wars',
    prereqs: [
      MANDO_S1,
      MANDO_S2,
      {
        mediaType: 'tv', id: 115036, season: 1, seasonEpisodes: 7, tier: 'nice', label: 'The Book of Boba Fett', year: 2021,
        reason: 'Fyller i en lucka mellan säsong 2 och 3.',
      },
    ],
  },
  {
    target: { mediaType: 'tv', id: 115036, season: 1 },
    universe: 'Star Wars',
    prereqs: [MANDO_S1, MANDO_S2],
  },
  {
    target: { mediaType: 'tv', id: 114461, season: 1 },
    universe: 'Star Wars',
    prereqs: [
      {
        mediaType: 'tv', id: 60554, tier: 'must', label: 'Star Wars Rebels', year: 2014,
        reason: 'Ahsoka bygger på figurer och händelser från den här serien.',
      },
      {
        mediaType: 'tv', id: 4194, tier: 'nice', label: 'Star Wars: The Clone Wars', year: 2008,
        reason: 'Ger bakgrund till Ahsokas historia.',
      },
    ],
  },
  {
    target: { mediaType: 'tv', id: 83867, season: 1 },
    universe: 'Star Wars',
    prereqs: [
      {
        mediaType: 'movie', id: 330459, tier: 'nice', label: 'Rogue One: A Star Wars Story', year: 2016,
        reason: 'Serien är en förhistoria till filmen, men går att se utan den.',
      },
    ],
  },
];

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
  const episodes = WATCH_FIRST.flatMap((e) => e.prereqs)
    .find((p) => p.mediaType === 'tv' && p.id === id && p.season === lastWatchedSeason)?.seasonEpisodes;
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
export function unseenMustCount(
  entry: WatchFirstEntry,
  getItem: (mediaType: 'movie' | 'tv', id: number) => SeenState | null | undefined,
): number {
  return entry.prereqs.filter((p) => p.tier === 'must' && prereqState(getItem(p.mediaType, p.id), p) !== 'seen').length;
}
