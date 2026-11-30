import { describe, it, expect } from 'vitest';
import { WATCH_FIRST, releaseDateOf, watchFirstFor, type PrereqState, type WatchFirstPrereq } from './watchFirst';
import { OTHER_OPTIONAL_LANE, layoutSchema, groupLanes, MAX_PER_ROW, CARD_W, CARD_H } from './schemaLayout';

const unseen = (): PrereqState => 'unseen';

describe('groupLanes', () => {
  it('puts strands with a "Bör ses" title first and optional-only strands last', () => {
    const lanes = groupLanes(watchFirstFor('tv', 114461, 1)!);
    expect(lanes.map((l) => l.name)).toEqual(['Ahsokas historia', 'The Mandalorian']);
    // Tales of the Jedi is optional but shares the strand with two required titles.
    expect(lanes[0].cards.map((c) => c.label)).toEqual(['Star Wars: The Clone Wars', 'Star Wars Rebels', 'Star Wars: Tales of the Jedi']);
    const marvel = groupLanes(watchFirstFor('movie', 453395)!);
    expect(marvel[0].name).toBe('Doctor Strange');
    expect(marvel[marvel.length - 1].cards.every((c) => c.tier === 'nice')).toBe(true);
  });

  it('keeps every title exactly once', () => {
    const entry = watchFirstFor('movie', 299534)!;
    expect(groupLanes(entry).flatMap((l) => l.cards)).toHaveLength(entry.prereqs.length);
  });
});

describe('strand order', () => {
  it('reads every strand in release order, optional and required titles mixed', () => {
    let mixed = 0;
    for (const e of WATCH_FIRST) {
      for (const lane of groupLanes(e)) {
        const dates = lane.cards.map((c) => releaseDateOf(c));
        expect([...dates].sort()).toEqual(dates);
        if (new Set(lane.cards.map((c) => c.tier)).size > 1) mixed++;
      }
    }
    // Without a strand that mixes both levels the check above proves nothing.
    expect(mixed).toBeGreaterThan(0);
  });
});

describe('groupLanes folding', () => {
  it('collects lone optional titles into one strand and never leaves two of them alone', () => {
    let folded = 0;
    for (const e of WATCH_FIRST) {
      const lanes = groupLanes(e);
      const loneOptional = lanes.filter((l) => l.name !== OTHER_OPTIONAL_LANE && l.cards.length === 1 && l.cards[0].tier === 'nice');
      expect(loneOptional.length).toBeLessThan(2);
      const shared = lanes.find((l) => l.name === OTHER_OPTIONAL_LANE);
      if (shared) {
        folded++;
        expect(shared.cards.every((c) => c.tier === 'nice')).toBe(true);
      }
      expect(lanes).toHaveLength(new Set(lanes.map((l) => l.name)).size);
      expect(lanes.flatMap((l) => l.cards)).toHaveLength(e.prereqs.length);
    }
    expect(folded).toBeGreaterThan(0);
  });
});

describe('layoutSchema', () => {
  it('draws one card per title and numbers only the required ones, in list order', () => {
    const entry = watchFirstFor('movie', 299534)!;
    const layout = layoutSchema(entry, unseen);
    expect(layout.cards).toHaveLength(entry.prereqs.length);
    const musts = entry.prereqs.filter((p) => p.tier === 'must');
    for (const c of layout.cards) {
      expect(c.number).toBe(c.prereq.tier === 'must' ? entry.prereqs.indexOf(c.prereq) + 1 : undefined);
    }
    expect(layout.cards.filter((c) => c.number != null)).toHaveLength(musts.length);
  });

  it('never puts two cards on top of each other or past the width', () => {
    for (const e of [watchFirstFor('movie', 299534)!, watchFirstFor('movie', 453395)!, watchFirstFor('tv', 114461, 1)!]) {
      const layout = layoutSchema(e, unseen);
      const boxes = layout.cards.map((c) => ({ x: c.x, y: c.y }));
      for (let i = 0; i < boxes.length; i++) {
        expect(boxes[i].x + CARD_W).toBeLessThanOrEqual(layout.target.x);
        expect(boxes[i].y).toBeGreaterThanOrEqual(0);
        expect(boxes[i].y + CARD_H).toBeLessThanOrEqual(layout.height);
        for (let j = i + 1; j < boxes.length; j++) {
          const apart = boxes[i].x !== boxes[j].x || boxes[i].y !== boxes[j].y;
          expect(apart).toBe(true);
        }
      }
    }
  });

  it('wraps a long strand instead of growing wider than the row limit', () => {
    const layout = layoutSchema(watchFirstFor('movie', 299534)!, unseen);
    const perRow = new Map<number, number>();
    for (const c of layout.cards) perRow.set(c.y, (perRow.get(c.y) ?? 0) + 1);
    expect(Math.max(...perRow.values())).toBeLessThanOrEqual(MAX_PER_ROW);
  });

  it('runs every strand into the target: one line per strand end, plus links between neighbours', () => {
    const entry = watchFirstFor('tv', 114461, 1)!;
    const layout = layoutSchema(entry, unseen);
    expect(layout.links).toHaveLength(5);
    expect(layout.links.filter((l) => l.d.endsWith(`H${layout.target.x}`))).toHaveLength(2);
  });

  it('marks a link seen when the title it leaves is done, and optional when it enters an optional title', () => {
    const entry = watchFirstFor('tv', 114461, 1)!;
    const seenFirst = (p: WatchFirstPrereq): PrereqState => (p.label === 'Star Wars: The Clone Wars' ? 'seen' : 'unseen');
    const tones = layoutSchema(entry, seenFirst).links.map((l) => l.tone);
    expect(tones).toContain('seen');
    expect(tones).toContain('nice');
  });

  it('a narrow title counts as done once started, so its line is drawn as seen', () => {
    const entry = watchFirstFor('tv', 114461, 1)!;
    const started = (p: WatchFirstPrereq): PrereqState => (p.label.startsWith('The Mandalorian') ? 'started' : 'unseen');
    const layout = layoutSchema(entry, started);
    expect(layout.cards.find((c) => c.prereq.label.startsWith('The Mandalorian'))!.done).toBe(true);
  });

  it('with an odd number of rows the middle row runs straight into the target', () => {
    let checked = 0;
    for (const e of WATCH_FIRST) {
      const layout = layoutSchema(e, unseen);
      if (new Set(layout.cards.map((c) => c.y)).size % 2 === 0) continue;
      const intoTarget = layout.links.filter((l) => l.d.endsWith(`H${layout.target.x}`));
      expect(intoTarget.filter((l) => !/[aV]/.test(l.d))).toHaveLength(1);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
