import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAND, brewline, faqDb } from './__fixtures__/faq-db.js';

vi.mock('../../config/supabase.js', () => ({ default: {} }));
const { forgetInventories } = await import('./page-list.js');
const { countQuestions } = await import('./store.js');

beforeEach(() => forgetInventories());

describe('countQuestions', () => {
  it('counts and keeps what the live pages answer, by the address asked with', async () => {
    const { db, rows } = faqDb(brewline());
    const one = 'https://brewline.example/products/one?ref=list';
    const duo = 'https://brewline.example/products/duo';
    const shop = 'https://market.example/brewline-one';
    const read = vi.fn(async (url) => {
      if (url === duo) throw new Error('timeout');
      return { questions: [] };
    });
    // The marketplace's page doesn't cost the others their count.
    expect(await countQuestions(BRAND, [one, duo, shop], { db, read })).toEqual({
      [one]: 0,
      [duo]: null,
      [shop]: null,
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(rows('faq_pages').map((r) => [r.name, r.existing_count])).toEqual([
      ['One', 0],
      ['Brewline Duo', undefined],
    ]);
  });
});
