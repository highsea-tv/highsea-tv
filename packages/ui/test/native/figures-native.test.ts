// SPDX-License-Identifier: AGPL-3.0-only
// Figures on the phone and the TV (fonts.ts › FIGURES): React Native's `fontVariant` has
// `tabular-nums` and no `slashed-zero` (https://reactnative.dev/docs/text-style-props#fontvariant),
// so iOS, tvOS and Android are handed the tabular figures alone, as an array React Native reads.
import { describe, expect, mock, test } from 'bun:test'

mock.module('react-native', () => ({
  Platform: { OS: 'ios', select: (o: { ios?: unknown }) => o.ios },
}))
const { FIGURES } = await import('../../src/native/fonts.ts')

describe('figures off the web', () => {
  test('are tabular, with nothing React Native would refuse', () => {
    expect(FIGURES).toEqual({ fontVariant: ['tabular-nums'] })
  })
})
