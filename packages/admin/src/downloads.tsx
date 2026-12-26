'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Downloads: everything highsea is fetching or seeding, in one list by title and in the order it
// will download, with search, filters, sorting, every control on each row, and the same for several
// at once. History and the Blocklist are its other tabs (downloads-log.tsx). It took the place of
// Activity and the old Downloads, which listed the same torrents twice.
//
// - The server searches, filters and sorts (downloadLists in the contract) and sends the first rows,
//   so the list stays quick with thousands; it grows as it's scrolled, and only the rows near
//   the screen are asked for again (growing.ts).
// - Rates change every second and no event says so: the list is read again quietly every two.
// - The VPN is in the status bar (shell.tsx), and here only while it needs a person.
// - A compact window stacks each row and folds the filters into a sheet (list-tools.tsx).
import {
  DOWNLOAD_SORTS,
  type DownloadFilter,
  type DownloadKind,
  type DownloadRow,
  type DownloadSort,
  type DownloadsActInput,
  type DownloadsPage,
  downloadFilters,
  type TorrentLimits,
} from '@highsea-tv/api-contract'
import { bytes, duration, percent, rate } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
import { admin } from '@highsea-tv/tokens'
import {
  Badge,
  BulkAction,
  BulkBar,
  Button,
  Checkbox,
  ConfirmDialog,
  columnFor,
  EmptyState,
  Menu,
  type MenuOption,
  ProgressBar,
  RowActions,
  SelectBox,
  SelectPageBox,
  Sheet,
  Table,
  TableBody,
  TableCell,
  type TableColumn,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  Text,
  TitleButton,
  TitleCell,
  Tooltip,
  toast,
  tokens,
  useRegularWindow,
  useSelection,
} from '@highsea-tv/ui/native'
import { type ComponentRef, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { useBulkReport } from './bulk-parts.tsx'
import {
  AddTorrentDialog,
  Files,
  failed,
  General,
  importPath,
  LIVE,
  LimitsDialog,
  RATES_EVERY,
  SeedingRule,
  sentence,
  Trackers,
  VpnBanner,
} from './download-parts.tsx'
import { downloadsList as messages } from './downloads-list-messages.ts'
import { BlockedList, HistoryList } from './downloads-log.tsx'
import { downloads as downloadsMessages } from './downloads-messages.ts'
import { torrentTone } from './downloads-status.ts'
import { useHeldRows, useWindow } from './growing.ts'
import {
  ANY,
  ListTools,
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
import { AdminPage } from './shell.tsx'
import { NoneShown, Release, RowMenu } from './table-parts.tsx'
import { useTabAddress } from './tabs.ts'

export type DownloadsTab = 'list' | 'history' | 'blocklist'
type Row = DownloadRow

const sp = tokens.space
const col = admin.table.column

const PAUSABLE = new Set<Row['state']>(['downloading', 'queued', 'stalled', 'seeding', 'checking'])
const HALTED = new Set<Row['state']>(['paused', 'error'])
const FILTERS = Object.keys(downloadFilters) as DownloadFilter[]
/** Which way a sort starts: the most useful end first. */
const DOWN_FIRST = new Set<DownloadSort>(['size', 'progress', 'speed', 'ratio', 'added'])

// ---------------------------------------------------------------- the list's choices

/** What the list shows and in which order, and the server's answer to it. */
function useDownloadList(shown: boolean) {
  const [filter, setFilter] = useState<DownloadFilter>('all')
  const [text, setText] = useState('')
  const [kind, setKind] = useState<string>(ANY)
  const [quality, setQuality] = useState<string>(ANY)
  const [indexer, setIndexer] = useState<string>(ANY)
  const [sort, setSort] = useState<Sorting<DownloadSort>>({ by: 'queue', down: false })
  const q = useSettled(text.trim())
  const matching = {
    filter,
    q: q || undefined,
    kind: unlessAny(kind) as DownloadKind | undefined,
    quality: unlessAny(quality),
    indexer: unlessAny(indexer),
  }
  const matchingKey = JSON.stringify(matching)
  const key = `${matchingKey}:${sort.by}:${sort.down}`
  const { from, limit, look } = useWindow(key)
  const query = useHeldRows(
    key,
    useQuery(
      `downloads:${key}:${from}:${limit}`,
      (c) =>
        c.downloadLists.downloads({
          query: { ...matching, sort: sort.by, way: sort.down ? 'down' : 'up', from, limit },
        }),
      LIVE,
      // the other tabs only need its count, which the events keep
      shown ? { interval: RATES_EVERY } : {},
    ),
  )
  return {
    query,
    // not while another list's rows are still on the page
    look: query.own ? look : undefined,
    matching,
    matchingKey,
    filter,
    setFilter,
    text,
    setText,
    kind,
    setKind,
    quality,
    setQuality,
    indexer,
    setIndexer,
    sort,
    setSort,
  }
}
type DownloadList = ReturnType<typeof useDownloadList>

// ---------------------------------------------------------------- the page

export function Downloads({ tab = 'list' }: { tab?: DownloadsTab }) {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const setTab = useTabAddress<DownloadsTab>('/downloads', 'list')
  const router = useRouter()
  const list = useDownloadList(tab === 'list')
  const { query } = list
  const limits = useQuery('torrents:limits', (c) => c.downloads.limits(), ['torrents.updated'])
  const blocked = useQuery(
    'blocklist:count',
    (c) => c.downloadLists.blocklist({ query: { limit: 1 } }),
    ['history.updated'],
  )
  const wide = useRegularWindow()
  const [adding, setAdding] = useState(false)
  const [editingLimits, setEditingLimits] = useState(false)
  const all = query.data?.all ?? 0
  const running = !query.data?.allPaused
  const pause = useAction((c, on: boolean) =>
    on ? c.downloads.pauseAll() : c.downloads.resumeAll(),
  )
  const pauseAll = () =>
    pause.run(running).then(() => {
      toast({ title: running ? td('paused') : td('resumed') })
      query.refetch()
    }, failed(td))
  const pauseLabel = running ? td('pauseAll') : t('resumeAll')
  const pauseIcon = running ? 'pause' : 'play'
  const add = (
    <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
      {td('add')}
    </Button>
  )
  return (
    <AdminPage
      title={td('title')}
      description={t('description')}
      actions={
        wide ? (
          <>
            <Button icon={pauseIcon} disabled={!all} onPress={pauseAll}>
              {pauseLabel}
            </Button>
            <Button icon="speed" disabled={!limits.data} onPress={() => setEditingLimits(true)}>
              {td('limits')}
            </Button>
            <Button icon="import" href="/activity/import">
              {t('manualImport')}
            </Button>
            {add}
          </>
        ) : (
          <>
            {add}
            <RowMenu
              label={t('morePage')}
              items={[
                {
                  label: pauseLabel,
                  icon: pauseIcon,
                  disabled: !all,
                  onSelect: pauseAll,
                },
                {
                  label: td('limits'),
                  icon: 'speed',
                  disabled: !limits.data,
                  onSelect: () => setEditingLimits(true),
                },
                {
                  label: t('manualImport'),
                  icon: 'import',
                  closes: 'leave',
                  onSelect: () => router.push('/activity/import'),
                },
              ]}
            />
          </>
        )
      }
    >
      <View style={{ gap: sp['5'], minWidth: 0 }}>
        <VpnBanner />
        <Tabs<DownloadsTab>
          variant="line"
          aria-label={t('sections')}
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'list', label: t('tab.list'), count: all || undefined },
            { value: 'history', label: t('tab.history') },
            {
              value: 'blocklist',
              label: t('tab.blocklist'),
              count: blocked.data?.all || undefined,
            },
          ]}
        />
        <View role="tabpanel" aria-label={t(`tab.${tab}`)}>
          {tab === 'history' ? (
            <HistoryList />
          ) : tab === 'blocklist' ? (
            <BlockedList />
          ) : (
            <Loadable query={query} what={t('what')}>
              {(page) =>
                page.all === 0 ? (
                  <EmptyState
                    icon="downloads"
                    title={td('empty.title')}
                    action={
                      <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
                        {td('add')}
                      </Button>
                    }
                  >
                    {td('empty.body')}
                  </EmptyState>
                ) : (
                  <List page={page} list={list} limits={limits.data} />
                )
              }
            </Loadable>
          )}
        </View>
      </View>
      <AddTorrentDialog open={adding} onClose={() => setAdding(false)} onAdded={query.refetch} />
      {limits.data && (
        <LimitsDialog
          key={editingLimits ? 'open' : 'closed'}
          open={editingLimits}
          onClose={() => setEditingLimits(false)}
          limits={limits.data}
          onSaved={limits.refetch}
        />
      )}
    </AdminPage>
  )
}

/**
 * The list's fixed columns: the title takes the rest, and in a narrow frame the size hides
 * first, then the time left and the speed. The ratio is in a download's details, and sorts.
 */
const COLUMNS: readonly TableColumn[] = [
  admin.table.checkColumn,
  { width: 'fill', min: admin.activity.titleMin },
  { width: col.size, hide: 1 },
  columnFor(admin.progressWidth),
  { width: col.rate, hide: 3 },
  { width: col.eta, hide: 2 },
  admin.activity.columns.actions,
  admin.activity.columns.actions,
]

/** The rows an action is for: some, or every one the choices match less those unticked. */
type Target = Pick<DownloadsActInput, 'ids' | 'matching' | 'except'>
type Asking = { what: 'remove' | 'blocklist'; target: Target; count: number }

function List({
  page,
  list,
  limits,
}: {
  page: DownloadsPage
  list: DownloadList
  limits?: TorrentLimits
}) {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const locale = useLocale()
  const router = useRouter()
  const wide = useRegularWindow()
  const tables = useTables()
  const { items: rows, total, waiting: inLine } = page
  const { query, filter, sort, setSort } = list
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [deleteData, setDeleteData] = useState(true)
  const [moving, setMoving] = useState(false)
  const moveAnchor = useRef<ComponentRef<typeof View>>(null)
  const [choosing, setChoosing] = useState(false)
  const categoryAnchor = useRef<ComponentRef<typeof View>>(null)

  const sortBy = (by: DownloadSort) =>
    setSort((s) => ({ by, down: s.by === by ? !s.down : DOWN_FIRST.has(by) }))
  const order = useMemo(() => rows.map((x) => x.id), [rows])
  const selection = useSelection({ order, total, filterKey: list.matchingKey })
  const [report, reported] = useBulkReport()
  const act = useAction((c, body: DownloadsActInput) => c.downloadLists.act({ body }))
  /** Does it, says so with whatever was skipped, and reads the list again. */
  const run = (body: DownloadsActInput, done: ((count: number) => string) | null) =>
    act.run(body).then((outcome) => {
      if (done || outcome.skipped.length)
        report({ outcome, done: done?.(outcome.ids.length) ?? '' })
      query.refetch()
      return outcome
    })
  const one = (x: Row, action: DownloadsActInput['action'], done: string | null = null) => {
    run({ action, ids: [x.id] }, done === null ? null : () => done).catch(failed(td))
  }
  const picked = (): Target =>
    selection.all ? { matching: list.matching, except: selection.except } : { ids: selection.ids }
  const bulk = (
    body: Pick<DownloadsActInput, 'action' | 'category'>,
    done: (count: number) => string,
  ) => {
    run({ ...body, ...picked() }, done).then(() => selection.clear(), failed(td))
  }
  const [opened, setOpened] = useState<Row | null>(null)
  // the list's own row while it has it, else as it last was: a sort or a filter can take it away
  const row = open === null ? null : (rows.find((x) => x.id === open) ?? opened)
  const show = (x: Row) => {
    setOpened(x)
    setOpen(x.id)
  }
  const ask = (what: Asking['what'], x?: Row) => {
    setDeleteData(true)
    setAsking({
      what,
      target: x ? { ids: [x.id] } : picked(),
      count: x ? 1 : selection.count,
    })
  }
  const move = (x: Row, to: 'top' | 'bottom') =>
    one(x, to, t(to === 'top' ? 'done.next' : 'done.last', { title: titleOf(x) }))
  const waiting = (x: Row) => x.torrentId !== null && (x.state === 'queued' || x.state === 'paused')

  /** Everything a download can do, for its row's menu and its details' own. */
  const menuOf = (x: Row, details: boolean): MenuOption[] => [
    ...(waiting(x)
      ? [
          {
            group: t('group.queue'),
            label: t('downloadNext'),
            icon: 'chevron-up' as const,
            disabled: x.place === 1,
            onSelect: () => move(x, 'top'),
          },
          {
            group: t('group.queue'),
            label: t('moveLast'),
            icon: 'chevron-down' as const,
            disabled: x.place !== null && x.place === inLine,
            onSelect: () => move(x, 'bottom'),
          },
        ]
      : []),
    ...(details
      ? [
          {
            group: t('group.look'),
            label: t('details'),
            icon: 'info' as const,
            onSelect: () => show(x),
          },
        ]
      : []),
    ...(titlePath(x)
      ? [
          {
            group: t('group.look'),
            label: x.kind === 'show' ? td('openShow') : td('openMovie'),
            icon: x.kind === 'show' ? ('tv' as const) : ('movie' as const),
            closes: 'leave' as const,
            onSelect: () => router.push(titlePath(x) ?? ''),
          },
        ]
      : []),
    ...(x.torrentId
      ? [
          {
            group: t('group.torrent'),
            label: t('contact'),
            icon: 'announcement' as const,
            disabled: x.state === 'paused',
            onSelect: () => one(x, 'reannounce', t('done.contact')),
          },
          {
            group: t('group.torrent'),
            label: t('recheck'),
            icon: 'refresh' as const,
            disabled: x.progress === 0 || x.state === 'checking',
            onSelect: () => one(x, 'recheck', t('done.recheck', { title: titleOf(x) })),
          },
        ]
      : []),
    ...(x.state === 'import-blocked'
      ? [
          {
            group: t('group.release'),
            label: t('forceImport'),
            icon: 'import' as const,
            onSelect: () => one(x, 'importAnyway', t('done.forced')),
          },
        ]
      : []),
    ...(x.manual
      ? [
          {
            group: t('group.release'),
            label: x.progress < 1 ? td('importLater') : td('import'),
            icon: 'import' as const,
            disabled: x.progress < 1,
            closes: 'leave' as const,
            onSelect: () => router.push(importPath(x)),
          },
        ]
      : []),
    // one added by hand is for no title, so there's nothing to look for again
    ...(x.downloadId
      ? [
          {
            group: t('group.release'),
            label: t('blocklistAgain'),
            icon: 'search' as const,
            onSelect: () => ask('blocklist', x),
          },
        ]
      : []),
    {
      group: t('group.release'),
      label: td('remove'),
      icon: 'delete',
      onSelect: () => ask('remove', x),
    },
  ]
  /** A phone's menu, where nothing shows on hover: pausing too. */
  const rowMenu = (x: Row): MenuOption[] => {
    const halted = HALTED.has(x.state)
    const [first, ...rest] = menuOf(x, true)
    if (!x.torrentId) return first ? [first, ...rest] : []
    const pause: MenuOption = {
      group: t('group.queue'),
      label: halted ? td('resume') : td('pause'),
      icon: halted ? 'play' : 'pause',
      disabled: !halted && !PAUSABLE.has(x.state),
      onSelect: () => toggle(x),
    }
    return first ? [pause, first, ...rest] : [pause]
  }
  const toggle = (x: Row) => one(x, HALTED.has(x.state) ? 'resume' : 'pause')

  const head = (by: DownloadSort, label: string, numeric = false) => (
    <SortHead
      label={label}
      numeric={numeric}
      way={sort.by === by ? (sort.down ? 'down' : 'up') : null}
      onPress={() => sortBy(by)}
    />
  )
  // the speeds, each with its limit when there is one
  const held = (now: string, limit?: number) =>
    limit ? t('limited', { rate: now, limit: rate(limit) }) : now
  const speeds = td('totals', {
    down: held(rate(page.downRate), limits?.downloadRate),
    up: held(rate(page.upRate), limits?.uploadRate),
  })
  const moveItems: MenuOption[] = [
    {
      group: t('group.queue'),
      label: t('downloadNext'),
      icon: 'chevron-up',
      onSelect: () => bulk({ action: 'top' }, (count) => t('done.nextMany', { count })),
    },
    {
      group: t('group.queue'),
      label: t('moveLast'),
      icon: 'chevron-down',
      onSelect: () => bulk({ action: 'bottom' }, (count) => t('done.lastMany', { count })),
    },
  ]
  const categories = useQuery('torrents:categories', (c) => c.downloads.categories(), [
    'torrents.updated',
  ])
  const categoryItems: MenuOption[] = (categories.data ?? []).map(({ name }) => ({
    group: t('setCategory'),
    label: sentence(name),
    onSelect: () =>
      bulk({ action: 'setCategory', category: name }, (count) =>
        td('done.category', { count, category: sentence(name) }),
      ),
  }))
  const stateLabel = (x: Row) => (x.state === 'queued' ? t('state.queued') : td(`state.${x.state}`))
  const noteOf = (x: Row) =>
    x.stateReason ?? (x.place ? (x.place === 1 ? t('next') : t('place', { place: x.place })) : null)
  const speedLabel = (x: Row) =>
    x.downRate ? `↓ ${rate(x.downRate)}` : x.upRate ? `↑ ${rate(x.upRate)}` : null
  /** The one press that fixes a row in need of a person. */
  const fix = (x: Row) =>
    x.downloadId && (x.state === 'stalled' || x.state === 'import-blocked') ? (
      <Button size="sm" onPress={() => ask('blocklist', x)}>
        {x.state === 'stalled' ? t('replace') : t('findAnother')}
      </Button>
    ) : x.state === 'error' ? (
      <Button size="sm" onPress={() => toggle(x)}>
        {t('resumeOne')}
      </Button>
    ) : null
  const pick = (x: Row) => (
    <SelectBox selection={selection} id={x.id} label={t('col.select', { title: titleOf(x) })} />
  )
  const name = (x: Row) => (
    <TitleCell
      title={<TitleButton onPress={() => show(x)}>{titleOf(x)}</TitleButton>}
      detail={x.name}
      art={x.poster}
    />
  )
  const bar = (x: Row) => (
    <ProgressBar
      look="panel"
      value={x.progress * 100}
      tone={torrentTone[x.state].bar}
      showValue
      label={td('progressOf', { name: titleOf(x) })}
    />
  )
  const badge = (x: Row) => <Badge tone={torrentTone[x.state].tone}>{stateLabel(x)}</Badge>

  return (
    <>
      <TableFrame>
        <ListTools<DownloadFilter, DownloadSort>
          tabs={{
            label: td('filterBy'),
            value: filter,
            set: list.setFilter,
            options: FILTERS.map((k) => ({
              value: k,
              label: t(`filter.${k}`),
              count: page.counts[k],
            })),
          }}
          figure={speeds}
          search={{ label: t('search'), value: list.text, set: list.setText }}
          picks={[
            {
              label: t('kind'),
              any: t('kind.all'),
              value: list.kind,
              set: list.setKind,
              options: page.kinds.map((k) => ({ value: k, label: t(`kind.${k}`) })),
            },
            {
              label: t('quality'),
              any: t('quality.all'),
              value: list.quality,
              set: list.setQuality,
              options: page.qualities.map(same),
            },
            {
              label: t('indexer'),
              any: t('indexer.all'),
              value: list.indexer,
              set: list.setIndexer,
              options: page.indexers.map(same),
            },
          ]}
          sort={{
            value: sort,
            set: setSort,
            downFirst: DOWN_FIRST,
            options: DOWNLOAD_SORTS.map((k) => ({
              value: k,
              label: t(`sort.${k}`),
            })),
          }}
        />
        <BulkBar
          selection={selection}
          label={td('bulk')}
          counted={(count) => t('queue.selected', { count })}
        >
          <BulkAction
            icon="pause"
            onPress={() => bulk({ action: 'pause' }, (count) => t('done.paused', { count }))}
          >
            {td('pause')}
          </BulkAction>
          <BulkAction
            icon="play"
            onPress={() => bulk({ action: 'resume' }, (count) => t('done.resumed', { count }))}
          >
            {td('resume')}
          </BulkAction>
          <BulkAction ref={moveAnchor} menu={{ open: moving }} onPress={() => setMoving(true)}>
            {wide ? t('move') : t('moreActions')}
          </BulkAction>
          <Menu
            title={wide ? t('move') : t('moreActions')}
            open={moving}
            onClose={() => setMoving(false)}
            anchor={moveAnchor}
            items={
              wide
                ? moveItems
                : [
                    ...moveItems,
                    ...categoryItems,
                    {
                      group: t('group.release'),
                      label: t('blocklistAgain'),
                      icon: 'search',
                      onSelect: () => ask('blocklist'),
                    },
                    {
                      group: t('group.release'),
                      label: td('remove'),
                      icon: 'delete',
                      onSelect: () => ask('remove'),
                    },
                  ]
            }
          />
          {wide ? (
            <>
              <BulkAction
                ref={categoryAnchor}
                menu={{ open: choosing }}
                onPress={() => setChoosing(true)}
              >
                {t('setCategory')}
              </BulkAction>
              <Menu
                title={t('setCategory')}
                open={choosing}
                onClose={() => setChoosing(false)}
                anchor={categoryAnchor}
                items={categoryItems}
              />
              <BulkAction icon="search" onPress={() => ask('blocklist')}>
                {t('blocklistAgain')}
              </BulkAction>
              <BulkAction variant="danger" icon="delete" onPress={() => ask('remove')}>
                {td('remove')}
              </BulkAction>
            </>
          ) : null}
        </BulkBar>
        {rows.length === 0 ? (
          <NoneShown>{t('none')}</NoneShown>
        ) : !tables ? (
          <Stack
            label={td('title')}
            head={<SelectPageBox selection={selection} label={t('col.selectAll')} />}
            figure={speeds}
            onRange={list.look}
          >
            {rows.map((x) => {
              const now = [
                noteOf(x),
                speedLabel(x),
                x.eta ? t('left', { time: duration(x.eta, locale) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <StackRow
                  key={x.id}
                  selected={selection.has(x.id)}
                  box={pick(x)}
                  title={name(x)}
                  menu={<RowMenu label={t('moreFor', { title: titleOf(x) })} items={rowMenu(x)} />}
                >
                  {x.state === 'queued' && !x.progress ? null : bar(x)}
                  <StackLine>
                    <View
                      style={{
                        flexShrink: 1,
                        minWidth: 0,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        columnGap: sp['2'],
                        rowGap: sp['1'],
                      }}
                    >
                      {badge(x)}
                      {now ? (
                        <Text numeric variant="caption" color="text-3" style={{ flexShrink: 1 }}>
                          {now}
                        </Text>
                      ) : null}
                    </View>
                    {fix(x) ?? (
                      <Text numeric variant="caption" color="text-3">
                        {bytes(x.size)}
                      </Text>
                    )}
                  </StackLine>
                </StackRow>
              )
            })}
          </Stack>
        ) : (
          <Table columns={COLUMNS} label={td('title')}>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <SelectPageBox selection={selection} label={t('col.selectAll')} />
                </TableHead>
                {head('title', t('col.title'))}
                {head('size', td('col.size'), true)}
                {head('progress', td('col.progress'))}
                {head('speed', t('col.speed'), true)}
                {head('eta', t('col.eta'), true)}
                {head('status', td('col.status'))}
                <TableHead hidden>{t('col.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody onRange={list.look}>
              {rows.map((x) => {
                const title = titleOf(x)
                const note = noteOf(x)
                return (
                  <TableRow key={x.id} selected={selection.has(x.id)}>
                    <TableCell tall>{pick(x)}</TableCell>
                    <TableCell tall truncate>
                      {name(x)}
                    </TableCell>
                    <TableCell numeric>{bytes(x.size)}</TableCell>
                    <TableCell>
                      <View style={{ width: admin.progressWidth }}>{bar(x)}</View>
                    </TableCell>
                    <TableCell numeric>{speedLabel(x) ?? '—'}</TableCell>
                    <TableCell numeric>{x.eta ? duration(x.eta, locale) : '—'}</TableCell>
                    <TableCell tall truncate>
                      <View style={{ gap: sp['1'], alignItems: 'flex-start', minWidth: 0 }}>
                        {badge(x)}
                        {note ? (
                          <Tooltip content={note} whenTruncated>
                            <Text variant="caption" color="text-3" numberOfLines={1}>
                              {note}
                            </Text>
                          </Tooltip>
                        ) : null}
                      </View>
                    </TableCell>
                    <TableCell align="end">
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['1'] }}>
                        {fix(x) ?? (
                          <RowActions>
                            {waiting(x) && x.place !== 1 ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                iconOnly
                                icon="chevron-up"
                                accessibilityLabel={`${t('downloadNext')}: ${title}`}
                                onPress={() => move(x, 'top')}
                              />
                            ) : null}
                            {x.torrentId && (PAUSABLE.has(x.state) || HALTED.has(x.state)) ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                iconOnly
                                icon={HALTED.has(x.state) ? 'play' : 'pause'}
                                accessibilityLabel={t(
                                  HALTED.has(x.state) ? 'resumeOf' : 'pauseOf',
                                  {
                                    title,
                                  },
                                )}
                                onPress={() => toggle(x)}
                              />
                            ) : null}
                          </RowActions>
                        )}
                        <RowMenu label={t('moreFor', { title })} items={menuOf(x, true)} />
                      </View>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </TableFrame>
      <DownloadSheet
        row={row}
        onClose={() => setOpen(null)}
        onChanged={query.refetch}
        onToggle={toggle}
        menu={row ? menuOf(row, false) : []}
      />
      {reported}
      <ConfirmDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        destructive
        title={t(asking?.what === 'blocklist' ? 'blocklist.title' : 'remove.title', {
          count: asking?.count ?? 1,
        })}
        description={
          asking?.what === 'blocklist' ? (
            t('blocklist.body')
          ) : (
            <View style={{ gap: sp['3'] }}>
              <Text variant="caption" color="text-2">
                {t('remove.body')}
              </Text>
              <Checkbox
                label={td('remove.data')}
                checked={deleteData}
                onCheckedChange={setDeleteData}
              />
            </View>
          )
        }
        confirmLabel={asking?.what === 'blocklist' ? t('blocklist.confirm') : td('remove')}
        cancelLabel={td('cancel')}
        onConfirm={() => {
          if (!asking) return
          const { what, target } = asking
          run(
            what === 'blocklist'
              ? { action: 'replace', ...target }
              : { action: 'remove', deleteData, ...target },
            (count) => t(what === 'blocklist' ? 'done.blocklisted' : 'done.removedMany', { count }),
          ).then((outcome) => {
            const gone = new Set(outcome.ids)
            if (target.matching) selection.clear()
            else for (const id of gone) if (selection.has(id)) selection.toggle(id, false)
            if (open && gone.has(open)) setOpen(null)
            setAsking(null)
          }, failed(td))
        }}
      />
    </>
  )
}

// ---------------------------------------------------------------- details

const SHEET_TABS = ['general', 'files', 'peers', 'trackers', 'seeding'] as const
type SheetTab = (typeof SHEET_TABS)[number]

function DownloadSheet({
  row,
  onClose,
  onChanged: listChanged,
  onToggle,
  menu,
}: {
  row: Row | null
  onClose: () => void
  onChanged: () => void
  onToggle: (x: Row) => void
  menu: MenuOption[]
}) {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const [tab, setTab] = useState<SheetTab>('general')
  const id = row?.torrentId ?? null
  // the torrent itself, with the files and trackers its row leaves out; null once it's gone
  const detail = useQuery(
    `torrent:${id}`,
    (c) =>
      id === null
        ? Promise.resolve(null)
        : c.downloads.get({ params: { id } }).catch((e: { status?: number }) => {
            if (e.status === 404) return null
            throw e
          }),
    LIVE,
    id === null ? {} : { interval: RATES_EVERY },
  )
  const torrent = id === null ? null : (detail.data ?? null)
  const gone = id !== null && detail.data === null
  const x = row && torrent ? { ...row, ...torrent, id: row.id, title: row.title } : row
  const halted = x ? HALTED.has(x.state) : false
  const path = x ? titlePath(x) : null
  const counts: Partial<Record<SheetTab, number>> = torrent
    ? { files: torrent.files.length, trackers: torrent.trackers.length }
    : {}
  return (
    <Sheet
      open={x !== null && !gone}
      onClose={() => {
        setTab('general')
        onClose()
      }}
      side="right"
      width={admin.downloads.sheetWidth}
      title={x ? titleOf(x) : td('sheet.fallback')}
      description={
        x
          ? td('sheet.description', {
              status: x.state === 'queued' ? t('state.queued') : td(`state.${x.state}`),
              size: bytes(x.size),
            })
          : undefined
      }
    >
      {x ? (
        <View style={{ gap: sp['5'], minWidth: 0 }}>
          <Release>{x.name}</Release>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: sp['2'] }}>
            {id !== null ? (
              <Button
                size="sm"
                icon={halted ? 'play' : 'pause'}
                disabled={!halted && !PAUSABLE.has(x.state)}
                onPress={() => onToggle(x)}
              >
                {halted ? td('resume') : td('pause')}
              </Button>
            ) : null}
            {path ? (
              <Button size="sm" icon={x.kind === 'show' ? 'tv' : 'movie'} href={path}>
                {x.kind === 'show' ? td('openShow') : td('openMovie')}
              </Button>
            ) : null}
            <RowMenu label={t('moreFor', { title: titleOf(x) })} items={menu} />
          </View>
          {x.stateReason ? (
            <Text variant="caption" color="text-2">
              {x.stateReason}
            </Text>
          ) : null}
          {id !== null && !torrent ? (
            <Loadable query={detail} what={td('sheet.what')}>
              {() => null}
            </Loadable>
          ) : null}
          {torrent ? (
            <View style={{ gap: sp['5'], minWidth: 0 }}>
              <Tabs<SheetTab>
                variant="line"
                aria-label={td('details')}
                value={tab}
                onValueChange={setTab}
                options={SHEET_TABS.map((k) => ({
                  value: k,
                  label: k === 'peers' ? t('tab.peers') : td(`tab.${k}`),
                  count: counts[k] || undefined,
                }))}
              />
              <View
                role="tabpanel"
                aria-label={tab === 'peers' ? t('tab.peers') : td(`tab.${tab}`)}
              >
                {tab === 'general' ? (
                  <General torrent={torrent} />
                ) : tab === 'files' ? (
                  <Files
                    torrent={torrent}
                    onChanged={() => {
                      listChanged()
                      detail.refresh().catch(() => {})
                    }}
                  />
                ) : tab === 'peers' ? (
                  <Peers id={torrent.id} />
                ) : tab === 'trackers' ? (
                  <Trackers torrent={torrent} />
                ) : (
                  <SeedingRule torrent={torrent} />
                )}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  )
}

/** Who the torrent is connected to, read while the tab is open. */
function Peers({ id }: { id: string }) {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const peers = useQuery(
    `torrent:${id}:peers`,
    (c) => c.downloadLists.peers({ params: { id } }),
    [],
    { interval: RATES_EVERY },
  )
  return (
    <Loadable query={peers} what={t('peers.what')}>
      {(list) =>
        list.length === 0 ? (
          <Text variant="caption" color="text-3">
            {t('noPeers')}
          </Text>
        ) : (
          <View role="list" style={{ gap: sp['3'] }}>
            {list.map((p) => (
              <View
                key={p.address}
                role="listitem"
                style={{ flexDirection: 'row', alignItems: 'center', gap: sp['3'] }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Release>{p.address}</Release>
                  <Text variant="caption" color="text-3">
                    {t('peerLine', { client: p.client, percent: percent(p.progress) })}
                  </Text>
                </View>
                <Text variant="caption" numeric color="text-2">
                  {td('totals', { down: rate(p.downRate), up: rate(p.upRate) })}
                </Text>
              </View>
            ))}
          </View>
        )
      }
    </Loadable>
  )
}
