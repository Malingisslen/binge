/**
 * BIN-178 — "vad försvinner" rollup. run every 144h by periodicDispatch (BIN-543, europe-west1
 * — was daily until a MOTN vendor-quota rework made a slower cadence necessary,
 * see the LEAVING_HARD_CYCLE_CAP comment below). Queries
 * MOTN's /changes endpoint for what's EXPIRING in SE within ~31 days (the right
 * source — it returns the actual leaving list per service, not gated by which
 * titles we track per-title), collapses it into ONE small public doc
 * streamingLeaving/current.byProvider keyed by canonical TMDB provider id, which
 * the /forsvinner/[provider] page reads client-side (one doc) and enriches via
 * TMDB. streamingLeaving needs a public-read rule + client-never-write.
 */

import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { fetchExpiringChanges } from './motnChanges';
import { buildLeavingRollupFromChanges, coveredUntil } from './logic';
import { stockholmDayId, motnBillingCycleId } from '../util/dayId';
import { applyThrottleObservation, notifyOnceForCycle, reserveMotnSlot, sendAdminSystemNotification } from '../util/notifyOnce';
import { LEAVING_HARD_CYCLE_CAP } from './config';


const WINDOW_DAYS = 31; // MOTN caps the changes window at 31 days ahead

// BIN-541 (2026-07-17): this job shares MOTN's real 500-requests/MONTH vendor
// account with streamingOffers (see functions/src/streamingOffers/index.ts for
// the full quota story) but, until now, spent it with NO accounting at all —
// up to MAX_PAGES (see motnChanges.ts) unmetered calls a day.
// LEAVING_HARD_CYCLE_CAP is this job's own slice of the conservative ~450-of-500
// combined safe pool (streamingOffers takes the other 300) — its own Firestore
// counter, separate from streamingOffers', so neither job can starve the other.
//
// BIN-543 (2026-07-18, ADR 0016): the ORIGINAL follow-up plan here was a
// persisted multi-day pagination cursor so a run could RESUME instead of
// restarting from page 0 — REJECTED by review. MOTN's /changes window is a
// MOVING 31-day window, so accumulating pages fetched across different days'
// `from/to` values produces a plausible-looking but silently WRONG snapshot
// (some titles expired before publish, others that entered the window on a
// later day never fetched at all) — worse than the "stale sometimes" status
// quo this was meant to fix. Built the simpler alternative instead: run LESS
// OFTEN (CADENCE_HOURS=144 instead of daily, see ./config.ts) so each run's
// existing single-day pass (`complete`, see below) gets more of the cycle budget per attempt without ever needing
// to remember state across runs. Arithmetic (pinned as a live import in
// motnChanges.test.ts, not just this comment — test review, 2026-07-18):
// MAX_PAGES(24) × ceil(31 days × 24h / CADENCE_HOURS) = 24 × 6 = 144 ≤
// LEAVING_HARD_CYCLE_CAP(150) — survives the full ~31-day cycle even in the
// worst case (every single run maxes out MAX_PAGES), mirroring streamingOffers'
// own PER_RUN_SELECT × cycle-length ≤ cap proof. LEAVING_HARD_CYCLE_CAP and
// CADENCE_HOURS live in ./config.ts (admin-free) specifically so the test can
// import the REAL values instead of hand-duplicating them.

/** Cloud Scheduler is at-least-once; skip if we already ran within the last 20 hours (mirrors streamingOffersRefresh — this doesn't need to scale with the 144h cadence, it only guards against a same-trigger-instant retry). */
const IDEMPOTENCY_WINDOW_MS = 20 * 60 * 60 * 1000;

async function notifyAdminLeavingStale(): Promise<boolean> {
  return sendAdminSystemNotification(
    '"Vad försvinner": MOTN-kvot slut för perioden',
    'leavingRollup kunde inte hämta ny data den här körningen — kvoten för denna faktureringsperiod är slut. Sidan visar tills vidare den senaste hämtade listan.',
  );
}

/** Number of incomplete runs in a row after which the admin is told (one message per streak). */
export const INCOMPLETE_ALERT_RUNS = 2;

export async function notifyAdminLeavingIncomplete(): Promise<boolean> {
  return sendAdminSystemNotification(
    '"Vad försvinner": listan har inte uppdaterats',
    `leavingRollup har inte hämtat hela listan ${INCOMPLETE_ALERT_RUNS} körningar i rad. Sidorna visar bara de närmaste datumen, eller en äldre lista.`,
  );
}

/**
 * 'incomplete' = the run did not fetch the whole list (it may still have published
 * the nearest dates), so the dispatcher must not
 * count it as a success (see scheduler/runTasks.ts). A skipped duplicate retry
 * returns normally: the run it duplicates already reported its own outcome.
 */
export async function runLeavingRollup(): Promise<'incomplete' | void> {
  try {
    return await runLeavingRollupOnce();
  } catch (err) {
    // Vendor quota may already be spent by now. A throw would make the dispatcher
    // retry tomorrow at up to MAX_PAGES a day; 'incomplete' keeps the 144h cadence.
    logger.error('leavingRollup: run threw — treated as incomplete', err);
    return 'incomplete';
  }
}

async function runLeavingRollupOnce(): Promise<'incomplete' | void> {
  const db = getFirestore();
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const toSec = nowSec + WINDOW_DAYS * 24 * 60 * 60;
  // BIN-350: "generated on" label shown to Swedish users → Stockholm wall-clock
  // day. (The per-title leaving dates inside byProvider come from MOTN's own
  // timestamps via isoFromUnix and stay UTC — those are data-dates, not a bucket.)
  const today = stockholmDayId();

  // Own billing-cycle-keyed counter, separate from streamingOffers' — see
  // motnBillingCycleId's doc comment for why the anchor is a working
  // assumption, not a confirmed fact.
  const motnCycle = motnBillingCycleId(new Date(nowMs));
  const budgetRef = db.collection('motnLeavingBudget').doc(motnCycle);
  const budgetSnap = await budgetRef.get();
  const usedThisCycle = (budgetSnap.get('count') as number | undefined) ?? 0;

  // Cloud Scheduler is at-least-once — a retry within this window is treated
  // as a duplicate and skipped (mirrors streamingOffersRefresh).
  //
  // Code review (2026-07-17), round 3: `lastRunAt` must be written AFTER the
  // risky pagination work, not before it. A prior version wrote it here,
  // up front — if the run then crashed/timed out mid-pagination (the exact
  // scenario this guard exists to police), a genuine Scheduler retry would
  // see the just-written `lastRunAt`, wrongly treat the crashed run as
  // "already handled", and skip for the full 20h with zero progress. Moved
  // to right after fetchExpiringChanges resolves (below) — same point
  // streamingOffersRefresh's equivalent guard writes at (only once the risky
  // network work has actually returned, not before starting it).
  const lastRunAt = budgetSnap.get('lastRunAt') as number | undefined;
  if (lastRunAt !== undefined && nowMs - lastRunAt < IDEMPOTENCY_WINDOW_MS) {
    logger.info('leavingRollup: skipping duplicate run (within 20h window)', { lastRunAt, nowMs });
    return;
  }

  if (usedThisCycle >= LEAVING_HARD_CYCLE_CAP) {
    logger.warn('leavingRollup: MOTN cycle cap already reached — skipping run', { motnCycle, usedThisCycle });
    // Cheap, no risky I/O involved — safe to stamp lastRunAt here directly.
    await notifyOnceForCycle(budgetRef, notifyAdminLeavingStale, { lastRunAt: nowMs });
    return 'incomplete';
  }

  const canFetchPage = (): Promise<boolean> => reserveMotnSlot(budgetRef, LEAVING_HARD_CYCLE_CAP);

  const result = await fetchExpiringChanges(nowSec, toSec, canFetchPage);
  // The risky network work has returned (successfully, even if its own
  // result is incomplete) — safe to mark this invocation as handled now.
  await budgetRef.set({ lastRunAt: nowMs, updatedAt: FieldValue.serverTimestamp() }, { merge: true });

  // Code review: 'clean' only if we actually got a real (non-429) vendor
  // response this run — zero pages fetched (budget denied before any HTTP
  // call, or the API-key-missing null case) proves nothing and must not
  // reset an in-progress 429-confirmation streak (reserveThrottleSignal
  // treats that as 'no_signal').
  const observation = result?.rateLimited ? 'rate_limited' : (result?.pagesFetched ?? 0) > 0 ? 'clean' : 'no_signal';
  await applyThrottleObservation(budgetRef, observation, LEAVING_HARD_CYCLE_CAP, notifyAdminLeavingStale, { motnCycle });

  if (!result) {
    logger.error('leavingRollup: MOTN changes returned no data (no API key); leaving previous rollup intact');
    return 'incomplete';
  }
  // `complete` (motnChanges.ts) says whether pagination reached its natural end.
  // A truncated pull is published only when MAX_PAGES stopped it AND the changes
  // arrived nearest-first: the list is then whole up to `coveredUntil`. Any other
  // truncation (429, budget denial, a failed page) leaves the previous list.
  let until: string | null = null;
  if (!result.complete) {
    logger.warn('leavingRollup: run did not complete a full pagination pass', {
      motnCycle, rateLimited: result.rateLimited, pagesFetched: result.pagesFetched, changesFetched: result.changes.length,
      // true = the vendor still had pages when MAX_PAGES ran out, so the cap is too small for the list.
      hitPageCap: result.hitPageCap,
    });
    if (result.hitPageCap) until = coveredUntil(result.changes);
    if (!until) return 'incomplete';
  }

  const rollup = buildLeavingRollupFromChanges(result.changes, result.shows);
  const providerCount = Object.keys(rollup.byProvider).length;
  const titleCount = Object.values(rollup.byProvider).reduce((n, list) => n + list.length, 0);
  // A truncated pull with nothing to show is no better than the list already there.
  if (until && titleCount === 0) return 'incomplete';

  // `set` without merge: a complete run drops an earlier `coveredUntil`.
  await db.collection('streamingLeaving').doc('current').set({
    byProvider: rollup.byProvider,
    today,
    ...(until ? { coveredUntil: until } : {}),
    generatedAt: FieldValue.serverTimestamp(),
  });

  logger.info('leavingRollup done', { changes: result.changes.length, providers: providerCount, titles: titleCount, coveredUntil: until });
  if (until) return 'incomplete';
}
