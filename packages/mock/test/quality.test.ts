// SPDX-License-Identifier: AGPL-3.0-only
// The Quality menu in the mock (play.ts): each place the toolbar's Quality puts the stream, at
// home, away under the 8 Mbit/s ceiling, on mobile data and away with every transcode in use,
// answers a play by the play request's `quality` as the runtime does (streaming-quality.md › Part
// 1b): the original at home, a transcode laid under the ceiling away, a choice that lowers but
// never raises, a film's lighter version away on every session, the menu's offer, and a busy
// server's 503 that the original avoids. Every answer is the contract's shape.
import { describe, expect, test } from 'bun:test'
import { routes } from '@highsea-tv/api-contract'
import { QUALITY_REASONS, type QualityChoice, qualityNow } from '@highsea-tv/client/quality'
import { SEED } from '@highsea-tv/mock/films'
import { MOCK_CLIP, TRANSCODE_LIMIT } from '@highsea-tv/mock/play'
import type { QualityPlace } from '@highsea-tv/mock/state'
import { createMockFetch, memoryStorage } from '@highsea-tv/mock/transport'
import { type ApiError, createClient } from '@highsea-tv/sdk'
import { parse } from './fixtures/films-reads.ts'

const LAN = 'http://192.168.1.20:3000'
const device = { name: 'Ruth’s Apple TV', client: 'tvos' as const, appVersion: '0.3.0' }
const media = {
  clip: `/web/${MOCK_CLIP.clip}`,
  subtitles: `/web/${MOCK_CLIP.subtitles}`,
  hls: `/web/${MOCK_CLIP.hls}`,
  duration: 52,
}
/** Tears of Steel has one version, a 4K file; Sprite Fright a 4K and a 1080p. */
const ONE: { type: 'movie'; id: number } = { type: 'movie', id: SEED.film.id }
const TWO = { type: 'movie' as const, id: 10222 }

async function at(quality: QualityPlace) {
  const fetch = createMockFetch({ latency: 0, storage: memoryStorage(), media, state: { quality } })
  const r = await createClient({ baseUrl: LAN, fetch }).auth.signIn({
    body: { username: 'ruth', password: 'x', device },
  })
  if (r.status !== 'signed-in' || !r.token) throw new Error('not signed in')
  const a = createClient({ baseUrl: LAN, fetch, token: r.token })
  return {
    play: async (choice: QualityChoice = 'auto', film = ONE, versionId?: string, kind?: string) => {
      const s = await a.playback.play({
        params: film,
        body: {
          start: 12,
          ...(versionId ? { versionId } : {}),
          ...(kind ? { device: kind } : {}),
          ...(choice === 'auto' ? {} : { quality: choice }),
        },
      })
      expect(parse(routes.playback.play, s)).toStrictEqual(s)
      return s
    },
    versions: async (film = ONE) =>
      (await a.library.item({ params: film })).versions.map((v) => v.id),
  }
}

const codes = (s: { decision: { reasons: { code: string }[] } }) =>
  s.decision.reasons.map((r) => r.code)

describe('the Quality menu’s mock', () => {
  test('at home, Automatic plays the original as it is, and a cap transcodes under it', async () => {
    const home = await at('home')
    const auto = await home.play()
    expect(auto.decision.method).toBe('direct-play')
    expect(auto.decision.bitrate).toBe(28_000_000)
    expect(auto.quality).toEqual({
      choice: 'auto',
      offered: ['auto', 'original', '20', '8', '4', '2'],
      ceilingMbps: null,
      original: true,
    })
    expect(qualityNow(auto, { quality: '4K', label: '4K' })).toEqual({
      kind: 'original',
      quality: '4K',
      lighter: false,
      fits: false,
    })
    const four = await home.play('4')
    expect(four.decision.method).toBe('transcode')
    expect(four.decision.video).toMatchObject({ height: 720, bitrate: 4_000_000 })
    expect(codes(four)).toContain(QUALITY_REASONS.chosen)
    expect(four.quality.choice).toBe('4')
    // a new session at the same place, played as HLS as a real transcode is
    expect(four.start).toBe(12)
    expect(four.url).toBe(media.hls)
  })

  test('away, Automatic is sent under the 8 Mbit/s ceiling, and says why', async () => {
    const s = await (await at('away')).play()
    expect(s.decision.method).toBe('transcode')
    expect(s.decision.video).toMatchObject({ height: 1080, bitrate: 8_000_000 })
    expect(codes(s)).toContain('bitrate.over')
    expect(qualityNow(s, null)).toMatchObject({ kind: 'sent', why: 'away' })
    expect(s.quality).toMatchObject({ offered: ['auto', '8', '4', '2'], ceilingMbps: 8 })
  })

  test('a choice lowers what’s sent away, never raises it past the ceiling', async () => {
    const away = await at('away')
    expect((await away.play('2')).decision.video).toMatchObject({ height: 480, bitrate: 2_000_000 })
    expect((await away.play('20')).decision.video).toMatchObject({ bitrate: 8_000_000 })
    // the original too, while a transcode's slot is free
    expect((await away.play('original')).decision.video).toMatchObject({ bitrate: 8_000_000 })
  })

  test('on mobile data, Automatic is 720p at 4 Mbit/s, and a choice can go up to the ceiling', async () => {
    const mobile = await at('mobile')
    const auto = await mobile.play()
    expect(auto.decision.video).toMatchObject({ height: 720, bitrate: 4_000_000 })
    expect(codes(auto)).toContain(QUALITY_REASONS.mobile)
    expect((await mobile.play('8')).decision.video).toMatchObject({ bitrate: 8_000_000 })
  })

  test('away, a film with two versions plays its lighter one, and says so', async () => {
    const away = await at('away')
    const s = await away.play('auto', TWO)
    expect(s.decision.bitrate).toBe(9_000_000)
    expect(codes(s)).toContain(QUALITY_REASONS.lighter)
    // one version: nothing lighter to play
    expect(codes(await away.play('auto', ONE))).not.toContain(QUALITY_REASONS.lighter)
    // at home, or a choice made by hand, keeps the version picked
    expect(codes(await (await at('home')).play('auto', TWO))).not.toContain(QUALITY_REASONS.lighter)
    // a cap the 1080p version is already under isn't offered: 20 would send it as it is
    expect(s.quality.offered).toEqual(['auto', '8', '4', '2'])
    const home = await at('home')
    expect((await home.play('auto', TWO)).quality.offered).toContain('20')
    expect((await home.play('auto', TWO, s.versionId)).quality.offered).not.toContain('20')
  })

  test('as the runtime: only a play that names no version is sent the lighter one', async () => {
    const away = await at('away')
    const first = await away.play('auto', TWO)
    // the player names the version it was sent from then on: it stays, and still says it's lighter
    const again = await away.play('4', TWO, first.versionId)
    expect(again.versionId).toBe(first.versionId)
    expect(codes(again)).toContain(QUALITY_REASONS.lighter)
    // naming the other version plays that one, as asked
    const heavy = (await away.versions(TWO)).find((v) => v !== first.versionId)
    const named = await away.play('auto', TWO, heavy)
    expect(named.versionId).toBe(heavy as string)
    expect(codes(named)).not.toContain(QUALITY_REASONS.lighter)
  })

  test('at home on a phone, Automatic plays the 1080p version beside the 4K, as the runtime (HT-162)', async () => {
    const home = await at('home')
    const s = await home.play('auto', TWO, undefined, 'phone')
    expect(s.decision.method).toBe('direct-play')
    expect(s.decision.bitrate).toBe(9_000_000)
    expect(codes(s)[0]).toBe(QUALITY_REASONS.fits)
    // the next session names it back and still says so; a choice by hand plays the 4K
    expect(codes(await home.play('auto', TWO, s.versionId, 'phone'))[0]).toBe(QUALITY_REASONS.fits)
    const original = await home.play('original', TWO, s.versionId, 'phone')
    expect(original.decision.bitrate).toBe(28_000_000)
    expect(codes(original)).not.toContain(QUALITY_REASONS.fits)
    // a TV, or one version only: as before
    expect((await home.play('auto', TWO, undefined, 'tv')).decision.bitrate).toBe(28_000_000)
    expect(codes(await home.play('auto', ONE, undefined, 'phone'))).not.toContain(
      QUALITY_REASONS.fits,
    )
    // away, its cap ties the mock's 8 Mbit/s ceiling: the ceiling is named, as the runtime's tie
    const away = await at('away')
    expect(codes(await away.play('auto', ONE, undefined, 'phone'))).not.toContain(
      QUALITY_REASONS.device,
    )
  })

  test('with every transcode in use, a transcode fails with the limit and the original plays', async () => {
    const busy = await at('busy')
    let error: ApiError | null = null
    try {
      await busy.play()
    } catch (e) {
      error = e as ApiError
    }
    expect(error?.status).toBe(503)
    expect(error?.message).toBe(TRANSCODE_LIMIT)
    const original = await busy.play('original')
    expect(original.decision.method).toBe('direct-play')
    expect(original.url).toBe(media.clip)
    expect(codes(original)).toContain(QUALITY_REASONS.original)
    expect(original.quality.offered).toEqual(['auto', 'original', '8', '4', '2'])
  })
})
