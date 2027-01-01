'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTVSeason } from '@/hooks/useTMDB';
import { useEpisodeProgressWithSync } from '@/hooks/useEpisodeProgressWithSync';
import { useReportedEpisodeWrite } from '@/hooks/useReportedEpisodeWrite';
import { useGroup } from '@/hooks/useGroups';
import { useGroupMemberProgress } from '@/hooks/useGroupMemberProgress';
import { computeMaskBoundary, isEpisodeMasked } from '@/lib/groupProgress';
import EpisodeRow from '@/components/tv/EpisodeRow';
import { PageHeader } from '@/components/layout/PageHeader';
import { LoadingView } from '@/components/ui/LoadingView';
import { NotFound } from '@/components/ui/NotFound';
import { countAiredEpisodes } from '@/lib/episodeLabel';
import { todayIso } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { cardClass } from '@/components/ui/Card';

export default function SeasonPageClient({ id, num }: { id: string; num: string }) {
  const seriesId = parseInt(id, 10);
  const seasonNum = parseInt(num, 10);
  const searchParams = useSearchParams();
  const fromGroup = searchParams?.get('fromGroup') ?? null;
  const { data: season, isLoading } = useTVSeason(seriesId, seasonNum);
  const progress = useEpisodeProgressWithSync(seriesId);
  const { isWatched, progressLoading } = progress;
  const markEpisodeWatched = useReportedEpisodeWrite(progress.markEpisodeWatched);
  const markSeasonWatched = useReportedEpisodeWrite(progress.markSeasonWatched);
  // Spoiler-skydd (Fas 2b): hämta gruppens member-progress om vi kommer från
  // grupp-watchlist (`?fromGroup=`). Hooken kostar ingenting när fromGroup
  // är null — useGroup/useGroupMemberProgress no-op:ar då.
  const { members } = useGroup(fromGroup);
  const progressMap = useGroupMemberProgress(fromGroup ?? '');
  const maskBoundary = fromGroup
    ? computeMaskBoundary(progressMap, seriesId, members.map(m => m.uid))
    : null;

  if (isLoading) return <LoadingView variant="detail" label="Laddar säsong…" />;
  if (!season) return <NotFound crumb="Säsong" title="Säsongen hittades inte." />;

  const episodes = season.episodes ?? [];
  const watchedCount = episodes.filter(ep => isWatched(seasonNum, ep.episode_number)).length;
  // T3: visa inte "Markera alla sedda" för säsonger där inget avsnitt sänts än.
  const airedCount = countAiredEpisodes(episodes, todayIso());

  return (
    <div>
      <PageHeader
        crumb={<Link href={`/tv/${seriesId}/`} className="text-acc-deep no-underline">← Tillbaka till serien</Link>}
        title={season.name}
        standfirst={`${progressLoading ? '—' : watchedCount}/${episodes.length} avsnitt sedda`}
        actions={!progressLoading && watchedCount < episodes.length && airedCount > 0 ? (
          <Button type="button" onClick={() => markSeasonWatched(seasonNum, episodes.length)} variant="acc" size="sm">Markera alla sedda</Button>
        ) : undefined}
      />

      <div className={cardClass('px-3 py-1 mt-3')}>
        <div className="flex items-center gap-2 py-2 border-b border-rule-2">
          <div className="flex-1 h-[3px] bg-rule rounded-full overflow-hidden">
            <div
              className="h-full bg-ink rounded-full transition-all"
              style={{ width: progressLoading ? '0%' : `${episodes.length > 0 ? (watchedCount / episodes.length) * 100 : 0}%` }}
            />
          </div>
          <span className="text-xxs text-ink-3">{progressLoading ? '—' : watchedCount}/{episodes.length}</span>
        </div>

        {episodes.map(ep => (
          <EpisodeRow
            key={ep.id}
            episode={ep}
            seasonNumber={seasonNum}
            tmdbId={seriesId}
            watched={!progressLoading && isWatched(seasonNum, ep.episode_number)}
            spoilerMasked={isEpisodeMasked(maskBoundary, seasonNum, ep.episode_number)}
            onToggle={w => markEpisodeWatched(seasonNum, ep.episode_number, w)}
          />
        ))}
      </div>
    </div>
  );
}
