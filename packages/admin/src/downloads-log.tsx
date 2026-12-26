'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Downloads' History and Blocklist: what happened, and the releases highsea won't grab, with the
// downloads list's tools (search, filters, sorting, a menu on each row) and its stacked rows on a
// phone. The server searches, filters and sorts both (downloadLists in the contract).
import {
  BLOCKLIST_CAUSES,
  BLOCKLIST_SORTS,
  type BlocklistActInput,
  type BlocklistEntry,
  type BlocklistQuery,
  type BlocklistSort,
  HISTORY_SINCE,
  HISTORY_SORTS,
  type HistoryEvent,
  type HistoryFilter,
  type HistorySearchQuery,
  type HistorySort,
  historyFilters,
} from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
import { admin } from '@highsea-tv/tokens'
import {
  BulkAction,
  BulkBar,
  Button,
  ConfirmDialog,
  EmptyState,
  Icon,
  type IconName,
  type MenuOption,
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
  Text,
  TitleCell,
  TitleLink,
  toast,
  tokens,
  useSelection,
} from '@highsea-tv/ui/native'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useBulkReport } from './bulk-parts.tsx'
import { failed } from './download-parts.tsx'
import { downloadsList as messages } from './downloads-list-messages.ts'
import { downloads as downloadsMessages } from './downloads-messages.ts'
import { useKept, useLimit } from './growing.ts'
import {
  ANY,
  ListTools,
  More,
  type Pick,
  SortHead,
  type Sorting,
  Stack,
  StackLine,
  StackRow,
  same,
  unlessAny,
  useSettled,
  useTables,
} from './list-tools.tsx'
import { Loadable } from './loadable.tsx'
import { titleOf, titlePath } from './media-links.ts'
import { useRouter } from './navigation.tsx'
import { Muted, NoneShown, Release, RowMenu } from './table-parts.tsx'
import { useRelative } from './time.ts'

const sp = tokens.space
const ui = tokens.adminText.ui
const col = admin.table.column

/** An event's icon: a grab arriving, a file landing, what went wrong. */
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

/** The search, media and indexer filters both lists have. */
function useFilters() {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<string>(ANY)
  const [indexer, setIndexer] = useState<string>(ANY)
  const q = useSettled(text.trim())
  return {
    text,
    setText,
    kind,
    setKind,
    indexer,
    setIndexer,
    query: {
      q: q || undefined,
      kind: unlessAny(kind) as 'movie' | 'show' | undefined,
      indexer: unlessAny(indexer),
    },
  }
}

/** Their menus, from the indexers the list has. */
function usePicks(f: ReturnType<typeof useFilters>, indexers: readonly string[]): Pick[] {
  const t = useT(messages)
  return [
    {
      label: t('kind'),
      any: t('kind.all'),
      value: f.kind,
      set: f.setKind,
      options: (['movie', 'show'] as const).map((k) => ({ value: k, label: t(`kind.${k}`) })),
    },
    {
      label: t('indexer'),
      any: t('indexer.all'),
      value: f.indexer,
      set: f.setIndexer,
      options: indexers.map(same),
    },
  ]
}

const TOPICS = ['history.updated', 'movies.updated', 'shows.updated']
const wayOf = (down: boolean) => (down ? 'down' : 'up')

// ---------------------------------------------------------------- history

const LATEST_FIRST = new Set<'when'>(['when'])
const HISTORY_COLUMNS: readonly TableColumn[] = [
  col.event,
  { width: '28%' },
  'fill',
  { width: col.source, hide: 1 },
  col.when,
  admin.table.checkColumn + sp['4'],
]
const FILTERS = Object.keys(historyFilters) as HistoryFilter[]
const SINCE = Object.keys(HISTORY_SINCE) as (keyof typeof HISTORY_SINCE)[]

export function HistoryList() {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const wide = useTables()
  const router = useRouter()
  const { relative } = useRelative()
  const filters = useFilters()
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const [since, setSince] = useState<string>(ANY)
  const [sort, setSort] = useState<Sorting<HistorySort>>({ by: 'when', down: true })
  const [blocking, setBlocking] = useState<HistoryEvent | null>(null)
  const asked: HistorySearchQuery = {
    ...filters.query,
    filter,
    since: unlessAny(since) as HistorySearchQuery['since'],
    sort: sort.by,
    way: wayOf(sort.down),
  }
  const key = JSON.stringify(asked)
  const { limit, grow } = useLimit(key)
  const query = useKept(
    useQuery(
      `history:${key}:${limit}`,
      (c) => c.downloadLists.history({ query: { ...asked, limit } }),
      TOPICS,
    ),
  )
  const block = useAction((c, id: string) => c.downloadLists.blockEvent({ params: { id } }))
  const picks = usePicks(filters, query.data?.indexers ?? [])

  const menuOf = (e: HistoryEvent): MenuOption[] => [
    {
      label: e.show ? td('openShow') : td('openMovie'),
      icon: e.show ? 'tv' : 'movie',
      closes: 'leave',
      onSelect: () => router.push(titlePath(e) ?? ''),
    },
    {
      label: t('onlyThis'),
      icon: 'clock',
      onSelect: () => {
        setFilter('all')
        filters.setText(titleOf({ ...e, year: null }))
      },
    },
    // a release that came to something can still be the wrong one
    ...(e.type === 'grabbed' || e.type === 'imported' || e.type.endsWith('-failed')
      ? e.type.startsWith('subtitle')
        ? []
        : [
            {
              label: t('blocklistAgain'),
              icon: 'search' as const,
              onSelect: () => setBlocking(e),
            },
          ]
      : []),
  ]
  const event = (e: HistoryEvent) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['2'], minWidth: 0 }}>
      <Icon
        name={historyIcon[e.type]}
        size={tokens.icon.size.xs}
        color={historyFilters.failed(e.type) ? 'danger' : 'text-3'}
      />
      <Text size={ui.size} leading={ui.leading} numberOfLines={1}>
        {t(`event.${e.type}`)}
      </Text>
    </View>
  )
  const link = (e: HistoryEvent) => (
    <TitleLink href={titlePath(e) ?? ''}>{titleOf({ ...e, year: null })}</TitleLink>
  )
  const menu = (e: HistoryEvent) => (
    <RowMenu label={t('moreFor', { title: titleOf(e) })} items={menuOf(e)} />
  )
  const head = (by: HistorySort, label: string, numeric = false) => (
    <SortHead
      label={label}
      numeric={numeric}
      way={sort.by === by ? (sort.down ? 'down' : 'up') : null}
      onPress={() => setSort({ by, down: sort.by === by ? !sort.down : by === 'when' })}
    />
  )
  return (
    <>
      <Loadable query={query} what={t('log.what')}>
        {({ items, total, all, counts }) => {
          const more = !query.waiting && items.length < total
          return all === 0 ? (
            <EmptyState icon="clock" title={t('history.empty')}>
              {t('history.emptyBody')}
            </EmptyState>
          ) : (
            <TableFrame>
              <ListTools<HistoryFilter, HistorySort>
                tabs={{
                  label: t('log.filterBy'),
                  value: filter,
                  set: setFilter,
                  options: FILTERS.map((k) => ({
                    value: k,
                    label: t(`log.${k}`),
                    count: counts[k],
                  })),
                }}
                search={{ label: t('log.search'), value: filters.text, set: filters.setText }}
                picks={[
                  ...picks,
                  {
                    label: t('since'),
                    any: t('since.all'),
                    value: since,
                    set: setSince,
                    options: SINCE.map((k) => ({
                      value: k,
                      label: t(`since.${k}`),
                    })),
                  },
                ]}
                sort={{
                  value: sort,
                  set: setSort,
                  downFirst: LATEST_FIRST,
                  options: HISTORY_SORTS.map((k) => ({ value: k, label: t(`sort.${k}`) })),
                }}
              />
              {items.length === 0 ? (
                <NoneShown>{t('log.none')}</NoneShown>
              ) : wide ? (
                <Table columns={HISTORY_COLUMNS} label={t('tab.history')}>
                  <TableHeader>
                    <TableRow>
                      {head('event', t('col.event'))}
                      {head('title', t('col.title'))}
                      <TableHead>{t('col.release')}</TableHead>
                      {head('indexer', t('col.indexer'))}
                      {head('when', t('col.when'), true)}
                      <TableHead hidden>{t('col.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody onEnd={more ? grow : undefined}>
                    {items.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell>{event(e)}</TableCell>
                        <TableCell tall truncate>
                          <TitleCell title={link(e)} art={e.poster} />
                        </TableCell>
                        <TableCell tall={Boolean(e.message)} truncate>
                          {e.message ? (
                            <TitleCell
                              title={
                                <Text size={ui.size} leading={ui.leading} numberOfLines={1}>
                                  {e.message}
                                </Text>
                              }
                              detail={e.sourceTitle}
                            />
                          ) : (
                            <Release>{e.sourceTitle}</Release>
                          )}
                        </TableCell>
                        <TableCell>
                          <Muted>{e.indexer ?? '—'}</Muted>
                        </TableCell>
                        <TableCell numeric>{relative(e.date)}</TableCell>
                        <TableCell align="end">{menu(e)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Stack label={t('tab.history')} figure={t('log.count', { count: total })}>
                  {items.map((e) => (
                    <StackRow
                      key={e.id}
                      title={<TitleCell title={link(e)} detail={e.sourceTitle} art={e.poster} />}
                      menu={menu(e)}
                    >
                      <StackLine>
                        {event(e)}
                        <Text numeric variant="caption" color="text-3">
                          {[e.indexer, relative(e.date)].filter(Boolean).join(' · ')}
                        </Text>
                      </StackLine>
                      {e.message ? (
                        <Text variant="caption" color="text-2">
                          {e.message}
                        </Text>
                      ) : null}
                    </StackRow>
                  ))}
                  {more ? <More onPress={grow}>{t('history.more')}</More> : null}
                </Stack>
              )}
            </TableFrame>
          )
        }}
      </Loadable>
      <ConfirmDialog
        open={blocking !== null}
        onClose={() => setBlocking(null)}
        destructive
        title={t('blocklist.title', { count: 1 })}
        description={t('blocklist.body')}
        confirmLabel={t('blocklist.confirm')}
        cancelLabel={td('cancel')}
        onConfirm={() => {
          if (!blocking) return
          block.run(blocking.id).then(() => {
            setBlocking(null)
            toast({ title: t('done.blocked') })
            query.refetch()
          }, failed(td))
        }}
      />
    </>
  )
}

// ---------------------------------------------------------------- blocklist

const named = (b: BlocklistEntry) =>
  b.title === null ? b.sourceTitle : titleOf({ ...b, title: b.title })
const BLOCKED_COLUMNS: readonly TableColumn[] = [
  admin.table.checkColumn,
  'fill',
  { width: admin.activity.blockReasonWidth, hide: 2 },
  { width: col.source, hide: 1 },
  col.when,
  admin.activity.columns.actions,
]

export function BlockedList() {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const wide = useTables()
  const router = useRouter()
  const { relative } = useRelative()
  const filters = useFilters()
  const [cause, setCause] = useState<string>(ANY)
  const [sort, setSort] = useState<Sorting<BlocklistSort>>({ by: 'when', down: true })
  const asked: BlocklistQuery = {
    ...filters.query,
    cause: unlessAny(cause) as BlocklistQuery['cause'],
    sort: sort.by,
    way: wayOf(sort.down),
  }
  const key = JSON.stringify(asked)
  const { limit, grow } = useLimit(key)
  const query = useKept(
    useQuery(
      `blocklist:${key}:${limit}`,
      (c) => c.downloadLists.blocklist({ query: { ...asked, limit } }),
      TOPICS,
    ),
  )
  const picks = usePicks(filters, query.data?.indexers ?? [])
  const order = useMemo(() => (query.data?.items ?? []).map((b) => b.id), [query.data])
  const selection = useSelection({ order, total: order.length, filterKey: key })
  const [report, reported] = useBulkReport()
  const act = useAction((c, body: BlocklistActInput) => c.downloadLists.blocklistAct({ body }))
  const unblock = (b: BlocklistEntry, again: boolean) =>
    act.run({ action: again ? 'search' : 'unblock', ids: [b.id] }).then((outcome) => {
      if (selection.has(b.id)) selection.toggle(b.id, false)
      if (outcome.skipped.length) report({ outcome, done: '' })
      else
        toast(
          again
            ? { title: t('done.unblockedSearch') }
            : { title: t('done.unblocked'), description: t('done.unblockedBody') },
        )
      query.refetch()
    }, failed(td))
  const unblockPicked = () =>
    act.run({ action: 'unblock', ids: selection.ids }).then((outcome) => {
      report({ outcome, done: t('done.unblockedMany', { count: outcome.ids.length }) })
      selection.clear()
      query.refetch()
    }, failed(td))
  const menuOf = (b: BlocklistEntry): MenuOption[] => {
    const path = titlePath(b)
    return [
      ...(path
        ? [
            {
              label: b.show ? td('openShow') : td('openMovie'),
              icon: b.show ? ('tv' as const) : ('movie' as const),
              closes: 'leave' as const,
              onSelect: () => router.push(path),
            },
          ]
        : []),
      { label: t('unblockSearch'), icon: 'search', onSelect: () => unblock(b, true) },
    ]
  }
  const pick = (b: BlocklistEntry) => (
    <SelectBox selection={selection} id={b.id} label={t('col.select', { title: b.sourceTitle })} />
  )
  const name = (b: BlocklistEntry) => {
    const path = titlePath(b)
    return (
      <TitleCell
        title={path ? <TitleLink href={path}>{named({ ...b, year: null })}</TitleLink> : named(b)}
        detail={path ? b.sourceTitle : undefined}
        art={b.poster}
      />
    )
  }
  const actions = (b: BlocklistEntry) => (
    <Button
      size="sm"
      variant={wide ? 'ghost' : undefined}
      accessibilityLabel={t('unblockOf', { release: b.sourceTitle })}
      onPress={() => unblock(b, false)}
    >
      {t('unblock')}
    </Button>
  )
  const menu = (b: BlocklistEntry) => (
    <RowMenu label={t('moreFor', { title: named(b) })} items={menuOf(b)} />
  )
  const head = (by: BlocklistSort, label: string, numeric = false) => (
    <SortHead
      label={label}
      numeric={numeric}
      way={sort.by === by ? (sort.down ? 'down' : 'up') : null}
      onPress={() => setSort({ by, down: sort.by === by ? !sort.down : by === 'when' })}
    />
  )
  const all = <SelectPageBox selection={selection} label={t('col.selectAll')} />
  return (
    <>
      <Loadable query={query} what={t('blocked.what')}>
        {({ items, total, all: any }) => {
          const more = !query.waiting && items.length < total
          return any === 0 ? (
            <EmptyState icon="shield" title={t('blocklist.empty')}>
              {t('blocklist.emptyBody')}
            </EmptyState>
          ) : (
            <TableFrame>
              <ListTools<never, BlocklistSort>
                search={{ label: t('blocked.search'), value: filters.text, set: filters.setText }}
                picks={[
                  {
                    label: t('reason'),
                    any: t('reason.all'),
                    value: cause,
                    set: setCause,
                    options: BLOCKLIST_CAUSES.map((k) => ({ value: k, label: t(`reason.${k}`) })),
                  },
                  ...picks,
                ]}
                sort={{
                  value: sort,
                  set: setSort,
                  downFirst: LATEST_FIRST,
                  options: BLOCKLIST_SORTS.map((k) => ({ value: k, label: t(`sort.${k}`) })),
                }}
              />
              <BulkBar
                selection={selection}
                label={t('bulk')}
                counted={(count) => t('blocklist.selected', { count })}
              >
                <BulkAction icon="check" onPress={unblockPicked}>
                  {t('bulk.unblock')}
                </BulkAction>
              </BulkBar>
              {items.length === 0 ? (
                <NoneShown>{t('blocked.none')}</NoneShown>
              ) : wide ? (
                <Table columns={BLOCKED_COLUMNS} label={t('tab.blocklist')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{all}</TableHead>
                      {head('title', t('col.title'))}
                      {head('reason', t('col.reason'))}
                      {head('indexer', t('col.indexer'))}
                      {head('when', t('col.when'), true)}
                      <TableHead hidden>{t('col.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody onEnd={more ? grow : undefined}>
                    {items.map((b) => (
                      <TableRow key={b.id} selected={selection.has(b.id)}>
                        <TableCell tall>{pick(b)}</TableCell>
                        <TableCell tall truncate>
                          {name(b)}
                        </TableCell>
                        <TableCell truncate>
                          <Muted>{b.reason}</Muted>
                        </TableCell>
                        <TableCell>
                          <Muted>{b.indexer ?? '—'}</Muted>
                        </TableCell>
                        <TableCell numeric>{relative(b.date)}</TableCell>
                        <TableCell align="end">
                          <View
                            style={{ flexDirection: 'row', alignItems: 'center', gap: sp['1'] }}
                          >
                            {actions(b)}
                            {menu(b)}
                          </View>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Stack
                  label={t('tab.blocklist')}
                  head={all}
                  figure={t('blocked.count', { count: total })}
                >
                  {items.map((b) => (
                    <StackRow
                      key={b.id}
                      selected={selection.has(b.id)}
                      box={pick(b)}
                      title={name(b)}
                      menu={menu(b)}
                    >
                      <Text variant="caption" color="text-2">
                        {b.reason}
                      </Text>
                      <StackLine>
                        <Text numeric variant="caption" color="text-3">
                          {[b.indexer, relative(b.date)].filter(Boolean).join(' · ')}
                        </Text>
                        {actions(b)}
                      </StackLine>
                    </StackRow>
                  ))}
                  {more ? <More onPress={grow}>{t('history.more')}</More> : null}
                </Stack>
              )}
            </TableFrame>
          )
        }}
      </Loadable>
      {reported}
    </>
  )
}
