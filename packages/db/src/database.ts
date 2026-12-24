// SPDX-License-Identifier: AGPL-3.0-only
import { createRequire } from 'node:module'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import { isBun, openBun, openNode, type RawDatabase } from './raw.ts'
import * as schema from './schema/index.ts'

export type Schema = typeof schema
export type Db = BaseSQLiteDatabase<'sync', unknown, Schema>

export type { RawDatabase }

export type Database = { db: Db; raw: RawDatabase; path: string; driver: 'bun' | 'node' }

const require = createRequire(import.meta.url)

/** Opens (and creates) the database at `path`, or an in-memory one at `:memory:`. */
export function openDatabase(path: string): Database {
  if (isBun) {
    const { drizzle } = require('drizzle-orm/bun-sqlite') as typeof import('drizzle-orm/bun-sqlite')
    const { conn, raw } = openBun(path)
    return { db: drizzle(conn, { schema }) as unknown as Db, raw, path, driver: 'bun' }
  }
  const { drizzle } =
    require('drizzle-orm/better-sqlite3') as typeof import('drizzle-orm/better-sqlite3')
  const { conn, raw } = openNode(path)
  return { db: drizzle(conn, { schema }) as unknown as Db, raw, path, driver: 'node' }
}
