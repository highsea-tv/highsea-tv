// SPDX-License-Identifier: AGPL-3.0-only
// The metadata cache (ADR 0030): TMDB's responses keyed by TMDB id beside the library, each with
// the time it was fetched. Writing a response replaces the row whole, so writing it twice changes
// nothing (ADR 0022).
import { type Db, schema } from '@highsea-tv/db'
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import { movieColumns, replaceTerms, sameRow } from './facts.ts'
import { departmentOf } from './map.ts'
import type {
  TmdbCollection,
  TmdbMovie,
  TmdbMovieItem,
  TmdbPage,
  TmdbPerson,
  TmdbSeason,
  TmdbShow,
} from './tmdb/types.ts'
import type { CacheKind } from './types.ts'

const { movieMetadata, people, collections, credits, showMetadata, seasonMetadata } = schema

const yearOf = (d: string | undefined) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null)

export function createCache(db: Db) {
  const tables = {
    movie: movieMetadata,
    person: people,
    collection: collections,
    show: showMetadata,
  }

  // Each title's own poster, remembered once read: a list asks again on every refresh, and reading
  // one parses the title's whole stored answer. A title's is dropped whenever its row is written.
  const posters = {
    movie: new Map<number, string | null>(),
    show: new Map<number, string | null>(),
  }

  return {
    /** TMDB's poster file for each cached title among `ids`: null for one it has no poster for. */
    posters(kind: 'movie' | 'show', ids: readonly number[]): ReadonlyMap<number, string | null> {
      const known = posters[kind]
      const table = kind === 'movie' ? movieMetadata : showMetadata
      const unread = [...new Set(ids)].filter((id) => !known.has(id))
      for (let i = 0; i < unread.length; i += 200)
        for (const row of db
          .select({
            id: table.tmdbId,
            poster: sql<string | null>`json_extract(${table.data}, '$.poster_path')`,
          })
          .from(table)
          .where(inArray(table.tmdbId, unread.slice(i, i + 200)))
          .all())
          known.set(row.id, row.poster)
      return known
    },

    movie: (id: number) =>
      db.select().from(movieMetadata).where(eq(movieMetadata.tmdbId, id)).get(),
    person: (id: number) => db.select().from(people).where(eq(people.tmdbId, id)).get(),
    collection: (id: number) =>
      db.select().from(collections).where(eq(collections.tmdbId, id)).get(),
    show: (id: number) => db.select().from(showMetadata).where(eq(showMetadata.tmdbId, id)).get(),
    /** A cached show's seasons, as TMDB sent them, in number order. */
    seasons: (showId: number) =>
      db
        .select({ data: seasonMetadata.data })
        .from(seasonMetadata)
        .where(eq(seasonMetadata.showId, showId))
        .orderBy(asc(seasonMetadata.seasonNumber))
        .all()
        .map((r) => r.data as TmdbSeason),

    /**
     * Writes a show and its seasons in one transaction (ADR 0064): the show's row replaced, each
     * season's replaced, and a season TMDB no longer lists removed. A season that couldn't be
     * fetched this time is left as it was. Writing the same answers twice changes nothing.
     */
    putShow(show: TmdbShow, seasons: TmdbSeason[], language: string, now: number) {
      const row = {
        tmdbId: show.id,
        name: show.name,
        originalName: show.original_name ?? show.name,
        year: yearOf(show.first_air_date ?? undefined),
        firstAirDate: show.first_air_date || null,
        voteAverage: show.vote_average ?? 0,
        voteCount: show.vote_count ?? 0,
        popularity: show.popularity ?? 0,
        status: show.status ?? null,
        tvdbId: show.external_ids?.tvdb_id ?? null,
        language,
        data: show,
        fetchedAt: now,
        goneAt: null,
      }
      const listed = (show.seasons ?? []).map((s) => s.season_number)
      db.transaction((tx) => {
        tx.insert(showMetadata)
          .values(row)
          .onConflictDoUpdate({ target: showMetadata.tmdbId, set: row })
          .run()
        tx.delete(seasonMetadata)
          .where(
            and(
              eq(seasonMetadata.showId, show.id),
              notInArray(seasonMetadata.seasonNumber, listed),
            ),
          )
          .run()
        for (const season of seasons) {
          if (!listed.includes(season.season_number)) continue
          const seasonRow = {
            showId: show.id,
            seasonNumber: season.season_number,
            tmdbId: season.id,
            language,
            data: season,
            fetchedAt: now,
          }
          tx.insert(seasonMetadata)
            .values(seasonRow)
            .onConflictDoUpdate({
              target: [seasonMetadata.showId, seasonMetadata.seasonNumber],
              set: seasonRow,
            })
            .run()
        }
      })
      posters.show.delete(show.id)
    },

    /**
     * Writes a movie and replaces its cast and crew rows and its terms, in one transaction. The
     * certification follows `region`, the server's.
     */
    putMovie(movie: TmdbMovie, language: string, now: number, region: string) {
      const row = {
        tmdbId: movie.id,
        title: movie.title,
        originalTitle: movie.original_title ?? movie.title,
        year: yearOf(movie.release_date),
        releaseDate: movie.release_date || null,
        voteAverage: movie.vote_average ?? 0,
        voteCount: movie.vote_count ?? 0,
        popularity: movie.popularity ?? 0,
        collectionId: movie.belongs_to_collection?.id ?? null,
        ...movieColumns(movie, region),
        language,
        data: movie,
        fetchedAt: now,
        goneAt: null,
      }
      db.transaction((tx) => {
        tx.insert(movieMetadata)
          .values(row)
          .onConflictDoUpdate({ target: movieMetadata.tmdbId, set: row })
          .run()
        const rows = [
          ...(movie.credits?.cast ?? []).map((c, i) => ({
            id: c.credit_id,
            movieId: movie.id,
            personId: c.id,
            kind: 'cast' as const,
            department: 'Acting',
            role: c.character ?? '',
            order: c.order ?? i,
          })),
          ...(movie.credits?.crew ?? []).map((c, i) => ({
            id: c.credit_id,
            movieId: movie.id,
            personId: c.id,
            kind: 'crew' as const,
            department: departmentOf(c.department),
            role: c.job,
            order: i,
          })),
        ]
        // a credit id is TMDB's and unique; a repeat inside one response is skipped, not fatal
        const seen = new Set<string>()
        const unique = rows.filter((r) => !seen.has(r.id) && seen.add(r.id))
        // only what changed is written: a credit's id is at a random place in two indexes, so
        // writing a film's hundreds again, as TMDB sent them last time, held the owner's NAS for
        // about 0.4 s a film (2026-12-23)
        const had = new Map(
          tx
            .select()
            .from(credits)
            .where(eq(credits.movieId, movie.id))
            .all()
            .map((r) => [r.id, r]),
        )
        const fresh = unique.filter((r) => !sameRow(had.get(r.id), r))
        const stale = [
          ...[...had.keys()].filter((id) => !seen.has(id)),
          ...fresh.filter((r) => had.has(r.id)).map((r) => r.id),
        ]
        for (let i = 0; i < stale.length; i += 200)
          tx.delete(credits)
            .where(inArray(credits.id, stale.slice(i, i + 200)))
            .run()
        for (let i = 0; i < fresh.length; i += 200)
          tx.insert(credits)
            .values(fresh.slice(i, i + 200))
            .onConflictDoNothing()
            .run()
        replaceTerms(tx, movie)
      })
      posters.movie.delete(movie.id)
    },

    /** Keeps TMDB's "similar" list with the movie, for when it has no recommendations. */
    putSimilar(id: number, similar: TmdbPage<TmdbMovieItem>) {
      const row = db.select().from(movieMetadata).where(eq(movieMetadata.tmdbId, id)).get()
      if (!row) return
      db.update(movieMetadata)
        .set({ data: { ...(row.data as TmdbMovie), similar } })
        .where(eq(movieMetadata.tmdbId, id))
        .run()
    },

    putPerson(person: TmdbPerson, language: string, now: number) {
      const row = {
        tmdbId: person.id,
        name: person.name,
        language,
        data: person,
        fetchedAt: now,
        goneAt: null,
      }
      db.insert(people).values(row).onConflictDoUpdate({ target: people.tmdbId, set: row }).run()
    },

    putCollection(collection: TmdbCollection, language: string, now: number) {
      const row = {
        tmdbId: collection.id,
        name: collection.name,
        language,
        data: collection,
        fetchedAt: now,
        goneAt: null,
      }
      db.insert(collections)
        .values(row)
        .onConflictDoUpdate({ target: collections.tmdbId, set: row })
        .run()
    },

    /** TMDB answered 404 for a cached id: keep the rows, and say when it went. */
    markGone(kind: CacheKind, id: number, now: number) {
      const table = tables[kind]
      db.update(table).set({ goneAt: now }).where(eq(table.tmdbId, id)).run()
    },
  }
}

export type Cache = ReturnType<typeof createCache>
