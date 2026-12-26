import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../messages/en.json';
import type { BotConnectionKind, BotConnections } from '@/lib/actions/ai-bots';
import type { TrafficBots, TrafficDateWindow } from '@/lib/actions/traffic';
import { BOT_SITES, sampleBotErrors } from '@/lib/ai-bots';
import { PlanProvider } from '@/components/providers/plan-provider';
import type { PlanId } from '@/config/plans';

/**
 * AI bots reading your site (AT-011, spec §3.7, §7): Starter locked with
 * sample data and Upgrade; where the site runs while nothing is connected;
 * the steps left until the first AI bot; then bot types, pages and the search-bot alert.
 */

const getBotConnections = vi.fn();
const createBotConnection = vi.fn();
const revokeBotConnection = vi.fn();
vi.mock('@/lib/actions/ai-bots', () => ({
  createBotConnection: (...a: unknown[]) => createBotConnection(...a),
  revokeBotConnection: (...a: unknown[]) => revokeBotConnection(...a),
}));
const getTrafficBots = vi.fn();
const getTrafficBotErrors = vi.fn();
vi.mock('@/lib/actions/traffic', () => ({ sendBotErrorToActionCenter: vi.fn() }));
vi.mock('@/lib/traffic-reads', () => ({
  getBotConnections: (...a: unknown[]) => getBotConnections(...a),
  getTrafficBots: (...a: unknown[]) => getTrafficBots(...a),
  getTrafficBotErrors: (...a: unknown[]) => getTrafficBotErrors(...a),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: { href: string }) => <a href={href} {...props} />,
  useRouter: () => ({ push: vi.fn() }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { BotsReportSection } = await import('./_bots-report');

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const WEEK: TrafficDateWindow = { dateFrom: '2026-10-12T09:00:00.000Z' };
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const info = (over: Partial<BotConnections> = {}): BotConnections => ({
  connections: [
    {
      id: 'c1',
      kind: 'cloudflare_worker',
      createdAt: 't',
      lastEventAt: hoursAgo(1),
    },
  ],
  usage: {
    month: '2026-10-01',
    stored: 10,
    counted: 10,
    cappedAt: null,
    cap: 2_000_000,
    raw: 0,
    rawCappedAt: null,
    rawCap: 20_000_000,
  },
  ...over,
});
const report = (over: Partial<TrafficBots> = {}): TrafficBots => ({
  firstDay: '2026-09-01',
  lastSeen: hoursAgo(1),
  types: [
    {
      type: 'training',
      hits: 1200,
      pages: 300,
      lastSeen: hoursAgo(2),
      bots: ['gptbot', 'claudebot'],
    },
    {
      type: 'search',
      hits: 400,
      pages: 120,
      lastSeen: hoursAgo(1),
      bots: ['oai-searchbot'],
    },
  ],
  bots: [],
  pageCount: 14,
  pages: [
    {
      page: '/menu',
      hits: 90,
      trainingLast: hoursAgo(2),
      searchLast: null,
      userLast: hoursAgo(1),
    },
  ],
  uncrawledCount: 3,
  uncrawled: [{ page: '/gifts', citations: 14 }],
  alertState: 'on',
  alertFrom: '2026-09-30',
  since: '2026-10-12',
  ...over,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  createBotConnection.mockReset();
  revokeBotConnection.mockReset().mockResolvedValue({ ok: true });
  Object.values(toast).forEach((fn) => fn.mockReset());
  getBotConnections.mockReset().mockResolvedValue(info());
  getTrafficBots.mockReset().mockResolvedValue(report());
  getTrafficBotErrors.mockReset().mockResolvedValue(sampleBotErrors());
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
});

async function render(canConnect = true, revision = 0, onChanged?: () => void, locale = 'en') {
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
        <BotsReportSection
          brandId="b1"
          dateWindow={WEEK}
          rangeLabel="last 7 days"
          canConnect={canConnect}
          revision={revision}
          onChanged={onChanged}
        />
      </NextIntlClientProvider>,
    );
  });
}

/** On Ansvisor Cloud, on `planId`, whose subscription has ended. */
async function renderOnEndedPlan(planId: PlanId) {
  vi.stubEnv('NEXT_PUBLIC_IS_CLOUD', 'true');
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PlanProvider planId={planId} subscriptionActive={false}>
          <BotsReportSection brandId="b1" dateWindow={WEEK} rangeLabel="last 7 days" canConnect />
        </PlanProvider>
      </NextIntlClientProvider>,
    );
  });
}

/** A fresh section: it reads again. */
async function remount(canConnect = true) {
  act(() => root.unmount());
  root = createRoot(container);
  await render(canConnect);
}

const text = () => container.textContent ?? '';
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
const dialogEl = () => document.querySelector('[role="dialog"]');
const dialog = () => dialogEl()?.textContent ?? '';
/** The dialog's own Get new settings, under its warning. */
const confirm = () =>
  [...dialogEl()!.querySelectorAll('button')].find((b) => b.textContent === 'Get new settings')!;
/** The names of the ways the dialog offers. */
const options = () =>
  [...document.querySelectorAll('[role="radio"] p:first-child')].map((p) =>
    p.textContent?.replace('Recommended', ''),
  );
const made = (kind: BotConnectionKind) => ({
  connection: { id: 'c9', kind, createdAt: '2026-12-26T10:00:00Z', lastEventAt: null },
  secret: 'abot_new_secret',
  endpoint: 'https://api.example/bots/ingest',
  workerScript: 'code',
  workerSecretName: 'ANSVISOR_BOT_SECRET',
});
const rows = () =>
  [...container.querySelectorAll('tbody tr')].map((r) =>
    [...r.querySelectorAll('td')].map((td) => td.textContent),
  );

describe('BotsReportSection', () => {
  it("keeps the new connection's settings up while the page reads the section again", async () => {
    // Not connected yet: where the site runs.
    getBotConnections.mockResolvedValue(info({ connections: [] }));
    getTrafficBots.mockResolvedValue(report({ lastSeen: null }));
    createBotConnection.mockResolvedValue({
      connection: {
        id: 'c9',
        kind: 'cloudflare_worker',
        createdAt: 't',
        lastEventAt: null,
      },
      secret: 'abot_new_secret',
      endpoint: 'https://api.example/bots/ingest',
      workerScript: 'const SECRET = "abot_new_secret";',
      logpushJob: null,
      vercelDrain: null,
    });
    const onChanged = vi.fn();
    await render(true, 0, onChanged);
    const button = (label: string) =>
      [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
    await act(async () => button('Cloudflare').click());
    await act(async () => button('Create connection').click());
    expect(onChanged).toHaveBeenCalled();
    // The page bumps the section's revision: it reads again, and the dialog
    // still shows the secret, once.
    await render(true, 1, onChanged);
    expect(getBotConnections).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("the secret in them isn't shown again");
    expect(document.body.textContent).toContain('abot_new_secret');

    // A read that fails after that keeps it up too.
    getBotConnections.mockResolvedValue({ error: 'failed' });
    await render(true, 2, onChanged);
    expect(getBotConnections).toHaveBeenCalledTimes(3);
    expect(document.body.textContent).toContain('abot_new_secret');
  });

  it('shows the bot types, the pages each type last read, and the search-bot alert', async () => {
    await render();
    expect(getTrafficBots).toHaveBeenCalledWith('b1', WEEK);
    expect(text()).toContain(
      "Growth and above · needs Cloudflare, Vercel, Fastly or your server's logs",
    );
    expect(rows()).toEqual([
      ['Training (GPTBot, ClaudeBot)', '1,200', '300', '2h ago'],
      ['Search index (OAI-SearchBot)', '400', '120', '1h ago'],
      ['/menu', '90', '2h ago', '—', '1h ago'],
    ]);
    expect(text()).toContain(
      "3 pages AI answers cited weren't read by any search bot in the last 30 days",
    );
    expect(text()).toContain('/giftscited 14 times');
    expect(text()).toContain('and 2 more');
    expect(text()).toContain('1 of 14 pages');
  });

  it('says when the alert starts, or that every cited page was read', async () => {
    getTrafficBots.mockResolvedValue(report({ uncrawledCount: null, uncrawled: null }));
    await render();
    expect(text()).toContain('The search-bot alert starts on Sep 30');

    getTrafficBots.mockResolvedValue(report({ uncrawledCount: 0, uncrawled: [] }));
    await remount();
    expect(text()).toContain('Every page AI answers cited in the last 30 days was read');
  });

  it('writes the days in the interface language', async () => {
    getTrafficBots.mockResolvedValue(report({ uncrawledCount: null, uncrawled: null }));
    getBotConnections.mockResolvedValue(
      info({
        connections: [
          { id: 'c1', kind: 'cloudflare_logpush', createdAt: 't', lastEventAt: hoursAgo(30) },
        ],
        usage: {
          month: '2026-10-01',
          stored: 10,
          counted: 10,
          cappedAt: null,
          cap: 2_000_000,
          raw: 20_000_400,
          rawCappedAt: '2026-10-18T09:00:00Z',
          rawCap: 20_000_000,
        },
      }),
    );
    await render(true, 0, undefined, 'tr');
    expect(text()).toContain('The search-bot alert starts on 30 Eyl');
    expect(text()).toContain('Log files paused until 1 Kas:');
  });

  it("pauses the alert while the bot data isn't whole, rather than listing every cited page", async () => {
    getTrafficBots.mockResolvedValue(
      report({ alertState: 'stale', uncrawledCount: null, uncrawled: null }),
    );
    await render();
    expect(text()).toContain('The search-bot alert is paused');
    expect(text()).not.toContain('The search-bot alert starts on');
  });

  it("says why the report stops mid-month once a log sender's raw cap is reached", async () => {
    getBotConnections.mockResolvedValue(
      info({
        connections: [
          {
            id: 'c1',
            kind: 'cloudflare_logpush',
            createdAt: 't',
            lastEventAt: hoursAgo(30),
          },
        ],
        usage: {
          month: '2026-10-01',
          stored: 10,
          counted: 10,
          cappedAt: null,
          cap: 2_000_000,
          raw: 20_000_400,
          rawCappedAt: '2026-10-18T09:00:00Z',
          rawCap: 20_000_000,
        },
      }),
    );
    await render();
    expect(text()).toContain('Log files paused until');
    expect(text()).toContain("this month's log records are used up");
  });

  it('says "last 90 days" for All time, which is what it covers', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <BotsReportSection brandId="b1" dateWindow={{}} rangeLabel="all time" canConnect />
        </NextIntlClientProvider>,
      );
    });
    expect(text()).toContain('last 90 days');
    expect(text()).not.toContain('all time');
  });

  it('locks the report with sample data and Upgrade on Starter', async () => {
    getBotConnections.mockResolvedValue(info({ usage: { ...info().usage, cap: 0 } }));
    await render();
    expect(text()).toContain('The AI bot report comes with the Growth plan.');
    expect(text()).toContain('See where AI bots get stuck');
    expect(text()).toContain('/products/ridge-2-tent');
    expect(container.querySelector('a')?.getAttribute('href')).toBe(
      '/dashboard/settings?tab=billing',
    );
  });

  // A plan that ended reads caps of 0 with noPlan: the plan it was on decides the lock.
  it('shows a workspace whose Growth plan ended its own data, not the locked sample', async () => {
    getBotConnections.mockResolvedValue(
      info({ usage: { ...info().usage, cap: 0, rawCap: 0, noPlan: true } }),
    );
    await renderOnEndedPlan('growth');
    expect(text()).not.toContain('The AI bot report comes with the Growth plan.');
    expect(text()).not.toContain('See where AI bots get stuck');
    expect(container.querySelector('a[href="/dashboard/settings?tab=billing"]')).toBeNull();
    expect(rows()).toEqual([
      ['Training (GPTBot, ClaudeBot)', '1,200', '300', '2h ago'],
      ['Search index (OAI-SearchBot)', '400', '120', '1h ago'],
      ['/menu', '90', '2h ago', '—', '1h ago'],
    ]);
  });

  it('keeps the locked sample and Upgrade for a workspace whose Starter plan ended', async () => {
    getBotConnections.mockResolvedValue(
      info({ usage: { ...info().usage, cap: 0, rawCap: 0, noPlan: true } }),
    );
    await renderOnEndedPlan('starter');
    expect(text()).toContain('The AI bot report comes with the Growth plan.');
    expect(text()).toContain('See where AI bots get stuck');
    expect(text()).toContain('/products/ridge-2-tent');
    expect(container.querySelector('a[href="/dashboard/settings?tab=billing"]')).not.toBeNull();
  });

  describe('with nothing connected', () => {
    beforeEach(() => {
      getBotConnections.mockResolvedValue(info({ connections: [] }));
      getTrafficBots.mockResolvedValue(report({ lastSeen: null, types: [], pages: [] }));
    });

    it('asks where the site runs, and previews sample data', async () => {
      await render();
      expect(text()).toContain('Which AI bots read your site?');
      expect(text()).not.toContain('/products/ridge-2-tent');
      await act(async () => button('Preview with sample data').click());
      expect(text()).toContain('/products/ridge-2-tent');
      expect(text()).toContain('8,420');
      expect(text()).toContain('Sample data: connect Cloudflare');
      expect(text()).toContain('Which AI bots read your site?');
    });

    it('opens only the ways that fit the site, and all of them on request', async () => {
      await render();
      await act(async () => button('Cloudflare').click());
      expect(options()).toEqual(['Cloudflare Worker', 'Cloudflare Logpush']);
      await act(async () => button('Show all ways').click());
      expect(options()).toHaveLength(9);

      await remount();
      await act(async () => button('Google Cloud').click());
      expect(options()).toEqual(['Google Cloud CDN']);
      createBotConnection.mockResolvedValue({ error: 'x' });
      await act(async () => button('Create connection').click());
      expect(createBotConnection).toHaveBeenCalledWith('b1', 'google_cloud_pubsub');
    });

    it("sets WordPress up with its plugin's own steps", async () => {
      createBotConnection.mockResolvedValue(made('log_webhook'));
      await render();
      await act(async () => button('WordPress').click());
      expect(options()).toEqual(['WordPress plugin']);
      await act(async () => button('Create connection').click());
      expect(createBotConnection).toHaveBeenCalledWith('b1', 'log_webhook');
      expect(dialog()).toContain('Settings › Ansvisor AI bots');
      expect(dialog()).toContain('abot_new_secret');
      expect(dialog()).not.toContain('Fluent Bit');
    });

    it('gives a text to send when not sure, to members too', async () => {
      await render(false);
      expect(button('Cloudflare').disabled).toBe(true);
      expect(text()).toContain('Only admins and managers can connect a source.');
      await act(async () => button("I'm not sure").click());
      expect(text()).toContain('Could you tell me where the site runs');
      expect(text()).toContain('/guides/ai-traffic-analytics#connect-ai-bots');
    });
  });

  it('shows where bots get stuck beside the report, each failing on its own', async () => {
    await render();
    expect(getTrafficBotErrors).toHaveBeenCalledWith('b1', WEEK);
    expect(text()).toContain('6 pages failed 155 times.');
    expect(text()).toContain('/menu');

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    getTrafficBotErrors.mockRejectedValue(new Error('boom'));
    await remount();
    expect(text()).toContain("Couldn't load where AI bots get stuck.");
    expect(text()).toContain('/menu');
    quiet.mockRestore();
  });

  describe('while no AI bot has come through a connection', () => {
    const waiting = (kind: BotConnectionKind, id = 'c1', createdAt = '2026-12-03T10:00:00Z') => ({
      id,
      kind,
      createdAt,
      lastEventAt: null,
    });
    beforeEach(() => {
      getBotConnections.mockResolvedValue(info({ connections: [waiting('cloudflare_worker')] }));
      getTrafficBots.mockResolvedValue(report({ lastSeen: null, types: [], pages: [] }));
    });

    it('walks through the newest connection, by its kind, and counts the others', async () => {
      getBotConnections.mockResolvedValue(
        info({
          connections: [
            waiting('cloudflare_worker', 'c1', '2026-12-01T10:00:00Z'),
            waiting('vercel_drain', 'c3', '2026-12-05T10:00:00Z'),
            waiting('cloudflare_logpush', 'c2'),
          ],
        }),
      );
      await render();
      expect(text()).toContain('Vercel Drain · created Dec 5');
      expect(text()).toContain('2 more connections are waiting too.');
      expect(text()).toContain('Check the drain in Vercel');
      expect(text()).not.toContain('Check the Worker in Cloudflare');
      // What is known is that no bot came, not that the site isn't set up.
      expect(text()).toContain('no AI bot has come through it yet');
    });

    it("has step 2's text for every kind of connection", async () => {
      for (const kind of Object.values(BOT_SITES).flat()) {
        getBotConnections.mockResolvedValue(info({ connections: [waiting(kind)] }));
        await remount();
        expect(text()).toContain(messages.traffic.botReport.setup.check[kind].title);
      }
    });

    it('says so when log files are paused, as nothing can arrive until then', async () => {
      const usage = { ...info().usage, raw: 5, rawCap: 5 };
      getBotConnections.mockResolvedValue(info({ connections: [waiting('vercel_drain')], usage }));
      await render();
      expect(text()).toContain('Log files paused until');
      getBotConnections.mockResolvedValue(
        info({
          connections: [waiting('vercel_drain'), waiting('cloudflare_worker', 'c2', '2026-12-09')],
          usage,
        }),
      );
      await remount();
      expect(text()).not.toContain('Log files paused until');
    });

    it('opens the upload alone', async () => {
      await render();
      await act(async () => button('Upload log').click());
      expect(dialog()).toContain('Upload a log file');
      expect(dialog()).not.toContain('Or upload');
      expect(options()).toEqual([]);
    });

    it('replaces the connection only after a warning, the new one first', async () => {
      const order: string[] = [];
      createBotConnection.mockImplementation(async () => {
        order.push('create');
        return made('cloudflare_worker');
      });
      revokeBotConnection.mockImplementation(async () => {
        order.push('revoke');
        return { ok: true };
      });
      const onChanged = vi.fn();
      await render(true, 0, onChanged);
      await act(async () => button('Get new settings').click());
      expect(dialog()).toContain('they stop working');
      expect(createBotConnection).not.toHaveBeenCalled();
      await act(async () => confirm().click());
      expect(createBotConnection).toHaveBeenCalledWith('b1', 'cloudflare_worker');
      expect(revokeBotConnection).toHaveBeenCalledWith('b1', 'c1');
      expect(order).toEqual(['create', 'revoke']);
      expect(dialog()).toContain('abot_new_secret');
      expect(onChanged).toHaveBeenCalled();
      // The page reads again: the new settings stay up.
      await render(true, 1, onChanged);
      expect(dialog()).toContain('abot_new_secret');
    });

    it('leaves the old connection when a new one fails, and says when it stays open', async () => {
      createBotConnection.mockResolvedValueOnce({ error: 'Server error: 500', status: 500 });
      await render();
      await act(async () => button('Get new settings').click());
      await act(async () => confirm().click());
      expect(revokeBotConnection).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalled();

      createBotConnection.mockResolvedValue(made('cloudflare_worker'));
      revokeBotConnection.mockResolvedValue({ error: 'Server error: 500' });
      await act(async () => confirm().click());
      expect(dialog()).toContain("the old one couldn't be closed");
      expect(dialog()).toContain('abot_new_secret');
    });

    it('replaces nothing once a bot has come through it, or when it is gone', async () => {
      await render();
      await act(async () => button('Get new settings').click());
      getBotConnections.mockResolvedValue(info());
      await act(async () => confirm().click());
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('so it works'));

      getBotConnections.mockResolvedValue(info({ connections: [waiting('cloudflare_worker')] }));
      await remount();
      await act(async () => button('Get new settings').click());
      getBotConnections.mockResolvedValue(info({ connections: [] }));
      await act(async () => confirm().click());
      expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('already closed'));
      expect(createBotConnection).not.toHaveBeenCalled();
      expect(revokeBotConnection).not.toHaveBeenCalled();
    });

    it('keeps members from new settings and the upload, and says why', async () => {
      await render(false);
      expect(button('Get new settings').disabled).toBe(true);
      expect(button('Upload log').disabled).toBe(true);
      expect(text()).toContain('Only admins and managers can connect a source.');
    });
  });

  it('leads back to the setup while it waits, for admins and managers', async () => {
    getBotConnections.mockResolvedValue(
      info({
        connections: [{ id: 'c1', kind: 'cloudflare_worker', createdAt: 't', lastEventAt: null }],
      }),
    );
    getTrafficBots.mockResolvedValue(
      report({ firstDay: null, lastSeen: null, types: [], pages: [], pageCount: 0 }),
    );
    const manage = () =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === 'Manage')!;

    await render(false);
    expect(manage().disabled).toBe(true);

    await render();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => manage().click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Waiting for the first request',
    );
  });

  it('says when the range had no bot, and when the report failed', async () => {
    getTrafficBots.mockResolvedValue(report({ types: [], pages: [] }));
    await render();
    expect(text()).toContain('No AI bot read your site in this range.');

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    getTrafficBots.mockRejectedValue(new Error('boom'));
    await remount();
    expect(text()).toContain("Couldn't load the AI bot report.");
    quiet.mockRestore();
  });
});
