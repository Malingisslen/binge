import { describe, it, expect, vi } from 'vitest';
import {
  runTasks,
  everyHours,
  onWeekday,
  onDayOfMonth,
  weekdayOfDayId,
  type DispatchIo,
  type DispatchTask,
  type TaskStatus,
} from './runTasks';

const DAY = 86_400_000;

function makeIo(opts: { start?: number; statuses?: Record<string, TaskStatus>; stepMs?: number; readFails?: boolean; writeFails?: boolean } = {}) {
  let t = opts.start ?? Date.parse('2026-12-21T08:00:00Z'); // a Monday
  const writes: Array<{ task: string; patch: TaskStatus }> = [];
  const io: DispatchIo = {
    now: () => {
      const v = t;
      t += opts.stepMs ?? 0;
      return v;
    },
    dayId: (ms) => new Date(ms).toISOString().slice(0, 10),
    readStatuses: async () => {
      if (opts.readFails) throw new Error('read down');
      return opts.statuses ?? {};
    },
    writeStatus: async (task, patch) => {
      if (opts.writeFails) throw new Error('write down');
      writes.push({ task, patch });
    },
    log: { info: vi.fn(), error: vi.fn() },
  };
  return { io, writes };
}

const ok = (name: string, order: string[]): DispatchTask => ({ name, run: async () => void order.push(name) });

describe('runTasks', () => {
  it('runs tasks in the given order', async () => {
    const order: string[] = [];
    const { io } = makeIo();
    const res = await runTasks([ok('a', order), ok('b', order), ok('c', order)], io, 1e9);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(res.ran).toEqual(['a', 'b', 'c']);
  });

  it('a throwing task does not stop the ones after it, and is reported as failed', async () => {
    const order: string[] = [];
    const { io, writes } = makeIo();
    const boom: DispatchTask = { name: 'boom', run: async () => { throw new Error('users/uid123/watchlist/x not found'); } };
    const res = await runTasks([ok('a', order), boom, ok('c', order)], io, 1e9);
    expect(order).toEqual(['a', 'c']);
    expect(res.failed).toEqual(['boom']);
    expect(res.ran).toEqual(['a', 'c']);
    const boomWrites = writes.filter((w) => w.task === 'boom');
    // Class name only: a message can carry a document path with a user id in it.
    const stored = boomWrites.map((w) => w.patch.lastError).filter((e) => e !== undefined);
    expect(stored).toEqual(['Error']);
    expect(boomWrites.some((w) => w.patch.lastOkAt !== undefined)).toBe(false);
  });

  it('records start and success per task', async () => {
    const { io, writes } = makeIo();
    await runTasks([ok('a', [])], io, 1e9);
    expect(writes.map((w) => Object.keys(w.patch)[0])).toEqual(['lastStartedAt', 'lastOkAt']);
  });

  it('does not run a task that is not due and leaves its status alone', async () => {
    const order: string[] = [];
    const { io, writes } = makeIo();
    const res = await runTasks([{ ...ok('a', order), isDue: () => false }], io, 1e9);
    expect(order).toEqual([]);
    expect(res.notDue).toEqual(['a']);
    expect(writes).toEqual([]);
  });

  it('skips the rest once the time budget is spent, without marking them done', async () => {
    const order: string[] = [];
    const { io, writes } = makeIo({ stepMs: 1000 });
    const res = await runTasks([ok('a', order), ok('b', order), ok('c', order)], io, 3000);
    expect(res.skipped.length).toBeGreaterThan(0);
    for (const name of res.skipped) {
      expect(writes.some((w) => w.task === name)).toBe(false);
      expect(order).not.toContain(name);
    }
  });

  it('treats a failed status read as "never run" instead of aborting', async () => {
    const order: string[] = [];
    const { io } = makeIo({ readFails: true });
    const res = await runTasks([{ ...ok('a', order), isDue: everyHours(96) }], io, 1e9);
    expect(res.ran).toEqual(['a']);
  });

  it('a failing status write does not fail the task', async () => {
    const order: string[] = [];
    const { io } = makeIo({ writeFails: true });
    const res = await runTasks([ok('a', order)], io, 1e9);
    expect(res.ran).toEqual(['a']);
    expect(res.failed).toEqual([]);
  });
});

describe('due rules', () => {
  const base = { dayId: '2026-12-21' };
  it('everyHours: due when never run', () => {
    expect(everyHours(96)({ ...base, nowMs: 1e12, lastOkAt: undefined })).toBe(true);
  });
  it('everyHours: not due the day after, due four days later despite start-time drift', () => {
    const last = Date.parse('2026-12-17T09:00:03Z');
    expect(everyHours(96)({ ...base, nowMs: last + DAY, lastOkAt: last })).toBe(false);
    expect(everyHours(96)({ ...base, nowMs: last + 4 * DAY - 5000, lastOkAt: last })).toBe(true);
    expect(everyHours(96)({ ...base, nowMs: last + 3 * DAY, lastOkAt: last })).toBe(false);
  });
  it('everyHours: a weekly task is not due after six days', () => {
    const last = Date.parse('2026-12-14T09:00:00Z');
    expect(everyHours(168)({ ...base, nowMs: last + 6 * DAY, lastOkAt: last })).toBe(false);
    expect(everyHours(168)({ ...base, nowMs: last + 7 * DAY, lastOkAt: last })).toBe(true);
  });
  it('onWeekday: Monday only', () => {
    expect(weekdayOfDayId('2026-12-21')).toBe(1);
    expect(onWeekday(1)({ nowMs: 0, dayId: '2026-12-21', lastOkAt: undefined })).toBe(true);
    expect(onWeekday(1)({ nowMs: 0, dayId: '2026-12-22', lastOkAt: undefined })).toBe(false);
  });
  it('onDayOfMonth: the first only', () => {
    expect(onDayOfMonth(1)({ nowMs: 0, dayId: '2027-01-01', lastOkAt: undefined })).toBe(true);
    expect(onDayOfMonth(1)({ nowMs: 0, dayId: '2027-01-02', lastOkAt: undefined })).toBe(false);
    expect(onDayOfMonth(1)({ nowMs: 0, dayId: '2026-12-11', lastOkAt: undefined })).toBe(false);
  });
});
