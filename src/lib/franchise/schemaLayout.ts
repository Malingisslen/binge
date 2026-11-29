// Pure geometry for the "Se först" schema: strands (lanes) become rows of cards in release
// order, every row runs into one shared line, and that line ends at the title being read
// about. Kept free of React and Firebase so it can be tested on its own (code-style.md).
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
/** A longer strand wraps onto another row, so a schema never grows wider than this many cards. */
export const MAX_PER_ROW = 4;

export type LinkTone = 'must' | 'nice' | 'seen';

export interface SchemaCard {
  prereq: WatchFirstPrereq;
  x: number;
  y: number;
  /** Place in the reading order, for "Bör ses" only. */
  number?: number;
  done: boolean;
}

export interface SchemaLayout {
  width: number;
  height: number;
  cards: SchemaCard[];
  target: { x: number; y: number };
  labels: { x: number; y: number; text: string }[];
  links: { d: string; tone: LinkTone }[];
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

export function layoutSchema(entry: WatchFirstEntry, stateOf: (p: WatchFirstPrereq) => PrereqState): SchemaLayout {
  const lanes = groupLanes(entry);
  const numberOf = new Map<WatchFirstPrereq, number>();
  entry.prereqs.forEach((p, i) => { if (p.tier === 'must') numberOf.set(p, i + 1); });
  const doneOf = (p: WatchFirstPrereq) => isDone(p, stateOf(p));
  const toneBetween = (from: WatchFirstPrereq, to: WatchFirstPrereq): LinkTone =>
    doneOf(from) ? 'seen' : to.tier === 'nice' ? 'nice' : 'must';

  // Each lane becomes one or more rows of at most MAX_PER_ROW cards.
  const rows: { lane: string; first: boolean; cards: WatchFirstPrereq[]; last: boolean }[] = [];
  for (const lane of lanes) {
    for (let i = 0; i < lane.cards.length; i += MAX_PER_ROW) {
      rows.push({
        lane: lane.name, first: i === 0, cards: lane.cards.slice(i, i + MAX_PER_ROW),
        last: i + MAX_PER_ROW >= lane.cards.length,
      });
    }
  }

  const rowPitch = LABEL_H + CARD_H + ROW_GAP;
  const rowsArea = rows.length * rowPitch - ROW_GAP;
  const contentH = Math.max(rowsArea, TARGET_H + LABEL_H);
  const rowsTop = (contentH - rowsArea) / 2;
  const widest = Math.max(1, ...rows.map((r) => r.cards.length));
  const rowsRight = widest * (CARD_W + COL_GAP) - COL_GAP;
  const busX = rowsRight + BUS_GAP;
  const targetX = busX + TARGET_GAP;
  // Aim the target's middle at the middle of the cards, so an odd number of rows runs straight in.
  const middle = rowsTop + ((rows.length - 1) / 2) * rowPitch + LABEL_H + CARD_H / 2;
  const targetCenterY = Math.max(TARGET_H / 2, Math.min(contentH - TARGET_H / 2, middle));

  const cards: SchemaCard[] = [];
  const labels: SchemaLayout['labels'] = [];
  const links: SchemaLayout['links'] = [];
  rows.forEach((row, ri) => {
    const top = rowsTop + ri * rowPitch;
    const y = top + LABEL_H;
    labels.push({ x: 0, y: top, text: row.first ? row.lane : `${row.lane} (forts.)` });
    row.cards.forEach((p, ci) => {
      const x = ci * (CARD_W + COL_GAP);
      cards.push({ prereq: p, x, y, number: numberOf.get(p), done: doneOf(p) });
      const prev = row.cards[ci - 1];
      if (prev) links.push({ d: `M${x - COL_GAP} ${y + CARD_H / 2}H${x}`, tone: toneBetween(prev, p) });
    });
    if (row.last) {
      const lastCard = row.cards[row.cards.length - 1];
      const x1 = (row.cards.length - 1) * (CARD_W + COL_GAP) + CARD_W;
      links.push({ d: intoBus(x1, y + CARD_H / 2, busX, targetX, targetCenterY), tone: doneOf(lastCard) ? 'seen' : lastCard.tier === 'nice' ? 'nice' : 'must' });
    }
  });

  return {
    width: targetX + TARGET_W,
    height: contentH,
    cards,
    target: { x: targetX, y: targetCenterY - TARGET_H / 2 },
    labels,
    // Optional lines go first so a required line is drawn on top where they share the vertical stretch.
    links: [...links.filter((l) => l.tone === 'nice'), ...links.filter((l) => l.tone !== 'nice')],
  };
}
