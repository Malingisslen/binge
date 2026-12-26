import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Source scan on purpose: importing index.ts would pull in every task's Firebase code.
const src = readFileSync(join(__dirname, 'index.ts'), 'utf8');
const dailyBlock = src.slice(src.indexOf('const DAILY_TASKS'), src.indexOf('const PERIODIC_TASKS'));
const dailyNames = [...dailyBlock.matchAll(/name: '(\w+)'/g)].map((m) => m[1]);

describe('DAILY_TASKS order', () => {
  it('starts with the morning digest, so its push still lands at 08:00', () => {
    expect(dailyNames[0]).toBe('episodeMorningDigest');
  });
  it('runs retentionCleanup second: it carries the GDPR sweeps and the alarm that cannot report a run that never started', () => {
    expect(dailyNames[1]).toBe('retentionCleanup');
  });
  it('runs streamingOffersRefresh before the notifiers that read its data', () => {
    expect(dailyNames.indexOf('streamingOffersRefresh')).toBeLessThan(dailyNames.indexOf('priceDropNotify'));
    expect(dailyNames.indexOf('streamingOffersRefresh')).toBeLessThan(dailyNames.indexOf('availableNotify'));
  });
});

describe('PERIODIC_TASKS wiring', () => {
  const periodicBlock = src.slice(src.indexOf('const PERIODIC_TASKS'), src.indexOf('function firestoreIo'));
  const leavingStart = periodicBlock.indexOf("name: 'leavingRollup'");
  const leavingEntry = periodicBlock.slice(leavingStart, periodicBlock.indexOf('\n  },', leavingStart));

  it('finds the leavingRollup entry', () => {
    expect(leavingStart).toBeGreaterThan(-1);
    expect(leavingEntry.length).toBeGreaterThan(0);
  });
  it('tells the admin when leavingRollup stays incomplete', () => {
    expect(leavingEntry).toContain('alertAfterIncomplete: { runs: INCOMPLETE_ALERT_RUNS, notify: notifyAdminLeavingIncomplete }');
  });
  it('paces leavingRollup by its own cadence constant', () => {
    expect(leavingEntry).toContain('isDue: everyHours(LEAVING_CADENCE_HOURS)');
  });
});
