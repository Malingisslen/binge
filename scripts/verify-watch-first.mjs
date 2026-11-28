// Hand-run check for src/lib/franchise/watchFirst.ts: fetches every id from TMDB and
// prints title, year and season episode count next to what the list claims.
// Usage: NEXT_PUBLIC_TMDB_API_KEY=... node scripts/verify-watch-first.mjs
import { readFileSync } from 'node:fs';

const key = process.env.NEXT_PUBLIC_TMDB_API_KEY;
if (!key) throw new Error('NEXT_PUBLIC_TMDB_API_KEY is not set');
const src = readFileSync(new URL('../src/lib/franchise/watchFirst.ts', import.meta.url), 'utf8');
const refs = new Map();
for (const m of src.matchAll(/mediaType: '(movie|tv)', id: (\d+)(?:, season: (\d+), seasonEpisodes: (\d+))?[^}]*?label: '([^']+)', year: (\d+)/g)) {
  refs.set(`${m[1]}_${m[2]}_${m[3] ?? ''}`, { type: m[1], id: m[2], season: m[3], eps: m[4], label: m[5], year: m[6] });
}
const expected = (src.match(/\byear: \d{4}/g) ?? []).length;
const uniqueRows = [...src.matchAll(/\byear: \d{4}/g)].length;
let bad = 0;
// A row whose keys sit in another order would be skipped by the pattern above and pass unchecked.
if (refs.size === 0 || refs.size > uniqueRows || expected !== uniqueRows) { console.log('FEL: kunde inte tolka alla rader i listan'); bad++; }
for (const r of refs.values()) {
  const res = await fetch(`https://api.themoviedb.org/3/${r.type}/${r.id}?api_key=${key}`);
  if (!res.ok) { console.log('FEL', r.type, r.id, res.status); bad++; continue; }
  const d = await res.json();
  const name = d.title ?? d.name;
  const year = (d.release_date ?? d.first_air_date ?? '').slice(0, 4);
  const season = r.season ? d.seasons?.find((s) => String(s.season_number) === r.season) : null;
  const yearOk = r.season ? true : year === r.year;
  const epsOk = r.season ? String(season?.episode_count) === r.eps : true;
  if (!yearOk || !epsOk) bad++;
  console.log(yearOk && epsOk ? 'ok ' : 'FEL', r.type, r.id, `"${r.label}" ↔ "${name}" ${year}`, r.season ? `S${r.season}: ${season?.episode_count} (lista: ${r.eps})` : '');
}
process.exit(bad ? 1 : 0);
