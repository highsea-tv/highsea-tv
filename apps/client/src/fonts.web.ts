// SPDX-License-Identifier: AGPL-3.0-only
// The web's side of ./fonts.ts. Config plugins run only on native platforms, so the web loads the
// brand's faces with useFonts (https://docs.expo.dev/develop/user-interface/fonts/): the same files
// the phone and the TV embed, from the brand's manifest (packages/brand/src/native-fonts.ts), one
// family per weight under the names @highsea-tv/ui's `family` picks. A face that fails to load
// leaves the browser's own in its place rather than keeping the client from opening.
import { NATIVE_FONT_ASSETS } from '@highsea-tv/brand/native-font-assets'
import { useFonts } from 'expo-font'
import { useEffect, useState } from 'react'
import type { useBrandFonts as native } from './fonts.ts'

const FAMILIES = new Set(Object.keys(NATIVE_FONT_ASSETS))
/** How often to look at the faces useFonts adds, until they've all settled. */
const LOOK_MS = 50
/** The longest the client waits on its faces; past it, text draws in the browser's own until they come. */
export const FACES_WAIT_MS = 3_000

/**
 * The brand's faces, loaded and watched one by one (HT-180). useFonts waits on the set's
 * `document.fonts.load()`; in the desktop app's WebKit, at its start, that left every face
 * `unloaded` and never settled, so expo-font gave up after 12 s (its FONT_LOAD_TIMEOUT_MS) and the
 * window held its loading mark all that while. A FontFace's own `load()` "forcibly loads the font
 * face", and its `status` says when it has (https://drafts.csswg.org/css-font-loading/#font-face-load).
 * True once every face has loaded or failed, or once FACES_WAIT_MS has passed.
 */
function useFacesSettled(done: boolean) {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (done || settled) return
    if (typeof document === 'undefined' || !document.fonts) return setSettled(true)
    const look = () => {
      const seen = new Set<string>()
      let pending = false
      for (const face of document.fonts) {
        const family = face.family.replace(/^"|"$/g, '')
        if (!FAMILIES.has(family)) continue
        seen.add(family)
        if (face.status === 'unloaded') void face.load().catch(() => {})
        if (face.status === 'unloaded' || face.status === 'loading') pending = true
      }
      if (!pending && seen.size === FAMILIES.size) setSettled(true)
    }
    look()
    const timer = setInterval(look, LOOK_MS)
    const limit = setTimeout(() => setSettled(true), FACES_WAIT_MS)
    return () => {
      clearInterval(timer)
      clearTimeout(limit)
    }
  }, [done, settled])
  return settled
}

export const useBrandFonts: typeof native = () => {
  const [loaded, error] = useFonts({ ...NATIVE_FONT_ASSETS })
  const done = loaded || error !== null
  return useFacesSettled(done) || done
}
