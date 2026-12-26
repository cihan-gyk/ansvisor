import supabaseAdmin from '../../config/supabase.js';
import { brandSite, categorySlug } from '../catalog/category-pages.js';
import { selectInChunks } from '../chunked-in.js';
import { normStoredDomain, onBrandDomain } from '../audit/host.js';
import { checkPageUrl } from '../safe-fetch.js';
import { sitemapNote, sitemapPages } from '../site-pages.js';
import { foldLetters } from '../letters.js';
import { logger } from '../logger.js';
import { clip } from './text.js';

/**
 * The pages Content › FAQs offers (#3867): the brand's category and service
 * pages from the page inventory (site_pages and the rest of its sitemap),
 * and its catalog's products, or the inventory's product pages for a brand
 * without a catalog. The ones a person added come first, then those known to
 * have no FAQ, then those with one in the works (RANK), and the pages of a
 * rank by what is measured for them (pageSignals). A page's kind is read from
 * its address; a person says it for one they add.
 */

export const PAGE_TYPES = ['product', 'category', 'service'];
/** Rows a page of the list may have: the web's PAGE_SIZE_OPTIONS (lib/page-size.ts). */
export const PAGE_SIZES = [50, 100, 250, 500, 1000];
/** Pages read live in one request to count their questions. */
export const CHECK_SIZE = 25;
/** The longest address kept. */
export const MAX_ADDRESS = 2048;
/** Addresses one pasted list adds, at most. */
export const ADD_SIZE = 200;
/** A page's count is read again after this long: its FAQ may have been added since. */
const RECHECK_MS = 30 * 86_400_000;
/** How long a brand's inventory is kept in memory: the list is paged through. */
const INVENTORY_MS = 60_000;
const INVENTORY_BRANDS = 50;
/** And its pages' figures: they change once a night, and stay put while a list is paged. */
const SIGNALS_MS = 10 * 60_000;
/** Measured pages read, the most cited, visited and seen. */
const MAX_SIGNALS = 3000;
/** Pages asked for or counted, read at most, and how many a read gives (PostgREST's cap). */
const MAX_TRACKED = 10_000;
const BATCH = 1000;
/** Addresses in one filter: they are long, and a request's own address isn't. */
const ADDRESS_CHUNK = 20;

const PRODUCT =
  /\/(products?|product-page|p|dp|items?|urun(ler)?|produkte?|produits?|productos?|prodott[oi]|features?|ozellik(ler)?|funktionen)\/[^/]+/;
const SERVICE =
  /\/(services?|hizmet(ler|lerimiz)?|leistungen|prestations?|servicios?|servizi|servicos|diensten|solutions?|cozum(ler)?|losungen|soluciones|use-cases?|treatments?|courses?|egitim(ler)?|kurslar)\/[^/]+/;
/** Writing, help and the like: not a page a buyer decides on. */
const NOT_A_PAGE =
  /\/(blogs?|news|articles?|posts?|haber(ler)?|help|docs|support|author|tag|etiket)(\/|$)/;

/**
 * One address however it is written: host without www, path without its last
 * slash. The query goes (utm_source, variant), but where it is what names the
 * page (/index.php?product_id=5).
 */
export function urlKey(url) {
  const { hostname, pathname, search } = new URL(url);
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const query = pathname === '/' || /\.(php|aspx?|jsp)$/i.test(pathname) ? search : '';
  return `${host}${pathname.replace(/\/+$/, '')}${query}`.slice(0, 2048);
}

/** What kind of page an address is, or null when it doesn't say. */
export function pageTypeOf(url) {
  let path;
  try {
    path = foldLetters(decodeURI(new URL(url).pathname));
  } catch {
    return null;
  }
  if (NOT_A_PAGE.test(path)) return null;
  if (PRODUCT.test(path)) return 'product';
  if (categorySlug(url)) return 'category';
  if (SERVICE.test(path)) return 'service';
  return null;
}

/** A page's name from its address, when nothing read it: "filter-coffee" → "Filter coffee". */
export function nameFromUrl(url) {
  const { hostname, pathname } = new URL(url);
  const last = pathname.split('/').filter(Boolean).pop() ?? '';
  let words = last;
  try {
    words = decodeURIComponent(last);
  } catch {
    // A broken escape is shown as it is.
  }
  words = words
    .replace(/\.(html?|php|aspx?)$/i, '')
    .replace(/[-_+]+/g, ' ')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : hostname;
}

/** A read title without the site's name after it: "Filter coffee | Brewline" → "Filter coffee". */
export const shortTitle = (title) =>
  clip(
    String(title ?? '')
      .split(/\s+[|–—]\s+/)[0]
      .trim(),
    300,
  );

const inventories = new Map();

/**
 * The brand's inventory pages whose address says what they are, and its
 * sitemap's size when it holds more than is kept ({ kept, listed }, listed
 * null when that isn't known), else null.
 */
async function inventory(brandId, db) {
  const known = inventories.get(brandId);
  if (known && known.until > Date.now()) return known;
  const [read, rest, note] = await Promise.all([
    db.from('site_pages').select('url, title, h1, fetch_status').eq('brand_id', brandId),
    sitemapPages(brandId, { db }),
    sitemapNote(brandId, { db }),
  ]);
  if (read.error) throw new Error(`site pages read: ${read.error.message}`);
  const pages = [];
  for (const page of [...(read.data ?? []).filter((p) => !(p.fetch_status >= 400)), ...rest]) {
    const type = pageTypeOf(page.url);
    if (!type) continue;
    pages.push({
      url: page.url,
      key: urlKey(page.url),
      type,
      name: shortTitle(page.h1 || page.title) || nameFromUrl(page.url),
    });
  }
  const order = { category: 0, service: 1, product: 2 };
  pages.sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name));
  if (inventories.size >= INVENTORY_BRANDS) inventories.delete(inventories.keys().next().value);
  const made = { pages, sitemap: note, until: Date.now() + INVENTORY_MS };
  inventories.set(brandId, made);
  return made;
}

const signals = new Map();
const signalKey = (url) => urlKey(url).toLowerCase();

/**
 * What is measured for the brand's pages (faq_page_signals, 00735): `pages`,
 * by address, each { citations, visits, views }; `products`, the catalog's
 * whose page is one of them. AI citations and visits are of the last 30 days,
 * Google's views of the last 28 it reported. A failed read orders nothing.
 */
async function pageSignals(brandId, db) {
  const known = signals.get(brandId);
  if (known && known.until > Date.now()) return known;
  const made = { pages: new Map(), products: [], until: Date.now() + SIGNALS_MS };
  const { data, error } = await db.rpc('faq_page_signals', {
    p_brand_id: brandId,
    p_limit: MAX_SIGNALS,
  });
  if (error) {
    logger.warn({ err: { message: error.message }, brandId }, '[faqs] page figures not read');
    signals.set(brandId, { ...made, until: Date.now() + INVENTORY_MS });
    return made;
  }
  for (const { url, product, citations, visits, views } of data ?? []) {
    try {
      made.pages.set(signalKey(url), { citations, visits, views });
      if (product) made.products.push({ ...product, key: urlKey(product.url) });
    } catch {
      // Not an address: no page of the list has it.
    }
  }
  if (signals.size >= INVENTORY_BRANDS) signals.delete(signals.keys().next().value);
  signals.set(brandId, made);
  return made;
}

/** The one figure a row shows, the first that is measured, or null. */
const reasonOf = (signal) => {
  for (const kind of ['citations', 'visits', 'views']) {
    if (signal?.[kind] > 0) return { kind, count: signal[kind] };
  }
  return null;
};

/** Cited pages first, then visited, then seen on Google: figures of different kinds aren't added up. */
const bySignal = (a, b) =>
  (b?.citations ?? 0) - (a?.citations ?? 0) ||
  (b?.visits ?? 0) - (a?.visits ?? 0) ||
  (b?.views ?? 0) - (a?.views ?? 0);

/** Forgets what is in memory (tests). */
export const forgetInventories = () => {
  inventories.clear();
  signals.clear();
};

const matches = (page, words) =>
  !words || foldLetters(`${page.name} ${page.url}`).includes(foldLetters(words));

/** The brand's own FAQ page rows, the newest first, each with its product when it has one. */
async function trackedPages(brandId, db) {
  const rows = [];
  for (let from = 0; from < MAX_TRACKED; from += BATCH) {
    const { data, error } = await db
      .from('faq_pages')
      .select(
        'id, url, url_key, name, page_type, product_id, added, existing_count, checked_at, created_at, catalog_products!faq_pages_product_id_fkey(url, removed_at)',
      )
      .eq('brand_id', brandId)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + BATCH - 1);
    if (error) throw new Error(`faq_pages read: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < BATCH) break;
  }
  return rows;
}

/** The brand's site as people know it: its main domain, or null when none is stored. */
async function siteName(brandId, db) {
  const { data, error } = await db
    .from('brand_domains')
    .select('domain, is_primary')
    .eq('brand_id', brandId);
  if (error) throw new Error(`brand_domains read: ${error.message}`);
  const main = (data ?? []).find((d) => d.is_primary) ?? data?.[0];
  return main ? normStoredDomain(main.domain) : null;
}

/** Whether the brand's catalog has products with a page: the list's products are then those. */
async function sellsProducts(brandId, db) {
  const { count, error } = await db
    .from('catalog_products')
    .select('id', { count: 'exact', head: true })
    .eq('brand_id', brandId)
    .is('removed_at', null)
    .not('url', 'is', null);
  if (error) throw new Error(`catalog_products count: ${error.message}`);
  return (count ?? 0) > 0;
}

/**
 * Where a page stands in the list. A page's first count only ever moves it
 * forward, from 'rest' to 'noFaq', and only pages on screen are counted: the
 * first n rows are the same ones before and after, in another order, so the
 * next page skips none and repeats none. The figures that order a rank stay
 * as they are meanwhile (SIGNALS_MS).
 */
const RANK = { added: 0, noFaq: 1, asked: 2, rest: 3 };

/**
 * A page of the list. `rows` are { id, url, name, type, productId, existing,
 * recheck, reason }; id is null for one never asked for, and `reason` is the
 * figure that put it where it is ({ kind, count }), null when none is measured. `total` counts what fits the
 * filters; `counts` the whole list, `unread` the pages whose questions
 * weren't counted yet, which aren't in `noFaq`.
 *
 * @param {string} brandId
 * @param {{ type?: string|null, noFaq?: boolean, search?: string, offset?: number, pageSize?: number, setPages?: Set<string>, livePages?: Set<string>, db?: object }} [opts]
 *   `setPages`: the ids of the pages with a set; `livePages`: those whose set
 *   is published, so their page has a FAQ whatever was counted before
 */
export async function listPages(
  brandId,
  {
    type = null,
    noFaq = false,
    search = '',
    offset = 0,
    pageSize = PAGE_SIZES[0],
    setPages = new Set(),
    livePages = new Set(),
    db = supabaseAdmin,
  } = {},
) {
  const [tracked, { pages, sitemap }, site, hasCatalog, measured] = await Promise.all([
    trackedPages(brandId, db),
    inventory(brandId, db),
    siteName(brandId, db),
    sellsProducts(brandId, db),
    pageSignals(brandId, db),
  ]);
  const words = clip(search, 200);
  const known = new Map(tracked.map((p) => [p.url_key, p]));
  const stale = (row) =>
    row.checked_at != null && Date.parse(row.checked_at) < Date.now() - RECHECK_MS;
  const own = (p) => ({
    id: p.id,
    url: p.url,
    name: p.name,
    type: p.page_type,
    productId: p.product_id,
    existing: p.existing_count,
    recheck: stale(p),
  });
  const unasked = (page, row) => ({
    id: row?.id ?? null,
    ...page,
    existing: row?.existing_count ?? null,
    recheck: row ? stale(row) : false,
  });
  const productPage = ({ id, title, url }) => ({
    url,
    name: clip(title, 300),
    type: 'product',
    productId: id,
  });
  const isLive = (p) => p.id !== null && livePages.has(p.id);
  const without = (p) => p.existing === 0 && !isLive(p);

  // In memory: the pages a person has to do with, and the inventory's.
  const head = [];
  const keys = new Set();
  const take = (key, page, rank) => {
    if (keys.has(key)) return;
    keys.add(key);
    head.push({
      page,
      rank: rank ?? (without(page) ? RANK.noFaq : RANK.rest),
      signal: measured.pages.get(key.toLowerCase()),
    });
  };
  for (const p of tracked) {
    if (setPages.has(p.id)) take(p.url_key, own(p), RANK.asked);
    else if (p.added) take(p.url_key, own(p), RANK.added);
  }
  for (const { key, ...page } of pages) {
    if (hasCatalog && page.type === 'product') continue;
    take(key, unasked({ ...page, productId: null }, known.get(key)));
  }
  // The catalog's products that have a row: faq_catalog_pages gives the others.
  const sold = tracked.filter(
    (p) => p.catalog_products && !p.catalog_products.removed_at && p.catalog_products.url,
  );
  for (const p of sold.sort((a, b) => a.name.localeCompare(b.name))) take(p.url_key, own(p));
  // And those without a row whose page is measured, so that they are ordered too.
  const asked = new Set(tracked.map((p) => p.product_id));
  const placed = hasCatalog ? measured.products.filter((p) => !asked.has(p.id)) : [];
  for (const { key, ...product } of placed)
    take(key, unasked(productPage(product), known.get(key)));
  const ordered = new Set([RANK.noFaq, RANK.rest]);
  head.sort((a, b) => a.rank - b.rank || (ordered.has(a.rank) ? bySignal(a.signal, b.signal) : 0));

  const listed = head.map((h) => ({ ...h.page, reason: reasonOf(h.signal) }));
  const fits = (p) => (!type || p.type === type) && (!noFaq || without(p)) && matches(p, words);
  const found = listed.filter(fits);
  const rows = found.slice(offset, offset + pageSize);
  let total = found.length;

  let untracked = 0;
  if (hasCatalog) {
    // A product without a row was never counted: it isn't known to have no FAQ.
    const wanted = !noFaq && (!type || type === 'product');
    const { data, error } = await db.rpc('faq_catalog_pages', {
      p_brand_id: brandId,
      p_search: words,
      p_offset: Math.max(0, offset - found.length),
      p_limit: wanted ? pageSize - rows.length : 0,
      p_except: placed.map((p) => p.id),
    });
    if (error) throw new Error(`faq_catalog_pages: ${error.message}`);
    untracked = data.all;
    if (wanted) total += data.total;
    for (const product of data.rows) {
      let key;
      try {
        key = urlKey(product.url);
      } catch {
        continue;
      }
      // Another product's row is about this page, and listed.
      if (keys.has(key)) continue;
      rows.push({ ...unasked(productPage(product), known.get(key)), reason: null });
    }
  }

  const count = (test) => listed.filter(test).length;
  return {
    rows,
    total,
    pageSize,
    site,
    hasCatalog,
    sitemap,
    counts: {
      all: listed.length + untracked,
      noFaq: count(without),
      unread: count((p) => p.existing === null && !isLive(p)) + untracked,
      product: count((p) => p.type === 'product') + untracked,
      category: count((p) => p.type === 'category'),
      service: count((p) => p.type === 'service'),
    },
  };
}

/** What a person can act on, with an HTTP status. */
export class FaqsError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'FaqsError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** An address as it is kept, on the brand's own site, or FaqsError. */
export function ownPageUrl(value, site) {
  let url;
  try {
    const text = String(value ?? '').trim();
    url = checkPageUrl(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new FaqsError(400, 'invalid_url', 'That isn’t a page’s address.');
  }
  if (!onBrandDomain(url.toString(), site)) {
    throw new FaqsError(400, 'other_site', 'The page isn’t on this brand’s site.');
  }
  return url.toString();
}

/**
 * The brand's page rows for these addresses, made when missing. Each address
 * is checked against the brand's own site; a catalog product's page is
 * linked to it (the id is read here, never taken from the request).
 *
 * @param {string} brandId
 * @param {Array<{ url: string, type?: string|null, name?: string|null }>} pages
 */
export async function ensurePages(brandId, pages, opts = {}) {
  return (await keepPages(brandId, pages, opts)).rows;
}

/** ensurePages' rows, and `before`: what was known of each, by its row's url_key. */
async function keepPages(
  brandId,
  pages,
  { userId = null, added = false, db = supabaseAdmin } = {},
) {
  const site = await brandSite(db, brandId);
  const byKey = new Map();
  for (const page of pages) {
    const url = ownPageUrl(page.url, site);
    byKey.set(urlKey(url), { ...page, url });
  }
  const keys = [...byKey.keys()];
  const [rows, products, known] = await Promise.all([
    selectInChunks(
      keys,
      (chunk) => db.from('faq_pages').select('*').eq('brand_id', brandId).in('url_key', chunk),
      ADDRESS_CHUNK,
    ),
    selectInChunks(
      [...byKey.values()].flatMap((p) => [p.url, p.url.replace(/\/$/, '')]),
      (chunk) =>
        db
          .from('catalog_products')
          .select('id, title, url')
          .eq('brand_id', brandId)
          .is('removed_at', null)
          .in('url', chunk),
      ADDRESS_CHUNK,
    ),
    inventory(brandId, db),
  ]);
  if (rows.error) throw new Error(`faq_pages read: ${rows.error.message}`);
  if (products.error) throw new Error(`catalog_products read: ${products.error.message}`);
  const have = new Map((rows.data ?? []).map((r) => [r.url_key, r]));
  const product = new Map((products.data ?? []).map((p) => [urlKey(p.url), p]));
  const listed = new Map(known.pages.map((p) => [p.key, p]));
  const before = new Map(
    keys.map((key) => [
      key,
      {
        added: have.get(key)?.added ?? false,
        sold: product.has(key),
        type: listed.get(key)?.type ?? null,
      },
    ]),
  );

  const missing = keys
    .filter((key) => !have.has(key))
    .map((key) => {
      const page = byKey.get(key);
      const mine = product.get(key);
      return {
        brand_id: brandId,
        url: page.url,
        url_key: key,
        name: clip(mine?.title || listed.get(key)?.name || nameFromUrl(page.url), 300),
        page_type: mine
          ? 'product'
          : PAGE_TYPES.includes(page.type)
            ? page.type
            : (pageTypeOf(page.url) ?? 'service'),
        product_id: mine?.id ?? null,
        added,
        created_by: userId,
      };
    });
  if (missing.length) {
    const { data, error } = await db
      .from('faq_pages')
      .upsert(missing, { onConflict: 'brand_id,url_key' })
      .select('*');
    if (error) throw new Error(`faq_pages insert: ${error.message}`);
    for (const row of data ?? []) have.set(row.url_key, row);
  }
  return { rows: keys.map((key) => have.get(key)).filter(Boolean), before };
}

/**
 * A list of addresses a person pasted, added to the pages to pick from. Each
 * is checked on its own, so one that can't be used doesn't stop the others.
 *
 * @param {string} brandId
 * @param {string[]} urls ADD_SIZE at most (the route checks it)
 * @param {{ type?: string|null, userId?: string|null, db?: object }} [opts]
 *   `type`: what they all are; left out, each address tells
 * @returns {Promise<{ added: number, repeated: number, refused: { url: string, code: string }[], rows: object[] }>}
 *   `repeated`: named twice, or in the list already (`rows` has these too)
 */
export async function addAddresses(
  brandId,
  urls,
  { type = null, userId = null, db = supabaseAdmin } = {},
) {
  const site = await brandSite(db, brandId);
  const own = new Map();
  const refused = [];
  for (const value of urls) {
    try {
      const url = ownPageUrl(value, site);
      if (url.length > MAX_ADDRESS) throw new FaqsError(400, 'invalid_url', 'Too long.');
      if (!own.has(urlKey(url))) own.set(urlKey(url), { url, type });
    } catch (err) {
      if (!(err instanceof FaqsError)) throw err;
      refused.push({ url: value, code: err.code });
    }
  }
  if (!own.size) return { added: 0, repeated: 0, refused, rows: [] };
  const [{ rows, before }, hasCatalog] = await Promise.all([
    keepPages(brandId, [...own.values()], { userId, added: true, db }),
    sellsProducts(brandId, db),
  ]);
  const inList = ({ added, sold, type: known }) =>
    added || sold || (known !== null && !(hasCatalog && known === 'product'));
  const added = rows.filter((row) => !inList(before.get(row.url_key))).length;
  return { added, repeated: urls.length - refused.length - added, refused, rows };
}
