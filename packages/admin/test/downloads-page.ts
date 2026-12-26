// SPDX-License-Identifier: AGPL-3.0-only
// The Downloads page's three lists as the server answers them, over a test's own rows: the
// contract arranges them, so a test's filters and sorts are the real ones.
import {
  arrangeBlocklist,
  arrangeDownloads,
  arrangeHistory,
  type BlocklistEntry,
  type DownloadOutline,
  type DownloadRow,
  type HistoryEvent,
  routes,
} from '@highsea-tv/api-contract'

export const downloadRow = (extra: Partial<DownloadRow> = {}): DownloadRow => {
  const id = extra.id ?? 'tr_1'
  return {
    show: null,
    poster: null,
    name: 'Sintel.2010.1080p.BluRay.x264-GRP',
    infoHash: 'ab'.repeat(20),
    movieId: 45745,
    category: 'movies',
    manual: false,
    size: 2_000_000_000,
    downloaded: 1_000_000_000,
    uploaded: 0,
    progress: 0.5,
    downRate: 3_000_000,
    upRate: 0,
    eta: 330,
    peers: { connected: 4, total: 30 },
    seeds: { connected: 12, total: 80 },
    webSeeds: { connected: 0, total: 0, hosts: [], downRate: 0 },
    ratio: 0,
    state: 'downloading',
    stateReason: null,
    indexer: 'Fake Torznab',
    quality: 'Bluray-1080p',
    addedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    completedAt: null,
    savePath: '/data/downloads/movies',
    private: true,
    seedingRule: { ratio: 1.5, minutes: null, minMinutes: 4320 },
    torrentId: id,
    downloadId: `d_${id}`,
    title: 'Sintel',
    year: 2010,
    kind: 'movie',
    place: null,
    ...extra,
    id,
  }
}

export const outline = (x: DownloadRow): DownloadOutline => ({
  ...x,
  addedAt: Date.parse(x.addedAt),
})

export function downloadsPage(rows: readonly DownloadRow[], query: URLSearchParams) {
  const { ids, places, ...page } = arrangeDownloads(
    rows.map(outline),
    routes.downloadLists.downloads.request.query.parse(Object.fromEntries(query)),
  )
  return {
    ...page,
    items: ids.map((id) => ({
      ...(rows.find((x) => x.id === id) as DownloadRow),
      place: places.get(id) ?? null,
    })),
  }
}

export const historyPage = (events: readonly HistoryEvent[], query: URLSearchParams) =>
  arrangeHistory(
    events,
    routes.downloadLists.history.request.query.parse(Object.fromEntries(query)),
    Date.now(),
  )

export const blocklistPage = (entries: readonly BlocklistEntry[], query: URLSearchParams) =>
  arrangeBlocklist(
    entries,
    routes.downloadLists.blocklist.request.query.parse(Object.fromEntries(query)),
  )
