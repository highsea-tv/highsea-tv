'use client'
import {
  BULK_TOPICS,
  type ItemJob,
  type Series,
  type SeriesBulkInput,
  type SeriesUpdate,
} from '@highsea-tv/api-contract'
import { bytes } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
// SPDX-License-Identifier: AGPL-3.0-only
// Shows (docs/product/shows.md#library), moved from the prototype with D3 of the one client
// platform (one-client-platform-d.md, answer 5) and laid out as Movies is: grid or table, a
// filter, a text filter and a sort, from Sonarr's series index. Each show has its monitored state,
// its episodes (how many of the monitored, aired ones have a file), the next to air, its network,
// size and whether it's still airing. The table selects rows for bulk edit, as Movies' does.
//
// Drawn only when the server serves shows (`Served`, serves.tsx): the routes are drafts the mock
// answers and the server answers 501. The drafts have no bulk route, so the bulk bar edits,
// searches and removes each show in turn, as the prototype did. Part A (HT-172) adds the Not
// upgrading chip and Stop and Resume upgrading in Edit, the same way, with Undo in the toast.
//
// As Movies' (HT-57): the grid and the table draw only what's near the screen, and sorted by title
// the clients' A–Z index stands beside the frame (./library-grid.tsx).
import { admin } from '@highsea-tv/tokens'
import {
  Badge,
  BulkAction,
  BulkBar,
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  Menu,
  type MenuOption,
  Poster,
  ProgressBar,
  SearchField,
  SegmentedControl,
  Select,
  SelectBox,
  SelectPageBox,
  Table,
  TableBody,
  TableCell,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  TableToolbar,
  Tabs,
  Text,
  TitleCell,
  TitleLink,
  toast,
  tokens,
  useMotionReduced,
  useSelection,
  type VirtualGridHandle,
  type VirtualList,
} from '@highsea-tv/ui/native'
import { type ComponentRef, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { useAddressParam } from './address.ts'
import { KeepOneDialog, RemoveDialog, useBulkReport, useJob } from './bulk-parts.tsx'
import { DuplicatesView } from './file-compare.tsx'
import { useLibraryWork, WithItemWork } from './item-work.tsx'
import { LibraryPosters, STUCK, useLetters, WithLetters } from './library-grid.tsx'
import { Loadable, PosterSkeletons } from './loadable.tsx'
import { useRouter } from './navigation.tsx'
import { Served, useDraft } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import {
  airDate,
  episodesShare,
  episodesTone,
  missing,
  SHOWS_SECTIONS,
  SHOWS_TOPICS,
  type ShowsSection,
  showPath,
  showState,
} from './show-data.ts'
import { shows as messages } from './shows-messages.ts'
import { ShowsUnmatched, useUnmatchedShows } from './shows-unmatched.tsx'
import { useTabAddress } from './tabs.ts'

export { SHOWS_TOPICS }

const FILTERS = ['all', 'missing', 'airing', 'ended', 'unmonitored'] as const
/** The round's view (HT-167): More than one file, after the filters. */
const DRAFT_FILTERS = [...FILTERS, 'duplicates'] as const
type Filter = (typeof DRAFT_FILTERS)[number]
const matches: Record<Filter, (s: Series) => boolean> = {
  all: () => true,
  missing: (s) => s.monitored && missing(s) > 0,
  airing: (s) => s.airing,
  ended: (s) => !s.airing,
  unmonitored: (s) => !s.monitored,
  duplicates: (s) => Boolean(s.duplicate),
}

const SORTS = ['title', 'added', 'next', 'year', 'size'] as const
type Sort = (typeof SORTS)[number]
const compare: Record<Sort, (a: Series, b: Series) => number> = {
  title: (a, b) => a.sortTitle.localeCompare(b.sortTitle),
  added: (a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt),
  // the soonest first, then the shows with nothing to come, by title
  next: (a, b) =>
    (a.nextAiring?.aired ?? '9999').localeCompare(b.nextAiring?.aired ?? '9999') ||
    a.sortTitle.localeCompare(b.sortTitle),
  year: (a, b) => b.year - a.year,
  size: (a, b) => b.size - a.size,
}

/** Grid or table, remembered per browser, as Movies' view is (library.tsx). */
const VIEW_KEY = 'highsea:shows-view'
const viewListeners = new Set<() => void>()
let unstoredView: 'grid' | 'table' = 'grid'
function readView(): 'grid' | 'table' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'grid'
  } catch {
    return unstoredView
  }
}
function useStoredView(): ['grid' | 'table', (v: 'grid' | 'table') => void] {
  const value = useSyncExternalStore(
    (l) => {
      viewListeners.add(l)
      return () => viewListeners.delete(l)
    },
    readView,
    () => 'grid' as const,
  )
  return [
    value,
    (v) => {
      unstoredView = v
      try {
        localStorage.setItem(VIEW_KEY, v)
      } catch {}
      for (const l of viewListeners) l()
    },
  ]
}

/** `/shows`, and Unmatched at `/shows/unmatched`. */
export function ShowsLibrary({ tab = 'shows' }: { tab?: ShowsSection }) {
  return (
    <Served source="shows">
      <Library tab={SHOWS_SECTIONS.includes(tab) ? tab : 'shows'} />
    </Served>
  )
}

/**
 * The library's sections as Music's are (music-library.tsx): line tabs over the page, Unmatched
 * counted. Drawn only once something is unmatched, so a library with none looks as it was signed off.
 */
function Sections({ tab }: { tab: ShowsSection }) {
  const t = useT(messages)
  const setTab = useTabAddress<ShowsSection>('/shows', 'shows')
  const unmatched = useUnmatchedShows()
  const count = unmatched.data?.length ?? 0
  if (count === 0 && tab === 'shows') return null
  return (
    <Tabs<ShowsSection>
      variant="line"
      aria-label={t('librarySections')}
      value={tab}
      onValueChange={setTab}
      options={SHOWS_SECTIONS.map((value) => ({
        value,
        label: t(`section.${value}`),
        ...(value === 'unmatched' ? { count } : {}),
      }))}
    />
  )
}

function Library({ tab }: { tab: ShowsSection }) {
  const t = useT(messages)
  if (tab === 'unmatched')
    return (
      <AdminPage
        title={t('title')}
        actions={
          <Button variant="primary" icon="add" href="/discover/shows">
            {t('add')}
          </Button>
        }
      >
        <View style={{ gap: tokens.space['5'], minWidth: 0 }}>
          <Sections tab="unmatched" />
          <View role="tabpanel" aria-label={t('section.unmatched')} style={{ minWidth: 0 }}>
            <ShowsUnmatched />
          </View>
        </View>
      </AdminPage>
    )
  return <Shows />
}

function Shows() {
  const t = useT(messages)
  const locale = useLocale()
  const draft = useDraft('library-in-bulk')
  const router = useRouter()
  const shows = useQuery('admin-shows', (c) => c.series.list(), [
    ...SHOWS_TOPICS,
    BULK_TOPICS.files,
  ])
  // HT-106: a mark on each show the server is working on, its episodes' work with it
  const workOf = useLibraryWork('show')
  const profiles = useQuery('quality-profiles', (c) => c.quality.profiles())
  const [view, setView] = useStoredView()
  // in the address, so Back keeps them (HT-119), as Movies does
  const [filter, setFilter] = useAddressParam<Filter>('filter', 'all', DRAFT_FILTERS)
  const [upgrading, setUpgrading] = useAddressParam<string>('upgrading', '')
  const notUpgrading = upgrading === 'off'
  const [sort, setSort] = useAddressParam<Sort>('sort', 'title', SORTS)
  const [text, setText] = useAddressParam<string>('q', '')
  const [confirm, setConfirm] = useState(false)
  const [keeping, setKeeping] = useState(false)
  const [job, setJob] = useState<string | null>(null)
  const jobLine = useJob(job)
  const [report, details] = useBulkReport()
  const bin = useQuery(
    `recycle-bin:${draft}`,
    (c) => (draft ? c.files.bin() : Promise.resolve(undefined)),
    [BULK_TOPICS.files],
  )
  const draftAction = useAction((c, body: SeriesBulkInput) => c.bulk.series({ body }))
  const editAnchor = useRef<ComponentRef<typeof View>>(null)
  const [editing, setEditing] = useState(false)

  // no bulk route in the drafts: each one, in turn
  const bulkEdit = useAction(async (c, ids: string[], body: SeriesUpdate) => {
    for (const id of ids) await c.series.update({ params: { id }, body })
  })
  const bulkSearch = useAction(async (c, ids: string[]) => {
    for (const id of ids) await c.series.search({ params: { id }, body: {} })
  })
  const bulkRemove = useAction(async (c, ids: string[]) => {
    for (const id of ids) await c.series.remove({ params: { id }, query: {} })
  })

  const all = shows.data ?? NONE
  const counts = Object.fromEntries(
    DRAFT_FILTERS.map((k) => [k, all.filter(matches[k]).length]),
  ) as Record<Filter, number>
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase()
    return all
      .filter(matches[filter])
      .filter((s) => !notUpgrading || Boolean(s.stopUpgrading))
      .filter(
        (s) =>
          !q ||
          s.title.toLowerCase().includes(q) ||
          s.network.toLowerCase().includes(q) ||
          String(s.year).includes(q),
      )
      .sort(compare[sort])
  }, [all, filter, text, sort, notUpgrading])

  // every show is read, so the page is every match; the ids survive the filter and the sort
  const order = useMemo(() => shown.map((s) => s.id), [shown])
  const selection = useSelection({
    order,
    total: order.length,
    filterKey: `${filter}:${text}:${notUpgrading}`,
  })
  const ids = selection.ids.filter((id) => all.some((s) => s.id === id))
  const letters = useLetters(shown, sortedOf, sort === 'title')
  const reduced = useMotionReduced()
  const posters = useRef<VirtualGridHandle>(null)
  const rows = useRef<VirtualList>(null)
  const jump = (l: string) => {
    const at = letters.firsts.get(l) ?? 0
    const options = { animated: !reduced, offset: STUCK }
    if (view === 'grid') posters.current?.toItem(at, options)
    else rows.current?.scrollToIndex(at, options)
  }

  const bulk = async (label: string, run: () => Promise<unknown>) => {
    try {
      await run()
      toast.success(label)
      selection.clear()
    } catch (e) {
      toast.error(t('failed'), { description: (e as Error).message })
    }
  }
  const count = ids.length
  /** The round's actions in one call (bulk.series), with a toast counting what was skipped. */
  const drafted = async (
    done: (n: number) => string,
    body: SeriesBulkInput,
    undo?: SeriesBulkInput,
  ) => {
    try {
      const outcome = await draftAction.run(body)
      if (outcome.job) setJob(outcome.job)
      report({
        outcome,
        done: done(outcome.ids.length),
        undo: undo
          ? () => {
              draftAction.run({ ...undo, ids: outcome.ids } as SeriesBulkInput)
            }
          : undefined,
      })
      selection.clear()
    } catch (e) {
      toast.error(t('failed'), { description: (e as Error).message })
    }
  }

  /** Stop or Resume upgrading; Undo turns back only the shows this changed. */
  const upgrading_ = async (stop: boolean) => {
    const changing = all
      .filter((s) => selection.has(s.id) && s.stopUpgrading !== stop)
      .map((s) => s.id)
    try {
      await bulkEdit.run(ids, { stopUpgrading: stop })
      report({
        outcome: { ids, skipped: [], job: null },
        done: t(stop ? 'done.stopUpgrading' : 'done.resumeUpgrading', { count }),
        undo: changing.length
          ? () => {
              bulkEdit.run(changing, { stopUpgrading: !stop })
            }
          : undefined,
      })
      selection.clear()
    } catch (e) {
      toast.error(t('failed'), { description: (e as Error).message })
    }
  }

  const editItems: MenuOption[] = [
    {
      label: t('monitor'),
      icon: 'bookmark',
      onSelect: () =>
        draft
          ? drafted((n) => t('done.monitor', { count: n }), { action: 'monitor', ids })
          : bulk(t('done.monitor', { count }), () => bulkEdit.run(ids, { monitored: true })),
    },
    {
      label: t('unmonitor'),
      icon: 'close',
      onSelect: () =>
        draft
          ? drafted((n) => t('done.unmonitor', { count: n }), { action: 'unmonitor', ids })
          : bulk(t('done.unmonitor', { count }), () => bulkEdit.run(ids, { monitored: false })),
    },
    ...(profiles.data ?? []).map((p) => ({
      label: p.name,
      group: t('qualityProfile'),
      onSelect: () =>
        bulk(t('done.profile', { count, profile: p.name }), () =>
          bulkEdit.run(ids, { qualityProfileId: p.id }),
        ),
    })),
    // part A (HT-172): the single route for each show until Shows' bulk route (B1), with Undo
    {
      label: t('stopUpgrading'),
      group: t('notUpgrading'),
      onSelect: () => upgrading_(true),
    },
    {
      label: t('resumeUpgrading'),
      group: t('notUpgrading'),
      onSelect: () => upgrading_(false),
    },
  ]
  const someHaveMore = all.some((s) => selection.has(s.id) && s.duplicate)
  const targets = all
    .filter((s) => selection.has(s.id))
    .map((s) => ({
      id: s.id,
      title: s.title,
      files: s.episodes.have,
      bytes: s.size,
      readOnly: false,
    }))

  const actions = (
    <>
      <SegmentedControl
        aria-label={t('view')}
        value={view}
        onValueChange={(v) => setView(v as typeof view)}
        options={[
          { value: 'grid', label: t('view.grid'), icon: 'grid' },
          { value: 'table', label: t('view.table'), icon: 'list' },
        ]}
      />
      <Button variant="primary" icon="add" href="/discover/shows">
        {t('add')}
      </Button>
    </>
  )

  return (
    <AdminPage title={t('title')} actions={actions}>
      <View style={{ gap: tokens.space['5'], minWidth: 0 }}>
        <Sections tab="shows" />
        <Loadable
          query={shows}
          what={t('what')}
          skeleton={view === 'grid' ? <PosterSkeletons /> : undefined}
        >
          {() =>
            all.length === 0 ? (
              <EmptyState
                icon="tv"
                title={t('empty.title')}
                action={
                  <Button variant="primary" icon="discover" href="/discover/shows">
                    {t('empty.discover')}
                  </Button>
                }
              >
                {t('empty.body')}
              </EmptyState>
            ) : (
              <TableFrame>
                <TableToolbar>
                  <Tabs
                    aria-label={t('filters')}
                    value={filter}
                    onValueChange={(v) => setFilter(v as Filter)}
                    options={(draft ? DRAFT_FILTERS : FILTERS).map((k) => ({
                      value: k,
                      label: t(`filter.${k}`),
                      count: counts[k],
                    }))}
                  />
                  <View
                    style={{
                      marginStart: 'auto',
                      minWidth: 0,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: tokens.space['2'],
                    }}
                  >
                    <Chip
                      selected={notUpgrading}
                      accessibilityLabel={t('notUpgrading.label')}
                      onPress={() => setUpgrading(notUpgrading ? '' : 'off')}
                    >
                      {t('notUpgrading')}
                    </Chip>
                    <View style={{ width: FILTER_WIDTH }}>
                      <SearchField
                        label={t('filter.label')}
                        icon="filter"
                        value={text}
                        onChangeText={setText}
                        placeholder={t('filter')}
                      />
                    </View>
                    <View style={{ width: SELECT_WIDTH }}>
                      <Select
                        value={sort}
                        onValueChange={(v) => setSort(v as Sort)}
                        aria-label={t('sortBy')}
                        options={SORTS.map((k) => ({ value: k, label: t(`sort.${k}`) }))}
                      />
                    </View>
                  </View>
                </TableToolbar>
                <BulkBar
                  selection={selection}
                  label={t('bulk')}
                  counted={(n) => t('selected', { count: n })}
                  note={draft ? (jobLine ?? t('profile.firstVersion')) : undefined}
                >
                  <BulkAction
                    icon="search"
                    loading={bulkSearch.pending || draftAction.pending}
                    onPress={() =>
                      draft
                        ? drafted((n) => t('done.search', { count: n }), { action: 'search', ids })
                        : bulk(t('done.search', { count }), () => bulkSearch.run(ids))
                    }
                  >
                    {t('search')}
                  </BulkAction>
                  <BulkAction
                    ref={editAnchor}
                    loading={bulkEdit.pending}
                    menu={{ open: editing }}
                    onPress={() => setEditing(true)}
                  >
                    {t('edit')}
                  </BulkAction>
                  <Menu
                    title={t('edit')}
                    open={editing}
                    onClose={() => setEditing(false)}
                    anchor={editAnchor}
                    items={editItems}
                  />
                  {draft ? (
                    <BulkAction
                      icon="copy"
                      disabledReason={someHaveMore ? undefined : t('keepOneFile.none')}
                      onPress={() => setKeeping(true)}
                    >
                      {t('keepOneFile')}
                    </BulkAction>
                  ) : null}
                  <BulkAction variant="danger" icon="delete" onPress={() => setConfirm(true)}>
                    {t('remove')}
                  </BulkAction>
                </BulkBar>
                <WithLetters
                  shown={sort === 'title' && shown.length > 0}
                  present={letters.present}
                  label={t('letters')}
                  inset={CELL_X}
                  onLetter={jump}
                >
                  {draft && filter === 'duplicates' ? (
                    <View style={{ padding: CELL_X }}>
                      <DuplicatesView
                        kind="shows"
                        onCompare={(row) => router.push(`${row.href}/files`)}
                      />
                    </View>
                  ) : shown.length === 0 ? (
                    <View style={{ paddingHorizontal: CELL_X, paddingVertical: tokens.space['8'] }}>
                      <Text variant="caption" color="text-3" align="center">
                        {t('noMatch')}
                      </Text>
                    </View>
                  ) : view === 'grid' ? (
                    <View style={{ padding: CELL_X }}>
                      <LibraryPosters
                        ref={posters}
                        items={shown}
                        keyOf={keyOf}
                        label={t('title')}
                        render={(s) => <GridTile show={s} work={workOf(s.id)} />}
                      />
                    </View>
                  ) : (
                    <Table label={t('title')}>
                      <TableHeader>
                        <TableRow>
                          <TableHead width={admin.table.checkColumn}>
                            <SelectPageBox selection={selection} label={t('col.selectAll')} />
                          </TableHead>
                          <TableHead>{t('col.title')}</TableHead>
                          <TableHead>{t('col.network')}</TableHead>
                          <TableHead>{t('col.status')}</TableHead>
                          <TableHead numeric>{t('col.seasons')}</TableHead>
                          <TableHead width={EPISODES_WIDTH}>{t('col.episodes')}</TableHead>
                          <TableHead>{t('col.next')}</TableHead>
                          <TableHead numeric>{t('col.size')}</TableHead>
                          <TableHead>{t('col.monitored')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody ref={rows} virtual={sort === 'title'}>
                        {shown.map((s) => {
                          const state = showState(s)
                          const line = t('episodesLine', s.episodes)
                          return (
                            <TableRow key={s.id} selected={selection.has(s.id)}>
                              <TableCell tall>
                                <SelectBox
                                  selection={selection}
                                  id={s.id}
                                  label={t('col.select', { title: s.title })}
                                />
                              </TableCell>
                              <TableCell tall truncate>
                                <WithItemWork jobs={workOf(s.id)} look="thumb">
                                  <TitleCell
                                    title={<TitleLink href={showPath(s.id)}>{s.title}</TitleLink>}
                                    detail={s.path}
                                    art={s.art.poster}
                                  />
                                </WithItemWork>
                              </TableCell>
                              <TableCell tall>
                                <Text size={tokens.adminText.ui.size} color="text-2">
                                  {s.network || t('none')}
                                </Text>
                              </TableCell>
                              <TableCell tall>
                                <Badge tone={state.tone}>{t(state.label)}</Badge>
                              </TableCell>
                              <TableCell tall numeric>
                                {String(s.seasons)}
                              </TableCell>
                              <TableCell tall>
                                <View style={{ gap: tokens.space['1'] }}>
                                  <Text
                                    size={tokens.adminText.figure.size}
                                    leading={tokens.adminText.figure.leading}
                                    mono
                                    color="text-2"
                                  >
                                    {line}
                                  </Text>
                                  <ProgressBar
                                    value={episodesShare(s)}
                                    tone={episodesTone(s)}
                                    look="panel"
                                    label={t('episodes.label', { title: s.title, ...s.episodes })}
                                  />
                                </View>
                              </TableCell>
                              <TableCell tall>
                                {s.nextAiring ? (
                                  <View>
                                    <Text numeric size={tokens.adminText.ui.size}>
                                      {airDate(s.nextAiring.aired, locale)}
                                    </Text>
                                    <Text
                                      size={tokens.adminText.release.size}
                                      leading={tokens.adminText.release.leading}
                                      mono
                                      color="text-3"
                                    >
                                      {s.nextAiring.code}
                                    </Text>
                                  </View>
                                ) : (
                                  <Text size={tokens.adminText.ui.size} color="text-3">
                                    {t('none')}
                                  </Text>
                                )}
                              </TableCell>
                              <TableCell tall numeric>
                                {bytes(s.size)}
                              </TableCell>
                              <TableCell tall>
                                <Text size={tokens.adminText.ui.size} color="text-2">
                                  {s.monitored ? t('yes') : t('no')}
                                </Text>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  )}
                </WithLetters>
              </TableFrame>
            )
          }
        </Loadable>
      </View>
      {details}
      {draft ? (
        <>
          <RemoveDialog
            open={confirm}
            onClose={() => setConfirm(false)}
            what={t('showsCount', { count })}
            targets={targets}
            bin={bin.data}
            onConfirm={(deleteFiles) =>
              drafted((n) => t('done.remove', { count: n }), { action: 'delete', ids, deleteFiles })
            }
          />
          <KeepOneDialog
            open={keeping}
            onClose={() => setKeeping(false)}
            kind="show"
            ids={ids}
            onConfirm={() =>
              drafted((n) => t('done.keepOne', { count: n }), { action: 'keepOneFile', ids })
            }
          />
        </>
      ) : null}
      <ConfirmDialog
        open={confirm && !draft}
        onClose={() => setConfirm(false)}
        title={t('confirm.title', { count })}
        description={t('confirm.body')}
        confirmLabel={t('remove')}
        destructive
        onConfirm={() => bulk(t('done.remove', { count }), () => bulkRemove.run(ids))}
      />
    </AdminPage>
  )
}

/** A show in the grid: its poster with a badge when it needs a look, its year and episodes, and the bar. */
function GridTile({ show: s, work }: { show: Series; work: ItemJob[] | undefined }) {
  const t = useT(messages)
  const n = missing(s)
  const art = !s.monitored
    ? { label: t('art.unmonitored'), tone: 'neutral' as const }
    : n > 0
      ? { label: t('art.missing', { count: n }), tone: 'warning' as const }
      : null
  const line = t('episodesLine', s.episodes)
  return (
    <View style={{ gap: tokens.space['2'] }}>
      <View>
        <WithItemWork jobs={work} look="poster">
          <Poster
            title={s.title}
            src={s.art.poster}
            href={showPath(s.id)}
            status={
              art ? (
                <Badge overlay tone={art.tone}>
                  {art.label}
                </Badge>
              ) : undefined
            }
            showTitle
            titleSize="ui"
          />
        </WithItemWork>
        {/* the caption: the year and the episodes in mono, which a Poster's string caption can't hold */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: tokens.space['1'],
            marginTop: tokens.space['0.5'],
            minWidth: 0,
          }}
        >
          <Text numeric variant="caption" color="text-3">
            {String(s.year)}
          </Text>
          <Text variant="caption" color="text-3" aria-hidden>
            ·
          </Text>
          <Text variant="caption" color="text-3" mono numberOfLines={1}>
            {line}
          </Text>
        </View>
      </View>
      <ProgressBar
        value={episodesShare(s)}
        tone={episodesTone(s)}
        look="panel"
        label={t('episodes.label', { title: s.title, ...s.episodes })}
      />
    </View>
  )
}

/** None yet, the same array each time so the filters aren't run again. */
const NONE: Series[] = []
const keyOf = (s: Series) => s.id
const sortedOf = (s: Series) => s.sortTitle

/** A table cell's side padding (the web's px-3.5), which the toolbars and the grid share. */
const CELL_X = admin.table.cellX
/** The title filter's width (the web's w-48), the sort's (w-36) and the episodes column's (w-36). */
const FILTER_WIDTH = admin.filterWidth
const SELECT_WIDTH = admin.selectWidth
const EPISODES_WIDTH = admin.showsLibrary.episodesWidth
