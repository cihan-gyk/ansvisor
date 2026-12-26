import { describe, expect, it } from 'vitest';
import {
  ctrPct,
  googlePagesWindow,
  googleSearchWindow,
  impressionsRise,
} from './traffic-google-pages';

/** Is AI taking Google clicks? (AT-008, spec §3.6): the days compared and the figures. */

const NOW = Date.parse('2026-10-19T09:30:00.000Z');

describe('googlePagesWindow', () => {
  it('keeps a rolling range as whole days ending on its last', () => {
    expect(googlePagesWindow('2026-10-12T09:30:00.000Z', '2026-10-19T09:30:00.000Z')).toEqual({
      since: '2026-10-13',
      until: '2026-10-19',
    });
    expect(googlePagesWindow('2026-10-18T09:30:00.000Z', undefined, NOW)).toEqual({
      since: '2026-10-19',
      until: '2026-10-19',
    });
    expect(googlePagesWindow('2026-09-19T09:30:00.000Z', undefined, NOW).since).toBe('2026-09-20');
  });

  it('reads a custom range as its days', () => {
    expect(googlePagesWindow('2026-08-01', '2026-08-31T23:59:59.999Z')).toEqual({
      since: '2026-08-01',
      until: '2026-08-31',
    });
  });

  it('has no first day for all time', () => {
    expect(googlePagesWindow(undefined, undefined, NOW)).toEqual({
      since: null,
      until: '2026-10-19',
    });
  });
});

describe('googleSearchWindow', () => {
  const LAST_28 = { dateFrom: '2026-09-22', dateTo: '2026-10-19T23:59:59.999Z' };

  it('reads the last 28 days for 24h, 7d and a short custom range', () => {
    for (const range of [
      { dateFrom: '2026-10-18T09:30:00.000Z' },
      { dateFrom: '2026-10-12T09:30:00.000Z' },
      // A custom range from the summer: the last 28 days, not 28 ending there.
      { dateFrom: '2026-08-01', dateTo: '2026-08-10T23:59:59.999Z' },
      { dateFrom: '2026-08-01', dateTo: '2026-08-27' },
    ]) {
      expect(googleSearchWindow(range, NOW)).toEqual({ window: LAST_28, widened: true });
    }
    expect(googlePagesWindow(LAST_28.dateFrom, LAST_28.dateTo)).toEqual({
      since: '2026-09-22',
      until: '2026-10-19',
    });
  });

  it('keeps 28 days and longer, and all time, as they are', () => {
    for (const range of [
      { dateFrom: '2026-08-01', dateTo: '2026-08-28T23:59:59.999Z' },
      { dateFrom: '2026-09-19T09:30:00.000Z' },
      { dateTo: '2026-08-10T23:59:59.999Z' },
      {},
    ]) {
      expect(googleSearchWindow(range, NOW)).toEqual({ window: range, widened: false });
    }
  });
});

describe('impressionsRise and ctrPct', () => {
  it('reads the rise in impressions and the CTR as the table shows them', () => {
    expect(impressionsRise({ impressions: 1420, prevImpressions: 1000 })).toBe(42);
    expect(ctrPct(31, 1000)).toBe(3.1);
    expect(ctrPct(14, 1000)).toBe(1.4);
    expect(ctrPct(3, 0)).toBeNull();
  });
});
