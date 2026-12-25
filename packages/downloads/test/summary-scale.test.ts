// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard at the owner's queue: about 1,700 downloads, nearly all waiting their turn, each
// torrent with its piece hashes in the database. The Network widget's counts, the Queue widget's
// summary and the pages of Activity › Queue and Downloads are asked every second or two while they're
// open, on the server's one thread, so none may build the whole list; each must still say what the
// whole list says.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { QueueState } from '../src/index.ts'
import { ITEM, makeTorrent, setup, until, VERSION } from './helpers.ts'

const TORRENTS = 1_700
const LIMIT = 20
const PAGE = 100
/** Those downloading at once, each read in full to tell a stalled one: a few, however long the list. */
const ACTIVE = 3
/** A real film's piece hashes: 8 GB in 1 MiB pieces is about 150 KB of them. */
const INFO_BYTES = 150_000

/** Three tabs as the contract's `queueFilters` splits them; the split is the caller's. */
const queueFilters = {
  all: () => true,
  waiting: (x: QueueState) => x === 'downloading' || x === 'queued' || x === 'checking',
  issues: (x: QueueState) => x === 'stalled' || x === 'import-blocked' || x === 'error',
}

let s: Awaited<ReturnType<typeof setup>>

beforeAll(async () => {
  s = await setup()
  for (let i = 0; i < TORRENTS; i++) {
    const name = `Film.${i}.1080p.WEB-DL.x264-GRP`
    const t = makeTorrent({
      name,
      files: [{ path: `${name}/${name}.mkv`, data: new Uint8Array(64).fill(i % 251) }],
    })
    const { id, infoHash } = await s.engine.add({
      source: { torrent: t.torrent },
      savePath: s.downloadsDir,
      category: 'movies',
    })
    s.raw.run(
      `INSERT INTO downloads (id, torrent_id, item_id, version_id, info_hash, release_title, quality,
        size, release, state, state_reason, progress_at, grabbed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'WEBDL-1080p', 64, '{}', ?, ?, ?, ?, ?)`,
      `dl_${i}`,
      id,
      ITEM,
      VERSION,
      infoHash,
      name,
      i % 400 === 7 ? 'import-blocked' : 'downloading',
      i % 400 === 7 ? 'No video file' : null,
      s.clock.now(),
      i,
      s.clock.now(),
    )
  }
  // only what a row read costs: the running torrents keep their own in memory
  s.raw.run('UPDATE torrents SET info = zeroblob(?)', INFO_BYTES)
}, 120_000)

afterAll(() => s.close())

/** The quickest of three, so another process's turn on the machine isn't measured. */
const timed = <T>(fn: () => T) => {
  let ms = Number.POSITIVE_INFINITY
  let result = fn()
  for (let i = 0; i < 3; i++) {
    const started = performance.now()
    result = fn()
    ms = Math.min(ms, performance.now() - started)
  }
  return { ms, result }
}

/** How many torrents `fn` reads in full, their files and trackers with them. */
const fullReads = (fn: () => unknown) => {
  const { engine } = s
  const get = engine.get
  let reads = 0
  engine.get = (id) => {
    reads++
    return get.call(engine, id)
  }
  try {
    fn()
  } finally {
    engine.get = get
  }
  return reads
}
const kb = (x: unknown) => Math.round(JSON.stringify(x).length / 1024)

describe(`the dashboard at ${TORRENTS.toLocaleString('en')} downloads`, () => {
  test('Network’s counts are the list’s, at a fraction of its cost', () => {
    const all = timed(() => s.downloads.torrents())
    const counts = timed(() => s.downloads.counts())
    console.log(`the list ${all.ms.toFixed(1)} ms, its counts ${counts.ms.toFixed(1)} ms`)
    expect(all.result).toHaveLength(TORRENTS)
    expect(counts.result).toEqual({
      downloads: all.result.filter((t) => t.state === 'downloading').length,
      seeding: all.result.filter((t) => t.state === 'seeding').length,
    })
    expect(fullReads(() => s.downloads.counts())).toBeLessThanOrEqual(ACTIVE)
  })

  test('the summary has the queue’s counts and each filter’s first rows, at a fraction of its cost', () => {
    const queue = timed(() => s.downloads.queue())
    const summary = timed(() => s.downloads.queueSummary(queueFilters, LIMIT))
    console.log(
      `the queue ${queue.ms.toFixed(1)} ms and ${kb(queue.result)} KB, its summary ${summary.ms.toFixed(1)} ms and ${kb(summary.result)} KB`,
    )
    expect(queue.result).toHaveLength(TORRENTS)
    const { counts, items } = summary.result
    expect(counts.issues).toBeGreaterThan(0)
    for (const f of Object.keys(queueFilters) as (keyof typeof queueFilters)[]) {
      const of = (xs: typeof items) => xs.filter((q) => queueFilters[f](q.state)).map((q) => q.id)
      expect(counts[f]).toBe(of(queue.result).length)
      expect(of(items).slice(0, LIMIT)).toEqual(of(queue.result).slice(0, LIMIT))
    }
    expect(items.length).toBeLessThanOrEqual(LIMIT * 4)
    expect(fullReads(() => s.downloads.queueSummary(queueFilters, LIMIT))).toBeLessThanOrEqual(
      items.length + ACTIVE,
    )
  })

  test('a movie’s page reads its own downloads, seeding ones too, and no others', () => {
    const [first, second] = ['dl_20', 'dl_40']
    // another film in the library, as Sintel's row but for its ids
    const film = s.raw.all('SELECT * FROM media_items WHERE id = ?', ITEM)[0] ?? {}
    const other = { ...film, id: 'itm_other', tmdb_id: 603 }
    s.raw.run(
      `INSERT INTO media_items (${Object.keys(other).join(', ')})
       VALUES (${Object.keys(other)
         .map(() => '?')
         .join(', ')})`,
      ...Object.values(other),
    )
    s.raw.run(`UPDATE downloads SET item_id = 'itm_other' WHERE id IN (?, ?)`, first, second)
    s.raw.run(`UPDATE downloads SET state = 'completed' WHERE id = ?`, second)
    try {
      const { ms, result } = timed(() => s.downloads.queueFor('itm_other'))
      console.log(`a movie’s downloads ${ms.toFixed(1)} ms and ${kb(result)} KB`)
      expect(result.map((q) => q.id)).toEqual([second, first])
      expect(result).toEqual(s.downloads.queue().filter((q) => [first, second].includes(q.id)))
      expect(fullReads(() => s.downloads.queueFor('itm_other'))).toBe(2)
    } finally {
      s.raw.run(
        `UPDATE downloads SET item_id = ?, state = 'downloading' WHERE id IN (?, ?)`,
        ITEM,
        first,
        second,
      )
      s.raw.run(`DELETE FROM media_items WHERE id = 'itm_other'`)
    }
  })

  test('Activity’s page is the first rows of its filter, with the queue’s counts', () => {
    const queue = s.downloads.queue()
    for (const f of Object.keys(queueFilters) as (keyof typeof queueFilters)[]) {
      const page = timed(() => s.downloads.queuePage(queueFilters, f, PAGE))
      const matching = queue.filter((q) => queueFilters[f](q.state))
      if (f === 'all')
        console.log(`Activity’s page ${page.ms.toFixed(1)} ms and ${kb(page.result)} KB`)
      expect(page.result.counts[f]).toBe(matching.length)
      expect(page.result.items).toEqual(matching.slice(0, PAGE))
      expect(fullReads(() => s.downloads.queuePage(queueFilters, f, PAGE))).toBeLessThanOrEqual(
        page.result.items.length + ACTIVE,
      )
    }
  })

  test('the five-minute stall check reads only what’s downloading, and writes the rest at once', async () => {
    const { engine } = s
    const get = engine.get
    const list = engine.list
    let reads = 0
    engine.get = (id) => {
      reads++
      return get.call(engine, id)
    }
    engine.list = () => {
      throw new Error('The stall check read every torrent in full.')
    }
    const written = () => Number(s.raw.all('SELECT total_changes() AS n')[0]?.n)
    s.clock.advance(60_000)
    const before = written()
    const started = performance.now()
    try {
      s.jobs.enqueue('downloads.stall', {})
      await s.drain()
    } finally {
      engine.get = get
      engine.list = list
    }
    console.log(
      `the stall check ${(performance.now() - started).toFixed(1)} ms, ${reads} torrents read, ${written() - before} rows written`,
    )
    expect(reads).toBeLessThanOrEqual(ACTIVE * 3)
    // every waiting download's clock started over, so its turn begins with the full three hours
    const active = new Set(engine.list().flatMap((t) => (t.state === 'downloading' ? [t.id] : [])))
    const rows = s.raw.all(
      `SELECT torrent_id AS id, progress_at AS at FROM downloads WHERE state = 'downloading'`,
    )
    expect(rows.length).toBeGreaterThan(TORRENTS - 10)
    for (const r of rows) if (!active.has(r.id as string)) expect(r.at).toBe(s.clock.now())
  })

  test('Downloads’ page is the first rows of its filter and category, with every count', () => {
    const list = s.downloads.torrents()
    const page = timed(() => s.downloads.torrentPage(queueFilters, { filter: 'all', limit: PAGE }))
    console.log(`Downloads’ page ${page.ms.toFixed(1)} ms and ${kb(page.result)} KB`)
    for (const f of Object.keys(queueFilters) as (keyof typeof queueFilters)[])
      for (const category of [undefined, 'movies', 'books']) {
        const at = { filter: f, category, limit: PAGE }
        const { items, total, counts, categories } = s.downloads.torrentPage(queueFilters, at)
        const matching = list.filter(
          (t) => queueFilters[f](t.state) && (!category || t.category === category),
        )
        expect(total).toBe(matching.length)
        expect(counts[f]).toBe(list.filter((t) => queueFilters[f](t.state)).length)
        expect(categories).toEqual(['movies'])
        expect(items).toEqual(
          matching.slice(0, PAGE).map(({ files: _, trackers: __, ...row }) => row),
        )
        expect(fullReads(() => s.downloads.torrentPage(queueFilters, at))).toBeLessThanOrEqual(
          items.length + ACTIVE,
        )
      }
  })

  test('a torrent’s progress is announced to the lists alone, not as a step of the queue', async () => {
    // Needs you, Health and Wanted follow `queue.updated`: progress can't change their answers
    const id = s.engine.glance()[0]?.id ?? ''
    s.seen.length = 0
    s.engine.move(id, 'top')
    await until(() => s.seen.some((e) => e.topic === 'torrents.updated'), 5_000, 'the change')
    expect(s.seen.find((e) => e.topic === 'torrents.updated')?.ids).toContain(id)
    expect(s.seen.filter((e) => e.topic === 'queue.updated')).toEqual([])
  })
})
