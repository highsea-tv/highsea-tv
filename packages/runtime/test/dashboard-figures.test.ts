// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard's HT-173 figures over a database in memory: Storage's samples, pace and forecast
// with its 60-day threshold, Needs you's gathering, the week's downloads, the library's make-up,
// Watched lately's owner-only people, and the redraws' history.
import { describe, expect, test } from 'bun:test'
import type { WatchRecord } from '@highsea-tv/api-contract'
import { createFakeClock, silentLogger } from '@highsea-tv/core'
import { migrate, openDatabase, schema } from '@highsea-tv/db'
import { createJobQueue } from '@highsea-tv/jobs'
import {
  createDashboardFigures,
  type DashboardFiguresDeps,
  fullInOf,
  paceOf,
  tierOf,
} from '../src/dashboard-figures.ts'
import type { HealthIssue } from '../src/system.ts'

const DAY = 86_400_000
const GB = 1e9

function setup(over: Partial<DashboardFiguresDeps> = {}) {
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  const clock = createFakeClock(Date.UTC(2026, 11, 3, 12))
  const jobs = createJobQueue({ db, clock })
  const disk = { path: '/data', free: 600 * GB, total: 1000 * GB }
  const figures = createDashboardFigures({
    raw,
    clock,
    logger: silentLogger,
    jobs,
    disks: () => [disk],
    issues: () => [],
    dismissed: () => false,
    indexers: () => [],
    history: () => [],
    ...over,
  })
  return { db, raw, clock, disk, figures }
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10)

/** `count` days of samples ending yesterday, each `perDay` more used than the one before. */
function samples(
  raw: ReturnType<typeof openDatabase>['raw'],
  now: number,
  count: number,
  used: number,
  perDay: number,
) {
  for (let i = 0; i < count; i++)
    raw.run(
      'INSERT INTO disk_samples (path, day, used, total, at) VALUES (?, ?, ?, ?, ?)',
      '/data',
      day(now - (count - i) * DAY),
      used + i * perDay,
      1000 * GB,
      now,
    )
}

function movie(db: ReturnType<typeof openDatabase>['db'], id: number, at: number, year = 2016) {
  db.insert(schema.mediaItems)
    .values({
      id: `itm_${id}`,
      type: 'movie',
      tmdbId: id,
      title: `Film ${id}`,
      sortTitle: `film ${id}`,
      year,
      status: 'available',
      monitored: true,
      minimumAvailability: 'released',
      qualityProfileId: 'qp',
      rootFolder: '/m',
      path: `/m/${id}`,
      addedAt: at,
      updatedAt: at,
    })
    .run()
}

function download(
  raw: ReturnType<typeof openDatabase>['raw'],
  id: string,
  item: string,
  state: string,
  at: { grabbed: number; imported?: number; progress?: number },
  size = 4 * GB,
  reason: string | null = null,
) {
  raw.run(
    `INSERT INTO downloads (id, item_id, info_hash, release_title, size, release, state, state_reason,
       progress_at, grabbed_at, imported_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?)`,
    id,
    item,
    `hash-${id}`,
    `Release ${id}`,
    size,
    state,
    reason,
    at.progress ?? at.grabbed,
    at.grabbed,
    at.imported ?? null,
    at.imported ?? at.grabbed,
  )
}

describe('the pace and the forecast', () => {
  test('needs a week of samples, and fits a line through them', () => {
    const week = Array.from({ length: 7 }, (_, i) => ({
      day: day(Date.UTC(2026, 10, 1) + i * DAY),
      used: 100 + i * 10,
    }))
    expect(paceOf(week.slice(0, 6))).toBeNull()
    expect(paceOf(week)).toBeCloseTo(10)
  })

  test('says nothing for a disk that isn’t filling, or not within ten years', () => {
    expect(fullInOf(100, null)).toBeNull()
    expect(fullInOf(100, 0)).toBeNull()
    expect(fullInOf(100, -5)).toBeNull()
    // a few bytes a day on a big disk: no date that far out (the prototype's review, finding 2)
    expect(fullInOf(10_000 * GB, 1)).toBeNull()
    expect(fullInOf(100, 10)).toBe(10)
  })

  test('samples today’s use, once a day, and keeps 90 days', () => {
    const { raw, clock, figures } = setup()
    samples(raw, clock.now() - 100 * DAY, 5, 300 * GB, GB)
    figures.sample()
    figures.sample()
    const rows = raw.all('SELECT day, used FROM disk_samples ORDER BY day')
    expect(rows).toEqual([{ day: day(clock.now()), used: 400 * GB }])
  })

  test('warns in System › Health under 60 days, and not at 60 or more', () => {
    const { raw, clock, figures, disk } = setup()
    // 600 GB free: 10.2 GB a day fills it in about 59 days, 9.9 GB a day in about 61
    samples(raw, clock.now(), 30, 100 * GB, 10.2 * GB)
    let trend = figures.storage().disks[0]
    expect(trend?.days).toHaveLength(30)
    expect(trend?.fullIn).toBeLessThan(60)
    const [issue] = figures.forecastIssues()
    expect(issue).toMatchObject({
      id: `storage-forecast:${disk.path}`,
      source: 'Storage',
      level: 'warning',
    })
    expect(issue?.message).toContain('full in about 59 days')

    raw.run('DELETE FROM disk_samples')
    samples(raw, clock.now(), 30, 100 * GB, 9.9 * GB)
    trend = figures.storage().disks[0]
    expect(trend?.fullIn).toBeGreaterThan(60)
    expect(figures.forecastIssues()).toEqual([])
  })

  test('reads the last 30 days’ pace, not the whole history', () => {
    const { raw, clock, figures } = setup()
    // a big import 60 days ago, then nothing since
    samples(raw, clock.now() - 31 * DAY, 30, 0, 20 * GB)
    samples(raw, clock.now(), 30, 600 * GB, 0)
    const trend = figures.storage().disks[0]
    expect(trend?.days).toHaveLength(60)
    expect(trend?.perDay).toBeCloseTo(0)
    expect(trend?.fullIn).toBeNull()
  })
})

describe('needs you', () => {
  test('is empty when nothing waits', () => {
    expect(setup().figures.attention()).toEqual({ items: [] })
  })

  test('gathers what waits on a person, from where the server knows it', () => {
    const issues: HealthIssue[] = [
      { id: 'tmdb-key', source: 'Metadata', level: 'warning', message: 'No key.', since: 1 },
      { id: 'router', source: 'Network', level: 'ok', message: 'Forwarded.', since: 1 },
      // said by the indexer item already
      { id: 'indexer-x', source: 'Indexers', level: 'error', message: 'Failing.', since: 1 },
    ]
    const { db, raw, clock, figures } = setup({
      issues: () => issues,
      indexers: () => [
        {
          id: 'ix1',
          name: 'TorrentKitty',
          health: 'failing',
          failingSince: '2026-12-03T05:00:00.000Z',
          lastError: 'Five searches in a row timed out.',
        },
        { id: 'ix2', name: 'Good', health: 'healthy', failingSince: null, lastError: null },
      ],
    })
    const now = clock.now()
    movie(db, 1, now)
    download(raw, 'd1', 'itm_1', 'import-blocked', { grabbed: now - 3 * 3_600_000 }, GB, 'No space')
    download(raw, 'd2', 'itm_1', 'downloading', {
      grabbed: now - 5 * 3_600_000,
      progress: now - 3_600_000,
    })
    download(raw, 'd3', 'itm_1', 'downloading', { grabbed: now, progress: now })
    raw.run(
      `INSERT INTO unmatched_files (path, kind, root_folder, reason, message, found_at)
       VALUES ('/tv/x.mkv', 'episode-file', '/tv', 'no-episode-number', 'No episode number.', ?)`,
      now - 2 * DAY,
    )
    const items = figures.attention().items
    expect(items.map((i) => i.kind)).toEqual([
      'import-blocked',
      'download-stalled',
      'indexer-failing',
      'unmatched',
      'health',
    ])
    expect(items[0]).toMatchObject({
      level: 'danger',
      count: 1,
      subject: 'Release d1',
      detail: 'No space',
    })
    expect(items[1]).toMatchObject({ count: 1, subject: 'Release d2', path: '/downloads' })
    expect(items[2]).toMatchObject({ subject: 'TorrentKitty', since: '2026-12-03T05:00:00.000Z' })
    expect(items[4]).toMatchObject({ count: 1, subject: 'Metadata', level: 'warning' })
  })

  test('leaves out what the owner dismissed in System › Health', () => {
    const gone = new Set(['tmdb-key', 'import-blocked-d1'])
    const { db, raw, clock, figures } = setup({
      issues: () => [
        { id: 'tmdb-key', source: 'Metadata', level: 'warning', message: 'No key.', since: 1 },
      ],
      dismissed: (i) => gone.has(i.id),
    })
    movie(db, 1, clock.now())
    for (const id of ['d1', 'd2'])
      download(raw, id, 'itm_1', 'import-blocked', { grabbed: clock.now() }, GB, 'No space')
    expect(figures.attention().items).toMatchObject([
      { kind: 'import-blocked', count: 1, subject: 'Release d2' },
    ])
  })
})

describe('the week’s downloads', () => {
  test('counts the imports and failures by day, the largest and the queue', () => {
    const { db, raw, clock, figures } = setup()
    const now = clock.now()
    movie(db, 1, now)
    movie(db, 2, now, 2024)
    download(raw, 'a', 'itm_1', 'completed', { grabbed: now - DAY, imported: now - DAY }, 4 * GB)
    download(raw, 'b', 'itm_2', 'completed', { grabbed: now, imported: now }, 9 * GB)
    download(raw, 'c', 'itm_2', 'failed', { grabbed: now })
    download(raw, 'd', 'itm_2', 'downloading', { grabbed: now })
    // older than the week
    download(raw, 'e', 'itm_1', 'completed', { grabbed: now - 9 * DAY, imported: now - 9 * DAY })
    const w = figures.downloads(7)
    expect(w.days).toHaveLength(7)
    expect(w.days.at(-1)).toMatchObject({ day: day(now), films: 1, failed: 1, bytes: 9 * GB })
    expect(w.days.at(-2)).toMatchObject({ films: 1, bytes: 4 * GB })
    expect(w.days.reduce((a, d) => a + d.films, 0)).toBe(2)
    expect(w.largest).toEqual({ title: 'Film 2 (2024)', bytes: 9 * GB })
    expect(w.queued).toBe(1)
  })

  test('is a week of empty days with nothing downloaded', () => {
    const w = setup().figures.downloads(7)
    expect(w.days.every((d) => d.films + d.episodes + d.albums + d.failed === 0)).toBe(true)
    expect(w).toMatchObject({ largest: null, queued: 0 })
  })
})

describe('the library', () => {
  test('counts the kinds, the best file’s tier, decades and the months added', () => {
    const { db, clock, figures } = setup()
    const now = clock.now()
    movie(db, 1, now, 1999)
    movie(db, 2, now - 40 * DAY, 2016)
    db.insert(schema.mediaFiles)
      .values([
        { id: 'f1', itemId: 'itm_1', path: '/m/1/a.mkv', size: GB, resolution: 2160, addedAt: now },
        {
          id: 'f2',
          itemId: 'itm_2',
          path: '/m/2/a.mkv',
          size: GB,
          quality: 'WEBDL-720p',
          addedAt: now,
        },
      ])
      .run()
    const l = figures.library()
    expect(l.kinds).toEqual([{ kind: 'movies', titles: 2, items: 2, bytes: 2 * GB }])
    expect(l.quality).toEqual([
      { tier: '2160p', count: 1 },
      { tier: '720p', count: 1 },
    ])
    expect(l.decades).toEqual([
      { decade: 1990, count: 1 },
      { decade: 2010, count: 1 },
    ])
    expect(l.months).toHaveLength(12)
    expect(l.months.at(-1)).toEqual({ month: day(now).slice(0, 7), added: 1 })
    expect(l.months.reduce((a, m) => a + m.added, 0)).toBe(2)
  })

  test('reads a tier from the quality’s name when the probe has none', () => {
    expect(tierOf(null, 'Bluray-1080p')).toBe('1080p')
    expect(tierOf(2160, null)).toBe('2160p')
    expect(tierOf(null, null)).toBe('sd')
  })
})

describe('watched lately', () => {
  const play = (
    user: string,
    profile: string | null,
    title: string,
    endedAt: number,
    method: WatchRecord['method'],
  ): WatchRecord => ({
    id: `${user}-${endedAt}`,
    user: { id: user, displayName: user === 'u1' ? 'Ines' : 'Theo', profile },
    deviceName: 'TV',
    client: 'tvos',
    item: { tmdbId: 1, title, year: 2016, poster: null },
    version: '1080p',
    method,
    network: 'lan',
    startedAt: new Date(endedAt - 3_600_000).toISOString(),
    endedAt: new Date(endedAt).toISOString(),
    watched: 3600,
    finished: true,
  })

  function watched() {
    const now = Date.UTC(2026, 11, 3, 12)
    return setup({
      history: () => [
        play('u1', null, 'Arrival', now - 3_600_000, 'direct-play'),
        play('u1', 'Kids', 'Bluey', now - DAY, 'transcode'),
        play('u2', null, 'Severance', now - 2 * DAY, 'direct-stream'),
        // three weeks ago: in the heat strip, not in the week
        play('u2', null, 'Dune', now - 20 * DAY, 'direct-play'),
      ],
    }).figures
  }

  test('names the people to the owner', () => {
    const w = watched().watching(true)
    expect(w.days).toHaveLength(28)
    expect(w.days.reduce((a, d) => a + d.plays, 0)).toBe(4)
    expect(w.days.at(-1)).toMatchObject({ plays: 1, minutes: 60 })
    expect(w.viewers).toBe(3)
    expect(w.people?.map((p) => p.name)).toEqual(['Ines', 'Kids', 'Theo'])
    expect(w.people?.[0]?.last.title).toBe('Arrival')
    expect(w.methods).toEqual({ direct: 1, stream: 1, transcode: 1 })
  })

  test('tells an admin the totals and no one’s name', () => {
    const w = watched().watching(false)
    expect(w.people).toBeNull()
    expect(w.viewers).toBe(3)
    expect(JSON.stringify(w)).not.toContain('Ines')
    expect(JSON.stringify(w)).not.toContain('Arrival')
  })
})

describe('the redraws’ history', () => {
  test('averages each indexer’s answers by the hour, over 24 hours', () => {
    const { raw, clock, figures } = setup({
      indexers: () => [
        { id: 'ix1', name: 'A', health: 'healthy', failingSince: null, lastError: null },
      ],
    })
    const hour = Math.floor(clock.now() / 3_600_000) * 3_600_000
    raw.run(
      `INSERT INTO indexers (id, definition_id, definition_version, name, enabled, priority, settings, added_at, updated_at)
       VALUES ('ix1', 'def', '1', 'A', 1, 25, '{}', 0, 0)`,
    )
    raw.run(
      `INSERT INTO indexer_stats (indexer_id, hour, queries, failures, response_ms, grabs)
       VALUES ('ix1', ?, 3, 1, 800, 2), ('ix1', ?, 1, 0, 300, 0)`,
      hour,
      hour - 5 * 3_600_000,
    )
    const [ix] = figures.indexers().indexers
    expect(ix?.response).toHaveLength(24)
    expect(ix?.response.at(-1)).toBe(400)
    expect(ix?.response.at(-6)).toBe(300)
    expect(ix?.response.filter((v) => v === null)).toHaveLength(22)
    expect(ix?.grabs).toBe(2)
  })

  test('lists every check Health runs, Storage’s forecast among them', () => {
    expect(setup().figures.health().checks).toContain('Storage')
  })

  test('is seven empty days of subtitles with none', () => {
    const w = setup().figures.subtitles()
    expect(w.days).toHaveLength(7)
    expect(w.coverage).toEqual([])
  })
})
