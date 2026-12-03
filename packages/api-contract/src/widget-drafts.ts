// SPDX-License-Identifier: AGPL-3.0-only
// What HT-165's widget drafts would read (a prototype round: new dashboard widgets, and existing
// ones redrawn), as shapes only. No route serves them and none is in `routes`, so the server and
// its OpenAPI document are as they were; the prototype's mock makes them (packages/mock's
// dashboard-drafts.ts) and the review page (packages/admin's widgets-next.tsx) draws them. Each
// shape names the route it would come from if the owner picks the widget; the pull request lists
// what each would need from the server.
import { z } from '@hono/zod-openapi'
import { IsoDate, IsoDay } from './common.ts'

const Count = z.number().int().min(0)

// ---------------------------------------------------------------- needs you

/**
 * What needs a person, gathered from where highsea already knows it: imports that failed, files
 * that matched nothing, indexers that stopped answering, downloads stalled, a disk nearly full,
 * subtitles that couldn't be found, and health checks at warning or worse.
 * Would be `GET /api/v1/widgets/attention`.
 */
export const ATTENTION_KINDS = [
  'import-failed',
  'unmatched',
  'indexer-failing',
  'download-stalled',
  'disk-low',
  'subtitles-missing',
  'health',
] as const
export const AttentionItem = z.object({
  id: z.string(),
  kind: z.enum(ATTENTION_KINDS),
  /** `danger`: broken until someone acts. `warning`: worth a look. */
  level: z.enum(['danger', 'warning']),
  count: Count,
  /** The one thing it's about, when there's one: a film, an indexer, a disk. */
  subject: z.string().nullable(),
  /** The server's own words for the latest of them. */
  detail: z.string(),
  /** Since when, the oldest of them. */
  since: IsoDate,
  /** The admin page where it's dealt with. */
  path: z.string(),
})
export const Attention = z.object({ items: z.array(AttentionItem) })

// ---------------------------------------------------------------- downloads this week

/** Would be `GET /api/v1/widgets/downloads?days=7`, from the history the queue already keeps. */
export const DownloadDay = z.object({
  day: IsoDay,
  /** Imported that day, by kind. */
  films: Count,
  episodes: Count,
  albums: Count,
  /** Grabs that failed or were removed unimported. */
  failed: Count,
  /** Bytes imported. */
  bytes: z.number().min(0),
})
export const DownloadsWeek = z.object({
  /** Oldest first, today last. */
  days: z.array(DownloadDay),
  /** The week's largest import. */
  largest: z.object({ title: z.string(), bytes: z.number() }).nullable(),
  /** In the queue now, not imported yet. */
  queued: Count,
})

// ---------------------------------------------------------------- watched lately

/**
 * Would be `GET /api/v1/widgets/watching`, from the plays Now playing keeps for 30 days
 * (`sessions.history`) and the music plays. `methods` and `reasons` are the last 7 days'.
 */
export const TRANSCODE_REASONS = ['codec', 'bitrate', 'subtitles', 'audio', 'container'] as const
export const Watching = z.object({
  /** 28 days, oldest first, today last. */
  days: z.array(z.object({ day: IsoDay, plays: Count, minutes: Count })),
  /** The last 7 days, most watched first. */
  people: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      plays: Count,
      minutes: Count,
      last: z.object({ title: z.string(), at: IsoDate }),
    }),
  ),
  top: z.array(
    z.object({ title: z.string(), kind: z.enum(['movie', 'episode', 'song']), plays: Count }),
  ),
  methods: z.object({ direct: Count, stream: Count, transcode: Count }),
  reasons: z.array(z.object({ reason: z.enum(TRANSCODE_REASONS), plays: Count })),
})

// ---------------------------------------------------------------- the library

/** Would be `GET /api/v1/widgets/library`, counted from the library's own tables. */
export const QUALITY_TIERS = ['2160p', '1080p', '720p', 'sd'] as const
export const LibraryFigures = z.object({
  kinds: z.array(
    z.object({
      kind: z.enum(['movies', 'shows', 'music']),
      /** Films, shows or albums. */
      titles: Count,
      /** Films, episodes or songs: what's on disk. */
      items: Count,
      bytes: z.number().min(0),
    }),
  ),
  /** Films and episodes by their best file's resolution. */
  quality: z.array(z.object({ tier: z.enum(QUALITY_TIERS), count: Count })),
  /** Films and shows by the decade they came out, oldest first. */
  decades: z.array(z.object({ decade: z.number().int(), count: Count })),
  /** The most common genres, most first. */
  genres: z.array(z.object({ name: z.string(), count: Count })),
  /** Titles added each month, 12 months, oldest first. */
  months: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), added: Count })),
})

// ---------------------------------------------------------------- redraws

/**
 * Storage's redraw: what was used on the disk each day for 90 days, a daily sample the server would
 * keep (`GET /api/v1/widgets/storage`). What uses it now is `system.status`'s `usedBy`, as today.
 */
export const StorageTrend = z.object({
  /** Oldest first, today last: bytes used. */
  days: z.array(z.object({ day: IsoDay, used: z.number().min(0) })),
})

/**
 * Indexers' redraw: each indexer's answer times by the hour over a day (null for an hour it wasn't
 * asked) and its grabs this week. Would be `stats` grown on `GET /api/v1/indexers`.
 */
export const IndexerTrend = z.object({
  indexers: z.array(
    z.object({
      id: z.string(),
      response: z.array(z.number().nullable()),
      grabs: Count,
    }),
  ),
})

/**
 * Subtitles' redraw: syncs and downloads a day over the week, and how much of the library has each
 * wanted language. Would be `days` and `coverage` grown on `GET /api/v1/subtitles/stats`.
 */
export const SubtitleWeek = z.object({
  days: z.array(z.object({ day: IsoDay, synced: Count, downloaded: Count })),
  coverage: z.array(z.object({ language: z.string(), have: Count, of: Count })),
})

/** System health's redraw: every check the server runs, so the passing ones can be counted. */
export const HealthChecked = z.object({ checks: z.array(z.string()) })

export type Attention = z.infer<typeof Attention>
export type AttentionItem = z.infer<typeof AttentionItem>
export type AttentionKind = (typeof ATTENTION_KINDS)[number]
export type DownloadsWeek = z.infer<typeof DownloadsWeek>
export type Watching = z.infer<typeof Watching>
export type TranscodeReason = (typeof TRANSCODE_REASONS)[number]
export type LibraryFigures = z.infer<typeof LibraryFigures>
export type QualityTier = (typeof QUALITY_TIERS)[number]
export type StorageTrend = z.infer<typeof StorageTrend>
export type IndexerTrend = z.infer<typeof IndexerTrend>
export type SubtitleWeek = z.infer<typeof SubtitleWeek>
export type HealthChecked = z.infer<typeof HealthChecked>
