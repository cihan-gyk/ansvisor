'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Rocket, Unplug } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useUpgradeGate } from '@/components/providers/upgrade-gate';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useUserRole } from '@/hooks/use-user-role';
import { frictionFlow } from '@/lib/friction-events';
import {
  STRAPI_ROLES,
  connectStrapi,
  disconnectStrapi,
  listStrapiTypes,
  readStrapi,
  readStrapiType,
  saveStrapiSettings,
  strapiReady,
  type StrapiConnection,
  type StrapiFieldType,
  type StrapiListedType,
  type StrapiRole,
  type StrapiType,
} from '@/lib/strapi-client';
import { useBrandStore } from '@/stores/use-brand-store';
import { useReportIntegration } from './integration-status';

/**
 * Send to CMS → Strapi (#2159; 00730): the active brand's Strapi site.
 * Admins and managers connect it with an API token, pick the collection type
 * and the fields pages go to, replace the token and disconnect; members see
 * where pages go. A token that can't list the collection types is fine: the
 * person types the type's API name. Pages go as draft entries, published in
 * Strapi; a type with Draft & Publish off can't be picked.
 */
export function StrapiCard() {
  const t = useTranslations('settings.strapi');
  const { activeBrandId, brands } = useBrandStore();
  const { canManage } = useUserRole();
  // A read-only workspace's refusal opens the upgrade dialog, not a toast;
  // while it is read-only, Change token opens it at once. Disconnect stays
  // open: it ends an access, it starts nothing.
  const { guard, openUpgrade } = useUpgradeGate();
  const tActions = useTranslations('readOnly.actions');
  const brand = brands.find((b) => b.id === activeBrandId) ?? null;

  // The connection as read for a brand: another brand's never shows.
  const [read, setRead] = useState<{
    brandId: string;
    configured: boolean;
    connection: StrapiConnection | null;
    failed: boolean;
  } | null>(null);
  // Replacing the token, for the brand it was asked for.
  const [replacingFor, setReplacingFor] = useState<string | null>(null);
  const replacing = replacingFor !== null && replacingFor === activeBrandId;
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    if (!activeBrandId) return;
    let cancelled = false;
    readStrapi(activeBrandId).then((result) => {
      if (cancelled) return;
      setRead(
        result.ok
          ? {
              brandId: activeBrandId,
              configured: result.configured,
              connection: result.connection,
              failed: false,
            }
          : { brandId: activeBrandId, configured: true, connection: null, failed: true },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [activeBrandId]);

  const current = read?.brandId === activeBrandId ? read : null;
  const connection = current?.connection ?? null;
  const setConnection = (next: StrapiConnection | null) =>
    setRead((r) => (r && r.brandId === activeBrandId ? { ...r, connection: next } : r));
  const site = connection ? (connection.siteName ?? connection.siteUrl) : '';
  const ready = strapiReady(connection);

  // Its state for its card on Settings › Integrations, as this card reads it.
  useReportIntegration(
    'strapi',
    !activeBrandId
      ? { state: 'no_brand' }
      : !current
        ? { state: 'checking' }
        : current.failed
          ? { state: 'unavailable' }
          : !current.configured
            ? { state: 'not_configured' }
            : !connection
              ? { state: 'not_connected' }
              : connection.status === 'auth_failed'
                ? { state: 'attention', label: t('refused') }
                : !ready
                  ? { state: 'attention', label: t('notReady') }
                  : { state: 'connected', meta: site || null },
  );

  const disconnect = async () => {
    if (!activeBrandId) return;
    setDisconnecting(true);
    const result = await disconnectStrapi(activeBrandId);
    setDisconnecting(false);
    if (!result.ok) {
      if (result.code === 'subscription') openUpgrade();
      else toast.error(t(`errors.${result.code}`, { slug: '{slug}' }));
      return;
    }
    setConnection(null);
    setReplacingFor(null);
    // The token works until it's revoked in Strapi.
    toast.success(t('disconnected'));
  };

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border bg-muted/50">
          <Rocket className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">{t('title')}</p>
            {connection?.status === 'connected' && (
              <Badge
                variant="outline"
                className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              >
                {t('connected')}
              </Badge>
            )}
            {connection?.status === 'auth_failed' && (
              <Badge
                variant="outline"
                className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              >
                {t('refused')}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {brand ? t('description', { brand: brand.name }) : t('noBrand')}
          </p>
          {connection && (
            <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {t('site', { site: connection.siteUrl })}
            </p>
          )}
          {canManage && connection && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!replacing && current?.configured && connection.status === 'connected' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={guard(() => setReplacingFor(activeBrandId), {
                    action: tActions('connectCms'),
                  })}
                >
                  {t('replace')}
                </Button>
              )}
              <Dialog>
                <DialogTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      disabled={disconnecting}
                    />
                  }
                >
                  {disconnecting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Unplug className="h-3.5 w-3.5" />
                  )}
                  {t('disconnect')}
                </DialogTrigger>
                <DialogContent className="sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle>{t('disconnectTitle')}</DialogTitle>
                    <DialogDescription>{t('disconnectDescription')}</DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose render={<Button variant="outline" />}>{t('cancel')}</DialogClose>
                    <DialogClose render={<Button variant="destructive" onClick={disconnect} />}>
                      {t('disconnect')}
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          )}
        </div>
      </div>

      {!activeBrandId ? null : !current ? (
        <Skeleton className="h-16 w-full" />
      ) : current.failed ? (
        <p className="text-sm text-muted-foreground">{t('unavailable')}</p>
      ) : !current.configured ? (
        <p className="text-sm text-muted-foreground">{t('notConfigured')}</p>
      ) : !canManage ? (
        <p className="text-sm text-muted-foreground">
          {!connection
            ? t('notConnectedMember')
            : connection.status === 'auth_failed'
              ? t('refusedMember')
              : ready
                ? t('pagesGoTo', { type: connection.typeName ?? '', site })
                : t('notReadyMember')}
        </p>
      ) : !connection || connection.status === 'auth_failed' || replacing ? (
        <div className="space-y-3">
          {connection?.status === 'auth_failed' && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('refusedNote')}</span>
            </div>
          )}
          <TokenForm
            brandId={activeBrandId}
            // Connecting again, the site as it was.
            initial={connection}
            onCancel={replacing ? () => setReplacingFor(null) : undefined}
            onConnected={(next) => {
              setReplacingFor(null);
              setConnection(next);
            }}
          />
        </div>
      ) : (
        <WhereForm brandId={activeBrandId} connection={connection} onSaved={setConnection} />
      )}
    </div>
  );
}

/** cms_connect: the Connect below, until the CMS is connected. */
const CONNECT = frictionFlow('cms_connect', { target: 'strapi' });

/** What every API token Strapi makes is made of. */
const TOKEN = /^[A-Za-z0-9._~+/=-]{32,1024}$/;

/** The site's address and an API token: the token goes to the API once. */
function TokenForm({
  brandId,
  initial,
  onConnected,
  onCancel,
}: {
  brandId: string;
  initial: StrapiConnection | null;
  onConnected: (connection: StrapiConnection) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations('settings.strapi');
  const { guard, openUpgrade } = useUpgradeGate();
  const tActions = useTranslations('readOnly.actions');
  const [siteUrl, setSiteUrl] = useState(initial?.siteUrl ?? '');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const id = (field: string) => `strapi-${field}-${brandId}`;
  const bare = token.replace(/\s+/g, '');
  const wrongShape = bare !== '' && !TOKEN.test(bare);
  const ready = siteUrl.trim() && bare && !wrongShape;

  const connect = async () => {
    setConnecting(true);
    CONNECT.started();
    const result = await connectStrapi(brandId, { siteUrl: siteUrl.trim(), token: bare });
    setConnecting(false);
    if (!result.ok) {
      CONNECT.failed(result.code);
      if (result.code === 'subscription') openUpgrade();
      else toast.error(t(`errors.${result.code}`, { slug: '{slug}' }));
      return;
    }
    CONNECT.completed();
    setToken('');
    toast.success(t('connectedToast'));
    onConnected(result.connection);
  };
  const connectSite = guard(() => void connect(), { action: tActions('connectCms') });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !connecting) connectSite();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={id('site')}>{t('siteLabel')}</Label>
          <Input
            id={id('site')}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
            placeholder={t('sitePlaceholder')}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={id('token')}>{t('tokenLabel')}</Label>
          <Input
            id={id('token')}
            aria-describedby={id('hint')}
            aria-invalid={wrongShape || undefined}
            type="password"
            // Not a sign-in to Ansvisor: no saved password is offered here.
            autoComplete="new-password"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
      </div>
      <p id={id('hint')} className="text-xs text-muted-foreground">
        {t('tokenHint')}
      </p>
      {wrongShape && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{t('tokenShape')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="h-9 gap-2" disabled={!ready || connecting}>
          {connecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {connecting ? t('connecting') : t('connect')}
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9"
            disabled={connecting}
            onClick={onCancel}
          >
            {t('cancel')}
          </Button>
        )}
      </div>
    </form>
  );
}

/** The field types each part of a page takes, as the API checks them. */
const TEXT: readonly StrapiFieldType[] = ['string', 'text', 'unknown'];
const ROLE_TYPES: Record<StrapiRole, readonly StrapiFieldType[]> = {
  title: TEXT,
  body: ['richtext', 'blocks', 'text', 'unknown'],
  slug: [...TEXT, 'uid'],
  excerpt: TEXT,
  metaTitle: TEXT,
  metaDescription: TEXT,
  jsonLd: ['json', 'text', 'unknown'],
};
/** The parts every page needs a field for. */
const REQUIRED: readonly StrapiRole[] = ['title', 'body'];
/** A Select's "none". */
const NONE = '__none';

/** The field of a collection type each part of a page goes to, by its name, when it has one. */
function guessFields(type: StrapiType): Record<StrapiRole, string> {
  const guess = (role: StrapiRole, names: string[]) =>
    type.fields.find((f) => ROLE_TYPES[role].includes(f.type) && names.includes(f.id.toLowerCase()))
      ?.id ?? '';
  return {
    title: guess('title', ['title', 'name', 'headline']),
    body: guess('body', ['body', 'content', 'text']),
    slug: guess('slug', ['slug']),
    excerpt: guess('excerpt', ['excerpt', 'summary', 'description']),
    metaTitle: guess('metaTitle', ['metatitle', 'seotitle']),
    metaDescription: guess('metaDescription', ['metadescription', 'seodescription']),
    jsonLd: guess('jsonLd', ['jsonld', 'structureddata', 'schema']),
  };
}

/** Where pages go: the collection type, the field each part of a page goes to, and the live address. */
function WhereForm({
  brandId,
  connection,
  onSaved,
}: {
  brandId: string;
  connection: StrapiConnection;
  onSaved: (connection: StrapiConnection) => void;
}) {
  const t = useTranslations('settings.strapi');
  const { guard, openUpgrade } = useUpgradeGate();
  const tActions = useTranslations('readOnly.actions');
  // The site's collection types; 'unlisted' when the token can't list them.
  const [types, setTypes] = useState<StrapiListedType[] | 'unlisted' | null>(null);
  const [failed, setFailed] = useState(false);
  const [apiName, setApiName] = useState(connection.typeId ?? '');
  const [checking, setChecking] = useState(false);
  // The type picked, or typed and checked.
  const [type, setType] = useState<StrapiType | null>(null);
  const [fields, setFields] = useState<Record<StrapiRole, string>>(connection.fields);
  const [liveUrl, setLiveUrl] = useState(connection.liveUrl ?? '');
  const [saving, setSaving] = useState(false);
  const id = (field: string) => `strapi-${field}-${brandId}`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await listStrapiTypes(brandId);
      if (cancelled) return;
      if (!result.ok) return setFailed(true);
      if (result.types) {
        setType(result.types.find((ct) => ct.id === connection.typeId) ?? null);
        setTypes(result.types);
        return;
      }
      // Its fields again, for the type picked before.
      const saved = connection.typeId ? await readStrapiType(brandId, connection.typeId) : null;
      if (cancelled) return;
      if (saved?.ok) setType(saved.type);
      setTypes('unlisted');
    })();
    return () => {
      cancelled = true;
    };
  }, [brandId, connection.typeId]);

  const listed = Array.isArray(types) ? types : null;
  const publishes = Boolean(type && listed?.find((ct) => ct.id === type.id)?.drafts === false);
  const picked = Object.values(fields).filter(Boolean);
  const twice = new Set(picked).size !== picked.length;
  const canSave =
    Boolean(type) &&
    !publishes &&
    REQUIRED.every((role) => fields[role]) &&
    liveUrl.includes('{slug}') &&
    !twice;

  const choose = (next: StrapiType) => {
    setType(next);
    // The fields saved for this type stay; another's are guessed.
    setFields(next.id === connection.typeId ? connection.fields : guessFields(next));
  };
  const check = async () => {
    setChecking(true);
    const result = await readStrapiType(brandId, apiName.trim());
    setChecking(false);
    if (!result.ok) {
      setType(null);
      toast.error(
        t(`errors.${result.code === 'subscription' ? 'failed' : result.code}`, { slug: '{slug}' }),
      );
      return;
    }
    choose(result.type);
  };
  const save = async () => {
    if (!type) return;
    setSaving(true);
    const result = await saveStrapiSettings(brandId, {
      typeId: type.id,
      fields,
      liveUrl: liveUrl.trim(),
    });
    setSaving(false);
    if (!result.ok) {
      if (result.code === 'subscription') openUpgrade();
      else toast.error(t(`errors.${result.code}`, { slug: '{slug}' }));
      return;
    }
    toast.success(t('savedToast'));
    onSaved(result.connection);
  };
  const saveWhere = guard(() => void save(), { action: tActions('connectCms') });

  if (failed) return <p className="text-sm text-muted-foreground">{t('typesFailed')}</p>;
  if (!types) return <Skeleton className="h-24 w-full" />;
  if (listed && !listed.length) {
    return <p className="text-sm text-muted-foreground">{t('noTypes')}</p>;
  }

  const typeItems = (listed ?? []).map((ct) => ({ value: ct.id, label: ct.name }));
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{t('whereTitle')}</p>
      {listed ? (
        <div className="space-y-1.5">
          <Label htmlFor={id('type')}>{t('typeLabel')}</Label>
          <Select
            items={typeItems}
            value={type?.id ?? null}
            onValueChange={(v) => {
              const next = listed.find((ct) => ct.id === v);
              if (next) choose(next);
            }}
          >
            <SelectTrigger id={id('type')} className="h-9 w-full sm:w-72">
              <SelectValue placeholder={t('typePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {typeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (apiName.trim() && !checking) void check();
          }}
        >
          <Label htmlFor={id('api-name')}>{t('apiNameLabel')}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id('api-name')}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 sm:max-w-72"
              value={apiName}
              onChange={(e) => {
                setApiName(e.target.value);
                setType(null);
              }}
              placeholder="articles"
              aria-describedby={id('api-name-hint')}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="h-9 gap-2"
              disabled={!apiName.trim() || checking}
            >
              {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t('check')}
            </Button>
          </div>
          <p id={id('api-name-hint')} className="text-xs text-muted-foreground">
            {t('apiNameHint')}
          </p>
        </form>
      )}
      {publishes && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t('errors.no_drafts')}</span>
        </div>
      )}
      {type && !publishes && (
        <div className="grid gap-3 sm:grid-cols-2">
          {STRAPI_ROLES.map((role) => {
            const required = REQUIRED.includes(role);
            const items = [
              ...(required ? [] : [{ value: NONE, label: t('none') }]),
              ...type.fields
                .filter((f) => ROLE_TYPES[role].includes(f.type))
                .map((f) => ({
                  value: f.id,
                  label: t('fieldOption', { name: f.id, type: t(`types.${f.type}`) }),
                })),
            ];
            return (
              <div key={role} className="min-w-0 space-y-1.5">
                <Label htmlFor={id(role)}>{t(`roles.${role}`)}</Label>
                <Select
                  items={items}
                  value={fields[role] || (required ? null : NONE)}
                  onValueChange={(v) =>
                    setFields((f) => ({ ...f, [role]: !v || v === NONE ? '' : v }))
                  }
                >
                  <SelectTrigger id={id(role)} className="h-9 w-full">
                    <SelectValue placeholder={t('fieldPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
      )}
      {twice && <p className="text-xs text-amber-700 dark:text-amber-400">{t('pickedTwice')}</p>}
      <div className="space-y-1.5">
        <Label htmlFor={id('live')}>{t('liveLabel')}</Label>
        <Input
          id={id('live')}
          inputMode="url"
          spellCheck={false}
          value={liveUrl}
          onChange={(e) => setLiveUrl(e.target.value)}
          placeholder={t('livePlaceholder', { slug: '{slug}' })}
          aria-describedby={id('live-hint')}
        />
        <p id={id('live-hint')} className="text-xs text-muted-foreground">
          {t('liveHint', { slug: '{slug}' })}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" className="h-9 gap-2" disabled={!canSave || saving} onClick={saveWhere}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {t('save')}
        </Button>
        <p className="min-w-0 text-xs text-muted-foreground">
          {strapiReady(connection)
            ? t('pagesGoTo', {
                type: connection.typeName ?? '',
                site: connection.siteName ?? connection.siteUrl,
              })
            : t('notReadyNote')}
        </p>
      </div>
    </div>
  );
}
