// Usage: node functions/scripts/recap-broaden-queue.mjs [--limit N]
// Prints the next shows the broad nightly recap job should take, in priority order, as JSON:
// Nordic first, then British, American, then large European. Skips shows already covered
// (docs/recaps/covered-shows.json) or logged unusable (docs/recaps/unsourced-shows.json).
// Also skips what Firestore says is covered or logged unsourced: the repo files lag behind, because
// the nightly cloud session starts from a fresh clone and does not commit them.
// Needs NEXT_PUBLIC_TMDB_API_KEY, --project <id> and GOOGLE_APPLICATION_CREDENTIALS.
// TMDB is used only to rank and list titles.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { projectFrom, projectRefusal } from './projectArg.helpers.mjs';
import { TIERS, isCandidate, UNSOURCED_LOG_DOC_ID, coveredIdsFromDocIds, unsourcedIdsFromLog, union } from './recap-broaden-queue.helpers.mjs';

const limitAt = process.argv.indexOf('--limit');
const limit = limitAt === -1 ? 10 : Number(process.argv[limitAt + 1]);
const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
if (!key || !Number.isInteger(limit) || limit < 1) { console.error('usage: recap-broaden-queue.mjs --project <id> [--limit N] (needs NEXT_PUBLIC_TMDB_API_KEY)'); process.exit(2); }

// Refuse rather than fall back to the files alone: a queue built from stale files hands out
// shows that are already done, and uploading them overwrites their recaps.
const argv = process.argv.slice(2);
const refusal = projectRefusal(argv);
if (refusal) { console.error(refusal); process.exit(1); }
const projectId = projectFrom(argv);
console.error(`recap-broaden-queue against project ${projectId}`);
initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const refs = await db.collection('recaps').listDocuments();
const coveredLive = coveredIdsFromDocIds(refs.map((r) => r.id));
const logSnap = await db.doc(`recaps/${UNSOURCED_LOG_DOC_ID}`).get();
const unsourcedLive = unsourcedIdsFromLog(logSnap.exists ? logSnap.data() : null);

const covered = union(coveredLive, new Set(JSON.parse(readFileSync(resolve('docs/recaps/covered-shows.json'), 'utf8')).shows.map((s) => s.tmdbId)));
const unsourced = union(unsourcedLive, new Set(JSON.parse(readFileSync(resolve('docs/recaps/unsourced-shows.json'), 'utf8')).map((s) => s.tmdbId)));
console.error(`skipping ${covered.size} covered and ${unsourced.size} unsourced shows`);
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
