// SPDX-License-Identifier: AGPL-3.0-only
// The ceiling a play meets (streaming-quality.md, part 1a): at home the person's own cap alone;
// away the remote ceiling, on mobile data its own ceiling under it, and the person's cap under
// both, the lowest winning each part on its own, and the limit named for the reasons and the log.
// Part 1b: a quality chosen in the player, under each ceiling, and the choices its menu offers.
// HT-162: the cap for the kind of device playing, Automatic's only and away only.
import { describe, expect, test } from 'bun:test'
import type { CeilingSource } from '@highsea-tv/stream/decision'
import { ceilingFor, DEVICE_CAPS, deviceCap, qualityOffered } from '../src/playback.ts'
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

describe('caps per device (HT-162)', () => {
  test('the table: a phone and the web on a phone-sized screen 1080p at 8, a tablet 1080p at 20', () => {
    expect(DEVICE_CAPS).toEqual({
      phone: { bitrate: 8_000_000, height: 1080 },
      'web-small': { bitrate: 8_000_000, height: 1080 },
      tablet: { bitrate: 20_000_000, height: 1080 },
    })
    // a TV, the desktop app, the web on a larger screen, an unknown kind or none: no cap
    for (const d of ['tv', 'desktop', 'web-large', 'fridge', 'constructor', '', undefined, null])
      expect(deviceCap(d)).toBeNull()
  })

  type Place = 'home' | 'away' | 'mobile'
  type Row = [string, Place, number | null, number | null, number | null, CeilingSource | null]
  // the kind of device, where, the remote ceiling (Mbps; 20 is 4K): Automatic's bitrate, its
  // picture and the limit named. A tie is the other limit's; the device's only when it's lower
  const automatic: Row[] = [
    // a phone
    ['phone', 'home', 8, null, null, null],
    ['phone', 'home', null, null, null, null],
    ['phone', 'away', 8, 8, 1080, 'remote'],
    ['phone', 'away', 20, 8, 1080, 'device'],
    ['phone', 'away', null, 8, 1080, 'device'],
    ['phone', 'away', 4, 4, 720, 'remote'],
    ['phone', 'mobile', 8, 4, 720, 'mobile'],
    ['phone', 'mobile', null, 4, 720, 'mobile'],
    // the web on a phone-sized screen, the same
    ['web-small', 'away', 20, 8, 1080, 'device'],
    ['web-small', 'home', 20, null, null, null],
    // a tablet: its picture holds under a 4K ceiling, its bits only past 20
    ['tablet', 'home', null, null, null, null],
    ['tablet', 'away', 8, 8, 1080, 'remote'],
    ['tablet', 'away', 20, 20, 1080, 'device'],
    ['tablet', 'away', 40, 20, 1080, 'device'],
    ['tablet', 'away', null, 20, 1080, 'device'],
    ['tablet', 'mobile', 8, 4, 720, 'mobile'],
    // none for the rest: as before
    ...(['tv', 'desktop', 'web-large', 'unknown'] as const).flatMap((d): Row[] => [
      [d, 'home', 8, null, null, null],
      [d, 'away', 8, 8, 1080, 'remote'],
      [d, 'away', 40, 40, 2160, 'remote'],
      [d, 'away', null, null, null, null],
      [d, 'mobile', 8, 4, 720, 'mobile'],
    ]),
  ]

  test('Automatic: at home nothing, away the lowest of the ceilings and the device’s cap', () => {
    for (const [device, place, remote, bitrate, height, from] of automatic) {
      const got = ceilingFor({
        away: place !== 'home',
        remote: remote === null ? null : mbps(remote),
        mobile: place === 'mobile' ? MOBILE : null,
        person: null,
        device: deviceCap(device),
      })
      expect([
        device,
        place,
        remote,
        got.ceiling?.bitrate ?? null,
        got.ceiling?.height ?? null,
        got.from,
      ]).toEqual([
        device,
        place,
        remote,
        bitrate === null ? null : bitrate * 1_000_000,
        height,
        from,
      ])
    }
  })

  test('the person’s own cap away still holds under it, and is named when it’s the lowest', () => {
    const phone = deviceCap('phone')
    expect(
      ceilingFor({ away: true, remote: null, mobile: null, person: mbps(4), device: phone }),
    ).toEqual({
      ceiling: { bitrate: 4_000_000, height: 720 },
      from: 'person',
    })
    expect(
      ceilingFor({ away: true, remote: null, mobile: null, person: mbps(20), device: phone }),
    ).toEqual({
      ceiling: { bitrate: 8_000_000, height: 1080 },
      from: 'device',
    })
  })

  test('a choice in the player isn’t held by it: up to the remote ceiling, as part 1b built it', () => {
    const cases: [
      string,
      number | null,
      '20' | '8' | 'original',
      number | null,
      CeilingSource | null,
    ][] = [
      ['phone', 20, '20', 20, 'chosen'],
      ['phone', null, '20', 20, 'chosen'],
      ['phone', 8, '20', 8, 'remote'],
      ['tablet', null, '20', 20, 'chosen'],
      ['phone', 20, 'original', 20, 'remote'],
      ['phone', null, 'original', null, null],
    ]
    for (const [device, remote, choice, bitrate, from] of cases) {
      const got = ceilingFor({
        away: true,
        remote: remote === null ? null : mbps(remote),
        mobile: null,
        person: null,
        choice,
        device: deviceCap(device),
      })
      expect([device, remote, choice, got.ceiling?.bitrate ?? null, got.from]).toEqual([
        device,
        remote,
        choice,
        bitrate === null ? null : bitrate * 1_000_000,
        from,
      ])
    }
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
