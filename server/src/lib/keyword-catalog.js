/**
 * What a keyword group is about in a store's catalog (00734): a category, or
 * a product when the group clearly names one. Decided as the list is grouped,
 * with no model, so the person sees it beside the topic and can change or
 * clear it; the writing then gets its real prices, and a prompt tracked from
 * the group remembers it.
 *
 *   - A category fits when most of the group's keywords hold every word of
 *     its own name ("Shoes > Hiking boots" → "hiking boots", or a side of
 *     "Boots & Shoes"). The most specific one wins, then the one whose parents
 *     the keywords name too ("men's boots" → "Men > Boots"). Two that fit
 *     equally ("Men > Boots" and "Women > Boots" for "boots") match none: a
 *     wrong price is worse than no price. Neither do shelves such as "Sale" or
 *     "New", unless the keywords ask for them.
 *   - A product is named by its model ("trail runner 3") or its whole title,
 *     and only when no other product answers to the same words. It wins over
 *     a category when the keywords hold more of its words.
 *
 * A brand without a catalog gets nothing, and a catalog that can't be read
 * never stops a list from being grouped or written.
 */

import supabaseAdmin from '../config/supabase.js';
import { roundPrice } from './catalog-suggestions.js';
import { leafName } from './catalog/category-pages.js';
import { pickedCandidates } from './catalog/suggestion-picks.js';
import { keywordTokens } from './keyword-groups.js';
import { logger } from './logger.js';

/** The share of a group's keywords that must hold the words of what it matches. */
const MATCH_SHARE = 0.6;
/** The share of a product's title a model's name must cover. */
const TITLE_SHARE = 0.5;
/** Categories read at most, as the topics' links read them (topic-categories.js). */
const MAX_CATEGORIES = 5_000;
/** Products read at most; past it no product is matched, as another could have the same name. */
const MAX_PRODUCTS = 50_000;
const PAGE = 1000;
/** Ids a read names at once: they travel in its address. */
const IDS_PAGE = 100;
/** A group's words read for a product's whole title, at most. */
const MAX_TITLE_WORDS = 8;

const tokensOf = (text) => new Set(keywordTokens(text));

/** A store's shelves that say how something is sold, not what it is. */
const SHELF = tokensOf(
  [
    'sale sales outlet clearance deals deal offers offer discount discounts new arrivals arrival',
    'bestsellers bestseller sellers seller gifts gift campaign campaigns featured other others',
    'misc miscellaneous uncategorized',
    'indirim indirimli indirimler kampanya kampanyalar firsat firsatlar yeni gelenler hediye',
    'hediyelik diger genel',
    'angebote neu neuheiten sonstiges geschenke ofertas oferta nuevo nuevos novedades regalos otros',
    'soldes promotions promotion nouveautes cadeaux autres offerte novita regali altro',
    'novidades presentes outros aanbiedingen nieuw overig cadeaus promocje nowosci prezenty inne',
  ].join(' '),
);
/** Words of a catalog's root ("All products"), which say nothing of what is in it. */
const ROOT = tokensOf('all products product shop store catalog tum tumu urunler urun magaza');

/** Between the two sides of "Boots & Shoes". */
const SIDES = /\s*[&,+]\s*|\s+(?:and|ve|und|et|y|e)\s+/i;
/** A number that measures ("500ml", "2 person"), not one that names a model ("runner 3"). */
const UNIT =
  'person|people|kisi|kisilik|pack|piece|pcs|adet|parca|ml|cl|l|lt|liter|litre|mm|cm|m|inch|in|kg|g|gr|gram|oz|lb|w|watt|v|volt|mah|gb|tb|yas|year|yil|month|ay|size|numara|beden|in 1';
const MEASURED = new RegExp(`^\\d+(?:${UNIT})s?$`);
const UNIT_WORD = new RegExp(`^(?:${UNIT})s?$`);

/** A name's steps, the category's own last. */
const stepsOf = (name) =>
  String(name ?? '')
    .split(/[>›/|]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** The group's keywords as sets of words, and how often each word comes. */
function readGroup(group) {
  const sets = group.keywords.map((k) => new Set(keywordTokens(k.text)));
  const counts = new Map();
  for (const set of sets) for (const w of set) counts.set(w, (counts.get(w) ?? 0) + 1);
  const needed = Math.max(1, Math.ceil(sets.length * MATCH_SHARE));
  return {
    sets,
    /** Whether enough of the keywords hold every one of these words. */
    holds: (words) =>
      words.every((w) => (counts.get(w) ?? 0) >= needed) &&
      sets.filter((set) => words.every((w) => set.has(w))).length >= needed,
    common: [...counts].filter(([, n]) => n >= needed).map(([w]) => w),
  };
}

/** A category as matching reads it; null when its name says nothing. */
function prepareCategory({ id, name }) {
  // Nothing in "All products"; every word of "Dog products".
  const wordsOf = (text) => {
    const words = [...new Set(keywordTokens(text))];
    return words.every((w) => ROOT.has(w)) ? [] : words;
  };
  const steps = stepsOf(name).map(wordsOf);
  const sides = [
    ...new Map(
      leafName(name)
        .split(SIDES)
        .map(wordsOf)
        .filter((words) => words.length > 0)
        .map((words) => [words.join(' '), words]),
    ).values(),
  ];
  if (sides.length === 0) return null;
  const parents = [...new Set(steps.slice(0, -1).flat())];
  // A shelf's words have to be asked for: "Sale", or "Sale > Boots".
  const shelf = [
    ...new Set(steps.filter((s) => s.length > 0 && s.every((w) => SHELF.has(w))).flat()),
  ];
  return { id, name, sides, parents, shelf };
}

/** The category the group is about, with how many of its words it matched by; null for none, or two alike. */
function matchCategory(read, categories) {
  let top = null;
  let tied = false;
  for (const c of categories) {
    if (c.shelf.length && !read.holds(c.shelf)) continue;
    const words = Math.max(0, ...c.sides.filter((s) => read.holds(s)).map((s) => s.length));
    if (words === 0) continue;
    const named = c.parents.filter((w) => read.holds([w])).length;
    const score = [words, named, -(c.parents.length - named)];
    const at = top ? score.findIndex((n, i) => n !== top.score[i]) : -1;
    if (!top || (at >= 0 && score[at] > top.score[at])) {
      top = { category: c, words, score };
      tied = false;
    } else if (at < 0) tied = true;
  }
  return top && !tied ? top : null;
}

/** The products by their titles' words, the store's own name and the maker's out. */
function indexProducts(products, brandName) {
  const own = new Set(keywordTokens(brandName));
  const read = products.map((p) => {
    const maker = new Set(keywordTokens(p.product_brand));
    const words = keywordTokens(p.title);
    const models = words.filter(
      (w, i) =>
        /\d/.test(w) &&
        !MEASURED.test(w) &&
        // "AG65" names a model alone; "3" only after a name, and not before a unit.
        (/\p{L}/u.test(w) ||
          (i > 0 && !/^\d+$/.test(words[i - 1]) && !UNIT_WORD.test(words[i + 1] ?? ''))),
    );
    const kept = new Set(words.filter((w) => !own.has(w) && !maker.has(w)));
    return { id: p.id, name: p.title, words: kept, models: new Set(models) };
  });
  const byWord = new Map();
  const byTitle = new Map();
  const add = (map, key, p) => (map.has(key) ? map.get(key).push(p) : map.set(key, [p]));
  for (const p of read) {
    for (const w of p.words) add(byWord, w, p);
    add(byTitle, [...p.words].sort().join(' '), p);
  }
  return { byWord, byTitle };
}

/** Products whose titles hold every one of these words. */
function withWords(index, words) {
  const lists = words.map((w) => index.byWord.get(w) ?? []).sort((a, b) => a.length - b.length);
  return (lists[0] ?? []).filter((p) => words.every((w) => p.words.has(w)));
}

/** The product the group names, with how many of its words it matched by; null for none, or several. */
function matchProduct(read, index) {
  const common = read.common.filter((w) => index.byWord.has(w)).slice(0, MAX_TITLE_WORDS);
  if (common.length < 2) return null;
  let top = null;
  const offer = (product, words) => {
    if (!top || words.length > top.words) top = { product, words: words.length };
  };

  // Its whole title.
  for (let bits = 3; bits < 1 << common.length; bits++) {
    const words = common.filter((_, i) => bits & (1 << i));
    if (words.length < 2) continue;
    const exact = index.byTitle.get([...words].sort().join(' ')) ?? [];
    if (exact.length !== 1 || !read.holds(words)) continue;
    // One with a model is named even when a longer title starts the same.
    if (exact[0].models.size > 0 || withWords(index, words).length === 1) offer(exact[0], words);
  }

  // Its model, with the name before it.
  const seen = new Set();
  for (const model of common.filter((w) => /\d/.test(w))) {
    for (const product of index.byWord.get(model)) {
      if (!product.models.has(model) || seen.has(product.id)) continue;
      seen.add(product.id);
      const words = common.filter((w) => product.words.has(w));
      if (words.length < 2 || words.length < product.words.size * TITLE_SHARE) continue;
      if (read.holds(words) && withWords(index, words).length === 1) offer(product, words);
    }
  }
  return top;
}

/**
 * Each group's match in the catalog, in the groups' order: { kind: 'category'
 * | 'product', id, name }, or null. `groups`: [{ keywords: [{ text }], other? }].
 *
 * @param {{ keywords: { text: string }[], other?: boolean }[]} groups
 * @param {{ categories?: { id: string, name: string }[], products?: { id: string, title: string,
 *   product_brand?: string|null }[], brandName?: string }} catalog
 */
export function matchCatalog(groups, { categories = [], products = [], brandName = '' }) {
  const prepared = categories.map(prepareCategory).filter(Boolean);
  const index = indexProducts(products, brandName);
  return groups.map((group) => {
    // The "other" group is about many things.
    if (group.other || group.keywords.length === 0) return null;
    const read = readGroup(group);
    const category = matchCategory(read, prepared);
    const product = matchProduct(read, index);
    if (product && product.words > (category?.words ?? 0))
      return { kind: 'product', id: product.product.id, name: product.product.name };
    return category
      ? { kind: 'category', id: category.category.id, name: category.category.name }
      : null;
  });
}

// ─── The brand's catalog ────────────────────────────────────────────────────

/** The brand's rows of a table, a page at a time, `max` at most. */
async function readAll(build, max) {
  const rows = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  return rows;
}

/** The rows with these ids, IDS_PAGE at a time. */
async function readByIds(ids, build) {
  const rows = [];
  for (let i = 0; i < ids.length; i += IDS_PAGE) {
    const { data, error } = await build().in('id', ids.slice(i, i + IDS_PAGE));
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
  }
  return rows;
}

/** Whether the brand has a catalog: a live product in it. */
export async function hasCatalog(brandId, { db = supabaseAdmin } = {}) {
  const { data, error } = await db
    .from('catalog_products')
    .select('id')
    .eq('brand_id', brandId)
    .is('removed_at', null)
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/**
 * The groups' matches in the brand's catalog (matchCatalog), every one null
 * without a catalog, or when it can't be read. A category with no live
 * product is no match: there is nothing to buy in it.
 */
export async function catalogMatches(brandId, groups, { db = supabaseAdmin } = {}) {
  const none = groups.map(() => null);
  try {
    if (!(await hasCatalog(brandId, { db }))) return none;
    const [categories, products, brand] = await Promise.all([
      readAll(
        () =>
          db.from('catalog_categories').select('id, name').eq('brand_id', brandId).order('name'),
        MAX_CATEGORIES,
      ),
      readAll(
        () =>
          db
            .from('catalog_products')
            .select('id, title, product_brand')
            .eq('brand_id', brandId)
            .is('removed_at', null)
            .order('id'),
        MAX_PRODUCTS,
      ),
      db.from('brands').select('name').eq('id', brandId).maybeSingle(),
    ]);
    const matches = matchCatalog(groups, {
      categories,
      products: products.length < MAX_PRODUCTS ? products : [],
      brandName: brand.data?.name ?? '',
    });
    const categoryIds = [
      ...new Set(matches.filter((m) => m?.kind === 'category').map((m) => m.id)),
    ];
    const { categories: live } = await pickedCandidates(brandId, { categoryIds }, { db });
    const sold = new Set(live.map((c) => c.categoryId));
    return matches.map((m) => (m?.kind === 'category' && !sold.has(m.id) ? null : m));
  } catch (err) {
    logger.error({ err, brandId }, '[keyword-catalog] not matched');
    return none;
  }
}

/** An item's key: a category's id is never a product's. */
const itemKey = (kind, id) => `${kind}:${id}`;

/**
 * The brand's own categories and live products among these: { kind, id, name }
 * each, by `find(kind, id)`; undefined for another brand's or one gone.
 *
 * @param {string} brandId
 * @param {{ kind: 'category'|'product', id: string }[]} items
 */
export async function catalogItems(brandId, items, { db = supabaseAdmin } = {}) {
  const ids = (kind) => [...new Set(items.filter((i) => i.kind === kind).map((i) => i.id))];
  const [categories, products] = await Promise.all([
    readByIds(ids('category'), () =>
      db.from('catalog_categories').select('id, name').eq('brand_id', brandId),
    ),
    readByIds(ids('product'), () =>
      db
        .from('catalog_products')
        .select('id, title')
        .eq('brand_id', brandId)
        .is('removed_at', null),
    ),
  ]);
  const byKey = new Map([
    ...categories.map((c) => [
      itemKey('category', c.id),
      { kind: 'category', id: c.id, name: c.name },
    ]),
    ...products.map((p) => [
      itemKey('product', p.id),
      { kind: 'product', id: p.id, name: p.title },
    ]),
  ]);
  return (kind, id) => byKey.get(itemKey(kind, id));
}

/** Each product's lowest and highest live price, when its prices share a currency. */
async function productPrices(db, brandId, productIds) {
  const bands = new Map();
  for (let i = 0; i < productIds.length; i += IDS_PAGE) {
    const variants = await readAll(
      () =>
        db
          .from('catalog_variants')
          .select('product_id, price, sale_price, currency')
          .eq('brand_id', brandId)
          .is('removed_at', null)
          .in('product_id', productIds.slice(i, i + IDS_PAGE))
          .order('id'),
      MAX_PRODUCTS,
    );
    for (const v of variants) {
      const amount = Number(v.sale_price ?? v.price);
      if (!(amount > 0)) continue;
      const band = bands.get(v.product_id) ?? {
        low: amount,
        high: amount,
        currencies: new Set(),
      };
      band.low = Math.min(band.low, amount);
      band.high = Math.max(band.high, amount);
      band.currencies.add(v.currency ?? '');
      bands.set(v.product_id, band);
    }
  }
  return new Map(
    [...bands]
      .filter(([, b]) => b.currencies.size === 1 && !b.currencies.has(''))
      .map(([id, b]) => [id, { low: b.low, high: b.high, currency: [...b.currencies][0] }]),
  );
}

/**
 * The groups with what the store sells for each (`sells`): its category or
 * product, and their real prices with the round budgets a shopper names
 * (priceTiers, as catalog suggestions have them); no prices when the catalog
 * has none or they can't be read. A group without a match stays as it is, and
 * nothing is read when none has one.
 *
 * @param {string} brandId
 * @param {object[]} groups each with `catalog`: { kind, id, name } or null
 */
export async function withCatalogFacts(brandId, groups, { db = supabaseAdmin } = {}) {
  const ids = (kind) => [
    ...new Set(groups.filter((g) => g.catalog?.kind === kind).map((g) => g.catalog.id)),
  ];
  const categoryIds = ids('category');
  const productIds = ids('product');
  if (categoryIds.length + productIds.length === 0) return groups;

  const facts = new Map();
  try {
    const [categories, prices] = await Promise.all([
      pickedCandidates(brandId, { categoryIds }, { db }),
      productPrices(db, brandId, productIds),
    ]);
    for (const c of categories.categories) facts.set(itemKey('category', c.categoryId), c);
    for (let i = 0; i < productIds.length; i += IDS_PAGE) {
      const { products } = await pickedCandidates(
        brandId,
        { productIds: productIds.slice(i, i + IDS_PAGE) },
        { db },
      );
      for (const p of products) {
        const price = prices.get(p.productId);
        facts.set(itemKey('product', p.productId), {
          category: p.category,
          categoryId: p.categoryId,
          priceLow: price?.low ?? null,
          priceHigh: price?.high ?? null,
          priceTiers: price ? [roundPrice(price.low)] : [],
          currency: price?.currency ?? null,
        });
      }
    }
  } catch (err) {
    logger.error({ err, brandId }, '[keyword-catalog] prices not read');
  }
  return groups.map((g) => {
    if (!g.catalog) return g;
    const { kind, id, name } = g.catalog;
    const fact = facts.get(itemKey(kind, id));
    return {
      ...g,
      sells: {
        kind,
        category: kind === 'category' ? name : (fact?.category ?? null),
        categoryId: kind === 'category' ? id : (fact?.categoryId ?? null),
        ...(kind === 'product' ? { product: name, productId: id } : {}),
        priceLow: fact?.priceLow ?? null,
        priceHigh: fact?.priceHigh ?? null,
        priceTiers: fact?.priceTiers ?? [],
        currency: fact?.currency ?? null,
      },
    };
  });
}

const amount = (n) => Number(n).toLocaleString('en-US');

/** What the store sells for a group, as a line of the writing call's request; '' without a match. */
export function sellsLine(sells) {
  if (!sells) return '';
  const what =
    sells.kind === 'product'
      ? `product ${JSON.stringify(sells.product)}`
      : `category ${JSON.stringify(sells.category)}`;
  if (!sells.currency) return `\n  the store sells: ${what}`;
  const band =
    sells.priceLow === sells.priceHigh
      ? amount(sells.priceLow)
      : `${amount(sells.priceLow)}–${amount(sells.priceHigh)}`;
  return `\n  the store sells: ${what}, ${band} ${sells.currency}; budgets: ${sells.priceTiers.map(amount).join(', ')} ${sells.currency}`;
}

/** What a group's prompts remember of the catalog (source_data.catalog); nothing without a match. */
export function sellsSource(sells) {
  if (!sells) return {};
  const { kind, category, categoryId, product, productId } = sells;
  return {
    catalog:
      kind === 'product' ? { category, categoryId, product, productId } : { category, categoryId },
  };
}
