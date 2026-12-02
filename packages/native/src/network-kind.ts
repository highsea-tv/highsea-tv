// SPDX-License-Identifier: AGPL-3.0-only
// The connection a phone is on, for its play request (streaming-quality.md, part 1a): away from
// home, a play on mobile data is sent at Settings › Playback's lower ceiling. Read from
// expo-network's `getNetworkStateAsync()`, whose `type` is a `NetworkStateType`: on iOS `CELLULAR`,
// `WIFI`, `ETHERNET`, or `NONE` and `UNKNOWN` when it can't tell
// (https://docs.expo.dev/versions/latest/sdk/network/#networkstatetype). Apple's own `NWPath`
// also knows `isExpensive` (a Personal Hotspot) and `isConstrained` (Low Data Mode), which
// expo-network doesn't expose, so a phone on another phone's hotspot counts as Wi-Fi.
import type { NetworkKind } from '@highsea-tv/api-contract'

/** expo-network's type as the play request names it; nothing when the phone can't tell. */
export function networkKind(type: string | undefined): NetworkKind | undefined {
  switch (type) {
    case 'CELLULAR':
      return 'cellular'
    case 'WIFI':
      return 'wifi'
    case 'ETHERNET':
      return 'ethernet'
    case undefined:
    case 'NONE':
    case 'UNKNOWN':
      return undefined
    default:
      return 'other'
  }
}
