import { test } from 'vitest';
import assert from 'node:assert/strict';
import { TIERS, isCandidate } from './recap-broaden-queue.helpers.mjs';

test('Nordic comes first, then British, American, European', () => {
  assert.deepEqual(TIERS.map((t) => t.name), ['nordic', 'british', 'american', 'european']);
});
test('covered and unsourced shows are never candidates', () => {
  assert.equal(isCandidate(1, new Set([1]), new Set()), false);
  assert.equal(isCandidate(2, new Set(), new Set([2])), false);
  assert.equal(isCandidate(3, new Set([1]), new Set([2])), true);
});

import { coveredIdsFromDocIds, unsourcedIdsFromLog, union } from './recap-broaden-queue.helpers.mjs';

test('only {tmdbId}_index docs count as covered shows', () => {
  const ids = coveredIdsFromDocIds(['1416_index', '1416_1_2', '1416_season_1', 'unsourced-log', '99_index']);
  assert.deepEqual([...ids].sort((a, b) => a - b), [99, 1416]);
});
test('unsourced log doc yields tmdb ids, tolerates missing or odd data', () => {
  assert.deepEqual([...unsourcedIdsFromLog({ shows: { 5: { reason: 'no-wiki' }, 7: {} } })], [5, 7]);
  assert.equal(unsourcedIdsFromLog(null).size, 0);
  assert.equal(unsourcedIdsFromLog({ shows: null }).size, 0);
});
test('a show covered only in Firestore is not a candidate (the stale-manifest case)', () => {
  const covered = union(coveredIdsFromDocIds(['4242_index']), new Set([1]));
  assert.equal(isCandidate(4242, covered, new Set()), false);
});
