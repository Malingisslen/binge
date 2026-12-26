import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  budget: { count: 0, lastRunAt: undefined as number | undefined },
  fetch: vi.fn(),
  set: vi.fn(),
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => ({
      doc: () => ({
        get: async () => ({ get: (k: 'count' | 'lastRunAt') => h.budget[k] }),
        set: h.set,
      }),
    }),
  }),
  FieldValue: { serverTimestamp: () => 'ts' },
}));
vi.mock('firebase-functions/v2', () => ({ logger: h.logger }));
vi.mock('./motnChanges', () => ({ fetchExpiringChanges: h.fetch }));
vi.mock('../util/notifyOnce', () => ({
  applyThrottleObservation: vi.fn(async () => undefined),
  notifyOnceForCycle: vi.fn(async () => undefined),
  reserveMotnSlot: vi.fn(async () => true),
  sendAdminSystemNotification: vi.fn(async () => true),
}));

import { runLeavingRollup, notifyAdminLeavingIncomplete } from './index';
import { sendAdminSystemNotification } from '../util/notifyOnce';
import { LEAVING_HARD_CYCLE_CAP } from './config';

beforeEach(() => {
  h.budget.count = 0;
  h.budget.lastRunAt = undefined;
  h.fetch.mockReset();
  h.set.mockReset();
});

describe('runLeavingRollup outcome (dispatcher must not count a stale list as success)', () => {
  it("returns 'incomplete' when the pagination pass did not finish", async () => {
    h.fetch.mockResolvedValue({ changes: [], shows: {}, rateLimited: false, pagesFetched: 24, complete: false });
    expect(await runLeavingRollup()).toBe('incomplete');
  });

  it('logs whether the page cap was hit, so the cap can be sized from the log', async () => {
    h.fetch.mockResolvedValue({ changes: [], shows: {}, rateLimited: false, pagesFetched: 24, complete: false, hitPageCap: true });
    await runLeavingRollup();
    expect(h.logger.warn).toHaveBeenCalledWith(expect.stringContaining('did not complete'), expect.objectContaining({ hitPageCap: true }));
  });

  it("returns 'incomplete' when there is no API key (fetch returns null)", async () => {
    h.fetch.mockResolvedValue(null);
    expect(await runLeavingRollup()).toBe('incomplete');
  });

  it("returns 'incomplete' when the cycle cap is already reached, without calling the vendor", async () => {
    h.budget.count = LEAVING_HARD_CYCLE_CAP;
    expect(await runLeavingRollup()).toBe('incomplete');
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('returns normally for a skipped duplicate retry', async () => {
    h.budget.lastRunAt = Date.now() - 1000;
    expect(await runLeavingRollup()).toBeUndefined();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("returns 'incomplete' instead of throwing when the run crashes after quota was spent", async () => {
    h.fetch.mockRejectedValue(new Error('boom'));
    expect(await runLeavingRollup()).toBe('incomplete');
  });

  it('returns normally after a complete pass', async () => {
    h.fetch.mockResolvedValue({ changes: [], shows: {}, rateLimited: false, pagesFetched: 3, complete: true });
    expect(await runLeavingRollup()).toBeUndefined();
  });
});

describe('notifyAdminLeavingIncomplete', () => {
  it('sends a titled message to the admin inbox', async () => {
    expect(await notifyAdminLeavingIncomplete()).toBe(true);
    const [title, body] = vi.mocked(sendAdminSystemNotification).mock.calls.at(-1) ?? [];
    expect(title).toBeTruthy();
    expect(body).toBeTruthy();
  });
});
