// SPDX-License-Identifier: AGPL-3.0-only
// A small line graph for live rates (the Network widget), as the web renderer's
// (web/components/sparkline.tsx), in react-native-svg (https://github.com/software-mansion/react-native-svg).
// Decorative: the figures beside it carry the values, so the graph is hidden from assistive
// technology. New samples redraw in place, with no tween (admin.md#status-and-live-data).
import type { ColorRole } from '@highsea-tv/tokens'
import { sparkline } from '@highsea-tv/tokens'
import { View } from 'react-native'
import Svg, { G, Path } from 'react-native-svg'
import { useTheme } from './theme.tsx'

export type SparkSeries = {
  values: number[]
  color: ColorRole
  fill?: boolean
  /**
   * A broken line, so a series is told from another without its colour (color.md › Data
   * visualisation dashes the secondary series): dashes or dots, cut from the stroke's own width.
   */
  dash?: 'dashed' | 'dotted'
}

/** A dash is four strokes long with three between; a dot is a round cap with three between. */
const DASH = {
  dashed: [sparkline.stroke * 4, sparkline.stroke * 3],
  dotted: [0.01, sparkline.stroke * 3],
} as const

const W = 100
const H = 32

/** A series' line, and the area under it, in the graph's own 100 × 32 box. */
export function sparkPaths(values: number[], max: number, at?: number[]) {
  const x = (i: number) =>
    ((at?.[i] ?? (values.length > 1 ? i / (values.length - 1) : 0)) * W).toFixed(2)
  const line = values
    .map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${(H - 1 - (v / max) * (H - 2)).toFixed(2)}`)
    .join(' ')
  return { line, area: `${line} L${x(values.length - 1)} ${H} L${x(0)} ${H} Z` }
}

export function Sparkline({
  series,
  at,
  height = sparkline.height,
}: {
  series: SparkSeries[]
  /**
   * Where each value sits across the graph, 0 to 1, for samples placed by their time: a gap keeps
   * its width and a line that has just begun isn't stretched. Evenly spaced from edge to edge
   * without it.
   */
  at?: number[]
  height?: number
}) {
  const theme = useTheme()
  const max = Math.max(1, ...series.flatMap((s) => s.values))
  return (
    <View
      style={{ height, width: '100%' }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {series.map((s) => (
          <G key={`${s.color}-${s.fill ? 1 : 0}-${s.dash ?? 'solid'}`}>
            {s.fill && s.values.length > 1 ? (
              <Path
                d={sparkPaths(s.values, max, at).area}
                fill={theme.colors[s.color]}
                opacity={0.1}
              />
            ) : null}
            <Path
              d={sparkPaths(s.values, max, at).line}
              fill="none"
              stroke={theme.colors[s.color]}
              strokeWidth={sparkline.stroke}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              strokeLinecap={s.dash === 'dotted' ? 'round' : undefined}
              strokeDasharray={s.dash ? [...DASH[s.dash]] : undefined}
            />
          </G>
        ))}
      </Svg>
    </View>
  )
}
