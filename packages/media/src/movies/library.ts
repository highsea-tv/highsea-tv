// SPDX-License-Identifier: AGPL-3.0-only
// The movie library: adding by TMDB id, the paged list, editing, bulk edits, versions (ADR 0012)
// and removal. A movie's address is its TMDB id (ADR 0014, amended 2026-10-20); the row ids key
// only what hangs off it. TMDB's facts come from the metadata cache, joined by TMDB id; the sort
// columns are copied onto the library row on add and kept current from `metadata.updated`.
import { basename, join } from 'node:path'
import {
  type AddMovieInput,
  type BulkInput,
  type BulkResult,
  type LibraryState,
  type Movie,
  type MoviePage,
  type MovieStatus,
  type MovieUpdate,
  pickIndex,
  type VersionInput,
  type VersionUpdate,
} from '@highsea-tv/api-contract'
import { AppError, newId } from '@highsea-tv/core'
import { schema } from '@highsea-tv/db'
import type { LibraryStatus, MinimumAvailability } from '@highsea-tv/db/schema'
import type { MovieMetadata } from '@highsea-tv/metadata'
import { parse } from '@highsea-tv/parser'
import {
  type ExistingFile,
  existingFile,
  isCutoffMet,
  isQualityName,
  type QualityProfile,
  qualityOf,
} from '@highsea-tv/quality'
import { and, asc, desc, eq, gte, inArray, lte, type SQL, sql } from 'drizzle-orm'
import { invalid, noIndexers } from '../shared/context.ts'
import type { Media } from '../shared/index.ts'
import type { ItemRow, VersionRow } from '../shared/map.ts'
import { dayOf, fold, sortTitleOf } from '../shared/names.ts'
import { type Dir, defaultDir, pageRows, type Sort } from '../shared/paging.ts'
import { CHUNK, chunks, escapeLike } from '../shared/sql.ts'
import { announce, type Ctx, notInLibrary, TOPICS } from './context.ts'
import { toApiMovie } from './map.ts'
import { isAvailable, moviePath, regionalReleaseDate, statusOf } from './titles.ts'

const { mediaItems, versions, mediaFiles, movieMetadata, languageProfiles, mediaItemTags } = schema

const DAY = 24 * 60 * 60 * 1000
const MAX_VERSIONS = 10

export const DEFAULT_LIMIT = 60
export const MAX_LIMIT = 200

export type ListQuery = {
  status?: MovieStatus
  title?: string
  qualityProfileId?: string
  /** Titles carrying this tag (checkpoint 8c). */
  tag?: string
  /** The contract's query string (`'true'`/`'false'`) or a boolean. */
  monitored?: boolean | 'true' | 'false'
  /** Wanted › Cutoff unmet (checkpoint 8a): a version's file is under its profile's cutoff. */
  cutoffUnmet?: boolean
  /** The Not upgrading chip (library-in-bulk.md › A): the owner stopped upgrading it. */
  stopUpgrading?: boolean | 'true' | 'false'
  sort?: Sort
  dir?: Dir
  cursor?: string
  limit?: number
}

/**
 * Filters the client API adds to the admin's, and `also`, one more condition a caller inside the
 * package adds (Wanted's: only movies highsea looks after, HT-113).
 */
export type ExtraFilters = { genre?: string; playable?: boolean; also?: SQL }

/**
 * The title filter: anywhere in the title or the original title, ignoring case (SQLite's LIKE folds
 * ASCII: https://sqlite.org/lang_expr.html#like) and accents (through the folded sort title). A
 * substring can't seek a B-tree, so a filtered page walks the sort's index until it's full.
 */
export function titleMatch(query: string): SQL {
  const plain = `%${escapeLike(query.trim())}%`
  const folded = `%${escapeLike(fold(query))}%`
  return sql`(${mediaItems.title} LIKE ${plain} ESCAPE '\\' OR ${mediaItems.sortTitle} LIKE ${folded} ESCAPE '\\' OR ${mediaItems.tmdbId} IN (SELECT ${movieMetadata.tmdbId} FROM ${movieMetadata} WHERE ${movieMetadata.originalTitle} LIKE ${plain} ESCAPE '\\'))`
}

/** Titles with a genre, by name, from the cached TMDB data (`genres[].name`), ignoring case. */
const genreMatch = (genre: string) =>
  sql`${mediaItems.tmdbId} IN (SELECT m.tmdb_id FROM movie_metadata m, json_each(m.data, '$.genres') g WHERE json_extract(g.value, '$.name') = ${genre} COLLATE NOCASE)`

export function createLibrary(ctx: Ctx, media: Media) {
  const { db, clock, events, metadata } = ctx
  const log = ctx.logger.child('movies')
  const today = () => dayOf(clock.now())
  const canSearch = () => ctx.search?.canSearch() ?? false

  // ------------------------------------------------------------ reading rows

  const rowOf = (tmdbId: number) =>
    db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.type, 'movie'), eq(mediaItems.tmdbId, tmdbId)))
      .get()

  const requireRow = (tmdbId: number) => {
    const row = Number.isSafeInteger(tmdbId) ? rowOf(tmdbId) : undefined
    if (!row) throw notInLibrary()
    return row
  }

  const versionsOf = (itemIds: string[]) => {
    const byItem = new Map<string, VersionRow[]>()
    for (const ids of chunks(itemIds))
      for (const v of db
        .select()
        .from(versions)
        .where(inArray(versions.itemId, ids))
        .orderBy(asc(versions.position))
        .all())
        byItem.set(v.itemId, [...(byItem.get(v.itemId) ?? []), v])
    return byItem
  }

  const cached = (tmdbId: number): MovieMetadata | null => {
    try {
      return metadata.cachedMovie(tmdbId)
    } catch (e) {
      log.warn('couldn’t read cached metadata', { tmdbId, error: (e as Error).message })
      return null
    }
  }

  function toMovies(rows: ItemRow[]): Movie[] {
    const ids = rows.map((r) => r.id)
    const vs = versionsOf(ids)
    const tagged = media.tags.ofItems(ids)
    return rows.map((r) =>
      toApiMovie(r, vs.get(r.id) ?? [], cached(r.tmdbId), tagged.get(r.id) ?? []),
    )
  }

  const view = (row: ItemRow) => toMovies([row])[0] as Movie
  const get = (tmdbId: number): Movie => view(requireRow(tmdbId))

  /** The library's TMDB ids among `ids`: for marking Discover, collections and filmographies. */
  function inLibrary(ids: number[]): Set<number> {
    const found = new Set<number>()
    const wanted = [...new Set(ids.filter((id) => Number.isSafeInteger(id)))]
    for (const part of chunks(wanted))
      for (const r of db
        .select({ id: mediaItems.tmdbId })
        .from(mediaItems)
        .where(and(eq(mediaItems.type, 'movie'), inArray(mediaItems.tmdbId, part)))
        .all())
        found.add(r.id)
    return found
  }

  /** Every library film's TMDB id, for Discover's added states (HT-152). */
  function libraryIds(): number[] {
    return db
      .select({ id: mediaItems.tmdbId })
      .from(mediaItems)
      .where(eq(mediaItems.type, 'movie'))
      .all()
      .map((r) => r.id)
  }

  /**
   * Where each of `ids` stands (HT-146): the library's titles among them, `in-library` with a file;
   * `downloading` without one while a grab is on its way (the row's own Downloading, or a download
   * still downloading, importing or blocked at import, as Shows reads its queue); else `missing`.
   * An id that isn't there is `not-added`. One read: the movie rows, each with both facts.
   */
  function libraryStates(ids: readonly number[]): (id: number) => LibraryState {
    const found = new Map<number, LibraryState>()
    const wanted = [...new Set(ids.filter((id) => Number.isSafeInteger(id)))]
    for (const part of chunks(wanted))
      for (const r of db
        .select({
          id: mediaItems.tmdbId,
          status: mediaItems.status,
          // correlated subqueries (https://sqlite.org/lang_expr.html#subq), written out with
          // their own rows aliased so `media_items.id` is the outer movie: drizzle's `sql` drew
          // `${mediaItems.id}` as a bare "id" here, which bound to the inner table
          hasFile: sql<number>`EXISTS (SELECT 1 FROM versions v WHERE v.item_id = media_items.id AND v.file_id IS NOT NULL)`,
          onItsWay: sql<number>`EXISTS (SELECT 1 FROM downloads q WHERE q.item_id = media_items.id AND q.state IN ('downloading', 'importing', 'import-blocked'))`,
        })
        .from(mediaItems)
        .where(and(eq(mediaItems.type, 'movie'), inArray(mediaItems.tmdbId, part)))
        .all())
        found.set(
          r.id,
          r.hasFile
            ? 'in-library'
            : r.onItsWay || r.status === 'downloading'
              ? 'downloading'
              : 'missing',
        )
    return (id) => found.get(id) ?? 'not-added'
  }

  // ------------------------------------------------------------ status and the cache's columns

  /** Whether the movie has reached its minimum availability, from the cache or the row's date. */
  function released(
    row: Pick<ItemRow, 'releaseDate'>,
    meta: MovieMetadata | null,
    min: MinimumAvailability,
  ) {
    const facts = meta ?? {
      releaseDate: row.releaseDate,
      releases: { theatrical: row.releaseDate, digital: null, physical: null },
    }
    return isAvailable(facts, min, today())
  }

  /** The columns copied from the cache: what the library sorts and filters on. */
  const cacheColumns = (meta: MovieMetadata) => ({
    title: meta.title,
    sortTitle: sortTitleOf(meta.title),
    year: meta.year,
    rating: meta.rating,
    releaseDate: regionalReleaseDate(meta),
    digitalRelease: meta.releases.digital,
    physicalRelease: meta.releases.physical,
  })

  /**
   * Brings a library row up to date with the cache and the calendar: the sort columns and the
   * status. Returns whether anything worth telling the apps changed: a rating that moved is written,
   * and shows on the next read, but doesn't have every open page load its lists again. The
   * folder's path stays: it's where the files are.
   */
  function sync(row: ItemRow): boolean {
    const meta = cached(row.tmdbId)
    const columns = meta ? cacheColumns(meta) : {}
    const next = { ...row, ...columns }
    const status = keepStatus(row.status)
      ? row.status
      : statusOf(released(next, meta, row.minimumAvailability), row.monitored)
    const moved = (Object.keys(columns) as (keyof typeof columns)[]).filter(
      (k) => columns[k] !== row[k],
    )
    if (status === row.status && moved.length === 0) return false
    db.update(mediaItems)
      .set({ ...columns, status, updatedAt: clock.now() })
      .where(eq(mediaItems.id, row.id))
      .run()
    return status !== row.status || moved.some((k) => k !== 'rating')
  }

  /** `available` and `downloading` belong to files and the queue (checkpoint 6), not the calendar. */
  const keepStatus = (s: LibraryStatus) => s === 'available' || s === 'downloading'

  /**
   * After a file came or went outside an import (6b's library scan): Available while a version has
   * a file, else what the calendar says, or Downloading while a grab is under way. Returns whether
   * the status changed.
   */
  function settleFiles(itemId: string): boolean {
    const row = db.select().from(mediaItems).where(eq(mediaItems.id, itemId)).get()
    if (!row) return false
    const hasFile = db
      .select({ id: versions.id })
      .from(versions)
      .where(and(eq(versions.itemId, itemId), sql`${versions.fileId} IS NOT NULL`))
      .get()
    const status: LibraryStatus = hasFile
      ? 'available'
      : row.status === 'downloading'
        ? 'downloading'
        : statusOf(released(row, cached(row.tmdbId), row.minimumAvailability), row.monitored)
    refreshCutoff([itemId])
    if (status === row.status) return false
    db.update(mediaItems)
      .set({ status, updatedAt: clock.now() })
      .where(eq(mediaItems.id, itemId))
      .run()
    return true
  }

  /** After `metadata.updated`: the library movies among the ids get the new facts. */
  function onMetadataUpdated(ids: string[]) {
    const tmdbIds = ids.flatMap((id) => {
      const m = /^movie:(\d+)$/.exec(id)
      return m ? [Number(m[1])] : []
    })
    if (tmdbIds.length === 0) return
    const changed: number[] = []
    for (const part of chunks(tmdbIds))
      for (const row of db
        .select()
        .from(mediaItems)
        .where(and(eq(mediaItems.type, 'movie'), inArray(mediaItems.tmdbId, part)))
        .all())
        if (sync(row)) changed.push(row.tmdbId)
    announce(events, changed)
  }

  /**
   * The daily availability check: movies waiting for their release are looked at again, since the
   * calendar moves without anything else changing. Safe to repeat (ADR 0022): a second run finds
   * nothing to change.
   */
  function checkAvailability(): number {
    const changed: number[] = []
    let after = ''
    for (;;) {
      const rows = db
        .select()
        .from(mediaItems)
        .where(
          and(
            eq(mediaItems.type, 'movie'),
            eq(mediaItems.status, 'not-released'),
            sql`${mediaItems.id} > ${after}`,
          ),
        )
        .orderBy(asc(mediaItems.id))
        .limit(CHUNK)
        .all()
      for (const row of rows) if (sync(row)) changed.push(row.tmdbId)
      const last = rows[rows.length - 1]
      if (!last || rows.length < CHUNK) break
      after = last.id
    }
    announce(events, changed, { many: changed.length > 1 })
    return changed.length
  }

  // ------------------------------------------------------------ the list

  /**
   * The list's conditions. The status tabs' counts leave out `status` and, with `picks: false`,
   * the Unmonitored tab's `monitored` and the Not upgrading chip's `stopUpgrading` (HT-172), so
   * every tab keeps its count while one of them is open.
   */
  function conditions(
    query: ListQuery & ExtraFilters,
    { withStatus, picks = true }: { withStatus: boolean; picks?: boolean },
  ): SQL | undefined {
    const where: (SQL | undefined)[] = [eq(mediaItems.type, 'movie')]
    if (withStatus && query.status) where.push(eq(mediaItems.status, query.status))
    if (picks && query.stopUpgrading !== undefined)
      where.push(
        query.stopUpgrading === true || query.stopUpgrading === 'true'
          ? sql`stop_upgrading = 1`
          : sql`coalesce(stop_upgrading, 0) = 0`,
      )
    if (query.qualityProfileId) where.push(eq(mediaItems.qualityProfileId, query.qualityProfileId))
    if (query.tag)
      where.push(
        sql`${mediaItems.id} IN (SELECT ${mediaItemTags.itemId} FROM ${mediaItemTags} WHERE ${mediaItemTags.tagId} = ${query.tag})`,
      )
    if (picks && query.monitored !== undefined)
      where.push(eq(mediaItems.monitored, query.monitored === true || query.monitored === 'true'))
    if (query.cutoffUnmet !== undefined) where.push(eq(mediaItems.cutoffUnmet, query.cutoffUnmet))
    if (query.title?.trim()) where.push(titleMatch(query.title))
    if (query.genre?.trim()) where.push(genreMatch(query.genre.trim()))
    if (query.also) where.push(query.also)
    // a version with a file: any file plays, transcoded where it must be (checkpoint 4.1)
    if (query.playable !== undefined)
      where.push(
        query.playable
          ? sql`EXISTS (SELECT 1 FROM versions v WHERE v.item_id = ${mediaItems.id} AND v.file_id IS NOT NULL)`
          : sql`NOT EXISTS (SELECT 1 FROM versions v WHERE v.item_id = ${mediaItems.id} AND v.file_id IS NOT NULL)`,
      )
    return and(...where)
  }

  const limitOf = (n: number | undefined) =>
    Math.min(Math.max(Math.trunc(n ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1), MAX_LIMIT)

  /** A page of library rows, for the admin's list and the client API's. */
  function pageOf(query: ListQuery & ExtraFilters) {
    const sort = query.sort ?? 'title'
    return pageRows(db, conditions(query, { withStatus: true }), {
      sort,
      dir: query.dir ?? defaultDir(sort),
      cursor: query.cursor,
      limit: limitOf(query.limit),
    })
  }

  /**
   * The status tabs' counts, applying every filter but the status, the Unmonitored tab's and the
   * Not upgrading chip's; with the films not monitored and those not upgrading (HT-172).
   */
  function countsOf(query: ListQuery & ExtraFilters) {
    const counts = {
      all: 0,
      available: 0,
      wanted: 0,
      downloading: 0,
      'not-released': 0,
      unmonitored: 0,
      notMonitored: 0,
      notUpgrading: 0,
    }
    const base = conditions(query, { withStatus: false, picks: false })
    for (const r of db
      .select({ status: mediaItems.status, n: sql<number>`count(*)` })
      .from(mediaItems)
      .where(base)
      .groupBy(mediaItems.status)
      .all()) {
      counts[r.status] = r.n
      counts.all += r.n
    }
    // each over its own index: media_items_monitored, and the partial media_items_stop_upgrading,
    // whose WHERE the query repeats word for word (https://sqlite.org/partialindex.html)
    const count = (also: SQL) =>
      db.select({ n: sql<number>`count(*)` }).from(mediaItems).where(and(base, also)).get()?.n ?? 0
    counts.notMonitored = count(eq(mediaItems.monitored, false))
    counts.notUpgrading = count(sql`stop_upgrading = 1`)
    return counts
  }

  /** Films matching every filter. */
  function totalOf(query: ListQuery & ExtraFilters): number {
    return (
      db
        .select({ n: sql<number>`count(*)` })
        .from(mediaItems)
        .where(conditions(query, { withStatus: true }))
        .get()?.n ?? 0
    )
  }

  function list(query: ListQuery & Pick<ExtraFilters, 'also'> = {}): MoviePage {
    const { rows, next } = pageOf(query)
    const counts = countsOf(query)
    const picked = query.monitored !== undefined || query.stopUpgrading !== undefined
    return {
      items: toMovies(rows),
      next,
      total: picked ? totalOf(query) : query.status ? counts[query.status] : counts.all,
      counts,
    }
  }

  /** Monitored movies released in the next `days` days (in the server's region), soonest first. */
  function upcoming(days = 14): Movie[] {
    const from = today()
    const to = dayOf(clock.now() + Math.max(1, days) * DAY)
    const rows = db
      .select()
      .from(mediaItems)
      .where(
        and(
          eq(mediaItems.type, 'movie'),
          gte(mediaItems.releaseDate, from),
          lte(mediaItems.releaseDate, to),
          eq(mediaItems.monitored, true),
        ),
      )
      .orderBy(asc(mediaItems.releaseDate), asc(mediaItems.id))
      .limit(MAX_LIMIT)
      .all()
    return toMovies(rows)
  }

  /** The movies added last, newest first. */
  function recent(limit = 8): Movie[] {
    const rows = db
      .select()
      .from(mediaItems)
      .where(eq(mediaItems.type, 'movie'))
      .orderBy(desc(mediaItems.addedAt), desc(mediaItems.id))
      .limit(Math.min(Math.max(1, limit), 50))
      .all()
    return toMovies(rows)
  }

  /**
   * Tonight's film of those that can be watched, for the dashboard: one row read, not the list
   * (0.54 s and 234 KB for 200 films on the owner's NAS). media_items_status has the count and order.
   */
  function pick(day: number, turn = 0): Movie | null {
    const available = and(eq(mediaItems.type, 'movie'), eq(mediaItems.status, 'available'))
    const count =
      db.select({ n: sql<number>`count(*)` }).from(mediaItems).where(available).get()?.n ?? 0
    if (!count) return null
    // the id first, from the index alone: the films passed over aren't read
    const at = db
      .select({ id: mediaItems.id })
      .from(mediaItems)
      .where(available)
      .orderBy(asc(mediaItems.sortTitle), asc(mediaItems.id))
      .limit(1)
      .offset(pickIndex(count, day, turn))
      .get()
    const row = at && db.select().from(mediaItems).where(eq(mediaItems.id, at.id)).get()
    return row ? view(row) : null
  }

  // ------------------------------------------------------------ changing it

  /**
   * A language profile must exist (checkpoint 7): `media_items.language_profile_id` has no foreign
   * key (the schema's subtitles.ts says why), so the library checks it.
   */
  function checkLanguageProfile(id: string | null) {
    if (id === null) return
    const row = db
      .select({ id: languageProfiles.id })
      .from(languageProfiles)
      .where(eq(languageProfiles.id, id))
      .get()
    if (!row)
      throw new AppError('not-found', 'That language profile doesn’t exist.', {
        reason: 'unknown-language-profile',
      })
  }

  function requireFolder(path: string) {
    const folder = media.rootFolders.find(path, 'movies')
    if (!folder) throw invalid('Pick one of the movies’ root folders.', 'unknown-root-folder')
    return folder.path
  }

  const checkLabels = (labels: string[]) => {
    const seen = new Set<string>()
    for (const l of labels) {
      const key = l.trim().toLowerCase()
      if (seen.has(key)) throw invalid('Each version needs its own label.', 'duplicate-label')
      seen.add(key)
    }
  }

  /**
   * Adds a movie by TMDB id, fetching its metadata if the server doesn't have it (the one fetch a
   * request makes). Adding a movie that's already here returns it unchanged. Search now is refused
   * while no indexer is enabled (decision 2), before anything is written; with one, the search is
   * queued once the movie is added.
   */
  async function add(input: AddMovieInput): Promise<{ movie: Movie; created: boolean }> {
    const existing = rowOf(input.tmdbId)
    if (existing) return { movie: view(existing), created: false }
    if (input.searchNow && !canSearch()) throw noIndexers()
    const rootFolder = requireFolder(input.rootFolder)
    if (input.versions.length === 0 || input.versions.length > MAX_VERSIONS)
      throw invalid('A movie has one to ten versions.', 'versions')
    for (const v of input.versions) media.profiles.get(v.qualityProfileId)
    // left out, the folder's default (checkpoint 8c); null is a choice of none
    const languageProfileId =
      input.languageProfileId === undefined
        ? (media.rootFolders.find(rootFolder)?.languageProfileId ?? null)
        : input.languageProfileId
    checkLanguageProfile(languageProfileId)
    const tagIds = media.tags.check(input.tags)
    checkLabels(input.versions.map((v) => v.label))

    const meta = await metadata.movie(input.tmdbId)
    const now = clock.now()
    const itemId = newId('itm')
    const first = input.versions[0] as VersionInput
    const columns = cacheColumns(meta)
    const created = db.transaction((tx) => {
      const inserted = tx
        .insert(mediaItems)
        .values({
          id: itemId,
          type: 'movie',
          tmdbId: input.tmdbId,
          parentId: null,
          ...columns,
          status: statusOf(released(columns, meta, input.minimumAvailability), input.monitored),
          monitored: input.monitored,
          minimumAvailability: input.minimumAvailability,
          qualityProfileId: first.qualityProfileId,
          languageProfileId,
          rootFolder,
          path: moviePath(rootFolder, meta.title, meta.year),
          addedAt: now,
          updatedAt: now,
        })
        // two adds of one movie at once: the second finds the first's row
        .onConflictDoNothing({ target: [mediaItems.type, mediaItems.tmdbId] })
        .returning({ id: mediaItems.id })
        .all()
      if (inserted.length === 0) return false
      tx.insert(versions)
        .values(
          input.versions.map((v, position) => ({
            id: newId('ver'),
            itemId,
            label: v.label.trim(),
            qualityProfileId: v.qualityProfileId,
            fileId: null,
            position,
            createdAt: now,
          })),
        )
        .run()
      for (const tagId of tagIds) tx.insert(mediaItemTags).values({ itemId, tagId }).run()
      return true
    })
    const row = requireRow(input.tmdbId)
    if (created) {
      log.info('movie added', { tmdbId: input.tmdbId, title: meta.title })
      announce(events, [input.tmdbId])
      // looked at before and added now: only the library is kept current daily, so it catches up
      if (now - meta.fetchedAt > DAY) metadata.refresh(input.tmdbId)
      if (input.searchNow) ctx.search?.queue([input.tmdbId])
    }
    return { movie: view(row), created }
  }

  /**
   * The file a version has, as the decision engine compares releases with it (checkpoint 8a): the
   * quality it was imported as, and the revision and format score its release name gives under the
   * profile. Null without a file.
   */
  function existingOf(
    version: Pick<VersionRow, 'fileId'>,
    profile: QualityProfile,
    meta: MovieMetadata | null,
  ): ExistingFile | null {
    if (!version.fileId) return null
    const file = db
      .select({
        path: mediaFiles.path,
        size: mediaFiles.size,
        quality: mediaFiles.quality,
        sceneName: mediaFiles.sceneName,
      })
      .from(mediaFiles)
      .where(eq(mediaFiles.id, version.fileId))
      .get()
    if (!file) return null
    const release = parse(file.sceneName ?? basename(file.path))
    return existingFile({
      quality:
        file.quality && isQualityName(file.quality) ? file.quality : qualityOf(release.quality),
      release,
      size: file.size,
      profile,
      formats: media.customFormats(),
      originalLanguage: meta?.originalLanguage ?? null,
    })
  }

  /**
   * The file a search judges against, with the owner's Stop upgrading (HT-172): the decision then
   * rejects every release while there's a file, as for a profile without upgrades, and a version
   * with no file is looked for as before. RSS, the sweep and Search all read this; the import
   * doesn't, so a release the owner grabs by hand still imports.
   */
  const stopped = (existing: ExistingFile | null, row: ItemRow): ExistingFile | null =>
    existing && row.stopUpgrading ? { ...existing, stopUpgrading: true } : existing

  /**
   * What a release search for a movie is judged by: its ids, title and year, TMDB's facts, and a
   * version's profile and file (checkpoint 8a), so a release that isn't an upgrade is rejected.
   * Without a version it's the first: the Search tab has no version picker.
   */
  function searchInput(tmdbId: number, versionId?: string | null) {
    const row = requireRow(tmdbId)
    const meta = cached(tmdbId)
    const all = versionsOf([row.id]).get(row.id) ?? []
    const version = (versionId ? all.find((v) => v.id === versionId) : undefined) ?? all[0]
    const profile = media.profiles.get(version?.qualityProfileId ?? row.qualityProfileId)
    return {
      tmdbId,
      imdbId: meta?.imdbId ?? null,
      title: row.title,
      year: row.year,
      movie: {
        title: row.title,
        year: row.year,
        runtimeMinutes: meta?.runtimeMinutes ?? null,
        originalLanguage: meta?.originalLanguage ?? null,
      },
      profile,
      formats: media.customFormats(),
      sizes: media.qualitySizes(),
      existing: version ? stopped(existingOf(version, profile, meta), row) : null,
      versionId: version?.id ?? null,
      // an indexer with tags serves only movies sharing one (checkpoint 8c)
      tags: media.tags.ofItems([row.id]).get(row.id) ?? [],
    }
  }

  // ------------------------------------------------------------ cutoff (checkpoint 8a)

  /** Whether each of a movie's versions with a file is under its cutoff, where upgrades are allowed. */
  function unmetVersions(row: ItemRow): string[] {
    // stopped by the owner (HT-172): its file stays, so it isn't under a cutoff it looks for
    if (row.stopUpgrading) return []
    const meta = cached(row.tmdbId)
    const out: string[] = []
    for (const v of versionsOf([row.id]).get(row.id) ?? []) {
      if (!v.fileId) continue
      let profile: ReturnType<Media['profiles']['get']>
      try {
        profile = media.profiles.get(v.qualityProfileId)
      } catch {
        continue
      }
      if (!profile.upgradeAllowed) continue
      const existing = existingOf(v, profile, meta)
      if (existing && !isCutoffMet(profile, existing)) out.push(v.id)
    }
    return out
  }

  /**
   * Recomputes `cutoff_unmet` for items, after an import, a scan, or a change of version or profile.
   * A movie whose state changes starts its sweep afresh. Returns the TMDB ids that changed.
   */
  function refreshCutoff(itemIds: string[], { quiet = false }: { quiet?: boolean } = {}): number[] {
    const changed: number[] = []
    for (const part of chunks([...new Set(itemIds)]))
      for (const row of db.select().from(mediaItems).where(inArray(mediaItems.id, part)).all()) {
        const unmet = unmetVersions(row).length > 0
        if (unmet === row.cutoffUnmet) continue
        db.update(mediaItems)
          .set({ cutoffUnmet: unmet, nextSearchAt: null, searches: 0, updatedAt: clock.now() })
          .where(eq(mediaItems.id, row.id))
          .run()
        changed.push(row.tmdbId)
      }
    if (changed.length) {
      if (!quiet) announce(events, changed, { many: changed.length > 1 })
      events.emit({ topic: TOPICS.wanted })
    }
    return changed
  }

  function update(tmdbId: number, patch: MovieUpdate): Movie {
    const row = requireRow(tmdbId)
    const set: Partial<ItemRow> = {}
    if (patch.rootFolder !== undefined) {
      const rootFolder = requireFolder(patch.rootFolder)
      // nothing moves on disk until there are files (checkpoint 6): the path follows the folder
      if (rootFolder !== row.rootFolder) {
        set.rootFolder = rootFolder
        set.path = join(rootFolder, basename(row.path))
      }
    }
    if (patch.monitored !== undefined) set.monitored = patch.monitored
    if (patch.minimumAvailability !== undefined) set.minimumAvailability = patch.minimumAvailability
    if (patch.languageProfileId !== undefined) {
      checkLanguageProfile(patch.languageProfileId)
      set.languageProfileId = patch.languageProfileId
    }
    if (patch.tags !== undefined) media.tags.apply([row.id], patch.tags, 'replace')
    if (patch.stopUpgrading !== undefined) set.stopUpgrading = patch.stopUpgrading
    const next = { ...row, ...set }
    if (!keepStatus(row.status))
      set.status = statusOf(
        released(next, cached(tmdbId), next.minimumAvailability),
        next.monitored,
      )
    db.update(mediaItems)
      .set({ ...set, updatedAt: clock.now() })
      .where(eq(mediaItems.id, row.id))
      .run()
    // Stop upgrading takes it off Cutoff unmet, and Resume puts it back (HT-172)
    if (patch.stopUpgrading !== undefined && patch.stopUpgrading !== (row.stopUpgrading ?? false))
      refreshCutoff([row.id])
    announce(events, [tmdbId])
    return get(tmdbId)
  }

  /**
   * Removes the library rows: the item, its versions, tags and watch positions (by cascade). Its
   * metadata stays cached, so the page keeps working without the library layer. `deleteFiles`
   * would remove its files from disk, but no movie has files until checkpoint 6 (`versions.file_id`
   * is always null), so there is nothing to delete either way; checkpoint 6 fills this in.
   */
  function remove(tmdbId: number, { deleteFiles = false }: { deleteFiles?: boolean } = {}) {
    const row = requireRow(tmdbId)
    db.delete(mediaItems).where(eq(mediaItems.id, row.id)).run()
    log.info('movie removed', { tmdbId, deleteFiles })
    announce(events, [tmdbId])
  }

  /** Queues the metadata refresh; `metadata.updated` follows, and the library row with it. */
  function refresh(tmdbId: number) {
    requireRow(tmdbId)
    metadata.refresh(tmdbId)
  }

  // ------------------------------------------------------------ bulk

  /** The library rows for TMDB ids, and the ids that aren't in the library. */
  function resolve(ids: number[]) {
    const unique = [...new Set(ids)]
    const rows: { id: string; tmdbId: number; path: string | null }[] = []
    for (const part of chunks(unique))
      rows.push(
        ...db
          .select({ id: mediaItems.id, tmdbId: mediaItems.tmdbId, path: mediaItems.path })
          .from(mediaItems)
          .where(and(eq(mediaItems.type, 'movie'), inArray(mediaItems.tmdbId, part)))
          .all(),
      )
    const found = new Set(rows.map((r) => r.tmdbId))
    return { rows, missing: unique.filter((id) => !found.has(id)) }
  }

  /** Moves each item's first version to the profile; the item's filter column follows. */
  function setFirstProfile(itemIds: string[], profileId: string, now: number) {
    for (const part of chunks(itemIds)) {
      db.update(versions)
        .set({ qualityProfileId: profileId })
        .where(
          sql`${versions.id} IN (SELECT v.id FROM versions v WHERE v.item_id IN (${sql.join(
            part.map((id) => sql`${id}`),
            sql`, `,
          )}) AND v.position = (SELECT min(w.position) FROM versions w WHERE w.item_id = v.item_id))`,
        )
        .run()
      db.update(mediaItems)
        .set({ qualityProfileId: profileId, updatedAt: now })
        .where(inArray(mediaItems.id, part))
        .run()
    }
  }

  function bulk(input: BulkInput): BulkResult {
    if (input.action === 'search') {
      if (!canSearch()) throw noIndexers()
      const { rows, missing } = resolve(input.ids)
      // a movie in a root folder highsea only reads isn't searched for (ADR 0063, HT-113), as a
      // show there isn't (HT-109): a Search on it alone is refused, and a selection skips it
      const searched = rows.filter((r) => !r.path || !media.rootFolders.readOnlyAt(r.path))
      if (rows.length && !searched.length)
        throw new AppError(
          'conflict',
          rows.length === 1
            ? 'highsea only reads this movie’s root folder, so it doesn’t search for it.'
            : 'highsea only reads these movies’ root folders, so it doesn’t search for them.',
          { reason: 'read-only' },
        )
      const tmdbIds = searched.map((r) => r.tmdbId)
      ctx.search?.queue(tmdbIds)
      return { ids: tmdbIds, missing }
    }
    if (input.action === 'setQualityProfile') media.profiles.get(input.qualityProfileId)
    if (input.action === 'setLanguageProfile') checkLanguageProfile(input.languageProfileId)
    if (input.action === 'setTags') media.tags.check(input.tagIds)
    const { rows, missing } = resolve(input.ids)
    const itemIds = rows.map((r) => r.id)
    const tmdbIds = rows.map((r) => r.tmdbId)
    const now = clock.now()
    db.transaction((tx) => {
      switch (input.action) {
        case 'monitor':
        case 'unmonitor': {
          const monitored = input.action === 'monitor'
          // the status follows monitoring, except before release and once there are files
          for (const part of chunks(itemIds))
            tx.update(mediaItems)
              .set({
                monitored,
                status: sql`CASE WHEN ${mediaItems.status} IN ('not-released', 'available', 'downloading') THEN ${mediaItems.status} ELSE ${monitored ? 'wanted' : 'unmonitored'} END`,
                updatedAt: now,
              })
              .where(inArray(mediaItems.id, part))
              .run()
          break
        }
        case 'setQualityProfile':
          setFirstProfile(itemIds, input.qualityProfileId, now)
          refreshCutoff(itemIds)
          break
        case 'stopUpgrading':
        case 'resumeUpgrading':
          for (const part of chunks(itemIds))
            tx.update(mediaItems)
              .set({ stopUpgrading: input.action === 'stopUpgrading', updatedAt: now })
              .where(inArray(mediaItems.id, part))
              .run()
          break
        case 'setLanguageProfile':
          for (const part of chunks(itemIds))
            tx.update(mediaItems)
              .set({ languageProfileId: input.languageProfileId, updatedAt: now })
              .where(inArray(mediaItems.id, part))
              .run()
          break
        case 'delete':
          // no files until checkpoint 6, so `deleteFiles` has nothing to remove (see `remove`)
          for (const part of chunks(itemIds))
            tx.delete(mediaItems).where(inArray(mediaItems.id, part)).run()
          break
        case 'setTags':
        case 'refresh':
          break
      }
    })
    // tags write in their own transaction (`apply`), after the ids were checked above
    if (input.action === 'setTags') media.tags.apply(itemIds, input.tagIds, input.mode)
    // off Cutoff unmet, or back on it (HT-172); its own announce is folded into the one below
    if (input.action === 'stopUpgrading' || input.action === 'resumeUpgrading')
      refreshCutoff(itemIds, { quiet: true })
    if (input.action === 'refresh') for (const id of tmdbIds) metadata.refresh(id)
    else announce(events, tmdbIds, { many: tmdbIds.length > 1 })
    return { ids: tmdbIds, missing }
  }

  // ------------------------------------------------------------ versions

  const versionNotFound = () => new AppError('not-found', 'That version doesn’t exist.')

  function versionRows(itemId: string) {
    return db
      .select()
      .from(versions)
      .where(eq(versions.itemId, itemId))
      .orderBy(asc(versions.position))
      .all()
  }

  /** Keeps the item's filter column on its first version's profile. */
  function syncFirst(row: ItemRow) {
    const first = versionRows(row.id)[0]
    if (first && first.qualityProfileId !== row.qualityProfileId)
      db.update(mediaItems)
        .set({ qualityProfileId: first.qualityProfileId, updatedAt: clock.now() })
        .where(eq(mediaItems.id, row.id))
        .run()
  }

  const movieVersions = {
    add(tmdbId: number, input: VersionInput): Movie {
      const row = requireRow(tmdbId)
      media.profiles.get(input.qualityProfileId)
      const existing = versionRows(row.id)
      if (existing.length >= MAX_VERSIONS)
        throw invalid('A movie has at most ten versions.', 'versions')
      checkLabels([...existing.map((v) => v.label), input.label])
      db.insert(versions)
        .values({
          id: newId('ver'),
          itemId: row.id,
          label: input.label.trim(),
          qualityProfileId: input.qualityProfileId,
          fileId: null,
          position: Math.max(-1, ...existing.map((v) => v.position)) + 1,
          createdAt: clock.now(),
        })
        .run()
      announce(events, [tmdbId])
      return get(tmdbId)
    },

    update(tmdbId: number, versionId: string, patch: VersionUpdate): Movie {
      const row = requireRow(tmdbId)
      const all = versionRows(row.id)
      const version = all.find((v) => v.id === versionId)
      if (!version) throw versionNotFound()
      if (patch.qualityProfileId !== undefined) media.profiles.get(patch.qualityProfileId)
      if (patch.label !== undefined)
        checkLabels([...all.filter((v) => v.id !== versionId).map((v) => v.label), patch.label])
      db.update(versions)
        .set({
          ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
          ...(patch.qualityProfileId !== undefined
            ? { qualityProfileId: patch.qualityProfileId }
            : {}),
        })
        .where(eq(versions.id, versionId))
        .run()
      syncFirst(row)
      refreshCutoff([row.id])
      announce(events, [tmdbId])
      return get(tmdbId)
    },

    /** A movie keeps at least one version. Removing the first makes the next one first. */
    remove(tmdbId: number, versionId: string): Movie {
      const row = requireRow(tmdbId)
      const all = versionRows(row.id)
      if (!all.some((v) => v.id === versionId)) throw versionNotFound()
      if (all.length === 1)
        throw new AppError('conflict', 'A movie keeps at least one version.', {
          reason: 'last-version',
        })
      db.delete(versions).where(eq(versions.id, versionId)).run()
      syncFirst(row)
      refreshCutoff([row.id])
      announce(events, [tmdbId])
      return get(tmdbId)
    },
  }

  return {
    add,
    list,
    get,
    update,
    delete: remove,
    bulk,
    refresh,
    upcoming,
    recent,
    pick,
    versions: movieVersions,
    inLibrary,
    libraryStates,
    libraryIds,
    // for the client API, parse and the jobs
    searchInput,
    internal: {
      rowOf,
      pageOf,
      /** Titles matching every filter. */
      countOf: (query: ListQuery & ExtraFilters) => countsOf(query).all,
      toMovies,
      cached,
      versionsOf,
      onMetadataUpdated,
      checkAvailability,
      settleFiles,
      cacheColumns,
      existingOf,
      requireRow,
      unmetVersions,
      refreshCutoff,
    },
  }
}

export type Library = ReturnType<typeof createLibrary>
