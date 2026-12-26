/**
 * The rules behind "Is AI taking Google clicks?" (AT-008, spec §3.6), kept
 * apart from the section so they're tested on their own.
 */

import { expandDateToEndOfDay } from '@/lib/dates';

/** Impressions a page needs in the period before to be compared. */
export const GOOGLE_PAGES_MIN_IMPRESSIONS = 100;

/**
 * The most clicked Google queries the server checks for untracked ones
 * (AT-009): server/src/lib/untracked-queries.js's UNTRACKED_QUERY_SCAN.
 */
export const UNTRACKED_QUERY_SCAN = 5000;

const DAY_MS = 86_400_000;

/**
 * The days the section compares, before Google's delay moves them: the
 * range's length in whole days, ending on its last day. The database ends
 * them on the latest day Google has reported instead (about two days late,
 * §3.01). All time has no first day, so nothing to compare.
 */
export function googlePagesWindow(
  from: string | undefined,
  to: string | undefined,
  now = Date.now(),
): { since: string | null; until: string } {
  const end = to ? Date.parse(to) : now;
  const until = new Date(end).toISOString().slice(0, 10);
  if (!from) return { since: null, until };
  const days = Math.max(1, Math.round((end - Date.parse(from)) / DAY_MS));
  const since = new Date(Date.parse(`${until}T00:00:00Z`) - (days - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return { since, until };
}

/** The Google Search tab never reads fewer days than this: Google reports about two days late. */
export const GOOGLE_MIN_DAYS = 28;

/**
 * The window the Google Search tab reads for the page's range, and everything
 * that states its numbers: the exports and Key figures' untracked count. A
 * range shorter than 28 days (24h, 7d, a short custom one) reads the last 28
 * days instead, ending on Google's latest reported day; `widened` says so.
 * Whole days, so two sections asking a moment apart ask for the same window.
 */
export function googleSearchWindow(
  window: { dateFrom?: string; dateTo?: string } | undefined,
  now = Date.now(),
): { window: { dateFrom?: string; dateTo?: string }; widened: boolean } {
  const page = window ?? {};
  const from = page.dateFrom ? Date.parse(page.dateFrom) : NaN;
  if (Number.isNaN(from)) return { window: page, widened: false };
  const end = page.dateTo ? Date.parse(expandDateToEndOfDay(page.dateTo) ?? '') : now;
  if (Math.round((end - from) / DAY_MS) >= GOOGLE_MIN_DAYS) {
    return { window: page, widened: false };
  }
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  return {
    window: {
      dateFrom: day(now - (GOOGLE_MIN_DAYS - 1) * DAY_MS),
      dateTo: `${day(now)}T23:59:59.999Z`,
    },
    widened: true,
  };
}

/** The % rise in impressions: 42 for 1,000 → 1,420. */
export function impressionsRise(row: { impressions: number; prevImpressions: number }): number {
  return Math.round((row.impressions / row.prevImpressions - 1) * 100);
}

/** CTR as a percent with one decimal; null without impressions. */
export function ctrPct(clicks: number, impressions: number): number | null {
  return impressions > 0 ? Math.round((clicks / impressions) * 1000) / 10 : null;
}
