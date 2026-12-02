// SPDX-License-Identifier: AGPL-3.0-only
// The ceiling a play meets (streaming-quality.md, part 1a): at home the person's own cap alone;
// away the remote ceiling, on mobile data its own ceiling under it, and the person's cap under
// both, the lowest winning each part on its own, and the limit named for the reasons and the log.
import { describe, expect, test } from 'bun:test'
import type { CeilingSource } from '@highsea-tv/stream/decision'
import { ceilingFor } from '../src/playback.ts'
import { ceilingOf, defaultPlaybackSettings } from '../src/playback-settings.ts'

const mbps = (n: number) => ceilingOf(n as 4)
const REMOTE = mbps(8)
const MOBILE = mbps(4)

describe('the ceiling a play meets', () => {
  test('at home: only the person’s own cap, whatever the network', () => {
    expect(ceilingFor({ away: false, remote: REMOTE, mobile: MOBILE, person: null })).toEqual({
      ceiling: null,
      from: null,
    })
    expect(ceilingFor({ away: false, remote: REMOTE, mobile: null, person: mbps(2) })).toEqual({
      ceiling: { bitrate: 2_000_000, height: 480 },
      from: 'person',
    })
  })

  test('away: the remote ceiling, 8 Mbps at 1080p by default', () => {
    expect(ceilingFor({ away: true, remote: REMOTE, mobile: null, person: null })).toEqual({
      ceiling: { bitrate: 8_000_000, height: 1080 },
      from: 'remote',
    })
  })

  test('on mobile data: 4 Mbps at 720p by default, laid under the remote ceiling', () => {
    expect(defaultPlaybackSettings('/d').mobileMaxMbps).toBe(4)
    expect(ceilingFor({ away: true, remote: REMOTE, mobile: MOBILE, person: null })).toEqual({
      ceiling: { bitrate: 4_000_000, height: 720 },
      from: 'mobile',
    })
    // a mobile ceiling above the remote one never raises it
    expect(ceilingFor({ away: true, remote: mbps(4), mobile: mbps(8), person: null })).toEqual({
      ceiling: { bitrate: 4_000_000, height: 720 },
      from: 'remote',
    })
    // no remote ceiling: the mobile one alone
    expect(ceilingFor({ away: true, remote: null, mobile: MOBILE, person: null })).toEqual({
      ceiling: { bitrate: 4_000_000, height: 720 },
      from: 'mobile',
    })
  })

  test('the lowest wins, each part on its own; on a tie the mobile ceiling is named', () => {
    const cases: [number | null, number | null, number | null, number, CeilingSource][] = [
      // remote, mobile, person: the bitrate and the limit named
      [8, 4, 2, 2, 'person'],
      [8, 4, 4, 4, 'mobile'],
      [8, 4, 8, 4, 'mobile'],
      [8, 4, 20, 4, 'mobile'],
      [4, 8, 20, 4, 'remote'],
      [8, null, 2, 2, 'person'],
      [null, null, 2, 2, 'person'],
      [40, 2, 20, 2, 'mobile'],
    ]
    for (const [remote, mobile, person, bitrate, from] of cases) {
      const got = ceilingFor({
        away: true,
        remote: remote === null ? null : mbps(remote),
        mobile: mobile === null ? null : mbps(mobile),
        person: person === null ? null : mbps(person),
      })
      expect([got.ceiling?.bitrate, got.from]).toEqual([bitrate * 1_000_000, from])
    }
  })

  test('nothing set away: no ceiling', () => {
    expect(ceilingFor({ away: true, remote: null, mobile: null, person: null })).toEqual({
      ceiling: null,
      from: null,
    })
  })

  test('each ceiling’s picture: 2 at 480p, 4 at 720p, 8 and 12 at 1080p, 20 and 40 at 4K', () => {
    expect([2, 4, 8, 12, 20, 40].map((n) => mbps(n)?.height)).toEqual([
      480, 720, 1080, 1080, 2160, 2160,
    ])
    expect(ceilingOf(null)).toBeNull()
  })
})
