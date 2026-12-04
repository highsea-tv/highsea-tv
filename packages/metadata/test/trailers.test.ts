// SPDX-License-Identifier: AGPL-3.0-only
// A trailer's own picture (HT-184): YouTube's thumbnail for the video, served through the image
// route, a smaller one when YouTube has no larger, the title's backdrop when it has none or doesn't
// answer, and a video YouTube reports gone left out. YouTube is answered by the replay's
// placeholders, or by the answers these tests force: nothing reaches the network.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { schema } from '@highsea-tv/db'
import { eq } from 'drizzle-orm'
import { parseImageUrl } from '../src/index.ts'
import type { ReplayOptions } from '../src/replay.ts'
import { setup } from './helpers.ts'

/** Metropolis: one trailer on YouTube, `ZAvzaOxDt2c`, in its recording. */
const METROPOLIS = 19
const TRAILER = 'ZAvzaOxDt2c'
/** Chernobyl: two trailers. */
const CHERNOBYL = 87108

let cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups) c()
  cleanups = []
})

/** YouTube's answer for some thumbnails, by name (`maxresdefault`), the replay's for the rest. */
const youtube =
  (answers: Record<string, () => Response | undefined>, asked: string[] = []) =>
  (url: URL) => {
    if (url.hostname !== 'i.ytimg.com') return undefined
    asked.push(url.pathname)
    const name = url.pathname.split('/').pop()?.replace('.jpg', '') ?? ''
    return answers[name]?.()
  }
const notFound = () =>
  new Response(new Uint8Array([0xff, 0xd8]), {
    status: 404,
    headers: { 'content-type': 'image/jpeg' },
  })

async function open(onRequest?: ReplayOptions['onRequest']) {
  const t = await setup({ onRequest })
  cleanups.push(t.cleanup)
  return t
}

const refOf = (url: string | null | undefined) => {
  const ref = url ? parseImageUrl(url) : null
  if (!ref) throw new Error(`not an image address: ${url}`)
  return ref
}

describe('a trailer’s picture', () => {
  test('is its own YouTube thumbnail, served through the server at a backdrop’s sizes', async () => {
    const asked: string[] = []
    const t = await open(youtube({}, asked))
    const m = await t.metadata.movie(METROPOLIS)
    expect(m.videos.map((v) => v.still)).toEqual([
      `/api/v1/images/movie/${METROPOLIS}/backdrop/w780/yt_${TRAILER}.jpg`,
    ])
    // opening the page asks YouTube nothing: only the picture, when it's drawn
    expect(asked).toEqual([])
    const ref = refOf(m.videos[0]?.still)
    const image = await t.metadata.images.get(ref)
    expect(image).toMatchObject({ contentType: 'image/jpeg' })
    expect(image.standIn).toBeUndefined()
    expect(image.path).toBe(join(t.imagesDir, 'w780', `yt_${TRAILER}.jpg`))
    expect(readFileSync(image.path).length).toBe(image.bytes)
    // the largest, 16:9 one; kept, so it's asked for once
    await t.metadata.images.get(ref)
    expect(asked).toEqual([`/vi/${TRAILER}/maxresdefault.jpg`])
    const row = t.db
      .select()
      .from(schema.images)
      .where(eq(schema.images.path, `/yt_${TRAILER}.jpg`))
      .get()
    expect(row).toMatchObject({
      ownerType: 'movie',
      ownerId: METROPOLIS,
      kind: 'backdrop',
      size: 'w780',
    })
  })

  test('a card’s size is YouTube’s 16:9 medium one', async () => {
    const asked: string[] = []
    const t = await open(youtube({}, asked))
    const ref = refOf((await t.metadata.movie(METROPOLIS)).videos[0]?.still)
    await t.metadata.images.get({ ...ref, size: 'w300' })
    expect(asked).toEqual([`/vi/${TRAILER}/mqdefault.jpg`])
  })

  test('without the larger sizes, the next smaller one', async () => {
    const asked: string[] = []
    const t = await open(youtube({ maxresdefault: notFound, sddefault: notFound }, asked))
    const ref = refOf((await t.metadata.movie(METROPOLIS)).videos[0]?.still)
    const image = await t.metadata.images.get(ref)
    expect(image.standIn).toBeUndefined()
    expect(asked).toEqual([
      `/vi/${TRAILER}/maxresdefault.jpg`,
      `/vi/${TRAILER}/sddefault.jpg`,
      `/vi/${TRAILER}/hqdefault.jpg`,
    ])
  })

  test('a video YouTube reports gone: the backdrop stands in, then it isn’t offered', async () => {
    const asked: string[] = []
    const t = await open(
      youtube({ maxresdefault: notFound, sddefault: notFound, hqdefault: notFound }, asked),
    )
    const m = await t.metadata.movie(METROPOLIS)
    const image = await t.metadata.images.get(refOf(m.videos[0]?.still))
    expect(image.standIn).toBe(true)
    // the title's backdrop at the same size, as its page shows it
    expect(image.path).toBe(join(t.imagesDir, 'w780', refOf(m.art.still).file.slice(1)))
    expect((await t.metadata.movie(METROPOLIS)).videos).toEqual([])
    expect(t.metadata.cachedMovie(METROPOLIS)?.videos).toEqual([])
    // an address already on a page still draws the backdrop, without asking YouTube again
    asked.length = 0
    expect((await t.metadata.images.get(refOf(m.videos[0]?.still))).standIn).toBe(true)
    expect(asked).toEqual([])
  })

  test('YouTube not answering: the backdrop stands in, nothing is kept, and it rests', async () => {
    const asked: string[] = []
    let down = true
    const t = await open(
      youtube(
        {
          maxresdefault: () => (down ? new Response('busy', { status: 503 }) : undefined),
        },
        asked,
      ),
    )
    const m = await t.metadata.movie(METROPOLIS)
    const ref = refOf(m.videos[0]?.still)
    expect((await t.metadata.images.get(ref)).standIn).toBe(true)
    // not gone: still offered, and nothing stored under its name
    expect((await t.metadata.movie(METROPOLIS)).videos).toHaveLength(1)
    expect(
      t.db
        .select()
        .from(schema.images)
        .where(eq(schema.images.path, `/yt_${TRAILER}.jpg`))
        .all(),
    ).toEqual([])
    // resting: the next picture doesn't wait on YouTube
    expect((await t.metadata.images.get(ref)).standIn).toBe(true)
    expect(asked).toEqual([`/vi/${TRAILER}/maxresdefault.jpg`])
    // a quarter of an hour on, it's asked again
    down = false
    t.clock.advance(15 * 60 * 1000)
    expect((await t.metadata.images.get(ref)).standIn).toBeUndefined()
  })

  test('a show’s trailers have theirs too', async () => {
    const t = await open()
    const show = await t.metadata.show(CHERNOBYL)
    expect(show.videos.map((v) => v.still)).toEqual([
      `/api/v1/images/show/${CHERNOBYL}/backdrop/w780/yt_s9APLXM9Ei8.jpg`,
      `/api/v1/images/show/${CHERNOBYL}/backdrop/w780/yt_PMlwjCID3Io.jpg`,
    ])
    const image = await t.metadata.images.get(refOf(show.videos[0]?.still))
    expect(image.standIn).toBeUndefined()
  })

  test('only at a backdrop’s kind and sizes', async () => {
    const t = await open()
    for (const url of [
      `/api/v1/images/movie/${METROPOLIS}/poster/w342/yt_${TRAILER}.jpg`,
      `/api/v1/images/movie/${METROPOLIS}/backdrop/w92/yt_${TRAILER}.jpg`,
    ]) {
      const ref = parseImageUrl(url)
      if (!ref) continue
      await expect(t.metadata.images.get(ref)).rejects.toMatchObject({ code: 'not-found' })
    }
  })
})
