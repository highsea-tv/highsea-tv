'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// HT-165's new dashboard widgets, drafted for the owner's review on `#/admin/widgets-next` and
// nowhere else: Needs you, Downloads this week, Watched lately, Library and Pick for tonight. Each
// lays out by its own size (its span and rows, and its measured width), never the window's: the
// smallest says the one figure or state that matters, larger sizes add a chart, a list or a
// breakdown. Their data is the mock's (widget-review.tsx), but Pick for tonight's, which is the
// library's own; the Data control shows each loading, empty or failed. None is in the registry.

import type {
  Attention,
  AttentionItem,
  DownloadsWeek,
  LibraryFigures,
  Movie,
  MoviePage,
  QualityTier,
  Watching,
} from '@highsea-tv/api-contract'
import { MEDIA_TOPICS } from '@highsea-tv/api-contract'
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
import { type ReactNode, useState } from 'react'
import { View, type ViewStyle } from 'react-native'
import { useNow } from './time.ts'
import { Empty, Fig, fill, LIST_ROWS, Ui, Widget, type WidgetProps } from './widget-parts.tsx'
import { useDraft, useDraftData, useReviewed } from './widget-review.tsx'
import { drafts as messages } from './widgets-drafts-messages.ts'

const s = tokens.space
const d = tokens.density

/** A draft's sizes: columns and rows it may take, as the registry writes them. */
export type DraftSize = { width: [number, number]; height: [number, number] }
export type DraftProps = Omit<WidgetProps, 'settings'>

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
export function useRoom(frame: DraftProps['frame']) {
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

/** The body every draft fills: its measure, and a column that grows to the frame's height. */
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

export const ATTENTION_SIZE: DraftSize = { width: [1, 4], height: [2, 5] }
const NO_ATTENTION: Attention = { items: [] }
const levelIcon = { danger: 'error', warning: 'warning' } as const

export function NeedsYou(props: DraftProps) {
  const t = useT(messages)
  const data = useDraftData()
  const now = useNow(60_000)
  const query = useDraft(() => data.attention(now), [data, Math.floor(now / 60_000)], NO_ATTENTION)
  const room = useRoom(props.frame)
  return (
    <Widget
      {...props}
      title={t('attention.title')}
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
                        {x.subject ? `${x.subject}: ${x.detail}` : x.detail}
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

export const WEEK_SIZE: DraftSize = { width: [1, 4], height: [2, 4] }
const NO_WEEK: DownloadsWeek = { days: [], largest: null, queued: 0 }
const KIND_SERIES = ['films', 'episodes', 'albums'] as const
/** The data-visualisation order (color.md): the first three. */
export const SERIES_COLOR: ColorRole[] = ['accent', 'accent-2', 'info']

export function DownloadsThisWeek(props: DraftProps) {
  const t = useT(messages)
  const data = useDraftData()
  const now = useNow(60_000)
  const day = Math.floor(now / 86_400_000)
  const query = useDraft(() => data.downloadsWeek(now), [data, day], NO_WEEK)
  const room = useRoom(props.frame)
  const dayName = useDayName()
  const count = useCount()
  return (
    <Widget {...props} title={t('week.title')} query={query} meta={() => t('week.meta')}>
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
        const stacked = room.rows >= 3 || room.width >= BESIDE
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
                    {`${t('week.failed')} ${failed}`}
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

export const WATCHING_SIZE: DraftSize = { width: [1, 4], height: [2, 5] }
const NO_WATCHING: Watching = {
  days: [],
  people: [],
  top: [],
  methods: { direct: 0, stream: 0, transcode: 0 },
  reasons: [],
}
const METHODS = ['direct', 'stream', 'transcode'] as const

export function WatchedLately(props: DraftProps) {
  const t = useT(messages)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(60_000)
  const query = useDraft(() => data.watching(now), [data, Math.floor(now / 600_000)], NO_WATCHING)
  const room = useRoom(props.frame)
  const dayName = useDayName()
  return (
    <Widget {...props} title={t('watching.title')} query={query} meta={() => t('watching.meta')}>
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
            caption={t('watching.caption', { plays, people: w.people.length })}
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
        const people = wide || room.rows >= 3
        return (
          <Room
            onLayout={room.onLayout}
            style={beside ? { flexDirection: 'row', gap: s['4'] } : undefined}
          >
            <View style={{ gap: s['2'], width: beside ? first : undefined, flexShrink: 0 }}>
              {headline}
              {heat(first)}
            </View>
            {people ? <People people={w.people} now={now} locale={locale} /> : null}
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
  people: Watching['people']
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
      {wide && w.reasons.length ? (
        <Text numeric variant="caption" color="text-3" numberOfLines={2}>
          {t('watching.reasons', {
            reasons: w.reasons
              .map((r) => `${t(`watching.reason.${r.reason}`)} (${r.plays})`)
              .join(', '),
          })}
        </Text>
      ) : null}
    </View>
  )
}

// ---------------------------------------------------------------- library

export const LIBRARY_SIZE: DraftSize = { width: [1, 4], height: [2, 5] }
const NO_LIBRARY: LibraryFigures = { kinds: [], quality: [], decades: [], genres: [], months: [] }
const TIER_COLOR: Record<QualityTier, ColorRole> = {
  '2160p': 'accent',
  '1080p': 'accent-2',
  '720p': 'info',
  sd: 'warning',
}
const BREAKDOWNS = ['quality', 'decade', 'genre'] as const
type Breakdown = (typeof BREAKDOWNS)[number]

export function LibraryWidget(props: DraftProps) {
  const t = useT(messages)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(60_000)
  const query = useDraft(() => data.library(now), [data, Math.floor(now / 86_400_000)], NO_LIBRARY)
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
      title={t('library.title')}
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

export const PICK_SIZE: DraftSize = { width: [1, 2], height: [2, 4] }
const NO_FILMS: MoviePage = { items: [], next: null, total: 0 } as unknown as MoviePage
/** The pick stays for the day: one film a day from the library, by the day's number. */
const pickOf = (films: Movie[], day: number, turn: number) =>
  films.length ? films[(day * 7 + turn) % films.length] : undefined

export function PickForTonight(props: DraftProps) {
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
    <Widget {...props} title={t('pick.title')} query={query}>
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
