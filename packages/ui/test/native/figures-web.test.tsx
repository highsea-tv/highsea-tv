// SPDX-License-Identifier: AGPL-3.0-only
// Figures (typography.md › Figures, the owner's rule of 2026-12-02): a text marked `numeric`, any
// mono text and a table's cells carry CSS's `font-variant-numeric: tabular-nums slashed-zero` in a
// browser, drawn through react-native-web in happy-dom as smoothing-web.test.tsx draws its text,
// and running text doesn't. figures-native.test.ts has the phone's and the TV's.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { afterEach, describe, expect, mock, test } from 'bun:test'
import { join } from 'node:path'
import type { ReactNode } from 'react'

const rnw = Bun.resolveSync(
  'react-native-web',
  join(import.meta.dir, '../../../../apps/client/package.json'),
)
for (const spec of ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client']) {
  const ours = await import(spec)
  mock.module(Bun.resolveSync(spec, rnw), () => ours)
}
const web = await import(rnw)
// happy-dom's CSSStyleDeclaration drops properties it doesn't know, these among them, so the test
// reads the style each Text is handed, flattened as react-native-web flattens it
const { createElement, forwardRef } = await import('react')
const handed = new Map<string, Record<string, unknown>>()
const RecordedText = forwardRef((props: { style?: unknown; children?: unknown }, ref) => {
  if (typeof props.children === 'string')
    handed.set(props.children, web.StyleSheet.flatten(props.style) ?? {})
  return createElement(web.Text, { ...props, ref })
})
const RecordedInput = forwardRef((props: { style?: unknown; accessibilityLabel?: string }, ref) => {
  if (props.accessibilityLabel)
    handed.set(props.accessibilityLabel, web.StyleSheet.flatten(props.style) ?? {})
  return createElement(web.TextInput, { ...props, ref })
})
mock.module('react-native', () => ({ ...web, Text: RecordedText, TextInput: RecordedInput }))
const AnimatedView = web.View
mock.module('react-native-reanimated', () => ({
  default: { createAnimatedComponent: <T,>(component: T) => component, View: AnimatedView },
  useReducedMotion: () => false,
  useSharedValue: <T,>(value: T) => ({ value }),
  useAnimatedStyle: (style: () => object) => style(),
  withSpring: <T,>(value: T) => value,
  withTiming: <T,>(value: T) => value,
}))
const none = () => null
mock.module('react-native-svg', () => ({
  default: none,
  G: none,
  Path: none,
  Circle: none,
  Rect: none,
}))
// a Button's picture, which none of these has
mock.module('expo-image', () => ({ Image: () => null }))
mock.module('expo-haptics', () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: {} }))
mock.module(join(import.meta.dir, '../../src/native/icons.ts'), () => ({
  icons: new Proxy({}, { get: () => none }),
}))
const engineWeb = await import('../../src/native/tv/engine.web.tsx')
mock.module(join(import.meta.dir, '../../src/native/tv/engine.tsx'), () => engineWeb)
const testing = await import('@testing-library/react')
const { cleanup, screen } = testing
const { ThemeProvider } = await import('../../src/native/theme.tsx')
const { Text } = await import('../../src/native/text.tsx')
const { Table, TableBody, TableCell, TableRow } = await import('../../src/native/table.tsx')

const render = (ui: ReactNode) =>
  testing.render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
        {children}
      </ThemeProvider>
    ),
  })

afterEach(() => cleanup())

const FIGURES = 'tabular-nums slashed-zero'
const figures = (words: string) => handed.get(words)?.fontVariantNumeric

describe('figures in a browser', () => {
  test('a numeric text, a mono one and a label carry the owner’s CSS', () => {
    render(
      <>
        <Text numeric>2019 · 1h 52m · PG-13</Text>
        <Text mono>1:04:05</Text>
        <Text variant="label">S01E10</Text>
      </>,
    )
    for (const words of ['2019 · 1h 52m · PG-13', '1:04:05', 'S01E10']) {
      expect(screen.getByText(words)).toBeTruthy()
      expect(figures(words)).toBe(FIGURES)
      // the web is handed the longhand, never the `font-variant` shorthand that would reset the rest
      expect(handed.get(words)?.fontVariant).toBeUndefined()
    }
  })

  test('running text keeps the font’s own figures', () => {
    render(<Text>Released in 1984, restored in 2019.</Text>)
    expect(figures('Released in 1984, restored in 2019.')).toBeUndefined()
  })

  test('a table’s cells line up their figures, words and numbers alike', () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>44 of 50 episodes</TableCell>
            <TableCell numeric>12.4 GB</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    expect(figures('44 of 50 episodes')).toBe(FIGURES)
    expect(figures('12.4 GB')).toBe(FIGURES)
  })
})
