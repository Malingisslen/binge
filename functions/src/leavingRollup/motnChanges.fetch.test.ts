import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('firebase-functions/v2', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { fetchExpiringChanges } from './motnChanges';
import { MAX_PAGES } from './config';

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
