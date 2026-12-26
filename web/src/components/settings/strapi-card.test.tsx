import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { IntegrationReportContext, type IntegrationReport } from './integration-status';
import type { StrapiConnection, StrapiError, StrapiListedType } from '@/lib/strapi-client';

const client = vi.hoisted(() => ({
  readStrapi: vi.fn(),
  connectStrapi: vi.fn(),
  listStrapiTypes: vi.fn(),
  readStrapiType: vi.fn(),
  saveStrapiSettings: vi.fn(),
  disconnectStrapi: vi.fn(),
}));
vi.mock('@/lib/strapi-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/strapi-client')>()),
  ...client,
}));
const role = vi.hoisted(() => ({ canManage: true }));
vi.mock('@/hooks/use-user-role', () => ({ useUserRole: () => role }));
const store = vi.hoisted(() => ({ activeBrandId: 'b1' }));
vi.mock('@/stores/use-brand-store', () => ({
  useBrandStore: () => ({
    activeBrandId: store.activeBrandId,
    brands: [
      { id: 'b1', name: 'Acme' },
      { id: 'b2', name: 'Beta' },
    ],
  }),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => analytics);
const flows = () =>
  analytics.track.mock.calls.filter(([event]) => String(event).startsWith('flow_'));
const openUpgrade = vi.hoisted(() => vi.fn());
const gate = vi.hoisted(() => ({ isLocked: false }));
vi.mock('@/components/providers/upgrade-gate', () => ({
  useUpgradeGate: () => ({
    isLocked: gate.isLocked,
    openUpgrade,
    guard:
      <Args extends unknown[]>(fn: (...args: Args) => unknown, options: { action?: string } = {}) =>
      (...args: Args) =>
        gate.isLocked ? openUpgrade(options.action) : fn(...args),
  }),
}));

// Base UI's Select as a native one, in the order the card draws them.
vi.mock('@/components/ui/select', () => ({
  Select: ({
    items,
    value,
    onValueChange,
  }: {
    items: { value: string; label: string }[];
    value: string | null;
    onValueChange: (value: string) => void;
  }) => (
    <select value={value ?? ''} onChange={(event) => onValueChange(event.target.value)}>
      <option value="" disabled />
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: () => null,
  SelectItem: () => null,
}));

const { StrapiCard } = await import('./strapi-card');

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/**
 * Settings › Integrations › Strapi (Send to CMS #2159; 00730): a brand's
 * site and API token, then the collection type and fields pages go to.
 */

// Every reason the client names has its words: a missing one fails typecheck.
const ERROR_TEXTS: Record<Exclude<StrapiError, 'subscription'>, string> = messages.settings.strapi
  .errors;

const TOKEN = 'a1b2c3d4'.repeat(32);

let container: HTMLDivElement;
let root: Root;

const NO_FIELDS = {
  title: '',
  body: '',
  slug: '',
  excerpt: '',
  metaTitle: '',
  metaDescription: '',
  jsonLd: '',
};
/** Connected, nothing picked yet. */
const CONNECTED: StrapiConnection = {
  status: 'connected',
  siteUrl: 'https://cms.acme.example',
  siteName: 'cms.acme.example',
  version: null,
  typeId: null,
  typeName: null,
  fields: NO_FIELDS,
  liveUrl: null,
  connectedAt: '2026-12-26T10:00:00Z',
  updatedAt: '2026-12-26T10:00:00Z',
};
const READY: StrapiConnection = {
  ...CONNECTED,
  version: 5,
  typeId: 'articles',
  typeName: 'Article',
  fields: { ...NO_FIELDS, title: 'title', body: 'body' },
  liveUrl: 'https://acme.example/blog/{slug}',
};
const ARTICLE: StrapiListedType = {
  id: 'articles',
  name: 'Article',
  drafts: true,
  fields: [
    { id: 'title', type: 'string' },
    { id: 'body', type: 'richtext' },
    { id: 'slug', type: 'uid' },
    { id: 'summary', type: 'text' },
    { id: 'structuredData', type: 'json' },
  ],
};
const TYPES = [ARTICLE, { ...ARTICLE, id: 'notes', name: 'Note', drafts: false }];

let reported: IntegrationReport | null = null;
const reporter = {
  report: (_key: string, report: IntegrationReport | null) => {
    reported = report;
  },
  meta: () => {},
};

async function render() {
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <IntegrationReportContext.Provider value={reporter}>
          <StrapiCard />
        </IntegrationReportContext.Provider>
      </NextIntlClientProvider>,
    );
  });
}
const button = (label: string, within: ParentNode = container) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label);
const click = async (el: Element | undefined) => {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    (el as HTMLElement).click();
  });
};
const field = (label: string) => {
  const name = [...container.querySelectorAll('label')].find((l) => l.textContent === label);
  return container.querySelector<HTMLInputElement>(`[id="${name!.htmlFor}"]`)!;
};
async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const submit = async () => {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};
const remount = async () => {
  act(() => root.unmount());
  root = createRoot(container);
  await render();
};

beforeEach(() => {
  analytics.track.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  role.canManage = true;
  store.activeBrandId = 'b1';
  gate.isLocked = false;
  openUpgrade.mockReset();
  for (const fn of Object.values(client)) fn.mockReset();
  for (const fn of Object.values(toast)) fn.mockReset();
  client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: null });
  client.listStrapiTypes.mockResolvedValue({ ok: true, types: TYPES });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const selects = () => [...container.querySelectorAll('select')];
async function pick(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('StrapiCard', () => {
  it('reports its state to its card on Settings › Integrations', async () => {
    await render();
    expect(reported).toEqual({ state: 'not_connected', label: null, meta: null });
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: CONNECTED });
    await remount();
    expect(reported).toEqual({ state: 'attention', label: 'Pick a collection type', meta: null });
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: READY });
    await remount();
    expect(reported).toEqual({ state: 'connected', label: null, meta: 'cms.acme.example' });
    client.readStrapi.mockResolvedValue({
      ok: true,
      configured: true,
      connection: { ...READY, status: 'auth_failed' },
    });
    await remount();
    expect(reported).toEqual({ state: 'attention', label: 'Token refused', meta: null });
  });

  it('says so on a server that can’t keep a token', async () => {
    client.readStrapi.mockResolvedValue({ ok: true, configured: false, connection: null });
    await render();
    expect(reported).toMatchObject({ state: 'not_configured' });
    expect(container.querySelector('form')).toBeNull();
  });

  it('connects a site with its token, sent once and cleared', async () => {
    client.connectStrapi.mockResolvedValue({ ok: true, connection: CONNECTED });
    await render();
    await type('Strapi address', ' cms.acme.example ');
    await type('API token', ` ${TOKEN} `);
    await submit();
    expect(client.connectStrapi).toHaveBeenCalledWith('b1', {
      siteUrl: 'cms.acme.example',
      token: TOKEN,
    });
    expect(toast.success).toHaveBeenCalledWith('Strapi connected. Pick where pages go.');
    expect(container.textContent).toContain('Where pages go');
    expect(container.innerHTML).not.toContain(TOKEN);
    expect(flows().map(([event]) => event)).toEqual(['flow_started', 'flow_completed']);
  });

  it('says a token in the wrong shape before sending it, and Strapi’s refusal after', async () => {
    await render();
    await type('Strapi address', 'cms.acme.example');
    await type('API token', 'secret-123');
    expect(container.textContent).toContain("That doesn't look like an API token");
    expect(button('Connect')!.disabled).toBe(true);
    client.connectStrapi.mockResolvedValue({ ok: false, code: 'not_strapi' });
    await type('API token', TOKEN);
    await submit();
    expect(toast.error).toHaveBeenCalledWith(ERROR_TEXTS.not_strapi);
  });

  it('picks a collection type, guesses its fields, and saves where pages go', async () => {
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: CONNECTED });
    client.saveStrapiSettings.mockResolvedValue({ ok: true, connection: READY });
    await render();
    expect(button('Save')!.disabled).toBe(true);
    await pick(selects()[0], 'articles');
    // Type, then title, body, slug, excerpt, meta title, meta description, structured data.
    expect(selects().map((s) => s.value)).toEqual([
      'articles',
      'title',
      'body',
      'slug',
      'summary',
      '__none',
      '__none',
      'structuredData',
    ]);
    // Only fields of a kind each part can take are offered.
    expect([...selects()[1].options].map((o) => o.value)).toEqual(['', 'title', 'summary']);
    await type('Live address', 'https://acme.example/blog/{slug}');
    await click(button('Save'));
    expect(client.saveStrapiSettings).toHaveBeenCalledWith('b1', {
      typeId: 'articles',
      fields: {
        ...NO_FIELDS,
        title: 'title',
        body: 'body',
        slug: 'slug',
        excerpt: 'summary',
        jsonLd: 'structuredData',
      },
      liveUrl: 'https://acme.example/blog/{slug}',
    });
    expect(toast.success).toHaveBeenCalledWith('Strapi settings saved');
    expect(container.textContent).toContain(
      'Pages go to cms.acme.example as draft Article entries.',
    );
  });

  it('won’t take a type Strapi would publish from, and says how to change that', async () => {
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: CONNECTED });
    await render();
    await pick(selects()[0], 'notes');
    await type('Live address', 'https://acme.example/blog/{slug}');
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(ERROR_TEXTS.no_drafts);
    expect(selects()).toHaveLength(1);
    expect(button('Save')!.disabled).toBe(true);
  });

  it('takes a typed API name when the token can’t list the types', async () => {
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: CONNECTED });
    client.listStrapiTypes.mockResolvedValue({ ok: true, types: null });
    client.readStrapiType.mockResolvedValueOnce({ ok: false, code: 'unverified' });
    await render();
    expect(selects()).toHaveLength(0);
    await type('API name of the collection type', ' articles ');
    await submit();
    expect(toast.error).toHaveBeenCalledWith(ERROR_TEXTS.unverified);
    client.readStrapiType.mockResolvedValue({ ok: true, type: ARTICLE });
    await submit();
    expect(client.readStrapiType).toHaveBeenLastCalledWith('b1', 'articles');
    expect(
      selects()
        .map((s) => s.value)
        .slice(0, 2),
    ).toEqual(['title', 'body']);
  });

  it('shows members the state without a form', async () => {
    role.canManage = false;
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: CONNECTED });
    await render();
    expect(container.querySelector('form')).toBeNull();
    expect(container.textContent).toContain(
      'an admin or manager still has to pick the collection type',
    );
    expect(client.listStrapiTypes).not.toHaveBeenCalled();
  });

  it('opens the upgrade dialog in a read-only workspace instead of connecting', async () => {
    gate.isLocked = true;
    await render();
    await type('Strapi address', 'cms.acme.example');
    await type('API token', TOKEN);
    await submit();
    expect(openUpgrade).toHaveBeenCalled();
    expect(client.connectStrapi).not.toHaveBeenCalled();
  });

  it('disconnects, after asking', async () => {
    client.readStrapi.mockResolvedValue({ ok: true, configured: true, connection: READY });
    client.disconnectStrapi.mockResolvedValue({ ok: true });
    await render();
    await click(button('Disconnect'));
    await click(button('Disconnect', document.querySelector('[role="dialog"]')!));
    expect(client.disconnectStrapi).toHaveBeenCalledWith('b1');
    expect(toast.success).toHaveBeenCalledWith(
      'Strapi disconnected. Revoke the token in Strapi to stop it working.',
    );
  });

  it('has words for every reason the client names', () => {
    for (const text of Object.values(ERROR_TEXTS)) expect(text).toBeTruthy();
  });
});
