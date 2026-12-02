// SPDX-License-Identifier: AGPL-3.0-only
// A movie's side of playback (checkpoint 4.1a): the file a version plays from, and each person's
// watch state by TMDB id (ADR 0054), per profile (ADR 0068): positions, played and unplayed, the
// player's picks, and Next up. Every change is heard as `watch.updated` by the account it belongs
// to, on each of its devices, so Resume and Continue watching move at once. Deciding how to play and serving the
// file are the runtime's and `@highsea-tv/stream`'s.
import type { ClientItem } from '@highsea-tv/api-contract'
import { AppError } from '@highsea-tv/core'
import { schema } from '@highsea-tv/db'
import { eq, sql } from 'drizzle-orm'
import { probeOf } from '../shared/file-facts.ts'
import type { ItemRow } from '../shared/map.ts'
import type { MediaInfo } from '../shared/probe.ts'
import { createWatch, type PlaybackPrefs, playedOf, type Watcher } from '../shared/watch.ts'
import type { Client } from './client.ts'
import { type Ctx, notInLibrary } from './context.ts'
import type { Library } from './library.ts'

const { mediaFiles, mediaItems } = schema

/** `watch.updated` (`@highsea-tv/api-contract`'s `PLAYBACK_TOPICS`). */
export const WATCH_TOPIC = 'watch.updated'

/** A version's file, as playback reads it. */
export type PlaySource = {
  item: ItemRow
  versionId: string
  /** The version's name, as the title's page shows it: "4K", "1080p". */
  label: string
  file: { id: string; path: string; size: number; info: MediaInfo | null }
  /** Seconds, from the probe; null when it didn't say. */
  duration: number | null
  /** The label of the person's pick when it has no file yet, so this version plays instead. */
  instead?: string
}

/** A version's file as playback reads it. */
export function sourceOf(
  item: ItemRow,
  version: { id: string; label: string },
  file: { id: string; path: string; size: number; mediaInfo: unknown },
): PlaySource {
  const info = probeOf(file.mediaInfo)
  return {
    item,
    versionId: version.id,
    label: version.label,
    file: { id: file.id, path: file.path, size: file.size, info },
    duration: info?.duration && info.duration > 0 ? info.duration : null,
  }
}

const noFile = () =>
  new AppError('conflict', 'That version has no file to play yet.', { reason: 'no-file' })

type VersionRow = { id: string; label: string; fileId: string | null }

/**
 * The version a play starts from: the one asked for, as it is (404 when it isn't the title's);
 * else the person's pick for the title, while it has a file; else the first version with one. A
 * pick that waits for its file stays the person's, and `instead` names it, so the reasons can say
 * which plays (the coordinator's review of streaming quality 1a, 2026-12-02).
 */
export function pickVersion<V extends VersionRow>(
  versions: V[],
  asked: string | null | undefined,
  saved: string | null | undefined,
): { version: V; instead?: string } {
  if (asked) {
    const version = versions.find((v) => v.id === asked)
    if (!version) throw new AppError('not-found', 'That version isn’t here.')
    return { version }
  }
  const pick = saved ? versions.find((v) => v.id === saved) : undefined
  if (pick?.fileId) return { version: pick }
  const version = versions.find((v) => v.fileId) ?? pick ?? versions[0]
  if (!version) throw new AppError('not-found', 'That version isn’t here.')
  return pick && version !== pick ? { version, instead: pick.label } : { version }
}

export function createPlayback(
  ctx: Ctx,
  { library, client }: { library: Library; client: Client },
) {
  const { db, events } = ctx
  const watch = createWatch(ctx)

  const rowOf = (tmdbId: number): ItemRow => {
    const row = library.internal.rowOf(tmdbId)
    if (!row) throw notInLibrary()
    return row
  }

  const announce = (who: Watcher, tmdbId: number) =>
    events.emit({ topic: WATCH_TOPIC, ids: [`movie:${tmdbId}`], to: [who.userId] })

  /**
   * The file a version plays from: the version asked for, else the person's pick for the title,
   * else the first version with a file. 404 for a version that isn't the title's; 409 when it has
   * no file.
   */
  function source(tmdbId: number, who: Watcher, versionId?: string | null): PlaySource {
    const item = rowOf(tmdbId)
    const versions = library.internal.versionsOf([item.id]).get(item.id) ?? []
    const { version, instead } = pickVersion(
      versions,
      versionId,
      watch.prefs(who, item.id).versionId,
    )
    if (!version.fileId) throw noFile()
    const file = db.select().from(mediaFiles).where(eq(mediaFiles.id, version.fileId)).get()
    if (!file) throw noFile()
    return { ...sourceOf(item, version, file), ...(instead ? { instead } : {}) }
  }

  /**
   * Every version with a file, in the title's order: what a play away from home chooses between
   * when it names no version (streaming-quality.md, answer 5).
   */
  function sources(tmdbId: number): PlaySource[] {
    const item = rowOf(tmdbId)
    const versions = library.internal.versionsOf([item.id]).get(item.id) ?? []
    return versions.flatMap((version) => {
      const file =
        version.fileId &&
        db.select().from(mediaFiles).where(eq(mediaFiles.id, version.fileId)).get()
      return file ? [sourceOf(item, version, file)] : []
    })
  }

  /** Where the person is; past 90% the title is watched. Duration falls back to the probe's. */
  function position(
    who: Watcher,
    tmdbId: number,
    seconds: number,
    duration?: number | null,
  ): { watched: boolean } {
    const item = rowOf(tmdbId)
    const length = duration ?? lengthOf(item.id)
    const { played } = watch.position(who, item.id, seconds, length)
    announce(who, tmdbId)
    return { watched: played }
  }

  /** The first file's length, for a position reported without one. */
  function lengthOf(itemId: string): number | null {
    const versions = library.internal.versionsOf([itemId]).get(itemId) ?? []
    for (const v of versions) {
      if (!v.fileId) continue
      const f = db
        .select({ info: mediaFiles.mediaInfo })
        .from(mediaFiles)
        .where(eq(mediaFiles.id, v.fileId))
        .get()
      const d = probeOf(f?.info)?.duration
      if (d && d > 0) return d
    }
    return null
  }

  function played(who: Watcher, tmdbId: number) {
    watch.played(who, rowOf(tmdbId).id)
    announce(who, tmdbId)
  }

  function unplayed(who: Watcher, tmdbId: number) {
    watch.unplayed(who, rowOf(tmdbId).id)
    announce(who, tmdbId)
  }

  /** Off the person's Continue watching; what they've watched stays (ADR 0054's 2026-11-01 section). */
  function dismiss(who: Watcher, tmdbId: number) {
    watch.dismiss(who, rowOf(tmdbId).id)
    announce(who, tmdbId)
  }

  const hasPrefs = (who: Watcher, tmdbId: number) => watch.hasPrefs(who, rowOf(tmdbId).id)

  const prefs = (who: Watcher, tmdbId: number): PlaybackPrefs => watch.prefs(who, rowOf(tmdbId).id)

  /** Saves the picks sent. A version that isn't the title's is refused. */
  function setPrefs(who: Watcher, tmdbId: number, patch: Partial<PlaybackPrefs>): PlaybackPrefs {
    const item = rowOf(tmdbId)
    if (patch.versionId) {
      const versions = library.internal.versionsOf([item.id]).get(item.id) ?? []
      if (!versions.some((v) => v.id === patch.versionId))
        throw new AppError('invalid', 'That version isn’t this title’s.', { reason: 'version' })
    }
    const saved = watch.setPrefs(who, item.id, patch)
    announce(who, tmdbId)
    return saved
  }

  /**
   * Next up (answer 9 in Phase 4): the films after this one in its collection by release date,
   * with a file, the first the person hasn't watched; when they've watched them all, the next one.
   * Null when the title isn't in a collection or is its last film here.
   */
  function next(who: Watcher, tmdbId: number): ClientItem | null {
    const item = rowOf(tmdbId)
    const ids = db
      .all<{ id: string }>(sql`
      SELECT mi.id AS id FROM media_items mi
        JOIN movie_metadata mm ON mm.tmdb_id = mi.tmdb_id
      WHERE mi.type = 'movie' AND mi.parent_id IS NULL
        AND mm.collection_id = (SELECT collection_id FROM movie_metadata WHERE tmdb_id = ${tmdbId})
        AND EXISTS (SELECT 1 FROM versions v WHERE v.item_id = mi.id AND v.file_id IS NOT NULL)
      ORDER BY coalesce(mi.release_date, mi.year || '-12-31'), mi.id`)
      .map((r) => r.id)
    const at = ids.indexOf(item.id)
    if (at < 0) return null
    const after = ids.slice(at + 1)
    if (!after.length) return null
    const seen = playedOf(db, who.profileId, after)
    const pick = after.find((id) => !seen.has(id)) ?? (after[0] as string)
    const row = db.select().from(mediaItems).where(eq(mediaItems.id, pick)).get()
    return row ? (client.items([row], who.profileId)[0] ?? null) : null
  }

  return {
    source,
    sources,
    position,
    played,
    unplayed,
    dismiss,
    prefs,
    hasPrefs,
    setPrefs,
    next,
  }
}

export type Playback = ReturnType<typeof createPlayback>
