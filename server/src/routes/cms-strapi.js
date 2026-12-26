import { Router } from 'express';
import { z } from 'zod';
import supabaseAdmin from '../config/supabase.js';
import { assertBrandAccess } from '../lib/access.js';
import { logCmsConnection } from '../lib/activity-log.js';
import { credentialsConfigured } from '../lib/catalog/credentials.js';
import { readCmsCredentials, saveCmsCredentials } from '../lib/cms/credentials.js';
import { liveUrlOf } from '../lib/cms/github-markdown.js';
import {
  StrapiError,
  apiNameOf,
  checkSite,
  listTypes,
  readType,
  siteAddress,
  tokenOf,
} from '../lib/cms/strapi.js';
import { cmsLimiter } from '../middleware/rate-limiter.js';
import { assertWriter, brandOf } from './cms.js';

/**
 * A brand's Strapi site for Send to CMS (#2159; 00730). Members read a
 * brand's connection; admins and managers connect a site with an API token,
 * pick the collection type and its fields pages go to, and disconnect:
 *   GET    /api/cms/brands/:brandId/strapi                              the connection, or none
 *   POST   /api/cms/brands/:brandId/strapi { siteUrl, token }           connect, or replace the token
 *   GET    /api/cms/brands/:brandId/strapi/types                        the site's collection types, or null when the token can't list them
 *   GET    /api/cms/brands/:brandId/strapi/types/:apiName               one of them, checked to keep drafts
 *   PUT    /api/cms/brands/:brandId/strapi { typeId, fields, liveUrl }  where pages go
 *   DELETE /api/cms/brands/:brandId/strapi                              disconnect
 * The token passes through here once: it is checked with Strapi, then
 * sealed by the API (lib/cms/credentials.js). It is never stored in the
 * clear, logged or sent back.
 */

const router = Router();

const PROVIDER = 'strapi';
const COLUMNS =
  'id, brand_id, status, site_url, site_name, collection_id, collection_name, field_map, created_at, updated_at';
/** brand_cms_connections.site_id's own limit (00283). */
const SITE_ID_MAX = 100;
/** brand_cms_connections.field_map's limit (00283), less the spaces Postgres writes in it. */
const FIELD_MAP_BYTES = 1900;
/** The page's parts a field can take, and the field types each takes ('unknown': not told by an empty field). */
const TEXT = new Set(['string', 'text', 'unknown']);
const ROLES = {
  title: TEXT,
  body: new Set(['richtext', 'blocks', 'text', 'unknown']),
  slug: new Set([...TEXT, 'uid']),
  excerpt: TEXT,
  metaTitle: TEXT,
  metaDescription: TEXT,
  jsonLd: new Set(['json', 'text', 'unknown']),
};

const id = z.string().trim().min(1).max(64);
const connectInput = z.object({
  siteUrl: z.string().trim().min(1).max(2048),
  token: z.string().trim().min(1).max(2000),
});
const optionalField = z.string().trim().max(64).default('');
const settingsInput = z.object({
  typeId: z.string().trim().min(1).max(120),
  fields: z.object({
    title: id,
    body: id,
    slug: optionalField,
    excerpt: optionalField,
    metaTitle: optionalField,
    metaDescription: optionalField,
    jsonLd: optionalField,
  }),
  liveUrl: z.string().trim().min(1).max(500),
});

async function connectionOf(brandId) {
  const { data, error } = await supabaseAdmin
    .from('brand_cms_connections')
    .select(COLUMNS)
    .eq('brand_id', brandId)
    .eq('provider', PROVIDER)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** The fields picked, as the web shows them: role → field id ('' when none). */
function fieldsOf(map) {
  const out = {};
  for (const role of Object.keys(ROLES)) out[role] = map?.fields?.[role]?.id ?? '';
  return out;
}

/** The connection as the web shows it: never the token. */
const shape = (row) =>
  row
    ? {
        status: row.status,
        siteUrl: row.site_url,
        siteName: row.site_name,
        version: row.field_map?.version ?? null,
        typeId: row.collection_id,
        typeName: row.collection_name,
        fields: fieldsOf(row.field_map),
        liveUrl: row.field_map?.liveUrl ?? null,
        connectedAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;

const STRAPI_STATUS = { invalid: 400, unreachable: 502, failed: 502 };

/** Answers a failure; logged by name only, since a message may quote what the person typed. */
function fail(req, res, err, what) {
  if (err instanceof StrapiError) {
    return res.status(STRAPI_STATUS[err.code] ?? 409).json({ error: err.message, code: err.code });
  }
  if (err?.status && err.status < 500) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code ?? (err.status === 404 ? 'not_found' : 'forbidden'),
    });
  }
  req.log.error({ err: { name: err?.name } }, what);
  return res.status(500).json({ error: 'Something went wrong with Strapi', code: 'failed' });
}

const notConfigured = (res) =>
  res.status(503).json({ error: 'Strapi is not set up on this server.', code: 'not_configured' });
const notConnected = (res) =>
  res.status(404).json({ error: 'Strapi isn’t connected.', code: 'not_found' });

/** The connection's token, or a 409 asking to connect again. */
async function storedToken(row) {
  const token = (await readCmsCredentials(row.id).catch(() => null))?.token;
  if (!token) {
    throw new StrapiError('auth_failed', 'The Strapi token can’t be read. Connect Strapi again.');
  }
  return token;
}

// GET — the brand's connection, for every member (Settings, the Send dialog).
router.get('/brands/:brandId/strapi', async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  try {
    await assertBrandAccess(brandId, req.user.id);
    return res.json({
      configured: credentialsConfigured(),
      connection: shape(await connectionOf(brandId)),
    });
  } catch (err) {
    return fail(req, res, err, 'cms strapi read error');
  }
});

// POST — connect the brand's site, or replace its token: checked with Strapi first.
router.post('/brands/:brandId/strapi', cmsLimiter, async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  const parsed = connectInput.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: 'Enter the Strapi site’s address and an API token.', code: 'invalid' });
  }
  try {
    const writer = await assertWriter(brandId, req.user.id);
    if (!credentialsConfigured()) return notConfigured(res);
    const site = siteAddress(parsed.data.siteUrl);
    const token = tokenOf(parsed.data.token);
    await checkSite(site, token);
    const before = await connectionOf(brandId);
    // The same site keeps the collection type and fields picked.
    const same = before?.site_url === site;
    const { host } = new URL(site);
    const { data: row, error } = await supabaseAdmin
      .from('brand_cms_connections')
      .upsert(
        {
          brand_id: brandId,
          provider: PROVIDER,
          site_url: site,
          site_id: host.slice(0, SITE_ID_MAX),
          site_name: host,
          collection_id: same ? before.collection_id : null,
          collection_name: same ? before.collection_name : null,
          field_map: same
            ? before.field_map
            : { fields: {}, liveUrl: before?.field_map?.liveUrl ?? null },
          status: 'connected',
          connected_by: req.user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'brand_id,provider' },
      )
      .select(COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    try {
      await saveCmsCredentials(row.id, { token }, { setBy: req.user.id });
    } catch (err) {
      // Connected without its token, a send would use the one it replaced, on the new site.
      await supabaseAdmin
        .from('brand_cms_connections')
        .update({ status: 'auth_failed', updated_at: new Date().toISOString() })
        .eq('id', row.id);
      throw err;
    }
    await logCmsConnection({
      orgId: writer?.orgId,
      brandId,
      actorId: req.user.id,
      provider: PROVIDER,
      connected: true,
      site: row?.site_name ?? host,
    });
    return res.json({ connection: shape(row) });
  } catch (err) {
    return fail(req, res, err, 'cms strapi connect error');
  }
});

/** The brand's site and token, for a route that reads its collection types; answers and gives null otherwise. */
async function signedIn(req, res, brandId) {
  await assertWriter(brandId, req.user.id);
  if (!credentialsConfigured()) return void notConfigured(res);
  const row = await connectionOf(brandId);
  if (!row) return void notConnected(res);
  return { row, token: await storedToken(row) };
}

// GET — the site's collection types, to pick where pages go (admins and managers).
// Null when the token isn't allowed to list them: the person types the API name.
router.get('/brands/:brandId/strapi/types', cmsLimiter, async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  try {
    const signed = await signedIn(req, res, brandId);
    if (!signed) return;
    return res.json({ types: await listTypes(signed.row.site_url, signed.token) });
  } catch (err) {
    return fail(req, res, err, 'cms strapi types error');
  }
});

// GET — one collection type by its API name, with its fields: refused unless it keeps drafts.
router.get('/brands/:brandId/strapi/types/:apiName', cmsLimiter, async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  try {
    const signed = await signedIn(req, res, brandId);
    if (!signed) return;
    const type = await readType(signed.row.site_url, signed.token, apiNameOf(req.params.apiName));
    return res.json({ type });
  } catch (err) {
    return fail(req, res, err, 'cms strapi type error');
  }
});

// PUT — where pages go: the collection type and its fields, checked with Strapi to keep drafts.
router.put('/brands/:brandId/strapi', cmsLimiter, async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  const parsed = settingsInput.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Pick a collection type, its title and body fields, and the live address.',
      code: 'invalid',
    });
  }
  const { typeId, fields, liveUrl } = parsed.data;
  if (!liveUrl.includes('{slug}')) {
    return res
      .status(400)
      .json({ error: 'The live address must hold {slug}.', code: 'invalid_live_url' });
  }
  try {
    liveUrlOf(liveUrl, { slug: 'sample', date: '2026-01-01' });
  } catch (err) {
    return res.status(400).json({ error: err.message, code: 'invalid_live_url' });
  }
  try {
    const signed = await signedIn(req, res, brandId);
    if (!signed) return;
    const { row, token } = signed;
    const type = await readType(row.site_url, token, typeId);
    const picked = {};
    const used = new Set();
    for (const [role, types] of Object.entries(ROLES)) {
      const fieldId = fields[role];
      if (!fieldId) continue;
      const field = type.fields.find((f) => f.id === fieldId);
      if (!field || !types.has(field.type) || used.has(fieldId)) {
        return res.status(400).json({
          error:
            'A field picked isn’t in the collection type, takes another kind of value, or is picked twice.',
          code: 'invalid_field',
          field: role,
        });
      }
      used.add(fieldId);
      picked[role] = field;
    }
    const fieldMap = { version: type.version, fields: picked, liveUrl };
    if (Buffer.byteLength(JSON.stringify(fieldMap), 'utf8') > FIELD_MAP_BYTES) {
      return res.status(400).json({ error: 'Those settings are too long.', code: 'invalid' });
    }
    const { data: saved, error } = await supabaseAdmin
      .from('brand_cms_connections')
      .update({
        collection_id: type.id,
        collection_name: type.name,
        field_map: fieldMap,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .select(COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return res.json({ connection: shape(saved) });
  } catch (err) {
    return fail(req, res, err, 'cms strapi settings error');
  }
});

// DELETE — disconnect: the row and its token go. The person revokes the token in Strapi.
router.delete('/brands/:brandId/strapi', cmsLimiter, async (req, res) => {
  const brandId = brandOf(req, res);
  if (!brandId) return;
  try {
    const writer = await assertWriter(brandId, req.user.id);
    const row = await connectionOf(brandId);
    if (!row) return res.json({ success: true });
    const { error } = await supabaseAdmin.from('brand_cms_connections').delete().eq('id', row.id);
    if (error) throw new Error(error.message);
    await logCmsConnection({
      orgId: writer?.orgId,
      brandId,
      actorId: req.user.id,
      provider: PROVIDER,
      connected: false,
      site: row.site_name ?? row.site_url,
    });
    return res.json({ success: true });
  } catch (err) {
    return fail(req, res, err, 'cms strapi disconnect error');
  }
});

export default router;
