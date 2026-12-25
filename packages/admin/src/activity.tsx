'use client'
import {
  type BlocklistEntry,
  type HistoryEvent,
  LIST_PAGE,
  type QueueBulkInput,
  type QueueItem,
} from '@highsea-tv/api-contract'
import { bytes, duration, rate } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import type { HighseaClient } from '@highsea-tv/sdk'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
// SPDX-License-Identifier: AGPL-3.0-only
// A7 Activity (activity-downloads.md#activity), ported from the prototype with real data: the
// queue, live, with the states that need a person (stalled, import blocked) explained in the row
// and fixed from it; then history and the blocklist. What real data changes from the prototype:
// - queue actions take the queue row's id (a download), which outlives its torrent;
// - history comes a page at a time, with Show more under it, and failed downloads are an event;
// - history and the blocklist rows carry the movie's title; a blocklist entry whose movie has
//   left the library shows the release alone.
// Drawn with the library's native renderer since D2 (one-client-platform-d.md).
import { admin } from '@highsea-tv/tokens'
import {
  Badge,
  BulkAction,
  BulkBar,
  Button,
  ConfirmDialog,
  columnFor,
  EmptyState,
  Icon,
  type IconName,
  type MenuOption,
  ProgressBar,
  RowActions,
  SelectBox,
  SelectPageBox,
  Table,
  TableBody,
  TableCell,
  type TableColumn,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  TableToolbar,
  Tabs,
  Text,
  TitleCell,
  TitleLink,
  Tooltip,
  toast,
  tokens,
  useSelection,
} from '@highsea-tv/ui/native'
import { useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { activity as messages } from './activity-messages.ts'
import { useBulkReport } from './bulk-parts.tsx'
import { type QueueFilter, queueFilters, torrentTone } from './downloads-status.ts'
import { useKept, useLimit } from './growing.ts'
import { Loadable } from './loadable.tsx'
import { titleOf, titlePath } from './media-links.ts'
import { useDraft } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import {
  HISTORY_COLUMNS,
  HISTORY_COLUMNS_TITLED,
  Muted,
  NoneShown,
  RowMenu,
  ToolbarFigure,
} from './table-parts.tsx'
import { useTabAddress } from './tabs.ts'
import { useRelative } from './time.ts'

export type ActivityTab = 'queue' | 'history' | 'blocklist'
type Tab = ActivityTab
type Filter = QueueFilter

const s = tokens.space
const ui = tokens.adminText.ui

const historyIcon: Record<HistoryEvent['type'], IconName> = {
  grabbed: 'download',
  imported: 'check',
  'import-failed': 'error',
  'download-failed': 'error',
  deleted: 'delete',
  renamed: 'edit',
  blocklisted: 'lock',
  'subtitle-downloaded': 'subtitles',
  'subtitle-synced': 'subtitle-sync',
  'subtitle-upgraded': 'subtitles',
  'subtitle-deleted': 'delete',
  'subtitle-sync-failed': 'warning',
}

const QUEUE_LIVE = ['queue.updated', 'torrents.updated']
/** The queue is shown only while current (HT-119): never an old answer as now. */
const LIVE = { live: true }
const HISTORY_LIVE = ['history.updated', 'movies.updated']

/** The queue's query: its first rows of one filter, with every filter's count. */
const queueQuery = (filter: Filter, limit: number) =>
  [
    `queue:${filter}:${limit}`,
    (c: HighseaClient) => c.queue.page({ query: { filter, limit } }),
    QUEUE_LIVE,
    LIVE,
  ] as const
const loadBlocklist = (c: HighseaClient) => c.blocklist.list()

/** The first `pages` pages of history, following the cursor. */
async function loadHistory(c: HighseaClient, pages: number) {
  const items: HistoryEvent[] = []
  let cursor: string | undefined
  for (let i = 0; i < pages; i++) {
    const page = await c.history.list({ query: { cursor } })
    items.push(...page.items)
    cursor = page.next ?? undefined
    if (!cursor) break
  }
  return { items, more: Boolean(cursor) }
}

export function Activity({ tab = 'queue' }: { tab?: Tab }) {
  const t = useT(messages)
  const setTab = useTabAddress<Tab>('/activity', 'queue')
  // the same answer the Queue tab opens on, for its count
  const queue = useKept(useQuery(...queueQuery('all', LIST_PAGE)))
  const blocklist = useQuery('blocklist', loadBlocklist, ['history.updated'])
  const options = [
    { value: 'queue' as const, label: t('tab.queue'), count: queue.data?.counts.all || undefined },
    { value: 'history' as const, label: t('tab.history') },
    {
      value: 'blocklist' as const,
      label: t('tab.blocklist'),
      count: blocklist.data?.length || undefined,
    },
  ]
  return (
    <AdminPage
      title={t('title')}
      description={t('description')}
      actions={
        <Button icon="import" href="/activity/import">
          {t('manualImport')}
        </Button>
      }
    >
      <Tabs<Tab>
        variant="line"
        aria-label={t('sections')}
        value={tab}
        onValueChange={setTab}
        options={options}
      />
      <View role="tabpanel" aria-label={t(`tab.${tab}`)} style={{ paddingTop: s['5'] }}>
        {tab === 'queue' ? <Queue /> : tab === 'history' ? <ActivityHistory /> : <Blocklist />}
      </View>
    </AdminPage>
  )
}

// ---------------------------------------------------------------- queue

function Queue() {
  const t = useT(messages)
  const locale = useLocale()
  const [filter, setFilter] = useState<Filter>('all')
  const { limit, grow } = useLimit(filter)
  const queue = useKept(useQuery(...queueQuery(filter, limit)))
  // the round's bar (HT-167): it picks from the rows read so far
  const draft = useDraft('library-in-bulk')
  const order = useMemo(
    () => (queue.data?.items ?? []).filter((q) => queueFilters[filter](q.state)).map((q) => q.id),
    [queue.data, filter],
  )
  const selection = useSelection({ order, total: order.length, filterKey: filter })
  const [report, details] = useBulkReport()
  const [bulkRemoving, setBulkRemoving] = useState(false)
  const bulk = useAction((c, body: QueueBulkInput) => c.bulk.queue({ body }))
  const run = (
    action: QueueBulkInput['action'],
    done: (n: number) => string,
    deleteData?: boolean,
  ) =>
    bulk.run({ action, ids: selection.ids, ...(deleteData ? { deleteData } : {}) }).then(
      (outcome) => {
        report({ outcome, done: done(outcome.ids.length) })
        selection.clear()
      },
      (e: Error) => toast.error(t('failed'), { description: e.message }),
    )
  const [removing, setRemoving] = useState<QueueItem | null>(null)
  const pause = useAction((c, id: string) => c.queue.pause({ params: { id } }))
  const resume = useAction((c, id: string) => c.queue.resume({ params: { id } }))
  const remove = useAction((c, id: string) =>
    c.queue.remove({ params: { id }, body: { deleteData: true, blocklist: false } }),
  )
  const force = useAction((c, id: string) => c.queue.forceImport({ params: { id } }))
  const alternative = useAction((c, id: string) =>
    c.queue.searchAlternative({ params: { id }, body: {} }),
  )

  const fail = (what: string) => (e: Error) => toast.error(what, { description: e.message })

  return (
    <Loadable query={queue} what={t('queue.what')}>
      {({ items, counts, downRate }) => {
        if (counts.all === 0)
          return (
            <EmptyState icon="downloads" title={t('queue.empty')}>
              {t('queue.emptyBody')}
            </EmptyState>
          )
        // until the filter's own rows come, those of the last answer that match it
        const shown = items.filter((q) => queueFilters[filter](q.state))
        const more = !queue.waiting && items.length < counts[filter]
        return (
          <TableFrame>
            <TableToolbar>
              <Tabs<Filter>
                aria-label={t('queue.filter')}
                value={filter}
                onValueChange={setFilter}
                options={(['all', 'downloading', 'seeding', 'issues'] as const).map((k) => ({
                  value: k,
                  label: t(`filter.${k}`),
                  count: counts[k],
                }))}
              />
              <ToolbarFigure>{`${rate(downRate)} ↓`}</ToolbarFigure>
            </TableToolbar>
            {draft ? (
              <BulkBar
                selection={selection}
                label={t('bulk')}
                counted={(n) => t('queue.selected', { count: n })}
              >
                <BulkAction
                  icon="pause"
                  loading={bulk.pending}
                  onPress={() => run('pause', (n) => t('done.paused', { count: n }))}
                >
                  {t('bulk.pause')}
                </BulkAction>
                <BulkAction
                  icon="play"
                  loading={bulk.pending}
                  onPress={() => run('resume', (n) => t('done.resumed', { count: n }))}
                >
                  {t('bulk.resume')}
                </BulkAction>
                <BulkAction
                  icon="lock"
                  loading={bulk.pending}
                  onPress={() => run('blocklist', (n) => t('done.blocklisted', { count: n }))}
                >
                  {t('blocklistAgain')}
                </BulkAction>
                <BulkAction variant="danger" icon="delete" onPress={() => setBulkRemoving(true)}>
                  {t('remove')}
                </BulkAction>
              </BulkBar>
            ) : null}
            <View role="tabpanel" aria-label={t(`filter.${filter}`)}>
              {counts[filter] === 0 ? (
                <NoneShown>{t('queue.none')}</NoneShown>
              ) : (
                <Table
                  columns={draft ? [admin.table.checkColumn, ...QUEUE_COLUMNS] : QUEUE_COLUMNS}
                >
                  <TableHeader>
                    <TableRow>
                      {draft ? (
                        <TableHead>
                          <SelectPageBox selection={selection} label={t('col.selectAll')} />
                        </TableHead>
                      ) : null}
                      <TableHead>{t('col.movie')}</TableHead>
                      <TableHead>{t('col.quality')}</TableHead>
                      <TableHead numeric>{t('col.size')}</TableHead>
                      <TableHead>{t('col.progress')}</TableHead>
                      <TableHead numeric>{t('col.down')}</TableHead>
                      <TableHead numeric>{t('col.eta')}</TableHead>
                      <TableHead>{t('col.status')}</TableHead>
                      <TableHead hidden>{t('col.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody onEnd={more ? grow : undefined}>
                    {shown.map((q) => {
                      const tone = torrentTone[q.state]
                      const issue = queueFilters.issues(q.state)
                      const title = titleOf(q)
                      const href = titlePath(q)
                      const more: MenuOption[] = [
                        ...(q.state === 'import-blocked'
                          ? [
                              {
                                label: t('forceImport'),
                                icon: 'check' as const,
                                onSelect: () =>
                                  force
                                    .run(q.id)
                                    .then(
                                      () =>
                                        toast.success(t('done.forced'), { description: q.title }),
                                      fail(t('fail.import')),
                                    ),
                              },
                            ]
                          : []),
                        {
                          label: t('blocklistAgain'),
                          icon: 'lock',
                          onSelect: () => alternative.run(q.id).catch(fail(t('fail.search'))),
                        },
                        { label: t('remove'), icon: 'delete', onSelect: () => setRemoving(q) },
                      ]
                      return (
                        <TableRow key={q.id} selected={draft ? selection.has(q.id) : undefined}>
                          {draft ? (
                            <TableCell tall>
                              <SelectBox
                                selection={selection}
                                id={q.id}
                                label={t('col.select', { title })}
                              />
                            </TableCell>
                          ) : null}
                          <TableCell tall truncate>
                            <TitleCell
                              title={href ? <TitleLink href={href}>{title}</TitleLink> : title}
                              detail={q.release}
                              art={q.poster}
                            />
                          </TableCell>
                          <TableCell>
                            <Muted>{q.quality ?? '—'}</Muted>
                          </TableCell>
                          <TableCell numeric>{bytes(q.size)}</TableCell>
                          <TableCell>
                            <View style={{ width: PROGRESS_WIDTH }}>
                              <ProgressBar
                                look="panel"
                                value={q.progress * 100}
                                tone={tone.bar}
                                showValue
                                label={t('progressOf', { title: q.title })}
                              />
                            </View>
                          </TableCell>
                          <TableCell numeric>{q.downRate ? rate(q.downRate) : '—'}</TableCell>
                          <TableCell numeric>
                            {q.state === 'downloading' && q.eta ? duration(q.eta, locale) : '—'}
                          </TableCell>
                          <TableCell>
                            {/* the reason on one line, whole in its tooltip, so the row keeps its height */}
                            <View style={{ gap: s['0.5'], minWidth: 0 }}>
                              <View style={{ flexDirection: 'row' }}>
                                <Badge tone={tone.tone}>{t(`state.${q.state}`)}</Badge>
                              </View>
                              {issue && q.stateReason ? (
                                <Tooltip content={q.stateReason} whenTruncated>
                                  <Text variant="caption" color="text-3" numberOfLines={1}>
                                    {q.stateReason}
                                  </Text>
                                </Tooltip>
                              ) : null}
                            </View>
                          </TableCell>
                          <TableCell align="end">
                            <View
                              style={{ flexDirection: 'row', alignItems: 'center', gap: s['1'] }}
                            >
                              {q.state === 'import-blocked' && (
                                <Button
                                  size="sm"
                                  onPress={() =>
                                    alternative
                                      .run(q.id)
                                      .then(
                                        () =>
                                          toast({ title: t('done.another'), description: q.title }),
                                        fail(t('fail.search')),
                                      )
                                  }
                                >
                                  {t('findAnother')}
                                </Button>
                              )}
                              {q.state === 'stalled' && (
                                <Button
                                  size="sm"
                                  onPress={() =>
                                    alternative.run(q.id).then(
                                      () =>
                                        toast({
                                          title: t('done.replace'),
                                          description: t('done.replaceBody', {
                                            release: q.release,
                                          }),
                                        }),
                                      fail(t('fail.search')),
                                    )
                                  }
                                >
                                  {t('replace')}
                                </Button>
                              )}
                              <RowActions>
                                {q.state === 'paused' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    iconOnly
                                    icon="play"
                                    accessibilityLabel={t('resume', { title: q.title })}
                                    onPress={() => resume.run(q.id).catch(fail(t('fail.resume')))}
                                  />
                                ) : q.state === 'downloading' ||
                                  q.state === 'queued' ||
                                  q.state === 'stalled' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    iconOnly
                                    icon="pause"
                                    accessibilityLabel={t('pause', { title: q.title })}
                                    onPress={() => pause.run(q.id).catch(fail(t('fail.pause')))}
                                  />
                                ) : null}
                              </RowActions>
                              <RowMenu label={t('more', { title: q.title })} items={more} />
                            </View>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
            </View>
            <ConfirmDialog
              open={!!removing}
              onClose={() => setRemoving(null)}
              title={t('remove.title', { title: removing?.title ?? t('remove.this') })}
              description={t('remove.body')}
              confirmLabel={t('remove.confirm')}
              destructive
              onConfirm={() =>
                removing &&
                remove
                  .run(removing.id)
                  .then(() => toast({ title: t('done.removed') }), fail(t('fail.remove')))
              }
            />
            <ConfirmDialog
              open={bulkRemoving}
              onClose={() => setBulkRemoving(false)}
              title={t('bulkRemove.title', { count: selection.count })}
              description={t('bulkRemove.body')}
              confirmLabel={t('remove.confirm')}
              cancelLabel={t('cancel')}
              destructive
              onConfirm={() => run('remove', (n) => t('done.removedMany', { count: n }), true)}
            />
            {details}
          </TableFrame>
        )
      }}
    </Loadable>
  )
}

/** A progress column's width (the web's w-40). */
const PROGRESS_WIDTH = admin.progressWidth
const col = admin.table.column

/**
 * The tables' fixed columns (HT-161), so a live update never moves them: the title takes the rest,
 * and in a narrow frame Size hides first, then ETA, Quality and the rate.
 */
const QUEUE_COLUMNS: readonly TableColumn[] = [
  'fill',
  { width: col.quality, hide: 3 },
  { width: col.size, hide: 1 },
  columnFor(PROGRESS_WIDTH),
  { width: col.rate, hide: 4 },
  { width: col.eta, hide: 2 },
  admin.activity.columns.status,
  admin.activity.columns.actions,
]
/** The blocklist's (the reason the web's max-w-80): the indexer hides first. */
const BLOCKLIST_COLUMNS: readonly TableColumn[] = [
  'fill',
  { width: col.source, hide: 1 },
  { width: admin.activity.blockReasonWidth, hide: 2 },
  col.when,
  admin.activity.columns.unblock,
]

// ---------------------------------------------------------------- history

function ActivityHistory() {
  const t = useT(messages)
  const [pages, setPages] = useState(1)
  const data = useQuery(`activity-history:${pages}`, (c) => loadHistory(c, pages), HISTORY_LIVE)
  // Show more keeps what's on screen while the longer list loads
  const last = useRef<Awaited<ReturnType<typeof loadHistory>>>(null)
  if (data.status === 'success') last.current = data.data
  const kept = data.status === 'loading' && pages > 1 ? last.current : null
  const shown = kept
    ? {
        status: 'success' as const,
        data: kept,
        error: undefined,
        refetch: data.refetch,
        refresh: data.refresh,
      }
    : data
  return (
    <Loadable query={shown} what={t('history.what')}>
      {({ items, more }) =>
        items.length === 0 ? (
          <EmptyState icon="clock" title={t('history.empty')}>
            {t('history.emptyBody')}
          </EmptyState>
        ) : (
          <View style={{ gap: s['4'] }}>
            <TableFrame>
              <HistoryTable events={items} showTitle />
            </TableFrame>
            {more && (
              <View style={{ alignItems: 'center' }}>
                <Button loading={Boolean(kept)} onPress={() => setPages(pages + 1)}>
                  {t('history.more')}
                </Button>
              </View>
            )}
          </View>
        )
      }
    </Loadable>
  )
}

/** The prototype's HistoryTable (movies/detail.tsx), with the movie's title when `showTitle`. */
function HistoryTable({ events, showTitle }: { events: HistoryEvent[]; showTitle?: boolean }) {
  const t = useT(messages)
  const { relative } = useRelative()
  return (
    <Table columns={showTitle ? HISTORY_COLUMNS_TITLED : HISTORY_COLUMNS}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('col.event')}</TableHead>
          {showTitle && <TableHead>{t('col.movie')}</TableHead>}
          <TableHead>{t('col.release')}</TableHead>
          <TableHead>{t('col.source')}</TableHead>
          <TableHead numeric>{t('col.when')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((e) => (
          <TableRow key={e.id}>
            <TableCell>
              <Icon name={historyIcon[e.type]} size={tokens.icon.size.xs} color="text-3" />
              <Text size={ui.size} leading={ui.leading} numberOfLines={1}>
                {t(`event.${e.type}`)}
              </Text>
            </TableCell>
            {showTitle && (
              <TableCell tall truncate>
                <TitleCell
                  title={
                    <TitleLink href={titlePath(e) ?? ''}>{titleOf({ ...e, year: null })}</TitleLink>
                  }
                  art={e.poster}
                />
              </TableCell>
            )}
            <TableCell tall={Boolean(e.message && e.sourceTitle)} truncate>
              <TitleCell
                title={e.message ?? e.sourceTitle ?? '—'}
                detail={e.message ? (e.sourceTitle ?? undefined) : undefined}
              />
            </TableCell>
            <TableCell>
              <Muted>{e.indexer ?? '—'}</Muted>
            </TableCell>
            <TableCell numeric>{relative(e.date)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

// ---------------------------------------------------------------- blocklist

function Blocklist() {
  const t = useT(messages)
  const { relative } = useRelative()
  const list = useQuery('blocklist', loadBlocklist, ['history.updated'])
  const remove = useAction((c, id: string) => c.blocklist.remove({ params: { id } }))
  // the round's bar (HT-167): Unblock many at once
  const draft = useDraft('library-in-bulk')
  const order = useMemo(() => (list.data ?? []).map((b) => b.id), [list.data])
  const selection = useSelection({ order, total: order.length })
  const [report, details] = useBulkReport()
  const unblock = useAction((c, ids: string[]) =>
    c.bulk.blocklist({ body: { action: 'unblock', ids } }),
  )
  const release = (b: BlocklistEntry) =>
    b.title === null || titlePath(b) === null ? (
      b.sourceTitle
    ) : (
      <TitleLink href={titlePath(b) ?? ''}>
        {titleOf({ ...b, title: b.title, year: null })}
      </TitleLink>
    )
  return (
    <Loadable query={list} what={t('blocklist.what')}>
      {(xs) =>
        xs.length === 0 ? (
          <EmptyState icon="shield" title={t('blocklist.empty')}>
            {t('blocklist.emptyBody')}
          </EmptyState>
        ) : (
          <TableFrame>
            {draft ? (
              <BulkBar
                selection={selection}
                label={t('bulk')}
                counted={(n) => t('blocklist.selected', { count: n })}
              >
                <BulkAction
                  icon="check"
                  loading={unblock.pending}
                  onPress={() =>
                    unblock.run(selection.ids).then(
                      (outcome) => {
                        report({
                          outcome,
                          done: t('done.unblockedMany', { count: outcome.ids.length }),
                        })
                        selection.clear()
                      },
                      (e: Error) => toast.error(t('fail.unblock'), { description: e.message }),
                    )
                  }
                >
                  {t('bulk.unblock')}
                </BulkAction>
              </BulkBar>
            ) : null}
            {details}
            <Table
              columns={draft ? [admin.table.checkColumn, ...BLOCKLIST_COLUMNS] : BLOCKLIST_COLUMNS}
            >
              <TableHeader>
                <TableRow>
                  {draft ? (
                    <TableHead>
                      <SelectPageBox selection={selection} label={t('col.selectAll')} />
                    </TableHead>
                  ) : null}
                  <TableHead>{t('col.release')}</TableHead>
                  <TableHead>{t('col.indexer')}</TableHead>
                  <TableHead>{t('col.reason')}</TableHead>
                  <TableHead numeric>{t('col.when')}</TableHead>
                  <TableHead hidden>{t('col.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {xs.map((b) => (
                  <TableRow key={b.id} selected={draft ? selection.has(b.id) : undefined}>
                    {draft ? (
                      <TableCell tall={titlePath(b) !== null}>
                        <SelectBox
                          selection={selection}
                          id={b.id}
                          label={t('col.select', { title: b.sourceTitle })}
                        />
                      </TableCell>
                    ) : null}
                    <TableCell tall={titlePath(b) !== null} truncate>
                      <TitleCell
                        title={release(b)}
                        detail={titlePath(b) === null ? undefined : b.sourceTitle}
                        art={titlePath(b) === null ? undefined : b.poster}
                      />
                    </TableCell>
                    <TableCell>
                      <Muted>{b.indexer ?? '—'}</Muted>
                    </TableCell>
                    <TableCell>
                      <Muted>{b.reason}</Muted>
                    </TableCell>
                    <TableCell numeric>{relative(b.date)}</TableCell>
                    <TableCell align="end">
                      <Button
                        size="sm"
                        variant="ghost"
                        accessibilityLabel={t('unblockOf', { release: b.sourceTitle })}
                        onPress={() =>
                          remove.run(b.id).then(
                            () =>
                              toast({
                                title: t('done.unblocked'),
                                description: t('done.unblockedBody'),
                              }),
                            (e: Error) =>
                              toast.error(t('fail.unblock'), { description: e.message }),
                          )
                        }
                      >
                        {t('unblock')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
        )
      }
    </Loadable>
  )
}
