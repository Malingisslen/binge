import type {
  TMDBSearchResponse,
  TMDBMovie,
  TMDBTVShow,
  TMDBSeasonDetail,
  TMDBSearchResult,
  TMDBListResponse,
  TMDBProviderData,
  TMDBCollection,
  TMDBPerson,
  TMDBPersonCredits,
  TMDBPersonExternalIds,
} from '@/types';
import { createSemaphore } from './semaphore';
import { providerQueryIds } from './providers';

const BASE_URL = 'https://api.themoviedb.org/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p';

function getApiKey(): string {
  const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
  if (!key) throw new Error('NEXT_PUBLIC_TMDB_API_KEY is not set');
  return key;
}

// --- Concurrency-limiterad kö ---
// TMDB tillåter ~50 req/sek. Det drabbar oss inte från en enskild användare,
// men på dashboard/rådgivare kan vi fan-out:a 20+ parallella calls. Om något
// kör i bakgrunden eller användaren klickar snabbt vill vi inte slå i taket.
// En enkel semaphor cappar concurrency vid 8 — tillräckligt snabbt för UX,
// minskar risken för 429.

const MAX_CONCURRENT = 8;
const tmdbSemaphore = createSemaphore(MAX_CONCURRENT);

// Ett anrop som aldrig svarar höll förut sin plats i semaforen för alltid, och
// när åtta sådana hängde stod varje TMDB-sida kvar på "Laddar…". Tidsgränsen
// släpper platsen och låter sidan visa det som hann komma. Meddelandet bär
// läsbudgetens suffix (se isReadTimeoutMessage i queryClient.ts) så React Query
// inte väntar ut samma tidsgräns en gång till.
export const TMDB_REQUEST_TIMEOUT_MS = 10_000;
export const TMDB_TIMEOUT_MESSAGE = 'tmdb timeout';

type FetchOutcome<T> = { kind: 'ok'; data: T } | { kind: 'rate-limited'; retryAfter: number };

async function fetchOnce<T>(url: URL, callerSignal: AbortSignal | undefined): Promise<FetchOutcome<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TMDB_REQUEST_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  callerSignal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    if (res.status === 429) {
      return { kind: 'rate-limited', retryAfter: Number(res.headers.get('Retry-After')) || 1 };
    }
    if (!res.ok) {
      throw new Error(`TMDB API error: ${res.status} ${res.statusText}`);
    }
    return { kind: 'ok', data: (await res.json()) as T };
  } catch (err) {
    if (timedOut) throw new Error(TMDB_TIMEOUT_MESSAGE);
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', forwardAbort);
  }
}

export interface TmdbFetchOpts {
  signal?: AbortSignal;
}

async function tmdbFetch<T>(
  path: string,
  params: Record<string, string> = {},
  opts: TmdbFetchOpts = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`);
  url.searchParams.set('api_key', getApiKey());
  url.searchParams.set('language', 'sv-SE');
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  // Pre-acquire: bailar direkt om abort-signalen redan triggats.
  if (opts.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Queued waiters reject promptly on abort (BIN-291); if this throws, no slot
  // was reserved, so we deliberately skip the try/finally and never release.
  await tmdbSemaphore.acquire(opts.signal);
  try {
    // Retry bara en gång på 429 — Retry-After respekteras om satt, annars
    // 1 s backoff. Ger ingen retry-stormvirvel i tight loops.
    let attempt = 0;
    while (true) {
      const outcome = await fetchOnce<T>(url, opts.signal);
      if (outcome.kind === 'rate-limited' && attempt < 1) {
        const retryAfter = outcome.retryAfter;
        // Abort-medveten väntan: utan detta håller en navigation-bort under
        // backoffen kvar semaphore-sloten i upp till 5 s (M7). Lyssna på
        // signalen så vi släpper sloten direkt vid abort.
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, Math.min(retryAfter * 1000, 5000));
          opts.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          }, { once: true });
        });
        attempt++;
        continue;
      }
      if (outcome.kind === 'rate-limited') {
        throw new Error('TMDB API error: 429 Too Many Requests');
      }
      return outcome.data;
    }
  } finally {
    tmdbSemaphore.release();
  }
}

// Images
export function posterUrl(path: string | null, size: 'w92' | 'w154' | 'w185' | 'w342' | 'w500' | 'w780' = 'w342'): string | null {
  if (!path) return null;
  return `${IMAGE_BASE}/${size}${path}`;
}

// srcset för poster-grids: låter browsern välja w185 för små celler/DPR1
// och w342/w500 för stora/DPR2+. Använd med sizes-attribut i konsumenten.
// `max: 'w342'` (PERF-8): for grids that used to ask for a fixed w342 — the browser can
// then pick w185 on 1x screens but never goes above what the grid fetched before.
export function posterSrcSet(path: string | null, max: 'w342' | 'w500' = 'w500'): string | undefined {
  if (!path) return undefined;
  const base = `${IMAGE_BASE}/w185${path} 185w, ${IMAGE_BASE}/w342${path} 342w`;
  return max === 'w500' ? `${base}, ${IMAGE_BASE}/w500${path} 500w` : base;
}

export function stillUrl(path: string | null, size: 'w185' | 'w300' | 'w500' = 'w300'): string | null {
  if (!path) return null;
  return `${IMAGE_BASE}/${size}${path}`;
}

export function backdropUrl(path: string | null, size: 'w300' | 'w780' | 'w1280' | 'original' = 'w1280'): string | null {
  if (!path) return null;
  return `${IMAGE_BASE}/${size}${path}`;
}

export function logoUrl(path: string | null, size: 'w45' | 'w92' | 'w154' | 'w185' = 'w92'): string | null {
  if (!path) return null;
  return `${IMAGE_BASE}/${size}${path}`;
}

export function profileUrl(path: string | null, size: 'w45' | 'w185' | 'w500' = 'w185'): string | null {
  if (!path) return null;
  return `${IMAGE_BASE}/${size}${path}`;
}

// Search
export function searchMulti(query: string, page = 1, opts?: TmdbFetchOpts): Promise<TMDBSearchResponse> {
  return tmdbFetch('/search/multi', { query, region: 'SE', page: String(page) }, opts);
}

// Exakt-matchning via externt id (BIN-144): IMDb-export bär tt-id → /find ger
// exakt titel utan fuzzy-sök. Första film-/serie-träffen med media_type satt.
export function findByImdbId(imdbId: string, opts?: TmdbFetchOpts): Promise<TMDBSearchResult | null> {
  return tmdbFetch<{ movie_results?: TMDBSearchResult[]; tv_results?: TMDBSearchResult[] }>(
    `/find/${imdbId}`, { external_source: 'imdb_id' }, opts,
  ).then(r => {
    const movie = r.movie_results?.[0];
    if (movie) return { ...movie, media_type: 'movie' as const };
    const tv = r.tv_results?.[0];
    if (tv) return { ...tv, media_type: 'tv' as const };
    return null;
  });
}

// language=sv-SE filtrerar `videos` till svenska klipp, och de flesta titlar har inga.
// include_video_language tar med engelska och språklösa trailers; pickTrailer väljer.
const VIDEO_LANGUAGES = 'sv,en,null';

// Movie
export function getMovie(id: number, opts?: TmdbFetchOpts): Promise<TMDBMovie> {
  return tmdbFetch(`/movie/${id}`, {
    append_to_response: 'watch/providers,recommendations,credits,videos,release_dates',
    include_video_language: VIDEO_LANGUAGES,
  }, opts);
}

// TV
export function getTVShow(id: number, opts?: TmdbFetchOpts): Promise<TMDBTVShow> {
  return tmdbFetch(`/tv/${id}`, {
    append_to_response: 'watch/providers,recommendations,credits,videos,external_ids',
    include_video_language: VIDEO_LANGUAGES,
  }, opts);
}

/** Bara titelns namn på engelska, för en lista där den svenska titeln saknas. */
export function getEnglishTitle(
  mediaType: 'movie' | 'tv', id: number, opts?: TmdbFetchOpts,
): Promise<{ title?: string; name?: string }> {
  return tmdbFetch(`/${mediaType}/${id}`, { language: 'en-US' }, opts);
}

// Lite-varianter för fan-out-ytor (kalender, rådgivare): behåller
// watch/providers (rådgivaren matchar mot dem; kalenderns metarad visar
// provider) men skippar credits/recommendations/videos/external_ids —
// ~80 % mindre payload per titel. Egen queryKey ('tv-lite'/'movie-lite')
// så titelsidornas fulla detaljsvar inte krockar i React Query-cachen.
export function getTVShowLite(id: number, opts?: TmdbFetchOpts): Promise<TMDBTVShow> {
  return tmdbFetch(`/tv/${id}`, { append_to_response: 'watch/providers' }, opts);
}

export function getMovieLite(id: number, opts?: TmdbFetchOpts): Promise<TMDBMovie> {
  return tmdbFetch(`/movie/${id}`, {
    append_to_response: 'watch/providers,release_dates',
  }, opts);
}

// Samling/franchise (LOTR, Bond, MCU…). On-demand, en query per samling —
// ingen fan-out. Respekterar language=sv-SE via tmdbFetch.
export function getCollection(id: number, opts?: TmdbFetchOpts): Promise<TMDBCollection> {
  return tmdbFetch(`/collection/${id}`, {}, opts);
}

// Recommendations (standalone — lighter than full detail call)
export function getRecommendations(mediaType: 'movie' | 'tv', id: number, opts?: TmdbFetchOpts & { page?: number }): Promise<TMDBListResponse<TMDBSearchResult>> {
  const params: Record<string, string> = opts?.page && opts.page !== 1 ? { page: String(opts.page) } : {};
  return tmdbFetch(`/${mediaType}/${id}/recommendations`, params, opts);
}

// Similar (broader than recommendations — based on keywords + genres)
export function getSimilar(
  mediaType: 'movie' | 'tv',
  id: number,
  opts?: TmdbFetchOpts & { page?: number },
): Promise<TMDBListResponse<TMDBSearchResult>> {
  const params: Record<string, string> = opts?.page && opts.page !== 1 ? { page: String(opts.page) } : {};
  return tmdbFetch(`/${mediaType}/${id}/similar`, params, opts);
}

// Keywords for a movie title
export function getMovieKeywords(
  id: number,
  opts?: TmdbFetchOpts,
): Promise<{ id: number; keywords: { id: number; name: string }[] }> {
  return tmdbFetch(`/movie/${id}/keywords`, {}, opts);
}

// Keywords for a TV title (different response shape)
export function getTVKeywords(
  id: number,
  opts?: TmdbFetchOpts,
): Promise<{ id: number; results: { id: number; name: string }[] }> {
  return tmdbFetch(`/tv/${id}/keywords`, {}, opts);
}

/**
 * Credits (cast + crew) via the standalone /{type}/{id}/credits endpoint —
 * far lighter than a full getMovie/getTVShow detail call. Movie and TV share
 * the same response shape. Used by the recommendations cascade (fan-out surface)
 * so it doesn't pull oversized detail payloads just to read credits.
 */
export function getCredits(
  mediaType: 'movie' | 'tv',
  id: number,
  opts?: TmdbFetchOpts,
  language?: string,
): Promise<{ id: number; cast: { id: number; name: string }[]; crew: { id: number; name: string; job?: string }[] }> {
  return tmdbFetch(`/${mediaType}/${id}/credits`, language ? { language } : {}, opts);
}

/** Convenience — normalizes movie + tv keyword response into a flat array. */
export async function getKeywords(
  mediaType: 'movie' | 'tv',
  id: number,
  opts?: TmdbFetchOpts,
): Promise<{ id: number; name: string }[]> {
  if (mediaType === 'movie') {
    const r = await getMovieKeywords(id, opts);
    return r.keywords ?? [];
  }
  const r = await getTVKeywords(id, opts);
  return r.results ?? [];
}

// Person
export function getPerson(id: number, opts?: TmdbFetchOpts): Promise<TMDBPerson> {
  // append_to_response=combined_credits: samma enda request, men filmografin
  // följer med så den kan bakas in i statisk HTML vid bygget (BIN-423 WP3 SEO).
  return tmdbFetch(`/person/${id}`, { append_to_response: 'combined_credits' }, opts);
}

export function getPersonEn(id: number, opts?: TmdbFetchOpts): Promise<TMDBPerson> {
  return tmdbFetch(`/person/${id}`, { language: 'en-US' }, opts);
}

export function getPersonCredits(id: number, opts?: TmdbFetchOpts): Promise<TMDBPersonCredits> {
  return tmdbFetch(`/person/${id}/combined_credits`, {}, opts);
}

export function getPersonExternalIds(id: number, opts?: TmdbFetchOpts): Promise<TMDBPersonExternalIds> {
  return tmdbFetch(`/person/${id}/external_ids`, {}, opts);
}

export function getTVSeason(seriesId: number, seasonNumber: number, opts?: TmdbFetchOpts): Promise<TMDBSeasonDetail> {
  return tmdbFetch(`/tv/${seriesId}/season/${seasonNumber}`, {}, opts);
}

// Trending
export function getTrending(mediaType: 'all' | 'movie' | 'tv' = 'all', timeWindow: 'day' | 'week' = 'week', opts?: TmdbFetchOpts & { page?: number }): Promise<TMDBListResponse<TMDBSearchResult>> {
  const params: Record<string, string> = opts?.page && opts.page !== 1 ? { page: String(opts.page) } : {};
  return tmdbFetch(`/trending/${mediaType}/${timeWindow}`, params, opts);
}

// Popular — det som är populärt OCH går att se på en tjänst i Sverige.
// /movie/popular och /tv/popular är globala listor (region påverkar bara
// premiärdatum). Discover med watch_region=SE och abonnemang/gratis begränsar
// till titlar som finns på en tjänst i Sverige.
const SWEDISH_POPULAR: Record<string, string> = {
  sort_by: 'popularity.desc',
  with_watch_monetization_types: 'flatrate|free|ads',
  include_adult: 'false',
};

export function getPopularMovies(page = 1, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  // Without a vote floor, popularity.desc surfaces obscure catalogue titles that
  // a streaming service happens to carry (a 1985 film with a handful of votes).
  return discoverMovies({ ...SWEDISH_POPULAR, 'vote_count.gte': '200', page: String(page) }, opts);
}

export function getPopularTV(page = 1, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  return discoverTV({ ...SWEDISH_POPULAR, without_genres: '10763,10767', 'vote_count.gte': '50', page: String(page) }, opts);
}

export function getTopRatedMovies(page = 1, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  return tmdbFetch('/movie/top_rated', { page: String(page) }, opts);
}

export function getTopRatedTV(page = 1, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  return tmdbFetch('/tv/top_rated', { page: String(page) }, opts);
}

// Genres
export function getMovieGenres(opts?: TmdbFetchOpts): Promise<{ genres: { id: number; name: string }[] }> {
  return tmdbFetch('/genre/movie/list', {}, opts);
}

export function getTVGenres(opts?: TmdbFetchOpts): Promise<{ genres: { id: number; name: string }[] }> {
  return tmdbFetch('/genre/tv/list', {}, opts);
}

// Discover
function discoverQuery(params: Record<string, string>): Record<string, string> {
  const providers = params.with_watch_providers;
  return {
    region: 'SE',
    watch_region: 'SE',
    ...params,
    ...(providers ? { with_watch_providers: providerQueryIds(providers) } : {}),
  };
}

export function discoverMovies(params: Record<string, string> = {}, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  return tmdbFetch('/discover/movie', discoverQuery(params), opts);
}

export function discoverTV(params: Record<string, string> = {}, opts?: TmdbFetchOpts): Promise<TMDBListResponse<TMDBSearchResult>> {
  // region=SE filtrerar release-date-fönstret till svenska premiärdatum,
  // watch_region=SE filtrerar providers till vad som är tillgängligt i SE.
  // Båda behövs — annars får vi t.ex. globala premiärer som inte är svenska
  // OCH vi får providers från andra länder som är irrelevanta här.
  return tmdbFetch('/discover/tv', discoverQuery(params), opts);
}

// Watch providers (lightweight — no credits, recs, etc.)
export function getWatchProviders(mediaType: 'movie' | 'tv', id: number, opts?: TmdbFetchOpts): Promise<{ results: { SE?: TMDBProviderData } }> {
  return tmdbFetch(`/${mediaType}/${id}/watch/providers`, {}, opts);
}

// Helper: extract year from date string
export function extractYear(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const year = parseInt(dateStr.substring(0, 4), 10);
  return isNaN(year) ? null : year;
}

// Helper: get display title from search result.
// Prefers original title when it's in a Latin script (typically English),
// otherwise falls back to the localized (sv-SE) title.
export function getDisplayTitle(
  item: { title?: string; name?: string; original_title?: string; original_name?: string },
): string {
  const localized = item.title || item.name;
  const original = item.original_title || item.original_name;
  if (original && !/[\u0400-\u04FF\u0500-\u052F\u0600-\u06FF\u0750-\u077F\u0590-\u05FF\u0900-\u097F\u0980-\u09FF\u0B80-\u0BFF\u0E00-\u0E7F\u1100-\u11FF\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/.test(original)) {
    return original;
  }
  return localized || original || 'Okänd titel';
}

// Helper: get release year from search result
export function getReleaseYear(item: TMDBSearchResult): number | null {
  return extractYear(item.release_date || item.first_air_date);
}

// Type guard: filtrerar bort `person`-träffar och liknande från sökresultat
// så att resten av koden får en TMDBSearchResult vars `media_type` är garanterat
// `'movie' | 'tv'`. Användbart både som .filter()-predikat och som narrowing-guard.
export function isAddableMediaType(
  item: TMDBSearchResult,
): item is TMDBSearchResult & { media_type: 'movie' | 'tv' } {
  return item.media_type === 'movie' || item.media_type === 'tv';
}

// Konstruerar internal-link-href till en titelsida. Trailing slash följer
// `next.config.mjs`-inställningen `trailingSlash: true` så vi undviker
// 308-redirects på Firebase Hosting / Cloudflare.
export function titleHref(
  mediaType: 'movie' | 'tv',
  id: number | string,
  opts?: { fromGroup?: string },
): string {
  const base = `/${mediaType}/${id}/`;
  if (opts?.fromGroup) return `${base}?fromGroup=${encodeURIComponent(opts.fromGroup)}`;
  return base;
}
