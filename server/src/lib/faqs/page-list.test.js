import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAND, OTHER_BRAND, brewline, faqDb } from './__fixtures__/faq-db.js';

vi.mock('../../config/supabase.js', () => ({ default: {} }));
const {
  PAGE_SIZES,
  addAddresses,
  ensurePages,
  forgetInventories,
  listPages,
  nameFromUrl,
  ownPageUrl,
  pageTypeOf,
  urlKey,
} = await import('./page-list.js');

beforeEach(() => forgetInventories());

describe('addresses', () => {
  it('knows one page however it is written', () => {
    expect(urlKey('https://www.Brewline.example/one/?utm_source=x')).toBe('brewline.example/one');
    expect(urlKey('https://brewline.example/index.php?id=5')).not.toBe(
      urlKey('https://brewline.example/index.php?id=6'),
    );
  });

  it('reads what kind of page an address is', () => {
    expect(pageTypeOf('https://brewline.example/products/one')).toBe('product');
    expect(pageTypeOf('https://brewline.example/collections/espresso')).toBe('category');
    expect(pageTypeOf('https://brewline.example/services/repair')).toBe('service');
    expect(pageTypeOf('https://brewline.example/tr/hizmetlerimiz/bakım')).toBe('service');
    expect(pageTypeOf('https://brewline.example/blog/products/one')).toBeNull();
    expect(pageTypeOf('https://brewline.example/')).toBeNull();
  });

  it('names a page nothing read', () => {
    expect(nameFromUrl('https://brewline.example/services/machine-repair.html')).toBe(
      'Machine repair',
    );
  });

  it('refuses an address of another site', () => {
    expect(ownPageUrl('brewline.example/one', ['brewline.example'])).toBe(
      'https://brewline.example/one',
    );
    expect(() => ownPageUrl('https://other.example/one', ['brewline.example'])).toThrow(/isn’t on/);
    expect(() => ownPageUrl('javascript:alert(1)', ['brewline.example'])).toThrow();
  });
});

describe('listPages', () => {
  it('gives the category pages read, then the catalog, and finds by name and kind', async () => {
    const { db } = faqDb(brewline());
    const all = await listPages(BRAND, { db });
    expect(all.rows.map((r) => [r.name, r.type])).toEqual([
      ['Espresso machines', 'category'],
      ['Brewline Duo', 'product'],
      ['Brewline One', 'product'],
    ]);
    expect(all.total).toBe(3);
    expect((await listPages(BRAND, { db, type: 'category' })).rows).toHaveLength(1);
    const found = await listPages(BRAND, { db, search: 'duo' });
    expect(found.rows.map((r) => r.name)).toEqual(['Brewline Duo']);
  });

  it('puts an added page first, once', async () => {
    const { db } = faqDb(brewline());
    await ensurePages(BRAND, [{ url: 'https://brewline.example/products/one' }], {
      db,
      added: true,
    });
    const { rows } = await listPages(BRAND, { db });
    expect(rows.map((r) => r.name)).toEqual(['Brewline One', 'Espresso machines', 'Brewline Duo']);
    expect(rows[0].id).toBeTruthy();
  });

  const page = (id, path, over = {}) => ({
    id,
    brand_id: BRAND,
    url: `https://brewline.example${path}`,
    url_key: `brewline.example${path}`,
    name: id,
    page_type: 'product',
    product_id: null,
    added: false,
    existing_count: null,
    created_at: '2026-12-01T00:00:00Z',
    ...over,
  });

  it('puts the pages known to have no FAQ first, and says how many were not counted', async () => {
    const { db } = faqDb(
      brewline({
        faq_pages: [
          page('one', '/products/one', { product_id: 'p1', existing_count: 0 }),
          page('duo', '/products/duo', { product_id: 'p2', existing_count: 4 }),
        ],
      }),
    );
    const all = await listPages(BRAND, { db });
    expect(all.rows.map((r) => [r.name, r.existing])).toEqual([
      ['one', 0],
      ['Espresso machines', null],
      ['duo', 4],
    ]);
    expect(all.counts).toEqual({
      all: 3,
      noFaq: 1,
      unread: 1,
      product: 2,
      category: 1,
      service: 0,
    });
    const none = await listPages(BRAND, { db, noFaq: true });
    expect([none.rows.map((r) => r.name), none.total]).toEqual([['one'], 1]);
  });

  it('counts a page whose FAQ went live as having one', async () => {
    const { db } = faqDb(
      brewline({
        faq_pages: [page('one', '/products/one', { product_id: 'p1', existing_count: 0 })],
      }),
    );
    const ids = new Set(['one']);
    const { counts } = await listPages(BRAND, { db, setPages: ids, livePages: ids });
    expect(counts.noFaq).toBe(0);
  });

  it('gives every product once while the pages shown are counted', async () => {
    const products = Array.from({ length: 170 }, (_, i) => ({
      id: `p${i}`,
      brand_id: BRAND,
      title: `Grinder ${String(i).padStart(3, '0')}`,
      url: `https://brewline.example/products/grinder-${i}`,
    }));
    // Some of them measured, so that figures and counts order the list together.
    const measured = products.filter((_, i) => i % 7 === 0);
    const signals = measured.map(({ id, title, url }, i) => ({
      url,
      citations: i % 2,
      visits: i,
      views: 0,
      product: { id, title, url },
    }));
    const { db, rows } = faqDb(brewline({ catalog_products: products, signals }));
    const seen = [];
    for (let offset = 0; offset < 171; offset += 50) {
      const list = await listPages(BRAND, { db, offset, pageSize: 50 });
      expect(list.total).toBe(171);
      seen.push(...list.rows.map((r) => r.url));
      // Counted as they come on screen: every third has no FAQ.
      await ensurePages(
        BRAND,
        list.rows.map((r) => ({ url: r.url })),
        { db },
      );
      for (const [i, row] of rows('faq_pages').entries()) row.existing_count ??= i % 3;
    }
    expect(seen).toHaveLength(171);
    expect(new Set(seen).size).toBe(171);
  });

  it('puts the pages with no FAQ first, and each kind by what is measured', async () => {
    const signal = (path, over) => ({
      url: `https://www.brewline.example${path}/`,
      citations: 0,
      visits: 0,
      views: 0,
      product: null,
      ...over,
    });
    const products = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
      id,
      brand_id: BRAND,
      title: `Grinder ${id}`,
      url: `https://brewline.example/products/${id}`,
    }));
    const product = (id) => ({
      id,
      title: `Grinder ${id}`,
      url: products[0].url.slice(0, -1) + id,
    });
    const { db } = faqDb(
      brewline({
        catalog_products: products,
        faq_pages: [
          page('a', '/products/a', { product_id: 'a', existing_count: 0 }),
          page('b', '/products/b', { product_id: 'b', existing_count: 0 }),
        ],
        signals: [
          signal('/products/d', { citations: 2, visits: 5, product: product('d') }),
          signal('/products/b', { visits: 30, views: 9, product: product('b') }),
          signal('/collections/espresso-machines', { views: 1200 }),
        ],
      }),
    );
    const { rows, total, counts } = await listPages(BRAND, { db });
    expect(rows.map((r) => [r.name, r.reason])).toEqual([
      ['b', { kind: 'visits', count: 30 }],
      ['a', null],
      ['Grinder d', { kind: 'citations', count: 2 }],
      ['Espresso machines', { kind: 'views', count: 1200 }],
      ['Grinder c', null],
      ['Grinder e', null],
    ]);
    expect([total, counts.all, counts.noFaq, counts.unread]).toEqual([6, 6, 2, 4]);
    // The next page goes on where the first stopped.
    const paged = await listPages(BRAND, { db, offset: 4, pageSize: 50 });
    expect(paged.rows.map((r) => r.name)).toEqual(['Grinder c', 'Grinder e']);
  });

  it('lists the pages as before when the figures can’t be read', async () => {
    const { db } = faqDb(brewline());
    const failing = {
      ...db,
      rpc: (name, args) =>
        name === 'faq_page_signals'
          ? Promise.resolve({ data: null, error: { message: 'timeout' } })
          : db.rpc(name, args),
    };
    const { rows } = await listPages(BRAND, { db: failing });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.reason === null)).toBe(true);
  });

  it('leaves out a product the catalog no longer has', async () => {
    const seed = brewline({
      faq_pages: [page('one', '/products/one', { product_id: 'p1', existing_count: 0 })],
    });
    seed.catalog_products[0].removed_at = '2026-12-02T00:00:00Z';
    const { db } = faqDb(seed);
    expect((await listPages(BRAND, { db })).rows.map((r) => r.name)).toEqual([
      'Espresso machines',
      'Brewline Duo',
    ]);
  });

  it('reads a count again after 30 days', async () => {
    const at = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
    const { db } = faqDb(
      brewline({
        faq_pages: [
          page('one', '/products/one', { product_id: 'p1', existing_count: 0, checked_at: at(40) }),
          page('duo', '/products/duo', { product_id: 'p2', existing_count: 0, checked_at: at(2) }),
        ],
      }),
    );
    const { rows } = await listPages(BRAND, { db, noFaq: true });
    expect(rows.map((r) => [r.name, r.recheck])).toEqual([
      ['duo', false],
      ['one', true],
    ]);
  });

  it('names the site, and says when its sitemap holds more than is listed', async () => {
    const small = faqDb(
      brewline({ brand_domains: [{ brand_id: BRAND, domain: 'https://www.brewline.example/' }] }),
    );
    expect(await listPages(BRAND, { db: small.db })).toMatchObject({
      site: 'brewline.example',
      hasCatalog: true,
      sitemap: null,
    });
    forgetInventories();
    const large = faqDb(
      brewline({
        site_sitemap_urls: [{ brand_id: BRAND, url: 'https://brewline.example/services/repair' }],
        site_sitemap_reads: [{ brand_id: BRAND, has_more: true, listed: 12_000 }],
      }),
    );
    expect((await listPages(BRAND, { db: large.db })).sitemap).toEqual({ kept: 1, listed: 12_000 });
  });

  it('offers the rows a page the web offers', () => {
    const web = readFileSync(
      new URL('../../../../web/src/lib/page-size.ts', import.meta.url),
      'utf8',
    );
    expect(web).toContain(`PAGE_SIZE_OPTIONS = [${PAGE_SIZES.join(', ')}]`);
  });

  it('shows no other brand’s pages', async () => {
    const { db } = faqDb(brewline());
    expect((await listPages(OTHER_BRAND, { db })).rows).toEqual([]);
  });
});

describe('ensurePages', () => {
  it('makes a row once, linked to its product', async () => {
    const { db, rows } = faqDb(brewline());
    const url = 'https://brewline.example/products/one';
    const [made] = await ensurePages(BRAND, [{ url }], { db });
    const [again] = await ensurePages(BRAND, [{ url: `${url}/?ref=mail` }], { db });
    expect(again.id).toBe(made.id);
    expect(made).toMatchObject({ product_id: 'p1', page_type: 'product', name: 'Brewline One' });
    expect(rows('faq_pages')).toHaveLength(1);
  });

  it('refuses the run when a page is on another site', async () => {
    const { db, rows } = faqDb(brewline());
    await expect(
      ensurePages(BRAND, [{ url: 'https://other.example/products/one' }], { db }),
    ).rejects.toMatchObject({ code: 'other_site', status: 400 });
    expect(rows('faq_pages')).toHaveLength(0);
  });
});

describe('addAddresses', () => {
  const site = 'https://brewline.example';

  it('says what became of each address, and lets a bad one stop none', async () => {
    const { db, rows } = faqDb(brewline());
    const found = await addAddresses(
      BRAND,
      [
        `${site}/collections/new`,
        `www.brewline.example/collections/new/?utm_source=x`,
        `${site}/products/one`,
        `${site}/services/repair`,
        'https://market.example/one',
        'ftp://brewline.example/x',
        `${site}/${'x'.repeat(2100)}`,
      ],
      { db },
    );
    expect(found).toMatchObject({
      added: 2,
      repeated: 2,
      refused: [{ url: 'https://market.example/one', code: 'other_site' }, {}, {}],
    });
    expect(found.refused.slice(1).every((r) => r.url)).toBe(true);
    // Each address says what it is, with no type chosen.
    expect(found.rows.map((r) => r.page_type)).toEqual(['category', 'product', 'service']);
    expect(rows('faq_pages').every((r) => r.brand_id === BRAND)).toBe(true);

    const again = await addAddresses(BRAND, [`${site}/collections/new`], { db });
    expect(again).toMatchObject({ added: 0, repeated: 1, refused: [] });
  });

  it('adds nothing when no address is the brand’s', async () => {
    const { db, rows } = faqDb(brewline());
    expect(await addAddresses(BRAND, ['https://market.example/one'], { db })).toMatchObject({
      added: 0,
      repeated: 0,
      rows: [],
    });
    expect(rows('faq_pages')).toHaveLength(0);
  });
});
