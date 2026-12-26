// SPDX-License-Identifier: AGPL-3.0-only
// What the dashboard's HT-173 widgets show in the prototype (`widgets.*` in the contract, answered
// in admin/dashboard.ts), drawn first in HT-165's round: what needs the owner, the week's
// downloads, who watched what, the library's make-up and growth, and the history Storage,
// Indexers and Subtitles' redraws add. Made from the time
// alone, never from a network call, so the same day always draws the same picture: a household
// that watches in the evenings and more at the weekend, a library grown over a year, a disk
// filling at its own pace. The figures line up with the mock's own: a 16 TB disk with 6.2 TB free
// (seed.ts), the seeded people, the indexers by id.
import type {
  Attention,
  DownloadsWeek,
  HealthChecked,
  IndexerTrend,
  LibraryFigures,
  StorageTrend,
  SubtitleWeek,
  Watching,
} from '@highsea-tv/api-contract'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const GB = 1_000_000_000
const TB = 1_000 * GB

/** A number from 0 to 1 that is always the same for the same `n`. */
const noise = (n: number) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

/** Whole days since 1970, so a day's figures never change while it lasts. */
const dayNumber = (at: number) => Math.floor(at / DAY)
const isoDay = (n: number) => new Date(n * DAY).toISOString().slice(0, 10)
const iso = (at: number) => new Date(at).toISOString()
/** Saturday and Sunday, on the UTC calendar the mock's days are. */
const weekend = (n: number) => [0, 6].includes(new Date(n * DAY).getUTCDay())

/** `count` days ending today, oldest first, each made by `f` from its day number and place. */
function lastDays<T>(now: number, count: number, f: (n: number, i: number) => T): T[] {
  const today = dayNumber(now)
  return Array.from({ length: count }, (_, i) => f(today - count + 1 + i, i))
}

// ---------------------------------------------------------------- needs you

export function attention(now: number): Attention {
  return {
    items: [
      {
        id: 'import-blocked',
        kind: 'import-blocked',
        level: 'danger',
        count: 2,
        subject: null,
        detail: 'Not enough space left in /data/media/movies to move the file.',
        since: iso(now - 3 * HOUR - 12 * MINUTE),
        path: '/downloads',
      },
      {
        id: 'indexer-failing',
        kind: 'indexer-failing',
        level: 'danger',
        count: 1,
        subject: 'TorrentKitty',
        detail: 'Five searches in a row timed out.',
        since: iso(now - 52 * MINUTE),
        path: '/indexers',
      },
      {
        id: 'unmatched',
        kind: 'unmatched',
        level: 'warning',
        count: 7,
        subject: null,
        detail: 'Files in Shows that matched no episode.',
        since: iso(now - 2 * DAY),
        path: '/shows/unmatched',
      },
      {
        id: 'download-stalled',
        kind: 'download-stalled',
        level: 'warning',
        count: 1,
        subject: 'Severance S02E04',
        detail: 'No peers and no data for 40 minutes.',
        since: iso(now - 40 * MINUTE),
        path: '/downloads',
      },
      {
        id: 'subtitles-missing',
        kind: 'subtitles-missing',
        level: 'warning',
        count: 12,
        subject: 'pt',
        detail: 'None of the providers had them.',
        since: iso(now - 5 * DAY),
        path: '/subtitles',
      },
    ],
  }
}

// ---------------------------------------------------------------- downloads this week

export function downloadsWeek(now: number): DownloadsWeek {
  const days = lastDays(now, 7, (n, i) => {
    const busy = weekend(n) ? 1.6 : 1
    const films = Math.round(noise(n) * 4 * busy)
    const episodes = Math.round(noise(n + 0.3) * 9 * busy) + (i === 6 ? 0 : 1)
    const albums = noise(n + 0.7) > 0.7 ? 1 + Math.round(noise(n + 0.9)) : 0
    const failed = noise(n + 0.5) > 0.82 ? 1 : 0
    // a film about 9 GB, an episode about 1.6 GB, an album about 600 MB
    const bytes = films * 9.2 * GB + episodes * 1.6 * GB + albums * 0.6 * GB
    return { day: isoDay(n), films, episodes, albums, failed, bytes }
  })
  return {
    days,
    largest: { title: 'Dune: Part Two (2024)', bytes: 61.4 * GB },
    queued: 4,
  }
}

// ---------------------------------------------------------------- watched lately

const PEOPLE = [
  { id: 'ines', name: 'Ines', share: 0.38, last: 'Severance · S02E03' },
  { id: 'theo', name: 'Theo', share: 0.27, last: 'Arrival' },
  { id: 'ruth', name: 'Ruth', share: 0.21, last: 'Kind of Blue' },
  { id: 'sam', name: 'Sam', share: 0.09, last: 'Spirited Away' },
  { id: 'kids', name: 'Kids', share: 0.05, last: 'Bluey · S03E12' },
]

/** `owner`: whether the asker is the owner; an admin is told no one's name (HT-173). */
export function watching(now: number, owner = true): Watching {
  const days = lastDays(now, 28, (n) => {
    // evenings and weekends: most days a few plays, the weekend more, now and then a quiet day
    const base = weekend(n) ? 6 : 3
    const plays = noise(n + 0.11) < 0.12 ? 0 : Math.round(base + noise(n + 0.2) * base)
    return { day: isoDay(n), plays, minutes: Math.round(plays * (38 + noise(n + 0.4) * 30)) }
  })
  const week = days.slice(-7)
  const plays = week.reduce((a, d) => a + d.plays, 0)
  const minutes = week.reduce((a, d) => a + d.minutes, 0)
  return {
    days,
    viewers: PEOPLE.length,
    people: owner
      ? PEOPLE.map((p, i) => ({
          id: p.id,
          name: p.name,
          plays: Math.max(1, Math.round(plays * p.share)),
          minutes: Math.round(minutes * p.share),
          last: { title: p.last, at: iso(now - (i * 7 + 2) * HOUR - i * 13 * MINUTE) },
        }))
      : null,
    methods: {
      direct: Math.round(plays * 0.62),
      stream: Math.round(plays * 0.21),
      transcode: plays - Math.round(plays * 0.62) - Math.round(plays * 0.21),
    },
  }
}

// ---------------------------------------------------------------- the library

export function library(now: number): LibraryFigures {
  const thisMonth = new Date(now)
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(thisMonth.getUTCFullYear(), thisMonth.getUTCMonth() - 11 + i, 1))
    const n = d.getUTCFullYear() * 12 + d.getUTCMonth()
    // the import in March brought most of it; since then, a steady few a week
    const added = i === 3 ? 612 : Math.round(18 + noise(n) * 40)
    return { month: d.toISOString().slice(0, 7), added }
  })
  return {
    kinds: [
      { kind: 'movies', titles: 1362, items: 1362, bytes: 6.1 * TB },
      { kind: 'shows', titles: 273, items: 8163, bytes: 2.4 * TB },
      { kind: 'music', titles: 611, items: 6400, bytes: 0.31 * TB },
    ],
    quality: [
      { tier: '2160p', count: 418 },
      { tier: '1080p', count: 6894 },
      { tier: '720p', count: 1840 },
      { tier: 'sd', count: 373 },
    ],
    decades: [
      { decade: 1950, count: 22 },
      { decade: 1960, count: 41 },
      { decade: 1970, count: 76 },
      { decade: 1980, count: 158 },
      { decade: 1990, count: 231 },
      { decade: 2000, count: 318 },
      { decade: 2010, count: 512 },
      { decade: 2020, count: 277 },
    ],
    genres: [
      { name: 'Drama', count: 612 },
      { name: 'Comedy', count: 388 },
      { name: 'Thriller', count: 301 },
      { name: 'Science Fiction', count: 244 },
      { name: 'Animation', count: 198 },
      { name: 'Documentary', count: 121 },
    ],
    months,
  }
}

// ---------------------------------------------------------------- redraws

/**
 * 90 days of each disk's use, rising about 19 GB a day to what it uses now (seed.ts: 16 TB, 6.2
 * free), with the pace over the last 30 days and when that fills it, as the server works it out.
 */
export function storageTrend(
  now: number,
  disks: { path: string; total: number; free: number }[],
): StorageTrend {
  return {
    disks: disks.map((d) => {
      const used = Math.max(0, d.total - d.free)
      const days = lastDays(now, 90, (n, i) => {
        const left = 89 - i
        // imports come in steps, and a clean-up 40 days ago gave some back
        const wobble = left ? (noise(n) - 0.5) * 30 * GB : 0
        const cleanup = left > 40 ? 120 * GB : 0
        return { day: isoDay(n), used: Math.max(0, used - left * 19 * GB + wobble + cleanup) }
      })
      const month = days.slice(-30)
      const perDay = ((month.at(-1)?.used ?? 0) - (month[0]?.used ?? 0)) / (month.length - 1)
      const fullIn = perDay > 0 && d.free / perDay <= 3650 ? d.free / perDay : null
      return { path: d.path, total: d.total, free: d.free, days, perDay, fullIn }
    }),
  }
}

/** Each indexer's answers over the last 24 hours around its average, and its grabs in them. */
export function indexerTrend(
  now: number,
  indexers: { id: string; avgResponseMs: number | null; health: string }[],
): IndexerTrend {
  const hour = Math.floor(now / HOUR)
  return {
    indexers: indexers.map((x, k) => ({
      id: x.id,
      response: Array.from({ length: 24 }, (_, i) => {
        const h = hour - 23 + i
        if (x.health === 'disabled' || x.avgResponseMs === null) return null
        // one failing has climbed over the last hours; others wander around their average
        const climb =
          x.health === 'failing' || x.health === 'backoff' ? Math.max(0, i - 16) * 0.5 : 0
        return Math.round(x.avgResponseMs * (0.7 + noise(h + k * 31) * 0.6 + climb))
      }),
      grabs: x.health === 'disabled' ? 0 : Math.round(noise(k + 5) * 30),
    })),
  }
}

/** The week's syncs and downloads, and how much of the library has each wanted language. */
export function subtitleWeek(now: number): SubtitleWeek {
  return {
    days: lastDays(now, 7, (n) => ({
      day: isoDay(n),
      synced: Math.round(6 + noise(n + 0.6) * 22),
      downloaded: Math.round(4 + noise(n + 0.8) * 18),
    })),
    coverage: [
      { language: 'en', have: 1351, of: 1362 },
      { language: 'pt', have: 874, of: 1362 },
      { language: 'es', have: 402, of: 610 },
    ],
  }
}

/** Every check the server runs, by its source as System › Health names it (the runtime's list). */
export function healthChecked(): HealthChecked {
  return {
    checks: [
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
    ],
  }
}
