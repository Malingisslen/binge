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
