// SPDX-License-Identifier: AGPL-3.0-only
// The network browser's JavaScript side: Bonjour's NWBrowser on iOS and tvOS
// (../ios/HighseaDiscoveryModule.swift) and NsdManager on Android TV
// (../android/src/main/java/tv/highsea/discovery/HighseaDiscoveryModule.kt, docs/plans/android-tv.md
// › Discovery): start, stop, and the servers and states it sends as it goes. Where the module is
// missing, browsing fails at once, as on the web (./discovery.web.ts). `requireOptionalNativeModule`
// is "the same as `requireNativeModule`, but returns `null` when the module cannot be found instead
// of throwing" (expo-modules-core's requireNativeModule.d.ts).
import { type EventSubscription, requireOptionalNativeModule } from 'expo-modules-core'

export type Found = { id: string; name: string; host: string; port: number }
export type BrowseState = { state: 'browsing' | 'refused' | 'failed'; message?: string }

type Native = {
  start(): void
  stop(): void
  addListener(event: 'onFound', listener: (f: Found) => void): EventSubscription
  addListener(event: 'onState', listener: (s: BrowseState) => void): EventSubscription
}

const native = requireOptionalNativeModule<Native>('HighseaDiscovery')

/** Browses until the returned function is called. */
export function browse(on: { found: (f: Found) => void; state: (s: BrowseState) => void }) {
  if (!native) {
    on.state({ state: 'failed' })
    return () => {}
  }
  const a = native.addListener('onFound', on.found)
  const b = native.addListener('onState', on.state)
  native.start()
  return () => {
    native.stop()
    a.remove()
    b.remove()
  }
}
