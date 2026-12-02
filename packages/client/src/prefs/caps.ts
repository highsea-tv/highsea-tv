// SPDX-License-Identifier: AGPL-3.0-only
// The person's quality caps (client-settings.md › Playback), on their own so the player's Quality
// menu (../quality) and the mock read them without Settings' hooks.
import type { Preferences } from '@highsea-tv/api-contract'

export type QualityCap = Preferences['values']['playback.qualityHome']

/** The caps, highest first, with the picture each allows (`capOf` in the server's keys). */
export const QUALITY_CAPS: readonly { value: QualityCap; height: number | null }[] = [
  { value: 'original', height: null },
  { value: '20', height: 1080 },
  { value: '8', height: 1080 },
  { value: '4', height: 720 },
  { value: '2', height: 480 },
]
