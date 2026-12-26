import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Send to CMS to Strapi (#2159; 00730): a page goes to the brand's Strapi as
 * a draft entry of the collection type picked, its parts in the fields
 * mapped, or updates the entry its last send made there; never where Strapi
 * would publish it.
 */

let previous;
const queries = [];
const updates = [];
vi.mock('../../config/supabase.js', () => ({
  default: {
    from: (table) => {
      const q = { table, filters: [] };
      const chain = {
        select: () => chain,
        eq: (col, value) => (q.filters.push(['eq', col, value]), chain),
        neq: (col, value) => (q.filters.push(['neq', col, value]), chain),
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (row) => (updates.push({ table, row, filters: q.filters }), chain),
        maybeSingle: async () => {
          queries.push(q);
          return { data: previous ? { id: 'old', external_id: previous } : null, error: null };
        },
        then: (resolve) => resolve({ data: null, error: null }),
      };
      return chain;
    },
  },
}));
const logged = [];
vi.mock('../logger.js', () => ({
  logger: { warn: (...args) => logged.push(JSON.stringify(args)) },
}));
let credentials;
vi.mock('./credentials.js', () => ({ readCmsCredentials: async () => credentials }));
const st = { readType: vi.fn(), createEntry: vi.fn(), readEntry: vi.fn(), updateEntry: vi.fn() };
vi.mock('./strapi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readType: (...args) => st.readType(...args),
  createEntry: (...args) => st.createEntry(...args),
  readEntry: (...args) => st.readEntry(...args),
  updateEntry: (...args) => st.updateEntry(...args),
}));

const { sendToStrapi, strapiFields } = await import('./strapi-delivery.js');
const { StrapiError } = await import('./strapi.js');

const SITE = 'https://cms.acme.example';
const TOKEN = 'a1b2c3d4'.repeat(32);
const MAP = {
  title: { id: 'title', type: 'string', max: 80 },
  body: { id: 'body', type: 'richtext' },
  slug: { id: 'slug', type: 'uid' },
  excerpt: { id: 'summary', type: 'text' },
  jsonLd: { id: 'structured', type: 'json' },
};
const connection = {
  id: 'cn1',
  brand_id: 'b1',
  site_url: SITE,
  collection_id: 'articles',
  field_map: { version: 5, fields: MAP, liveUrl: 'https://acme.example/blog/{slug}' },
  updated_at: '2026-12-26T09:00:00Z',
};
const PAGE = {
  draftId: 'dr1',
  title: 'Cold brew at home',
  slug: 'cold-brew-at-home',
  metaTitle: '',
  metaDescription: 'How to make it.',
};
const HTML = '<h2>Why</h2><p>Smooth.</p><img src="https://x/y.png">';
const JSON_LD = [{ '@type': 'Article', name: 'a</script>' }];
const send = (over = {}) =>
  sendToStrapi({
    delivery: { id: 'd2' },
    page: PAGE,
    html: HTML,
    jsonLd: JSON_LD,
    connection: { ...connection, ...over },
  });

beforeEach(() => {
  previous = null;
  credentials = { token: TOKEN };
  queries.length = 0;
  updates.length = 0;
  logged.length = 0;
  st.readType.mockReset().mockResolvedValue({ id: 'articles', version: 5 });
  st.createEntry.mockReset().mockResolvedValue({ id: 'new1' });
  st.readEntry.mockReset().mockResolvedValue({ id: 'old1', version: 5, published: false });
  st.updateEntry.mockReset().mockResolvedValue({ id: 'old1' });
});

describe('strapiFields', () => {
  it('puts each mapped part in its field, the body as Markdown', () => {
    const { fields } = strapiFields(PAGE, HTML, JSON_LD, MAP);
    expect(fields).toMatchObject({
      title: 'Cold brew at home',
      slug: 'cold-brew-at-home',
      summary: 'How to make it.',
      structured: { '@type': 'Article', name: 'a</script>' },
    });
    expect(fields.body).toContain('## Why');
    expect(Object.keys(fields)).toHaveLength(5);
  });

  it('sends Blocks to a Blocks body, and JSON-LD as text to a text field', () => {
    const { fields, images } = strapiFields(PAGE, HTML, JSON_LD, {
      ...MAP,
      body: { id: 'content', type: 'blocks' },
      jsonLd: { id: 'schema', type: 'text' },
    });
    expect(fields.content[0]).toMatchObject({ type: 'heading', level: 2 });
    expect(images).toBe(1);
    expect(fields.schema).toBe('{"@type":"Article","name":"a\\u003c/script>"}');
  });

  it('cuts to what a field takes, and empties the JSON-LD of a page without any', () => {
    const page = { ...PAGE, title: 'x'.repeat(300), metaTitle: 'y'.repeat(300) };
    const { fields } = strapiFields(page, HTML, [], {
      ...MAP,
      metaTitle: { id: 'metaTitle', type: 'string' },
    });
    expect(fields.title).toHaveLength(80);
    expect(fields.metaTitle).toHaveLength(255);
    expect(fields.structured).toBeNull();
  });
});

describe('sendToStrapi', () => {
  it('creates a draft entry for a page never sent there', async () => {
    expect(await send()).toEqual({
      taken: true,
      externalId: 'new1',
      collectionId: `${SITE}/api/articles`,
      updated: false,
      live: false,
      changed: { images: 0 },
    });
    expect(st.createEntry).toHaveBeenCalledWith(SITE, TOKEN, 'articles', 5, expect.any(Object), {
      request: undefined,
    });
    expect(queries[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'target', 'strapi'],
        ['eq', 'target_collection', `${SITE}/api/articles`],
      ]),
    );
  });

  it('updates the draft its last send made', async () => {
    previous = 'old1';
    expect(await send()).toMatchObject({ externalId: 'old1', updated: true, live: false });
    expect(st.createEntry).not.toHaveBeenCalled();
  });

  it('Strapi 5: writes the draft of a published entry, and says it waits', async () => {
    previous = 'old1';
    st.readEntry.mockResolvedValue({ id: 'old1', version: 5, published: true });
    expect(await send()).toMatchObject({ externalId: 'old1', updated: true, live: true });
  });

  it('Strapi 4: never writes to a published entry: a new draft goes beside it', async () => {
    previous = '7';
    st.readType.mockResolvedValue({ id: 'articles', version: 4 });
    st.readEntry.mockResolvedValue({ id: '7', version: 4, published: true });
    expect(await send()).toMatchObject({ externalId: 'new1', updated: false, live: true });
    expect(st.updateEntry).not.toHaveBeenCalled();
    st.readEntry.mockResolvedValue({ id: '7', version: 4, published: false });
    expect(await send()).toMatchObject({ updated: true, live: false });
  });

  it('makes a new entry when the last one is gone, or was made on another version', async () => {
    previous = '7';
    st.readEntry.mockResolvedValue(null);
    expect(await send()).toMatchObject({ externalId: 'new1', updated: false });
    st.readEntry.mockResolvedValue({ id: '7', version: 4, published: false });
    expect(await send()).toMatchObject({ externalId: 'new1', updated: false });
    expect(st.updateEntry).not.toHaveBeenCalled();
  });

  it('writes nothing where Strapi would publish it, or can’t be told', async () => {
    for (const code of ['no_drafts', 'unverified']) {
      st.readType.mockRejectedValue(new StrapiError(code, `Because ${code}.`));
      expect(await send()).toEqual({ taken: false, failure: `Because ${code}.` });
    }
    expect(st.createEntry).not.toHaveBeenCalled();
    expect(st.updateEntry).not.toHaveBeenCalled();
  });

  it('keeps an entry the site published by itself, so the next send finds it', async () => {
    const err = new StrapiError('went_live', 'Published by itself.');
    err.entryId = 'new1';
    st.createEntry.mockRejectedValue(err);
    expect(await send()).toEqual({
      taken: false,
      failure: 'Published by itself.',
      externalId: 'new1',
      collectionId: `${SITE}/api/articles`,
    });
  });

  it('marks the connection when the token is refused, or can’t be read', async () => {
    st.readType.mockRejectedValue(new StrapiError('auth_failed', 'Strapi refused it.', 401));
    expect(await send()).toEqual({ taken: false, failure: 'Strapi refused it.', refused: true });
    expect(updates[0]).toMatchObject({ row: { status: 'auth_failed' } });
    credentials = null;
    expect(await send()).toMatchObject({ taken: false, refused: true });
  });

  it('refuses before calling Strapi without a collection type picked', async () => {
    expect(await send({ collection_id: null })).toMatchObject({ taken: false });
    expect(st.readType).not.toHaveBeenCalled();
  });

  it('never puts what went wrong, or the token, in the log', async () => {
    st.createEntry.mockRejectedValue(new Error(`boom ${TOKEN}`));
    expect(await send()).toEqual({ taken: false, failure: 'Strapi could not be reached' });
    expect(logged.join()).not.toContain(TOKEN);
  });
});
