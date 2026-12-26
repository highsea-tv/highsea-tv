// SPDX-License-Identifier: AGPL-3.0-only
// Downloads (checkpoint 6): each grab of a release for a movie's version or a show's episodes
// (Phase 5 C1), and the blocklist search and grab skip; a show's entries are on the show. A
// download points at its torrent while there is one; the torrent goes when it has seeded, the
// download stays as the record of what was grabbed.
import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { indexers } from './indexers.ts'
import { mediaItems, versions } from './media.ts'
import { torrents } from './torrents.ts'

export const DOWNLOAD_STATES = [
  'downloading',
  'importing',
  'import-blocked',
  'completed',
  'failed',
] as const

export const downloads = sqliteTable(
  'downloads',
  {
    id: text('id').primaryKey(),
    torrentId: text('torrent_id').references(() => torrents.id, { onDelete: 'set null' }),
    itemId: text('item_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    versionId: text('version_id').references(() => versions.id, { onDelete: 'set null' }),
    /**
     * A show's grab (Phase 5 C1): `item_id` is the show, and this the episode item ids the release
     * brings (one, several for a multi-episode release, a season's for a pack). Null for a film.
     */
    episodeIds: text('episode_ids', { mode: 'json' }).$type<string[]>(),
    indexerId: text('indexer_id').references(() => indexers.id, { onDelete: 'set null' }),
    /** The indexer's name when grabbed, for history after the indexer goes. */
    indexerName: text('indexer_name'),
    guid: text('guid'),
    infoHash: text('info_hash').notNull(),
    releaseTitle: text('release_title').notNull(),
    quality: text('quality'),
    size: integer('size').notNull(),
    /** The release as grabbed: formats, score, languages, and whether it was grabbed anyway. */
    release: text('release', { mode: 'json' }).notNull(),
    state: text('state', { enum: DOWNLOAD_STATES }).notNull(),
    stateReason: text('state_reason'),
    /** The last time data arrived or a seed was connected, for the stall check. */
    progressAt: integer('progress_at').notNull(),
    /** How the import reached the library (`hardlink`, `reflink`, `copy`, `move`), once imported. */
    transfer: text('transfer'),
    grabbedAt: integer('grabbed_at').notNull(),
    importedAt: integer('imported_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('downloads_state').on(t.state, t.grabbedAt),
    index('downloads_item').on(t.itemId, t.grabbedAt),
    index('downloads_torrent').on(t.torrentId),
    index('downloads_hash').on(t.infoHash),
    // The queue: only the rows still in it, so 100k imported downloads cost it nothing
    // (https://sqlite.org/partialindex.html); the queue's query repeats this WHERE word for word
    index('downloads_queue')
      .on(t.grabbedAt)
      .where(
        sql`state IN ('downloading', 'importing', 'import-blocked') OR (state = 'completed' AND torrent_id IS NOT NULL)`,
      ),
  ],
)

export const BLOCKLIST_CAUSES = ['you', 'stalled', 'import', 'failed'] as const

export const blocklist = sqliteTable(
  'blocklist',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    releaseTitle: text('release_title').notNull(),
    indexerId: text('indexer_id'),
    indexerName: text('indexer_name'),
    guid: text('guid'),
    infoHash: text('info_hash'),
    quality: text('quality'),
    reason: text('reason').notNull(),
    /** Who or what put it here: the kinds Downloads › Blocklist filters by. */
    cause: text('cause', { enum: BLOCKLIST_CAUSES }).notNull().default('failed'),
    date: integer('date').notNull(),
  },
  (t) => [
    index('blocklist_item').on(t.itemId, t.date),
    index('blocklist_hash').on(t.infoHash),
    index('blocklist_date').on(t.date, t.id),
  ],
)
