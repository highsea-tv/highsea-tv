// SPDX-License-Identifier: AGPL-3.0-only
// GET /queue/page as the server answers it, over a test's own rows.
import { type QueueFilter, type QueueItem, queueFilters } from '@highsea-tv/api-contract'

type Row = { state: string; downRate?: number }

export function queuePage(rows: Row[], query: URLSearchParams) {
  const of = (f: QueueFilter) => rows.filter((q) => queueFilters[f](q.state as QueueItem['state']))
  const names = Object.keys(queueFilters) as QueueFilter[]
  return {
    counts: Object.fromEntries(names.map((f) => [f, of(f).length])),
    downRate: rows.reduce((n, q) => n + (q.downRate ?? 0), 0),
    items: of((query.get('filter') ?? 'all') as QueueFilter).slice(
      0,
      Number(query.get('limit') ?? 100),
    ),
  }
}
