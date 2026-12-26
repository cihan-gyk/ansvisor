import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

/**
 * /api/cms/brands/:brandId/strapi (Send to CMS, #2159, 00730): a brand's
 * Strapi site. Members read it; admins and managers connect a site
 * with an API token, checked with Strapi first, pick the
 * collection type and fields pages go to, and disconnect; the token is never
 * kept in the clear, logged or sent back.
 */

const BRAND = '33333333-3333-3333-3333-333333333333';
const TOKEN = 'a1b2c3d4'.repeat(32);

let role;
let rows;
let configured;
const assertBrandAccess = vi.fn();
const credentials = { save: vi.fn(), read: vi.fn() };
const st = { checkSite: vi.fn(), listTypes: vi.fn(), readType: vi.fn() };

/** brand_cms_connections in memory: the queries the routes make. */
function table() {
  let filters = [];
  let write = null;
  const matches = (row) => filters.every(([col, value]) => row[col] === value);
  const run = () => {
    if (write?.kind === 'upsert') {
      const at = rows.findIndex(
        (r) => r.brand_id === write.row.brand_id && r.provider === write.row.provider,
      );
      const row = {
        id: 'cn1',
        created_at: '2026-10-27T10:00:00Z',
        ...(at >= 0 ? rows[at] : {}),
        ...write.row,
      };
      if (at >= 0) rows[at] = row;
      else rows.push(row);
      return [row];
    }
    if (write?.kind === 'update') {
      const hit = rows.filter(matches);
      for (const row of hit) Object.assign(row, write.fields);
      return hit;
    }
    if (write?.kind === 'delete') {
      const hit = rows.filter(matches);
      rows = rows.filter((r) => !matches(r));
      return hit;
    }
    return rows.filter(matches);
  };
  const answer = () => run().map((row) => ({ ...row }));
  const chain = {
    select: () => chain,
    eq: (col, value) => {
      filters.push([col, value]);
      return chain;
    },
    upsert: (row) => {
      write = { kind: 'upsert', row };
      return chain;
    },
    update: (fields) => {
      write = { kind: 'update', fields };
      return chain;
    },
    delete: () => {
      write = { kind: 'delete' };
      return chain;
    },
    maybeSingle: async () => ({ data: answer()[0] ?? null, error: null }),
    single: async () => ({ data: answer()[0] ?? null, error: null }),
    then: (resolve) => resolve({ data: answer(), error: null }),
  };
  return chain;
}

vi.mock('../config/supabase.js', () => ({
  default: {
    from: (name) => {
      if (name === 'profiles') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          single: async () => ({ data: { role } }),
        };
        return chain;
      }
      return table();
    },
  },
}));
vi.mock('../lib/access.js', () => ({ assertBrandAccess: (...args) => assertBrandAccess(...args) }));
vi.mock('../lib/composio.js', () => ({
  isWebflowConfigured: () => false,
  connectWebflowToken: vi.fn(),
  deleteConnection: vi.fn(),
  forgetWebflowAccounts: vi.fn(),
}));
vi.mock('../lib/catalog/credentials.js', () => ({ credentialsConfigured: () => configured }));
vi.mock('../lib/cms/credentials.js', () => ({
  saveCmsCredentials: (...args) => credentials.save(...args),
  readCmsCredentials: (...args) => credentials.read(...args),
}));
vi.mock('../lib/cms/strapi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  checkSite: (...args) => st.checkSite(...args),
  listTypes: (...args) => st.listTypes(...args),
  readType: (...args) => st.readType(...args),
}));
const logCmsConnection = vi.fn();
vi.mock('../lib/activity-log.js', () => ({
  logCmsConnection: (...args) => logCmsConnection(...args),
}));
vi.mock('../middleware/rate-limiter.js', () => ({ cmsLimiter: (_req, _res, next) => next() }));

const { default: router } = await import('./cms-strapi.js');
const { StrapiError } = await import('../lib/cms/strapi.js');

let server;
let base;
let logged;
const TYPE = {
  id: 'articles',
  name: 'Article',
  version: 5,
  fields: [
    { id: 'title', type: 'string', max: 80 },
    { id: 'body', type: 'richtext' },
    { id: 'slug', type: 'uid' },
    { id: 'summary', type: 'text' },
    { id: 'structured', type: 'json' },
  ],
};
const LISTED = { id: 'articles', name: 'Article', drafts: true, fields: TYPE.fields };

beforeEach(async () => {
  role = 'manager';
  rows = [];
  logged = [];
  configured = true;
  assertBrandAccess.mockReset().mockResolvedValue({ orgId: 'o1' });
  credentials.save.mockReset().mockResolvedValue(undefined);
  logCmsConnection.mockReset().mockResolvedValue(undefined);
  credentials.read.mockReset().mockResolvedValue({ token: TOKEN });
  st.checkSite.mockReset().mockResolvedValue(undefined);
  st.listTypes.mockReset().mockResolvedValue([LISTED]);
  st.readType.mockReset().mockResolvedValue(TYPE);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'u1' };
    const log = (...args) => logged.push(JSON.stringify(args));
    req.log = { error: log, warn: log, info: log };
    next();
  });
  app.use('/api/cms', router);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/cms/brands/${BRAND}/strapi`;
});

afterEach(() => new Promise((resolve) => server.close(resolve)));

const call = (method, body, path = '') =>
  fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const SITE = 'https://cms.acme.example';
const LIVE = 'https://acme.example/blog/{slug}';
const input = { siteUrl: 'cms.acme.example/admin', token: ` ${TOKEN} ` };
const connectedRow = (extra = {}) => ({
  id: 'cn1',
  brand_id: BRAND,
  provider: 'strapi',
  status: 'connected',
  site_url: SITE,
  site_id: 'cms.acme.example',
  site_name: 'cms.acme.example',
  collection_id: 'articles',
  collection_name: 'Article',
  field_map: {
    version: 5,
    fields: { title: { id: 'title', type: 'string' }, body: { id: 'body', type: 'richtext' } },
    liveUrl: LIVE,
  },
  created_at: '2026-12-26T10:00:00Z',
  updated_at: '2026-12-26T10:00:00Z',
  ...extra,
});
const settings = {
  typeId: 'articles',
  fields: { title: 'title', body: 'body', slug: 'slug', jsonLd: 'structured' },
  liveUrl: LIVE,
};

describe('GET', () => {
  it('reads the brand’s connection for any member, never a token', async () => {
    role = 'analyst';
    rows = [connectedRow()];
    expect(await (await call('GET')).json()).toEqual({
      configured: true,
      connection: {
        status: 'connected',
        siteUrl: SITE,
        siteName: 'cms.acme.example',
        version: 5,
        typeId: 'articles',
        typeName: 'Article',
        fields: {
          title: 'title',
          body: 'body',
          slug: '',
          excerpt: '',
          metaTitle: '',
          metaDescription: '',
          jsonLd: '',
        },
        liveUrl: LIVE,
        connectedAt: '2026-12-26T10:00:00Z',
        updatedAt: '2026-12-26T10:00:00Z',
      },
    });
    rows = [];
    expect(await (await call('GET')).json()).toEqual({ configured: true, connection: null });
  });
});

describe('POST', () => {
  it('checks the site, keeps the connection and seals the token, never answering with it', async () => {
    const res = await call('POST', input);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text).connection).toMatchObject({ siteUrl: SITE, typeId: null });
    expect(st.checkSite).toHaveBeenCalledWith(SITE, TOKEN);
    expect(credentials.save).toHaveBeenCalledWith('cn1', { token: TOKEN }, { setBy: 'u1' });
    expect(JSON.stringify(rows)).not.toContain(TOKEN);
    expect(logCmsConnection).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'strapi', connected: true, site: 'cms.acme.example' }),
    );
  });

  it('keeps the collection type and fields when the same site gets a new token', async () => {
    rows = [connectedRow()];
    const { connection } = await (await call('POST', input)).json();
    expect(connection).toMatchObject({ typeId: 'articles', version: 5 });
    const other = await (await call('POST', { ...input, siteUrl: 'cms.other.example' })).json();
    expect(other.connection).toMatchObject({ typeId: null, version: null, liveUrl: LIVE });
  });

  it('refuses a bad token before calling Strapi, and says what Strapi said', async () => {
    let res = await call('POST', { ...input, token: 'not-a-token' });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain('not-a-token');
    expect(st.checkSite).not.toHaveBeenCalled();
    st.checkSite.mockRejectedValue(new StrapiError('auth_failed', 'Strapi refused the token.'));
    res = await call('POST', input);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'auth_failed' });
    expect(rows).toHaveLength(0);
    expect(logged.join()).not.toContain(TOKEN);
  });

  it('is for admins and managers, on a server that can seal tokens', async () => {
    role = 'analyst';
    expect((await call('POST', input)).status).toBe(403);
    role = 'manager';
    configured = false;
    expect(await (await call('POST', input)).json()).toMatchObject({ code: 'not_configured' });
  });

  it('marks the connection when its token can’t be sealed', async () => {
    credentials.save.mockRejectedValue(new Error('no key'));
    expect((await call('POST', input)).status).toBe(500);
    expect(rows[0].status).toBe('auth_failed');
  });
});

describe('collection types', () => {
  it('lists them with the stored token, or says the token can’t', async () => {
    rows = [connectedRow()];
    expect(await (await call('GET', undefined, '/types')).json()).toEqual({ types: [LISTED] });
    expect(st.listTypes).toHaveBeenCalledWith(SITE, TOKEN);
    st.listTypes.mockResolvedValue(null);
    expect(await (await call('GET', undefined, '/types')).json()).toEqual({ types: null });
    role = 'analyst';
    expect((await call('GET', undefined, '/types')).status).toBe(403);
  });

  it('checks one by its API name', async () => {
    rows = [connectedRow()];
    expect(await (await call('GET', undefined, '/types/articles')).json()).toEqual({ type: TYPE });
    st.readType.mockRejectedValue(new StrapiError('no_drafts', 'Draft & Publish is off.'));
    const res = await call('GET', undefined, '/types/articles');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'no_drafts' });
    expect((await call('GET', undefined, '/types/a%2Fb')).status).toBe(400);
  });
});

describe('PUT', () => {
  it('saves the collection type, its version and the fields with their types', async () => {
    rows = [connectedRow({ collection_id: null, field_map: { fields: {} } })];
    const res = await call('PUT', settings);
    expect(res.status).toBe(200);
    expect((await res.json()).connection).toMatchObject({
      typeId: 'articles',
      typeName: 'Article',
      fields: { title: 'title', body: 'body', slug: 'slug', jsonLd: 'structured' },
    });
    expect(rows[0].field_map).toEqual({
      version: 5,
      fields: {
        title: { id: 'title', type: 'string', max: 80 },
        body: { id: 'body', type: 'richtext' },
        slug: { id: 'slug', type: 'uid' },
        jsonLd: { id: 'structured', type: 'json' },
      },
      liveUrl: LIVE,
    });
  });

  it('refuses a type that would publish, and keeps what was saved', async () => {
    rows = [connectedRow()];
    st.readType.mockRejectedValue(new StrapiError('no_drafts', 'Draft & Publish is off.'));
    expect(await (await call('PUT', settings)).json()).toMatchObject({ code: 'no_drafts' });
    expect(rows[0]).toEqual(connectedRow());
  });

  it('refuses a field not in the type, of another kind, or picked twice', async () => {
    rows = [connectedRow()];
    for (const fields of [
      { ...settings.fields, slug: 'missing' },
      { ...settings.fields, body: 'title' },
      { ...settings.fields, slug: 'title' },
    ]) {
      const res = await call('PUT', { ...settings, fields });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid_field' });
    }
  });

  it('wants a live address holding {slug}, and a connection', async () => {
    rows = [connectedRow()];
    expect(
      await (await call('PUT', { ...settings, liveUrl: 'https://acme.example/blog' })).json(),
    ).toMatchObject({ code: 'invalid_live_url' });
    rows = [];
    expect((await call('PUT', settings)).status).toBe(404);
  });
});

describe('DELETE', () => {
  it('removes the connection and logs it', async () => {
    rows = [connectedRow()];
    expect(await (await call('DELETE')).json()).toEqual({ success: true });
    expect(rows).toHaveLength(0);
    expect(logCmsConnection).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'strapi', connected: false }),
    );
  });
});
