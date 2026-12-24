// SPDX-License-Identifier: AGPL-3.0-only
// The database: SQLite in WAL mode through Drizzle, on `bun:sqlite` under Bun (tests) or
// `better-sqlite3` under Node (the server), on one schema (ADR 0019).
export * from './database.ts'
export * from './migrate.ts'
export { type Migration, migrations } from './migrations.ts'
export * as schema from './schema/index.ts'
export * from './settings.ts'
export { createUpkeep, FAR_PAGES, type Upkeep, type UpkeepOptions } from './upkeep.ts'
