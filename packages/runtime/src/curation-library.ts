// SPDX-License-Identifier: AGPL-3.0-only
// The movie library as curation sees it (checkpoint 8c, ADR 0048): which titles are here and have
// a file, what a section's rule picks, the home's built-in rows, and the genres and collections a
// rule can name. Curation doesn't import `@highsea-tv/media`; the runtime hands it this.
//
// A title counts once a version has a file: the prototype's "playable", which streaming (Phase 4)
// will narrow to what can actually be played. Genres, in rules and the built-in rows, come from the
// facts 8d keeps beside the cache (`movie_terms`), through their index; the rest of what the
// composer offers is read from TMDB's own JSON with SQLite's json_each and json_extract
// (https://sqlite.org/json1.html).
import type { ClientItem } from '@highsea-tv/api-contract'
import type { Clock } from '@highsea-tv/core'
import type {
  BuiltInRow,
  CurationLibrary,
  HomeReader,
  LibraryPick,
} from '@highsea-tv/curation/service'
import { type Db, schema } from '@highsea-tv/db'
import type { Movies } from '@highsea-tv/media/movies'
import type { Music } from '@highsea-tv/media/music'
import type { Shows } from '@highsea-tv/media/shows'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import { homeRows } from './home-rows.ts'

const { mediaItems } = schema
const CHUNK = 500
/** Titles in a built-in row. */
const ROW_MAX = 20
const DAY = 86_400_000

/** A library movie with a file. The queries repeat it as their base. */
const HAS_FILE = sql`mi.type = 'movie' AND mi.parent_id IS NULL AND EXISTS (
  SELECT 1 FROM versions v WHERE v.item_id = mi.id AND v.file_id IS NOT NULL)`

/** Where a rule looks and in what order: newest first, best rated first, or the films' order. */
function ruleSql(pick: LibraryPick, now: number): { where: SQL; order: SQL } {
  switch (pick.rule) {
    case 'recently-added':
      return {
        where: sql`mi.added_at >= ${now - pick.days * DAY}`,
        order: sql`mi.added_at DESC, mi.id`,
      }
    case 'genre':
      // by the genres' facts (`movie_terms`, 8d) rather than each movie's JSON: the name picks
      // TMDB's id once, through `movie_terms_label`, then `movie_terms_value` finds its movies
      return {
        where: sql`mi.tmdb_id IN (SELECT t.movie_id FROM movie_terms t WHERE t.kind = 'genre'
          AND t.value = (SELECT g.value FROM movie_terms g
            WHERE g.kind = 'genre' AND lower(g.label) = lower(${pick.genre}) LIMIT 1))`,
        order: sql`mi.rating DESC, mi.sort_title, mi.id`,
      }
    case 'collection':
      return {
        where: sql`EXISTS (SELECT 1 FROM movie_metadata mm
          WHERE mm.tmdb_id = mi.tmdb_id AND mm.collection_id = ${pick.collectionId})`,
        order: sql`mi.release_date, mi.year, mi.id`,
      }
  }
}

export function createCurationLibrary(deps: {
  db: Db
  clock: Clock
  movies: Movies
  /** Shows' rows (Phase 5 B): their episodes on Continue watching, Next up, New episodes, Recently added shows. */
  shows?: Pick<Shows, 'client'>
  /** Music's row (HT-101): Recently played, the albums and artists the profile last queued. */
  music?: Pick<Music, 'client'>
}): CurationLibrary {
  const { db, clock, movies } = deps

  const byTmdb = (tmdbIds: number[]) => {
    const out = new Map<number, string>()
    for (let i = 0; i < tmdbIds.length; i += CHUNK)
      for (const r of db
        .select({ id: mediaItems.id, tmdbId: mediaItems.tmdbId })
        .from(mediaItems)
        .where(
          and(
            eq(mediaItems.type, 'movie'),
            inArray(mediaItems.tmdbId, tmdbIds.slice(i, i + CHUNK)),
          ),
        )
        .all())
        out.set(r.tmdbId, r.id)
    return out
  }

  const withFile = (tmdbIds: number[]) => {
    const out = new Set<number>()
    for (let i = 0; i < tmdbIds.length; i += CHUNK) {
      const ids = sql.join(
        tmdbIds.slice(i, i + CHUNK).map((id) => sql`${id}`),
        sql`, `,
      )
      for (const r of db.all<{ tmdbId: number }>(
        sql`SELECT mi.tmdb_id AS tmdbId FROM media_items mi WHERE ${HAS_FILE} AND mi.tmdb_id IN (${ids})`,
      ))
        out.add(r.tmdbId)
    }
    return out
  }

  const pickWhere = (where: SQL, order: SQL, limit: number) =>
    db
      .all<{ tmdbId: number }>(
        sql`SELECT mi.tmdb_id AS tmdbId FROM media_items mi
          WHERE ${HAS_FILE} AND ${where} ORDER BY ${order} LIMIT ${limit}`,
      )
      .map((r) => r.tmdbId)

  const items = (tmdbIds: number[], profileId: string): ReturnType<CurationLibrary['items']> =>
    movies.client.byIds(tmdbIds, profileId)

  /**
   * One read of Home, each film read once however many rows it's in: the best rated top several
   * genres' rows, and a featured section often repeats them. Films and shows are read a few a turn,
   * so other requests are answered meanwhile.
   */
  function home(profileId: string): HomeReader {
    const read = new Map<number, ClientItem | null>()
    const items = async (tmdbIds: number[]): Promise<ClientItem[]> => {
      const missing = [...new Set(tmdbIds)].filter((id) => !read.has(id))
      for (const id of missing) read.set(id, null)
      for (const m of await movies.client.byIdsInTurns(missing, profileId)) read.set(m.id, m)
      return tmdbIds.flatMap((id) => read.get(id) ?? [])
    }
    return { items, builtIn: () => builtIn(profileId, items) }
  }

  async function builtIn(profileId: string, items: HomeReader['items']): Promise<BuiltInRow[]> {
    // Continue watching: the profile's, started and not finished, most recent first (4.1a, ADR
    // 0068); a show's place joins it once, at its episode part way (Phase 5 B)
    const started = db.all<{ tmdbId: number; at: number }>(
      sql`SELECT mi.tmdb_id AS tmdbId, w.updated_at AS at FROM watch_positions w
          JOIN media_items mi ON mi.id = w.item_id
          WHERE w.profile_id = ${profileId} AND ${HAS_FILE}
          ORDER BY w.updated_at DESC LIMIT ${ROW_MAX}`,
    )
    const atOf = new Map(started.map((r) => [r.tmdbId, r.at]))
    const films = (await items(started.map((r) => r.tmdbId)))
      .filter((m) => m.progress !== null)
      .map((item) => ({ at: atOf.get(item.id) ?? 0, item }))
    const shows = await deps.shows?.client.home(profileId)
    const continuing = [...films, ...(shows?.continuing ?? [])]
      .sort((a, b) => b.at - a.at)
      .slice(0, ROW_MAX)
      .map((x) => x.item)
    const rows: BuiltInRow[] = [{ id: 'continue', title: null, items: continuing }]
    if (shows) {
      rows.push({ id: 'next-up', title: 'Next up', layout: 'episodes', items: shows.nextUp })
      rows.push({
        id: 'new-episodes',
        title: 'New episodes',
        layout: 'episodes',
        items: shows.fresh,
      })
      rows.push({
        id: 'recent-shows',
        title: 'Recently added shows',
        layout: 'shows',
        items: shows.recent,
      })
    }
    const played = deps.music?.client.recent(profileId) ?? []
    if (played.length)
      rows.push({ id: 'recent-music', title: 'Recently played', layout: 'music', items: played })
    for (const r of homeRows(db)) {
      if (r.id === 'recent')
        rows.push({
          id: 'recent',
          title: null,
          items: await items(pickWhere(sql`1 = 1`, sql`mi.added_at DESC, mi.id`, ROW_MAX)),
        })
      else if (r.id.startsWith('genre:')) {
        const genreId = Number(r.id.slice('genre:'.length))
        const where = sql`mi.tmdb_id IN (SELECT t.movie_id FROM movie_terms t
          WHERE t.kind = 'genre' AND t.value = ${String(genreId)})`
        rows.push({
          id: r.id,
          title: r.title,
          items: await items(pickWhere(where, sql`mi.rating DESC, mi.sort_title, mi.id`, ROW_MAX)),
        })
      }
    }
    return rows
  }

  return {
    itemIds: byTmdb,
    tmdbIds(itemIds) {
      const out = new Map<string, number>()
      for (let i = 0; i < itemIds.length; i += CHUNK)
        for (const r of db
          .select({ id: mediaItems.id, tmdbId: mediaItems.tmdbId })
          .from(mediaItems)
          .where(inArray(mediaItems.id, itemIds.slice(i, i + CHUNK)))
          .all())
          out.set(r.id, r.tmdbId)
      return out
    },
    withFile,
    pick(pick, limit) {
      const { where, order } = ruleSql(pick, clock.now())
      // `all`, not `get`: for a raw query, Drizzle's bun:sqlite `get` returns the row as an array
      // of values (drizzle-orm/bun-sqlite/session.js), better-sqlite3's an object
      const [count] = db.all<{ n: number }>(
        sql`SELECT count(*) AS n FROM media_items mi WHERE ${HAS_FILE} AND ${where}`,
      )
      const total = count?.n ?? 0
      return { tmdbIds: total ? pickWhere(where, order, limit) : [], total }
    },
    items,
    home,
    ruleOptions() {
      const genres = db
        .all<{ name: string }>(
          sql`SELECT DISTINCT json_extract(g.value, '$.name') AS name
            FROM media_items mi
            JOIN movie_metadata mm ON mm.tmdb_id = mi.tmdb_id, json_each(mm.data, '$.genres') g
            WHERE mi.type = 'movie' AND mi.parent_id IS NULL AND name IS NOT NULL
            ORDER BY name`,
        )
        .map((r) => r.name)
      const collections = db.all<{ id: number; name: string }>(
        sql`SELECT DISTINCT mm.collection_id AS id,
            json_extract(mm.data, '$.belongs_to_collection.name') AS name
          FROM media_items mi JOIN movie_metadata mm ON mm.tmdb_id = mi.tmdb_id
          WHERE mi.type = 'movie' AND mi.parent_id IS NULL AND mm.collection_id IS NOT NULL
            AND name IS NOT NULL
          ORDER BY name`,
      )
      return { genres, collections }
    },
  }
}
