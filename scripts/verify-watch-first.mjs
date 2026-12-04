// Hand-run check for src/lib/franchise/watchFirst.marvel.ts, watchFirst.starwars.ts and watchFirst.chains.ts: fetches every title from TMDB and
// prints name, date and season episode count next to what the data claims.
// Usage: NEXT_PUBLIC_TMDB_API_KEY=... node scripts/verify-watch-first.mjs
import { readFileSync } from 'node:fs';

const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
if (!key) throw new Error('NEXT_PUBLIC_TMDB_API_KEY is not set');
const src = ['watchFirst.marvel.ts', 'watchFirst.starwars.ts', 'watchFirst.fastfurious.ts', 'watchFirst.chains.ts']
  .map((f) => readFileSync(new URL(`../src/lib/franchise/${f}`, import.meta.url), 'utf8'))
  .join('\n');
const rows = [];
for (const m of src.matchAll(/^\s+movie\((\d+), '([^']+)', (\d+), '([\d-]+)'/gm)) {
  rows.push({ type: 'movie', id: m[1], label: m[2], year: m[3], date: m[4] });
}
for (const m of src.matchAll(/^\s+show\((\d+), '([^']+)', (\d+), '([\d-]+)'/gm)) {
  rows.push({ type: 'tv', id: m[1], label: m[2], year: m[3], date: m[4] });
}
for (const m of src.matchAll(/^\s+season\((\d+), (\d+), '([^']+)', (\d+), '([\d-]+)', '[^']+', '[^']+'(?:, (\d+))?\)/gm)) {
  rows.push({ type: 'tv', id: m[1], season: m[2], label: m[3], year: m[4], date: m[5], eps: m[6] });
}
// A row the patterns above miss would pass unchecked, so the counts must agree.
const declared = (src.match(/^\s+(?:movie|show|season)\(\d+,/gm) ?? []).length;
let bad = 0;
if (rows.length !== declared || declared === 0) { console.log(`FEL: tolkade ${rows.length} av ${declared} rader`); bad++; }
for (const r of rows) {
  const res = await fetch(`https://api.themoviedb.org/3/${r.type}/${r.id}?api_key=${key}`);
  if (!res.ok) { console.log('FEL', r.type, r.id, res.status); bad++; continue; }
  const d = await res.json();
  const name = d.title ?? d.name;
  const date = d.release_date ?? d.first_air_date ?? '';
  const season = r.season ? d.seasons?.find((s) => String(s.season_number) === r.season) : null;
  const dateOk = r.season ? (season?.air_date ?? '') === r.date : date === r.date;
  const epsOk = r.eps ? String(season?.episode_count) === r.eps : true;
  if (!dateOk || !epsOk) bad++;
  console.log(dateOk && epsOk ? 'ok ' : 'FEL', r.type, r.id, `"${r.label}" ↔ "${name}" ${r.season ? season?.air_date : date}`, r.eps ? `S${r.season}: ${season?.episode_count} (lista: ${r.eps})` : '');
}
process.exit(bad ? 1 : 0);
