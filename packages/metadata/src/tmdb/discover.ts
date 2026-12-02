// SPDX-License-Identifier: AGPL-3.0-only
// TMDB's Discover queries (HT-148), for films (`GET /3/discover/movie`,
// https://developer.themoviedb.org/reference/discover-movie) and shows (`GET /3/discover/tv`,
// https://developer.themoviedb.org/reference/discover-tv). Each filter and the sort is a named
// field here, so a later sort or filter control adds a field and its parameter, not a new query;
// Discover's Available tab is one preset of them (`availableMovies`, `availableShows`).
//
// What the documentation says, and how it's used:
// - `with_release_type`: "possible values are: [1, 2, 3, 4, 5, 6]", "can be a comma (`AND`) or
//   pipe (`OR`) separated query", "can be used in conjunction with `region`". The types are those of
//   [Movie release dates](https://developer.themoviedb.org/reference/movie-release-dates): 4 Digital,
//   5 Physical, the two `releasesFor` in ../map.ts reads for a film's digital and physical dates.
//   So `4|5` is either.
// - `region` with `release_date.lte`: "If you specify the region parameter, the regional release
//   date will be used instead of the primary release date", and "the date returned will be the
//   first date based on your query (ie. if a `with_release_type` is specified)". With the release
//   types and the region together, the date bound applies to the region's digital or physical date.
// - `first_air_date.lte` (discover/tv): a show's first episode on or before the date, so at least
//   one episode has aired. discover/tv takes no region.
// - `sort_by`: `popularity.desc` is both endpoints' default; it's sent anyway, as every value
//   highsea relies on is spelled out (./api.ts).
// - `include_adult` (default false), `include_video` (films, default false) and
//   `include_null_first_air_dates` (shows, default false): spelled out at their defaults, so a
//   request has one recording key and adult titles stay out, as search leaves them out.
import type { Query } from './client.ts'

/** TMDB's release types ([Movie release dates](https://developer.themoviedb.org/reference/movie-release-dates)). */
export const RELEASE_TYPE = {
  premiere: 1,
  theatricalLimited: 2,
  theatrical: 3,
  digital: 4,
  physical: 5,
  tv: 6,
} as const
export type ReleaseType = (typeof RELEASE_TYPE)[keyof typeof RELEASE_TYPE]

/** discover/movie's `sort_by` values, as its reference lists them. */
export const MOVIE_SORTS = [
  'popularity.desc',
  'popularity.asc',
  'primary_release_date.desc',
  'primary_release_date.asc',
  'vote_average.desc',
  'vote_average.asc',
  'vote_count.desc',
  'vote_count.asc',
  'revenue.desc',
  'revenue.asc',
  'title.asc',
  'title.desc',
  'original_title.asc',
  'original_title.desc',
] as const
export type MovieSort = (typeof MOVIE_SORTS)[number]

/** discover/tv's `sort_by` values, as its reference lists them. */
export const SHOW_SORTS = [
  'popularity.desc',
  'popularity.asc',
  'first_air_date.desc',
  'first_air_date.asc',
  'vote_average.desc',
  'vote_average.asc',
  'vote_count.desc',
  'vote_count.asc',
  'name.asc',
  'name.desc',
  'original_name.asc',
  'original_name.desc',
] as const
export type ShowSort = (typeof SHOW_SORTS)[number]

/** A films' Discover query: each filter optional, the sort always given. */
export type MovieDiscover = {
  sort: MovieSort
  /** Released as any of these types (`with_release_type`, joined with `|`). */
  releaseTypes?: readonly ReleaseType[]
  /** Released on or after this day, `YYYY-MM-DD` (`release_date.gte`): the region's, with `region`. */
  releasedFrom?: string
  /** Released on or before this day, `YYYY-MM-DD` (`release_date.lte`). */
  releasedBy?: string
  /** ISO 3166-1 alpha-2: the dates are this country's (`region`). */
  region?: string
  /** The primary release on or after this day (`primary_release_date.gte`): a From year. */
  primaryFrom?: string
  /** The primary release on or before this day (`primary_release_date.lte`): a To year, Newest's today. */
  primaryBy?: string
  /** TMDB genre ids, any of them (`with_genres`, joined with `|`). */
  genres?: readonly number[]
  /** TMDB person ids, all of them (`with_people`, joined with `,`). */
  people?: readonly number[]
  /** ISO 639-1 (`with_original_language`). */
  language?: string
  /** `vote_average.gte`, 0 to 10. */
  votesAtLeast?: number
  /** `vote_count.gte`. */
  voteCountAtLeast?: number
  /** Minutes (`with_runtime.gte`, `with_runtime.lte`). */
  runtimeFrom?: number
  runtimeTo?: number
}

/** A shows' Discover query. */
export type ShowDiscover = {
  sort: ShowSort
  /** First aired on or after this day, `YYYY-MM-DD` (`first_air_date.gte`). */
  firstAiredFrom?: string
  /** First aired on or before this day, `YYYY-MM-DD` (`first_air_date.lte`). */
  firstAiredBy?: string
  /** Shows TMDB has no first date for count (`include_null_first_air_dates`): Not aired yet. */
  includeUndated?: boolean
  /** TMDB genre ids, any of them (`with_genres`, joined with `|`). */
  genres?: readonly number[]
  /** ISO 639-1 (`with_original_language`). */
  language?: string
  votesAtLeast?: number
  voteCountAtLeast?: number
  /** `with_status` codes, any of them (joined with `|`): see SHOW_STATUS. */
  statuses?: readonly number[]
  /** One TMDB network id (`with_networks`, an `int32`). */
  network?: number
}

const any = (v: readonly (string | number)[] | undefined) => (v?.length ? v.join('|') : undefined)

/** discover/movie's parameters for a query (without `language` and `page`, which every list sends). */
export function movieDiscoverQuery(q: MovieDiscover): Query {
  return {
    sort_by: q.sort,
    include_adult: false,
    include_video: false,
    with_release_type: any(q.releaseTypes),
    'release_date.gte': q.releasedFrom,
    'release_date.lte': q.releasedBy,
    region: q.region,
    'primary_release_date.gte': q.primaryFrom,
    'primary_release_date.lte': q.primaryBy,
    with_genres: any(q.genres),
    // a comma is AND: every person picked (the owner's answer 2)
    with_people: q.people?.length ? q.people.join(',') : undefined,
    with_original_language: q.language,
    'vote_average.gte': q.votesAtLeast,
    'vote_count.gte': q.voteCountAtLeast,
    'with_runtime.gte': q.runtimeFrom,
    'with_runtime.lte': q.runtimeTo,
  }
}

/** discover/tv's parameters for a query. */
export function showDiscoverQuery(q: ShowDiscover): Query {
  return {
    sort_by: q.sort,
    include_adult: false,
    include_null_first_air_dates: q.includeUndated ?? false,
    'first_air_date.gte': q.firstAiredFrom,
    'first_air_date.lte': q.firstAiredBy,
    with_genres: any(q.genres),
    with_original_language: q.language,
    'vote_average.gte': q.votesAtLeast,
    'vote_count.gte': q.voteCountAtLeast,
    with_status: any(q.statuses),
    with_networks: q.network,
  }
}

/**
 * Films out to watch at home: released digitally or physically in `region` on or before `today`,
 * the most popular first (the owner, 2026-12-01). The same digital and physical dates a film's
 * availability reads (`releasesFor`).
 */
export const availableMovies = (today: string, region: string): MovieDiscover => ({
  sort: 'popularity.desc',
  releaseTypes: [RELEASE_TYPE.digital, RELEASE_TYPE.physical],
  releasedBy: today,
  region,
})

/** Shows with at least one episode aired by `today`, the most popular first. */
export const availableShows = (today: string): ShowDiscover => ({
  sort: 'popularity.desc',
  firstAiredBy: today,
})

// ---------------------------------------------------------------- Discover's sort and filters (HT-152)
// The admin's Sort and Filters (docs/plans/discover-filters.md, ADR 0072), in highsea's words, and
// the TMDB query each makes. The server parses its routes' parameters into these; nothing else
// learns TMDB's names.

/** Discover's Sort: orders only. */
export const DISCOVER_SORTS = [
  'trending',
  'popular',
  'rating',
  'newest',
  'oldest',
  'title',
] as const
export type DiscoverSort = (typeof DISCOVER_SORTS)[number]

/** Films' release windows: one at a time, each its own query (the owner's answer 2). */
export const FILM_WINDOWS = ['cinemas', 'upcoming', 'home'] as const
export type FilmWindow = (typeof FILM_WINDOWS)[number]
/** Shows' release windows: either or both (both is no filter). */
export const SHOW_WINDOWS = ['aired', 'unaired'] as const
export type ShowWindow = (typeof SHOW_WINDOWS)[number]
/** Films' runtimes: one range (the owner's answer 3). */
export const RUNTIMES = ['short', 'feature', 'long'] as const
export type Runtime = (typeof RUNTIMES)[number]
/** Shows' status: either or both. */
export const SHOW_STATUSES = ['returning', 'ended'] as const
export type ShowStatus = (typeof SHOW_STATUSES)[number]
/** The rating chips, in stars out of 5. */
export const STAR_RATINGS = [3, 3.5, 4, 4.5] as const

/** How far back In cinemas reaches: a theatrical release in the region within 45 days. */
export const CINEMA_DAYS = 45

/**
 * `with_status`'s codes. TMDB's reference lists 0 to 5 without naming them; the names (0 Returning
 * Series, 1 Planned, 2 In Production, 3 Ended, 4 Cancelled, 5 Pilot) are from TMDB's forum
 * (https://www.themoviedb.org/talk/6385ca96fb8346007c4880eb), which the owner kept (answer 5, ADR
 * 0072); a recording of each pins them (test/discover.test.ts).
 */
export const SHOW_STATUS: Record<ShowStatus, readonly number[]> = {
  returning: [0, 1, 2],
  ended: [3, 4],
}
/** TMDB's `status` text on a show, to the same two (the cached facts' side). */
export const STATUS_TEXT: Record<string, ShowStatus> = {
  'Returning Series': 'returning',
  Planned: 'returning',
  'In Production': 'returning',
  Ended: 'ended',
  Canceled: 'ended',
  Cancelled: 'ended',
}

/** The fewest votes a title needs under Top rated, and with a rating filter (the owner's answer 7). */
export const TOP_RATED_VOTES = 200
export const RATED_VOTES = 50

/** The filters a films' Discover takes, each optional. */
export type MovieFilters = {
  release?: FilmWindow
  /** Years, inclusive. */
  from?: number
  to?: number
  /** Stars out of 5, at least. */
  rating?: number
  genres?: readonly number[]
  people?: readonly number[]
  runtime?: Runtime
  /** ISO 639-1. */
  language?: string
}

/** The filters a shows' Discover takes. */
export type ShowFilters = {
  release?: readonly ShowWindow[]
  from?: number
  to?: number
  rating?: number
  genres?: readonly number[]
  language?: string
  status?: readonly ShowStatus[]
  network?: number
}

/** Whether any filter narrows: shows' both windows or both statuses narrow nothing. */
export function narrows(f: MovieFilters | ShowFilters): boolean {
  const show = f as ShowFilters
  const film = f as MovieFilters
  return (
    (Array.isArray(show.release) ? show.release.length === 1 : film.release !== undefined) ||
    f.from !== undefined ||
    f.to !== undefined ||
    f.rating !== undefined ||
    !!f.genres?.length ||
    !!film.people?.length ||
    film.runtime !== undefined ||
    f.language !== undefined ||
    (show.status?.length ?? 0) === 1 ||
    show.network !== undefined
  )
}

/**
 * The order in force: Trending while nothing narrows, else Popular in its place, since TMDB's
 * trending list takes no filters (the owner's answer 3). `filtered` includes the library's state.
 */
export const sortInForce = (sort: DiscoverSort, filtered: boolean): DiscoverSort =>
  filtered && sort === 'trending' ? 'popular' : sort

const earlier = (a: string | undefined, b: string | undefined) =>
  a === undefined ? b : b === undefined ? a : a < b ? a : b
const later = (a: string | undefined, b: string | undefined) =>
  a === undefined ? b : b === undefined ? a : a > b ? a : b

/** A rating in stars as `vote_average.gte`, and the fewest votes with the sort. */
function votes(sort: DiscoverSort, rating: number | undefined) {
  const floor = Math.max(
    sort === 'rating' ? TOP_RATED_VOTES : 0,
    rating !== undefined ? RATED_VOTES : 0,
  )
  return {
    votesAtLeast: rating !== undefined ? rating * 2 : undefined,
    voteCountAtLeast: floor || undefined,
  }
}

const RUNTIME_RANGE: Record<Runtime, { runtimeFrom?: number; runtimeTo?: number }> = {
  short: { runtimeTo: 39 },
  feature: { runtimeFrom: 40, runtimeTo: 120 },
  long: { runtimeFrom: 121 },
}

const MOVIE_SORT: Record<Exclude<DiscoverSort, 'trending'>, MovieSort> = {
  popular: 'popularity.desc',
  rating: 'vote_average.desc',
  newest: 'primary_release_date.desc',
  oldest: 'primary_release_date.asc',
  title: 'title.asc',
}

const SHOW_SORT: Record<Exclude<DiscoverSort, 'trending'>, ShowSort> = {
  popular: 'popularity.desc',
  rating: 'vote_average.desc',
  newest: 'first_air_date.desc',
  oldest: 'first_air_date.asc',
  title: 'name.asc',
}

/**
 * A films' Discover query for a sort (not Trending, which is its own list) and the filters, on the
 * server's `today` (`YYYY-MM-DD`) in `region`. The windows use the region's dates
 * (https://developer.themoviedb.org/reference/discover-movie#advanced-filtering):
 * - At home: digital or physical (`4|5`) by today, HT-148's Available;
 * - In cinemas: theatrical (`3|2`, so the wide release's date counts) in the last 45 days;
 * - Coming soon: any first release in the region from tomorrow.
 * Newest stops at today unless Coming soon is picked (the owner's answer 8).
 */
export function movieQuery(
  sort: Exclude<DiscoverSort, 'trending'>,
  f: MovieFilters,
  today: string,
  region: string,
): MovieDiscover {
  const window: Partial<MovieDiscover> =
    f.release === 'home'
      ? {
          releaseTypes: [RELEASE_TYPE.digital, RELEASE_TYPE.physical],
          releasedBy: today,
          region,
        }
      : f.release === 'cinemas'
        ? {
            releaseTypes: [RELEASE_TYPE.theatrical, RELEASE_TYPE.theatricalLimited],
            releasedFrom: addDays(today, -CINEMA_DAYS),
            releasedBy: today,
            region,
          }
        : f.release === 'upcoming'
          ? {
              releaseTypes: [
                RELEASE_TYPE.theatrical,
                RELEASE_TYPE.theatricalLimited,
                RELEASE_TYPE.digital,
                RELEASE_TYPE.physical,
              ],
              releasedFrom: addDays(today, 1),
              region,
            }
          : {}
  const toYear = f.to !== undefined ? `${f.to}-12-31` : undefined
  return {
    sort: MOVIE_SORT[sort],
    ...window,
    primaryFrom: f.from !== undefined ? `${f.from}-01-01` : undefined,
    primaryBy: sort === 'newest' && f.release !== 'upcoming' ? earlier(toYear, today) : toYear,
    genres: f.genres?.length ? f.genres : undefined,
    people: f.people?.length ? f.people : undefined,
    language: f.language,
    ...votes(sort, f.rating),
    ...(f.runtime ? RUNTIME_RANGE[f.runtime] : {}),
  }
}

/**
 * A shows' Discover query, as `movieQuery`. Aired is a first episode by today; Not aired yet one
 * from tomorrow, shows with no date counted in. Aired and a To year both bound
 * `first_air_date.lte`, so the earlier is sent; Not aired yet and a From year the later `.gte`.
 */
export function showQuery(
  sort: Exclude<DiscoverSort, 'trending'>,
  f: ShowFilters,
  today: string,
): ShowDiscover {
  const windows = new Set(f.release ?? [])
  const aired = windows.has('aired') && !windows.has('unaired')
  const unaired = windows.has('unaired') && !windows.has('aired')
  const statuses = new Set(f.status ?? [])
  const codes = statuses.size === 1 ? SHOW_STATUS[[...statuses][0] as ShowStatus] : undefined
  let by = f.to !== undefined ? `${f.to}-12-31` : undefined
  if (aired || (sort === 'newest' && !unaired)) by = earlier(by, today)
  let from = f.from !== undefined ? `${f.from}-01-01` : undefined
  if (unaired) from = later(from, addDays(today, 1))
  return {
    sort: SHOW_SORT[sort],
    firstAiredFrom: from,
    firstAiredBy: by,
    includeUndated: unaired || undefined,
    genres: f.genres?.length ? f.genres : undefined,
    language: f.language,
    ...votes(sort, f.rating),
    statuses: codes,
    network: f.network,
  }
}

/**
 * The parameters whose value may be a day relative to now (today, tomorrow, 45 days back): a
 * recording of such a request stands for any day's, so a replay made one day answers the next
 * (../recording.ts). A year's bound in the same parameter (`first_air_date.lte=2010-12-31`) isn't
 * relative, and keeps its own key.
 */
export const DATED_PARAMS = [
  'release_date.gte',
  'release_date.lte',
  'primary_release_date.gte',
  'primary_release_date.lte',
  'first_air_date.gte',
  'first_air_date.lte',
] as const

/** How far from today a relative day may be, in days: In cinemas' 45 days back, today, tomorrow. */
export const RELATIVE_DAYS = [-CINEMA_DAYS, 0, 1] as const

/** `day` moved by `days`, both `YYYY-MM-DD` calendar days. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** Days from `from` to `to`, both `YYYY-MM-DD`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** The server's own calendar day for a moment, `YYYY-MM-DD`, in its local time. */
export function localDay(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
