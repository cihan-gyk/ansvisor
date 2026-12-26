'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { LoadingDots } from '@/components/ui/loading-dots';
import { SEGMENT_OFF, SEGMENT_ON } from '@/components/ui/segmented';
import { Textarea } from '@/components/ui/textarea';
import { FAQ_ADD_SIZE, splitAddresses } from '@/lib/content/faq-addresses';
import {
  FAQ_PAGE_TYPES,
  addFaqPage,
  addFaqPages,
  type FaqPageRow,
  type FaqPageType,
  type FaqPagesAdded,
} from '@/lib/content/faqs-client';
import { cn } from '@/lib/utils';
import { useFaqsFailure } from './_parts';

/** Pages of the brand's site added by address: one, or a pasted list with what became of each. */
export function AddDialog({
  brandId,
  site,
  onClose,
  onAdded,
}: {
  brandId: string;
  site: string | null;
  onClose: () => void;
  onAdded: (pages: Pick<FaqPageRow, 'url' | 'type'>[]) => void;
}) {
  const t = useTranslations('content.faqs');
  const fail = useFaqsFailure();
  const [text, setText] = useState('');
  // What the person chose; until then a list's addresses tell, one page is a product.
  const [chosen, setChosen] = useState<FaqPageType | 'auto' | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<FaqPagesAdded | null>(null);
  const urls = useMemo(() => splitAddresses(text, site), [text, site]);
  const many = urls.length > 1;
  const type = many ? (chosen ?? 'auto') : chosen === 'auto' ? 'product' : (chosen ?? 'product');
  const tooMany = urls.length > FAQ_ADD_SIZE;

  async function add() {
    setSaving(true);
    try {
      if (!many) {
        const one = await addFaqPage(brandId, urls[0], type === 'auto' ? 'product' : type);
        if (!one.ok) return fail(one);
        onAdded([one.value.page]);
        return onClose();
      }
      const list = await addFaqPages(brandId, urls, type === 'auto' ? undefined : type);
      if (!list.ok) return fail(list);
      if (list.value.pages.length) onAdded(list.value.pages);
      setResult(list.value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('pages.added', { count: result.added })}</DialogTitle>
              <DialogDescription className={result.repeated ? undefined : 'sr-only'}>
                {t('pages.repeated', { count: result.repeated })}
              </DialogDescription>
            </DialogHeader>
            {result.refused.length > 0 && (
              <div className="min-w-0 space-y-2">
                <p className="text-sm font-medium">
                  {t('pages.refused', { count: result.refused.length })}
                </p>
                <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border text-[13px]">
                  {result.refused.map(({ url, code }, i) => (
                    <li key={i} className="px-3 py-2">
                      <span dir="ltr" className="block font-medium break-all">
                        {url}
                      </span>
                      <span className="text-muted-foreground">{t(`errors.${code}`)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button onClick={onClose}>{t('pages.done')}</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="min-w-0 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t('pages.add')}</DialogTitle>
              <DialogDescription>{t('pages.addHint', { limit: FAQ_ADD_SIZE })}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="faq-page-urls">{t('pages.address')}</Label>
              <Textarea
                id="faq-page-urls"
                dir="ltr"
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="max-h-60 break-all"
                aria-describedby="faq-page-urls-count"
                aria-invalid={tooMany || undefined}
                required
              />
              <p
                id="faq-page-urls-count"
                className={cn('text-xs', tooMany ? 'text-destructive' : 'text-muted-foreground')}
              >
                {tooMany
                  ? t('pages.tooMany', { limit: FAQ_ADD_SIZE, count: urls.length })
                  : t('pages.addresses', { count: urls.length })}
              </p>
            </div>
            <div role="radiogroup" aria-label={t('pages.filter')} className="flex flex-wrap gap-1">
              {([...(many ? (['auto'] as const) : []), ...FAQ_PAGE_TYPES] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={type === value}
                  onClick={() => setChosen(value)}
                  className={cn(
                    'cursor-pointer rounded-md px-3 py-1 text-[13px] font-medium',
                    type === value ? SEGMENT_ON : SEGMENT_OFF,
                  )}
                >
                  {value === 'auto' ? t('pages.typeAuto') : t(`types.${value}`)}
                </button>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={!urls.length || tooMany || saving}>
                {saving && <LoadingDots />}
                {t('add')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
