// SPDX-License-Identifier: AGPL-3.0-only
// The person's sound and subtitle found in another version by what they are (track-match.ts).
import { describe, expect, test } from 'bun:test'
import type { AudioInfo } from '@highsea-tv/media/shared'
import { matchAudio, matchSubtitle, type SubtitleFacts } from '../src/track-match.ts'

const audio = (index: number, a: Partial<AudioInfo>): AudioInfo => ({
  index,
  codec: 'aac',
  codecTag: null,
  profile: null,
  channels: 2,
  layout: null,
  language: 'eng',
  title: null,
  default: false,
  bitrate: 0,
  ...a,
})

const sub = (id: string, t: Partial<SubtitleFacts>): SubtitleFacts => ({
  id,
  language: 'en',
  forced: false,
  hi: false,
  format: 'subrip',
  commentary: false,
  ...t,
})

describe('the sound', () => {
  test('the same language and kind, then the same codec and channels', () => {
    const want = audio(1, { codec: 'ac3', channels: 6 })
    const tracks = [
      audio(1, { language: 'fre', codec: 'ac3', channels: 6 }),
      audio(2, { title: 'Director’s commentary' }),
      audio(3, { codec: 'aac', channels: 2, default: true }),
      audio(4, { codec: 'ac3', channels: 6 }),
    ]
    expect(matchAudio(want, tracks)).toBe(4)
    // a commentary finds a commentary, never the film's sound
    expect(matchAudio(audio(5, { title: 'Commentary' }), tracks)).toBe(2)
    // an ISO 639-2 tag and its 639-1 form are the same language
    expect(matchAudio(audio(1, { language: 'en' }), [audio(7, { language: 'eng' })])).toBe(7)
  })

  test('none in the language: no match', () => {
    expect(matchAudio(audio(1, {}), [audio(1, { language: 'ger' })])).toBeNull()
  })
})

describe('the subtitle', () => {
  test('the same language, forced, SDH and commentary; text over a picture', () => {
    const tracks = [
      sub('a', { forced: true }),
      sub('b', { hi: true }),
      sub('c', { format: 'hdmv_pgs_subtitle' }),
      sub('d', { format: 'subrip' }),
    ]
    expect(matchSubtitle(sub('x', { format: 'hdmv_pgs_subtitle' }), tracks)).toBe('c')
    expect(matchSubtitle(sub('x', { format: 'ass' }), tracks)).toBe('d')
    expect(matchSubtitle(sub('x', { forced: true }), tracks)).toBe('a')
    expect(matchSubtitle(sub('x', { hi: true }), tracks)).toBe('b')
    expect(matchSubtitle(sub('x', { commentary: true }), tracks)).toBeNull()
    expect(matchSubtitle(sub('x', { language: 'fr' }), tracks)).toBeNull()
  })
})
