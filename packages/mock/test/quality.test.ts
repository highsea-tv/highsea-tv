// SPDX-License-Identifier: AGPL-3.0-only
// The Quality menu's prototype in the mock (HT-155, play.ts): each place the toolbar's Quality
// puts the stream, at home, away under the 8 Mbit/s ceiling, on mobile data and away with every
// transcode in use, answers a play by the player's choice as the plan says the server will
// (streaming-quality.md › Part 1b): the original at home, a transcode laid under the ceiling away,
// a choice that lowers but never raises, a film's lighter version away, and a busy server's 503
// that the original avoids. Every answer is still the contract's shape.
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
    play: async (choice: QualityChoice = 'auto', film = ONE, versionId?: string) => {
      fetch.setQuality(choice, { switching: true })
      const s = await a.playback.play({
        params: film,
        body: { start: 12, ...(versionId ? { versionId } : {}) },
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
    expect(qualityNow(auto.decision, { quality: '4K', label: '4K' })).toEqual({
      kind: 'original',
      quality: '4K',
      lighter: false,
    })
    const four = await home.play('4')
    expect(four.decision.method).toBe('transcode')
    expect(four.decision.video).toMatchObject({ height: 720, bitrate: 4_000_000 })
    expect(codes(four)).toContain(QUALITY_REASONS.chosen)
    // a new session at the same place, played as HLS as a real transcode is
    expect(four.start).toBe(12)
    expect(four.url).toBe(media.hls)
  })

  test('away, Automatic is sent under the 8 Mbit/s ceiling, and says why', async () => {
    const s = await (await at('away')).play()
    expect(s.decision.method).toBe('transcode')
    expect(s.decision.video).toMatchObject({ height: 1080, bitrate: 8_000_000 })
    expect(codes(s)).toContain(QUALITY_REASONS.away)
  })

  test('a choice lowers what’s sent away, never raises it past the ceiling', async () => {
    const away = await at('away')
    expect((await away.play('2')).decision.video).toMatchObject({ height: 480, bitrate: 2_000_000 })
    expect((await away.play('20')).decision.video).toMatchObject({ bitrate: 8_000_000 })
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
    expect(codes(await away.play('4', TWO))).not.toContain(QUALITY_REASONS.lighter)
  })

  test('as part 1a’s runtime: only a play that names no version is sent the lighter one', async () => {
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
  })
})
