// Priority order Malin chose (2026-11-27): Nordic first, then British, American, large European.
// Animation, talk, news, reality, documentary and kids are excluded in the discover query.
export const TIERS = [
  { name: 'nordic', countries: ['SE', 'NO', 'DK', 'FI'], minVotes: 50, maxPages: 5 },
  { name: 'british', countries: ['GB'], minVotes: 150, maxPages: 15 },
  { name: 'american', countries: ['US'], minVotes: 800, maxPages: 15 },
  { name: 'european', countries: ['DE', 'FR', 'ES', 'IT'], minVotes: 150, maxPages: 8 },
];

export function isCandidate(tmdbId, covered, unsourced) {
  return !covered.has(tmdbId) && !unsourced.has(tmdbId);
}

// The nightly cloud session starts from a fresh clone and its repo files are reset afterwards, so
// the committed manifest and unsourced log lag behind what earlier nights wrote. Firestore is
// the truth; the files are only a floor.
export const UNSOURCED_LOG_DOC_ID = 'unsourced-log';
const INDEX_ID_RE = /^(\d+)_index$/;

export function coveredIdsFromDocIds(docIds) {
  const ids = new Set();
  for (const id of docIds) {
    const m = INDEX_ID_RE.exec(id);
    if (m) ids.add(Number(m[1]));
  }
  return ids;
}

export function unsourcedIdsFromLog(logData) {
  const shows = logData && typeof logData.shows === 'object' && logData.shows ? logData.shows : {};
  return new Set(Object.keys(shows).map(Number).filter(Number.isInteger));
}

export function union(...sets) {
  return new Set(sets.flatMap((s) => [...s]));
}
