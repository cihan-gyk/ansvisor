import supabaseAdmin from '../../config/supabase.js';
import { foldLetters } from '../letters.js';
import { clip, stemsOf } from './text.js';

/**
 * The searches Google showed a brand's site for (Content › FAQs, #3867),
 * from its Search Console rows kept already (gsc_query_stats): nothing is
 * looked up. They are the brand's, not a page's: no page is said to have been
 * found by one. How often each was shown only picks the ones read; it isn't a
 * search volume, so it is neither ranked nor shown with those.
 */

const DAYS = 28;
/** Older than this, the last day reported says nothing of what is searched now. */
const MAX_AGE_DAYS = 60;
/** Times shown in the 28 days: below it a search is an accident (gsc-suggestions.js). */
const MIN_IMPRESSIONS = 10;
const MAX_ROWS = 3000;
const MAX_QUERY_CHARS = 200;

const daysBefore = (day, n) =>
  new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);

const joined = (text) => foldLetters(text).replace(/[^\p{L}\p{N}]+/gu, '');

/** A site's own word: "brewline" of https://www.brewline.co.uk/shop. */
const siteWord = (site) =>
  String(site)
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[./]/)[0];

/**
 * @param {string} brandId
 * @param {{ names?: string[], db?: object, now?: number }} [opts] `names`:
 *   what the brand is called, its name and its sites; a search for only that
 *   is left out
 * @returns {Promise<{ query: string, words: Set<string> }[]>} the most shown
 *   first; `words` are its telling ones, without the brand's name
 */
export async function searchConsoleQueries(
  brandId,
  { names = [], db = supabaseAdmin, now = Date.now() } = {},
) {
  // Google reports two or three days late: the 28 days end on the last one it has.
  const last = await db
    .from('gsc_query_stats')
    .select('date')
    .eq('brand_id', brandId)
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) throw new Error(`gsc_query_stats read: ${last.error.message}`);
  const to = last.data?.date;
  if (!to || Date.parse(to) < now - MAX_AGE_DAYS * 86_400_000) return [];

  // One jsonb with every query summed, so no row cap cuts it (00370).
  const { data, error } = await db.rpc('prompt_demand_gsc_queries', {
    p_brand_id: brandId,
    p_from: daysBefore(to, DAYS - 1),
    p_to: to,
    p_limit: MAX_ROWS,
  });
  if (error) throw new Error(`gsc queries read: ${error.message}`);

  const called = names.filter(Boolean).map((n) => (/[./]/.test(n) ? siteWord(n) : n));
  const brandWords = new Set(called.flatMap((n) => [...stemsOf(n)]));
  const brandJoined = new Set(called.map(joined));
  return (Array.isArray(data) ? data : [])
    .filter((row) => row.query && Number(row.impressions) >= MIN_IMPRESSIONS)
    .map((row) => ({
      query: clip(row.query, MAX_QUERY_CHARS),
      words: new Set([...stemsOf(row.query)].filter((stem) => !brandWords.has(stem))),
    }))
    .filter((row) => row.words.size > 0 && !brandJoined.has(joined(row.query)));
}
