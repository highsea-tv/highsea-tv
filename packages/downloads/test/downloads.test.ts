// SPDX-License-Identifier: AGPL-3.0-only
// Downloads on a real engine: grabbing by guid from the last search, the import job, replacing a
// release that stalls or carries an executable, seeding rules, and manual torrents.
import { afterEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { schema } from '@highsea-tv/db'
import { MOVIES } from '@highsea-tv/indexers/fake'
import { makeTorrent } from '@highsea-tv/torrent/testing'
import { REPLACE_MS, STALL_MS, STALLED_VIEW_MS, WAITING_FOR_VPN } from '../src/index.ts'
import { ITEM, LOOPBACK, setup, sintelSearch, until, VERSION } from './helpers.ts'

type T = Awaited<ReturnType<typeof setup>>
const open: T[] = []
afterEach(async () => {
  for (const t of open.splice(0)) await t.close()
})
async function start(options?: Parameters<typeof setup>[0]) {
  const t = await setup(options)
  open.push(t)
  return t
}

const data = (n: number) => new Uint8Array(randomBytes(n))
const BEST = 'fake-json:101'

describe('grabbing', () => {
  test('grabs from the last search, downloads, imports, and lets go after a move', async () => {
    const t = await start({ importer: async () => ({ ok: true, transfer: 'move' }) })
    const files = [{ path: 'Sintel.2010.1080p.BluRay.x264-GRP.mkv', data: data(600_000) }]
    await t.seed(101, files, 'Sintel.2010.1080p.BluRay.x264-GRP.mkv')
    await t.indexers.search(sintelSearch())

    const item = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    expect(item).toMatchObject({
      movieId: MOVIES.sintel.tmdbId,
      title: 'Sintel',
      year: 2010,
      release: 'Sintel.2010.1080p.BluRay.x264-GRP',
      quality: 'Bluray-1080p',
    })
    expect(t.history[0]).toMatchObject({ type: 'grabbed', indexer: 'Fake JSON', message: null })
    expect(t.indexers.get(t.indexer.id).stats.grabs24h).toBe(1)
    expect(t.seen.some((e) => e.topic === 'queue.updated')).toBe(true)

    await until(() => t.downloads.queue()[0]?.state === 'importing', 20_000, 'the download')
    await t.drain()
    expect(t.imports).toHaveLength(1)
    expect(t.imports[0]).toMatchObject({
      itemId: ITEM,
      versionId: VERSION,
      path: join(t.downloadsDir, 'movies', 'Sintel.2010.1080p.BluRay.x264-GRP.mkv'),
      force: false,
      grabbedAnyway: false,
    })
    const row = t.db.select().from(schema.downloads).get()
    expect(row?.state).toBe('completed')
    expect(row?.transfer).toBe('move')
    // a moved import lets the torrent go at once
    expect(row?.torrentId).toBeNull()
    expect(t.engine.list()).toEqual([])
    expect(t.downloads.queue()).toEqual([])
  }, 30_000)

  test('a hardlinked import keeps seeding under the indexer’s rules', async () => {
    const t = await start()
    t.indexers.setSeeding(t.indexer.id, { ratio: 1.5, minutes: null, minMinutes: 7200 })
    const files = [{ path: 'Sintel.mkv', data: data(300_000) }]
    await t.seed(101, files, 'Sintel.mkv')
    await t.indexers.search(sintelSearch())
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    const torrent = t.engine.list()[0]
    expect(torrent?.rule).toEqual({ ratio: 1.5, minutes: null, minMinutes: 7200 })
    expect(torrent?.category).toBe('movies')
    await until(() => t.downloads.queue()[0]?.state === 'importing', 20_000, 'the download')
    await t.drain()
    const [queued] = t.downloads.queue()
    expect(queued?.state).toBe('seeding')
    expect(t.downloads.torrents()[0]?.state).toBe('seeding')
    // a seeded event before the rule is met lets nothing go
    const id = torrent?.id as string
    t.downloads.onEngineEvent({ type: 'seeded', id })
    await t.drain()
    expect(t.engine.list()).toHaveLength(1)
    // once the rule is met the engine stops, and the torrent goes with its data
    t.engine.setRule(id, { ratio: 0, minutes: null, minMinutes: null })
    await until(() => t.engine.get(id).state === 'completed', 15_000, 'the rule to be met')
    await until(() => t.jobs.list({ status: ['queued'] }).length > 0, 2_000, 'the settle job')
    await t.drain()
    expect(t.engine.list()).toEqual([])
    expect(existsSync(join(t.downloadsDir, 'movies', 'Sintel.mkv'))).toBe(false)
    expect(t.downloads.queue()).toEqual([])
  }, 30_000)

  test('an indexer without its own rule seeds to the global default', async () => {
    const t = await start()
    await t.indexers.search(sintelSearch())
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    expect(t.engine.list()[0]?.rule).toEqual({ ratio: 2, minutes: 10_080, minMinutes: null })
  })

  test('a rejected release needs Grab anyway, and says so in the history', async () => {
    const t = await start()
    const { releases } = await t.indexers.search(sintelSearch())
    const rejected = releases.find((r) => !r.approved)
    expect(rejected).toBeDefined()
    const grab = (force?: boolean) =>
      t.downloads.grab({
        itemId: ITEM,
        versionId: VERSION,
        indexerId: t.indexer.id,
        guid: rejected?.guid ?? '',
        force,
      })
    await expect(grab()).rejects.toThrow('That release was rejected: 0 seeders; the minimum is 1')
    const item = await grab(true)
    expect(item.release).toBe(rejected?.title ?? '')
    expect(t.history.at(-1)?.message).toStartWith('Grabbed anyway; the decision engine rejected it')
  })

  test('a release grabbed anyway reaches the import as grabbed anyway', async () => {
    const t = await start()
    const { releases } = await t.indexers.search(sintelSearch())
    const rejected = releases.find((r) => !r.approved)
    if (!rejected) throw new Error('The fake indexer has no rejected release.')
    const id = Number(rejected.guid.split(':').at(-1))
    const name = `${rejected.title}.mkv`
    await t.seed(id, [{ path: name, data: data(300_000) }], name)
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: rejected.guid,
      force: true,
    })
    await until(() => t.downloads.queue()[0]?.state === 'importing', 20_000, 'the download')
    await t.drain()
    // the import doesn't judge its quality against the profile again (@highsea-tv/media)
    expect(t.imports[0]).toMatchObject({ releaseTitle: rejected.title, grabbedAnyway: true })
  })

  test('a release that left the cache, or one already downloading, is refused', async () => {
    const t = await start()
    await expect(
      t.downloads.grab({ itemId: ITEM, versionId: VERSION, indexerId: t.indexer.id, guid: BEST }),
    ).rejects.toThrow('That release is no longer in the search results. Search again.')
    await t.indexers.search(sintelSearch())
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await expect(
      t.downloads.grab({ itemId: ITEM, versionId: VERSION, indexerId: t.indexer.id, guid: BEST }),
    ).rejects.toThrow('That release is already downloading.')
  })
})

describe('protection and replacement', () => {
  test('a release with an executable is stopped before it downloads, blocklisted and replaced', async () => {
    const t = await start()
    const bad = makeTorrent({
      name: 'Sintel.2010.1080p.BluRay.x264-GRP',
      files: [
        { path: 'Sintel.2010.1080p.BluRay.x264-GRP/Sintel.mkv', data: data(40_000) },
        { path: 'Sintel.2010.1080p.BluRay.x264-GRP/Sintel.exe', data: data(1_000) },
      ],
    })
    t.fake.serve(101, bad.torrent)
    await t.indexers.search(sintelSearch())
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await t.drain()

    const rows = t.db.select().from(schema.downloads).all()
    const first = rows.find((r) => r.guid === BEST)
    expect(first?.state).toBe('failed')
    expect(first?.stateReason).toBe(
      'The release contains an executable file (Sintel.exe). It wasn’t downloaded, and it has been blocklisted.',
    )
    expect(t.downloads.blocklist().map((b) => b.sourceTitle)).toEqual([
      'Sintel.2010.1080p.BluRay.x264-GRP',
    ])
    // nothing of it was written
    expect(existsSync(join(t.downloadsDir, 'movies', 'Sintel.2010.1080p.BluRay.x264-GRP'))).toBe(
      false,
    )
    // the next best approved release took its place
    const queue = t.downloads.queue()
    expect(queue).toHaveLength(1)
    expect(queue[0]?.release).not.toBe('Sintel.2010.1080p.BluRay.x264-GRP')
    expect(t.history.map((h) => h.type)).toEqual(['grabbed', 'blocklisted', 'grabbed'])
    // a blocklisted release needs Grab anyway
    await expect(
      t.downloads.grab({ itemId: ITEM, versionId: VERSION, indexerId: t.indexer.id, guid: BEST }),
    ).rejects.toThrow('That release is blocklisted. Grab anyway takes it.')
  })

  test('stalled at 2 hours, replaced at 3, safe to run the check again', async () => {
    const t = await start()
    await t.indexers.search(sintelSearch())
    // nobody seeds the made-up torrent, so nothing ever arrives
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await until(() => t.engine.list()[0]?.state === 'downloading', 5_000, 'the torrent to start')
    const check = async () => {
      t.jobs.enqueue('downloads.stall', {})
      await t.drain()
    }
    await check()
    expect(t.downloads.queue()[0]?.state).toBe('downloading')
    t.clock.advance(STALL_MS)
    await check()
    await check()
    expect(t.downloads.queue()[0]).toMatchObject({ state: 'stalled', eta: null })
    // the engine keeps real time and the test's clock jumps, so it's a moment short of 2 hours
    expect(t.downloads.queue()[0]?.stateReason).toMatch(
      /^No peers or data for (119 minutes|2 hours)\./,
    )
    expect(t.downloads.queue()[0]?.stateReason).toEndWith(
      ' highsea will search for another release at 3 hours.',
    )
    t.clock.advance(REPLACE_MS - STALL_MS)
    await check()
    await check()
    expect(t.downloads.blocklist()).toHaveLength(1)
    expect(t.downloads.blocklist()[0]?.reason).toBe('No seeds for 3 hours.')
    const queue = t.downloads.queue()
    expect(queue).toHaveLength(1)
    expect(queue[0]?.release).not.toBe('Sintel.2010.1080p.BluRay.x264-GRP')
  })

  test('held by the VPN, waits for it, never counts as stalled, and finishes when it’s back', async () => {
    const t = await start()
    const files = [{ path: 'Sintel.2010.1080p.BluRay.x264-GRP.mkv', data: data(600_000) }]
    await t.seed(101, files, 'Sintel.2010.1080p.BluRay.x264-GRP.mkv')
    await t.indexers.search(sintelSearch())
    // the kill switch: the VPN took the engine's network away before the grab
    await t.engine.setBinding(null)
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await until(() => t.engine.list().length === 1, 5_000, 'the torrent to be added')
    expect(t.downloads.queue()[0]?.stateReason).toBe(WAITING_FOR_VPN)
    expect(t.downloads.queueFor(ITEM)[0]?.stateReason).toBe(WAITING_FOR_VPN)
    // three hours of outage: no stall, no replacement
    t.clock.advance(REPLACE_MS)
    t.jobs.enqueue('downloads.stall', {})
    await t.drain()
    expect(t.downloads.blocklist()).toEqual([])
    expect(t.downloads.queue()[0]).toMatchObject({
      release: 'Sintel.2010.1080p.BluRay.x264-GRP',
      stateReason: WAITING_FOR_VPN,
    })
    // the tunnel is back: it resumes by itself and finishes
    await t.engine.setBinding(LOOPBACK)
    await until(() => t.downloads.queue()[0]?.state === 'importing', 20_000, 'the download')
    expect(t.downloads.queue()[0]?.stateReason).toBeNull()
  }, 30_000)

  test('stalled after 30 minutes with no peers and no data, and downloading again when data comes', async () => {
    const t = await start()
    const files = [{ path: 'Sintel.mkv', data: data(400_000) }]
    const seeded = await t.seed(101, files, 'Sintel.mkv')
    // the only seeder is away when the grab starts
    const seederId = seeded.seeder.engine.list()[0]?.id ?? ''
    seeded.seeder.engine.pause(seederId)
    await t.indexers.search(sintelSearch())
    await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await until(() => t.engine.list()[0]?.state === 'downloading', 5_000, 'the torrent to start')
    await until(
      () => t.engine.list()[0]?.trackers[0]?.status === 'working',
      5_000,
      'the tracker’s answer',
    )
    const id = t.engine.list()[0]?.id ?? ''
    const check = async () => {
      t.jobs.enqueue('downloads.stall', {})
      await t.drain()
    }

    t.clock.advance(STALLED_VIEW_MS - 60_000)
    await check()
    expect(t.downloads.queue()[0]?.state).toBe('downloading')
    t.seen.splice(0)
    // a little over: the engine keeps real time, the test's clock jumps
    t.clock.advance(65_000)
    await check()
    const item = t.downloads.queue()[0]
    expect(item).toMatchObject({
      state: 'stalled',
      eta: null,
      peers: { connected: 0 },
      seeds: { connected: 0 },
    })
    expect(item?.stateReason).toBe(
      'No peers or data for 30 minutes. The trackers answer but know no one sharing it, and it has no web seeds. If nothing comes, highsea searches for another release at 3 hours.',
    )
    expect(t.downloads.torrent(id)).toMatchObject({ state: 'stalled' })
    expect(t.downloads.torrent(id).trackers[0]).toMatchObject({ kind: 'tracker' })
    // the change is pushed, so Downloads redraws without a reload
    expect(t.seen.some((e) => e.topic === 'torrents.updated')).toBe(true)

    // the seeder comes back: data flows and the torrent is downloading again by itself
    seeded.seeder.engine.resume(seederId)
    await until(
      () => ['downloading', 'importing'].includes(t.downloads.queue()[0]?.state ?? ''),
      20_000,
      'data to flow',
    )
  }, 40_000)

  test('Find another blocklists and grabs again from a new search when the cache is spent', async () => {
    const t = await start()
    await t.indexers.search(sintelSearch())
    const first = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    // the cache runs out: the next grab comes from a new search
    t.db.delete(schema.releases).run()
    const { replaced } = await t.downloads.searchAlternative(first.id)
    expect(t.searches).toEqual([ITEM])
    expect(replaced?.release).not.toBe(first.release)
    expect(t.downloads.blocklist()[0]?.reason).toBe('You asked for another release.')
  })

  test('with nothing left, the history says so', async () => {
    const t = await start()
    await t.indexers.search(sintelSearch())
    const first = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    t.fake.misbehave({ kind: 'empty' })
    t.db.delete(schema.releases).run()
    const { replaced } = await t.downloads.searchAlternative(first.id)
    expect(replaced).toBeNull()
    expect(t.history.at(-1)).toMatchObject({
      type: 'download-failed',
      message: 'No other approved release was found. highsea will try again on the next search.',
    })
  })
})

describe('acting on the rows a person picked', () => {
  const grabbed = async (options?: Parameters<typeof start>[0]) => {
    const t = await start(options)
    await t.indexers.search(sintelSearch())
    const item = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    return { t, item, id: item.torrentId as string }
  }

  test('each row is done, or skipped with why', async () => {
    const { t, id } = await grabbed()
    expect(await t.downloads.act('pause', [id, 'gone'])).toMatchObject({
      ids: [id],
      skipped: [{ id: 'gone', reason: 'not-found' }],
    })
    expect(t.downloads.outlines()[0]).toMatchObject({ id, state: 'paused', kind: 'movie' })
    expect(await t.downloads.act('pause', [id])).toMatchObject({
      ids: [],
      skipped: [{ id, reason: 'already' }],
    })
    expect((await t.downloads.act('resume', [id])).ids).toEqual([id])
    expect((await t.downloads.act('importAnyway', [id])).skipped[0]?.reason).toBe('already')
    expect((await t.downloads.act('setCategory', [id], { category: 'manual' })).ids).toEqual([id])
    expect(t.downloads.views([id])[0]?.category).toBe('manual')
    await expect(t.downloads.act('setCategory', [id], { category: 'nope' })).rejects.toThrow()
    expect(t.downloads.peers(id)).toEqual([])
  })

  test('replacing blocklists at once and searches in a job', async () => {
    const { t, item, id } = await grabbed()
    expect((await t.downloads.act('replace', [id])).ids).toEqual([id])
    expect(t.downloads.blocklist()).toMatchObject([
      { sourceTitle: item.release, cause: 'you', reason: 'You asked for another release.' },
    ])
    expect(t.downloads.outlines()).toEqual([])
    await t.drain()
    const next = t.downloads.queue()
    expect(next).toHaveLength(1)
    expect(next[0]?.release).not.toBe(item.release)
  })

  test('removing leaves nothing behind', async () => {
    const { t, id } = await grabbed()
    expect((await t.downloads.act('remove', [id], { deleteData: true })).ids).toEqual([id])
    expect(t.downloads.outlines()).toEqual([])
    expect(t.downloads.blocklist()).toEqual([])
  })

  test('a refused import stays listed once its torrent is gone', async () => {
    const { t, item, id } = await grabbed()
    t.raw.run(
      `UPDATE downloads SET state = 'import-blocked', state_reason = 'No.', torrent_id = NULL WHERE id = ?`,
      item.id,
    )
    await t.engine.remove(id, true)
    expect(t.downloads.outlines()).toMatchObject([{ id: item.id, state: 'import-blocked' }])
    expect(t.downloads.views([item.id])).toMatchObject([
      { id: item.id, torrentId: null, downloadId: item.id, stateReason: 'No.' },
    ])
    expect((await t.downloads.act('pause', [item.id])).skipped[0]?.reason).toBe('not-found')
    expect((await t.downloads.act('remove', [item.id])).ids).toEqual([item.id])
    expect(t.downloads.outlines()).toEqual([])
  })

  test('unblocking with a search can bring the same release back', async () => {
    const { t, item, id } = await grabbed()
    await t.downloads.act('replace', [id])
    const [blocked] = t.downloads.blocklist()
    // nothing else is waiting: only the search the unblocking asks for
    for (const j of t.jobs.list({ status: ['queued'] })) t.jobs.cancel(j.id)
    const done = await t.downloads.unblockMany([blocked?.id ?? '', 'gone'], true)
    expect(done).toMatchObject({ ids: [blocked?.id], skipped: [{ reason: 'not-found' }] })
    expect(t.downloads.blocklist()).toEqual([])
    await t.drain()
    expect(t.downloads.outlines().map((x) => x.name)).toHaveLength(1)
    expect(t.downloads.queue()[0]?.release).toBe(item.release)
  })
})

describe('imports', () => {
  test('a blocked import waits for the owner, and Import anyway runs it again', async () => {
    let calls = 0
    const t = await start({
      importer: async (input) =>
        ++calls === 1 && !input.force
          ? { ok: false, reason: 'The release contains an executable file (setup.exe).' }
          : { ok: true, transfer: 'hardlink' },
    })
    const files = [{ path: 'Sintel.mkv', data: data(200_000) }]
    await t.seed(101, files, 'Sintel.mkv')
    await t.indexers.search(sintelSearch())
    const item = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    await until(() => t.downloads.queue()[0]?.state === 'importing', 20_000, 'the download')
    await t.drain()
    expect(t.downloads.queue()[0]).toMatchObject({
      state: 'import-blocked',
      stateReason: 'The release contains an executable file (setup.exe).',
    })
    expect(t.downloads.issues()).toMatchObject([
      {
        id: `import-blocked-${item.id}`,
        refused: { id: item.id, reason: 'The release contains an executable file (setup.exe).' },
      },
    ])
    t.downloads.forceImport(item.id)
    await t.drain()
    expect(t.imports.map((i) => i.force)).toEqual([false, true])
    expect(t.db.select().from(schema.downloads).get()?.state).toBe('completed')
    // running the job again does nothing more
    t.jobs.enqueue('downloads.import', { downloadId: item.id, force: false })
    await t.drain()
    expect(t.imports).toHaveLength(2)
  }, 30_000)
})

describe('Downloads', () => {
  test('a manual magnet goes to the manual folder and isn’t in the queue', async () => {
    const t = await start()
    const view = await t.downloads.add({
      source: { magnet: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Notes' },
      paused: true,
    })
    expect(view).toMatchObject({
      name: 'Notes',
      category: 'manual',
      movieId: null,
      state: 'paused',
      savePath: join(t.downloadsDir, 'manual'),
    })
    expect(t.downloads.queue()).toEqual([])
    await expect(
      t.downloads.add({
        source: { magnet: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567' },
      }),
    ).rejects.toThrow('That torrent is already in Downloads.')
    await t.downloads.deleteTorrent(view.id, true)
    expect(t.downloads.torrents()).toEqual([])
  })

  test('limits and settings reach the engine', async () => {
    const t = await start()
    t.downloads.setLimits({ downloadRate: 1_000_000 })
    expect(t.engine.limits()).toMatchObject({
      downloadRate: 1_000_000,
      uploadRate: 0,
      maxActive: 3,
    })
    await t.downloads.saveSettings({ ...t.downloads.settings(), maxActive: 5 })
    expect(t.engine.limits().maxActive).toBe(5)
    expect(t.downloads.limits()).toEqual({ downloadRate: 1_000_000, uploadRate: 0 })
  })

  test('an import cut short by a restart runs again on start', async () => {
    const t = await start()
    await t.indexers.search(sintelSearch())
    const item = await t.downloads.grab({
      itemId: ITEM,
      versionId: VERSION,
      indexerId: t.indexer.id,
      guid: BEST,
    })
    t.db.update(schema.downloads).set({ state: 'importing' }).run()
    const stop = t.downloads.start()
    stop()
    expect(t.jobs.list({ status: ['queued'] }).map((j) => j.payload)).toContainEqual({
      downloadId: item.id,
      force: false,
    })
  })
})
