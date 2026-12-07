import { describe, it, expect } from 'vitest';
import { backoffSeconds, MAX_TRIES, isRetryable, partPlan, summarize, summaryText, uploadSettings, sameFile } from '../public/upload-queue.js';

describe('upload retries', () => {
  it('waits longer each time, up to a limit', () => {
    expect([2, 3, 4, 5, 6, 7].map(backoffSeconds)).toEqual([2, 5, 10, 20, 40, 40]);
    expect(MAX_TRIES).toBe(6);
  });

  it('retries dropped connections and server hiccups, not real refusals', () => {
    expect(isRetryable({ network: true })).toBe(true);
    expect(isRetryable({ status: 503 })).toBe(true);
    expect(isRetryable({ status: 429 })).toBe(true);
    expect(isRetryable({ status: 400 })).toBe(false);
    expect(isRetryable({ status: 413 })).toBe(false);
    expect(isRetryable({ network: true, fatal: true })).toBe(false);
  });
});

describe('big files', () => {
  it('splits into equal pieces with a shorter last one', () => {
    expect(partPlan(25, 10)).toEqual([{ n: 1, start: 0, end: 10 }, { n: 2, start: 10, end: 20 }, { n: 3, start: 20, end: 25 }]);
    expect(partPlan(20, 10)).toHaveLength(2);
  });

  it('uses one file at a time and small pieces on phones', () => {
    const phone = uploadSettings(true), desktop = uploadSettings(false);
    expect(phone.concurrency).toBe(1);
    expect(phone.partSize).toBeGreaterThanOrEqual(5 * 1024 * 1024); // storage's minimum piece size
    expect(phone.partSize).toBeLessThan(desktop.partSize);
  });
});

describe('progress', () => {
  it('adds up finished, in-progress and waiting files', () => {
    const items = [
      { state: 'done', size: 100 }, { state: 'dup', size: 100 }, { state: 'working', size: 200, sent: 100 },
      { state: 'queued', size: 100 }, { state: 'failed', size: 100, sent: 50 }, { state: 'ready', size: 999 },
    ];
    const c = summarize(items);
    expect(c.percent).toBe(Math.floor((350 / 600) * 100));
    expect(c.inRun).toBe(5);
    expect(summaryText(c)).toBe('1 added · 1 already on the site · 2 to go · 1 didn’t upload · 1 not started');
  });

  it('recognises the same file picked again after a refresh', () => {
    const rec = { name: 'a.mov', size: 5, lastModified: 9 };
    expect(sameFile(rec, { name: 'a.mov', size: 5, lastModified: 9 })).toBe(true);
    expect(sameFile(rec, { name: 'a.mov', size: 6, lastModified: 9 })).toBe(false);
  });
});
