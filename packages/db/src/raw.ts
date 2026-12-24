// SPDX-License-Identifier: AGPL-3.0-only
// A connection to the database without the schema or Drizzle: what both threads' connections are
// made of (database.ts's and upkeep-worker.ts's).
import { createRequire } from 'node:module'

/** The raw connection, for what Drizzle doesn't cover: pragmas, `VACUUM INTO`, the migrator. */
export type RawDatabase = {
  exec(sql: string): void
  /** All rows of a query, as objects. */
  all(sql: string, ...params: unknown[]): Record<string, unknown>[]
  run(sql: string, ...params: unknown[]): void
  close(): void
}

const require = createRequire(import.meta.url)
export const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'

const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA busy_timeout = 5000',
]

export function openBun(path: string) {
  const { Database: BunDatabase } = require('bun:sqlite') as typeof import('bun:sqlite')
  const conn = new BunDatabase(path, { create: true })
  const raw: RawDatabase = {
    exec: (sql) => conn.exec(sql),
    all: (sql, ...params) =>
      conn.query(sql).all(...(params as never[])) as Record<string, unknown>[],
    run: (sql, ...params) => {
      conn.query(sql).run(...(params as never[]))
    },
    close: () => conn.close(),
  }
  for (const p of PRAGMAS) raw.exec(p)
  return { conn, raw }
}

export function openNode(path: string) {
  const BetterSqlite = require('better-sqlite3') as typeof import('better-sqlite3')
  const conn = new BetterSqlite(path)
  const raw: RawDatabase = {
    exec: (sql) => {
      conn.exec(sql)
    },
    all: (sql, ...params) => conn.prepare(sql).all(...params) as Record<string, unknown>[],
    run: (sql, ...params) => {
      conn.prepare(sql).run(...params)
    },
    close: () => conn.close(),
  }
  for (const p of PRAGMAS) raw.exec(p)
  return { conn, raw }
}

export const openRaw = (path: string): RawDatabase => (isBun ? openBun(path) : openNode(path)).raw
