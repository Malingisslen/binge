// Pure geometry for the "Se först" schema: strands (lanes) become rows, each card sits one
// column right of what it needs, and the titles the target needs directly run into it. Kept free of React and Firebase so it can be tested on its own (code-style.md).
import { key } from './watchFirst.model';
import { isDone, releaseDateOf, type PrereqState, type WatchFirstEntry, type WatchFirstPrereq } from './watchFirst';

export const CARD_W = 190;
export const CARD_H = 112;
export const TARGET_W = 200;
export const TARGET_H = 120;
const COL_GAP = 70;
const ROW_GAP = 44;
/** Room above a row for its strand name. */
const LABEL_H = 22;
const BUS_GAP = 50;
const TARGET_GAP = 36;
const CORNER = 12;

export type LinkTone = 'must' | 'nice' | 'seen';

export interface SchemaCard {
  prereq: WatchFirstPrereq;
  x: number;
  y: number;
  /** Place in the one reading order of every listed title, release order. Optional ones are numbered too. */
  number: number;
  /** Optional ("Bra att ha sett"): drawn with a dashed ring, left out of the progress count. */
  optional: boolean;
  done: boolean;
}

export interface SchemaLayout {
  width: number;
  height: number;
  cards: SchemaCard[];
  target: { x: number; y: number };
  labels: { x: number; y: number; text: string }[];
  /** `chain` joins neighbours in a strand and runs into the target; `dep` is "this title needs that one". */
  links: { d: string; tone: LinkTone; kind: 'chain' | 'dep'; from: string; to: string; /** The line joins two strands, not two titles of one strand. */ across?: boolean }[];
}

/**
 * Lines between strands that start at an optional title are drawn only on the way of a
 * picked card: with many optional titles they would otherwise cross into a tangle. Lines
 * inside one strand are the strand's own flow and always show.
 */
export function showsLink(link: SchemaLayout['links'][number], path: Set<string> | null): boolean {
  if (link.kind !== 'dep' || link.tone !== 'nice' || !link.across) return true;
  return path != null && path.has(link.from) && path.has(link.to);
}

/** One reading order for every listed title, required and optional alike, by release date. */
export function readingNumbers(entry: WatchFirstEntry): Map<string, number> {
  const ordered = [...entry.prereqs].sort(
    (a, b) => releaseDateOf(a).localeCompare(releaseDateOf(b)) || entry.prereqs.indexOf(a) - entry.prereqs.indexOf(b),
  );
  return new Map(ordered.map((p, i) => [key(p), i + 1]));
}

export const TARGET_KEY = 'target';

/** Keys of everything on the way from a card to the target: what it needs, and what is needed through it. */
export function pathOf(entry: WatchFirstEntry, cardKey: string): Set<string> {
  const byKey = new Map(entry.prereqs.map((p) => [key(p), p]));
  const out = new Set<string>([cardKey, TARGET_KEY]);
  const needs = new Map<string, string[]>();
  for (const p of entry.prereqs) for (const d of p.neededBy ?? []) needs.set(d, [...(needs.get(d) ?? []), key(p)]);
  const down = [cardKey];
  while (down.length > 0) {
    for (const k of needs.get(down.pop() as string) ?? []) if (!out.has(k)) { out.add(k); down.push(k); }
  }
  const up = [cardKey];
  while (up.length > 0) {
    for (const k of byKey.get(up.pop() as string)?.neededBy ?? []) if (!out.has(k)) { out.add(k); up.push(k); }
  }
  return out;
}

interface Lane {
  name: string;
  cards: WatchFirstPrereq[];
}

/** Name of the shared strand that collects optional titles which would each fill a row alone. */
export const OTHER_OPTIONAL_LANE = 'Fler valfria titlar';

/**
 * Strands in the order they are first needed; strands with only optional titles come last.
 * An optional strand of one title is folded into one shared strand, since a long chain
 * otherwise gives every lone film a row of its own.
 */
export function groupLanes(entry: WatchFirstEntry): Lane[] {
  const lanes = new Map<string, Lane>();
  for (const p of entry.prereqs) {
    const lane = lanes.get(p.lane) ?? { name: p.lane, cards: [] };
    lane.cards.push(p);
    lanes.set(p.lane, lane);
  }
  const hasMust = (l: Lane) => l.cards.some((c) => c.tier === 'must');
  const lone = [...lanes.values()].filter((l) => !hasMust(l) && l.cards.length === 1);
  // Folding one lone title into a shared strand of one is no gain.
  if (lone.length >= 2) {
    for (const l of lone) lanes.delete(l.name);
    const merged = lone.flatMap((l) => l.cards).sort((x, y) => entry.prereqs.indexOf(x) - entry.prereqs.indexOf(y));
    lanes.set(OTHER_OPTIONAL_LANE, { name: OTHER_OPTIONAL_LANE, cards: merged });
  }
  // A strand reads left to right as a chain, so it follows release order even where its
  // required and optional titles are mixed.
  for (const l of lanes.values()) l.cards.sort((x, y) => releaseDateOf(x).localeCompare(releaseDateOf(y)));
  const first = (l: Lane) => Math.min(...l.cards.map((c) => entry.prereqs.indexOf(c)));
  // prereqs is already "Bör ses" then "Bra att ha sett", each in release order.
  const order = (l: Lane) => (hasMust(l) ? 0 : 1) * 1000 + first(l);
  return [...lanes.values()].sort((x, y) => order(x) - order(y));
}

/** A line from (x1,y1) right to the shared line at busX, then to the target at (x2,y2). */
function intoBus(x1: number, y1: number, busX: number, x2: number, y2: number): string {
  const dy = y2 - y1;
  if (dy === 0) return `M${x1} ${y1}H${x2}`;
  const sign = dy > 0 ? 1 : -1;
  if (Math.abs(dy) < CORNER * 2) return `M${x1} ${y1}H${busX}V${y2}H${x2}`;
  const r = CORNER;
  const sweep1 = sign > 0 ? 1 : 0;
  return (
    `M${x1} ${y1}H${busX - r}a${r} ${r} 0 0 ${sweep1} ${r} ${sign * r}` +
    `V${y2 - sign * r}a${r} ${r} 0 0 ${1 - sweep1} ${r} ${sign * r}H${x2}`
  );
}

/**
 * The column of every title: one further right than everything it needs, and never in the
 * same column as another title of its strand. Titles are placed in reading order, so what a
 * title needs is always placed before it unless the data makes two titles need each other.
 */
function columnsOf(entry: WatchFirstEntry, numbers: Map<string, number>, lanes: Lane[]): Map<string, number> {
  const rowOf = new Map(lanes.flatMap((l) => l.cards.map((c) => [key(c), l.name] as const)));
  const needsOf = new Map<string, string[]>();
  for (const p of entry.prereqs) for (const d of p.neededBy ?? []) needsOf.set(d, [...(needsOf.get(d) ?? []), key(p)]);
  const col = new Map<string, number>();
  const laneNext = new Map<string, number>();
  const placed = new Set<string>();
  const queue = [...entry.prereqs].sort((a, b) => (numbers.get(key(a)) as number) - (numbers.get(key(b)) as number));
  while (queue.length > 0) {
    // The first title in reading order whose needs are all placed; the first one if none is ready.
    const i = Math.max(0, queue.findIndex((p) => (needsOf.get(key(p)) ?? []).every((n) => placed.has(n))));
    const [p] = queue.splice(i, 1);
    const afterNeeds = Math.max(-1, ...(needsOf.get(key(p)) ?? []).map((n) => col.get(n) ?? -1)) + 1;
    const c = Math.max(afterNeeds, laneNext.get(rowOf.get(key(p)) as string) ?? 0);
    col.set(key(p), c);
    laneNext.set(rowOf.get(key(p)) as string, c + 1);
    placed.add(key(p));
  }
  return col;
}

/** A line from the right side of a card to the left side of the one that needs it. */
function depPath(s: { x: number; y: number }, d: { x: number; y: number }): string {
  const x1 = s.x + CARD_W, y1 = s.y + CARD_H / 2, y2 = d.y + CARD_H / 2;
  if (y1 === y2) return `M${x1} ${y1}H${d.x}`;
  const mid = Math.max(COL_GAP / 2, (d.x - x1) / 2);
  return `M${x1} ${y1}C${x1 + mid} ${y1} ${d.x - mid} ${y2} ${d.x} ${y2}`;
}

export function layoutSchema(entry: WatchFirstEntry, stateOf: (p: WatchFirstPrereq) => PrereqState): SchemaLayout {
  const lanes = groupLanes(entry);
  const numbers = readingNumbers(entry);
  const columns = columnsOf(entry, numbers, lanes);
  const doneOf = (p: WatchFirstPrereq) => isDone(p, stateOf(p));
  const toneOf = (p: WatchFirstPrereq): LinkTone => (doneOf(p) ? 'seen' : p.tier === 'nice' ? 'nice' : 'must');

  const rowPitch = LABEL_H + CARD_H + ROW_GAP;
  const rowsArea = lanes.length * rowPitch - ROW_GAP;
  const contentH = Math.max(rowsArea, TARGET_H + LABEL_H);
  const rowsTop = (contentH - rowsArea) / 2;
  const lastColumn = Math.max(0, ...columns.values());
  const rowsRight = (lastColumn + 1) * (CARD_W + COL_GAP) - COL_GAP;
  const busX = rowsRight + BUS_GAP;
  const targetX = busX + TARGET_GAP;
  const middle = rowsTop + ((lanes.length - 1) / 2) * rowPitch + LABEL_H + CARD_H / 2;
  const targetCenterY = Math.max(TARGET_H / 2, Math.min(contentH - TARGET_H / 2, middle));

  const cards: SchemaCard[] = [];
  const labels: SchemaLayout['labels'] = [];
  lanes.forEach((lane, ri) => {
    const top = rowsTop + ri * rowPitch;
    const y = top + LABEL_H;
    const firstCol = Math.min(...lane.cards.map((p) => columns.get(key(p)) as number));
    labels.push({ x: firstCol * (CARD_W + COL_GAP), y: top, text: lane.name });
    for (const p of lane.cards) {
      const x = (columns.get(key(p)) as number) * (CARD_W + COL_GAP);
      cards.push({ prereq: p, x, y, number: numbers.get(key(p)) as number, optional: p.tier === 'nice', done: doneOf(p) });
    }
  });

  const links: SchemaLayout['links'] = [];
  const at = new Map(cards.map((c) => [key(c.prereq), c]));
  for (const c of cards) {
    for (const dk of c.prereq.neededBy ?? []) {
      const d = at.get(dk);
      if (d) links.push({ d: depPath(c, d), tone: toneOf(c.prereq), kind: 'dep', from: key(c.prereq), to: key(d.prereq), across: c.y !== d.y });
    }
    if (c.prereq.direct) {
      links.push({
        d: intoBus(c.x + CARD_W, c.y + CARD_H / 2, busX, targetX, targetCenterY), tone: toneOf(c.prereq),
        kind: 'chain', from: key(c.prereq), to: TARGET_KEY,
      });
    }
  }

  return {
    width: targetX + TARGET_W,
    height: contentH,
    cards,
    target: { x: targetX, y: targetCenterY - TARGET_H / 2 },
    labels,
    // Optional lines go first so a required line is drawn on top where they share a stretch.
    links: [...links.filter((l) => l.tone === 'nice'), ...links.filter((l) => l.tone !== 'nice')],
  };
}
