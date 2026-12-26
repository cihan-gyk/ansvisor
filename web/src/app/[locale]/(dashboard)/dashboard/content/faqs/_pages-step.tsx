'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { InfoTip } from '@/components/settings/info-tip';
import { PAGE_SIZE_OPTIONS, TablePager, usePageSize } from '@/components/table-pager';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { LoadingDots } from '@/components/ui/loading-dots';
import { SEGMENT_OFF, SEGMENT_ON } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { useUpgradeGate } from '@/components/providers/upgrade-gate';
import {
  FAQ_CHOSEN,
  FAQ_PAGE_TYPES,
  FAQ_SPARES,
  MAX_FAQ_PAGES,
  listFaqPages,
  suggestFaqs,
  type FaqPageList,
  type FaqPageRow,
  type FaqPageView,
} from '@/lib/content/faqs-client';
import { cn } from '@/lib/utils';
import { AddDialog } from './_add-dialog';
import { StatePill, TypePill, TypeTile, useFaqsFailure } from './_parts';
import { stepOf, type StepProps } from './_steps';
import { useLiveCounts } from './_use-live-counts';

type Picked = Pick<FaqPageRow, 'url' | 'type'>;
/** A page with a set in the works, or published, is opened, not picked. */
const pickable = (row: FaqPageRow) => row.status === null || row.status === 'failed';

/** Pages "Pick 10 for me" ticks. */
const PICK = 10;
/** The pages it looks through when the ones loaded hold too few. */
const PICK_FROM = 1000;

const VIEWS: readonly FaqPageView[] = ['all', 'noFaq', ...FAQ_PAGE_TYPES];

/** Names a list: whose pages, which filter and which search. */
const listKey = (brandId: string, view: FaqPageView, words: string) =>
  JSON.stringify([brandId, view, words]);

/** Step 1: the brand's product, category and service pages, to ask questions for. */
export function PagesStep({ brandId, canManage, go, onChange }: StepProps) {
  const t = useTranslations('content.faqs');
  const tActions = useTranslations('readOnly.actions');
  const format = useFormatter();
  const fail = useFaqsFailure();
  const { guard, isLocked } = useUpgradeGate();
  const [view, setView] = useState<FaqPageView>('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = usePageSize('ansvisor.faqs.pageSize', PAGE_SIZE_OPTIONS[0]);
  const [turn, setTurn] = useState(0);
  const [list, setList] = useState<(FaqPageList & { page: number; of: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Map<string, Picked>>(new Map());
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  /** What the person asked to see; the list is of it once it is loaded (`list.of`). */
  const words = search.trim();
  const wanted = listKey(brandId, view, words);
  const wantedNow = useRef(wanted);
  useEffect(() => {
    wantedNow.current = wanted;
  }, [wanted]);

  useEffect(() => {
    if (words === query) return;
    const timer = setTimeout(() => {
      setQuery(words);
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [words, query]);

  useEffect(() => {
    let live = true;
    const offset = page * pageSize;
    void listFaqPages(brandId, { view, search: query, offset, pageSize }).then((result) => {
      if (!live) return;
      setFailed(!result.ok);
      if (result.ok) setList({ ...result.value, page, of: listKey(brandId, view, query) });
    });
    return () => {
      live = false;
    };
  }, [brandId, view, query, page, pageSize, turn]);

  const read = useLiveCounts({
    brandId,
    rows: list?.rows,
    enabled: canManage && !isLocked,
    listRef,
  });
  /** The whole list's numbers, with what was read since it was loaded. */
  const counts = useMemo(() => {
    if (!list) return null;
    let { noFaq, unread } = list.counts;
    for (const row of list.rows) {
      const now = read[row.url];
      if (now === undefined || row.publishedSetId) continue;
      if (row.existing === null) unread -= 1;
      noFaq += Number(now === 0) - Number(row.existing === 0);
    }
    return { ...list.counts, noFaq, unread };
  }, [list, read]);

  const toggle = useCallback((rows: FaqPageRow[], on: boolean) => {
    setPicked((now) => {
      const next = new Map(now);
      for (const row of rows) {
        if (!on) next.delete(row.url);
        else if (next.size < MAX_FAQ_PAGES) next.set(row.url, { url: row.url, type: row.type });
      }
      return next;
    });
  }, []);
  /** Ticks the first pages of what is filtered that aren't known to have a FAQ. It asks for nothing. */
  async function pickFirst() {
    if (!list) return;
    const first = (rows: FaqPageRow[]) =>
      rows.filter((r) => pickable(r) && !((read[r.url] ?? r.existing) || 0)).slice(0, PICK);
    // Right after a filter or a search the list on screen is still the old one.
    const onScreen = list.of === wanted && list.page === 0;
    let rows = onScreen ? first(list.rows) : [];
    if (!onScreen || (rows.length < PICK && list.total > list.rows.length)) {
      setPicking(true);
      const result = await listFaqPages(brandId, {
        view,
        search: words,
        offset: 0,
        pageSize: PICK_FROM,
      });
      setPicking(false);
      // Another filter or search since the click: these aren't its pages.
      if (wantedNow.current !== wanted) return;
      if (!result.ok) return fail(result);
      rows = first(result.value.rows);
    }
    if (!rows.length) return void toast.info(t('pages.pickNone'));
    toggle(rows, true);
    if (page > 0) {
      setPage(0);
      cardRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }
  const openSet = useCallback(
    (row: FaqPageRow) => row.status && row.setId && go(stepOf(row.status), row.setId),
    [go],
  );

  const start = guard(
    async () => {
      setStarting(true);
      const result = await suggestFaqs(brandId, [...picked.values()]);
      setStarting(false);
      if (!result.ok) return fail(result);
      onChange();
      go('questions');
    },
    { action: tActions('faqs') },
  );

  const full = picked.size >= MAX_FAQ_PAGES;
  const free = list?.rows.filter(pickable) ?? [];
  const onHere = free.filter((r) => picked.has(r.url)).length;
  const allOn = free.length > 0 && onHere === free.length;

  return (
    <div className="space-y-4">
      <Intro />
      {/* Clipped, not hidden: a hidden overflow would hold the sticky bar in the card. */}
      <Card ref={cardRef} className="scroll-mt-6 gap-0 overflow-clip py-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3">
          <div className="min-w-0 flex-1 basis-72">
            {list && counts ? (
              <>
                <h2 className="truncate text-[15px] font-semibold">
                  {list.site
                    ? t('pages.title', { count: counts.all, site: list.site })
                    : t('pages.titleNoSite', { count: counts.all })}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {t(list.hasCatalog ? 'pages.fromCatalog' : 'pages.fromSite')}
                  {counts.all > 0 && (
                    <>
                      {'\u00a0· '}
                      {counts.unread > 0
                        ? t('pages.noFaqSoFar', { count: counts.noFaq, unread: counts.unread })
                        : t('pages.withoutFaq', { count: counts.noFaq })}
                      {counts.unread > 0 && (
                        <InfoTip
                          className="ms-1"
                          label={t('pages.unreadLabel')}
                          text={t('pages.unreadHint')}
                        />
                      )}
                    </>
                  )}
                </p>
              </>
            ) : (
              <div className="space-y-1.5 py-0.5">
                <Skeleton className="h-5 w-56" />
                <Skeleton className="h-4 w-72 max-w-full" />
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('pages.search')}
              aria-label={t('pages.search')}
              className="w-44"
            />
            {canManage && (
              <Button
                variant="outline"
                onClick={guard(() => setAdding(true), { action: tActions('faqs') })}
              >
                <Plus aria-hidden />
                {t('pages.add')}
              </Button>
            )}
          </div>
        </div>
        {list?.sitemap && (
          <p
            role="note"
            className="mx-4 mt-3 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            {list.sitemap.listed !== null
              ? t('pages.sitemapOf', { kept: list.sitemap.kept, listed: list.sitemap.listed })
              : t('pages.sitemapMore', { kept: list.sitemap.kept })}
          </p>
        )}
        <div className="flex flex-wrap items-start gap-2 border-b px-4 py-3">
          {canManage && (
            <Checkbox
              aria-label={t('pages.selectAll')}
              className="mt-1.5"
              checked={allOn}
              disabled={!free.length || (full && !onHere)}
              // At the most, a click takes the ones here back out.
              onCheckedChange={() => toggle(free, !allOn && !full)}
            />
          )}
          <div
            role="group"
            aria-label={t('pages.filter')}
            className="flex min-w-0 flex-1 basis-72 flex-wrap gap-0.5"
          >
            {VIEWS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => {
                  setView(value);
                  setPage(0);
                }}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 text-[13px] font-medium whitespace-nowrap',
                  view === value ? SEGMENT_ON : SEGMENT_OFF,
                )}
              >
                {value === 'all'
                  ? t('types.all')
                  : value === 'noFaq'
                    ? t('pages.noFaq')
                    : t(`types.${value}`)}
                {counts && (
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {format.number(counts[value])}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1.5">
            {canManage && (
              <Button
                variant="outline"
                size="sm"
                disabled={!list?.total || full || picking}
                onClick={() => void pickFirst()}
              >
                {picking && <LoadingDots />}
                {t('pages.pickFirst', { count: PICK })}
              </Button>
            )}
            <InfoTip
              label={t('pages.orderLabel')}
              text={[t('pages.orderHint'), ...(canManage ? [t('pages.pickHint')] : [])]}
            />
          </div>
        </div>
        {list === null ? (
          failed ? (
            <p className="px-4 py-10 text-center text-sm text-destructive">{t('errors.failed')}</p>
          ) : (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          )
        ) : list.rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {view === 'noFaq' && !query && counts && counts.unread > 0
              ? t('pages.noneYet')
              : query || view !== 'all'
                ? t('pages.noMatch')
                : t('pages.empty')}
          </p>
        ) : (
          <ul ref={listRef} className="divide-y">
            {list.rows.map((row) => (
              <PageRow
                key={row.url}
                row={row}
                existing={read[row.url] ?? row.existing}
                on={picked.has(row.url)}
                full={full}
                canManage={canManage}
                onToggle={toggle}
                onOpen={openSet}
              />
            ))}
          </ul>
        )}
        {list && (
          <TablePager
            page={list.page}
            totalPages={Math.max(1, Math.ceil(list.total / list.pageSize))}
            total={list.total}
            start={list.page * list.pageSize}
            end={Math.min((list.page + 1) * list.pageSize, list.total)}
            onPage={(next) => {
              setPage(next);
              cardRef.current?.scrollIntoView?.({ block: 'start' });
            }}
            pageSize={pageSize}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(0);
            }}
          />
        )}
        {canManage && (
          <div className="sticky -bottom-6 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-b-xl border-t bg-card px-4 py-3">
            <p className={cn('min-w-0 flex-1 text-sm', full && 'basis-60')} aria-live="polite">
              <b className="font-semibold">{t('pages.picked', { count: picked.size })}</b>{' '}
              <span className={cn('text-muted-foreground', !full && 'hidden @2xl:inline')}>
                {full
                  ? t('pages.most')
                  : t('pages.each', { chosen: FAQ_CHOSEN, spares: FAQ_SPARES })}
              </span>
            </p>
            <Button className="ms-auto" disabled={!picked.size || starting} onClick={start}>
              {starting && <LoadingDots />}
              {t('pages.suggest')}
            </Button>
          </div>
        )}
      </Card>
      {adding && (
        <AddDialog
          brandId={brandId}
          site={list?.site ?? null}
          onClose={() => setAdding(false)}
          onAdded={(added) => {
            setSearch('');
            setView('all');
            setPage(0);
            setPicked((now) => {
              const next = new Map(now);
              for (const { url, type } of added) {
                if (next.size >= MAX_FAQ_PAGES) break;
                next.set(url, { url, type });
              }
              return next;
            });
            setTurn((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

const INTRO_KEY = 'ansvisor.faqs.introHidden';
const INTRO_STEPS = ['pick', 'approve', 'send'] as const;

/** What the page is for, in three steps, until the person hides it in this browser. */
function Intro() {
  const t = useTranslations('content.faqs.intro');
  const [hidden, setHidden] = useState(() => {
    try {
      return window.localStorage.getItem(INTRO_KEY) === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <Card role="region" aria-label={t('title')} className="gap-3 px-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">{t('title')}</h2>
          <p className="text-xs text-muted-foreground">{t('why')}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setHidden(true);
            try {
              window.localStorage.setItem(INTRO_KEY, '1');
            } catch {
              // Private mode or storage full: hidden for this visit.
            }
          }}
        >
          {t('hide')}
        </Button>
      </div>
      <ol className="grid gap-3 @2xl:grid-cols-3 @2xl:gap-4">
        {INTRO_STEPS.map((step, i) => (
          <li key={step} className="flex gap-2.5">
            <span
              aria-hidden
              className="flex size-5.5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums"
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{t(`${step}.title`)}</p>
              <p className="text-xs text-muted-foreground">{t(`${step}.text`)}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** One page of the list. Up to 1,000 are drawn: one out of sight costs the browser no layout. */
const PageRow = memo(function PageRow({
  row,
  existing,
  on,
  full,
  canManage,
  onToggle,
  onOpen,
}: {
  row: FaqPageRow;
  existing: number | null;
  on: boolean;
  full: boolean;
  canManage: boolean;
  onToggle: (rows: FaqPageRow[], on: boolean) => void;
  onOpen: (row: FaqPageRow) => void;
}) {
  const t = useTranslations('content.faqs');
  const opens = row.status !== null && row.setId !== null;
  return (
    <li
      data-url={row.url}
      className={cn(
        'flex items-center gap-3 px-4 py-2.5 [contain-intrinsic-size:auto_57px] [content-visibility:auto]',
        on && 'bg-gold/5',
      )}
    >
      {canManage && (
        <Checkbox
          aria-label={t('pages.select', { page: row.name })}
          className="scroll-my-20"
          checked={on}
          disabled={!pickable(row) || (!on && full)}
          onCheckedChange={(value) => onToggle([row], value === true)}
        />
      )}
      <TypeTile type={row.type} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{row.name}</p>
        <p className="flex gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 shrink-[999] truncate" dir="ltr">
            {pathOf(row.url)}
          </span>
          {row.reason && (
            <span className="min-w-0 truncate">
              {'· '}
              {t(`pages.reasons.${row.reason.kind}`, { count: row.reason.count })}
            </span>
          )}
        </p>
      </div>
      <span className="hidden w-20 shrink-0 @2xl:block">
        <TypePill type={row.type} />
      </span>
      <span
        className={cn(
          'shrink-0 text-xs text-muted-foreground @2xl:block @2xl:w-28',
          opens && 'hidden',
        )}
      >
        {row.publishedSetId && !existing ? null : existing === null ? (
          <span title={t('pages.notChecked')}>
            <span aria-hidden>–</span>
            <span className="sr-only">{t('pages.notChecked')}</span>
          </span>
        ) : existing === 0 ? (
          <span className="inline-flex rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-medium whitespace-nowrap text-amber-700 dark:text-amber-400">
            {t('pages.noFaqYet')}
          </span>
        ) : (
          t('pages.existing', { count: existing })
        )}
      </span>
      <span className="flex shrink-0 justify-end empty:hidden @2xl:min-w-36 @2xl:empty:flex">
        {opens && row.status && (
          <button
            type="button"
            onClick={() => onOpen(row)}
            className="flex cursor-pointer items-center gap-2 rounded-full outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatePill status={row.status} />
            {row.status === 'published' && (
              <span className="text-xs font-medium underline underline-offset-4">
                {t('pages.results')}
              </span>
            )}
          </button>
        )}
      </span>
    </li>
  );
});

function pathOf(url: string) {
  try {
    const { pathname, search } = new URL(url);
    return decodeURI(pathname) + search;
  } catch {
    return url;
  }
}
