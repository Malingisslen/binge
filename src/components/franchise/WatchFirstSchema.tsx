'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { eyebrowClass } from '@/components/ui/Eyebrow';
import { titleHref } from '@/lib/tmdb/client';
import { key } from '@/lib/franchise/watchFirst.model';
import { isDone, type PrereqState, type WatchFirstEntry, type WatchFirstPrereq, type WatchFirstRef } from '@/lib/franchise/watchFirst';
import {
  layoutSchema, groupLanes, pathOf, readingNumbers, showsLink, CARD_W, CARD_H, TARGET_W, TARGET_H, type LinkTone, type SchemaCard,
} from '@/lib/franchise/schemaLayout';

/** Below this width the strands stack as blocks; a sideways diagram would not stay readable. */
const MOBILE_BREAKPOINT = 720;
/** Smaller than this the cards stop being legible, so the diagram scrolls sideways instead of shrinking. */
const MIN_SCALE = 0.62;

const STATE_TEXT: Record<PrereqState, string> = {
  seen: 'Sedd', started: 'Påbörjad', 'in-list': 'I Vill se', unseen: 'Inte sedd',
};

export type PosterOf = (ref: WatchFirstRef) => string | null | undefined;

const LINK_STYLE: Record<LinkTone, { stroke: string; opacity?: number; dash?: string }> = {
  must: { stroke: 'var(--rule)' },
  nice: { stroke: 'var(--rule)', dash: '2 5' },
  seen: { stroke: 'var(--season-done)', opacity: 0.5 },
};

/** Lines between strands are a shade darker than the quiet chain lines, so they read as "needs". */
const DEP_STROKE = 'var(--ink-3)';

interface Pick {
  selected: string | null;
  path: Set<string> | null;
  /** Returns true when the tap only picked the card, false when it should open the title. */
  pick: (k: string) => () => boolean;
}

function usePick(entry: WatchFirstEntry, selected: string | null, setSelected: (k: string | null) => void): Pick {
  return {
    selected,
    path: selected ? pathOf(entry, selected) : null,
    pick: (k) => () => {
      if (selected === k) return false;
      setSelected(k);
      return true;
    },
  };
}

type CardKind = 'must' | 'seen' | 'nice' | 'target';

function cardStyle(kind: CardKind): React.CSSProperties {
  switch (kind) {
    case 'seen':
      return { background: 'var(--surface)', border: '1px solid var(--rule)', borderLeft: '4px solid var(--season-done)' };
    case 'nice':
      return { background: 'var(--bg-2)', border: '1px dashed var(--ink-3)' };
    case 'target':
      return { background: 'var(--ink)', border: '1px solid var(--ink)', color: 'var(--bg)' };
    default:
      return { background: 'var(--acc-soft)', border: '1px solid var(--acc-deep)', borderLeft: '4px solid var(--acc-deep)' };
  }
}

function chipColor(kind: CardKind): string {
  if (kind === 'seen') return 'var(--season-done)';
  if (kind === 'nice') return 'var(--ink-3)';
  if (kind === 'target') return 'var(--bg)';
  return 'var(--acc-deep)';
}

function Poster({ src, label, height, kind }: { src: string | null | undefined; label: string; height: number; kind: CardKind }) {
  const width = Math.round(height * 0.68);
  return (
    <span
      aria-hidden
      style={{
        flex: '0 0 auto', width, height, borderRadius: 3, overflow: 'hidden', display: 'flex', alignItems: 'center',
        justifyContent: 'center', background: kind === 'target' ? 'var(--ink-2)' : 'var(--rule-2)',
        color: 'var(--ink-3)', fontWeight: 700, fontSize: 'var(--fs-sm)',
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={width} height={height} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        label.slice(0, 1)
      )}
    </span>
  );
}

function SchemaCardView({
  kind, label, year, mediaType, id, state, note, number, poster, posterHeight, style, className, clampNote, dimmed, selected, onPick,
}: {
  kind: CardKind;
  label: string;
  year: number;
  mediaType: 'movie' | 'tv';
  id: number;
  state: PrereqState | 'target';
  note?: string;
  number?: number;
  poster: string | null | undefined;
  posterHeight: number;
  style?: React.CSSProperties;
  className?: string;
  /** Fixed-height cards: a long note is cut at two lines, the full text stays in the tooltip. */
  clampNote?: boolean;
  /** Something else is picked, and this card is not on its way to the target. */
  dimmed?: boolean;
  selected?: boolean;
  /** First tap picks the card and shows its way; a second tap opens the title. */
  onPick?: () => boolean;
}) {
  const chip = state === 'target' ? 'Du är här' : kind === 'nice' && state === 'unseen' ? 'Valfritt' : STATE_TEXT[state];
  return (
    <Link
      href={titleHref(mediaType, id)}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        if (onPick && onPick()) e.preventDefault();
      }}
      aria-current={selected ? 'true' : undefined}
      style={{
        opacity: dimmed ? 0.3 : 1, outline: selected ? '2px solid var(--acc-deep)' : undefined, outlineOffset: 2,
        position: 'relative', display: 'flex', gap: 10, alignItems: 'center', padding: 8, borderRadius: 6,
        color: kind === 'target' ? 'var(--bg)' : 'var(--ink)', textDecoration: 'none', boxSizing: 'border-box',
        ...cardStyle(kind), ...style,
      }}
    >
      <Poster src={poster} label={label} height={posterHeight} kind={kind} />
      <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontWeight: 600, fontSize: 'var(--fs-base)', lineHeight: 1.2 }}>{label}</span>
        <span style={{ fontSize: 'var(--fs-sm)', color: kind === 'target' ? 'var(--bg)' : 'var(--ink-3)', opacity: kind === 'target' ? 0.7 : 1 }}>
          {mediaType === 'movie' ? 'Film' : 'Serie'} · {year}
        </span>
        <span
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--fs-xs)', fontWeight: 700, color: chipColor(kind),
          }}
        >
          {state === 'seen' && <Check size={12} aria-hidden />}
          {chip}
        </span>
        {note && (
          <span
            title={clampNote ? note : undefined}
            style={{
              fontSize: 'var(--fs-sm)', color: kind === 'target' ? 'var(--bg)' : 'var(--ink-2)',
              ...(clampNote ? { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}),
            }}
          >
            {note}
          </span>
        )}
      </span>
      {number != null && (
        <span
          aria-hidden
          style={{
            position: 'absolute', top: -10, left: -12, width: 22, height: 22, borderRadius: '50%',
            background: kind === 'nice' ? 'var(--surface)' : kind === 'seen' ? 'var(--season-done)' : 'var(--ink)',
            color: kind === 'nice' ? 'var(--ink-2)' : 'var(--bg)',
            border: kind === 'nice' ? '1.5px dashed var(--ink-3)' : undefined, boxSizing: 'border-box',
            fontWeight: 700, fontSize: 'var(--fs-xs)', lineHeight: kind === 'nice' ? '19px' : '22px', textAlign: 'center',
          }}
        >
          {number}
        </span>
      )}
    </Link>
  );
}

function kindOf(p: WatchFirstPrereq, done: boolean): CardKind {
  return done ? 'seen' : p.tier === 'nice' ? 'nice' : 'must';
}

/** The note a card carries: only what is not already said by its colour and label. */
function noteOf(p: WatchFirstPrereq): string | undefined {
  return p.note;
}

export function WatchFirstSchema({
  entry, getState, posterOf,
}: {
  entry: WatchFirstEntry;
  getState: (p: WatchFirstPrereq) => PrereqState;
  posterOf: PosterOf;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { setSelected(null); }, [entry]);
  const pickState = usePick(entry, selected, setSelected);
  const mobile = width != null && width < MOBILE_BREAKPOINT;
  return (
    <div
      ref={hostRef}
      onClick={(e) => { if (e.target === e.currentTarget) setSelected(null); }}
      style={{ background: 'var(--surface)', border: '1px solid var(--rule)', borderRadius: 8, padding: mobile ? 14 : 20, overflowX: 'auto' }}
    >
      <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', marginBottom: 10 }}>
        {selected
          ? <>Vägen till &quot;{entry.targetLabel}&quot; är markerad. <button type="button" onClick={() => setSelected(null)} style={{ textDecoration: 'underline', color: 'var(--ink-2)' }}>Visa alla</button> · tryck igen för att öppna titeln.</>
          : 'Tryck på ett kort för att se vägen dit. Streckade kort är valfria.'}
      </div>
      {width != null && (mobile
        ? <StackedSchema entry={entry} getState={getState} posterOf={posterOf} pick={pickState} numbers={readingNumbers(entry)} />
        : <WideSchema entry={entry} getState={getState} posterOf={posterOf} available={width - 40} pick={pickState} />)}
    </div>
  );
}

function WideSchema({
  entry, getState, posterOf, available, pick,
}: {
  pick: Pick;
  entry: WatchFirstEntry;
  getState: (p: WatchFirstPrereq) => PrereqState;
  posterOf: PosterOf;
  available: number;
}) {
  const layout = layoutSchema(entry, getState);
  const scale = Math.max(MIN_SCALE, Math.min(1, available / layout.width));
  return (
    <div style={{ position: 'relative', width: layout.width * scale, height: layout.height * scale }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: layout.width, height: layout.height, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        <svg width={layout.width} height={layout.height} aria-hidden style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
          {layout.links.map((l, i) => {
            if (!showsLink(l, pick.path)) return null;
            const on = pick.path?.has(l.from) && pick.path.has(l.to);
            const style = LINK_STYLE[l.tone];
            const base = l.kind === 'dep' && l.tone !== 'seen' ? DEP_STROKE : style.stroke;
            return (
              <path
                key={i} d={l.d} fill="none" strokeWidth={on ? 3 : 2} strokeLinecap="round" strokeLinejoin="round"
                stroke={on ? 'var(--acc-deep)' : base}
                strokeOpacity={pick.path && !on ? 0.15 : l.kind === 'dep' ? 0.6 : style.opacity}
                strokeDasharray={l.tone === 'nice' ? style.dash ?? '2 5' : undefined}
              />
            );
          })}
        </svg>
        {layout.labels.map((l) => (
          <div key={`${l.text}-${l.y}`} className={eyebrowClass({ size: 'xs' })} style={{ position: 'absolute', left: l.x, top: l.y }}>
            {l.text}
          </div>
        ))}
        {layout.cards.map((c: SchemaCard) => (
          <SchemaCardView
            key={`${c.prereq.mediaType}_${c.prereq.id}_${c.prereq.season ?? ''}`}
            kind={kindOf(c.prereq, c.done)} label={c.prereq.label} year={c.prereq.year}
            mediaType={c.prereq.mediaType} id={c.prereq.id} state={getState(c.prereq)} note={noteOf(c.prereq)}
            number={c.number} poster={posterOf(c.prereq)} posterHeight={56} clampNote
            dimmed={pick.path != null && !pick.path.has(key(c.prereq))} selected={pick.selected === key(c.prereq)}
            onPick={pick.pick(key(c.prereq))}
            style={{ position: 'absolute', left: c.x, top: c.y, width: CARD_W, height: CARD_H }}
          />
        ))}
        <SchemaCardView
          kind="target" label={entry.targetLabel} year={entry.targetYear} mediaType={entry.target.mediaType}
          id={entry.target.id} state="target" poster={posterOf(entry.target)} posterHeight={72}
          className="shadow-lift"
          style={{ position: 'absolute', left: layout.target.x, top: layout.target.y, width: TARGET_W, height: TARGET_H }}
        />
      </div>
    </div>
  );
}

/** Narrow screens: each strand is a block read from the top, and the last block is the title itself. */
function StackedSchema({
  entry, getState, posterOf, pick, numbers,
}: {
  pick: Pick;
  numbers: Map<string, number>;
  entry: WatchFirstEntry;
  getState: (p: WatchFirstPrereq) => PrereqState;
  posterOf: PosterOf;
}) {
  const lanes = groupLanes(entry);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {lanes.map((lane) => (
        <div key={lane.name}>
          <div className={eyebrowClass({ size: 'xs', className: 'mb-2' })}>
            {lane.name}
          </div>
          <ol style={{ listStyle: 'none', margin: 0, padding: '0 0 0 14px', display: 'flex', flexDirection: 'column', gap: 10, borderLeft: '2px solid var(--rule)' }}>
            {lane.cards.map((p) => {
              const done = isDone(p, getState(p));
              return (
                <li key={`${p.mediaType}_${p.id}_${p.season ?? ''}`} style={{ position: 'relative' }}>
                  <SchemaCardView
                    kind={kindOf(p, done)} label={p.label} year={p.year} mediaType={p.mediaType} id={p.id}
                    state={getState(p)} note={noteOf(p)} number={numbers.get(key(p))}
                    dimmed={pick.path != null && !pick.path.has(key(p))} selected={pick.selected === key(p)} onPick={pick.pick(key(p))}
                    poster={posterOf(p)} posterHeight={56} style={{ minHeight: 84 }}
                  />
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      <SchemaCardView
        kind="target" label={entry.targetLabel} year={entry.targetYear} mediaType={entry.target.mediaType}
        id={entry.target.id} state="target" poster={posterOf(entry.target)} posterHeight={72} style={{ minHeight: 84 }}
      />
    </div>
  );
}
