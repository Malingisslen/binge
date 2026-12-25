/**
 * Cloud Scheduler bills every job past the free ones, and Binge's budget is tight, so
 * the scheduled jobs that used to be a function each are tasks inside two
 * dispatchers here; episodeReleaseNotify keeps its own six-hourly job. Each task keeps its own code and dedup; only the trigger moved.
 *
 * - dailyDispatch 08:00 Stockholm: the morning digest first, so its push still lands at
 *   08:00, then the daily scans. Order follows what feeds what: streaming offers are
 *   refreshed before the notifiers that read them.
 * - periodicDispatch 09:00 Stockholm, every day: wakes the weekly and monthly tasks on
 *   their calendar day, and the interval ones (cadences kept from their old schedules)
 *   from the status each task leaves in `schedulerRuns/{dispatcher}`.
 *
 * A task that throws is recorded and the rest still run; the dispatch then throws so the
 * failure stays visible in Cloud Logging and error reporting like a failing job was.
 */

import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import { stockholmDayId } from '../util/dayId';
import { CADENCE_HOURS as LEAVING_CADENCE_HOURS } from '../leavingRollup/config';
import { runEpisodeMorningDigest } from '../episodeDigest';
import { runStreamingOffersRefresh } from '../streamingOffers';
import { runPriceChangeNotify } from '../priceChangeNotify';
import { runPriceDropNotify } from '../priceDropNotify';
import { runScheduledAvailableNotify } from '../availableNotify';
import { runShowReturnNotify } from '../returnNotify';
import { runRotationReminderNotify } from '../rotationReminder';
import { runRollupInsights } from '../insights/rollup';
import { runScheduledRetentionCleanup } from '../retentionCleanup';
import { runCineasternaCatalogSync } from '../cineasterna';
import { runReclaimOrphanFollows } from '../reclaimOrphanFollows';
import { runScheduledTmdbFieldsSweep } from '../tmdbTosSweep';
import { runLeavingRollup, notifyAdminLeavingIncomplete, INCOMPLETE_ALERT_RUNS } from '../leavingRollup';
import { runWeeklyDigestNotify } from '../weeklyDigest';
import { runMonthlyBillNotify } from '../monthlyBillNotify';
import {
  runTasks,
  everyHours,
  onWeekday,
  onDayOfMonth,
  type DispatchIo,
  type DispatchResult,
  type DispatchTask,
  type TaskStatus,
} from './runTasks';

// Union of what the tasks read from the environment. Secrets are bound to the function
// that runs the task, so a task moved here needs its secret listed here.
const TMDB_API_KEY = defineSecret('TMDB_API_KEY');
const MOTN_API_KEY = defineSecret('MOTN_API_KEY');
const ADMIN_UID = defineSecret('ADMIN_UID');

/** Cloud Functions' ceiling for a scheduled function. */
const TIMEOUT_SECONDS = 1800;
/** Stop starting new tasks with this much of the timeout left. */
const BUDGET_MS = (TIMEOUT_SECONDS - 300) * 1000;

const WEEKDAY_MONDAY = 1;

const DAILY_TASKS: readonly DispatchTask[] = [
  { name: 'episodeMorningDigest', run: runEpisodeMorningDigest },
  // Early on purpose: it carries the GDPR sweeps and the run's own failure alarm, which
  // cannot report a run that never started.
  { name: 'retentionCleanup', run: runScheduledRetentionCleanup },
  { name: 'streamingOffersRefresh', run: runStreamingOffersRefresh },
  { name: 'priceChangeNotify', run: runPriceChangeNotify },
  { name: 'priceDropNotify', run: runPriceDropNotify },
  { name: 'availableNotify', run: runScheduledAvailableNotify },
  { name: 'showReturnNotify', run: runShowReturnNotify },
  { name: 'rotationReminderNotify', run: runRotationReminderNotify },
  { name: 'rollupInsights', run: runRollupInsights },
];

const PERIODIC_TASKS: readonly DispatchTask[] = [
  // First: it erases data, and the catalogue sync's TMDB fetch has no timeout of its own.
  { name: 'reclaimOrphanFollows', run: runReclaimOrphanFollows, isDue: everyHours(168) },
  { name: 'cineasternaCatalogSync', run: runCineasternaCatalogSync, isDue: everyHours(168) },
  { name: 'tmdbFieldsSweep', run: runScheduledTmdbFieldsSweep, isDue: everyHours(720) },
  {
    name: 'leavingRollup',
    run: runLeavingRollup,
    isDue: everyHours(LEAVING_CADENCE_HOURS),
    alertAfterIncomplete: { runs: INCOMPLETE_ALERT_RUNS, notify: notifyAdminLeavingIncomplete },
  },
  { name: 'weeklyDigestNotify', run: runWeeklyDigestNotify, isDue: onWeekday(WEEKDAY_MONDAY) },
  { name: 'monthlyBillNotify', run: runMonthlyBillNotify, isDue: onDayOfMonth(1) },
];

function firestoreIo(dispatcher: string): DispatchIo {
  const ref = () => getFirestore().collection('schedulerRuns').doc(dispatcher);
  return {
    now: () => Date.now(),
    dayId: (ms) => stockholmDayId(new Date(ms)),
    readStatuses: async () => ((await ref().get()).get('tasks') as Record<string, TaskStatus> | undefined) ?? {},
    writeStatus: async (task, patch) => {
      await ref().set({ tasks: { [task]: patch }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    },
    log: logger,
  };
}

async function dispatch(dispatcher: string, tasks: readonly DispatchTask[]): Promise<DispatchResult> {
  const result = await runTasks(tasks, firestoreIo(dispatcher), BUDGET_MS);
  const unfinished = [...result.failed, ...result.skipped];
  if (unfinished.length > 0) throw new Error(`${dispatcher}: ${unfinished.join(', ')} did not finish`);
  return result;
}

const OPTIONS = {
  timeZone: 'Europe/Stockholm',
  region: 'europe-west1',
  timeoutSeconds: TIMEOUT_SECONDS,
  memory: '512MiB' as const,
  secrets: [TMDB_API_KEY, MOTN_API_KEY, ADMIN_UID],
};

export const dailyDispatch = onSchedule({ ...OPTIONS, schedule: '0 8 * * *' }, async () => {
  await dispatch('daily', DAILY_TASKS);
});

export const periodicDispatch = onSchedule({ ...OPTIONS, schedule: '0 9 * * *' }, async () => {
  await dispatch('periodic', PERIODIC_TASKS);
});
