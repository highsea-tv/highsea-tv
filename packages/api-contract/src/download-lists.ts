// SPDX-License-Identifier: AGPL-3.0-only
// The one Downloads page: its list, history and blocklist, each with search, filters and sorting,
// and what a person can do to the rows they pick. The choices are named here, with what each one
// keeps, so the server and the prototypes' mock answer the same lists.
import { createRoute, z } from '@hono/zod-openapi'
import { API_PREFIX, access, body, errors, IdParam, json, noContent } from './common.ts'
import {
  BlocklistEntry,
  HistoryEvent,
  LIST_PAGE,
  type TORRENT_STATES,
  TorrentRow,
} from './downloads.ts'
import { BulkOutcome } from './library-bulk.ts'

type State = (typeof TORRENT_STATES)[number]
type EventType = z.infer<typeof HistoryEvent>['type']

const Limit = z.coerce.number<number>().int().min(1).max(10_000).default(LIST_PAGE)
const Words = z.string().trim().max(200).optional()
const Way = z.enum(['up', 'down'])
const Pick = z.string().min(1).max(200).optional()

/** Whether text says every word of a search, in any order. */
export function saysAll(text: string, search: string | undefined): boolean {
  const words = search?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
  if (!words.length) return true
  const all = text.toLowerCase()
  return words.every((w) => all.includes(w))
}

/** Each filter's count over some rows. */
function countEach<F extends string, T>(
  filters: Record<F, (value: T) => boolean>,
  values: readonly T[],
): Record<F, number> {
  const names = Object.keys(filters) as F[]
  const counts = Object.fromEntries(names.map((f) => [f, 0])) as Record<F, number>
  for (const v of values) for (const f of names) if (filters[f](v)) counts[f]++
  return counts
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
const text = (a: string | null, b: string | null) => collator.compare(a ?? '', b ?? '')
const uniq = (values: readonly (string | null)[]) =>
  [...new Set(values.filter((v): v is string => !!v))].sort(collator.compare)

/** Sorted by one of `by`, or the other way up; what ties stays in the order it came. */
function sorted<T>(rows: readonly T[], by: (a: T, b: T) => number, down: boolean): T[] {
  return [...rows].sort(down ? (a, b) => by(b, a) : by)
}

// ---------------------------------------------------------------- the list

export const DOWNLOAD_KINDS = ['movie', 'show', 'other'] as const
export type DownloadKind = (typeof DOWNLOAD_KINDS)[number]

/** The list's tabs, by the states each shows. */
export const downloadFilters = {
  all: () => true,
  downloading: (s: State) =>
    s === 'downloading' || s === 'stalled' || s === 'checking' || s === 'importing',
  waiting: (s: State) => s === 'queued',
  seeding: (s: State) => s === 'seeding' || s === 'completed',
  paused: (s: State) => s === 'paused',
  issues: (s: State) => s === 'stalled' || s === 'import-blocked' || s === 'error',
} satisfies Record<string, (s: State) => boolean>
export type DownloadFilter = keyof typeof downloadFilters
/** What Pause all pauses: a torrent that seeds goes on seeding. */
const PAUSED_BY_ALL = new Set<State>(['downloading', 'stalled', 'queued', 'checking'])

export const DOWNLOAD_SORTS = [
  'queue',
  'title',
  'size',
  'progress',
  'speed',
  'eta',
  'ratio',
  'added',
  'status',
] as const
export type DownloadSort = (typeof DOWNLOAD_SORTS)[number]

/** The queue's order: what runs, what needs a person, what waits in turn, then paused and done. */
const RANK: Record<State, number> = {
  downloading: 0,
  checking: 1,
  importing: 1,
  stalled: 2,
  'import-blocked': 2,
  error: 2,
  queued: 3,
  paused: 4,
  seeding: 5,
  completed: 6,
}

/** What the list needs of a download to place it, short of reading it in full. */
export type DownloadOutline = {
  id: string
  /** The movie's or show's title, else the release's name. */
  title: string
  year: number | null
  name: string
  kind: DownloadKind
  quality: string | null
  indexer: string | null
  state: State
  size: number
  progress: number
  downRate: number
  upRate: number
  eta: number | null
  ratio: number
  addedAt: number
}

const speedOf = (x: DownloadOutline) => x.downRate || x.upRate
const byDownload: Record<DownloadSort, (a: DownloadOutline, b: DownloadOutline) => number> = {
  queue: (a, b) => RANK[a.state] - RANK[b.state],
  status: (a, b) => RANK[a.state] - RANK[b.state],
  title: (a, b) => text(a.title, b.title) || text(a.name, b.name),
  size: (a, b) => a.size - b.size,
  progress: (a, b) => a.progress - b.progress,
  speed: (a, b) => speedOf(a) - speedOf(b),
  eta: (a, b) => (a.eta ?? Number.MAX_SAFE_INTEGER) - (b.eta ?? Number.MAX_SAFE_INTEGER),
  ratio: (a, b) => a.ratio - b.ratio,
  added: (a, b) => a.addedAt - b.addedAt,
}

const DownloadsMatching = z.object({
  filter: z.enum(['all', 'downloading', 'waiting', 'seeding', 'paused', 'issues']).default('all'),
  /** Words the title or the release's name has, in any order. */
  q: Words,
  kind: z.enum(DOWNLOAD_KINDS).optional(),
  quality: Pick,
  indexer: Pick,
})
const DownloadsQuery = DownloadsMatching.extend({
  sort: z.enum(DOWNLOAD_SORTS).default('queue'),
  way: Way.default('up'),
  /** How many rows to pass over first: a page scrolled down asks only for what's near the screen. */
  from: z.coerce.number<number>().int().min(0).default(0),
  limit: Limit,
})
export type DownloadsQuery = z.input<typeof DownloadsQuery>

/**
 * The list one query asks for, from every download in the engine's queue order: the ids to show,
 * and what the page says about the rest. A tab counts what the other choices leave.
 */
export function arrangeDownloads(
  all: readonly DownloadOutline[],
  query: z.output<typeof DownloadsQuery>,
) {
  const places = new Map<string, number>()
  for (const x of all) if (x.state === 'queued') places.set(x.id, places.size + 1)
  const matching = all.filter(
    (x) =>
      (!query.kind || x.kind === query.kind) &&
      (!query.quality || x.quality === query.quality) &&
      (!query.indexer || x.indexer === query.indexer) &&
      saysAll(`${x.title} ${x.year ?? ''} ${x.name}`, query.q),
  )
  const found = matching.filter((x) => downloadFilters[query.filter](x.state))
  let downRate = 0
  let upRate = 0
  for (const x of all) {
    downRate += x.downRate
    upRate += x.upRate
  }
  return {
    ids: sorted(found, byDownload[query.sort], query.way === 'down')
      .slice(query.from, query.from + query.limit)
      .map((x) => x.id),
    from: query.from,
    places,
    total: found.length,
    all: all.length,
    waiting: places.size,
    allPaused:
      all.some((x) => x.state === 'paused') && !all.some((x) => PAUSED_BY_ALL.has(x.state)),
    counts: countEach(
      downloadFilters,
      matching.map((x) => x.state),
    ),
    kinds: DOWNLOAD_KINDS.filter((k) => all.some((x) => x.kind === k)),
    qualities: uniq(all.map((x) => x.quality)),
    indexers: uniq(all.map((x) => x.indexer)),
    downRate,
    upRate,
  }
}

/** Every download some choices match, in queue order, less `except`: "all that match", picked. */
export function matchingDownloads(
  all: readonly DownloadOutline[],
  matching: z.output<typeof DownloadsMatching>,
  except: readonly string[] = [],
): string[] {
  const not = new Set(except)
  const { ids } = arrangeDownloads(all, {
    ...matching,
    sort: 'queue',
    way: 'up',
    from: 0,
    limit: Number.POSITIVE_INFINITY,
  })
  return ids.filter((id) => !not.has(id))
}

/** A row of the list: the torrent, and what it's for. */
export const DownloadRow = TorrentRow.extend({
  /** The torrent's id; null once it's gone, as a blocked import's can be. `id` is then the download's. */
  torrentId: z.string().nullable(),
  /** The grab behind it; null for a torrent added by hand. */
  downloadId: z.string().nullable(),
  title: z.string(),
  year: z.number().int().nullable(),
  kind: z.enum(DOWNLOAD_KINDS),
  /** Its number in the line while it waits: 1 starts next. */
  place: z.number().int().nullable(),
}).openapi('DownloadRow')

const count = z.number().int()

export const DownloadsPage = z
  .object({
    items: z.array(DownloadRow),
    /** Where the first of them is in the whole list. */
    from: count,
    /** How many match every choice. */
    total: count,
    /** How many there are at all, and how many wait. */
    all: count,
    waiting: count,
    /** Whether Pause all has nothing left to pause, what seeds aside, and so Resume all is next. */
    allPaused: z.boolean(),
    /** Each tab's, over what the other choices leave. */
    counts: z.object({
      all: count,
      downloading: count,
      waiting: count,
      seeding: count,
      paused: count,
      issues: count,
    }),
    /** What the filters can choose. */
    kinds: z.array(z.enum(DOWNLOAD_KINDS)),
    qualities: z.array(z.string()),
    indexers: z.array(z.string()),
    /** Bytes per second, over every torrent. */
    downRate: z.number(),
    upRate: z.number(),
  })
  .openapi('DownloadsPage')

export const TorrentPeer = z
  .object({
    address: z.string(),
    client: z.string(),
    /** 0–1. */
    progress: z.number(),
    downRate: z.number(),
    upRate: z.number(),
  })
  .openapi('TorrentPeer')

export const DOWNLOAD_ACTIONS = [
  'pause',
  'resume',
  /** Next in line, or last. */
  'top',
  'bottom',
  /** Read the files again and check them against the torrent. */
  'recheck',
  /** Ask the trackers for peers now. */
  'reannounce',
  'setCategory',
  /** Over the profile's refusal. */
  'importAnyway',
  /** Never this release again, and look for another. */
  'replace',
  'remove',
] as const

const Ids = z.array(z.string().min(1).max(64)).min(1).max(10_000)

export const DownloadsActInput = z
  .object({
    action: z.enum(DOWNLOAD_ACTIONS),
    /** The rows, or with `matching` every row those choices show, less `except`. */
    ids: Ids.optional(),
    matching: DownloadsMatching.optional(),
    except: z.array(z.string().min(1).max(64)).max(10_000).optional(),
    /** With `remove`: delete what's downloaded too. */
    deleteData: z.boolean().optional(),
    /** With `setCategory`. */
    category: z.string().min(1).max(40).optional(),
  })
  .openapi('DownloadsActInput')
export type DownloadAction = (typeof DOWNLOAD_ACTIONS)[number]

// ---------------------------------------------------------------- history

/** History's tabs, by the events each shows. */
export const historyFilters = {
  all: () => true,
  grabbed: (e: EventType) => e === 'grabbed',
  imported: (e: EventType) => e === 'imported',
  failed: (e: EventType) =>
    e === 'import-failed' ||
    e === 'download-failed' ||
    e === 'blocklisted' ||
    e === 'subtitle-sync-failed',
  subtitles: (e: EventType) => e.startsWith('subtitle'),
  other: (e: EventType) => e === 'deleted' || e === 'renamed',
} satisfies Record<string, (e: EventType) => boolean>
export type HistoryFilter = keyof typeof historyFilters

export const HISTORY_SORTS = ['when', 'title', 'event', 'indexer'] as const
export type HistorySort = (typeof HISTORY_SORTS)[number]
/** How far back each of History's times goes, in days. */
export const HISTORY_SINCE = { day: 1, week: 7, month: 30 } as const
const LISTED_KINDS = ['movie', 'show'] as const

const HistorySearchQuery = z.object({
  filter: z.enum(['all', 'grabbed', 'imported', 'failed', 'subtitles', 'other']).default('all'),
  /** Words the title, the release or the message has, in any order. */
  q: Words,
  kind: z.enum(LISTED_KINDS).optional(),
  indexer: Pick,
  since: z.enum(['day', 'week', 'month']).optional(),
  sort: z.enum(HISTORY_SORTS).default('when'),
  way: Way.default('down'),
  limit: Limit,
})
export type HistorySearchQuery = z.input<typeof HistorySearchQuery>

export const HistoryFound = z
  .object({
    items: z.array(HistoryEvent),
    total: count,
    all: count,
    counts: z.object({
      all: count,
      grabbed: count,
      imported: count,
      failed: count,
      subtitles: count,
      other: count,
    }),
    indexers: z.array(z.string()),
  })
  .openapi('HistoryFound')

/** History as one query asks for it, from every event: what the mock answers with. */
export function arrangeHistory<T extends z.infer<typeof HistoryEvent>>(
  all: readonly T[],
  query: z.output<typeof HistorySearchQuery>,
  now: number,
) {
  const from = query.since ? now - HISTORY_SINCE[query.since] * 86_400_000 : 0
  const matching = all.filter(
    (e) =>
      Date.parse(e.date) >= from &&
      (!query.kind || (e.show ? 'show' : 'movie') === query.kind) &&
      (!query.indexer || e.indexer === query.indexer) &&
      saysAll(`${e.title} ${e.year ?? ''} ${e.sourceTitle} ${e.message ?? ''}`, query.q),
  )
  const found = matching.filter((e) => historyFilters[query.filter](e.type))
  const by: Record<HistorySort, (a: T, b: T) => number> = {
    when: (a, b) => a.date.localeCompare(b.date),
    title: (a, b) => text(a.title, b.title),
    event: (a, b) => a.type.localeCompare(b.type),
    indexer: (a, b) => text(a.indexer, b.indexer),
  }
  return {
    items: sorted(found, by[query.sort], query.way === 'down').slice(0, query.limit),
    total: found.length,
    all: all.length,
    counts: countEach(
      historyFilters,
      matching.map((e) => e.type),
    ),
    indexers: uniq(all.map((e) => e.indexer)),
  }
}

// ---------------------------------------------------------------- the blocklist

export const BLOCKLIST_SORTS = ['when', 'title', 'reason', 'indexer'] as const
export type BlocklistSort = (typeof BLOCKLIST_SORTS)[number]

const BlocklistQuery = z.object({
  /** Words the title, the release or the reason has, in any order. */
  q: Words,
  cause: BlocklistEntry.shape.cause.optional(),
  kind: z.enum(LISTED_KINDS).optional(),
  indexer: Pick,
  sort: z.enum(BLOCKLIST_SORTS).default('when'),
  way: Way.default('down'),
  limit: Limit,
})
export type BlocklistQuery = z.input<typeof BlocklistQuery>

export const BlocklistPage = z
  .object({
    items: z.array(BlocklistEntry),
    total: count,
    all: count,
    indexers: z.array(z.string()),
  })
  .openapi('BlocklistPage')

export function arrangeBlocklist<T extends Omit<z.infer<typeof BlocklistEntry>, 'poster'>>(
  all: readonly T[],
  query: z.output<typeof BlocklistQuery>,
) {
  const found = all.filter(
    (b) =>
      (!query.cause || b.cause === query.cause) &&
      (!query.kind || (b.show ? 'show' : 'movie') === query.kind) &&
      (!query.indexer || b.indexer === query.indexer) &&
      saysAll(`${b.title ?? ''} ${b.year ?? ''} ${b.sourceTitle} ${b.reason}`, query.q),
  )
  const by: Record<BlocklistSort, (a: T, b: T) => number> = {
    when: (a, b) => a.date.localeCompare(b.date),
    title: (a, b) => text(a.title ?? a.sourceTitle, b.title ?? b.sourceTitle),
    reason: (a, b) => a.cause.localeCompare(b.cause) || text(a.reason, b.reason),
    indexer: (a, b) => text(a.indexer, b.indexer),
  }
  return {
    items: sorted(found, by[query.sort], query.way === 'down').slice(0, query.limit),
    total: found.length,
    all: all.length,
    indexers: uniq(all.map((b) => b.indexer)),
  }
}

export const BlocklistActInput = z
  .object({
    /** `search` takes them off the list and looks for each title again. */
    action: z.enum(['unblock', 'search']),
    ids: Ids,
  })
  .openapi('BlocklistActInput')

// ---------------------------------------------------------------- the routes

/** The SDK's `downloadLists`. */
export const downloadLists = {
  downloads: createRoute({
    method: 'get',
    path: `${API_PREFIX}/downloads`,
    tags: ['Downloads'],
    summary:
      'Downloads, searched, filtered and sorted: everything queued, running, seeding or blocked',
    ...access('staff'),
    request: { query: DownloadsQuery },
    responses: {
      200: json(DownloadsPage, 'The first rows, with every tab’s count'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  act: createRoute({
    method: 'post',
    path: `${API_PREFIX}/downloads/act`,
    tags: ['Downloads'],
    summary: 'Do one thing to one download or many',
    description:
      'Each row is done or skipped with a reason; one never stops the rest. `replace` blocklists the release, removes its torrent and data, and queues a search for another.',
    ...access('staff'),
    request: { ...body(DownloadsActInput) },
    responses: {
      200: json(BulkOutcome, 'Done, with what was skipped'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  peers: createRoute({
    method: 'get',
    path: `${API_PREFIX}/downloads/{id}/peers`,
    tags: ['Downloads'],
    summary: 'The peers a torrent is connected to',
    ...access('staff'),
    request: { params: IdParam },
    responses: {
      200: json(z.array(TorrentPeer), 'The peers'),
      ...errors('unauthorized', 'forbidden', 'not-found'),
    },
  }),
  history: createRoute({
    method: 'get',
    path: `${API_PREFIX}/history/search`,
    tags: ['Activity'],
    summary: 'History, searched, filtered and sorted',
    ...access('staff'),
    request: { query: HistorySearchQuery },
    responses: {
      200: json(HistoryFound, 'The first rows, with every tab’s count'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  blockEvent: createRoute({
    method: 'post',
    path: `${API_PREFIX}/history/{id}/replace`,
    tags: ['Activity'],
    summary: 'Blocklist the release an event is about, and look for another',
    ...access('staff'),
    request: { params: IdParam },
    responses: {
      ...noContent,
      ...errors('unauthorized', 'forbidden', 'not-found', 'conflict'),
    },
  }),
  blocklist: createRoute({
    method: 'get',
    path: `${API_PREFIX}/blocklist/search`,
    tags: ['Activity'],
    summary: 'The blocklist, searched, filtered and sorted',
    ...access('staff'),
    request: { query: BlocklistQuery },
    responses: {
      200: json(BlocklistPage, 'The first rows'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  blocklistAct: createRoute({
    method: 'post',
    path: `${API_PREFIX}/blocklist/act`,
    tags: ['Activity'],
    summary: 'Take releases off the blocklist, and look again if asked',
    ...access('staff'),
    request: { ...body(BlocklistActInput) },
    responses: {
      200: json(BulkOutcome, 'Done, with what was skipped'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
} as const

export type DownloadRow = z.infer<typeof DownloadRow>
export type DownloadsPage = z.infer<typeof DownloadsPage>
export type DownloadsActInput = z.input<typeof DownloadsActInput>
export type TorrentPeer = z.infer<typeof TorrentPeer>
export type HistoryFound = z.infer<typeof HistoryFound>
export type BlocklistPage = z.infer<typeof BlocklistPage>
export type BlocklistActInput = z.infer<typeof BlocklistActInput>
