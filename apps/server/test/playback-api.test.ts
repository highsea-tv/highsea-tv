// SPDX-License-Identifier: AGPL-3.0-only
// Playback over the real HTTP server (checkpoint 4.1a): the play decision through the API, the
// stream token and `/stream/files/{token}` with byte ranges (RFC 9110 § 14: 206, 416, If-Range and
// HEAD), sessions ended by leaving, by signing the device out and by losing the library; and each
// person's watch state: positions, watched past 90%, played and unplayed, the player's picks and
// Next up. The decision itself is tested in packages/stream, the watch state's rules in
// packages/media.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PreferencePatch } from '@highsea-tv/api-contract'
import { schema } from '@highsea-tv/db'
import { defaultNetworkSettings } from '@highsea-tv/network'
import { ApiError, createClient } from '@highsea-tv/sdk'
import { createApi } from '../src/api/app.ts'
import { createHttpServer } from '../src/http.ts'
import { createStream } from '../src/stream/index.ts'
import {
  addMember,
  BYTES,
  bootRuntime,
  cleanup,
  film,
  meta,
  OWNER,
  SIZE,
  withOwner,
} from './helpers.ts'

const SINTEL = 45745
const TEARS = 133701

const cleanups: (() => Promise<void> | void)[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  await cleanup()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function serve() {
  const runtime = await bootRuntime()
  const { owner, token } = await withOwner(runtime)
  const member = await addMember(runtime, owner.id, 'Sam')
  const dir = mkdtempSync(join(tmpdir(), 'highsea-play-'))
  dirs.push(dir)
  // Sintel's subtitles: SRT, a Blu-ray picture track, and styled ASS
  const track = (index: number, codec: string, language: string) => ({
    index,
    codec,
    language,
    title: null,
    forced: false,
    hi: false,
    default: false,
  })
  film(runtime, dir, SINTEL, 'Sintel', 2010, [
    track(2, 'subrip', 'eng'),
    track(3, 'hdmv_pgs_subtitle', 'eng'),
    track(4, 'ass', 'jpn'),
  ])
  film(runtime, dir, TEARS, 'Tears of Steel', 2012)
  const server = createHttpServer({ api: createApi(runtime), stream: createStream(runtime) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  cleanups.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  )
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    runtime,
    url,
    token,
    owner,
    member,
    api: createClient({ baseUrl: url, token }),
    memberApi: createClient({ baseUrl: url, token: member.token }),
  }
}

const item = (id: number) => ({ type: 'movie' as const, id })

async function code(call: Promise<unknown>) {
  try {
    await call
  } catch (e) {
    if (e instanceof ApiError) return e.code
    throw e
  }
  throw new Error('expected the call to fail')
}

describe('playing', () => {
  test('direct play at home: the decision, the tracks, and a URL to the file', async () => {
    const { api } = await serve()
    const session = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(session.decision).toMatchObject({
      method: 'direct-play',
      audio: { id: `fil_${SINTEL}:1`, action: 'copy' },
      subtitle: null,
    })
    expect(session).toMatchObject({ start: 0, duration: 100 })
    expect(session.url).toMatch(/^\/stream\/files\/[\w-]+\.fil_45745\.[\w-]+$/)
    const detail = await api.library.item({ params: item(SINTEL) })
    expect(detail.versions[0]).toMatchObject({
      playable: true,
      audio: [{ id: `fil_${SINTEL}:1`, language: 'en', default: true }],
    })
    expect(detail.item.playable).toBe(true)
    // a track or version that isn't this one's is refused
    expect(
      await code(api.playback.play({ params: item(SINTEL), body: { audioId: `fil_${TEARS}:1` } })),
    ).toBe('invalid')
    expect(
      await code(api.playback.play({ params: item(SINTEL), body: { versionId: `ver_${TEARS}` } })),
    ).toBe('not-found')
    expect(await code(api.playback.play({ params: item(1), body: {} }))).toBe('not-found')
  })

  test('the person’s playback preferences start a film, until they pick for it', async () => {
    const { api } = await serve()
    const [srt, , ass] = [2, 3, 4].map((i) => `fil_${SINTEL}:${i}`) as [string, string, string]
    const prefer = (values: PreferencePatch['values']) =>
      api.preferences.save({ body: { layer: 'user', values } })
    const subtitle = async () =>
      (await api.playback.play({ params: item(SINTEL), body: {} })).decision.subtitle?.id ?? null
    // off by default, as before
    expect(await subtitle()).toBeNull()
    await prefer({ 'playback.subtitles': 'ja' })
    expect(await subtitle()).toBe(ass)
    // English subtitles over English audio only when asked for
    await prefer({ 'playback.subtitles': 'en', 'playback.onlyForeign': true })
    expect(await subtitle()).toBeNull()
    await prefer({ 'playback.onlyForeign': false })
    expect(await subtitle()).toBe(srt)
    // a language with no track plays without
    await prefer({ 'playback.subtitles': 'fr', 'playback.audio': 'fr' })
    const french = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(french.decision).toMatchObject({ audio: { id: `fil_${SINTEL}:1` }, subtitle: null })
    // once they've picked for the title, its picks stand
    await prefer({ 'playback.subtitles': 'en' })
    await api.playback.setPrefs({ params: item(SINTEL), body: { subtitleId: null } })
    expect(await subtitle()).toBeNull()
    expect(
      await code(
        api.preferences.save({
          body: { layer: 'user', values: { 'playback.qualityHome': '3' } },
        } as never),
      ),
    ).toBe('invalid')
  })

  test('a quality cap at home holds the film under it', async () => {
    const { api } = await serve()
    await api.preferences.save({ body: { layer: 'user', values: { 'playback.qualityHome': '2' } } })
    const capped = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(capped.decision.method).not.toBe('direct-play')
    expect(capped.decision.bitrate ?? 0).toBeLessThanOrEqual(2_000_000)
  })

  test('a picture subtitle and styled ASS are burned in; each track says how it’d be sent', async () => {
    const { api } = await serve()
    const [srt, pgs, ass] = [2, 3, 4].map((i) => `fil_${SINTEL}:${i}`) as [string, string, string]
    const play = (subtitleId: string | null) =>
      api.playback.play({
        params: item(SINTEL),
        body: { subtitleId, profile: 'web-chromium' },
      })
    const plain = await play(srt)
    expect(plain.decision).toMatchObject({
      method: 'direct-play',
      subtitle: { id: srt, delivery: 'external' },
    })
    expect(plain.subtitles.map((t) => [t.id, t.delivery])).toEqual([
      [srt, 'external'],
      [pgs, 'burn-in'],
      [ass, 'burn-in'],
    ])
    expect(plain.subtitles[1]?.url).toBeNull()
    for (const id of [pgs, ass]) {
      const burnt = await play(id)
      expect(burnt.decision).toMatchObject({
        method: 'transcode',
        subtitle: { id, delivery: 'burn-in' },
      })
      expect(burnt.decision.reasons.map((r) => r.code)).toContain('subtitle.burnIn')
      expect(burnt.url).toMatch(/\/main\.m3u8$/)
    }
  })

  test('the file by byte ranges: 200, 206, a suffix, 416, If-Range and HEAD', async () => {
    const { api, url } = await serve()
    const { url: path } = await api.playback.play({ params: item(SINTEL), body: {} })
    const file = `${url}${path}`

    const whole = await fetch(file)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(whole.headers.get('content-type')).toBe('video/mp4')
    expect(whole.headers.get('referrer-policy')).toBe('no-referrer')
    expect(whole.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await whole.arrayBuffer()).equals(BYTES)).toBe(true)
    const etag = whole.headers.get('etag') as string
    const lastModified = whole.headers.get('last-modified') as string

    const part = await fetch(file, { headers: { range: 'bytes=100-199' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 100-199/${SIZE}`)
    expect(part.headers.get('content-length')).toBe('100')
    expect(Buffer.from(await part.arrayBuffer()).equals(BYTES.subarray(100, 200))).toBe(true)

    const open = await fetch(file, { headers: { range: 'bytes=4000-' } })
    expect(open.headers.get('content-range')).toBe(`bytes 4000-4095/${SIZE}`)
    await open.arrayBuffer()
    const suffix = await fetch(file, { headers: { range: 'bytes=-10' } })
    expect(suffix.headers.get('content-range')).toBe(`bytes 4086-4095/${SIZE}`)
    expect(Buffer.from(await suffix.arrayBuffer()).equals(BYTES.subarray(4086))).toBe(true)

    const past = await fetch(file, { headers: { range: `bytes=${SIZE}-` } })
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe(`bytes */${SIZE}`)

    // several ranges: the whole file (§ 14.2 lets a server ignore Range)
    const several = await fetch(file, { headers: { range: 'bytes=0-1,5-6' } })
    expect(several.status).toBe(200)
    await several.arrayBuffer()

    for (const ok of [etag, lastModified]) {
      const r = await fetch(file, { headers: { range: 'bytes=0-9', 'if-range': ok } })
      expect(r.status).toBe(206)
      await r.arrayBuffer()
    }
    for (const stale of ['"0-0"', `W/${etag}`, 'Thu, 01 Jan 1970 00:00:00 GMT']) {
      const r = await fetch(file, { headers: { range: 'bytes=0-9', 'if-range': stale } })
      expect(r.status).toBe(200)
      await r.arrayBuffer()
    }

    const head = await fetch(file, { method: 'HEAD', headers: { range: 'bytes=10-19' } })
    expect(head.status).toBe(206)
    expect(head.headers.get('content-length')).toBe('10')
    expect((await fetch(file, { method: 'POST' })).status).toBe(405)
  })

  test('a token works only for its file, while its session lasts', async () => {
    const { api, memberApi, runtime, url, owner } = await serve()
    const session = await api.playback.play({ params: item(SINTEL), body: {} })
    const token = (session.url as string).slice('/stream/files/'.length)
    const [id, , sig] = token.split('.')
    const status = async (t: string) => {
      const r = await fetch(`${url}/stream/files/${t}`)
      await r.arrayBuffer()
      return r.status
    }
    expect(await status(token)).toBe(200)
    // another file, a changed signature, or nothing at all
    expect(await status(`${id}.fil_${TEARS}.${sig}`)).toBe(404)
    expect(await status(`${id}.fil_${SINTEL}.${(sig as string).replace(/^./, 'A')}x`)).toBe(404)
    expect(await status('nothing')).toBe(404)

    // someone else can't report on or end it
    expect(
      await code(
        memberApi.playback.progress({
          params: { id: session.id },
          body: { position: 5, paused: false },
        }),
      ),
    ).toBe('not-found')
    await api.playback.stop({ params: { id: session.id } })
    expect(await status(token)).toBe(404)
    expect(await code(api.playback.stop({ params: { id: session.id } }))).toBe('not-found')

    // signing the device out ends its sessions at once
    const again = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(await status((again.url as string).slice('/stream/files/'.length))).toBe(200)
    const device = runtime.auth.devices.list(owner.id).find((d) => d.client === 'tvos')
    runtime.auth.devices.revoke(device?.id as string, { id: owner.id, name: OWNER.username }, meta)
    expect(runtime.playback.sessions()).toEqual([])
    expect(await status((again.url as string).slice('/stream/files/'.length))).toBe(404)
  })

  test('losing the movie library ends the person’s sessions and hides the titles', async () => {
    const { memberApi, runtime, owner, member, url } = await serve()
    const session = await memberApi.playback.play({ params: item(SINTEL), body: {} })
    // only `movies` exists yet, so the access is taken away in the table, as another library
    // in a later phase would leave it
    runtime.db.delete(schema.libraryAccess).run()
    runtime.db
      .insert(schema.libraryAccess)
      .values([
        { userId: owner.id, library: '*' },
        { userId: member.id, library: 'shows' },
      ])
      .run()
    runtime.events.emit({ topic: 'users.updated', ids: [member.id] })
    expect(runtime.playback.sessions()).toEqual([])
    const r = await fetch(`${url}${session.url}`)
    expect(r.status).toBe(404)
    expect(await code(memberApi.playback.play({ params: item(SINTEL), body: {} }))).toBe(
      'not-found',
    )
    expect(await code(memberApi.library.item({ params: item(SINTEL) }))).toBe('not-found')
    expect(await code(memberApi.playback.prefs({ params: item(SINTEL) }))).toBe('not-found')
  })
})

// streaming-quality.md, part 1a: away from home through a proxy, on mobile data, and a film with
// a lighter version. The address comes through the trusted proxy's X-Forwarded-For, as through
// DSM's reverse proxy, so the route is decided the way the NAS decides it.
describe('away from home', () => {
  const CARRIER = '203.0.113.9'
  const MBIT = 1_000_000

  async function away() {
    const served = await serve()
    const { runtime, url, token } = served
    // this machine is the proxy, as DSM's is on the NAS
    runtime.network.save({
      ...defaultNetworkSettings,
      trustedProxies: '127.0.0.1',
      proxyHeaders: true,
    })
    // Sintel at 25 Mbit/s: over every ceiling away
    runtime.database.raw.run(
      'UPDATE media_files SET size = ? WHERE id = ?',
      (25 * MBIT * 100) / 8,
      `fil_${SINTEL}`,
    )
    const play = async (body: Record<string, unknown>, from = CARRIER) => {
      const res = await fetch(`${url}/api/v1/items/movie/${SINTEL}/play`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-forwarded-for': from,
        },
        body: JSON.stringify(body),
      })
      expect(res.status).toBe(200)
      return (await res.json()) as {
        versionId: string
        quality: {
          choice: string
          offered: string[]
          ceilingMbps: number | null
          original: boolean
        }
        decision: {
          method: string
          video: { height: number; bitrate: number } | null
          audio: { channels: number | null } | null
          subtitle: { id: string } | null
          reasons: { kind: string; code: string; message: string }[]
        }
        subtitles: { id: string }[]
      }
    }
    const started = () =>
      runtime.logs
        .entries()
        .filter((l) => l.source === 'playback' && l.message === 'play session started')
        .map((l) => l.fields ?? {})
    return { ...served, play, started }
  }

  test('a play through the proxy from a carrier’s address is away, at 1080p and 8 Mbps', async () => {
    const { play, started } = await away()
    const s = await play({ profile: 'ios' })
    expect(s.decision.method).toBe('transcode')
    expect(s.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(started().at(-1)).toMatchObject({
      away: true,
      address: CARRIER,
      network: null,
      ceilingMbps: 8,
      ceilingHeight: 1080,
      limitedBy: 'remote',
      version: `ver_${SINTEL}`,
      sentAs: '1080p at 8 Mbps',
    })
    // a private address behind the proxy is home: no ceiling, and the log says so
    const home = await play({ profile: 'ios' }, '192.168.1.20')
    expect(home.decision.method).toBe('direct-play')
    expect(started().at(-1)).toMatchObject({
      away: false,
      address: '192.168.1.20',
      ceilingMbps: null,
      limitedBy: null,
    })
  })

  test('on mobile data: 720p at 4 Mbps, stereo, and Now playing’s reason', async () => {
    const { play, started, runtime } = await away()
    const s = await play({ profile: 'ios', network: 'cellular' })
    expect(s.decision.video).toMatchObject({ height: 720, bitrate: 4 * MBIT })
    expect(s.decision.reasons.map((r) => r.message)).toContain(
      'On mobile data, so it’s sent as 720p at 4 Mbps',
    )
    expect(started().at(-1)).toMatchObject({
      network: 'cellular',
      ceilingMbps: 4,
      ceilingHeight: 720,
      limitedBy: 'mobile',
    })
    // Wi-Fi away is the remote ceiling's; at home, mobile data changes nothing
    expect((await play({ profile: 'ios', network: 'wifi' })).decision.video).toMatchObject({
      height: 1080,
    })
    expect((await play({ profile: 'ios', network: 'cellular' }, '10.0.0.4')).decision.method).toBe(
      'direct-play',
    )
    // set to the same as away, the remote ceiling alone
    runtime.playbackSettings.update({ ...runtime.playbackSettings.get(), mobileMaxMbps: null })
    expect((await play({ profile: 'ios', network: 'cellular' })).decision.video).toMatchObject({
      height: 1080,
      bitrate: 8 * MBIT,
    })
    // and laid under the remote ceiling: a mobile ceiling above it doesn't raise it
    runtime.playbackSettings.update({
      ...runtime.playbackSettings.get(),
      remoteMaxMbps: 4,
      mobileMaxMbps: 8,
    })
    expect((await play({ profile: 'ios', network: 'cellular' })).decision.video).toMatchObject({
      height: 720,
      bitrate: 4 * MBIT,
    })
    expect(started().at(-1)).toMatchObject({ limitedBy: 'remote' })
  })

  test('a network kind the contract doesn’t know is refused', async () => {
    const { url, token } = await away()
    const res = await fetch(`${url}/api/v1/items/movie/${SINTEL}/play`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ network: '5g' }),
    })
    expect(res.status).toBe(400)
  })

  test('a film with a lighter version plays it away, unless a version is named or picked', async () => {
    const { play, runtime, api } = await away()
    // a 4K HDR first version, 60 Mbit/s, with 7.1 TrueHD
    addFourK(runtime)

    // at home the first version plays, as before
    expect((await play({ profile: 'ios' }, '192.168.1.20')).versionId).toBe('ver_4k')
    // away, the 1080p SDR one: still a transcode at 25 Mbit/s, but less work, and it says so
    const s = await play({ profile: 'ios', audioId: 'fil_4k:1' })
    expect(s.versionId).toBe(`ver_${SINTEL}`)
    expect(s.decision.method).toBe('transcode')
    expect(s.decision.reasons[0]).toMatchObject({
      code: 'version.lighter',
      message: 'Away from home, so the 1080p version plays: it’s quicker to transcode',
    })
    // a version named in the request is played as it is
    const named = await play({ profile: 'ios', versionId: 'ver_4k' })
    expect(named.versionId).toBe('ver_4k')
    expect(named.decision.reasons.map((r) => r.code)).not.toContain('version.lighter')
    // each later session names the version it was sent (the player does), and still says it's
    // the lighter one, so the Quality menu's line says so on every session (part 1b)
    const again = await play({ profile: 'ios', versionId: `ver_${SINTEL}`, quality: '4' })
    expect(again.decision.reasons[0]).toMatchObject({ code: 'version.lighter' })
    // a version the person picked in Version is theirs, before their pick is saved too: the play
    // says so, and isn't called lighter whichever reaches the server first
    const justPicked = await play({
      profile: 'ios',
      versionId: `ver_${SINTEL}`,
      versionPicked: true,
    })
    expect(justPicked.decision.reasons.map((r) => r.code)).not.toContain('version.lighter')
    expect(justPicked.decision.reasons.map((r) => r.code)).not.toContain('version.asIs')
    // at home it isn't said
    const home = await play({ profile: 'ios', versionId: `ver_${SINTEL}` }, '192.168.1.20')
    expect(home.decision.reasons.map((r) => r.code)).not.toContain('version.lighter')
    // and so is the person's pick for the title
    await api.playback.setPrefs({ params: item(SINTEL), body: { versionId: 'ver_4k' } })
    expect((await play({ profile: 'ios' })).versionId).toBe('ver_4k')
    // a version the person picked is theirs: no lighter version to speak of
    const picked = await play({ profile: 'ios', versionId: 'ver_4k' })
    expect(picked.decision.reasons.map((r) => r.code)).not.toContain('version.lighter')
  })

  // part 1b: the player's Quality menu
  test('a quality chosen in the player lowers what’s sent, and Now playing says so', async () => {
    const { play, started } = await away()
    const s = await play({ profile: 'ios', quality: '4' })
    expect(s.decision.video).toMatchObject({ height: 720, bitrate: 4 * MBIT })
    expect(s.decision.reasons.map((r) => r.message)).toContain('Chosen in the player')
    expect(s.quality).toEqual({
      choice: '4',
      offered: ['auto', '8', '4', '2'],
      ceilingMbps: 8,
      original: true,
    })
    expect(started().at(-1)).toMatchObject({ quality: '4', limitedBy: 'chosen', ceilingMbps: 4 })
    // a play that names none is Automatic
    expect((await play({ profile: 'ios' })).quality.choice).toBe('auto')
    expect(started().at(-1)).toMatchObject({ quality: 'auto', limitedBy: 'remote' })
  })

  test('a choice never raises what’s sent past the remote ceiling', async () => {
    const { play, started } = await away()
    const s = await play({ profile: 'ios', quality: '20' })
    expect(s.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(s.decision.reasons.map((r) => r.code)).not.toContain('ceiling.chosen')
    expect(started().at(-1)).toMatchObject({ quality: '20', limitedBy: 'remote' })
    // Original away is laid under it too while a transcode's slot is free
    const original = await play({ profile: 'ios', quality: 'original' })
    expect(original.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    // sent as Automatic would be, it says Automatic, so the menu marks what plays
    expect(original.quality).toMatchObject({ choice: 'auto', offered: ['auto', '8', '4', '2'] })
  })

  test('Original with every transcode in use: the file as it is past the ceiling, never a transcode', async () => {
    const { play, started, runtime } = await away()
    // every slot held by others (the slots themselves are filled in stream-hls.test.ts)
    const transcodes = runtime.transcodes as { full: (mine?: (id: string) => boolean) => boolean }
    transcodes.full = () => true
    const s = await play({ profile: 'ios', quality: 'original', start: 30 })
    expect(s.decision.method).toBe('direct-play')
    expect(s.decision.reasons.map((r) => r.code)).toContain('ceiling.original')
    expect(started().at(-1)).toMatchObject({
      quality: 'original',
      limitedBy: 'original',
      start: 30,
    })
    // with a subtitle drawn into the picture it would be a transcode: that one is laid under the
    // remote ceiling as any is, not sent at the film's own 25 Mbit/s
    const burnt = await play({ profile: 'ios', quality: 'original', subtitleId: `fil_${SINTEL}:3` })
    expect(burnt.decision.method).toBe('transcode')
    expect(burnt.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(burnt.decision.reasons.map((r) => r.code)).not.toContain('ceiling.original')
    expect(started().at(-1)).toMatchObject({ limitedBy: 'remote', ceilingMbps: 8 })
  })

  test('with No limit away, the original says nothing of a limit it didn’t go past', async () => {
    const { play, runtime } = await away()
    runtime.playbackSettings.update({ ...runtime.playbackSettings.get(), remoteMaxMbps: null })
    const transcodes = runtime.transcodes as { full: (mine?: (id: string) => boolean) => boolean }
    transcodes.full = () => true
    const s = await play({ profile: 'ios', quality: 'original' })
    expect(s.decision.method).toBe('direct-play')
    expect(s.decision.reasons.map((r) => r.code)).not.toContain('ceiling.original')
  })

  test('on mobile data a choice stands in for Automatic’s lower ceiling', async () => {
    const { play } = await away()
    expect((await play({ profile: 'ios', network: 'cellular' })).decision.video).toMatchObject({
      height: 720,
      bitrate: 4 * MBIT,
    })
    const chosen = await play({ profile: 'ios', network: 'cellular', quality: '8' })
    expect(chosen.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(chosen.decision.reasons.map((r) => r.code)).toEqual(
      expect.not.arrayContaining(['ceiling.mobile']),
    )
  })

  test('at home every choice is offered, and a cap is sent as chosen', async () => {
    const { play } = await away()
    const s = await play({ profile: 'ios', quality: '2' }, '192.168.1.20')
    expect(s.decision.video).toMatchObject({ height: 480, bitrate: 2 * MBIT })
    expect(s.quality).toMatchObject({ choice: '2', ceilingMbps: null })
    expect(s.quality.offered).toEqual(['auto', 'original', '20', '8', '4', '2'])
    const original = await play({ profile: 'ios', quality: 'original' }, '192.168.1.20')
    expect(original.decision.method).toBe('direct-play')
  })

  test('caps the film is already under aren’t offered', async () => {
    const { play, runtime } = await away()
    // Sintel at 6 Mbit/s: 20 and 8 would send it as it is
    runtime.database.raw.run(
      'UPDATE media_files SET size = ? WHERE id = ?',
      (6 * MBIT * 100) / 8,
      `fil_${SINTEL}`,
    )
    const s = await play({ profile: 'ios' }, '192.168.1.20')
    expect(s.quality.offered).not.toContain('20')
    expect(s.quality.offered).toContain('2')
  })

  // HT-162: caps per device, for Automatic only
  const HOME = '192.168.1.20'
  const codesOf = (s: { decision: { reasons: { code: string }[] } }) =>
    s.decision.reasons.map((r) => r.code)

  test('at home on a phone, the 1080p version beside the 4K plays, as it is, and says so', async () => {
    const { play, started, runtime, api } = await away()
    addFourK(runtime)
    const s = await play({ profile: 'ios', device: 'phone' }, HOME)
    expect(s.versionId).toBe(`ver_${SINTEL}`)
    expect(s.decision.method).toBe('direct-play')
    expect(s.decision.reasons[0]).toEqual({
      kind: 'warning',
      code: 'version.device',
      message: 'The 1080p version plays: it fits this device',
    })
    expect(started().at(-1)).toMatchObject({
      away: false,
      device: 'phone',
      limitedBy: null,
      version: `ver_${SINTEL}`,
    })
    // a tablet's too: 25 Mbit/s is over its 20, but the picture fits, which is what weighs at home
    expect((await play({ profile: 'ios', device: 'tablet' }, HOME)).versionId).toBe(`ver_${SINTEL}`)
    // each later session names the version it was sent back, and still says so
    const again = await play({ profile: 'ios', device: 'phone', versionId: `ver_${SINTEL}` }, HOME)
    expect(again.versionId).toBe(`ver_${SINTEL}`)
    expect(codesOf(again)[0]).toBe('version.device')
    // a choice by hand isn't held by the device: Original is the person's own version, the 4K
    const original = await play(
      { profile: 'ios', device: 'phone', versionId: `ver_${SINTEL}`, quality: 'original' },
      HOME,
    )
    expect(original.versionId).toBe('ver_4k')
    expect(codesOf(original)).not.toContain('version.device')
    // and Automatic again goes back to the version that fits
    const auto = await play({ profile: 'ios', device: 'phone', versionId: 'ver_4k' }, HOME)
    expect(auto.versionId).toBe(`ver_${SINTEL}`)
    // a version picked in Version is the person's: it plays, and nothing is said
    const picked = await play(
      { profile: 'ios', device: 'phone', versionId: 'ver_4k', versionPicked: true },
      HOME,
    )
    expect(picked.versionId).toBe('ver_4k')
    expect(codesOf(picked)).not.toContain('version.device')
    // a TV, the desktop app, the web on a larger screen, an unknown kind or none: the 4K, as before
    for (const device of ['tv', 'desktop', 'web-large', 'fridge', undefined]) {
      const other = await play({ profile: 'ios', ...(device ? { device } : {}) }, HOME)
      expect([device, other.versionId]).toEqual([device, 'ver_4k'])
      expect(codesOf(other)).not.toContain('version.device')
    }
    // the person's pick for the title plays as it is
    await api.playback.setPrefs({ params: item(SINTEL), body: { versionId: 'ver_4k' } })
    expect((await play({ profile: 'ios', device: 'phone' }, HOME)).versionId).toBe('ver_4k')
  })

  test('at home on a phone, Original plays the own version even when the chosen track has no match there', async () => {
    const { play, runtime } = await away()
    addFourK(runtime)
    const s = await play({ profile: 'ios', device: 'phone' }, HOME)
    expect(s.versionId).toBe(`ver_${SINTEL}`)
    // a subtitle of the 1080p version's: the 4K has none to carry it to
    const subtitle = s.subtitles[0]?.id
    expect(subtitle).toBeDefined()
    const original = await play(
      {
        profile: 'ios',
        device: 'phone',
        versionId: `ver_${SINTEL}`,
        subtitleId: subtitle ?? null,
        quality: 'original',
      },
      HOME,
    )
    // the person's own version, the 4K, with the subtitle let go as on any change of version
    expect(original.versionId).toBe('ver_4k')
    expect(original.decision.subtitle).toBeNull()
    expect(codesOf(original)).not.toContain('version.device')
    // Automatic with that subtitle: the 1080p, which fits, keeps it
    const auto = await play(
      { profile: 'ios', device: 'phone', versionId: `ver_${SINTEL}`, subtitleId: subtitle ?? null },
      HOME,
    )
    expect(auto.versionId).toBe(`ver_${SINTEL}`)
    expect(auto.decision.subtitle?.id).toBe(subtitle)
  })

  test('at home on a phone, a pick waiting for its file still says so on each later session', async () => {
    const { play, runtime, api } = await away()
    addFourK(runtime)
    runtime.db
      .insert(schema.versions)
      .values({
        id: 'ver_waiting',
        itemId: `itm_${SINTEL}`,
        label: 'Remux',
        qualityProfileId: 'qp-hd',
        fileId: null,
        position: -1,
        createdAt: Date.now(),
      })
      .run()
    await api.playback.setPrefs({ params: item(SINTEL), body: { versionId: 'ver_waiting' } })
    const first = await play({ profile: 'ios', device: 'phone' }, HOME)
    expect(first.versionId).toBe(`ver_${SINTEL}`)
    expect(codesOf(first)).toEqual(expect.arrayContaining(['version.noFile', 'version.device']))
    // the player names the 1080p back: both are said again
    const again = await play({ profile: 'ios', device: 'phone', versionId: `ver_${SINTEL}` }, HOME)
    expect(again.versionId).toBe(`ver_${SINTEL}`)
    expect(codesOf(again)).toEqual(expect.arrayContaining(['version.noFile', 'version.device']))
  })

  test('at home on a phone with only a version over its cap, it plays as it would without one', async () => {
    const { play, started } = await away()
    // Sintel alone, at 25 Mbit/s: over the phone's 8, and no other version to prefer
    const s = await play({ profile: 'ios', device: 'phone' }, HOME)
    expect(s.decision.method).toBe('direct-play')
    expect(codesOf(s)).not.toContain('version.device')
    expect(codesOf(s)).not.toContain('ceiling.device')
    expect(started().at(-1)).toMatchObject({ device: 'phone', ceilingMbps: null, limitedBy: null })
  })

  test('away, the device’s cap lies under the ceilings: the lowest wins, and it says when it’s the one', async () => {
    const { play, started, runtime } = await away()
    // under the default 8 Mbit/s ceiling a phone's cap ties it: the server's limit is named
    const tie = await play({ profile: 'ios', device: 'phone' })
    expect(tie.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(codesOf(tie)).not.toContain('ceiling.device')
    expect(started().at(-1)).toMatchObject({ device: 'phone', limitedBy: 'remote' })
    // on mobile data, 720p at 4
    const mobile = await play({ profile: 'ios', device: 'phone', network: 'cellular' })
    expect(mobile.decision.video).toMatchObject({ height: 720, bitrate: 4 * MBIT })
    expect(started().at(-1)).toMatchObject({ limitedBy: 'mobile' })
    // with No limit away, the phone's cap holds it, and Now playing and the player say so
    runtime.playbackSettings.update({ ...runtime.playbackSettings.get(), remoteMaxMbps: null })
    const phone = await play({ profile: 'ios', device: 'phone' })
    expect(phone.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(phone.decision.reasons).toContainEqual({
      kind: 'warning',
      code: 'ceiling.device',
      message: 'Fits this device',
    })
    expect(started().at(-1)).toMatchObject({
      device: 'phone',
      ceilingMbps: 8,
      ceilingHeight: 1080,
      limitedBy: 'device',
      sentAs: '1080p at 8 Mbps',
    })
    // a tablet's at 20: a 1080p transcode is made at 12 at most anyway, the decision's own tier
    const tablet = await play({ profile: 'ios', device: 'tablet' })
    expect(tablet.decision.video).toMatchObject({ height: 1080, bitrate: 12 * MBIT })
    expect(started().at(-1)).toMatchObject({ device: 'tablet', limitedBy: 'device' })
    // the web on a larger screen has none: the film as it is
    expect((await play({ profile: 'ios', device: 'web-large' })).decision.method).toBe(
      'direct-play',
    )
    // a choice by hand goes past it, up to the remote ceiling (none here)
    const chosen = await play({ profile: 'ios', device: 'phone', quality: '20' })
    expect(chosen.decision.video).toMatchObject({ height: 1080, bitrate: 12 * MBIT })
    expect(codesOf(chosen)).not.toContain('ceiling.device')
    expect(started().at(-1)).toMatchObject({ limitedBy: 'chosen' })
    const original = await play({ profile: 'ios', device: 'phone', quality: 'original' })
    expect(original.decision.method).toBe('direct-play')
  })

  test('a kind of device this server doesn’t know plays without a cap; a long name is refused', async () => {
    const { play, url, token, started } = await away()
    const s = await play({ profile: 'ios', device: 'watch' })
    expect(s.decision.video).toMatchObject({ height: 1080, bitrate: 8 * MBIT })
    expect(started().at(-1)).toMatchObject({ device: 'watch', limitedBy: 'remote' })
    const res = await fetch(`${url}/api/v1/items/movie/${SINTEL}/play`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ device: 'x'.repeat(33) }),
    })
    expect(res.status).toBe(400)
  })

  test('a quality the contract doesn’t know is refused', async () => {
    const { url, token } = await away()
    const res = await fetch(`${url}/api/v1/items/movie/${SINTEL}/play`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ quality: '12' }),
    })
    expect(res.status).toBe(400)
  })
})

/**
 * Sintel's 4K HDR version, 60 Mbit/s with 7.1 TrueHD, put first; the fixture's own becomes its
 * second, labelled 1080p.
 */
function addFourK(runtime: Awaited<ReturnType<typeof serve>>['runtime']) {
  const now = Date.now()
  runtime.db
    .insert(schema.mediaFiles)
    .values({
      id: 'fil_4k',
      itemId: `itm_${SINTEL}`,
      path: '/m/Sintel 4K.mkv',
      size: (60 * 1_000_000 * 100) / 8,
      sceneName: null,
      mediaInfo: {
        probe: {
          duration: 100,
          container: 'matroska,webm',
          video: {
            index: 0,
            codec: 'hevc',
            codecTag: null,
            profile: 'Main 10',
            width: 3840,
            height: 2160,
            bitDepth: 10,
            bitrate: 58_000_000,
            colorPrimaries: 'bt2020',
            colorTransfer: 'smpte2084',
            hdr: 'hdr10',
            dolbyVision: null,
          },
          audio: [
            {
              index: 1,
              codec: 'truehd',
              codecTag: null,
              profile: null,
              channels: 8,
              layout: '7.1',
              language: 'eng',
              title: null,
              default: true,
              bitrate: 0,
            },
          ],
          subtitles: [],
        },
      },
      addedAt: now,
    } as typeof schema.mediaFiles.$inferInsert)
    .run()
  runtime.database.raw.run(
    "UPDATE versions SET position = 1, label = '1080p' WHERE id = ?",
    `ver_${SINTEL}`,
  )
  runtime.db
    .insert(schema.versions)
    .values({
      id: 'ver_4k',
      itemId: `itm_${SINTEL}`,
      label: '4K',
      qualityProfileId: 'qp-hd',
      fileId: 'fil_4k',
      position: 0,
      createdAt: now,
    })
    .run()
}

describe('away, the chosen tracks carried across versions', () => {
  const MBIT = 1_000_000
  type Sub = { index: number; codec: string; language: string }

  /** Sintel as two 1080p versions at 4 Mbit/s, each with English sound and its own subtitles. */
  async function twoVersions(first: Sub[], second: Sub[]) {
    const served = await serve()
    const { runtime, url, token } = served
    runtime.network.save({
      ...defaultNetworkSettings,
      trustedProxies: '127.0.0.1',
      proxyHeaders: true,
    })
    const now = Date.now()
    // the fixture's own version, with its English text subtitle, waits for a file: only these two weigh
    runtime.database.raw.run(
      'UPDATE versions SET position = 9, file_id = NULL WHERE id = ?',
      `ver_${SINTEL}`,
    )
    const add = (n: number, subtitles: Sub[]) => {
      runtime.db
        .insert(schema.mediaFiles)
        .values({
          id: `fil_v${n}`,
          itemId: `itm_${SINTEL}`,
          path: `/m/Sintel v${n}.mkv`,
          size: (4 * MBIT * 100) / 8,
          sceneName: null,
          mediaInfo: {
            probe: {
              duration: 100,
              container: 'matroska,webm',
              video: {
                index: 0,
                codec: 'h264',
                codecTag: null,
                profile: 'High',
                width: 1920,
                height: 1080,
                bitDepth: 8,
                bitrate: 0,
                colorPrimaries: null,
                colorTransfer: null,
                hdr: 'none',
                dolbyVision: null,
              },
              audio: [
                {
                  index: 1,
                  codec: 'aac',
                  codecTag: null,
                  profile: null,
                  channels: 2,
                  layout: null,
                  language: 'eng',
                  title: null,
                  default: true,
                  bitrate: 0,
                },
              ],
              subtitles: subtitles.map((t) => ({
                ...t,
                title: null,
                forced: false,
                hi: false,
                default: false,
              })),
            },
          },
          addedAt: now,
        } as typeof schema.mediaFiles.$inferInsert)
        .run()
      runtime.db
        .insert(schema.versions)
        .values({
          id: `ver_v${n}`,
          itemId: `itm_${SINTEL}`,
          label: `Version ${n}`,
          qualityProfileId: 'qp-hd',
          fileId: `fil_v${n}`,
          position: n,
          createdAt: now,
        })
        .run()
    }
    add(1, first)
    add(2, second)
    const play = async (body: Record<string, unknown>) => {
      const res = await fetch(`${url}/api/v1/items/movie/${SINTEL}/play`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.9',
        },
        body: JSON.stringify(body),
      })
      expect(res.status).toBe(200)
      return (await res.json()) as {
        versionId: string
        quality: {
          choice: string
          offered: string[]
          ceilingMbps: number | null
          original: boolean
        }
        decision: {
          method: string
          subtitle: { id: string; delivery: string } | null
          audio: { id: string } | null
          reasons: { code: string }[]
        }
      }
    }
    return { ...served, play }
  }

  test('a picture subtitle on the first, the same language as text on the second: the second plays with it', async () => {
    const { play } = await twoVersions(
      [{ index: 2, codec: 'hdmv_pgs_subtitle', language: 'eng' }],
      [{ index: 2, codec: 'subrip', language: 'eng' }],
    )
    const s = await play({ profile: 'ios', subtitleId: 'fil_v1:2', audioId: 'fil_v1:1' })
    expect(s.versionId).toBe('ver_v2')
    // the English subtitle and sound came with it, as text the phone draws, not dropped
    expect(s.decision.subtitle).toMatchObject({ id: 'fil_v2:2' })
    expect(s.decision.subtitle?.delivery).not.toBe('burn-in')
    expect(s.decision.audio).toMatchObject({ id: 'fil_v2:1' })
    expect(s.decision.reasons[0]?.code).toBe('version.asIs')
  })

  test('a version with no match for the chosen subtitle doesn’t win over one that has it', async () => {
    const { play } = await twoVersions(
      [{ index: 2, codec: 'hdmv_pgs_subtitle', language: 'eng' }],
      [{ index: 2, codec: 'subrip', language: 'fre' }],
    )
    const s = await play({ profile: 'ios', subtitleId: 'fil_v1:2' })
    // the first, burning its English subtitle in, rather than the second without one
    expect(s.versionId).toBe('ver_v1')
    expect(s.decision.subtitle).toMatchObject({ id: 'fil_v1:2', delivery: 'burn-in' })
    expect(s.decision.reasons.map((r) => r.code)).not.toContain('version.asIs')
  })
})

describe('a picked version that has no file yet', () => {
  test('plays the first version with a file instead, and says which', async () => {
    const { runtime, api } = await serve()
    runtime.database.raw.run("UPDATE versions SET label = '1080p' WHERE id = ?", `ver_${SINTEL}`)
    runtime.db
      .insert(schema.versions)
      .values({
        id: 'ver_waiting',
        itemId: `itm_${SINTEL}`,
        label: '4K',
        qualityProfileId: 'qp-hd',
        fileId: null,
        position: 0,
        createdAt: Date.now(),
      })
      .run()
    // the person picked 4K, which waits for its file; the player names no version
    await api.playback.setPrefs({ params: item(SINTEL), body: { versionId: 'ver_waiting' } })
    const s = await api.playback.play({ params: item(SINTEL), body: { profile: 'ios' } })
    expect(s.versionId).toBe(`ver_${SINTEL}`)
    expect(s.decision.reasons[0]).toMatchObject({
      kind: 'warning',
      code: 'version.noFile',
      message: 'The 4K version has no file yet, so the 1080p version plays',
    })
    // the pick stays the person's: it plays once its file is here
    expect((await api.playback.prefs({ params: item(SINTEL) })).versionId).toBe('ver_waiting')
    // named in the request, a version with no file is still refused
    expect(
      await code(
        api.playback.play({
          params: item(SINTEL),
          body: { profile: 'ios', versionId: 'ver_waiting' },
        }),
      ),
    ).toBe('conflict')
  })
})

describe('watch state', () => {
  test('reports save the place; past 90% it’s watched, once, and Resume starts there', async () => {
    const { api, memberApi } = await serve()
    const session = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(
      await api.playback.progress({
        params: { id: session.id },
        body: { position: 42, paused: false },
      }),
    ).toMatchObject({ watched: false })
    expect((await api.library.item({ params: item(SINTEL) })).item.progress).toBe(0.42)
    // each person's own
    expect((await memberApi.library.item({ params: item(SINTEL) })).item.progress).toBeNull()
    const resumed = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(resumed.start).toBe(42)

    // a pause saves at once; past 90 seconds of 100 it's watched and the place is cleared
    expect(
      await api.playback.progress({
        params: { id: resumed.id },
        body: { position: 91, paused: true },
      }),
    ).toMatchObject({ watched: true })
    const watched = (await api.library.item({ params: item(SINTEL) })).item
    expect(watched).toMatchObject({ watched: true, progress: null })
    // the credits keep reporting: it isn't counted again
    expect(
      await api.playback.progress({
        params: { id: resumed.id },
        body: { position: 95, paused: false },
      }),
    ).toMatchObject({ watched: false })
  })

  test('played and unplayed, from the title’s menu', async () => {
    const { api, runtime } = await serve()
    await api.playback.itemProgress({ params: item(SINTEL), body: { position: 30 } })
    expect((await api.library.item({ params: item(SINTEL) })).item.progress).toBe(0.3)
    await api.playback.played({ params: item(SINTEL) })
    expect((await api.library.item({ params: item(SINTEL) })).item).toMatchObject({
      watched: true,
      progress: null,
    })
    await api.playback.played({ params: item(SINTEL) })
    const history = runtime.db.select().from(schema.watchHistory).get()
    expect(history).toMatchObject({ played: true, playCount: 2 })
    await api.playback.unplayed({ params: item(SINTEL) })
    expect((await api.library.item({ params: item(SINTEL) })).item.watched).toBe(false)
    expect(runtime.db.select().from(schema.watchHistory).all()).toEqual([])
  })

  test('Remove from Continue watching forgets the place and keeps the viewings', async () => {
    const { api, runtime } = await serve()
    await api.playback.played({ params: item(SINTEL) })
    await api.playback.itemProgress({ params: item(SINTEL), body: { position: 30 } })
    expect((await api.library.item({ params: item(SINTEL) })).item.progress).toBe(0.3)
    await api.playback.dismiss({ params: item(SINTEL) })
    expect((await api.library.item({ params: item(SINTEL) })).item).toMatchObject({
      watched: true,
      progress: null,
    })
    expect(runtime.db.select().from(schema.watchPositions).all()).toEqual([])
    expect(runtime.db.select().from(schema.watchHistory).get()).toMatchObject({ playCount: 1 })
    // playing it again brings it back
    await api.playback.itemProgress({ params: item(SINTEL), body: { position: 40 } })
    expect((await api.library.item({ params: item(SINTEL) })).item.progress).toBe(0.4)
    expect(await code(api.playback.dismiss({ params: item(999_999) }))).toBe('not-found')
  })

  test('the player’s picks are kept per person and title', async () => {
    const { api } = await serve()
    expect(await api.playback.prefs({ params: item(SINTEL) })).toEqual({
      versionId: null,
      audioId: null,
      subtitleId: null,
      subtitleOffsetMs: 0,
    })
    expect(
      await api.playback.setPrefs({
        params: item(SINTEL),
        body: { audioId: `fil_${SINTEL}:1`, subtitleOffsetMs: -250 },
      }),
    ).toMatchObject({ audioId: `fil_${SINTEL}:1`, subtitleOffsetMs: -250 })
    expect(
      await code(api.playback.setPrefs({ params: item(SINTEL), body: { versionId: 'ver_other' } })),
    ).toBe('invalid')
    // the pick is played next time
    const session = await api.playback.play({ params: item(SINTEL), body: {} })
    expect(session.decision.audio?.id).toBe(`fil_${SINTEL}:1`)
  })

  test('Next up: the next film in the collection, the first not yet watched', async () => {
    const { api } = await serve()
    expect((await api.playback.next({ params: item(SINTEL) })).item?.id).toBe(TEARS)
    // the last film has nothing after it
    expect((await api.playback.next({ params: item(TEARS) })).item).toBeNull()
    await api.playback.played({ params: item(TEARS) })
    // all watched after it: still the next one
    expect((await api.playback.next({ params: item(SINTEL) })).item?.id).toBe(TEARS)
  })

  test('a device’s reported profile is kept, and a report needs a device', async () => {
    const { api, runtime } = await serve()
    await api.playback.report({
      body: { base: 'web-chromium', containers: ['mp4', 'webm'], video: [{ codec: 'h264' }] },
    })
    expect(runtime.db.select().from(schema.deviceProfiles).all()).toHaveLength(1)
    expect(await code(api.playback.report({ body: { base: 'nothing-like-it' } }))).toBe('invalid')
  })
})
