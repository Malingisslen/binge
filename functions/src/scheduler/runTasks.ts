/**
 * Pure core of the scheduled dispatchers (./index.ts). Cloud Scheduler bills per job
 * beyond the free ones, so the jobs that used to be one function each now run
 * as tasks inside two dispatchers. This file holds the part that must not change behaviour
 * and has to be testable without Firebase: which tasks are due, that a failing task
 * never stops the ones after it, and the status each task leaves behind.
 */

export interface TaskStatus {
  lastStartedAt?: number;
  lastOkAt?: number;
  lastErrorAt?: number;
  /** A run that finished without doing its job (e.g. a pagination pass that ran out of pages). Not a success and not an error. */
  lastIncompleteAt?: number;
  /** Incomplete runs in a row; reset to 0 by the next real success. */
  incompleteStreak?: number;
  /** The error's class only: messages can carry document paths, and this doc has no per-user deletion path. */
  lastError?: string;
}

export interface DueContext {
  nowMs: number;
  /** Stockholm calendar day, `YYYY-MM-DD` (same id the tasks use for their own dedup). */
  dayId: string;
  lastOkAt: number | undefined;
  /** Latest finished attempt, complete or not. Cadence counts this, so an incomplete run is not retried early and does not burn a vendor quota. */
  lastAttemptAt?: number;
}

/** What a task returns when it ran but did not finish its job. */
export type TaskOutcome = void | 'incomplete';

export interface DispatchTask {
  name: string;
  run: () => Promise<TaskOutcome>;
  /** Called once, when this many incomplete runs in a row have been seen. */
  alertAfterIncomplete?: { runs: number; notify: () => Promise<unknown> };
  /** Omitted = due on every dispatch. */
  isDue?: (ctx: DueContext) => boolean;
}

export interface DispatchIo {
  now: () => number;
  dayId: (nowMs: number) => string;
  readStatuses: () => Promise<Record<string, TaskStatus>>;
  writeStatus: (task: string, patch: TaskStatus) => Promise<void>;
  log: {
    info: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
  };
}

export interface DispatchResult {
  ran: string[];
  notDue: string[];
  failed: string[];
  /** Ran to the end but did not do its job; neither success nor failure. */
  incomplete: string[];
  /** Left unrun because the invocation had spent its time budget. */
  skipped: string[];
}

const HOUR_MS = 3_600_000;
/**
 * A Scheduler start time drifts by seconds, so "every N hours" compared against the
 * previous success would miss by a hair and slip a whole day. An hour of slack keeps
 * the cadence while a daily dispatcher can still only land on whole days.
 */
const CADENCE_SLACK_MS = HOUR_MS;

/** Due when at least `hours` have passed since the last finished attempt, or it never ran. */
export function everyHours(hours: number): (ctx: DueContext) => boolean {
  return ({ nowMs, lastOkAt, lastAttemptAt }) => {
    const last = Math.max(lastOkAt ?? -Infinity, lastAttemptAt ?? -Infinity);
    return last === -Infinity || nowMs - last >= hours * HOUR_MS - CADENCE_SLACK_MS;
  };
}

/** Stockholm weekday of a `YYYY-MM-DD` day id, 0 = Sunday … 6 = Saturday. */
export function weekdayOfDayId(dayId: string): number {
  // Noon UTC keeps the date stable whatever the offset; only the calendar day matters.
  return new Date(`${dayId}T12:00:00Z`).getUTCDay();
}

export function onWeekday(weekday: number): (ctx: DueContext) => boolean {
  return ({ dayId }) => weekdayOfDayId(dayId) === weekday;
}

export function onDayOfMonth(day: number): (ctx: DueContext) => boolean {
  return ({ dayId }) => Number(dayId.slice(8, 10)) === day;
}

export async function runTasks(
  tasks: readonly DispatchTask[],
  io: DispatchIo,
  budgetMs: number,
): Promise<DispatchResult> {
  const startMs = io.now();
  const result: DispatchResult = { ran: [], notDue: [], failed: [], incomplete: [], skipped: [] };

  let statuses: Record<string, TaskStatus> = {};
  try {
    statuses = await io.readStatuses();
  } catch (err) {
    // Without history only the calendar-gated tasks stay correct; the interval-gated
    // ones run as if for the first time, which each of them tolerates.
    io.log.error('dispatch: status read failed, treating every task as never run', err);
  }

  for (const task of tasks) {
    const nowMs = io.now();
    const status = statuses[task.name];
    const ctx: DueContext = {
      nowMs,
      dayId: io.dayId(nowMs),
      lastOkAt: status?.lastOkAt,
      lastAttemptAt: status?.lastIncompleteAt,
    };
    if (task.isDue && !task.isDue(ctx)) {
      result.notDue.push(task.name);
      continue;
    }
    if (nowMs - startMs >= budgetMs) {
      result.skipped.push(task.name);
      io.log.error(`dispatch: ${task.name} skipped, time budget spent`);
      continue;
    }
    await recordStatus(io, task.name, { lastStartedAt: nowMs });
    try {
      const outcome = await task.run();
      if (outcome === 'incomplete') {
        result.incomplete.push(task.name);
        const streak = (status?.incompleteStreak ?? 0) + 1;
        io.log.error(`dispatch: ${task.name} incomplete (${streak} in a row)`);
        await recordStatus(io, task.name, { lastIncompleteAt: io.now(), incompleteStreak: streak });
        await alertOnStreak(io, task, streak);
      } else {
        result.ran.push(task.name);
        await recordStatus(io, task.name, { lastOkAt: io.now(), incompleteStreak: 0 });
      }
    } catch (err) {
      result.failed.push(task.name);
      io.log.error(`dispatch: ${task.name} failed`, err);
      await recordStatus(io, task.name, { lastErrorAt: io.now(), lastError: err instanceof Error ? err.name : 'non-error thrown' });
    }
  }

  io.log.info('dispatch done', result);
  return result;
}

/** A status write that fails must not turn a finished task into a failed one. */
async function recordStatus(io: DispatchIo, task: string, patch: TaskStatus): Promise<void> {
  try {
    await io.writeStatus(task, patch);
  } catch (err) {
    io.log.error(`dispatch: status write for ${task} failed`, err);
  }
}

/** Fires exactly once per streak, so a job stuck for weeks sends one message, not one per run. */
async function alertOnStreak(io: DispatchIo, task: DispatchTask, streak: number): Promise<void> {
  if (!task.alertAfterIncomplete || streak !== task.alertAfterIncomplete.runs) return;
  try {
    const sent = await task.alertAfterIncomplete.notify();
    if (sent === false) io.log.error(`dispatch: alert for ${task.name} was not sent`);
  } catch (err) {
    io.log.error(`dispatch: alert for ${task.name} failed`, err);
  }
}
