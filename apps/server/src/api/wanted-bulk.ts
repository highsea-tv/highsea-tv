// SPDX-License-Identifier: AGPL-3.0-only
// Wanted's bulk route (library-in-bulk.md › A, HT-172): Stop monitoring on Missing and Stop
// upgrading on Cutoff unmet, for rows, every row that matches, or an episode's season or show, with
// Undo as the same call the other way; and Search for the rows picked. It composes what each title
// already has, so nothing new decides what "wanted" is:
// - a film: `movies.bulk`'s unmonitor and monitor, and its Stop and Resume upgrading;
// - an episode: its own monitor switch, its season's, or the show's (series.ts), and its own Stop
//   upgrading, or the show's, which its episodes take as their default.
// Nothing is deleted, blocklisted or moved. Each row is done or skipped with a reason, and one row
// never stops the rest. The outcome's `ids` name exactly what changed (a film's id, `episode:{id}`,
// `show:{id}`), so Undo sends them back as themselves: a season stopped is put back episode by
// episode, only those that were monitored before.
import type { BulkOutcome, BulkSkip, WantedBulkInput } from '@highsea-tv/api-contract'
import { AppError } from '@highsea-tv/core'
import { noIndexers } from '@highsea-tv/media/shared'
import type { Runtime } from '@highsea-tv/runtime'

type Ref = { show: string; season: number; episode: number }
type Episode = { id: string; season: number; number: number; monitored: boolean; title: string }

const MOVIE = /^\d+$/

/** An error's `details.reason`, as the API's error body carries it. */
const reasonIn = (e: unknown) =>
  e instanceof AppError ? (e.details as { reason?: string } | undefined)?.reason : undefined

export function wantedBulk(rt: Runtime, input: WantedBulkInput): BulkOutcome {
  const { action } = input
  const scope = input.ids?.length ? 'item' : (input.scope ?? 'item')
  if (action === 'search' && !rt.indexers.hasEnabled()) throw noIndexers()

  const movieIds: number[] = [...(input.movies ?? [])]
  const refs: Ref[] = [...(input.episodes ?? [])]
  const shows: string[] = []
  // Undo: the rows an outcome named, each as itself
  for (const id of input.ids ?? []) {
    if (MOVIE.test(id)) movieIds.push(Number(id))
    else if (id.startsWith('show:')) shows.push(id.slice('show:'.length))
    else if (id.startsWith('episode:')) {
      const ref = rt.shows.admin.episodeRef(id.slice('episode:'.length))
      if (ref) refs.push(ref)
    }
  }
  // every row of a list that matches, less those unticked since
  if (input.all) {
    const except = new Set(input.except ?? [])
    if (input.kind !== 'episodes') {
      const list = input.all === 'missing' ? rt.movies.wanted.missing : rt.movies.wanted.cutoff
      let cursor: string | undefined
      do {
        const page = list({ limit: 200, ...(cursor ? { cursor } : {}) })
        for (const m of page.items) if (!except.has(`movie:${m.id}`)) movieIds.push(m.id)
        cursor = page.next ?? undefined
      } while (cursor && movieIds.length < 10_000)
    }
    if (input.kind !== 'movies')
      for (const e of rt.shows.wanted.all(input.all))
        if (!except.has(`episode:${e.id}`))
          refs.push({ show: String(e.tmdbId), season: e.season, episode: e.episode })
  }
  if (!movieIds.length && !refs.length && !shows.length)
    throw new AppError('invalid', 'Pick the rows to change.', { field: 'ids', reason: 'required' })

  const ids: string[] = []
  const skipped: BulkSkip[] = []
  let episodes = 0

  // ---------------------------------------------------------------- films
  const films = [...new Set(movieIds)]
  if (films.length) {
    const titles = new Map<number, string>()
    const titleOf = (id: number) => {
      if (!titles.has(id))
        try {
          titles.set(id, rt.movies.get(id).title)
        } catch {
          titles.set(id, String(id))
        }
      return titles.get(id) as string
    }
    const bulkAction = (
      {
        stopMonitoring: 'unmonitor',
        monitor: 'monitor',
        stopUpgrading: 'stopUpgrading',
        resumeUpgrading: 'resumeUpgrading',
        search: 'search',
      } as const
    )[action]
    let done: number[] = []
    let missing: number[] = []
    try {
      ;({ ids: done, missing } = rt.movies.bulk({ action: bulkAction, ids: films }) as {
        ids: number[]
        missing: number[]
      })
    } catch (e) {
      // Search with every film in a folder highsea only reads: each is skipped, not the call
      if (reasonIn(e) !== 'read-only') throw e
    }
    for (const id of done) ids.push(String(id))
    for (const id of missing)
      skipped.push({ id: String(id), title: String(id), reason: 'not-found' })
    const left = new Set([...done, ...missing])
    for (const id of films)
      if (!left.has(id)) skipped.push({ id: String(id), title: titleOf(id), reason: 'read-only' })
  }

  // ---------------------------------------------------------------- shows, from Undo
  for (const show of [...new Set(shows)]) {
    try {
      const s = rt.shows.admin.update(show, showPatch(action))
      ids.push(`show:${show}`)
      episodes += s.seasonList.reduce((n, x) => n + x.episodes.length, 0)
    } catch (e) {
      skipped.push({ id: `show:${show}`, title: show, reason: reasonOf(e) })
    }
  }

  // ---------------------------------------------------------------- episodes
  const details = new Map<string, ReturnType<typeof rt.shows.admin.get> | null>()
  const detailOf = (show: string) => {
    if (!details.has(show))
      try {
        details.set(show, rt.shows.admin.get(show))
      } catch {
        details.set(show, null)
      }
    return details.get(show) ?? null
  }
  const seen = new Set<string>()
  for (const ref of refs) {
    const detail = detailOf(ref.show)
    const all: Episode[] = (detail?.seasonList ?? []).flatMap((s) => s.episodes)
    const ep = all.find((e) => e.season === ref.season && e.number === ref.episode)
    const key = `${scope}:${ref.show}:${scope === 'show' ? '' : ref.season}:${scope === 'item' ? ref.episode : ''}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!detail || !ep) {
      skipped.push({
        id: `episode:${ref.show}:${ref.season}:${ref.episode}`,
        title: detail?.title ?? ref.show,
        reason: 'not-found',
      })
      continue
    }
    const name = `${detail.title} · S${String(ref.season).padStart(2, '0')}E${String(ref.episode).padStart(2, '0')}`
    try {
      if (action === 'search') {
        if (detail.readOnly) {
          skipped.push({ id: `episode:${ep.id}`, title: name, reason: 'read-only' })
          continue
        }
        rt.showSearch.queue(Number(ref.show), { season: ref.season, episode: ref.episode })
        ids.push(`episode:${ep.id}`)
        episodes += 1
        continue
      }
      if (scope === 'show') {
        rt.shows.admin.update(ref.show, showPatch(action))
        ids.push(`show:${ref.show}`)
        episodes += all.length
        continue
      }
      const reach = scope === 'season' ? all.filter((e) => e.season === ref.season) : [ep]
      if (action === 'stopMonitoring' || action === 'monitor') {
        const on = action === 'monitor'
        // only what changes: Undo then puts back exactly these
        const changing = reach.filter((e) => e.monitored !== on)
        if (scope === 'season') rt.shows.admin.monitorSeason(ref.show, ref.season, on)
        else if (changing.length) rt.shows.admin.monitorEpisode(ref.show, ep.id, on)
        for (const e of changing) ids.push(`episode:${e.id}`)
        if (!changing.length && scope === 'item')
          skipped.push({ id: `episode:${ep.id}`, title: name, reason: 'already' })
        episodes += reach.length
      } else {
        rt.shows.admin.stopUpgradingEpisodes(
          ref.show,
          reach.map((e) => e.id),
          action === 'stopUpgrading',
        )
        for (const e of reach) ids.push(`episode:${e.id}`)
        episodes += reach.length
      }
    } catch (e) {
      skipped.push({ id: `episode:${ep.id}`, title: name, reason: reasonOf(e) })
    }
  }
  return { ids: [...new Set(ids)], episodes, skipped, job: null }
}

/** A show's Edit for the action: monitoring, or Stop upgrading as its episodes' default. */
const showPatch = (action: WantedBulkInput['action']) =>
  action === 'stopMonitoring' || action === 'monitor'
    ? { monitored: action === 'monitor' }
    : { stopUpgrading: action === 'stopUpgrading' }

/** Why one row was skipped; anything else is the server's fault and fails the call. */
function reasonOf(e: unknown): BulkSkip['reason'] {
  if (reasonIn(e) === 'read-only') return 'read-only'
  if (e instanceof AppError && e.code === 'not-found') return 'not-found'
  throw e
}
