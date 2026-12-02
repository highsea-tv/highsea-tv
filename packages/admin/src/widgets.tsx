'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// The widget registry's client half, ported from the prototype: one renderer per widget kind.
// Each fills the size it's given, fetches its own data and shows its own loading, empty and error
// states. A widget's data comes from a source public info lists (`sources`): the system feeds
// Storage and System health; `movies` (checkpoint 4) feeds Upcoming, Calendar and Recently added,
// and Storage's root folders; `indexers` (checkpoint 5) feeds Indexers; `downloads` (checkpoint 6)
// feeds Network and Queue; `subtitles` (checkpoint 7) feeds Subtitles. The rest show their empty
// states from dashboard.md, which are true on a server without those things yet, and call no route
// until their checkpoint adds it (Phase 3 plan › Widgets); so does each widget on a server without
// its source. Drawn with the library's native renderer since D2 (one-client-platform-d.md).

import {
  CURATION_TOPICS,
  DOWNLOAD_TOPICS,
  INDEXER_TOPICS,
  MEDIA_TOPICS,
  type Movie,
  type QueueItem,
  type RootFolder,
  SESSIONS_TOPICS,
  SUBTITLE_TOPICS,
} from '@highsea-tv/api-contract'
import { bytes, bytesParts, duration, percent, rate, shortDate } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { type WidgetKind, widgetDefinition } from '@highsea-tv/personalization/widgets'
import { useQuery } from '@highsea-tv/sdk/react'
import { admin, line } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  columnFor,
  Icon,
  Poster,
  ProgressBar,
  Skeleton,
  SkeletonText,
  Stat,
  Table,
  TableBody,
  TableCell,
  type TableColumn,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  Text,
  TitleCell,
  TitleLink,
  Tooltip,
  tokens,
  useClip,
  useTheme,
  useWidth,
  visuallyHidden,
} from '@highsea-tv/ui/native'
import { type ReactNode, useMemo, useState } from 'react'
import { View, type ViewStyle } from 'react-native'
import { ClockWidget, WeatherWidget } from './clock-weather-widgets.tsx'
import { widgets as messages } from './dashboard-messages.ts'
import { behind, mbps, methodTone, watcher } from './delivery.ts'
import { downloadSource, useDownloadSource } from './download-source.ts'
import { type QueueFilter, queueFilters, torrentTone } from './downloads-status.ts'
import { foldersOnDisk, releasesByDay } from './library-figures.ts'
import { titleOf, titlePath } from './media-links.ts'
import { torrentState } from './movie-detail-messages.ts'
import { useRouter } from './navigation.tsx'
import { NetworkWidget } from './network-widget.tsx'
import { nowPlaying } from './now-playing-messages.ts'
import { RecentlyAdded } from './recent-widget.tsx'
import { useServes } from './serves.tsx'
import { useNow } from './time.ts'
import {
  Empty,
  Fig,
  fill,
  LIST_ROWS,
  More,
  Static,
  Ui,
  useSource,
  Widget,
  type WidgetProps,
} from './widget-parts.tsx'

export type { WidgetProps } from './widget-parts.tsx'

const s = tokens.space
/** Inside a widget, the frame's padding (its rows reach the frame's edges in Queue). */
const PAD = tokens.density.widgetPadding

/** Disks change slowly and have no event: the widget asks again now and then. */
const STORAGE_INTERVAL = 30_000

/** What changes the movie widgets: the library, or one title in it. */
const MOVIE_TOPICS = [MEDIA_TOPICS.movies, MEDIA_TOPICS.item]

const useMovieSource = () => useSource('movies')

/** The day a release is out, as the Upcoming badges show it ("Fri 24"), on the local calendar. */
const releaseDay = (day: string, locale: string) => shortDate(`${day}T12:00:00`, locale)

/** Read and not seen (the web's `sr-only`), inside a line of text. */
function Unseen({ children }: { children: string }) {
  return <Text style={visuallyHidden}>{children}</Text>
}

/** A health or release dot. */
function Dot({
  color,
  size = admin.widgets.dot,
}: {
  color: Parameters<typeof Icon>[0]['color']
  size?: number
}) {
  const theme = useTheme()
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        backgroundColor: theme.colors[color ?? 'text-3'],
      }}
    />
  )
}

// ---------------------------------------------------------------- storage

function Storage(props: WidgetProps) {
  const movies = useMovieSource()
  return movies ? <StorageWithFolders {...props} /> : <StorageOf {...props} folders={[]} />
}

/**
 * With the library: the root folders on the disk, as what uses it. Films' always; Shows' (Phase 5
 * B) and Music's when the server serves them, each with how many titles it holds.
 */
function StorageWithFolders(props: WidgetProps) {
  const folders = useQuery('widget:storage-folders', (c) => c.rootFolders.list({ query: {} }), [
    'settings.updated',
    MEDIA_TOPICS.movies,
    'shows.updated',
  ])
  const shows = useServes('shows')
  const music = useServes('music')
  const shown = useMemo(
    () =>
      (folders.data ?? NO_FOLDERS)
        .filter(
          (f) =>
            f.kind === 'movies' || (shows && f.kind === 'shows') || (music && f.kind === 'music'),
        )
        .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)),
    [folders.data, shows, music],
  )
  return music ? (
    <StorageWithMusic {...props} folders={shown} />
  ) : (
    <StorageOf {...props} folders={shown} />
  )
}

const KINDS: RootFolder['kind'][] = ['movies', 'shows', 'music']

/** With music served (HT-68): its folders say how many albums each holds. */
function StorageWithMusic({ folders, ...props }: WidgetProps & { folders: RootFolder[] }) {
  const figures = useQuery('music:folders', (c) => c.musicLibrary.folders(), ['music.updated'])
  const albums = Object.fromEntries((figures.data ?? []).map((f) => [f.id, f.albums]))
  return <StorageOf {...props} folders={folders} albums={albums} />
}

const NO_FOLDERS: RootFolder[] = []

function StorageOf({
  folders,
  albums,
  ...props
}: WidgetProps & { folders: RootFolder[]; albums?: Record<string, number> }) {
  const t = useT(messages)
  const theme = useTheme()
  const query = useQuery('widget:storage', (c) => c.system.status(), [], {
    interval: STORAGE_INTERVAL,
  })
  // three rows and up: the legend becomes a list with a figure per line
  const tall = (props.frame.rows ?? 2) >= 3
  // Below, the legend's lines that don't fit are hidden, never cut, and counted with a link to the
  // root folders (HT-55): a folder's path takes a line of its own, so at two rows a third folder
  // went past the body's edge and made it scroll
  const clip = useClip(LIST_ROWS)
  return (
    <Widget
      {...props}
      kind="storage"
      query={query}
      // a long data path truncates rather than pushing the title out (the prototype's is /data)
      meta={(st) =>
        st.disks[0] && (
          <Tooltip content={st.disks[0].path}>
            <Text
              size={tokens.adminText.figure.size}
              leading={1.4}
              color="text-3"
              numberOfLines={1}
              style={{ maxWidth: admin.widgets.metaMax }}
            >
              {st.disks[0].path}
            </Text>
          </Tooltip>
        )
      }
    >
      {(st) => {
        const disk = st.disks[0]
        if (!disk) return <Empty size="sm" icon="inbox" level={4} title={t('storage.none')} />
        const [free, unit] = bytesParts(disk.free)
        // the space files take arrives with importing (checkpoint 6): until then one bar for all
        // of it, and the root folders on the disk with how many movies each holds
        const used = Math.max(0, disk.total - disk.free)
        const here = foldersOnDisk(folders, disk)
        const item: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: s['1.5'] }
        return (
          <>
            <Stat value={free} unit={t('storage.free', { unit, total: bytes(disk.total) })} />
            <View
              role="img"
              aria-label={t('storage.bar', { percent: percent(used / Math.max(1, disk.total)) })}
              style={{
                flexDirection: 'row',
                height: admin.widgets.storageBar,
                overflow: 'hidden',
                borderRadius: tokens.radius.pill,
                backgroundColor: theme.colors.s3,
              }}
            >
              <View
                style={{
                  width: `${(used / Math.max(1, disk.total)) * 100}%`,
                  backgroundColor: theme.colors.accent,
                }}
              />
            </View>
            <View
              ref={clip.ref}
              role="list"
              style={[
                tall
                  ? { gap: s['1.5'] }
                  : { flexDirection: 'row', flexWrap: 'wrap', columnGap: s['3'], rowGap: s['1'] },
                fill,
              ]}
            >
              <View role="listitem" style={item}>
                <View
                  aria-hidden
                  style={{
                    width: admin.widgets.legendSwatch,
                    height: admin.widgets.legendSwatch,
                    borderRadius: tokens.radius['3xs'],
                    backgroundColor: theme.colors.accent,
                  }}
                />
                <Text variant="caption" color="text-2" style={tall ? { flex: 1 } : undefined}>
                  {t('storage.used')}
                </Text>
                <Text variant="caption" mono color="text-3">
                  {bytes(used)}
                </Text>
              </View>
              {here.map((f) => (
                <View key={f.id} role="listitem" style={[item, { minWidth: 0 }]}>
                  <Icon name="folder" size={tokens.icon.size['2xs']} color="text-3" />
                  <Text
                    variant="caption"
                    mono
                    color="text-2"
                    numberOfLines={1}
                    style={{ minWidth: 0, flexShrink: 1, flexGrow: tall ? 1 : 0 }}
                  >
                    {f.path}
                  </Text>
                  <Text numeric variant="caption" color="text-3" style={{ flexShrink: 0 }}>
                    {f.kind === 'music'
                      ? t('storage.albums', { count: albums?.[f.id] ?? 0 })
                      : f.kind === 'shows'
                        ? t('storage.shows', { count: f.shows ?? 0 })
                        : t('storage.movies', { count: f.movies })}
                  </Text>
                </View>
              ))}
            </View>
            <More count={clip.hidden} page={t('page.media')} path="/settings/media" />
          </>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- indexers

function NoIndexers() {
  const t = useT(messages)
  const router = useRouter()
  return (
    <Empty
      size="sm"
      icon="indexer"
      level={4}
      title={t('indexers.none')}
      action={
        <Button size="sm" variant="primary" onPress={() => router.push('/indexers')}>
          {t('indexers.add')}
        </Button>
      }
    >
      {t('indexers.noneBody')}
    </Empty>
  )
}

function Indexers(props: WidgetProps) {
  const source = useSource('indexers')
  if (source) return <IndexerList {...props} />
  return (
    <Static {...props} kind="indexers">
      {source === undefined ? <SkeletonText lines={3} /> : <NoIndexers />}
    </Static>
  )
}

const healthDot = {
  healthy: 'success',
  backoff: 'warning',
  failing: 'danger',
  disabled: 'text-3',
} as const

/** Installed indexers with their health; a health change or a search updates it (ADR 0035). */
function IndexerList(props: WidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const now = useNow()
  const query = useQuery('widget:indexers', (c) => c.indexers.list(), [
    INDEXER_TOPICS.indexers,
    INDEXER_TOPICS.health,
  ])
  const wide = props.frame.span !== 1
  const clip = useClip(LIST_ROWS)
  return (
    <Widget
      {...props}
      kind="indexers"
      query={query}
      meta={(xs) =>
        xs.length
          ? t('indexers.meta', {
              healthy: xs.filter((x) => x.health === 'healthy').length,
              count: xs.length,
            })
          : null
      }
    >
      {(xs) =>
        xs.length === 0 ? (
          <NoIndexers />
        ) : (
          <>
            <View ref={clip.ref} role="list" style={[{ gap: s['1.5'] }, fill]}>
              {xs.map((x) => {
                const left = x.backoffUntil ? (Date.parse(x.backoffUntil) - now) / 1000 : 0
                return (
                  <View
                    key={x.id}
                    role="listitem"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], minWidth: 0 }}
                  >
                    <Dot color={healthDot[x.health]} />
                    <Ui numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                      {x.name}
                      <Unseen>{`: ${t(`indexers.${x.health}`)}`}</Unseen>
                    </Ui>
                    {wide ? <Fig>{t('indexers.grabs', { count: x.stats.grabs24h })}</Fig> : null}
                    <Fig
                      color={x.health === 'backoff' ? 'warning' : 'text-3'}
                      style={{ flexShrink: 0 }}
                    >
                      {x.health === 'backoff'
                        ? t('indexers.retry', { in: duration(left, locale) })
                        : x.stats.avgResponseMs === null
                          ? t('indexers.noQueries')
                          : t('indexers.ms', { ms: Math.round(x.stats.avgResponseMs) })}
                    </Fig>
                  </View>
                )
              })}
            </View>
            <More count={clip.hidden} page={t('page.indexers')} path="/indexers" />
          </>
        )
      }
    </Widget>
  )
}

// ---------------------------------------------------------------- subtitles

function Subtitles(props: WidgetProps) {
  const t = useT(messages)
  const source = useSource('subtitles')
  if (source) return <SubtitleStats {...props} />
  return (
    <Static {...props} kind="subtitles" meta={t('subtitles.meta')}>
      {source === undefined ? (
        <SkeletonText lines={3} />
      ) : (
        <Empty size="sm" icon="subtitles" level={4} title={t('subtitles.none')}>
          {t('subtitles.noneBody')}
        </Empty>
      )}
    </Static>
  )
}

/** Today's syncs and the tracks waiting for one (checkpoint 7); a download or a sync updates it. */
function SubtitleStats(props: WidgetProps) {
  const t = useT(messages)
  const query = useQuery('widget:subtitles', (c) => c.subtitles.stats(), [
    SUBTITLE_TOPICS.subtitles,
  ])
  return (
    <Widget {...props} kind="subtitles" query={query} meta={() => t('subtitles.meta')}>
      {(st) =>
        st.syncedToday === 0 && st.waiting === 0 ? (
          <Empty size="sm" icon="subtitles" level={4} title={t('subtitles.none')}>
            {t('subtitles.noneBody')}
          </Empty>
        ) : (
          <>
            <Stat
              value={String(st.syncedToday)}
              unit={t('subtitles.synced')}
              caption={t('subtitles.waiting', { count: st.waiting })}
            />
            <ProgressBar
              look="panel"
              value={(st.syncedToday / Math.max(1, st.syncedToday + st.waiting)) * 100}
              tone="success"
              label={t('subtitles.progress')}
            />
            <Text numeric variant="caption" color="text-3">
              {t('subtitles.average', {
                offset: (st.avgOffsetMs / 1000).toFixed(2),
                confidence: st.avgConfidence.toFixed(2),
              })}
            </Text>
          </>
        )
      }
    </Widget>
  )
}

// ---------------------------------------------------------------- upcoming

const upcomingDays = (settings: Record<string, unknown>) =>
  Number(settings.days ?? widgetDefinition('upcoming').settings.parse({}).days)

function Upcoming(props: WidgetProps) {
  const t = useT(messages)
  const movies = useMovieSource()
  const days = upcomingDays(props.settings)
  if (movies) return <UpcomingMovies {...props} />
  return (
    <Static {...props} kind="upcoming" meta={t('upcoming.meta', { days })}>
      {movies === undefined ? (
        <SkeletonText lines={3} />
      ) : (
        <Empty size="sm" icon="calendar" level={4} title={t('upcoming.none', { days })}>
          {t('upcoming.noneBody')}
        </Empty>
      )}
    </Static>
  )
}

function UpcomingMovies(props: WidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const days = upcomingDays(props.settings)
  const query = useQuery(
    `widget:upcoming:${days}`,
    (c) => c.movies.upcoming({ query: { days } }),
    MOVIE_TOPICS,
  )
  const clip = useClip(LIST_ROWS)
  return (
    <Widget {...props} kind="upcoming" query={query} meta={() => t('upcoming.meta', { days })}>
      {(xs) =>
        xs.length === 0 ? (
          <Empty size="sm" icon="calendar" level={4} title={t('upcoming.none', { days })}>
            {t('upcoming.noneBody')}
          </Empty>
        ) : (
          <>
            <View ref={clip.ref} role="list" style={[{ gap: s['2'] }, fill]}>
              {xs.map((m, i) => (
                <View
                  key={m.id}
                  role="listitem"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: s['2'] + s['0.5'],
                    minWidth: 0,
                  }}
                >
                  <View style={{ width: admin.widgets.speedColumn, alignItems: 'center' }}>
                    <Badge dot={false} tone={i === 0 ? 'accent' : 'neutral'}>
                      {m.releaseDate ? releaseDay(m.releaseDate, locale) : '–'}
                    </Badge>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, flexDirection: 'row' }}>
                    <TitleLink href={`/movies/${m.id}`}>{m.title}</TitleLink>
                  </View>
                  <Text variant="caption" color="text-3" style={{ flexShrink: 0 }}>
                    {m.versions.map((v) => v.label).join(' + ')}
                  </Text>
                </View>
              ))}
            </View>
            {/* the rest of what's coming is the calendar's, not the library's (prototype-gaps.md, stage 5) */}
            <More count={clip.hidden} page={t('page.calendar')} path="/wanted/calendar" />
          </>
        )
      }
    </Widget>
  )
}

// ---------------------------------------------------------------- announcement

// two rows hold the title and details; taller widgets show the message too
const bodyLines: Record<number, number | undefined> = { 3: 3, 4: 7 }

/** The first live announcement, as the prototype shows it (checkpoint 8c): what it says and where. */
function Announcement(props: WidgetProps) {
  const source = useSource('curation')
  if (source) return <LiveAnnouncement {...props} />
  return (
    <Static {...props} kind="announcement">
      {source === undefined ? <SkeletonText lines={2} /> : <NoAnnouncement />}
    </Static>
  )
}

function NoAnnouncement() {
  const t = useT(messages)
  const router = useRouter()
  return (
    <Empty
      size="sm"
      icon="announcement"
      level={4}
      title={t('announcement.none')}
      action={
        <Button size="sm" onPress={() => router.push('/curation')}>
          {t('announcement.write')}
        </Button>
      }
    />
  )
}

function LiveAnnouncement(props: WidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const body = bodyLines[props.frame.rows ?? 2]
  const query = useQuery(
    'widget:announcement',
    async (c) => (await c.curation.announcements()).filter((a) => a.status === 'live'),
    [CURATION_TOPICS.curation],
  )
  const until = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <Widget
      {...props}
      kind="announcement"
      query={query}
      meta={(xs) => (xs.length ? <Badge tone="success">{t('announcement.live')}</Badge> : null)}
    >
      {(xs) => {
        const a = xs[0]
        if (!a) return <NoAnnouncement />
        const audience =
          a.audience.kind === 'everyone' ? t('announcement.everyone') : t('announcement.some')
        return (
          <View style={{ gap: s['1'] }}>
            <Ui weight={600}>{a.title}</Ui>
            <Text numeric variant="caption" color="text-3">
              {`${audience} · ${a.placements.join(' + ')}`}
              {a.schedule.end
                ? ` · ${t('announcement.until', { when: until.format(new Date(a.schedule.end)) })}`
                : ''}
            </Text>
            {body ? (
              <Text
                variant="caption"
                color="text-2"
                numberOfLines={body}
                style={{ marginTop: s['1'] }}
              >
                {a.body.replaceAll('**', '')}
              </Text>
            ) : null}
          </View>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- queue

/** What changes the Queue: a grab, an import or a removal, and each torrent's progress. */
const QUEUE_TOPICS = [DOWNLOAD_TOPICS.queue, DOWNLOAD_TOPICS.torrents]

/** The Queue's rows, in either layout, for the clip: a table's body rows, or a list's items. */
const QUEUE_ROWS = '[data-testid="queue-row"], li, [role="listitem"]'

function Queue(props: WidgetProps) {
  const t = useT(messages)
  const source = useSource('downloads')
  if (source) return <QueueLive {...props} />
  return (
    <Static {...props} kind="activity">
      {source === undefined ? (
        <SkeletonText lines={3} />
      ) : (
        <Empty size="sm" icon="downloads" level={4} title={t('activity.none')}>
          {t('activity.noneBody')}
        </Empty>
      )}
    </Static>
  )
}

const queueFilter = (settings: Record<string, unknown>): QueueFilter =>
  widgetDefinition('activity').settings.parse(settings).filter as QueueFilter

const FILTERS = ['all', 'downloading', 'seeding', 'issues'] as const

/** The prototype's Queue: the filter tabs with counts, then rows laid out for the width. */
function QueueLive(props: WidgetProps) {
  const t = useT(messages)
  const query = useQuery('widget:activity', (c) => c.queue.list(), QUEUE_TOPICS)
  const [filter, setFilter] = useState<QueueFilter>(() => queueFilter(props.settings))
  const { onLayout, width } = useWidth()
  const layout = width >= 760 ? 'table' : width >= 520 ? 'mid' : 'stacked'
  const clip = useClip(QUEUE_ROWS)
  return (
    <Widget
      {...props}
      kind="activity"
      query={query}
      meta={(xs) =>
        xs.length
          ? t('activity.meta', {
              count: xs.length,
              rate: rate(xs.reduce((sum, q) => sum + q.downRate, 0)),
            })
          : null
      }
      skeleton={
        <View style={{ gap: s['3'] }}>
          <Skeleton width={admin.skeleton.width.xl} height={admin.skeleton.heading} />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={admin.skeleton.field} />
          ))}
        </View>
      }
    >
      {(xs) => {
        if (xs.length === 0)
          return (
            <Empty size="sm" icon="downloads" level={4} title={t('activity.none')}>
              {t('activity.noneBody')}
            </Empty>
          )
        const count = (f: QueueFilter) => xs.filter((q) => queueFilters[f](q.state)).length
        const shown = xs.filter((q) => queueFilters[filter](q.state))
        return (
          <View onLayout={onLayout} style={{ flex: 1, minHeight: 0, minWidth: 0, gap: s['2'] }}>
            <View style={{ maxWidth: '100%', alignSelf: 'flex-start', overflow: 'hidden' }}>
              <Tabs
                aria-label={t('activity.filter')}
                size="sm"
                value={filter}
                onValueChange={(v) => setFilter(v as QueueFilter)}
                options={FILTERS.map((f) => ({
                  value: f,
                  label: t(`activity.${f}`),
                  count: count(f),
                }))}
              />
            </View>
            <View ref={clip.ref} role="tabpanel" style={[{ minWidth: 0 }, fill]}>
              {shown.length ? (
                <QueueRows items={shown} layout={layout} />
              ) : (
                <Text
                  variant="caption"
                  color="text-3"
                  align="center"
                  style={{ paddingVertical: s['4'] }}
                >
                  {t('activity.nothing')}
                </Text>
              )}
            </View>
            <More count={clip.hidden} page={t('page.activity')} path="/activity" />
          </View>
        )
      }}
    </Widget>
  )
}

function QueueRows({ items, layout }: { items: QueueItem[]; layout: 'table' | 'mid' | 'stacked' }) {
  const t = useT(messages)
  const tSource = useT(downloadSource)
  const source = useDownloadSource()
  const ts = useT(torrentState)
  const theme = useTheme()
  const locale = useLocale()
  const dash = t('activity.unknown')
  if (layout === 'stacked')
    return (
      <View role="list" style={{ marginHorizontal: -PAD }}>
        {items.map((q) => {
          const st = torrentTone[q.state]
          return (
            <View
              key={q.id}
              role="listitem"
              style={{
                gap: s['1.5'],
                borderTopWidth: line.thin,
                borderTopColor: theme.colors.line,
                paddingHorizontal: PAD,
                paddingVertical: s['2'] + s['0.5'],
              }}
            >
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], minWidth: 0 }}
              >
                <Ui numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                  {q.title}
                </Ui>
                <Badge tone={st.tone}>{ts(q.state)}</Badge>
              </View>
              <ProgressBar
                look="panel"
                value={q.progress * 100}
                tone={st.bar}
                showValue
                label={t('activity.progressOf', { title: q.title })}
              />
              <Fig numberOfLines={1}>
                {/* a reason first: one held by the VPN is downloading, but nothing moves (HT-90) */}
                {q.state === 'downloading' && !q.stateReason
                  ? `${rate(q.downRate)} · ${source(q) ?? dash} · ${q.eta ? t('activity.left', { duration: duration(q.eta, locale) }) : dash}`
                  : (q.stateReason ?? bytes(q.size))}
              </Fig>
            </View>
          )
        })}
      </View>
    )
  const full = layout === 'table'
  return (
    // out to the body's edge by a header cell's padding, so the columns' words start where the
    // frame's title does; by the frame's own padding the body cut the first letters (HT-47)
    <View style={{ marginHorizontal: -s['3'] }}>
      <Table columns={full ? ACTIVITY_COLUMNS_FULL : ACTIVITY_COLUMNS}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('activity.title')}</TableHead>
            {full ? <TableHead numeric>{t('activity.size')}</TableHead> : null}
            <TableHead>{t('activity.progress')}</TableHead>
            <TableHead numeric>{t('activity.down')}</TableHead>
            {full ? <TableHead numeric>{t('activity.up')}</TableHead> : null}
            {/* where the data comes from, as Downloads shows it (the owner's asks, 2026-11-19) */}
            <TableHead>{tSource('title')}</TableHead>
            <TableHead numeric>{t('activity.eta')}</TableHead>
            <TableHead>{t('activity.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((q) => {
            const st = torrentTone[q.state]
            return (
              <TableRow key={q.id} testID="queue-row">
                <TableCell tall truncate>
                  {/* the reason a torrent is held is its tooltip, as the web's row title */}
                  <Tooltip content={q.stateReason ?? ''} disabled={!q.stateReason}>
                    <TitleCell
                      title={
                        titlePath(q) ? (
                          <TitleLink href={titlePath(q) ?? ''}>
                            {titleOf({ ...q, year: null })}
                          </TitleLink>
                        ) : (
                          q.title
                        )
                      }
                      detail={q.release}
                    />
                  </Tooltip>
                </TableCell>
                {full ? <TableCell numeric>{bytes(q.size)}</TableCell> : null}
                <TableCell>
                  <View style={{ width: admin.widgets.progressColumn }}>
                    <ProgressBar
                      look="panel"
                      value={q.progress * 100}
                      tone={st.bar}
                      showValue
                      label={t('activity.progressOf', { title: q.title })}
                    />
                  </View>
                </TableCell>
                <TableCell numeric>{q.downRate ? rate(q.downRate) : dash}</TableCell>
                {full ? <TableCell numeric>{q.upRate ? rate(q.upRate) : dash}</TableCell> : null}
                <TableCell truncate>{source(q) ?? dash}</TableCell>
                <TableCell numeric>
                  {q.state === 'downloading' && q.eta
                    ? duration(q.eta, locale)
                    : q.state === 'queued'
                      ? t('activity.queued')
                      : dash}
                </TableCell>
                <TableCell>
                  <Badge tone={st.tone}>{ts(q.state)}</Badge>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </View>
  )
}

const col = admin.table.column
const progressColumn = columnFor(admin.widgets.progressColumn)
/**
 * The Activity widget's fixed columns (HT-161), so a live update never moves them: the title takes
 * the rest, and in a narrow widget the upload rate hides first, then Size, ETA and the source.
 */
const ACTIVITY_COLUMNS_FULL: readonly TableColumn[] = [
  'fill',
  { width: col.size, hide: 2 },
  progressColumn,
  col.rate,
  { width: col.rate, hide: 1 },
  { width: col.source, hide: 4 },
  { width: col.eta, hide: 3 },
  col.state,
]
const ACTIVITY_COLUMNS: readonly TableColumn[] = [
  'fill',
  progressColumn,
  col.rate,
  { width: col.source, hide: 2 },
  { width: col.eta, hide: 1 },
  col.state,
]

// ---------------------------------------------------------------- calendar

const WEEKDAYS = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'] as const

/** Far enough ahead to cover the rest of any month. */
const CALENDAR_DAYS = 45

function Calendar(props: WidgetProps) {
  const movies = useMovieSource()
  return movies ? <CalendarMovies {...props} /> : <CalendarOf {...props} />
}

function CalendarMovies(props: WidgetProps) {
  const query = useQuery(
    'widget:calendar',
    (c) => c.movies.upcoming({ query: { days: CALENDAR_DAYS } }),
    MOVIE_TOPICS,
  )
  return <CalendarOf {...props} releases={query.data} />
}

/** The month, with each day that has a release marked; without `releases`, a month with none. */
function CalendarOf({ releases, ...props }: WidgetProps & { releases?: Movie[] }) {
  const t = useT(messages)
  const theme = useTheme()
  const locale = useLocale()
  const now = useNow()
  const today = new Date(now)
  const first = new Date(today.getFullYear(), today.getMonth(), 1)
  const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  const lead = (first.getDay() + 6) % 7
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(first)
  // the date each row starts on (zero or less is last month's tail)
  const weeks = Array.from({ length: Math.ceil((lead + days) / 7) }, (_, i) => i * 7 - lead + 1)
  const byDay = releasesByDay(releases ?? [], today.getFullYear(), today.getMonth())
  // the table's cells, 2 apart (the web's border-spacing-0.5)
  const row: ViewStyle = { flexDirection: 'row', gap: s['0.5'] }
  return (
    <Static {...props} kind="calendar" meta={month}>
      <View style={{ flex: 1, minHeight: 0, gap: s['2'] }}>
        <View
          role="table"
          aria-label={t('calendar.caption', { month })}
          style={{ flex: 1, minHeight: 0, gap: s['0.5'] }}
        >
          <View role="row" style={row}>
            {WEEKDAYS.map((d) => (
              <View
                key={d}
                role="columnheader"
                style={{ flex: 1, flexBasis: 0, paddingVertical: s['1'] }}
              >
                <Text variant="label" color="text-3" align="center">
                  {t(`calendar.${d}`)}
                </Text>
              </View>
            ))}
          </View>
          {weeks.map((start) => (
            <View
              key={start}
              role="row"
              style={[row, { flex: 1, minHeight: admin.widgets.calendarCell }]}
            >
              {WEEKDAYS.map((d, i) => {
                const day = start + i
                const valid = day >= 1 && day <= days
                const titles = valid ? byDay.get(day) : undefined
                const isToday = valid && day === today.getDate()
                return (
                  <View
                    key={d}
                    role="cell"
                    aria-current={isToday ? 'date' : undefined}
                    style={{
                      flex: 1,
                      flexBasis: 0,
                      minHeight: admin.widgets.calendarCell,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: tokens.radius.xs,
                      opacity: valid ? 1 : 0,
                      backgroundColor: isToday ? theme.colors.s3 : 'transparent',
                    }}
                  >
                    <Fig
                      weight={titles ? 600 : 400}
                      color={titles ? 'accent-text' : isToday ? 'text' : 'text-2'}
                      align="center"
                    >
                      {valid ? String(day) : ''}
                      {titles ? <Unseen>{`: ${titles.join(', ')}`}</Unseen> : null}
                    </Fig>
                    {titles ? (
                      <View style={{ position: 'absolute', bottom: s['0.5'] }}>
                        <Dot color="accent" size={admin.widgets.dotSmall} />
                      </View>
                    ) : null}
                  </View>
                )
              })}
            </View>
          ))}
        </View>
        {byDay.size === 0 ? (
          <Text variant="caption" color="text-3" style={{ flexShrink: 0 }}>
            {t('calendar.none')}
          </Text>
        ) : null}
      </View>
    </Static>
  )
}

// ---------------------------------------------------------------- system health

const levels = {
  ok: 'success',
  notice: 'info',
  warning: 'warning',
  error: 'danger',
} as const

function SystemHealth(props: WidgetProps) {
  const t = useT(messages)
  const query = useQuery('widget:system-health', (c) => c.system.healthChecks(), [
    'server.updated',
    'settings.updated',
    DOWNLOAD_TOPICS.queue,
    DOWNLOAD_TOPICS.vpn,
  ])
  const clip = useClip(LIST_ROWS)
  return (
    <Widget
      {...props}
      kind="system-health"
      query={query}
      meta={(xs) => (xs.length ? t('health.meta', { count: xs.length }) : null)}
    >
      {(xs) =>
        xs.length === 0 ? (
          <Empty size="sm" icon="success" level={4} title={t('health.none')} />
        ) : (
          <>
            <View ref={clip.ref} role="list" style={[{ gap: s['2'] + s['0.5'] }, fill]}>
              {xs.map((h) => (
                <View key={h.id} role="listitem" style={{ gap: s['1'] }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'] }}>
                    <Badge tone={levels[h.level]}>{t(`health.${h.level}`)}</Badge>
                    <Text variant="caption" color="text-3">
                      {h.source}
                    </Text>
                  </View>
                  <Text variant="caption" color="text-2">
                    {h.message}
                  </Text>
                </View>
              ))}
            </View>
            <More count={clip.hidden} page={t('page.health')} path="/system/health" />
          </>
        )
      }
    </Widget>
  )
}

// ---------------------------------------------------------------- now playing

function NowPlaying(props: WidgetProps) {
  const t = useT(messages)
  const tn = useT(nowPlaying)
  // the sidebar's count and the page share this answer
  const query = useQuery('sessions', (c) => c.sessions.list(), [SESSIONS_TOPICS.updated], {
    live: true,
  })
  const clip = useClip(LIST_ROWS)
  return (
    <Widget
      {...props}
      kind="now-playing"
      query={query}
      meta={(np) => (np.sessions.length ? mbps(np.totalMbps) : null)}
    >
      {(np) =>
        np.sessions.length === 0 ? (
          <Empty size="sm" icon="play" level={4} title={t('playing.none')} />
        ) : (
          <>
            <View ref={clip.ref} role="list" style={[{ gap: s['3'] }, fill]}>
              {np.sessions.map((x) => (
                <View
                  key={x.id}
                  role="listitem"
                  style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'] }}
                >
                  <View style={{ width: admin.widgets.poster }}>
                    <Poster
                      title={x.item.title}
                      src={x.item.poster ?? undefined}
                      aspect={x.item.song ? 'square' : 'poster'}
                      width={admin.widgets.poster}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: s['1'] }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: s['2'],
                        minWidth: 0,
                      }}
                    >
                      <Ui numberOfLines={1} style={{ flexShrink: 1, minWidth: 0 }}>
                        {x.item.title}
                      </Ui>
                      {behind(x) ? (
                        <Badge tone="danger">{tn('state.behind')}</Badge>
                      ) : (
                        <Badge tone={methodTone[x.method]} dot={false}>
                          {tn(`method.${x.method}`)}
                        </Badge>
                      )}
                    </View>
                    {/* a song names its artist and album (HT-68), as a film's card names nothing more */}
                    {x.item.song ? (
                      <Text variant="caption" color="text-2" numberOfLines={1}>
                        {`${x.item.song.artist.name} · ${x.item.song.album.title}`}
                      </Text>
                    ) : null}
                    <Text variant="caption" color="text-3" numberOfLines={1}>
                      {`${watcher(x.user)} · ${x.deviceName}${x.state === 'paused' && !x.stopped ? t('playing.paused') : ''}`}
                    </Text>
                    <ProgressBar
                      look="panel"
                      value={x.runtime ? (x.position / x.runtime) * 100 : 0}
                      tone={behind(x) ? 'danger' : 'accent'}
                      label={t('playing.so-far', { title: x.item.title })}
                    />
                  </View>
                </View>
              ))}
            </View>
            <More count={clip.hidden} page={t('page.now-playing')} path="/now-playing" />
          </>
        )
      }
    </Widget>
  )
}

// ---------------------------------------------------------------- registry

export const widgetRenderers: Record<WidgetKind, (props: WidgetProps) => ReactNode> = {
  network: NetworkWidget,
  storage: Storage,
  indexers: Indexers,
  subtitles: Subtitles,
  upcoming: Upcoming,
  announcement: Announcement,
  activity: Queue,
  'recently-added': RecentlyAdded,
  calendar: Calendar,
  'system-health': SystemHealth,
  'now-playing': NowPlaying,
  clock: ClockWidget,
  weather: WeatherWidget,
}
