// SPDX-License-Identifier: AGPL-3.0-only
// What the dashboard's HT-173 widgets are drawn from in the prototype: each fits its route's shape
// in the contract, is the same for the same day, ends today, and has enough variety that the
// widget says something; an admin is told no one's name.
import { describe, expect, test } from 'bun:test'
import {
  Attention,
  DownloadsWeek,
  HealthChecked,
  IndexerTrend,
  LibraryFigures,
  StorageTrend,
  SubtitleWeek,
  Watching,
} from '@highsea-tv/api-contract'
import {
  attention,
  downloadsWeek,
  healthChecked,
  indexerTrend,
  library,
  storageTrend,
  subtitleWeek,
  watching,
} from '../src/dashboard-drafts.ts'

const NOON = Date.UTC(2026, 11, 2, 12, 0, 0)
const TODAY = '2026-12-02'
const DISKS = [{ path: '/data', total: 16e12, free: 6.2e12 }]
const INDEXERS = [
  { id: 'lighthouse', avgResponseMs: 212, health: 'healthy' },
  { id: 'torrentkitty', avgResponseMs: 6400, health: 'backoff' },
  { id: 'old', avgResponseMs: null, health: 'disabled' },
]

describe('the drafts’ data', () => {
  test('fits the draft shapes', () => {
    expect(Attention.parse(attention(NOON))).toEqual(attention(NOON))
    DownloadsWeek.parse(downloadsWeek(NOON))
    Watching.parse(watching(NOON))
    LibraryFigures.parse(library(NOON))
    StorageTrend.parse(storageTrend(NOON, DISKS))
    IndexerTrend.parse(indexerTrend(NOON, INDEXERS))
    SubtitleWeek.parse(subtitleWeek(NOON))
    HealthChecked.parse(healthChecked())
  })

  test('is the same all day, and ends today', () => {
    const later = NOON + 5 * 3_600_000
    expect(downloadsWeek(later)).toEqual(downloadsWeek(NOON))
    expect(watching(later).days).toEqual(watching(NOON).days)
    expect(downloadsWeek(NOON).days.at(-1)?.day).toBe(TODAY)
    expect(watching(NOON).days).toHaveLength(28)
    expect(watching(NOON).days.at(-1)?.day).toBe(TODAY)
    expect(storageTrend(NOON, DISKS).disks[0]?.days).toHaveLength(90)
    expect(subtitleWeek(NOON).days.at(-1)?.day).toBe(TODAY)
  })

  test('says something: busy and quiet days, a disk that fills, a failing indexer that climbs', () => {
    const plays = watching(NOON).days.map((d) => d.plays)
    expect(Math.max(...plays)).toBeGreaterThan(Math.min(...plays) + 4)
    const week = downloadsWeek(NOON).days
    expect(new Set(week.map((d) => d.films + d.episodes)).size).toBeGreaterThan(2)
    const [disk] = storageTrend(NOON, DISKS).disks
    const used = (disk?.days ?? []).map((d) => d.used)
    expect(disk?.fullIn).toBeGreaterThan(60)
    expect((used.at(-1) ?? 0) - (used[0] ?? 0)).toBeGreaterThan(1e12)
    const [healthy, failing, off] = indexerTrend(NOON, INDEXERS).indexers.map((x) => x.response)
    expect(off?.every((r) => r === null)).toBe(true)
    expect(Math.max(...((failing ?? []) as number[]))).toBeGreaterThan(
      Math.max(...((healthy ?? []) as number[])),
    )
    const levels = new Set(attention(NOON).items.map((x) => x.level))
    expect([...levels].sort()).toEqual(['danger', 'warning'])
    expect(library(NOON).months).toHaveLength(12)
  })

  test('names no one to an admin', () => {
    const w = watching(NOON, false)
    expect(w.people).toBeNull()
    expect(w.viewers).toBeGreaterThan(0)
  })
})
