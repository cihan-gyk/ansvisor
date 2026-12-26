'use client';

import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DisabledReason } from '@/components/ui/disabled-reason';
import { siteConfig } from '@/config/site';
import { cn } from '@/lib/utils';
import { intlLocaleOf } from '@/lib/format';
import { BOT_SITES, type BotSite } from '@/lib/ai-bots';
import type { BotConnection } from '@/lib/actions/ai-bots';
import { CopyBlock, type BotsDialogStart } from './_bots-connect';

/** The guide the "not sure" text sends to whoever runs the site. */
export const BOTS_GUIDE_URL = `${siteConfig.links.docs}/guides/ai-traffic-analytics#connect-ai-bots`;

const SITES = Object.keys(BOT_SITES) as BotSite[];

function Step({
  number,
  done = false,
  title,
  body,
  action,
}: {
  number: number;
  done?: boolean;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3" data-done={done || undefined}>
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium',
          done
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            : 'text-muted-foreground',
        )}
      >
        {done ? <Check className="size-3" /> : number}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56 space-y-0.5">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{body}</p>
        </div>
        {action}
      </div>
    </li>
  );
}

/**
 * A connection exists and no AI bot has come through one yet: what is done,
 * what to check on the site, and what to do meanwhile, for the newest one.
 * Only a verified bot's request is recorded, so the card says that none came,
 * never that the site's side isn't set up.
 */
export function BotsWaitingCard({
  connection,
  others,
  canConnect,
  note,
  onOpen,
}: {
  connection: BotConnection;
  /** How many more connections wait too. */
  others: number;
  canConnect: boolean;
  /** Why nothing can arrive now, when that is known: the month's log records are used up. */
  note?: string | null;
  onOpen: (start?: BotsDialogStart) => void;
}) {
  const t = useTranslations('traffic.botReport.setup');
  const tReport = useTranslations('traffic.botReport');
  const tBots = useTranslations('traffic.bots');
  const day = useConnectionDay()(connection.createdAt);
  const reason = canConnect ? undefined : tBots('notAllowed');
  return (
    <Card data-slot="bots-waiting">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="min-w-0 text-sm font-medium">{t('title')}</CardTitle>
          <Badge
            variant="outline"
            className="border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300"
          >
            {t('badge')}
          </Badge>
        </div>
        <CardDescription className="text-xs">
          {t('body', { kind: tBots(`kinds.${connection.kind}.name`), day })}
          {others > 0 && ` ${t('others', { count: others })}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {note && (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {note}
          </p>
        )}
        <ol className="space-y-4">
          <Step number={1} done title={t('createdTitle')} body={t('createdBody', { day })} />
          <Step
            number={2}
            title={t(`check.${connection.kind}.title`)}
            body={`${t(`check.${connection.kind}.body`)} ${t('lost')}`}
            action={
              <DisabledReason reason={reason}>
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  disabled={!canConnect}
                  onClick={() => onOpen({ replace: connection })}
                >
                  {t('newSettings')}
                </Button>
              </DisabledReason>
            }
          />
          <Step number={3} title={t('waitTitle')} body={t('waitBody')} />
        </ol>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4">
          <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">{t('uploadHint')}</p>
          <div className="flex flex-wrap gap-2">
            <DisabledReason reason={reason}>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!canConnect}
                onClick={() => onOpen({ upload: true })}
              >
                {t('upload')}
              </Button>
            </DisabledReason>
            <DisabledReason reason={reason}>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!canConnect}
                onClick={() => onOpen()}
              >
                {tReport('stuck.manage')}
              </Button>
            </DisabledReason>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** The day a connection was made, with its year once that has passed. */
function useConnectionDay() {
  const locale = intlLocaleOf(useLocale());
  return (iso: string) => {
    const at = new Date(iso);
    const past = at.getFullYear() !== new Date().getFullYear();
    return at.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      ...(past ? { year: 'numeric' } : {}),
    });
  };
}

/**
 * Nothing connected: where the site runs, each opening the setup that fits,
 * or a text to send to whoever runs it.
 */
export function BotsSitePicker({
  canConnect,
  previewing,
  onPreview,
  onOpen,
}: {
  canConnect: boolean;
  /** The sample data shows below. */
  previewing: boolean;
  onPreview: () => void;
  onOpen: (start?: BotsDialogStart) => void;
}) {
  const t = useTranslations('traffic.botReport.picker');
  const tReport = useTranslations('traffic.botReport');
  const tSetup = useTranslations('traffic.botReport.setup');
  const tBots = useTranslations('traffic.bots');
  const [unsure, setUnsure] = useState(false);
  const reason = canConnect ? undefined : tBots('notAllowed');
  return (
    <Card data-slot="bots-site-picker">
      <CardHeader>
        <CardTitle className="text-sm font-medium">{t('title')}</CardTitle>
        <CardDescription className="text-xs">{t('body')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div role="group" aria-label={t('title')} className="flex flex-wrap gap-2">
          {SITES.map((site) => (
            <DisabledReason key={site} reason={reason}>
              <Button
                size="sm"
                variant="outline"
                disabled={!canConnect}
                onClick={() => onOpen({ site })}
              >
                {t(`sites.${site}`)}
              </Button>
            </DisabledReason>
          ))}
          <Button
            size="sm"
            variant="outline"
            aria-expanded={unsure}
            onClick={() => setUnsure((shown) => !shown)}
          >
            {t('unsure')}
          </Button>
        </div>
        {unsure && (
          <div className="space-y-3 rounded-md border px-3 py-3" data-slot="bots-unsure">
            <p className="text-xs text-muted-foreground">{t('unsureBody')}</p>
            <CopyBlock
              label={t('messageLabel')}
              value={t('message', { url: BOTS_GUIDE_URL })}
              prose
            />
            <a
              href={BOTS_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium underline-offset-4 hover:underline"
            >
              {t('guide')}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <DisabledReason reason={reason}>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={!canConnect}
              onClick={() => onOpen({ upload: true })}
            >
              {tSetup('upload')}
            </Button>
          </DisabledReason>
          {!previewing && (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onPreview}>
              {tReport('preview')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
