'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useServerErrorText } from '@/hooks/use-server-error';
import { toast } from 'sonner';
import { Bot, Check, Copy, ExternalLink, Loader2, TriangleAlert, Upload } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { siteConfig } from '@/config/site';
import { cn } from '@/lib/utils';
import { formatNumber, intlLocaleOf } from '@/lib/format';
import { formatRelative } from '@/lib/format-relative';
import {
  BOT_SITES,
  botsCardState,
  hasLogSender,
  lastBotEvent,
  logsPausedUntil,
  rowsPausedUntil,
  type BotSite,
} from '@/lib/ai-bots';
import {
  createBotConnection,
  revokeBotConnection,
  type BotConnection,
  type BotConnectionKind,
  type BotConnections,
  type NewBotConnection,
} from '@/lib/actions/ai-bots';
import { SourceCard } from './_source-card';
import { getBotConnections } from '@/lib/traffic-reads';
import { forgetTrafficReads } from '@/lib/traffic-read-cache';
import {
  BOT_LOG_UPLOAD_ACCEPT,
  BOT_LOG_UPLOAD_MAX_BYTES,
  BOT_LOG_UPLOAD_MAX_LINES,
  uploadBotLog,
  type BotLogUploadResult,
} from '@/lib/bot-log-upload';
import { useUpgradeGate } from '@/components/providers/upgrade-gate';
import { usePlanContext } from '@/components/providers/plan-provider';

const KINDS: BotConnectionKind[] = [
  'cloudflare_worker',
  'cloudflare_logpush',
  'vercel_drain',
  'fastly_log_stream',
  'netlify_log_drain',
  'akamai_datastream',
  'cloudfront_firehose',
  'google_cloud_pubsub',
  'log_webhook',
];

/** A JSON line a generic webhook sends (#2170): the documented fields. */
const WEBHOOK_EXAMPLE = JSON.stringify({
  user_agent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)',
  ip: '20.171.207.12',
  url: 'https://www.example.com/pricing',
  status: 200,
  time: '2026-11-06T09:15:02Z',
  country: 'US',
});

/** The WordPress plugin that sends to a generic webhook connection. */
const WORDPRESS_PLUGIN_URL = `${siteConfig.links.github}/tree/main/integrations/wordpress`;

/**
 * What the dialog opens on: every way and the brand's connections without
 * one; the ways that fit where the site runs; the upload alone; or new
 * settings for a connection.
 */
export type BotsDialogStart = { site: BotSite } | { upload: true } | { replace: BotConnection };

/** Where Upgrade goes, as on the Prompts page's usage cards. */
const PLAN_PAGE = '/dashboard/settings?tab=billing';

/**
 * A value to copy, in a box that scrolls rather than overflowing the dialog.
 * Each holds the connection's secret or settings with it: left out of replays.
 */
export function CopyBlock({
  label,
  value,
  code = false,
  prose = false,
}: {
  label: string;
  value: string;
  code?: boolean;
  /** Words to read, not a value: lines break between them. */
  prose?: boolean;
}) {
  const t = useTranslations('traffic.bots');
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-words text-xs font-medium">{label}</p>
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={copy}>
          {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
      <pre
        className={cn(
          'ph-no-capture max-h-56 overflow-auto rounded-md bg-muted/50 px-3 py-2 font-mono text-[11px]',
          code ? 'whitespace-pre' : 'whitespace-pre-wrap',
          !code && (prose ? 'font-sans text-xs break-words' : 'break-all'),
        )}
      >
        {value}
      </pre>
    </div>
  );
}

/** What to do in Cloudflare, Vercel or Fastly with the new connection's secret, shown once. */
function SetupSteps({
  created,
  wordpress = false,
}: {
  created: NewBotConnection;
  /** A webhook made for the WordPress plugin: its steps, and the two values it asks for. */
  wordpress?: boolean;
}) {
  const t = useTranslations('traffic.bots');
  const kind = created.connection.kind;
  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {t('secretOnce')}
      </p>
      <ol className="list-decimal space-y-1 ps-5 text-xs text-muted-foreground">
        {(t.raw(wordpress ? 'wordpress.steps' : `steps.${kind}`) as string[]).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {kind === 'cloudflare_worker' && created.workerScript && (
        <CopyBlock label={t('copyWorker')} value={created.workerScript} code />
      )}
      {kind === 'cloudflare_worker' && created.workerSecretName && (
        // Added as a Worker Secret, so it isn't in the code anyone with the Worker can read.
        <CopyBlock
          label={t('copyWorkerSecret', { name: created.workerSecretName })}
          value={created.secret}
        />
      )}
      {kind === 'cloudflare_logpush' && created.logpushJob && (
        <>
          <CopyBlock
            label={t('copyDestination')}
            value={String(created.logpushJob.destination_conf)}
          />
          <CopyBlock
            label={t('copyLogpushJob')}
            value={JSON.stringify(created.logpushJob, null, 2)}
            code
          />
        </>
      )}
      {wordpress && (
        <>
          <a
            href={WORDPRESS_PLUGIN_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium underline-offset-4 hover:underline"
          >
            {t('wordpress.link')}
            <ExternalLink className="size-3" aria-hidden />
          </a>
          <CopyBlock label={t('copyEndpoint')} value={created.endpoint} />
          <CopyBlock label={t('wordpress.secret')} value={created.secret} />
        </>
      )}
      {kind === 'log_webhook' && !wordpress && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.endpoint} />
          <CopyBlock label={t('copyHeader')} value={`Authorization: Bearer ${created.secret}`} />
          <CopyBlock label={t('copyExample')} value={WEBHOOK_EXAMPLE} code />
        </>
      )}
      {kind === 'vercel_drain' && created.vercelDrain && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.vercelDrain.endpoint} />
          <CopyBlock label={t('copyHeader')} value={created.vercelDrain.headers.join('\n')} />
          <p className="text-xs text-muted-foreground">
            {t('vercelFormat', { sources: created.vercelDrain.sources.join(', ') })}
          </p>
        </>
      )}
      {kind === 'fastly_log_stream' && created.fastlyLogFormat && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.endpoint} />
          <CopyBlock label={t('copyHeader')} value={`Authorization: Bearer ${created.secret}`} />
          <CopyBlock label={t('copyFastlyFormat')} value={created.fastlyLogFormat} code />
        </>
      )}
      {kind === 'netlify_log_drain' && created.netlifyDrain && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.netlifyDrain.endpoint} />
          <CopyBlock label={t('copyHeader')} value={created.netlifyDrain.headers.join('\n')} />
        </>
      )}
      {kind === 'akamai_datastream' && created.akamaiStream && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.akamaiStream.endpoint} />
          <CopyBlock label={t('copyUsername')} value={created.akamaiStream.username} />
          <CopyBlock label={t('copyPassword')} value={created.akamaiStream.password} />
          <CopyBlock label={t('copyAkamaiFields')} value={created.akamaiStream.fields.join(', ')} />
        </>
      )}
      {kind === 'cloudfront_firehose' && created.cloudFrontFirehose && (
        <>
          <CopyBlock label={t('copyEndpoint')} value={created.cloudFrontFirehose.endpoint} />
          <CopyBlock label={t('copyAccessKey')} value={created.cloudFrontFirehose.accessKey} />
          <CopyBlock
            label={t('copyCloudFrontFields')}
            value={created.cloudFrontFirehose.fields.join(', ')}
          />
          <p className="text-xs text-muted-foreground">
            {t('cloudFrontSettings', {
              region: created.cloudFrontFirehose.region,
              size: created.cloudFrontFirehose.bufferSizeMiB,
              interval: created.cloudFrontFirehose.bufferIntervalSeconds,
            })}
          </p>
        </>
      )}
      {kind === 'google_cloud_pubsub' && created.googleCloudPubSub && (
        // In the order the steps ask for them.
        <>
          <CopyBlock label={t('copyLogFilter')} value={created.googleCloudPubSub.logFilter} />
          <CopyBlock label={t('copyEndpoint')} value={created.googleCloudPubSub.endpoint} />
          <CopyBlock label={t('copyAudience')} value={created.googleCloudPubSub.audience} />
        </>
      )}
    </div>
  );
}

/** Where the dialog's upload stands: picking, reading a file, or what the last one came to. */
type UploadState =
  | { phase: 'idle' }
  | { phase: 'uploading'; name: string }
  | { phase: 'done'; name: string; result: BotLogUploadResult };

/**
 * Or upload a log file (#2170): an access log from any server, read once
 * for the brand, against the month's raw-record cap. Admins and managers,
 * as for a connection; a read-only workspace gets the upgrade dialog. What
 * the file came to, or why it wasn't read, stays under the button.
 */
function UploadLog({
  brandId,
  canUpload,
  alone = false,
  onChanged,
}: {
  brandId: string;
  canUpload: boolean;
  /** The dialog opened on the upload: nothing above it to set it apart from. */
  alone?: boolean;
  /** A file was read: the report and this month's use read again. */
  onChanged: () => void;
}) {
  const t = useTranslations('traffic.bots.upload');
  // A read-only workspace (plan not active): the upgrade dialog, not the picker.
  const { isLocked, openUpgrade } = useUpgradeGate();
  const tActions = useTranslations('readOnly.actions');
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<UploadState>({ phase: 'idle' });
  const limits = {
    mb: BOT_LOG_UPLOAD_MAX_BYTES / (1024 * 1024),
    lines: formatNumber(BOT_LOG_UPLOAD_MAX_LINES),
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setState({ phase: 'uploading', name: file.name });
    const result = await uploadBotLog(brandId, file);
    // The same file can be picked again after a failure.
    if (input.current) input.current.value = '';
    if (!result.ok && result.code === 'subscription') {
      setState({ phase: 'idle' });
      openUpgrade(tActions('uploadBotLogs'));
      return;
    }
    setState({ phase: 'done', name: file.name, result });
    if (result.ok && !result.duplicate) onChanged();
  };

  const uploading = state.phase === 'uploading';
  const outcome = (() => {
    if (state.phase === 'uploading') {
      return <p className="text-muted-foreground">{t('uploading', { name: state.name })}</p>;
    }
    if (state.phase !== 'done') return null;
    const { name, result } = state;
    if (!result.ok) {
      return <p className="text-destructive">{t(`errors.${result.code}`, limits)}</p>;
    }
    if (result.duplicate) return <p>{t('duplicate', { name })}</p>;
    if (result.rawCapped) return <p>{t('rawCapped', { name })}</p>;
    return (
      <>
        <p>{t('done', { name, records: result.records, bots: result.bots })}</p>
        {result.leftOut > 0 && (
          <p className="text-muted-foreground">{t('leftOut', { count: result.leftOut })}</p>
        )}
      </>
    );
  })();

  return (
    <section className={cn('space-y-2', !alone && 'border-t pt-4')}>
      <h3 className="text-xs font-semibold">{t(alone ? 'button' : 'title')}</h3>
      <p className="text-xs text-muted-foreground">{t('what', limits)}</p>
      <input
        ref={input}
        type="file"
        accept={BOT_LOG_UPLOAD_ACCEPT}
        hidden
        aria-label={t('button')}
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <Button
        variant="outline"
        size="sm"
        className="gap-1.5"
        disabled={!canUpload || uploading}
        onClick={() => {
          if (isLocked) openUpgrade(tActions('uploadBotLogs'));
          else input.current?.click();
        }}
      >
        {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
        {t('button')}
      </Button>
      {/* A file's name can be one long word: it wraps rather than widening the dialog. */}
      <div role="status" aria-live="polite" className="min-w-0 space-y-0.5 break-words text-xs">
        {outcome}
      </div>
    </section>
  );
}

/**
 * Connect or manage the brand's AI-bot senders (AT-010, spec §6.1, §6.4):
 * pick a Cloudflare Worker, a Logpush job, a Vercel drain or a generic
 * webhook (#2170), with what each costs on the customer's own bill said
 * before connecting; then copy the settings, with the secret in them once.
 * Or upload an access log (#2170). Existing connections can be revoked; the
 * month's use shows, and when the cap paused detailed rows.
 */
export function BotsDialog({
  brandId,
  open,
  info,
  start,
  canConnect,
  onOpenChange,
  onChanged,
}: {
  brandId: string;
  open: boolean;
  info: BotConnections;
  /** What it opens on, read as it mounts: a new start needs a new `key`. */
  start?: BotsDialogStart;
  canConnect: boolean;
  onOpenChange: (open: boolean) => void;
  /** A connection was made or revoked: read them again. */
  onChanged: () => void;
}) {
  const t = useTranslations('traffic.bots');
  const tCommon = useTranslations('common');
  const locale = intlLocaleOf(useLocale());
  const [kind, setKind] = useState<BotConnectionKind>(
    start && 'site' in start ? BOT_SITES[start.site][0] : 'cloudflare_worker',
  );
  // Past "Show all ways", it is the whole dialog.
  const [whole, setWhole] = useState(false);
  const site = !whole && start && 'site' in start ? start.site : null;
  const wordpress = site === 'wordpress';
  const kinds: readonly BotConnectionKind[] = site ? BOT_SITES[site] : KINDS;
  const uploadOnly = start !== undefined && 'upload' in start;
  const old = start && 'replace' in start ? start.replace : null;
  const [replacing, setReplacing] = useState(false);
  // The new settings came, but the old connection couldn't be closed.
  const [oldKept, setOldKept] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<NewBotConnection | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  // A read-only workspace (plan not active): a new connection opens the
  // upgrade dialog instead; revoking one stays open (it ends an access).
  const { guard } = useUpgradeGate();
  const tActions = useTranslations('readOnly.actions');
  const tReadOnly = useTranslations('readOnly');
  const serverError = useServerErrorText();

  const close = (next: boolean) => {
    // Closed halfway, it would lose the only sight of the new secret.
    if (!next && replacing) return;
    if (!next) {
      setCreated(null);
      setConfirming(null);
    }
    onOpenChange(next);
  };

  const create = guard(
    async () => {
      setCreating(true);
      const result = await createBotConnection(brandId, kind);
      setCreating(false);
      if ('error' in result) {
        toast.error(
          result.code === 'plan_limit'
            ? t('planLimit')
            : serverError(result, result.error, result.status),
        );
        return;
      }
      setCreated(result);
      onChanged();
    },
    { action: tActions('connectBotLogs') },
  );

  /**
   * New settings for a connection whose secret was lost: a new connection of
   * its kind, then the old one revoked. In that order, so a failure leaves
   * the old one working. Read again first: a bot may have come through it
   * since the page loaded, and then it isn't replaced.
   */
  const replace = guard(
    async () => {
      if (!old) return;
      setReplacing(true);
      try {
        const now = await getBotConnections(brandId);
        if ('error' in now) throw new Error(now.error);
        const current = now.connections.find((c) => c.id === old.id);
        if (!current || current.lastEventAt) {
          toast.info(t(current ? 'replace.arrived' : 'replace.gone'));
          onChanged();
          onOpenChange(false);
          return;
        }
        const result = await createBotConnection(brandId, old.kind);
        if ('error' in result) {
          toast.error(
            result.code === 'plan_limit'
              ? t('planLimit')
              : serverError(result, result.error, result.status),
          );
          return;
        }
        setCreated(result);
        const closed = await revokeBotConnection(brandId, old.id).catch(() => ({
          error: 'failed',
        }));
        setOldKept('error' in closed);
        onChanged();
      } catch {
        toast.error(t('replace.failed'));
      } finally {
        setReplacing(false);
      }
    },
    { action: tActions('connectBotLogs') },
  );

  const revoke = async (id: string) => {
    setRevoking(id);
    const result = await revokeBotConnection(brandId, id);
    setRevoking(null);
    setConfirming(null);
    if ('error' in result) {
      toast.error(serverError(result, result.error, result.status));
      return;
    }
    toast.success(t('revoked'));
    onChanged();
  };

  const { usage, connections } = info;
  const pausedUntil = rowsPausedUntil(usage);
  const logsPaused = logsPausedUntil(info);
  const shortDay = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        {/* min-w-0: the dialog is a grid, and a long code line would widen its cell. */}
        {created ? (
          <div className="min-w-0 space-y-4">
            {oldKept && <p className="text-xs text-destructive">{t('replace.oldKept')}</p>}
            <SetupSteps created={created} wordpress={wordpress} />
            <div className="flex justify-end">
              <Button size="sm" disabled={replacing} onClick={() => close(false)}>
                {t('done')}
              </Button>
            </div>
          </div>
        ) : uploadOnly ? (
          <div className="min-w-0">
            <UploadLog brandId={brandId} canUpload={canConnect} alone onChanged={onChanged} />
          </div>
        ) : old ? (
          <div className="min-w-0 space-y-4">
            <h3 className="text-sm font-medium">
              {t('replace.title', { kind: t(`kinds.${old.kind}.name`) })}
            </h3>
            <p className="text-xs text-muted-foreground">{t('replace.what')}</p>
            <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t('replace.warning')}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!canConnect && <p className="text-xs text-muted-foreground">{t('notAllowed')}</p>}
              <Button size="sm" variant="ghost" disabled={replacing} onClick={() => close(false)}>
                {t('cancel')}
              </Button>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={!canConnect || replacing}
                onClick={() => void replace()}
              >
                {replacing && <Loader2 className="h-3 w-3 animate-spin" />}
                {t('replace.confirm')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="min-w-0 space-y-4">
            {connections.length > 0 && !site && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold">{t('connected')}</h3>
                <ul className="divide-y rounded-md border">
                  {connections.map((c) => (
                    <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{t(`kinds.${c.kind}.name`)}</p>
                        <p className="text-muted-foreground">
                          {c.lastEventAt
                            ? t('lastEvent', { when: formatRelative(c.lastEventAt, tCommon) })
                            : t('waiting')}
                        </p>
                      </div>
                      {canConnect &&
                        (confirming === c.id ? (
                          <span className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-7 gap-1.5 text-xs"
                              disabled={revoking === c.id}
                              onClick={() => void revoke(c.id)}
                            >
                              {revoking === c.id && <Loader2 className="h-3 w-3 animate-spin" />}
                              {t('revokeConfirm')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs"
                              onClick={() => setConfirming(null)}
                            >
                              {t('cancel')}
                            </Button>
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => setConfirming(c.id)}
                          >
                            {t('revoke')}
                          </Button>
                        ))}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  {/* Without an active plan the cap reads 0: the month's rows, not "of 0". */}
                  {usage.cap < 0 || usage.noPlan
                    ? t('usageNoCap', { stored: formatNumber(usage.stored), count: usage.stored })
                    : t('usage', {
                        stored: formatNumber(usage.stored),
                        cap: formatNumber(usage.cap),
                      })}
                  {usage.noPlan && ` · ${tReadOnly('noPlan')}`}
                  {pausedUntil && ` ${t('paused', { day: shortDay(pausedUntil) })}`}
                </p>
                {/* Log senders' records count against their own cap (§6.3). */}
                {hasLogSender(info) && usage.rawCap > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('rawUsage', {
                      raw: formatNumber(usage.raw),
                      cap: formatNumber(usage.rawCap),
                    })}
                    {logsPaused && ` ${t('logsPaused', { day: shortDay(logsPaused) })}`}
                  </p>
                )}
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold">
                {connections.length > 0 ? t('addAnother') : t('choose')}
              </h3>
              <div role="radiogroup" aria-label={t('choose')} className="grid gap-2">
                {kinds.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={kind === k}
                    onClick={() => setKind(k)}
                    className={cn(
                      'rounded-md border px-3 py-2 text-start transition-colors',
                      kind === k ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                    )}
                  >
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {t(wordpress ? 'wordpress.name' : `kinds.${k}.name`)}
                      {k === 'cloudflare_worker' && (
                        <span className="rounded border px-1.5 text-[10px] font-medium text-muted-foreground">
                          {t('recommended')}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t(wordpress ? 'wordpress.what' : `kinds.${k}.what`)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t(wordpress ? 'wordpress.cost' : `kinds.${k}.cost`)}
                    </p>
                  </button>
                ))}
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {site && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="me-auto"
                  disabled={creating}
                  onClick={() => setWhole(true)}
                >
                  {t('showAll')}
                </Button>
              )}
              {!canConnect && <p className="text-xs text-muted-foreground">{t('notAllowed')}</p>}
              <Button
                size="sm"
                className="gap-1.5"
                disabled={!canConnect || creating}
                onClick={() => void create()}
              >
                {creating && <Loader2 className="h-3 w-3 animate-spin" />}
                {t('create')}
              </Button>
            </div>

            {!site && <UploadLog brandId={brandId} canUpload={canConnect} onChanged={onChanged} />}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The sources strip's AI bots card (AT-001, AT-010): locked with Upgrade on
 * a plan without the bot report (Starter), Connect when nothing sends yet,
 * waiting until the first request, then the last request's time; Manage
 * opens the same dialog.
 */
export function BotsSource({
  brandId,
  canConnect,
  revision = 0,
  onChanged,
}: {
  brandId: string;
  canConnect: boolean;
  /** Bumped when a connection is made or revoked anywhere on the page. */
  revision?: number;
  /** A connection was made or revoked here. */
  onChanged?: () => void;
}) {
  const t = useTranslations('traffic.sources');
  const tCommon = useTranslations('common');
  // A failed read keeps the last connections read, as the report section
  // does: the dialog reads them again after a create, and taken down it
  // would lose the new connection's one-time secret. Kept per brand.
  const [loaded, setLoaded] = useState<{
    brandId: string;
    info: BotConnections | null;
    failed: boolean;
  } | null>(null);
  const [open, setOpen] = useState(false);
  // Without an active plan the caps read 0: the plan it was on decides the lock.
  const { isLocked } = useUpgradeGate();
  const { planId } = usePlanContext();

  const load = useCallback(() => {
    const done = (next: BotConnections | null) =>
      setLoaded((prev) => ({
        brandId,
        info: next ?? (prev?.brandId === brandId ? prev.info : null),
        failed: next === null,
      }));
    getBotConnections(brandId)
      .then((result) => done('error' in result ? null : result))
      .catch(() => done(null));
  }, [brandId]);

  useEffect(() => {
    load();
  }, [load, revision]);

  const current = loaded?.brandId === brandId ? loaded : null;
  const info = current?.info ?? null;
  const title = t('bots');
  if (!info) {
    return (
      <SourceCard
        icon={Bot}
        tone="off"
        title={title}
        line={current?.failed ? t('botsFailed') : t('botsLoading')}
      />
    );
  }

  const state = botsCardState(info, { isLocked, planId });
  const button = (label: string, primary: boolean) => (
    <Button
      size="sm"
      variant={primary ? 'default' : 'outline'}
      className="h-7 text-xs"
      onClick={() => setOpen(true)}
    >
      {label}
    </Button>
  );

  return (
    <>
      {current?.failed ? (
        <SourceCard tone="off" icon={Bot} title={title} line={t('botsFailed')} />
      ) : state === 'locked' ? (
        <SourceCard
          icon={Bot}
          tone="off"
          title={title}
          line={t('botsLocked')}
          action={
            <Link
              href={PLAN_PAGE}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 text-xs')}
            >
              {t('upgrade')}
            </Link>
          }
        />
      ) : state === 'off' ? (
        <SourceCard
          icon={Bot}
          tone="off"
          title={title}
          line={t('botsNotConnected')}
          action={
            // A span carries the tooltip: a disabled button gets no hover.
            <span title={canConnect ? undefined : t('connectNotAllowed')}>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!canConnect}
                onClick={() => setOpen(true)}
              >
                {t('connect')}
              </Button>
            </span>
          }
        />
      ) : (
        <SourceCard
          icon={Bot}
          tone={state === 'on' ? 'on' : 'sync'}
          title={title}
          line={
            state === 'on'
              ? t('botsActive', { when: formatRelative(lastBotEvent(info.connections), tCommon) })
              : t('botsWaiting')
          }
          action={button(t('manage'), false)}
        />
      )}
      {state !== 'locked' && (
        <BotsDialog
          brandId={brandId}
          open={open}
          info={info}
          canConnect={canConnect}
          onOpenChange={setOpen}
          onChanged={() => {
            // A connection changed: the page's kept reads are out of date.
            forgetTrafficReads();
            if (onChanged) onChanged();
            else load();
          }}
        />
      )}
    </>
  );
}
