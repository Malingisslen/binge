import { describe, it, expect } from 'vitest';
import { WATCH_FIRST, releaseDateOf, watchFirstFor, type PrereqState, type WatchFirstPrereq } from './watchFirst';
import { OTHER_OPTIONAL_LANE, layoutSchema, groupLanes, pathOf, showsLink, TARGET_KEY, CARD_W, CARD_H } from './schemaLayout';

const keyOf = (p: { mediaType: string; id: number; season?: number }) => `${p.mediaType}:${p.id}:${p.season ?? ''}`;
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
  it('draws one card per title and numbers all of them 1..n in release order, optional ones dashed', () => {
    const entry = watchFirstFor('movie', 299534)!;
    const layout = layoutSchema(entry, unseen);
    expect(layout.cards).toHaveLength(entry.prereqs.length);
    const byNumber = [...layout.cards].sort((a, b) => a.number - b.number);
    expect(byNumber.map((c) => c.number)).toEqual(entry.prereqs.map((_, i) => i + 1));
    const dates = byNumber.map((c) => releaseDateOf(c.prereq));
    expect(dates).toEqual([...dates].sort());
    for (const c of layout.cards) expect(c.optional).toBe(c.prereq.tier === 'nice');
    expect(layout.cards.some((c) => c.optional)).toBe(true);
  });

  it('draws a line between cards of different strands for every need, ending on two real cards', () => {
    const entry = watchFirstFor('movie', 453395)!;
    const layout = layoutSchema(entry, unseen);
    const keys = new Set(layout.cards.map((c) => `${c.prereq.mediaType}:${c.prereq.id}:${c.prereq.season ?? ''}`));
    const deps = layout.links.filter((l) => l.kind === 'dep');
    expect(deps.length).toBeGreaterThan(0);
    for (const l of deps) {
      expect(keys.has(l.from)).toBe(true);
      expect(keys.has(l.to)).toBe(true);
      expect(l.d.startsWith('M')).toBe(true);
    }
  });

  it('one dependency line per need between listed titles, with the tone of its source', () => {
    const entry = watchFirstFor('movie', 453395)!;
    const expected = entry.prereqs.reduce((n, p) => n + (p.neededBy?.length ?? 0), 0);
    expect(expected).toBeGreaterThan(5);
    const seenIronMan = (p: WatchFirstPrereq): PrereqState => (p.label === 'Iron Man' ? 'seen' : 'unseen');
    const deps = layoutSchema(entry, seenIronMan).links.filter((l) => l.kind === 'dep');
    expect(deps).toHaveLength(expected);
    const ironMan = entry.prereqs.find((p) => p.label === 'Iron Man')!;
    expect(deps.filter((l) => l.from === keyOf(ironMan)).every((l) => l.tone === 'seen')).toBe(true);
    const nice = entry.prereqs.find((p) => p.tier === 'nice' && p.label !== 'Iron Man' && (p.neededBy?.length ?? 0) > 0)!;
    expect(deps.filter((l) => l.from === keyOf(nice)).every((l) => l.tone === 'nice')).toBe(true);
  });

  it('the way through a card follows every chain of titles that need each other, all the way to the target', () => {
    const entry = watchFirstFor('movie', 453395)!;
    for (const p of entry.prereqs) {
      const path = pathOf(entry, keyOf(p));
      const seen = new Set<string>();
      const todo = [keyOf(p)];
      while (todo.length > 0) {
        const q = entry.prereqs.find((r) => keyOf(r) === todo.pop());
        for (const d of q?.neededBy ?? []) if (!seen.has(d)) { seen.add(d); todo.push(d); }
      }
      for (const k of seen) expect(path.has(k)).toBe(true);
    }
    const endgame = entry.prereqs.find((p) => p.label === 'Avengers: Endgame')!;
    const wanda = entry.prereqs.find((p) => p.label === 'WandaVision')!;
    expect(endgame.neededBy).toContain(keyOf(wanda));
    expect(pathOf(entry, keyOf(endgame)).has(keyOf(wanda))).toBe(true);
  });

  it('draws lines between strands from optional titles only on the way of a picked card', () => {
    const entry = watchFirstFor('movie', 453395)!;
    const layout = layoutSchema(entry, unseen);
    const optionalDeps = layout.links.filter((l) => l.kind === 'dep' && l.tone === 'nice' && l.across);
    expect(optionalDeps.length).toBeGreaterThan(0);
    const insideStrand = layout.links.filter((l) => l.kind === 'dep' && l.tone === 'nice' && !l.across);
    expect(insideStrand.length).toBeGreaterThan(0);
    for (const l of insideStrand) expect(showsLink(l, null)).toBe(true);
    for (const l of optionalDeps) expect(showsLink(l, null)).toBe(false);
    const one = optionalDeps[0];
    expect(showsLink(one, new Set([one.from, one.to]))).toBe(true);
    expect(showsLink(one, new Set([one.from]))).toBe(false);
    const rest = layout.links.filter((l) => !(l.kind === 'dep' && l.tone === 'nice' && l.across));
    expect(rest.length).toBeGreaterThan(0);
    for (const l of rest) expect(showsLink(l, null)).toBe(true);
  });

  it('ends every line into the target at the target card', () => {
    const layout = layoutSchema(watchFirstFor('movie', 453395)!, unseen);
    const into = layout.links.filter((l) => l.to === TARGET_KEY);
    expect(into.length).toBeGreaterThan(0);
    for (const l of into) expect(l.d.endsWith(`H${layout.target.x}`)).toBe(true);
  });

  it('the way from a card holds what it needs, what needs it, and the target', () => {
    const entry = watchFirstFor('movie', 299534)!;
    const iw = entry.prereqs.find((p) => p.label === 'Avengers: Infinity War')!;
    const path = pathOf(entry, keyOf(iw));
    expect(path.has(TARGET_KEY)).toBe(true);
    expect(path.has(keyOf(iw))).toBe(true);
    for (const n of iw.neededBy ?? []) expect(path.has(n)).toBe(true);
    const needsIt = entry.prereqs.filter((p) => p.neededBy?.includes(keyOf(iw)));
    for (const p of needsIt) expect(path.has(keyOf(p))).toBe(true);
    const outside = entry.prereqs.filter((p) => !path.has(keyOf(p)));
    for (const p of outside) expect(p.neededBy?.includes(keyOf(iw))).not.toBe(true);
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

  it('runs a line into the target from every title the target needs directly, and from no other', () => {
    for (const e of [watchFirstFor('tv', 114461, 1)!, watchFirstFor('movie', 453395)!]) {
      const layout = layoutSchema(e, unseen);
      const intoTarget = layout.links.filter((l) => l.to === TARGET_KEY).map((l) => l.from).sort();
      expect(intoTarget).toEqual(e.prereqs.filter((p) => p.direct).map(keyOf).sort());
      expect(intoTarget.length).toBeGreaterThan(0);
    }
  });

  it('puts a title further right than every title it needs, and none in the same column and strand', () => {
    for (const e of WATCH_FIRST) {
      const layout = layoutSchema(e, unseen);
      const at = new Map(layout.cards.map((c) => [keyOf(c.prereq), c]));
      for (const c of layout.cards) {
        for (const d of c.prereq.neededBy ?? []) expect(at.get(d)!.x).toBeGreaterThan(c.x);
      }
      const spots = layout.cards.map((c) => `${c.x}:${c.y}`);
      expect(new Set(spots).size).toBe(spots.length);
    }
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
});
