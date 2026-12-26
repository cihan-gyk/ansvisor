/**
 * Google queries you don't track yet (AT-009, spec §3.6): the brand's
 * Search Console queries with clicks in a window, most clicks first, that no
 * active tracked prompt covers — by the rule Prompt Suggestions uses for
 * Google queries (gsc-suggestions.js), so the two pages agree. Read on
 * request, nothing stored; tracking one adds it as a prompt. Searches that are
 * only the brand's own name are left out: there is no question in them to track.
 */

import supabaseAdmin from '../config/supabase.js';
import { ownNameSearchMatcher } from './brand-aliases.js';
import { readBrandAliases } from './brand-aliases-read.js';
import { isCoveredByTokenSets, promptTokenSets } from './gsc-suggestions.js';
import { readAllRpcRows } from './rpc-pages.js';

/** The most clicked queries checked; past it the count reads "N+". */
export const UNTRACKED_QUERY_SCAN = 5000;

/** The brand's active prompts' texts, every one. */
async function activePromptTexts(brandId) {
  const { data, error } = await readAllRpcRows('prompts', (from, to) =>
    supabaseAdmin
      .from('prompts')
      .select('id, text, prompt_sets!inner(brand_id)')
      .eq('prompt_sets.brand_id', brandId)
      .eq('is_active', true)
      .order('id')
      .range(from, to),
  );
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => p.text).filter(Boolean);
}

/** Whether a search is only the brand's own name (ownNameSearchMatcher). */
async function ownNameSearch(brandId) {
  const [{ data, error }, aliases] = await Promise.all([
    supabaseAdmin
      .from('brands')
      .select('name, brand_domains(domain)')
      .eq('id', brandId)
      .maybeSingle(),
    readBrandAliases(brandId),
  ]);
  if (error) throw new Error(error.message);
  return ownNameSearchMatcher({
    brandName: data?.name,
    aliases,
    domains: (data?.brand_domains ?? []).map((d) => d.domain),
  });
}

/**
 * `since` null reads all time; `latest` ends the window on the latest day
 * Google has reported, keeping its length. Returns the first `limit`
 * untracked queries and how many there are (`capped`: more than the scan).
 */
export async function untrackedGoogleQueries(brandId, { since, until, latest = true, limit = 10 }) {
  const [{ data, error }, texts, isOwnName] = await Promise.all([
    supabaseAdmin.rpc('ai_traffic_google_queries', {
      p_brand_id: brandId,
      p_since: since,
      p_until: until,
      p_latest: latest,
      p_limit: UNTRACKED_QUERY_SCAN,
    }),
    activePromptTexts(brandId),
    ownNameSearch(brandId),
  ]);
  if (error) throw new Error(error.message);
  const raw = data ?? {};
  const tokenSets = promptTokenSets(texts);
  const untracked = (Array.isArray(raw.rows) ? raw.rows : [])
    .filter((r) => r.query && !isOwnName(r.query) && !isCoveredByTokenSets(r.query, tokenSets))
    .map((r) => ({
      query: r.query,
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
    }));
  return {
    lastDay: raw.last_day ?? null,
    since: raw.since ?? null,
    until: raw.until ?? null,
    count: untracked.length,
    capped: raw.capped === true,
    rows: untracked.slice(0, Math.max(0, limit)),
  };
}
