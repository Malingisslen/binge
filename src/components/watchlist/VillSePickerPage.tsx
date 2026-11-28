'use client';

import { subscriptionProviderIds } from '@/lib/watchlist/subscriptionProviders';
import { orderVillSePicks } from '@/lib/watchlist/villSeOrder';
import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { badgeClass } from '@/components/ui/Badge';
import { Film, Tv } from 'lucide-react';
import { posterUrl, titleHref } from '@/lib/tmdb/client';
import { PageHeader } from '@/components/layout/PageHeader';
import { LoadingView } from '@/components/ui/LoadingView';
import { EmptyState } from '@/components/ui/EmptyState';
import JustWatchCredit from '@/components/ui/JustWatchCredit';
import { PosterProviderDots } from '@/components/watchlist/WatchlistProviderDisplay';
import { LibrarySubnav } from '@/components/WatchlistPage';
import { useWatchlist } from '@/hooks/useWatchlist';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/contexts/ToastContext';
import { toneForId } from '@/lib/duotone';
import { MOODS, filterByMood } from '@/lib/moodLens';
import { RUNTIME_BUDGETS, runtimeBudgetLabel, applyRuntimeBudget } from '@/lib/runtimeLens';
import { watchFirstFor, pickWatchFirstSeason, unseenMustCount } from '@/lib/franchise/watchFirst';
import type { WatchlistItem } from '@/types';

type MediaFilter = 'all' | 'tv' | 'movie';

// Väljaren — "vad ska du se ikväll?". Visar filmer i 'vill_se' + följda
// serier utan progress (läget ej påbörjad). Jobbet är att VÄLJA, inte
// förvalta: ingen statushantering, inga bulk-actions — varje kort är en
// länk till titelsidan där man börjar titta. Förvaltning bor i /my/series
// (serier) och /my/films (filmer). Att samma serie även syns under
// Följer → Ej påbörjade är avsiktligt: olika vyer, olika jobb.
export default function VillSePickerPage() {
  const { items, loading, updateStatus, getItem } = useWatchlist();
  const { user } = useAuth();
  const { show: toast } = useToast();
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [mood, setMood] = useState<string | null>(null);
  const [runtimeMax, setRuntimeMax] = useState<number | null>(null);

  // "Redan sett" — film-only genväg ur väljaren. 'sedd' är filmens terminala
  // läge; TV har inget 'sedd'-slutläge så åtgärden visas bara på filmkort
  // (jfr BIN-43). Kortet försvinner ur listan så fort statusen flippar bort
  // från 'vill_se', vilket är feedbacken; toasten bekräftar i klartext.
  const markSeen = useCallback(
    async (item: WatchlistItem) => {
      // BIN-942: the toast is gated on the write actually landing. `updateStatus` swallows
      // one specific refusal — the create-floor saying no because the title was deleted
      // mid-flight — and RESOLVES, so an ungated toast would confirm "Markerad som sedd" for
      // a write Firestore refused. That is the false confirmation BIN-895 closed for the add
      // path, and two reviewers found it reopened here. On a refusal the card still leaves the
      // list (the title is gone entirely), so the disappearance is the whole feedback and
      // saying nothing is the honest option — there is no action left to offer.
      if (await updateStatus(item.mediaType, item.tmdbId, 'sedd') !== 'written') return;
      toast(`Markerad som sedd: ${item.title}`);
    },
    [updateStatus, toast]
  );

  const myProviders = useMemo(
    () => new Set(user?.myProviders ?? []),
    [user?.myProviders]
  );

  const picks = useMemo(() => {
    const base = items.filter(i =>
      i.mediaType === 'movie'
        ? i.status === 'vill_se'
        : i.status === 'mina' && !i.dropped && i.lastWatchedSeason == null
    );
    const byMedia = mediaFilter === 'all' ? base : base.filter(i => i.mediaType === mediaFilter);
    const byMood = filterByMood(byMedia, mood);
    // BIN-167: tidsbudgeten gömmer inte titlar med okänd längd — de behålls
    // nedtonade (unknownRuntime) och sjunker till botten.
    const lensed = applyRuntimeBudget(byMood, runtimeMax);
    // Valögonblickets sortering bor i orderVillSePicks — se den för varför
    // "kan ses direkt" måste läsa abonnemangsdelmängden och inte den breda listan.
    return orderVillSePicks(lensed, myProviders);
  }, [items, mediaFilter, mood, runtimeMax, myProviders]);

  const header = (
    <PageHeader
      crumb="Mitt Binge · vill se"
      title="Vill se"
      standfirst="Vad ska du se ikväll? Filmer du vill se och serier du följer men inte börjat."
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <LibrarySubnav status="vill_se" />
        <LoadingView variant="grid" label="Laddar Mitt Binge…" />
      </>
    );
  }

  return (
    <>
      {header}
      <LibrarySubnav status="vill_se" />

      <div style={{ display: 'flex', gap: 6, marginTop: 22 }}>
        {(['all', 'tv', 'movie'] as const).map(f => (
          <button
            key={f}
            type="button"
            onClick={() => setMediaFilter(f)}
            className={`chip${mediaFilter === f ? ' is-on' : ''}`}
            aria-pressed={mediaFilter === f}
          >
            {f === 'all' ? 'Alla' : f === 'tv' ? 'Serier' : 'Film'}
          </button>
        ))}
      </div>

      {/* BIN-93 — humör-lins: filtrera nattens val på känsla (genre-baserat). */}
      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
        {MOODS.map(m => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMood(cur => (cur === m.id ? null : m.id))}
            className={`chip${mood === m.id ? ' is-on' : ''}`}
            aria-pressed={mood === m.id}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* BIN-93 — tidsbudget-lins: "vad hinner jag?". BIN-167: titlar med okänd
          längd göms inte — de visas nedtonade och sist (kan inte svara på
          frågan, men ska inte tappas bort på saknad metadata). */}
      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
        {RUNTIME_BUDGETS.map(max => (
          <button
            key={max}
            type="button"
            onClick={() => setRuntimeMax(cur => (cur === max ? null : max))}
            className={`chip${runtimeMax === max ? ' is-on' : ''}`}
            aria-pressed={runtimeMax === max}
          >
            {runtimeBudgetLabel(max)}
          </button>
        ))}
      </div>

      {picks.length === 0 ? (
        <div style={{ marginTop: 18 }}>
          {mediaFilter !== 'all' || mood !== null || runtimeMax !== null ? (
            <EmptyState
              title="Inga titlar matchar."
              body="Inget i din lista passar de valda filtren just nu."
              action={
                <button
                  type="button"
                  onClick={() => { setMediaFilter('all'); setMood(null); setRuntimeMax(null); }}
                  className="chip"
                >
                  Rensa filter
                </button>
              }
            />
          ) : (
            <EmptyState
              title="Inget att välja på."
              body="Här samlas filmer du vill se och serier du följer men inte börjat. Hitta något via Rekommendationer."
              action={
                <Link href="/recommendations/" className="chip no-underline">
                  Till rekommendationer
                </Link>
              }
            />
          )}
        </div>
      ) : (
        <>
          <div
            className="grid grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2.5 md:gap-2"
            style={{ marginTop: 18 }}
          >
            {picks.map(({ item, unknownRuntime }) => {
              const poster = posterUrl(item.posterPath, 'w342');
              const href = titleHref(item.mediaType, item.tmdbId);
              const Icon = item.mediaType === 'tv' ? Tv : Film;
              return (
                <div
                  key={`${item.mediaType}-${item.tmdbId}`}
                  style={unknownRuntime ? { opacity: 0.5 } : undefined}
                  title={unknownRuntime ? 'Okänd längd — kan vara längre än din tidsbudget' : undefined}
                >
                  <Link href={href} className="no-underline text-ink">
                    <div className={`poster duo-${toneForId(item.tmdbId)} mb-1`}>
                      {poster ? (
                        <img src={poster} alt={item.title} loading="lazy" decoding="async" width={342} height={513} />
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center px-2 gap-1">
                          <Icon size={20} className="text-ink-3 opacity-40" />
                          <span className="text-xxs text-ink-3 text-center line-clamp-3 leading-tight">{item.title}</span>
                        </div>
                      )}
                      {/* BIN-814: the SUBSCRIPTION subset, so a filled dot and the
                          ranking below say the same thing. Passing the broad array
                          here would render a rent-only title's Viaplay dot filled
                          ("tjänst du har") while the sort pushed it last, and the
                          caption promises those two agree. */}
                      <PosterProviderDots providers={subscriptionProviderIds(item)} myProviders={user?.myProviders ?? []} />
                    </div>
                    <div className="text-xs font-semibold overflow-hidden text-ellipsis whitespace-nowrap">
                      {item.title}
                    </div>
                    <div className="text-xxs text-ink-3">
                      {item.mediaType === 'tv' ? 'Serie' : 'Film'}{item.releaseYear ? ` · ${item.releaseYear}` : ''}{unknownRuntime ? ' · okänd längd' : ''}
                    </div>
                  </Link>
                  {(() => {
                    // Curated "Se först": a title with a list gets a badge that opens its order.
                    // Titles without a list get none, since "redo att se" would be a claim nobody checked.
                    const entry = watchFirstFor(
                      item.mediaType, item.tmdbId,
                      item.mediaType === 'tv' ? pickWatchFirstSeason(item.tmdbId, item.lastWatchedSeason, item.lastWatchedEpisode) : undefined,
                    );
                    if (!entry) return null;
                    const n = unseenMustCount(entry, getItem);
                    return (
                      <Link
                        href={`${href}#se-forst`}
                        aria-label={n > 0 ? `${item.title}: ${n} bör ses först` : `${item.title}: redo att se`}
                        className={badgeClass(n > 0 ? 'acc' : 'success', 'mt-1.5')}
                      >
                        {n > 0 ? `${n} bör ses först` : 'Redo att se'}
                      </Link>
                    );
                  })()}
                  {item.mediaType === 'movie' && (
                    <button
                      type="button"
                      onClick={() => void markSeen(item)}
                      className="chip justify-center w-full mt-1.5"
                    >
                      Redan sett
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {runtimeMax !== null && picks.some(p => p.unknownRuntime) && (
            <p className="mt-2 text-xxs text-ink-3">
              Nedtonade titlar har okänd längd — längden fylls i när du öppnar en titelsida.
            </p>
          )}
          <p className="mt-2 text-xxs text-ink-3">
            Prickar på postern = tjänst där titeln ingår i abonnemanget (färg per tjänst, tryck eller hovra för namn). Fylld prick = tjänst du har. Titlar du kan se direkt visas först. Hyr- och köpalternativ visas på titelsidan.
          </p>
          <div style={{ marginTop: 16 }}>
            <JustWatchCredit />
          </div>
        </>
      )}
    </>
  );
}
