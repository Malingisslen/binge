import { test } from 'vitest';
import assert from 'node:assert/strict';
import { stripSummary, groupEpisodes, lookupUrls, countsAgree } from './tvmaze-fetch.helpers.mjs';

test('stripSummary removes tags and entities', () => {
  assert.equal(stripSummary('<p>Mika &amp; Jo <b>flee</b>.</p><p>Later.</p>'), 'Mika & Jo flee. Later.');
  assert.equal(stripSummary(null), '');
});
test('groupEpisodes groups by season, sorts, drops specials and empty summaries', () => {
  const { seasons, withoutText } = groupEpisodes([
    { season: 1, number: 2, summary: '<p>B</p>', airdate: '2020-01-08' },
    { season: 1, number: 1, summary: '<p>A</p>' },
    { season: 1, number: null, summary: '<p>Special</p>' },
    { season: 2, number: 1, summary: null },
  ]);
  assert.deepEqual(seasons[1].map((e) => e.episode), [1, 2]);
  assert.equal(seasons[2], undefined);
  assert.equal(withoutText, 1);
});
test('lookupUrls prefers imdb then thetvdb and skips missing ids', () => {
  assert.deepEqual(lookupUrls({ imdb_id: 'tt1', tvdb_id: 5 }), [
    'https://api.tvmaze.com/lookup/shows?imdb=tt1',
    'https://api.tvmaze.com/lookup/shows?thetvdb=5',
  ]);
  assert.deepEqual(lookupUrls({ imdb_id: null, tvdb_id: null }), []);
});
test('countsAgree rejects a different show and accepts near-equal counts', () => {
  assert.equal(countsAgree(62, 62), true);
  assert.equal(countsAgree(58, 62), true);
  assert.equal(countsAgree(12, 90), false);
  assert.equal(countsAgree(0, 10), false);
});
