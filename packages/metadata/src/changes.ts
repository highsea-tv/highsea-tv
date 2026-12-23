// SPDX-License-Identifier: AGPL-3.0-only
// What the daily changes job refetches. TMDB's change lists name every title with any edit, and a
// title's own changes say which fields were edited, when and in which language
// (https://developer.themoviedb.org/docs/tracking-content-changes), so one small request spares a
// whole refetch, and all its writes, for a poster in another language.
import { schema } from '@highsea-tv/db'
import { AIRING } from './map-shows.ts'
import type { TmdbImages, TmdbItemChanges } from './tmdb/types.ts'

const { movieMetadata, showMetadata } = schema

/** How long after its release a film is still followed daily: its home releases and trailers land in it. */
export const CURRENT_FILM_DAYS = 365

/** Whether a film's facts still move: not released, no date yet, or out for less than a year. */
export const isCurrentFilm = (releaseDate: string | null, today: string) => {
  if (!releaseDate) return true
  const since = new Date(Date.parse(today) - CURRENT_FILM_DAYS * 24 * 60 * 60_000)
  return releaseDate >= since.toISOString().slice(0, 10)
}

/** Whether a show is still making episodes, by TMDB's status; one it gives no status counts. */
export const isCurrentShow = (status: string | null) => status === null || AIRING.has(status)

/**
 * The library's types TMDB lists changes for: the list to read, the cache's table, and which of its
 * titles are followed daily. The rest of the library is the sweep's, which reaches every title
 * within 30 days. A type added here is followed; one without a change list has nothing to add.
 */
export const FOLLOWED = {
  movie: {
    list: 'movie',
    table: movieMetadata,
    fact: movieMetadata.releaseDate,
    current: isCurrentFilm,
  },
  show: {
    list: 'tv',
    table: showMetadata,
    fact: showMetadata.status,
    current: isCurrentShow,
  },
} as const
export type FollowedKind = keyof typeof FOLLOWED
export const FOLLOWED_KINDS = Object.keys(FOLLOWED) as FollowedKind[]

/**
 * Edits that wait for the sweep, by TMDB's `change_keys`
 * (https://developer.themoviedb.org/reference/configuration-details): fields highsea doesn't keep,
 * and small ones a month late does no harm to. A key that isn't here refetches, so a new one is
 * never missed. Ratings and votes aren't change keys: they come along with a refetch.
 */
const CAN_WAIT = new Set([
  'adult',
  'alternative_titles',
  'budget',
  'freebase_id',
  'freebase_mid',
  'homepage',
  'origin_country',
  'plot_keywords',
  'production_code',
  'production_companies',
  'production_countries',
  'revenue',
  'spoken_languages',
  'tagline',
  'tvrage_id',
])
/** Fields TMDB keeps once a language; another language's edit changes nothing highsea shows. */
const BY_LANGUAGE = new Set(['name', 'overview', 'title', 'translations', 'videos'])

export type ArtKind = 'poster' | 'backdrop' | 'logo'

/** The art a cached answer has none of, which a new image could fill. */
export function missingArt(
  data: { poster_path?: string | null; backdrop_path?: string | null; images?: TmdbImages },
  hasLogo: boolean,
): ArtKind[] {
  const missing: ArtKind[] = []
  if (!data.poster_path) missing.push('poster')
  if (!data.backdrop_path) missing.push('backdrop')
  if (!hasLogo) missing.push('logo')
  return missing
}

/** TMDB's `2023-04-08 16:35:05 UTC`; NaN for anything else, which counts as new. */
const timeOf = (time: string | undefined) =>
  Date.parse((time ?? '').replace(/^(\S+) (\S+) UTC$/, '$1T$2Z'))

/**
 * Whether a title's changes are worth refetching it for: an edit made since `since` to something
 * highsea shows, in the metadata language or English (videos and logos fall back to it). An image
 * counts only when it's of a kind the title has none of.
 */
export function worthRefetching(
  { changes }: TmdbItemChanges,
  title: { since: number; language: string; missing: ArtKind[] },
): boolean {
  const lang = title.language.split('-')[0]?.toLowerCase() || 'en'
  const ours = (iso: string | null | undefined) => !iso || iso === lang || iso === 'en'
  return changes.some(
    ({ key, items }) =>
      !CAN_WAIT.has(key) &&
      items.some((item) => {
        if (timeOf(item.time) <= title.since) return false
        if (key === 'images')
          return (
            item.action !== 'deleted' &&
            ours(item.iso_639_1) &&
            title.missing.some((kind) => !!(item.value as Record<string, unknown> | null)?.[kind])
          )
        return !BY_LANGUAGE.has(key) || ours(item.iso_639_1)
      }),
  )
}
