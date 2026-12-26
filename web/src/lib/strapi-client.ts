import { BROWSER_API_BASE_URL } from '@/config/api';
import { apiFailure } from '@/lib/api-failure';
import { createClient } from '@/lib/supabase/client';
import { INTEGRATION_READ_TIMEOUT_MS } from '@/lib/integrations-client';

/**
 * A brand's Strapi site for Send to CMS (#2159; 00730), from the browser
 * through the API's same-origin proxy. The API token goes from here to the
 * API once, which checks it with Strapi and keeps it encrypted: never
 * through a server action, a log or a response.
 */

/** The parts of a page a collection type's field can take. */
export const STRAPI_ROLES = [
  'title',
  'body',
  'slug',
  'excerpt',
  'metaTitle',
  'metaDescription',
  'jsonLd',
] as const;
export type StrapiRole = (typeof STRAPI_ROLES)[number];

/** 'unknown': an entry's empty field, when the token can't read the fields' types. */
export type StrapiFieldType =
  | 'string'
  | 'text'
  | 'uid'
  | 'richtext'
  | 'blocks'
  | 'json'
  | 'unknown';

export interface StrapiConnection {
  status: 'connected' | 'auth_failed';
  siteUrl: string;
  siteName: string | null;
  version: 4 | 5 | null;
  /** The collection type pages go to (its plural API name), once picked. */
  typeId: string | null;
  typeName: string | null;
  /** The field each part of a page goes to ('' when none). */
  fields: Record<StrapiRole, string>;
  /** The page's address once published, `{slug}` filled in. */
  liveUrl: string | null;
  connectedAt: string;
  updatedAt: string;
}

export interface StrapiType {
  id: string;
  name: string;
  fields: { id: string; type: StrapiFieldType }[];
}
/** `drafts`: Draft & Publish is on. Off, Strapi would put a page live at once. */
export type StrapiListedType = StrapiType & { drafts: boolean };

export type StrapiError =
  | 'not_configured'
  | 'invalid'
  | 'not_strapi'
  | 'invalid_field'
  | 'invalid_live_url'
  | 'forbidden'
  | 'not_found'
  | 'auth_failed'
  | 'no_access'
  | 'redirect'
  | 'no_drafts'
  | 'unverified'
  | 'unreachable'
  | 'session'
  | 'workspace'
  | 'busy'
  /** A read-only workspace (plan not active): the upgrade dialog, not a message. */
  | 'subscription'
  | 'failed';

const KNOWN: readonly StrapiError[] = [
  'not_configured',
  'invalid',
  'not_strapi',
  'invalid_field',
  'invalid_live_url',
  'forbidden',
  'not_found',
  'auth_failed',
  'no_access',
  'redirect',
  'no_drafts',
  'unverified',
  'unreachable',
];

export type StrapiResult<T> = ({ ok: true } & T) | { ok: false; code: StrapiError };

/** Whether pages can go: connected, with a collection type and its title and body fields picked. */
export function strapiReady(connection: StrapiConnection | null): boolean {
  return Boolean(
    connection &&
    connection.status === 'connected' &&
    connection.typeId &&
    connection.fields.title &&
    connection.fields.body,
  );
}

async function call<T>(
  brandId: string,
  init: RequestInit = {},
  path = '',
): Promise<StrapiResult<T>> {
  try {
    const {
      data: { session },
    } = await createClient().auth.getSession();
    if (!session) return { ok: false, code: 'session' };
    const res = await fetch(
      `${BROWSER_API_BASE_URL}/api/cms/brands/${encodeURIComponent(brandId)}/strapi${path}`,
      {
        ...init,
        headers: {
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
          Authorization: `Bearer ${session.access_token}`,
        },
      },
    );
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const known = KNOWN.find((c) => c === body.code);
      if (known) return { ok: false, code: known };
      const general = apiFailure(res.status, body);
      return {
        ok: false,
        code:
          general === 'session' ||
          general === 'workspace' ||
          general === 'busy' ||
          general === 'subscription'
            ? general
            : 'failed',
      };
    }
    return { ok: true, ...(body as T) };
  } catch (err) {
    console.error('Strapi call failed:', err);
    return { ok: false, code: 'failed' };
  }
}

/** The brand's connection, and whether this server can keep a Strapi token. */
export function readStrapi(brandId: string) {
  return call<{ configured: boolean; connection: StrapiConnection | null }>(brandId, {
    signal: AbortSignal.timeout(INTEGRATION_READ_TIMEOUT_MS),
  });
}

/** Connects the brand's site, or replaces its token: the API checks it with Strapi first. */
export function connectStrapi(brandId: string, input: { siteUrl: string; token: string }) {
  return call<{ connection: StrapiConnection }>(brandId, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** The site's collection types; null when the token isn't allowed to list them. */
export function listStrapiTypes(brandId: string) {
  return call<{ types: StrapiListedType[] | null }>(brandId, {}, '/types');
}

/** One collection type by its API name, checked to keep drafts. */
export function readStrapiType(brandId: string, apiName: string) {
  return call<{ type: StrapiType }>(brandId, {}, `/types/${encodeURIComponent(apiName)}`);
}

/** Saves where pages go: the collection type, its fields and the live address. */
export function saveStrapiSettings(
  brandId: string,
  input: { typeId: string; fields: Record<StrapiRole, string>; liveUrl: string },
) {
  return call<{ connection: StrapiConnection }>(brandId, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

/** Disconnects the brand's site; Ansvisor's copy of the token goes with it. */
export function disconnectStrapi(brandId: string) {
  return call<{ success: boolean }>(brandId, { method: 'DELETE' });
}
