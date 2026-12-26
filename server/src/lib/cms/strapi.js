import { ConnectorHttpError, requestJson } from '../../connectors/http.js';

/**
 * Strapi for Send to CMS (#2159; 00730): the site's REST API (`/api`),
 * signed in with an API token the brand makes (Settings › API Tokens). A
 * page goes as a draft entry of the collection type the brand picked, its
 * fields mapped as Webflow's collection fields are; nothing here publishes.
 *
 * Strapi 5 and Strapi 4 write drafts differently, and each would publish at
 * once on the other's terms:
 *   - 5: `?status=draft`, entries by `documentId`, a published entry's draft
 *     kept apart from what people read;
 *   - 4: `publishedAt: null` in the entry, entries by number under
 *     `attributes`, a published entry written to is live at once.
 * On either, a collection type with Draft & Publish off publishes whatever
 * it's sent. So nothing is written before `readDrafts` has seen both the
 * version and Draft & Publish on: from an entry, else from the collection
 * type's settings and what the API takes. Not sure is a refusal.
 *
 * Every call goes through the connectors' HTTP client (connectors/http.js):
 * public https addresses only, no redirect followed, and a POST never sent
 * twice. The token is never put in a message, a log or an answer.
 */

export class StrapiError extends Error {
  /**
   * @param {'invalid'|'not_strapi'|'auth_failed'|'no_access'|'redirect'|'not_found'|
   *   'refused'|'no_drafts'|'unverified'|'went_live'|'unreachable'|'failed'} code
   *   'auth_failed': the token is refused (the person connects again);
   *   'no_drafts': Draft & Publish is off, so a page would be live at once;
   *   'unverified': whether a page would stay a draft can't be told
   * @param {string} message
   * @param {number} [status] the HTTP status Strapi answered, when it did
   */
  constructor(code, message, status) {
    super(message);
    this.name = 'StrapiError';
    this.code = code;
    this.status = status;
  }
}

/** The longest site address kept (brand_cms_connections.site_url). */
export const SITE_URL_MAX = 2048;
/** What a short text or UID column holds, unless the field asks for less. */
export const STRING_MAX = 255;
/** A collection type's API name in the plural ("blog-posts"), as its address has it. */
const API_NAME = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
/** A field's name in the collection type. */
const FIELD = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** The field types a page can go to. 'unknown': an entry's empty field, its type not told. */
export const FIELD_TYPES = new Set(['string', 'text', 'uid', 'richtext', 'blocks', 'json']);
/** The fields Strapi keeps itself. */
const SYSTEM = new Set([
  'id',
  'documentId',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'firstPublishedAt',
  'locale',
  'localizations',
  'createdBy',
  'updatedBy',
]);

export const NO_DRAFTS =
  'Draft & Publish is off for this collection type, so Strapi would put a page live at once. Turn it on in Strapi (Content-Type Builder › the type › Edit › Advanced settings), then try again.';
const UNVERIFIED =
  'Ansvisor can’t tell whether this collection type keeps drafts. Add one entry to it in Strapi (a draft will do), then try again.';

/**
 * The site's address as the person typed it: https (added when left out) on
 * its standard port, no user, query or hash, and no `/admin/...`, `/api` or
 * trailing slash copied with it. A site in a folder keeps it.
 */
export function siteAddress(input) {
  let text = String(input ?? '').trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new StrapiError('invalid', 'That isn’t a web address.');
  }
  if (!url.hostname) throw new StrapiError('invalid', 'That isn’t a web address.');
  if (url.protocol !== 'https:') {
    throw new StrapiError('invalid', 'The token goes over https only: use https.');
  }
  if (url.username || url.password) {
    throw new StrapiError('invalid', 'Leave the user and password out of the address.');
  }
  // The connectors' client reaches the standard port only.
  if (url.port) throw new StrapiError('invalid', 'Use the site’s address without a port.');
  const path = url.pathname.replace(/\/(admin|api)(\/.*)?$/i, '');
  const address = `${url.origin}${path.replace(/\/+$/, '')}`;
  if (address.length > SITE_URL_MAX) throw new StrapiError('invalid', 'That address is too long.');
  return address;
}

/** An API token as Strapi shows it, its spaces dropped; throws when it can't be one. */
export function tokenOf(input) {
  const text = String(input ?? '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9._~+/=-]{32,1024}$/.test(text)) {
    throw new StrapiError(
      'invalid',
      'That isn’t a Strapi API token. Copy the whole token Strapi shows when it’s made.',
    );
  }
  return text;
}

/** A collection type's plural API name, `/api/` copied with it dropped, or throws ('invalid'). */
export function apiNameOf(input) {
  const text = String(input ?? '')
    .trim()
    .replace(/^\/?(api\/)?/i, '')
    .replace(/\/+$/, '');
  if (!API_NAME.test(text)) {
    throw new StrapiError(
      'invalid',
      'That isn’t a collection type’s API name. It’s the plural one, like articles.',
    );
  }
  return text;
}

/** Strapi's answer to a call that failed, in our words. */
function strapiError(err) {
  if (!(err instanceof ConnectorHttpError)) return err;
  const { status } = err;
  switch (err.code) {
    case 'auth':
      return status === 403
        ? new StrapiError(
            'no_access',
            'The token isn’t allowed to do that. Give it find, create and update on the collection type.',
            status,
          )
        : new StrapiError('auth_failed', 'Strapi refused the API token.', status);
    case 'invalid_url':
    case 'blocked':
      return new StrapiError('unreachable', err.message);
    case 'timeout':
    case 'unreachable':
      return new StrapiError('unreachable', 'Strapi couldn’t be reached.');
    case 'rate_limited':
      return new StrapiError('unreachable', 'Strapi asked to wait. Try again later.', status);
    case 'http_error':
      if (status >= 300 && status < 400) {
        return new StrapiError(
          'redirect',
          'The site sends the request on to another address. Use the address it goes to.',
          status,
        );
      }
      if (status === 404 || status === 405) {
        return new StrapiError(
          'not_found',
          'Strapi has no such collection type. Check its plural API name.',
          status,
        );
      }
      if (status === 400 || status === 422) {
        return new StrapiError(
          'refused',
          'Strapi refused the entry’s fields. Check the fields picked in Settings › Integrations and their rules in Strapi; another entry may already have this slug.',
          status,
        );
      }
      return new StrapiError('failed', `Strapi answered ${status}.`, status);
    default:
      return new StrapiError('failed', 'Strapi didn’t answer as expected.', status);
  }
}

/** One call to the site. `request` replaces the HTTP client in tests (connectors/testing.js). */
async function call(address, { token, method = 'GET', query, body, request }) {
  try {
    return await (request ?? requestJson)(address, {
      method,
      query,
      body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  } catch (err) {
    throw strapiError(err);
  }
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Whether what answers at the address is Strapi: its health route, else its admin's. */
async function answersAsStrapi(site, { request } = {}) {
  let last = null;
  for (const [path, is] of [
    ['/_health', (res) => Boolean(res.headers?.strapi)],
    ['/admin/init', (res) => typeof res.data?.data?.hasAdmin === 'boolean'],
  ]) {
    try {
      if (is(await call(`${site}${path}`, { request }))) return true;
    } catch (err) {
      last = err;
      if (['redirect', 'unreachable'].includes(err.code)) throw err;
    }
  }
  if (last?.status >= 500) throw last;
  return false;
}

/** A field as Settings picks from, or null when a page can't go to it. */
function schemaField(id, attribute) {
  if (!FIELD.test(id) || SYSTEM.has(id) || !FIELD_TYPES.has(attribute?.type)) return null;
  const max = attribute.maxLength;
  return {
    id,
    type: attribute.type,
    ...(Number.isInteger(max) && max > 0 ? { max } : {}),
  };
}

/**
 * The site's own collection types, with their text fields, or null when the
 * token isn't allowed to list them (then the person types the API name).
 *
 * @returns {Promise<{ id: string, name: string, drafts: boolean,
 *   fields: { id: string, type: string, max?: number }[] }[] | null>}
 */
export async function listTypes(site, token, { request } = {}) {
  let data;
  try {
    ({ data } = await call(`${site}/api/content-type-builder/content-types`, { token, request }));
  } catch (err) {
    if (err instanceof StrapiError && ['no_access', 'not_found'].includes(err.code)) return null;
    throw err;
  }
  if (!Array.isArray(data?.data)) return null;
  return data.data
    .filter(
      (t) =>
        String(t?.uid ?? '').startsWith('api::') &&
        t.schema?.kind !== 'singleType' &&
        API_NAME.test(String(t.schema?.pluralName ?? '')),
    )
    .map(({ schema }) => ({
      id: schema.pluralName,
      name: String(schema.displayName || schema.pluralName).slice(0, 300),
      drafts: schema.draftAndPublish === true,
      fields: Object.entries(isObject(schema.attributes) ? schema.attributes : {})
        .map(([id, attribute]) => schemaField(id, attribute))
        .filter(Boolean),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Checks a site and a token before they're kept. The token goes only to an
 * address that answered as Strapi. A token that can't list the collection
 * types is still a good one: Strapi answers 401 to one it doesn't know, 403
 * to one not allowed.
 */
export async function checkSite(site, token, { request } = {}) {
  if (!(await answersAsStrapi(site, { request }))) {
    throw new StrapiError(
      'not_strapi',
      `No Strapi answers at ${site}. Use the address Strapi’s API and admin panel are on, not your website’s.`,
    );
  }
  await listTypes(site, token, { request });
}

/** An entry as either version answers it. */
function entryOf(data) {
  if (!isObject(data)) return null;
  // Strapi 4 keeps the fields under `attributes`; Strapi 5 beside `documentId`.
  if (typeof data.documentId === 'string' && data.documentId) {
    return { version: 5, id: data.documentId, fields: data };
  }
  if (isObject(data.attributes) && Number.isInteger(data.id)) {
    return { version: 4, id: String(data.id), fields: data.attributes };
  }
  return null;
}

const collection = (site, apiName) => `${site}/api/${apiNameOf(apiName)}`;
const listed = (res) => (Array.isArray(res.data?.data) ? res.data.data : null);

/** The newest entries of the collection type, or throws when it doesn't answer a list. */
async function readList(site, token, apiName, query, { request } = {}) {
  const rows = listed(
    await call(collection(site, apiName), {
      token,
      query: { 'pagination[pageSize]': 1, ...query },
      request,
    }),
  );
  if (!rows) {
    throw new StrapiError('not_found', 'That API name isn’t a collection type’s.');
  }
  return rows;
}

/** As readList, a query this version refuses (400) answering null. */
async function tryList(...args) {
  try {
    return await readList(...args);
  } catch (err) {
    if (err instanceof StrapiError && err.code === 'refused') return null;
    throw err;
  }
}

/** One entry of the collection type, drafts among them, or null when it has none. */
async function sampleEntry(site, token, apiName, { request } = {}) {
  // Strapi 5 answers its drafts; Strapi 4 doesn't know `status`, and answers what is published.
  const [first] = await readList(site, token, apiName, { status: 'draft' }, { request });
  if (first) return entryOf(first);
  const drafts = await tryList(
    site,
    token,
    apiName,
    { publicationState: 'preview' },
    {
      request,
    },
  );
  return entryOf(drafts?.[0]);
}

/**
 * Whether an entry's collection type keeps drafts, as the entry shows it.
 * Asked for drafts, Strapi 5 answers `publishedAt: null` with Draft &
 * Publish on, and a date with it off; Strapi 4 has no `publishedAt` at all
 * with it off. Null when the entry doesn't say.
 */
function keepsDrafts({ version, fields }) {
  const told = 'publishedAt' in fields;
  if (version === 4) return told;
  if (!told) return null;
  return fields.publishedAt === null;
}

/**
 * The version of an empty collection type's Strapi: Strapi 5 sorts by
 * `documentId` and refuses a field it doesn't know; Strapi 4 refuses both
 * (an old one refuses neither: null, not told).
 */
async function probeVersion(site, token, apiName, { request } = {}) {
  const unknown = await tryList(
    site,
    token,
    apiName,
    { sort: 'ansvisorNoSuchField' },
    {
      request,
    },
  );
  if (unknown) return null;
  const byDocument = await tryList(site, token, apiName, { sort: 'documentId' }, { request });
  return byDocument ? 5 : 4;
}

/** A field's type as an entry's value shows it, or null when a page can't go to it. */
function valueField(id, value) {
  if (!FIELD.test(id) || SYSTEM.has(id)) return null;
  if (value === null) return { id, type: 'unknown' };
  // A date or a time isn't text.
  if (typeof value === 'string') {
    return /^\d{4}-\d{2}-\d{2}(T|$)|^\d{2}:\d{2}:\d{2}/.test(value) ? null : { id, type: 'text' };
  }
  if (Array.isArray(value) && value.length && value.every((b) => b?.type && b.children)) {
    return { id, type: 'blocks' };
  }
  return null;
}

/**
 * The collection type as pages would go to it: its version, and that it
 * keeps drafts. Throws ('no_drafts', 'unverified') unless both are sure.
 *
 * @param {{ fields?: boolean }} [options] fields: its fields too, for Settings
 * @returns {Promise<{ id: string, name: string, version: 4|5,
 *   fields: { id: string, type: string, max?: number }[] }>}
 */
export async function readType(site, token, input, { request, fields = true } = {}) {
  const id = apiNameOf(input);
  const sample = await sampleEntry(site, token, id, { request });
  const seen = sample ? keepsDrafts(sample) : null;
  if (seen === false) throw new StrapiError('no_drafts', NO_DRAFTS);
  // An entry says it all: the types' settings are read for what it leaves open.
  const type =
    fields || !seen
      ? ((await listTypes(site, token, { request }))?.find((t) => t.id === id) ?? null)
      : null;
  if (type && !type.drafts) throw new StrapiError('no_drafts', NO_DRAFTS);
  if (!seen && !type) throw new StrapiError('unverified', UNVERIFIED);
  const version = sample?.version ?? (await probeVersion(site, token, id, { request }));
  if (!version) throw new StrapiError('unverified', UNVERIFIED);
  return {
    id,
    name: type?.name ?? id,
    version,
    fields:
      type?.fields ??
      Object.entries(sample?.fields ?? {})
        .map(([key, value]) => valueField(key, value))
        .filter(Boolean),
  };
}

/** An entry's version by its id's shape: Strapi 4 numbers entries, Strapi 5 doesn't. */
const versionOfId = (id) =>
  /^\d{1,15}$/.test(String(id ?? '')) ? 4 : /^[a-z0-9]{10,64}$/i.test(String(id ?? '')) ? 5 : null;

/**
 * An entry a send made, as it stands, or null when the collection type
 * answers and hasn't it.
 *
 * @returns {Promise<{ id: string, version: 4|5, published: boolean } | null>}
 */
export async function readEntry(site, token, apiName, id, { request } = {}) {
  const version = versionOfId(id);
  if (!version) return null;
  if (version === 4) {
    const query = { 'filters[id][$eq]': id, publicationState: 'preview' };
    const entry = entryOf((await readList(site, token, apiName, query, { request }))[0]);
    return entry?.id === String(id)
      ? { id: entry.id, version, published: Boolean(entry.fields.publishedAt) }
      : null;
  }
  const read = async (status) =>
    entryOf(
      (
        await readList(
          site,
          token,
          apiName,
          { 'filters[documentId][$eq]': id, status },
          { request },
        )
      )[0],
    );
  const live = await read('published');
  if (live?.id === id) return { id, version, published: true };
  const draft = await read('draft');
  return draft?.id === id ? { id, version, published: false } : null;
}

/** What a write answered: an entry, still a draft. */
function writtenDraft(res) {
  const entry = entryOf(res.data?.data);
  if (!entry) throw new StrapiError('failed', 'Strapi didn’t say which entry it wrote.');
  // The site's own code (a lifecycle hook, a custom controller) may publish.
  if (entry.fields.publishedAt) {
    const err = new StrapiError(
      'went_live',
      'Strapi published this entry by itself. Unpublish it in Strapi, and check Draft & Publish and the site’s own code before sending again.',
    );
    // The send keeps it, so the next one doesn't make a second entry.
    err.entryId = entry.id;
    throw err;
  }
  return { id: entry.id };
}

/** A new draft entry. `version` is readType's: it says how a draft is asked for. */
export async function createEntry(site, token, apiName, version, fields, { request } = {}) {
  return writtenDraft(
    await call(collection(site, apiName), {
      token,
      method: 'POST',
      ...(version === 5
        ? { query: { status: 'draft' }, body: { data: fields } }
        : { body: { data: { ...fields, publishedAt: null } } }),
      request,
    }),
  );
}

/**
 * Writes a draft's fields; the others stay as they are. On Strapi 5 a
 * published entry keeps what people read. On Strapi 4 the entry must still
 * be a draft (a published one is live as it's written): the caller checks.
 */
export async function updateEntry(site, token, apiName, version, id, fields, { request } = {}) {
  return writtenDraft(
    await call(`${collection(site, apiName)}/${encodeURIComponent(id)}`, {
      token,
      method: 'PUT',
      ...(version === 5 ? { query: { status: 'draft' } } : {}),
      body: { data: fields },
      request,
    }),
  );
}
