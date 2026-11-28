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
