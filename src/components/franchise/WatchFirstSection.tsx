'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Plus } from 'lucide-react';
import { useQueries } from '@tanstack/react-query';
import ClientOnly from '@/components/utils/ClientOnly';
import { Button } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Segmented';
import { WatchFirstSchema } from './WatchFirstSchema';
import { readingNumbers } from '@/lib/franchise/schemaLayout';
import { key } from '@/lib/franchise/watchFirst.model';
import { TMDB_STALE } from '@/lib/tmdb/cacheTiers';
import { eyebrowClass } from '@/components/ui/Eyebrow';
import { useWatchlist } from '@/hooks/useWatchlist';
import { useAuth } from '@/hooks/useAuth';
import { useSignedOutRedirect } from '@/hooks/useSignedOutRedirect';
import { useToast } from '@/contexts/ToastContext';
import { getMovieLite, getTVShowLite, posterUrl, titleHref } from '@/lib/tmdb/client';
import { buildWatchlistAddPayload } from '@/lib/watchlist/buildAddPayload';
import { preferOriginalTitle } from '@/lib/utils/preferOriginalTitle';
import { DELETION_IN_PROGRESS_MESSAGE, isDeletionInProgressError } from '@/lib/deletionInProgressError';
import {
  watchFirstFor, prereqState, isDone,
  type WatchFirstEntry, type WatchFirstPrereq, type PrereqState,
} from '@/lib/franchise/watchFirst';

/**
 * "Se först": what to watch before this title, in order, in two groups. "Bör ses" is
 * what the title needs; "Bra att ha sett" is optional; both are numbered in one release order,
 * as in the tree. Tier is told by the group heading and a text label, not by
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

function headingOf(entry: WatchFirstEntry): string {
  return `Se först · ${entry.universe}${entry.target.mediaType === 'tv' && entry.target.season != null ? ` · inför säsong ${entry.target.season}` : ''}`;
}

export function WatchFirstList({
  entry,
  getState,
  showSeen,
  footer,
  hideHeader,
}: {
  entry: WatchFirstEntry;
  getState: (p: WatchFirstPrereq) => PrereqState;
  showSeen: boolean;
  footer?: React.ReactNode;
  /** The schema view's own header already says this. */
  hideHeader?: boolean;
}) {
  const musts = entry.prereqs.filter((p) => p.tier === 'must');
  const nices = entry.prereqs.filter((p) => p.tier === 'nice');
  const numbers = readingNumbers(entry);
  const allMustSeen = showSeen && musts.length > 0 && musts.every((p) => isDone(p, getState(p)));

  return (
    <div>
      {!hideHeader && (
        <>
          <div className="head">
            <h2>{headingOf(entry)}</h2>
          </div>
          <p style={{ margin: '0 0 14px', color: 'var(--ink-2)', fontSize: 'var(--fs-base)' }}>
            {allMustSeen ? 'Du har sett allt som bör ses först.' : 'Se i ordning.'}
          </p>
        </>
      )}
      {musts.length > 0 && (
        <Group title="Bör ses" tone="must" items={musts} numbers={numbers} getState={getState} showSeen={showSeen} />
      )}
      {nices.length > 0 && (
        <Group title="Bra att ha sett (valfritt)" tone="nice" items={nices} numbers={numbers} getState={getState} showSeen={showSeen} />
      )}
      {footer}
    </div>
  );
}

function Group({
  title, tone, items, numbers, getState, showSeen,
}: {
  title: string;
  tone: 'must' | 'nice';
  items: WatchFirstPrereq[];
  numbers: Map<string, number>;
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
        {items.map((p) => {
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
                {numbers.get(key(p))}.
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
                    {p.tier === 'must' ? 'Krävs för' : 'Bakgrund till'} {p.via.join(', ')}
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
  const [view, setView] = useState<'schema' | 'lista'>('schema');

  // Posters come from the same lite caches the calendar fills; one request per distinct title.
  const refs = [entry.target, ...entry.prereqs].filter(
    (r, i, all) => all.findIndex((q) => q.mediaType === r.mediaType && q.id === r.id) === i,
  );
  const posterQueries = useQueries({
    queries: refs.map((r) => ({
      queryKey: [r.mediaType === 'movie' ? 'movie-lite' : 'tv-lite', r.id],
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        r.mediaType === 'movie' ? getMovieLite(r.id, { signal }) : getTVShowLite(r.id, { signal }),
      staleTime: TMDB_STALE.LITE_DETAIL,
    })),
  });
  const posterPaths = new Map(refs.map((r, i) => [`${r.mediaType}_${r.id}`, posterQueries[i]?.data?.poster_path ?? null]));
  const posterOf = (r: { mediaType: 'movie' | 'tv'; id: number }) => posterUrl(posterPaths.get(`${r.mediaType}_${r.id}`) ?? null, 'w92');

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

  const addButton = addable.length > 0 && (
    <Button
      onClick={() => (signedOut ? goToLogin() : void addAll())}
      disabled={!signedOut && (adding || !libraryKnown)}
      variant="acc" size="sm" className="inline-flex items-center gap-1"
    >
      <Plus size={12} />
      {addable.length === 1 ? 'Lägg till 1 osedd i Vill se' : `Lägg till ${addable.length} osedda i Vill se`}
    </Button>
  );

  const musts = entry.prereqs.filter((p) => p.tier === 'must');
  const seenMusts = musts.filter((p) => isDone(p, getState(p))).length;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginBottom: 6 }}>
        <div>
          <h2 style={{ margin: 0 }}>{headingOf(entry)}</h2>
          <p style={{ margin: '2px 0 0', color: 'var(--ink-2)', fontSize: 'var(--fs-base)' }}>
            {seenMusts === musts.length && musts.length > 0
              ? 'Du har sett allt som bör ses först.'
              : `Det här behöver du ha sett före ${entry.targetLabel}`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Segmented<'schema' | 'lista'>
            ariaLabel="Visning" value={view} onChange={setView}
            options={[{ value: 'schema', label: 'Träd' }, { value: 'lista', label: 'Lista' }]}
          />
          {addButton}
        </div>
      </div>
      {musts.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '14px 0 12px', color: 'var(--ink-2)', fontSize: 'var(--fs-base)' }}>
          <span>
            <b style={{ color: 'var(--ink)' }}>{seenMusts} av {musts.length}</b> som bör ses är sedda
          </span>
          <span aria-hidden style={{ flex: '0 1 180px', minWidth: 60, height: 6, borderRadius: 3, background: 'var(--rule-2)', overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${(seenMusts / musts.length) * 100}%`, background: 'var(--season-done)' }} />
          </span>
        </div>
      )}
      {view === 'schema' ? (
        <>
          <Legend />
          <WatchFirstSchema entry={entry} getState={getState} posterOf={posterOf} />
        </>
      ) : (
        <WatchFirstList entry={entry} getState={getState} showSeen hideHeader />
      )}
    </div>
  );
}

function Legend() {
  const line = (style: React.CSSProperties) => <i aria-hidden style={{ display: 'inline-block', width: 22, height: 0, ...style }} />;
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 'var(--fs-sm)', color: 'var(--ink-2)', marginBottom: 12 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{line({ borderTop: '2px solid var(--acc-deep)' })}Krävs</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{line({ borderTop: '2px dotted var(--ink-3)' })}Valfritt</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{line({ borderTop: '2px solid var(--season-done)' })}Du har sett det</span>
    </div>
  );
}
