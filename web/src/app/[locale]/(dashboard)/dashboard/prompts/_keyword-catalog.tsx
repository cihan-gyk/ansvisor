'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, ShoppingBag } from 'lucide-react';
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@/components/ui/combobox';
import type { KeywordCatalogItem } from '@/lib/actions/keyword-imports';
import { listFocusCategories, listPickerProducts } from '@/lib/catalog-client';
import { categoryLeaf } from '@/lib/shopping/categories';
import { priceText } from '@/lib/shopping/price';
import { cn } from '@/lib/utils';

/**
 * What a keyword group is about in the store's catalog (00734), beside its
 * topic: the category or product it was matched to, another one searched for,
 * or none. Its prompts are written with that one's real prices.
 */

const SEARCH_DELAY_MS = 300;
/** Categories, and products, a search lists; a longer word finds the rest. */
const SHOWN = 20;

interface Option {
  value: string;
  label: string;
  /** Its price, after its name; '' for none. */
  detail: string;
  item: KeywordCatalogItem | null;
}

const optionOf = (item: KeywordCatalogItem, detail = ''): Option => ({
  value: `${item.kind}:${item.id}`,
  label: item.name,
  detail,
  item,
});

/** The brand's categories, then its products, by name; null when they can't be read. */
async function searchCatalog(brandId: string, search: string): Promise<Option[] | null> {
  const [categories, products] = await Promise.all([
    listFocusCategories(brandId, { search, order: 'best_selling', offset: 0, exclude: [] }),
    listPickerProducts(brandId, { search, offset: 0 }),
  ]);
  if (!categories.ok || !products.ok) return null;
  return [
    ...categories.value.categories
      .slice(0, SHOWN)
      .map((c) =>
        optionOf(
          { kind: 'category', id: c.id, name: c.name },
          c.priceLow === null || c.priceHigh === null
            ? ''
            : c.priceLow === c.priceHigh
              ? priceText(c.priceLow, c.currency)
              : `${priceText(c.priceLow, c.currency)} – ${priceText(c.priceHigh, c.currency)}`,
        ),
      ),
    ...products.value.products
      .slice(0, SHOWN)
      .map((p) =>
        optionOf(
          { kind: 'product', id: p.id, name: p.title },
          p.price === null ? '' : priceText(p.price, p.currency),
        ),
      ),
  ];
}

export function CatalogSelect({
  brandId,
  item,
  label,
  onChange,
  className,
}: {
  brandId: string;
  item: KeywordCatalogItem | null;
  label: string;
  onChange: (item: KeywordCatalogItem | null) => void;
  className?: string;
}) {
  const t = useTranslations('prompts.suggestions.keywordImport');
  const tPicks = useTranslations('prompts.suggestions.picks');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // What a search found (`found` null: it couldn't be read); another search's is still loading.
  const [read, setRead] = useState<{ search: string; found: Option[] | null } | null>(null);

  // Read once opened: a list may show fifty of these.
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    const timer = window.setTimeout(
      () => {
        void searchCatalog(brandId, search)
          .catch(() => null)
          .then((found) => {
            if (!stopped) setRead({ search, found });
          });
      },
      search ? SEARCH_DELAY_MS : 0,
    );
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [brandId, open, search]);

  const none = useMemo<Option>(
    () => ({ value: 'none', label: t('catalogNone'), detail: '', item: null }),
    [t],
  );
  const picked = item ? optionOf(item) : none;
  const loading = read?.search !== search;
  const options = useMemo(() => {
    const found = loading ? [] : (read?.found ?? []);
    if (search) return found;
    // None first, then the one it has, before the rest.
    const current = item ? optionOf(item) : null;
    const listed = found.find((o) => o.value === current?.value);
    return [
      none,
      ...(current ? [listed ?? current] : []),
      ...found.filter((o) => o.value !== current?.value),
    ];
  }, [loading, read, search, item, none]);

  return (
    <Combobox
      items={options}
      // The API searches, over the whole catalog.
      filter={null}
      value={picked}
      isItemEqualToValue={(a: Option, b: Option) => a.value === b.value}
      open={open}
      onOpenChange={(next: boolean) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
      onInputValueChange={(value: string) => setSearch(value.trim())}
      onValueChange={(option: Option | null) => {
        if (option && option.value !== picked.value) onChange(option.item);
      }}
    >
      <ComboboxTrigger
        size="sm"
        aria-label={label}
        title={item?.name}
        data-slot="keyword-catalog"
        className={cn('text-xs [&>svg]:shrink-0', className)}
      >
        <span className={cn('flex min-w-0 items-center gap-1.5', !item && 'text-muted-foreground')}>
          <ShoppingBag className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">
            {item?.kind === 'category' ? categoryLeaf(item.name) : picked.label}
          </span>
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="w-80 max-w-[calc(100vw-2rem)]" align="end">
        <ComboboxInput placeholder={t('catalogSearch')} aria-label={t('catalogSearch')} />
        <ComboboxList>
          <ComboboxEmpty>
            {loading ? null : read?.found ? tPicks('empty') : tPicks('loadFailed')}
          </ComboboxEmpty>
          <ComboboxCollection>
            {(option: Option) => (
              <ComboboxItem key={option.value} value={option} title={option.label}>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', !option.item && 'text-muted-foreground')}>
                    {option.label}
                  </span>
                  {option.item && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {tPicks(
                        option.item.kind === 'category'
                          ? 'columns.categories.name'
                          : 'columns.products.name',
                      )}
                      {option.detail && ` · ${option.detail}`}
                    </span>
                  )}
                </span>
              </ComboboxItem>
            )}
          </ComboboxCollection>
          {loading ? (
            <div className="flex justify-center py-3" data-slot="keyword-catalog-loading">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : (
            !read?.found &&
            !search && (
              <p className="px-3 py-3 text-center text-sm text-muted-foreground">
                {tPicks('loadFailed')}
              </p>
            )
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
