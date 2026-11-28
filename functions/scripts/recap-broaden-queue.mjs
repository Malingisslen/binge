// Usage: node functions/scripts/recap-broaden-queue.mjs [--limit N]
// Prints the next shows the broad nightly recap job should take, in priority order, as JSON:
// Nordic first, then British, American, then large European. Skips shows already covered
// (docs/recaps/covered-shows.json) or logged unusable (docs/recaps/unsourced-shows.json).
// Needs NEXT_PUBLIC_TMDB_API_KEY. TMDB is used only to rank and list titles.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TIERS, isCandidate } from './recap-broaden-queue.helpers.mjs';

const limitAt = process.argv.indexOf('--limit');
const limit = limitAt === -1 ? 10 : Number(process.argv[limitAt + 1]);
const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
if (!key || !Number.isInteger(limit) || limit < 1) { console.error('usage: recap-broaden-queue.mjs [--limit N] (needs NEXT_PUBLIC_TMDB_API_KEY)'); process.exit(2); }

const covered = new Set(JSON.parse(readFileSync(resolve('docs/recaps/covered-shows.json'), 'utf8')).shows.map((s) => s.tmdbId));
const unsourced = new Set(JSON.parse(readFileSync(resolve('docs/recaps/unsourced-shows.json'), 'utf8')).map((s) => s.tmdbId));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const picked = [];
const seen = new Set();

for (const tier of TIERS) {
  for (const country of tier.countries) {
    for (let page = 1; page <= tier.maxPages && picked.length < limit; page++) {
      const url = `https://api.themoviedb.org/3/discover/tv?with_origin_country=${country}&without_genres=10767,10763,10764,10762,99,16&vote_count.gte=${tier.minVotes}&sort_by=popularity.desc&page=${page}&api_key=${key}`;
      const res = await fetch(url);
      if (!res.ok) break;
      const body = await res.json();
      for (const s of body.results) {
        if (picked.length >= limit) break;
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        if (isCandidate(s.id, covered, unsourced)) picked.push({ tmdbId: s.id, title: s.name, country, tier: tier.name });
      }
      if (page >= body.total_pages) break;
      await sleep(150);
    }
  }
  if (picked.length >= limit) break;
}
console.log(JSON.stringify(picked, null, 1));
