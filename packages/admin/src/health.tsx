'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// System › Health (system.md): the prototype's list of checks, each with its level, where it comes
// from and since when. What can be done about one sits under its message, where HT-53 put the
// reverse proxy's buttons (the owner's choice of place, 2026-11-18): since 2026-12-24 every check
// has something, and a warning or a notice can be dismissed. The server decides which (its
// health.ts), for whoever asks; this draws them.
import {
  DOWNLOAD_TOPICS,
  type HealthAction,
  type HealthCheck,
  INDEXER_TOPICS,
  OPERATIONS_TOPICS,
} from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
import { line } from '@highsea-tv/tokens'
import {
  Badge,
  type BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
  Icon,
  type IconName,
  Text,
  toast,
  tokens,
  useTheme,
} from '@highsea-tv/ui/native'
import { type ReactNode, useState } from 'react'
import { View } from 'react-native'
import { Loadable } from './loadable.tsx'
import { useRouter } from './navigation.tsx'
import { ExternalLink } from './settings-columns.tsx'
import { useShell } from './shell.tsx'
import { system as messages } from './system-messages.ts'
import { useRelative } from './time.ts'

const sp = tokens.space
const ui = tokens.adminText.ui
const form = tokens.adminText.form

const levels: Record<HealthCheck['level'], { tone: BadgeTone; icon: IconName }> = {
  ok: { tone: 'success', icon: 'success' },
  notice: { tone: 'info', icon: 'info' },
  warning: { tone: 'warning', icon: 'warning' },
  error: { tone: 'danger', icon: 'error' },
}

/** What changes a check: the server and its settings, an indexer, a download, the VPN, a backup. */
export const HEALTH_TOPICS = [
  'server.updated',
  OPERATIONS_TOPICS.settings,
  INDEXER_TOPICS.health,
  DOWNLOAD_TOPICS.queue,
  DOWNLOAD_TOPICS.vpn,
  OPERATIONS_TOPICS.backups,
]

/** Text that breaks anywhere rather than overflow (the web's overflow-wrap: anywhere). */
const ANYWHERE = { overflowWrap: 'anywhere' } as object

const ROW = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: sp['2'] } as const

type Refused = Extract<HealthAction, { downloadId: string }>
type Asking = (Refused & { message: string }) | { kind: 'remove-all'; ids: string[] }

/** The page an `open` leads to, by the end of its address; a newer server's says less. */
const PAGES = [
  'indexers',
  'providers',
  'network',
  'general',
  'downloads',
  'vpn',
  'connections',
  'backups',
  'media',
] as const
const pageOf = (path: string) => {
  const page = path.split('?')[0] ?? ''
  // Downloads itself, not Settings › Downloads, whose address ends the same
  return page === '/downloads' ? 'queue' : (PAGES.find((p) => page.endsWith(`/${p}`)) ?? 'other')
}

export function Health() {
  const t = useT(messages)
  const router = useRouter()
  const { role } = useShell()
  const health = useQuery('system:health', (c) => c.system.healthChecks(), HEALTH_TOPICS)
  const dismissed = useQuery(
    'system:health:dismissed',
    (c) => c.system.dismissedHealthChecks(),
    HEALTH_TOPICS,
  )
  // the question keeps its words while the dialog leaves
  const [asking, setAsking] = useState<Asking | null>(null)
  const [open, setOpen] = useState(false)
  const ask = (a: Asking) => {
    setAsking(a)
    setOpen(true)
  }
  // the check whose button is at work, so only it spins
  const [busy, setBusy] = useState<string | null>(null)
  const dismiss = useAction((c, id: string) => c.system.dismissHealthCheck({ params: { id } }))
  const restore = useAction((c, id: string) => c.system.restoreHealthCheck({ params: { id } }))
  const retry = useAction((c, id: string) => c.system.retryHealthCheck({ params: { id } }))
  const force = useAction((c, id: string) => c.queue.forceImport({ params: { id } }))
  const remove = useAction((c, id: string) =>
    c.queue.remove({ params: { id }, body: { deleteData: true, blocklist: false } }),
  )
  // one at a time: the queue's bulk route is still a draft (library-in-bulk.md › B2), which a real
  // server answers 501. One that fails doesn't stop the rest.
  const removeAll = useAction(async (c, ids: string[]) => {
    const failed: Error[] = []
    for (const id of ids)
      try {
        await c.queue.remove({ params: { id }, body: { deleteData: true, blocklist: false } })
      } catch (e) {
        failed.push(e as Error)
      }
    return { removed: ids.length - failed.length, failed }
  })

  const work = async <R,>(
    key: string,
    run: () => Promise<R>,
    failed: string,
    done?: (r: R) => void,
  ) => {
    setBusy(key)
    try {
      const result = await run()
      done?.(result)
    } catch (e) {
      toast.error(failed, { description: (e as Error).message })
    }
    setBusy(null)
    health.refetch()
    dismissed.refetch()
  }

  const button = (check: HealthCheck, a: HealthAction): ReactNode => {
    if (a.kind === 'guide')
      return (
        <ExternalLink key={a.kind} href={a.url} opensNewTab={t('health.action.opensNewTab')}>
          {t('health.action.guide')}
        </ExternalLink>
      )
    const key = `${a.kind}:${check.id}`
    const press = () => {
      if (a.kind === 'open' || a.kind === 'reverse-proxy') router.push(a.path)
      else if (a.kind === 'retry')
        void work(
          key,
          () => retry.run(check.id),
          t('health.retryFailed'),
          ({ fixed }) =>
            fixed ? toast.success(t('health.fixed')) : toast.error(t('health.stillFailing')),
        )
      else ask({ ...a, message: check.message })
    }
    return (
      <Button key={a.kind} size="sm" variant="secondary" loading={busy === key} onPress={press}>
        {a.kind === 'open' ? t(`health.open.${pageOf(a.path)}`) : t(`health.action.${a.kind}`)}
      </Button>
    )
  }

  const confirmed = () => {
    if (!asking) return
    if (asking.kind === 'remove-all')
      void work(
        'remove-all',
        () => removeAll.run(asking.ids),
        t('health.removeFailed'),
        ({ removed, failed }) => {
          if (removed > 0) toast({ title: t('health.removedAll', { count: removed }) })
          if (failed.length > 0)
            toast.error(t('health.removeAllFailed', { count: failed.length }), {
              description: failed[0]?.message,
            })
        },
      )
    else if (asking.kind === 'remove')
      void work(
        `remove:import-blocked-${asking.downloadId}`,
        () => remove.run(asking.downloadId),
        t('health.removeFailed'),
        () => toast({ title: t('health.removed') }),
      )
    else
      void work(
        `import:import-blocked-${asking.downloadId}`,
        () => force.run(asking.downloadId),
        t('health.importFailed'),
        () => toast({ title: t('health.importing') }),
      )
  }
  const words =
    asking?.kind === 'remove-all'
      ? {
          title: t('health.removeAll.title', { count: asking.ids.length }),
          description: t('health.removeAll.body'),
          confirmLabel: t('health.removeAll'),
        }
      : asking?.kind === 'import'
        ? {
            title: t('health.import.title'),
            description: t(
              asking.refusal === 'quality' || asking.refusal === 'blocked-file'
                ? `health.import.body.${asking.refusal}`
                : 'health.import.body',
            ),
            confirmLabel: t('health.import.confirm'),
          }
        : {
            title: t('health.remove.title'),
            description: t('health.remove.body'),
            confirmLabel: t('health.remove.confirm'),
          }

  return (
    <Loadable query={health} what={t('health.what')}>
      {(checks) => {
        const refused = checks.flatMap((c) =>
          c.actions.flatMap((a) =>
            a.kind === 'remove' && a.refusal === 'not-an-upgrade' ? [a.downloadId] : [],
          ),
        )
        const hidden = dismissed.data ?? []
        return (
          <View style={{ gap: sp['4'] }}>
            {refused.length > 1 && (
              <View style={ROW}>
                <Text color="text-2" style={{ flexShrink: 1 }}>
                  {t('health.refused', { count: refused.length })}
                </Text>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === 'remove-all'}
                  onPress={() => ask({ kind: 'remove-all', ids: refused })}
                >
                  {t('health.removeAll')}
                </Button>
              </View>
            )}
            {checks.length === 0 ? (
              <EmptyState icon="success" title={t('health.none')}>
                {t('health.noneBody')}
              </EmptyState>
            ) : (
              <View role="list" aria-label={t('health.label')} style={{ gap: sp['2'] }}>
                {checks.map((c) => (
                  <Check key={c.id} check={c}>
                    {c.actions.map((a) => button(c, a))}
                    {c.dismissible && (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === `dismiss:${c.id}`}
                        onPress={() =>
                          void work(
                            `dismiss:${c.id}`,
                            () => dismiss.run(c.id),
                            t('health.dismissFailed'),
                          )
                        }
                      >
                        {t('health.dismiss')}
                      </Button>
                    )}
                  </Check>
                ))}
              </View>
            )}
            {hidden.length > 0 && (
              <View style={{ gap: sp['2'] }}>
                <View style={{ gap: sp['0.5'] }}>
                  <Text size={ui.size} leading={ui.leading} weight={600}>
                    {t('health.dismissed')}
                  </Text>
                  <Text variant="caption" color="text-3">
                    {t('health.dismissedBody')}
                  </Text>
                </View>
                <View role="list" aria-label={t('health.dismissed')} style={{ gap: sp['2'] }}>
                  {hidden.map((c) => (
                    <Check key={c.id} check={c}>
                      {role === 'owner' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={busy === `restore:${c.id}`}
                          onPress={() =>
                            void work(
                              `restore:${c.id}`,
                              () => restore.run(c.id),
                              t('health.restoreFailed'),
                            )
                          }
                        >
                          {t('health.restore')}
                        </Button>
                      )}
                    </Check>
                  ))}
                </View>
              </View>
            )}
            <ConfirmDialog
              open={open}
              onClose={() => setOpen(false)}
              {...words}
              description={
                <View style={{ gap: sp['3'] }}>
                  {asking && asking.kind !== 'remove-all' && (
                    <Text size={form.size} leading={form.leading} style={ANYWHERE}>
                      {asking.message}
                    </Text>
                  )}
                  <Text size={form.size} leading={form.leading} color="text-2">
                    {words.description}
                  </Text>
                </View>
              }
              destructive={asking?.kind !== 'import'}
              onConfirm={confirmed}
            />
          </View>
        )
      }}
    </Loadable>
  )
}

/** One check in its box, with its buttons under the message. */
function Check({ check: c, children }: { check: HealthCheck; children: ReactNode }) {
  const t = useT(messages)
  const theme = useTheme()
  const { relative } = useRelative()
  const l = levels[c.level]
  return (
    <View
      role="listitem"
      style={{
        flexDirection: 'row',
        gap: sp['3'],
        padding: sp['4'],
        borderWidth: line.thin,
        borderColor: theme.colors.line,
        borderRadius: tokens.radius.lg,
        backgroundColor: theme.colors.s1,
      }}
    >
      <View style={{ marginTop: sp['0.5'] }}>
        <Icon name={l.icon} size={tokens.icon.size.md} color="text-2" />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: sp['1'] }}>
        <View style={ROW}>
          <Badge tone={l.tone}>{t(`health.${c.level}`)}</Badge>
          <Text size={ui.size} leading={ui.leading} weight={600}>
            {c.source}
          </Text>
          <Text numeric variant="caption" color="text-3">
            {t('health.since', { ago: relative(c.since) })}
          </Text>
        </View>
        <Text color="text-2" style={ANYWHERE}>
          {c.message}
        </Text>
        <View style={[ROW, { marginTop: sp['1'] }]}>{children}</View>
      </View>
    </View>
  )
}
