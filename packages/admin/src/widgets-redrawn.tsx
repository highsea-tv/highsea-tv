'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// HT-165's redraws of four dashboard widgets, beside the current ones on `#/admin/widgets-next`
// only: Storage, System health, Indexers and Subtitles. Each reads what the current widget reads,
// so the two compare on the same figures, and adds what it would need from the server (the mock's,
// widget-review.tsx): a trend, a comparison or a next step where today there's a number or a list.
// Each lays out by its own size, as the new drafts do; the current widgets stay the default.

import {
  DOWNLOAD_TOPICS,
  type HealthCheck,
  INDEXER_TOPICS,
  type Indexer,
  SUBTITLE_TOPICS,
  type SubtitleStats,
  type SystemStatus,
} from '@highsea-tv/api-contract'
import { bytes, bytesParts, duration } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useQuery } from '@highsea-tv/sdk/react'
import { admin, type ColorRole, chart } from '@highsea-tv/tokens'
import {
  Badge,
  Bars,
  type ChartSeries,
  Icon,
  Legend,
  Press,
  Ring,
  Sparkline,
  SplitBar,
  Stat,
  Text,
  TrendChart,
  tokens,
  useClip,
  visuallyHidden,
} from '@highsea-tv/ui/native'
import { View } from 'react-native'
import { widgets as current } from './dashboard-messages.ts'
import { useNow } from './time.ts'
import { Empty, Fig, fill, LIST_ROWS, More, Ui, Widget } from './widget-parts.tsx'
import { useDraftData, useReviewed } from './widget-review.tsx'
import { type DraftProps, Lead, useCount, useDayName, useRoom } from './widgets-drafts.tsx'
import { drafts as messages } from './widgets-drafts-messages.ts'

const s = tokens.space
const DAY = 86_400_000
const BESIDE = 440
const WIDE = 600

/** Read and not seen (the web's `sr-only`), inside a line of text. */
function Unseen({ children }: { children: string }) {
  return <Text style={visuallyHidden}>{children}</Text>
}

/** "about 11 months", "about 3 weeks", "about 4 days": how long, as plainly as it's known. */
function useAbout() {
  const t = useT(messages)
  return (days: number) =>
    days >= 60
      ? t('storage.months', { count: Math.round(days / 30.4) })
      : days >= 14
        ? t('storage.weeks', { count: Math.round(days / 7) })
        : t('storage.days', { count: Math.max(1, Math.round(days)) })
}

// ---------------------------------------------------------------- storage

const PART_COLOR: Record<string, ColorRole> = {
  movies: 'accent',
  shows: 'accent-2',
  music: 'info',
  downloads: 'warning',
  other: 'text-3',
}
const PARTS = ['movies', 'shows', 'music', 'downloads', 'other'] as const
const NO_STATUS = { disks: [] } as unknown as SystemStatus
/** Weeks of room left before the forecast reads as a warning. */
const SOON_DAYS = 60

export function StorageRedrawn(props: DraftProps) {
  const t = useT(messages)
  const tc = useT(current)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(60_000)
  const about = useAbout()
  const live = useQuery('widget:storage', (c) => c.system.status(), [], { interval: 30_000 })
  const query = useReviewed(live, NO_STATUS)
  const room = useRoom(props.frame)
  return (
    <Widget
      {...props}
      kind="storage"
      query={query}
      meta={(st) =>
        st.disks[0] ? (
          <Text
            size={tokens.adminText.figure.size}
            leading={1.4}
            color="text-3"
            numberOfLines={1}
            style={{ maxWidth: admin.widgets.metaMax }}
          >
            {st.disks[0].path}
          </Text>
        ) : null
      }
    >
      {(st) => {
        const disk = st.disks[0]
        if (!disk) return <Empty size="sm" icon="inbox" level={4} title={tc('storage.none')} />
        const used = Math.max(0, disk.total - disk.free)
        const trend = data.storageTrend(now, used).days.map((x) => x.used)
        // the pace is the last 30 days', so last spring's import doesn't count for ever
        const month = trend.slice(-31)
        const perDay = ((month.at(-1) ?? 0) - (month[0] ?? 0)) / Math.max(1, month.length - 1)
        const daysLeft = perDay > 0 ? disk.free / perDay : Number.POSITIVE_INFINITY
        const fullOn = Number.isFinite(daysLeft)
          ? new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
              now + daysLeft * DAY,
            )
          : null
        const soon = daysLeft < SOON_DAYS
        const [free, unit] = bytesParts(disk.free)
        const parts = PARTS.map((k) => ({
          key: k,
          value: disk.usedBy[k] ?? 0,
          color: PART_COLOR[k] ?? 'text-3',
        })).filter((p) => p.value > 0)
        const forecast = fullOn ? (
          <Lead icon={soon ? 'warning' : 'clock'} color={soon ? 'warning' : 'text-2'}>
            {soon
              ? t('storage.fullSoon', { time: about(daysLeft) })
              : t('storage.full', { time: about(daysLeft), date: fullOn })}
          </Lead>
        ) : (
          <Lead icon="check">{t('storage.notFilling')}</Lead>
        )
        const split = (
          <SplitBar
            parts={parts}
            total={disk.total}
            label={t('storage.split', {
              total: bytes(disk.total),
              parts: parts.map((p) => `${t(`storage.${p.key}`)} ${bytes(p.value)}`).join(', '),
              free: bytes(disk.free),
            })}
          />
        )
        const legend = (layout: 'row' | 'list') => (
          <Legend
            layout={layout}
            items={parts.map((p) => ({
              key: p.key,
              label: t(`storage.${p.key}`),
              value: bytes(p.value),
              color: p.color,
            }))}
          />
        )
        // the projection runs on to the day it's full, or as far ahead as the history goes back
        const ahead = Math.min(90, Number.isFinite(daysLeft) ? Math.ceil(daysLeft) : 0)
        const projection = Array.from({ length: Math.ceil(ahead / 3) }, (_, i) =>
          Math.min(disk.total, used + perDay * (i + 1) * 3),
        )
        const history = trend.filter((_, i) => i % 3 === 2 || i === trend.length - 1)
        const chartLabel = fullOn
          ? t('storage.trend', {
              from: bytes(trend[0] ?? 0),
              to: bytes(used),
              date: fullOn,
            })
          : t('storage.trendSteady', { from: bytes(trend[0] ?? 0), to: bytes(used) })
        const trendChart = (
          <View style={{ flex: 1, minHeight: admin.widgets.graphMin, gap: s['0.5'] }}>
            <View style={{ flex: 1, minHeight: 0 }}>
              <TrendChart
                values={history}
                projection={projection}
                limit={disk.total}
                from={Math.min(...history) * 0.8}
                height="100%"
                label={chartLabel}
              />
            </View>
            <View aria-hidden style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Fig>{t('storage.ago')}</Fig>
              <Fig>{t('storage.today')}</Fig>
              {fullOn && ahead >= daysLeft ? (
                <Fig>{t('storage.until', { date: fullOn })}</Fig>
              ) : (
                <Fig>{t('storage.pace', { rate: bytes(Math.max(0, perDay)) })}</Fig>
              )}
            </View>
          </View>
        )
        const headline = (
          <Stat value={free} unit={t('storage.free', { unit, total: bytes(disk.total) })} />
        )
        if (room.rows <= 2)
          return (
            <View onLayout={room.onLayout} style={{ flex: 1, minHeight: 0, gap: s['2'] }}>
              {room.width >= WIDE ? (
                <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: s['4'] }}>
                  <View style={{ flex: 1, minWidth: 0, gap: s['2'] }}>
                    {headline}
                    {split}
                    {forecast}
                  </View>
                  {trendChart}
                </View>
              ) : (
                <>
                  {headline}
                  {split}
                  {forecast}
                </>
              )}
            </View>
          )
        return (
          <View
            onLayout={room.onLayout}
            style={[
              { flex: 1, minHeight: 0, gap: s['2'] },
              room.width >= WIDE ? { flexDirection: 'row', gap: s['5'] } : null,
            ]}
          >
            <View style={{ gap: s['2'], flex: room.width >= WIDE ? 1 : undefined, minWidth: 0 }}>
              {headline}
              {split}
              {legend(room.width >= WIDE ? 'list' : 'row')}
            </View>
            <View style={{ flex: 1, minHeight: 0, minWidth: 0, gap: s['2'] }}>
              {forecast}
              {room.width >= BESIDE || room.rows >= 4 ? trendChart : null}
            </View>
          </View>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- system health

const levelTone = { ok: 'success', notice: 'info', warning: 'warning', error: 'danger' } as const
const levelIcon = { ok: 'success', notice: 'info', warning: 'warning', error: 'error' } as const
const NO_CHECKS: HealthCheck[] = []

export function HealthRedrawn(props: DraftProps) {
  const t = useT(messages)
  const tc = useT(current)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(30_000)
  const live = useQuery('widget:system-health', (c) => c.system.healthChecks(), [
    'server.updated',
    'settings.updated',
    DOWNLOAD_TOPICS.queue,
    DOWNLOAD_TOPICS.vpn,
  ])
  const query = useReviewed(live, NO_CHECKS)
  const room = useRoom(props.frame)
  const clip = useClip(LIST_ROWS)
  const checks = data.healthChecked().checks
  return (
    <Widget
      {...props}
      kind="system-health"
      query={query}
      meta={() => t('health.meta', { count: checks.length })}
    >
      {(xs) => {
        // every check that raised something, a notice included, as the list under it shows them
        const issues = xs.filter((h) => h.level !== 'ok')
        const worst =
          (['error', 'warning', 'notice'] as const).find((l) =>
            issues.some((h) => h.level === l),
          ) ?? 'ok'
        const raised = new Set(xs.map((h) => h.source))
        const passing = checks.filter((c) => !raised.has(c))
        const since = (h: HealthCheck) =>
          t('health.since', { time: duration((now - Date.parse(h.since)) / 1000, locale) })
        const verdict = (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'] }}>
            <Icon name={levelIcon[worst]} size={tokens.icon.size.lg} color={levelTone[worst]} />
            <View style={{ flex: 1, minWidth: 0, gap: s['0.5'] }}>
              <Ui numeric weight={600} numberOfLines={2}>
                {issues.length
                  ? t('health.some', { issues: issues.length, count: checks.length })
                  : t('health.allPass', { count: checks.length })}
              </Ui>
              {xs.length ? (
                <Text numeric variant="caption" color="text-3" numberOfLines={1}>
                  {xs.map((h) => `${h.source} ${since(h)}`).join(' · ')}
                </Text>
              ) : null}
            </View>
          </View>
        )
        if (room.rows <= 2 && room.span === 1)
          return (
            <View
              onLayout={room.onLayout}
              style={{ flex: 1, minHeight: 0, justifyContent: 'center' }}
            >
              {verdict}
            </View>
          )
        const list = (
          <View ref={clip.ref} role="list" style={[{ gap: s['2'] + s['0.5'] }, fill]}>
            {xs.map((h) => (
              <View key={h.id} role="listitem" style={{ gap: s['1'] }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'] }}>
                  <Badge tone={levelTone[h.level]}>{tc(`health.${h.level}`)}</Badge>
                  <Ui numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                    {h.source}
                  </Ui>
                  <Fig style={{ flexShrink: 0 }}>{since(h)}</Fig>
                </View>
                <Text variant="caption" color="text-2" numberOfLines={2}>
                  {h.message}
                </Text>
                <Press
                  role="link"
                  {...({ href: h.action?.path ?? '/system/health' } as object)}
                  style={{ alignSelf: 'flex-start', borderRadius: tokens.radius.sm }}
                >
                  {({ hovered }) => (
                    <Text
                      variant="caption"
                      color={hovered ? 'text' : 'accent-text'}
                      style={{ textDecorationLine: 'underline' }}
                    >
                      {`${t('health.open')} ${h.source}`}
                    </Text>
                  )}
                </Press>
              </View>
            ))}
          </View>
        )
        const passed = (
          <View style={{ gap: s['1.5'], minWidth: 0 }}>
            <Text variant="label" color="text-3">
              {t('health.passing')}
            </Text>
            <View
              role="list"
              style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: s['3'], rowGap: s['1'] }}
            >
              {passing.map((c) => (
                <View
                  key={c}
                  role="listitem"
                  style={{ flexDirection: 'row', alignItems: 'center', gap: s['1'] }}
                >
                  <Icon name="check" size={tokens.icon.size['2xs']} color="success" />
                  <Text variant="caption" color="text-2">
                    {c}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )
        const wide = room.width >= WIDE
        return (
          <View onLayout={room.onLayout} style={{ flex: 1, minHeight: 0, gap: s['3'] }}>
            {verdict}
            {wide ? (
              <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: s['5'] }}>
                <View style={[{ flex: 3, minWidth: 0 }, fill]}>{list}</View>
                <View style={{ flex: 2, minWidth: 0 }}>{passed}</View>
              </View>
            ) : (
              <>
                {xs.length ? list : passed}
                <More count={clip.hidden} page={tc('page.health')} path="/system/health" />
              </>
            )}
          </View>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- indexers

const healthColor: Record<Indexer['health'], ColorRole> = {
  healthy: 'success',
  backoff: 'warning',
  failing: 'danger',
  disabled: 'text-3',
}
const HEALTHS = ['healthy', 'backoff', 'failing', 'disabled'] as const
const NO_INDEXERS: Indexer[] = []

export function IndexersRedrawn(props: DraftProps) {
  const t = useT(messages)
  const tc = useT(current)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(30_000)
  const live = useQuery('widget:indexers', (c) => c.indexers.list(), [
    INDEXER_TOPICS.indexers,
    INDEXER_TOPICS.health,
  ])
  const query = useReviewed(live, NO_INDEXERS)
  const room = useRoom(props.frame)
  const clip = useClip(LIST_ROWS)
  const count = useCount()
  return (
    <Widget {...props} kind="indexers" query={query}>
      {(xs) => {
        if (xs.length === 0)
          return (
            <Empty size="sm" icon="indexer" level={4} title={tc('indexers.none')}>
              {tc('indexers.noneBody')}
            </Empty>
          )
        const trend = data.indexerTrend(
          Math.floor(now / 3_600_000) * 3_600_000,
          xs.map((x) => ({ id: x.id, avgResponseMs: x.stats.avgResponseMs, health: x.health })),
        )
        const byId = new Map(trend.indexers.map((x) => [x.id, x]))
        const tally = Object.fromEntries(
          HEALTHS.map((h) => [h, xs.filter((x) => x.health === h).length]),
        ) as Record<(typeof HEALTHS)[number], number>
        const asked = xs.length - tally.disabled
        const fastest = xs
          .filter((x) => x.health === 'healthy' && x.stats.avgResponseMs !== null)
          .sort((a, b) => (a.stats.avgResponseMs ?? 0) - (b.stats.avgResponseMs ?? 0))[0]
        const grabs = trend.indexers.reduce((a, x) => a + x.grabs, 0)
        const ring = (
          <Ring
            size={room.rows <= 2 ? chart.ring.sm : chart.ring.md}
            parts={HEALTHS.map((h) => ({ key: h, value: tally[h], color: healthColor[h] }))}
            label={t('indexers.ring', tally)}
          >
            <Text size={tokens.adminText.figure.size} leading={1} mono weight={600}>
              {`${tally.healthy}/${xs.length}`}
            </Text>
          </Ring>
        )
        const trouble = [
          tally.backoff ? t('indexers.backoff', { count: tally.backoff }) : null,
          tally.failing ? t('indexers.failing', { count: tally.failing }) : null,
        ].filter(Boolean)
        const summary = (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'] }}>
            {ring}
            <View style={{ flex: 1, minWidth: 0, gap: s['0.5'] }}>
              <Ui numeric weight={600} numberOfLines={1}>
                {tally.healthy === asked
                  ? t('indexers.allAnswering', { count: asked })
                  : t('indexers.answering', { healthy: tally.healthy, count: asked })}
              </Ui>
              {trouble.length ? (
                <Lead icon="warning" color="warning">
                  {trouble.join(' · ')}
                </Lead>
              ) : null}
              {fastest ? (
                <Text numeric variant="caption" color="text-3" numberOfLines={1}>
                  {t('indexers.fastest', {
                    name: fastest.name,
                    ms: Math.round(fastest.stats.avgResponseMs ?? 0),
                  })}
                </Text>
              ) : null}
            </View>
          </View>
        )
        if (room.rows <= 2 && room.width < BESIDE)
          return (
            <View
              onLayout={room.onLayout}
              style={{ flex: 1, minHeight: 0, justifyContent: 'center' }}
            >
              {summary}
            </View>
          )
        const spark = room.width >= 300
        const share = room.width >= WIDE
        // the troubled first, then the most used, the ones switched off last
        const rank = { failing: 0, backoff: 1, healthy: 2, disabled: 3 } as const
        const rows = [...xs].sort(
          (a, b) =>
            rank[a.health] - rank[b.health] ||
            (byId.get(b.id)?.grabs ?? 0) - (byId.get(a.id)?.grabs ?? 0),
        )
        return (
          <View onLayout={room.onLayout} style={{ flex: 1, minHeight: 0, gap: s['3'] }}>
            {summary}
            <View ref={clip.ref} role="list" style={[{ gap: s['1.5'] }, fill]}>
              {rows.map((x) => {
                const tr = byId.get(x.id)
                const points = (tr?.response ?? []).filter((v): v is number => v !== null)
                const left = x.backoffUntil ? (Date.parse(x.backoffUntil) - now) / 1000 : 0
                return (
                  <View
                    key={x.id}
                    role="listitem"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], minWidth: 0 }}
                  >
                    <Icon
                      name={
                        x.health === 'healthy'
                          ? 'success'
                          : x.health === 'disabled'
                            ? 'remove'
                            : x.health === 'backoff'
                              ? 'clock'
                              : 'error'
                      }
                      size={tokens.icon.size['2xs']}
                      color={healthColor[x.health]}
                    />
                    <Ui numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
                      {x.name}
                      <Unseen>{`: ${tc(`indexers.${x.health}`)}`}</Unseen>
                    </Ui>
                    {spark ? (
                      <View
                        role="img"
                        aria-label={
                          points.length
                            ? t('indexers.trend', {
                                name: x.name,
                                ms: Math.round(points.reduce((a, v) => a + v, 0) / points.length),
                                low: Math.min(...points),
                                high: Math.max(...points),
                              })
                            : t('indexers.off', { name: x.name })
                        }
                        style={{ width: admin.widgets.speedColumn + s['8'], height: s['4'] }}
                      >
                        {points.length > 1 ? (
                          <Sparkline
                            height={s['4']}
                            series={[
                              {
                                values: points,
                                color:
                                  healthColor[x.health] === 'success'
                                    ? 'accent'
                                    : healthColor[x.health],
                              },
                            ]}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {share ? (
                      <Fig
                        style={{ width: admin.widgets.figureColumn, flexShrink: 0 }}
                        align="right"
                      >
                        {tc('indexers.grabs', { count: tr?.grabs ?? 0 })}
                      </Fig>
                    ) : null}
                    <Fig
                      color={x.health === 'backoff' ? 'warning' : 'text-3'}
                      style={{ width: admin.widgets.figureColumn, flexShrink: 0 }}
                      align="right"
                    >
                      {x.health === 'backoff'
                        ? tc('indexers.retry', { in: duration(left, locale) })
                        : x.stats.avgResponseMs === null
                          ? tc('indexers.noQueries')
                          : tc('indexers.ms', { ms: Math.round(x.stats.avgResponseMs) })}
                    </Fig>
                  </View>
                )
              })}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: s['2'] }}>
              <More count={clip.hidden} page={tc('page.indexers')} path="/indexers" />
              {share ? <Fig>{`${count(grabs)} ${t('indexers.week')}`}</Fig> : null}
            </View>
          </View>
        )
      }}
    </Widget>
  )
}

// ---------------------------------------------------------------- subtitles

const NO_STATS: SubtitleStats = {
  syncedToday: 0,
  waiting: 0,
  avgOffsetMs: 0,
  avgConfidence: 0,
} as SubtitleStats

export function SubtitlesRedrawn(props: DraftProps) {
  const t = useT(messages)
  const tc = useT(current)
  const locale = useLocale()
  const data = useDraftData()
  const now = useNow(60_000)
  const about = useAbout()
  const dayName = useDayName()
  const live = useQuery('widget:subtitles', (c) => c.subtitles.stats(), [SUBTITLE_TOPICS.subtitles])
  const query = useReviewed(live, NO_STATS)
  const room = useRoom(props.frame)
  const count = useCount()
  return (
    <Widget {...props} kind="subtitles" query={query} meta={() => tc('subtitles.meta')}>
      {(st) => {
        if (st.syncedToday === 0 && st.waiting === 0)
          return (
            <Empty size="sm" icon="subtitles" level={4} title={tc('subtitles.none')}>
              {tc('subtitles.noneBody')}
            </Empty>
          )
        const week = data.subtitleWeek(now)
        // today's figure is the server's own; the days before are the draft's
        const days = week.days.map((x, i) =>
          i === week.days.length - 1 ? { ...x, synced: st.syncedToday } : x,
        )
        const pace = days.reduce((a, x) => a + x.synced, 0) / Math.max(1, days.length)
        const clears = st.waiting && pace ? about(st.waiting / pace) : null
        const series: ChartSeries[] = [
          { key: 'synced', label: t('subtitles.syncedSeries'), color: 'accent' },
          { key: 'downloaded', label: t('subtitles.downloaded'), color: 'accent-2' },
        ]
        const narrow = room.width / 7 < 30
        const label = t('subtitles.chart', {
          days: days
            .map((x) =>
              t('subtitles.day', {
                day: dayName(x.day),
                synced: x.synced,
                downloaded: x.downloaded,
              }),
            )
            .join(', '),
        })
        const tall = room.rows >= 3
        const headline = (
          <Stat
            value={count(st.syncedToday)}
            unit={t('subtitles.synced')}
            caption={[
              t('subtitles.waiting', { count: st.waiting }),
              clears ? t('subtitles.clears', { time: clears }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )
        const bars = (
          <Bars
            data={days.map((x) => (tall ? [x.synced, x.downloaded] : [x.synced]))}
            series={tall ? series : series.slice(0, 1)}
            labels={
              tall || room.width >= BESIDE ? days.map((x) => dayName(x.day, narrow)) : undefined
            }
            highlight={days.length - 1}
            label={label}
          />
        )
        const languages = new Intl.DisplayNames(locale, { type: 'language' })
        const coverage = (
          <View style={{ gap: s['1.5'], minWidth: 0 }}>
            <Text variant="label" color="text-3">
              {t('subtitles.coverage')}
            </Text>
            <View role="list" style={{ gap: s['1.5'] }}>
              {week.coverage.map((c) => {
                const name = languages.of(c.language) ?? c.language
                const pct = `${Math.floor((c.have / Math.max(1, c.of)) * 100)}%`
                return (
                  <View
                    key={c.language}
                    role="listitem"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'] }}
                  >
                    <Text
                      variant="caption"
                      color="text-2"
                      numberOfLines={1}
                      style={{ width: admin.widgets.speedColumn + s['4'] }}
                    >
                      {name}
                    </Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <SplitBar
                        height={chart.least * 3}
                        total={c.of}
                        parts={[{ key: c.language, value: c.have, color: 'success' }]}
                        label={t('subtitles.language', {
                          language: name,
                          have: count(c.have),
                          of: count(c.of),
                        })}
                      />
                    </View>
                    <Fig style={{ width: admin.widgets.figureColumn / 1.5 }} align="right">
                      {pct}
                    </Fig>
                  </View>
                )
              })}
            </View>
          </View>
        )
        const wide = room.width >= WIDE && tall
        return (
          <View
            onLayout={room.onLayout}
            style={[
              { flex: 1, minHeight: 0, gap: s['2'] },
              wide || (!tall && room.width >= BESIDE)
                ? { flexDirection: 'row', gap: s['5'] }
                : null,
            ]}
          >
            <View style={{ flex: 1, minWidth: 0, minHeight: 0, gap: s['2'] }}>
              {headline}
              <View style={{ flex: 1, minHeight: admin.widgets.graphMin }}>{bars}</View>
              {tall ? (
                <Legend
                  items={series.map((x) => ({
                    ...x,
                    value: count(
                      days.reduce((a, d) => a + (x.key === 'synced' ? d.synced : d.downloaded), 0),
                    ),
                  }))}
                />
              ) : null}
            </View>
            {wide ? <View style={{ flex: 1, minWidth: 0 }}>{coverage}</View> : null}
            {!wide && tall && room.rows >= 4 ? coverage : null}
          </View>
        )
      }}
    </Widget>
  )
}
