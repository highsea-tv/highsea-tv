// SPDX-License-Identifier: AGPL-3.0-only
// Posters for the lists that name a title: Activity's queue, history and blocklist, Downloads and
// the dashboard's Queue. Those rows carry the film's or the show's TMDB id, so what they show is
// looked up here, once for the whole answer, rather than by each package that lists them.
import type { Runtime } from '@highsea-tv/runtime'

/** A row about a film (`movieId`) or a show (its TMDB id as text); neither for a torrent added by hand. */
type Row = { movieId: number | null; show: { id: string } | null }

export function withPosters<T extends Row>(
  rt: Pick<Runtime, 'metadata'>,
  rows: readonly T[],
): (T & { poster: string | null })[] {
  // a show's history entry has the show's id in `movieId` too, so `show` is asked first
  const shows = rt.metadata.posters(
    'show',
    rows.flatMap((r) => (r.show ? [Number(r.show.id)] : [])),
  )
  const movies = rt.metadata.posters(
    'movie',
    rows.flatMap((r) => (r.show || r.movieId === null ? [] : [r.movieId])),
  )
  return rows.map((r) => ({
    ...r,
    poster:
      (r.show ? shows.get(Number(r.show.id)) : r.movieId === null ? null : movies.get(r.movieId)) ??
      null,
  }))
}

export const withPoster = <T extends Row>(rt: Pick<Runtime, 'metadata'>, row: T) =>
  withPosters(rt, [row])[0] as T & { poster: string | null }
