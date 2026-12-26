// SPDX-License-Identifier: AGPL-3.0-only
// The one Downloads page's lists and what's done to their rows, answered from the mock's torrents,
// history and blocklist. The contract arranges all three (download-lists.ts), so a search, a filter
// or a sort answers here as it does on the server.
import {
  arrangeBlocklist,
  arrangeDownloads,
  arrangeHistory,
  type BlocklistEntry,
  type BulkSkip,
  DOWNLOAD_TOPICS,
  type DownloadOutline,
  type HistoryEvent,
  LIST_PAGE,
  matchingDownloads,
  type QueueItem,
  type Torrent,
} from '@highsea-tv/api-contract'
import type { Torrent as MockTorrent } from '../types.ts'
import { type AdminKit, type Answers, type Ctx, refuse } from './kit.ts'
import { movieOf, tw } from './work-shared.ts'

/** The rows work.ts draws, which this shares. */
type Rows = {
  torrentOf: (ctx: Ctx, t: MockTorrent) => Torrent
  queueRows: (ctx: Ctx) => QueueItem[]
  historyOf: (ctx: Ctx) => HistoryEvent[]
  blocklistOf: (ctx: Ctx) => BlocklistEntry[]
}

const halted = (t: MockTorrent) => t.state === 'paused' || t.state === 'error'

/** Someone to be connected to, while a torrent moves (the documentation's addresses, RFC 5737). */
const CLIENTS = ['qBittorrent 5.1', 'Transmission 4.0', 'libtorrent 2.0', 'Deluge 2.2']
const peersOf = (t: MockTorrent) =>
  Array.from({ length: Math.min(6, t.peers.connected) }, (_, i) => ({
    address: `203.0.113.${20 + i * 17}`,
    client: CLIENTS[i % CLIENTS.length] as string,
    progress: i < 3 ? 1 : 0.3 + i * 0.1,
    downRate: Math.round(t.downRate / (i + 2.2)),
    upRate: i < 3 ? 0 : Math.round(t.upRate / i),
  }))

export function downloadListAnswers(kit: AdminKit, rows: Rows): Answers {
  const { emit } = kit

  const outlinesOf = (ctx: Ctx): DownloadOutline[] => {
    const queue = new Map(rows.queueRows(ctx).map((q) => [q.torrentId, q]))
    return ctx.srv.state.torrents.map((t) => {
      const q = queue.get(t.id)
      return {
        id: t.id,
        title: q?.title ?? t.name,
        year: q?.year ?? null,
        name: t.name,
        kind: !t.itemId ? 'other' : movieOf(ctx.srv.state, t.itemId) ? 'movie' : 'show',
        quality: t.quality,
        indexer: t.indexer,
        state: t.state,
        size: t.size,
        progress: t.progress,
        downRate: t.downRate,
        upRate: t.upRate,
        eta: t.eta,
        ratio: t.ratio,
        addedAt: Date.parse(t.addedAt),
      }
    })
  }

  const own: Answers = {
    downloadLists: {
      downloads: ({ query }, ctx) => {
        const all = outlinesOf(ctx)
        const { ids, places, ...page } = arrangeDownloads(all, {
          ...query,
          filter: query.filter ?? 'all',
          sort: query.sort ?? 'queue',
          way: query.way ?? 'up',
          from: query.from ?? 0,
          limit: query.limit ?? LIST_PAGE,
        })
        const outlines = new Map(all.map((x) => [x.id, x]))
        return {
          ...page,
          items: ids.map((id) => {
            const t = ctx.srv.state.torrents.find((x) => x.id === id) as MockTorrent
            const x = outlines.get(id) as DownloadOutline
            const { files: _files, trackers: _trackers, ...row } = rows.torrentOf(ctx, t)
            return {
              ...row,
              torrentId: id,
              downloadId: t.itemId ? `q-${id}` : null,
              title: x.title,
              year: x.year,
              kind: x.kind,
              place: places.get(id) ?? null,
            }
          }),
        }
      },
      act: ({ body }, ctx) => {
        const { state } = ctx.srv
        const chosen = body.matching
          ? matchingDownloads(
              outlinesOf(ctx),
              { ...body.matching, filter: body.matching.filter ?? 'all' },
              body.except,
            )
          : body.ids
        if (!chosen) throw refuse('invalid', tw('work.noDownloads'), { field: 'ids' })
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        for (const id of chosen) {
          const t = state.torrents.find((x) => x.id === id)
          const skip = (reason: BulkSkip['reason']) =>
            skipped.push({ id, title: t?.name ?? id, reason })
          if (!t) {
            skip('not-found')
            continue
          }
          if (
            (body.action === 'pause' && halted(t)) ||
            (body.action === 'resume' && !halted(t)) ||
            (body.action === 'recheck' && t.state === 'checking') ||
            (body.action === 'reannounce' && halted(t)) ||
            (body.action === 'importAnyway' && t.state !== 'import-blocked')
          ) {
            skip('already')
            continue
          }
          if (body.action === 'replace' && !t.itemId) {
            skip('by-hand')
            continue
          }
          if (body.action === 'pause') ctx.api.downloads.pause(id)
          else if (body.action === 'resume') ctx.api.downloads.resume(id)
          else if (body.action === 'importAnyway') ctx.api.queue.forceImport(id)
          else if (body.action === 'replace') ctx.api.queue.searchAlternative(id)
          else if (body.action === 'remove') ctx.api.downloads.delete(id, body.deleteData ?? false)
          else if (body.action === 'setCategory') t.category = body.category ?? t.category
          ids.push(id)
        }
        if (body.action === 'top' || body.action === 'bottom') {
          const moved = new Set(ids)
          const picked = state.torrents.filter((t) => moved.has(t.id))
          const rest = state.torrents.filter((t) => !moved.has(t.id))
          state.torrents = body.action === 'top' ? [...picked, ...rest] : [...rest, ...picked]
        }
        emit('torrents.updated')
        emit('queue.updated')
        if (body.action === 'replace') emit(DOWNLOAD_TOPICS.history)
        return { ids, skipped, job: null }
      },
      peers: ({ params }, ctx) => {
        const t = ctx.srv.state.torrents.find((x) => x.id === params.id)
        if (!t) throw refuse('not-found', tw('work.torrentGone'))
        return peersOf(t)
      },
      history: ({ query }, ctx) =>
        arrangeHistory(
          rows.historyOf(ctx),
          {
            ...query,
            filter: query.filter ?? 'all',
            sort: query.sort ?? 'when',
            way: query.way ?? 'down',
            limit: query.limit ?? LIST_PAGE,
          },
          ctx.srv.clock.now(),
        ),
      blockEvent: ({ params }, ctx) => {
        const { state, clock } = ctx.srv
        const event = state.history.find((h) => h.id === params.id)
        if (!event) throw refuse('not-found', tw('work.eventGone'))
        const t = state.torrents.find((x) => x.name === event.sourceTitle)
        if (t) ctx.api.queue.searchAlternative(t.id)
        else
          state.blocklist.unshift({
            id: `bl-${event.id}-${clock.now()}`,
            itemId: event.itemId,
            sourceTitle: event.sourceTitle,
            indexer: event.indexer ?? 'Manual',
            reason: tw('work.replaced'),
            date: new Date(clock.now()).toISOString(),
          })
        emit(DOWNLOAD_TOPICS.history)
        return undefined
      },
      blocklist: ({ query }, ctx) =>
        arrangeBlocklist(rows.blocklistOf(ctx), {
          ...query,
          sort: query.sort ?? 'when',
          way: query.way ?? 'down',
          limit: query.limit ?? LIST_PAGE,
        }),
      blocklistAct: ({ body }, ctx) => {
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        for (const id of body.ids) {
          if (!ctx.srv.state.blocklist.some((b) => b.id === id)) {
            skipped.push({ id, title: id, reason: 'not-found' })
            continue
          }
          ctx.api.blocklist.remove(id)
          ids.push(id)
        }
        emit(DOWNLOAD_TOPICS.history)
        return { ids, skipped, job: null }
      },
    },
  }
  return own
}
