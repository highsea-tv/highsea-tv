'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard's five HT-173 widgets, as HT-165's round drew them and the owner chose all five
// (2026-12-02): Needs you, Downloads this week, Watched lately, Library and Pick for tonight. Each
// lays out by its own size (its span and rows, and its measured width), never the window's: the
// smallest says the one figure or state that matters, larger sizes add a chart, a list or a
// breakdown. Each reads its own route (`widgets.*`; Pick for tonight the movies list), and the
// review page's Data control (widget-review.tsx) can show each loading, empty or failed.

import {
  type Attention,
  type AttentionItem,
  DOWNLOAD_TOPICS,
  type DownloadsWeek,
  DRAFT_TOPICS,
  INDEXER_TOPICS,
  type LibraryFigures,
  MEDIA_TOPICS,
  type Movie,
  type MoviePage,
  type QualityTier,
  SESSIONS_TOPICS,
  SUBTITLE_TOPICS,
  type Watching,
} from '@highsea-tv/api-contract'
import { bytes, duration } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useQuery } from '@highsea-tv/sdk/react'
import { admin, type ColorRole, chart, widget } from '@highsea-tv/tokens'
import {
  Bars,
  Button,
  type ChartSeries,
  HeatStrip,
  Icon,
  Legend,
  Poster,
  Press,
  Ring,
  SegmentedControl,
  SplitBar,
  Stat,
  Text,
  TitleLink,
  tokens,
  useClip,
  useSize,
} from '@highsea-tv/ui/native'
import { type ReactNode, useMemo, useState } from 'react'
import { View, type ViewStyle } from 'react-native'
import { useNow } from './time.ts'
import { Empty, Fig, fill, LIST_ROWS, Ui, Widget, type WidgetProps } from './widget-parts.tsx'
import { useReviewed } from './widget-review.tsx'
import { newWidgets as messages } from './widgets-new-messages.ts'

const s = tokens.space
const d = tokens.density

/** What each of these widgets takes: the registry's props, its settings unread. */
export type NewWidgetProps = Omit<WidgetProps, 'settings'> & { settings?: Record<string, unknown> }

// ---------------------------------------------------------------- room

/** About a column's width at 1440 with the sidebar, for a layout before the body is measured. */
const COLUMN_GUESS = 280
/** Room for something beside the main figure. */
const BESIDE = 440
/** Room for three columns of detail. */
const WIDE = 600

/** The body's height a widget of `rows` has: the rows and gaps, less the frame's padding and header. */
export const bodyHeight = (rows: number) =>
  rows * d.widgetRow +
  (rows - 1) * d.widgetGap -
  2 * d.widgetPadding -
  tokens.space['2'] -
  tokens.space['0.5'] -
  widget.head

/**
 * The room a draft's body has: measured where it can be, else guessed from its span and rows, so a
 * first draw (and a test, with no layout) already picks the layout its size calls for.
 */
export function useRoom(frame: NewWidgetProps['frame']) {
  const { onLayout, width, height } = useSize(0)
  const span = frame.span ?? 1
  const rows = frame.rows ?? 2
  return {
    onLayout,
    span,
    rows,
    width: width || span * COLUMN_GUESS,
    height: height || bodyHeight(rows),
  }
}

/** The body every widget here fills: its measure, and a column that grows to the frame's height. */
function Room({
  onLayout,
  style,
  children,
}: {
  onLayout: ReturnType<typeof useRoom>['onLayout']
  style?: ViewStyle
  children: ReactNode
}) {
  return (
    <View onLayout={onLayout} style={[{ flex: 1, minHeight: 0, gap: s['2'] }, style]}>
      {children}
    </View>
  )
}

/** A day's name, short or a letter, on the UTC calendar the days are counted in. */
export function useDayName() {
  const locale = useLocale()
  return (day: string, narrow = false) =>
    new Intl.DateTimeFormat(locale, {
      weekday: narrow ? 'narrow' : 'short',
      timeZone: 'UTC',
    }).format(Date.parse(`${day}T12:00:00Z`))
}

export function useCount() {
  const locale = useLocale()
  const f = new Intl.NumberFormat(locale)
  return (n: number) => f.format(n)
}

/** A sentence with a mark before it: an icon that says the same as the words. */
export function Lead({
  icon,
  color = 'text-2',
  children,
}: {
  icon?: Parameters<typeof Icon>[0]['name']
  color?: ColorRole
  children: string
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['1.5'], minWidth: 0 }}>
      {icon ? <Icon name={icon} size={tokens.icon.size['2xs']} color={color} /> : null}
      <Text
        numeric
        variant="caption"
        color={color}
        numberOfLines={1}
        style={{ flexShrink: 1, minWidth: 0 }}
      >
        {children}
      </Text>
    </View>
  )
}

// ---------------------------------------------------------------- needs you

const NO_ATTENTION: Attention = { items: [] }
const levelIcon = { danger: 'error', warning: 'warning' } as const

/** What Needs you gathers from: the queue, indexers, the library, subtitles and Health. */
const ATTENTION_TOPICS = [
  DOWNLOAD_TOPICS.queue,
  INDEXER_TOPICS.health,
  MEDIA_TOPICS.movies,
  DRAFT_TOPICS.shows,
  SUBTITLE_TOPICS.subtitles,
  'server.updated',
  'settings.updated',
]

export function NeedsYou({ settings: _, ...props }: NewWidgetProps) {
  const t = useT(messages)
  const now = useNow(60_000)
  const live = useQuery('widget:attention', (c) => c.widgets.attention(), ATTENTION_TOPICS, {
    interval: 60_000,
  })
  const query = useReviewed(live, NO_ATTENTION)
  const room = useRoom(props.frame)
  return (
    <Widget
      {...props}
      kind="attention"
      query={query}
      meta={(a) => (a.items.length ? t('attention.meta', { count: a.items.length }) : null)}
    >
      {(a) => {
        if (a.items.length === 0)
          return (
            <Empty size="sm" icon="success" level={4} title={t('attention.none')}>
              {t('attention.noneBody')}
            </Empty>
          )
        // broken first, then the oldest
        const items = [...a.items].sort(
          (x, y) =>
            (x.level === 'danger' ? 0 : 1) - (y.level === 'danger' ? 0 : 1) ||
            Date.parse(x.since) - Date.parse(y.since),
        )
        const broken = items.filter((x) => x.level === 'danger').length
        // one column, two rows: the count and the worst of it
        const headline = room.span === 1 && room.rows <= 2
        return (
          <Room onLayout={room.onLayout}>
            {headline ? (
              <Stat
                value={String(items.length)}
                unit={t('attention.headline', { count: items.length })}
                caption={t('attention.split', { broken, look: items.length - broken })}
              />
            ) : null}
            <AttentionList
              items={headline ? items.slice(0, 1) : items}
              now={now}
              detail={!headline && room.width >= 300}
              action={room.width >= WIDE}
            />
          </Room>
        )
      }}
    </Widget>
  )
}

function AttentionList({
  items,
  now,
  detail,
  action,
}: {
  items: AttentionItem[]
  now: number
  detail: boolean
  action: boolean
}) {
  const t = useT(messages)
  const locale = useLocale()
  // missing subtitles name their language by its code (ISO 639-1); said in the reader's language
  const languages = useMemo(() => new Intl.DisplayNames([locale], { type: 'language' }), [locale])
  const subjectOf = (x: { kind: string; subject: string | null }) =>
    x.subject && x.kind === 'subtitles-missing' ? (languages.of(x.subject) ?? x.subject) : x.subject
  const clip = useClip(LIST_ROWS)
  return (
    <View ref={clip.ref} role="list" style={[{ gap: detail ? s['2'] : s['1.5'] }, fill]}>
      {items.map((x) => {
        const words = t(`attention.${x.kind}`, { count: x.count })
        const since = t('attention.since', {
          time: duration((now - Date.parse(x.since)) / 1000, locale),
        })
        return (
          <View key={x.id} role="listitem">
            <Press
              role="link"
              {...({ href: x.path } as object)}
              style={{ borderRadius: tokens.radius.sm }}
            >
              {({ hovered }) => (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: detail ? 'flex-start' : 'center',
                    gap: s['2'],
                    minWidth: 0,
                  }}
                >
                  <View style={{ paddingTop: detail ? s['0.5'] : 0 }}>
                    <Icon
                      name={levelIcon[x.level]}
                      size={tokens.icon.size.xs}
                      color={x.level}
                      label={t(`attention.${x.level}`)}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: s['0.5'] }}>
                    <Ui
                      numeric
                      weight={x.level === 'danger' ? 600 : 400}
                      numberOfLines={1}
                      style={hovered ? { textDecorationLine: 'underline' } : undefined}
                    >
                      {words}
                    </Ui>
                    {detail ? (
                      <Text variant="caption" color="text-2" numberOfLines={1}>
                        {x.subject ? `${subjectOf(x)}: ${x.detail}` : x.detail}
                      </Text>
                    ) : null}
                  </View>
                  <Fig style={{ flexShrink: 0 }}>{since}</Fig>
                  {action ? (
                    <Icon name="chevron-right" size={tokens.icon.size.xs} color="text-3" />
                  ) : null}
                </View>
              )}
            </Press>
          </View>
        )
      })}
    </View>
  )
}

// ---------------------------------------------------------------- downloads this week

const NO_WEEK: DownloadsWeek = { days: [], largest: null, queued: 0 }
const KIND_SERIES = ['films', 'episodes', 'albums'] as const
/** The data-visualisation order (color.md): the first three. */
export const SERIES_COLOR: ColorRole[] = ['accent', 'accent-2', 'info']

export function DownloadsThisWeek({ settings: _, ...props }: NewWidgetProps) {
  const t = useT(messages)
  const live = useQuery(
    'widget:downloads',
    (c) => c.widgets.downloads({ query: { days: 7 } }),
    [DOWNLOAD_TOPICS.queue, DOWNLOAD_TOPICS.history, DRAFT_TOPICS.music],
    // the day turns over on its own: once every few minutes is plenty
    { interval: 300_000 },
  )
  const query = useReviewed(live, NO_WEEK)
  const room = useRoom(props.frame)
  const dayName = useDayName()
  const count = useCount()
  return (
    <Widget {...props} kind="downloads" query={query} meta={() => t('week.meta')}>
      {(w) => {
        const totals = w.days.map((x) => x.films + x.episodes + x.albums)
        const total = totals.reduce((a, v) => a + v, 0)
        if (total === 0)
          return (
            <Empty size="sm" icon="downloads" level={4} title={t('week.none')}>
              {t('week.noneBody')}
            </Empty>
          )
        const size = w.days.reduce((a, x) => a + x.bytes, 0)
        const failed = w.days.reduce((a, x) => a + x.failed, 0)
        const series: ChartSeries[] = KIND_SERIES.map((k, i) => ({
          key: k,
          label: t(`week.${k}`),
          color: SERIES_COLOR[i] ?? 'accent',
        }))
        const by = (k: (typeof KIND_SERIES)[number]) => w.days.reduce((a, x) => a + x[k], 0)
        const busiest = totals.indexOf(Math.max(...totals))
        const busyDay = w.days[busiest]
        // one bar a day; a letter for the day where a bar is narrower than a short name
        const narrow = room.width / 7 < 30
        const label = t('week.chart', {
          days: w.days
            .map((x, i) => t('week.day', { day: dayName(x.day), count: totals[i] ?? 0 }))
            .join(', '),
        })
        // stacked only where the legend under it says what the colours are
        const stacked = room.rows >= 3
        const beside = room.width >= WIDE && room.rows >= 3
        const bars = (
          <Bars
            data={w.days.map((x) =>
              stacked ? [x.films, x.episodes, x.albums] : [x.films + x.episodes + x.albums],
            )}
            series={stacked ? series : [{ key: 'all', label: t('week.imported'), color: 'accent' }]}
            label={label}
            labels={
              room.rows >= 3 || room.width >= BESIDE
                ? w.days.map((x) => dayName(x.day, narrow))
                : undefined
            }
            highlight={w.days.length - 1}
          />
        )
        const legend = (
          <Legend
            layout={beside ? 'list' : 'row'}
            items={series.map((x) => ({
              ...x,
              value: count(by(x.key as (typeof KIND_SERIES)[number])),
            }))}
          />
        )
        const headline = (
          <Stat
            value={count(total)}
            unit={t('week.imported')}
            caption={t('week.caption', { size: bytes(size), failed })}
          />
        )
        if (beside)
          return (
            <Room onLayout={room.onLayout} style={{ flexDirection: 'row', gap: s['4'] }}>
              <View style={{ flex: 1, minWidth: 0, gap: s['2'] }}>
                {headline}
                {bars}
              </View>
              <View style={{ width: admin.widgets.metaMax + s['12'], gap: s['2'] }}>
                {legend}
                {failed ? (
                  <Lead icon="warning" color="warning">
                    {t('week.failed', { count: failed })}
                  </Lead>
                ) : null}
                {busyDay ? (
                  <Lead icon="calendar">
                    {t('week.busiest', { day: dayName(busyDay.day), count: totals[busiest] ?? 0 })}
                  </Lead>
                ) : null}
                {w.largest ? (
                  <Lead icon="download">
                    {t('week.largest', { title: w.largest.title, size: bytes(w.largest.bytes) })}
                  </Lead>
                ) : null}
                <Lead icon="queue">{t('week.queued', { count: w.queued })}</Lead>
              </View>
            </Room>
          )
        return (
          <Room onLayout={room.onLayout}>
            {room.width >= BESIDE && room.rows <= 2 ? (
              <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: s['4'] }}>
                {headline}
                <View style={{ flex: 1, minWidth: 0 }}>{bars}</View>
              </View>
            ) : (
              <>
                {headline}
                <View style={{ flex: 1, minHeight: admin.widgets.graphMin }}>{bars}</View>
                {stacked && room.rows >= 3 ? legend : null}
              </>
            )}
          </Room>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- watched lately

const NO_WATCHING: Watching = {
  days: [],
  viewers: 0,
  people: [],
  methods: { direct: 0, stream: 0, transcode: 0 },
}
const METHODS = ['direct', 'stream', 'transcode'] as const

export function WatchedLately({ settings: _, ...props }: NewWidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const now = useNow(60_000)
  const live = useQuery('widget:watching', (c) => c.widgets.watching(), [SESSIONS_TOPICS.updated], {
    interval: 600_000,
  })
  const query = useReviewed(live, NO_WATCHING)
  const room = useRoom(props.frame)
  const dayName = useDayName()
  return (
    <Widget {...props} kind="watching" query={query} meta={() => t('watching.meta')}>
      {(w) => {
        const week = w.days.slice(-7)
        const plays = week.reduce((a, x) => a + x.plays, 0)
        if (w.days.every((x) => x.plays === 0))
          return (
            <Empty size="sm" icon="play" level={4} title={t('watching.none')}>
              {t('watching.noneBody')}
            </Empty>
          )
        const minutes = week.reduce((a, x) => a + x.minutes, 0)
        const hours = Math.round(minutes / 60)
        const short = room.rows <= 2
        // two weeks in a short widget, four where there's room
        const shown = short && room.width < BESIDE ? w.days.slice(-14) : w.days
        const peak = shown.reduce<(typeof shown)[number] | undefined>(
          (b, x) => (b && b.plays >= x.plays ? b : x),
          undefined,
        )
        const heat = (width: number) => (
          <HeatStrip
            values={shown.map((x) => x.plays)}
            columns={7}
            mark={shown.length - 1}
            width={width}
            label={t('watching.heat', {
              days: shown.length,
              busiest: peak?.plays ?? 0,
              day: peak ? dayName(peak.day) : '',
            })}
          />
        )
        const headline = (
          <Stat
            value={String(hours)}
            unit={t('watching.hours', { count: hours })}
            caption={t('watching.caption', { plays, people: w.viewers })}
          />
        )
        // one column; two beside each other (who watched, or how it played in a short one); three
        const wide = room.width >= WIDE
        const beside = room.width >= BESIDE
        const first = wide
          ? (room.width - 2 * s['4']) / 3
          : beside
            ? (room.width - s['4']) / 2
            : room.width
        // who watched is the owner's alone: for an admin the server sends no names
        const people = w.people !== null && (wide || room.rows >= 3)
        return (
          <Room
            onLayout={room.onLayout}
            style={beside ? { flexDirection: 'row', gap: s['4'] } : undefined}
          >
            <View style={{ gap: s['2'], width: beside ? first : undefined, flexShrink: 0 }}>
              {headline}
              {heat(first)}
              {/* where the names would be, an admin is told why they aren't */}
              {w.people === null && (wide || room.rows >= 3) ? (
                <Text variant="caption" color="text-3">
                  {t('watching.ownerOnly')}
                </Text>
              ) : null}
            </View>
            {people && w.people ? <People people={w.people} now={now} locale={locale} /> : null}
            {wide || (beside && !people) ? <HowItPlayed watching={w} wide={wide} /> : null}
          </Room>
        )
      }}
    </Widget>
  )
}

function People({
  people,
  now,
  locale,
}: {
  people: NonNullable<Watching['people']>
  now: number
  locale: string
}) {
  const t = useT(messages)
  const clip = useClip(LIST_ROWS)
  const most = Math.max(1, ...people.map((p) => p.minutes))
  return (
    <View style={[{ gap: s['1.5'], minWidth: 0 }, fill]}>
      <Text variant="label" color="text-3">
        {t('watching.people')}
      </Text>
      <View ref={clip.ref} role="list" style={[{ gap: s['2'] }, fill]}>
        {people.map((p) => {
          const hours = duration(p.minutes * 60, locale)
          return (
            <View key={p.id} role="listitem" style={{ gap: s['1'] }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: s['2'] }}>
                <Ui weight={600} numberOfLines={1} style={{ flexShrink: 0 }}>
                  {p.name}
                </Ui>
                <Text
                  variant="caption"
                  color="text-3"
                  numberOfLines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {t('watching.last', {
                    title: p.last.title,
                    time: duration((now - Date.parse(p.last.at)) / 1000, locale),
                  })}
                </Text>
                <Fig style={{ flexShrink: 0 }}>{hours}</Fig>
              </View>
              <SplitBar
                height={chart.least * 2}
                total={most}
                parts={[{ key: p.id, value: p.minutes, color: 'accent' }]}
                label={t('watching.share', { name: p.name, hours })}
              />
            </View>
          )
        })}
      </View>
    </View>
  )
}

function HowItPlayed({ watching: w, wide }: { watching: Watching; wide: boolean }) {
  const t = useT(messages)
  const total = Math.max(1, w.methods.direct + w.methods.stream + w.methods.transcode)
  const pct = (n: number) => `${Math.round((n / total) * 100)}%`
  const parts = METHODS.map((m, i) => ({
    key: m,
    value: w.methods[m],
    color: SERIES_COLOR[i] ?? 'accent',
  }))
  return (
    <View style={{ gap: s['2'], flexShrink: 0, minWidth: 0, flex: wide ? 1 : undefined }}>
      {wide ? (
        <Text variant="label" color="text-3">
          {t('watching.how')}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'] }}>
        <Ring
          size={wide ? chart.ring.md : chart.ring.sm}
          parts={parts}
          label={t('watching.ring', {
            direct: pct(w.methods.direct),
            stream: pct(w.methods.stream),
            transcode: pct(w.methods.transcode),
          })}
        >
          <Text size={tokens.adminText.figure.size} leading={1} mono weight={600}>
            {pct(w.methods.direct)}
          </Text>
        </Ring>
        {wide ? (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Legend
              layout="list"
              items={parts.map((p) => ({
                key: p.key,
                label: t(`watching.${p.key}`),
                value: pct(p.value),
                color: p.color,
              }))}
            />
          </View>
        ) : null}
      </View>
    </View>
  )
}

// ---------------------------------------------------------------- library

const NO_LIBRARY: LibraryFigures = { kinds: [], quality: [], decades: [], genres: [], months: [] }
const TIER_COLOR: Record<QualityTier, ColorRole> = {
  '2160p': 'accent',
  '1080p': 'accent-2',
  '720p': 'info',
  sd: 'warning',
}
const BREAKDOWNS = ['quality', 'decade', 'genre'] as const
type Breakdown = (typeof BREAKDOWNS)[number]

export function LibraryWidget({ settings: _, ...props }: NewWidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const live = useQuery(
    'widget:library',
    (c) => c.widgets.library(),
    [MEDIA_TOPICS.movies, DRAFT_TOPICS.shows, DRAFT_TOPICS.music],
    { interval: 3_600_000 },
  )
  const query = useReviewed(live, NO_LIBRARY)
  const room = useRoom(props.frame)
  const count = useCount()
  const [by, setBy] = useState<Breakdown>('quality')
  const monthName = (m: string, narrow: boolean) =>
    new Intl.DateTimeFormat(locale, {
      month: narrow ? 'narrow' : 'short',
      timeZone: 'UTC',
    }).format(Date.parse(`${m}-15T12:00:00Z`))
  return (
    <Widget
      {...props}
      kind="library"
      query={query}
      meta={(l) => (l.kinds.length ? bytes(l.kinds.reduce((a, k) => a + k.bytes, 0)) : null)}
    >
      {(l) => {
        const titles = l.kinds.reduce((a, k) => a + k.titles, 0)
        if (titles === 0)
          return (
            <Empty size="sm" icon="library" level={4} title={t('library.none')}>
              {t('library.noneBody')}
            </Empty>
          )
        const added = l.months.at(-1)?.added ?? 0
        const peak = l.months.reduce(
          (b, m) => (m.added > b.added ? m : b),
          l.months[0] ?? { month: '', added: 0 },
        )
        const headline = (
          <Stat
            value={count(titles)}
            unit={t('library.titles')}
            caption={t('library.added', { count: added })}
          />
        )
        const narrow = room.width / 12 < 28
        const growth = (labels: boolean) => (
          <Bars
            data={l.months.map((m) => [m.added])}
            series={[{ key: 'added', label: t('library.titles'), color: 'accent' }]}
            label={t('library.growth', {
              months: l.months.map((m) => `${monthName(m.month, false)} ${m.added}`).join(', '),
            })}
            labels={labels ? l.months.map((m) => monthName(m.month, narrow)) : undefined}
            highlight={l.months.length - 1}
          />
        )
        const kinds = (
          <Text numeric variant="caption" color="text-2" numberOfLines={2}>
            {l.kinds.map((k) => t(`library.${k.kind}`, { count: k.titles })).join(' · ')}
          </Text>
        )
        const wide = room.width >= WIDE && room.rows >= 3
        if (room.rows <= 2 && !wide)
          return (
            <Room
              onLayout={room.onLayout}
              style={room.width >= BESIDE ? { flexDirection: 'row', gap: s['4'] } : undefined}
            >
              {headline}
              <View style={{ flex: 1, minHeight: admin.widgets.graphMin, minWidth: 0 }}>
                {growth(room.width >= BESIDE)}
              </View>
            </Room>
          )
        const breakdown = (
          <Breakdowns library={l} by={wide ? by : 'quality'} count={count} room={room.width} />
        )
        if (!wide)
          return (
            <Room onLayout={room.onLayout}>
              {headline}
              {kinds}
              {breakdown}
              {room.rows >= 4 ? (
                <View style={{ flex: 1, minHeight: admin.widgets.graphMin }}>{growth(true)}</View>
              ) : null}
            </Room>
          )
        return (
          <Room onLayout={room.onLayout} style={{ flexDirection: 'row', gap: s['5'] }}>
            <View style={{ flex: 1, minWidth: 0, gap: s['2'] }}>
              {headline}
              {kinds}
              <View style={{ flex: 1, minHeight: admin.widgets.graphMin }}>{growth(true)}</View>
              {peak.added ? (
                <Lead icon="calendar">
                  {t('library.peak', {
                    month: monthName(peak.month, false),
                    count: count(peak.added),
                  })}
                </Lead>
              ) : null}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: s['2'] }}>
              <SegmentedControl
                aria-label={t('library.by')}
                size="sm"
                value={by}
                onValueChange={(v) => setBy(v as Breakdown)}
                options={BREAKDOWNS.map((v) => ({ value: v, label: t(`library.${v}`) }))}
              />
              {breakdown}
            </View>
          </Room>
        )
      }}
    </Widget>
  )
}

function Breakdowns({
  library: l,
  by,
  count,
  room,
}: {
  library: LibraryFigures
  by: Breakdown
  count: (n: number) => string
  room: number
}) {
  const t = useT(messages)
  if (by === 'quality') {
    const all = Math.max(
      1,
      l.quality.reduce((a, q) => a + q.count, 0),
    )
    const lead = l.quality.reduce(
      (b, q) => (q.count > b.count ? q : b),
      l.quality[0] ?? { tier: '1080p' as QualityTier, count: 0 },
    )
    const share = (n: number) => `${Math.round((n / all) * 100)}%`
    return (
      <View style={{ gap: s['2'] }}>
        <Lead>
          {t('library.qualityLead', {
            share: share(lead.count),
            tier: t(`library.tier.${lead.tier}`),
          })}
        </Lead>
        <SplitBar
          parts={l.quality.map((q) => ({ key: q.tier, value: q.count, color: TIER_COLOR[q.tier] }))}
          label={t('library.qualityChart', {
            parts: l.quality
              .map((q) => `${t(`library.tier.${q.tier}`)} ${count(q.count)} (${share(q.count)})`)
              .join(', '),
          })}
        />
        <Legend
          layout={room >= BESIDE ? 'list' : 'row'}
          items={l.quality.map((q) => ({
            key: q.tier,
            label: t(`library.tier.${q.tier}`),
            value: room >= BESIDE ? `${count(q.count)} · ${share(q.count)}` : share(q.count),
            color: TIER_COLOR[q.tier],
          }))}
        />
      </View>
    )
  }
  if (by === 'decade') {
    const peak = l.decades.reduce(
      (b, x) => (x.count > b.count ? x : b),
      l.decades[0] ?? { decade: 0, count: 0 },
    )
    const decade = (n: number) => t('library.decadeLabel', { decade: String(n).slice(2) })
    return (
      <View style={{ flex: 1, minHeight: 0, gap: s['2'] }}>
        <Lead>
          {t('library.decadeLead', { decade: t('library.decadeLabel', { decade: peak.decade }) })}
        </Lead>
        <Bars
          data={l.decades.map((x) => [x.count])}
          series={[{ key: 'count', label: t('library.decade'), color: 'accent' }]}
          labels={l.decades.map((x) => decade(x.decade))}
          highlight={l.decades.indexOf(peak)}
          label={t('library.decadeChart', {
            decades: l.decades
              .map((x) => `${t('library.decadeLabel', { decade: x.decade })} ${count(x.count)}`)
              .join(', '),
          })}
        />
      </View>
    )
  }
  const most = Math.max(1, ...l.genres.map((g) => g.count))
  const top = l.genres[0]
  return (
    <View style={[{ gap: s['2'] }, fill]}>
      {top ? (
        <Lead>{t('library.genreLead', { genre: top.name, count: count(top.count) })}</Lead>
      ) : null}
      <View role="list" style={{ gap: s['1.5'] }}>
        {l.genres.map((g) => (
          <View
            key={g.name}
            role="listitem"
            style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'] }}
          >
            <Text
              variant="caption"
              color="text-2"
              numberOfLines={1}
              style={{ width: admin.widgets.metaMax / 1.5 }}
            >
              {g.name}
            </Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <SplitBar
                height={chart.least * 3}
                total={most}
                parts={[{ key: g.name, value: g.count, color: 'accent' }]}
                label={`${g.name} ${count(g.count)}`}
              />
            </View>
            <Fig style={{ width: admin.widgets.figureColumn / 1.5 }} align="right">
              {count(g.count)}
            </Fig>
          </View>
        ))}
      </View>
    </View>
  )
}

// ---------------------------------------------------------------- pick for tonight

const NO_FILMS: MoviePage = { items: [], next: null, total: 0 } as unknown as MoviePage

/**
 * The pick stays for the day: one film a day from the library, by the day's number mixed (a hash
 * of Chris Wellons's "prospecting" family), so a library of 7 or 14 films still changes each day:
 * stepping by the day alone, times 7, gave the same film every day when the count was a multiple
 * of 7 (the review of HT-165's round).
 */
export const pickOf = (films: Movie[], day: number, turn: number) => {
  if (!films.length) return undefined
  let h = day >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  h = (h ^ (h >>> 16)) >>> 0
  return films[(h + turn) % films.length]
}

export function PickForTonight({ settings: _, ...props }: NewWidgetProps) {
  const t = useT(messages)
  const locale = useLocale()
  const now = useNow(60_000)
  const [turn, setTurn] = useState(0)
  const live = useQuery(
    'widget:pick',
    (c) => c.movies.list({ query: { status: 'available', limit: 200 } }),
    [MEDIA_TOPICS.movies],
  )
  const query = useReviewed(live, NO_FILMS)
  const room = useRoom(props.frame)
  return (
    <Widget {...props} kind="pick" query={query}>
      {(page) => {
        const m = pickOf(page.items, Math.floor(now / 86_400_000), turn)
        if (!m)
          return (
            <Empty size="sm" icon="movie" level={4} title={t('pick.none')}>
              {t('pick.noneBody')}
            </Empty>
          )
        const big = room.rows >= 3
        // as tall as the body where it can be, never more than two fifths of the width
        const poster = big
          ? Math.max(
              admin.widgets.pickPoster.lg,
              Math.min(Math.floor(room.height / 1.5), Math.floor(room.width * 0.4)),
            )
          : admin.widgets.pickPoster.sm
        const facts = [
          m.year ? String(m.year) : null,
          m.runtimeMinutes
            ? m.runtimeMinutes >= 60
              ? t('pick.hours', {
                  hours: Math.floor(m.runtimeMinutes / 60),
                  minutes: m.runtimeMinutes % 60,
                })
              : t('pick.minutes', { minutes: m.runtimeMinutes })
            : null,
          ...m.genres.slice(0, big ? 2 : 1),
        ]
          .filter(Boolean)
          .join(' · ')
        const since = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
          Date.parse(m.addedAt),
        )
        // the synopsis takes what the height leaves under the poster's side
        const lines = room.rows >= 4 ? 6 : room.rows === 3 ? (room.span > 1 ? 3 : 2) : 0
        return (
          <Room onLayout={room.onLayout} style={{ flexDirection: 'row', gap: s['3'] }}>
            <View style={{ width: poster }}>
              <Poster
                title={m.title}
                src={m.art.poster ?? undefined}
                href={`/movies/${m.id}`}
                width={poster}
              />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: s['1'] }}>
              <View style={{ flexDirection: 'row' }}>
                <TitleLink href={`/movies/${m.id}`}>{m.title}</TitleLink>
              </View>
              <Text numeric variant="caption" color="text-2" numberOfLines={1}>
                {facts}
              </Text>
              {big ? (
                <Text numeric variant="caption" color="text-3" numberOfLines={1}>
                  {`${t('pick.added', { date: since })}${m.rating ? ` · ${t('pick.rating', { rating: m.rating.toFixed(1) })}` : ''}`}
                </Text>
              ) : null}
              {lines ? (
                <Text
                  variant="caption"
                  color="text-2"
                  numberOfLines={lines}
                  style={{ marginTop: s['1'] }}
                >
                  {m.synopsis}
                </Text>
              ) : null}
              <View
                style={{ flexDirection: 'row', gap: s['2'], marginTop: 'auto', paddingTop: s['1'] }}
              >
                <Button
                  size="sm"
                  icon="shuffle"
                  accessibilityLabel={t('pick.anotherLabel')}
                  onPress={() => setTurn((n) => n + 1)}
                >
                  {room.width >= 220 ? t('pick.another') : undefined}
                </Button>
              </View>
            </View>
          </Room>
        )
      }}
    </Widget>
  )
}
