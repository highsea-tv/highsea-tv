// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu's model (@highsea-tv/client/quality): which choices a play is offered
// under a ceiling (the mock's, as the runtime's), what the stream playing now is from its session,
// and the words, named as Settings › Playback names its caps.
import { describe, expect, test } from 'bun:test'
import type { PlaybackDecision, PlaySession } from '@highsea-tv/api-contract'
import { playbackOptions } from '@highsea-tv/client/prefs'
import {
  capCeiling,
  createQualityText,
  QUALITY_CHOICES,
  QUALITY_REASONS,
  qualityChoices,
  qualityNow,
} from '@highsea-tv/client/quality'

const words = createQualityText('en', playbackOptions('en').quality)
const AWAY = { mbps: 8, height: 1080 }

const decision = (
  video: PlaybackDecision['video'],
  codes: string[] = [],
  method: PlaybackDecision['method'] = video?.action === 'transcode' ? 'transcode' : 'direct-play',
): PlaybackDecision => ({
  method,
  container: 'mkv',
  video,
  audio: null,
  subtitle: null,
  bitrate: 28_000_000,
  reasons: codes.map((code) => ({ kind: 'warning', code, message: code })),
})
const sent = (height: number, mbps: number, codes: string[] = []) =>
  decision(
    { action: 'transcode', codec: 'h264', height, bitrate: mbps * 1_000_000, toSdr: false },
    codes,
  )
/** A session of the decision, away from home under `ceiling` Mbit/s, or at home. */
const session = (
  d: PlaybackDecision,
  ceiling: number | null = null,
): Pick<PlaySession, 'decision' | 'quality'> => ({
  decision: d,
  quality: { choice: 'auto', offered: ['auto'], ceilingMbps: ceiling, original: true },
})

describe('the choices', () => {
  test('are Automatic, Original and Settings’ caps, highest first, all offered at home', () => {
    expect(QUALITY_CHOICES).toEqual(['auto', 'original', '20', '8', '4', '2'])
    expect(qualityChoices(null)).toEqual([...QUALITY_CHOICES])
  })

  test('away, only those at or under the ceiling, and never the original', () => {
    expect(qualityChoices(AWAY)).toEqual(['auto', '8', '4', '2'])
    expect(qualityChoices({ mbps: 4, height: 720 })).toEqual(['auto', '4', '2'])
  })

  test('keep the current choice, so the failed state’s original shows marked', () => {
    expect(qualityChoices(AWAY, 'original')).toEqual(['auto', 'original', '8', '4', '2'])
  })

  test('leave out a cap the film is already under: it would send it as it is', () => {
    expect(qualityChoices(null, 'auto', { mbps: 6, height: 1080 })).toEqual([
      'auto',
      'original',
      '4',
      '2',
    ])
    // a 4K film under 20 Mbps is still made 1080p by it
    expect(qualityChoices(null, 'auto', { mbps: 15, height: 2160 })).toContain('20')
  })

  test('each cap allows the picture Settings › Playback names', () => {
    expect(capCeiling('original')).toBeNull()
    expect(capCeiling('20')).toEqual({ mbps: 20, height: 1080 })
    expect(capCeiling('4')).toEqual({ mbps: 4, height: 720 })
    expect(capCeiling('2')).toEqual({ mbps: 2, height: 480 })
  })

  test('are named as Settings names them, with Automatic first', () => {
    expect(QUALITY_CHOICES.map(words.label)).toEqual([
      'Automatic',
      'Original',
      '20 Mbit/s · 1080p',
      '8 Mbit/s · 1080p',
      '4 Mbit/s · 720p',
      '2 Mbit/s · 480p',
    ])
  })
})

describe('what plays now', () => {
  const v = { quality: '4K HDR', label: 'Ultra HD' }

  test('the original as it is, by its file’s quality', () => {
    const n = qualityNow(session(decision({ action: 'copy' })), v)
    expect(n).toEqual({ kind: 'original', quality: '4K HDR', lighter: false, fits: false })
    expect(words.now(n)).toBe('Playing the original, 4K HDR.')
  })

  test('a transcode by its picture and bitrate, and why', () => {
    // at the ceiling away, chosen by nobody: the ceiling holds it
    expect(words.now(qualityNow(session(sent(1080, 8, ['bitrate.over']), 8), v))).toBe(
      'Playing 1080p at 8 Mbit/s. That’s the most this server sends away from home.',
    )
    expect(words.now(qualityNow(session(sent(720, 4, [QUALITY_REASONS.mobile]), 8), v))).toBe(
      'Playing 720p at 4 Mbit/s. Lower on mobile data, so it starts sooner and uses less.',
    )
    // chosen by hand: no reason to give
    expect(words.now(qualityNow(session(sent(480, 2, [QUALITY_REASONS.chosen]), 8), v))).toBe(
      'Playing 480p at 2 Mbit/s.',
    )
    // at home, a transcode the device needs has no ceiling to name
    expect(words.now(qualityNow(session(sent(1080, 12)), v))).toBe('Playing 1080p at 12 Mbit/s.')
  })

  test('held by the device’s cap, or a version that fits it at home: it says it fits (HT-162)', () => {
    // away with No limit, a phone's cap holds Automatic to 1080p at 8
    expect(words.now(qualityNow(session(sent(1080, 8, [QUALITY_REASONS.device])), v))).toBe(
      'Playing 1080p at 8 Mbit/s. Fits this device.',
    )
    // under the server's 20 Mbit/s ceiling, the device's 8 is what held it, not the ceiling
    expect(words.now(qualityNow(session(sent(1080, 8, [QUALITY_REASONS.device]), 20), v))).toBe(
      'Playing 1080p at 8 Mbit/s. Fits this device.',
    )
    // at home, the 1080p version beside the 4K, as it is
    const home = qualityNow(session(decision({ action: 'copy' }, [QUALITY_REASONS.fits])), {
      quality: '1080p',
      label: '1080p',
    })
    expect(home).toEqual({ kind: 'original', quality: '1080p', lighter: false, fits: true })
    expect(words.now(home)).toBe('Playing the original, 1080p. Fits this device.')
  })

  test('a lighter version, when one is used', () => {
    expect(words.now(qualityNow(session(sent(1080, 8, [QUALITY_REASONS.lighter]), 8), v))).toBe(
      'Playing 1080p at 8 Mbit/s. That’s the most this server sends away from home. It’s made from a lighter version of this film, which is quicker to send.',
    )
    expect(
      words.now(qualityNow(session(decision({ action: 'copy' }, [QUALITY_REASONS.asIs]), 8), v)),
    ).toBe('Playing a lighter version of this film, as it is.')
  })

  test('nothing before a session, or when nothing plays', () => {
    expect(qualityNow(null, v)).toBeNull()
    expect(qualityNow(session(decision(null, [], 'unplayable')), v)).toBeNull()
    expect(words.now(null)).toBe('Starting again from here.')
  })
})

describe('the reasons', () => {
  test('are the server’s codes, as @highsea-tv/stream names them', () => {
    expect(QUALITY_REASONS).toEqual({
      mobile: 'ceiling.mobile',
      chosen: 'ceiling.chosen',
      device: 'ceiling.device',
      fits: 'version.device',
      original: 'ceiling.original',
      lighter: 'version.lighter',
      asIs: 'version.asIs',
    })
  })
})
