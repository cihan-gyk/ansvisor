import supabaseAdmin from '../../config/supabase.js';
import { logger } from '../logger.js';
import { readCmsCredentials } from './credentials.js';
import { htmlToMarkdown } from './github-markdown.js';
import {
  STRING_MAX,
  StrapiError,
  createEntry,
  readEntry,
  readType,
  updateEntry,
} from './strapi.js';
import { htmlToBlocks } from './strapi-blocks.js';
import { jsonLdText } from './webflow-items.js';

/**
 * Send to CMS to Strapi (#2159; 00730): a page goes to the brand's Strapi
 * as a draft entry of the collection type picked in Settings, its title,
 * body, slug, excerpt, meta and JSON-LD in the fields mapped there; or
 * updates the entry its last Strapi send made in that collection type.
 *
 * Each send first reads that the type still keeps drafts (strapi.js,
 * readType): Draft & Publish can be turned off after Settings checked it,
 * and then Strapi would put the page live. Strapi 5 keeps a published
 * entry's draft apart, so the same entry is always written. Strapi 4 has no
 * draft of a published entry: as in Ghost, the page goes as a new draft and
 * the send says so. Nothing here publishes.
 */

/** Where the connection's entries live, as the deliveries keep it (target_collection). */
export const collectionOf = (connection) =>
  `${connection.site_url}/api/${connection.collection_id}`;

/** Whether a connection has a collection type with its title and body fields picked. */
export const readyMap = (connection) =>
  Boolean(
    connection?.collection_id &&
    connection.field_map?.fields?.title?.id &&
    connection.field_map?.fields?.body?.id,
  );

/** A field's text, as long as the field takes. */
function cut(value, { type, max }) {
  const limit = type === 'string' || type === 'uid' ? Math.min(max ?? STRING_MAX, STRING_MAX) : max;
  const text = String(value ?? '');
  return limit ? text.slice(0, limit) : text;
}

/**
 * The entry's fields from the page: only the mapped ones, empty values left
 * out; but the JSON-LD goes empty when the page has none, so an entry sent
 * again loses what the page no longer says. `images`: the images Blocks
 * didn't take.
 *
 * @returns {{ fields: Record<string, unknown>, images: number }}
 */
export function strapiFields(page, html, jsonLd, map) {
  const fields = {};
  let images = 0;
  const put = (spec, value) => {
    if (spec?.id && value) fields[spec.id] = cut(value, spec);
  };
  put(map.title, page.title);
  if (map.body.type === 'blocks') {
    const body = htmlToBlocks(html);
    images = body.images;
    fields[map.body.id] = body.blocks;
  } else {
    // Never cut: a body cut short would read as a whole one.
    fields[map.body.id] = htmlToMarkdown(html);
  }
  put(map.slug, page.slug);
  put(map.excerpt, page.metaDescription);
  put(map.metaTitle, page.metaTitle || page.title);
  put(map.metaDescription, page.metaDescription);
  if (map.jsonLd?.id) {
    const blocks = jsonLd ?? [];
    const text = blocks.length ? jsonLdText(blocks) : '';
    fields[map.jsonLd.id] =
      map.jsonLd.type === 'json' ? (text ? JSON.parse(text) : null) : text || null;
  }
  return { fields, images };
}

/** The entry the page's last Strapi send made in this collection type, if any. */
async function lastEntry(draftId, collection, deliveryId) {
  const { data, error } = await supabaseAdmin
    .from('content_draft_deliveries')
    .select('id, external_id')
    .eq('draft_id', draftId)
    .eq('target', 'strapi')
    .eq('target_collection', collection)
    .not('external_id', 'is', null)
    .neq('id', deliveryId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.external_id ?? null;
}

/** The token the send was refused with: Settings asks for a new one (the connection as read). */
async function markRefused(connection) {
  const { error } = await supabaseAdmin
    .from('brand_cms_connections')
    .update({ status: 'auth_failed', updated_at: new Date().toISOString() })
    .eq('id', connection.id)
    .eq('provider', 'strapi')
    .eq('updated_at', connection.updated_at);
  if (error) logger.warn({ err: error }, '[content-delivery] strapi refusal not kept');
}

/**
 * Sends one page to the brand's Strapi. What went wrong is said in our
 * words.
 *
 * @returns {Promise<{ taken: boolean, failure?: string, refused?: boolean, externalId?: string,
 *   collectionId?: string, updated?: boolean, live?: boolean, changed?: { images: number } }>}
 *   live: the page's entry is published. With `updated`, the change waits
 *   for a publish in Strapi; without, a new draft was made beside it
 */
export async function sendToStrapi({ delivery, page, html, jsonLd, connection, request }) {
  if (!readyMap(connection)) {
    return {
      taken: false,
      failure: 'Pick a collection type and its fields for Strapi in Settings › Integrations.',
    };
  }
  const { site_url: site, collection_id: type } = connection;
  const collection = collectionOf(connection);
  try {
    const { fields, images } = strapiFields(page, html, jsonLd, connection.field_map.fields);
    const token = (await readCmsCredentials(connection.id))?.token;
    if (!token) {
      await markRefused(connection);
      return {
        taken: false,
        failure: 'The Strapi token can’t be read. Connect Strapi again.',
        refused: true,
      };
    }
    const { version } = await readType(site, token, type, { request, fields: false });
    const before = await lastEntry(page.draftId, collection, delivery.id);
    const current = before ? await readEntry(site, token, type, before, { request }) : null;
    // An entry of the site's Strapi 4, before it moved to 5 (or back), is another's by now.
    const same = current?.version === version ? current : null;
    let written = null;
    if (same && (version === 5 || !same.published)) {
      written = await updateEntry(site, token, type, version, before, fields, { request });
    }
    const updated = Boolean(written);
    written ??= await createEntry(site, token, type, version, fields, { request });
    return {
      taken: true,
      externalId: String(written.id),
      collectionId: collection,
      updated,
      live: Boolean(same?.published),
      changed: { images },
    };
  } catch (err) {
    if (err instanceof StrapiError) {
      if (err.code === 'auth_failed') {
        await markRefused(connection);
        return { taken: false, failure: err.message, refused: true };
      }
      return {
        taken: false,
        failure: err.message,
        ...(err.entryId ? { externalId: err.entryId, collectionId: collection } : {}),
      };
    }
    logger.warn(
      { err: { name: err?.name }, deliveryId: delivery.id },
      '[content-delivery] strapi send failed',
    );
    return { taken: false, failure: 'Strapi could not be reached' };
  }
}
