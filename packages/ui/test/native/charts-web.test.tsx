// SPDX-License-Identifier: AGPL-3.0-only
// HT-165's chart parts (src/native/charts.tsx) through react-native-web in happy-dom: each chart is
// one image named in words, its drawing hidden from assistive technology; a legend is a list whose
// words carry the meaning; bars stack their series and name the days; the heat strip steps its
// strength by the largest; and axe finds nothing in them.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { afterEach, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { drawWithReactNativeWeb } from '../../src/testing/react-native-web.ts'

await drawWithReactNativeWeb()
const testing = await import('@testing-library/react')
const { cleanup, screen } = testing
const { ThemeProvider } = await import('../../src/native/theme.tsx')
const { sparkPaths } = await import('../../src/native/sparkline.tsx')
const { Bars, HeatStrip, Legend, Ring, SplitBar, TrendChart, heatStep } = await import(
  '../../src/native/index.ts'
)
// axe reads `window` as it loads (parts.test.tsx)
const { default: axe } = await import('axe-core')

const render = (ui: ReactNode) =>
  testing.render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
        {children}
      </ThemeProvider>
    ),
  })
afterEach(() => cleanup())

async function violations(): Promise<string[]> {
  const result = await axe.run(
    { include: [document.body] },
    {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      rules: { 'color-contrast': { enabled: false } },
    },
  )
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))
}

const series = [
  { key: 'films', label: 'Films', color: 'accent' as const },
  { key: 'episodes', label: 'Episodes', color: 'accent-2' as const },
]

describe('the chart parts', () => {
  test('each chart is one image named in words', async () => {
    render(
      <>
        <Bars
          data={[
            [2, 3],
            [0, 0],
            [5, 1],
          ]}
          series={series}
          labels={['Mon', 'Tue', 'Wed']}
          highlight={2}
          label="Imports by day: Monday 5, Tuesday none, Wednesday 6"
        />
        <SplitBar
          parts={[
            { key: 'a', value: 3, color: 'accent' },
            { key: 'b', value: 1, color: 'info' },
          ]}
          label="3 of 4 in 1080p"
        />
        <Ring
          parts={[{ key: 'ok', value: 9, color: 'success' }]}
          total={13}
          label="9 of 13 answering"
        />
        <HeatStrip values={[0, 1, 4, 2, 0, 3, 5]} columns={7} mark={6} label="Plays a day" />
        <TrendChart values={[1, 2, 3, 4]} projection={[4, 6]} limit={8} label="Used over time" />
      </>,
    )
    for (const name of [
      'Imports by day: Monday 5, Tuesday none, Wednesday 6',
      '3 of 4 in 1080p',
      '9 of 13 answering',
      'Plays a day',
      'Used over time',
    ])
      expect(screen.getByRole('img', { name })).toBeTruthy()
    // the day names show under the bars
    expect(screen.queryByText('Mon')).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  test('a legend is a list of words and figures', async () => {
    render(
      <Legend
        layout="list"
        items={[
          { key: 'f', label: 'Films', value: '12', color: 'accent' },
          { key: 'e', label: 'Episodes', value: '41', color: 'accent-2' },
        ]}
      />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Films')).toBeTruthy()
    expect(screen.getByText('41')).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  test('the heat strip steps by the largest value', () => {
    expect(heatStep(0, 10)).toBe(0)
    expect(heatStep(1, 10)).toBe(1)
    expect(heatStep(5, 10)).toBe(2)
    expect(heatStep(10, 10)).toBe(4)
    expect(heatStep(3, 0)).toBe(0)
  })
})

describe('Sparkline', () => {
  test('spaces its values evenly from edge to edge', () => {
    expect(sparkPaths([0, 10, 5], 10).line).toBe('M0.00 31.00 L50.00 1.00 L100.00 16.00')
  })

  test('places them by their time when it’s given, the area under them alone', () => {
    // a server that started halfway through the window: its line and its area start there
    const { line, area } = sparkPaths([0, 10], 10, [0.5, 1])
    expect(line).toBe('M50.00 31.00 L100.00 1.00')
    expect(area).toBe('M50.00 31.00 L100.00 1.00 L100.00 32 L50.00 32 Z')
  })
})
