import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en.json';
import type {
  FaqItem,
  FaqPageList,
  FaqPageRow,
  FaqSet,
  FaqSetStatus,
} from '@/lib/content/faqs-client';

/**
 * Content › FAQs (#3867): pages are picked, their questions approved, the
 * answers checked and sent as drafts. Nothing is answered or sent before the
 * person says so, and a page's result waits for its 30 days.
 */

const api = vi.hoisted(() => ({
  listFaqPages: vi.fn(),
  addFaqPage: vi.fn(),
  addFaqPages: vi.fn(),
  countFaqQuestions: vi.fn(),
  readFaqCounts: vi.fn(),
  listFaqSets: vi.fn(),
  suggestFaqs: vi.fn(),
  discardFaqs: vi.fn(),
  editFaqQuestion: vi.fn(),
  removeFaqQuestion: vi.fn(),
  addFaqSpare: vi.fn(),
  pinFaqQuestion: vi.fn(),
  editFaqAnswer: vi.fn(),
  writeFaqAnswer: vi.fn(),
  approveFaqs: vi.fn(),
  sendFaqs: vi.fn(),
  checkFaqsLive: vi.fn(),
  downloadFaqs: vi.fn(),
  readFaqTargets: vi.fn(),
  readFaqResults: vi.fn(),
}));
vi.mock('@/lib/content/faqs-client', async (load) => ({ ...(await load<object>()), ...api }));
const role = vi.hoisted(() => ({ canManage: true }));
vi.mock('@/hooks/use-user-role', () => ({ useUserRole: () => role }));
let remaining = 16;
vi.mock('@/lib/actions/content', () => ({
  getContentUsage: vi.fn(async () => ({
    periodEnd: '2027-01-14T00:00:00Z',
    opportunities: {
      used: 50 - remaining,
      limit: 50,
      remaining,
      perRequest: 5,
      faqs: { used: 1, pages: 3 },
      faqPagesPerContent: 3,
    },
  })),
}));
vi.mock('@/stores/use-brand-store', () => ({
  useBrandStore: (pick: (s: object) => unknown) => pick({ activeBrandId: 'b1' }),
}));
vi.mock('@/components/content/content-header', () => ({ ContentHeader: () => null }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));

import ContentFaqsPage from './page';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const t = messages.content.faqs;
const ok = <T,>(value: T) => ({ ok: true as const, value });
const page = {
  id: 'p1',
  url: 'https://brewline.example/products/house-blend',
  name: 'House Blend',
  type: 'product' as const,
  existing: 0,
};
const item = (id: string, over: Partial<FaqItem> = {}): FaqItem => ({
  id,
  kind: 'chosen',
  position: 0,
  question: `Question ${id}?`,
  sources: [{ type: 'page' }],
  needsInfo: false,
  pinned: false,
  answer: null,
  answerState: 'none',
  answerSource: null,
  ...over,
});
const set = (status: FaqSetStatus, items: FaqItem[], over: Partial<FaqSet> = {}): FaqSet => ({
  id: 's1',
  status,
  error: null,
  target: null,
  externalUrl: null,
  jsonLdSent: null,
  downloadedAt: null,
  sentAt: null,
  publishedAt: null,
  page,
  items,
  ...over,
});

const row = (over: Partial<FaqPageRow> = {}): FaqPageRow => ({
  ...page,
  status: null,
  setId: null,
  publishedSetId: null,
  ...over,
});
const rowsOf = (n: number, over: Partial<FaqPageRow> = {}) =>
  Array.from({ length: n }, (_, i) =>
    row({ id: null, url: `${page.url}-${i}`, name: `Blend ${i}`, ...over }),
  );
const pagesList = (rows: FaqPageRow[], over: Partial<FaqPageList> = {}): FaqPageList => ({
  rows,
  total: rows.length,
  pageSize: 50,
  site: 'brewline.example',
  hasCatalog: true,
  sitemap: null,
  counts: {
    all: rows.length,
    noFaq: rows.filter((x) => x.existing === 0).length,
    unread: rows.filter((x) => x.existing === null).length,
    product: rows.length,
    category: 0,
    service: 0,
  },
  ...over,
});

/** The browser's word on which rows are on screen, said by the test. */
let watching: { seen: (elements: Element[]) => void; rows: Element[] } | null = null;
class FakeObserver {
  private rows: Element[] = [];
  constructor(callback: IntersectionObserverCallback) {
    watching = {
      rows: this.rows,
      seen: (elements) =>
        callback(
          elements.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
          this as unknown as IntersectionObserver,
        ),
    };
  }
  observe(el: Element) {
    this.rows.push(el);
  }
  disconnect() {
    watching = null;
  }
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  role.canManage = true;
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  watching = null;
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  for (const fn of Object.values(api)) fn.mockResolvedValue(ok({}));
  api.readFaqCounts.mockResolvedValue(ok({ counts: {} }));
  api.countFaqQuestions.mockResolvedValue(ok({ counts: {} }));
  api.readFaqTargets.mockResolvedValue(ok({ targets: { s1: 'webflow' } }));
  api.listFaqPages.mockResolvedValue(ok(pagesList([row()])));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function open(query = '') {
  window.history.replaceState(null, '', `/dashboard/content/faqs${query}`);
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ContentFaqsPage />
      </NextIntlClientProvider>,
    );
  });
  await act(async () => {});
}
const button = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;
const click = (el: HTMLElement) => act(async () => el.click());

describe('Content › FAQs', () => {
  it('suggests questions for the ticked pages, and only then', async () => {
    api.listFaqSets.mockResolvedValue(ok({ sets: [] }));
    api.suggestFaqs.mockResolvedValue(ok({ started: 1, reopened: 0, busy: 0 }));
    await open();
    expect(container.textContent).toContain('House Blend');
    expect(button(t.pages.suggest).disabled).toBe(true);
    await click(container.querySelector<HTMLElement>('[aria-label="Select House Blend"]')!);
    await click(button(t.pages.suggest));
    expect(api.suggestFaqs).toHaveBeenCalledWith('b1', [{ url: page.url, type: 'product' }]);
    expect(window.location.search).toContain('step=questions');
  });

  it('says whose pages these are, how many, and how many of each kind', async () => {
    api.listFaqPages.mockResolvedValue(
      ok(
        pagesList([row()], {
          counts: { all: 1066, noFaq: 21, unread: 0, product: 1031, category: 15, service: 20 },
        }),
      ),
    );
    await open();
    expect(container.textContent).toContain('1,066 pages on brewline.example');
    expect(container.textContent).toContain(t.pages.fromCatalog);
    expect(container.textContent).toContain('21 have no FAQ');
    await click(button(`${t.pages.noFaq}21`));
    expect(api.listFaqPages).toHaveBeenLastCalledWith(
      'b1',
      expect.objectContaining({ view: 'noFaq', offset: 0 }),
    );
  });

  it('never gives pages it has not read as pages without a FAQ', async () => {
    api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(3, { existing: null }))));
    await open();
    expect(container.textContent).toContain('0 without a FAQ so far, 3 not checked yet');
    expect(container.textContent).not.toContain(t.pages.noFaqYet);
  });

  it('hides the three steps for good', async () => {
    await open();
    expect(container.textContent).toContain(t.intro.pick.title);
    await click(button(t.intro.hide));
    expect(container.textContent).not.toContain(t.intro.pick.title);
    act(() => root.unmount());
    root = createRoot(container);
    await open();
    expect(container.textContent).not.toContain(t.intro.pick.title);
  });

  it('asks for the rows a page chosen before, and goes on from there', async () => {
    window.localStorage.setItem('ansvisor.faqs.pageSize', '100');
    api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(100), { total: 240, pageSize: 100 })));
    await open();
    expect(api.listFaqPages).toHaveBeenLastCalledWith(
      'b1',
      expect.objectContaining({ pageSize: 100, offset: 0 }),
    );
    await click(button(messages.common.pager.next));
    expect(api.listFaqPages).toHaveBeenLastCalledWith(
      'b1',
      expect.objectContaining({ pageSize: 100, offset: 100 }),
    );
  });

  it('stays on the next page when it is opened right away', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(50), { total: 120 })));
    await open();
    await click(button(messages.common.pager.next));
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    vi.useRealTimers();
    expect(api.listFaqPages).toHaveBeenLastCalledWith(
      'b1',
      expect.objectContaining({ offset: 50 }),
    );
  });

  it('says the most that can be picked when it is reached, before anything is sent', async () => {
    api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(60))));
    await open();
    await click(button(t.pages.selectAll));
    expect(container.textContent).toContain('50 pages selected');
    expect(container.textContent).toContain(t.pages.most);
    expect(button('Select Blend 55').disabled).toBe(true);
    await click(button(t.pages.selectAll));
    expect(container.textContent).toContain('0 pages selected');
  });

  it('says what put a page where it is, and nothing when nothing is measured', async () => {
    const [a, b, c, d] = rowsOf(4);
    api.listFaqPages.mockResolvedValue(
      ok(
        pagesList([
          { ...a, reason: { kind: 'citations', count: 4 } },
          { ...b, reason: { kind: 'visits', count: 1 } },
          { ...c, reason: { kind: 'views', count: 1200 } },
          { ...d, reason: null },
        ]),
      ),
    );
    await open();
    const lines = [...container.querySelectorAll('[data-url]')].map((el) => el.textContent);
    expect(lines[0]).toContain(t.pages.reasons.citations);
    expect(lines[1]).toContain('1 visit');
    expect(lines[2]).toContain('1,200 Google views');
    expect(lines[3]).not.toContain('·');
  });

  describe('Pick 10 for me', () => {
    const pick = () => click(button('Pick 10 for me'));
    const ticked = () =>
      [...container.querySelectorAll('[data-url]')]
        .filter((el) => el.querySelector('[aria-checked="true"]'))
        .map((el) => el.querySelector('p')!.textContent);

    it('ticks the first ten that can have a FAQ, and starts nothing', async () => {
      const rows = rowsOf(14);
      rows[1] = { ...rows[1], existing: 3 };
      rows[2] = { ...rows[2], status: 'review', setId: 's2' };
      rows[3] = { ...rows[3], existing: null };
      api.listFaqPages.mockResolvedValue(ok(pagesList(rows)));
      await open();
      await pick();
      expect(ticked()).toEqual([0, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => `Blend ${i}`));
      expect(container.textContent).toContain('10 pages selected');
      expect(api.listFaqPages).toHaveBeenCalledTimes(1);
      expect(api.suggestFaqs).not.toHaveBeenCalled();
    });

    it('picks from what is filtered, from its first page', async () => {
      const rows = rowsOf(120, { type: 'category' });
      api.listFaqPages.mockImplementation(
        async (_brand: string, { offset, pageSize }: { offset: number; pageSize: number }) =>
          ok(pagesList(rows.slice(offset, offset + pageSize), { total: 120 })),
      );
      await open();
      await click(button(`${t.types.category}0`));
      await click(button(messages.common.pager.next));
      await vi.waitFor(() => expect(container.textContent).toContain('Blend 50'));
      await pick();
      expect(api.listFaqPages).toHaveBeenCalledWith(
        'b1',
        expect.objectContaining({ view: 'category', offset: 0, pageSize: 1000 }),
      );
      await vi.waitFor(() => expect(container.textContent).toContain('10 pages selected'));
      expect(ticked()).toEqual(rows.slice(0, 10).map((r) => r.name));
    });

    describe('before the list it asks for is there', () => {
      const products = rowsOf(12);
      const services = Array.from({ length: 12 }, (_, i) =>
        row({ id: null, url: `https://brewline.example/services/${i}`, name: `Repair ${i}` }),
      );
      type Asked = { view: string; search: string; pageSize: number };
      const isService = (o: Asked) => o.view === 'service' || o.search === 'repair';
      /** The list on screen never catches up; the button's own request is answered by `release`. */
      let release: () => void;
      beforeEach(() => {
        const answered = new Promise<void>((resolve) => (release = resolve));
        api.listFaqPages.mockImplementation(async (_brand: string, asked: Asked) => {
          if (asked.pageSize === 1000) await answered;
          else if (isService(asked)) await new Promise(() => {});
          return ok(pagesList(isService(asked) ? services : products));
        });
      });
      const suggested = async () => {
        api.listFaqSets.mockResolvedValue(ok({ sets: [] }));
        api.suggestFaqs.mockResolvedValue(ok({ started: 10, reopened: 0, busy: 0 }));
        await click(button(t.pages.suggest));
        return (api.suggestFaqs.mock.calls[0][1] as { url: string }[]).map((p) => p.url);
      };
      const type = (value: string) =>
        act(async () => {
          const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
            input,
            value,
          );
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
      const first = services.slice(0, 10).map((r) => r.url);

      it('picks from the filter just chosen, not from the old list', async () => {
        await open();
        await click(button(`${t.types.service}0`));
        await pick();
        expect(container.textContent).toContain('0 pages selected');
        await act(async () => release());
        expect(await suggested()).toEqual(first);
      });

      it('picks from the words just typed', async () => {
        await open();
        await type('repair');
        await pick();
        await act(async () => release());
        expect(await suggested()).toEqual(first);
      });

      it('ticks nothing when the filter changed since the click', async () => {
        await open();
        await click(button(`${t.types.service}0`));
        await pick();
        await click(button(`${t.types.all}12`));
        await act(async () => release());
        expect(container.textContent).toContain('0 pages selected');
      });
    });

    it('takes the few there are, and says so when there is none', async () => {
      api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(3))));
      await open();
      await pick();
      expect(container.textContent).toContain('3 pages selected');
      act(() => root.unmount());
      root = createRoot(container);
      api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(3, { existing: 2 }))));
      await open();
      await pick();
      expect(toast.info).toHaveBeenCalledWith(t.pages.pickNone);
    });

    it('is not there for a person who cannot manage content', async () => {
      role.canManage = false;
      await open();
      expect(container.textContent).not.toContain('Pick 10 for me');
    });
  });

  describe('counting the questions pages have', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => void vi.useRealTimers());
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)));

    it('reads only the pages on screen, 25 at a time, and moves no row', async () => {
      const rows = rowsOf(100, { existing: null });
      api.listFaqPages.mockResolvedValue(ok(pagesList(rows)));
      api.countFaqQuestions.mockImplementation(async (_brand: string, urls: string[]) =>
        ok({ counts: Object.fromEntries(urls.map((url, i) => [url, i % 2 ? 3 : 0])) }),
      );
      await open();
      await settle();
      expect(api.countFaqQuestions).not.toHaveBeenCalled();
      const names = () =>
        [...container.querySelectorAll('[data-url]')].map((el) => el.getAttribute('data-url'));
      const before = names();
      act(() => watching!.seen(watching!.rows.slice(0, 30)));
      await settle();
      expect(api.countFaqQuestions.mock.calls.map(([, urls]) => urls.length)).toEqual([25, 5]);
      expect(names()).toEqual(before);
      expect(container.textContent).toContain('16 without a FAQ so far, 70 not checked yet');
    });

    it('stops at a refusal', async () => {
      api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(60, { existing: null }))));
      api.countFaqQuestions.mockResolvedValue({ ok: false, code: 'busy' });
      await open();
      act(() => watching!.seen(watching!.rows));
      await settle();
      expect(api.countFaqQuestions).toHaveBeenCalledTimes(1);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('reads nothing for a person who cannot manage content', async () => {
      role.canManage = false;
      api.listFaqPages.mockResolvedValue(ok(pagesList(rowsOf(3, { existing: null }))));
      await open();
      await settle();
      expect(watching).toBeNull();
      expect(api.countFaqQuestions).not.toHaveBeenCalled();
    });
  });

  it('says that a large sitemap holds more, with a total only when it is known', async () => {
    const sitemap = { kept: 5000, listed: null };
    api.listFaqPages.mockResolvedValue(ok(pagesList([row()], { sitemap })));
    await open();
    const note = () => container.querySelector('[role="note"]')!.textContent;
    expect(note()).toContain('keeps 5,000 addresses from your sitemap, and your sitemap has more');
    act(() => root.unmount());
    root = createRoot(container);
    api.listFaqPages.mockResolvedValue(
      ok(pagesList([row()], { sitemap: { ...sitemap, listed: 12_000 } })),
    );
    await open();
    expect(note()).toContain('about 12,000 addresses');
  });

  describe('adding addresses', () => {
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    const press = async (name: string) =>
      click([...dialog().querySelectorAll('button')].find((b) => b.textContent === name)!);
    const paste = async (value: string) => {
      const all = [...container.querySelectorAll('button')];
      await click(all.find((b) => b.textContent?.includes('Add address'))!);
      const box = dialog().querySelector('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
          box,
          value,
        );
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    it('adds one as before, and picks it', async () => {
      api.addFaqPage.mockResolvedValue(ok({ page: { url: page.url, name: 'x', type: 'product' } }));
      await open();
      await paste(page.url);
      await press('Add');
      expect(api.addFaqPage).toHaveBeenCalledWith('b1', page.url, 'product');
      expect(dialog()).toBeNull();
      expect(container.textContent).toContain('1 page selected');
    });

    it('adds a list, says what became of each, and picks 50 at most', async () => {
      const pages = Array.from({ length: 60 }, (_, i) => ({
        url: `${page.url}/${i}`,
        name: `${i}`,
        type: 'category',
      }));
      const refused = [{ url: 'https://other.example/a', code: 'other_site' }];
      api.addFaqPages.mockResolvedValue(ok({ added: 58, repeated: 2, refused, pages }));
      await open();
      await paste([...pages.map((p) => p.url), refused[0].url].join(', '));
      expect(dialog().textContent).toContain('61 addresses');
      await press('Add');
      expect(api.addFaqPages.mock.calls[0][1]).toHaveLength(61);
      expect(api.addFaqPages.mock.calls[0][2]).toBeUndefined();
      const text = dialog().textContent;
      expect(text).toContain('58 pages added');
      expect(text).toContain('2 were repeats or in the list already');
      expect(text).toContain('https://other.example/aThis page isn');
      await press('Done');
      expect(dialog()).toBeNull();
      expect(container.textContent).toContain('50 pages selected');
    });

    it('sends no more than 200', async () => {
      await open();
      await paste(Array.from({ length: 201 }, (_, i) => `${page.url}/${i}`).join('\n'));
      expect(dialog().textContent).toContain('Up to 200 at a time. There are 201 here.');
      await press('Add');
      expect(api.addFaqPages).not.toHaveBeenCalled();
    });
  });

  it('names the page, marks what it cannot answer, and approves on a click', async () => {
    api.listFaqSets.mockResolvedValue(
      ok({
        sets: [
          set('review', [
            item('a', {
              needsInfo: true,
              sources: [{ type: 'google', volume: 1900 }, { type: 'gsc' }],
            }),
            item('b', { kind: 'spare' }),
          ]),
        ],
      }),
    );
    api.approveFaqs.mockResolvedValue(ok({ approved: 1 }));
    await open('?step=questions');
    expect(container.querySelector('h2')!.textContent).toBe('House Blend');
    // Search Console's chip has no number: impressions aren't a volume.
    expect(container.textContent).toContain('1,900 a monthGoogle Search Console');
    expect(container.textContent).toContain(t.sources.page);
    expect(container.textContent).toContain(t.questions.needsInfo);
    expect(container.textContent).toContain('Uses 1 of your 16 content pieces left this month');
    expect(container.textContent).not.toContain('Resets');
    expect(api.approveFaqs).not.toHaveBeenCalled();
    await click(button(t.questions.approve));
    expect(api.approveFaqs).toHaveBeenCalledWith('b1', ['s1']);
  });

  it('says when the content allowance renews once it is used up', async () => {
    api.listFaqSets.mockResolvedValue(ok({ sets: [set('review', [item('a')])] }));
    remaining = 0;
    await open('?step=questions');
    remaining = 16;
    expect(container.textContent).toContain(
      '0 content pieces left this month\u00a0· Resets Jan 14',
    );
  });

  it('puts a page’s questions aside', async () => {
    api.listFaqSets.mockResolvedValue(ok({ sets: [set('review', [item('a')])] }));
    await open('?step=questions');
    api.listFaqSets.mockResolvedValue(ok({ sets: [] }));
    await click(button(t.questions.discard));
    expect(api.discardFaqs).toHaveBeenCalledWith('b1', 's1');
    expect(container.textContent).toContain(t.questions.empty);
  });

  it('asks for a missing fact, says it goes as a draft, and sends on a click', async () => {
    api.listFaqSets.mockResolvedValue(
      ok({
        sets: [
          set('ready', [
            item('a', { answer: 'It is light.', answerState: 'ready', answerSource: 'page' }),
            item('b', { answerState: 'needed' }),
          ]),
        ],
      }),
    );
    api.sendFaqs.mockResolvedValue(ok({ sending: 1 }));
    await open('?step=answers');
    expect(container.textContent).toContain('It is light.');
    expect(container.textContent).toContain(t.answers.needed);
    expect(container.textContent).toContain(t.answers.asDraft);
    expect(container.textContent).toContain(t.goesTo.webflow);
    await click(button(t.answers.send));
    expect(api.sendFaqs).toHaveBeenCalledWith('b1', ['s1']);
  });

  it('offers the download alone where no site takes a draft', async () => {
    api.readFaqTargets.mockResolvedValue(ok({ targets: { s1: null } }));
    api.listFaqSets.mockResolvedValue(
      ok({ sets: [set('ready', [item('a', { answer: 'Yes.', answerState: 'ready' })])] }),
    );
    await open('?step=answers');
    expect(container.textContent).toContain(t.goesTo.none);
    expect(button(t.download)).toBeTruthy();
    expect(button(t.answers.send)).toBeUndefined();
  });

  it('says when the results come until 30 days have passed', async () => {
    api.listFaqSets.mockResolvedValue(
      ok({
        sets: [
          set('published', [item('a', { answer: 'Yes.', answerState: 'ready' })], {
            publishedAt: '2026-12-20T10:00:00Z',
          }),
        ],
      }),
    );
    api.readFaqResults.mockResolvedValue(
      ok({ publishedAt: '2026-12-20T10:00:00Z', days: 30, readyOn: '2027-01-20', results: null }),
    );
    await open('?step=result&set=s1');
    expect(container.textContent).toContain('when 30 days have passed');
    expect(container.textContent).not.toContain(t.metrics.citations);
  });

  it('gives a person who cannot manage content nothing to press', async () => {
    role.canManage = false;
    api.listFaqSets.mockResolvedValue(ok({ sets: [set('review', [item('a')])] }));
    await open('?step=questions');
    expect(container.textContent).toContain('Question a?');
    expect(button(t.questions.approve)).toBeUndefined();
    expect(button(t.questions.approveAll)).toBeUndefined();
  });
});
