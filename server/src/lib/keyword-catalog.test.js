import { describe, expect, it, vi } from 'vitest';

/**
 * What a keyword group is about in a store's catalog (00735,
 * lib/keyword-catalog.js): the rules that match a category or a product, and
 * the prices as the writing call reads them.
 */

vi.mock('../config/supabase.js', () => ({ default: {} }));

const { matchCatalog, sellsLine, sellsSource } = await import('./keyword-catalog.js');

const categories = (...names) => names.map((name) => ({ id: `c:${name}`, name }));
const products = (...titles) => titles.map((title) => ({ id: `p:${title}`, title }));
/** The name of what one group of these keywords matches; null for none. */
const match = (texts, catalog, extra = {}) =>
  matchCatalog([{ keywords: texts.map((text) => ({ text })), ...extra }], catalog)[0]?.name ?? null;

describe('a category', () => {
  const shop = { categories: categories('Shoes > Hiking Boots', 'Shoes > Boots', 'Tents') };

  it('fits when the keywords hold its own name, plurals and case aside', () => {
    expect(match(['waterproof tent', 'best tents', 'tent for two'], shop)).toBe('Tents');
    expect(
      match(['kadın çanta', 'deri çantalar'], { categories: categories('Aksesuar > Çanta') }),
    ).toBe('Aksesuar > Çanta');
  });

  it('is the most specific one the keywords name', () => {
    expect(match(['hiking boots', 'mens hiking boots'], shop)).toBe('Shoes > Hiking Boots');
    expect(match(['winter boots', 'leather boots'], shop)).toBe('Shoes > Boots');
  });

  it('needs most of the keywords, not one', () => {
    expect(match(['camp stove', 'camp lantern', 'camp tent'], shop)).toBeNull();
  });

  it('is told apart by its parents, and is none when two fit alike', () => {
    const two = { categories: categories('Men > Boots', 'Women > Boots') };
    expect(match(['mens boots', 'men winter boots'], two)).toBe('Men > Boots');
    expect(match(['winter boots', 'snow boots'], two)).toBeNull();
    // A plain one is the closest.
    expect(match(['snow boots'], { categories: categories('Boots', 'Men > Boots') })).toBe('Boots');
  });

  it('may be one side of a double name', () => {
    const pair = { categories: categories('Boots & Sandals') };
    expect(match(['beach sandals'], pair)).toBe('Boots & Sandals');
  });

  it('is no shelf, unless the keywords ask for it', () => {
    const shelves = { categories: categories('Sale > Boots', 'New Arrivals', 'All Products') };
    expect(match(['snow boots'], shelves)).toBeNull();
    expect(match(['boots sale', 'winter boots sale'], shelves)).toBe('Sale > Boots');
    expect(match(['new arrivals'], shelves)).toBe('New Arrivals');
    expect(match(['all products'], shelves)).toBeNull();
  });

  it('is none for the "other" group', () => {
    expect(match(['tents'], shop, { other: true })).toBeNull();
  });
});

describe('a product', () => {
  const shop = {
    categories: categories('Running Shoes'),
    products: products(
      'Acme Summit Runner 3 GTX',
      'Acme Summit Runner 4 GTX',
      'Acme Cloud Recliner',
      'Acme Dome 2 Person Tent',
      'Acme Speaker AG-65 Black',
    ),
    brandName: 'Acme',
  };

  it('is named by its model, and wins over a wider category', () => {
    expect(match(['summit runner 3', 'summit runner 3 running shoes'], shop)).toBe(
      'Acme Summit Runner 3 GTX',
    );
  });

  it('is named by its whole title', () => {
    expect(match(['cloud recliner', 'cloud recliner review'], shop)).toBe('Acme Cloud Recliner');
  });

  it('is none when two answer to the same words', () => {
    expect(match(['summit runner', 'summit runner gtx'], shop)).toBeNull();
    const sizes = { products: products('Nova 15 128GB', 'Nova 15 256GB') };
    expect(match(['nova 15', 'nova 15 price'], sizes)).toBeNull();
    expect(match(['nova 15 256gb'], sizes)).toBe('Nova 15 256GB');
  });

  it('is not read from a measure or from part of a name', () => {
    expect(match(['2 person tent', 'best 2 person tent'], shop)).toBeNull();
    expect(match(['cloud storage', 'black speaker'], shop)).toBeNull();
  });
});

describe('what the call is told', () => {
  const band = { priceLow: 60, priceHigh: 1300, priceTiers: [100, 1000], currency: 'USD' };

  it('names the category with its real prices and budgets', () => {
    expect(sellsLine({ kind: 'category', category: 'Boots', ...band })).toBe(
      '\n  the store sells: category "Boots", 60–1,300 USD; budgets: 100, 1,000 USD',
    );
  });

  it('has no price when the catalog has none, and nothing without a match', () => {
    expect(
      sellsLine({ kind: 'product', product: 'Dome "X"', priceTiers: [], currency: null }),
    ).toBe('\n  the store sells: product "Dome \\"X\\""');
    expect(sellsLine(undefined)).toBe('');
    expect(sellsSource(undefined)).toEqual({});
  });
});
