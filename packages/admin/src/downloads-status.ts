// SPDX-License-Identifier: AGPL-3.0-only
// A download's state as a badge and a bar (color.md#status-colors), and the queue's filter tabs:
// the prototype's status.ts, in one place for Activity, Downloads, the movie page's queue card and
// the Queue widget. Every state also has a label in each screen's catalog, so color is never the
// only signal.
import type { TorrentState } from '@highsea-tv/api-contract'
import type { BadgeTone, ProgressBarTone as ProgressTone } from '@highsea-tv/ui'

export const torrentTone: Record<TorrentState, { tone: BadgeTone; bar: ProgressTone }> = {
  queued: { tone: 'neutral', bar: 'neutral' },
  checking: { tone: 'info', bar: 'neutral' },
  downloading: { tone: 'incoming', bar: 'accent' },
  stalled: { tone: 'warning', bar: 'warning' },
  paused: { tone: 'neutral', bar: 'neutral' },
  importing: { tone: 'info', bar: 'success' },
  'import-blocked': { tone: 'danger', bar: 'danger' },
  seeding: { tone: 'success', bar: 'success' },
  completed: { tone: 'success', bar: 'success' },
  error: { tone: 'danger', bar: 'danger' },
}

/** The queue filter tabs, which the server counts by too (the contract has them). */
export { type QueueFilter, queueFilters } from '@highsea-tv/api-contract'
