import { afterEach, describe, expect, it, vi } from 'vitest';

// The harness reaches the Supabase admin client at import time.
vi.mock('../../config/supabase.js', () => ({ default: {} }));

const { startFakeApi } = await import('../../connectors/testing.js');
const {
  apiNameOf,
  checkSite,
  createEntry,
  listTypes,
  readEntry,
  readType,
  siteAddress,
  tokenOf,
  updateEntry,
} = await import('./strapi.js');

/**
 * Strapi's REST API for Send to CMS (#2159), against a fake that answers as
 * Strapi 5 and Strapi 4 do (their core API's own code: 5.68, 4.25), Draft &
 * Publish on and off.
 */

const TOKEN = 'a1b2c3d4'.repeat(32);
const DOC = 'a1b2c3d4e5f6g7h8i9j0kl2m';
const ATTRIBUTES = {
  title: { type: 'string', required: true, maxLength: 80 },
  slug: { type: 'uid', targetField: 'title' },
  body: { type: 'richtext' },
  content: { type: 'blocks' },
  cover: { type: 'media' },
  structured: { type: 'json' },
  html: { type: 'customField', customField: 'plugin::ckeditor5.CKEditor' },
};

let api;
afterEach(() => api?.close());

/**
 * A fake Strapi with one collection type, articles.
 * @param {{ version?: 4|5, drafts?: boolean, listed?: boolean, rows?: object[], hook?: boolean }} site
 *   rows: `{ id, publishedAt, ...fields }`, one per version of an entry
 */
async function strapi({ version = 5, drafts = true, listed = true, rows = [], hook = false } = {}) {
  const shown = ({ id, ...fields }) => {
    if (version === 5) return { id: 1, documentId: id, ...fields };
    const { publishedAt, ...rest } = fields;
    return { id: Number(id), attributes: drafts ? { ...rest, publishedAt } : rest };
  };
  const signed = (handler) => (call) =>
    call.headers.authorization === `Bearer ${TOKEN}` ? handler(call) : { status: 401, json: {} };
  const list = ({ query }) => {
    const sort = query.sort;
    if (sort && !(sort in ATTRIBUTES) && !(version === 5 && sort === 'documentId')) {
      return { status: 400, json: { data: null, error: { name: 'ValidationError' } } };
    }
    const id = query['filters[documentId][$eq]'] ?? query['filters[id][$eq]'];
    let found = rows.filter((r) => !id || r.id === id);
    if (drafts && version === 5) {
      const draft = query.status === 'draft';
      found = found.filter((r) => (r.publishedAt === null) === draft);
    } else if (drafts && query.publicationState !== 'preview') {
      found = found.filter((r) => r.publishedAt);
    }
    return { json: { data: found.map(shown), meta: {} } };
  };
  const write = (id) => (call) => {
    const { publishedAt, ...data } = call.body.data;
    const draft =
      drafts &&
      !hook &&
      (version === 5
        ? call.query.status === 'draft'
        : call.method === 'PUT' || publishedAt === null);
    return {
      status: call.method === 'POST' && version === 5 ? 201 : 200,
      json: { data: shown({ id, ...data, publishedAt: draft ? null : '2026-12-26T10:00:00Z' }) },
    };
  };
  const id = version === 5 ? DOC : '7';
  api = await startFakeApi({
    'GET /_health': () => ({ status: 204, headers: { strapi: 'You are so French!' } }),
    'GET /api/content-type-builder/content-types': signed(() =>
      listed
        ? {
            json: {
              data: [
                { uid: 'admin::user', schema: { kind: 'collectionType', pluralName: 'users' } },
                { uid: 'api::home.home', schema: { kind: 'singleType', pluralName: 'homes' } },
                {
                  uid: 'api::article.article',
                  apiID: 'article',
                  schema: {
                    draftAndPublish: drafts,
                    displayName: 'Article',
                    singularName: 'article',
                    pluralName: 'articles',
                    kind: 'collectionType',
                    attributes: ATTRIBUTES,
                  },
                },
              ],
            },
          }
        : { status: 403, json: { error: { name: 'ForbiddenError' } } },
    ),
    'GET /api/articles': signed(list),
    'POST /api/articles': signed(write(id)),
    [`PUT /api/articles/${id}`]: signed(write(id)),
  });
  return { site: api.origin, request: api.request };
}
const draft = (over = {}) => ({ id: DOC, title: 'Old', body: '# Hi', publishedAt: null, ...over });
const live = (over = {}) => draft({ publishedAt: '2026-12-01T10:00:00Z', ...over });

describe('what a person types', () => {
  it('keeps the site’s address, without what is copied with it', () => {
    expect(siteAddress('cms.acme.example/admin/settings')).toBe('https://cms.acme.example');
    expect(siteAddress('https://acme.example/strapi/api/')).toBe('https://acme.example/strapi');
    for (const bad of [
      'http://cms.acme.example',
      'https://cms.acme.example:1337',
      'https://u:p@cms.acme.example',
      'ftp://x',
      '',
    ]) {
      expect(() => siteAddress(bad), bad).toThrow();
    }
  });

  it('takes a token and an API name as Strapi shows them, never quoting a bad token', () => {
    expect(tokenOf(` ${TOKEN}\n`)).toBe(TOKEN);
    expect(() => tokenOf('short-secret')).toThrow(/^(?!.*short-secret)/);
    expect(apiNameOf('/api/blog-posts/')).toBe('blog-posts');
    for (const bad of ['../admin', 'a/b', 'articles?status=published', '']) {
      expect(() => apiNameOf(bad), bad).toThrow();
    }
  });
});

describe('checkSite', () => {
  it('takes a token that can’t list the types, and refuses one Strapi doesn’t know', async () => {
    const { site, request } = await strapi({ listed: false });
    await expect(checkSite(site, TOKEN, { request })).resolves.toBeUndefined();
    await expect(checkSite(site, 'x'.repeat(40), { request })).rejects.toMatchObject({
      code: 'auth_failed',
    });
  });

  it('never sends the token to an address that isn’t Strapi', async () => {
    api = await startFakeApi({ 'GET /_health': () => ({ json: { ok: true } }) });
    await expect(checkSite(api.origin, TOKEN, { request: api.request })).rejects.toMatchObject({
      code: 'not_strapi',
    });
    expect(api.calls.some((c) => c.headers.authorization)).toBe(false);
  });

  it('reaches public addresses only', async () => {
    await expect(checkSite('https://127.0.0.1', TOKEN)).rejects.toMatchObject({
      code: 'unreachable',
    });
  });
});

describe('readType', () => {
  it('lists the site’s own collection types, with the fields a page can go to', async () => {
    const { site, request } = await strapi();
    expect(await listTypes(site, TOKEN, { request })).toEqual([
      {
        id: 'articles',
        name: 'Article',
        drafts: true,
        fields: [
          { id: 'title', type: 'string', max: 80 },
          { id: 'slug', type: 'uid' },
          { id: 'body', type: 'richtext' },
          { id: 'content', type: 'blocks' },
          { id: 'structured', type: 'json' },
        ],
      },
    ]);
  });

  for (const version of [5, 4]) {
    const id = version === 5 ? DOC : '7';
    describe(`Strapi ${version}`, () => {
      it('is told by an entry, live or draft', async () => {
        for (const row of [draft({ id }), live({ id })]) {
          const rows = version === 5 ? [draft({ id }), row] : [row];
          const { site, request } = await strapi({ version, rows });
          expect(await readType(site, TOKEN, 'articles', { request })).toMatchObject({
            id: 'articles',
            name: 'Article',
            version,
          });
          await api.close();
        }
        api = null;
      });

      it('is told by what it sorts by when the collection type is empty', async () => {
        const { site, request } = await strapi({ version });
        expect(await readType(site, TOKEN, 'articles', { request })).toMatchObject({ version });
      });

      it('is refused with Draft & Publish off, with entries or none, listed or not', async () => {
        for (const listed of [true, false]) {
          const { site, request } = await strapi({
            version,
            drafts: false,
            listed,
            rows: [live({ id })],
          });
          await expect(readType(site, TOKEN, 'articles', { request })).rejects.toMatchObject({
            code: 'no_drafts',
          });
          await api.close();
        }
        const { site, request } = await strapi({ version, drafts: false });
        await expect(readType(site, TOKEN, 'articles', { request })).rejects.toMatchObject({
          code: 'no_drafts',
        });
      });

      it('gives an entry’s own fields when the types can’t be listed', async () => {
        const row = draft({
          id,
          content: [{ type: 'paragraph', children: [] }],
          summary: null,
          date: '2026-12-26',
          views: 3,
        });
        const { site, request } = await strapi({ version, listed: false, rows: [row] });
        expect((await readType(site, TOKEN, 'articles', { request })).fields).toEqual([
          { id: 'title', type: 'text' },
          { id: 'body', type: 'text' },
          { id: 'content', type: 'blocks' },
          { id: 'summary', type: 'unknown' },
        ]);
      });
    });
  }

  it('is refused when nothing says it keeps drafts', async () => {
    const { site, request } = await strapi({ listed: false });
    await expect(readType(site, TOKEN, 'articles', { request })).rejects.toMatchObject({
      code: 'unverified',
    });
  });

  it('says when there’s no such type', async () => {
    const { site, request } = await strapi();
    await expect(readType(site, TOKEN, 'posts', { request })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('entries', () => {
  it('Strapi 5: a draft asked for in the address, on a new entry and an old one', async () => {
    const { site, request } = await strapi();
    expect(await createEntry(site, TOKEN, 'articles', 5, { title: 'New' }, { request })).toEqual({
      id: DOC,
    });
    expect(
      await updateEntry(site, TOKEN, 'articles', 5, DOC, { title: 'Newer' }, { request }),
    ).toEqual({ id: DOC });
    expect(api.calls.map((c) => [c.method, c.query, c.body])).toEqual([
      ['POST', { status: 'draft' }, { data: { title: 'New' } }],
      ['PUT', { status: 'draft' }, { data: { title: 'Newer' } }],
    ]);
  });

  it('Strapi 4: a draft asked for in the entry, and an update that leaves it one', async () => {
    const { site, request } = await strapi({ version: 4 });
    await createEntry(site, TOKEN, 'articles', 4, { title: 'New' }, { request });
    await updateEntry(site, TOKEN, 'articles', 4, '7', { title: 'Newer' }, { request });
    expect(api.calls.map((c) => c.body)).toEqual([
      { data: { title: 'New', publishedAt: null } },
      { data: { title: 'Newer' } },
    ]);
  });

  it('says when the site published the entry by itself, and which one', async () => {
    const { site, request } = await strapi({ hook: true });
    await expect(
      createEntry(site, TOKEN, 'articles', 5, { title: 'New' }, { request }),
    ).rejects.toMatchObject({ code: 'went_live', entryId: DOC });
  });

  it('reads an entry as a draft, published, or gone', async () => {
    let { site, request } = await strapi({ rows: [draft()] });
    expect(await readEntry(site, TOKEN, 'articles', DOC, { request })).toEqual({
      id: DOC,
      version: 5,
      published: false,
    });
    await api.close();
    ({ site, request } = await strapi({ rows: [draft(), live()] }));
    expect(await readEntry(site, TOKEN, 'articles', DOC, { request })).toMatchObject({
      published: true,
    });
    await api.close();
    ({ site, request } = await strapi({
      version: 4,
      rows: [draft({ id: '7' }), live({ id: '8' })],
    }));
    expect(await readEntry(site, TOKEN, 'articles', '7', { request })).toMatchObject({
      version: 4,
      published: false,
    });
    expect(await readEntry(site, TOKEN, 'articles', '8', { request })).toMatchObject({
      published: true,
    });
    expect(await readEntry(site, TOKEN, 'articles', '9', { request })).toBeNull();
  });

  it('is an error, not a missing entry, when the collection type doesn’t answer', async () => {
    const { site, request } = await strapi();
    await expect(readEntry(site, TOKEN, 'posts', DOC, { request })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
