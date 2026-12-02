// SPDX-License-Identifier: AGPL-3.0-only
// TMDB's networks from its daily export (HT-152, ADR 0072): the file chosen before and after
// 08:00 UTC, the step back over a missing day and the stop after a week, the gzipped fixture's lines
// read with the malformed one skipped, a second run leaving the same rows, a network gone from the
// file removed, the search's ranking and `byId`, and the answer before the first download from the
// cached shows' networks. No network: the replay answers files.tmdb.org from the fixture.
import { afterEach, describe, expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'
import { schema } from '@highsea-tv/db'
import { EXPORT_DAYS_BACK, exportUrl, newestExportDay } from '../src/index.ts'
import { setup } from './helpers.ts'

let cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups) c()
  cleanups = []
})
const open = async (options?: Parameters<typeof setup>[0]) => {
  const t = await setup(options)
  cleanups.push(t.cleanup)
  t.clock.set(Date.UTC(2026, 11, 2, 9))
  t.fetch.requests.length = 0
  return t
}
const exportsAsked = (requests: string[]) => requests.filter((r) => r.includes('/p/exports/'))
const rows = (t: Awaited<ReturnType<typeof open>>) =>
  t.db
    .select()
    .from(schema.tmdbNetworks)
    .all()
    .sort((a, b) => a.id - b.id)

describe('the file', () => {
  test('today’s once it’s past 08:00 UTC, else yesterday’s', () => {
    expect(newestExportDay(Date.UTC(2026, 11, 2, 7, 59))).toBe('2026-12-01')
    expect(newestExportDay(Date.UTC(2026, 11, 2, 8, 0))).toBe('2026-12-02')
    expect(exportUrl('2026-12-02')).toBe(
      'https://files.tmdb.org/p/exports/tv_network_ids_12_02_2026.json.gz',
    )
  })

  test('a missing day steps back; a week of none stops and keeps the table', async () => {
    const missing = new Set(['12_02_2026', '12_01_2026'])
    const t = await open({
      onRequest: (url) =>
        url.hostname === 'files.tmdb.org' && [...missing].some((d) => url.pathname.includes(d))
          ? new Response('AccessDenied', { status: 403 })
          : undefined,
    })
    const run = await t.metadata.jobs.runNetworks()
    expect(run.file).toBe('2026-11-30')
    expect(exportsAsked(t.fetch.requests)).toHaveLength(3)

    const none = await open({
      onRequest: (url) =>
        url.hostname === 'files.tmdb.org' ? new Response('Not found', { status: 404 }) : undefined,
    })
    expect(await none.metadata.jobs.runNetworks()).toEqual({
      file: null,
      networks: 0,
      skipped: 0,
      removed: 0,
      kept: true,
    })
    expect(exportsAsked(none.fetch.requests)).toHaveLength(EXPORT_DAYS_BACK)
    expect(rows(none)).toEqual([])
  })
})

describe('the table', () => {
  test('the fixture’s lines, the malformed one skipped; a second run leaves the same rows', async () => {
    const t = await open()
    expect(await t.metadata.jobs.runNetworks()).toEqual({
      file: '2026-12-02',
      networks: 29,
      skipped: 1,
      removed: 0,
      kept: false,
    })
    const first = rows(t)
    expect(first).toHaveLength(29)
    expect(first.find((n) => n.id === 3186)).toEqual({
      id: 3186,
      name: 'HBO Max',
      searchName: 'hbo max',
    })
    await t.metadata.jobs.runNetworks()
    expect(rows(t)).toEqual(first)
  })

  test('a network gone from the file is removed', async () => {
    let lines = '{"id":49,"name":"HBO"}\n{"id":332,"name":"BBC Two"}\n'
    const t = await open({
      onRequest: (url) =>
        url.hostname === 'files.tmdb.org' ? new Response(gzipSync(lines)) : undefined,
    })
    await t.metadata.jobs.runNetworks()
    expect(rows(t).map((n) => n.id)).toEqual([49, 332])
    lines = '{"id":332,"name":"BBC Two"}\n'
    expect((await t.metadata.jobs.runNetworks()).removed).toBe(1)
    expect(rows(t).map((n) => n.id)).toEqual([332])
  })
})

describe('a file that fails or falls short', () => {
  // the coordinator's review of 2026-12-02: a `.pipe()`d body's error had no listener, so it was
  // thrown outside the job and ended the process
  test('a body that drops midway fails the run, nothing uncaught, and the table is kept', async () => {
    let drop = false
    const t = await open({
      onRequest: (url) => {
        if (url.hostname !== 'files.tmdb.org' || !drop) return undefined
        const half = gzipSync('{"id":49,"name":"HBO"}\n'.repeat(200)).subarray(0, 40)
        return new Response(
          new ReadableStream({
            pull(c) {
              c.enqueue(half)
              c.error(new Error('the connection dropped'))
            },
          }),
        )
      },
    })
    await t.metadata.jobs.runNetworks()
    const before = rows(t)
    expect(before).toHaveLength(29)
    const uncaught: unknown[] = []
    const listen = (e: unknown) => uncaught.push(e)
    process.on('uncaughtException', listen)
    process.on('unhandledRejection', listen)
    try {
      drop = true
      await expect(t.metadata.jobs.runNetworks()).rejects.toThrow()
      await new Promise((r) => setTimeout(r, 20))
    } finally {
      process.off('uncaughtException', listen)
      process.off('unhandledRejection', listen)
    }
    expect(uncaught).toEqual([])
    expect(rows(t)).toEqual(before)
  })

  test('a corrupt file fails the run the same way', async () => {
    const t = await open({
      onRequest: (url) =>
        url.hostname === 'files.tmdb.org' ? new Response('not gzip at all') : undefined,
    })
    await expect(t.metadata.jobs.runNetworks()).rejects.toThrow()
    expect(rows(t)).toEqual([])
  })

  test('a valid file with under half the table’s networks is kept out, for the next run', async () => {
    let lines: string | null = null
    const t = await open({
      onRequest: (url) =>
        url.hostname === 'files.tmdb.org' && lines !== null
          ? new Response(gzipSync(lines))
          : undefined,
    })
    await t.metadata.jobs.runNetworks()
    const before = rows(t)
    lines = '{"id":49,"name":"HBO"}\n{"id":332,"name":"BBC Two"}\n'
    expect(await t.metadata.jobs.runNetworks()).toEqual({
      file: '2026-12-02',
      networks: 2,
      skipped: 0,
      removed: 0,
      kept: true,
    })
    expect(rows(t)).toEqual(before)
    // half or more is a real file: 15 of the 29 are written, the other 14 removed
    lines = `${before
      .slice(0, 15)
      .map((n) => JSON.stringify({ id: n.id, name: n.name }))
      .join('\n')}\n`
    expect((await t.metadata.jobs.runNetworks()).removed).toBe(14)
  })
})

describe('the search', () => {
  test('before the first download: the cached shows’ networks, and it says so', async () => {
    const t = await open()
    await t.metadata.show(87108)
    expect(t.metadata.discover.networks.search('')).toEqual({
      items: [{ id: 49, name: 'HBO' }],
      source: 'library',
    })
    expect(t.metadata.discover.networks.byId(49).source).toBe('library')
    expect(t.metadata.discover.networks.byId(213)).toEqual({ items: [], source: 'library' })
  })

  test('a word’s start first, the library’s networks first within it, then by name', async () => {
    const t = await open()
    await t.metadata.jobs.runNetworks()
    const hbo = t.metadata.discover.networks.search('hbo')
    expect(hbo.source).toBe('tmdb')
    expect(hbo.items.map((n) => n.id)).toEqual([49, 1590, 3186])
    // "max" starts a word in HBO Max only; "ney" is inside the Disney names, matched all the same
    expect(t.metadata.discover.networks.search('max').items.map((n) => n.name)).toEqual(['HBO Max'])
    expect(t.metadata.discover.networks.search('disc').items.map((n) => n.name)).toEqual([
      'Discovery',
      'Discovery Channel',
    ])
    expect(t.metadata.discover.networks.search('ney').items.map((n) => n.name)).toEqual([
      'Disney Channel',
      'Disney+',
    ])
    // nothing in the library: an empty query lists by name
    expect(t.metadata.discover.networks.search('').items[0]?.name).toBe('ABC')
    // a library show on HBO (49) puts its network first
    await t.metadata.show(87108)
    const now = t.clock.now()
    t.db
      .insert(schema.mediaItems)
      .values({
        id: 'itm_show',
        type: 'show',
        tmdbId: 87108,
        title: 'Chernobyl',
        sortTitle: 'chernobyl',
        status: 'wanted',
        monitored: true,
        minimumAvailability: 'released',
        qualityProfileId: 'qp_hd',
        rootFolder: '/data/shows',
        path: '/data/shows/Chernobyl',
        addedAt: now,
        updatedAt: now,
      })
      .run()
    // the library's networks are kept between searches, and read again once its shows change
    expect(t.metadata.discover.networks.search('').items[0]).toEqual({ id: 49, name: 'HBO' })
    expect(t.metadata.discover.networks.byId(3186)).toEqual({
      items: [{ id: 3186, name: 'HBO Max' }],
      source: 'tmdb',
    })
    expect(t.metadata.discover.networks.search('%').items).toEqual([])
  })
})
