// TVmaze is a CC BY-SA episode-summary source (https://www.tvmaze.com/api, "Licensing"). Its
// summaries are user-written and short; they are source MATERIAL to paraphrase, never output.

export const TVMAZE_GAP_MS = 600; // 20 calls / 10 s per IP is the documented limit
export const TVMAZE_SOURCE_NAME = 'TVmaze';
export const TVMAZE_LICENSE = 'CC BY-SA';

/** Summaries arrive as small HTML fragments. */
export function stripSummary(html) {
  if (typeof html !== 'string') return '';
  return html
    .replace(/<\/(p|li|div)>/gi, ' ')
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Groups TVmaze episodes by season, dropping specials (no number) and episodes without text. */
export function groupEpisodes(episodes) {
  const seasons = {};
  let withoutText = 0;
  for (const e of episodes) {
    if (!Number.isInteger(e.season) || !Number.isInteger(e.number)) continue;
    const text = stripSummary(e.summary);
    if (!text) { withoutText++; continue; }
    (seasons[e.season] ??= []).push({ episode: e.number, airdate: e.airdate ?? null, text });
  }
  for (const list of Object.values(seasons)) list.sort((a, b) => a.episode - b.episode);
  return { seasons, withoutText };
}

/** Lookup order: IMDb id is the most reliable key, TheTVDB id the fallback. Ids only, no TMDB text. */
export function lookupUrls(ids) {
  const urls = [];
  if (ids?.imdb_id) urls.push(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(ids.imdb_id)}`);
  if (ids?.tvdb_id) urls.push(`https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(ids.tvdb_id)}`);
  return urls;
}

/** Guards against a lookup that resolved to the wrong show: episode counts must be close. */
export function countsAgree(tvmazeCount, tmdbCount, tolerance = 0.15) {
  if (!tvmazeCount || !tmdbCount) return false;
  return Math.abs(tvmazeCount - tmdbCount) / Math.max(tvmazeCount, tmdbCount) <= tolerance;
}
