// Types and small builders shared by the "Se först" data files and the engine in watchFirst.ts.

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
  /** Keys of the other listed titles that need this one: the lines between cards. */
  neededBy?: string[];
  /** The target itself needs this title, so a line runs from it to the target. */
  direct?: boolean;
}

export interface WatchFirstEntry {
  target: WatchFirstRef;
  /** What the target is called on the schema's last card. */
  targetLabel: string;
  targetYear: number;
  universe: string;
  prereqs: WatchFirstPrereq[];
}

export interface Node {
  ref: WatchFirstRef;
  label: string;
  year: number;
  /** Release date, the order a list is shown in. */
  date: string;
  /** Sorts the list and numbers the schema instead of `date` where the story order differs from release order. */
  readOrder?: string;
  seasonEpisodes?: number;
  /** Shown in the section heading: "Se först · Marvel". */
  universe: string;
  /** The strand it belongs to: one row in the schema. */
  lane: string;
}

export interface Need {
  to: string;
  tier: WatchFirstTier;
  reason: string;
  note?: string;
  /** Only the part named in `note` is needed: the closure stops here and progress in it counts. */
  narrow?: boolean;
  /** The title picks up directly where the needed one ends. */
  continuation?: boolean;
  /** Fixed guides that call this need required. */
  guides?: string[];
  /** Fixed guides that recommend it as optional ("valfritt"), never a mere mention. */
  optionalGuides?: string[];
  /** Fixed guides that only name it as background, without a level. Decided 2026-11-30: that counts as "Bra att ha sett". */
  mentionedGuides?: string[];
}

export const key = (r: WatchFirstRef): string => `${r.mediaType}:${r.id}:${r.season ?? ''}`;
export const k = (mediaType: 'movie' | 'tv', id: number, s?: number): string => key({ mediaType, id, season: s });

export const movie = (id: number, label: string, year: number, date: string, universe: Node['universe'], lane: string): Node => ({
  ref: { mediaType: 'movie', id }, label, year, date, universe, lane,
});
export const season = (
  id: number, s: number, label: string, year: number, date: string, universe: Node['universe'], lane: string,
  seasonEpisodes?: number,
): Node => ({ ref: { mediaType: 'tv', id, season: s }, label, year, date, universe, lane, seasonEpisodes });
export const show = (id: number, label: string, year: number, date: string, universe: Node['universe'], lane: string): Node => ({
  ref: { mediaType: 'tv', id }, label, year, date, universe, lane,
});

/** The level the rule gives an edge that names its sources. Undefined while none are named. */
export function ruleTier(need: Pick<Need, 'continuation' | 'guides' | 'optionalGuides' | 'mentionedGuides'>): WatchFirstTier | undefined {
  if (need.continuation) return 'must';
  const required = need.guides?.length ?? 0;
  if (required >= 2) return 'must';
  if (required === 1 || (need.optionalGuides?.length ?? 0) >= 1 || (need.mentionedGuides?.length ?? 0) >= 1) return 'nice';
  return undefined;
}

/**
 * An edge whose level comes from the rule: a direct continuation, or two fixed guides that
 * call the title required, is "Bör ses"; one guide calling it required, any guide
 * recommending it as optional, or any guide merely naming it as background, is "Bra att ha sett". An edge with no source at all is refused.
 */
export function need(
  to: string,
  reason: string,
  opts: { guides?: string[]; optional?: string[]; mentioned?: string[]; continuation?: true; note?: string; narrow?: true } = {},
): Need {
  const guides = opts.guides ?? [];
  const optionalGuides = opts.optional ?? [];
  const mentionedGuides = opts.mentioned ?? [];
  if (!opts.continuation && guides.length === 0 && optionalGuides.length === 0 && mentionedGuides.length === 0) {
    throw new Error(`Edge to ${to} names no guide and is no continuation`);
  }
  const tier = ruleTier({ continuation: opts.continuation, guides, optionalGuides, mentionedGuides }) as WatchFirstTier;
  return {
    to, tier, reason, guides,
    ...(optionalGuides.length > 0 ? { optionalGuides } : {}),
    ...(mentionedGuides.length > 0 ? { mentionedGuides } : {}),
    ...(opts.continuation ? { continuation: true } : {}),
    ...(opts.note ? { note: opts.note } : {}),
    ...(opts.narrow ? { narrow: true } : {}),
  };
}
