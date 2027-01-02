import { describe, it, expect, vi, beforeEach } from 'vitest';

/** BIN-1516: en TV-inloggning nekas innan någon läsning, kvot eller AI-anrop. */
const h = vi.hoisted(() => ({ touched: vi.fn(), db: null as unknown }));

vi.mock('firebase-functions/v2/https', () => ({
  onCall: (_opts: unknown, handler: unknown) => handler,
  HttpsError: class extends Error {
    constructor(public code: string, message: string) { super(message); }
  },
}));
vi.mock('firebase-functions/v2', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('firebase-admin/auth', () => ({ getAuth: vi.fn() }));
vi.mock('../push', () => ({ sendPushToUser: vi.fn() }));
vi.mock('firebase-functions/params', () => ({ defineSecret: () => ({}) }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => {
    h.touched();
    if (h.db) return h.db;
    throw new Error('databas nådd');
  },
  FieldValue: { serverTimestamp: () => 'nu' },
  Timestamp: class {},
}));

import { askBingeParse } from '../askbinge/parse';
import { submitReport } from '../submitReport';
import { tvPairApprove } from '.';

type Handler = (req: unknown) => Promise<unknown>;
const tv = { uid: 'tv_abc', token: { tv: true, ownerUid: 'owner' } };
const person = { uid: 'owner', token: {} };
const calls: [string, Handler, unknown][] = [
  ['askBingeParse', askBingeParse as unknown as Handler, { query: 'något roligt' }],
  ['submitReport', submitReport as unknown as Handler, { targetType: 'user', targetId: 'u1', reason: 'spam' }],
  ['tvPairApprove', tvPairApprove as unknown as Handler, { code: 'K7M29QXH' }],
];

describe.each(calls)('%s', (_name, call, data) => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    h.touched.mockClear();
    h.db = null;
    fetchSpy.mockClear();
    vi.stubGlobal('fetch', fetchSpy);
  });

  it('nekar en TV utan att röra databasen eller nätet', async () => {
    await expect(call({ auth: tv, data })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(h.touched).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('släpper en vanlig inloggning förbi spärren', async () => {
    await expect(call({ auth: person, data })).rejects.toThrow('databas nådd');
  });
});

it('en vanlig inloggnings anmälan skrivs som förut', async () => {
  const writes: unknown[] = [];
  h.db = {
    doc: (path: string) => ({ path }),
    collection: () => ({ doc: () => ({ path: 'reports/ny' }) }),
    runTransaction: async (fn: (tx: unknown) => Promise<void>) =>
      fn({
        get: async () => ({ exists: true, get: () => undefined }),
        set: (ref: { path: string }, data: unknown) => writes.push([ref.path, data]),
      }),
  };
  const [, call, data] = calls[1];
  await expect(call({ auth: person, data })).resolves.toEqual({ ok: true });
  expect(writes).toContainEqual(['reports/ny', expect.objectContaining({ reporterUid: 'owner' })]);
});
