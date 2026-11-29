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
// Tiers for Doctor Strange in the Multiverse of Madness and WandaVision rest on the author's
// judgement, since no guide was read for them.
// Reason texts are spoiler-free: why it matters, never what happens.
//
// scripts/verify-watch-first.mjs reads the movie(), show() and season() rows by shape.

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
  /** Which episodes are enough, when the whole series is not needed. */
  note?: string;
  /** Only part of this title is needed, so any progress in it counts as done. */
  narrow?: boolean;
  /** Other titles on this list that also need this one. */
  via?: string[];
  /** The strand the title belongs to: one row in the schema. */
  lane: string;
}

export interface WatchFirstEntry {
  target: WatchFirstRef;
  /** What the target is called on the schema's last card. */
  targetLabel: string;
  targetYear: number;
  universe: string;
  prereqs: WatchFirstPrereq[];
}

interface Node {
  ref: WatchFirstRef;
  label: string;
  year: number;
  /** Release date, the order a list is shown in. */
  date: string;
  seasonEpisodes?: number;
  universe: 'Marvel' | 'Star Wars';
  /** The strand it belongs to: one row in the schema. */
  lane: string;
}

interface Need {
  to: string;
  tier: WatchFirstTier;
  reason: string;
  note?: string;
  /** Only the part named in `note` is needed: the closure stops here and progress in it counts. */
  narrow?: boolean;
  /** The title picks up directly where the needed one ends. */
  continuation?: boolean;
  /** Fixed guides that name this need. */
  guides?: string[];
}

const key = (r: WatchFirstRef): string => `${r.mediaType}:${r.id}:${r.season ?? ''}`;

const movie = (id: number, label: string, year: number, date: string, universe: Node['universe'], lane: string): Node => ({
  ref: { mediaType: 'movie', id }, label, year, date, universe, lane,
});
const season = (
  id: number, s: number, label: string, year: number, date: string, universe: Node['universe'], lane: string,
  seasonEpisodes?: number,
): Node => ({ ref: { mediaType: 'tv', id, season: s }, label, year, date, universe, lane, seasonEpisodes });
const show = (id: number, label: string, year: number, date: string, universe: Node['universe'], lane: string): Node => ({
  ref: { mediaType: 'tv', id }, label, year, date, universe, lane,
});

export const NODES: Node[] = [
  movie(1726, 'Iron Man', 2008, '2008-04-30', 'Marvel', 'Iron Man'),
  movie(10195, 'Thor', 2011, '2011-04-27', 'Marvel', 'Thor'),
  movie(1771, 'Captain America: The First Avenger', 2011, '2011-07-22', 'Marvel', 'Captain America'),
  movie(24428, 'The Avengers', 2012, '2012-04-25', 'Marvel', 'Avengers'),
  movie(76338, 'Thor: The Dark World', 2013, '2013-10-30', 'Marvel', 'Thor'),
  movie(100402, 'Captain America: The Winter Soldier', 2014, '2014-03-20', 'Marvel', 'Captain America'),
  movie(118340, 'Guardians of the Galaxy', 2014, '2014-07-30', 'Marvel', 'Guardians of the Galaxy'),
  movie(99861, 'Avengers: Age of Ultron', 2015, '2015-04-22', 'Marvel', 'Avengers'),
  movie(271110, 'Captain America: Civil War', 2016, '2016-04-27', 'Marvel', 'Captain America'),
  movie(284052, 'Doctor Strange', 2016, '2016-10-25', 'Marvel', 'Doctor Strange'),
  movie(284053, 'Thor: Ragnarok', 2017, '2017-10-24', 'Marvel', 'Thor'),
  movie(284054, 'Black Panther', 2018, '2018-02-13', 'Marvel', 'Black Panther'),
  movie(299536, 'Avengers: Infinity War', 2018, '2018-04-25', 'Marvel', 'Avengers'),
  movie(363088, 'Ant-Man and the Wasp', 2018, '2018-07-04', 'Marvel', 'Ant-Man'),
  movie(299534, 'Avengers: Endgame', 2019, '2019-04-24', 'Marvel', 'Avengers'),
  season(85271, 1, 'WandaVision', 2021, '2021-01-14', 'Marvel', 'WandaVision', 9),
  season(84958, 1, 'Loki · säsong 1', 2021, '2021-06-09', 'Marvel', 'Loki', 6),
  movie(634649, 'Spider-Man: No Way Home', 2021, '2021-12-15', 'Marvel', 'Spider-Man'),
  movie(453395, 'Doctor Strange in the Multiverse of Madness', 2022, '2022-05-04', 'Marvel', 'Doctor Strange'),
  movie(640146, 'Ant-Man and the Wasp: Quantumania', 2023, '2023-02-15', 'Marvel', 'Ant-Man'),
  season(84958, 2, 'Loki · säsong 2', 2023, '2023-10-05', 'Marvel', 'Loki'),
  show(4194, 'Star Wars: The Clone Wars', 2008, '2008-10-03', 'Star Wars', 'Ahsokas historia'),
  show(60554, 'Star Wars Rebels', 2014, '2014-10-13', 'Star Wars', 'Ahsokas historia'),
  movie(330459, 'Rogue One: A Star Wars Story', 2016, '2016-12-14', 'Star Wars', 'Andor'),
  season(83867, 1, 'Andor · säsong 1', 2022, '2022-09-21', 'Star Wars', 'Andor'),
  show(203085, 'Star Wars: Tales of the Jedi', 2022, '2022-10-26', 'Star Wars', 'Ahsokas historia'),
  season(82856, 1, 'The Mandalorian · säsong 1', 2019, '2019-11-12', 'Star Wars', 'The Mandalorian', 8),
  season(82856, 2, 'The Mandalorian · säsong 2', 2020, '2020-10-30', 'Star Wars', 'The Mandalorian', 8),
  season(115036, 1, 'The Book of Boba Fett', 2021, '2021-12-29', 'Star Wars', 'The Mandalorian', 7),
  season(82856, 3, 'The Mandalorian · säsong 3', 2023, '2023-03-01', 'Star Wars', 'The Mandalorian'),
  season(114461, 1, 'Ahsoka · säsong 1', 2023, '2023-08-22', 'Star Wars', 'Ahsokas historia'),
];

const k = (mediaType: 'movie' | 'tv', id: number, s?: number): string => key({ mediaType, id, season: s });
const AVENGERS = k('movie', 24428);
const GUARDIANS = k('movie', 118340);
const ULTRON = k('movie', 99861);
const WINTER = k('movie', 100402);
const CIVIL_WAR = k('movie', 271110);
const STRANGE = k('movie', 284052);
const INFINITY_WAR = k('movie', 299536);
const ENDGAME = k('movie', 299534);
const DARK_WORLD = k('movie', 76338);
const ANT_MAN_WASP = k('movie', 363088);
const WANDAVISION = k('tv', 85271, 1);
const LOKI_S1 = k('tv', 84958, 1);
const MANDO_S1 = k('tv', 82856, 1);
const MANDO_S2 = k('tv', 82856, 2);
const BOBA = k('tv', 115036, 1);

/** What each title directly needs. The keys of this map are the titles that get a list. */
export const EDGES: Record<string, Need[]> = {
  [k('movie', 299536)]: [
    { to: AVENGERS, tier: 'must', reason: 'Här möts hjältarna och hotet från Thanos börjar ta form.' },
    { to: GUARDIANS, tier: 'must', reason: 'Förklarar vad Infinitystenarna är och vem Thanos är.' },
    { to: ULTRON, tier: 'must', reason: 'Sätter upp hur Thanos kommer till jorden.' },
    { to: CIVIL_WAR, tier: 'must', reason: 'Förklarar varför gruppen är splittrad.' },
    { to: STRANGE, tier: 'must', reason: 'Introducerar magin och Tidsstenen.' },
  ],
  [k('movie', 299534)]: [
    { to: INFINITY_WAR, tier: 'must', reason: 'Filmen är direkt fortsättning.', continuation: true },
    { to: AVENGERS, tier: 'must', reason: 'Gruppens ursprung.' },
    { to: CIVIL_WAR, tier: 'must', reason: 'Förklarar relationerna i gruppen.' },
    { to: WINTER, tier: 'must', reason: 'Bakgrund till Captain Americas del av berättelsen.' },
    { to: DARK_WORLD, tier: 'must', reason: 'Introducerar en av stenarna.' },
    { to: ANT_MAN_WASP, tier: 'must', reason: 'Sätter upp en av gruppens medlemmar.' },
    { to: k('movie', 1726), tier: 'nice', reason: 'Där universumet börjar.' },
    { to: k('movie', 1771), tier: 'nice', reason: 'Bakgrund till Captain America.' },
    { to: k('movie', 284053), tier: 'nice', reason: 'Bakgrund till Thors utveckling.' },
    { to: k('movie', 284054), tier: 'nice', reason: 'Introducerar Wakanda.' },
  ],
  [k('tv', 84958, 1)]: [
    { to: AVENGERS, tier: 'nice', reason: 'Förklarar Lokis bakgrund.' },
  ],
  [k('tv', 84958, 2)]: [
    { to: LOKI_S1, tier: 'must', reason: 'Säsong 2 fortsätter direkt där säsong 1 slutar.', continuation: true },
    { to: k('movie', 10195), tier: 'nice', reason: 'Lokis ursprung (guiderna är oense om hur viktig filmen är).' },
    { to: AVENGERS, tier: 'nice', reason: 'Lokis första stora roll.' },
    { to: DARK_WORLD, tier: 'nice', reason: 'Lokis väg från skurk mot hjälte.' },
    { to: k('movie', 284053), tier: 'nice', reason: 'Lokis relation till Thor.' },
    { to: INFINITY_WAR, tier: 'nice', reason: 'Lokis sista framträdande före Endgame.', note: 'De första tio minuterna räcker.', narrow: true },
    { to: ENDGAME, tier: 'nice', reason: 'Länken mellan filmerna och serien.', note: 'En kort scen i mitten av filmen räcker.', narrow: true },
    { to: k('movie', 640146), tier: 'nice', reason: 'Introducerar en figur som dyker upp i säsongen.' },
  ],
  [WANDAVISION]: [
    { to: ULTRON, tier: 'nice', reason: 'Bakgrund till Wanda och Vision.' },
    { to: INFINITY_WAR, tier: 'nice', reason: 'Bakgrund till Wanda och Vision.' },
    { to: ENDGAME, tier: 'nice', reason: 'Händelserna där ligger före serien.' },
  ],
  [k('movie', 453395)]: [
    { to: STRANGE, tier: 'must', reason: 'Introducerar Doctor Strange och magin.' },
    { to: WANDAVISION, tier: 'must', reason: 'Filmen bygger på det som händer i serien.' },
    { to: k('movie', 634649), tier: 'nice', reason: 'Knyter an till multiversum-handlingen.' },
  ],
  [k('tv', 83867, 1)]: [
    { to: k('movie', 330459), tier: 'nice', reason: 'Serien är en förhistoria, men går att se utan filmen.' },
  ],
  [BOBA]: [
    { to: MANDO_S1, tier: 'must', reason: 'Introducerar huvudpersonerna.' },
    { to: MANDO_S2, tier: 'must', reason: 'Serien fortsätter direkt efter säsong 2.', continuation: true },
  ],
  [MANDO_S2]: [
    { to: MANDO_S1, tier: 'must', reason: 'Säsong 2 bygger direkt på säsong 1.', continuation: true },
  ],
  [k('tv', 82856, 3)]: [
    { to: MANDO_S2, tier: 'must', reason: 'Säsong 3 fortsätter där säsong 2 slutar.', continuation: true },
    { to: BOBA, tier: 'must', reason: 'Förklarar vad som hänt mellan säsongerna.', note: 'Avsnitt 5–7 räcker.', narrow: true },
  ],
  [k('tv', 114461, 1)]: [
    { to: MANDO_S2, tier: 'must', reason: 'Ahsokas debut i live action.', note: 'Avsnitt 5, "The Jedi", räcker.', narrow: true },
    { to: k('tv', 60554), tier: 'must', reason: 'Introducerar flera av figurerna.', note: 'Säsong 4 är minimum, resten ger mer bakgrund.', narrow: true },
    {
      to: k('tv', 4194), tier: 'must', reason: 'Ahsokas bakgrund.',
      note: 'Nyckelavsnitten räcker: filmen, "Cloak of Darkness", de sista bågarna i säsong 3, de sista fyra avsnitten i säsong 5 och de sista åtta i säsong 7.',
      narrow: true,
    },
    { to: k('tv', 203085), tier: 'nice', reason: 'Korta avsnitt om Ahsokas bakgrund.' },
    { to: BOBA, tier: 'nice', reason: 'Ett kort möte i avsnitt 6.', note: 'Avsnitt 6 räcker.', narrow: true },
  ],
};

const byKey = new Map(NODES.map((n) => [key(n.ref), n]));

function prereqRow(
  node: Node, tier: WatchFirstTier, reason: string, note?: string, via?: string[], narrow?: boolean,
): WatchFirstPrereq {
  return {
    ...node.ref, tier, label: node.label, year: node.year, lane: node.lane, reason,
    ...(node.seasonEpisodes != null && node.ref.season != null ? { seasonEpisodes: node.seasonEpisodes } : {}),
    ...(note ? { note } : {}),
    ...(narrow ? { narrow } : {}),
    ...(via && via.length > 0 ? { via } : {}),
  };
}

/** Release date of a listed title, the order a strand is read in. */
export function releaseDateOf(ref: WatchFirstRef): string {
  return byKey.get(key(ref))?.date ?? '';
}

const STRENGTH: Record<WatchFirstTier, number> = { nice: 1, must: 2 };

/** The level of the weaker of two links: a chain is only as firm as its softest link. */
const weakest = (a: WatchFirstTier, b: WatchFirstTier): WatchFirstTier => (STRENGTH[a] <= STRENGTH[b] ? a : b);

/** The level the rule gives an edge that names its sources. Undefined while none are named. */
export function ruleTier(need: Pick<Need, 'continuation' | 'guides'>): WatchFirstTier | undefined {
  if (need.continuation) return 'must';
  if (!need.guides) return undefined;
  return need.guides.length >= 2 ? 'must' : 'nice';
}

/**
 * Builds the list for one target by following every edge back from it. A title keeps the
 * firmest level any path gives it, a path being as firm as its weakest edge, and the
 * title's own prerequisites are followed from there unless it is `narrow`. "Bör ses" comes
 * first, then "Bra att ha sett", each in release order.
 */
export function buildEntry(targetKey: string): WatchFirstEntry | undefined {
  const target = byKey.get(targetKey);
  if (!target || !EDGES[targetKey]) return undefined;

  interface Reached {
    need: Need;
    /** Level the title shows at: the firmest of every way it was reached. */
    tier: WatchFirstTier;
    /** Level its own prerequisites inherit: only whole-title arrivals, as a narrow one stops here. */
    expand?: WatchFirstTier;
    parents: Set<string>;
    direct: boolean;
  }
  const reached = new Map<string, Reached>();
  const work: string[] = [targetKey];
  while (work.length > 0) {
    const from = work.shift() as string;
    const fromTier: WatchFirstTier = from === targetKey ? 'must' : reached.get(from)?.expand ?? 'nice';
    const fromReached = from === targetKey ? undefined : reached.get(from);
    if (from !== targetKey && !fromReached?.expand) continue;
    for (const need of EDGES[from] ?? []) {
      if (need.to === targetKey) continue;
      const tier = weakest(fromTier, need.tier);
      const parent = from === targetKey ? null : byKey.get(from)?.label ?? null;
      const known = reached.get(need.to);
      const expandHere = need.narrow ? undefined : tier;
      if (!known) {
        reached.set(need.to, {
          need, tier, expand: expandHere, parents: new Set(parent ? [parent] : []), direct: parent == null,
        });
        work.push(need.to);
        continue;
      }
      if (parent) known.parents.add(parent);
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

  const dates = new Map(NODES.map((n) => [key(n.ref), n.date]));
  const byDate = (a: WatchFirstPrereq, b: WatchFirstPrereq): number =>
    (dates.get(key(a)) ?? '').localeCompare(dates.get(key(b)) ?? '');

  // "Krävs för X" is only said about a title the target does not need directly.
  const rows = [...reached.entries()].map(([to, r]) =>
    prereqRow(byKey.get(to) as Node, r.tier, r.need.reason, r.need.note, r.direct ? [] : [...r.parents], r.need.narrow));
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
