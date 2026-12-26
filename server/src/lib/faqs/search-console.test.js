import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/supabase.js', () => ({ default: {} }));
const { searchConsoleQueries } = await import('./search-console.js');

const NOW = Date.parse('2026-12-26T12:00:00Z');
const names = ['Brewline Coffee', 'https://www.brewline-shop.example/'];

/** The two reads the module makes: the last day reported, and its 28 days summed. */
function fakeDb({ last = '2026-12-23', rows = [], error = null } = {}) {
  const read = {
    select: () => read,
    eq: vi.fn(() => read),
    order: () => read,
    limit: () => read,
    maybeSingle: async () => ({ data: last && { date: last }, error: null }),
  };
  return { from: () => read, rpc: vi.fn(async () => ({ data: rows, error })), read };
}

describe('searchConsoleQueries', () => {
  it('reads the 28 days that end on the last one reported', async () => {
    const db = fakeDb({ rows: [{ query: 'espresso machine noise', impressions: 40 }] });
    const found = await searchConsoleQueries('b1', { names, db, now: NOW });
    expect(found.map((r) => r.query)).toEqual(['espresso machine noise']);
    expect(db.read.eq).toHaveBeenCalledWith('brand_id', 'b1');
    expect(db.rpc).toHaveBeenCalledWith('prompt_demand_gsc_queries', {
      p_brand_id: 'b1',
      p_from: '2026-11-26',
      p_to: '2026-12-23',
      p_limit: 3000,
    });
  });

  it('leaves out the brand’s own name, however written, and what was hardly shown', async () => {
    const rows = [
      { query: 'brewline', impressions: 900 },
      { query: 'Brewline coffee', impressions: 800 },
      { query: 'brew line shop', impressions: 700 },
      { query: 'brewline one descale', impressions: 60 },
      { query: 'brewline one blue', impressions: 9 },
    ];
    const db = fakeDb({ rows });
    const found = await searchConsoleQueries('b1', { names, db, now: NOW });
    expect(found.map((r) => [r.query, [...r.words]])).toEqual([
      ['brewline one descale', ['one', 'desca']],
    ]);
    // No count goes along: it isn't a search volume.
    expect(Object.keys(found[0])).toEqual(['query', 'words']);
  });

  it('reads nothing more without Search Console, or when it stopped long ago', async () => {
    for (const last of [null, '2026-08-01']) {
      const db = fakeDb({ last });
      expect(await searchConsoleQueries('b1', { names, db, now: NOW })).toEqual([]);
      expect(db.rpc).not.toHaveBeenCalled();
    }
  });

  it('throws when the read fails, for the run to go on without it', async () => {
    const db = fakeDb({ error: { message: 'timeout' } });
    await expect(searchConsoleQueries('b1', { names, db, now: NOW })).rejects.toThrow('timeout');
  });
});
