// SPDX-License-Identifier: AGPL-3.0-only
// What can be done about each of System › Health's checks (the owner, 2026-12-24): a button for
// what highsea can do itself, the page that holds the setting, or the guide's steps for what's
// outside highsea. One table for every source, so a check says what's wrong where it's found and
// what to do about it is decided here. And the dismissals: a warning or a notice the owner has read.
import type { HealthAction } from '@highsea-tv/api-contract'
import type { Clock } from '@highsea-tv/core'
import { type Db, readSetting, writeSetting } from '@highsea-tv/db'
import type { Role } from '@highsea-tv/db/schema'
import { refusalOf } from '@highsea-tv/media/shared'
import type { HealthIssue } from './system.ts'

const GUIDES = 'https://docs.highsea.tv'
const open = (path: string): HealthAction => ({ kind: 'open', path })
const guide = (path: string): HealthAction => ({ kind: 'guide', url: `${GUIDES}${path}` })
const retry: HealthAction = { kind: 'retry' }

/** By the start of a check's id, the first that fits. */
const ACTIONS: readonly (readonly [string, readonly HealthAction[]])[] = [
  ['database', [guide('/system/health/#database')]],
  // Network
  ['tls', [open('/settings/network')]],
  ['discovery', [open('/settings/network')]],
  ['external-url', [open('/settings/network')]],
  [
    'router',
    [guide('/settings/network/remote-access/#forwarding-a-port'), open('/settings/network')],
  ],
  // Metadata
  ['tmdb-key', [open('/settings/general')]],
  // Catalog
  ['catalog-check', [retry]],
  ['catalog-local-', [guide('/indexers/add/#local-definitions')]],
  // Indexers
  ['indexer', [open('/indexers')]],
  // Downloads
  ['torrent-client', [open('/settings/downloads')]],
  ['ip-blocklist', [retry, open('/settings/downloads')]],
  ['vpn-', [open('/settings/vpn')]],
  // Subtitles: out of downloads until tomorrow has nothing to do, so its page is all there is
  ['subtitles:', [open('/subtitles/providers')]],
  ['ffmpeg-missing', [guide('/system/health/#subtitles')]],
  // Connections
  ['notifications:', [open('/settings/connections')]],
  // Import
  ['unar-missing', [guide('/system/health/#import')]],
  ['copying:', [guide('/recommended-setup/#folders-and-hardlinks')]],
  // Backups
  ['restore-failed', [open('/settings/backups')]],
  // Library
  ['folder-missing:', [guide('/system/health/#library'), open('/settings/media')]],
  ['folder-reads-only:', [open('/settings/media')]],
  ['folder-read-only:', [guide('/install/docker/#if-something-goes-wrong')]],
  ['disk-space:', [guide('/system/health/#library')]],
  ['watch:', [guide('/settings/media-management/#keeping-up-with-the-disk')]],
  // Storage
  ['storage-forecast:', [guide('/system/health/#storage')]],
  // Playback
  ['nvidia-host', [guide('/install/hardware-acceleration/#nvidia')]],
]

/** The starts of the ids the table knows, for the tests. */
export const HEALTH_ACTION_IDS = ACTIONS.map(([start]) => start)

/** What can be done about a check: its own actions, or its id's in the table. */
export function actionsOf(issue: HealthIssue): HealthAction[] {
  if (issue.level === 'ok') return []
  if (issue.actions) return issue.actions
  return [...(ACTIONS.find(([start]) => issue.id.startsWith(start))?.[1] ?? [])]
}

/** What can be done about a download that couldn't be imported, by why it was refused. */
export function refusedActions(download: { id: string; reason: string | null }): HealthAction[] {
  const refusal = refusalOf(download.reason)
  const remove: HealthAction = { kind: 'remove', downloadId: download.id, refusal }
  // forced, it would be refused again for the same reason: Downloads has the rest
  if (refusal === 'other') return [open('/downloads'), remove]
  return [remove, { kind: 'import', downloadId: download.id, refusal }]
}

/** Pages only the owner opens (packages/admin's settings-areas.ts). */
const OWNERS_PAGES = ['/settings/vpn', '/settings/downloads', '/settings/backups']

/** Whether `role` can do it, so no one is offered a button that would refuse them. */
export const canDo = (action: HealthAction, role: Role): boolean =>
  role === 'owner' ||
  (action.kind !== 'reverse-proxy' &&
    !(action.kind === 'open' && OWNERS_PAGES.includes(action.path)))

// -------------------------------------------------------------------- dismissals

export const HEALTH_DISMISSED_KEY = 'health.dismissed'
/**
 * How long a dismissed check must be gone before it counts as over, and its next time is shown:
 * past a restart, when some checks take minutes to be made again, and a problem that comes and goes.
 */
export const DISMISSAL_OVER_MS = 10 * 60_000

const RANK = { ok: 0, notice: 1, warning: 2, error: 3 } as const
type Dismissal = { level: 'notice' | 'warning'; at: number; goneSince?: number }

/** An error is fixed, never dismissed: something isn't working while it's there. */
export const canDismiss = (i: Pick<HealthIssue, 'level'>): boolean =>
  i.level === 'notice' || i.level === 'warning'

export function createDismissals({ db, clock }: { db: Db; clock: Clock }) {
  let kept = readSetting<Record<string, Dismissal>>(db, HEALTH_DISMISSED_KEY, {})
  const keep = (next: Record<string, Dismissal>) => {
    kept = writeSetting(db, HEALTH_DISMISSED_KEY, next, clock.now())
  }
  return {
    /** Whether it's dismissed now: not one that got worse since. */
    has(i: Pick<HealthIssue, 'id' | 'level'>): boolean {
      const d = kept[i.id]
      return !!d && canDismiss(i) && RANK[i.level] <= RANK[d.level]
    },
    /** False for one that can't be dismissed. */
    dismiss(i: Pick<HealthIssue, 'id' | 'level'>): boolean {
      if (!canDismiss(i)) return false
      keep({ ...kept, [i.id]: { level: i.level as Dismissal['level'], at: clock.now() } })
      return true
    },
    /** False when it isn't dismissed. */
    restore(id: string): boolean {
      if (!kept[id]) return false
      const { [id]: _, ...rest } = kept
      keep(rest)
      return true
    },
    /** Forgets the dismissals whose problem is over, given every check there is now. */
    sweep(issues: readonly Pick<HealthIssue, 'id'>[]): void {
      const now = clock.now()
      const here = new Set(issues.map((i) => i.id))
      const next: Record<string, Dismissal> = {}
      let changed = false
      for (const [id, d] of Object.entries(kept)) {
        if (here.has(id)) {
          if (d.goneSince !== undefined) changed = true
          next[id] = { level: d.level, at: d.at }
        } else if (d.goneSince === undefined) {
          changed = true
          next[id] = { ...d, goneSince: now }
        } else if (now - d.goneSince < DISMISSAL_OVER_MS) next[id] = d
        else changed = true
      }
      if (changed) keep(next)
    },
  }
}

export type Dismissals = ReturnType<typeof createDismissals>

/** A check as someone sees it: what they can do about it, and whether they can dismiss it. */
export type HealthCheckView = Omit<HealthIssue, 'actions'> & {
  actions: HealthAction[]
  dismissible: boolean
}
export const checkView = (i: HealthIssue, role: Role): HealthCheckView => ({
  ...i,
  actions: actionsOf(i).filter((a) => canDo(a, role)),
  dismissible: role === 'owner' && canDismiss(i),
})
