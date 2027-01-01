import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('firebase-functions/v2', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { fetchExpiringChanges } from './motnChanges';
import { MAX_PAGES, SUBSCRIPTION_CATALOGS } from './config';

const page = (hasMore: boolean) =>
  new Response(JSON.stringify({ changes: [], shows: {}, hasMore, nextCursor: hasMore ? 'c' : undefined }), { status: 200 });

beforeEach(() => { process.env.MOTN_API_KEY = 'test-key'; });
afterEach(() => { vi.unstubAllGlobals(); delete process.env.MOTN_API_KEY; });

describe('fetchExpiringChanges page cap signal', () => {
  it('reports hitPageCap when the vendor still has pages after MAX_PAGES', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => page(true)));
    const res = await fetchExpiringChanges(0, 1, async () => true);
    expect(res?.pagesFetched).toBe(MAX_PAGES);
    expect(res?.complete).toBe(false);
    expect(res?.hitPageCap).toBe(true);
  });

  it('is complete, not capped, when the last allowed page has no more', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => page(++n < MAX_PAGES)));
    const res = await fetchExpiringChanges(0, 1, async () => true);
    expect(res?.pagesFetched).toBe(MAX_PAGES);
    expect(res?.complete).toBe(true);
    expect(res?.hitPageCap).toBe(false);
  });

  it('is not capped when the budget stops pagination early', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => page(true)));
    let n = 0;
    const res = await fetchExpiringChanges(0, 1, async () => ++n <= 3);
    expect(res?.pagesFetched).toBe(3);
    expect(res?.hitPageCap).toBe(false);
  });
});

describe('fetchExpiringChanges request', () => {
  const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => new URL(String(c[0])).searchParams);

  it('asks for subscription catalogs only, nearest date first', async () => {
    const f = vi.fn(async () => page(false));
    vi.stubGlobal('fetch', f);
    await fetchExpiringChanges(0, 1, async () => true);
    expect(urls(f)[0].get('catalogs')).toBe(SUBSCRIPTION_CATALOGS);
    expect(urls(f)[0].get('order_direction')).toBe('asc');
    expect(SUBSCRIPTION_CATALOGS.split(',').every((c) => c.endsWith('.subscription'))).toBe(true);
  });

  it('drops the filter when the vendor rejects it, and still completes', async () => {
    let n = 0;
    const f = vi.fn(async () => (++n === 1 ? new Response('bad catalogs', { status: 400 }) : page(false)));
    vi.stubGlobal('fetch', f);
    const res = await fetchExpiringChanges(0, 1, async () => true);
    expect(res?.complete).toBe(true);
    expect(urls(f)[1].has('catalogs')).toBe(false);
  });

  it('never makes more than MAX_PAGES calls, the rejected one included', async () => {
    let n = 0;
    const f = vi.fn(async () => (++n === 1 ? new Response('bad', { status: 400 }) : page(true)));
    vi.stubGlobal('fetch', f);
    const res = await fetchExpiringChanges(0, 1, async () => true);
    expect(f).toHaveBeenCalledTimes(MAX_PAGES);
    expect(res?.hitPageCap).toBe(true);
  });
});

describe('fetchExpiringChanges catalog fallback limits', () => {
  it.each([
    ['a 400 on a later page', 2, 400],
    ['a 500 on the first page', 1, 500],
  ])('does not retry on %s', async (_name, failAt, status) => {
    let n = 0;
    const f = vi.fn(async () => (++n === failAt ? new Response('no', { status }) : page(true)));
    vi.stubGlobal('fetch', f);
    const res = await fetchExpiringChanges(0, 1, async () => true);
    expect(f).toHaveBeenCalledTimes(failAt);
    expect(res?.complete).toBe(false);
  });

  it('asks for the services the pages are built on', () => {
    expect(SUBSCRIPTION_CATALOGS.split(',').map((c) => c.split('.')[0])).toEqual(
      ['netflix', 'prime', 'hbo', 'disney', 'apple', 'viaplay', 'skyshowtime', 'crunchyroll', 'tv4play'],
    );
  });
});
