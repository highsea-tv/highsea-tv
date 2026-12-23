// SPDX-License-Identifier: AGPL-3.0-only
// Expired rows leave a few at a time. A day of searches keeps thousands of releases, each with its
// details, and one DELETE over them holds the server's only thread until it's done: over a second
// on a NAS. SQLite's documented DELETE LIMIT needs a build option neither driver sets
// (https://www.sqlite.org/lang_delete.html), so each batch is picked by rowid.
import type { Db } from '@highsea-tv/db'
import { inArray, type SQL, sql } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

export const PRUNE_BATCH = 100

/** Deletes the rows `where` matches in batches, letting requests in between. Returns how many. */
export async function prune(db: Db, table: SQLiteTable, where: SQL): Promise<number> {
  const rowid = sql<number>`rowid`
  let gone = 0
  for (;;) {
    const ids = db.select({ rowid }).from(table).where(where).limit(PRUNE_BATCH).all()
    if (ids.length)
      db.delete(table)
        .where(
          inArray(
            rowid,
            ids.map((r) => r.rowid),
          ),
        )
        .run()
    gone += ids.length
    if (ids.length < PRUNE_BATCH) return gone
    await new Promise((r) => setImmediate(r))
  }
}
