// SPDX-License-Identifier: AGPL-3.0-only
// What the dashboard's HT-173 widgets read (HT-165 drew them; the owner's answers of 2026-12-02
// chose them), counted from what the server already keeps:
//
// - **Needs you:** downloads that need importing by hand and stalled ones (`downloads`), show files
//   that matched nothing (`unmatched_files`), failing indexers, subtitles no provider had
//   (`subtitle_wanted` after a search), and System › Health's warnings and errors.
// - **Downloads this week:** `downloads` imported or failed by day, and music albums added.
// - **Library:** the library's own tables: kinds, the best file's resolution, decades, film genres
//   (`movie_terms`) and what was added each month.
// - **Watched lately:** Now playing's 30 days of plays (films, episodes and songs). Who watched what
//   goes to the owner only (`people: null` for an admin), so the rule holds whatever client asks.
// - **Storage:** a sample a day of each disk (`disk_samples`, the one store HT-173 adds), 90 days
//   kept, and the forecast of when it fills at the last 30 days' pace, which also raises a System ›
//   Health warning under STORAGE_SOON_DAYS, so it reaches a notification as any warning does.
// - **System health, Indexers and Subtitles' history:** the checks the runtime runs, the indexers'
//   hourly rows (`indexer_stats`, kept 48 hours) and the subtitle tracks' download and sync times.
//
// Reads only, but for the sample job, which is safe to repeat: it writes today's row again (ADR 0022).

import {
  type Attention,
  type AttentionItem,
  type DownloadsWeek,
  type HealthChecked,
  type IndexerTrend,
  type LibraryFigures,
  type QualityTier,
  STORAGE_SOON_DAYS,
  type StorageTrend,
  type SubtitleWeek,
  type Watching,
  type WatchRecord,
} from '@highsea-tv/api-contract'
import type { Clock, Logger } from '@highsea-tv/core'
import type { RawDatabase } from '@highsea-tv/db'
import type { JobQueue } from '@highsea-tv/jobs'
import { z } from 'zod'
import type { HealthIssue } from './system.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const DISK_SAMPLE_JOB = 'dashboard.disk-sample'
/** How long the disk samples are kept: the trend's 90 days. */
export const KEEP_SAMPLES_DAYS = 90
/** The forecast's pace is the last 30 days', so last spring's import doesn't count for ever. */
export const PACE_DAYS = 30
/** Samples the forecast needs before it says anything. */
export const PACE_MIN_SAMPLES = 7
/** Beyond this the disk isn't filling in any sense worth a date (and a date would overflow). */
const FAR_DAYS = 3650
/** A download with no data this long reads as stalled, as the queue shows it (STALLED_VIEW_MS). */
export const STALLED_MS = 30 * MINUTE

/**
 * Every source System › Health's checks name, in the order the runtime runs them, so the redrawn
 * widget can count the ones that pass. Each is the `source` its issues carry.
 */
export const HEALTH_SOURCES = [
  'database',
  'Network',
  'Metadata',
  'Catalog',
  'Indexers',
  'Downloads',
  'VPN',
  'Subtitles',
  'Connections',
  'Import',
  'Backups',
  'Library',
  'Storage',
  'Playback',
] as const

export type DashboardFiguresDeps = {
  raw: RawDatabase
  clock: Clock
  logger: Logger
  jobs: JobQueue
  /** `system.status`'s disks: what each holds and has free now. */
  disks(): { path: string; free: number; total: number }[]
  /** System › Health's issues, the forecast's own left out (it's raised from here). */
  issues(): HealthIssue[]
  /** Whether the owner dismissed it: Needs you leaves it out. */
  dismissed(issue: Pick<HealthIssue, 'id' | 'level'>): boolean
  /** The indexers, with their health. */
  indexers(): {
    id: string
    name: string
    health: string
    failingSince: string | null
    lastError: string | null
  }[]
  /** Now playing's 30 days, films and songs. */
  history(): WatchRecord[]
}

const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10)
const iso = (at: number) => new Date(at).toISOString()
const n = (v: unknown) => Number(v ?? 0)

/** `count` UTC days ending today, oldest first. */
const lastDays = (now: number, count: number) =>
  Array.from({ length: count }, (_, i) => isoDay(now - (count - 1 - i) * DAY))

/** The best file's lines as a tier; a file with no resolution read falls back on its quality's name. */
export function tierOf(lines: number | null, quality: string | null): QualityTier {
  const named = quality?.match(/(2160|1080|720)p/)?.[1]
  const l = lines || (named ? Number(named) : 0)
  if (l >= 1600) return '2160p'
  if (l >= 900) return '1080p'
  if (l >= 600) return '720p'
  return 'sd'
}

/**
 * Bytes a day by least squares over the samples (oldest first), so one odd day moves the pace
 * little. Null with too few to say.
 */
export function paceOf(samples: { day: string; used: number }[]): number | null {
  if (samples.length < PACE_MIN_SAMPLES) return null
  const xs = samples.map((s) => Date.parse(`${s.day}T00:00:00Z`) / DAY)
  const ys = samples.map((s) => s.used)
  const mx = xs.reduce((a, v) => a + v, 0) / xs.length
  const my = ys.reduce((a, v) => a + v, 0) / ys.length
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    const dx = (xs[i] as number) - mx
    num += dx * ((ys[i] as number) - my)
    den += dx * dx
  }
  return den > 0 ? num / den : null
}

/** Days until `free` is gone at `perDay`; null when it isn't filling, or not within ten years. */
export function fullInOf(free: number, perDay: number | null): number | null {
  if (perDay === null || perDay <= 0) return null
  const days = free / perDay
  return days <= FAR_DAYS ? days : null
}

export function createDashboardFigures(deps: DashboardFiguresDeps) {
  const { raw, clock } = deps
  const log = deps.logger.child('dashboard')

  // ------------------------------------------------------------ storage

  /** Today's sample of each disk, written again each time: the last of the day stays. */
  function sample(): number {
    const now = clock.now()
    const day = isoDay(now)
    const disks = deps.disks()
    for (const d of disks)
      raw.run(
        `INSERT INTO disk_samples (path, day, used, total, at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (path, day) DO UPDATE SET used = excluded.used, total = excluded.total, at = excluded.at`,
        d.path,
        day,
        Math.max(0, d.total - d.free),
        d.total,
        now,
      )
    raw.run('DELETE FROM disk_samples WHERE day < ?', isoDay(now - (KEEP_SAMPLES_DAYS - 1) * DAY))
    return disks.length
  }

  function storage(): StorageTrend {
    const now = clock.now()
    const from = isoDay(now - (KEEP_SAMPLES_DAYS - 1) * DAY)
    const paceFrom = isoDay(now - (PACE_DAYS - 1) * DAY)
    return {
      disks: deps.disks().map((d) => {
        const days = raw
          .all(
            'SELECT day, used FROM disk_samples WHERE path = ? AND day >= ? ORDER BY day',
            d.path,
            from,
          )
          .map((r) => ({ day: String(r.day), used: n(r.used) }))
        const perDay = paceOf(days.filter((x) => x.day >= paceFrom))
        return {
          path: d.path,
          total: d.total,
          free: d.free,
          days,
          perDay,
          fullIn: fullInOf(d.free, perDay),
        }
      }),
    }
  }

  /** The forecast's warning: a disk that fills within STORAGE_SOON_DAYS at its pace. */
  function forecastIssues(): HealthIssue[] {
    const out: HealthIssue[] = []
    for (const d of storage().disks)
      if (d.fullIn !== null && d.fullIn < STORAGE_SOON_DAYS) {
        const days = Math.max(1, Math.round(d.fullIn))
        out.push({
          id: `storage-forecast:${d.path}`,
          source: 'Storage',
          level: 'warning',
          message: `At the pace of the last ${PACE_DAYS} days, the disk that holds ${d.path} is full in about ${days} ${days === 1 ? 'day' : 'days'}. Free some space, or add a disk.`,
          since: Date.parse(`${d.days.at(-1)?.day ?? isoDay(clock.now())}T00:00:00Z`),
        })
      }
    return out
  }

  // ------------------------------------------------------------ needs you

  function attention(): Attention {
    const now = clock.now()
    const items: AttentionItem[] = []

    const blocked = raw
      .all(
        `SELECT id, release_title AS title, state_reason AS reason, updated_at AS at FROM downloads
       WHERE state = 'import-blocked' ORDER BY updated_at`,
      )
      .filter((d) => !deps.dismissed({ id: `import-blocked-${d.id}`, level: 'warning' }))
    const latestBlocked = blocked.at(-1)
    if (latestBlocked)
      items.push({
        id: 'import-blocked',
        kind: 'import-blocked',
        level: 'danger',
        count: blocked.length,
        subject: blocked.length === 1 ? String(latestBlocked.title) : null,
        detail: String(latestBlocked.reason ?? 'It couldn’t be imported by itself.'),
        since: iso(n(blocked[0]?.at)),
        path: '/downloads',
      })

    const stalled = raw.all(
      `SELECT release_title AS title, progress_at AS at FROM downloads
       WHERE state = 'downloading' AND progress_at < ? ORDER BY progress_at`,
      now - STALLED_MS,
    )
    const firstStalled = stalled[0]
    if (firstStalled)
      items.push({
        id: 'download-stalled',
        kind: 'download-stalled',
        level: 'warning',
        count: stalled.length,
        subject: stalled.length === 1 ? String(firstStalled.title) : null,
        detail: 'No data has come for a while. It’s replaced by itself after 3 hours.',
        since: iso(n(firstStalled.at)),
        path: '/downloads',
      })

    const failing = deps.indexers().filter((x) => x.health === 'failing')
    const firstFailing = failing[0]
    if (firstFailing)
      items.push({
        id: 'indexer-failing',
        kind: 'indexer-failing',
        level: 'danger',
        count: failing.length,
        subject: failing.length === 1 ? firstFailing.name : null,
        detail: firstFailing.lastError ?? 'It hasn’t answered for 6 hours.',
        since:
          failing
            .map((x) => x.failingSince)
            .filter((x): x is string => x !== null)
            .sort()[0] ?? iso(now),
        path: '/indexers',
      })

    const unmatched = raw.all(
      `SELECT message, found_at AS at FROM unmatched_files WHERE dismissed_at IS NULL
       ORDER BY found_at`,
    )
    const lastUnmatched = unmatched.at(-1)
    if (lastUnmatched)
      items.push({
        id: 'unmatched',
        kind: 'unmatched',
        level: 'warning',
        count: unmatched.length,
        subject: null,
        detail: String(lastUnmatched.message),
        since: iso(n(unmatched[0]?.at)),
        path: '/shows/unmatched',
      })

    // searched at least once and nothing found: by the language most of them want
    const missing = raw.all(
      `SELECT language, count(DISTINCT media_file_id) AS files, min(last_searched_at) AS at
       FROM subtitle_wanted WHERE searches > 0 GROUP BY language ORDER BY files DESC`,
    )
    if (missing.length) {
      const files = missing.reduce((a, r) => a + n(r.files), 0)
      items.push({
        id: 'subtitles-missing',
        kind: 'subtitles-missing',
        level: 'warning',
        count: files,
        subject: missing.length === 1 ? String(missing[0]?.language) : null,
        detail: 'None of the providers had them yet. They’re searched for again by themselves.',
        since: iso(Math.min(...missing.map((r) => n(r.at) || now))),
        path: '/subtitles',
      })
    }

    // the health checks at warning or worse that the items above don't already say
    const health = deps
      .issues()
      .filter(
        (i) =>
          (i.level === 'warning' || i.level === 'error') &&
          !deps.dismissed(i) &&
          !i.id.startsWith('import-blocked-') &&
          i.source !== 'Indexers',
      )
    if (health.length) {
      const errors = health.filter((i) => i.level === 'error')
      const worst = errors[0] ?? (health[0] as HealthIssue)
      items.push({
        id: 'health',
        kind: 'health',
        level: errors.length ? 'danger' : 'warning',
        count: health.length,
        subject: health.length === 1 ? worst.source : null,
        detail: worst.message,
        since: iso(Math.min(...health.map((i) => i.since))),
        path: '/system/health',
      })
    }
    return { items }
  }

  // ------------------------------------------------------------ downloads this week

  function downloads(count: number): DownloadsWeek {
    const now = clock.now()
    const keys = lastDays(now, count)
    const from = Date.parse(`${keys[0]}T00:00:00Z`)
    const days = new Map(
      keys.map((day) => [day, { day, films: 0, episodes: 0, albums: 0, failed: 0, bytes: 0 }]),
    )
    let largest: DownloadsWeek['largest'] = null
    const imported = raw.all(
      `SELECT d.imported_at AS at, d.size AS size, d.episode_ids AS episodes, i.type AS type,
              i.title AS title, i.year AS year
       FROM downloads d JOIN media_items i ON i.id = d.item_id
       WHERE d.imported_at IS NOT NULL AND d.imported_at >= ?`,
      from,
    )
    for (const r of imported) {
      const day = days.get(isoDay(n(r.at)))
      if (!day) continue
      if (r.type === 'movie') day.films += 1
      else {
        const eps = typeof r.episodes === 'string' ? (JSON.parse(r.episodes) as unknown[]) : []
        day.episodes += Math.max(1, eps.length)
      }
      day.bytes += n(r.size)
      if (!largest || n(r.size) > largest.bytes)
        largest = {
          title: r.type === 'movie' && r.year ? `${r.title} (${r.year})` : String(r.title),
          bytes: n(r.size),
        }
    }
    // music isn't downloaded yet: what came in is the albums the library found
    for (const r of raw.all(
      `SELECT a.added_at AS at, coalesce((SELECT sum(t.size) FROM music_tracks t
         WHERE t.album_id = a.id), 0) AS size
       FROM music_albums a WHERE a.added_at >= ?`,
      from,
    )) {
      const day = days.get(isoDay(n(r.at)))
      if (!day) continue
      day.albums += 1
      day.bytes += n(r.size)
    }
    for (const r of raw.all(
      `SELECT updated_at AS at FROM downloads WHERE state = 'failed' AND updated_at >= ?`,
      from,
    )) {
      const day = days.get(isoDay(n(r.at)))
      if (day) day.failed += 1
    }
    const queued = n(
      raw.all(
        `SELECT count(*) AS n FROM downloads
         WHERE state IN ('downloading', 'importing', 'import-blocked')`,
      )[0]?.n,
    )
    return { days: [...days.values()], largest, queued }
  }

  // ------------------------------------------------------------ the library

  function library(): LibraryFigures {
    const now = clock.now()
    const one = (sql: string) => raw.all(sql)[0] ?? {}
    const films = one(
      `SELECT (SELECT count(*) FROM media_items WHERE type = 'movie') AS titles,
              count(DISTINCT f.item_id) AS items, coalesce(sum(f.size), 0) AS bytes
       FROM media_files f JOIN media_items i ON i.id = f.item_id WHERE i.type = 'movie'`,
    )
    const shows = one(
      `SELECT (SELECT count(*) FROM media_items WHERE type = 'show') AS titles,
              count(DISTINCT f.item_id) AS items, coalesce(sum(f.size), 0) AS bytes
       FROM media_files f JOIN media_items i ON i.id = f.item_id WHERE i.type = 'episode'`,
    )
    const music = one(
      `SELECT (SELECT count(*) FROM music_albums) AS titles, count(*) AS items,
              coalesce(sum(size), 0) AS bytes FROM music_tracks`,
    )
    const kinds = (
      [
        ['movies', films],
        ['shows', shows],
        ['music', music],
      ] as const
    )
      .map(([kind, r]) => ({ kind, titles: n(r.titles), items: n(r.items), bytes: n(r.bytes) }))
      .filter((k) => k.titles > 0)

    const tiers = new Map<QualityTier, number>([
      ['2160p', 0],
      ['1080p', 0],
      ['720p', 0],
      ['sd', 0],
    ])
    for (const r of raw.all(
      `SELECT max(coalesce(f.resolution, 0)) AS lines, max(f.quality) AS quality
       FROM media_files f JOIN media_items i ON i.id = f.item_id
       WHERE i.type IN ('movie', 'episode') GROUP BY f.item_id`,
    )) {
      const tier = tierOf(n(r.lines) || null, (r.quality as string | null) ?? null)
      tiers.set(tier, (tiers.get(tier) ?? 0) + 1)
    }
    const quality = [...tiers].map(([tier, count]) => ({ tier, count })).filter((q) => q.count)

    const decades = raw
      .all(
        `SELECT (year / 10) * 10 AS decade, count(*) AS n FROM media_items
         WHERE type IN ('movie', 'show') AND year IS NOT NULL GROUP BY decade ORDER BY decade`,
      )
      .map((r) => ({ decade: n(r.decade), count: n(r.n) }))

    // films' genres, as TMDB names them in the metadata language; shows keep theirs in their
    // cached JSON only, so they're left out rather than read a document per show
    const genres = raw
      .all(
        `SELECT t.label AS name, count(*) AS n FROM movie_terms t
         JOIN media_items i ON i.tmdb_id = t.movie_id AND i.type = 'movie'
         WHERE t.kind = 'genre' GROUP BY t.label ORDER BY n DESC, t.label LIMIT 8`,
      )
      .map((r) => ({ name: String(r.name), count: n(r.n) }))

    const month = (at: number) => isoDay(at).slice(0, 7)
    const d = new Date(now)
    const keys = Array.from({ length: 12 }, (_, i) =>
      month(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11 + i, 15)),
    )
    const added = new Map(keys.map((k) => [k, 0]))
    const from = Date.parse(`${keys[0]}-01T00:00:00Z`)
    for (const r of raw.all(
      `SELECT strftime('%Y-%m', added_at / 1000, 'unixepoch') AS m, count(*) AS n FROM (
         SELECT added_at FROM media_items WHERE type IN ('movie', 'show') AND added_at >= ?
         UNION ALL SELECT added_at FROM music_albums WHERE added_at >= ?
       ) GROUP BY m`,
      from,
      from,
    ))
      if (added.has(String(r.m))) added.set(String(r.m), n(r.n))
    const months = [...added].map(([m, count]) => ({ month: m, added: count }))
    return { kinds, quality, decades, genres, months }
  }

  // ------------------------------------------------------------ watched lately

  /** `owner`: whether the asker is the owner, who alone is told who watched what. */
  function watching(owner: boolean): Watching {
    const now = clock.now()
    const keys = lastDays(now, 28)
    const days = new Map(keys.map((day) => [day, { day, plays: 0, minutes: 0 }]))
    const weekFrom = Date.parse(`${keys[21]}T00:00:00Z`)
    const people = new Map<
      string,
      {
        id: string
        name: string
        plays: number
        seconds: number
        last: { title: string; at: number }
      }
    >()
    const methods = { direct: 0, stream: 0, transcode: 0 }
    for (const w of deps.history()) {
      const at = Date.parse(w.endedAt)
      const day = days.get(isoDay(at))
      if (!day) continue
      day.plays += 1
      day.minutes += w.watched / 60
      if (at < weekFrom) continue
      methods[
        w.method === 'direct-play'
          ? 'direct'
          : w.method === 'direct-stream'
            ? 'stream'
            : 'transcode'
      ] += 1
      // a household's profiles are its people (ADR 0068): the account's own when there's none
      const id = `${w.user.id}:${w.user.profile ?? ''}`
      const p = people.get(id) ?? {
        id,
        name: w.user.profile ?? w.user.displayName,
        plays: 0,
        seconds: 0,
        last: { title: w.item.title, at },
      }
      p.plays += 1
      p.seconds += w.watched
      if (at > p.last.at) p.last = { title: w.item.title, at }
      people.set(id, p)
    }
    return {
      days: [...days.values()].map((x) => ({ ...x, minutes: Math.round(x.minutes) })),
      viewers: people.size,
      people: owner
        ? [...people.values()]
            .sort((a, b) => b.seconds - a.seconds)
            .map((p) => ({
              id: p.id,
              name: p.name,
              plays: p.plays,
              minutes: Math.round(p.seconds / 60),
              last: { title: p.last.title, at: iso(p.last.at) },
            }))
        : null,
      methods,
    }
  }

  // ------------------------------------------------------------ the redraws' history

  function health(): HealthChecked {
    return { checks: [...HEALTH_SOURCES] }
  }

  function indexers(): IndexerTrend {
    const now = clock.now()
    const first = Math.floor(now / HOUR) * HOUR - 23 * HOUR
    const rows = raw.all(
      `SELECT indexer_id AS id, hour, queries, failures, response_ms AS ms, grabs
       FROM indexer_stats WHERE hour >= ?`,
      first,
    )
    return {
      indexers: deps.indexers().map((x) => {
        const response: (number | null)[] = Array.from({ length: 24 }, () => null)
        let grabs = 0
        for (const r of rows) {
          if (r.id !== x.id) continue
          const i = Math.round((n(r.hour) - first) / HOUR)
          const ok = n(r.queries) - n(r.failures)
          if (i >= 0 && i < 24 && ok > 0) response[i] = Math.round(n(r.ms) / ok)
          grabs += n(r.grabs)
        }
        return { id: x.id, response, grabs }
      }),
    }
  }

  function subtitles(): SubtitleWeek {
    const now = clock.now()
    const keys = lastDays(now, 7)
    const from = Date.parse(`${keys[0]}T00:00:00Z`)
    const days = new Map(keys.map((day) => [day, { day, synced: 0, downloaded: 0 }]))
    // synced as the stats card counts it; downloaded from a provider, not bundled with a release
    for (const r of raw.all(
      `SELECT synced_at AS at FROM subtitle_files WHERE sync_status = 'synced' AND synced_at >= ?`,
      from,
    )) {
      const day = days.get(isoDay(n(r.at)))
      if (day) day.synced += 1
    }
    for (const r of raw.all(
      `SELECT created_at AS at FROM subtitle_files WHERE provider <> 'release' AND created_at >= ?`,
      from,
    )) {
      const day = days.get(isoDay(n(r.at)))
      if (day) day.downloaded += 1
    }
    // the languages the profiles ask for, each by the files that have it and the ones still wanting it
    const wanted = new Set<string>()
    for (const r of raw.all('SELECT rules FROM language_profiles'))
      for (const rule of z
        .array(z.object({ code: z.string() }).loose())
        .catch([])
        .parse(JSON.parse(String(r.rules ?? '[]'))))
        wanted.add(rule.code)
    const coverage = [...wanted].map((language) => {
      const have = n(
        raw.all(
          `SELECT count(*) AS n FROM (
             SELECT media_file_id AS f FROM subtitle_files WHERE language = ?
             UNION SELECT file_id FROM media_file_languages WHERE kind = 'subtitle' AND language = ?
           )`,
          language,
          language,
        )[0]?.n,
      )
      const missing = n(
        raw.all(
          `SELECT count(DISTINCT media_file_id) AS n FROM subtitle_wanted WHERE language = ?
           AND media_file_id NOT IN (SELECT media_file_id FROM subtitle_files WHERE language = ?)`,
          language,
          language,
        )[0]?.n,
      )
      return { language, have, of: have + missing }
    })
    return { days: [...days.values()], coverage: coverage.filter((c) => c.of > 0) }
  }

  deps.jobs.define({
    type: DISK_SAMPLE_JOB,
    payload: z.object({}),
    async run() {
      const count = sample()
      log.debug('Sampled the disks', { disks: count })
    },
  })

  return {
    attention,
    downloads,
    library,
    watching,
    storage,
    forecastIssues,
    health,
    indexers,
    subtitles,
    sample,
    /** A sample every 6 hours, the first a minute after boot, so a day's row is the day's last. */
    schedule(now: number) {
      deps.jobs.schedule(DISK_SAMPLE_JOB, 6 * HOUR, { firstRunAt: now + MINUTE })
    },
  }
}

export type DashboardFigures = ReturnType<typeof createDashboardFigures>
