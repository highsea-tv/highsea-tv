// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test'
import { unparsable } from '@highsea-tv/i18n'
import {
  chooseVersion,
  decide,
  fittingVersion,
  type Method,
  STEREO_BELOW,
  streamMessages,
} from '../src/decision/index.ts'
import { BUILT_IN, builtIn, type DeviceProfile, withReport } from '../src/profiles/index.ts'
import { FILES, type FileName } from './files.ts'

const profile = (id: string) => builtIn(id) as DeviceProfile
const codes = (d: { reasons: { code: string }[] }) => d.reasons.map((r) => r.code)

// Exit criterion 2: every built-in profile against every kind of file, with the method each
// should get. Chrome and Firefox share MDN's lists; Chrome on a Mac adds HEVC; Safari takes
// AC-3 and E-AC-3 and HEVC tagged hvc1, and no Opus. The iPhone and Apple TV apps (AVPlayer) answer
// as Safari does for every file here: the one WebM file has Opus, which neither plays, so both
// transcode it.
const MATRIX: Record<FileName, Record<string, Method>> = {
  'mp4-h264-aac': {
    'web-chromium': 'direct-play',
    'web-chromium-macos': 'direct-play',
    'web-firefox': 'direct-play',
    'web-safari': 'direct-play',
    'desktop-macos': 'direct-play',
    'desktop-windows': 'direct-play',
    'desktop-linux': 'direct-play',
    ios: 'direct-play',
    tvos: 'direct-play',
  },
  'mkv-h264-ac3-srt': {
    'web-chromium': 'direct-stream',
    'web-chromium-macos': 'direct-stream',
    'web-firefox': 'direct-stream',
    'web-safari': 'direct-stream',
    'desktop-macos': 'direct-stream',
    'desktop-windows': 'direct-stream',
    'desktop-linux': 'direct-stream',
    ios: 'direct-stream',
    tvos: 'direct-stream',
  },
  'mkv-hevc-hdr10-truehd-pgs': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'transcode',
    'web-firefox': 'transcode',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'mp4-hevc-hev1': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'direct-play',
    'web-firefox': 'transcode',
    'web-safari': 'direct-stream',
    'desktop-macos': 'direct-stream',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'direct-stream',
    tvos: 'direct-stream',
  },
  'mp4-dv5': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'transcode',
    'web-firefox': 'transcode',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'mkv-dv81': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'transcode',
    'web-firefox': 'transcode',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'webm-vp9-opus': {
    'web-chromium': 'direct-play',
    'web-chromium-macos': 'direct-play',
    'web-firefox': 'direct-play',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'direct-play',
    'desktop-linux': 'direct-play',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'mkv-av1-opus': {
    'web-chromium': 'direct-stream',
    'web-chromium-macos': 'direct-stream',
    'web-firefox': 'direct-stream',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'direct-stream',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'mkv-h264-hi10p': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'transcode',
    'web-firefox': 'transcode',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'avi-mpeg4-mp3': {
    'web-chromium': 'transcode',
    'web-chromium-macos': 'transcode',
    'web-firefox': 'transcode',
    'web-safari': 'transcode',
    'desktop-macos': 'transcode',
    'desktop-windows': 'transcode',
    'desktop-linux': 'transcode',
    ios: 'transcode',
    tvos: 'transcode',
  },
  'mkv-h264-dts': {
    'web-chromium': 'direct-stream',
    'web-chromium-macos': 'direct-stream',
    'web-firefox': 'direct-stream',
    'web-safari': 'direct-stream',
    'desktop-macos': 'direct-stream',
    'desktop-windows': 'direct-stream',
    'desktop-linux': 'direct-stream',
    ios: 'direct-stream',
    tvos: 'direct-stream',
  },
}

describe('the matrix', () => {
  test('covers every built-in profile', () => {
    for (const row of Object.values(MATRIX))
      expect(Object.keys(row).sort()).toEqual(BUILT_IN.map((p) => p.id).sort())
  })
  for (const [name, row] of Object.entries(MATRIX))
    for (const [id, method] of Object.entries(row))
      test(`${name} on ${id}: ${method}`, () => {
        const d = decide({ file: FILES[name as FileName], profile: profile(id) })
        expect(d.method).toBe(method)
        // every decision says why, and ends with its method
        expect(d.reasons.length).toBeGreaterThan(1)
        expect(d.reasons.at(-1)?.code).toStartWith('method.')
      })
})

describe('the plans', () => {
  test('direct play copies everything', () => {
    const d = decide({ file: FILES['mp4-h264-aac'], profile: profile('web-firefox') })
    expect(d).toMatchObject({
      container: 'mp4',
      video: { action: 'copy' },
      audio: { index: 1, action: 'copy' },
    })
    expect(d.bitrate).toBe(6_000_000)
  })

  test('direct stream copies the picture and makes AC-3 into AAC for Chrome, keeping 5.1', () => {
    const d = decide({ file: FILES['mkv-h264-ac3-srt'], profile: profile('web-chromium') })
    expect(d.video).toEqual({ action: 'copy' })
    expect(d.audio).toEqual({
      index: 1,
      action: 'transcode',
      codec: 'aac',
      channels: 6,
      bitrate: 384_000,
    })
    expect(codes(d)).toContain('container.unsupported')
    expect(codes(d)).toContain('audio.codec')
  })

  test('Safari copies AC-3 into the stream', () => {
    const d = decide({ file: FILES['mkv-h264-ac3-srt'], profile: profile('web-safari') })
    expect(d.audio).toEqual({ index: 1, action: 'copy' })
  })

  test('Safari takes HEVC tagged hev1 only once it is remuxed', () => {
    const d = decide({ file: FILES['mp4-hevc-hev1'], profile: profile('web-safari') })
    expect(codes(d)).toContain('video.tag')
    expect(d.video).toEqual({ action: 'copy' })
  })

  test('an HDR film on a client without HDR is made into SDR, and says the colours suffer', () => {
    const d = decide({
      file: FILES['mkv-hevc-hdr10-truehd-pgs'],
      profile: profile('web-chromium-macos'),
    })
    expect(d.video).toMatchObject({ action: 'transcode', codec: 'h264', height: 2160, toSdr: true })
    expect(codes(d)).toContain('hdr.unsupported')
    expect(codes(d)).toContain('hdr.washedOut')
    const mapped = decide({
      file: FILES['mkv-hevc-hdr10-truehd-pgs'],
      profile: profile('web-chromium-macos'),
      server: { burnIn: false, toneMapping: true },
    })
    expect(codes(mapped)).not.toContain('hdr.washedOut')
    expect(codes(mapped)).toContain('hdr.toneMapped')
  })

  test('Dolby Vision 8.1 plays its HDR10 layer where HDR10 is shown, and profile 5 can’t', () => {
    const hdr10 = withReport(profile('web-chromium-macos'), {
      hdr: { formats: ['hdr10'], dolbyVision: [] },
    })
    const d81 = decide({ file: FILES['mkv-dv81'], profile: hdr10 })
    expect(d81.method).toBe('direct-stream')
    expect(codes(d81)).toContain('hdr.fallback')
    expect(decide({ file: FILES['mp4-dv5'], profile: hdr10 }).method).toBe('transcode')
  })

  test('a transcode makes TrueHD into AAC 5.1 and caps the picture at the ceiling', () => {
    const d = decide({
      file: FILES['mkv-hevc-hdr10-truehd-pgs'],
      profile: profile('web-chromium'),
      ceiling: { bitrate: 8_000_000, height: 1080 },
    })
    expect(d.video).toMatchObject({ height: 1080, bitrate: 8_000_000 })
    expect(d.audio).toEqual({
      index: 1,
      action: 'transcode',
      codec: 'aac',
      channels: 6,
      bitrate: 384_000,
    })
    expect(codes(d)).toContain('bitrate.over')
    expect(codes(d)).toContain('bitrate.height')
  })

  test('away from home, a file over the ceiling is transcoded even when the client plays it', () => {
    const d = decide({
      file: FILES['mp4-h264-aac'],
      profile: profile('web-safari'),
      ceiling: { bitrate: 4_000_000, height: 720 },
    })
    expect(d.method).toBe('transcode')
    expect(d.video).toMatchObject({ height: 720, bitrate: 4_000_000 })
    // the sound plays as it is, so it's copied into the stream
    expect(d.audio).toEqual({ index: 1, action: 'copy' })
  })

  test('a film 1920 wide and 800 high counts as 1080p', () => {
    const wide = { ...FILES['mp4-h264-aac'], info: { ...FILES['mp4-h264-aac'].info } }
    wide.info.video = { ...(wide.info.video as NonNullable<typeof wide.info.video>), height: 800 }
    expect(
      decide({
        file: wide,
        profile: profile('web-safari'),
        ceiling: { bitrate: null, height: 1080 },
      }).method,
    ).toBe('direct-play')
    expect(
      decide({
        file: wide,
        profile: profile('web-safari'),
        ceiling: { bitrate: null, height: 720 },
      }).method,
    ).toBe('transcode')
  })
})

describe('the picks', () => {
  test('a browser that can’t choose a file’s sound track gets the commentary put first', () => {
    const d = decide({
      file: FILES['mkv-h264-ac3-srt'],
      profile: profile('web-chromium'),
      audio: 2,
    })
    expect(d.audio).toEqual({ index: 2, action: 'copy' })
    expect(codes(d)).toContain('audio.track')
  })

  test('Safari chooses the track itself, so the file plays as it is', () => {
    const file = { ...FILES['mp4-h264-aac'] }
    file.info = {
      ...file.info,
      audio: [
        ...file.info.audio,
        { ...(file.info.audio[0] as (typeof file.info.audio)[0]), index: 2, default: false },
      ],
    }
    expect(decide({ file, profile: profile('web-safari'), audio: 2 }).method).toBe('direct-play')
    expect(decide({ file, profile: profile('web-chromium'), audio: 2 }).method).toBe(
      'direct-stream',
    )
  })

  test('text subtitles are sent alongside as WebVTT and don’t change the method', () => {
    const d = decide({
      file: FILES['mp4-h264-aac'],
      profile: profile('web-chromium'),
      subtitle: { kind: 'sidecar', id: 's1', format: 'srt' },
    })
    expect(d.method).toBe('direct-play')
    expect(d.subtitle).toEqual({
      pick: { kind: 'sidecar', id: 's1', format: 'srt' },
      delivery: 'external',
    })
  })

  test('ASS loses its styling, unless the server burns it in', () => {
    const d = decide({
      file: FILES['mkv-av1-opus'],
      profile: profile('web-chromium'),
      subtitle: { kind: 'embedded', index: 2 },
    })
    expect(d.subtitle?.delivery).toBe('external')
    expect(codes(d)).toContain('subtitle.styling')
    const burnt = decide({
      file: FILES['mkv-av1-opus'],
      profile: profile('web-chromium'),
      subtitle: { kind: 'embedded', index: 2 },
      server: { burnIn: true, toneMapping: false },
    })
    expect(burnt.method).toBe('transcode')
    expect(burnt.subtitle?.delivery).toBe('burn-in')
    expect(codes(burnt)).toContain('subtitle.burnIn')
    expect(codes(burnt)).not.toContain('subtitle.styling')
    // a sidecar's SRT is never burned in
    const srt = decide({
      file: FILES['mkv-av1-opus'],
      profile: profile('web-chromium'),
      subtitle: { kind: 'sidecar', id: 's1', format: 'srt' },
      server: { burnIn: true, toneMapping: false },
    })
    expect(srt.subtitle?.delivery).toBe('external')
  })

  test('PGS can’t be shown until the server burns it in, and then it forces a transcode', () => {
    const file = FILES['mkv-h264-ac3-srt']
    const pgs = {
      ...file,
      info: {
        ...file.info,
        subtitles: [
          {
            ...(file.info.subtitles[0] as (typeof file.info.subtitles)[0]),
            codec: 'hdmv_pgs_subtitle',
          },
        ],
      },
    }
    const now = decide({
      file: pgs,
      profile: profile('web-chromium'),
      subtitle: { kind: 'embedded', index: 3 },
    })
    expect(now.method).toBe('direct-stream')
    expect(now.subtitle?.delivery).toBe('unavailable')
    expect(codes(now)).toContain('subtitle.unavailable')
    const later = decide({
      file: pgs,
      profile: profile('web-chromium'),
      subtitle: { kind: 'embedded', index: 3 },
      server: { burnIn: true, toneMapping: true },
    })
    expect(later.method).toBe('transcode')
    expect(later.subtitle?.delivery).toBe('burn-in')
  })
})

describe('reported profiles', () => {
  test('a report replaces the lists it sends, widening Chrome to HEVC', () => {
    const report = withReport(profile('web-chromium'), {
      video: [
        { codec: 'h264', bitDepths: [8] },
        { codec: 'hevc', profiles: ['main'], bitDepths: [8] },
      ],
    })
    expect(decide({ file: FILES['mp4-hevc-hev1'], profile: report }).method).toBe('direct-play')
    expect(report.containers).toEqual(profile('web-chromium').containers)
  })

  test('and narrowing it', () => {
    const report = withReport(profile('web-chromium'), { containers: ['webm'] })
    expect(decide({ file: FILES['mp4-h264-aac'], profile: report }).method).toBe('direct-stream')
  })
})

// streaming-quality.md, part 1a: the ceilings away, on mobile data, and their sound
const AWAY = { bitrate: 8_000_000, height: 1080 }
const MOBILE = { bitrate: 4_000_000, height: 720 }
const HDR_4K = FILES['mkv-hevc-hdr10-truehd-pgs']

describe('on mobile data', () => {
  for (const p of BUILT_IN)
    test(`${p.id}: a 4K film is sent at 720p and 4 Mbps, and says it's for mobile data`, () => {
      const d = decide({ file: HDR_4K, profile: p, ceiling: MOBILE, ceilingFrom: 'mobile' })
      expect(d.method).toBe('transcode')
      expect(d.video).toMatchObject({ action: 'transcode', height: 720, bitrate: 4_000_000 })
      expect(d.reasons.find((r) => r.code === 'ceiling.mobile')?.message).toBe(
        'On mobile data, so it’s sent as 720p at 4 Mbps',
      )
    })

  test('the reason is the mobile ceiling’s alone: away, or under a person’s lower cap, it isn’t said', () => {
    const away = decide({
      file: HDR_4K,
      profile: profile('ios'),
      ceiling: AWAY,
      ceilingFrom: 'remote',
    })
    expect(codes(away)).not.toContain('ceiling.mobile')
    const person = decide({
      file: HDR_4K,
      profile: profile('ios'),
      ceiling: { bitrate: 2_000_000, height: 480 },
      ceilingFrom: 'person',
    })
    expect(codes(person)).not.toContain('ceiling.mobile')
  })

  test('a film under the mobile ceiling plays as it is', () => {
    const d = decide({
      file: FILES['mp4-hevc-hev1'],
      profile: profile('ios'),
      ceiling: { bitrate: 8_000_000, height: 1080 },
      ceilingFrom: 'mobile',
    })
    expect(d.method).toBe('direct-stream')
    expect(codes(d)).not.toContain('ceiling.mobile')
  })
})

// streaming-quality.md, part 1b: a quality chosen in the player, and the original past the ceiling
describe('a quality chosen in the player', () => {
  for (const p of BUILT_IN)
    test(`${p.id}: a choice that holds the stream down says it was chosen in the player`, () => {
      const d = decide({ file: HDR_4K, profile: p, ceiling: MOBILE, ceilingFrom: 'chosen' })
      expect(d.video).toMatchObject({ action: 'transcode', height: 720, bitrate: 4_000_000 })
      expect(d.reasons.find((r) => r.code === 'ceiling.chosen')).toEqual({
        kind: 'warning',
        code: 'ceiling.chosen',
        message: 'Chosen in the player',
      })
    })

  test('a chosen cap under 8 Mbps sends stereo, at home as away: it holds the stream down', () => {
    for (const ceiling of [MOBILE, { bitrate: 2_000_000, height: 480 }]) {
      const d = decide({ file: HDR_4K, profile: profile('ios'), ceiling, ceilingFrom: 'chosen' })
      expect(d.audio).toEqual({
        index: 1,
        action: 'transcode',
        codec: 'aac',
        channels: 2,
        bitrate: 128_000,
      })
      expect(codes(d)).toContain('audio.stereo')
    }
  })

  test('a choice the film is under says nothing: it plays as it is', () => {
    const d = decide({
      file: FILES['mp4-h264-aac'],
      profile: profile('ios'),
      ceiling: { bitrate: 20_000_000, height: 1080 },
      ceilingFrom: 'chosen',
    })
    expect(d.method).toBe('direct-play')
    expect(codes(d)).not.toContain('ceiling.chosen')
  })

  test('the original past the ceiling, every transcode in use, says so when it goes as it is', () => {
    const d = decide({
      file: FILES['mp4-hevc-hev1'],
      profile: profile('ios'),
      ceiling: null,
      ceilingFrom: 'original',
    })
    expect(d.method).toBe('direct-stream')
    expect(codes(d)).toContain('ceiling.original')
    // one that needs a transcode anyway (a picture the device can't play) doesn't say it; the
    // runtime decides that one again under the remote ceiling (playback-api.test.ts)
    const firefox = decide({
      file: FILES['mp4-hevc-hev1'],
      profile: profile('web-firefox'),
      ceiling: null,
      ceilingFrom: 'original',
    })
    expect(firefox.method).toBe('transcode')
    expect(codes(firefox)).not.toContain('ceiling.original')
  })
})

describe('the sound of a transcode (answer 8)', () => {
  for (const p of BUILT_IN) {
    test(`${p.id}: under 8 Mbps, 5.1 and 7.1 become stereo AAC at 128 kb/s`, () => {
      const d = decide({ file: HDR_4K, profile: p, ceiling: MOBILE })
      expect(d.audio).toEqual({
        index: 1,
        action: 'transcode',
        codec: 'aac',
        channels: 2,
        bitrate: 128_000,
      })
      expect(codes(d)).toContain('audio.stereo')
    })

    test(`${p.id}: at 8 Mbps, the sound is as before`, () => {
      const d = decide({ file: HDR_4K, profile: p, ceiling: AWAY })
      const six = (p.audio.find((a) => a.codec === 'aac')?.maxChannels ?? 2) >= 6
      expect(d.audio).toMatchObject({
        action: 'transcode',
        channels: six ? 6 : 2,
        bitrate: six ? 384_000 : 160_000,
      })
      expect(codes(d)).not.toContain('audio.stereo')
    })
  }

  test('8 Mbps is the line: under it is stereo, at it 5.1 stays', () => {
    expect(STEREO_BELOW).toBe(8_000_000)
    const at = (bitrate: number) =>
      decide({ file: HDR_4K, profile: profile('web-safari'), ceiling: { bitrate, height: 1080 } })
    expect(at(7_999_999).audio).toMatchObject({ channels: 2, bitrate: 128_000 })
    expect(at(8_000_000).audio).toMatchObject({ channels: 6, bitrate: 384_000 })
  })

  test('a low transcode makes AC-3 5.1 that would be copied into stereo AAC', () => {
    // Safari copies AC-3 into the stream; under 8 Mbps it's mixed down instead
    const file = { ...FILES['mkv-h264-hi10p'] }
    const ac3 = {
      ...file,
      info: { ...file.info, audio: [{ ...file.info.audio[0], codec: 'ac3', channels: 6 }] },
    } as typeof file
    const d = decide({ file: ac3, profile: profile('web-safari'), ceiling: MOBILE })
    expect(d.method).toBe('transcode')
    expect(d.audio).toMatchObject({ action: 'transcode', channels: 2, bitrate: 128_000 })
    const high = decide({ file: ac3, profile: profile('web-safari'), ceiling: AWAY })
    expect(high.audio).toMatchObject({ action: 'copy' })
  })

  test('stereo AAC is copied as it is, however low; stereo FLAC becomes AAC at 128 kb/s', () => {
    const flac = FILES['mkv-h264-hi10p']
    const aac = {
      ...flac,
      info: { ...flac.info, audio: [{ ...flac.info.audio[0], codec: 'aac' }] },
    } as typeof flac
    const kept = decide({ file: aac, profile: profile('web-safari'), ceiling: MOBILE })
    expect(kept.method).toBe('transcode')
    expect(kept.audio).toEqual({ index: 1, action: 'copy' })
    const made = decide({ file: flac, profile: profile('web-safari'), ceiling: MOBILE })
    expect(made.audio).toMatchObject({ action: 'transcode', channels: 2, bitrate: 128_000 })
    expect(codes(made)).not.toContain('audio.stereo')
  })

  // the coordinator's review of 2026-12-02: stereo only where a ceiling holds the stream down
  const ac3At720 = () => {
    const file = { ...FILES['mkv-h264-hi10p'] }
    return {
      ...file,
      info: {
        ...file.info,
        video: { ...file.info.video, width: 1280, height: 720 },
        audio: [{ ...file.info.audio[0], codec: 'ac3', channels: 6 }],
      },
    } as typeof file
  }

  test('at home, a 720p AC-3 5.1 film on the Apple TV keeps its sound as it is', () => {
    const d = decide({ file: ac3At720(), profile: profile('tvos') })
    expect(d.method).toBe('transcode')
    expect(d.video).toMatchObject({ height: 720, bitrate: 4_000_000 })
    expect(d.audio).toEqual({ index: 1, action: 'copy' })
    expect(codes(d)).not.toContain('audio.stereo')
  })

  test('at home, an SD transcode keeps 5.1 on every profile that takes it', () => {
    for (const p of BUILT_IN) {
      // High 10 H.264, which no built-in profile decodes, so it's always a transcode
      const hi10p = FILES['mkv-h264-hi10p']
      const sd = {
        ...hi10p,
        info: {
          ...hi10p.info,
          video: { ...hi10p.info.video, width: 720, height: 480 },
          audio: [{ ...hi10p.info.audio[0], codec: 'dts', channels: 6 }],
        },
      } as typeof hi10p
      const d = decide({ file: sd, profile: p })
      expect(d.method).toBe('transcode')
      expect(codes(d)).not.toContain('audio.stereo')
      expect(d.audio?.action === 'copy' || d.audio?.bitrate !== 128_000).toBe(true)
    }
  })

  test('a ceiling that doesn’t hold the stream down leaves the sound alone', () => {
    // 720p at 4 Mbps is what a 720p film is sent at anyway: the ceiling changes nothing
    const d = decide({ file: ac3At720(), profile: profile('tvos'), ceiling: MOBILE })
    expect(d.audio).toEqual({ index: 1, action: 'copy' })
    const held = decide({
      file: ac3At720(),
      profile: profile('tvos'),
      ceiling: { bitrate: 2_000_000, height: 480 },
    })
    expect(held.audio).toMatchObject({ action: 'transcode', channels: 2, bitrate: 128_000 })
    expect(codes(held)).toContain('audio.stereo')
  })

  test('a direct stream’s sound is unchanged', () => {
    const d = decide({ file: FILES['mkv-h264-ac3-srt'], profile: profile('web-chromium') })
    expect(d.audio).toMatchObject({ channels: 6, bitrate: 384_000 })
  })
})

describe('a lighter version away (answer 5)', () => {
  const option = (id: string, label: string, file: (typeof FILES)[FileName], p: DeviceProfile) => ({
    id,
    label,
    input: { file, profile: p, ceiling: AWAY, ceilingFrom: 'remote' as const },
  })

  for (const p of BUILT_IN) {
    test(`${p.id}: a 4K HDR first version gives way to one sent without a transcode`, () => {
      const chosen = chooseVersion([
        option('v4k', '4K', HDR_4K, p),
        option('v1080', '1080p', FILES['mp4-h264-aac'], p),
      ])
      expect(chosen?.option.id).toBe('v1080')
      expect(chosen?.decision.method).not.toBe('transcode')
      expect(chosen?.decision.reasons[0]).toEqual({
        kind: 'warning',
        code: 'version.asIs',
        message: 'Away from home, so the 1080p version plays: it’s sent without a transcode',
      })
    })

    test(`${p.id}: when every version is transcoded, the SDR 1080p one is less work`, () => {
      const chosen = chooseVersion([
        option('v4k', '4K', HDR_4K, p),
        option('v1080', '1080p', FILES['mkv-h264-hi10p'], p),
      ])
      expect(chosen?.option.id).toBe('v1080')
      expect(chosen?.decision.method).toBe('transcode')
      expect(codes(chosen?.decision ?? { reasons: [] })[0]).toBe('version.lighter')
    })

    test(`${p.id}: a first version that needs no transcode stays, and says nothing`, () => {
      const chosen = chooseVersion([
        option('v1', '1080p', FILES['mp4-h264-aac'], p),
        option('v2', '4K', HDR_4K, p),
      ])
      expect(chosen?.option.id).toBe('v1')
      expect(codes(chosen?.decision ?? { reasons: [] })).not.toContain('version.asIs')
    })
  }

  test('a tie keeps the earlier version', () => {
    const p = profile('ios')
    const chosen = chooseVersion([option('a', '4K', HDR_4K, p), option('b', '4K again', HDR_4K, p)])
    expect(chosen?.option.id).toBe('a')
    expect(codes(chosen?.decision ?? { reasons: [] })).not.toContain('version.lighter')
  })

  test('no versions, no choice', () => {
    expect(chooseVersion([])).toBeNull()
  })
})

describe('caps per device (HT-162)', () => {
  const PHONE = { bitrate: 8_000_000, height: 1080 }
  const TABLET = { bitrate: 20_000_000, height: 1080 }
  /** mp4-h264-aac (1080p, 6 Mbit/s) at another bitrate. */
  const h264At = (mbps: number) => ({
    ...FILES['mp4-h264-aac'],
    size: (mbps * 1_000_000 * 6000) / 8,
  })
  const option = (id: string, file: (typeof FILES)[FileName], p: DeviceProfile) => ({
    id,
    label: id,
    input: { file, profile: p },
  })

  test('away, a transcode the device’s cap holds down says it fits this device', () => {
    for (const p of BUILT_IN) {
      const d = decide({ file: HDR_4K, profile: p, ceiling: PHONE, ceilingFrom: 'device' })
      expect(d.method).toBe('transcode')
      expect(d.video).toMatchObject({ height: 1080, bitrate: 8_000_000 })
      expect(d.reasons.find((r) => r.code === 'ceiling.device')).toEqual({
        kind: 'warning',
        code: 'ceiling.device',
        message: 'Fits this device',
      })
    }
  })

  test('a cap that holds nothing down says nothing', () => {
    const d = decide({
      file: FILES['mkv-h264-hi10p'],
      profile: profile('ios'),
      ceiling: { bitrate: 40_000_000, height: 2160 },
      ceilingFrom: 'device',
    })
    expect(d.method).toBe('transcode')
    expect(codes(d)).not.toContain('ceiling.device')
  })

  /** mp4-h264-aac (direct play everywhere) at a picture and a bitrate. */
  const mp4 = (width: number, height: number, mbps: number) => {
    const f = h264At(mbps)
    const video = f.info.video
    return {
      ...f,
      info: { ...f.info, video: video ? { ...video, width, height } : null },
    } as typeof f
  }
  const ids = (o: { id: string } | null) => o?.id ?? null

  for (const p of BUILT_IN) {
    test(`${p.id}: at home, a 1080p version is preferred to the person's own 4K`, () => {
      const fit = fittingVersion(
        [option('4K', HDR_4K, p), option('1080p', FILES['mp4-h264-aac'], p)],
        PHONE,
      )
      expect(fit?.id).toBe('1080p')
    })
  }

  test('the tallest picture that fits, whatever the title’s order', () => {
    const p = profile('ios')
    const k4 = option('4K', HDR_4K, p)
    const v1080 = option('1080p', mp4(1920, 1080, 6), p)
    const v720 = option('720p', mp4(1280, 720, 3), p)
    const v480 = option('480p', mp4(854, 480, 2), p)
    // 4K, 720p, 1080p: the 1080p, not the first that fits
    expect(ids(fittingVersion([k4, v720, v1080], PHONE))).toBe('1080p')
    expect(ids(fittingVersion([k4, v480, v720, v1080], PHONE))).toBe('1080p')
    expect(ids(fittingVersion([k4, v1080, v720, v480], PHONE))).toBe('1080p')
    expect(ids(fittingVersion([k4, v480, v720], PHONE))).toBe('720p')
  })

  test('at that height, the highest bitrate under the cap, else the lowest', () => {
    const p = profile('ios')
    const k4 = option('4K', HDR_4K, p)
    // a 1080p at 10 Mbit/s beside a 480p at 2: the 1080p, over the cap's bits as it is
    expect(
      ids(
        fittingVersion(
          [k4, option('480p', mp4(854, 480, 2), p), option('10', mp4(1920, 1080, 10), p)],
          PHONE,
        ),
      ),
    ).toBe('10')
    // two 1080p under 8: the higher of them
    expect(
      ids(
        fittingVersion(
          [k4, option('3', mp4(1920, 1080, 3), p), option('7', mp4(1920, 1080, 7), p)],
          PHONE,
        ),
      ),
    ).toBe('7')
    // one under 8 and one over: the one under
    expect(
      ids(
        fittingVersion(
          [k4, option('30', mp4(1920, 1080, 30), p), option('6', mp4(1920, 1080, 6), p)],
          PHONE,
        ),
      ),
    ).toBe('6')
    // none under 8: the lowest bitrate
    expect(
      ids(
        fittingVersion(
          [k4, option('30', mp4(1920, 1080, 30), p), option('12', mp4(1920, 1080, 12), p)],
          PHONE,
        ),
      ),
    ).toBe('12')
    // a tablet's 20 Mbit/s takes a 15 Mbit/s 1080p version over a 6
    expect(
      ids(
        fittingVersion(
          [k4, option('6', mp4(1920, 1080, 6), p), option('15', mp4(1920, 1080, 15), p)],
          TABLET,
        ),
      ),
    ).toBe('15')
  })

  test('the person’s own version is kept when its picture fits, whatever its bitrate', () => {
    const p = profile('ios')
    // their 1080p at 10 Mbit/s beside a 720p at 3: kept, not traded for the lighter one
    expect(
      fittingVersion(
        [option('own', mp4(1920, 1080, 10), p), option('720p', mp4(1280, 720, 3), p)],
        PHONE,
      ),
    ).toBeNull()
    expect(
      fittingVersion([option('1080p', FILES['mp4-h264-aac'], p), option('4K', HDR_4K, p)], PHONE),
    ).toBeNull()
  })

  test('none that fits leaves it as it is: never a transcode for the cap', () => {
    const p = profile('ios')
    expect(
      fittingVersion([option('4K', HDR_4K, p), option('4K again', HDR_4K, p)], PHONE),
    ).toBeNull()
    expect(fittingVersion([option('4K', HDR_4K, p)], PHONE)).toBeNull()
    expect(fittingVersion([], PHONE)).toBeNull()
  })

  test('a 4K that plays as it is never gives way to a remux or a transcode', () => {
    const p = profile('ios')
    const own = option('4K', mp4(3840, 2160, 40), p)
    expect(decide(own.input).method).toBe('direct-play')
    // a 1080p MKV with DTS is a remux with its sound made again; Hi10P a transcode
    const mkv = option('mkv', FILES['mkv-h264-dts'], p)
    expect(decide(mkv.input).method).toBe('direct-stream')
    expect(fittingVersion([own, mkv], PHONE)).toBeNull()
    expect(fittingVersion([own, option('hi10p', FILES['mkv-h264-hi10p'], p)], PHONE)).toBeNull()
    // one that plays as it is does
    expect(ids(fittingVersion([own, mkv, option('mp4', mp4(1920, 1080, 6), p)], PHONE))).toBe('mp4')
  })

  test('when the own version doesn’t play as it is either, one no heavier may be chosen', () => {
    const p = profile('ios')
    // the 4K HDR is a transcode on a phone anyway: a 1080p remux is lighter, and so is a 1080p
    // transcode of a smaller picture; a direct play wins over both at the same height
    expect(
      ids(
        fittingVersion([option('4K', HDR_4K, p), option('mkv', FILES['mkv-h264-dts'], p)], PHONE),
      ),
    ).toBe('mkv')
    expect(
      ids(
        fittingVersion(
          [option('4K', HDR_4K, p), option('hi10p', FILES['mkv-h264-hi10p'], p)],
          PHONE,
        ),
      ),
    ).toBe('hi10p')
    // a 4K remux: a 1080p remux may take its place, a 1080p transcode may not
    const remux4k = option(
      '4K remux',
      {
        ...FILES['mkv-h264-dts'],
        info: {
          ...FILES['mkv-h264-dts'].info,
          video: FILES['mkv-h264-dts'].info.video
            ? { ...FILES['mkv-h264-dts'].info.video, width: 3840, height: 2160 }
            : null,
        },
      },
      p,
    )
    expect(decide(remux4k.input).method).toBe('direct-stream')
    expect(fittingVersion([remux4k, option('hi10p', FILES['mkv-h264-hi10p'], p)], PHONE)).toBeNull()
    expect(ids(fittingVersion([remux4k, option('mkv', FILES['mkv-h264-dts'], p)], PHONE))).toBe(
      'mkv',
    )
  })
})

describe('the reasons', () => {
  test('read as sentences', () => {
    const d = decide({ file: FILES['mkv-h264-dts'], profile: profile('web-firefox') })
    expect(d.reasons.map((r) => r.message)).toEqual([
      'Firefox can’t open Matroska files',
      'Firefox plays H.264 at 8 bits',
      'Firefox can’t play DTS-HD MA, so it’s made into AAC',
      'The picture is sent as it is, in a stream Firefox can play',
    ])
  })

  test('are valid ICU', () => {
    expect(unparsable(streamMessages)).toEqual([])
  })
})
