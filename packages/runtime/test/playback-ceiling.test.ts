// SPDX-License-Identifier: AGPL-3.0-only
// The ceiling a play meets (streaming-quality.md, part 1a): at home the person's own cap alone;
// away the remote ceiling, on mobile data its own ceiling under it, and the person's cap under
// both, the lowest winning each part on its own, and the limit named for the reasons and the log.
// Part 1b: a quality chosen in the player, under each ceiling, and the choices its menu offers.
import { describe, expect, test } from 'bun:test'
import type { CeilingSource } from '@highsea-tv/stream/decision'
import { ceilingFor, qualityOffered } from '../src/playback.ts'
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

describe('a quality chosen in the player (part 1b)', () => {
  const play = (o: Partial<Parameters<typeof ceilingFor>[0]>) =>
    ceilingFor({ away: true, remote: REMOTE, mobile: null, person: null, ...o })

  test('Automatic is the route’s, as before', () => {
    expect(play({ choice: 'auto', mobile: MOBILE, person: mbps(2) })).toEqual(
      play({ mobile: MOBILE, person: mbps(2) }),
    )
  })

  test('a cap lowers what’s sent, under every ceiling, and never raises it past the remote one', () => {
    const cases: [boolean, number | null, '20' | '8' | '4' | '2', number | null, CeilingSource][] =
      [
        // away, the remote ceiling, the choice: the bitrate and the limit named
        [true, 8, '20', 8, 'remote'],
        [true, 8, '8', 8, 'chosen'],
        [true, 8, '4', 4, 'chosen'],
        [true, 8, '2', 2, 'chosen'],
        [true, 4, '8', 4, 'remote'],
        [true, 40, '20', 20, 'chosen'],
        [true, null, '20', 20, 'chosen'],
        // at home there's no remote ceiling: the choice alone
        [false, 8, '20', 20, 'chosen'],
        [false, 8, '2', 2, 'chosen'],
      ]
    for (const [away, remote, choice, bitrate, from] of cases) {
      const got = play({ away, remote: remote === null ? null : mbps(remote), choice })
      expect([away, remote, choice, got.ceiling?.bitrate, got.from]).toEqual([
        away,
        remote,
        choice,
        bitrate === null ? undefined : bitrate * 1_000_000,
        from,
      ])
    }
  })

  test('a cap’s picture is laid under the remote one’s too: 20 Mbps is 1080p', () => {
    expect(play({ remote: mbps(40), choice: '20' }).ceiling).toEqual({
      bitrate: 20_000_000,
      height: 1080,
    })
    expect(play({ remote: mbps(4), choice: '20' }).ceiling).toEqual({
      bitrate: 4_000_000,
      height: 720,
    })
  })

  test('a choice stands in for the person’s own cap and for Automatic on mobile data', () => {
    // their own cap of 2 Mbps and mobile data's 4: choosing 8 sends 8, the remote ceiling's most
    expect(play({ person: mbps(2), mobile: MOBILE, choice: '8' })).toEqual({
      ceiling: { bitrate: 8_000_000, height: 1080 },
      from: 'chosen',
    })
    // at home their own cap stands back for this play too
    expect(play({ away: false, person: mbps(2), choice: '8' }).ceiling?.bitrate).toBe(8_000_000)
  })

  test('Original: the file at home; away the remote ceiling, past it only with every slot held', () => {
    expect(play({ away: false, person: mbps(2), choice: 'original' })).toEqual({
      ceiling: null,
      from: null,
    })
    expect(play({ choice: 'original' })).toEqual({ ceiling: REMOTE, from: 'remote' })
    expect(play({ choice: 'original', mobile: MOBILE, person: mbps(2) })).toEqual({
      ceiling: REMOTE,
      from: 'remote',
    })
    expect(play({ choice: 'original', full: true })).toEqual({ ceiling: null, from: 'original' })
    // a full house changes nothing for any other choice
    expect(play({ choice: '4', full: true }).from).toBe('chosen')
    expect(play({ full: true }).from).toBe('remote')
  })

  test('with No limit away there’s no ceiling to go past, so a full house says nothing of it', () => {
    expect(play({ choice: 'original', remote: null, full: true })).toEqual({
      ceiling: null,
      from: null,
    })
  })
})

describe('the choices the Quality menu offers', () => {
  const big = { bitrate: 28_000_000, height: 2160 }

  test('at home: every choice for a film over them all', () => {
    expect(qualityOffered({ remote: null, file: big, current: 'auto' })).toEqual([
      'auto',
      'original',
      '20',
      '8',
      '4',
      '2',
    ])
  })

  test('away: Automatic and the caps at or under the remote ceiling, no original', () => {
    expect(qualityOffered({ remote: REMOTE, file: big, current: 'auto' })).toEqual([
      'auto',
      '8',
      '4',
      '2',
    ])
    expect(qualityOffered({ remote: mbps(4), file: big, current: 'auto' })).toEqual([
      'auto',
      '4',
      '2',
    ])
    expect(qualityOffered({ remote: mbps(40), file: big, current: 'auto' })).toEqual([
      'auto',
      '20',
      '8',
      '4',
      '2',
    ])
  })

  test('a cap the film is already under is left out: it would send the film as it is', () => {
    // 1080p at 6 Mbps: 20 and 8 at 1080p send it as it is
    const small = { bitrate: 6_000_000, height: 1080 }
    expect(qualityOffered({ remote: null, file: small, current: 'auto' })).toEqual([
      'auto',
      'original',
      '4',
      '2',
    ])
    // 4K at 15 Mbps: 20 Mbps still makes it 1080p, so it's offered
    expect(
      qualityOffered({
        remote: null,
        file: { bitrate: 15_000_000, height: 2160 },
        current: 'auto',
      }),
    ).toContain('20')
    // a length the probe didn't know hides nothing
    expect(
      qualityOffered({ remote: null, file: { bitrate: null, height: 1080 }, current: 'auto' }),
    ).toHaveLength(6)
  })

  test('the choice the session was sent by always shows: Original after the full house’s offer', () => {
    expect(qualityOffered({ remote: REMOTE, file: big, current: 'original' })).toEqual([
      'auto',
      'original',
      '8',
      '4',
      '2',
    ])
  })
})
