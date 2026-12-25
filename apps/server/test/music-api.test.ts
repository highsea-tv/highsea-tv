// SPDX-License-Identifier: AGPL-3.0-only
// Music over HTTP (HT-101): the admin's routes, the apps' with a song's play by ranges on
// `/stream/music/{token}`, Now playing and its history naming the song, a cover with its ETag,
// playlists, Search, and someone without the music library hearing none of it. Rows are written
// straight in, as the scan would leave them, so no ffprobe is needed, except for a Music folder
// added in Media management (HT-121), whose scan reads a file made here with ffmpeg.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { schema } from '@highsea-tv/db'
import { hasFfmpeg, runTool } from '@highsea-tv/media/testing'
import type { Runtime } from '@highsea-tv/runtime'
import { createApi } from '../src/api/app.ts'
import { createHttpServer } from '../src/http.ts'
import { createStream } from '../src/stream/index.ts'
import { BYTES, bootRuntime, cleanup, meta, OWNER, SIZE, tokenFor, withOwner } from './helpers.ts'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
  await cleanup()
})

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

/** Blur's Parklife with two FLAC tracks and its folder's cover, under a Music root folder. */
function parklife(runtime: Runtime, dir: string) {
  const root = join(dir, 'music')
  const album = join(root, 'Blur', 'Parklife (1994)')
  mkdirSync(album, { recursive: true })
  runtime.media.rootFolders.add({ path: root, kind: 'music' })
  writeFileSync(join(album, 'folder.png'), PNG)
  const now = Date.now()
  const { db } = runtime
  db.insert(schema.musicArtists)
    .values({
      id: 'ar_blur',
      name: 'Blur',
      sortName: 'blur',
      nameKey: 'blur',
      path: join(root, 'Blur'),
      rootFolder: root,
      source: 'tags',
      addedAt: now,
      updatedAt: now,
    })
    .run()
  db.insert(schema.musicAlbums)
    .values({
      id: 'al_parklife',
      artistId: 'ar_blur',
      title: 'Parklife',
      sortTitle: 'parklife',
      year: 1994,
      released: '1994-04-25',
      path: album,
      rootFolder: root,
      coverFile: join(album, 'folder.png'),
      source: 'tags',
      addedAt: now,
      updatedAt: now,
    })
    .run()
  for (const [n, title] of [
    [1, 'Girls & Boys'],
    [2, 'Tracy Jacks'],
  ] as const) {
    const path = join(album, `0${n}.flac`)
    writeFileSync(path, BYTES)
    db.insert(schema.musicTracks)
      .values({
        id: `tr_${n}`,
        albumId: 'al_parklife',
        number: n,
        title,
        path,
        size: SIZE,
        mtime: now,
        format: 'FLAC',
        codec: 'flac',
        duration: 240,
        bitrate: 900,
        sampleRate: 44100,
        bitDepth: 16,
        channels: 2,
        addedAt: now,
        updatedAt: now,
      })
      .run()
  }
}

async function serving() {
  const runtime = await bootRuntime()
  const dir = mkdtempSync(join(tmpdir(), 'highsea-music-api-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const { owner, token } = await withOwner(runtime)
  parklife(runtime, dir)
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
  const call = (path: string, init: RequestInit & { as?: string } = {}) =>
    fetch(`${url}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${init.as ?? token}`,
        'content-type': 'application/json',
        ...(init.headers as Record<string, string>),
      },
    })
  return { runtime, url, owner, token, call }
}

describe('the admin’s music', () => {
  test('artists, an album with its files, the folders, and naming saved', async () => {
    const { call } = await serving()
    const artists = (await (await call('/api/v1/artists')).json()) as { name: string }[]
    expect(artists.map((a) => a.name)).toEqual(['Blur'])
    const album = (await (await call('/api/v1/albums/al_parklife')).json()) as {
      cover: string
      discList: { tracks: { title: string }[] }[]
    }
    expect(album.cover).toBe('/api/v1/images/music/album/al_parklife')
    expect(album.discList[0]?.tracks.map((t) => t.title)).toEqual(['Girls & Boys', 'Tracy Jacks'])
    const [folder] = (await (await call('/api/v1/music/folders')).json()) as {
      albums: number
      tracks: number
    }[]
    expect(folder).toMatchObject({ albums: 1, tracks: 2 })
    expect((await call('/api/v1/albums/al_nope')).status).toBe(404)
    const naming = (await (await call('/api/v1/settings/trackNaming')).json()) as Record<
      string,
      unknown
    >
    const saved = await call('/api/v1/settings/trackNaming', {
      method: 'PUT',
      body: JSON.stringify({ ...naming, standardFormat: '{Album Title}/{track:00}' }),
    })
    expect(saved.status).toBe(200)
    const refused = await call('/api/v1/settings/trackNaming', {
      method: 'PUT',
      body: JSON.stringify({ ...naming, standardFormat: '{Album Title}' }),
    })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: { details: unknown } }).error.details).toEqual({
      reason: 'standardFormat',
    })
  })
})

describe.skipIf(!hasFfmpeg)('a Music folder added (HT-121)', () => {
  test('queues its scan, and its album appears without Scan now', async () => {
    const { runtime, call } = await serving()
    const root = mkdtempSync(join(tmpdir(), 'highsea-music-added-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const album = join(root, 'Pulp', 'Different Class (1995)')
    mkdirSync(album, { recursive: true })
    // one second of a tone, tagged as Picard tags a FLAC
    await runTool('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1:sample_rate=44100',
      ...Object.entries({
        title: 'Common People',
        artist: 'Pulp',
        ALBUMARTIST: 'Pulp',
        album: 'Different Class',
        TRACKNUMBER: '1',
        date: '1995-10-30',
      }).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]),
      '-y',
      join(album, '01 - Common People.flac'),
    ])
    const added = await call('/api/v1/rootfolders', {
      method: 'POST',
      body: JSON.stringify({ path: root, kind: 'music' }),
    })
    expect(added.status).toBe(201)
    const queued = runtime.jobs
      .list({ status: ['queued'] })
      .filter((j) => j.type === 'music.scan')
      .map((j) => j.payload)
    expect(queued).toEqual([{ folder: root }])
    await runtime.jobs.tick()
    await runtime.jobs.idle()
    const library = (await (await call('/api/v1/music')).json()) as {
      albums: { title: string }[]
    }
    expect(library.albums.map((a) => a.title).sort()).toEqual(['Different Class', 'Parklife'])
  })
})

describe('the apps’ music', () => {
  test('a song plays by ranges, shows on Now playing with its album, and lands in the history', async () => {
    const { call, url } = await serving()
    const library = (await (await call('/api/v1/music')).json()) as { albums: unknown[] }
    expect(library.albums).toHaveLength(1)
    const queue = await call('/api/v1/music/queue', {
      method: 'POST',
      body: JSON.stringify({ source: { album: 'al_parklife' } }),
    })
    expect(((await queue.json()) as unknown[]).length).toBe(2)
    const res = await call('/api/v1/music/tracks/tr_1/play', { method: 'POST', body: '{}' })
    expect(res.status).toBe(200)
    const play = (await res.json()) as {
      id: string
      url: string
      method: string
      contentType: string
    }
    expect(play).toMatchObject({ method: 'direct-play', contentType: 'audio/flac' })
    // the token is the credential: no header needed
    const range = await fetch(`${url}${play.url}`, { headers: { range: 'bytes=100-199' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-type')).toBe('audio/flac')
    expect(range.headers.get('content-range')).toBe(`bytes 100-199/${SIZE}`)
    expect(Buffer.from(await range.arrayBuffer())).toEqual(BYTES.subarray(100, 200))
    const now = (await (await call('/api/v1/sessions')).json()) as {
      sessions: { id: string; item: { song?: { album: { id: string } } } }[]
    }
    expect(now.sessions.map((s) => s.item.song?.album.id)).toEqual(['al_parklife'])
    expect(
      (
        await call(`/api/v1/music/plays/${play.id}/progress`, {
          method: 'POST',
          body: JSON.stringify({ position: 130, paused: false }),
        })
      ).status,
    ).toBe(204)
    expect((await call(`/api/v1/music/plays/${play.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(`${url}${play.url}`)).status).toBe(404)
    const history = (await (await call('/api/v1/sessions/history')).json()) as {
      item: { title: string }
      finished: boolean
    }[]
    expect(history.map((h) => [h.item.title, h.finished])).toEqual([['Girls & Boys', true]])
    // Home's Recently played has the album the queue played
    const home = (await (await call('/api/v1/home?client=web')).json()) as {
      id: string
      layout: string
    }[]
    expect(home.find((r) => r.id === 'recent-music')?.layout).toBe('music')
  })

  test('Now playing’s Stop ends a song, and the player hears who stopped it', async () => {
    const { call } = await serving()
    const play = (await (
      await call('/api/v1/music/tracks/tr_2/play', { method: 'POST', body: '{}' })
    ).json()) as { id: string }
    const stopped = await call(`/api/v1/sessions/${play.id}/stop`, {
      method: 'POST',
      body: JSON.stringify({ message: 'Bedtime' }),
    })
    expect(stopped.status).toBe(200)
    const report = await call(`/api/v1/music/plays/${play.id}/progress`, {
      method: 'POST',
      body: JSON.stringify({ position: 10, paused: false }),
    })
    expect(report.status).toBe(404)
    expect(((await report.json()) as { error: { details: unknown } }).error.details).toEqual({
      reason: 'stopped',
      by: OWNER.displayName,
      message: 'Bedtime',
    })
  })

  test('a cover with its ETag, then 304; Search finds the album and its songs', async () => {
    const { call } = await serving()
    const cover = await call('/api/v1/images/music/album/al_parklife')
    expect(cover.status).toBe(200)
    expect(cover.headers.get('content-type')).toBe('image/png')
    expect(cover.headers.get('cache-control')).toBe('private, max-age=86400')
    const etag = cover.headers.get('etag') as string
    expect(Buffer.from(await cover.arrayBuffer())).toEqual(PNG)
    const again = await call('/api/v1/images/music/album/al_parklife', {
      headers: { 'if-none-match': etag },
    })
    expect(again.status).toBe(304)
    expect((await call('/api/v1/images/music/artist/ar_blur')).status).toBe(404)
    expect((await call('/api/v1/images/music/album/al_parklife', { as: 'nope' })).status).toBe(401)
    const found = (await (await call('/api/v1/search?query=parklife')).json()) as {
      sections: { kind: string }[]
    }
    expect(found.sections.map((s) => s.kind)).toContain('albums')
    // the admin's search: the album with its cover, the artist without a photo, staff alone
    const find = async (q: string) =>
      (await call(`/api/v1/library/find?query=${encodeURIComponent(q)}`)).json()
    expect(await find('parklife')).toEqual([
      {
        kind: 'album',
        id: 'al_parklife',
        title: 'Parklife',
        year: 1994,
        artist: 'Blur',
        art: '/api/v1/images/music/album/al_parklife',
      },
    ])
    expect(await find('BLUR')).toMatchObject([{ kind: 'artist', id: 'ar_blur', art: null }])
    expect(await find(' ')).toEqual([])
    expect((await call('/api/v1/library/find?query=blur', { as: 'nope' })).status).toBe(401)
  })

  test('a playlist is the profile’s own', async () => {
    const { call } = await serving()
    const made = await call('/api/v1/music/playlists', {
      method: 'POST',
      body: JSON.stringify({ name: 'Mornings', songs: ['tr_1', 'tr_2'] }),
    })
    const { id } = (await made.json()) as { id: string }
    const detail = (await (await call(`/api/v1/music/playlists/${id}`)).json()) as {
      songs: { title: string }[]
    }
    expect(detail.songs.map((s) => s.title)).toEqual(['Girls & Boys', 'Tracy Jacks'])
    expect((await call(`/api/v1/music/playlists/${id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await call(`/api/v1/music/playlists/${id}`)).status).toBe(404)
  })

  test('plays that count order Most played; a skip early on doesn’t count', async () => {
    const { call } = await serving()
    /** A play of a song, heard `seconds` in, then ended. */
    const hear = async (id: string, seconds: number) => {
      const play = (await (
        await call(`/api/v1/music/tracks/${id}/play`, { method: 'POST', body: '{}' })
      ).json()) as { id: string }
      await call(`/api/v1/music/plays/${play.id}/progress`, {
        method: 'POST',
        body: JSON.stringify({ position: seconds, paused: false }),
      })
      expect((await call(`/api/v1/music/plays/${play.id}`, { method: 'DELETE' })).status).toBe(204)
    }
    // Tracy Jacks heard through twice; Girls & Boys once, and skipped three times
    await hear('tr_2', 240)
    await hear('tr_2', 130)
    await hear('tr_1', 125)
    for (const _ of [1, 2, 3]) await hear('tr_1', 20)
    const songs = (await (await call('/api/v1/music/songs')).json()) as {
      title: string
      plays: number
    }[]
    const mostPlayed = [...songs].sort((a, b) => b.plays - a.plays)
    expect(mostPlayed.map((s) => [s.title, s.plays])).toEqual([
      ['Tracy Jacks', 2],
      ['Girls & Boys', 1],
    ])
  })

  test('someone without the music library hears none of it', async () => {
    const { runtime, owner, call } = await serving()
    const invite = runtime.auth.users.invite(
      { displayName: 'Kid', email: null, role: 'user', libraries: ['movies'] },
      { id: owner.id, name: OWNER.username },
      meta,
    )
    const accepted = await runtime.auth.links.accept(
      invite.link.split('/').pop() as string,
      { password: 'a long enough password' },
      meta,
    )
    const kid = tokenFor(runtime, accepted.session.user.id)
    const library = (await (await call('/api/v1/music', { as: kid })).json()) as {
      albums: unknown[]
    }
    expect(library.albums).toEqual([])
    // nor Songs, nor the play counts Most played is sorted by
    await call('/api/v1/music/tracks/tr_1/play', { method: 'POST', body: '{}' })
    expect(await (await call('/api/v1/music/songs', { as: kid })).json()).toEqual([])
    expect((await call('/api/v1/music/albums/al_parklife', { as: kid })).status).toBe(404)
    expect(
      (await call('/api/v1/music/tracks/tr_1/play', { as: kid, method: 'POST', body: '{}' }))
        .status,
    ).toBe(404)
    expect((await call('/api/v1/images/music/album/al_parklife', { as: kid })).status).toBe(404)
    // and the admin's music is staff's
    expect((await call('/api/v1/artists', { as: kid })).status).toBe(403)
  })
})
