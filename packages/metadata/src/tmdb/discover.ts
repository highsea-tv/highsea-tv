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
  /** Released on or before this day, `YYYY-MM-DD` (`release_date.lte`). */
  releasedBy?: string
  /** ISO 3166-1 alpha-2: the dates are this country's (`region`). */
  region?: string
}

/** A shows' Discover query. */
export type ShowDiscover = {
  sort: ShowSort
  /** First aired on or before this day, `YYYY-MM-DD` (`first_air_date.lte`). */
  firstAiredBy?: string
}

/** discover/movie's parameters for a query (without `language` and `page`, which every list sends). */
export function movieDiscoverQuery(q: MovieDiscover): Query {
  return {
    sort_by: q.sort,
    include_adult: false,
    include_video: false,
    with_release_type: q.releaseTypes?.length ? q.releaseTypes.join('|') : undefined,
    'release_date.lte': q.releasedBy,
    region: q.region,
  }
}

/** discover/tv's parameters for a query. */
export function showDiscoverQuery(q: ShowDiscover): Query {
  return {
    sort_by: q.sort,
    include_adult: false,
    include_null_first_air_dates: false,
    'first_air_date.lte': q.firstAiredBy,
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

/**
 * The parameters whose value is a day relative to now: a recording stands for any day's request,
 * so a replay made one day answers the next (../recording.ts).
 */
export const DATED_PARAMS = ['release_date.lte', 'first_air_date.lte'] as const

/** The server's own calendar day for a moment, `YYYY-MM-DD`, in its local time. */
export function localDay(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
