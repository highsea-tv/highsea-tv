// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu's model (HT-155, @highsea-tv/client/quality): which choices a play is
// offered under a ceiling, what the stream playing now is from its decision, and the words, named
// as Settings › Playback names its caps.
import { describe, expect, test } from 'bun:test'
import type { PlaybackDecision } from '@highsea-tv/api-contract'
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
    const n = qualityNow(decision({ action: 'copy' }), v)
    expect(n).toEqual({ kind: 'original', quality: '4K HDR', lighter: false })
    expect(words.now(n)).toBe('Playing the original, 4K HDR.')
  })

  test('a transcode by its picture and bitrate, and why', () => {
    expect(words.now(qualityNow(sent(1080, 8, [QUALITY_REASONS.away]), v))).toBe(
      'Playing 1080p at 8 Mbit/s. That’s the most this server sends away from home.',
    )
    expect(words.now(qualityNow(sent(720, 4, [QUALITY_REASONS.mobile]), v))).toBe(
      'Playing 720p at 4 Mbit/s. Lower on mobile data, so it starts sooner and uses less.',
    )
    // chosen by hand: no reason to give
    expect(words.now(qualityNow(sent(480, 2, [QUALITY_REASONS.chosen]), v))).toBe(
      'Playing 480p at 2 Mbit/s.',
    )
  })

  test('a lighter version, when one is used', () => {
    expect(
      words.now(qualityNow(sent(1080, 8, [QUALITY_REASONS.away, QUALITY_REASONS.lighter]), v)),
    ).toBe(
      'Playing 1080p at 8 Mbit/s. That’s the most this server sends away from home. It’s made from a lighter version of this film, which is quicker to send.',
    )
    expect(words.now(qualityNow(decision({ action: 'copy' }, [QUALITY_REASONS.lighter]), v))).toBe(
      'Playing a lighter version of this film, as it is.',
    )
  })

  test('nothing before a session, or when nothing plays', () => {
    expect(qualityNow(null, v)).toBeNull()
    expect(qualityNow(decision(null, [], 'unplayable'), v)).toBeNull()
    expect(words.now(null)).toBe('Starting again from here.')
  })
})
