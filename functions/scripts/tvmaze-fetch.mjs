// Usage: node functions/scripts/tvmaze-fetch.mjs <tmdbId>
// Needs NEXT_PUBLIC_TMDB_API_KEY, used ONLY to read the show's imdb/tvdb ids and episode count
// (never TMDB text). Prints JSON: { tmdbId, show, sourceUrl, seasons: { "1": [{episode, airdate, text}] } }.
// Exit codes: 0 ok, 2 usage/env, 3 no TVmaze match or wrong-show suspicion, 4 still rate-limited.
import os from 'node:os';
import path from 'node:path';
import { claimSlot } from './wiki-fetch.helpers.mjs';
import { TVMAZE_GAP_MS, groupEpisodes, lookupUrls, countsAgree } from './tvmaze-fetch.helpers.mjs';

const stampFile = path.join(os.tmpdir(), 'binge-tvmaze-fetch.stamp');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmdbId = Number(process.argv[2]);
const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
if (!Number.isInteger(tmdbId) || !key) { console.error('Usage: tvmaze-fetch.mjs <tmdbId> (needs NEXT_PUBLIC_TMDB_API_KEY)'); process.exit(2); }

async function getJson(url, spaced) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (spaced) await sleep(await claimSlot(stampFile, TVMAZE_GAP_MS));
    const res = await fetch(url);
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
    await sleep(2 ** attempt * 1000);
  }
  console.error('RATE_LIMITED');
  process.exit(4);
}

const tmdb = (p) => getJson(`https://api.themoviedb.org/3/tv/${tmdbId}${p}api_key=${key}`, false);
const ids = await tmdb('/external_ids?');
const meta = await tmdb('?');
if (!ids || !meta) { console.error('NOT_FOUND on TMDB'); process.exit(3); }

let show = null;
for (const url of lookupUrls(ids)) { show = await getJson(url, true); if (show) break; }
if (!show) { console.error('NOT_FOUND on TVmaze'); process.exit(3); }

const episodes = await getJson(`https://api.tvmaze.com/shows/${show.id}/episodes`, true);
if (!episodes) { console.error('NOT_FOUND on TVmaze'); process.exit(3); }
if (!countsAgree(episodes.length, meta.number_of_episodes)) {
  console.error(`WRONG_SHOW_SUSPECTED: TVmaze has ${episodes.length} episodes, TMDB ${meta.number_of_episodes}`);
  process.exit(3);
}
const { seasons, withoutText } = groupEpisodes(episodes);
console.log(JSON.stringify({ tmdbId, show: show.name, sourceUrl: show.url, episodesWithoutText: withoutText, seasons }, null, 1));
