// SPDX-License-Identifier: AGPL-3.0-only
// The kind of device a play request names (streaming-quality.md › Caps per device, HT-162), which
// the server caps Automatic by. It's read from what the library already lays screens out by, the
// form factor (controls.md › The form factor; `useFormFactor` in @highsea-tv/ui): its input says
// a TV, touch or a pointer, and its one width rule (`REGULAR_WIDTH`, 768, Apple's size classes)
// tells a phone from a tablet, on the same window the layout measures. The rule is applied to the
// window's shorter side rather than its width, since the player turns: a phone on its side is 900
// points wide and still a phone. The window is React Native's `Dimensions.get('window')`
// (https://reactnative.dev/docs/dimensions), which react-native-web 0.21 reads from the visual
// viewport, else the document's client size, in CSS pixels: so the prototypes' phone frame, an
// iframe with its own viewport, is a phone as its layout is.
//
// On the web, a phone-sized screen is also a coarse pointer (`COARSE_POINTER`, a phone's or a
// tablet's browser): a laptop's window can be as short in CSS pixels (1920 × 1080 at 150% is
// 1280 × 720 before the browser's bars), and its pointer is fine, so it stays `web-large`. An
// iPad mini is 744 points on its shorter side, so it counts as a phone, as its portrait layout
// does. Safari on an iPad has a coarse pointer and a window past 768, so it's `web-large`, with no
// cap where the iPad app has a tablet's: a known difference, left as it is.
//
// A window not measured yet (0 by 0) tells nothing: the app on a phone or a tablet names no kind
// then, so no cap, rather than guessing; the web is `web-large` (no cap) either way. The player
// reads the class once as a title starts and keeps it, so a resize mid-play changes nothing.
import type { DeviceClass } from '@highsea-tv/api-contract'
import { type Input, REGULAR_WIDTH } from '@highsea-tv/tokens'

export function deviceClass(o: {
  /** The form factor's input (`useFormFactor().input`). */
  input: Input
  /** The app on a phone or a tablet (`native`), the web, or the desktop app around it. */
  app: 'native' | 'web' | 'desktop'
  /** The window's size in points or CSS pixels, either way round. */
  window: { width: number; height: number }
}): DeviceClass | undefined {
  if (o.input === 'tv') return 'tv'
  if (o.app === 'desktop') return 'desktop'
  const short = Math.min(o.window.width, o.window.height)
  const small = short > 0 && short < REGULAR_WIDTH
  if (o.app === 'native') return short > 0 ? (small ? 'phone' : 'tablet') : undefined
  return small && o.input === 'touch' ? 'web-small' : 'web-large'
}
