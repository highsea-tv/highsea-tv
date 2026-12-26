// SPDX-License-Identifier: AGPL-3.0-only
// What happened to each title (checkpoint 6, Data › history): grabbed, imported, failed, deleted,
// renamed, blocklisted. Newest first, paged on (date, id) with a keyset cursor, so a page deep in
// 100k rows seeks on `history_item` or `history_date` as the first does (SQLite's row values:
// https://sqlite.org/rowvalue.html). The API addresses titles by TMDB id, so a page carries each
// row's movie id from `media_items`.
import { AppError, newId } from '@highsea-tv/core'
import { schema } from '@highsea-tv/db'
import type { HISTORY_TYPES } from '@highsea-tv/db/schema'
import { and, asc, count, desc, eq, gte, inArray, isNotNull, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { MediaDeps } from './context.ts'
import { isoOf } from './map.ts'

const { history, mediaItems } = schema
const shows = alias(mediaItems, 'history_show')

export type HistoryType = (typeof HISTORY_TYPES)[number]

export type HistoryInput = {
  itemId: string
  type: HistoryType
  sourceTitle: string
  quality?: string | null
  indexer?: string | null
  message?: string | null
  downloadId?: string | null
  data?: Record<string, unknown> | null
}

/** The prototype's `HistoryEvent`, with the movie's id as the API gives it (its TMDB id). */
export type HistoryEvent = {
  id: string
  itemId: number
  /**
   * A show's entry (Phase 5 C1), on the show or one of its episodes: the show (its TMDB id as a
   * string), the season and the episodes. `itemId`, `title` and `year` are then the show's.
   */
  show: { id: string; season: number; episodes: number[] } | null
  /** The movie's title and year, so a list names it without loading the library. */
  title: string
  year: number | null
  type: HistoryType
  date: string
  sourceTitle: string
  quality: string | null
  indexer: string | null
  message: string | null
  downloadId: string | null
}

export type HistoryPage = { items: HistoryEvent[]; next: string | null }

/** What Downloads › History asks for: words, choices and an order over every entry. */
export type HistorySearch = {
  /** The entries' types to show; null for all. */
  types: readonly HistoryType[] | null
  words: readonly string[]
  kind?: 'movie' | 'show'
  indexer?: string
  /** Epoch milliseconds: nothing before this. */
  since?: number
  sort: 'when' | 'title' | 'event' | 'indexer'
  down: boolean
  limit: number
}

export const HISTORY_LIMIT = 50
const MAX_LIMIT = 200

const badCursor = () =>
  new AppError('invalid', 'That page link has expired. Start from the first page.', {
    reason: 'bad-cursor',
  })

type Cursor = { d: number; i: string }
const encode = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url')
function decode(cursor: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Cursor
    if (typeof c?.d === 'number' && typeof c.i === 'string') return c
  } catch {
    // falls through
  }
  throw badCursor()
}

/** The episode items a show's entry names (a grab, a refused import). */
function episodeIdsOf(data: unknown): string[] {
  const ids = (data as { episodeIds?: unknown } | null)?.episodeIds
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []
}

export function createHistory({
  db,
  clock,
  logger,
  onHistory,
}: Pick<MediaDeps, 'db' | 'clock' | 'logger' | 'onHistory'>) {
  function write(entry: HistoryInput): string {
    const id = newId('his')
    db.insert(history)
      .values({
        id,
        itemId: entry.itemId,
        type: entry.type,
        date: clock.now(),
        sourceTitle: entry.sourceTitle,
        quality: entry.quality ?? null,
        indexer: entry.indexer ?? null,
        message: entry.message ?? null,
        downloadId: entry.downloadId ?? null,
        data: entry.data ?? null,
      })
      .run()
    try {
      onHistory?.(id, entry)
    } catch (e) {
      logger.warn('a history listener failed', { type: entry.type, error: (e as Error).message })
    }
    return id
  }

  /** Whether the item has an entry of this type whose `data` holds `key: value`: repeats check it. */
  function has(itemId: string, type: HistoryType, key: string, value: string): boolean {
    return !!db
      .select({ id: history.id })
      .from(history)
      .where(
        and(
          eq(history.itemId, itemId),
          eq(history.type, type),
          sql`json_extract(${history.data}, ${`$.${key}`}) = ${value}`,
        ),
      )
      .get()
  }

  /** An entry with the title it's about: an episode's is its show's. */
  const entries = () =>
    db
      .select({
        row: history,
        type: mediaItems.type,
        tmdbId: mediaItems.tmdbId,
        title: mediaItems.title,
        year: mediaItems.year,
        season: mediaItems.seasonNumber,
        episode: mediaItems.episodeNumber,
        show: { tmdbId: shows.tmdbId, title: shows.title, year: shows.year },
      })
      .from(history)
      .innerJoin(mediaItems, eq(mediaItems.id, history.itemId))
      .leftJoin(shows, eq(shows.id, mediaItems.showId))
      .$dynamic()

  function eventsOf(page: ReturnType<ReturnType<typeof entries>['all']>): HistoryEvent[] {
    // a show's own entries name their episodes in `data.episodeIds`: their numbers in one read
    const ids = [
      ...new Set(page.flatMap((r) => (r.type === 'show' ? episodeIdsOf(r.row.data) : []))),
    ]
    const numbers = new Map(
      ids.length
        ? db
            .select({
              id: mediaItems.id,
              season: mediaItems.seasonNumber,
              episode: mediaItems.episodeNumber,
            })
            .from(mediaItems)
            .where(inArray(mediaItems.id, ids))
            .all()
            .map((e) => [e.id, e] as const)
        : [],
    )
    return page.map((r) => {
      const { row } = r
      const showRef = (() => {
        if (r.type === 'episode' && r.show?.tmdbId != null)
          return {
            id: String(r.show.tmdbId),
            season: r.season ?? 0,
            episodes: [r.episode ?? 0],
          }
        if (r.type !== 'show') return null
        const eps = episodeIdsOf(row.data)
          .map((id) => numbers.get(id))
          .filter((e) => e !== undefined)
          .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))
        return {
          id: String(r.tmdbId),
          season: eps[0]?.season ?? 0,
          episodes: eps.map((e) => e.episode ?? 0),
        }
      })()
      const own = r.type === 'episode' && r.show?.tmdbId != null ? r.show : null
      return {
        id: row.id,
        itemId: own?.tmdbId ?? r.tmdbId,
        show: showRef,
        title: own?.title ?? r.title,
        year: own ? own.year : r.year,
        type: row.type,
        date: isoOf(row.date),
        sourceTitle: row.sourceTitle,
        quality: row.quality,
        indexer: row.indexer,
        message: row.message,
        downloadId: row.downloadId,
      }
    })
  }

  function page(itemId: string | null, cursor?: string, limit = HISTORY_LIMIT): HistoryPage {
    const n = Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit) || HISTORY_LIMIT))
    const after = cursor ? decode(cursor) : null
    const rows = entries()
      .where(
        and(
          itemId ? eq(history.itemId, itemId) : undefined,
          after ? sql`(${history.date}, ${history.id}) < (${after.d}, ${after.i})` : undefined,
        ),
      )
      .orderBy(desc(history.date), desc(history.id))
      .limit(n + 1)
      .all()
    const last = rows[n - 1]
    return {
      items: eventsOf(rows.slice(0, n)),
      next: rows.length > n && last ? encode({ d: last.row.date, i: last.row.id }) : null,
    }
  }

  /**
   * One search of the whole history: its first rows, and how many of each type match what isn't
   * the type. SQLite does the finding and the sorting, so nothing but the page is read.
   */
  function search(q: HistorySearch) {
    const title = sql`coalesce(${shows.title}, ${mediaItems.title})`
    const said = sql`(${title} || ' ' || coalesce(${shows.year}, ${mediaItems.year}, '') || ' ' || ${history.sourceTitle} || ' ' || coalesce(${history.message}, ''))`
    const matching = and(
      q.since === undefined ? undefined : gte(history.date, q.since),
      q.indexer === undefined ? undefined : eq(history.indexer, q.indexer),
      q.kind === 'movie' ? eq(mediaItems.type, 'movie') : undefined,
      q.kind === 'show' ? inArray(mediaItems.type, ['show', 'episode']) : undefined,
      // https://sqlite.org/lang_expr.html#like: % and _ are wildcards unless escaped
      ...q.words.map((w) => sql`${said} LIKE ${`%${w.replace(/[\\%_]/g, '\\$&')}%`} ESCAPE '\\'`),
    )
    const byType = db
      .select({ type: history.type, n: count() })
      .from(history)
      .innerJoin(mediaItems, eq(mediaItems.id, history.itemId))
      .leftJoin(shows, eq(shows.id, mediaItems.showId))
      .where(matching)
      .groupBy(history.type)
      .all()
    const way = q.down ? desc : asc
    const by: Record<Exclude<HistorySearch['sort'], 'when'>, SQL> = {
      title: sql`${title} COLLATE NOCASE`,
      event: sql`${history.type}`,
      indexer: sql`coalesce(${history.indexer}, '') COLLATE NOCASE`,
    }
    const order =
      q.sort === 'when'
        ? [way(history.date), way(history.id)]
        : [way(by[q.sort]), desc(history.date), desc(history.id)]
    const rows = entries()
      .where(and(matching, q.types ? inArray(history.type, [...q.types]) : undefined))
      .orderBy(...order)
      .limit(q.limit)
      .all()
    return {
      items: eventsOf(rows),
      byType: new Map(byType.map((t) => [t.type, t.n] as const)),
      all: db.select({ n: count() }).from(history).get()?.n ?? 0,
      indexers: db
        .selectDistinct({ name: history.indexer })
        .from(history)
        .where(isNotNull(history.indexer))
        .all()
        .flatMap((r) => (r.name ? [r.name] : []))
        .sort((a, b) => a.localeCompare(b)),
    }
  }

  return {
    write,
    has,
    search,
    /** The download an entry is about, if it's about one. */
    downloadOf(id: string): string | null {
      const row = db
        .select({ downloadId: history.downloadId })
        .from(history)
        .where(eq(history.id, id))
        .get()
      if (!row) throw new AppError('not-found', 'That entry isn’t in history any more.')
      return row.downloadId
    },
    /** One title's history, newest first. */
    forItem: (itemId: string, cursor?: string, limit?: number) => page(itemId, cursor, limit),
    /** Everything, newest first (Downloads › History). */
    list: (cursor?: string, limit?: number) => page(null, cursor, limit),
    /** Downloads › History's Clear: every row goes; the blocklist stays. */
    clear: () => {
      db.delete(history).run()
    },
  }
}

export type History = ReturnType<typeof createHistory>
