// SPDX-License-Identifier: AGPL-3.0-only
// What the dashboard's newer widgets read (HT-60, drafted in HT-47): the network's whole activity
// (the torrents both ways and the streams sent to players, sampled in memory), and the weather
// from Open-Meteo, asked by the server for a place an admin chose and cached. HT-173 adds what
// HT-165's round drew (the owner's answers of 2026-12-02): what needs a person, the week's
// downloads, the library's make-up, what was watched, and the history behind the redrawn Storage,
// System health, Indexers and Subtitles. All staff only, like the dashboard they draw; who watched
// what is the owner's alone, enforced by the server.
import { createRoute, z } from '@hono/zod-openapi'
import { API_PREFIX, access, errors, IsoDate, IsoDay, json } from './common.ts'
import { Movie } from './movies.ts'

const WIDGETS = `${API_PREFIX}/widgets`

// ---------------------------------------------------------------- network

const networkRates = {
  /** The torrent client's rates, bytes a second. */
  down: z.number(),
  up: z.number(),
  /** What the server sent to players (direct play, direct stream and transcodes), bytes a second. */
  streams: z.number(),
}

export const NetworkSample = z.object({ at: IsoDate, ...networkRates }).openapi('NetworkSample')

export const NetworkActivity = z
  .object({
    /** The window asked for, in minutes. */
    minutes: z.number().int(),
    /**
     * Oldest first, each the average of the step that ended then; at most 121. Steps sit at fixed
     * times and are given once they're over, so a sample is the same in every answer.
     */
    samples: z.array(NetworkSample),
    /** The rates now, averaged over the last few seconds. */
    now: z.object(networkRates),
    /** Torrents downloading and seeding now. */
    downloads: z.number().int(),
    seeding: z.number().int(),
    /** Streams playing now, by where their player is. */
    streams: z.object({ local: z.number().int(), remote: z.number().int() }),
  })
  .openapi('NetworkActivity')

// ---------------------------------------------------------------- weather

/** What the sky is doing: the WMO weather codes Open-Meteo answers with, grouped. */
export const WEATHER_CONDITIONS = [
  'clear',
  'partly-cloudy',
  'cloudy',
  'fog',
  'drizzle',
  'rain',
  'showers',
  'thunderstorm',
  'snow',
] as const
export const WeatherCondition = z.enum(WEATHER_CONDITIONS)

export const Weather = z
  .object({
    /** The coordinates asked, rounded as they were sent. */
    latitude: z.number(),
    longitude: z.number(),
    /** The place's own time zone, as Open-Meteo resolved it. */
    timeZone: z.string(),
    /** When Open-Meteo answered. */
    updatedAt: IsoDate,
    /** True when Open-Meteo couldn't be reached and this is the last reading. */
    stale: z.boolean(),
    /** Degrees Celsius, km/h and percent; the widget writes them in its own units. */
    current: z.object({
      temperature: z.number(),
      feelsLike: z.number(),
      condition: WeatherCondition,
      wind: z.number(),
      humidity: z.number(),
    }),
    /** Today first, on the place's own calendar. `rain` is the chance of it, 0 to 100. */
    days: z.array(
      z.object({
        day: IsoDay,
        high: z.number(),
        low: z.number(),
        condition: WeatherCondition,
        rain: z.number(),
      }),
    ),
  })
  .openapi('Weather')

export const WeatherPlaceResult = z
  .object({
    name: z.string(),
    /** The region and country. */
    detail: z.string(),
    latitude: z.number(),
    longitude: z.number(),
  })
  .openapi('WeatherPlaceResult')

// ---------------------------------------------------------------- needs you (HT-173)

const Count = z.number().int().min(0)

/** What waits on a person, by where highsea knows it. */
export const ATTENTION_KINDS = [
  'import-blocked',
  'unmatched',
  'indexer-failing',
  'download-stalled',
  'subtitles-missing',
  'health',
] as const

export const AttentionItem = z
  .object({
    id: z.string(),
    kind: z.enum(ATTENTION_KINDS),
    /** `danger`: broken until someone acts. `warning`: worth a look. */
    level: z.enum(['danger', 'warning']),
    count: Count,
    /** The one thing it's about, when there's one: a film, an indexer, a language. */
    subject: z.string().nullable(),
    /** The server's own words for the latest of them. */
    detail: z.string(),
    /** Since when: the oldest of them. */
    since: IsoDate,
    /** The admin page where it's dealt with. */
    path: z.string(),
  })
  .openapi('AttentionItem')

export const Attention = z.object({ items: z.array(AttentionItem) }).openapi('Attention')

// ---------------------------------------------------------------- downloads this week (HT-173)

export const DownloadDay = z
  .object({
    /** The server's calendar day (UTC). */
    day: IsoDay,
    /** Imported that day, by kind. */
    films: Count,
    episodes: Count,
    albums: Count,
    /** Downloads that failed that day. */
    failed: Count,
    /** The size of what was imported. */
    bytes: z.number().min(0),
  })
  .openapi('DownloadDay')

export const DownloadsWeek = z
  .object({
    /** Oldest first, today last. */
    days: z.array(DownloadDay),
    /** The largest import in those days. */
    largest: z.object({ title: z.string(), bytes: z.number().min(0) }).nullable(),
    /** In the queue now and not imported yet. */
    queued: Count,
  })
  .openapi('DownloadsWeek')

// ---------------------------------------------------------------- watched lately (HT-173)

export const Watching = z
  .object({
    /** 28 days, oldest first, today last: films, episodes and songs played. */
    days: z.array(z.object({ day: IsoDay, plays: Count, minutes: Count })),
    /** How many people played something in the last 7 days. */
    viewers: Count,
    /**
     * The last 7 days by person, most watched first. Only the owner is told who watched what (the
     * owner's answer of 2026-12-02); for an admin it's null, and the totals stay.
     */
    people: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          plays: Count,
          minutes: Count,
          last: z.object({ title: z.string(), at: IsoDate }),
        }),
      )
      .nullable(),
    /** How the last 7 days' plays were sent. */
    methods: z.object({ direct: Count, stream: Count, transcode: Count }),
  })
  .openapi('Watching')

// ---------------------------------------------------------------- the library (HT-173)

export const QUALITY_TIERS = ['2160p', '1080p', '720p', 'sd'] as const

export const LibraryFigures = z
  .object({
    kinds: z.array(
      z.object({
        kind: z.enum(['movies', 'shows', 'music']),
        /** Films, shows or albums. */
        titles: Count,
        /** Films, episodes or songs with a file. */
        items: Count,
        bytes: z.number().min(0),
      }),
    ),
    /** Films and episodes with a file, by its resolution; one with no resolution read is `sd`. */
    quality: z.array(z.object({ tier: z.enum(QUALITY_TIERS), count: Count })),
    /** Films and shows by the decade they came out, oldest first. */
    decades: z.array(z.object({ decade: z.number().int(), count: Count })),
    /** The most common genres of films and shows, most first, at most 8. */
    genres: z.array(z.object({ name: z.string(), count: Count })),
    /** Films, shows and albums added each month, 12 months, oldest first. */
    months: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), added: Count })),
  })
  .openapi('LibraryFigures')

// ---------------------------------------------------------------- storage's forecast (HT-173)

/** Under this many days to full, the forecast warns, on the dashboard and in System › Health. */
export const STORAGE_SOON_DAYS = 60

export const StorageTrend = z
  .object({
    disks: z.array(
      z.object({
        /** As `system.status` names the disk. */
        path: z.string(),
        total: z.number().min(0),
        free: z.number().min(0),
        /** A sample a day, kept 90 days, oldest first, today last: bytes used. */
        days: z.array(z.object({ day: IsoDay, used: z.number().min(0) })),
        /** Bytes a day the last 30 days' samples grew by; null until there are 7 of them. */
        perDay: z.number().nullable(),
        /** Days until it's full at that pace; null when it isn't filling or isn't known yet. */
        fullIn: z.number().min(0).nullable(),
      }),
    ),
  })
  .openapi('StorageTrend')

// ---------------------------------------------------------------- the redraws' history (HT-173)

/** Every check the server runs, by the source its issues name, so the passing ones can be counted. */
export const HealthChecked = z.object({ checks: z.array(z.string()) }).openapi('HealthChecked')

export const IndexerTrend = z
  .object({
    indexers: z.array(
      z.object({
        id: z.string(),
        /** 24 hours, oldest first: the hour's average answer in ms, null for an hour it wasn't asked. */
        response: z.array(z.number().nullable()),
        /** Grabs in the last 24 hours. */
        grabs: Count,
      }),
    ),
  })
  .openapi('IndexerTrend')

export const SubtitleWeek = z
  .object({
    /** 7 days, oldest first, today last. */
    days: z.array(z.object({ day: IsoDay, synced: Count, downloaded: Count })),
    /** Of the files that want each language, how many have it. */
    coverage: z.array(z.object({ language: z.string(), have: Count, of: Count })),
  })
  .openapi('SubtitleWeek')

export const FilmPick = z
  .object({
    /** Null when no film in the library can be watched yet. */
    film: Movie.nullable(),
  })
  .openapi('FilmPick')

/**
 * Which of `count` films is picked on a day (its number since 1970): the same one all day, and the
 * next one each `turn`. The day's number is mixed (a hash of Chris Wellons's "prospecting" family),
 * so a library of 7 or 14 films still changes each day: stepping by the day alone, times 7, gave
 * the same film every day when the count was a multiple of 7 (the review of HT-165's round).
 */
export const pickIndex = (count: number, day: number, turn: number): number => {
  let h = day >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  h = (h ^ (h >>> 16)) >>> 0
  return (h + turn) % count
}

const Latitude = z.coerce.number<number>().min(-90).max(90)
const Longitude = z.coerce.number<number>().min(-180).max(180)

export const widgets = {
  network: createRoute({
    method: 'get',
    path: `${WIDGETS}/network`,
    tags: ['Dashboard'],
    summary: 'The network’s activity: downloads, uploads and streams',
    description:
      'Kept in memory a second at a time for an hour, and averaged over at most 120 steps at fixed times. A sample is given once its step is over and doesn’t change after.',
    ...access('staff'),
    request: {
      query: z.object({
        minutes: z.coerce.number<number>().int().min(1).max(60).optional().openapi({
          description: '10 when absent',
        }),
      }),
    },
    responses: {
      200: json(NetworkActivity, 'The activity'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  weather: createRoute({
    method: 'get',
    path: `${WIDGETS}/weather`,
    tags: ['Dashboard'],
    summary: 'The weather at a place, from Open-Meteo',
    description:
      'The server asks Open-Meteo with the coordinates rounded to two decimals and keeps the answer for 15 minutes. When Open-Meteo can’t be reached the last reading comes back with `stale`.',
    ...access('staff'),
    request: { query: z.object({ latitude: Latitude, longitude: Longitude }) },
    responses: {
      200: json(Weather, 'The weather'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'unavailable'),
    },
  }),
  places: createRoute({
    method: 'get',
    path: `${WIDGETS}/weather/places`,
    tags: ['Dashboard'],
    summary: 'Places by name, from Open-Meteo’s place search',
    description: 'What’s typed is sent to Open-Meteo’s geocoding service.',
    ...access('staff'),
    request: {
      query: z.object({
        name: z.string().trim().min(2).max(100),
        language: z
          .string()
          .regex(/^[a-z]{2}$/)
          .optional(),
      }),
    },
    responses: {
      200: json(z.array(WeatherPlaceResult), 'Up to five places'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'unavailable'),
    },
  }),
  attention: createRoute({
    method: 'get',
    path: `${WIDGETS}/attention`,
    tags: ['Dashboard'],
    summary: 'What waits on a person',
    description:
      'Downloads that need importing by hand, files that matched nothing, failing indexers, stalled downloads, subtitles no provider had, and health checks at warning or worse.',
    ...access('staff'),
    responses: {
      200: json(Attention, 'What needs a look'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  downloads: createRoute({
    method: 'get',
    path: `${WIDGETS}/downloads`,
    tags: ['Dashboard'],
    summary: 'What was imported each day, by kind, and what failed',
    description: 'Counted from the history the library keeps. Days are the server’s UTC days.',
    ...access('staff'),
    request: {
      query: z.object({
        days: z.coerce.number<number>().int().min(1).max(30).optional().openapi({
          description: '7 when absent',
        }),
      }),
    },
    responses: {
      200: json(DownloadsWeek, 'The days'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  pick: createRoute({
    method: 'get',
    path: `${WIDGETS}/pick`,
    tags: ['Dashboard'],
    summary: 'One film from the library to watch tonight',
    description: 'Of every film that can be watched: the same one all day, and another each turn.',
    ...access('staff'),
    request: {
      query: z.object({
        day: z.coerce.number<number>().int().min(0).max(10_000_000).openapi({
          description: 'The day, in days since 1970-01-01',
        }),
        turn: z.coerce.number<number>().int().min(0).max(1_000_000).optional().openapi({
          description: 'How many times another was asked for; 0 when absent',
        }),
      }),
    },
    responses: {
      200: json(FilmPick, 'The film'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  library: createRoute({
    method: 'get',
    path: `${WIDGETS}/library`,
    tags: ['Dashboard'],
    summary: 'The library’s make-up and growth',
    ...access('staff'),
    responses: {
      200: json(LibraryFigures, 'The figures'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  watching: createRoute({
    method: 'get',
    path: `${WIDGETS}/watching`,
    tags: ['Dashboard'],
    summary: 'What was watched lately, and how it played',
    description:
      'From the 30 days of plays Now playing keeps. `people` is the owner’s alone: for an admin it’s null.',
    ...access('staff'),
    responses: {
      200: json(Watching, 'The plays'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  storage: createRoute({
    method: 'get',
    path: `${WIDGETS}/storage`,
    tags: ['Dashboard'],
    summary: 'Space used each day, and when each disk fills at this pace',
    description:
      'The server samples each disk once a day and keeps 90 days. The forecast needs 7 days of samples.',
    ...access('staff'),
    responses: {
      200: json(StorageTrend, 'The disks'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  health: createRoute({
    method: 'get',
    path: `${WIDGETS}/health`,
    tags: ['Dashboard'],
    summary: 'Every check System › Health runs',
    ...access('staff'),
    responses: {
      200: json(HealthChecked, 'The checks'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  indexers: createRoute({
    method: 'get',
    path: `${WIDGETS}/indexers`,
    tags: ['Dashboard'],
    summary: 'Each indexer’s answer times by the hour, over a day',
    ...access('staff'),
    responses: {
      200: json(IndexerTrend, 'The indexers'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  subtitles: createRoute({
    method: 'get',
    path: `${WIDGETS}/subtitles`,
    tags: ['Dashboard'],
    summary: 'Subtitles synced and downloaded each day, and each language’s coverage',
    ...access('staff'),
    responses: {
      200: json(SubtitleWeek, 'The week'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
} as const

export type NetworkActivity = z.infer<typeof NetworkActivity>
export type NetworkSample = z.infer<typeof NetworkSample>
export type Weather = z.infer<typeof Weather>
export type WeatherCondition = z.infer<typeof WeatherCondition>
export type WeatherPlaceResult = z.infer<typeof WeatherPlaceResult>
export type AttentionItem = z.infer<typeof AttentionItem>
export type Attention = z.infer<typeof Attention>
export type AttentionKind = (typeof ATTENTION_KINDS)[number]
export type DownloadDay = z.infer<typeof DownloadDay>
export type DownloadsWeek = z.infer<typeof DownloadsWeek>
export type Watching = z.infer<typeof Watching>
export type FilmPick = z.infer<typeof FilmPick>
export type LibraryFigures = z.infer<typeof LibraryFigures>
export type QualityTier = (typeof QUALITY_TIERS)[number]
export type StorageTrend = z.infer<typeof StorageTrend>
export type HealthChecked = z.infer<typeof HealthChecked>
export type IndexerTrend = z.infer<typeof IndexerTrend>
export type SubtitleWeek = z.infer<typeof SubtitleWeek>
