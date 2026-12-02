// SPDX-License-Identifier: AGPL-3.0-only
// Geist, from @highsea-tv/brand, by weight. React Native picks a custom face by its PostScript
// name, not by fontWeight, so each weight is its own family, named once in the brand's manifest
// (NATIVE_FACES). The apps embed the files at build time with expo-font's config plugin
// (https://docs.expo.dev/develop/user-interface/fonts/), so nothing loads at runtime.
import { NATIVE_FACES } from '@highsea-tv/brand/native-fonts'
import { Platform, type TextStyle } from 'react-native'

/** The family for a weight from the type scale (400, 500 or 600). */
export const family = (weight: number, face: 'sans' | 'mono' = 'sans') =>
  NATIVE_FACES[face][weight as 400 | 500 | 600] ?? NATIVE_FACES.sans[400]

/**
 * How the web smooths a text's glyphs, as the web renderer's base style did on `html` until D3
 * (`-webkit-font-smoothing: antialiased` and `-moz-osx-font-smoothing: grayscale`), and the
 * admin's and the prototype's stylesheets still do. Without it a Mac's browsers draw light text on a dark ground with subpixel
 * smoothing, a weight heavier than the design. `auto` is for a label on an accent or danger fill,
 * which the web renderer's button.tsx gave `[-webkit-font-smoothing:auto]`. react-native-web
 * passes both properties to its Text (its Text's style types list `WebkitFontSmoothing` and
 * `MozOsxFontSmoothing`); React Native has neither, so the phone and the TV get nothing.
 */
export const smoothing = (auto = false): TextStyle | undefined =>
  Platform.OS === 'web'
    ? ({
        WebkitFontSmoothing: auto ? 'auto' : 'antialiased',
        MozOsxFontSmoothing: auto ? 'auto' : 'grayscale',
      } as TextStyle)
    : undefined

/**
 * Figures that line up and a zero that isn't an O (typography.md › Figures, the owner's rule of
 * 2026-12-02): CSS's `font-variant-numeric: tabular-nums slashed-zero` on the web, the longhand,
 * which react-native-web hands the element as written (its `fontVariant` becomes the
 * `font-variant` shorthand, which would reset the other variants). React Native's `fontVariant`
 * (https://reactnative.dev/docs/text-style-props#fontvariant) has `tabular-nums` (`tnum`) but no
 * `slashed-zero`, and its text parsers skip a value they don't know (conversions.h on iOS and
 * tvOS, TextAttributeProps.kt on Android), so the phone and the TV get the tabular figures alone.
 * Geist has `tnum` but no `zero` feature, so its zero stays its own on every platform: its slashed
 * zero is only in ss09, which swaps the 1 too and has no tabular form, so tabular figures keep
 * the plain zero (the owner's call, 2026-12-02). Geist Mono's figures are one width already, and
 * its zero is slashed by design.
 */
export const FIGURES: TextStyle =
  Platform.OS === 'web'
    ? ({ fontVariantNumeric: 'tabular-nums slashed-zero' } as TextStyle)
    : { fontVariant: ['tabular-nums'] }
