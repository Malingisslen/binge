import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/server';
import { discoverMovies, discoverTV } from './client';
import { providerQueryIds } from './providers';

process.env.NEXT_PUBLIC_TMDB_API_KEY = 'test-key';

// TMDB's own Swedish ids for these four (watch/providers, 2027-01-01). Our
// canonical ids return zero titles there.
const TMDB_SE_ID: [number, number][] = [[384, 1899], [431, 1773], [520, 493], [489, 1944]];

describe('providerQueryIds', () => {
  it.each(TMDB_SE_ID)('names the TMDB id for %i', (canonical, tmdbId) => {
    expect(providerQueryIds(String(canonical)).split('|')).toContain(String(tmdbId));
  });

  it('gives the same list for a stored alias as for the canonical id', () => {
    expect(providerQueryIds('1899')).toBe(providerQueryIds('384'));
  });

  it('widens an OR list without repeating ids', () => {
    const ids = providerQueryIds('8|384|1899').split('|');
    expect(ids).toContain('8');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('leaves an AND list and an unknown id alone', () => {
    expect(providerQueryIds('8,384')).toBe('8,384');
    expect(providerQueryIds('999999')).toBe('999999');
  });
});

describe('discover sends the widened ids', () => {
  it.each([
    ['tv', discoverTV],
    ['movie', discoverMovies],
  ] as const)('/discover/%s', async (kind, discover) => {
    let sent: string | null = null;
    server.use(
      http.get(`https://api.themoviedb.org/3/discover/${kind}`, ({ request }) => {
        sent = new URL(request.url).searchParams.get('with_watch_providers');
        return HttpResponse.json({ page: 1, results: [], total_pages: 1, total_results: 0 });
      }),
    );
    await discover({ with_watch_providers: '384' });
    expect(sent).toBe(providerQueryIds('384'));
  });
});
