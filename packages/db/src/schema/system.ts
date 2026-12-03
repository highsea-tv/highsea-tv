// SPDX-License-Identifier: AGPL-3.0-only
// Server-wide state: one typed JSON row per settings area (`server`, `network`, …), and each
// disk's daily sample (HT-173).
import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/**
 * A sample a day of each disk's space (HT-173): Storage's 90-day trend and the forecast of when it
 * fills, on the dashboard and in System › Health. One row per disk and UTC day, the last sample of
 * the day kept; a disk is named by its path as `system.status` gives it. The daily prune drops rows
 * older than 90 days.
 */
export const diskSamples = sqliteTable(
  'disk_samples',
  {
    path: text('path').notNull(),
    /** The UTC day, `2026-12-03`. */
    day: text('day').notNull(),
    used: integer('used').notNull(),
    total: integer('total').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.path, t.day] }), index('disk_samples_day').on(t.day)],
)
