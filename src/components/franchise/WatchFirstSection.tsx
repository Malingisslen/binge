'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Plus } from 'lucide-react';
import ClientOnly from '@/components/utils/ClientOnly';
import { Button } from '@/components/ui/Button';
import { eyebrowClass } from '@/components/ui/Eyebrow';
import { useWatchlist } from '@/hooks/useWatchlist';
import { useAuth } from '@/hooks/useAuth';
import { useSignedOutRedirect } from '@/hooks/useSignedOutRedirect';
import { useToast } from '@/contexts/ToastContext';
import { getMovieLite, getTVShowLite, titleHref } from '@/lib/tmdb/client';
import { buildWatchlistAddPayload } from '@/lib/watchlist/buildAddPayload';
import { preferOriginalTitle } from '@/lib/utils/preferOriginalTitle';
import { DELETION_IN_PROGRESS_MESSAGE, isDeletionInProgressError } from '@/lib/deletionInProgressError';
import {
  watchFirstFor, prereqState, isDone,
  type WatchFirstEntry, type WatchFirstPrereq, type PrereqState,
} from '@/lib/franchise/watchFirst';

/**
 * "Se först": what to watch before this title, in order, in two groups. "Bör ses" is
 * what the title needs; "Bra att ha sett" is optional and numbered after it, so the whole
 * list is one continuous order. Tier is told by the group heading and a text label, not by
 * colour alone. Data: src/lib/franchise/watchFirst.ts. Renders nothing for unmapped titles.
 *
 * The plain list is ClientOnly's fallback so it is in the static HTML; the library hooks
 * only run in the enriched child.
 */
export default function WatchFirstSection({
  mediaType,
  id,
  season,
}: {
  mediaType: 'movie' | 'tv';
  id: number;
  season?: number;
}) {
  const entry = watchFirstFor(mediaType, id, season);
  if (!entry) return null;
  return (
    <section id="se-forst" className="detail-section" style={{ borderTop: '1px solid var(--rule)', paddingTop: 28 }}>
      <ClientOnly fallback={<WatchFirstList entry={entry} getState={() => 'unseen'} showSeen={false} />}>
        <WatchFirstEnriched entry={entry} />
      </ClientOnly>
    </section>
  );
}

const STATE_TEXT: Record<PrereqState, string> = {
  seen: 'Sedd',
  started: 'Påbörjad',
  'in-list': 'I Vill se',
  unseen: 'Inte sedd',
};

export function WatchFirstList({
  entry,
  getState,
  showSeen,
  footer,
}: {
  entry: WatchFirstEntry;
  getState: (p: WatchFirstPrereq) => PrereqState;
  showSeen: boolean;
  footer?: React.ReactNode;
}) {
  const musts = entry.prereqs.filter((p) => p.tier === 'must');
  const nices = entry.prereqs.filter((p) => p.tier === 'nice');
  const allMustSeen = showSeen && musts.length > 0 && musts.every((p) => isDone(p, getState(p)));

  return (
    <div>
      <div className="head">
        <h2>
          Se först · {entry.universe}
          {entry.target.mediaType === 'tv' && entry.target.season != null ? ` · inför säsong ${entry.target.season}` : ''}
        </h2>
      </div>
      <p style={{ margin: '0 0 14px', color: 'var(--ink-2)', fontSize: 'var(--fs-base)' }}>
        {allMustSeen ? 'Du har sett allt som bör ses först.' : 'Se i ordning.'}
      </p>
      {musts.length > 0 && (
        <Group title="Bör ses" tone="must" items={musts} start={1} getState={getState} showSeen={showSeen} />
      )}
      {nices.length > 0 && (
        <Group title="Bra att ha sett (valfritt)" tone="nice" items={nices} start={musts.length + 1} getState={getState} showSeen={showSeen} />
      )}
      {footer}
    </div>
  );
}

function Group({
  title, tone, items, start, getState, showSeen,
}: {
  title: string;
  tone: 'must' | 'nice';
  items: WatchFirstPrereq[];
  start: number;
  getState: (p: WatchFirstPrereq) => PrereqState;
  showSeen: boolean;
}) {
  const must = tone === 'must';
  return (
    <div style={{ marginBottom: 14 }}>
      <h3 className={eyebrowClass({ size: 'xs', tone: must ? 'acc' : 'muted', className: 'm-0 mb-1.5' })}>
        {title}
      </h3>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((p, i) => {
          const state = showSeen ? getState(p) : 'unseen';
          const seen = state === 'seen';
          return (
            <li
              key={`${p.mediaType}_${p.id}_${p.season ?? ''}`}
              style={{
                display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 10px', minHeight: 44,
                borderRadius: 4, borderLeft: `4px solid ${must ? 'var(--acc-deep)' : 'var(--rule-2)'}`,
                background: must ? 'var(--acc-soft)' : 'var(--bg-2)',
              }}
            >
              <span style={{ fontWeight: 700, minWidth: 18, color: must ? 'var(--acc-deep)' : 'var(--ink-3)' }}>
                {start + i}.
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <Link href={titleHref(p.mediaType, p.id)} style={{ fontWeight: 600, color: 'var(--ink)' }}>
                  {p.label}
                </Link>
                <span style={{ color: 'var(--ink-3)', fontSize: 'var(--fs-sm)' }}>
                  {' '}· {p.mediaType === 'movie' ? 'Film' : 'Serie'} · {p.year}
                </span>
                <span style={{ display: 'block', color: 'var(--ink-2)', fontSize: 'var(--fs-sm)' }}>{p.reason}</span>
                {p.note && (
                  <span style={{ display: 'block', color: 'var(--ink-2)', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
                    {p.note}
                  </span>
                )}
                {p.via && p.via.length > 0 && (
                  <span style={{ display: 'block', color: 'var(--ink-3)', fontSize: 'var(--fs-sm)' }}>
                    Krävs för {p.via.join(', ')}
                  </span>
                )}
              </span>
              {showSeen && (
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap',
                    fontSize: 'var(--fs-sm)', fontWeight: 600, color: seen ? 'var(--season-done)' : 'var(--ink-2)',
                  }}
                >
                  {seen && <Check size={14} aria-hidden />}
                  {STATE_TEXT[state]}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function WatchFirstEnriched({ entry }: { entry: WatchFirstEntry }) {
  const { getItem, upsertTitle, libraryKnown } = useWatchlist();
  const { uid, loading: authLoading } = useAuth();
  const goToLogin = useSignedOutRedirect();
  const { show: toast } = useToast();
  const [adding, setAdding] = useState(false);
  const signedOut = !authLoading && uid == null;

  // A link from the Vill se badge lands on #se-forst before this section has its final
  // height, so the browser's own hash scroll misses. Scroll once it has mounted.
  useEffect(() => {
    if (window.location.hash === '#se-forst') document.getElementById('se-forst')?.scrollIntoView();
  }, []);

  const getState = (p: WatchFirstPrereq) => prereqState(getItem(p.mediaType, p.id), p);
  // Same show as the target (Loki S1 before Loki S2) is already on this page: no add for it.
  // One row per show: two seasons of the same series are one library document.
  const addable = entry.prereqs
    .filter(
      (p) => p.tier === 'must' && getState(p) === 'unseen' && !getItem(p.mediaType, p.id) &&
        !(p.mediaType === entry.target.mediaType && p.id === entry.target.id),
    )
    .filter((p, i, all) => all.findIndex((q) => q.mediaType === p.mediaType && q.id === p.id) === i);

  async function addAll() {
    // Same guard as CompanionSection: before the library snapshot lands getItem lies
    // about every title, and a write would demote a 'sedd' film.
    if (adding || !libraryKnown) return;
    setAdding(true);
    try {
      for (const p of addable) {
        if (getItem(p.mediaType, p.id)) continue;
        if (p.mediaType === 'movie') {
          const m = await getMovieLite(p.id);
          await upsertTitle(buildWatchlistAddPayload({
            tmdbId: p.id, mediaType: 'movie', status: 'vill_se',
            title: preferOriginalTitle(m.title, m.original_title) || m.title || p.label,
            posterPath: m.poster_path ?? null,
            releaseYear: m.release_date ? parseInt(m.release_date.slice(0, 4), 10) || null : null,
            genreIds: m.genres?.map((g) => g.id) ?? [], providers: [],
          }));
        } else {
          const t = await getTVShowLite(p.id);
          await upsertTitle(buildWatchlistAddPayload({
            tmdbId: p.id, mediaType: 'tv', status: 'mina',
            title: preferOriginalTitle(t.name, t.original_name) || t.name || p.label,
            posterPath: t.poster_path ?? null,
            releaseYear: t.first_air_date ? parseInt(t.first_air_date.slice(0, 4), 10) || null : null,
            genreIds: t.genres?.map((g) => g.id) ?? [], providers: [],
          }));
        }
      }
    } catch (err) {
      if (isDeletionInProgressError(err)) toast(DELETION_IN_PROGRESS_MESSAGE);
      else toast('Det gick inte att lägga till. Försök igen.');
    } finally {
      setAdding(false);
    }
  }

  const footer = addable.length > 0 && (
    <Button
      onClick={() => (signedOut ? goToLogin() : void addAll())}
      disabled={!signedOut && (adding || !libraryKnown)}
      variant="ghost" size="sm" className="inline-flex items-center gap-1"
    >
      <Plus size={12} />
      {addable.length === 1 ? 'Lägg till 1 osedd som bör ses' : `Lägg till ${addable.length} osedda som bör ses`}
    </Button>
  );

  return <WatchFirstList entry={entry} getState={getState} showSeen footer={footer} />;
}
