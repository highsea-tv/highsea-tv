'use client'
import type {
  EpisodeRelease,
  SeriesDetail,
  SeriesEpisode,
  SeriesPreview,
  SeriesPreviewSeason,
  SeriesSeason,
  SeriesUpdate,
} from '@highsea-tv/api-contract'
import { BULK_TOPICS } from '@highsea-tv/api-contract'
import { bytes } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import type { ApiError, HighseaClient } from '@highsea-tv/sdk'
import { type QueryDef, useAction, useQuery, useQueryDef } from '@highsea-tv/sdk/react'
// SPDX-License-Identifier: AGPL-3.0-only
// A show's page (docs/product/shows.md#show-page), moved from the prototype with D3 of the one
// client platform (one-client-platform-d.md, answer 5) and laid out as a movie's is: the summary
// with the path and Monitored, then tabs. Seasons is Sonarr's series page: each season with its
// monitor switch, its episode count and Search, and each episode with its own switch, number,
// title, air date, state, file and Search. Files lists every file once, a double episode's file
// noted. Search and More (Edit, Change artwork, Refresh metadata, Remove from library) are in the
// header, More's items as a film's page has them (HT-105); the summary is the page's hero, over the
// show's backdrop.
//
// Since Phase 5 C1, beside each season's and episode's Search, Releases opens the interactive
// release list for it (release-list.tsx, a film's Search tab's table, each release named with its episodes), and
// a show in a root folder highsea only reads (ADR 0063) has no monitoring switches and no Search:
// nothing is searched for or imported there. Drawn only when the server serves shows (`Served`,
// serves.tsx).
//
// Since HT-147 a show that isn't in the library opens here too, as a film does (ADR 0014): the
// library answers 404, and the page draws TMDB's show instead (`/series/{id}/metadata`): the hero
// with "Not in the library", and Seasons with each episode's number, title and air date, with Add
// show in the header. Monitoring, Search, Releases, More and Files are the library's, so they wait
// until it's added; Add turns the page into the library's in place.
import { admin } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Menu,
  ProgressBar,
  QualityTag,
  Select,
  Switch,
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
  Tooltip,
  toast,
  tokens,
} from '@highsea-tv/ui/native'
import { type ComponentRef, type ReactNode, useRef, useState } from 'react'
import { View } from 'react-native'
import { AddShowDialog, useShowOptions } from './add-show-dialog.tsx'
import { showQuery } from './ahead.ts'
import { ArtworkDialog } from './artwork-dialog.tsx'
import { artwork as artworkMessages } from './artwork-messages.ts'
import { FormError } from './collections-rules.tsx'
import { EpisodeMarks } from './episode-marks.tsx'
import { FileCompareTable } from './file-compare.tsx'
import { useSearchable } from './indexer-state.ts'
import { ItemWorkMark, useItemWork } from './item-work.tsx'
import { Loadable } from './loadable.tsx'
import { MediaSummary, SummarySkeleton } from './media-sections.tsx'
import { media } from './media-sections-messages.ts'
import { useRouter } from './navigation.tsx'
import { AdminNotFound } from './not-found.tsx'
import { ReleaseList } from './release-list.tsx'
import { Served, useDraft } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import {
  airDate,
  basename,
  dirname,
  episodeCode,
  episodeStatus,
  SHOW_TABS,
  SHOWS_TOPICS,
  type ShowTab,
  seasonFigures,
  showPath,
  showState,
  wanted,
} from './show-data.ts'
import { shows as messages } from './shows-messages.ts'
import { useTabAddress } from './tabs.ts'

const s = tokens.space
const FIGURE = tokens.adminText.figure
type Scope = { season?: number; episode?: string }
/** What the release dialog lists: a season, or one episode in it, and its name. */
type Releases = { season: number; episode?: string; what: string }

/** `/shows/{id}`, Files at `/shows/{id}/files`. */
export function ShowDetail({ id, tab = 'seasons' }: { id: string; tab?: ShowTab }) {
  return (
    <Served source="shows">
      <Page id={id} tab={SHOW_TABS.includes(tab) ? tab : 'seasons'} />
    </Served>
  )
}

/** The library's page for a show it has, and TMDB's for one it hasn't (HT-147). */
function Page({ id, tab }: { id: string; tab: ShowTab }) {
  const show = useQueryDef(showQuery(id))
  if (show.status === 'error' && (show.error as ApiError).status === 404)
    // Add's answer is the library's show: fetching it again swaps the page in place
    return <MetadataShow id={id} tab={tab} onAdded={() => void show.refresh().catch(() => {})} />
  return <LibraryShow id={id} tab={tab} />
}

function LibraryShow({ id, tab }: { id: string; tab: ShowTab }) {
  const t = useT(messages)
  const router = useRouter()
  const show = useQueryDef(showQuery(id))
  const profiles = useQuery('quality-profiles', (c) => c.quality.profiles())
  const setTab = useTabAddress<ShowTab>(showPath(id), 'seasons')
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [deleteFiles, setDeleteFiles] = useState(false)
  const [menu, setMenu] = useState(false)
  const [releases, setReleases] = useState<Releases | null>(null)
  const [changingArt, setChangingArt] = useState(false)
  const ta = useT(artworkMessages)
  const more = useRef<ComponentRef<typeof View>>(null)

  const edit = useAction((c, body: SeriesUpdate) => c.series.update({ params: { id }, body }))
  const draft = useDraft('library-in-bulk')
  const search = useAction((c, body: Scope) => c.series.search({ params: { id }, body }))
  const refresh = useAction((c) => c.series.refresh({ params: { id } }))
  const monitorSeason = useAction((c, season: number, monitored: boolean) =>
    c.series.monitorSeason({ params: { id, season }, body: { monitored } }),
  )
  const monitorEpisode = useAction((c, episodeId: string, monitored: boolean) =>
    c.series.monitorEpisode({ params: { id, episodeId }, body: { monitored } }),
  )
  const remove = useAction((c, files: boolean) =>
    c.series.remove({ params: { id }, query: { deleteFiles: files ? 'true' : 'false' } }),
  )

  const sh = show.data
  const fail = (title: string) => (e: Error) => toast.error(title, { description: e.message })

  /** Search for the show, a season or an episode, and say what it found to look for. */
  const look = (scope: Scope, what: string) =>
    search.run(scope).then(
      (r) =>
        r.found > 0
          ? toast({
              title: t('searching.title', { what }),
              description: t('searching.body', { count: r.found }),
            })
          : toast({ title: t('nothing.title', { what }), description: t('nothing.body') }),
      fail(t('searchFailed')),
    )

  // HT-106: what the server is doing to the show and its episodes, by its actions
  const work = useItemWork('show', id, sh?.title)
  const actions = sh ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], flexShrink: 1 }}>
      <ItemWorkMark jobs={work.jobs} look="page" item={work.item} />
      {sh.readOnly ? (
        // HT-176: shown but off in a folder highsea only reads, saying why (the owner's answer of
        // 2026-12-03); a disabled button takes no focus, so its wrapper carries the reason
        <Tooltip content={t('search.readOnly')} focusable>
          <Button variant="primary" icon="search" disabled>
            {t('search')}
          </Button>
        </Tooltip>
      ) : (
        <Button
          variant="primary"
          icon="search"
          loading={search.pending}
          disabled={!sh.monitored || !sh.seasonList.some((x) => x.episodes.some(wanted))}
          onPress={() => look({}, sh.title)}
        >
          {t('search')}
        </Button>
      )}
      <Button
        ref={more}
        variant="ghost"
        iconOnly
        icon="more"
        accessibilityLabel={t('moreActions')}
        hasPopup="menu"
        accessibilityState={{ expanded: menu }}
        onPress={() => setMenu(true)}
      />
      <Menu
        title={t('moreActions')}
        open={menu}
        onClose={() => setMenu(false)}
        anchor={more}
        items={[
          { label: t('edit'), icon: 'edit', onSelect: () => setEditing(true) },
          { label: ta('open'), icon: 'grid', onSelect: () => setChangingArt(true) },
          {
            label: t('refresh'),
            icon: 'refresh',
            disabled: work.busy('metadata.refresh'),
            // TMDB's refresh is queued; the page follows `shows.updated` when it lands
            onSelect: () =>
              refresh
                .run()
                .then(
                  () => toast({ title: t('refreshed'), description: t('refreshed.body') }),
                  fail(t('refresh.failed')),
                ),
          },
          { label: t('removeFromLibrary'), icon: 'delete', onSelect: () => setRemoving(true) },
        ]}
      />
      <ArtworkDialog
        owner="show"
        id={sh.tmdbId}
        title={sh.title}
        open={changingArt}
        onOpenChange={setChangingArt}
      />
    </View>
  ) : undefined

  const profileName = (pid: string) => profiles.data?.find((p) => p.id === pid)?.name ?? pid
  const closeRemove = () => {
    setRemoving(false)
    setDeleteFiles(false)
  }

  return (
    <AdminPage
      title={sh?.title ?? t('show')}
      actions={actions}
      backdrop={sh?.art.backdrop || null}
      hero={
        sh ? (
          <Summary
            show={sh}
            profile={profileName(sh.qualityProfileId)}
            onMonitor={(monitored) => edit.run({ monitored }).catch(fail(t('saveFailed')))}
            onStopUpgrading={
              draft
                ? (stopUpgrading) => edit.run({ stopUpgrading }).catch(fail(t('saveFailed')))
                : undefined
            }
          />
        ) : undefined
      }
    >
      {show.status === 'error' ? (
        <EmptyState
          tone="error"
          icon="tv"
          title={show.error.message}
          action={<Button href="/shows">{t('missing.go')}</Button>}
        >
          {t('missing.body')}
        </EmptyState>
      ) : !sh ? (
        <SummarySkeleton />
      ) : (
        <View>
          <Tabs<ShowTab>
            variant="line"
            aria-label={t('sections')}
            value={tab}
            onValueChange={setTab}
            options={SHOW_TABS.map((value) => ({ value, label: t(`tab.${value}`) }))}
          />
          <View
            role="tabpanel"
            aria-label={t(`tab.${tab}`)}
            style={{ paddingTop: s['5'], gap: s['4'], minWidth: 0 }}
          >
            {tab === 'seasons' ? (
              <Seasons
                show={sh}
                searching={search.pending}
                onSearch={look}
                onReleases={setReleases}
                onMonitorSeason={(n, on) => monitorSeason.run(n, on).catch(fail(t('saveFailed')))}
                onMonitorEpisode={(e, on) => monitorEpisode.run(e, on).catch(fail(t('saveFailed')))}
              />
            ) : (
              <Files show={sh} />
            )}
          </View>
        </View>
      )}
      {sh && editing && <EditShowDialog show={sh} onClose={() => setEditing(false)} />}
      {sh && releases && (
        <ReleasesDialog show={sh} scope={releases} onClose={() => setReleases(null)} />
      )}
      <ConfirmDialog
        open={removing}
        onClose={closeRemove}
        title={t('remove.title', { title: sh?.title ?? t('remove.this') })}
        description={
          <View style={{ gap: s['3'] }}>
            <Text
              size={tokens.adminText.form.size}
              leading={tokens.adminText.form.leading}
              color="text-2"
            >
              {t('remove.body')}
            </Text>
            <Checkbox
              label={t('remove.files')}
              checked={deleteFiles}
              onCheckedChange={setDeleteFiles}
            />
          </View>
        }
        confirmLabel={t('remove')}
        destructive
        onConfirm={() =>
          remove.run(deleteFiles).then(
            () => {
              toast.success(t('removed', { title: sh?.title ?? '' }))
              router.push('/shows')
            },
            fail(t('removeFailed')),
          )
        }
      />
    </AdminPage>
  )
}

// ---------------------------------------------------------------- not in the library

/** TMDB's show by its id, in the library or not, for the page of one that isn't (HT-147). */
const previewQuery = (id: string) =>
  ({
    key: `admin-show-metadata:${id}`,
    fetch: (c: HighseaClient) => c.series.metadata({ params: { id } }),
    topics: SHOWS_TOPICS,
  }) satisfies QueryDef<SeriesPreview>

/**
 * A show that isn't in the library, as a film's page is before it's added: the hero with "Not in
 * the library" and Add show, and Seasons without the library's switches, states and files.
 */
function MetadataShow({ id, tab, onAdded }: { id: string; tab: ShowTab; onAdded: () => void }) {
  const t = useT(messages)
  const show = useQueryDef(previewQuery(id))
  const setTab = useTabAddress<ShowTab>(showPath(id), 'seasons')
  const [adding, setAdding] = useState<SeriesPreview | null>(null)
  const sh = show.data
  // a show that isn't in the library has no files: Seasons is its one tab
  if (tab !== 'seasons') return <AdminNotFound />
  return (
    <AdminPage
      title={sh?.title ?? t('show')}
      actions={
        sh ? (
          <Button variant="primary" icon="add" hasPopup="dialog" onPress={() => setAdding(sh)}>
            {t('add')}
          </Button>
        ) : undefined
      }
      backdrop={sh?.art.backdrop || null}
      hero={sh ? <PreviewSummary show={sh} /> : undefined}
    >
      {show.status === 'error' ? (
        <EmptyState
          tone="error"
          icon="tv"
          title={show.error.message}
          action={<Button href="/shows">{t('missing.go')}</Button>}
        >
          {t('missing.body')}
        </EmptyState>
      ) : !sh ? (
        <SummarySkeleton />
      ) : (
        <View>
          <Tabs<ShowTab>
            variant="line"
            aria-label={t('sections')}
            value="seasons"
            onValueChange={setTab}
            options={[{ value: 'seasons', label: t('tab.seasons') }]}
          />
          <View
            role="tabpanel"
            aria-label={t('tab.seasons')}
            style={{ paddingTop: s['5'], gap: s['4'], minWidth: 0 }}
          >
            <PreviewSeasons show={sh} />
          </View>
        </View>
      )}
      <AddShowDialog
        show={adding}
        onOpenChange={(o) => !o && setAdding(null)}
        // the page itself turns into the library's, at the same address
        onAdded={onAdded}
      />
    </AdminPage>
  )
}

function PreviewSummary({ show: sh }: { show: SeriesPreview }) {
  const t = useT(messages)
  const tm = useT(media)
  const state = showState(sh)
  const episodes = sh.seasonList
    .filter((x) => x.number !== 0)
    .reduce((n, x) => n + x.episodes.length, 0)
  return (
    <MediaSummary
      item={sh}
      badges={
        <>
          <Badge tone={state.tone}>{t(state.label)}</Badge>
          <Badge tone="neutral">{tm('notInLibrary')}</Badge>
        </>
      }
    >
      <Line>
        {[
          sh.endYear ? (
            <Text key="years" variant="caption" color="text-2" mono>
              {t('years', { from: sh.year, to: sh.endYear })}
            </Text>
          ) : null,
          sh.network ? (
            <Text key="network" variant="caption" color="text-2">
              {sh.network}
            </Text>
          ) : null,
          <Text numeric key="seasons" variant="caption" color="text-2">
            {t('seasons', { count: sh.seasons })}
          </Text>,
          <Text numeric key="episodes" variant="caption" color="text-2">
            {t('episodes.count', { count: episodes })}
          </Text>,
        ]}
      </Line>
    </MediaSummary>
  )
}

function PreviewSeasons({ show: sh }: { show: SeriesPreview }) {
  const t = useT(messages)
  // the latest season starts open, as the library's page has it
  const latest = Math.max(0, ...sh.seasonList.map((x) => x.number))
  const [open, setOpen] = useState<Set<number>>(() => new Set([latest]))
  const toggle = (n: number) => {
    const next = new Set(open)
    if (next.has(n)) next.delete(n)
    else next.add(n)
    setOpen(next)
  }
  if (sh.seasonList.length === 0)
    return (
      <EmptyState icon="tv" title={t('noSeasons.title')}>
        {t('noSeasons.body')}
      </EmptyState>
    )
  return sh.seasonList.map((season) => (
    <PreviewSeason
      key={season.number}
      season={season}
      open={open.has(season.number)}
      onToggle={() => toggle(season.number)}
    />
  ))
}

/** A season's region as the library's page draws it, its episodes' number, title and air date. */
function PreviewSeason({
  season,
  open,
  onToggle,
}: {
  season: SeriesPreviewSeason
  open: boolean
  onToggle: () => void
}) {
  const t = useT(messages)
  const locale = useLocale()
  const episodes = [...season.episodes].sort((a, b) => a.number - b.number)
  return (
    <View role="region" aria-label={season.title}>
      <TableFrame>
        <TableToolbar>
          <View role="heading" aria-level={3} style={{ minWidth: 0, flexShrink: 1 }}>
            <Button
              variant="ghost"
              size="sm"
              icon={open ? 'chevron-down' : 'chevron-right'}
              accessibilityState={{ expanded: open }}
              onPress={onToggle}
            >
              {season.title}
            </Button>
          </View>
          <Text size={FIGURE.size} leading={FIGURE.leading} mono color="text-3">
            {t('episodes.count', { count: episodes.length })}
          </Text>
        </TableToolbar>
        {open &&
          (episodes.length === 0 ? (
            <View style={{ paddingHorizontal: CELL_X, paddingVertical: s['8'] }}>
              <Text variant="caption" color="text-3" align="center">
                {t('noEpisodes')}
              </Text>
            </View>
          ) : (
            <Table label={t('episodes.table', { season: season.title })}>
              <TableHeader>
                <TableRow>
                  <TableHead numeric width={admin.showDetail.numberColumn}>
                    {t('col.number')}
                  </TableHead>
                  <TableHead>{t('col.title')}</TableHead>
                  <TableHead>{t('col.aired')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {episodes.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell numeric>{String(e.number)}</TableCell>
                    <TableCell>
                      <Text size={tokens.adminText.ui.size}>{e.title}</Text>
                    </TableCell>
                    <TableCell>
                      <Text numeric size={tokens.adminText.ui.size} color="text-2">
                        {e.aired ? airDate(e.aired, locale) : t('none')}
                      </Text>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ))}
      </TableFrame>
    </View>
  )
}

// ---------------------------------------------------------------- summary

/** A run of caption-sized parts with a dot between each (the prototype's summary line). */
/** A meta line's parts with middle dots between them (Music's pages share it, HT-68). */
export function Line({ children }: { children: ReactNode[] }) {
  const parts = children.filter(Boolean)
  return (
    <View
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: s['2'] }}
    >
      {parts.flatMap((p, i) =>
        i === 0
          ? [p]
          : [
              // biome-ignore lint/suspicious/noArrayIndexKey: the dots sit between fixed parts
              <Text key={`dot-${i}`} variant="caption" color="text-2" aria-hidden>
                ·
              </Text>,
              p,
            ],
      )}
    </View>
  )
}

function Summary({
  show: sh,
  profile,
  onMonitor,
  onStopUpgrading,
}: {
  show: SeriesDetail
  profile: string
  onMonitor: (on: boolean) => void
  /** The round's Stop upgrading (HT-167), drawn only while the server lists it. */
  onStopUpgrading?: (on: boolean) => void
}) {
  const t = useT(messages)
  const locale = useLocale()
  const state = showState(sh)
  return (
    <MediaSummary
      item={sh}
      badges={
        <>
          <Badge tone={state.tone}>{t(state.label)}</Badge>
          <QualityTag overlay={false}>{profile}</QualityTag>
        </>
      }
    >
      <Line>
        {[
          sh.endYear ? (
            <Text key="years" variant="caption" color="text-2" mono>
              {t('years', { from: sh.year, to: sh.endYear })}
            </Text>
          ) : null,
          sh.network ? (
            <Text key="network" variant="caption" color="text-2">
              {sh.network}
            </Text>
          ) : null,
          <Text numeric key="seasons" variant="caption" color="text-2">
            {t('seasons', { count: sh.seasons })}
          </Text>,
          <Text key="episodes" variant="caption" color="text-2">
            <Text variant="caption" color="text-2" mono>
              {t('episodesLine', sh.episodes)}
            </Text>
            {` ${t('episodes.word')}`}
          </Text>,
          <Text key="size" variant="caption" color="text-2" mono>
            {bytes(sh.size)}
          </Text>,
        ]}
      </Line>
      {sh.nextAiring && (
        <Text numeric variant="caption" color="text-2">
          {t('next', {
            code: sh.nextAiring.code,
            title: sh.nextAiring.title,
            date: airDate(sh.nextAiring.aired, locale),
          })}
        </Text>
      )}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: s['6'],
          rowGap: s['2'],
        }}
      >
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text variant="caption" color="text-3" mono style={{ wordBreak: 'break-all' } as object}>
            {sh.path}
          </Text>
        </View>
        {sh.readOnly ? (
          <Text variant="caption" color="text-3">
            {t('readOnly')}
          </Text>
        ) : (
          <View>
            <Switch label={t('monitored')} checked={sh.monitored} onCheckedChange={onMonitor} />
          </View>
        )}
        {onStopUpgrading && !sh.readOnly ? (
          <View>
            <Switch
              label={t('stopUpgrading')}
              hint={t('stopUpgrading.hint')}
              checked={Boolean(sh.stopUpgrading)}
              onCheckedChange={onStopUpgrading}
            />
          </View>
        ) : null}
      </View>
    </MediaSummary>
  )
}

// ---------------------------------------------------------------- seasons

function Seasons({
  show: sh,
  searching,
  onSearch,
  onReleases,
  onMonitorSeason,
  onMonitorEpisode,
}: {
  show: SeriesDetail
  searching: boolean
  onSearch: (scope: Scope, what: string) => void
  onReleases: (scope: Releases) => void
  onMonitorSeason: (season: number, on: boolean) => void
  onMonitorEpisode: (episode: string, on: boolean) => void
}) {
  const t = useT(messages)
  // the latest season starts open, as Sonarr's page does; the rest one press away
  const latest = Math.max(0, ...sh.seasonList.map((x) => x.number))
  const [open, setOpen] = useState<Set<number>>(() => new Set([latest]))
  const toggle = (n: number) => {
    const next = new Set(open)
    if (next.has(n)) next.delete(n)
    else next.add(n)
    setOpen(next)
  }
  if (sh.seasonList.length === 0)
    return (
      <EmptyState icon="tv" title={t('noSeasons.title')}>
        {t('noSeasons.body')}
      </EmptyState>
    )
  return sh.seasonList.map((season) => (
    <SeasonSection
      key={season.number}
      show={sh}
      season={season}
      open={open.has(season.number)}
      onToggle={() => toggle(season.number)}
      searching={searching}
      onSearch={onSearch}
      onReleases={onReleases}
      onMonitor={(on) => onMonitorSeason(season.number, on)}
      onMonitorEpisode={onMonitorEpisode}
    />
  ))
}

function SeasonSection({
  show: sh,
  season,
  open,
  onToggle,
  searching,
  onSearch,
  onReleases,
  onMonitor,
  onMonitorEpisode,
}: {
  show: SeriesDetail
  season: SeriesSeason
  open: boolean
  onToggle: () => void
  searching: boolean
  onSearch: (scope: Scope, what: string) => void
  onReleases: (scope: Releases) => void
  onMonitor: (on: boolean) => void
  onMonitorEpisode: (episode: string, on: boolean) => void
}) {
  const t = useT(messages)
  const f = seasonFigures(season)
  const episodes = [...season.episodes].sort((a, b) => a.number - b.number)
  const what = t('what.season', { show: sh.title, season: season.title })
  return (
    <View role="region" aria-label={season.title}>
      <TableFrame>
        <TableToolbar>
          <View role="heading" aria-level={3} style={{ minWidth: 0, flexShrink: 1 }}>
            {/* the season's title opens and closes its episodes; the chevron says which */}
            <Button
              variant="ghost"
              size="sm"
              icon={open ? 'chevron-down' : 'chevron-right'}
              accessibilityState={{ expanded: open }}
              onPress={onToggle}
            >
              {season.title}
            </Button>
          </View>
          <Text
            size={FIGURE.size}
            leading={FIGURE.leading}
            mono
            color="text-3"
            accessibilityLabel={t('season.figures', { ...f, size: bytes(f.size) })}
          >
            {`${t('episodesLine', f)} · ${bytes(f.size)}`}
          </Text>
          <View
            style={{
              marginStart: 'auto',
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: s['3'],
            }}
          >
            {sh.readOnly ? (
              // HT-176: Search and Releases off, saying why; Monitored stays hidden (HT-109)
              <>
                <Tooltip content={t('search.readOnly')} focusable>
                  <Button
                    size="sm"
                    icon="search"
                    accessibilityLabel={t('season.search', { season: season.title })}
                    disabled
                  >
                    {t('search')}
                  </Button>
                </Tooltip>
                <Tooltip content={t('search.readOnly')} focusable>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="list"
                    accessibilityLabel={t('season.releases', { season: season.title })}
                    disabled
                  >
                    {t('releases')}
                  </Button>
                </Tooltip>
              </>
            ) : (
              <>
                {/* its name is Monitored inside the season's region, as the prototype's was */}
                <Switch
                  label={t('monitored')}
                  checked={season.monitored}
                  onCheckedChange={onMonitor}
                />
                <Button
                  size="sm"
                  icon="search"
                  accessibilityLabel={t('season.search', { season: season.title })}
                  disabled={searching || !sh.monitored || !season.episodes.some(wanted)}
                  onPress={() => onSearch({ season: season.number }, what)}
                >
                  {t('search')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="list"
                  accessibilityLabel={t('season.releases', { season: season.title })}
                  onPress={() => onReleases({ season: season.number, what })}
                >
                  {t('releases')}
                </Button>
              </>
            )}
          </View>
        </TableToolbar>
        {open &&
          (episodes.length === 0 ? (
            <View style={{ paddingHorizontal: CELL_X, paddingVertical: s['8'] }}>
              <Text variant="caption" color="text-3" align="center">
                {t('noEpisodes')}
              </Text>
            </View>
          ) : (
            <Table
              label={t('episodes.table', { season: season.title })}
              columns={sh.readOnly ? EPISODE_COLUMNS_READ : EPISODE_COLUMNS}
            >
              <TableHeader>
                <TableRow>
                  {!sh.readOnly && <TableHead hidden>{t('monitored')}</TableHead>}
                  <TableHead numeric>{t('col.number')}</TableHead>
                  <TableHead>{t('col.title')}</TableHead>
                  <TableHead>{t('col.aired')}</TableHead>
                  <TableHead>{t('col.status')}</TableHead>
                  <TableHead>{t('col.file')}</TableHead>
                  <TableHead hidden>{t('col.search')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {episodes.map((e) => {
                  const named = t('what.episode', {
                    show: sh.title,
                    code: episodeCode(e.season, [e.number]),
                  })
                  return (
                    <EpisodeRow
                      key={e.id}
                      episode={e}
                      readOnly={sh.readOnly}
                      searching={searching}
                      onMonitor={(on) => onMonitorEpisode(e.id, on)}
                      onSearch={() => onSearch({ episode: e.id }, named)}
                      onReleases={() =>
                        onReleases({ season: e.season, episode: e.id, what: named })
                      }
                    />
                  )
                })}
              </TableBody>
            </Table>
          ))}
      </TableFrame>
    </View>
  )
}

/**
 * A season's fixed columns (HT-161), so a download's progress or a file arriving never moves them:
 * the title takes the rest, and in a narrow frame the air date hides first, then the file.
 */
// in a folder highsea only reads, no Monitored column; Search and Releases stay, off (HT-176)
const EPISODE_COLUMNS_READ: readonly TableColumn[] = [
  admin.showDetail.numberColumn,
  'fill',
  { width: admin.showDetail.airedColumn, hide: 1 },
  admin.showDetail.statusColumn,
  { width: admin.showDetail.titleMaxWidth, hide: 2 },
  admin.showDetail.searchColumn * 2,
]
const EPISODE_COLUMNS: readonly TableColumn[] = [
  admin.showDetail.monitoredColumn,
  ...EPISODE_COLUMNS_READ,
]

function EpisodeRow({
  episode: e,
  readOnly,
  searching,
  onMonitor,
  onSearch,
  onReleases,
}: {
  episode: SeriesEpisode
  readOnly: boolean
  searching: boolean
  onMonitor: (on: boolean) => void
  onSearch: () => void
  onReleases: () => void
}) {
  const t = useT(messages)
  const locale = useLocale()
  const st = episodeStatus[e.status]
  const label = `${episodeCode(e.season, [e.number])} ${e.title}`
  return (
    <TableRow>
      {!readOnly && (
        <TableCell>
          <Switch
            label={t('episode.monitor', { label })}
            hideLabel
            checked={e.monitored}
            onCheckedChange={onMonitor}
          />
        </TableCell>
      )}
      <TableCell numeric>{String(e.number)}</TableCell>
      <TableCell>
        <Tooltip content={e.title} whenTruncated>
          <Text
            size={tokens.adminText.ui.size}
            color={e.monitored ? 'text' : 'text-3'}
            numberOfLines={1}
          >
            {e.title}
          </Text>
        </Tooltip>
      </TableCell>
      <TableCell>
        <Tooltip content={airDate(e.aired, locale)} whenTruncated>
          <Text
            numeric
            size={tokens.adminText.ui.size}
            color={e.monitored ? 'text-2' : 'text-3'}
            numberOfLines={1}
          >
            {airDate(e.aired, locale)}
          </Text>
        </Tooltip>
      </TableCell>
      <TableCell>
        {/* a download's bar beside its badge, not under it, so the row keeps its height (HT-161) */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], minWidth: 0 }}>
          <Badge tone={st.tone}>{t(st.label)}</Badge>
          {e.status === 'downloading' && (
            <View style={{ flex: 1, minWidth: 0 }}>
              <ProgressBar
                value={e.progress ?? 0}
                look="panel"
                label={t('episode.progress', { label })}
              />
            </View>
          )}
        </View>
      </TableCell>
      <TableCell>
        <EpisodeFile episode={e} />
      </TableCell>
      {readOnly ? (
        // HT-176: off, saying why; each wrapper takes focus, as a disabled button takes none
        <TableCell align="end">
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Tooltip content={t('search.readOnly')} focusable>
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="search"
                accessibilityLabel={t('episode.search', { label })}
                disabled
              />
            </Tooltip>
            <Tooltip content={t('search.readOnly')} focusable>
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="list"
                accessibilityLabel={t('episode.releases', { label })}
                disabled
              />
            </Tooltip>
          </View>
        </TableCell>
      ) : (
        <TableCell align="end">
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Tooltip content={t('episode.searchHint')}>
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="search"
                accessibilityLabel={t('episode.search', { label })}
                disabled={searching || !wanted(e)}
                onPress={onSearch}
              />
            </Tooltip>
            <Tooltip content={t('episode.releasesHint')}>
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="list"
                accessibilityLabel={t('episode.releases', { label })}
                onPress={onReleases}
              />
            </Tooltip>
          </View>
        </TableCell>
      )}
    </TableRow>
  )
}

function EpisodeFile({ episode: e }: { episode: SeriesEpisode }) {
  const t = useT(messages)
  const f = e.file
  if (!f)
    return (
      <Text size={tokens.adminText.ui.size} color="text-3">
        {t('none')}
      </Text>
    )
  return (
    <View style={{ gap: s['0.5'], minWidth: 0 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['2'] }}>
        <QualityTag overlay={false}>{f.quality}</QualityTag>
        <Text size={FIGURE.size} leading={FIGURE.leading} mono color="text-2">
          {bytes(f.size)}
        </Text>
        {f.releaseGroup && (
          <Text variant="caption" color="text-3">
            {f.releaseGroup}
          </Text>
        )}
      </View>
      <Text
        size={tokens.adminText.release.size}
        leading={tokens.adminText.release.leading}
        mono
        color="text-3"
        numberOfLines={1}
        accessibilityLabel={f.path}
      >
        {basename(f.path)}
      </Text>
      {f.episodes.length > 1 && (
        <Text numeric variant="caption" color="text-3">
          {t('episode.oneFile', { code: episodeCode(e.season, f.episodes) })}
        </Text>
      )}
      <EpisodeMarks episode={e} label={`${episodeCode(e.season, [e.number])} ${e.title}`} />
    </View>
  )
}

// ---------------------------------------------------------------- files

function Files({ show: sh }: { show: SeriesDetail }) {
  const draft = useDraft('library-in-bulk')
  return (
    <View style={{ gap: tokens.space['5'] }}>
      {draft && sh.duplicate ? <EpisodeCompares show={sh.id} /> : null}
      <FileList show={sh} />
    </View>
  )
}

/** The round (HT-167): each of the show's episodes with more than one file, as a compare. */
function EpisodeCompares({ show }: { show: string }) {
  const rows = useQuery(
    'duplicates:shows',
    (c) => c.files.duplicates({ query: { kind: 'shows' } }),
    [BULK_TOPICS.files],
  )
  const mine = (rows.data?.items ?? []).filter((r) => r.href === showPath(show))
  return (
    <>
      {mine.map((r) => (
        <View key={r.id} style={{ gap: tokens.space['2'] }}>
          <Text weight={500}>{r.code ?? r.title}</Text>
          <FileCompareTable kind="episode" id={r.id} />
        </View>
      ))}
    </>
  )
}

function FileList({ show: sh }: { show: SeriesDetail }) {
  const t = useT(messages)
  const files = [
    ...new Map(
      sh.seasonList
        .flatMap((x) => x.episodes)
        .flatMap((e) =>
          e.file ? [[e.file.path, { file: e.file, season: e.season }] as const] : [],
        ),
    ).values(),
  ].sort((a, b) => a.season - b.season || (a.file.episodes[0] ?? 0) - (b.file.episodes[0] ?? 0))
  if (files.length === 0)
    return (
      <EmptyState icon="folder" title={t('noFiles.title')}>
        {t('noFiles.body', { path: sh.path })}
      </EmptyState>
    )
  return (
    <TableFrame>
      <TableToolbar>
        <Text numeric size={tokens.adminText.ui.size} color="text-2">
          {t('files', { count: files.length, size: bytes(sh.size) })}
        </Text>
      </TableToolbar>
      <Table label={t('tab.files')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('col.episodesOf')}</TableHead>
            <TableHead>{t('col.file')}</TableHead>
            <TableHead>{t('col.quality')}</TableHead>
            <TableHead>{t('col.group')}</TableHead>
            <TableHead numeric>{t('col.size')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {files.map(({ file: f, season }) => (
            <TableRow key={f.path}>
              <TableCell tall>
                <Text size={tokens.adminText.ui.size} mono>
                  {episodeCode(season, f.episodes)}
                </Text>
              </TableCell>
              <TableCell tall truncate>
                <TitleCell title={basename(f.path)} detail={dirname(f.path)} />
              </TableCell>
              <TableCell tall>
                <QualityTag overlay={false}>{f.quality}</QualityTag>
              </TableCell>
              <TableCell tall>
                <Text size={tokens.adminText.ui.size} color="text-2">
                  {f.releaseGroup ?? t('none')}
                </Text>
              </TableCell>
              <TableCell tall numeric>
                {bytes(f.size)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableFrame>
  )
}

// ---------------------------------------------------------------- edit

function EditShowDialog({ show: sh, onClose }: { show: SeriesDetail; onClose: () => void }) {
  const t = useT(messages)
  const options = useShowOptions()
  const [form, setForm] = useState({
    monitored: sh.monitored,
    qualityProfileId: sh.qualityProfileId,
    rootFolder: sh.rootFolder,
    seasonFolders: sh.seasonFolders,
  })
  const save = useAction((c) => c.series.update({ params: { id: sh.id }, body: form }))
  const submit = () =>
    save.run().then(
      () => {
        onClose()
        toast.success(t('saved', { title: sh.title }))
      },
      () => {
        // the error shows in the dialog
      },
    )
  return (
    <Dialog
      open
      onClose={onClose}
      closable
      size="md"
      title={t('edit.title', { title: sh.title })}
      description={t('edit.body')}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            onPress={submit}
            loading={save.pending}
            disabled={options.status !== 'success'}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <View style={{ gap: s['4'] }}>
        <Loadable query={options} what={t('edit.what')}>
          {(o) =>
            o && (
              <View style={{ gap: s['4'] }}>
                <Switch
                  label={t('monitored')}
                  hint={t('edit.monitored.hint')}
                  checked={form.monitored}
                  onCheckedChange={(monitored) => setForm({ ...form, monitored })}
                />
                <Field label={t('qualityProfile')}>
                  <Select
                    value={form.qualityProfileId}
                    onValueChange={(qualityProfileId) => setForm({ ...form, qualityProfileId })}
                    options={o.quality.map((p) => ({ value: p.id, label: p.name }))}
                  />
                </Field>
                <Field
                  label={t('rootFolder')}
                  hint={
                    form.rootFolder === sh.rootFolder
                      ? undefined
                      : t('rootFolder.moves', {
                          folder: form.rootFolder,
                          title: sh.title,
                          year: sh.year,
                        })
                  }
                >
                  <Select
                    value={form.rootFolder}
                    onValueChange={(rootFolder) => setForm({ ...form, rootFolder })}
                    options={o.folders.map((f) => ({ value: f, label: f }))}
                  />
                </Field>
                <Switch
                  label={t('seasonFolders')}
                  hint={t('seasonFolders.hint')}
                  checked={form.seasonFolders}
                  onCheckedChange={(seasonFolders) => setForm({ ...form, seasonFolders })}
                />
              </View>
            )
          }
        </Loadable>
        {save.error && <FormError>{save.error.message}</FormError>}
      </View>
    </Dialog>
  )
}

/** A table cell's side padding (the web's px-3.5). */
const CELL_X = admin.table.cellX

// ---------------------------------------------------------------- releases (Phase 5 C1)

/**
 * A season's or an episode's releases from every usable indexer, judged by the show's profile and
 * the episode sizes: the film page's release list, each release named with its episodes. Opening it shows the
 * last 30 minutes' results when there are some; Search again always searches.
 */
function ReleasesDialog({
  show: sh,
  scope,
  onClose,
}: {
  show: SeriesDetail
  scope: Releases
  onClose: () => void
}) {
  const t = useT(messages)
  const router = useRouter()
  const searchable = useSearchable()
  const id = sh.id
  const asked = { season: scope.season, ...(scope.episode ? { episode: scope.episode } : {}) }
  return (
    <Dialog
      open
      onClose={onClose}
      closable
      size="lg"
      title={t('releases.title', { what: scope.what })}
      description={t('releases.body')}
    >
      {!searchable.ready ? null : !searchable.canSearch ? (
        <EmptyState
          icon="indexer"
          title={t('releases.noIndexers')}
          action={
            <Button onPress={() => router.push('/indexers')}>{t('releases.indexers')}</Button>
          }
        />
      ) : (
        <ReleaseList<EpisodeRelease>
          queryKey={`show-releases:${id}:${scope.season}:${scope.episode ?? ''}`}
          indexers={searchable.enabled}
          load={async (c, run) => {
            if (run === 0) {
              const cached = await c.series.releases({ params: { id }, query: asked })
              if (cached.length) return { releases: cached, failed: [], leftOut: [] }
            }
            return c.series.interactiveSearch({ params: { id }, body: asked })
          }}
          grab={(c, r) =>
            c.series.grabRelease({
              params: { id, guid: r.guid },
              body: { indexerId: r.indexerId, ...asked, ...(r.approved ? {} : { force: true }) },
            })
          }
          noneForThis={t('releases.noneForThis')}
          leftOutNote={(l) =>
            l.reason === 'other-show'
              ? t('releases.leftOut', { indexer: l.indexer, found: l.found, count: l.count })
              : null
          }
          episodes={(r) =>
            r.pack ? t('releases.pack', { season: r.season }) : episodeCode(r.season, r.episodes)
          }
        />
      )}
    </Dialog>
  )
}
