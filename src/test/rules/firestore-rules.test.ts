import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAddWrite } from '@/lib/watchlistWrites';
import { buildRestoreWrites } from '@/lib/watchlist/restoreRemoved';
import { relationshipDocsToClear } from '@/lib/blockRelationship';
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { addDoc, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, serverTimestamp, writeBatch, query, where, limit, Timestamp, arrayUnion, arrayRemove, FieldPath } from 'firebase/firestore';

const PROJECT_ID = 'binge-rules-test';
const OWNER = 'owner_uid';
let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  // Honor FIRESTORE_EMULATOR_HOST (set automatically by `firebase emulators:exec`)
  // so the suite follows whatever port the emulator actually bound — robust when
  // 8080 is taken (another emulator/session) and in CI. Falls back to the default.
  const [emuHost, emuPort] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'),
      host: emuHost, port: Number(emuPort),
    },
  });
});
afterAll(async () => { await testEnv.cleanup(); });
beforeEach(async () => { await testEnv.clearFirestore(); });
function ownerDb() { return testEnv.authenticatedContext(OWNER).firestore(); }
function anonDb() { return testEnv.unauthenticatedContext().firestore(); }
function otherDb() { return testEnv.authenticatedContext('other_uid').firestore(); }

// Valid doc-shapes reused across the auth-rejection block — identical to the
// shapes the field-whitelist tests above use, so a rejection can only come
// from the isOwner / uid-match guard, never from a schema-validation failure.
function validWatchlist() {
  return {
    tmdbId: 603, mediaType: 'movie', status: 'vill_se', rating: null, notes: null,
    title: 'The Matrix', posterPath: null, releaseYear: 1999, totalSeasons: null,
    lastWatchedSeason: null, lastWatchedEpisode: null, dropped: false, rewatchCount: 0,
    providers: [8], providersCheckedAt: null, visibility: null, genreIds: [28, 878],
    tmdbStatus: null, effectiveVisibility: 'private', isPublic: false,
    addedAt: serverTimestamp(), updatedAt: serverTimestamp(), watchedAt: null,
  };
}
function validReview(uid: string) {
  return {
    uid, tmdbId: 603, mediaType: 'movie', text: 'Bra film.', spoiler: false,
    rating: 8, displayName: null, username: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
}
function validEpisodeProgress() {
  return { tmdbId: 1399, seasons: { '1': { '1': { watched: true, watchedAt: serverTimestamp() } } } };
}
function validNotInterested() {
  return { tmdbId: 603, mediaType: 'movie', addedAt: serverTimestamp() };
}

// BIN-655 — both add entry points produce a payload firestore.rules accepts.
//
// This is condition 2 of #27 Database Administrator's critique, and it is the one
// nothing else can cover: `isValidWatchlistItem` uses a `hasOnly` allowlist, and a
// merge-write is evaluated against the WHOLE post-merge document. So a payload that
// grew one key the allowlist does not know fails the entire write with
// permission-denied — silently, in production, with no compile-time signal. That has
// already happened once, with `notes`.
//
// It runs the REAL builder against the REAL rules, rather than asserting on a
// hand-written doc shape: a hand-written shape can only ever prove that the shape
// somebody typed is legal, which is exactly the check that missed `notes`.
describe('BIN-655 — buildAddWrite payloads satisfy the hasOnly allowlist', () => {
  const OWNER_ITEM = 'movie_603';

  // The stamp fields the builder emits are Firestore sentinels in production. Here we
  // give it real values so the emulator can store them; the KEY SET is what the
  // allowlist judges, and that is identical either way.
  const clock = () => serverTimestamp();

  function payload(over: Record<string, unknown> = {}) {
    return {
      tmdbId: 603,
      mediaType: 'movie' as const,
      status: 'sedd' as const,
      title: 'The Matrix',
      posterPath: null,
      releaseYear: 1999,
      providers: [8],
      subscriptionProviders: [8],
      genreIds: [28, 878],
      rating: 5,
      ...over,
    };
  }

  function writeCtx(over: Record<string, unknown> = {}) {
    return {
      current: undefined,
      snapshotSettled: true,
      listenerFailed: false,
      visibilityFields: { effectiveVisibility: 'private' as const, isPublic: false },
      serverTimestamp: clock,
      ...over,
    };
  }

  // Every optional STAMP present — not the widest possible payload: totalSeasons,
  // lastWatchedSeason/Episode and tmdbStatus are absent from the fixture, and while
  // BIN-894's tags-in-Carryable gap is open that distinction matters. A
  // narrower one cannot fail a hasOnly allowlist that the widest one passes, so this
  // is the case worth spending an emulator round-trip on.
  for (const intent of ['bulk', 'viewing'] as const) {
    it(`CREATE: a ${intent} write of a brand-new title is accepted`, async () => {
      const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', OWNER_ITEM);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await assertSucceeds(setDoc(ref, buildAddWrite(payload() as any, intent, writeCtx() as any), { merge: true }));
    });
  }

  // BIN-942 — the negative half of the floor, and the biggest regression risk in that
  // change: if the floor is wrong, NOBODY can add a title. The two CREATE cases above are
  // the positive half (they now also prove the floor lets a real add through). This is the
  // half that proves the floor is not vacuous, and villkor 18 / #7's condition 3 require it
  // to MUTATE the builder's actual return value — a hand-built body would only re-prove the
  // bare-shape cases in the doc-id block below and pin nothing new.
  it('BIN-942: the same payload minus one floor field is refused', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', OWNER_ITEM);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const write = buildAddWrite(payload() as any, 'bulk', writeCtx() as any);
    expect(write).toHaveProperty('tmdbId'); // guard the guard: no tmdbId, nothing proven
    delete write.tmdbId;
    await assertFails(setDoc(ref, write, { merge: true }));
  });

  it('MERGE-UPDATE: a counted rewatch on top of a stored doc is accepted', async () => {
    // The path that writes the MOST fields onto an EXISTING doc — and the only one
    // that writes `rewatchCount` and overwrites `watchedAt`. A merge is judged against
    // the whole post-merge document, so this is where a stray key surfaces.
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', OWNER_ITEM);
    await assertSucceeds(setDoc(ref, validWatchlist()));
    const stored = {
      tmdbId: 603, mediaType: 'movie' as const, status: 'sedd' as const, rating: 5,
      rewatchCount: 2, watchedAt: new Date('2019-04-02'), visibility: null,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = buildAddWrite(payload() as any, 'viewing', writeCtx({ current: stored }) as any);
    // Guard the guard: if the rewatch did not actually happen, this test would be
    // asserting the SAME payload as the create case above and prove nothing.
    expect(body).toHaveProperty('rewatchCount');
    expect(body).toHaveProperty('watchedAt');
    await assertSucceeds(setDoc(ref, body, { merge: true }));
  });

  it('MERGE-UPDATE: a bulk re-mark on top of a stored doc is accepted', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', OWNER_ITEM);
    await assertSucceeds(setDoc(ref, validWatchlist()));
    const stored = {
      tmdbId: 603, mediaType: 'movie' as const, status: 'sedd' as const, rating: 5,
      rewatchCount: 2, watchedAt: new Date('2019-04-02'), visibility: null,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = buildAddWrite(payload() as any, 'bulk', writeCtx({ current: stored }) as any);
    expect(body).not.toHaveProperty('rewatchCount');
    await assertSucceeds(setDoc(ref, body, { merge: true }));
  });

  it('and the allowlist really is what accepts them — one extra key is refused', async () => {
    // The control. Without it, all four tests above would pass just as well against a
    // rule that accepted anything, and this whole block would be measuring nothing.
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', OWNER_ITEM);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = buildAddWrite(payload() as any, 'viewing', writeCtx() as any);
    await assertFails(setDoc(ref, { ...body, countsAsViewing: true }, { merge: true }));
  });
});

describe('BIN-1430 — "Ångra": a removed title written back exactly as it was read', () => {
  const ITEM = 'movie_603';
  const path = (col: string) => doc(ownerDb(), 'users', OWNER, col, ITEM);

  // Read the stored row the way the client's cache holds it — server Timestamps and all —
  // then delete it, which is the state "Ångra" starts from.
  async function storeReadAndRemove(seed: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', ITEM), seed);
    });
    const stored = (await getDoc(path('watchlist'))).data()!;
    await assertSucceeds(deleteDoc(path('watchlist')));
    return stored;
  }

  it('accepts the row restored with its stored Timestamps (addedAt, updatedAt, watchedAt)', async () => {
    const stored = await storeReadAndRemove({
      ...validWatchlist(), status: 'sedd', rating: 4.5,
      addedAt: Timestamp.fromDate(new Date('2021-02-03')),
      updatedAt: Timestamp.fromDate(new Date('2024-05-06')),
      watchedAt: Timestamp.fromDate(new Date('2021-02-04')),
    });
    expect(stored.addedAt).toBeInstanceOf(Timestamp); // guard the guard: a raw read, not a fixture

    const writes = buildRestoreWrites({
      mediaType: 'movie', tmdbId: 603, docId: ITEM, removalGen: 1, item: stored,
      tags: { tags: ['favorit'], mediaType: 'movie' }, notes: { note: 'Se om', mediaType: 'movie' },
    });
    await assertSucceeds(setDoc(path('watchlist'), writes.item));
    await assertSucceeds(setDoc(path('watchlistTags'), writes.tags!));
    await assertSucceeds(setDoc(path('watchlistNotes'), writes.notes!));
    expect((await getDoc(path('watchlist'))).data()).toEqual(stored);
  });

  it('a legacy row with an inline note: verbatim is refused, the built restore is accepted', async () => {
    const stored = await storeReadAndRemove({
      ...validWatchlist(), notes: 'gammal anteckning',
      addedAt: Timestamp.fromDate(new Date('2020-01-01')),
      updatedAt: Timestamp.fromDate(new Date('2020-01-01')),
    });
    // Why buildRestoreWrites moves the note: the rules refuse a non-null inline note on create.
    await assertFails(setDoc(path('watchlist'), stored));

    const writes = buildRestoreWrites({ mediaType: 'movie', tmdbId: 603, docId: ITEM, removalGen: 1, item: stored, tags: null, notes: null });
    await assertSucceeds(setDoc(path('watchlist'), writes.item));
    await assertSucceeds(setDoc(path('watchlistNotes'), writes.notes!));
    expect((await getDoc(path('watchlistNotes'))).data()).toEqual({ note: 'gammal anteckning', mediaType: 'movie' });
  });

  it('another account cannot restore into the owner\'s library', async () => {
    const stored = await storeReadAndRemove({
      ...validWatchlist(),
      addedAt: Timestamp.fromDate(new Date('2021-02-03')),
      updatedAt: Timestamp.fromDate(new Date('2021-02-03')),
    });
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'watchlist', ITEM), stored));
  });
});

describe('users/{uid}/watchlist/{id} field whitelist', () => {
  it('allows a valid watchlist write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertSucceeds(setDoc(ref, {
      tmdbId: 603, mediaType: 'movie', status: 'vill_se', rating: null, notes: null,
      title: 'The Matrix', posterPath: null, releaseYear: 1999, totalSeasons: null,
      lastWatchedSeason: null, lastWatchedEpisode: null, dropped: false, rewatchCount: 0,
      providers: [8], providersCheckedAt: null, visibility: null, genreIds: [28, 878],
      tmdbStatus: null, effectiveVisibility: 'private', isPublic: false,
      addedAt: serverTimestamp(), updatedAt: serverTimestamp(), watchedAt: null,
    }));
  });
  it('rejects a watchlist write with an unknown field', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, {
      tmdbId: 603, mediaType: 'movie', status: 'vill_se', title: 'The Matrix',
      evilField: 'pwned', addedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });
  // BIN-93 regression: setRuntime() merge-writes { runtime } onto an existing
  // library item. Before 'runtime' was whitelisted, hasOnly() rejected this on
  // every in-library title view → permission-denied Sentry noise + a runtime
  // filter that never received data.
  it('allows a runtime-only backfill merge write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, { runtime: 136 }, { merge: true }));
  });
  // BIN-349: ratedAt must be whitelisted AND type-bound to a timestamp.
  it('allows a ratedAt timestamp merge write (BIN-349)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, { ratedAt: serverTimestamp() }, { merge: true }));
  });
  it('rejects a non-timestamp ratedAt (type bound, BIN-349)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertFails(setDoc(ref, { ratedAt: 'igår' }, { merge: true }));
  });
  // BIN-402: the monthly TMDB-ToS sweep stamps `tmdbFieldsRefreshedAt` (Admin SDK,
  // bypasses rules) onto real watchlist docs; the client also writes it on
  // denormalization. Because a merge-write is evaluated against the FULL post-merge
  // doc, an unlisted key would make the VERY NEXT ordinary client write (rating a
  // movie, etc.) fail hasOnly → permission-denied on an unrelated action. Seed a
  // post-sweep doc, then assert a normal owner merge-write still succeeds.
  it('allows a normal merge write on a post-sweep doc holding tmdbFieldsRefreshedAt (BIN-402)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, { ...validWatchlist(), tmdbFieldsRefreshedAt: serverTimestamp() });
    await assertSucceeds(setDoc(ref, { rating: 4.5, updatedAt: serverTimestamp() }, { merge: true }));
  });
  it('allows a tmdbFieldsRefreshedAt timestamp merge write (BIN-402)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, { tmdbFieldsRefreshedAt: serverTimestamp() }, { merge: true }));
  });
  it('rejects a non-timestamp tmdbFieldsRefreshedAt (type bound, BIN-402)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertFails(setDoc(ref, { tmdbFieldsRefreshedAt: 'igår' }, { merge: true }));
  });
  // Security-panel hardening: `<= request.time` — a client can't forge a FUTURE
  // stamp to make the sweep treat the doc as perpetually fresh (skip clearing).
  it('rejects a future-dated tmdbFieldsRefreshedAt (<= request.time bind, BIN-402)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    const tomorrow = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    await assertFails(setDoc(ref, { tmdbFieldsRefreshedAt: tomorrow }, { merge: true }));
  });
});

// Instant week (2026-07): nextAirReadRepair merge-writes the denormalized
// next-air field group. Mirrors the BIN-93 runtime-backfill precedent: the
// fields must be whitelisted or every silent read-repair write is rejected.
describe('users/{uid}/watchlist/{id} next-air read-repair fields', () => {
  it('allows a next-air-only merge write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'tv_1399');
    await setDoc(ref, { ...validWatchlist(), tmdbId: 1399, mediaType: 'tv' });
    await assertSucceeds(setDoc(ref, {
      nextAirDate: '2026-07-09', nextAirCode: 'S2E03', nextAirProvider: 'HBO Max',
      nextAirUpdatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('allows a digitalReleaseDate-only merge write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, {
      digitalReleaseDate: '2026-08-01', nextAirUpdatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('allows clearing next-air fields with nulls', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'tv_1399');
    await setDoc(ref, { ...validWatchlist(), tmdbId: 1399, mediaType: 'tv' });
    await assertSucceeds(setDoc(ref, {
      nextAirDate: null, nextAirCode: null, nextAirProvider: null,
      nextAirUpdatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('rejects an oversize nextAirProvider', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'tv_1399');
    await setDoc(ref, { ...validWatchlist(), tmdbId: 1399, mediaType: 'tv' });
    await assertFails(setDoc(ref, {
      nextAirProvider: 'x'.repeat(81), nextAirUpdatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('rejects a non-timestamp nextAirUpdatedAt', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'tv_1399');
    await setDoc(ref, { ...validWatchlist(), tmdbId: 1399, mediaType: 'tv' });
    await assertFails(setDoc(ref, { nextAirUpdatedAt: 'igår' }, { merge: true }));
  });
  // BIN-468: nextAirUpdatedAt is now a per-group sweep FRESHNESS GATE (the sweep
  // trusts it to decide whether the next-air group is stale). Same forge risk as
  // tmdbFieldsRefreshedAt → same `<= request.time` ratchet.
  it('rejects a future-dated nextAirUpdatedAt (<= request.time bind, BIN-468)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'tv_1399');
    await setDoc(ref, { ...validWatchlist(), tmdbId: 1399, mediaType: 'tv' });
    const tomorrow = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    await assertFails(setDoc(ref, { nextAirUpdatedAt: tomorrow }, { merge: true }));
  });
});

// BIN-468: providersCheckedAt is now the providers-group sweep FRESHNESS GATE.
// It had NO validation before (only a hasOnly key) — a client could write any
// junk incl. a future timestamp to make the sweep skip the providers group
// forever. Add the same type-bind + `<= request.time` ratchet as the other stamps.
describe('users/{uid}/watchlist/{id} providersCheckedAt gate (BIN-468)', () => {
  it('allows a providersCheckedAt serverTimestamp merge write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, {
      providers: [8], providersCheckedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('rejects a non-timestamp providersCheckedAt (type bound)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertFails(setDoc(ref, { providersCheckedAt: 'igår' }, { merge: true }));
  });
  it('rejects a future-dated providersCheckedAt (<= request.time bind)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    const tomorrow = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    await assertFails(setDoc(ref, { providersCheckedAt: tomorrow }, { merge: true }));
  });
});

// BIN-814: `subscriptionProviders` is the flatrate/free/ads subset of `providers`.
// The hasOnly allowlist is the whole risk here, and it bites in a direction that has
// nothing to do with this field: a merge-write is evaluated against the ENTIRE
// post-merge doc, so once a doc carries the field, an allowlist that lacks it fails
// every LATER write too — a rating, a status change, anything. That is why the rules
// deploy has to precede the client, and why the second test below is the one that
// matters.
describe('users/{uid}/watchlist/{id} subscriptionProviders (BIN-814)', () => {
  it('allows writing both provider fields in one merge', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertSucceeds(setDoc(ref, {
      providers: [76, 8], subscriptionProviders: [8], providersCheckedAt: serverTimestamp(),
    }, { merge: true }));
  });

  it('an UNRELATED later write still succeeds on a doc that carries the field', async () => {
    // The regression the one-way ratchet guards: drop 'subscriptionProviders' from
    // hasOnly while a prod doc has it, and this rating write starts failing with
    // permission-denied for a reason the user's action has nothing to do with.
    //
    // The doc is seeded with rules DISABLED on purpose. Seeding it through the
    // client would make the seed itself the first thing an allowlist regression
    // rejects, and the test would fail one line early — passing for the right
    // reason by accident. This way the assertion below is the only thing that can
    // fail, which is what makes it a ratchet test rather than a write test.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_603'), {
        ...validWatchlist(), subscriptionProviders: [8],
      });
    });
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertSucceeds(setDoc(ref, { rating: 4 }, { merge: true }));
  });

  it('rejects an unknown provider field (the allowlist is still closed)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertFails(setDoc(ref, { rentProviders: [2] }, { merge: true }));
  });
});

// BIN-766 — the watchlist doc id's FORM is bound on create.
//
// Not a tidiness rule. `communityRatingMaintain` derives the community-average key from
// this path, and since BIN-766 it CANONICALISES the numeric part (`movie_042` -> the real
// `movie_42`) instead of passing it through verbatim. Canonicalising is what stops one
// title's ratings splitting across documents nobody reads — and, in the same motion, it
// makes every alias spelling land on ONE publicly-read document. The aggregate is a
// running counter, so without this guard a single account could create movie_042,
// movie_0042, movie_00042 … and add a genuine +1 to the same title from each. #4 Security
// Architect and #27 DBA made the guard a binding condition independently; #6 DPO named
// the visible consequence (`MIN_SAMPLE = 5` — one account could conjure a badge).
//
// The 35 fixtures in this file that used to create bare-numeric watchlist ids ('603',
// '1399') were renamed to the namespaced shape in the same commit. That is not a
// concession to the guard: no writer CONSTRUCTS a bare or padded id, so the fixtures were
// describing a pre-BIN-560 world. Construct is the precise word — `cascadeVisibilityToItems`
// can still REACH the create rule carrying a legacy id it read off a snapshot, which is
// what the BIN-941 tests further down are about, and that write is refused on purpose.
//
// The writer inventory that backs that claim lives in ONE place: the comment above
// `canonicalWatchlistDocId` in `firestore.rules`, which is the enforcement point. It used
// to be restated here almost verbatim, and the pair drifted — this file's copy was wrong
// twice in one day while the rules copy was corrected separately (BIN-941, #13's
// condition 3). Two hand-kept copies of one fact is the drift class this repo keeps
// re-learning; read it there.
describe('users/{uid}/watchlist/{id} doc-id format guard (BIN-766)', () => {
  const rawWatchlistRef = (db: ReturnType<typeof ownerDb>, id: string) =>
    doc(db, 'users', OWNER, 'watchlist', id);

  it('accepts the two shapes mediaTypeDocId() actually writes', async () => {
    await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), 'movie_42'), validWatchlist()));
    await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), 'tv_42'), {
      ...validWatchlist(), tmdbId: 42, mediaType: 'tv',
    }));
    // BIN-797: the SINGLE-DIGIT boundary — `^(movie|tv)_[1-9][0-9]+$`, a `*`→`+` slip,
    // rejects every title numbered 1-9. This is the pin that reddens under it.
    await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), 'movie_1'), {
      ...validWatchlist(), tmdbId: 1,
    }));
  });

  // The same alias table the swipes guard uses (`doc-id format guard (BIN-624)` below).
  // Kept identical on purpose: two collections sharing one canonical-id helper should not
  // end up with two different spellings of "the alias set".
  it.each([
    ['movie_042', 'leading zero — the alias that re-keys onto the genuine movie_42'],
    ['042', 'bare padded alias — the legacy-shaped member of the same set'],
    ['tv_0000042', 'padded alias'],
    ['zmovie_42', 'unknown prefix'],
    ['season_42', 'wrong namespace entirely'],
    ['movie_', 'empty suffix — must not resolve as Number("") === 0'],
    ['movie_1_2', 'junk suffix'],
    ['movie_xyz', 'non-numeric suffix'],
    ['603', 'bare legacy id — creatable before this guard, not any more'],
    ['MOVIE_42', 'prefix case must match — the regex is lowercase-anchored'],
    ['movie_0', 'phantom id 0 — TMDB numbers titles from 1 (BIN-797)'],
    ['tv_0', 'phantom id 0, tv namespace (BIN-797)'],
  ])('denies CREATE at %s (%s)', async (docId) => {
    await assertFails(setDoc(rawWatchlistRef(ownerDb(), docId), validWatchlist()));
  });

  // `update` is deliberately left unguarded, for the same two reasons spelled out at
  // `canonicalSwipeDocId`: create-vs-update is decided by whether the document EXISTS, so
  // an attacker cannot reach the update branch on a path with no document — and a
  // pre-existing legacy-shaped item must keep accepting ordinary edits rather than
  // freezing the moment this rule deploys.
  it('a grandfathered bare-numeric item can still be edited', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', '603'), validWatchlist());
    });
    await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), '603'), {
      status: 'sedd', updatedAt: serverTimestamp(),
    }, { merge: true }));
  });

  // BIN-797 narrowed CREATE to reject `_0`. That is only safe without a migration if a
  // document already sitting on such an id stays fully usable — otherwise the owner is
  // locked out of a row they can see (WatchlistContext renders it: `docToItem` reads
  // `data.tmdbId`, never the doc id) and, worse, cannot erase it (Art. 17). #27 and #6
  // both asked for this; the grandfather test above only covers `'603'`.
  it('a pre-existing movie_0 item can still be edited and deleted', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_0'), {
        ...validWatchlist(), tmdbId: 0,
      });
    });
    await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), 'movie_0'), {
      status: 'sedd', updatedAt: serverTimestamp(),
    }, { merge: true }));
    await assertSucceeds(deleteDoc(rawWatchlistRef(ownerDb(), 'movie_0')));
  });

  // ── A two-field merge onto a title deleted mid-flight (BIN-941) ────────────────────
  //
  // Any `setDoc(ref, {…}, {merge:true})` on a ref read from a snapshot is an UPDATE while the
  // document exists — but if the user deletes the title between the read and the write,
  // merge-on-a-missing-doc is a CREATE, and the guard applies. On a grandfathered
  // bare-numeric id it is refused, and Malin decided 2026-08-19 that the refusal is correct
  // (the entry is retired to `.claude/accepted-deviations.archive.md`; its successor is dated
  // 2026-08-20).
  //
  // BIN-942 moved `cascadeVisibilityToItems` — the writer this block was originally written
  // about — to `batch.update`, which cannot create, so it no longer reaches this rule at all.
  // The payload below is still exactly what it sent, and it is still the shape the other
  // merge-writers into this collection can send, which is what these pin. Their inventory
  // lives in `firestore.rules` — read it there, not here.
  //
  // These pin it, because a decided behaviour with no test is one the next refactor reverses.
  // The `it.each` table above proves the denial with `validWatchlist()` — the FULL payload.
  // That is not the same proposition: `isValidWatchlistItem` is a `hasOnly` ceiling with no
  // required-field floor, so a two-field body passes the FIELD check outright and the doc-id
  // guard is the only thing left standing between it and a write. #27 and #7 both asked for
  // the caller's real payload rather than a convenient one.
  const cascadePayload = { effectiveVisibility: 'public', isPublic: true };

  it('a two-field merge cannot resurrect a deleted bare-numeric item', async () => {
    // Driven as the sequence a user actually performs — the item exists, they delete it,
    // and an in-flight write merges onto the ref it read before the delete.
    //
    // Worth knowing while reading this: rules decide create-vs-update purely on whether
    // the document is there NOW, with no memory of it having existed. So the assertion
    // below is the same rules evaluation as `denies CREATE at 603` in the table above,
    // and no mutation can separate them. What this adds is the caller's real two-field
    // payload and the delete that produces the state — not extra guard coverage.
    // (Test review, 2026-08-19, which caught a second version of this test asserting the
    // never-existed case separately as if it were a different proposition.)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', '603'), validWatchlist());
    });
    await assertSucceeds(deleteDoc(rawWatchlistRef(ownerDb(), '603')));
    await assertFails(setDoc(rawWatchlistRef(ownerDb(), '603'), cascadePayload, { merge: true }));
  });

  it('and the denial takes its whole batch with it — the accepted cost', async () => {
    // The consequence Malin accepted, stated as a test rather than as prose. The cascade
    // commits in chunks of 450; a Firestore batch is all-or-nothing, so ONE refused legacy
    // item withholds the visibility stamp from every sibling in its chunk until the
    // `visibilitySyncPending` retry re-reads a snapshot the deleted doc has left.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_42'), validWatchlist());
    });
    // ONE db handle: `ownerDb()` builds a fresh Firestore instance per call, and a batch
    // refuses refs from a different one ("Provided document reference is from a different
    // Firestore instance") — which fails the test for a reason that has nothing to do with
    // the rules.
    const db = ownerDb();
    const batch = writeBatch(db);
    batch.set(rawWatchlistRef(db, 'movie_42'), cascadePayload, { merge: true });
    batch.set(rawWatchlistRef(db, '603'), cascadePayload, { merge: true });
    await assertFails(batch.commit());
  });

  // The guard is additive: a canonical-looking path must not buy its way past the field
  // rules the blocks above pin. Without this, "the id is well-formed" could read as
  // "the write is fine".
  it('a canonical doc id does NOT excuse an invalid body', async () => {
    await assertFails(setDoc(rawWatchlistRef(ownerDb(), 'movie_42'), {
      ...validWatchlist(), notes: 'inline note',
    }));
  });

  // ── BIN-942: the required-field FLOOR ─────────────────────────────────────────────
  //
  // The block above proves the doc-id guard refuses a ghost on a LEGACY id. On a
  // canonical id — the overwhelmingly common case — it refused nothing: the shape matched,
  // and `isValidWatchlistItem` is a `hasOnly` CEILING that never says which fields are
  // REQUIRED. So a two-field body sailed through, and the deleted title came back as a
  // blank row on the publicly-readable profile that `removeItem` could not even target.
  //
  // The floor (`requiredWatchlistFields`) is create-only and asks a different question
  // from the doc-id guard: that one asks whether the ID is canonical, this one asks
  // whether the PAYLOAD is a real title.
  describe('the required-field floor (BIN-942)', () => {
    it('a two-field merge cannot resurrect a deleted CANONICAL item either', async () => {
      // The headline. Same sequence a user actually performs — the item exists, they
      // delete it, and an in-flight write merges onto the ref it read before the
      // delete — but on `movie_42`, where every guard that existed before this ticket
      // says yes. Before the floor this assertion was `assertSucceeds`.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_42'), validWatchlist());
      });
      await assertSucceeds(deleteDoc(rawWatchlistRef(ownerDb(), 'movie_42')));
      await assertFails(setDoc(rawWatchlistRef(ownerDb(), 'movie_42'), cascadePayload, { merge: true }));
    });

    it('does NOT leak to update — a partial edit on a live doc still passes', async () => {
      // The whole reason the floor is create-only. Rules decide create-vs-update purely on
      // whether the document is there now, so an ordinary rating or status edit sends a
      // two- or three-key body and must keep working. Bind this to the floor and every
      // partial edit in the app would have to resend the identity block.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_42'), validWatchlist());
      });
      await assertSucceeds(setDoc(rawWatchlistRef(ownerDb(), 'movie_42'), {
        rating: 4, ratedAt: serverTimestamp(),
      }, { merge: true }));
    });

    // Every `merge: true` writer into this collection can become a create in the same
    // race. These are the four payload SHAPES that were never asserted against the CREATE rule —
    // #7's condition 1, 2026-08-20: the plan originally asked for only the first two, so
    // the other two would have been asserted in prose and nowhere else.
    it.each([
      ['setRuntime', { runtime: 120 }],
      ['flushNextAirWrites', { nextAirUpdatedAt: serverTimestamp(), nextAirDate: '2026-09-01' }],
      ['refreshTmdbFields', {
        tmdbFieldsRefreshedAt: serverTimestamp(),
        title: 'The Matrix', posterPath: null, genreIds: [28, 878], tmdbStatus: null,
      }],
      ['updateNotes', { notes: deleteField(), effectiveVisibility: 'private', isPublic: false }],
    ])('denies a bare %s create on a canonical id', async (_writer, body) => {
      await assertFails(setDoc(rawWatchlistRef(ownerDb(), 'movie_42'), body, { merge: true }));
    });

    // The two halves that prove the floor reads what production actually SENDS live in the
    // BIN-655 describe above, where the real `buildAddWrite` helpers are in scope:
    // 'CREATE: a bulk/viewing write of a brand-new title is accepted' (which the floor now
    // also has to let through) and 'BIN-942: the same payload minus one floor field is
    // refused'. Naming them here so this block is not read as the whole story.
  });
});

// BIN-185: recaps/{id} — public-read AI recap cache, written ONLY by the offline
// /recap Admin-SDK batch (bypasses rules). Clients read directly on the hot path;
// they can never write or overwrite (a forged recap would be permanent public content).
describe('recaps/{id} (BIN-185)', () => {
  const recapId = '1399_2_3';
  const recapDoc = {
    tmdbId: 1399, season: 2, episode: 3, text: 'Hittills har …', lang: 'sv',
    model: 'claude-sonnet-5',
    sources: [{ name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/x', license: 'CC BY-SA 4.0' }],
    license: 'CC BY-SA 4.0', schemaVersion: 1,
  };
  async function seedRecap() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'recaps', recapId), recapDoc);
    });
  }
  it('anyone (even unauthenticated) can read a recap', async () => {
    await seedRecap();
    await assertSucceeds(getDoc(doc(anonDb(), 'recaps', recapId)));
    await assertSucceeds(getDoc(doc(ownerDb(), 'recaps', recapId)));
  });
  it('no client can create a recap (owner or anon)', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'recaps', recapId), recapDoc));
    await assertFails(setDoc(doc(anonDb(), 'recaps', recapId), recapDoc));
  });
  it('no client can overwrite an existing recap (no poisoning a cached doc)', async () => {
    await seedRecap();
    await assertFails(setDoc(doc(ownerDb(), 'recaps', recapId), { ...recapDoc, text: 'poisoned' }));
  });
  it('no client can delete a recap (delete is a distinct write vector)', async () => {
    await seedRecap();
    await assertFails(deleteDoc(doc(ownerDb(), 'recaps', recapId)));
    await assertFails(deleteDoc(doc(anonDb(), 'recaps', recapId)));
  });
});

// BIN-164: per-title tags — owner-only, no public/friends read clause (free-text
// tags can name third parties, so they must NEVER leak like public watchlist items).
describe('users/{uid}/watchlistTags/{id} (BIN-164)', () => {
  it('allows the owner to write, read, and delete their own tags', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', '603');
    await assertSucceeds(setDoc(ref, { tags: ['mysrys', 'med mamma'] }));
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(deleteDoc(ref));
  });
  it('rejects an unknown field (only `tags` allowed)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', '603');
    await assertFails(setDoc(ref, { tags: ['ok'], evil: 'pwned' }));
  });
  it('rejects a non-list tags value', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', '603');
    await assertFails(setDoc(ref, { tags: 'notalist' }));
  });
  it('rejects more than 15 tags (server-side cap)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', '603');
    const many = Array.from({ length: 16 }, (_, i) => `t${i}`);
    await assertFails(setDoc(ref, { tags: many }));
    await assertSucceeds(setDoc(ref, { tags: many.slice(0, 15) }));
  });
  // media-type doc-id migration: mediaType is an OPTIONAL-but-validated field.
  it('allows a tag doc carrying a valid mediaType (the post-cutover shape)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', 'movie_603');
    await assertSucceeds(setDoc(ref, { tags: ['mysrys'], mediaType: 'movie' }));
  });
  it('rejects a tag doc with a garbage mediaType value', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistTags', 'movie_603');
    await assertFails(setDoc(ref, { tags: ['mysrys'], mediaType: 'lol' }));
    // Non-string type too: `in ['movie','tv']` is type-safe, so a number can never
    // satisfy it — pin that so a future guard refactor (e.g. `==`) can't silently drift.
    await assertFails(setDoc(ref, { tags: ['mysrys'], mediaType: 42 }));
  });
  it('never lets another user read or write the tags (private-to-owner)', async () => {
    // Seed as owner via the privileged context (bypasses rules).
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlistTags', '603'), { tags: ['hemlig'] });
    });
    const otherRef = doc(otherDb(), 'users', OWNER, 'watchlistTags', '603');
    await assertFails(getDoc(otherRef));
    await assertFails(setDoc(otherRef, { tags: ['hijack'] }));
    // Even on a public profile: tags have no public read clause, unlike watchlist.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER), { isPublic: true, defaultVisibility: 'public' });
    });
    await assertFails(getDoc(otherRef));
  });
});

// BIN-505: the PII-leak fix. users/{uid} is owner-locked; public/friends read a
// display-only projection publicProfiles/{uid} gated LIVE against the source; and
// free-text notes move to an owner-only watchlistNotes subcollection.
describe('BIN-505 users/{uid} read is owner-only', () => {
  async function seedProfile(fields: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER), {
        email: 'secret@example.com', hemkommun: 'Lund',
        providerCosts: { 8: 129 }, providerCampaigns: {}, ...fields,
      });
    });
  }
  it('owner can read their own profile doc', async () => {
    await seedProfile({ isPublic: false, defaultVisibility: 'private' });
    await assertSucceeds(getDoc(doc(ownerDb(), 'users', OWNER)));
  });
  it('DENIES an unauthenticated read even when the profile is public (the leak)', async () => {
    await seedProfile({ isPublic: true, defaultVisibility: 'public' });
    await assertFails(getDoc(doc(anonDb(), 'users', OWNER)));
  });
  it('DENIES another signed-in user, even a friend', async () => {
    await seedProfile({ isPublic: true, defaultVisibility: 'public' });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'friends', 'other_uid'), { since: serverTimestamp() });
    });
    await assertFails(getDoc(doc(otherDb(), 'users', OWNER)));
  });
});

// BIN-1134/BIN-1142 - users/{uid} create bar bara isAdmin-sparren.
//
// Varje fall skrivs mot ETT falt i taget. `users/{uid}` create kraver inget
// annat an agarskap och franvaron av `isAdmin`, sa ett nekande har kan bara
// komma fran den nya varde-klausulen - det finns ingen tidigare klausul att
// maskera bakom.
//
// Talen kommer fran update-grenen, som bar dem sedan tidigare. De testas
// bada, at bada hallen, vid gransvardet - aldrig mot regelfilens kalltext:
// en kommentar som namner talet hade uppfyllt en sadan assertion utan att
// bindningen fanns.
describe('users/{uid} create value bounds (BIN-1134/BIN-1142)', () => {
  const NAME_MAX = 80;
  const BIO_MAX = 160;
  function signup(over: Record<string, unknown> = {}) {
    return setDoc(doc(ownerDb(), 'users', OWNER), {
      displayName: 'Malin', bio: 'hej', isPublic: false,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
    });
  }

  it('a normal signup still goes through', async () => {
    await assertSucceeds(signup());
  });
  it('a displayName at exactly the limit is allowed', async () => {
    await assertSucceeds(signup({ displayName: 'x'.repeat(NAME_MAX) }));
  });
  it('a displayName one over the limit is denied', async () => {
    await assertFails(signup({ displayName: 'x'.repeat(NAME_MAX + 1) }));
  });
  // Bindningstid: create-grenen har en egen klausul, så den testas utan seed.
  it('providerBindings on signup: a map up to 20 entries passes, a non-map or 21 entries is denied', async () => {
    const entry = { months: 12, startedOn: '2026-11', monthlyCost: 99 };
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), entry]));
    await assertFails(signup({ providerBindings: 'x' }));
    await assertFails(signup({ providerBindings: many(21) }));
    await assertSucceeds(signup({ providerBindings: many(20) }));
  });
  // BIN-1164: WHICH UNIT `size()` counts, measured rather than assumed.
  // `src/lib/clampText.ts` clamps in UTF-16 code units and its header says the two
  // quantities are the same one — but every cap test above uses `'x'.repeat(N)`, where
  // bytes and code units are equal, so none of them could ever tell the difference.
  // This app's UI is Swedish, so the case that matters is a name of å/ä/ö: one UTF-16
  // code unit each, two UTF-8 bytes each. At exactly the cap that is 80 code units and
  // 160 bytes. If `size()` counted bytes this write would be denied and
  // `clampToCodeUnits` would be clamping in the wrong unit for every Swedish name.
  it('size() counts UTF-16 code units, not UTF-8 bytes — a 80-char å/ä/ö name passes', async () => {
    const swedish = 'åäö'.repeat(26) + 'åä'; // 80 code units, 160 UTF-8 bytes
    expect(swedish.length).toBe(NAME_MAX);
    expect(Buffer.byteLength(swedish, 'utf8')).toBe(NAME_MAX * 2);
    await assertSucceeds(signup({ displayName: swedish }));
  });
  it('and one code unit over is still denied when the characters are two bytes each', async () => {
    const swedish = 'åäö'.repeat(27); // 81 code units
    expect(swedish.length).toBe(NAME_MAX + 1);
    await assertFails(signup({ displayName: swedish }));
  });
  // A LIST, not a number. `42` proves nothing here: the clause is
  // `is string && .size() <= N`, and `.size()` on a number raises its own
  // evaluation error that denies the write whether or not `is string` is present —
  // so the type check could be deleted with this test still green. A list has a
  // `.size()`, so it passes the bound and only `is string` can refuse it. Measured:
  // with `is string` removed, `displayName: 42` still denies and a list gets in.
  it('a non-string displayName is denied', async () => {
    await assertFails(signup({ displayName: ['x', 'y'] }));
  });
  it('a null displayName is allowed', async () => {
    await assertSucceeds(signup({ displayName: null }));
  });
  it('a bio at exactly the limit is allowed', async () => {
    await assertSucceeds(signup({ bio: 'b'.repeat(BIO_MAX) }));
  });
  it('a bio one over the limit is denied', async () => {
    await assertFails(signup({ bio: 'b'.repeat(BIO_MAX + 1) }));
  });
  it('a non-string bio is denied', async () => {
    await assertFails(signup({ bio: [] }));
  });
  it('isAdmin at create is still denied (the pre-existing guard is untouched)', async () => {
    await assertFails(signup({ isAdmin: true }));
  });
});

// BIN-1145 - flyttad fran `scripts/test-rules.mjs` [M5/L4], som raderas i samma
// commit.
// Update-grenens bio-grans hade noll tackning i den har sviten; den fanns bara
// i det skript ingen automatik korde.
//
// BIN-1137 / #4: `isAdmin`-eskaleringssparren hade noll `assertFails` i hela
// repot. Den ar Console-only med flit - utan de har fallen ar det pastaendet
// obevisat.
describe('users/{uid} update value bounds + isAdmin escalation (BIN-1145, BIN-1137)', () => {
  async function seedOwnProfile(fields: Record<string, unknown> = {}) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER), {
        displayName: 'Malin', bio: 'hej', ...fields,
      });
    });
  }

  it('the owner can update their bio within the limit', async () => {
    await seedOwnProfile();
    await assertSucceeds(updateDoc(doc(ownerDb(), 'users', OWNER), { bio: 'b'.repeat(160) }));
  });
  it('a bio over the limit is denied on update', async () => {
    await seedOwnProfile();
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER), { bio: 'b'.repeat(161) }));
  });
  it('a displayName over the limit is denied on update', async () => {
    await seedOwnProfile();
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER), { displayName: 'x'.repeat(81) }));
  });

  // Paket I (2026-10-05): updateProviderTiers skriver per nyckel med deleteField()
  // i en merge. Emulatorn visar att regeln släpper igenom formen OCH att nyckeln
  // faktiskt försvinner — en hel karta i en merge lämnade den kvar.
  it('the owner can clear one provider tier per key with deleteField in a merge', async () => {
    await seedOwnProfile({ providerTiers: { 8: 'premium', 337: 'ads' }, providerCosts: { 8: 150, 119: 59 } });
    const ref = doc(ownerDb(), 'users', OWNER);
    await assertSucceeds(setDoc(ref, {
      providerTiers: { 8: deleteField(), 76: 'reklam' },
      providerCosts: { 8: deleteField() },
    }, { merge: true }));
    const stored = (await getDoc(ref)).data()!;
    expect(stored.providerTiers).toEqual({ 337: 'ads', 76: 'reklam' });
    expect(stored.providerCosts).toEqual({ 119: 59 });
  });

  // BIN-1435: inställningarnas tre kostnadskartor skrivs per nyckel. Emulatorn visar att
  // regeln släpper igenom formen, att just den nyckeln försvinner, och att resten av
  // kartan och profilen står kvar.
  it('the owner can clear one cost, campaign and renewal day per key with deleteField in a merge', async () => {
    const campaign = { monthlyCost: 29, endDate: '2026-12-01' };
    await seedOwnProfile({
      bio: 'kvar',
      providerCosts: { 8: 150, 119: 59 },
      providerCampaigns: { 8: campaign, 337: campaign },
      providerRenewalDays: { 8: 5, 76: 20 },
    });
    const ref = doc(ownerDb(), 'users', OWNER);
    await assertSucceeds(setDoc(ref, {
      providerCosts: { 8: deleteField() },
      providerCampaigns: { 8: deleteField() },
      providerRenewalDays: { 8: deleteField() },
    }, { merge: true }));
    const stored = (await getDoc(ref)).data()!;
    expect(stored.providerCosts).toEqual({ 119: 59 });
    expect(stored.providerCampaigns).toEqual({ 337: campaign });
    expect(stored.providerRenewalDays).toEqual({ 76: 20 });
    expect(stored.bio).toBe('kvar');
  });
  describe('providerBindings (bindningstid)', () => {
    const binding = { months: 12, startedOn: '2026-11', monthlyCost: 149 };
    const tooMany = () => Object.fromEntries(Array.from({ length: 21 }, (_, i) => [String(i + 1), binding]));

    it('the owner can write one binding per key and clear it again with deleteField', async () => {
      await seedOwnProfile({ bio: 'kvar' });
      const ref = doc(ownerDb(), 'users', OWNER);
      await assertSucceeds(setDoc(ref, { providerBindings: { 76: binding, 8: binding } }, { merge: true }));
      await assertSucceeds(setDoc(ref, { providerBindings: { 76: deleteField() } }, { merge: true }));
      const stored = (await getDoc(ref)).data()!;
      expect(stored.providerBindings).toEqual({ 8: binding });
      expect(stored.bio).toBe('kvar');
    });
    it('rejects a providerBindings that is not a map', async () => {
      await seedOwnProfile();
      const ref = doc(ownerDb(), 'users', OWNER);
      await assertFails(setDoc(ref, { providerBindings: 'bunden' }, { merge: true }));
      await assertFails(setDoc(ref, { providerBindings: [binding] }, { merge: true }));
      await assertFails(setDoc(ref, { providerBindings: null }, { merge: true }));
    });
    it('rejects more than 20 bindings and allows exactly 20', async () => {
      await seedOwnProfile();
      const ref = doc(ownerDb(), 'users', OWNER);
      await assertFails(setDoc(ref, { providerBindings: tooMany() }, { merge: true }));
      const twenty = Object.fromEntries(Object.entries(tooMany()).slice(0, 20));
      await assertSucceeds(setDoc(ref, { providerBindings: twenty }, { merge: true }));
    });
    it('another user cannot read or write the owner\'s bindings', async () => {
      await seedOwnProfile({ providerBindings: { 76: binding } });
      const other = doc(otherDb(), 'users', OWNER);
      await assertFails(getDoc(other));
      await assertFails(setDoc(other, { providerBindings: { 8: binding } }, { merge: true }));
    });
  });

  it('a per-key write creates a cost map that did not exist yet', async () => {
    await seedOwnProfile();
    const ref = doc(ownerDb(), 'users', OWNER);
    await assertSucceeds(setDoc(ref, { providerRenewalDays: { 8: 12 } }, { merge: true }));
    expect((await getDoc(ref)).data()!.providerRenewalDays).toEqual({ 8: 12 });
  });

  // The escalation guard. A client may never grant itself isAdmin, and may never
  // change one it was granted through the Console.
  it('the owner cannot grant themselves isAdmin on update', async () => {
    await seedOwnProfile();
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER), { isAdmin: true }));
  });
  it('an existing isAdmin may be re-sent unchanged (a normal profile save)', async () => {
    await seedOwnProfile({ isAdmin: true });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'users', OWNER), { isAdmin: true, bio: 'ny' }));
  });
  it('an admin cannot revoke their own isAdmin from the client either', async () => {
    await seedOwnProfile({ isAdmin: true });
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER), { isAdmin: false }));
  });
});

// BIN-1141 - followers-dokumentet ligger i MOTTAGARENS trad, skrivs av foljaren,
// och sprids ordagrant av GDPR-exporten.
//
// Varje fall skriver BADA halvorna i samma batch. `existsAfter`-klausulen ligger
// FORE den nya nyckellistan, sa ett test som bara skriver spegeln nekas av
// existsAfter och sager ingenting om det som provas.
describe('users/{uid}/followers/{followerUid} value bounds (BIN-1141)', () => {
  const FOLLOWER = 'other_uid';
  function followBatch(mirror: Record<string, unknown>) {
    const db = otherDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', FOLLOWER, 'following', OWNER), { followedAt: serverTimestamp() });
    batch.set(doc(db, 'users', OWNER, 'followers', FOLLOWER), mirror);
    return batch.commit();
  }

  it('a real follow batch still goes through', async () => {
    await assertSucceeds(followBatch({ followedAt: serverTimestamp() }));
  });
  it('an unknown key on the mirror is denied', async () => {
    await assertFails(followBatch({ followedAt: serverTimestamp(), evil: 'x'.repeat(5000) }));
  });
  it('a non-timestamp followedAt is denied', async () => {
    await assertFails(followBatch({ followedAt: 'igar' }));
  });
  it('a mirror with no followedAt at all is denied', async () => {
    await assertFails(followBatch({}));
  });
  it('a later update that adds a key to an existing mirror is denied', async () => {
    await assertSucceeds(followBatch({ followedAt: serverTimestamp() }));
    const db = otherDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', FOLLOWER, 'following', OWNER), { followedAt: serverTimestamp() });
    batch.set(doc(db, 'users', OWNER, 'followers', FOLLOWER), {
      followedAt: serverTimestamp(), note: 'smuggled',
    });
    await assertFails(batch.commit());
  });
  // Fallet ovan provar bara nyckellistan pa UPDATE-grenen. Utan det har fallet
  // gar det att flytta typkravet till enbart create med hela sviten gron — just
  // den klyvning regelkommentaren varnar for.
  it('a later update that keeps the keys but breaks the type is denied', async () => {
    await assertSucceeds(followBatch({ followedAt: serverTimestamp() }));
    const db = otherDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', FOLLOWER, 'following', OWNER), { followedAt: serverTimestamp() });
    batch.set(doc(db, 'users', OWNER, 'followers', FOLLOWER), { followedAt: 'igar' });
    await assertFails(batch.commit());
  });
});

// BIN-1153 - following-dokumentet ligger i AGARENS EGET trad under isOwner(uid).
//
// Darfor skriver de isolerande fallen EN doc, inte en batch: grenen har ingen
// existsAfter och ingen get(), sa det finns ingen tidigare klausul som kan neka i
// stallet — men en batch ar allt-eller-inget och skulle gora nekandet oattribuerbart
// igen. Det produktionsformade fallet sist skriver bada halvorna, som followUser gor.
describe('users/{uid}/following/{targetUid} value bounds (BIN-1153)', () => {
  const TARGET = 'target_uid';
  function writeFollowing(payload: Record<string, unknown>) {
    const db = ownerDb();
    return setDoc(doc(db, 'users', OWNER, 'following', TARGET), payload);
  }

  it('a real follow write still goes through', async () => {
    await assertSucceeds(writeFollowing({ followedAt: serverTimestamp() }));
  });
  it('an unknown key is denied', async () => {
    await assertFails(writeFollowing({ followedAt: serverTimestamp(), evil: 'x'.repeat(5000) }));
  });
  it('a non-timestamp followedAt is denied', async () => {
    await assertFails(writeFollowing({ followedAt: 'igar' }));
  });
  it('a doc with no followedAt at all is denied', async () => {
    await assertFails(writeFollowing({}));
  });
  it('a later update that adds a key to an existing doc is denied', async () => {
    await assertSucceeds(writeFollowing({ followedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'following', TARGET), {
      followedAt: serverTimestamp(), note: 'smuggled',
    }));
  });
  // Samma skal som i followers-blocket: utan ett update-fall for typkravet kan det
  // flyttas till enbart create med hela sviten gron.
  it('a later update that keeps the keys but breaks the type is denied', async () => {
    await assertSucceeds(writeFollowing({ followedAt: serverTimestamp() }));
    await assertFails(writeFollowing({ followedAt: 'igar' }));
  });

  // Utan det har fallet overlever en mutation som byter isOwner(uid) mot
  // isSignedIn() hela sviten: varje fall ovan skriver som agaren sjalv, sa
  // ingen av dem ror auktorisationsdelen av den sammanslagna klausulen.
  it('a WELL-FORMED payload from someone else is still denied', async () => {
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'following', TARGET), {
      followedAt: serverTimestamp(),
    }));
  });

  // Produktionsformen: useFollow skriver bada halvorna i EN batch. Ett trasigt
  // following-falt maste falla hela commiten, inte tyst passera bredvid en giltig
  // spegel.
  it('the real followUser batch fails when only the following half is malformed', async () => {
    const db = ownerDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', OWNER, 'following', TARGET), { followedAt: 'igar' });
    batch.set(doc(db, 'users', TARGET, 'followers', OWNER), { followedAt: serverTimestamp() });
    await assertFails(batch.commit());
  });
});

describe('BIN-505 publicProfiles/{uid} projection', () => {
  const card = { displayName: 'Malin', username: 'malin', photoURL: null, bio: 'hej', isPublic: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  async function seedSourceVisibility(fields: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER), fields);
    });
  }
  it('owner can write a valid card and read their own', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'publicProfiles', OWNER), card));
    await assertSucceeds(getDoc(doc(ownerDb(), 'publicProfiles', OWNER)));
  });
  it('rejects an unknown field, oversized bio/displayName, bad username', async () => {
    const ref = doc(ownerDb(), 'publicProfiles', OWNER);
    await assertFails(setDoc(ref, { ...card, providerCosts: { 8: 129 } })); // sensitive field can't ride
    await assertFails(setDoc(ref, { ...card, bio: 'x'.repeat(161) }));
    await assertFails(setDoc(ref, { ...card, displayName: 'x'.repeat(81) }));
    await assertFails(setDoc(ref, { ...card, username: 'Not Valid!' }));
    await assertFails(setDoc(ref, { ...card, isPublic: 'yes' })); // isPublic must be a bool
  });
  it('another user cannot write my projection', async () => {
    await assertFails(setDoc(doc(otherDb(), 'publicProfiles', OWNER), card));
  });
  it('public profile → readable by anon and another user; private → denied', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicProfiles', OWNER), card);
    });
    await seedSourceVisibility({ isPublic: true, defaultVisibility: 'public' });
    await assertSucceeds(getDoc(doc(anonDb(), 'publicProfiles', OWNER)));
    await assertSucceeds(getDoc(doc(otherDb(), 'publicProfiles', OWNER)));

    // Flip the SOURCE to private → the live get()-gate denies immediately, with
    // NO write to the projection itself (no stale-public window).
    await seedSourceVisibility({ isPublic: false, defaultVisibility: 'private' });
    await assertFails(getDoc(doc(anonDb(), 'publicProfiles', OWNER)));
    await assertFails(getDoc(doc(otherDb(), 'publicProfiles', OWNER)));
  });
  it('friend can read a private profile projection; a non-friend cannot', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicProfiles', OWNER), card);
      await setDoc(doc(ctx.firestore(), 'users', OWNER), { isPublic: false, defaultVisibility: 'private' });
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'friends', 'other_uid'), { since: serverTimestamp() });
    });
    await assertSucceeds(getDoc(doc(otherDb(), 'publicProfiles', OWNER))); // friend
    await assertFails(getDoc(doc(anonDb(), 'publicProfiles', OWNER)));     // stranger
  });
});

describe('BIN-505 users/{uid}/watchlistNotes/{id} owner-only', () => {
  it('owner can write/read/delete their own note', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistNotes', '603');
    await assertSucceeds(setDoc(ref, { note: 'privat anteckning om mamma' }));
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(deleteDoc(ref));
  });
  it('rejects an unknown field and an over-long note', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistNotes', '603');
    await assertFails(setDoc(ref, { note: 'ok', evil: 'x' }));
    await assertFails(setDoc(ref, { note: 'x'.repeat(5001) }));
  });
  // media-type doc-id migration: mediaType is an OPTIONAL-but-validated field.
  it('allows a note doc carrying a valid mediaType (the post-cutover shape)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistNotes', 'movie_603');
    await assertSucceeds(setDoc(ref, { note: 'privat', mediaType: 'movie' }));
  });
  it('rejects a note doc with a garbage mediaType value', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlistNotes', 'movie_603');
    await assertFails(setDoc(ref, { note: 'privat', mediaType: 'lol' }));
  });
  it('never readable/writable by another user, even on a public profile', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlistNotes', '603'), { note: 'hemlig' });
      await setDoc(doc(ctx.firestore(), 'users', OWNER), { isPublic: true, defaultVisibility: 'public' });
    });
    const otherRef = doc(otherDb(), 'users', OWNER, 'watchlistNotes', '603');
    await assertFails(getDoc(otherRef));
    await assertFails(setDoc(otherRef, { note: 'hijack' }));
  });
});

describe('BIN-505 watchlist notes-null guard', () => {
  it('create with a non-null inline note is DENIED; null/absent is OK', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, { ...validWatchlist(), notes: 'inline leak' }));
    await assertSucceeds(setDoc(ref, { ...validWatchlist(), notes: null }));
  });
  it('an unrelated edit on a legacy doc that still has a note PASSES (note unchanged)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_603'), { ...validWatchlist(), notes: 'legacy' });
    });
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertSucceeds(setDoc(ref, { rating: 4.5, updatedAt: serverTimestamp() }, { merge: true }));
  });
  it('re-introducing a CHANGED note is DENIED; deleting the note is OK', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'watchlist', 'movie_603'), { ...validWatchlist(), notes: 'legacy' });
    });
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, { notes: 'a new note', updatedAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(setDoc(ref, { notes: deleteField(), updatedAt: serverTimestamp() }, { merge: true }));
  });
});

// BIN-143: the rating VALUE must be bounded 0–10, not just the key set. An owner
// can write their own watchlist doc directly, and the value feeds the public
// community aggregate — an out-of-range write would deface every title page.
describe('users/{uid}/watchlist/{id} rating value bound (BIN-143)', () => {
  // Watchlist ratings are the 0.5–5 half-star scale (×2 → /10 on display), NOT
  // 0–10 like reviews. The bound is 0–5; anything above 5 would render >10/10.
  it('allows in-range half-star ratings (0.5, 2.5, 5) and null', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertSucceeds(setDoc(ref, { ...validWatchlist(), rating: 0.5 }));
    await assertSucceeds(setDoc(ref, { ...validWatchlist(), rating: 2.5 }));
    await assertSucceeds(setDoc(ref, { ...validWatchlist(), rating: 5 }));
    await assertSucceeds(setDoc(ref, { ...validWatchlist(), rating: null }));
  });
  it('rejects ratings above the 0.5–5 scale (community-aggregate poisoning)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, { ...validWatchlist(), rating: 500 }));
    await assertFails(setDoc(ref, { ...validWatchlist(), rating: 10 })); // old display-scale value now rejected
    await assertFails(setDoc(ref, { ...validWatchlist(), rating: 5.5 }));
  });
  it('rejects a negative rating', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, { ...validWatchlist(), rating: -5 }));
  });
  it('rejects a non-numeric rating', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, { ...validWatchlist(), rating: '5' as unknown as number }));
  });
  it('rejects an over-range rating slipped in via a merge update', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await setDoc(ref, validWatchlist());
    await assertFails(setDoc(ref, { rating: 999 }, { merge: true }));
  });
});

describe('reviews/{id} field whitelist', () => {
  it('allows a valid review write', async () => {
    const ref = doc(ownerDb(), 'reviews', 'r1');
    await assertSucceeds(setDoc(ref, {
      uid: OWNER, tmdbId: 603, mediaType: 'movie', text: 'Bra film.', spoiler: false,
      rating: 8, displayName: null, username: null,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });
  it('rejects a review write with an unknown field', async () => {
    const ref = doc(ownerDb(), 'reviews', 'r1');
    await assertFails(setDoc(ref, {
      uid: OWNER, tmdbId: 603, mediaType: 'movie', text: 'Bra film.', injected: true,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });
});

describe('users/{uid}/episodeProgress/{id} field whitelist', () => {
  it('allows a valid episodeProgress write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'episodeProgress', '1399');
    await assertSucceeds(setDoc(ref, {
      tmdbId: 1399, seasons: { '1': { '1': { watched: true, watchedAt: serverTimestamp() } } },
    }));
  });
  it('rejects an episodeProgress write with an unknown field', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'episodeProgress', '1399');
    await assertFails(setDoc(ref, { tmdbId: 1399, seasons: {}, junk: 'x' }));
  });
  // media-type doc-id migration: mediaType is an OPTIONAL-but-validated field.
  it('allows an episodeProgress doc carrying a valid mediaType (post-cutover shape)', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'episodeProgress', 'tv_1399');
    await assertSucceeds(setDoc(ref, {
      tmdbId: 1399, mediaType: 'tv',
      seasons: { '1': { '1': { watched: true, watchedAt: serverTimestamp() } } },
    }));
  });
  it('rejects an episodeProgress doc with a garbage mediaType value', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'episodeProgress', 'tv_1399');
    await assertFails(setDoc(ref, {
      tmdbId: 1399, mediaType: 'lol',
      seasons: { '1': { '1': { watched: true, watchedAt: serverTimestamp() } } },
    }));
  });
});

// Some older docs hold a literal field such as `seasons.1.1`. The update rule judges
// what a write adds or changes, so those docs still take new ticks.
describe('users/{uid}/episodeProgress/{id} with a stray field already stored', () => {
  const path = ['users', OWNER, 'episodeProgress', 'tv_1399'] as const;
  const tick = { tmdbId: 1399, mediaType: 'tv', seasons: { '2': { '1': { watched: true, watchedAt: serverTimestamp() } } } };
  const tvDb = () => testEnv.authenticatedContext('tv_dev1', { tv: true, ownerUid: OWNER, tvDeviceId: 'dev1' }).firestore();

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      // setDoc takes the dotted key literally, which is the broken shape.
      await setDoc(doc(ctx.firestore(), ...path), { tmdbId: 1399, seasons: {}, 'seasons.1.1': { watched: true } });
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'tvDevices', 'dev1'), { name: 'TV' });
    });
  });

  it('takes a new tick by merge, also one that adds mediaType', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), ...path), tick, { merge: true }));
  });

  it('lets the owner remove the stray field', async () => {
    await assertSucceeds(updateDoc(doc(ownerDb(), ...path), new FieldPath('seasons.1.1'), deleteField()));
  });

  it('refuses to change the stray field or add another, by merge or by full set', async () => {
    await assertFails(updateDoc(doc(ownerDb(), ...path), new FieldPath('seasons.1.1'), { watched: false }));
    await assertFails(setDoc(doc(ownerDb(), ...path), { junk: 'x' }, { merge: true }));
    await assertFails(setDoc(doc(ownerDb(), ...path), { ...tick, junk: 'x' }));
  });

  it('refuses an invalid mediaType on update', async () => {
    await assertFails(setDoc(doc(ownerDb(), ...path), { mediaType: 'lol' }, { merge: true }));
  });

  it('refuses another user and the owner\'s paired TV', async () => {
    await assertFails(setDoc(doc(otherDb(), ...path), tick, { merge: true }));
    await assertFails(setDoc(doc(tvDb(), ...path), tick, { merge: true }));
    await assertFails(setDoc(doc(tvDb(), 'users', OWNER, 'episodeProgress', 'tv_7'), { tmdbId: 7, seasons: {} }));
  });
});

describe('users/{uid}/notInterested/{id} field whitelist', () => {
  it('allows a valid notInterested write', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'notInterested', '603');
    await assertSucceeds(setDoc(ref, { tmdbId: 603, mediaType: 'movie', addedAt: serverTimestamp() }));
  });
  it('rejects a notInterested write with an unknown field', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'notInterested', '603');
    await assertFails(setDoc(ref, { tmdbId: 603, mediaType: 'movie', addedAt: serverTimestamp(), spam: 1 }));
  });
  // media-type doc-id migration sibling: mediaType was allowed but never value-checked.
  it('rejects a notInterested write with a garbage mediaType value', async () => {
    const ref = doc(ownerDb(), 'users', OWNER, 'notInterested', 'movie_603');
    await assertFails(setDoc(ref, { tmdbId: 603, mediaType: 'lol', addedAt: serverTimestamp() }));
  });
});

// isOwner / uid-match guard — these assert that an accidental removal of the
// owner check (so anyone could write any user's data) is caught. Each doc-shape
// is a *valid* doc, so the only thing that can fail the write is the auth guard.
describe('owner guard — unauthenticated writes are rejected', () => {
  it('rejects an unauthenticated watchlist write', async () => {
    const ref = doc(anonDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, validWatchlist()));
  });
  it('rejects an unauthenticated review write', async () => {
    const ref = doc(anonDb(), 'reviews', 'r1');
    await assertFails(setDoc(ref, validReview(OWNER)));
  });
  it('rejects an unauthenticated episodeProgress write', async () => {
    const ref = doc(anonDb(), 'users', OWNER, 'episodeProgress', '1399');
    await assertFails(setDoc(ref, validEpisodeProgress()));
  });
  it('rejects an unauthenticated notInterested write', async () => {
    const ref = doc(anonDb(), 'users', OWNER, 'notInterested', '603');
    await assertFails(setDoc(ref, validNotInterested()));
  });
});

describe('owner guard — non-owner writes are rejected', () => {
  it('rejects a non-owner writing to another user’s watchlist', async () => {
    const ref = doc(otherDb(), 'users', OWNER, 'watchlist', 'movie_603');
    await assertFails(setDoc(ref, validWatchlist()));
  });
  it('rejects a non-owner writing to another user’s episodeProgress', async () => {
    const ref = doc(otherDb(), 'users', OWNER, 'episodeProgress', '1399');
    await assertFails(setDoc(ref, validEpisodeProgress()));
  });
  it('rejects a non-owner writing to another user’s notInterested', async () => {
    const ref = doc(otherDb(), 'users', OWNER, 'notInterested', '603');
    await assertFails(setDoc(ref, validNotInterested()));
  });
  it('rejects a review whose uid is not the writer (forged authorship)', async () => {
    // Writer is 'other_uid' but the doc claims uid === OWNER. The create rule
    // requires request.resource.data.uid == request.auth.uid, so this must fail.
    const ref = doc(otherDb(), 'reviews', 'r1');
    await assertFails(setDoc(ref, validReview(OWNER)));
  });
});

// Positive control: the factory shapes used by the owner-guard tests above must
// themselves be schema-valid for the owner, so a guard-test rejection can only be
// the auth guard — not silent schema drift. If the field whitelist changes and a
// factory drifts, THIS block fails loudly rather than the guard tests passing for
// the wrong reason.
describe('owner guard — positive control (factory shapes are schema-valid)', () => {
  it('owner can write validWatchlist()', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'watchlist', 'movie_603'), validWatchlist()));
  });
  it('owner can write validReview()', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'reviews', 'r1'), validReview(OWNER)));
  });
  it('owner can write validEpisodeProgress()', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'episodeProgress', '1399'), validEpisodeProgress()));
  });
  it('owner can write validNotInterested()', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'notInterested', '603'), validNotInterested()));
  });
});

// BIN-20 — forged friends doc must not let any user self-grant read access to
// another user's private profile + friends-tier watchlist. The friends-create
// rule now requires a real pending request between the two parties.
describe('users/{uid}/friends/{targetUid} — forged-friendship guard', () => {
  const VICTIM = 'victim_uid';
  const ATTACKER = 'attacker_uid';

  function attackerDb() { return testEnv.authenticatedContext(ATTACKER).firestore(); }
  function victimDb() { return testEnv.authenticatedContext(VICTIM).firestore(); }

  // Seed with rules disabled so the setup itself can't be blocked by the rule
  // under test.
  async function seedRequest(toUid: string, fromUid: string) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', toUid, 'friendRequests', fromUid), {
        fromUid, fromDisplayName: 'Avsändare', sentAt: serverTimestamp(),
      });
    });
  }
  async function seedPrivateProfile(uid: string) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), {
        displayName: 'Offer', isPublic: false, defaultVisibility: 'private',
      });
    });
  }
  // BIN-1126: the friendRequests create rule reads the SENDER's own profile, so the
  // sender needs one before their write can be judged. Fields are passed in rather
  // than fixed, because whether they match the payload is the thing under test.
  async function seedSenderProfile(uid: string, fields: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), fields);
    });
  }

  it('attacker cannot forge friends/{attacker} on a victim who never requested them', async () => {
    // No pending request from VICTIM → ATTACKER exists.
    await assertFails(setDoc(
      doc(attackerDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: ATTACKER, since: serverTimestamp() },
    ));
  });

  it('without a (forged) friend link, attacker cannot read victim private profile', async () => {
    await seedPrivateProfile(VICTIM);
    await assertFails(getDoc(doc(attackerDb(), 'users', VICTIM)));
  });

  it('attacker cannot forge friends/{victim} on their OWN subtree without a request', async () => {
    // Owner-branch deny: attacker owns uid but no request from VICTIM exists.
    await assertFails(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friends', VICTIM),
      { uid: VICTIM, since: serverTimestamp() },
    ));
  });

  it('requester cannot self-write the friend doc — only the acceptor can (asymmetry)', async () => {
    // Request goes ATTACKER → VICTIM, so only users/VICTIM/friendRequests/ATTACKER
    // exists. ATTACKER writing users/VICTIM/friends/ATTACKER must still fail: the
    // owner branch needs VICTIM as auth uid, and the mirror branch needs
    // users/ATTACKER/friendRequests/VICTIM (absent). Pins the by-design asymmetry.
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(attackerDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: ATTACKER, since: serverTimestamp() },
    ));
  });

  it('legit accept (both sides) succeeds when an incoming request exists', async () => {
    // VICTIM is the acceptor here; ATTACKER name reused only as the requester.
    // Incoming request lives on the acceptor's side: users/{acceptor}/friendRequests/{requester}.
    await seedRequest(VICTIM, ATTACKER);
    // Owner-side write: acceptor (VICTIM) writes their own friends/{requester}.
    await assertSucceeds(setDoc(
      doc(victimDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: ATTACKER, since: serverTimestamp() },
    ));
    // Mirror write: acceptor (VICTIM) writes requester's friends/{acceptor}.
    await assertSucceeds(setDoc(
      doc(victimDb(), 'users', ATTACKER, 'friends', VICTIM),
      { uid: VICTIM, since: serverTimestamp() },
    ));
  });

  // BIN-1063 steg 2. `uid` speglar dokumentets eget id så en collection-group-
  // fråga kan hitta raden när motparten raderas: documentId() går inte att
  // filtrera på mot ett bart id, så utan fältet går raden inte att fråga efter.
  //
  // Pinningen prövas på BÅDA grenarna av create-regelns OR. Det är hela skälet
  // att OR:et är omslutet: `&&` binder hårdare än `||`, så ett tillägg utan
  // parentes hade gett `ägargren || (spegelgren && pin)` och släppt ägargrenen
  // förbi kontrollen helt. Faller bara ETT av de två nedan är det den buggen.
  it('friends: a missing uid is denied on the OWNER branch', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', VICTIM, 'friends', ATTACKER),
      { since: serverTimestamp() },
    ));
  });

  it('friends: a missing uid is denied on the MIRROR branch', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', ATTACKER, 'friends', VICTIM),
      { since: serverTimestamp() },
    ));
  });

  // Det farliga tillståndet är inte ett SAKNAT fält utan ett som PEKAR FEL: en
  // framtida radering följer fältet, så ett värde som säger någon annans uid
  // hade fått en levande användares rad att städas bort som kollateral.
  it('friends: a uid that disagrees with the document id is denied', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: VICTIM, since: serverTimestamp() },
    ));
  });

  it('friendRequestsSent: the sender writes their own row with the recipient as uid', async () => {
    await assertSucceeds(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friendRequestsSent', VICTIM),
      { uid: VICTIM, sentAt: serverTimestamp() },
    ));
  });

  // BIN-1119's fifth question, asked of the two neighbouring collections and
  // answered here rather than only in prose. `uid` is pinned to the document id in
  // both, so the timestamp was the one key whose value was free — and it carried no
  // type check, which is what let the whole payload ride in it.
  it('friends: a since that is not a timestamp is denied', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: ATTACKER, since: 'x'.repeat(1000) },
    ));
  });

  it('friendRequestsSent: a sentAt that is not a timestamp is denied', async () => {
    await assertFails(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friendRequestsSent', VICTIM),
      { uid: VICTIM, sentAt: 'x'.repeat(1000) },
    ));
  });

  it('friendRequestsSent: a missing uid is denied', async () => {
    await assertFails(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friendRequestsSent', VICTIM),
      { sentAt: serverTimestamp() },
    ));
  });

  it('friendRequestsSent: a uid that disagrees with the document id is denied', async () => {
    await assertFails(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friendRequestsSent', VICTIM),
      { uid: ATTACKER, sentAt: serverTimestamp() },
    ));
  });

  // #4:s villkor i BIN-1063:s panel. Spegel-grenen låter acceptorn skapa ett
  // dokument under MOTPARTENS träd. Utan nyckelbegränsning kan den fyllas med
  // vad som helst upp till dokumentgränsen — på motpartens lagring, och rakt in
  // i motpartens GDPR-export, som kopierar varje fält ordagrant.
  it('friends: an extra key is denied on the MIRROR branch', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', ATTACKER, 'friends', VICTIM),
      { uid: VICTIM, since: serverTimestamp(), payload: 'x'.repeat(1000) },
    ));
  });

  it('friends: an extra key is denied on the OWNER branch', async () => {
    await seedRequest(VICTIM, ATTACKER);
    await assertFails(setDoc(
      doc(victimDb(), 'users', VICTIM, 'friends', ATTACKER),
      { uid: ATTACKER, since: serverTimestamp(), payload: 'x' },
    ));
  });

  it('friendRequestsSent: an extra key is denied', async () => {
    await assertFails(setDoc(
      doc(attackerDb(), 'users', ATTACKER, 'friendRequestsSent', VICTIM),
      { uid: VICTIM, sentAt: serverTimestamp(), payload: 'x' },
    ));
  });

  // BIN-1106. The sibling branch step 2 never reached: a stranger could write a
  // document of any shape into the RECIPIENT's tree, up to Firestore's document
  // ceiling — on their storage, and verbatim into their GDPR export, which copies
  // every field as it finds it.
  //
  // The seed is what keeps this test about `hasOnly`. BIN-1126 put an identity
  // comparison EARLIER in the same `&&` chain, and that comparison reads the
  // sender's own profile — which `clearFirestore()` guarantees is absent unless a
  // test seeds it. A missing document makes the comparison deny, so without this
  // line the write is refused before `hasOnly` is ever reached: the test stays green
  // while the key allowlist it was written to protect could be deleted outright.
  it('friendRequests: an extra key is denied', async () => {
    await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
    await assertFails(setDoc(
      doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER),
      {
        fromUid: ATTACKER,
        fromDisplayName: 'A',
        fromPhotoURL: null,
        fromUsername: 'a',
        sentAt: serverTimestamp(),
        payload: 'x'.repeat(1000),
      },
    ));
  });

  // The other half, and the one a too-narrow key list would have broken: the exact
  // payload sendFriendRequest builds must still go through. Without this, a rule
  // that denied every real friend request would look correct.
  //
  // BIN-1126 added the sender profile to this test's setup. The create rule now
  // compares the identity fields against the sender's own `users/{uid}` document, so
  // the payload can only be judged against a sender who has one — which every
  // signed-in account does, since `ensureUserProfile` writes it at sign-in.
  it('friendRequests: the payload sendFriendRequest actually writes is allowed', async () => {
    await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
    await assertSucceeds(setDoc(
      doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER),
      {
        fromUid: ATTACKER,
        fromDisplayName: 'A',
        fromPhotoURL: null,
        fromUsername: 'a',
        sentAt: serverTimestamp(),
      },
    ));
  });

  // ---- BIN-1129: a blocked sender cannot send ----
  describe('friendRequests and blocking (BIN-1129)', () => {
    const validPayload = () => ({
      fromUid: ATTACKER,
      fromDisplayName: 'A',
      fromPhotoURL: null,
      fromUsername: 'a',
      sentAt: serverTimestamp(),
    });

    it('a sender the recipient has blocked is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', VICTIM, 'blocked', ATTACKER), { blockedAt: serverTimestamp() });
      });
      await assertFails(setDoc(doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER), validPayload()));
    });

    it('a block on somebody else does not stop this sender', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', VICTIM, 'blocked', 'someone_else'), { blockedAt: serverTimestamp() });
      });
      await assertSucceeds(setDoc(doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER), validPayload()));
    });

    // The direction matters: the SENDER having blocked the recipient is the
    // sender's own choice and says nothing about whether the recipient wants it.
    it('the sender having blocked the recipient does not stop the request', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users', ATTACKER, 'blocked', VICTIM), { blockedAt: serverTimestamp() });
      });
      await assertSucceeds(setDoc(doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER), validPayload()));
    });
  });

  // ---- BIN-1119: value bounds ----
  //
  // `hasOnly` above caps the NUMBER of keys, never how much may sit inside them. A
  // signed-in stranger could still fill a document toward Firestore's ceiling in the
  // recipient's tree — on their storage, and verbatim into their GDPR export.
  //
  // The limits are the same ones `isValidPublicProfile` already applies to the same
  // quantities. Each case below writes one over-long field and leaves the rest at a
  // legitimate value, so a failure names which bound broke.
  describe('friendRequests value bounds (BIN-1119)', () => {
    function payload(over: Record<string, unknown> = {}) {
      return {
        fromUid: ATTACKER,
        fromDisplayName: 'A',
        fromPhotoURL: null,
        fromUsername: 'a',
        sentAt: serverTimestamp(),
        ...over,
      };
    }
    async function write(over: Record<string, unknown> = {}) {
      return setDoc(
        doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER),
        payload(over),
      );
    }

    it('an over-long fromDisplayName is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'x'.repeat(81), username: 'a' });
      await assertFails(write({ fromDisplayName: 'x'.repeat(81) }));
    });

    it('an over-long fromPhotoURL is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await assertFails(write({ fromPhotoURL: 'x'.repeat(501) }));
    });

    it('an over-long fromUsername is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'y'.repeat(21) });
      await assertFails(write({ fromUsername: 'y'.repeat(21) }));
    });

    // sentAt carried no type check at all, which made every bound above pointless:
    // the key was allowed by `hasOnly`, so the whole payload could ride in it.
    it('a sentAt that is not a timestamp is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await assertFails(write({ sentAt: 'x'.repeat(1000) }));
    });

    // A bound with only an over-long negative case is satisfied by an off-by-one:
    // narrowing `<= N` to `< N` denies a legitimate value at exactly N and no test
    // notices, because nothing writes one. Each bound therefore gets its own
    // at-the-limit positive, not just the first.
    it('a name at exactly the limit is allowed', async () => {
      const atLimit = 'x'.repeat(80);
      await seedSenderProfile(ATTACKER, { displayName: atLimit, username: 'a' });
      await assertSucceeds(write({ fromDisplayName: atLimit }));
    });

    it('a username at exactly the limit is allowed', async () => {
      // 20 characters, and shaped so the username rules would accept it too — a
      // value the app can really hold, not just one of the right length.
      const atLimit = 'a'.repeat(19) + 'b';
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: atLimit });
      await assertSucceeds(write({ fromUsername: atLimit }));
    });

    it('a photo URL at exactly the limit is allowed', async () => {
      const atLimit = 'h'.repeat(500);
      await seedSenderProfile(ATTACKER, { displayName: 'A', username: 'a' });
      await assertSucceeds(write({ fromPhotoURL: atLimit }));
    });
  });

  // ---- BIN-1126: the sender may not present someone else's identity ----
  //
  // The rule bound the sender's uid but never their presentation, so a request could
  // arrive — in the pending list and on the recipient's lock screen — wearing any
  // name and username. Reviews, comments and reactions were already bound this way;
  // friend requests were the collection left out.
  //
  // Letting the UI look the sender up INSTEAD of binding the write was weighed and
  // rejected: the `publicProfiles` read rule is gated on visibility and the two
  // parties are by definition not friends yet, so for a private sender that lookup
  // returns nothing and the UI falls back to the stored field — the very field this
  // rule makes trustworthy.
  describe('friendRequests identity binding (BIN-1126)', () => {
    async function write(over: Record<string, unknown> = {}) {
      return setDoc(
        doc(attackerDb(), 'users', VICTIM, 'friendRequests', ATTACKER),
        {
          fromUid: ATTACKER,
          fromDisplayName: 'Attacker',
          fromPhotoURL: null,
          fromUsername: 'attacker',
          sentAt: serverTimestamp(),
          ...over,
        },
      );
    }

    it('a fromDisplayName that is not the sender\'s own is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'Attacker', username: 'attacker' });
      await assertFails(write({ fromDisplayName: 'Malin' }));
    });

    it('a fromUsername that is not the sender\'s own is denied', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'Attacker', username: 'attacker' });
      await assertFails(write({ fromUsername: 'malin' }));
    });

    it('the sender\'s own identity is allowed', async () => {
      await seedSenderProfile(ATTACKER, { displayName: 'Attacker', username: 'attacker' });
      await assertSucceeds(write());
    });

    // The client sends null when the profile carries no name; the placeholder that
    // stands in for it lives on the read path.
    it('a null name from a profile with no name is allowed', async () => {
      await seedSenderProfile(ATTACKER, { username: 'attacker' });
      await assertSucceeds(write({ fromDisplayName: null }));
    });

    it('a name is denied when the sender\'s profile carries none', async () => {
      await seedSenderProfile(ATTACKER, { username: 'attacker' });
      await assertFails(write({ fromDisplayName: 'Malin' }));
    });

    // Pins the SENTINEL the helper defaults an absent field to, not just the
    // comparison around it. With `null` as that default, an absent profile name
    // matches only a null payload; change the default to any other falsy value and
    // a payload carrying that value silently becomes "your own identity". Nothing
    // else in the suite writes an empty string against an absent field, so the
    // change passed 445/445 before this case existed.
    it('an empty name is denied when the sender\'s profile carries none', async () => {
      await seedSenderProfile(ATTACKER, { username: 'attacker' });
      await assertFails(write({ fromDisplayName: '' }));
    });
  });
});

// BIN-49 — report creation is locked to the submitReport callable. The old
// BIN-25 rules throttle gated per *batch*, so a writeBatch of N report-creates +
// 1 throttle write let all N through. The create rule is now `if false`: clients
// can't write reports OR their throttle directly; only the server-authoritative
// callable (Admin SDK, which bypasses rules) can, enforcing a transactional
// per-uid cooldown the client can't pack into a batch.
describe('reports create locked to submitReport callable (BIN-49)', () => {
  function validReport() {
    return {
      reporterUid: OWNER, targetType: 'review', targetId: 'rev1',
      targetOwnerUid: 'other_uid', reason: 'spam', status: 'open',
      createdAt: serverTimestamp(),
    };
  }
  function throttleRef(db: ReturnType<typeof ownerDb>) {
    return doc(db, 'users', OWNER, 'reportMeta', 'throttle');
  }

  it('a plain client create is rejected (rule is `if false`)', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'reports', 'rep1'), validReport()));
  });

  it('the old batch-bypass (report + throttle in one batch) is rejected', async () => {
    // This is the exact vector BIN-49 closes: stamping the throttle in the same
    // batch no longer satisfies any create condition — there is none.
    const db = ownerDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'reports', 'rep1'), validReport());
    batch.set(throttleRef(db), { lastReportAt: serverTimestamp() });
    await assertFails(batch.commit());
  });

  it('a multi-report batch (the abuse case) is rejected', async () => {
    const db = ownerDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'reports', 'rep1'), validReport());
    batch.set(doc(db, 'reports', 'rep2'), validReport());
    batch.set(doc(db, 'reports', 'rep3'), validReport());
    batch.set(throttleRef(db), { lastReportAt: serverTimestamp() });
    await assertFails(batch.commit());
  });
});

describe('users/{uid}/reportMeta throttle write rule (BIN-49 locked)', () => {
  it('owner can NO LONGER write their throttle directly (server-only now)', async () => {
    // Previously allowed (BIN-25). Now create/update is `if false` — only the
    // submitReport callable stamps it, so a client can't reset its own cooldown.
    await assertFails(setDoc(
      doc(ownerDb(), 'users', OWNER, 'reportMeta', 'throttle'),
      { lastReportAt: serverTimestamp() },
    ));
  });
  it('non-owner cannot write another user throttle either', async () => {
    await assertFails(setDoc(
      doc(otherDb(), 'users', OWNER, 'reportMeta', 'throttle'),
      { lastReportAt: serverTimestamp() },
    ));
  });
  it('owner can still delete their throttle (deleteAccount cascade)', async () => {
    // Seed via the admin context (bypasses rules), then delete as the owner.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'reportMeta', 'throttle'),
        { lastReportAt: serverTimestamp() });
    });
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'reportMeta', 'throttle')));
  });
  it('non-owner cannot delete another user throttle', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'reportMeta', 'throttle'),
        { lastReportAt: serverTimestamp() });
    });
    await assertFails(deleteDoc(doc(otherDb(), 'users', OWNER, 'reportMeta', 'throttle')));
  });
});

// BIN-509: anonymous participant ids always come from generateSecureToken() →
// exactly 32 lowercase-hex chars. The rules gate anon slots to that shape (so a
// ghost slot can't be pre-planted on a real uid's path), so these tests must use
// real token-shaped ids for the anon allow-paths, and can use non-token ids
// (uid-shaped) to prove the shape guard denies pre-planting.
const ANON1 = '0123456789abcdef0123456789abcdef';
const ANON2 = 'fedcba9876543210fedcba9876543210';
const ANON_UNSEEDED = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; // token-shaped, never seeded

// BIN-1165 — the session DOCUMENT's own hostName bound. Before this, the create and
// update branches bound only WHO writes (`hostUid`), never the label's content, on a
// document that is `allow read: if true`.
//
// ATTRIBUTION. A denial test that fails an earlier clause in the same &&-chain proves
// nothing about the clause it names (the BIN-1127 lesson). Each hostName denial test
// below therefore writes as `ownerDb()` against `validSession()`'s `hostUid: OWNER`, so
// `hostUid == request.auth.uid` passes and only the type or length clause can be what
// denies. The last test in the block is the deliberate exception and says so in its own
// name — it is about the `hostUid` clause, not about hostName.
// Mirrors createSession's write shape in src/lib/firebase/sessions.ts. Derive it
// rather than trusting this list:
//   sed -n '/addDoc(collection(db, .sessions.)/,/});/p' src/lib/firebase/sessions.ts
// Shared by the BIN-1165 and BIN-1175 blocks below.
function validSession(overrides: Record<string, unknown> = {}) {
  return {
    hostUid: OWNER,
    hostName: 'Filmkvall',
    groupId: null,
    config: { providers: [] },
    status: 'active',
    candidates: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 3600 * 1000)),
    ...overrides,
  };
}

describe('sessions/{id} — hostName typ- och längdtak (BIN-1165)', () => {
  // A STRING that only breaks the length clause — never a wrong type, so the two
  // halves of the clause stay separately attributable.
  const TOO_LONG = 'x'.repeat(81);

  it('host can create a session with a normal hostName', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_ok'), validSession()));
  });

  it('create is denied when hostName exceeds the bound', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_long'),
      validSession({ hostName: TOO_LONG }),
    ));
  });

  // The bound is inclusive, and nothing else in this block would notice if it stopped
  // being: a `<= 80` → `< 80` mutation only ever rejects a legitimate label, so every
  // deny test stays green. One per branch, since the two are independent
  // `allow` statements.
  const AT_LIMIT = 'x'.repeat(80);

  it('create is allowed when hostName is exactly at the bound', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's_edge'),
      validSession({ hostName: AT_LIMIT }),
    ));
  });

  it('update is allowed when hostName is exactly at the bound', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_edge_upd'), validSession()));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_edge_upd'),
      { hostName: AT_LIMIT, updatedAt: serverTimestamp() },
    ));
  });

  // The `is string` half needs BOTH of these, and the pair is the whole point.
  //
  // A NUMBER is denied even without the type clause: `.size()` on a number errors, and
  // an erroring rule denies. So the number case alone cannot pin `is string` — a
  // mutation run on 2026-09-12 neutralised that clause and the suite stayed green.
  //
  // A LIST is the case that does pin it. A list HAS `.size()`, so with the type clause
  // gone `size() <= 80` would bound the element COUNT instead of a string's length, and
  // `hostName: [<80 long strings>]` would be accepted onto a document that is
  // `allow read: if true`. Found by the security review's own probe against the
  // neutralised rule, not by this suite — which is why the case exists now.
  it('create is denied when hostName is a number', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_num'),
      validSession({ hostName: 42 }),
    ));
  });

  const LIST_HOSTNAME = ['x'.repeat(500), 'y'.repeat(500)];

  it('create is denied when hostName is a list that satisfies the length bound', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_list'),
      validSession({ hostName: LIST_HOSTNAME }),
    ));
  });

  // The update branch needs its OWN list case, not just the create one. The security
  // review measured the gap: with only the create test, removing `is string` from the
  // UPDATE branch alone left the whole suite green — the same one-branch-at-a-time
  // regression BIN-1153 was filed about, on this very block, and the comment in
  // firestore.rules claims a denial test per branch is what holds these clauses.
  it('update is denied when hostName is changed to a list that satisfies the length bound', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_list_upd'), validSession()));
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's_list_upd'),
      { hostName: LIST_HOSTNAME, updatedAt: serverTimestamp() },
    ));
  });

  // The branch BIN-1153's test review named: a requirement can be removed from the
  // update branch alone while the whole suite stays green. The document is seeded
  // through the REAL create branch, not an admin bypass, so the update is a genuine
  // merge against an existing doc.
  it('update is denied when hostName is changed to one over the bound', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_upd'), validSession()));
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's_upd'),
      { hostName: TOO_LONG, updatedAt: serverTimestamp() },
    ));
  });

  it('update that patches hostName within the bound is allowed', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_rename'), validSession()));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_rename'),
      { hostName: 'Nytt namn', updatedAt: serverTimestamp() },
    ));
  });

  // The clause is UNCONDITIONAL on update, so the patches that never mention
  // hostName are the ones that would break if `request.resource.data` were the patch
  // rather than the merged document. These two shapes mirror the session patches in
  // src/lib/firebase/sessions.ts; which of them the app reaches today is a separate
  // question, and the command answers it rather than a sentence here:
  //   git grep -n "setSessionCandidates(\|setSessionStatus(" -- src functions
  it('update that never touches hostName still succeeds (candidates patch)', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_cand'), validSession()));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_cand'),
      { candidates: [{ tmdbId: 603, mediaType: 'movie' }], updatedAt: serverTimestamp() },
    ));
  });

  it('update that never touches hostName still succeeds (status patch)', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_stat'), validSession()));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_stat'),
      { status: 'resolved', updatedAt: serverTimestamp() },
    ));
  });

  it('a non-host cannot create a session claiming another uid as host', async () => {
    await assertFails(setDoc(
      doc(otherDb(), 'sessions', 's_spoof'),
      validSession(),
    ));
  });
});

// BIN-1175 — the session document's SHAPE. Before this, the update branch bound only
// who writes, so the current host could re-point `hostUid` at another account and
// write any key of any type onto a document that is `allow read: if true`.
describe('sessions/{id} — nyckelmängd, typer och oföränderliga fält (BIN-1175)', () => {
  async function seeded(id: string) {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', id), validSession()));
    return doc(ownerDb(), 'sessions', id);
  }

  it('host cannot re-point hostUid to another account', async () => {
    const ref = await seeded('s_repoint');
    await assertFails(updateDoc(ref, { hostUid: 'other_uid', updatedAt: serverTimestamp() }));
  });

  it('host cannot delete hostUid', async () => {
    const ref = await seeded('s_delhost');
    await assertFails(updateDoc(ref, { hostUid: deleteField(), updatedAt: serverTimestamp() }));
  });

  it.each([
    ['config', { providers: [8] }],
    ['createdAt', Timestamp.fromDate(new Date(0))],
    ['expiresAt', Timestamp.fromDate(new Date(Date.now() + 365 * 24 * 3600 * 1000))],
  ])('update cannot change %s', async (field, value) => {
    const ref = await seeded(`s_immut_${field}`);
    await assertFails(updateDoc(ref, { [field]: value, updatedAt: serverTimestamp() }));
  });

  // groupId may be cleared but never re-pointed. The unlink patch mirrors deleteGroup's
  // batch.update in src/lib/firebase/groups.ts, which runs before the group's own
  // deletes — refusing it would stop a host from deleting a group they started a
  // session in.
  it('host can unlink groupId the way deleteGroup does', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_unlink'), validSession({ groupId: 'g1' })));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_unlink'),
      { status: 'expired', groupId: null, updatedAt: serverTimestamp() },
    ));
  });

  // candidates and status are type-checked on update only when the write changes them,
  // so a row stored with a bad value in one (past the rules) can still be patched in
  // the other. Seeded with rules disabled, since the create branch refuses that shape.
  it('a row with a malformed status still accepts a candidates patch', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sessions', 's_bad_status'), validSession({ status: 1 }));
    });
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_bad_status'),
      { candidates: [{ tmdbId: 603, mediaType: 'movie' }], updatedAt: serverTimestamp() },
    ));
  });

  it('a row with malformed candidates still accepts a status patch', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sessions', 's_bad_cand'), validSession({ candidates: 'x' }));
    });
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_bad_cand'),
      { status: 'resolved', updatedAt: serverTimestamp() },
    ));
  });

  // A group-started session keeps its groupId through every ordinary patch; this is
  // the path GroupPageClient's startSession takes before setSessionCandidates.
  it('a group-started session still accepts a candidates patch', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_group_cand'), validSession({ groupId: 'g1' })));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's_group_cand'),
      { candidates: [{ tmdbId: 603, mediaType: 'movie' }], updatedAt: serverTimestamp() },
    ));
  });

  it('host cannot re-point groupId to another group', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_regroup'), validSession({ groupId: 'g1' })));
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's_regroup'),
      { groupId: 'g2', updatedAt: serverTimestamp() },
    ));
  });

  it('host cannot delete groupId', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_delgroup'), validSession({ groupId: 'g1' })));
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's_delgroup'),
      { groupId: deleteField(), updatedAt: serverTimestamp() },
    ));
  });

  it('create is denied when it carries an unknown key', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_extra_create'),
      validSession({ extra: 'x' }),
    ));
  });

  it('update is denied when it adds an unknown key', async () => {
    const ref = await seeded('s_extra_update');
    await assertFails(updateDoc(ref, { extra: 'x', updatedAt: serverTimestamp() }));
  });

  it.each([
    ['groupId', 42],
    ['config', 'providers'],
    ['status', 1],
    ['candidates', 'not-a-list'],
    ['createdAt', 'yesterday'],
    ['updatedAt', 'now'],
    ['expiresAt', 'next week'],
  ])('create is denied when %s has the wrong type', async (field, value) => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', `s_type_create_${field}`),
      validSession({ [field]: value }),
    ));
  });

  it.each([
    ['candidates', 'not-a-list'],
    ['status', 1],
    ['updatedAt', 'now'],
  ])('update is denied when %s is changed to the wrong type', async (field, value) => {
    const ref = await seeded(`s_type_update_${field}`);
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp(), [field]: value };
    await assertFails(updateDoc(ref, patch));
  });

  // A group-started session writes a string groupId; the fixture's null covers the
  // other half of that clause.
  it('host can create a group-started session', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's_group'),
      validSession({ groupId: 'g1' }),
    ));
  });

  // The ordinary host flow end to end: create, rename, set candidates, end. The
  // single-field patches mirror setSessionCandidates and setSessionStatus.
  it('a normal host flow still succeeds', async () => {
    const ref = await seeded('s_flow');
    await assertSucceeds(updateDoc(ref, { hostName: 'Fredagsfilm', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref, {
      candidates: [{ tmdbId: 603, mediaType: 'movie' }],
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(ref, { status: 'resolved', updatedAt: serverTimestamp() }));
  });

  // This is about the existing host clause, and asserts the new clauses did not open a
  // path for someone else.
  it('a non-host still cannot update the session', async () => {
    await seeded('s_nonhost');
    await assertFails(updateDoc(
      doc(otherDb(), 'sessions', 's_nonhost'),
      { status: 'resolved', updatedAt: serverTimestamp() },
    ));
  });

  // BIN-1165's push gate: a row stored with an over-bound hostName — written before
  // that clause, or past the rules — refuses every update, because the update branch
  // checks hostName on the merged document. This change does not alter that: the
  // hostName clause is untouched, so the answer is the same before and after it.
  it('a legacy row with an over-bound hostName refuses a candidates patch', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sessions', 's_legacy'), validSession({ hostName: 'x'.repeat(81) }));
    });
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's_legacy'),
      { candidates: [{ tmdbId: 603, mediaType: 'movie' }], updatedAt: serverTimestamp() },
    ));
  });
});

// BIN-1301 — the session's lifetime is bounded on create. Every denial below writes as
// the host against validSession(), so hostUid, the key set and the types all pass and
// only the named timestamp clause can be what denies.
describe('sessions/{id} — livstid på create (BIN-1301)', () => {
  const DAY = 24 * 3600 * 1000;
  const inDays = (d: number) => Timestamp.fromDate(new Date(Date.now() + d * DAY));

  it('the app write shape passes: server createdAt, expiresAt 7 days out', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'sessions', 's_life_ok'), validSession()));
  });

  // A host device whose clock runs a few hours fast still gets its session.
  it('expiresAt 7 days plus hours of clock drift passes', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's_life_skew'),
      validSession({ expiresAt: inDays(7.5) }),
    ));
  });

  it('expiresAt 30 days out is denied', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_life_30d'),
      validSession({ expiresAt: inDays(30) }),
    ));
  });

  it('expiresAt just past the 8-day ceiling is denied', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_life_8d'),
      validSession({ expiresAt: inDays(8.1) }),
    ));
  });

  it('expiresAt in the past is denied', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_life_past'),
      validSession({ expiresAt: inDays(-1) }),
    ));
  });

  // The sweep counts 7 days from createdAt, so a client-chosen createdAt would let a
  // host move that clock.
  it('a client-set createdAt is denied', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's_life_created'),
      validSession({ createdAt: Timestamp.fromDate(new Date(Date.now() + 30 * DAY)) }),
    ));
  });
});

// BIN-24 — Tillsammans participant uid anti-spoof. Anonymous participation stays
// allowed (uid null), but a signed-in writer may only set their OWN uid, and an
// anonymous writer may not carry a non-null uid (identity misattribution).
// BIN-509 tightened the contract: signed-in participants are keyed pid == uid
// (the client always writes pid = uid when authed), so these fixtures use
// pid == OWNER rather than an arbitrary 'p1'.
describe('sessions/{id}/participants — uid anti-spoof (BIN-24)', () => {
  function validParticipant(uid: string | null) {
    return {
      uid, displayName: 'Spelare', providers: [], vetoRemaining: 1,
      isHost: false, joinedAt: serverTimestamp(), lastActiveAt: serverTimestamp(),
    };
  }
  it('signed-in user can create their participant slot (pid == uid)', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      validParticipant(OWNER),
    ));
  });
  it('signed-in user cannot spoof another uid', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      validParticipant('someone_else'),
    ));
  });
  it('anonymous user can create a participant with uid null', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(null),
    ));
  });
  it('anonymous user cannot carry a non-null uid', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(OWNER),
    ));
  });
  it('a different signed-in user cannot update another participant doc', async () => {
    // OWNER creates their slot (pid == uid == OWNER); other_uid then tries to
    // touch it. pid != other_uid AND merged uid stays OWNER → both the path
    // binding and the uid-field guard deny.
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      validParticipant(OWNER),
    ));
    await assertFails(updateDoc(
      doc(otherDb(), 'sessions', 's1', 'participants', OWNER),
      { lastActiveAt: serverTimestamp() },
    ));
  });
});

// BIN-509 — participant slot path binding. A signed-in writer's slot is bound
// to pid == auth.uid; anon slots (uid null before AND after) are writable by
// any link-holder (token-trust model, accepted deviation) but can never be
// claimed by or stripped from a signed-in identity.
describe('sessions/{id}/participants — slot hijack (BIN-509)', () => {
  function validParticipant(uid: string | null) {
    return {
      uid, displayName: 'Spelare', providers: [], vetoRemaining: 1,
      isHost: false, joinedAt: serverTimestamp(), lastActiveAt: serverTimestamp(),
    };
  }
  it('signed-in user cannot create a slot at a foreign pid even with their own uid', async () => {
    // The BIN-509 hole: uid-field check passed (field is "honest") while the
    // PATH pointed at someone else's slot.
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', 'someone_elses_pid'),
      validParticipant(OWNER),
    ));
  });
  it('signed-in user cannot take over an existing anon slot with their identity', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(null),
    ));
    await assertFails(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(OWNER),
    ));
  });
  it('anon caller cannot PRE-PLANT a ghost slot at a real uid\'s path (BIN-509 sec-review)', async () => {
    // The blocking exploit: an attacker seeds participants/{victimUid} with
    // uid:null BEFORE the victim joins (uids are enumerable via public
    // usernames/{name}); a forged vote under that key would later read as the
    // victim's own. The anonShapedPid(pid) gate blocks the ghost-slot create:
    // a real uid is 28-char base62, never 32-char hex.
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', 'victim_real_uid'),
      validParticipant(null),
    ));
    // Even a signed-in attacker can't plant an anon ghost at a foreign path.
    await assertFails(setDoc(
      doc(otherDb(), 'sessions', 's1', 'participants', 'victim_real_uid'),
      validParticipant(null),
    ));
  });
  it('anonymous caller cannot strip a signed-in slot down to uid null', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      validParticipant(OWNER),
    ));
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', OWNER),
      validParticipant(null),
    ));
  });
  it('anon slot stays writable by an anon caller (activity update)', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(null),
    ));
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { lastActiveAt: serverTimestamp(), vetoRemaining: 0 },
    ));
  });
  it('signed-in caller may update an anon slot as long as uid stays null (mid-session login)', async () => {
    // Joined logged-out (slot = random token, uid null), then logged in: their
    // stored participantId still points at the anon slot. Same trust class as
    // anon-writes-anon — allowed, as long as the slot is never claimed.
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      validParticipant(null),
    ));
    await assertSucceeds(updateDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', ANON1),
      { lastActiveAt: serverTimestamp() },
    ));
  });
});

// BIN-540 — participant field VALUE validation. `vetoRemaining` and `isHost`
// were listed in the hasOnly() key contract but never value-checked, so any
// link-holder could grant themselves unlimited vetoes or write junk types.
describe('sessions/{id}/participants — vetoRemaining/isHost values (BIN-540)', () => {
  function participant(overrides: Record<string, unknown> = {}) {
    return {
      uid: null, displayName: 'Spelare', providers: [], vetoRemaining: 1,
      isHost: false, joinedAt: serverTimestamp(), lastActiveAt: serverTimestamp(),
      ...overrides,
    };
  }
  it('rejects a create with vetoRemaining above the 1-veto budget', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 99 }),
    ));
  });
  it('rejects a create with negative vetoRemaining', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: -1 }),
    ));
  });
  it('rejects a non-int vetoRemaining', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 'many' }),
    ));
  });
  it('rejects a non-bool isHost', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ isHost: 'yes' }),
    ));
  });
  it('rejects re-granting a spent veto (0 → 1) on update', async () => {
    // The real abuse: veto is a once-per-session budget, spent by recordSwipe
    // writing vetoRemaining: 0. Going back up is not a legitimate flow.
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 0 }),
    ));
    // 1 is INSIDE the allowed range, so only the spend-down ratchet can stop
    // this — the range check alone lets a spent slot re-arm itself forever.
    await assertFails(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 1 },
    ));
    // Out-of-range re-grant stays blocked too (range check).
    await assertFails(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 5 },
    ));
    // Rewriting the spent value is still fine (heartbeats re-send the field).
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 0, lastActiveAt: serverTimestamp() },
    ));
  });
  it('rejects promoting yourself to host after create', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ isHost: false }),
    ));
    await assertFails(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { isHost: true },
    ));
  });
  it('rejects demoting an existing host slot', async () => {
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      participant({ uid: OWNER, isHost: true }),
    ));
    await assertFails(updateDoc(
      doc(ownerDb(), 'sessions', 's1', 'participants', OWNER),
      { isHost: false },
    ));
  });
  it('still allows the real flows: join with 1 veto, then spend it', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 1 }),
    ));
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 0, lastActiveAt: serverTimestamp() },
    ));
  });

  // Security Architect panel, 2026-07-20. The two guards above are only half a
  // fix: a slot can ALREADY hold junk, because the pre-BIN-540 rule validated
  // no values at all and the anon write-gate lets any link-holder write another
  // anon participant's slot. Comparing an int against a stored string is a TYPE
  // ERROR, which fails the whole allow expression — so shipping BIN-540 without
  // these guards would let a hostile link-holder plant a value TODAY that
  // permanently bricks a victim's slot the moment the rule deploys. The seeds
  // below therefore bypass the rules (withSecurityRulesDisabled), exactly as a
  // pre-fix client could have.
  it('a slot carrying a junk vetoRemaining is still writable by its owner', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`sessions/s1/participants/${ANON1}`).set({
        uid: null, displayName: 'Offer', providers: [],
        vetoRemaining: 'many', isHost: false,
      });
    });
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 0, lastActiveAt: serverTimestamp() },
    ));
  });

  it('a slot with NO isHost field is still writable by its owner', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`sessions/s1/participants/${ANON1}`).set({
        uid: null, displayName: 'Offer', providers: [], vetoRemaining: 1,
      });
    });
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { isHost: false, lastActiveAt: serverTimestamp() },
    ));
  });

  it('a slot carrying a JUNK-TYPED isHost is healed to false by its owner', async () => {
    // .get('isHost', false) only defaults an ABSENT key — a present 'yes' comes
    // back as-is, so a plain equality would deny every future write and brick
    // the slot. planJoinFields writes isHost:false to heal; the rule must accept
    // that when the stored value isn't a bool.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`sessions/s1/participants/${ANON1}`).set({
        uid: null, displayName: 'Offer', providers: [], vetoRemaining: 1, isHost: 'yes',
      });
    });
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { isHost: false, lastActiveAt: serverTimestamp() },
    ));
  });

  it('a junk-typed isHost slot may only heal to false, never true (no self-promotion)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`sessions/s1/participants/${ANON1}`).set({
        uid: null, displayName: 'Offer', providers: [], vetoRemaining: 1, isHost: 'yes',
      });
    });
    await assertFails(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { isHost: true, lastActiveAt: serverTimestamp() },
    ));
  });

  it('an isHost-less slot still cannot be promoted to host', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(`sessions/s1/participants/${ANON1}`).set({
        uid: null, displayName: 'Offer', providers: [], vetoRemaining: 1,
      });
    });
    await assertFails(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { isHost: true },
    ));
  });

  // R3 (same panel): joinSession used to merge `vetoRemaining: 1` on EVERY
  // call, so re-opening a session on a second device after spending the veto
  // was denied by the ratchet and locked the user out of a session they were
  // already in. sessions.ts now omits the field on a rejoin — this pins the
  // rule side of that contract.
  it('a rejoin that omits vetoRemaining is allowed on a spent slot', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 1 }),
    ));
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 0, lastActiveAt: serverTimestamp() },
    ));
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { uid: null, displayName: 'Spelare', providers: [], lastActiveAt: serverTimestamp() },
      { merge: true },
    ));
  });

  it('a rejoin may NOT re-arm the veto by writing vetoRemaining back to 1', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 1 }),
    ));
    await assertSucceeds(updateDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      { vetoRemaining: 0, lastActiveAt: serverTimestamp() },
    ));
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ vetoRemaining: 1 }),
      { merge: true },
    ));
  });
});

// BIN-509 — swipe vote binding. Signed-in votes are bound to the caller's own
// key (forgeable by NO ONE); anon-slot votes are add-only single-key writes
// verified against the participant doc (uid == null), so a signed-in
// participant's vote can't be forged even by an anonymous caller. Wholesale
// votes-map replacement (veto-storm / fabricated match) is impossible.
// HONESTY SCOPE: one link-holder CAN still forge another ANONYMOUS
// participant's single vote — accepted deviation (rules cannot authenticate an
// unauthenticated caller), see .claude/rules/accepted-deviations.md.
describe('sessions/{id}/swipes — vote binding (BIN-509)', () => {
  function validParticipant(uid: string | null) {
    return {
      uid, displayName: 'Spelare', providers: [], vetoRemaining: 1,
      isHost: false, joinedAt: serverTimestamp(), lastActiveAt: serverTimestamp(),
    };
  }
  // Seed the participant slots the vote keys must resolve against.
  async function seedParticipants() {
    await setDoc(doc(ownerDb(), 'sessions', 's1', 'participants', OWNER), validParticipant(OWNER));
    await setDoc(doc(otherDb(), 'sessions', 's1', 'participants', 'other_uid'), validParticipant('other_uid'));
    await setDoc(doc(anonDb(), 'sessions', 's1', 'participants', ANON1), validParticipant(null));
    await setDoc(doc(anonDb(), 'sessions', 's1', 'participants', ANON2), validParticipant(null));
  }
  // BIN-624: create on sessions/{id}/swipes/{tmdbId} now requires the canonical
  // `movie_N`/`tv_N` doc id. These fixtures were written against BARE numeric
  // ids, which the guard denies — so the namespacing happens HERE, once, and
  // every vote-binding case below keeps testing exactly what it was written to
  // test. Do NOT "fix" a red case by loosening the rule to admit bare ids: that
  // re-opens the junk-doc hole the guard exists to close. The doc-id guard has
  // its own cases in the sibling describe block.
  /** Takes the doc id verbatim — for the doc-id guard's own cases. */
  const rawSwipeRef = (db: ReturnType<typeof ownerDb>, docId: string) =>
    doc(db, 'sessions', 's1', 'swipes', docId);
  const swipeRef = (db: ReturnType<typeof ownerDb>, tmdbId = '603') =>
    rawSwipeRef(db, `movie_${tmdbId}`);

  it('signed-in first vote on a title succeeds (CREATE branch — the diff()-on-create trap)', async () => {
    await seedParticipants();
    await assertSucceeds(setDoc(swipeRef(ownerDb()), {
      votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('signed-in user can change their OWN vote (merge update leaves other keys untouched)', async () => {
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertSucceeds(setDoc(swipeRef(ownerDb()), {
      votes: { [OWNER]: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('anonymous first vote on a fresh title succeeds (create, key resolves to an anon slot)', async () => {
    await seedParticipants();
    await assertSucceeds(setDoc(swipeRef(anonDb(), '604'), {
      votes: { [ANON1]: 'no' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('anonymous voter can ADD their key next to an existing signed-in vote', async () => {
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertSucceeds(setDoc(swipeRef(anonDb()), {
      votes: { [ANON1]: 'no' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('signed-in user cannot forge another signed-in participant\'s vote', async () => {
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertFails(setDoc(swipeRef(ownerDb()), {
      votes: { other_uid: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('anonymous caller cannot CHANGE a signed-in participant\'s existing vote', async () => {
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertFails(setDoc(swipeRef(anonDb()), {
      votes: { [OWNER]: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('anonymous caller cannot ADD a vote under a signed-in participant\'s key', async () => {
    await seedParticipants();
    await assertFails(setDoc(swipeRef(anonDb(), '605'), {
      votes: { other_uid: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('non-merge setDoc that wipes another participant\'s existing vote is denied', async () => {
    // A replacement that REMOVES someone else's key — the veto-storm/
    // fabricated-match vector. (A same-content replacement adding only your
    // own key is legitimately allowed — not asserted as a deny.)
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertFails(setDoc(swipeRef(anonDb()), {
      votes: { [ANON1]: 'yes' }, updatedAt: serverTimestamp(),
    }));
  });
  it('multi-key votes diff is denied even across anon slots', async () => {
    await seedParticipants();
    await setDoc(swipeRef(ownerDb()), { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertFails(setDoc(swipeRef(anonDb()), {
      votes: { [ANON1]: 'yes', [ANON2]: 'no' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('a token-shaped vote key with no participant doc behind it is denied (get() denies)', async () => {
    await seedParticipants();
    await assertFails(setDoc(swipeRef(anonDb(), '606'), {
      votes: { [ANON_UNSEEDED]: 'yes' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('a uid-shaped vote key is denied by the shape gate even when a ghost slot exists (defense-in-depth swipe leg)', async () => {
    // Isolate the swipes-side anonShapedPid() gate: admin-seed a uid-shaped
    // participant doc with uid:null (the participants rule would REFUSE to
    // create this — that's the primary defense — so we bypass rules to force
    // the counterfactual). Now get(participants/victim_real_uid).uid == null
    // would PASS, so the ONLY thing that can deny the forged vote is the
    // anonShapedPid() shape gate. Proves the swipe leg is independently
    // defended, not just riding on the missing-doc get() denial.
    await seedParticipants();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sessions', 's1', 'participants', 'victim_real_uid'),
        validParticipant(null));
    });
    await assertFails(setDoc(swipeRef(anonDb(), '610'), {
      votes: { victim_real_uid: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('invalid vote values are rejected', async () => {
    await seedParticipants();
    await assertFails(setDoc(swipeRef(ownerDb(), '607'), {
      votes: { [OWNER]: 'super_yes' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('add-only boundary: an anon voter cannot change even their own existing vote', async () => {
    // Honest limitation, documented: rules cannot tell an anon re-vote apart
    // from one anon forging another anon's vote, so changes to existing anon
    // keys are denied wholesale. recordSwipe only ever writes first-votes per
    // title, so no legitimate flow hits this.
    await seedParticipants();
    await setDoc(swipeRef(anonDb(), '608'), { votes: { [ANON1]: 'no' }, updatedAt: serverTimestamp() }, { merge: true });
    await assertFails(setDoc(swipeRef(anonDb(), '608'), {
      votes: { [ANON1]: 'veto' }, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
  it('swipe doc with unknown top-level fields is still rejected (shape guard)', async () => {
    await seedParticipants();
    await assertFails(setDoc(swipeRef(ownerDb(), '609'), {
      votes: { [OWNER]: 'yes' }, evil: true, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });

  // BIN-624: the doc-id format guard itself. Everything above proves WHO may
  // write a vote; this block proves WHERE a vote document may be created.
  describe('doc-id format guard (BIN-624)', () => {
    const firstVote = { votes: { [OWNER]: 'yes' }, updatedAt: serverTimestamp() };

    it('accepts the two shapes mediaTypeDocId() actually writes', async () => {
      await seedParticipants();
      await assertSucceeds(setDoc(rawSwipeRef(ownerDb(), 'movie_42'), firstVote, { merge: true }));
      await assertSucceeds(setDoc(rawSwipeRef(ownerDb(), 'tv_42'), firstVote, { merge: true }));
      // BIN-797: the SINGLE-DIGIT boundary — `^(movie|tv)_[1-9][0-9]+$`, a `*`→`+` slip,
      // rejects every title numbered 1-9. This is the pin that reddens under it.
      await assertSucceeds(setDoc(rawSwipeRef(ownerDb(), 'tv_1'), firstVote, { merge: true }));
    });

    // The alias set from BIN-618/636 — this list must stay a SUPERSET of
    // `ALIASES_OF_42` in src/lib/mediaTypeDocId.parity.test.ts, or the two
    // files end up with two different spellings of "the alias set". Each of
    // these used to be creatable, and none is a shape a canonical writer can
    // produce.
    it.each([
      ['movie_042', 'leading zero — the alias that re-keys onto the genuine movie_42'],
      ['042', 'bare padded alias — the legacy-shaped member of the same set'],
      ['tv_0000042', 'padded alias'],
      ['zmovie_42', 'unknown prefix'],
      ['season_42', 'wrong namespace entirely'],
      ['movie_', 'empty suffix — must not resolve as Number("") === 0'],
      ['movie_1_2', 'junk suffix'],
      ['movie_xyz', 'non-numeric suffix'],
      ['603', 'bare legacy id — creatable before this guard, not any more'],
      ['MOVIE_42', 'prefix case must match — the regex is lowercase-anchored'],
      ['movie_0', 'phantom id 0 — TMDB numbers titles from 1 (BIN-797)'],
      ['tv_0', 'phantom id 0, tv namespace (BIN-797)'],
      // Not asserted: a path-traversal id like `../evil`. The Firestore SDK
      // rejects it as a malformed reference before any rule is consulted, so
      // the case would pass without the guard and prove nothing.
    ])('denies CREATE at %s (%s)', async (docId) => {
      await seedParticipants();
      await assertFails(setDoc(rawSwipeRef(ownerDb(), docId), firstVote, { merge: true }));
    });

    // The reason `update` is deliberately left unguarded: sessions that were
    // live before this rule shipped still hold bare-numeric vote documents, and
    // BIN-608 merges them per participant until the 7-day TTL reaps them.
    // Guarding update would freeze those sessions mid-vote.
    it('a grandfathered bare-numeric doc can still receive a NEW vote key', async () => {
      await seedParticipants();
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'sessions', 's1', 'swipes', '603'), {
          votes: { other_uid: 'yes' }, updatedAt: serverTimestamp(),
        });
      });
      await assertSucceeds(setDoc(rawSwipeRef(ownerDb(), '603'), {
        votes: { [OWNER]: 'no' }, updatedAt: serverTimestamp(),
      }, { merge: true }));
    });

    // BIN-797's create-narrowing is only safe without a migration if a session that
    // already holds a `_0` document keeps working. Same proposition as the bare-numeric
    // grandfather above, on the shape this ticket closed (#27).
    it('a pre-existing movie_0 doc can still receive a NEW vote key', async () => {
      await seedParticipants();
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'sessions', 's1', 'swipes', 'movie_0'), {
          votes: { other_uid: 'yes' }, updatedAt: serverTimestamp(),
        });
      });
      await assertSucceeds(setDoc(rawSwipeRef(ownerDb(), 'movie_0'), {
        votes: { [OWNER]: 'no' }, updatedAt: serverTimestamp(),
      }, { merge: true }));
    });

    // The guard is additive, not a replacement: an id-shaped path must not buy
    // its way past the vote-binding rules the block above pins.
    it('a canonical doc id does NOT excuse forging another participant\'s vote', async () => {
      await seedParticipants();
      await assertFails(setDoc(rawSwipeRef(anonDb(), 'movie_99'), {
        votes: { other_uid: 'veto' }, updatedAt: serverTimestamp(),
      }, { merge: true }));
    });
  });
});

// BIN-95: episode reactions — public read, own-write, non-forgeable identity.
function validReaction(uid: string) {
  return {
    uid, tmdbId: 1399, mediaType: 'tv', seasonNumber: 1, episodeNumber: 3,
    text: 'Vilket avsnitt!', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
}
describe('episodeReactions/{key}/reactions/{id} (BIN-95)', () => {
  const path = ['episodeReactions', '1399_1_3', 'reactions'] as const;
  it('is publicly readable', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), ...path, 'r1'), validReaction(OWNER));
    });
    await assertSucceeds(getDoc(doc(anonDb(), ...path, 'r1')));
  });
  it('owner can post a valid reaction', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), ...path, 'r2'), validReaction(OWNER)));
  });
  it('cannot post under another uid (anti-spoof)', async () => {
    await assertFails(setDoc(doc(ownerDb(), ...path, 'r3'), validReaction('other_uid')));
  });
  it('rejects extra fields', async () => {
    await assertFails(setDoc(doc(ownerDb(), ...path, 'r4'), { ...validReaction(OWNER), junk: 1 }));
  });
  it('rejects empty text', async () => {
    await assertFails(setDoc(doc(ownerDb(), ...path, 'r5'), { ...validReaction(OWNER), text: '' }));
  });
  it('unauthenticated cannot post', async () => {
    await assertFails(setDoc(doc(anonDb(), ...path, 'r6'), validReaction(OWNER)));
  });
  it('owner can delete own; non-owner cannot', async () => {
    await setDoc(doc(ownerDb(), ...path, 'r7'), validReaction(OWNER));
    await assertFails(deleteDoc(doc(otherDb(), ...path, 'r7')));
    await assertSucceeds(deleteDoc(doc(ownerDb(), ...path, 'r7')));
  });
  it('rejects text over 2000 chars', async () => {
    await assertFails(setDoc(doc(ownerDb(), ...path, 'r8'), { ...validReaction(OWNER), text: 'x'.repeat(2001) }));
  });
  it('non-owner cannot update a reaction', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), ...path, 'ru1'), validReaction(OWNER));
    });
    await assertFails(updateDoc(doc(otherDb(), ...path, 'ru1'), { text: 'hijack' }));
  });
  it('owner cannot change uid on update (no ownership transfer)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), ...path, 'ru2'), validReaction(OWNER));
    });
    await assertFails(updateDoc(doc(ownerDb(), ...path, 'ru2'), { uid: 'other_uid' }));
  });
});

// BIN-279 — deny-path coverage for two guards that fail SILENTLY if a future
// rules edit breaks them: matchesOwnIdentity (a user must not author a review or
// reaction wearing another user's displayName/username) and reports read
// (admin-only). Each deny is paired with a positive twin so a rejection can only
// come from the guard under test, never from schema drift / a whitelist failure.
describe('BIN-279 — review/reaction identity forgery (matchesOwnIdentity)', () => {
  // matchesOwnIdentity reads users/{auth.uid}; seed the writer's OWN profile with
  // a known identity so a mismatching displayName/username on the doc is the only
  // thing that can fail the write. Without this seed both sides are null and the
  // guard short-circuits — the test would pass for the wrong reason.
  async function seedOwnerIdentity() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER), {
        displayName: 'Äkta Ägaren', username: 'owner',
        isPublic: true, defaultVisibility: 'public',
      });
    });
  }

  it('rejects a review carrying a displayName that is not the writer’s own', async () => {
    await seedOwnerIdentity();
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r1'), {
      ...validReview(OWNER), displayName: 'Någon Annan',
    }));
  });
  it('rejects a review carrying a username that is not the writer’s own', async () => {
    await seedOwnerIdentity();
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r1'), {
      ...validReview(OWNER), username: 'impostor',
    }));
  });
  it('allows a review whose displayName/username match the writer’s profile (positive control)', async () => {
    await seedOwnerIdentity();
    await assertSucceeds(setDoc(doc(ownerDb(), 'reviews', 'r1'), {
      ...validReview(OWNER), displayName: 'Äkta Ägaren', username: 'owner',
    }));
  });
  it('rejects a reaction carrying a forged displayName', async () => {
    await seedOwnerIdentity();
    await assertFails(setDoc(doc(ownerDb(), 'episodeReactions', '1399_1_3', 'reactions', 'rx1'), {
      ...validReaction(OWNER), displayName: 'Någon Annan',
    }));
  });
  it('rejects a reaction carrying a username that is not the writer’s own', async () => {
    // isValidReaction calls matchesOwnIdentity independently of isValidReview, so
    // a rules fork that patched only the reaction path would slip past the review
    // username test — keep the reaction block's coverage symmetric.
    await seedOwnerIdentity();
    await assertFails(setDoc(doc(ownerDb(), 'episodeReactions', '1399_1_3', 'reactions', 'rx3'), {
      ...validReaction(OWNER), username: 'impostor',
    }));
  });
  it('allows a reaction whose identity matches the writer’s profile (positive control)', async () => {
    await seedOwnerIdentity();
    await assertSucceeds(setDoc(doc(ownerDb(), 'episodeReactions', '1399_1_3', 'reactions', 'rx2'), {
      ...validReaction(OWNER), displayName: 'Äkta Ägaren', username: 'owner',
    }));
  });
});

describe('BIN-279 — reports read is admin-only', () => {
  const ADMIN = 'admin_uid';
  function adminDb() { return testEnv.authenticatedContext(ADMIN).firestore(); }
  async function seedReport() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'reports', 'rep1'), {
        reporterUid: 'someone_uid', targetType: 'review', targetId: 'rev1',
        targetOwnerUid: 'victim_uid', reason: 'spam', status: 'open',
        createdAt: serverTimestamp(),
      });
    });
  }
  async function makeAdmin() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', ADMIN), { isAdmin: true });
    });
  }

  it('denies a signed-in non-admin reading a report', async () => {
    await seedReport();
    await assertFails(getDoc(doc(ownerDb(), 'reports', 'rep1')));
  });
  it('denies an unauthenticated user reading a report', async () => {
    await seedReport();
    await assertFails(getDoc(doc(anonDb(), 'reports', 'rep1')));
  });
  it('allows an admin (users/{uid}.isAdmin == true) to read a report', async () => {
    await seedReport();
    await makeAdmin();
    await assertSucceeds(getDoc(doc(adminDb(), 'reports', 'rep1')));
  });
});

// BIN-357: an admin updating a report may only stamp actionedByUid with THEIR
// OWN uid. The sole update path (updateReportStatus) always writes the acting
// admin's auth uid, so legit updates pass; this blocks a (future multi-admin)
// actor from framing another admin in the audit trail.
describe('reports admin-update actionedByUid pin (BIN-357)', () => {
  const ADMIN = 'admin_uid';
  function adminDb() { return testEnv.authenticatedContext(ADMIN).firestore(); }
  async function seedOpenReport() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'reports', 'rep1'), {
        reporterUid: 'someone_uid', targetType: 'review', targetId: 'rev1',
        targetOwnerUid: 'victim_uid', reason: 'spam', status: 'open',
        createdAt: serverTimestamp(),
      });
    });
  }
  async function makeAdmin() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', ADMIN), { isAdmin: true });
    });
  }

  it('admin can action a report stamping their OWN uid (the real updateReportStatus flow)', async () => {
    await seedOpenReport();
    await makeAdmin();
    await assertSucceeds(updateDoc(doc(adminDb(), 'reports', 'rep1'), {
      status: 'actioned', actionedByUid: ADMIN, updatedAt: serverTimestamp(),
    }));
  });
  it('admin cannot attribute an action to a DIFFERENT admin uid (anti-framing)', async () => {
    await seedOpenReport();
    await makeAdmin();
    await assertFails(updateDoc(doc(adminDb(), 'reports', 'rep1'), {
      status: 'actioned', actionedByUid: 'other_admin_uid', updatedAt: serverTimestamp(),
    }));
  });

  // BIN-1250. Samma giltiga uppdatering som ovan, med en motivering.
  const decided = (decisionNote: unknown) => ({
    status: 'dismissed', actionedByUid: ADMIN, updatedAt: serverTimestamp(), decisionNote,
  });

  it('admin kan spara en motivering på exakt taket (BIN-1250)', async () => {
    await seedOpenReport();
    await makeAdmin();
    await assertSucceeds(updateDoc(doc(adminDb(), 'reports', 'rep1'), decided('a'.repeat(1000))));
  });
  it('en motivering över taket nekas (BIN-1250)', async () => {
    await seedOpenReport();
    await makeAdmin();
    await assertFails(updateDoc(doc(adminDb(), 'reports', 'rep1'), decided('a'.repeat(1001))));
  });
  it('en motivering som inte är en sträng nekas (BIN-1250)', async () => {
    await seedOpenReport();
    await makeAdmin();
    // En LISTA, inte ett tal: ett tal nekas redan av size()-klausulen utan typkontrollen,
    // så bara en lista kan visa att `is string` gör något (samma fälla som displayName).
    await assertFails(updateDoc(doc(adminDb(), 'reports', 'rep1'), decided(['a', 'b'])));
  });
  it('en icke-admin kan inte skriva en motivering (BIN-1250)', async () => {
    await seedOpenReport();
    const notAdmin = testEnv.authenticatedContext('someone_uid').firestore();
    await assertFails(updateDoc(doc(notAdmin, 'reports', 'rep1'), {
      status: 'dismissed', actionedByUid: 'someone_uid', updatedAt: serverTimestamp(), decisionNote: 'ok',
    }));
  });
});

// BIN-276 / BIN-327 — groups owner-update hardening + memberUids growth caps.
// The group permission block (two-step hash-verified token join, consent-based
// invite-accept, owner-can-only-shrink guard, self-leave, sessionHistory
// anti-forge) is the highest-complexity surface in the file and previously had
// ZERO rule tests. Each deny is paired with a positive twin. sha256Hex mirrors
// the rules' hashing.sha256(token).toHexString().lower() exactly.
const GROUP = 'grp1';
const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

async function seedGroup(over: Record<string, unknown> = {}) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
      ownerUid: OWNER, memberUids: [OWNER], name: 'Filmklubben',
      defaults: { region: 'SE' }, inviteTokenHash: null, inviteTokenRotatedAt: null,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
    });
  });
}
// The group-update join branch only checks that joinAttempts/{uid} EXISTS — the
// hash gate lives on the joinAttempts CREATE rule (tested separately). Seal one
// directly so the membership-add tests isolate the group-update branch.
async function sealJoinAttempt(uid: string) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'joinAttempts', uid), {
      token: 'plain', createdAt: serverTimestamp(),
    });
  });
}
async function seedInvite(uid: string) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid, 'groupInvites', GROUP), {
      groupId: GROUP, createdAt: serverTimestamp(),
    });
  });
}

// BIN-1127 - groupInvites create-harden. Fore den har bunten band create varken
// nyckeluppsattning, typer eller langder: en gruppagare kunde skriva vad som
// helst i vem som helsts inkorg, och dokumentet gar rakt in i mottagarens
// GDPR-export.
//
// Varje nekande-test seedar bade gruppdokumentet OCH avsandarens egen profil.
// Utan det nekar identitetsklausulen forst och testet blir gront av fel skal -
// samma falla BIN-1126 dokumenterade for friendRequests.
const INVITEE = 'other_uid';

async function seedInviterProfile(fields: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', OWNER), fields);
  });
}
function invitePayload(over: Record<string, unknown> = {}) {
  return {
    groupId: GROUP, groupName: 'Filmklubben', fromUid: OWNER,
    fromDisplayName: 'Agaren', invitedAt: serverTimestamp(), ...over,
  };
}
function writeInvite(over: Record<string, unknown> = {}, target = INVITEE) {
  return setDoc(doc(ownerDb(), 'users', target, 'groupInvites', GROUP), invitePayload(over));
}

describe('groupInvites create hardening (BIN-1127)', () => {
  beforeEach(async () => {
    await seedGroup();
    await seedInviterProfile({ displayName: 'Agaren' });
  });

  it('the group owner can invite another user', async () => {
    await assertSucceeds(writeInvite());
  });
  // Den som ropar maste ha en EGEN profil seedad, annars kastar `isOwnIdentity`s
  // `get()` pa ett dokument som inte finns och nekandet kommer darifran i stallet
  // for fran agarkollen - som da gar att radera med hela sviten gron. Payloaden ar
  // i ovrigt giltig (gruppnamnet matchar gruppdokumentet, avsandarnamnet matchar
  // den egna profilen), sa agarkollen ar den enda klausul som kan falla.
  it('a signed-in stranger with a fully valid payload cannot invite into a third party inbox', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'other_uid'), { displayName: 'Frammling' });
    });
    await assertFails(setDoc(
      doc(otherDb(), 'users', 'third_uid', 'groupInvites', GROUP),
      invitePayload({ fromUid: 'other_uid', fromDisplayName: 'Frammling' }),
    ));
  });
  it('the owner cannot invite themselves', async () => {
    await assertFails(writeInvite({}, OWNER));
  });
  it('fromUid must be the caller', async () => {
    await assertFails(writeInvite({ fromUid: 'someone_else' }));
  });
  it('groupId must equal the document id', async () => {
    await assertFails(writeInvite({ groupId: 'another_group' }));
  });
  it('an extra key is denied', async () => {
    await assertFails(writeInvite({ payload: 'x'.repeat(500) }));
  });
  it('a missing invitedAt is denied', async () => {
    await assertFails(setDoc(
      doc(ownerDb(), 'users', INVITEE, 'groupInvites', GROUP),
      { groupId: GROUP, groupName: 'Filmklubben', fromUid: OWNER, fromDisplayName: 'Agaren' },
    ));
  });
  it('a non-timestamp invitedAt is denied', async () => {
    await assertFails(writeInvite({ invitedAt: 'igar' }));
  });
  it('a groupName that does not match the group document is denied', async () => {
    await assertFails(writeInvite({ groupName: 'En annan grupp' }));
  });
  it('a non-string groupName is denied', async () => {
    await assertFails(writeInvite({ groupName: 42 }));
  });

  // Langdgransen mates for sig: gruppen seedas med SAMMA strang som skickas, sa
  // pinningen mot groups/{id}.name ar uppfylld och bara storleken kan falla.
  it('a groupName over 48 chars is denied even when it matches the group doc', async () => {
    const tooLong = 'g'.repeat(49);
    await seedGroup({ name: tooLong });
    await assertFails(writeInvite({ groupName: tooLong }));
  });
  it('a groupName of exactly 48 chars is allowed', async () => {
    const atLimit = 'g'.repeat(48);
    await seedGroup({ name: atLimit });
    await assertSucceeds(writeInvite({ groupName: atLimit }));
  });

  it('a fromDisplayName that does not match the sender profile is denied', async () => {
    await assertFails(writeInvite({ fromDisplayName: 'Malin' }));
  });
  it('a null fromDisplayName is allowed when the profile has no name', async () => {
    await seedInviterProfile({ username: 'agaren' });
    await assertSucceeds(writeInvite({ fromDisplayName: null }));
  });
  it('an empty-string fromDisplayName is denied when the profile has a name', async () => {
    await assertFails(writeInvite({ fromDisplayName: '' }));
  });
  it('a fromDisplayName over 80 chars is denied even when it matches the profile', async () => {
    const tooLong = 'n'.repeat(81);
    await seedInviterProfile({ displayName: tooLong });
    await assertFails(writeInvite({ fromDisplayName: tooLong }));
  });
  it('a fromDisplayName of exactly 80 chars is allowed', async () => {
    const atLimit = 'n'.repeat(80);
    await seedInviterProfile({ displayName: atLimit });
    await assertSucceeds(writeInvite({ fromDisplayName: atLimit }));
  });

  it('only the recipient can read their invite', async () => {
    await seedInvite(INVITEE);
    await assertSucceeds(getDoc(doc(otherDb(), 'users', INVITEE, 'groupInvites', GROUP)));
    await assertFails(getDoc(doc(ownerDb(), 'users', INVITEE, 'groupInvites', GROUP)));
  });
  it('the recipient and the group owner can delete it, a stranger cannot', async () => {
    await seedInvite(INVITEE);
    await assertFails(deleteDoc(doc(testEnv.authenticatedContext('third_uid').firestore(), 'users', INVITEE, 'groupInvites', GROUP)));
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', INVITEE, 'groupInvites', GROUP)));
    await seedInvite(INVITEE);
    await assertSucceeds(deleteDoc(doc(otherDb(), 'users', INVITEE, 'groupInvites', GROUP)));
  });
});

describe('groups/{id} owner-update hardening (BIN-276)', () => {
  it('owner can remove a member (shrink memberUids)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
  it('owner can still rename — name/defaults stay mutable (carve-out)', async () => {
    await seedGroup();
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: 'Nya namnet', defaults: { region: 'NO' } }));
  });
  it('owner cannot force-transfer ownership onto another uid', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { ownerUid: 'victim_uid' }));
  });
  it('owner cannot rewrite inviteTokenHash on a member-edit write', async () => {
    await seedGroup({ inviteTokenHash: 'aaa', memberUids: [OWNER, 'm2'] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [OWNER], inviteTokenHash: 'bbb' }));
  });
  it('owner cannot add an arbitrary member uid (hasAll = shrink-only)', async () => {
    await seedGroup();
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [OWNER, 'stranger'] }));
  });
  // The owner branch pins inviteTokenHash, so rotation/disable need their own
  // branch — these prove the legit owner flows (rotateInviteToken/disableInviteToken)
  // still work while membership/ownership stay pinned.
  it('owner can rotate the invite token (hash + rotatedAt change)', async () => {
    await seedGroup({ inviteTokenHash: 'oldhash' });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      inviteTokenHash: 'newhash', inviteTokenRotatedAt: serverTimestamp(),
    }));
  });
  it('owner can disable the invite token (hash → null)', async () => {
    await seedGroup({ inviteTokenHash: 'oldhash' });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { inviteTokenHash: null }));
  });
  it('a non-owner member cannot rotate the invite token', async () => {
    await seedGroup({ inviteTokenHash: 'oldhash', memberUids: [OWNER, 'other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { inviteTokenHash: 'newhash' }));
  });
});

// BIN-1108. An owner who writes themselves out of memberUids while ownerUid still
// names them leaves the group permanently unmanageable for everyone else: every
// owner-gated action resolves against ownerUid, so nobody ELSE can act, and the
// owner no longer sees the group. `retentionCleanup` never reaches it either — its
// orphan sweep fires only when the uid is gone from Auth, and this owner's account
// is alive.
//
// Two branches admit the same write, so the guard is on both. A fix scoped to one
// leaves the hole open a branch away, which is what #4's blind critique caught
// before any of this was built.
describe('groups/{id} the owner cannot leave their own group (BIN-1108)', () => {
  // ONE write, offered to EVERY branch — that is how the rules engine evaluates an
  // update, and it is why the guard had to go on both. The owner branch admitted it
  // because `hasAll` only forbids GROWTH, and the leave branch admitted it because it
  // asks for membership and nothing about ownership. Denying it now means no branch
  // accepts it; a guard on one alone would leave this same write passing.
  it('the owner cannot drop themselves — no branch accepts the write', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: ['m2'] }));
  });

  // The degenerate case the panel asked to be decided rather than left implicit: a
  // group whose only member is its owner. Emptying it leaves a live ownerUid over
  // zero members, which is the same unmanageable state. The owner deletes the group
  // or hands it over; they do not leave it.
  it('a solo owner cannot empty the group', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [] }));
  });

  // The legitimate owner writes must all survive. A guard that denied these would be
  // worse than the hole: it would break renaming, member removal and token rotation
  // for every group.
  it('the owner can still remove SOMEONE ELSE', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2', 'm3'] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [OWNER, 'm3'] }));
  });

  it('the owner can still rename the group', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: 'Nytt namn' }));
  });

  // And an ordinary member leaving is untouched — the guard keys on ownerUid, not on
  // leaving as such.
  it('a non-owner member can still leave', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
});

describe('groups/{id} leave branch — shrink-only (BIN-327)', () => {
  it('a member can leave (removes only themselves)', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
  it('a leaving member cannot inject a new uid as they exit (cap-bypass guard)', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'stranger'] }));
  });
});

// BIN-365: exact-self-leave + inviteTokenRotatedAt forge-pin. hasAll (BIN-327)
// confines a leave to a subset; these add "exactly one removed" so a leaving
// member cannot also drop a bystander, and switch the rotatedAt pin to the
// request-doc idiom so it cannot be forged on a group where it was never set.
describe('groups/{id} exact-self-leave + rotatedAt forge-pin (BIN-365)', () => {
  it('a leaving member cannot ALSO remove a third party in the same write', async () => {
    // Pre-BIN-365 this PASSED: [OWNER,other,third] → [OWNER] satisfies hasAll +
    // self-absence, silently removing the bystander. size()==old-1 now denies it.
    await seedGroup({ memberUids: [OWNER, 'other_uid', 'third_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
  it('exact self-leave with a bystander present succeeds (also the erasure write shape)', async () => {
    // accountDeletion writes a LITERAL filtered array (size-1) as the leaving
    // user — identical shape to this; proves erasure still passes the predicate.
    await seedGroup({ memberUids: [OWNER, 'other_uid', 'third_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'third_uid'] }));
  });
  it('owner can bulk-remove several members in one write (owner branch, no size cap)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2', 'm3'] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
  it('a leave write that OMITS inviteTokenRotatedAt succeeds (delta-write safety)', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'], inviteTokenRotatedAt: serverTimestamp() });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER] }));
  });
  it('a leave write cannot CHANGE inviteTokenRotatedAt', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'], inviteTokenRotatedAt: new Date('2020-01-01') });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER], inviteTokenRotatedAt: new Date('2099-01-01'),
    }));
  });
  it('owner cannot FORGE inviteTokenRotatedAt on a group where it was never set', async () => {
    // Custom seed omitting the field entirely (seedGroup always sets it to null).
    // Pre-BIN-365 the stored-doc idiom short-circuited true here → forgeable.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
        ownerUid: OWNER, memberUids: [OWNER, 'm2'], name: 'Filmklubben',
        defaults: { region: 'SE' }, inviteTokenHash: null,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      memberUids: [OWNER], inviteTokenRotatedAt: serverTimestamp(),
    }));
  });
  it('a join write cannot FORGE inviteTokenRotatedAt on a group where it was never set', async () => {
    // Same forge vector on the join branch (the idiom fix touches all 4 branches).
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
        ownerUid: OWNER, memberUids: [OWNER], name: 'Filmklubben',
        defaults: { region: 'SE' }, inviteTokenHash: sha256Hex('secret'),
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], inviteTokenRotatedAt: serverTimestamp(),
    }));
  });
  it('an accept write cannot FORGE inviteTokenRotatedAt on a group where it was never set', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
        ownerUid: OWNER, memberUids: [OWNER], name: 'Filmklubben',
        defaults: { region: 'SE' }, inviteTokenHash: null,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], inviteTokenRotatedAt: serverTimestamp(),
    }));
  });
});

describe('groups joinAttempts hash gate (BIN-327)', () => {
  const TOKEN = 'secret-token-123';
  it('accepts a joinAttempt whose token hashes to inviteTokenHash', async () => {
    await seedGroup({ inviteTokenHash: sha256Hex(TOKEN) });
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: TOKEN, createdAt: serverTimestamp(),
    }));
  });
  it('rejects a joinAttempt with the wrong token', async () => {
    await seedGroup({ inviteTokenHash: sha256Hex(TOKEN) });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: 'wrong-token', createdAt: serverTimestamp(),
    }));
  });
  // BIN-480: createdAt must be request.time so retentionCleanup can reap it.
  // A hand-crafted non-timestamp or forged date would otherwise be retained
  // forever (Art. 17 backstop gap).
  it('rejects a joinAttempt created with no createdAt field at all', async () => {
    await seedGroup({ inviteTokenHash: sha256Hex(TOKEN) });
    // The exact undateable-doc scenario the rule guards against: a hand-crafted
    // create that omits createdAt entirely. retentionCleanup can never reap it,
    // so without this pin it would be retained forever (Art. 17 backstop gap).
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: TOKEN,
    }));
  });
  it('rejects a joinAttempt whose createdAt is not a timestamp', async () => {
    await seedGroup({ inviteTokenHash: sha256Hex(TOKEN) });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: TOKEN, createdAt: 'not-a-timestamp',
    }));
  });
  it('rejects a joinAttempt whose createdAt is a forged (non-request.time) date', async () => {
    await seedGroup({ inviteTokenHash: sha256Hex(TOKEN) });
    const future = Timestamp.fromMillis(Date.now() + 365 * 24 * 60 * 60 * 1000);
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: TOKEN, createdAt: future,
    }));
  });
});

describe('groups token-join membership add + size cap (BIN-327)', () => {
  it('a joiner with a sealed joinAttempt can add themselves', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });
  it('the 100th member can join', async () => {
    const base99 = [OWNER, ...Array.from({ length: 98 }, (_, i) => `u${i}`)];
    await seedGroup({ memberUids: base99 });
    await sealJoinAttempt('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [...base99, 'other_uid'] }));
  });
  it('a join that would make memberUids exceed 100 is denied', async () => {
    const base100 = [OWNER, ...Array.from({ length: 99 }, (_, i) => `v${i}`)];
    await seedGroup({ memberUids: base100 });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [...base100, 'other_uid'] }));
  });

  // BIN-1125. The branch above proves the joiner may GROW the list; these prove it
  // may do nothing else to it. Until this landed, nothing related the new list to
  // the old one, so a third party holding a sealed attempt could write themselves in
  // as the only member — leaving `ownerUid` pinned to someone no longer in
  // `memberUids`, which is the unmanageable end state BIN-1108 was filed about.
  it('a joiner cannot write themselves in as the ONLY member', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: ['other_uid'] }));
  });

  it('a joiner cannot drop one existing member while adding themselves', async () => {
    // A partial removal is refused, not only a total one.
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });

  it('a joiner cannot add a stranger alongside themselves', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid', 'stranger'],
    }));
  });

  // The form the ticket proposed — `old.hasAll(new.removeAll([self]))` plus the size
  // clause — passes this write: removeAll strips BOTH copies and hasAll([]) is true,
  // while the owner is gone and the size is old+1. It is here so that a future
  // rewrite toward that shape fails instead of shipping.
  it('a joiner cannot use a duplicate of themselves to pad the size', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: ['other_uid', 'other_uid'],
    }));
  });

  // The swap. Here the count is honest — one member out, the joiner and a stranger
  // in, net +1 — and containment is the only thing left to refuse it.
  it('a joiner cannot swap out an existing member for a stranger', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid', 'stranger'],
    }));
  });
});

describe('groups invite-accept (BIN-327)', () => {
  it('an invitee with a groupInvite can accept (add self)', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });
  it('without a groupInvite, accept is denied', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });

  // BIN-1125, the accept branch's own twin of the join-branch cases above. Written
  // out rather than shared with a loop: the two branches are separate clauses in
  // the rule, and a fix applied to only one of them has to fail here.
  it('an invitee cannot write themselves in as the ONLY member', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: ['other_uid'] }));
  });

  it('an invitee cannot drop one existing member while adding themselves', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });

  it('an invitee cannot add a stranger alongside themselves', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid', 'stranger'],
    }));
  });

  it('an invitee cannot use a duplicate of themselves to pad the size', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: ['other_uid', 'other_uid'],
    }));
  });

  // The swap's twin. The two branches carry hand-copied clauses, so a containment
  // clause deleted from one of them has to fail here and not only on the join side.
  it('an invitee cannot swap out an existing member for a stranger', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid', 'stranger'],
    }));
  });
});

// BIN-1140/BIN-1128 - gruppdokumentets nyckelmangd och `name`s form.
//
// Nyckellistan ar ett TAK som ligger pa create OCH pa hela update-OR-satsen.
// Det gor varje skrivvag koden har till ett fall som maste bevisas gron var
// for sig: en for snav lista bryter en av dem i produktion med hela sviten
// i ovrigt gron.
//
// Nyttolasten nedan ar `createGroup`s egen. Harled den, lita inte pa den har
// raden:
//   sed -n '/const groupRef = await addDoc/,/^  });/p' src/lib/firebase/groups.ts
describe('groups/{id} document key list + name bound (BIN-1140/BIN-1128)', () => {
  const NAME_MAX = 48;
  function createPayload(over: Record<string, unknown> = {}) {
    return {
      name: 'Filmklubben',
      ownerUid: OWNER,
      memberUids: [OWNER],
      defaults: { region: 'SE' },
      inviteTokenHash: 'a'.repeat(64),
      inviteTokenRotatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...over,
    };
  }
  function createGroup(over: Record<string, unknown> = {}) {
    return setDoc(doc(ownerDb(), 'groups', 'newgroup'), createPayload(over));
  }

  it("createGroup's exact payload is still accepted", async () => {
    await assertSucceeds(createGroup());
  });
  it('an unknown top-level key at create is denied', async () => {
    await assertFails(createGroup({ evil: 'x'.repeat(5000) }));
  });
  it('a name at exactly the limit is allowed', async () => {
    await assertSucceeds(createGroup({ name: 'g'.repeat(NAME_MAX) }));
  });
  it('a name one over the limit is denied', async () => {
    await assertFails(createGroup({ name: 'g'.repeat(NAME_MAX + 1) }));
  });
  // A LIST, not a number — same reason as the displayName case above: `.size()` on a
  // number denies on its own, so a numeric fixture cannot tell `is string` from its
  // absence.
  it('a non-string name is denied', async () => {
    await assertFails(createGroup({ name: ['x', 'y'] }));
  });

  // One test per write path the code actually has. Each is a POSITIVE control:
  // the key list must not lock any of them out.
  it('write path — the owner renames the group', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      name: 'Nytt namn', updatedAt: serverTimestamp(),
    }));
  });
  it('write path — the owner edits defaults', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      defaults: { region: 'NO' }, updatedAt: serverTimestamp(),
    }));
  });
  it('write path — the owner rotates the invite token', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      inviteTokenHash: 'b'.repeat(64), inviteTokenRotatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });
  it('write path — the owner disables the invite token', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      inviteTokenHash: null, updatedAt: serverTimestamp(),
    }));
  });
  it('write path — a joiner with a sealed attempt adds themselves', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], updatedAt: serverTimestamp(),
    }));
  });
  it('write path — an invitee accepts', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], updatedAt: serverTimestamp(),
    }));
  });
  it('write path — a member leaves', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER], updatedAt: serverTimestamp(),
    }));
  });

  // ...and the ceiling holds on every one of them that a stranger can reach.
  it('an unknown key smuggled onto a rename is denied', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      name: 'Nytt namn', evil: 'x'.repeat(5000),
    }));
  });
  it('an unknown key smuggled onto a join is denied', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], evil: 'x'.repeat(5000),
    }));
  });
  it('an unknown key smuggled onto an accept is denied', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'], evil: 'x'.repeat(5000),
    }));
  });
  it('an over-long name on a rename is denied', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), {
      name: 'g'.repeat(NAME_MAX + 1),
    }));
  });
});

// BIN-1135 - de tva tillvaxtgrenarna pinnar `ownerUid`, `name` och `defaults`
// oforandrade i samma skrivning som en medlem laggs till. Ingenting rorde de
// pinnarna: en granskare nollstallde `ownerUid`-villkoret pa join-grenen och
// hela sviten var gron.
//
// Sex handuppraknade fall, tre falt gange tva grenar. Ingen loop och ingen delad
// hjalpare mellan grenarna: klausulerna ar handkopierade i regeln, sa en fix pa
// bara den ena maste falla har. Varje fall skickar en i OVRIGT giltig anslutning
// - beviset seedat, listan vaxer med exakt sig sjalv - sa den enda klausul som
// kan neka ar den pinnade.
describe('groups/{id} growth branches pin ownerUid/name/defaults (BIN-1135)', () => {
  const JOINER = 'other_uid';
  function joinWriting(extra: Record<string, unknown>) {
    return updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, JOINER], ...extra,
    });
  }

  describe('token-join branch', () => {
    beforeEach(async () => {
      await seedGroup({ memberUids: [OWNER] });
      await sealJoinAttempt(JOINER);
    });
    it('the joiner cannot take ownerUid in the same write', async () => {
      await assertFails(joinWriting({ ownerUid: JOINER }));
    });
    it('the joiner cannot rename the group in the same write', async () => {
      await assertFails(joinWriting({ name: 'Kapad' }));
    });
    it('the joiner cannot change defaults in the same write', async () => {
      await assertFails(joinWriting({ defaults: { region: 'NO' } }));
    });
  });

  describe('invite-accept branch', () => {
    beforeEach(async () => {
      await seedGroup({ memberUids: [OWNER] });
      await seedInvite(JOINER);
    });
    it('the invitee cannot take ownerUid in the same write', async () => {
      await assertFails(joinWriting({ ownerUid: JOINER }));
    });
    it('the invitee cannot rename the group in the same write', async () => {
      await assertFails(joinWriting({ name: 'Kapad' }));
    });
    it('the invitee cannot change defaults in the same write', async () => {
      await assertFails(joinWriting({ defaults: { region: 'NO' } }));
    });
  });
});


// BIN-1298 — the group watchlist row's shape. The write shapes below mirror the app's
// three writers in src/lib/firebase/groups.ts; derive them rather than trusting this:
//   git grep -n -A 20 "export async function addToGroupWatchlist" -- src/lib/firebase/groups.ts
//   git grep -n -A 12 "export async function setMemberRating" -- src/lib/firebase/groups.ts
// Every denial writes as a member with an otherwise valid payload, so only the clause
// the test names can be what denies.
describe('groups/{id}/watchlist — field lock (BIN-1298)', () => {
  const MEMBER = 'other_uid';
  const OUTSIDER = 'outsider_uid';
  const outsiderDb = () => testEnv.authenticatedContext(OUTSIDER).firestore();
  const row = (db: ReturnType<typeof ownerDb>, id = 'movie_603') => doc(db, 'groups', GROUP, 'watchlist', id);

  // addToGroupWatchlist's payload, written with { merge: true } like the app.
  function addShape(uid: string, over: Record<string, unknown> = {}) {
    return {
      tmdbId: 603, mediaType: 'movie', title: 'The Matrix', posterPath: '/m.jpg',
      releaseYear: 1999, addedBy: uid, addedAt: serverTimestamp(), ...over,
    };
  }

  // A row as it may already be stored: written before this rule, carrying a stray
  // field and another member's rating.
  async function seedRow(extra: Record<string, unknown> = {}) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'watchlist', 'movie_603'), {
        tmdbId: 603, mediaType: 'movie', title: 'The Matrix', posterPath: '/m.jpg',
        releaseYear: 1999, addedBy: MEMBER, addedAt: Timestamp.fromDate(new Date('2026-01-01')),
        status: 'vill_se', ...extra,
      });
    });
  }

  beforeEach(async () => { await seedGroup({ memberUids: [OWNER, MEMBER] }); });

  describe('the app write paths pass', () => {
    it('a member adds a title', async () => {
      await assertSucceeds(setDoc(row(ownerDb()), addShape(OWNER), { merge: true }));
    });

    it('a title without poster or year can be added', async () => {
      await assertSucceeds(setDoc(row(ownerDb()), addShape(OWNER, { posterPath: null, releaseYear: null }), { merge: true }));
    });

    it('a title of 200 characters can be added', async () => {
      await assertSucceeds(setDoc(row(ownerDb()), addShape(OWNER, { title: 'x'.repeat(200) }), { merge: true }));
    });

    it('a tv title keyed tv_<id> can be added', async () => {
      await assertSucceeds(setDoc(row(ownerDb(), 'tv_1399'), addShape(OWNER, { tmdbId: 1399, mediaType: 'tv' }), { merge: true }));
    });

    // The merge re-add restamps addedBy to whoever added the title last.
    it('another member re-adding an existing title restamps addedBy', async () => {
      await seedRow({ memberRatings: { [MEMBER]: 7 } });
      await assertSucceeds(setDoc(row(ownerDb()), addShape(OWNER), { merge: true }));
    });

    it('the first rating on a stored row without memberRatings passes', async () => {
      await seedRow();
      await assertSucceeds(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: 8 }));
    });

    it('a member changes and clears their own rating next to another member\'s', async () => {
      await seedRow({ memberRatings: { [MEMBER]: 7 } });
      await assertSucceeds(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: 3 }));
      await assertSucceeds(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: 10 }));
      await assertSucceeds(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: deleteField() }));
    });

    it('clearing a rating that was never set passes', async () => {
      await seedRow();
      await assertSucceeds(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: deleteField() }));
    });

    it('a member removes a title', async () => {
      await seedRow();
      await assertSucceeds(deleteDoc(row(ownerDb())));
    });
  });

  describe('create denials', () => {
    it.each([
      ['an unknown key', { status: 'vill_se' }],
      ['memberRatings on create', { memberRatings: { [OWNER]: 5 } }],
      ['a string tmdbId', { tmdbId: '603' }],
      ['an empty title', { title: '' }],
      ['a title of 201 characters', { title: 'x'.repeat(201) }],
      ['a non-string title', { title: 42 }],
      ['an empty posterPath', { posterPath: '' }],
      ['a posterPath of 301 characters', { posterPath: '/' + 'x'.repeat(300) }],
      ['a string releaseYear', { releaseYear: '1999' }],
      ['addedBy naming another member', { addedBy: MEMBER }],
      ['a client-set addedAt', { addedAt: Timestamp.fromDate(new Date('2026-01-01')) }],
    ])('%s is denied', async (_label, over) => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, over), { merge: true }));
    });

    it('an id that does not match mediaType and tmdbId is denied', async () => {
      await assertFails(setDoc(row(ownerDb(), 'movie_604'), addShape(OWNER), { merge: true }));
    });

    it('a negative tmdbId under its own id is denied', async () => {
      await assertFails(setDoc(row(ownerDb(), 'movie_-5'), addShape(OWNER, { tmdbId: -5 }), { merge: true }));
    });

    it('a mediaType outside movie and tv under its own id is denied', async () => {
      await assertFails(setDoc(row(ownerDb(), 'person_603'), addShape(OWNER, { mediaType: 'person' }), { merge: true }));
    });

    it('a non-member cannot add a title', async () => {
      await assertFails(setDoc(row(outsiderDb()), addShape(OUTSIDER), { merge: true }));
    });
  });

  describe('update denials', () => {
    beforeEach(async () => { await seedRow({ memberRatings: { [MEMBER]: 7 } }); });

    it('a re-add naming another member as addedBy is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { addedBy: MEMBER }), { merge: true }));
    });

    it('a re-add deleting addedBy is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { addedBy: deleteField() }), { merge: true }));
    });

    it('a re-add with a client-set addedAt is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { addedAt: Timestamp.fromDate(new Date('2026-02-01')) }), { merge: true }));
    });

    it('a re-add that adds an unknown key is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { extra: 'x' }), { merge: true }));
    });

    it('a re-add that changes tmdbId is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { tmdbId: 604 }), { merge: true }));
    });

    it('a re-add with a title of 201 characters is denied', async () => {
      await assertFails(setDoc(row(ownerDb()), addShape(OWNER, { title: 'x'.repeat(201) }), { merge: true }));
    });

    it('setting another member\'s rating is denied', async () => {
      await assertFails(updateDoc(row(ownerDb()), { [`memberRatings.${MEMBER}`]: 1 }));
    });

    it('deleting another member\'s rating is denied', async () => {
      await assertFails(updateDoc(row(ownerDb()), { [`memberRatings.${MEMBER}`]: deleteField() }));
    });

    it('setting your own and another member\'s rating in one write is denied', async () => {
      await assertFails(updateDoc(row(ownerDb()), {
        [`memberRatings.${OWNER}`]: 5, [`memberRatings.${MEMBER}`]: 1,
      }));
    });

    it.each([
      ['0', 0],
      ['11', 11],
      ['7.5', 7.5],
      ['a string', '7'],
    ])('a rating of %s is denied', async (_label, value) => {
      await assertFails(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: value }));
    });

    it('replacing memberRatings with a non-map is denied', async () => {
      await assertFails(updateDoc(row(ownerDb()), { memberRatings: 'x' }));
    });

    it('a rating together with a title change is denied', async () => {
      await assertFails(updateDoc(row(ownerDb()), { [`memberRatings.${OWNER}`]: 5, title: 'Annan' }));
    });

    it('a non-member cannot rate', async () => {
      await assertFails(updateDoc(row(outsiderDb()), { [`memberRatings.${OUTSIDER}`]: 5 }));
    });
  });
});

// BIN-532/BIN-533: members/{memberUid} create rule (firestore.rules) gates on
// `request.auth.uid in get(groups/{groupId}).data.memberUids` — a get() that
// resolves against the database state BEFORE the whole batch/transaction,
// never a sibling write queued in the SAME commit. Direct proof (against the
// real emulator, not a mock) that a client writeBatch combining "add uid to
// memberUids" + "create members/{uid}" in one commit is permission-denied,
// while the same two writes done as separate awaited operations succeed —
// this is exactly the class of bug that broke createGroup's short-lived
// atomic-batch version and would have broken joinGroupViaToken/
// acceptGroupInvite identically had they been batched the same way.
// groups.ts's own suite mocks firebase/firestore and is structurally blind
// to this; only a real-rules test can catch it.
describe('groups members/{memberUid} create — batch vs sequential (BIN-532/BIN-533)', () => {
  it('CANNOT create in one batch: group-doc CREATE (owner self-add) + owner member-doc CREATE together', async () => {
    // Mirrors createGroup's pre-fix shape: brand-new group + owner's member
    // doc, both queued in a single client batch.
    const db = ownerDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', 'newgrp'), {
      ownerUid: OWNER, memberUids: [OWNER], name: 'Ny grupp',
      defaults: { region: 'SE' }, inviteTokenHash: null, inviteTokenRotatedAt: null,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'groups', 'newgrp', 'members', OWNER), {
      uid: OWNER, joinedAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
  });

  it('CAN create sequentially: group-doc CREATE (owner self-add), THEN (separate awaited write) owner member-doc CREATE', async () => {
    const db = ownerDb();
    await assertSucceeds(setDoc(doc(db, 'groups', 'newgrp2'), {
      ownerUid: OWNER, memberUids: [OWNER], name: 'Ny grupp', defaults: { region: 'SE' },
      inviteTokenHash: null, inviteTokenRotatedAt: null,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(db, 'groups', 'newgrp2', 'members', OWNER), {
      uid: OWNER, joinedAt: serverTimestamp(),
    }));
  });

  it('CANNOT join in one batch: group-doc UPDATE (add self via sealed joinAttempt) + member-doc CREATE together', async () => {
    // Mirrors joinGroupViaToken step 2's pre-fix shape.
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    const db = otherDb();
    const batch = writeBatch(db);
    batch.update(doc(db, 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] });
    batch.set(doc(db, 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', joinedAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
  });

  it('CAN join sequentially: group-doc UPDATE, THEN (separate awaited write) member-doc CREATE', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    const db = otherDb();
    await assertSucceeds(updateDoc(doc(db, 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
    await assertSucceeds(setDoc(doc(db, 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', joinedAt: serverTimestamp(),
    }));
  });

  it('CANNOT accept-invite in one batch: group-doc UPDATE (add self via invite) + member-doc CREATE together', async () => {
    // Mirrors acceptGroupInvite's pre-fix shape (invite-delete omitted — not
    // the mechanism under test here).
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    const db = otherDb();
    const batch = writeBatch(db);
    batch.update(doc(db, 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] });
    batch.set(doc(db, 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', joinedAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
  });

  it('CAN accept-invite sequentially: group-doc UPDATE, THEN (separate awaited write) member-doc CREATE', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedInvite('other_uid');
    const db = otherDb();
    await assertSucceeds(updateDoc(doc(db, 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
    await assertSucceeds(setDoc(doc(db, 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', joinedAt: serverTimestamp(),
    }));
  });
});


// BIN-1063 steg 1. joinedAt blir tilldelningsnyckeln när en ägarlös grupp lämnas
// över till den medlem som varit med längst, så fältet måste vara serverns tid och
// oföränderligt efteråt. Varje villkor drivs i BÅDA riktningar: den skärpta regeln
// fäller det förfalskade fallet, och den lagliga vägen står kvar grön — ett test som
// bara pinnar nekandet är också uppfyllt av en mätning som aldrig nådde regeln.
//
// Muteringar som ska fälla den här sviten. Vilket fall som tar vilken mutering
// står i fallets egen titel, inte som en uppräkning här — och kör muteringen
// hellre än att lita på meningen:
//   (a) create-pinningen försvagas: request.time byts mot något som ett
//       klientvalt värde också uppfyller;
//   (b) update-jämförelsen tas bort;
//   (c) update slår upp fältet bart i stället för med default, så ett
//       medlemsdokument utan fältet inte längre går att uppdatera.
// Ingen describe.each här: fallen är handuppräknade, så inget rosterkrav behövs.
describe('groups members/{memberUid} joinedAt — pinnad vid create, oföränderlig vid update (BIN-1063 steg 1)', () => {
  const BACKDATED = Timestamp.fromMillis(0);
  const FUTURE = Timestamp.fromMillis(Date.now() + 86_400_000);

  function memberPayload(uid: string, over: Record<string, unknown> = {}) {
    return { uid, joinedAt: serverTimestamp(), ...over };
  }

  // Seedat med reglerna AVSTÄNGDA, så create-regeln under prövning aldrig är det
  // som avgör om ett update-fall passerar.
  async function seedMemberDoc(uid: string, data: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'members', uid), data);
    });
  }

  // ---- CREATE, medlemmens egen gren ----

  it('en medlem KAN skapa sitt eget member-doc med serverTimestamp()', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertSucceeds(setDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      memberPayload('other_uid'),
    ));
  });

  it('en medlem KAN INTE skapa sitt eget member-doc med ett bakåtdaterat joinedAt', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertFails(setDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      memberPayload('other_uid', { joinedAt: BACKDATED }),
    ));
  });

  it('en medlem KAN INTE skapa sitt eget member-doc med ett framtida joinedAt', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertFails(setDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      memberPayload('other_uid', { joinedAt: FUTURE }),
    ));
  });

  // ---- CREATE av en ANNAN medlems rad (BIN-1167) ----

  it('ägaren KAN INTE skapa ett annat medlems-doc, ens med ett giltigt joinedAt (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertFails(setDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', 'm2'),
      memberPayload('m2'),
    ));
  });

  it('ägaren KAN INTE skapa ett annat medlems-doc, inte heller med ett bakåtdaterat joinedAt (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertFails(setDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', 'm2'),
      memberPayload('m2', { joinedAt: BACKDATED }),
    ));
  });

  // ---- UPDATE ----

  it('en medlem KAN INTE ändra joinedAt på sitt eget befintliga member-doc', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedMemberDoc('other_uid', {
      uid: 'other_uid',
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertFails(updateDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      { joinedAt: BACKDATED },
    ));
  });

  // Den positiva tvillingen. Utan den passerar en mutant som blockerar VARJE
  // uppdatering av ett medlems-doc — och det är formen updateMemberProviders har.
  it('en medlem KAN uppdatera providers utan att röra joinedAt (updateMemberProviders form)', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedMemberDoc('other_uid', {
      uid: 'other_uid', providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(updateDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      { providers: [8, 119] },
    ));
  });

  it('ägaren KAN INTE ändra joinedAt på ett annat medlems-doc', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedMemberDoc('m2', {
      uid: 'm2',
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertFails(updateDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', 'm2'),
      { joinedAt: BACKDATED },
    ));
  });

  it('ägaren KAN INTE uppdatera ett annat medlems-doc, ens utan att röra joinedAt (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedMemberDoc('m2', {
      uid: 'm2',
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    // Fältet är `providers`, inte `notifications` som det var före BIN-1155:
    // `notifications` finns inte längre på dokumentet och fälls numera av
    // nyckellistan, vilket hade gjort testet grönt av fel skäl.
    await assertFails(updateDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', 'm2'),
      { providers: [8] },
    ));
  });

  // BIN-1167. Fixturen är ett fullt, giltigt dokument, så varje annat villkor på
  // update är uppfyllt och nekandet kan bara komma från att skrivaren inte är raden.
  // Kontrollen åt andra hållet: samma skrivning från medlemmen själv går igenom.
  it('ägaren KAN INTE skriva photoURL eller providers på en annan medlems rad, medlemmen själv kan (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedMemberDoc('m2', {
      uid: 'm2',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    const m2Db = () => testEnv.authenticatedContext('m2').firestore();
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP, 'members', 'm2'), {
      photoURL: 'https://example.com/annan.png',
    }));
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP, 'members', 'm2'), {
      providers: [8, 119],
    }));
    await assertSucceeds(updateDoc(doc(m2Db(), 'groups', GROUP, 'members', 'm2'), {
      photoURL: 'https://example.com/egen.png',
      providers: [8, 119],
    }));
  });

  it('ägaren kan fortfarande skapa och uppdatera sin EGEN rad (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await assertSucceeds(setDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', OWNER),
      memberPayload(OWNER),
    ));
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP, 'members', OWNER), {
      providers: [8],
    }));
  });

  // Det bärande fallet. Ett medlems-doc utan joinedAt — skrivet utanför appen —
  // skulle med en bar fältuppslagning aldrig gå att uppdatera igen, och det är en
  // levande utelåsning som ingen av testerna ovan kan se.
  it('ett member-doc som SAKNAR joinedAt går fortfarande att uppdatera', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedMemberDoc('other_uid', { uid: 'other_uid', providers: [8] });
    await assertSucceeds(updateDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
      { providers: [8, 119] },
    ));
  });

  // ---- DELETE: oförändrad. Uppdelningen i tre allow-rader får inte ha gett
  // delete någon referens till joinedAt — en delete bär ingen request.resource,
  // och ett medlems-doc som inte går att radera bryter raderingskaskaden. ----

  it('en medlem kan fortfarande radera sitt eget member-doc', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedMemberDoc('other_uid', {
      uid: 'other_uid',
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(deleteDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
    ));
  });

  it('ägaren kan fortfarande radera ett annat medlems-doc', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedMemberDoc('m2', {
      uid: 'm2',
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(deleteDoc(
      doc(ownerDb(), 'groups', GROUP, 'members', 'm2'),
    ));
  });

  it('ett member-doc utan joinedAt går fortfarande att radera', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedMemberDoc('other_uid', { uid: 'other_uid' });
    await assertSucceeds(deleteDoc(
      doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'),
    ));
  });
});




// BIN-1155. Fore den har biljetten hade medlemsblocket ingen nyckellista och inga
// vardegranser alls — matt over intervallet med `grep -c hasOnly`, som gav 0 pa 48
// rader. Dokumentet ar lasbart for varje medlem i gruppen, sa vem som helst med
// skrivratt kunde lagga godtyckliga toppnivafalt pa nagot alla i gruppen laser om.
//
// Varje nekande har sin positiva tvilling: utan den bevisar ett fallande test bara att
// NAGOT nekade, inte att det var klausulen testet heter efter.
describe('groups members/{memberUid} — nyckellista, vardegranser och identitet (BIN-1155)', () => {
  // Anroparens egen profil. `matchesOwnIdentity` gor ett get() mot users/{uid}, och ett
  // get() mot ett dokument som inte finns KASTAR och nekar hela regeln — en oseedad
  // anropare hade gjort varje test harunder gront av fel skal (BIN-1127).
  async function seedProfile(uid: string, fields: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), fields);
    });
  }

  // Seedat med reglerna AVSTANGDA, sa create-regeln aldrig ar det som avgor om ett
  // update-fall passerar. Egen kopia: syskonblockets helper ar scopad dit.
  async function seedExistingMember(uid: string, data: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'members', uid), data);
    });
  }

  it('den fulla faltuppsattningen memberFields() skriver passerar', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin', username: 'malin' });
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      username: 'malin',
      photoURL: 'https://example.com/a.png',
      providers: [8, 76],
      joinedAt: serverTimestamp(),
    }));
  });

  // Den avgorande formen for produktionen: `memberFields()` skriver ALLTID username och
  // photoURL, bada typade `string | null`. Ett bart `is string` hade nekat varje
  // gruppskapande och varje join for ett konto utan avatar eller utan anvandarnamn.
  it('null i username och photoURL passerar — kontot utan avatar maste kunna ga med', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      username: null,
      photoURL: null,
      providers: [],
      joinedAt: serverTimestamp(),
    }));
  });

  it('ett frammande falt nekas', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      providers: [],
      joinedAt: serverTimestamp(),
      hemlighet: 'x',
    }));
  });

  // `role` och `notifications` togs BORT ur skrivvagen (Malins beslut 2026-09-12 —
  // ingen av dem hade en lasare i appen). Testet ar darfor inte kosmetiskt: det ar
  // det som haller dem borta om nagon ateranvander en gammal payload.
  it('de borttagna falten role och notifications nekas', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      role: 'owner',
      joinedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      notifications: false,
      joinedAt: serverTimestamp(),
    }));
  });

  it('ett displayName over 80 tecken nekas, 80 exakt passerar', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    const over = 'x'.repeat(81);
    const exact = 'x'.repeat(80);
    await seedProfile('other_uid', { displayName: over });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: over, joinedAt: serverTimestamp(),
    }));
    await seedProfile('other_uid', { displayName: exact });
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: exact, joinedAt: serverTimestamp(),
    }));
  });

  // Bada sidor av taket. Ett test som bara provar OVER gransen ar uppfyllt ocksa av ett
  // tak som satts for lagt — huset pinnar exakta granser fran bada hallen. Ett eget
  // `it` per tak med flit: den forsta lyckade skrivningen SKAPAR dokumentet, sa ett
  // andra par i samma test blir updates dar `joinedAt`-lasningen fangar dem forst och
  // testet blir rott av fel skal.
  it('photoURL pinnas pa bada sidor av sitt tak', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: 'Malin', photoURL: 'h'.repeat(501), joinedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: 'Malin', photoURL: 'h'.repeat(500), joinedAt: serverTimestamp(),
    }));
  });

  it('providers pinnas pa bada sidor av sitt tak', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      providers: Array.from({ length: 101 }, (_, i) => i),
      joinedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid',
      displayName: 'Malin',
      providers: Array.from({ length: 100 }, (_, i) => i),
      joinedAt: serverTimestamp(),
    }));
  });

  it('ett ogiltigt anvandarnamn nekas', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin', username: 'INTE GILTIGT' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: 'Malin', username: 'INTE GILTIGT', joinedAt: serverTimestamp(),
    }));
  });

  // LIVE-halet, inte hardning. `memberDocToObject` foredrar FALTET framfor
  // dokument-id:t (`data.uid ?? id`) och `GroupMembersPanel` skickar faltets varde till
  // `removeMember`, sa ett forfalskat uid fick agarens nasta "ta bort"-klick att
  // radera en ANNAN medlem.
  it('uid-faltet kan inte peka pa en annan medlem an radens egen', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: OWNER, displayName: 'Malin', joinedAt: serverTimestamp(),
    }));
  });

  it('ett displayName som inte ar skrivarens eget nekas', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin' });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: 'Nagon Annan', joinedAt: serverTimestamp(),
    }));
  });

  it('agaren kan inte skapa en ANNAN medlems rad, inte heller med ett namn (BIN-1167)', async () => {
    await seedGroup({ memberUids: [OWNER, 'm2'] });
    await seedProfile(OWNER, { displayName: 'Agaren' });
    await seedProfile('m2', { displayName: 'Medlemmen' });
    await assertFails(setDoc(doc(ownerDb(), 'groups', GROUP, 'members', 'm2'), {
      uid: 'm2', displayName: 'Medlemmen', joinedAt: serverTimestamp(),
    }));
  });

  // Vid en UPDATE ar request.resource.data hela dokumentet EFTER skrivningen, inte
  // patchen. Ett villkor snavare an det som redan star lagrat nekar darfor varje
  // partiell patch — och bada formerna nedan kor i produktion sedan BIN-1162/BIN-536.
  it('updateMemberIdentitys tvanyckelspatch passerar mot ett fullt dokument', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Nytt Namn', username: 'nytt_namn' });
    await seedExistingMember('other_uid', {
      uid: 'other_uid',
      displayName: 'Gammalt',
      username: 'gammalt',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      displayName: 'Nytt Namn', username: 'nytt_namn',
    }));
  });

  // DET AVGORANDE FALLET, och det som forsta utkastet av regeln fick fel. Vid en update
  // ar request.resource.data hela EFTERdokumentet, sa en rad vars lagrade namn hunnit bli
  // inaktuellt — precis den rest BIN-1162:s daterade post accepterar — hade med en
  // ovillkorlig identitetsbindning fallt VARJE uppdatering av raden, aven en som aldrig
  // ror namnet. Det hade stangt lakningsvagen posten vilar pa. Regeln binder darfor bara
  // ett falt som FAKTISKT andras.
  it('en providers-patch passerar aven nar radens lagrade namn ar inaktuellt', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Nytt Namn', username: 'nytt_namn' });
    await seedExistingMember('other_uid', {
      uid: 'other_uid',
      displayName: 'Gammalt Namn',
      username: 'gammalt',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      providers: [8, 76],
    }));
  });

  // Och forfalskningen ar anda stangd: att ANDRA faltet kraver fortfarande din egen
  // live-profil. Utan den har tvillingen vore mjukningen ovan en oppning.
  it('att ANDRA namnet till nagon annans nekas aven fran ett inaktuellt utgangslage', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Nytt Namn', username: 'nytt_namn' });
    await seedExistingMember('other_uid', {
      uid: 'other_uid',
      displayName: 'Gammalt Namn',
      username: 'gammalt',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      displayName: 'Nagon Annan',
    }));
  });

  // Den tredje formen, och den som forsta versionen av regeln slappte igenom:
  // `deleteField()` TAR BORT nyckeln i stallet for att andra den, och da ser bade
  // typkontrollen och `isOwnIdentity` ett franvarande falt. Att forfalska var stangt;
  // att TOMMA var det inte. Fyndet ar sakerhetsgranskarens, bevisat mot emulatorn.
  it('namnet kan inte RADERAS bort ur raden, varken av en sjalv eller av agaren', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile(OWNER, { displayName: 'Agaren' });
    await seedProfile('other_uid', { displayName: 'Malin', username: 'malin' });
    await seedExistingMember('other_uid', {
      uid: 'other_uid',
      displayName: 'Malin',
      username: 'malin',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      displayName: deleteField(),
    }));
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP, 'members', 'other_uid'), {
      displayName: deleteField(),
    }));
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      username: deleteField(),
    }));
  });

  it('updateMemberProviders ennyckelspatch passerar mot ett fullt dokument', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await seedProfile('other_uid', { displayName: 'Malin', username: 'malin' });
    await seedExistingMember('other_uid', {
      uid: 'other_uid',
      displayName: 'Malin',
      username: 'malin',
      photoURL: null,
      providers: [8],
      joinedAt: Timestamp.fromMillis(1_700_000_000_000),
    });
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP, 'members', 'other_uid'), {
      providers: [8, 76],
    }));
  });
});


// Varför en icke-ägande medlem som redan står i memberUids inte kan läggas till
// en gång till — vilket är den skrivning båda join-flödena inleder med.
//
// Det är INTE joinedAt-pinningen som stoppar den — det är gruppdokumentets egen
// update-regel, som funnits sedan tidigare: både token-join-grenen och
// invite-accept-grenen kräver uttryckligen att uid INTE redan står i memberUids.
// En ny arrayUnion av ett uid som redan är med når därför inte den vägen.
//
// groups.test.ts mockar hela firebase/firestore, så varje write resolvar där och
// inga regler utvärderas — ett test som påstod att spöket självläker var grönt av
// fel skäl.
describe('groups memberUids — en icke-ägande medlem kan inte läggas till igen (BIN-1063 steg 1)', () => {
  it('en icke-ägande medlem KAN INTE arrayUnion:a sitt eget uid en gång till, ens med ett giltigt joinAttempt', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await sealJoinAttempt('other_uid');
    // Exakt den write ett reparationsförsök skulle göra: samma medlemsuppsättning,
    // uid:et redan med.
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'],
    }));
  });

  it('kontrollen åt andra hållet: samma write går igenom när uid ännu INTE är medlem', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'],
    }));
  });
});


// BIN-1274. Reparationsvägen i docs/RUNBOOK.md §5h och posten `## BIN-1097` i
// accepted-deviations.md: spöket lämnar gruppen och går med igen. Varje steg är
// exakt den skrivning appen gör — utträdet som `removeMember`s batch, inträdet som
// `joinGroupViaToken`s tre skrivningar — och ingen fixtur förseglar ett joinAttempt
// åt den, så token-hashspärren är med i provet.
describe('groups — en spöke-medlem kan lämna och gå med igen (BIN-1274)', () => {
  const TOKEN = 'ghost-repair-token';

  it('utträdet går igenom fast medlemsdokumentet saknas, och därefter ett nytt inträde via token', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'], inviteTokenHash: sha256Hex(TOKEN) });
    // Medlemsraden binds till skrivarens live-profil (`matchesOwnIdentity`), så
    // profilen seedas och raden bär samma fält som `memberFields` skriver — annars
    // vore identitetskontrollen vakuöst sann och provet bevisade en annan skrivning.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'other_uid'), { displayName: 'Spöket', username: 'spoket' });
    });
    const db = otherDb();

    // Förutsättningen: det är ett spöke, inte en vanlig medlem.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDoc(doc(ctx.firestore(), 'groups', GROUP, 'members', 'other_uid'));
      expect(snap.exists()).toBe(false);
    });

    const leave = writeBatch(db);
    leave.update(doc(db, 'groups', GROUP), { memberUids: arrayRemove('other_uid'), updatedAt: serverTimestamp() });
    leave.delete(doc(db, 'groups', GROUP, 'members', 'other_uid'));
    leave.delete(doc(db, 'groups', GROUP, 'household', 'other_uid'));
    await assertSucceeds(leave.commit());

    await assertSucceeds(setDoc(doc(db, 'groups', GROUP, 'joinAttempts', 'other_uid'), {
      token: TOKEN, createdAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(db, 'groups', GROUP), {
      memberUids: arrayUnion('other_uid'), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(db, 'groups', GROUP, 'members', 'other_uid'), {
      uid: 'other_uid', displayName: 'Spöket', username: 'spoket', photoURL: null, providers: [8],
      joinedAt: serverTimestamp(),
    }));

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const group = await getDoc(doc(ctx.firestore(), 'groups', GROUP));
      expect(group.data()?.memberUids).toEqual([OWNER, 'other_uid']);
      const member = await getDoc(doc(ctx.firestore(), 'groups', GROUP, 'members', 'other_uid'));
      expect(member.exists()).toBe(true);
    });
  });
});


// BIN-1291. Kedjan: en grupp med samma id som ett befintligt konto, och en titelrad
// med `status` under den. Schemalagda funktioner tar mottagaren ur
// `ref.parent.parent.id`, som för en gruppsökväg är grupp-id:t — alltså offrets uid.
describe('groups — ett grupp-id får inte vara ett befintligt kontos id (BIN-1291)', () => {
  const VICTIM = 'victim_uid';

  // Före fixen gick båda skrivningarna igenom — mätt 2026-09-23 med samma fixtur och
  // assertSucceeds. Nu nekas gruppen, så titelraden under den kan aldrig skapas.
  const group = () => ({
    ownerUid: OWNER, memberUids: [OWNER], name: 'Grupp', defaults: { region: 'SE' },
    inviteTokenHash: null, inviteTokenRotatedAt: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });

  it('en grupp med samma id som ett befintligt konto nekas', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', VICTIM), { displayName: 'Offret' });
    });
    await assertFails(setDoc(doc(ownerDb(), 'groups', VICTIM), group()));
  });

  // Kontrollen: samma fixtur med ett id som inget konto har går igenom, så nekandet
  // ovan kommer från id-spärren och inte från något annat villkor.
  it('samma grupp med ett id som inget konto har går igenom', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'groups', 'fresh_group_id'), group()));
  });
});

describe('groups sessionHistory pickedByUid anti-forge', () => {
  const validPick = {
    sessionId: 's1', pickedByUid: 'other_uid', pickedTmdbId: 603, mediaType: 'movie',
    mediaTitle: 'The Matrix', posterPath: null, participantUids: ['owner_uid', 'other_uid'],
    pickedAt: serverTimestamp(),
  };
  it('a member can log a pick attributed to themselves', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertSucceeds(setDoc(doc(otherDb(), 'groups', GROUP, 'sessionHistory', 's1'), validPick));
  });
  it('a member cannot forge a pick as another user', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'sessionHistory', 's2'), {
      ...validPick, sessionId: 's2', pickedByUid: OWNER,
    }));
  });
  // BIN-1145, ported from `scripts/test-rules.mjs`, deleted in this commit. The
  // identity pin had
  // two cases here; the key ceiling beside it had none.
  it('a pick carrying an unknown field is denied', async () => {
    await seedGroup({ memberUids: [OWNER, 'other_uid'] });
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'sessionHistory', 's3'), {
      ...validPick, sessionId: 's3', evil: 'x'.repeat(5000),
    }));
  });
});

// BIN-1145 — ported from `scripts/test-rules.mjs`, deleted in this commit.
// Nothing ever ran that script: no npm script and no workflow invoked it,
// so it had been red at HEAD for an unknown length of time on a case its own
// fixture had outgrown (an anon participant keyed `p1`, where BIN-509's
// `anonShapedPid` requires 32 lowercase-hex characters — the rule was right and
// the fixture was stale).
//
// These are the cases that existed ONLY there. Each was checked against this file
// before being moved; the rest of the script overlapped what is already here.

// [M1] The follow mirror. `existsAfter` is what stops a stranger writing a
// follower into someone else's tree, and it is the one clause a single-document
// write can never satisfy — the honest follow writes both halves in one batch.
describe('users/{uid}/followers — the forge guard (BIN-1145, ported)', () => {
  it('a follower doc written alone, with no matching following doc, is denied', async () => {
    await assertFails(setDoc(
      doc(otherDb(), 'users', OWNER, 'followers', 'other_uid'),
      { followedAt: serverTimestamp() },
    ));
  });
  it('a stranger cannot write a follower doc naming somebody else', async () => {
    // The doc id is the follower. Writing one for a third party is a forged
    // relationship in the victim's own tree.
    await assertFails(setDoc(
      doc(otherDb(), 'users', OWNER, 'followers', 'third_party'),
      { followedAt: serverTimestamp() },
    ));
  });
});

// [H2] The Tillsammans participant document's key list and its displayName bound.
// The BIN-24/509/540 blocks above all pass a fixed `displayName`, so neither the
// key ceiling nor the length bound had a case anywhere in this suite.
describe('sessions/{id}/participants — key list + displayName bound (BIN-1145, ported)', () => {
  function participant(over: Record<string, unknown> = {}) {
    return {
      uid: null, displayName: 'Gast', providers: [8, 337], vetoRemaining: 1,
      isHost: false, joinedAt: serverTimestamp(), lastActiveAt: serverTimestamp(),
      ...over,
    };
  }
  it('a valid anonymous participant is still accepted', async () => {
    await assertSucceeds(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1), participant(),
    ));
  });
  it('an unknown field is denied', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ evil: 'x'.repeat(10000) }),
    ));
  });
  it('an over-long displayName is denied', async () => {
    await assertFails(setDoc(
      doc(anonDb(), 'sessions', 's1', 'participants', ANON1),
      participant({ displayName: 'x'.repeat(200) }),
    ));
  });
});

// BIN-100: collaborative lists — owner manages editors[], editors edit items only.
// BIN-1207. Taket bor i `firestore.rules`. Läs det DÄRIFRÅN i stället för att skriva av
// talet: ett test som bär sin egen kopia av en delad konstant står kvar grönt när regeln
// flyttar sig. Mönstret ankrar på DEKLARATIONEN, inte på värdet ensamt — en kommentar
// som råkar nämna samma tal ska inte kunna uppfylla det.
const MAX_LIST_ITEMS = (() => {
  const m = /function maxListItems\(\)\s*\{\s*return\s+(\d+);\s*\}/
    .exec(readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'));
  return m ? Number(m[1]) : NaN;
})();

// Bygg arrayen programmatiskt — `seedCollabList` hårdkodade `items: []`, och ett TOMT
// men rätt-typat fält gör den tysta muteringen tyst: `resource.data` i stället för
// `request.resource.data` läser likadant när båda är tomma.
function listItems(n: number, offset = 0) {
  return Array.from({ length: n }, (_, i) => ({ tmdbId: offset + i + 1, mediaType: 'movie' }));
}

function listCreatePayload(extra: Record<string, unknown>) {
  return {
    uid: OWNER, title: 'Ny lista', description: '', isPublic: true,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  };
}

async function seedCollabList(
  listId: string,
  opts: { isPublic: boolean; editors: string[]; itemCount?: number; omitItems?: boolean; rawItems?: unknown },
) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const base: Record<string, unknown> = {
      uid: OWNER, title: 'Delad lista', description: '', isPublic: opts.isPublic,
      editors: opts.editors, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    };
    // `omitItems` seedar den legacy-form som saknar fältet helt. Utan den kan inget test
    // visa att en ovillkorlig items-klausul hade låst ägaren ute för alltid.
    // `rawItems` seedar ett FELTYPAT lagrat värde — den form ett dokument kunde få innan
    // BIN-1207 band `items` på ägarens och creates grenar. Seedningen går genom
    // rules-bypassen, så värdet avvisas inte vid seedningen utan når regeln.
    if (opts.rawItems !== undefined) base.items = opts.rawItems;
    else if (!opts.omitItems) base.items = listItems(opts.itemCount ?? 0);
    await setDoc(doc(ctx.firestore(), 'lists', listId), base);
  });
}

describe('lists collaborative editing (BIN-100)', () => {
  it('owner can add an editor', async () => {
    await seedCollabList('cl1', { isPublic: true, editors: [] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cl1'),
      { editors: ['other_uid'], updatedAt: serverTimestamp() }));
  });
  it('editor can add items (items-only update)', async () => {
    await seedCollabList('cl2', { isPublic: true, editors: ['other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cl2'),
      { items: [{ tmdbId: 1, mediaType: 'movie' }], updatedAt: serverTimestamp() }));
  });
  it('editor may omit updatedAt (hasOnly is a ceiling, not a floor)', async () => {
    await seedCollabList('cl2b', { isPublic: true, editors: ['other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cl2b'), { items: [{ tmdbId: 2 }] }));
  });
  it('editor CANNOT change isPublic', async () => {
    await seedCollabList('cl3', { isPublic: false, editors: ['other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl3'), { isPublic: true }));
  });
  it('editor CANNOT change the editors list (no escalation)', async () => {
    await seedCollabList('cl4', { isPublic: true, editors: ['other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl4'), { editors: ['other_uid', 'sneaky'] }));
  });
  it('non-editor non-owner cannot update', async () => {
    await seedCollabList('cl5', { isPublic: true, editors: [] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl5'), { items: [], updatedAt: serverTimestamp() }));
  });
  it('editor can read a private list they edit', async () => {
    await seedCollabList('cl6', { isPublic: false, editors: ['other_uid'] });
    await assertSucceeds(getDoc(doc(otherDb(), 'lists', 'cl6')));
  });
  it('non-editor cannot read a private list', async () => {
    await seedCollabList('cl7', { isPublic: false, editors: [] });
    await assertFails(getDoc(doc(otherDb(), 'lists', 'cl7')));
  });
  it('editor CAN remove ONLY themselves from editors[] (BIN-149 deletion cascade)', async () => {
    await seedCollabList('cl8', { isPublic: true, editors: ['other_uid', 'third_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cl8'),
      { editors: ['third_uid'], updatedAt: serverTimestamp() }));
  });
  it('editor CANNOT drop another editor while leaving (self-leave is exact, BIN-149)', async () => {
    await seedCollabList('cl9', { isPublic: true, editors: ['other_uid', 'third_uid'] });
    // other_uid removes self AND third_uid → not equal to old.removeAll([self]) → denied
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl9'),
      { editors: [], updatedAt: serverTimestamp() }));
  });
  it('non-editor cannot invoke the self-leave branch (BIN-149)', async () => {
    await seedCollabList('cl10', { isPublic: true, editors: ['third_uid'] });
    // other_uid is not in editors[] → the `uid in editors` guard blocks the branch
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl10'),
      { editors: [], updatedAt: serverTimestamp() }));
  });

  // BIN-1195 — samredigerarens items-gren binder items till en lista.
  //
  // Fixturen uppfyller grenens tidigare klausuler: anroparen är inloggad, uid:t står i
  // editors[], och de ändrade nycklarna ligger inom ['items','updatedAt']. Därför är
  // typklausulen den som nekar, och inte en klausul som fanns långt före den här
  // biljetten. Seed och anropare är desamma som i de gröna syskonen cl2/cl2b.
  //
  // Ett negativt fall per feltyp: sträng, tal och map. Ingen av dem prövar elementens
  // form — det går inte i regelspråket.
  it('editor CANNOT write items as a string (BIN-1195)', async () => {
    await seedCollabList('cl11', { isPublic: true, editors: ['other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl11'),
      { items: 'not-a-list', updatedAt: serverTimestamp() }));
  });
  it('editor CANNOT write items as a number (BIN-1195)', async () => {
    await seedCollabList('cl12', { isPublic: true, editors: ['other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl12'),
      { items: 5, updatedAt: serverTimestamp() }));
  });
  it('editor CANNOT write items as a map (BIN-1195)', async () => {
    await seedCollabList('cl13', { isPublic: true, editors: ['other_uid'] });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cl13'),
      { items: { tmdbId: 1 }, updatedAt: serverTimestamp() }));
  });

  // De två formerna produktionskoden faktiskt skickar måste fortsätta gå igenom.
  // addItemToList skickar en arrayUnion-TRANSFORM, removeItemFromList en filtrerad
  // literal array (src/hooks/useLists.ts). Transformen hade aldrig prövats mot den här
  // grenen — det negativa testet ovan hade förblivit grönt även om typklausulen stängde
  // produktionsvägen, så utan de här två bevisar bunten bara halva kontraktet.
  it('editor can still add via arrayUnion — the real addItemToList shape (BIN-1195)', async () => {
    await seedCollabList('cl14', { isPublic: true, editors: ['other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cl14'),
      { items: arrayUnion({ tmdbId: 7, mediaType: 'movie' }), updatedAt: serverTimestamp() }));
  });
  it('editor can still write a filtered literal array — the real removeItemFromList shape (BIN-1195)', async () => {
    await seedCollabList('cl15', { isPublic: true, editors: ['other_uid'] });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cl15'),
      { items: [{ tmdbId: 9, mediaType: 'tv' }], updatedAt: serverTimestamp() }));
  });
});

// BIN-1207 — taket på ANTALET element i lists.items, på alla tre skrivvägarna.
//
// Taket binder antal. Det binder inte byte och inte elementens form; se posten
// `## BIN-1207` i .claude/rules/accepted-deviations.md.
//
// Spärrhaken är `after <= tak || after <= before`. Den andra halvan är det som gör att en
// lista som hunnit växa förbi taket fortfarande går att krympa OCH att få sina övriga
// fält redigerade — ett strikt `<` hade låst ägaren ute från sin egen lista.
describe('lists items cap (BIN-1207)', () => {
  // Golvet körs FÖRE varje gränstest. Utan det ger ett regex som slutat matcha NaN, och
  // varje jämförelse nedan blir meningslös i stället för högljudd.
  it('taket går att läsa ur firestore.rules', () => {
    expect(Number.isInteger(MAX_LIST_ITEMS)).toBe(true);
    expect(MAX_LIST_ITEMS).toBeGreaterThan(0);
  });

  // ---- create ----
  it('create MED exakt taket går igenom', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'lists', 'cap-c1'),
      listCreatePayload({ items: listItems(MAX_LIST_ITEMS) })));
  });
  it('create ETT över taket nekas', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'lists', 'cap-c2'),
      listCreatePayload({ items: listItems(MAX_LIST_ITEMS + 1) })));
  });
  // Typkontrollen fanns före BIN-1207 bara på samredigerarens gren. De här två är alltså
  // ny täckning på vägar som inte hade någon — utan dem kan `items is list` tas bort ur
  // isValidList med hela sviten grön.
  it('create med items som en sträng nekas', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'lists', 'cap-c3'),
      listCreatePayload({ items: 'not-a-list' })));
  });
  it('create HELT utan items går igenom', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'lists', 'cap-c4'), listCreatePayload({})));
  });

  // ---- ägarens update-gren ----
  it('ägaren kan skriva exakt taket', async () => {
    await seedCollabList('cap-o1', { isPublic: true, editors: [] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cap-o1'),
      { items: listItems(MAX_LIST_ITEMS), updatedAt: serverTimestamp() }));
  });
  it('ägaren nekas ett över taket', async () => {
    await seedCollabList('cap-o2', { isPublic: true, editors: [] });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-o2'),
      { items: listItems(MAX_LIST_ITEMS + 1), updatedAt: serverTimestamp() }));
  });
  it('ägaren nekas items som en sträng', async () => {
    await seedCollabList('cap-o3', { isPublic: true, editors: [] });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-o3'),
      { items: 'not-a-list', updatedAt: serverTimestamp() }));
  });
  // Spegeln av samredigerartestet längre ner. De två grenarna har var sitt eget
  // före-antalsuttryck, så att den ena är rätt kopplad säger ingenting om den andra.
  it('ägaren kan INTE växa en lista som redan ligger över taket', async () => {
    await seedCollabList('cap-o4', { isPublic: true, editors: [], itemCount: MAX_LIST_ITEMS + 5 });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-o4'),
      { items: listItems(MAX_LIST_ITEMS + 6), updatedAt: serverTimestamp() }));
  });
  it('ägaren kan krympa en lista som ligger över taket', async () => {
    await seedCollabList('cap-o5', { isPublic: true, editors: [], itemCount: MAX_LIST_ITEMS + 5 });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cap-o5'),
      { items: listItems(MAX_LIST_ITEMS + 4), updatedAt: serverTimestamp() }));
  });
  // Låsningsfällan biljetten namnger: addEditor/removeEditor rör inte items, men regeln
  // ser hela efterdokumentet, så after == before. Ett strikt `<` hade nekat det här.
  it('ägaren kan ändra editors på en lista som ligger över taket', async () => {
    await seedCollabList('cap-o6', { isPublic: true, editors: [], itemCount: MAX_LIST_ITEMS + 5 });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cap-o6'),
      { editors: ['other_uid'], updatedAt: serverTimestamp() }));
  });
  it('ägaren kan fortfarande redigera ett dokument som saknar items helt', async () => {
    await seedCollabList('cap-o7', { isPublic: true, editors: [], omitItems: true });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cap-o7'),
      { title: 'Nytt namn', updatedAt: serverTimestamp() }));
  });

  // ---- samredigerarens update-gren ----
  it('samredigeraren kan skriva exakt taket', async () => {
    await seedCollabList('cap-e1', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS - 1 });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cap-e1'),
      { items: listItems(MAX_LIST_ITEMS), updatedAt: serverTimestamp() }));
  });
  it('samredigeraren nekas ett över taket', async () => {
    await seedCollabList('cap-e2', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-e2'),
      { items: listItems(MAX_LIST_ITEMS + 1), updatedAt: serverTimestamp() }));
  });
  // arrayUnion är den form addItemToList faktiskt skickar. Transformen löses upp FÖRE
  // regelutvärderingen, så den här vägen prövar taket mot produktionens egen skrivform
  // i stället för mot en literal array.
  it('samredigerarens arrayUnion nekas när den korsar taket', async () => {
    await seedCollabList('cap-e3', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-e3'),
      { items: arrayUnion({ tmdbId: 999001, mediaType: 'movie' }), updatedAt: serverTimestamp() }));
  });
  it('samredigerarens arrayUnion går igenom när den landar exakt på taket', async () => {
    await seedCollabList('cap-e4', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS - 1 });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cap-e4'),
      { items: arrayUnion({ tmdbId: 999002, mediaType: 'movie' }), updatedAt: serverTimestamp() }));
  });
  it('samredigeraren kan krympa en lista som ligger över taket', async () => {
    await seedCollabList('cap-e5', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cap-e5'),
      { items: listItems(MAX_LIST_ITEMS + 4), updatedAt: serverTimestamp() }));
  });
  // Faller på `after == before`-sidan av spärrhaken. Utan det här testet överlever en
  // mutering som drar åt undantaget till ett strikt `<`: samredigeraren kan då inte
  // längre ordna om eller ersätta en lång delad lista, bara göra den kortare.
  it('samredigeraren kan skriva en LIKA lång lista över taket (omordning)', async () => {
    await seedCollabList('cap-e6', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cap-e6'),
      { items: listItems(MAX_LIST_ITEMS + 5, 500000), updatedAt: serverTimestamp() }));
  });
  // Samredigerargrenen krävde ett `items` som är en lista redan före taket, så en
  // skrivning mot ett dokument utan fältet nekades även då. Den här grenen behåller det
  // kravet — hjälparens frånvaro-tolerans finns för ägaren och create, inte här.
  it('samredigeraren nekas på ett dokument som saknar items helt', async () => {
    await seedCollabList('cap-e7', { isPublic: true, editors: ['other_uid'], omitItems: true });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-e7'),
      { updatedAt: serverTimestamp() }));
  });
  // Utan kravet att fältet finns hade den delade hjälparens frånvaro-gren gjort det här
  // till en NY skrivning samredigeraren får göra. Den nekades före taket och nekas nu.
  it('samredigeraren kan inte radera hela items med deleteField', async () => {
    await seedCollabList('cap-e8', { isPublic: true, editors: ['other_uid'], itemCount: 3 });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-e8'),
      { items: deleteField(), updatedAt: serverTimestamp() }));
  });

  // ---- självborttagningsgrenen (editors + updatedAt) ----
  // Den grenen är MEDVETET inte gatad på antalet element. Exakt den skrivningen är vad
  // klientens raderingskaskad producerar (`batch.update(ref, { editors, updatedAt })` i
  // src/lib/firebase/accountDeletion.ts), så att grinda den på ett orelaterat fälts
  // storlek hade stoppat en radering på en lång lista.
  it('en avgående samredigerare kan stryka sig själv ur en lista över taket', async () => {
    await seedCollabList('cap-s1', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertSucceeds(updateDoc(doc(otherDb(), 'lists', 'cap-s1'),
      { editors: [], updatedAt: serverTimestamp() }));
  });

  // ---- typklausulen går inte runt via krympundantaget ----
  // BIN-1195:s negativa typfall, körda mot en seed som redan ligger över taket. Utan dem
  // kan krympundantaget skrivas så att det kortsluter typkontrollen: en sträng har
  // ingen size(), men en gren som släpper igenom "allt som inte växer" hade aldrig
  // frågat.
  it('krympundantaget släpper inte igenom items som en sträng', async () => {
    await seedCollabList('cap-t1', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-t1'),
      { items: 'not-a-list', updatedAt: serverTimestamp() }));
  });
  it('krympundantaget släpper inte igenom items som ett tal', async () => {
    await seedCollabList('cap-t2', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-t2'),
      { items: 5, updatedAt: serverTimestamp() }));
  });
  it('krympundantaget släpper inte igenom items som en map', async () => {
    await seedCollabList('cap-t3', { isPublic: true, editors: ['other_uid'], itemCount: MAX_LIST_ITEMS + 5 });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-t3'),
      { items: { tmdbId: 1 }, updatedAt: serverTimestamp() }));
  });
});

// BIN-1228 — före-antalet härleds bara ur ett lagrat värde vars typ prövats.
//
// Skilj det här från `cap-t1`–`cap-t3` ovan: de prövar EFTER-värdets typ. De här prövar
// att FÖRE-antalet inte går att blåsa upp. `.size()` är definierad på sträng och map, så
// ett dokument som skrevs innan BIN-1207 band `items` kunde ge en teckenlängd som
// före-antal, och krympundantaget `after <= before` släppte då igenom en riktig lista
// större än taket.
//
// Räkningen i `cap-b1`, `cap-b2` och `cap-b3`: det lagrade värdets `.size()` är
// MAX_LIST_ITEMS + 500, och skrivningen bär MAX_LIST_ITEMS + 1 RIKTIGA element — en
// välformad lista, inte ett typfel. Före fixen gäller MAX+1 <= MAX+500 och skrivningen
// går igenom; efter fixen är före-antalet 0, MAX+1 > MAX, och den nekas. Ett litet
// feltypat värde hade nekats av taket ensamt och bevisat ingenting.
describe('lists items cap — feltypat lagrat items (BIN-1228)', () => {
  const OVERSIZED_STRING = 'x'.repeat(MAX_LIST_ITEMS + 500);
  const OVERSIZED_MAP = Object.fromEntries(
    Array.from({ length: MAX_LIST_ITEMS + 500 }, (_, i) => [`k${i}`, i]),
  );

  // Golvet körs före gränstesten: utan det kan ett seedvärde som krympt göra varje
  // nekande nedan sant av fel skäl, eftersom taket ensamt då räcker.
  it('golv: båda de seedade lagrade värdena har fler element än taket', () => {
    expect(OVERSIZED_STRING.length).toBeGreaterThan(MAX_LIST_ITEMS);
    expect(Object.keys(OVERSIZED_MAP).length).toBeGreaterThan(MAX_LIST_ITEMS);
  });

  it('ägaren nekas förbi taket när lagrade items är en sträng', async () => {
    await seedCollabList('cap-b1', { isPublic: true, editors: [], rawItems: OVERSIZED_STRING });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-b1'),
      { items: listItems(MAX_LIST_ITEMS + 1), updatedAt: serverTimestamp() }));
  });

  // Egen gren, eget före-antalsuttryck före den här bunten. Att ägarens gren är rätt
  // kopplad säger ingenting om den här.
  it('samredigeraren nekas förbi taket när lagrade items är en sträng', async () => {
    await seedCollabList('cap-b2', { isPublic: true, editors: ['other_uid'], rawItems: OVERSIZED_STRING });
    await assertFails(updateDoc(doc(otherDb(), 'lists', 'cap-b2'),
      { items: listItems(MAX_LIST_ITEMS + 1), updatedAt: serverTimestamp() }));
  });

  it('ägaren nekas förbi taket när lagrade items är en map', async () => {
    await seedCollabList('cap-b3', { isPublic: true, editors: [], rawItems: OVERSIZED_MAP });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-b3'),
      { items: listItems(MAX_LIST_ITEMS + 1), updatedAt: serverTimestamp() }));
  });

  // Fixen får inte låsa ägaren ute ur sitt eget dokument: ett feltypat `items` ska gå att
  // laga genom att skriva en riktig lista inom taket.
  it('ägaren kan laga ett feltypat dokument med en lista inom taket', async () => {
    await seedCollabList('cap-b4', { isPublic: true, editors: [], rawItems: OVERSIZED_STRING });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'cap-b4'),
      { items: listItems(3), updatedAt: serverTimestamp() }));
  });

  // BIN-1234, 2026-09-20. PINNAR DAGENS VAL, INTE EN SPECIFIKATION.
  //
  // `itemsWithinCap` prövar `d.items is list` på HELA efterdokumentet, så ägaren nekas
  // varje skrivning som inte samtidigt lagar ett feltypat lagrat `items` — här en ren
  // titeländring. Två vägar stod öppna: en reparationsgren i regeln, eller en daterad
  // post som säger att laga-eller-radera är vägen. Posten valdes, och den står som
  // `## BIN-1234` i `.claude/rules/accepted-deviations.md`.
  //
  // Bygger någon senare reparationsgrenen ska DET HÄR TESTET GÅ RÖTT. Det är det
  // väntade utfallet av den ändringen, inte ett fel att laga genom att svänga
  // assertionen: den vägen kräver en daterad EFTERTRÄDARE till posten, i samma commit
  // som testet vänds. Testet får aldrig svagas för att gå grönt.
  //
  // Avgränsat mot grannarna med flit: `cap-o7` driver ett dokument som SAKNAR `items`
  // (då lyckas titeländringen, `!('items' in d)` undantar det) och `cap-b4` driver en
  // skrivning som LAGAR `items`. Det här är det tredje fallet — feltypat och närvarande,
  // och skrivningen rör bara ett orelaterat fält.
  it('ägaren nekas en ren titeländring när lagrade items är feltypat (BIN-1234, dagens val)', async () => {
    await seedCollabList('cap-b5', { isPublic: true, editors: [], rawItems: OVERSIZED_STRING });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'cap-b5'),
      { title: 'Nytt namn', updatedAt: serverTimestamp() }));
  });
});

// BIN-96: list following — users/{uid}/listFollows/{listId}.
// Seed a real list via the rules-bypass context so the create rule's
// exists(/lists/{listId}) guard can pass.
async function seedList(listId: string, ownerUid = 'list_owner') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'lists', listId), {
      uid: ownerUid, title: 'Bästa deckarna', description: '', isPublic: true,
      items: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  });
}
function validListFollow() {
  return { listOwnerUid: 'list_owner', followedAt: serverTimestamp() };
}

describe('users/{uid}/listFollows/{listId} (BIN-96)', () => {
  it('owner can follow an existing list', async () => {
    await seedList('l1');
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'l1'), validListFollow()));
  });
  it('cannot follow a list that does not exist', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'missing'), validListFollow()));
  });
  it('rejects extra fields (field whitelist)', async () => {
    await seedList('l2');
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'l2'), { ...validListFollow(), spam: 1 }));
  });
  it('non-owner cannot write to another user\'s listFollows', async () => {
    await seedList('l3');
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'listFollows', 'l3'), validListFollow()));
  });
  it('unauthenticated cannot follow', async () => {
    await seedList('l4');
    await assertFails(setDoc(doc(anonDb(), 'users', OWNER, 'listFollows', 'l4'), validListFollow()));
  });
  it('owner can unfollow (delete)', async () => {
    await seedList('l5');
    await setDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'l5'), validListFollow());
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'l5')));
  });
  it('non-owner cannot unfollow another user\'s follow', async () => {
    await seedList('l6');
    await setDoc(doc(ownerDb(), 'users', OWNER, 'listFollows', 'l6'), validListFollow());
    await assertFails(deleteDoc(doc(otherDb(), 'users', OWNER, 'listFollows', 'l6')));
  });
});

// BIN-104: community rating aggregate — public read, Admin-only write.
describe('titleRatingsAggregate/{titleId} (BIN-104)', () => {
  it('is publicly readable (Binge-snitt på titelsidor)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'titleRatingsAggregate', 'movie_603'), { count: 10, sum: 80 });
    });
    await assertSucceeds(getDoc(doc(anonDb(), 'titleRatingsAggregate', 'movie_603')));
  });
  it('cannot be written by clients (no vote-stuffing)', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'titleRatingsAggregate', 'movie_603'), { count: 1, sum: 8 }));
    await assertFails(setDoc(doc(anonDb(), 'titleRatingsAggregate', 'tv_1399'), { count: 1, sum: 8 }));
  });
});

// BIN-180: price history — public read, function-only write (Admin SDK).
describe('priceHistory/{tmdbId} (BIN-180)', () => {
  it('is publicly readable (price graph på titelsidor)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'priceHistory', '603'), { tmdbId: 603, points: [{ at: 1, amount: 49, currency: 'SEK' }] });
    });
    await assertSucceeds(getDoc(doc(anonDb(), 'priceHistory', '603')));
  });
  it('cannot be written by clients (cron-only history asset)', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'priceHistory', '603'), { points: [] }));
    await assertFails(setDoc(doc(anonDb(), 'priceHistory', '1399'), { points: [] }));
  });
});

// BIN-184: Hushåll — opt-in delade prenumerationsbidrag. Self-write med hård
// form/storleks-validering, share-to-see-reciprocitet på läs (ADR 0010),
// delete av self eller ägare. Varje deny paras med en positiv tvilling
// (samma disciplin som BIN-276-sviten).
describe('groups household — opt-in delade kostnadsdata (BIN-184)', () => {
  const MEMBER = 'member_uid';
  function memberDb() { return testEnv.authenticatedContext(MEMBER).firestore(); }

  function validContent() {
    return {
      providerIds: [8, 337],
      providerCosts: { 8: 169, 337: 109 },
      providerCampaigns: { 8: { monthlyCost: 29, endDate: '2026-10-01' } },
      activeProviderIds: [8],
      updatedAt: serverTimestamp(),
    };
  }

  async function seedContribution(uid: string) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'household', uid), {
        providerIds: [], providerCosts: {}, providerCampaigns: {},
        activeProviderIds: [], updatedAt: serverTimestamp(),
      });
    });
  }

  it('a member can opt in — create own contribution with the exact shape', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertSucceeds(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), validContent()));
  });

  it("a member cannot write ANOTHER member's contribution", async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(ownerDb(), 'groups', GROUP, 'household', MEMBER), validContent()));
  });

  it('a non-member can neither create nor read a contribution', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedContribution(OWNER);
    await assertFails(setDoc(doc(otherDb(), 'groups', GROUP, 'household', 'other_uid'), validContent()));
    await assertFails(getDoc(doc(otherDb(), 'groups', GROUP, 'household', OWNER)));
  });

  it('an extra field is rejected (hasOnly whitelist)', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), {
      ...validContent(), tierNames: { 8: 'premium' },
    }));
  });

  it('a missing field is rejected (hasAll — full shape required)', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    const partial: Record<string, unknown> = { ...validContent() };
    delete partial.providerCampaigns;
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), partial));
  });

  it('a forged (non-server) updatedAt is rejected — åldersstämpeln kan inte fejkas', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), {
      ...validContent(), updatedAt: new Date('2099-01-01'),
    }));
  });

  it('an oversized providerIds list (101) is rejected — attacker-sized docs stoppas', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), {
      ...validContent(), providerIds: Array.from({ length: 101 }, (_, i) => i),
    }));
  });

  it("share-to-see: a member WITH own contribution can read another's", async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await seedContribution(OWNER);
    await seedContribution(MEMBER);
    await assertSucceeds(getDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
  });

  it('share-to-see: a member WITHOUT own contribution cannot read others (reciprocity)', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await seedContribution(OWNER);
    await assertFails(getDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
  });

  it("a departed member cannot read OTHERS' household docs, but can still GET their own stale one", async () => {
    await seedGroup({ memberUids: [OWNER] }); // MEMBER already removed
    await seedContribution(OWNER);
    await seedContribution(MEMBER); // stale leftover
    await assertFails(getDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
    // Own doc stays self-GET-able post-departure (export + self-cleanup path).
    await assertSucceeds(getDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER)));
  });

  it('a member who has NOT opted in can GET their own MISSING doc (exists=false, never denied)', async () => {
    // GDPR-flödena (export/radering) läser eget doc per grupp — ett nekande här
    // kraschade hela exporten (xhigh-review 2026-07-05). Rules är inte filter.
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertSucceeds(getDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER)));
  });

  it('LIST stays share-to-see: a non-sharing member cannot list; a sharing member can', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await seedContribution(OWNER);
    await assertFails(getDocs(collection(memberDb(), 'groups', GROUP, 'household')));
    await seedContribution(MEMBER);
    await assertSucceeds(getDocs(collection(memberDb(), 'groups', GROUP, 'household')));
  });

  it('self-delete (opt-out) and owner-delete (removeMember-städning) both succeed', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await seedContribution(MEMBER);
    await assertSucceeds(deleteDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER)));
    await seedContribution(MEMBER);
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'groups', GROUP, 'household', MEMBER)));
  });

  it("a non-owner member cannot delete someone else's contribution", async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await seedContribution(OWNER);
    await assertFails(deleteDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
  });

  it('a departed member can still self-delete their leftover doc (orphan-städning)', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await seedContribution(MEMBER);
    await assertSucceeds(deleteDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER)));
  });

  // ADR 0026: tre valfria fält. Varje nekande utgår från validContent() så att
  // varje annan klausul är uppfylld och det är just det namngivna fältet som nekar.
  describe('ADR 0026 — soonProviderIds, votes, votesMonth', () => {
    function withNewFields(over: Record<string, unknown> = {}) {
      return {
        ...validContent(),
        soonProviderIds: [8],
        votes: { 8: 'keep', 337: 'wait' },
        votesMonth: '2026-10',
        ...over,
      };
    }
    const write = (data: Record<string, unknown>) =>
      setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER), data);

    it('the full new shape is accepted', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields()));
    });

    it('an old-shape write (no new fields) is still accepted over a doc that had them', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields()));
      await assertSucceeds(write(validContent()));
    });

    it('each new field on its own is accepted (all three are optional)', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write({ ...validContent(), soonProviderIds: [] }));
      await assertSucceeds(write({ ...validContent(), votes: { 8: 'ok' } }));
      await assertSucceeds(write({ ...validContent(), votesMonth: '2026-10' }));
    });

    it('hasAll is unchanged: the new fields do not replace a missing old one', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      const partial: Record<string, unknown> = withNewFields();
      delete partial.activeProviderIds;
      await assertFails(write(partial));
    });

    it('a name or free text next to the new fields is rejected (hasOnly)', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertFails(write(withNewFields({ displayName: 'Malin' })));
      await assertFails(write(withNewFields({ voteNote: 'säg upp' })));
      await assertFails(write(withNewFields({ soonTitles: ['Hemlig serie'] })));
    });

    it('soonProviderIds must be a list of at most 100', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields({ soonProviderIds: Array.from({ length: 100 }, (_, i) => i + 1) })));
      await assertFails(write(withNewFields({ soonProviderIds: Array.from({ length: 101 }, (_, i) => i + 1) })));
      await assertFails(write(withNewFields({ soonProviderIds: { 8: true } })));
      await assertFails(write(withNewFields({ soonProviderIds: 'Netflix' })));
    });

    it('votes must be a map of at most 100', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      const votes = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), 'ok']));
      await assertSucceeds(write(withNewFields({ votes: votes(100) })));
      await assertFails(write(withNewFields({ votes: votes(101) })));
      await assertFails(write(withNewFields({ votes: ['ok'] })));
      await assertFails(write(withNewFields({ votes: 'keep' })));
    });

    it('votesMonth must be a YYYY-MM string', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields({ votesMonth: '2026-11' })));
      for (const bad of ['2026-1', '26-10', '2026-10-31', 'oktober', ' 2026-10', '2026-10 ']) {
        await assertFails(write(withNewFields({ votesMonth: bad })));
      }
      await assertFails(write(withNewFields({ votesMonth: 202610 })));
      // A list that holds a valid-looking month: only the `is string` clause denies it.
      await assertFails(write(withNewFields({ votesMonth: ['2026-10'] })));
    });

    // The deviation in accepted-deviations.md, stated as a test: the rules do not check
    // each vote's value, so the client and every reader carry that check.
    it('an unknown vote VALUE is not rejected by the rules (client-side validation, accepted deviation)', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields({ votes: { 8: 'säg upp' } })));
    });

    it('a forged updatedAt is still rejected on a vote write', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertFails(write(withNewFields({ updatedAt: new Date('2099-01-01') })));
    });

    it("a member cannot write votes into ANOTHER member's contribution", async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertFails(setDoc(doc(ownerDb(), 'groups', GROUP, 'household', MEMBER), withNewFields()));
    });

    it('share-to-see is unchanged: votes are readable only by a member who shares', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'groups', GROUP, 'household', OWNER), {
          providerIds: [], providerCosts: {}, providerCampaigns: {}, activeProviderIds: [],
          soonProviderIds: [8], votes: { 8: 'keep' }, votesMonth: '2026-10', updatedAt: serverTimestamp(),
        });
      });
      await assertFails(getDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
      await seedContribution(MEMBER);
      await assertSucceeds(getDoc(doc(memberDb(), 'groups', GROUP, 'household', OWNER)));
    });

    it('opt-out deletes the doc with its votes; the owner can still remove it', async () => {
      await seedGroup({ memberUids: [OWNER, MEMBER] });
      await assertSucceeds(write(withNewFields()));
      await assertSucceeds(deleteDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER)));
      await assertSucceeds(write(withNewFields()));
      await assertSucceeds(deleteDoc(doc(ownerDb(), 'groups', GROUP, 'household', MEMBER)));
    });
  });
});

// ── BIN-1152: gruppens medlemslista ar privat, namnet har en egen projektion ──
//
// Fore biljetten var `match /groups/{groupId}` `allow read: if isSignedIn()`, sa
// varje inloggat konto kunde lasa `ownerUid` och hela `memberUids` for vilket
// grupp-id det kunde gissa. Malins beslut 2026-09-11: lasningen binds till
// medlemskap, och bara NAMNET nar utanfor gruppen, via `publicGroups/{groupId}`.
describe('groups/{id} lasningen ar bunden till medlemskap (BIN-1152)', () => {
  const GROUP = 'g-priv';
  async function seedGroup(memberUids: string[]) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
        name: 'Filmklubben',
        ownerUid: OWNER,
        memberUids,
        defaults: { region: 'SE' },
        inviteTokenHash: 'a'.repeat(64),
        inviteTokenRotatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  it('en MEDLEM kan lasa gruppdokumentet', async () => {
    await seedGroup([OWNER, 'other_uid']);
    await assertSucceeds(getDoc(doc(otherDb(), 'groups', GROUP)));
  });

  it('en icke-medlem nekas — det ar hela biljetten', async () => {
    await seedGroup([OWNER]);
    await assertFails(getDoc(doc(otherDb(), 'groups', GROUP)));
  });

  it('en oinloggad nekas', async () => {
    await seedGroup([OWNER]);
    await assertFails(getDoc(doc(anonDb(), 'groups', GROUP)));
  });

  // POSITIV KONTROLL for FORMEN pa varje lasvag appen har over `groups` utanfor
  // en enskild grupp: de filtrerar pa `array-contains` mot det egna uid:t, sa
  // varje returnerat dokument uppfyller villkoret av konstruktion. Utan det har
  // testet hade atstramningen kunnat doda hela "mina grupper"-listan.
  //
  // Testet pinnar formen, inte en lista med anropare. Forsta lydelsen av den har
  // kommentaren namngav tva av dem och kallade uppraekningen uttommande; det ar struket. Vilka
  // de ar harleds i `firestore.rules`-blockets egen kommentar, med ett kommando.
  it('array-contains-fragan pa memberUids gar fortfarande igenom', async () => {
    await seedGroup([OWNER, 'other_uid']);
    await assertSucceeds(getDocs(query(
      collection(otherDb(), 'groups'),
      where('memberUids', 'array-contains', 'other_uid'),
      limit(100),
    )));
  });

  it('samma fraga for ett uid som INTE ar medlem nekas', async () => {
    await seedGroup([OWNER]);
    await assertFails(getDocs(query(
      collection(otherDb(), 'groups'),
      where('memberUids', 'array-contains', OWNER),
      limit(100),
    )));
  });

  // Token-join maste fortsatta fungera for en icke-medlem, som nu inte kan LASA
  // gruppen. Grenarna anvander `resource.data` (dokumentet FORE skrivningen) och
  // ror darfor inte lasregeln — men det ar precis den sorts pastaende som ar vart
  // ett test, eftersom hela inbjudningsflodet dor om det ar fel.
  it('en icke-medlem kan fortfarande ga med via inbjudan trots att lasningen nekas', async () => {
    await seedGroup([OWNER]);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'other_uid', 'groupInvites', GROUP), {
        groupId: GROUP, groupName: 'Filmklubben', fromUid: OWNER,
        fromDisplayName: 'Malin', invitedAt: serverTimestamp(),
      });
    });
    await assertFails(getDoc(doc(otherDb(), 'groups', GROUP)));
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'],
      updatedAt: serverTimestamp(),
    }));
    // Och efterat ar dokumentet lasbart — samma gren, nytt medlemskap.
    await assertSucceeds(getDoc(doc(otherDb(), 'groups', GROUP)));
  });
});

describe('publicGroups/{id} — namnprojektionen (BIN-1152)', () => {
  const GROUP = 'g-proj';
  const NAME_MAX = 48;

  async function seedGroup(ownerUid = OWNER) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'groups', GROUP), {
        name: 'Filmklubben',
        ownerUid,
        memberUids: [ownerUid],
        defaults: { region: 'SE' },
        inviteTokenHash: 'a'.repeat(64),
        inviteTokenRotatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  it('agaren kan skriva projektionen, och ett inloggat icke-medlem kan LASA den', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: 'Filmklubben' }));
    // Detta ar hela syftet: forhandsvisningen av en inbjudan visar gruppnamnet
    // innan mottagaren ar medlem.
    await assertSucceeds(getDoc(doc(otherDb(), 'publicGroups', GROUP)));
  });

  it('en oinloggad kan inte lasa projektionen', async () => {
    await seedGroup();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', GROUP), { name: 'Filmklubben' });
    });
    // Integritetssidan sager "lasbart for varje INLOGGAT konto". Det talet ar
    // regeln, och det har testet ar det som haller meningen sann.
    await assertFails(getDoc(doc(anonDb(), 'publicGroups', GROUP)));
  });

  it('en ANNAN an agaren kan inte skriva projektionen', async () => {
    await seedGroup();
    await assertFails(setDoc(doc(otherDb(), 'publicGroups', GROUP), { name: 'Kapad' }));
  });

  it('ett okant falt nekas — nyckellistan ar name och inget annat', async () => {
    await seedGroup();
    // Utan listan hade dokumentet kunnat baras upp mot dokumentgransen med
    // godtyckliga falt, pa nagot varje inloggat konto kan lasa. Samma hal
    // BIN-1140 stangde pa gruppdokumentet.
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', GROUP), {
      name: 'Filmklubben', memberUids: [OWNER],
    }));
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', GROUP), {
      name: 'Filmklubben', evil: 'x'.repeat(5000),
    }));
  });

  it('ett namn pa exakt gransen slapps igenom, ett over nekas', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: 'g'.repeat(NAME_MAX) }));
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: 'g'.repeat(NAME_MAX + 1) }));
  });

  it('ett icke-strang-namn nekas', async () => {
    await seedGroup();
    // En LISTA, inte ett tal: `.size()` pa ett tal fel-ut och nekar av sig sjalvt,
    // sa en numerisk fixtur kan inte skilja `is string` fran dess franvaro.
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: ['x', 'y'] }));
  });

  it('en projektion for en grupp som INTE finns kan inte skapas', async () => {
    // Ingen seedad grupp. `get()` pa ett saknat dokument fel-ut, och ett fel nekar.
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', 'g-nonexistent'), { name: 'Spoke' }));
  });

  it('agaren kan radera projektionen medan gruppen finns', async () => {
    await seedGroup();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', GROUP), { name: 'Filmklubben' });
    });
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'publicGroups', GROUP)));
  });

  it('en icke-agare kan INTE radera projektionen sa lange gruppen finns', async () => {
    await seedGroup();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', GROUP), { name: 'Filmklubben' });
    });
    await assertFails(deleteDoc(doc(otherDb(), 'publicGroups', GROUP)));
  });

  // #4 Sakerhet och #6 DPO:s villkor 2. Ar gruppdokumentet borta kan ingen
  // agarbindning langre auktorisera raderingen, och projektionen hade blivit
  // varldslasbar for alltid — ett lage en krasch mellan tva batchar racker for.
  it('en FORALDRALOS projektion gar att radera nar gruppen ar borta', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', 'g-orphan'), { name: 'Kvarglomd' });
    });
    await assertSucceeds(deleteDoc(doc(otherDb(), 'publicGroups', 'g-orphan')));
  });

  it('en oinloggad kan inte radera ens en foraldralos projektion', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', 'g-orphan'), { name: 'Kvarglomd' });
    });
    await assertFails(deleteDoc(doc(anonDb(), 'publicGroups', 'g-orphan')));
  });
});

// BIN-1184 — a group name must contain a character that is not whitespace, on the
// group, its public projection and an invite's copy. On the group's UPDATE branches
// the floor applies only when the write changes `name`: join, leave and invite-accept
// run through the same `isValidGroupDoc()` without touching the name, so a floor on the
// whole document would lock a group whose stored name is already empty.
describe('group name floor — empty and whitespace-only names are refused (BIN-1184)', () => {
  function createPayload(name: unknown) {
    return {
      name, ownerUid: OWNER, memberUids: [OWNER], defaults: { region: 'SE' },
      inviteTokenHash: 'a'.repeat(64), inviteTokenRotatedAt: serverTimestamp(),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    };
  }

  it.each([
    ['an empty', ''],
    ['a whitespace-only', '   '],
  ])('group create with %s name is denied', async (_label, name) => {
    await assertFails(setDoc(doc(ownerDb(), 'groups', 'newgroup'), createPayload(name)));
  });

  it.each([
    ['one character', 'a'],
    ['a name padded with spaces', ' a '],
  ])('group create with %s is allowed', async (_label, name) => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'groups', 'newgroup'), createPayload(name)));
  });

  it.each([
    ['an empty', ''],
    ['a whitespace-only', '   '],
  ])('the owner cannot rename the group to %s name', async (_label, name) => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { name, updatedAt: serverTimestamp() }));
  });

  it('the owner can rename the group to a one-character name', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: 'a', updatedAt: serverTimestamp() }));
  });

  it('the owner cannot delete the group name', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: deleteField(), updatedAt: serverTimestamp() }));
  });

  // A group stored with an empty name, past the rules. Every write path that does not
  // change the name still works on it, and a rename heals it.
  describe('a group already stored with an empty name', () => {
    it('a member can still leave', async () => {
      await seedGroup({ name: '', memberUids: [OWNER, 'other_uid'] });
      await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER] }));
    });
    it('a joiner with a sealed attempt can still join', async () => {
      await seedGroup({ name: '', memberUids: [OWNER] });
      await sealJoinAttempt('other_uid');
      await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
    });
    it('an invitee can still accept', async () => {
      await seedGroup({ name: '', memberUids: [OWNER] });
      await seedInvite('other_uid');
      await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
    });
    it('the owner can still edit defaults', async () => {
      await seedGroup({ name: '', memberUids: [OWNER] });
      await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), {
        defaults: { region: 'NO' }, updatedAt: serverTimestamp(),
      }));
    });
    it('the owner can rename it to a visible name', async () => {
      await seedGroup({ name: '', memberUids: [OWNER] });
      await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: 'Filmklubben', updatedAt: serverTimestamp() }));
    });
    it('the owner can delete it', async () => {
      await seedGroup({ name: '', memberUids: [OWNER] });
      await assertSucceeds(deleteDoc(doc(ownerDb(), 'groups', GROUP)));
    });
  });

  it.each([
    ['an empty', ''],
    ['a whitespace-only', '   '],
  ])('the projection cannot be created with %s name', async (_label, name) => {
    await seedGroup({ memberUids: [OWNER] });
    await assertFails(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name }));
  });

  it('the projection can be created with a one-character name', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await assertSucceeds(setDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: 'a' }));
  });

  it('an existing projection cannot be updated to an empty name', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'publicGroups', GROUP), { name: 'Filmklubben' });
    });
    await assertFails(updateDoc(doc(ownerDb(), 'publicGroups', GROUP), { name: '' }));
  });

  // The invite's groupName must also equal the group document's name, so each case
  // seeds the group with the same name the invite carries: only the floor can deny.
  it.each([
    ['an empty', ''],
    ['a whitespace-only', '   '],
  ])('an invite with %s groupName is denied even when it matches the group', async (_label, name) => {
    await seedGroup({ name });
    await seedInviterProfile({ displayName: 'Agaren' });
    await assertFails(writeInvite({ groupName: name }));
  });

  it('an invite with a one-character groupName matching the group is allowed', async () => {
    await seedGroup({ name: 'a' });
    await seedInviterProfile({ displayName: 'Agaren' });
    await assertSucceeds(writeInvite({ groupName: 'a' }));
  });
});

// BIN-1170: faltkontrakt pa de fyra agar-egna subkollektionerna som tidigare bara
// band VEM som fick skriva. Skrivarna som varje nyckellista harleds ur:
//   git grep -n "pauseHistory" -- src functions   (samma form for blocked, fcmTokens, notifications)
function validPauseHistory() {
  return {
    providerId: 8, providerShortName: 'Netflix', pausedAt: '2026-01-01', resumedAt: '2026-02-01',
    monthlyCost: 139, durationDays: 31, savedAmount: 139, createdAt: serverTimestamp(),
  };
}

describe('users/{uid}/pauseHistory/{historyId} (BIN-1170)', () => {
  it('owner can write a row with exactly the fields resumeProvider writes', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h1'), validPauseHistory()));
  });
  it('rejects an extra field', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h2'), { ...validPauseHistory(), spam: 1 }));
  });
  it('rejects a wrong type on savedAmount', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h3'), { ...validPauseHistory(), savedAmount: '139' }));
  });
  it('rejects a row that omits a required field', async () => {
    const { createdAt: _omitted, ...withoutCreatedAt } = validPauseHistory();
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h6'), withoutCreatedAt));
  });
  it.each([
    'providerId', 'providerShortName', 'pausedAt', 'resumedAt',
    'monthlyCost', 'durationDays', 'savedAmount',
  ])('rejects a row that omits %s', async (field) => {
    const row: Record<string, unknown> = validPauseHistory();
    delete row[field];
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', `h_miss_${field}`), row));
  });
  // One case per bound field: without these, a type clause can be deleted from the
  // rule and the whole suite stays green (measured by mutation, BIN-1170 review).
  it.each([
    ['providerId', '8'],
    ['providerShortName', 8],
    ['pausedAt', 20260101],
    ['resumedAt', 20260201],
    ['monthlyCost', '139'],
    ['durationDays', '31'],
    ['createdAt', '2026-01-01'],
  ])('rejects a wrong type on %s', async (field, wrongValue) => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', `h_${field}`), {
      ...validPauseHistory(), [field]: wrongValue,
    }));
  });
  it('an UPDATE must satisfy the same contract', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h4'), validPauseHistory());
    await assertSucceeds(updateDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h4'), { savedAmount: 200 }));
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h4'), { savedAmount: '200' }));
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h4'), { spam: 1 }));
  });
  it('another user cannot write to the owner tree', async () => {
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'pauseHistory', 'h5'), validPauseHistory()));
  });
  it('owner can delete a row', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h7'), validPauseHistory());
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'pauseHistory', 'h7')));
  });
});

describe('users/{uid}/blocked/{targetUid} (BIN-1170)', () => {
  it('owner can block with only blockedAt', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { blockedAt: serverTimestamp() }));
  });
  it('rejects an extra field', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { blockedAt: serverTimestamp(), note: 'x' }));
  });
  it('rejects a non-timestamp blockedAt', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { blockedAt: 1 }));
  });
  it('rejects an empty document (blockedAt missing)', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), {}));
  });
  it('another user cannot write to the owner blocked list', async () => {
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'blocked', 'third_uid'), { blockedAt: serverTimestamp() }));
  });
  it('an UPDATE must satisfy the same contract', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { blockedAt: serverTimestamp() });
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { note: 'x' }));
  });
  it('owner can unblock (delete)', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid'), { blockedAt: serverTimestamp() });
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'blocked', 'other_uid')));
  });
});

function validFcmToken() {
  return { token: 'tok-abc', createdAt: serverTimestamp(), lastUsedAt: serverTimestamp(), userAgent: 'Mozilla/5.0' };
}

describe('users/{uid}/fcmTokens/{tokenId} (BIN-1170)', () => {
  it('owner can register a token with exactly the fields enablePushForUser writes', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't1'), validFcmToken()));
  });
  it('rejects an extra field', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't2'), { ...validFcmToken(), spam: 1 }));
  });
  it('rejects a userAgent over the cap', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't3'), { ...validFcmToken(), userAgent: 'u'.repeat(513) }));
  });
  it('rejects a token over the cap', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't4'), { ...validFcmToken(), token: 'x'.repeat(4097) }));
  });
  it('rejects a token document that omits a required field', async () => {
    const { userAgent: _omitted, ...withoutUserAgent } = validFcmToken();
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't7'), withoutUserAgent));
  });
  it.each(['token', 'createdAt', 'lastUsedAt'])('rejects a token document that omits %s', async (field) => {
    const row: Record<string, unknown> = validFcmToken();
    delete row[field];
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', `t_miss_${field}`), row));
  });
  // token and userAgent are guarded `X is string && X.size() <= N`. A SCALAR here
  // would be denied by .size()'s own evaluation error even with `is string`
  // removed, so the non-string fixture is a short LIST: .size() succeeds on it and
  // only the type clause can deny (BIN-1134/1140 masking pattern).
  it.each([
    ['token', ['x']],
    ['userAgent', ['x']],
    ['createdAt', '2026-01-01'],
    ['lastUsedAt', '2026-01-01'],
  ])('rejects a wrong type on %s', async (field, wrongValue) => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', `t_${field}`), {
      ...validFcmToken(), [field]: wrongValue,
    }));
  });
  it('an UPDATE must satisfy the same contract', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't5'), validFcmToken());
    await assertSucceeds(updateDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't5'), { lastUsedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't5'), { lastUsedAt: 1 }));
  });
  it('another user cannot register a token in the owner tree', async () => {
    await assertFails(setDoc(doc(otherDb(), 'users', OWNER, 'fcmTokens', 't6'), validFcmToken()));
  });
  it('owner can delete a token', async () => {
    await setDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't8'), validFcmToken());
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'fcmTokens', 't8')));
  });
});

describe('users/{uid}/notifications/{notifId} (BIN-1170)', () => {
  async function seedNotification(notifId: string) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'notifications', notifId), {
        kind: 'provider_available', tmdbId: 27205, mediaType: 'movie', title: 'Inception',
        providerId: 8, providerName: 'Netflix', read: false, createdAt: serverTimestamp(),
      });
    });
  }
  it('the client cannot CREATE a notification', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n_new'), { kind: 'system', read: false }));
  });
  it('a merge write against a deleted notification is a create and is denied', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n_gone'), { read: true }, { merge: true }));
  });
  // BIN-1251: the CODE, not just the rejection. `useNotifications.helpers.ts` used to
  // swallow `not-found` here, on the assumption that a `read` update losing a race with
  // a delete reports that. It does not: the update branch dereferences `resource.data`
  // through `diff(...)`, so the rule evaluation itself fails on a null value and the
  // server answers `permission-denied`. Every other test in this file uses
  // `assertFails`, which cannot tell the two apart — so this asserts `err.code`
  // directly, and the client's predicate is wired to the code this test measures.
  it('an updateDoc against a DELETED notification reports permission-denied, not not-found', async () => {
    let code: unknown = '(no rejection)';
    try {
      await updateDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n_deleted'), { read: true });
    } catch (err) {
      code = (err as { code?: string }).code;
    }
    expect(code).toBe('permission-denied');
  });
  it('owner can mark an existing notification read', async () => {
    await seedNotification('n2');
    await assertSucceeds(updateDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n2'), { read: true }));
  });
  it('rejects a write that changes read together with another field', async () => {
    await seedNotification('n3');
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n3'), { read: true, kind: 'system' }));
  });
  it('rejects rewriting the content alone', async () => {
    await seedNotification('n4');
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n4'), { title: 'Forged' }));
  });
  it('rejects a non-boolean read', async () => {
    await seedNotification('n5');
    await assertFails(updateDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n5'), { read: 'yes' }));
  });
  it('owner can delete a notification', async () => {
    await seedNotification('n6');
    await assertSucceeds(deleteDoc(doc(ownerDb(), 'users', OWNER, 'notifications', 'n6')));
  });
  it('another user cannot mark the owner notification read', async () => {
    await seedNotification('n7');
    await assertFails(updateDoc(doc(otherDb(), 'users', OWNER, 'notifications', 'n7'), { read: true }));
  });
});

// BIN-1174: after a rename the SENDER may rewrite the name on their own pending
// request, and nothing else. Each field is unchanged, or non-null and equal to the
// sender's live profile — a null or a deleteField() must not clear it (BIN-1155).
describe('users/{uid}/friendRequests/{fromUid} — sender renames (BIN-1174)', () => {
  const SENDER = 'sender_uid';
  const RECIPIENT = 'recipient_uid';
  const THIRD = 'third_uid';
  const reqRef = (db: ReturnType<typeof ownerDb>) => doc(db, 'users', RECIPIENT, 'friendRequests', SENDER);
  const senderDb = () => testEnv.authenticatedContext(SENDER).firestore();
  const recipientDb = () => testEnv.authenticatedContext(RECIPIENT).firestore();
  const thirdDb = () => testEnv.authenticatedContext(THIRD).firestore();

  // The profile carries the NEW name; the request still carries the old one.
  async function seed(profile: Record<string, unknown> = { displayName: 'Nytt Namn', username: 'nytt' }) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', SENDER), profile);
      await setDoc(doc(ctx.firestore(), 'users', THIRD), { displayName: 'Nytt Namn', username: 'nytt' });
      await setDoc(doc(ctx.firestore(), 'users', RECIPIENT), { displayName: 'Mottagare', username: 'mott' });
      await setDoc(doc(ctx.firestore(), 'users', RECIPIENT, 'friendRequests', SENDER), {
        fromUid: SENDER, fromDisplayName: 'Gammalt Namn', fromUsername: 'gammalt',
        fromPhotoURL: null, sentAt: Timestamp.now(),
      });
    });
  }

  it('the sender rewrites both fields to their live identity', async () => {
    await seed();
    await assertSucceeds(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', fromUsername: 'nytt' }));
  });

  it('the sender rewrites the display name alone, leaving the username as it was', async () => {
    await seed({ displayName: 'Nytt Namn', username: 'gammalt' });
    await assertSucceeds(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', fromUsername: 'gammalt' }));
  });

  it('a name that is not the sender\'s live one is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Malin', fromUsername: 'nytt' }));
  });

  it('a username that is not the sender\'s live one is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', fromUsername: 'malin' }));
  });

  it('deleteField() on the display name is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: deleteField() }));
  });

  it('deleteField() on the username is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromUsername: deleteField() }));
  });

  it('a null display name is denied even when the profile has none', async () => {
    await seed({ username: 'nytt' });
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: null }));
  });

  it('changing fromUid is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', fromUid: THIRD }));
  });

  it('changing sentAt is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', sentAt: Timestamp.fromMillis(Date.now() + 60_000) }));
  });

  it('changing the photo is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromPhotoURL: 'https://example.com/a.png' }));
  });

  it('an extra key is denied', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', note: 'hej' }));
  });

  it('the recipient cannot update the request', async () => {
    await seed({ displayName: 'Nytt Namn', username: 'nytt' });
    await assertFails(updateDoc(reqRef(recipientDb()), { fromDisplayName: 'Mottagare' }));
  });

  it('a third party whose live name matches cannot update someone else\'s request', async () => {
    await seed();
    await assertFails(updateDoc(reqRef(thirdDb()), { fromDisplayName: 'Nytt Namn', fromUsername: 'nytt' }));
  });

  it('an update on an answered (deleted) request fails and does not recreate it', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'users', RECIPIENT, 'friendRequests', SENDER));
    });
    await assertFails(updateDoc(reqRef(senderDb()), { fromDisplayName: 'Nytt Namn', fromUsername: 'nytt' }));
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDoc(doc(ctx.firestore(), 'users', RECIPIENT, 'friendRequests', SENDER));
      expect(snap.exists()).toBe(false);
    });
  });
});

// ---- BIN-1349: a block ends the friendship ----
//
// The app writes the block and deletes the relationship docs in one batch; the paths come
// from `relationshipDocsToClear`, the same list the app uses. These tests prove the RULES
// accept that batch from the blocker, including the deletes in the other user's tree, and
// that each friendship mirror is load-bearing for a different read.
describe('blocking ends the friendship (BIN-1349)', () => {
  const BLOCKER = 'blocker_uid';
  const BLOCKED = 'blocked_uid';
  const blockerDb = () => testEnv.authenticatedContext(BLOCKER).firestore();
  const blockedDb = () => testEnv.authenticatedContext(BLOCKED).firestore();
  const friendsItem = () => ({ ...validWatchlist(), effectiveVisibility: 'friends', isPublic: false });

  async function seed(opts: { friends: boolean; requests: boolean }) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const uid of [BLOCKER, BLOCKED]) {
        await setDoc(doc(db, 'users', uid), { defaultVisibility: 'private', isPublic: false });
        await setDoc(doc(db, 'users', uid, 'watchlist', 'movie_603'), friendsItem());
      }
      await setDoc(doc(db, 'publicProfiles', BLOCKER), { displayName: 'B' });
      if (opts.friends) {
        await setDoc(doc(db, 'users', BLOCKER, 'friends', BLOCKED), { uid: BLOCKED, since: serverTimestamp() });
        await setDoc(doc(db, 'users', BLOCKED, 'friends', BLOCKER), { uid: BLOCKER, since: serverTimestamp() });
      }
      if (opts.requests) {
        await setDoc(doc(db, 'users', BLOCKER, 'friendRequests', BLOCKED), { fromUid: BLOCKED });
        await setDoc(doc(db, 'users', BLOCKED, 'friendRequestsSent', BLOCKER), { uid: BLOCKER });
        await setDoc(doc(db, 'users', BLOCKED, 'friendRequests', BLOCKER), { fromUid: BLOCKER });
        await setDoc(doc(db, 'users', BLOCKER, 'friendRequestsSent', BLOCKED), { uid: BLOCKED });
      }
    });
  }

  function blockBatch() {
    const db = blockerDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', BLOCKER, 'blocked', BLOCKED), { blockedAt: serverTimestamp() });
    for (const [root, ...rest] of relationshipDocsToClear(BLOCKER, BLOCKED)) batch.delete(doc(db, root, ...rest));
    return batch.commit();
  }

  function acceptBatch() {
    // acceptFriendRequest(BLOCKED, BLOCKER): the blocked user accepts the blocker's request.
    const db = blockedDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', BLOCKED, 'friends', BLOCKER), { uid: BLOCKER, since: serverTimestamp() });
    batch.set(doc(db, 'users', BLOCKER, 'friends', BLOCKED), { uid: BLOCKED, since: serverTimestamp() });
    batch.delete(doc(db, 'users', BLOCKED, 'friendRequests', BLOCKER));
    batch.delete(doc(db, 'users', BLOCKER, 'friendRequestsSent', BLOCKED));
    return batch.commit();
  }

  async function remaining() {
    const found: string[] = [];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      for (const segs of relationshipDocsToClear(BLOCKER, BLOCKED)) {
        const [root, ...rest] = segs;
        if ((await getDoc(doc(ctx.firestore(), root, ...rest))).exists()) found.push(segs.join('/'));
      }
    });
    return found;
  }

  it("control: before the block, each side reads the other's friends-only title and the profile card", async () => {
    await seed({ friends: true, requests: false });
    await assertSucceeds(getDoc(doc(blockedDb(), 'users', BLOCKER, 'watchlist', 'movie_603')));
    await assertSucceeds(getDoc(doc(blockedDb(), 'publicProfiles', BLOCKER)));
    await assertSucceeds(getDoc(doc(blockerDb(), 'users', BLOCKED, 'watchlist', 'movie_603')));
  });

  it("the blocker's batch is allowed and removes both friendship docs", async () => {
    await seed({ friends: true, requests: false });
    await assertSucceeds(blockBatch());
    expect(await remaining()).toEqual([]);
  });

  // The blocked user's access hangs on the blocker's own doc users/{BLOCKER}/friends/{BLOCKED}.
  it("the blocked user loses the blocker's friends-only title and profile card", async () => {
    await seed({ friends: true, requests: false });
    await assertSucceeds(blockBatch());
    await assertFails(getDoc(doc(blockedDb(), 'users', BLOCKER, 'watchlist', 'movie_603')));
    await assertFails(getDoc(doc(blockedDb(), 'publicProfiles', BLOCKER)));
  });

  // The blocker's access hangs on the MIRROR users/{BLOCKED}/friends/{BLOCKER}. Without the
  // mirror delete this is the assertion that fails.
  it("the blocker loses the blocked user's friends-only title too", async () => {
    await seed({ friends: true, requests: false });
    await assertSucceeds(blockBatch());
    await assertFails(getDoc(doc(blockerDb(), 'users', BLOCKED, 'watchlist', 'movie_603')));
  });

  it('pending requests in both directions are withdrawn by the same batch', async () => {
    await seed({ friends: false, requests: true });
    expect((await remaining()).length).toBeGreaterThan(0);
    await assertSucceeds(blockBatch());
    expect(await remaining()).toEqual([]);
  });

  // #27's race, ordering (a): the block lands first and deletes the request the other party
  // would accept, so the accept's friendship create has no proof doc and is refused.
  it('an accept that arrives after the block is refused', async () => {
    await seed({ friends: false, requests: true });
    await assertSucceeds(blockBatch());
    await assertFails(acceptBatch());
    expect(await remaining()).toEqual([]);
  });

  // Ordering (b): the accept lands first, then the block removes the friendship it made.
  it('a block that arrives after an accept still ends the friendship', async () => {
    await seed({ friends: false, requests: true });
    await assertSucceeds(acceptBatch());
    await assertSucceeds(blockBatch());
    expect(await remaining()).toEqual([]);
  });
});

// SEC-1 (2026-10-05): sessions may be fetched by id by anyone (the link model), but a
// LIST query must be constrained to the caller's own hosted sessions. The two client
// queries are `userData.ts` (hostUid == me, GDPR export/erasure) and `deleteGroup` in
// groups.ts (groupId == X AND hostUid == me).
describe('sessions/{id} — list only your own hosted sessions (SEC-1)', () => {
  async function seedSessions() {
    await seedGroup({ memberUids: [OWNER, 'member_uid'] });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'sessions', 's_mine'), validSession());
      await setDoc(doc(db, 'sessions', 's_mine_group'), validSession({ groupId: GROUP }));
      await setDoc(doc(db, 'sessions', 's_member_group'), validSession({ hostUid: 'member_uid', groupId: GROUP }));
      await setDoc(doc(db, 'sessions', 's_other'), validSession({ hostUid: 'stranger_host' }));
    });
  }

  it('an anonymous client cannot list sessions', async () => {
    await seedSessions();
    await assertFails(getDocs(collection(anonDb(), 'sessions')));
  });

  it('an anonymous client can still get one session by id', async () => {
    await seedSessions();
    await assertSucceeds(getDoc(doc(anonDb(), 'sessions', 's_other')));
  });

  it('a signed-in user cannot list all sessions', async () => {
    await seedSessions();
    await assertFails(getDocs(collection(otherDb(), 'sessions')));
  });

  it("a signed-in user cannot list someone else's hosted sessions", async () => {
    await seedSessions();
    await assertFails(getDocs(query(collection(otherDb(), 'sessions'), where('hostUid', '==', OWNER))));
  });

  it('even a group member cannot list a group\'s sessions by groupId alone', async () => {
    await seedSessions();
    await assertFails(getDocs(query(collection(ownerDb(), 'sessions'), where('groupId', '==', GROUP))));
  });

  // The GDPR export / erasure query in userData.ts.
  it('the host can list their own sessions', async () => {
    await seedSessions();
    const snap = await assertSucceeds(getDocs(query(collection(ownerDb(), 'sessions'), where('hostUid', '==', OWNER))));
    expect(snap.docs.map(d => d.id).sort()).toEqual(['s_mine', 's_mine_group']);
  });

  // deleteGroup's query, as the owner runs it.
  it("the owner can list their own sessions in the group they are deleting", async () => {
    await seedSessions();
    const snap = await assertSucceeds(getDocs(query(collection(ownerDb(), 'sessions'),
      where('groupId', '==', GROUP), where('hostUid', '==', OWNER))));
    expect(snap.docs.map(d => d.id)).toEqual(['s_mine_group']);
  });
});

// SEC-4 (2026-10-05): public documents take only known fields, with bounds. Create binds
// the whole shape; update binds only what the write CHANGES, so an older document with a
// stray key or an over-long value stays editable.
describe('public documents — known fields and bounds (SEC-4)', () => {
  async function seedReview(over: Record<string, unknown> = {}) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'reviews', 'r_sec4'), { ...validReview(OWNER), ...over });
    });
  }
  function comment(over: Record<string, unknown> = {}) {
    return { uid: 'other_uid', text: 'Håller med.', displayName: null, username: null, createdAt: serverTimestamp(), ...over };
  }

  // Comments — the client shape in useReviewSocial.ts addComment.
  it('a comment in the client shape is accepted', async () => {
    await seedReview();
    await assertSucceeds(addDoc(collection(otherDb(), 'reviews', 'r_sec4', 'comments'), comment()));
  });
  it('a comment with an extra field is denied', async () => {
    await seedReview();
    await assertFails(addDoc(collection(otherDb(), 'reviews', 'r_sec4', 'comments'), comment({ blob: 'x' })));
  });
  it('a comment with a client-chosen createdAt is denied', async () => {
    await seedReview();
    await assertFails(addDoc(collection(otherDb(), 'reviews', 'r_sec4', 'comments'),
      comment({ createdAt: Timestamp.fromDate(new Date('2020-01-01')) })));
  });

  // Likes — the client shape in useReviewSocial.ts toggleLike.
  it('a like in the client shape is accepted', async () => {
    await seedReview();
    await assertSucceeds(setDoc(doc(otherDb(), 'reviews', 'r_sec4', 'likes', 'other_uid'),
      { uid: 'other_uid', createdAt: serverTimestamp() }));
  });
  // A like without createdAt was accepted before SEC-4 and still is; only a client-chosen
  // value is new to refuse.
  it('a like without createdAt is still accepted', async () => {
    await seedReview();
    await assertSucceeds(setDoc(doc(otherDb(), 'reviews', 'r_sec4', 'likes', 'other_uid'), { uid: 'other_uid' }));
  });
  it('a like with a client-chosen createdAt is denied', async () => {
    await seedReview();
    await assertFails(setDoc(doc(otherDb(), 'reviews', 'r_sec4', 'likes', 'other_uid'),
      { uid: 'other_uid', createdAt: Timestamp.fromDate(new Date('2020-01-01')) }));
  });

  // Usernames — the client shape in username.ts claimUsername.
  it('a username reservation in the client shape is accepted', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'usernames', 'sec4name'), { uid: OWNER, createdAt: serverTimestamp() }));
  });
  it('a username reservation with an extra field is denied', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'usernames', 'sec4name'), { uid: OWNER, createdAt: serverTimestamp(), blob: 'x' }));
  });
  it('a username reservation with a client-chosen createdAt is denied', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'usernames', 'sec4name'),
      { uid: OWNER, createdAt: Timestamp.fromDate(new Date('2020-01-01')) }));
  });

  // Reviews — title/posterPath bounded, stamps typed.
  it('a review with a normal title and posterPath is accepted', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'reviews', 'r_new'),
      { ...validReview(OWNER), title: 'The Matrix', posterPath: '/abc.jpg' }));
  });
  // useReviews.ts sends `posterPath: null` for a title without a poster.
  it('a review with a null posterPath is accepted on create', async () => {
    await assertSucceeds(setDoc(doc(ownerDb(), 'reviews', 'r_new'),
      { ...validReview(OWNER), title: 'Okänd', posterPath: null }));
  });
  it('an update sending the full payload with a null posterPath is accepted', async () => {
    await seedReview({ title: 'Okänd', posterPath: null });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'),
      { text: 'Ändrad.', title: 'Okänd', posterPath: null, updatedAt: serverTimestamp() }));
  });
  it('a review whose updatedAt is not a timestamp is denied', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r_new'), { ...validReview(OWNER), updatedAt: 'x'.repeat(1000) }));
  });
  it('an update writing a non-timestamp updatedAt is denied', async () => {
    await seedReview();
    await assertFails(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'), { text: 'Ändrad.', updatedAt: 'x' }));
  });
  it('an older review with a bad createdAt stays editable when createdAt is untouched', async () => {
    await seedReview({ createdAt: 'legacy' });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'), { text: 'Ändrad.', updatedAt: serverTimestamp() }));
  });
  it('an older over-long title cannot be rewritten to another over-long title', async () => {
    await seedReview({ title: 'x'.repeat(400) });
    await assertFails(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'), { title: 'y'.repeat(400) }));
  });
  it('a review with an over-long title is denied on create', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r_new'), { ...validReview(OWNER), title: 'x'.repeat(301) }));
  });
  it('a review with an over-long posterPath is denied on create', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r_new'), { ...validReview(OWNER), posterPath: 'x'.repeat(301) }));
  });
  it('a review whose createdAt is not a timestamp is denied', async () => {
    await assertFails(setDoc(doc(ownerDb(), 'reviews', 'r_new'), { ...validReview(OWNER), createdAt: 'x'.repeat(1000) }));
  });
  it('an update that writes an over-long title is denied', async () => {
    await seedReview({ title: 'The Matrix' });
    await assertFails(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'), { title: 'x'.repeat(301) }));
  });
  it('an older review with an over-long title stays editable when the title is untouched', async () => {
    await seedReview({ title: 'x'.repeat(400) });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'reviews', 'r_sec4'), { text: 'Ändrad.', updatedAt: serverTimestamp() }));
  });

  // Lists.
  it('a list in the client shape is accepted', async () => {
    await assertSucceeds(addDoc(collection(ownerDb(), 'lists'), listCreatePayload({ items: [] })));
  });
  it('a list with an extra field is denied on create', async () => {
    await assertFails(addDoc(collection(ownerDb(), 'lists'), listCreatePayload({ items: [], blob: 'x' })));
  });
  it('the owner cannot add an unknown field on update', async () => {
    await seedCollabList('l_sec4', { isPublic: true, editors: [] });
    await assertFails(updateDoc(doc(ownerDb(), 'lists', 'l_sec4'), { blob: 'x' }));
  });
  it('the owner can still add an editor with arrayUnion (useListEditors)', async () => {
    await seedCollabList('l_sec4', { isPublic: true, editors: [] });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'l_sec4'),
      { editors: arrayUnion('other_uid'), updatedAt: serverTimestamp() }));
  });
  it('an older list with a stray key stays editable', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'lists', 'l_legacy'), {
        uid: OWNER, title: 'Gammal', description: '', isPublic: true, items: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), legacyKey: 1,
      });
    });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'lists', 'l_legacy'), { title: 'Ny titel', updatedAt: serverTimestamp() }));
  });

  // Group progress — the client shape in groups.ts setGroupMemberProgress.
  function progressRef(db: ReturnType<typeof ownerDb>) {
    return doc(db, 'groups', GROUP, 'watchlist', 'tv_1399', 'progress', OWNER);
  }
  function progress(over: Record<string, unknown> = {}) {
    return { lastWatchedSeason: 2, lastWatchedEpisode: 3, status: 'mina', syncedAt: serverTimestamp(), ...over };
  }
  it('group progress in the client shape is accepted (merge write)', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress(), { merge: true }));
  });
  it('group progress with nulls is accepted', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()),
      progress({ lastWatchedSeason: null, lastWatchedEpisode: null, status: null }), { merge: true }));
  });
  it('group progress with an extra field is denied', async () => {
    await seedGroup();
    await assertFails(setDoc(progressRef(ownerDb()), progress({ blob: 'x' }), { merge: true }));
  });
  it.each([
    ['lastWatchedSeason', { lastWatchedSeason: 'x'.repeat(1000) }],
    ['lastWatchedEpisode', { lastWatchedEpisode: 'x' }],
    ['status as a number', { status: 42 }],
    ['status over 40 characters', { status: 'x'.repeat(41) }],
    ['syncedAt', { syncedAt: 'x' }],
  ])('group progress with a wrong %s is denied on create', async (_name, bad) => {
    await seedGroup();
    await assertFails(setDoc(progressRef(ownerDb()), progress(bad), { merge: true }));
  });
  it('group progress with status at 40 characters is accepted', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress({ status: 'x'.repeat(40) }), { merge: true }));
  });
  it('an update writing a wrong type into group progress is denied', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress(), { merge: true }));
    await assertFails(setDoc(progressRef(ownerDb()), { lastWatchedSeason: 'x'.repeat(1000) }, { merge: true }));
  });
  it('an update adding an unknown field to group progress is denied', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress(), { merge: true }));
    await assertFails(setDoc(progressRef(ownerDb()), { blob: 'x' }, { merge: true }));
  });
  it('a non-member cannot delete group progress', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress(), { merge: true }));
    await assertFails(deleteDoc(progressRef(otherDb())));
  });
  it('the owner of a progress row can delete it', async () => {
    await seedGroup();
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress(), { merge: true }));
    await assertSucceeds(deleteDoc(progressRef(ownerDb())));
  });
  it('older group progress with a stray key stays writable', async () => {
    await seedGroup();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(progressRef(ctx.firestore()), { ...progress(), legacyKey: 1 });
    });
    await assertSucceeds(setDoc(progressRef(ownerDb()), progress({ lastWatchedEpisode: 4 }), { merge: true }));
  });
});

// BIN-1438 — eventStats är förseglad: bara recordEvent (Admin SDK) skriver, bara
// /api/insights (Admin SDK) läser. Emulatortest: utvärderar de riktiga reglerna.
describe('eventStats is sealed to clients (BIN-1438, emulator)', () => {
  const DAY = '2026-10-05';
  const statsRef = (db: ReturnType<typeof ownerDb>) => doc(db, 'eventStats', DAY);

  it('the rules block for eventStats is exactly a deny-all', () => {
    const rules = readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8');
    const block = rules.match(/match \/eventStats\/\{day\} \{([^}]*)\}/);
    expect(block, 'match /eventStats/{day} saknas i firestore.rules').not.toBeNull();
    const statements = block![1].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
    expect(statements).toEqual(['allow read, write: if false;']);
  });

  beforeEach(async () => {
    // Seedat dokument, så att ett nekat get beror på regeln och inte på att dokumentet saknas.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'eventStats', DAY), { counts: { share_clicked: 1 } });
    });
  });

  it.each([
    ['anonymous', () => anonDb()],
    ['signed-in', () => ownerDb()],
  ] as const)('%s client cannot get an eventStats day doc', async (_who, db) => {
    await assertFails(getDoc(statsRef(db())));
  });

  it.each([
    ['anonymous', () => anonDb()],
    ['signed-in', () => ownerDb()],
  ] as const)('%s client cannot set an eventStats day doc', async (_who, db) => {
    await assertFails(setDoc(statsRef(db()), { counts: { share_clicked: 999 } }, { merge: true }));
  });

  it('the seeded doc exists — the denials above are the rule, not a missing doc', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDoc(doc(ctx.firestore(), 'eventStats', DAY));
      expect(snap.exists()).toBe(true);
    });
  });
});

// ADR 0029 - a household is a group with kind 'household': at most six members, the kind
// is fixed at creation, and only a household may carry the titles its members watch.
describe('groups kind household (ADR 0029)', () => {
  const MEMBER = 'member_uid';
  function memberDb() { return testEnv.authenticatedContext(MEMBER).firestore(); }
  function createPayload(over: Record<string, unknown> = {}) {
    return {
      name: 'Hemma', ownerUid: OWNER, memberUids: [OWNER], defaults: { region: 'SE' },
      inviteTokenHash: null, inviteTokenRotatedAt: serverTimestamp(),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
    };
  }
  function contribution(over: Record<string, unknown> = {}) {
    return {
      providerIds: [8], providerCosts: { 8: 169 }, providerCampaigns: {},
      activeProviderIds: [8], updatedAt: serverTimestamp(), ...over,
    };
  }
  const watching = [{ id: 1399, type: 'tv', title: 'Severance' }];
  const fiveOthers = ['m1', 'm2', 'm3', 'm4', 'm5'];

  it('an owner can create a household', async () => {
    await assertSucceeds(addDoc(collection(ownerDb(), 'groups'), createPayload({ kind: 'household' })));
  });

  it('any other kind is rejected', async () => {
    await assertFails(addDoc(collection(ownerDb(), 'groups'), createPayload({ kind: 'club' })));
  });

  it('the owner cannot turn an ordinary group into a household', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { kind: 'household' }));
  });

  it('the owner cannot turn a household back into an ordinary group', async () => {
    await seedGroup({ kind: 'household' });
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP), { kind: deleteField() }));
  });

  it('a household can still be renamed', async () => {
    await seedGroup({ kind: 'household' });
    await assertSucceeds(updateDoc(doc(ownerDb(), 'groups', GROUP), { name: 'Vårt hem' }));
  });

  async function seedOwnerFriend(uid: string, opts: { blocked?: boolean } = {}) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', OWNER, 'friends', uid), { status: 'accepted' });
      if (opts.blocked) await setDoc(doc(ctx.firestore(), 'users', OWNER, 'blocked', uid), { at: serverTimestamp() });
    });
  }

  it('an invitee who is no longer a friend cannot accept', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER] });
    await seedInvite('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });

  it('an invitee the owner has blocked cannot accept', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER] });
    await seedInvite('other_uid');
    await seedOwnerFriend('other_uid', { blocked: true });
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), { memberUids: [OWNER, 'other_uid'] }));
  });

  it('an invitee can accept as the sixth member', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, 'm1', 'm2', 'm3', 'm4'] });
    await seedInvite('other_uid');
    await seedOwnerFriend('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'm1', 'm2', 'm3', 'm4', 'other_uid'],
    }));
  });

  it('an invitee cannot accept as the seventh member', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, ...fiveOthers] });
    await seedInvite('other_uid');
    await seedOwnerFriend('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, ...fiveOthers, 'other_uid'],
    }));
  });

  it('nobody joins a household by link, even with room left', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertFails(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'],
    }));
  });

  it('an ordinary group can still be joined by link', async () => {
    await seedGroup({ memberUids: [OWNER] });
    await sealJoinAttempt('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, 'other_uid'],
    }));
  });

  it('an ordinary group still takes a seventh member', async () => {
    await seedGroup({ memberUids: [OWNER, ...fiveOthers] });
    await seedInvite('other_uid');
    await assertSucceeds(updateDoc(doc(otherDb(), 'groups', GROUP), {
      memberUids: [OWNER, ...fiveOthers, 'other_uid'],
    }));
  });

  it('a household member can share what they watch', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    await assertSucceeds(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: watching })));
  });

  it('a member of an ordinary group cannot share what they watch', async () => {
    await seedGroup({ memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: watching })));
  });

  it('exactly ten titles is accepted', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, type: 'tv', title: `T${i}` }));
    await assertSucceeds(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: ten })));
  });

  it('more than ten titles is rejected', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: i + 1, type: 'tv', title: `T${i}` }));
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: eleven })));
  });

  it('watchingNow must be a list', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    await assertFails(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: 'Severance' })));
  });

  // The write marking a title Privat sends (removeTitleFromHouseholdWatching): only the
  // list and a fresh stamp, merged into the stored contribution.
  it('removing a title with a fresh stamp is accepted, without one it is denied', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    await assertSucceeds(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: watching })));
    await assertFails(updateDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      { watchingNow: [] }));
    await assertSucceeds(updateDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      { watchingNow: [], updatedAt: serverTimestamp() }));
  });

  it('nobody removes titles from another member\'s list', async () => {
    await seedGroup({ kind: 'household', memberUids: [OWNER, MEMBER] });
    await assertSucceeds(setDoc(doc(memberDb(), 'groups', GROUP, 'household', MEMBER),
      contribution({ watchingNow: watching })));
    await assertFails(updateDoc(doc(ownerDb(), 'groups', GROUP, 'household', MEMBER),
      { watchingNow: [], updatedAt: serverTimestamp() }));
  });
});

// ADR 0029 - an invitation into a household carries the group's kind and goes only to a
// confirmed friend who has not blocked the owner.
describe('groupInvites into a household (ADR 0029)', () => {
  async function seedFriendship(opts: { blocked?: boolean } = {}) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', INVITEE, 'friends', OWNER), { status: 'accepted' });
      if (opts.blocked) await setDoc(doc(ctx.firestore(), 'users', INVITEE, 'blocked', OWNER), { at: serverTimestamp() });
    });
  }
  beforeEach(async () => {
    await seedGroup({ kind: 'household' });
    await seedInviterProfile({ displayName: 'Agaren' });
  });

  it('the owner can invite a confirmed friend', async () => {
    await seedFriendship();
    await assertSucceeds(writeInvite({ kind: 'household' }));
  });

  it('the owner cannot invite someone who is not a friend', async () => {
    await assertFails(writeInvite({ kind: 'household' }));
  });

  it('the owner cannot invite a friend who has blocked them', async () => {
    await seedFriendship({ blocked: true });
    await assertFails(writeInvite({ kind: 'household' }));
  });

  it('a household invitation that leaves out the kind is denied', async () => {
    await seedFriendship();
    await assertFails(writeInvite());
  });

  it('an ordinary group invitation cannot claim to be a household', async () => {
    await seedGroup();
    await seedFriendship();
    await assertFails(writeInvite({ kind: 'household' }));
  });

  it('an ordinary group can still invite a non-friend', async () => {
    await seedGroup();
    await assertSucceeds(writeInvite());
  });
});
