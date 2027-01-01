import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useReportedSave, SAVE_FAILED } from './useReportedSave';

const show = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ show }) }));
vi.mock('@/lib/sentry', () => ({ captureError: vi.fn() }));

const report = () => renderHook(() => useReportedSave()).result.current;

describe('useReportedSave', () => {
  beforeEach(() => show.mockClear());

  it('says so when the write rejects', async () => {
    await expect(report()(Promise.reject(new Error('permission-denied')))).resolves.toBe(false);
    expect(show).toHaveBeenCalledWith(SAVE_FAILED);
  });

  it('says so when the library answers refused', async () => {
    await expect(report()(Promise.resolve('refused'))).resolves.toBe(false);
    expect(show).toHaveBeenCalledWith(SAVE_FAILED);
  });

  it('is silent when the write lands', async () => {
    await expect(report()(Promise.resolve('written'))).resolves.toBe(true);
    await expect(report()(Promise.resolve(undefined))).resolves.toBe(true);
    expect(show).not.toHaveBeenCalled();
  });

  it('is silent while a write is still waiting for the network', async () => {
    void report()(new Promise(() => {}));
    await new Promise(r => setTimeout(r, 0));
    expect(show).not.toHaveBeenCalled();
  });
});
