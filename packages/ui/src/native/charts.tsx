// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard's charts (HT-165, a prototype round for new widgets and redrawn ones): bars, a split
// bar, a ring, a heat strip, a trend line with its projection, and the legend they share. Drawn
// with Views where a box will do (bars, the split bar, the heat strip, so they follow their box
// without a viewBox) and react-native-svg where a curve is needed (the ring, the trend), as the
// Sparkline is (https://github.com/software-mansion/react-native-svg).
//
// The design language's rules (color.md › Data visualization): series in the order `accent`,
// `accent-2`, `info`, `warning`; lines at 1.5; an area fading from the series colour at about 30%
// to none; a secondary line dashed; gridlines in `line`, axis labels in the mono caption in
// `text-3`. A chart is one image with a text equivalent (`label`, read whole) and its drawing hidden
// from assistive technology; parts of a stack or a split are drawn apart by a gap, so shape tells
// them apart as well as colour, and each widget writes the figures beside its chart. Bars and parts
// change size over `duration.color` on the web, as the admin's bars do (admin.md › Status and live
// data), and at once under reduced motion; nothing else moves.
import { type ColorRole, chart, line, sparkline } from '@highsea-tv/tokens'
import { type ReactNode, useId } from 'react'
import { Platform, View, type ViewStyle } from 'react-native'
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg'
import { Text } from './text.tsx'
import { tokens, useMotionReduced, useTheme } from './theme.tsx'

const web = Platform.OS === 'web'
const figure = tokens.adminText.figure

/** A chart's drawing: one image to assistive technology, named by its text equivalent. */
function Figure({
  label,
  style,
  children,
}: {
  label: string
  style?: ViewStyle
  children: ReactNode
}) {
  return (
    <View role="img" aria-label={label} style={style}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        style={{ flex: 1, minHeight: 0, minWidth: 0 }}
      >
        {children}
      </View>
    </View>
  )
}

/** A size that follows the data, on the web over `duration.color`; at once with reduced motion. */
function useGrow(property: 'height' | 'width' | 'flex-grow'): ViewStyle | null {
  const reduced = useMotionReduced()
  if (!web || reduced) return null
  return {
    transitionProperty: property,
    transitionDuration: `${tokens.durations.color}ms`,
    transitionTimingFunction: 'ease-out',
  } as unknown as ViewStyle
}

export type ChartSeries = {
  key: string
  /** Its name, in the legend. */
  label: string
  color: ColorRole
}

// ---------------------------------------------------------------- bars

export type BarsProps = {
  /** Each bar's values, one per series, stacked from the bottom in the series' order. */
  data: number[][]
  series: ChartSeries[]
  /** The text equivalent, read in the chart's place. */
  label: string
  /** Under each bar (a day, a month), in the mono caption; left out where `labels` is absent. */
  labels?: string[]
  /** One bar that matters (today, the busiest): its label in `text`, the others `text-3`. */
  highlight?: number
  /** The scale's top; the tallest bar's when absent. */
  max?: number
  /** Its height; it fills its box when absent. */
  height?: number
}

/**
 * Bars, one per period, each stacked by series with a gap between the parts. The tallest reaches
 * the top; a bar with something in it is never drawn thinner than `chart.least`.
 */
export function Bars({ data, series, label, labels, highlight, max, height }: BarsProps) {
  const theme = useTheme()
  const grow = useGrow('height')
  const top = Math.max(1, max ?? Math.max(...data.map((b) => b.reduce((a, v) => a + v, 0))))
  return (
    <Figure
      label={label}
      style={{ height, flex: height === undefined ? 1 : undefined, minHeight: 0, minWidth: 0 }}
    >
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: chart.gap }}>
        {data.map((bar, i) => {
          const sum = bar.reduce((a, v) => a + v, 0)
          return (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its period's place
              key={i}
              style={{ flex: 1, minWidth: 0, justifyContent: 'flex-end' }}
            >
              <View
                style={[
                  {
                    height: `${(sum / top) * 100}%`,
                    minHeight: sum > 0 ? chart.least : 0,
                    flexDirection: 'column-reverse',
                    gap: sum > 0 ? chart.gap / 2 : 0,
                    overflow: 'hidden',
                    borderTopLeftRadius: chart.corner,
                    borderTopRightRadius: chart.corner,
                  },
                  grow,
                ]}
              >
                {bar.map((v, j) =>
                  v > 0 ? (
                    <View
                      key={series[j]?.key ?? j}
                      style={{
                        flexGrow: v,
                        flexBasis: 0,
                        minHeight: chart.least / 2,
                        backgroundColor: theme.colors[series[j]?.color ?? 'accent'],
                      }}
                    />
                  ) : null,
                )}
              </View>
            </View>
          )
        })}
      </View>
      {labels ? (
        <View
          style={{
            flexDirection: 'row',
            gap: chart.gap,
            height: chart.axis,
            borderTopWidth: line.thin,
            borderTopColor: theme.colors.line,
            alignItems: 'flex-end',
          }}
        >
          {labels.map((l, i) => (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: a label is its bar's
              key={i}
              size={figure.size}
              leading={1.2}
              mono
              numberOfLines={1}
              align="center"
              weight={i === highlight ? 600 : 400}
              color={i === highlight ? 'text' : 'text-3'}
              style={{ flex: 1, minWidth: 0 }}
            >
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </Figure>
  )
}

// ---------------------------------------------------------------- split bar

export type SplitPart = { key: string; value: number; color: ColorRole }

/**
 * A whole split into its parts (a disk by what uses it, a library by quality): one bar, the parts
 * in order with a gap between them, and what's left as the `s3` track.
 */
export function SplitBar({
  parts,
  total,
  label,
  height = chart.split,
}: {
  parts: SplitPart[]
  /** The whole; the parts' sum when absent, so the bar is full. */
  total?: number
  label: string
  height?: number
}) {
  const theme = useTheme()
  const grow = useGrow('flex-grow')
  const shown = parts.filter((p) => p.value > 0)
  const sum = shown.reduce((a, p) => a + p.value, 0)
  // each part grows by its share of what's left after the gaps (flexGrow on a zero basis, CSS
  // Flexbox § 7.1): widths in percent would add the gaps on top and clip the last part
  const rest = Math.max(0, (total ?? sum) - sum)
  return (
    <Figure label={label} style={{ height, flexShrink: 0 }}>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          gap: chart.gap,
          overflow: 'hidden',
          borderRadius: tokens.radius.pill,
          backgroundColor: theme.colors.s3,
        }}
      >
        {shown.map((p) => (
          <View
            key={p.key}
            style={[
              {
                flexGrow: p.value,
                flexShrink: 1,
                flexBasis: 0,
                minWidth: chart.least,
                backgroundColor: theme.colors[p.color],
              },
              grow,
            ]}
          />
        ))}
        {rest > 0 ? <View style={[{ flexGrow: rest, flexShrink: 1, flexBasis: 0 }, grow]} /> : null}
      </View>
    </Figure>
  )
}

// ---------------------------------------------------------------- legend

export type LegendItem = {
  key: string
  label: string
  /** Its figure, in mono. */
  value?: string
  color: ColorRole
}

/**
 * What a chart's colours stand for, each with its figure: a wrapping row, or a list with the
 * figures at the end. Its words carry the meaning; the swatch only ties them to the chart.
 */
export function Legend({
  items,
  layout = 'row',
}: {
  items: LegendItem[]
  layout?: 'row' | 'list'
}) {
  const theme = useTheme()
  const s = tokens.space
  return (
    <View
      role="list"
      style={
        layout === 'row'
          ? { flexDirection: 'row', flexWrap: 'wrap', columnGap: s['3'], rowGap: s['1'] }
          : { gap: s['1'] }
      }
    >
      {items.map((x) => (
        <View
          key={x.key}
          role="listitem"
          style={{ flexDirection: 'row', alignItems: 'center', gap: s['1.5'], minWidth: 0 }}
        >
          <View
            aria-hidden
            style={{
              width: chart.swatch,
              height: chart.swatch,
              flexShrink: 0,
              borderRadius: tokens.radius['3xs'],
              backgroundColor: theme.colors[x.color],
            }}
          />
          <Text
            variant="caption"
            color="text-2"
            numberOfLines={1}
            style={layout === 'list' ? { flex: 1, minWidth: 0 } : { flexShrink: 1, minWidth: 0 }}
          >
            {x.label}
          </Text>
          {x.value ? (
            <Text variant="caption" mono color="text-3" style={{ flexShrink: 0 }}>
              {x.value}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  )
}

// ---------------------------------------------------------------- ring

/**
 * A ring of parts around a figure (indexers by health, plays by how they were sent): the parts
 * clockwise from the top with a gap between them, what's left as the `s3` track, and `children` in
 * the middle.
 */
export function Ring({
  parts,
  total,
  label,
  size = chart.ring.md,
  children,
}: {
  parts: SplitPart[]
  total?: number
  label: string
  size?: number
  children?: ReactNode
}) {
  const theme = useTheme()
  const stroke = chart.ringStroke
  const r = (size - stroke) / 2
  const round = 2 * Math.PI * r
  const sum = parts.reduce((a, p) => a + p.value, 0)
  const whole = Math.max(1, total ?? sum)
  const shown = parts.filter((p) => p.value > 0)
  // a gap the stroke's width between parts, none for a whole ring of one part
  const gap = shown.length > 1 ? stroke : 0
  let at = 0
  return (
    <View style={{ width: size, height: size, flexShrink: 0 }}>
      <Figure label={label} style={{ position: 'absolute', inset: 0 } as ViewStyle}>
        <Svg width={size} height={size}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={theme.colors.s3}
            strokeWidth={stroke}
          />
          {shown.map((p) => {
            const length = Math.max(0, (p.value / whole) * round - gap)
            const offset = at
            at += (p.value / whole) * round
            return (
              <Circle
                key={p.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={theme.colors[p.color]}
                strokeWidth={stroke}
                strokeDasharray={[length, round - length]}
                strokeDashoffset={-offset}
                strokeLinecap="butt"
                // from twelve o'clock, clockwise
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            )
          })}
        </Svg>
      </Figure>
      {children ? (
        <View
          style={
            {
              position: 'absolute',
              inset: 0,
              alignItems: 'center',
              justifyContent: 'center',
            } as ViewStyle
          }
        >
          {children}
        </View>
      ) : null}
    </View>
  )
}

// ---------------------------------------------------------------- heat strip

/** The step of `chart.heat` a value takes, against the largest: 0 for none. */
export const heatStep = (v: number, max: number) =>
  v <= 0 || max <= 0 ? 0 : Math.min(chart.heat.length, Math.ceil((v / max) * chart.heat.length))

/**
 * Days as cells, darker the more happened (plays a day over four weeks): the accent at four
 * strengths over `s3`, in rows of `columns`, each cell square between `chart.cell` sizes. One cell
 * can be marked (today) with a ring in `text`.
 */
export function HeatStrip({
  values,
  columns,
  label,
  mark,
  rowLabels,
  width,
}: {
  values: number[]
  columns: number
  label: string
  /** A cell to ring: today. */
  mark?: number
  /** Before each row, in the mono caption ("Mon"). */
  rowLabels?: string[]
  /** The room it has, to size its cells; the largest cell when absent. */
  width?: number
}) {
  const theme = useTheme()
  const s = tokens.space
  const max = Math.max(...values, 0)
  const rows = Math.ceil(values.length / columns)
  const labelWidth = rowLabels ? s['8'] : 0
  const fit = width
    ? Math.floor((width - labelWidth - chart.gap * (columns - 1)) / columns)
    : chart.cell.max
  const cell = Math.max(chart.cell.min, Math.min(chart.cell.max, fit))
  return (
    <Figure label={label} style={{ flexShrink: 0 }}>
      <View style={{ gap: chart.gap }}>
        {Array.from({ length: rows }, (_, r) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a row is its week
          <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: chart.gap }}>
            {rowLabels ? (
              <Text
                size={figure.size}
                leading={1}
                mono
                color="text-3"
                numberOfLines={1}
                style={{ width: labelWidth }}
              >
                {rowLabels[r] ?? ''}
              </Text>
            ) : null}
            {values.slice(r * columns, r * columns + columns).map((v, c) => {
              const i = r * columns + c
              const step = heatStep(v, max)
              return (
                <View
                  key={i}
                  style={{
                    width: cell,
                    height: cell,
                    borderRadius: chart.corner,
                    backgroundColor: theme.colors.s3,
                    borderWidth: i === mark ? line.thick : 0,
                    borderColor: theme.colors.text,
                    overflow: 'hidden',
                  }}
                >
                  {step ? (
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: theme.colors.accent,
                        opacity: chart.heat[step - 1],
                      }}
                    />
                  ) : null}
                </View>
              )
            })}
          </View>
        ))}
      </View>
    </Figure>
  )
}

// ---------------------------------------------------------------- trend

const TW = 100
const TH = 40

/**
 * A line over time with its area (a disk filling), and optionally where it's heading: the
 * projection dashed on from the last point, and a limit (the disk's size) as a line in
 * `line-strong` the projection runs into. The scale's top is the limit, or the highest point.
 */
export function TrendChart({
  values,
  projection = [],
  limit,
  color = 'accent',
  label,
  height = sparkline.height,
  from = 0,
}: {
  /** Oldest first. */
  values: number[]
  /** After the last value, oldest first: drawn dashed. */
  projection?: number[]
  limit?: number
  color?: ColorRole
  label: string
  /** Its height; a number, or the whole box ('100%'). */
  height?: number | '100%'
  /** The scale's bottom, so a slow climb high up the scale still shows its slope; 0 when absent. */
  from?: number
}) {
  const theme = useTheme()
  const all = [...values, ...projection]
  const top = Math.max(1, limit ?? 0, ...all) * 1.02
  const n = Math.max(2, all.length)
  const x = (i: number) => (i / (n - 1)) * TW
  const bottom = Math.min(from, ...all)
  const y = (v: number) => TH - (Math.max(0, v - bottom) / Math.max(1, top - bottom)) * TH
  const pathOf = (vs: number[], from: number) =>
    vs.map((v, i) => `${i ? 'L' : 'M'}${x(from + i).toFixed(2)} ${y(v).toFixed(2)}`).join(' ')
  const history = pathOf(values, 0)
  const last = values.length - 1
  const ahead = projection.length
    ? pathOf([values[last] ?? 0, ...projection], Math.max(0, last))
    : null
  // one id per chart: two charts in one colour on a page would otherwise share (and on web, fight
  // over) one gradient, since SVG ids are the document's (SVG 2 § 5.10)
  const gradient = `trend-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <Figure label={label} style={{ height: height as number, minHeight: 0, minWidth: 0 }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${TW} ${TH}`} preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={theme.colors[color]} stopOpacity={chart.areaOpacity} />
            <Stop offset="1" stopColor={theme.colors[color]} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {limit !== undefined ? (
          <Line
            x1={0}
            x2={TW}
            y1={y(limit)}
            y2={y(limit)}
            stroke={theme.colors['line-strong']}
            strokeWidth={line.thin}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {values.length > 1 ? (
          <Path
            d={`${history} L${x(last).toFixed(2)} ${TH} L0 ${TH} Z`}
            fill={`url(#${gradient})`}
          />
        ) : null}
        <Path
          d={history}
          fill="none"
          stroke={theme.colors[color]}
          strokeWidth={sparkline.stroke}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
        {ahead ? (
          <Path
            d={ahead}
            fill="none"
            stroke={theme.colors[color]}
            strokeWidth={sparkline.stroke}
            vectorEffect="non-scaling-stroke"
            strokeDasharray={[sparkline.stroke * 4, sparkline.stroke * 3]}
          />
        ) : null}
      </Svg>
    </Figure>
  )
}
