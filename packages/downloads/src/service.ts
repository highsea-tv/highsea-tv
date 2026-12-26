// SPDX-License-Identifier: AGPL-3.0-only
// Downloads (checkpoint 6, ADR 0038): a grab takes a release from the last search by its guid,
// fetches it through its indexer, and hands it to the torrent engine for a movie's version. The
// monitor follows the engine's events; anything slow or that can fail runs as a job, never in the
// event handler (parent plan, Known pitfalls): the import, a refused release's replacement, and
// letting go after seeding. A download that stalls for 2 hours says so; at 3 it is blocklisted and
// replaced (activity-downloads.md). Every job checks what already happened, so it's safe to repeat.
// A show's grab (Phase 5 C1) is the same download on the show's item, with the episodes its release
// brings and the search scope it came from, saved under `shows`; its blocklist is the show's.

import { isAbsolute, join, resolve } from 'node:path'
import {
  AppError,
  type Clock,
  type EventBus,
  type Fetch,
  iso,
  type Logger,
  newId,
} from '@highsea-tv/core'
import { nextTurn, unref } from '@highsea-tv/core/timers'
import { type Db, readSetting, schema, writeSetting } from '@highsea-tv/db'
import {
  chooseReleases,
  type EpisodeReleaseView,
  type EpisodeScope,
  fetchRelease,
  type GrabbedRelease,
  type Indexers,
  type ReleaseView,
} from '@highsea-tv/indexers'
import { itemSubject, type JobQueue } from '@highsea-tv/jobs'
import type {
  EngineEvent,
  EngineState,
  Priority,
  SeedRule,
  TorrentEngine,
  TorrentSnapshot,
  TrackerStatus,
} from '@highsea-tv/torrent'
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  categoryFolder,
  createCategories,
  MANUAL_CATEGORY,
  MOVIES_CATEGORY,
  SHOWS_CATEGORY,
} from './categories.ts'
import {
  DEFAULT_DOWNLOAD_CLIENT,
  DOWNLOAD_CLIENT_KEY,
  type DownloadClientSettings,
  downloadClientSchema,
} from './settings.ts'

const { downloads, blocklist, mediaItems } = schema

export const QUEUE_TOPIC = 'queue.updated'
export const TORRENTS_TOPIC = 'torrents.updated'
export const HISTORY_TOPIC = 'history.updated'

export const DOWNLOADS_IMPORT_JOB = 'downloads.import'
export const DOWNLOADS_REPLACE_JOB = 'downloads.replace'
export const DOWNLOADS_SEARCH_JOB = 'downloads.search'
export const DOWNLOADS_SETTLE_JOB = 'downloads.settle'
export const DOWNLOADS_STALL_JOB = 'downloads.stall'

/** No data and no seeds this long is stalled; this long again and a half is replaced. */
export const STALL_MS = 2 * 60 * 60 * 1000
export const REPLACE_MS = 3 * 60 * 60 * 1000
const STALL_CHECK_EVERY_MS = 5 * 60 * 1000
/** Why a person's own blocklisting says it's there. */
const REPLACED = 'You asked for another release.'
/** Downloads whose clock starts over in one write, by the stall check. */
const RESTING_A_TURN = 200
/**
 * A downloading torrent with no peers, no seeds and no data this long shows as stalled, and goes
 * back to downloading when data comes. Transmission's `queue_stalled_minutes` defaults to 30
 * (docs/Editing-Configuration-Files.md); qBittorrent calls a torrent stalled as soon as its
 * download rate is 0 (TorrentImpl::updateState), too quick for a swarm that's still being found.
 * Only the view changes: the replacement above still counts from STALL_MS.
 */
export const STALLED_VIEW_MS = 30 * 60 * 1000

/**
 * A torrent's reason while the VPN holds every torrent: the kill switch took the engine's network
 * away (ADR 0042), and it comes back by itself when the tunnel does (HT-90).
 */
export const WAITING_FOR_VPN = 'Waiting for the VPN.'
/** The Network widget's sparkline: the last 10 minutes, a sample a second. */
const SPEED_SAMPLES = 600

/** The prototype's `TorrentState`: the engine's states, plus the ones only downloads knows. */
export type QueueState = EngineState | 'stalled' | 'importing' | 'import-blocked'

/**
 * A show's download, as the queue names it (Phase 5 C1): the show's id as the admin addresses it
 * (its TMDB id as a string), the season and the episode numbers.
 */
export type EpisodeRef = { id: string; season: number; episodes: number[] }

export type QueueItem = {
  id: string
  torrentId: string | null
  /** The movie's TMDB id, as the API addresses movies; null once it's left the library. */
  movieId: number | null
  /** A show's download: the show and the episodes it brings; null for a film's. */
  show: EpisodeRef | null
  /** The movie's or the show's. */
  title: string
  year: number | null
  release: string
  quality: string | null
  size: number
  progress: number
  downRate: number
  upRate: number
  eta: number | null
  /** As Downloads shows them; none once the torrent has gone. */
  peers: { connected: number; total: number }
  seeds: { connected: number; total: number }
  webSeeds: WebSeedSource
  ratio: number
  state: QueueState
  stateReason: string | null
}

/** Web seeds as a download's source (HT-100): the contract's `WebSeedSource`. */
export type WebSeedSource = {
  connected: number
  total: number
  hosts: string[]
  downRate: number
}

const NO_WEB_SEEDS: WebSeedSource = { connected: 0, total: 0, hosts: [], downRate: 0 }

/** A web seed's host name (`archive.org`), without a leading `www.`; the URL itself if it has none. */
export function webSeedHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

/**
 * Which web seeds are sending and how much of the rate is theirs. BEP 19 web seeds aren't peers
 * (https://www.bittorrent.org/beps/bep_0019.html), so without this a download fed by them shows
 * 0 seeds and 0 peers at full speed.
 */
export function webSeedSource(snap: Pick<TorrentSnapshot, 'webSeeds' | 'downRate'>): WebSeedSource {
  const sending = snap.webSeeds.filter((w) => w.sending)
  const rate = sending.reduce((n, w) => n + w.downRate, 0)
  return {
    connected: sending.length,
    total: snap.webSeeds.length,
    hosts: [...new Set(sending.map((w) => webSeedHost(w.url)))],
    // the seeds' meters count bytes as they stream, the torrent's as blocks land: never more
    downRate: Math.min(rate, snap.downRate),
  }
}

/** A tracker's row in the detail sheet, or a web seed's beside them (BEP 19). */
export type TrackerView = Omit<TrackerStatus, 'seeders' | 'leechers'> & {
  kind: 'tracker' | 'web-seed'
  /** A web seed's bytes per second; 0 for a tracker. */
  downRate: number
}

export type TorrentFileView = { path: string; size: number; progress: number; priority: Priority }

export type TorrentView = {
  id: string
  name: string
  infoHash: string
  movieId: number | null
  show: EpisodeRef | null
  category: string
  /** Added by hand (or from the watch folder), not grabbed for the library. */
  manual: boolean
  size: number
  downloaded: number
  uploaded: number
  progress: number
  downRate: number
  upRate: number
  eta: number | null
  peers: { connected: number; total: number }
  seeds: { connected: number; total: number }
  webSeeds: WebSeedSource
  ratio: number
  state: QueueState
  stateReason: string | null
  indexer: string | null
  quality: string | null
  addedAt: string
  completedAt: string | null
  savePath: string
  private: boolean
  files: TorrentFileView[]
  trackers: TrackerView[]
  seedingRule: SeedRule
}

export type BlocklistEntry = {
  id: string
  movieId: number | null
  /** A show's entry: the show, its episodes left empty (a show's blocklist is the show's). */
  show: EpisodeRef | null
  title: string | null
  year: number | null
  sourceTitle: string
  indexer: string | null
  quality: string | null
  reason: string
  cause: BlockCause
  date: string
}

export type GrabBestOptions<R = ReleaseView> = {
  /** When a release must wait until, or null when it may go now. */
  hold?: (release: R) => number | null
  onHold?: (until: number, release: R) => void
}

/** What downloads records in an item's history; the runtime writes it with the media package. */
export type HistoryEntry = {
  itemId: string
  type: 'grabbed' | 'blocklisted' | 'download-failed'
  sourceTitle: string
  quality: string | null
  indexer: string | null
  message: string | null
  downloadId: string
  data?: Record<string, unknown>
}

export type ImportInput = {
  downloadId: string
  itemId: string
  versionId: string | null
  /** A show's download: the episode items its release brings; `itemId` is the show. */
  episodeIds: string[] | null
  /** The torrent's content: its file, or its folder. */
  path: string
  releaseTitle: string
  quality: string | null
  indexer: string | null
  /**
   * Import anyway, after a refusal: the profile isn't asked again and a blocked file stays behind.
   */
  force: boolean
  /**
   * The owner grabbed it anyway over the profile's rejection (Search's Grab anyway): the import
   * doesn't judge its quality against the profile again.
   */
  grabbedAnyway: boolean
}

export type ImportOutcome =
  | { ok: true; transfer: 'hardlink' | 'reflink' | 'copy' | 'move' }
  /** `replace`: the release can never import (a password-protected archive): blocklist it and grab another. */
  | { ok: false; reason: string; replace?: boolean }

export type DownloadsDeps = {
  db: Db
  clock: Clock
  logger: Logger
  events: EventBus
  jobs: JobQueue
  engine: TorrentEngine
  indexers: Pick<Indexers, 'grab' | 'releases' | 'grabEpisodes' | 'episodeReleases'>
  /** A manual torrent's URL is fetched through it. */
  fetch: Fetch
  /** The movie an item is, for its tmdb id and the queue's title. */
  movie(itemId: string): { tmdbId: number; title: string; year: number | null } | null
  /** A new search for a movie's version, when the last one's releases are gone. */
  search(itemId: string, versionId: string | null): Promise<ReleaseView[]>
  /** The show an item is (Phase 5 C1), for its TMDB id and the queue's title. */
  show?(itemId: string): { tmdbId: number; title: string; year: number | null } | null
  /** The season and episode numbers of a show's episode items, in order. */
  episodeNumbers?(ids: readonly string[]): { season: number; episodes: number[] } | null
  /** A new search of a show's season or episode, judged against what it wants now. */
  searchEpisodes?(showItemId: string, scope: EpisodeScope): Promise<EpisodeReleaseView[]>
  /** The setup's downloads folder. */
  downloadsFolder(): string
  history(entry: HistoryEntry): void
  /**
   * A download was blocklisted and given up on (8b's "download failed" notification): stalled, or
   * refused by the import. Not called for a person's own Find another.
   */
  failed?(failure: DownloadFailure): void
  importer(input: ImportInput): Promise<ImportOutcome>
  /**
   * A folder the owner typed (a category's, the watch folder), absolute and inside the folders
   * highsea may write to, or it throws. The runtime passes media's `checkPath` over the data root
   * and the downloads folder; without it, any absolute path passes.
   */
  checkFolder?(path: string): string
}

export type DownloadFailure = {
  downloadId: string
  itemId: string
  releaseTitle: string
  reason: string
  /** Another release was grabbed in its place. */
  replaced: boolean
}

export type GrabInput = {
  itemId: string
  versionId: string | null
  indexerId: string
  guid: string
  /** Grab anyway: take a release the decision engine rejected, or one on the blocklist. */
  force?: boolean
}

/** A show's grab (Phase 5 C1): a release from the last search of a season or an episode. */
export type GrabEpisodesInput = {
  /** The show's item. */
  itemId: string
  scope: EpisodeScope
  indexerId: string
  guid: string
  force?: boolean
}

export type AddTorrentInput = {
  source: { torrent: Uint8Array } | { magnet: string } | { url: string }
  paused?: boolean
  /** A category for manual torrents (6b); `manual` when none is given. */
  category?: string
}

/** A torrent another client had, brought across by the qBittorrent importer (6b). */
export type AdoptTorrentInput = {
  torrent: Uint8Array
  /** Where its data already is: the other client's save path, through the owner's path mapping. */
  savePath: string
  /** `manual` or one of the owner's categories; a linked torrent may be in any. */
  category: string
  rule: SeedRule
  totals: { uploaded: number; downloaded: number; seedingMs: number }
  priorities?: Priority[]
  /** The library movie it was grabbed for, when the other program's history says so. */
  link?: { itemId: string; releaseTitle: string } | null
}

/** A blocklist entry brought across from Radarr: no guid or hash, so it matches by title. */
export type ImportedBlock = {
  itemId: string
  releaseTitle: string
  indexer: string | null
  quality: string | null
  reason: string
  date: number
}

type Row = typeof downloads.$inferSelect

/** Who or what blocklisted a release. */
export type BlockCause = (typeof blocklist.$inferSelect)['cause']

/** A download as Downloads places it: all a search, a filter or a sort asks, short of a full read. */
export type DownloadOutline = {
  /** The torrent's id; the download's own once its torrent is gone. */
  id: string
  title: string
  year: number | null
  name: string
  kind: 'movie' | 'show' | 'other'
  quality: string | null
  indexer: string | null
  state: QueueState
  size: number
  progress: number
  downRate: number
  upRate: number
  eta: number | null
  ratio: number
  addedAt: number
}

/** A row of Downloads: the torrent, and what it's for. */
export type DownloadView = Omit<TorrentView, 'files' | 'trackers'> & {
  torrentId: string | null
  downloadId: string | null
  title: string
  year: number | null
  kind: DownloadOutline['kind']
}

export type DownloadAct =
  | 'pause'
  | 'resume'
  | 'top'
  | 'bottom'
  | 'recheck'
  | 'reannounce'
  | 'setCategory'
  | 'importAnyway'
  | 'replace'
  | 'remove'

/** What an action did over many rows: those done, and why the others were left alone. */
export type ActOutcome = {
  ids: string[]
  skipped: { id: string; title: string; reason: 'not-found' | 'already' | 'by-hand' }[]
}

/** A list's tabs, by the states each shows: the contract's `queueFilters`. */
type StateFilters<F extends string> = Record<F, (state: QueueState) => boolean>

const ACTIVE = ['downloading', 'importing', 'import-blocked'] as const
/**
 * What's in the queue: the active states, and completed downloads still seeding. Written as
 * the partial index `downloads_queue` is, constants and all, so SQLite can use it
 * (https://sqlite.org/partialindex.html#queries_using_partial_indexes); with bound parameters it
 * can't, and the queue would scan every download there has ever been.
 */
const IN_QUEUE = sql`(state IN ('downloading', 'importing', 'import-blocked') OR (state = 'completed' AND torrent_id IS NOT NULL))`

export function createDownloads(deps: DownloadsDeps) {
  const { db, clock, events, engine } = deps
  const logger = deps.logger.child('downloads')
  const speeds: { at: number; down: number; up: number }[] = []

  const settings = () => readSetting(db, DOWNLOAD_CLIENT_KEY, DEFAULT_DOWNLOAD_CLIENT)
  // prepared once: Downloads asks both for each row it shows, and building the query cost most of
  // the row (https://orm.drizzle.team/docs/perf-queries#prepared-statements)
  const rowById = db
    .select()
    .from(downloads)
    .where(eq(downloads.id, sql.placeholder('id')))
    .prepare()
  const row = (id: string) => rowById.get({ id })
  const required = (id: string): Row => {
    const r = row(id)
    if (!r) throw new AppError('not-found', 'That download isn’t in the queue any more.')
    return r
  }
  const rowByTorrent = db
    .select()
    .from(downloads)
    .where(eq(downloads.torrentId, sql.placeholder('torrentId')))
    .prepare()
  const byTorrent = (torrentId: string) => rowByTorrent.get({ torrentId })
  const snapshot = (torrentId: string | null): TorrentSnapshot | null =>
    torrentId && engine.has(torrentId) ? engine.get(torrentId) : null
  const checkFolder =
    deps.checkFolder ??
    ((path: string) => {
      if (!isAbsolute(path)) throw new AppError('invalid', `${path} isn’t an absolute path.`)
      return resolve(path)
    })
  const categories = createCategories({
    db,
    clock,
    events,
    engine,
    downloadsFolder: deps.downloadsFolder,
    checkFolder,
    topic: TORRENTS_TOPIC,
  })

  function announce(opts: { queue?: string[]; torrents?: string[]; history?: boolean }) {
    if (opts.queue) events.emit({ topic: QUEUE_TOPIC, ids: opts.queue })
    if (opts.torrents) events.emit({ topic: TORRENTS_TOPIC, ids: opts.torrents })
    if (opts.history) events.emit({ topic: HISTORY_TOPIC })
  }

  function update(id: string, values: Partial<Row>) {
    db.update(downloads)
      .set({ ...values, updatedAt: clock.now() })
      .where(eq(downloads.id, id))
      .run()
  }

  /** The indexer's rule where it has one, field by field, else the global default. */
  function ruleOf(seeding: GrabbedRelease['seeding'] | null): SeedRule {
    const s = settings()
    const own = seeding && (seeding.ratio !== null || seeding.minutes !== null)
    return {
      ratio: own ? seeding.ratio : s.seedRatio,
      minutes: own ? seeding.minutes : s.seedMinutes,
      minMinutes: seeding?.minMinutes ?? null,
    }
  }

  // ------------------------------------------------------------------ the blocklist

  function isBlocked(
    itemId: string,
    release: {
      indexerId?: string | null
      guid?: string | null
      infoHash?: string | null
      title?: string | null
    },
  ): boolean {
    const byHash = release.infoHash ? eq(blocklist.infoHash, release.infoHash) : undefined
    const byGuid =
      release.guid && release.indexerId
        ? and(eq(blocklist.guid, release.guid), eq(blocklist.indexerId, release.indexerId))
        : undefined
    // an entry brought across from Radarr has neither (its API leaves the hash out): it matches by
    // the release's title, as Radarr's own blocklist does for a torrent without a hash
    const byTitle = release.title
      ? and(
          isNull(blocklist.guid),
          isNull(blocklist.infoHash),
          eq(blocklist.releaseTitle, release.title),
        )
      : undefined
    const parts = [byHash, byGuid, byTitle].filter((x) => x !== undefined)
    const match = parts.length > 1 ? or(...parts) : parts[0]
    if (!match) return false
    return !!db
      .select({ id: blocklist.id })
      .from(blocklist)
      .where(and(eq(blocklist.itemId, itemId), match))
      .get()
  }

  function addToBlocklist(d: Row, reason: string, cause: BlockCause) {
    if (isBlocked(d.itemId, d)) return
    db.insert(blocklist)
      .values({
        id: newId('blk'),
        itemId: d.itemId,
        releaseTitle: d.releaseTitle,
        indexerId: d.indexerId,
        indexerName: d.indexerName,
        guid: d.guid,
        infoHash: d.infoHash,
        quality: d.quality,
        reason,
        cause,
        date: clock.now(),
      })
      .run()
    deps.history({
      itemId: d.itemId,
      type: 'blocklisted',
      sourceTitle: d.releaseTitle,
      quality: d.quality,
      indexer: d.indexerName,
      message: reason,
      downloadId: d.id,
    })
  }

  /**
   * Takes one release off. What it once brought no longer counts as tried either: a search passes
   * over every release it has grabbed before, so an unblocked one would never come back.
   */
  function unblockOne(id: string) {
    const b = db.delete(blocklist).where(eq(blocklist.id, id)).returning().get()
    if (b?.guid && b.indexerId)
      db.update(downloads)
        .set({ guid: null })
        .where(
          and(
            eq(downloads.itemId, b.itemId),
            eq(downloads.guid, b.guid),
            eq(downloads.indexerId, b.indexerId),
            eq(downloads.state, 'failed'),
          ),
        )
        .run()
    return b
  }

  // ------------------------------------------------------------------ grabbing

  async function grab(input: GrabInput): Promise<QueueItem> {
    const movie = deps.movie(input.itemId)
    if (!movie) throw new AppError('not-found', 'That movie isn’t in the library.')
    const view = deps.indexers
      .releases(movie.tmdbId)
      .find((r) => r.indexerId === input.indexerId && r.guid === input.guid)
    if (!view)
      throw new AppError(
        'not-found',
        'That release is no longer in the search results. Search again.',
      )
    check(input, view)
    const got = await deps.indexers.grab({
      tmdbId: movie.tmdbId,
      indexerId: input.indexerId,
      guid: input.guid,
    })
    return place(input, view, got, { category: MOVIES_CATEGORY, versionId: input.versionId })
  }

  /** A show's grab: the release brings its episodes, saved under `shows`. */
  async function grabEpisodes(input: GrabEpisodesInput): Promise<QueueItem> {
    const show = deps.show?.(input.itemId)
    if (!show) throw new AppError('not-found', 'That show isn’t in the library.')
    const view = deps.indexers
      .episodeReleases(show.tmdbId, input.scope)
      .find((r) => r.indexerId === input.indexerId && r.guid === input.guid)
    if (!view)
      throw new AppError(
        'not-found',
        'That release is no longer in the search results. Search again.',
      )
    check(input, view)
    // an episode already on its way isn't grabbed twice, even with Grab anyway
    const busy = activeEpisodes(input.itemId)
    const clash = view.episodeIds.filter((id) => busy.has(id))
    if (clash.length)
      throw new AppError(
        'conflict',
        clash.length === view.episodeIds.length
          ? 'Those episodes are already downloading.'
          : 'Some of those episodes are already downloading.',
      )
    const got = await deps.indexers.grabEpisodes({
      tmdbId: show.tmdbId,
      scope: input.scope,
      indexerId: input.indexerId,
      guid: input.guid,
    })
    return place(input, view, got, {
      category: SHOWS_CATEGORY,
      versionId: null,
      episodeIds: view.episodeIds,
      scope: input.scope,
    })
  }

  /** The episode items a show's active downloads bring. */
  function activeEpisodes(showItemId: string): Set<string> {
    return new Set(
      db
        .select({ episodeIds: downloads.episodeIds })
        .from(downloads)
        .where(
          and(
            eq(downloads.itemId, showItemId),
            inArray(downloads.state, ['downloading', 'importing', 'import-blocked']),
          ),
        )
        .all()
        .flatMap((d) => d.episodeIds ?? []),
    )
  }

  function check(input: { itemId: string; guid: string; force?: boolean }, view: ReleaseView) {
    if (!input.force && !view.approved) {
      const why = view.reasons.find((r) => r.kind === 'rejected')?.message
      throw new AppError(
        'conflict',
        `That release was rejected${why ? `: ${why}` : ''}. Grab anyway takes it.`,
      )
    }
    if (!input.force && isBlocked(input.itemId, { ...view, title: view.title }))
      throw new AppError('conflict', 'That release is blocklisted. Grab anyway takes it.')
  }

  /** Hands a fetched release to the engine and records the download and its history. */
  async function place(
    input: { itemId: string; indexerId: string; guid: string; force?: boolean },
    view: ReleaseView,
    got: GrabbedRelease,
    to: {
      category: string
      versionId: string | null
      episodeIds?: string[]
      scope?: EpisodeScope
    },
  ): Promise<QueueItem> {
    const added = await engine.add({
      source: got.source,
      savePath: join(deps.downloadsFolder(), to.category),
      category: to.category,
      rule: ruleOf(got.seeding),
    })
    if (added.existing)
      throw new AppError(
        'conflict',
        byTorrent(added.id)
          ? 'That release is already downloading.'
          : 'That torrent is already in Downloads.',
      )
    if (!input.force && isBlocked(input.itemId, { infoHash: added.infoHash })) {
      await engine.remove(added.id, true)
      throw new AppError('conflict', 'That release is blocklisted. Grab anyway takes it.')
    }
    const now = clock.now()
    const id = newId('dl')
    const rejected = !view.approved
    db.insert(downloads)
      .values({
        id,
        torrentId: added.id,
        itemId: input.itemId,
        versionId: to.versionId,
        episodeIds: to.episodeIds ?? null,
        indexerId: input.indexerId,
        indexerName: view.indexer,
        guid: input.guid,
        infoHash: added.infoHash,
        releaseTitle: view.title,
        quality: view.quality,
        size: view.size ?? engine.get(added.id).size,
        release: {
          ...got.release,
          grabbedAnyway: rejected,
          ...(to.scope ? { scope: to.scope } : {}),
        },
        state: 'downloading',
        stateReason: null,
        progressAt: now,
        grabbedAt: now,
        updatedAt: now,
      })
      .run()
    deps.history({
      itemId: input.itemId,
      type: 'grabbed',
      sourceTitle: view.title,
      quality: view.quality,
      indexer: view.indexer,
      message: rejected
        ? `Grabbed anyway; the decision engine rejected it: ${
            view.reasons.find((r) => r.kind === 'rejected')?.message ?? 'no reason given'
          }`
        : null,
      downloadId: id,
      data: {
        guid: input.guid,
        infoHash: added.infoHash,
        versionId: to.versionId,
        ...(to.episodeIds ? { episodeIds: to.episodeIds } : {}),
      },
    })
    logger.info('grabbed a release', { download: id, release: view.title })
    announce({ queue: [id], torrents: [added.id], history: true })
    return queueItem(required(id))
  }

  /**
   * Grabs the best approved release left for a version: from the last search, else a new one.
   * With `hold` (8c's Wait before grabbing, for RSS and the sweep), the best release may be held
   * back until a time: then nothing is grabbed, not even a lesser release, and `onHold` hears when
   * to look again, as Radarr grabs "the single release which best matches" once the delay is up
   * (https://wiki.servarr.com/radarr/settings#how-delay-profiles-work).
   */
  async function grabBest(
    itemId: string,
    versionId: string | null,
    options: GrabBestOptions = {},
  ): Promise<QueueItem | null> {
    const movie = deps.movie(itemId)
    if (!movie) return null
    // one download per version at a time: a search job that finds something while one runs waits
    const busy = db
      .select({ id: downloads.id, versionId: downloads.versionId })
      .from(downloads)
      .where(
        and(eq(downloads.itemId, itemId), inArray(downloads.state, ['downloading', 'importing'])),
      )
      .all()
      .some((d) => d.versionId === versionId)
    if (busy) return null
    const tried = new Set(
      db
        .select({ indexerId: downloads.indexerId, guid: downloads.guid })
        .from(downloads)
        .where(eq(downloads.itemId, itemId))
        .all()
        .map((d) => `${d.indexerId}|${d.guid}`),
    )
    const usable = (r: ReleaseView) =>
      r.approved && !tried.has(`${r.indexerId}|${r.guid}`) && !isBlocked(itemId, r)
    let candidates = deps.indexers.releases(movie.tmdbId).filter(usable)
    if (!candidates.length) candidates = (await deps.search(itemId, versionId)).filter(usable)
    const best = candidates[0]
    const until = best && options.hold ? options.hold(best) : null
    if (best && until) {
      logger.info('holding a release back', { release: best.title, until })
      options.onHold?.(until, best)
      return null
    }
    for (const c of candidates) {
      try {
        return await grab({ itemId, versionId, indexerId: c.indexerId, guid: c.guid })
      } catch (e) {
        logger.warn('a replacement grab failed; trying the next release', {
          release: c.title,
          error: (e as Error).message,
        })
      }
    }
    return null
  }

  /**
   * What an automatic search of a show's season or episode grabs (Phase 5 C1): a new search, then
   * `chooseReleases` over the wanted episodes not already on their way, leaving out releases tried
   * or blocklisted. Each chosen release is grabbed; one that fails to grab is passed over.
   *
   * RSS and the sweep (HT-109): with `cached`, the scope's kept releases are used while they're
   * fresh (RSS keeps what it judged), and a new search only when there are none. With `hold`, a
   * chosen release still inside its profile's wait isn't grabbed and `onHold` hears when to look
   * again, as a film's is (8c's Wait before grabbing).
   */
  async function grabBestEpisodes(
    showItemId: string,
    scope: EpisodeScope,
    wanted: readonly string[],
    options: GrabBestOptions<EpisodeReleaseView> & { cached?: boolean } = {},
  ): Promise<QueueItem[]> {
    if (!deps.searchEpisodes || !deps.show?.(showItemId)) return []
    const busy = activeEpisodes(showItemId)
    const left = wanted.filter((id) => !busy.has(id))
    if (!left.length) return []
    const tried = new Set(
      db
        .select({ indexerId: downloads.indexerId, guid: downloads.guid })
        .from(downloads)
        .where(eq(downloads.itemId, showItemId))
        .all()
        .map((d) => `${d.indexerId}|${d.guid}`),
    )
    const usable = (r: EpisodeReleaseView) =>
      !tried.has(`${r.indexerId}|${r.guid}`) &&
      !isBlocked(showItemId, r) &&
      r.episodeIds.every((id) => !busy.has(id))
    const show = deps.show(showItemId)
    let releases =
      options.cached && show ? deps.indexers.episodeReleases(show.tmdbId, scope).filter(usable) : []
    if (!releases.some((r) => r.approved))
      releases = (await deps.searchEpisodes(showItemId, scope)).filter(usable)
    const out: QueueItem[] = []
    for (const r of chooseReleases(releases, left)) {
      const until = options.hold ? options.hold(r) : null
      if (until) {
        logger.info('holding a show’s release back', { release: r.title, until })
        options.onHold?.(until, r)
        continue
      }
      try {
        out.push(
          await grabEpisodes({ itemId: showItemId, scope, indexerId: r.indexerId, guid: r.guid }),
        )
      } catch (e) {
        logger.warn('a show’s grab failed; passing over it', {
          release: r.title,
          error: (e as Error).message,
        })
      }
    }
    return out
  }

  /** The scope a show's download came from, for its replacement's search. */
  function scopeOf(d: Row): EpisodeScope | null {
    const s = (d.release as { scope?: EpisodeScope } | null)?.scope
    return s && typeof s.season === 'number' ? s : null
  }

  /**
   * Blocklists a download's release and drops its torrent and data. One already imported keeps its
   * record, and the library its own copy of the file (a hard link, a reflink or a copy).
   */
  async function retire(d: Row, reason: string, cause: BlockCause) {
    const known = isBlocked(d.itemId, {
      indexerId: d.indexerId,
      guid: d.guid,
      infoHash: d.infoHash,
      title: d.releaseTitle,
    })
    if (!known) addToBlocklist(d, reason, cause)
    const torrentId = d.torrentId
    if (torrentId && engine.has(torrentId)) await engine.remove(torrentId, true)
    update(
      d.id,
      d.state === 'completed'
        ? { torrentId: null }
        : { state: 'failed', stateReason: reason, torrentId: null },
    )
    announce({ queue: [d.id], torrents: torrentId ? [torrentId] : undefined, history: true })
  }

  /** Looks for another release for what a download was for, and says so in history when there's none. */
  async function searchAgain(d: Row): Promise<QueueItem | null> {
    const scope = d.episodeIds ? scopeOf(d) : null
    const next = d.episodeIds
      ? scope
        ? ((await grabBestEpisodes(d.itemId, scope, d.episodeIds))[0] ?? null)
        : null
      : await grabBest(d.itemId, d.versionId)
    if (!next)
      deps.history({
        itemId: d.itemId,
        type: 'download-failed',
        sourceTitle: d.releaseTitle,
        quality: d.quality,
        indexer: d.indexerName,
        message: 'No other approved release was found. highsea will try again on the next search.',
        downloadId: d.id,
      })
    return next
  }

  /** A search a person asked for, as a job: many at once would hold the request for minutes. */
  const searchLater = (itemId: string, downloadId: string | null) =>
    deps.jobs.enqueue(
      DOWNLOADS_SEARCH_JOB,
      { itemId, downloadId },
      { dedupeKey: `search-again:${downloadId ?? itemId}` },
    )

  /** Blocklists a download's release, drops its torrent and data, and grabs another. */
  async function replace(d: Row, reason: string, cause: BlockCause): Promise<QueueItem | null> {
    if (d.state === 'failed' || d.state === 'completed') return null
    await retire(d, reason, cause)
    const next = await searchAgain(d)
    if (cause !== 'you')
      try {
        deps.failed?.({
          downloadId: d.id,
          itemId: d.itemId,
          releaseTitle: d.releaseTitle,
          reason,
          replaced: next !== null,
        })
      } catch (e) {
        logger.warn('a failure listener failed', { download: d.id, error: (e as Error).message })
      }
    return next
  }

  // ------------------------------------------------------------------ views

  function stalled(d: Row, snap: TorrentSnapshot | null, now = clock.now()): boolean {
    if (d.state !== 'downloading' || snap?.state !== 'downloading') return false
    const last = Math.max(d.progressAt, snap.lastDataAt ?? 0)
    return snap.seeds.connected === 0 && now - last >= STALL_MS
  }

  /**
   * How long a downloading torrent has had nothing: no peer or seed connected, no data, not since
   * it last started. Null while something is connected or data came within STALLED_VIEW_MS.
   */
  function idleFor(d: Row | undefined, snap: TorrentSnapshot, now = clock.now()): number | null {
    if (snap.state !== 'downloading') return null
    if (snap.peers.connected > 0 || snap.seeds.connected > 0) return null
    const since = Math.max(
      snap.downloadingSince ?? now,
      snap.lastDataAt ?? 0,
      d?.state === 'downloading' ? d.progressAt : 0,
    )
    const idle = now - since
    return idle >= STALLED_VIEW_MS ? idle : null
  }

  const spanOf = (ms: number) => {
    const minutes = Math.floor(ms / 60_000)
    if (minutes < 120) return `${minutes} minutes`
    return `${Math.floor(minutes / 60)} hours`
  }

  /** Why a stalled torrent waits, from what its trackers and web seeds said. */
  function stalledReason(d: Row | undefined, snap: TorrentSnapshot, idle: number): string {
    const span = spanOf(idle)
    const trackers = snap.trackers
    const web = snap.webSeeds
    const failing = trackers.filter((t) => t.status === 'error')
    let why: string
    if (web.length > 0 && web.every((w) => w.status === 'error'))
      why = `No peers or data for ${span}, and its web seeds don’t answer: ${web[0]?.message ?? 'no reason given'}`
    else if (trackers.length > 0 && failing.length === trackers.length && web.length === 0)
      why = `No peers or data for ${span}. No tracker answers: ${failing[0]?.message ?? 'no reason given'}`
    else if (trackers.some((t) => t.status === 'working') && web.length === 0)
      why = `No peers or data for ${span}. The trackers answer but know no one sharing it, and it has no web seeds.`
    else if (trackers.length === 0 && web.length === 0)
      why = `No peers or data for ${span}. It has no trackers or web seeds, so peers can only come from the DHT.`
    else why = `No peers or data for ${span}.`
    if (!why.endsWith('.')) why += '.'
    if (d?.state === 'downloading')
      why += stalled(d, snap)
        ? ' highsea will search for another release at 3 hours.'
        : ' If nothing comes, highsea searches for another release at 3 hours.'
    return why
  }

  function stateOf(
    d: Row | undefined,
    snap: TorrentSnapshot | null,
  ): {
    state: QueueState
    reason: string | null
  } {
    if (d?.state === 'importing') return { state: 'importing', reason: null }
    if (d?.state === 'import-blocked') return { state: 'import-blocked', reason: d.stateReason }
    if (d?.state === 'failed') return { state: 'error', reason: d.stateReason }
    if (!snap) return { state: 'completed', reason: null }
    // the VPN holds every torrent: nothing is stalled, it's waiting for the tunnel
    // `up()`, not `status()`: this runs once per torrent in the lists (HT-180)
    if ((snap.state === 'downloading' || snap.state === 'queued') && !engine.up())
      return { state: snap.state, reason: WAITING_FOR_VPN }
    const idle = idleFor(d, snap)
    if (idle !== null) return { state: 'stalled', reason: stalledReason(d, snap, idle) }
    if (d && stalled(d, snap))
      return {
        state: 'stalled',
        reason: 'No seeds for 2 hours. highsea will search for another release at 3 hours.',
      }
    return { state: snap.state, reason: snap.message }
  }

  /** The movie or show a download is for, as the queue, Downloads and the blocklist name it. */
  function titleOf(
    itemId: string,
    episodeIds: readonly string[] | null,
  ): {
    movieId: number | null
    show: EpisodeRef | null
    title: string | null
    year: number | null
  } {
    if (episodeIds) {
      const show = deps.show?.(itemId)
      const numbers = deps.episodeNumbers?.(episodeIds)
      if (!show) return { movieId: null, show: null, title: null, year: null }
      return {
        movieId: null,
        show: {
          id: String(show.tmdbId),
          season: numbers?.season ?? 0,
          episodes: numbers?.episodes ?? [],
        },
        title: show.title,
        year: show.year,
      }
    }
    const movie = deps.movie(itemId)
    return {
      movieId: movie?.tmdbId ?? null,
      show: null,
      title: movie?.title ?? null,
      year: movie?.year ?? null,
    }
  }

  /**
   * The state the lists show for a torrent, without its full snapshot unless it's downloading: only
   * then can it be stalled, which its peers and trackers say. The rest is as `stateOf` has it.
   */
  function glanceState(
    d: Pick<Row, 'id' | 'state'> | undefined,
    torrentId: string | null,
    engineState: EngineState | undefined,
    full: (id: string) => Row | undefined = row,
  ): QueueState {
    if (d?.state === 'importing' || d?.state === 'import-blocked') return d.state
    if (d?.state === 'failed') return 'error'
    if (!engineState || !torrentId) return 'completed'
    if (engineState !== 'downloading') return engineState
    return stateOf(d ? full(d.id) : undefined, snapshot(torrentId)).state
  }

  /**
   * Each torrent's download as Downloads reads it, in one query: a completed one no longer says
   * anything about its torrent.
   */
  function linked(): Map<string, Pick<Row, 'id' | 'state'>> {
    const out = new Map<string, Pick<Row, 'id' | 'state'>>()
    const found = db
      .select({ id: downloads.id, state: downloads.state, torrentId: downloads.torrentId })
      .from(downloads)
      .where(isNotNull(downloads.torrentId))
      .all()
    for (const d of found) if (d.torrentId && d.state !== 'completed') out.set(d.torrentId, d)
    return out
  }

  /** The filters' names, and a count of none for each. */
  function countsOf<F extends string>(filters: StateFilters<F>) {
    const names = Object.keys(filters) as F[]
    return { names, counts: Object.fromEntries(names.map((f) => [f, 0])) as Record<F, number> }
  }

  /**
   * The queue, newest first: how many each filter holds, the rate over all of it, and only the rows
   * `wants` asks for, by filter and place in it. The rest are counted from their state alone, so a
   * queue of thousands costs little more than one of ten. The rows it reads in full come in one
   * query, not one each: the dashboard's Queue asks this every second while anything downloads.
   */
  function walkQueue<F extends string>(
    filters: StateFilters<F>,
    wants: (filter: F, place: number) => boolean,
  ): { counts: Record<F, number>; downRate: number; items: QueueItem[] } {
    const live = new Map(engine.glance().map((g) => [g.id, g]))
    const { names, counts } = countsOf(filters)
    const wanted: string[] = []
    let downRate = 0
    const found = db
      .select({ id: downloads.id, torrentId: downloads.torrentId, state: downloads.state })
      .from(downloads)
      .where(IN_QUEUE)
      .orderBy(desc(downloads.grabbedAt))
      .all()
    const engineState = (d: { torrentId: string | null }) =>
      d.torrentId ? live.get(d.torrentId) : undefined
    const full = new Map<string, Row>()
    const read = (ids: string[]) => {
      if (!ids.length) return
      for (const d of db.select().from(downloads).where(inArray(downloads.id, ids)).all())
        full.set(d.id, d)
    }
    // what's downloading is read in full to tell a stalled one (`glanceState`)
    read(found.filter((d) => engineState(d)?.state === 'downloading').map((d) => d.id))
    for (const d of found) {
      const torrent = engineState(d)
      downRate += torrent?.downRate ?? 0
      const state = glanceState(d, d.torrentId, torrent?.state, (id) => full.get(id))
      let want = false
      for (const f of names)
        if (filters[f](state)) {
          counts[f]++
          if (wants(f, counts[f])) want = true
        }
      if (want) wanted.push(d.id)
    }
    read(wanted.filter((id) => !full.has(id)))
    const items = wanted.flatMap((id) => {
      const d = full.get(id)
      return d ? [queueItem(d)] : []
    })
    return { counts, downRate, items }
  }

  function queueItem(d: Row): QueueItem {
    const snap = snapshot(d.torrentId)
    const of = titleOf(d.itemId, d.episodeIds)
    const { state, reason } = stateOf(d, snap)
    return {
      id: d.id,
      torrentId: snap ? d.torrentId : null,
      movieId: of.movieId,
      show: of.show,
      title: of.title ?? d.releaseTitle,
      year: of.year,
      release: d.releaseTitle,
      quality: d.quality,
      size: snap?.size || d.size,
      progress: snap?.progress ?? (d.state === 'completed' ? 1 : 0),
      downRate: snap?.downRate ?? 0,
      upRate: snap?.upRate ?? 0,
      eta: state === 'stalled' ? null : (snap?.eta ?? null),
      peers: snap ? { ...snap.peers } : { connected: 0, total: 0 },
      seeds: snap ? { ...snap.seeds } : { connected: 0, total: 0 },
      webSeeds: snap ? webSeedSource(snap) : NO_WEB_SEEDS,
      ratio: snap?.ratio ?? 0,
      state,
      stateReason: reason,
    }
  }

  function torrentView(
    snap: TorrentSnapshot,
    d = byTorrent(snap.id),
    of = d ? titleOf(d.itemId, d.episodeIds) : null,
  ): TorrentView {
    const { state, reason } = stateOf(d?.state === 'completed' ? undefined : d, snap)
    return {
      id: snap.id,
      name: snap.name,
      infoHash: snap.infoHash,
      movieId: of?.movieId ?? null,
      show: of?.show ?? null,
      category: snap.category,
      manual: snap.manual,
      size: snap.size,
      downloaded: snap.downloaded,
      uploaded: snap.uploaded,
      progress: snap.progress,
      downRate: snap.downRate,
      upRate: snap.upRate,
      eta: state === 'stalled' ? null : snap.eta,
      peers: snap.peers,
      seeds: snap.seeds,
      webSeeds: webSeedSource(snap),
      ratio: snap.ratio,
      state,
      stateReason: reason,
      indexer: d?.indexerName ?? null,
      quality: d?.quality ?? null,
      addedAt: iso(snap.addedAt),
      completedAt: snap.completedAt ? iso(snap.completedAt) : null,
      savePath: snap.savePath,
      private: snap.private,
      files: snap.files.map((f) => ({
        path: f.path,
        size: f.size,
        progress: f.progress,
        priority: f.priority,
      })),
      trackers: [
        ...snap.trackers.map(({ url, status, peers, message }) => ({
          url,
          kind: 'tracker' as const,
          status,
          peers,
          message,
          downRate: 0,
        })),
        ...snap.webSeeds.map(({ url, status, message, downRate }) => ({
          url,
          kind: 'web-seed' as const,
          status,
          peers: 0,
          message,
          downRate,
        })),
      ],
      seedingRule: snap.rule,
    }
  }

  // ------------------------------------------------------------------ jobs

  async function runImport(downloadId: string, force: boolean) {
    const d = row(downloadId)
    if (d?.state !== 'importing') return
    const snap = snapshot(d.torrentId)
    if (!snap) {
      update(d.id, { state: 'import-blocked', stateReason: 'The download’s files are gone.' })
      announce({ queue: [d.id] })
      return
    }
    let outcome: ImportOutcome
    try {
      outcome = await deps.importer({
        downloadId: d.id,
        itemId: d.itemId,
        versionId: d.versionId,
        episodeIds: d.episodeIds,
        path: join(snap.savePath, snap.name),
        releaseTitle: d.releaseTitle,
        quality: d.quality,
        indexer: d.indexerName,
        force,
        grabbedAnyway: (d.release as { grabbedAnyway?: boolean } | null)?.grabbedAnyway === true,
      })
    } catch (e) {
      outcome = { ok: false, reason: (e as Error).message }
    }
    if (!outcome.ok && outcome.replace) {
      logger.warn('a release can’t be imported; replacing it', {
        download: d.id,
        reason: outcome.reason,
      })
      await replace(d, outcome.reason, 'import')
      return
    }
    if (!outcome.ok) {
      update(d.id, { state: 'import-blocked', stateReason: outcome.reason })
      logger.warn('an import was blocked', { download: d.id, reason: outcome.reason })
      announce({ queue: [d.id], torrents: [snap.id], history: true })
      return
    }
    update(d.id, {
      state: 'completed',
      stateReason: null,
      importedAt: clock.now(),
      transfer: outcome.transfer,
    })
    announce({ queue: [d.id], torrents: [snap.id], history: true })
    await settle(snap.id)
  }

  /**
   * Lets go of a library torrent when it's done with: as soon as its import moved the files, or
   * once its seeding rules are met, with its data (the library has its own link or copy).
   */
  async function settle(torrentId: string) {
    const d = byTorrent(torrentId)
    if (d?.state !== 'completed' || !engine.has(torrentId)) return
    const snap = engine.get(torrentId)
    const moved = d.transfer === 'move'
    if (!moved && snap.state !== 'completed') return
    await engine.remove(torrentId, true)
    logger.info(moved ? 'removed a moved download' : 'removed a torrent after seeding', {
      download: d.id,
    })
    announce({ queue: [d.id], torrents: [torrentId] })
  }

  /** Torrents last shown as stalled, so the view is pushed when one starts or stops waiting. */
  let shownStalled = new Set<string>()

  async function checkStalls() {
    const now = clock.now()
    // while the VPN holds the network, nothing can stall: the clock waits with the torrents
    const up = engine.up()
    // only what's downloading can stall, a few at once: the rest, which may be thousands waiting
    // their turn, aren't read in full or written one by one
    const downloading = new Set(
      engine
        .glance()
        .filter((t) => up && t.state === 'downloading')
        .map((t) => t.id),
    )
    const waiting = new Set(
      [...downloading].filter((id) => idleFor(byTorrent(id), engine.get(id), now) !== null),
    )
    const changed = [...waiting, ...shownStalled].filter(
      (id) => waiting.has(id) !== shownStalled.has(id),
    )
    shownStalled = waiting
    if (changed.length > 0) {
      const queue = changed.map((id) => byTorrent(id)?.id).filter((x): x is string => !!x)
      announce({ queue, torrents: changed })
    }
    const active = db
      .select({ id: downloads.id, torrentId: downloads.torrentId })
      .from(downloads)
      .where(and(eq(downloads.state, 'downloading'), isNotNull(downloads.torrentId)))
      .all()
    // a torrent that isn't trying (queued, paused, checking, or the network down) isn't stalling:
    // its clock starts over, some hundreds of them a write, with requests in between
    const resting = active.filter(
      (d) => d.torrentId && !downloading.has(d.torrentId) && engine.has(d.torrentId),
    )
    for (let i = 0; i < resting.length; i += RESTING_A_TURN) {
      await nextTurn()
      const ids = resting.slice(i, i + RESTING_A_TURN).map((d) => d.id)
      db.update(downloads)
        .set({ progressAt: now, updatedAt: now })
        .where(
          and(
            // one that finished in between is left as it is
            eq(downloads.state, 'downloading'),
            // one bound value however many there are (https://www.sqlite.org/json1.html#jeach)
            sql`${downloads.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
          ),
        )
        .run()
    }
    for (const { id, torrentId } of active) {
      if (!torrentId || !downloading.has(torrentId)) continue
      await nextTurn()
      // read again: replacing the one before took a while
      const d = row(id)
      const snap = snapshot(torrentId)
      if (d?.state !== 'downloading' || snap?.state !== 'downloading') continue
      if ((snap.lastDataAt ?? 0) > d.progressAt || snap.seeds.connected > 0) {
        update(d.id, { progressAt: Math.max(snap.lastDataAt ?? 0, now) })
        continue
      }
      const idle = now - d.progressAt
      if (idle >= REPLACE_MS) {
        logger.info('replacing a stalled download', { download: d.id })
        await replace(d, 'No seeds for 3 hours.', 'stalled')
      } else if (idle >= STALL_MS) announce({ queue: [d.id], torrents: [snap.id] })
    }
  }

  // ------------------------------------------------------------------ the engine's events

  function onEngineEvent(e: EngineEvent) {
    switch (e.type) {
      case 'changed': {
        // `torrents.updated` alone: this comes every second while anything downloads, and as
        // `queue.updated` too it had everything that follows the queue's own steps (Needs you,
        // Downloads this week, Health, Wanted) ask again each time for an answer it can't change
        if (e.ids.length) announce({ torrents: e.ids })
        return
      }
      case 'finished': {
        const d = byTorrent(e.id)
        if (d?.state !== 'downloading') return
        update(d.id, { state: 'importing', stateReason: null })
        deps.jobs.enqueue(
          DOWNLOADS_IMPORT_JOB,
          { downloadId: d.id, force: false },
          { dedupeKey: `import:${d.id}` },
        )
        announce({ queue: [d.id] })
        return
      }
      case 'refused':
        // the row may not be written yet when a .torrent is refused as it's added
        deps.jobs.enqueue(
          DOWNLOADS_REPLACE_JOB,
          { torrentId: e.id, reason: e.reason },
          { dedupeKey: `replace:${e.id}` },
        )
        return
      case 'seeded':
        deps.jobs.enqueue(
          DOWNLOADS_SETTLE_JOB,
          { torrentId: e.id },
          { dedupeKey: `settle:${e.id}` },
        )
        return
      case 'network': {
        // the VPN let go or took back the network: each download's reason changes, and the stall
        // clock starts again from now, so an outage never counts as no seeds
        if (e.up)
          db.update(downloads)
            .set({ progressAt: clock.now() })
            .where(eq(downloads.state, 'downloading'))
            .run()
        const mine = db
          .select({ id: downloads.id })
          .from(downloads)
          .where(inArray(downloads.state, [...ACTIVE]))
          .all()
          .map((r) => r.id)
        if (mine.length) announce({ queue: mine })
        return
      }
      default:
        return
    }
  }

  function sample() {
    const s = engine.status()
    speeds.push({ at: clock.now(), down: s.downRate, up: s.upRate })
    if (speeds.length > SPEED_SAMPLES) speeds.shift()
  }

  /** The watch folder inside the folders highsea may write to, and a category it can add to. */
  function checkWatch(s: DownloadClientSettings) {
    const typed = s.watchFolder?.trim()
    let watchFolder: string | null = null
    if (typed)
      try {
        watchFolder = checkFolder(typed)
      } catch {
        throw new AppError(
          'invalid',
          `${typed} isn’t inside the data folder or the downloads folder.`,
          { field: 'watchFolder' },
        )
      }
    if (s.watchCategory === MOVIES_CATEGORY || !categoryFolder(db, '', s.watchCategory))
      throw new AppError('invalid', 'Choose one of your categories, or manual.', {
        field: 'watchCategory',
      })
    return { watchFolder, watchCategory: s.watchCategory }
  }

  function applySettings(s: DownloadClientSettings) {
    engine.setLimits({
      downloadRate: s.downloadRate,
      uploadRate: s.uploadRate,
      maxActive: s.maxActive,
    })
    // 6b: encryption and uTP for new connections, and the router's mapping when the UPnP switch
    // moved
    engine.setEncryption(s.encryption)
    engine.setUtp(s.utp)
    void engine.refreshPortMapping()
  }

  return {
    defineJobs() {
      deps.jobs.define({
        type: DOWNLOADS_IMPORT_JOB,
        payload: z.object({ downloadId: z.string(), force: z.boolean() }),
        subject: ({ downloadId }) => {
          const d = db
            .select({ itemId: downloads.itemId })
            .from(downloads)
            .where(eq(downloads.id, downloadId))
            .get()
          return d ? itemSubject(db, d.itemId) : null
        },
        attempts: 3,
        timeoutMs: 60 * 60 * 1000,
        run: ({ downloadId, force }) => runImport(downloadId, force),
      })
      deps.jobs.define({
        type: DOWNLOADS_REPLACE_JOB,
        payload: z.object({ torrentId: z.string(), reason: z.string() }),
        attempts: 3,
        async run({ torrentId, reason }) {
          const d = byTorrent(torrentId)
          if (d) await replace(d, reason, 'failed')
        },
      })
      deps.jobs.define({
        type: DOWNLOADS_SEARCH_JOB,
        payload: z.object({ itemId: z.string(), downloadId: z.string().nullable() }),
        subject: ({ itemId }) => itemSubject(db, itemId),
        attempts: 3,
        async run({ itemId, downloadId }) {
          const d = downloadId ? row(downloadId) : undefined
          if (d) await searchAgain(d)
          else await grabBest(itemId, null)
        },
      })
      deps.jobs.define({
        type: DOWNLOADS_SETTLE_JOB,
        payload: z.object({ torrentId: z.string() }),
        attempts: 3,
        run: ({ torrentId }) => settle(torrentId),
      })
      deps.jobs.define({
        type: DOWNLOADS_STALL_JOB,
        payload: z.object({}),
        attempts: 2,
        run: () => checkStalls(),
      })
    },

    schedule() {
      deps.jobs.schedule(DOWNLOADS_STALL_JOB, STALL_CHECK_EVERY_MS)
    },

    /**
     * Applies the saved settings, picks up what a restart left half done, and samples the rates
     * for the Network widget. Returns the stop function.
     */
    start(): () => void {
      applySettings(settings())
      // an import that was running when the server stopped runs again (the job checks itself)
      for (const d of db
        .select({ id: downloads.id })
        .from(downloads)
        .where(eq(downloads.state, 'importing'))
        .all())
        deps.jobs.enqueue(
          DOWNLOADS_IMPORT_JOB,
          { downloadId: d.id, force: false },
          { dedupeKey: `import:${d.id}` },
        )
      // the clock restarts for downloads that were waiting when the server stopped
      db.update(downloads)
        .set({ progressAt: clock.now() })
        .where(and(eq(downloads.state, 'downloading'), lt(downloads.progressAt, clock.now())))
        .run()
      const timer = setInterval(sample, 1000)
      unref(timer)
      return () => clearInterval(timer)
    },

    onEngineEvent,
    grab,
    grabBest,
    grabEpisodes,
    grabBestEpisodes,
    /** The episode items a show's downloads in the queue bring. */
    activeEpisodes,
    isBlocked,

    // -------------------------------------------------------------- the queue

    queue(): QueueItem[] {
      return db
        .select()
        .from(downloads)
        .where(IN_QUEUE)
        .orderBy(desc(downloads.grabbedAt))
        .all()
        .map(queueItem)
    },

    /** The queue at a glance, for the dashboard: the first `limit` rows of each filter. */
    queueSummary<F extends string>(filters: StateFilters<F>, limit: number) {
      return walkQueue(filters, (_, n) => n <= limit)
    },

    /** One item's rows of the queue, those still seeding included, for A6's In the queue card. */
    queueFor(itemId: string): QueueItem[] {
      return db
        .select()
        .from(downloads)
        .where(and(eq(downloads.itemId, itemId), IN_QUEUE))
        .orderBy(desc(downloads.grabbedAt))
        .all()
        .map(queueItem)
    },

    pause(id: string): QueueItem {
      const d = required(id)
      if (d.torrentId && engine.has(d.torrentId)) engine.pause(d.torrentId)
      update(d.id, { progressAt: clock.now() })
      announce({ queue: [id], torrents: d.torrentId ? [d.torrentId] : undefined })
      return queueItem(required(id))
    },

    resume(id: string): QueueItem {
      const d = required(id)
      if (d.torrentId && engine.has(d.torrentId)) engine.resume(d.torrentId)
      update(d.id, { progressAt: clock.now() })
      announce({ queue: [id], torrents: d.torrentId ? [d.torrentId] : undefined })
      return queueItem(required(id))
    },

    /** Remove from the queue: the download stops and its data goes; the movie stays monitored. */
    async remove(id: string, options: { deleteData: boolean; blocklist: boolean }) {
      const d = required(id)
      if (options.blocklist) addToBlocklist(d, 'Removed from the queue and blocklisted.', 'you')
      const torrentId = d.torrentId
      if (torrentId && engine.has(torrentId)) await engine.remove(torrentId, options.deleteData)
      if (d.state !== 'completed')
        update(d.id, { state: 'failed', stateReason: 'Removed from the queue.', torrentId: null })
      announce({ queue: [id], torrents: torrentId ? [torrentId] : undefined, history: true })
    },

    /** Import anyway: over the profile's refusal, and without a blocked file. */
    forceImport(id: string): QueueItem {
      const d = required(id)
      if (d.state !== 'import-blocked')
        throw new AppError('conflict', 'Only a blocked import can be forced.')
      update(d.id, { state: 'importing', stateReason: null })
      deps.jobs.enqueue(
        DOWNLOADS_IMPORT_JOB,
        { downloadId: d.id, force: true },
        { dedupeKey: `import:${d.id}:force` },
      )
      announce({ queue: [id] })
      return queueItem(required(id))
    },

    /** Find another / Replace: blocklist and grab the best remaining release, in one step. */
    async searchAlternative(id: string, given?: string): Promise<{ replaced: QueueItem | null }> {
      const d = required(id)
      if (d.state === 'completed' || d.state === 'failed')
        throw new AppError('conflict', 'That download has already finished.')
      const reason = given?.trim() || d.stateReason || REPLACED
      return { replaced: await replace(d, reason, 'you') }
    },

    // -------------------------------------------------------------- Downloads (A8)

    torrents(): TorrentView[] {
      return engine.list().map((snap) => torrentView(snap))
    },

    /**
     * Everything Downloads lists, in the engine's queue order: every torrent, then what's left of a
     * download whose torrent is gone (an import that was refused). One query and no full reads but
     * for what's downloading, so placing thousands costs little more than ten.
     */
    outlines(): DownloadOutline[] {
      const found = db
        .select({
          id: downloads.id,
          torrentId: downloads.torrentId,
          state: downloads.state,
          quality: downloads.quality,
          indexer: downloads.indexerName,
          release: downloads.releaseTitle,
          size: downloads.size,
          grabbedAt: downloads.grabbedAt,
          ofShow: sql<number>`${downloads.episodeIds} IS NOT NULL`,
          title: mediaItems.title,
          year: mediaItems.year,
        })
        .from(downloads)
        .innerJoin(mediaItems, eq(mediaItems.id, downloads.itemId))
        .where(IN_QUEUE)
        .all()
      const byId = new Map<string, (typeof found)[number]>()
      for (const d of found) if (d.torrentId && !byId.has(d.torrentId)) byId.set(d.torrentId, d)
      const out: DownloadOutline[] = []
      const live = new Set<string>()
      for (const g of engine.outline()) {
        live.add(g.id)
        const d = byId.get(g.id)
        const state = glanceState(d?.state === 'completed' ? undefined : d, g.id, g.state)
        out.push({
          id: g.id,
          title: d?.title ?? g.name,
          year: d?.year ?? null,
          name: g.name,
          kind: d ? (d.ofShow ? 'show' : 'movie') : 'other',
          quality: d?.quality ?? null,
          indexer: d?.indexer ?? null,
          state,
          size: g.size || d?.size || 0,
          progress: g.progress,
          downRate: g.downRate,
          upRate: g.upRate,
          eta: state === 'stalled' ? null : g.eta,
          ratio: g.ratio,
          addedAt: g.addedAt,
        })
      }
      for (const d of found) {
        if (d.torrentId && live.has(d.torrentId)) continue
        out.push({
          id: d.id,
          title: d.title,
          year: d.year,
          name: d.release,
          kind: d.ofShow ? 'show' : 'movie',
          quality: d.quality,
          indexer: d.indexer,
          state: glanceState(d, null, undefined),
          size: d.size,
          progress: 0,
          downRate: 0,
          upRate: 0,
          eta: null,
          ratio: 0,
          addedAt: d.grabbedAt,
        })
      }
      return out
    },

    /** Rows of Downloads in full, by their outlines' ids; one gone since is left out. */
    views(ids: readonly string[]): DownloadView[] {
      return ids.flatMap((id): DownloadView[] => {
        const torrent = engine.has(id)
        const d = torrent ? byTorrent(id) : row(id)
        if (!torrent && !d) return []
        const of = d ? titleOf(d.itemId, d.episodeIds) : null
        const about = {
          downloadId: d?.id ?? null,
          year: of?.year ?? null,
          kind: d ? (d.episodeIds ? ('show' as const) : ('movie' as const)) : ('other' as const),
        }
        if (torrent) {
          const { files: _, trackers: __, ...view } = torrentView(engine.get(id), d, of)
          return [{ ...view, ...about, torrentId: id, title: of?.title ?? view.name }]
        }
        if (!d) return []
        const { state, reason } = stateOf(d, null)
        return [
          {
            ...about,
            id: d.id,
            torrentId: null,
            title: of?.title ?? d.releaseTitle,
            name: d.releaseTitle,
            infoHash: d.infoHash,
            movieId: of?.movieId ?? null,
            show: of?.show ?? null,
            category: d.episodeIds ? SHOWS_CATEGORY : MOVIES_CATEGORY,
            manual: false,
            size: d.size,
            downloaded: 0,
            uploaded: 0,
            progress: 0,
            downRate: 0,
            upRate: 0,
            eta: null,
            peers: { connected: 0, total: 0 },
            seeds: { connected: 0, total: 0 },
            webSeeds: NO_WEB_SEEDS,
            ratio: 0,
            state,
            stateReason: reason,
            indexer: d.indexerName,
            quality: d.quality,
            addedAt: iso(d.grabbedAt),
            completedAt: null,
            savePath: '',
            private: false,
            seedingRule: { ratio: null, minutes: null, minMinutes: null },
          },
        ]
      })
    },

    /**
     * One action over the rows a person picked, each done or skipped. The thread is let go between
     * rows, since each one writes and the queue is worked out again; what follows them hears once.
     */
    async act(
      action: DownloadAct,
      ids: readonly string[],
      options: { deleteData?: boolean; category?: string } = {},
    ): Promise<ActOutcome> {
      const category = options.category ?? ''
      if (action === 'setCategory' && !categoryFolder(db, deps.downloadsFolder(), category))
        throw new AppError('invalid', `There’s no category named ${category}.`, {
          field: 'category',
        })
      const done: ActOutcome['ids'] = []
      const skipped: ActOutcome['skipped'] = []
      const queue: string[] = []
      const touched: string[] = []
      for (const id of new Set(ids)) {
        await nextTurn()
        const torrent = engine.has(id)
        const d = torrent ? byTorrent(id) : row(id)
        const skip = (reason: ActOutcome['skipped'][number]['reason']) =>
          skipped.push({
            id,
            title: torrent ? engine.get(id).name : (d?.releaseTitle ?? id),
            reason,
          })
        if ((!torrent && !d) || (!torrent && d?.state === 'failed')) {
          skip('not-found')
          continue
        }
        if (action === 'importAnyway') {
          if (d?.state !== 'import-blocked') {
            skip('already')
            continue
          }
          this.forceImport(d.id)
        } else if (action === 'replace') {
          if (!d) {
            skip('by-hand')
            continue
          }
          await retire(d, d.stateReason || REPLACED, 'you')
          searchLater(d.itemId, d.id)
        } else if (action === 'remove') {
          if (torrent) await engine.remove(id, options.deleteData ?? false)
          if (d && d.state !== 'completed')
            update(d.id, {
              state: 'failed',
              stateReason: 'Removed from Downloads.',
              torrentId: null,
            })
        } else {
          // the rest are the torrent's own
          if (!torrent) {
            skip('not-found')
            continue
          }
          const { state } = engine.get(id)
          const halted = state === 'paused' || state === 'error'
          if (
            (action === 'pause' && halted) ||
            (action === 'resume' && !halted) ||
            (action === 'recheck' && state === 'checking') ||
            (action === 'reannounce' && halted)
          ) {
            skip('already')
            continue
          }
          if (action === 'pause') engine.pause(id)
          else if (action === 'resume') engine.resume(id)
          else if (action === 'recheck') engine.recheck(id)
          else if (action === 'reannounce') engine.reannounce(id)
          else if (action === 'setCategory') engine.setCategory(id, category)
          // a person's pause isn't a stall: its clock starts over
          if (d && (action === 'pause' || action === 'resume'))
            update(d.id, { progressAt: clock.now() })
        }
        done.push(id)
        if (torrent) touched.push(id)
        if (d) queue.push(d.id)
      }
      if (action === 'top' || action === 'bottom') engine.move(done, action)
      if (done.length) announce({ queue, torrents: touched })
      return { ids: done, skipped }
    },

    /** The peers a torrent is connected to. */
    peers: (id: string) => engine.peers(id).map(({ flags: _, ...peer }) => peer),

    /** Blocklists the release a download brought, imported or not, and looks for another. */
    async replaceDownload(downloadId: string) {
      const d = row(downloadId)
      if (!d) throw new AppError('not-found', 'That download isn’t in the list any more.')
      await retire(d, REPLACED, 'you')
      searchLater(d.itemId, d.id)
    },

    /** How many torrents download and how many seed, as `torrents()` shows them. */
    counts(): { downloads: number; seeding: number } {
      const out = { downloads: 0, seeding: 0 }
      const downloadOf = linked()
      for (const g of engine.glance()) {
        // whatever else it's called in the lists, only a torrent doing one of these counts
        if (g.state !== 'downloading' && g.state !== 'seeding') continue
        const state = glanceState(downloadOf.get(g.id), g.id, g.state)
        if (state === 'downloading') out.downloads++
        else if (state === 'seeding') out.seeding++
      }
      return out
    },

    torrent(id: string): TorrentView {
      return torrentView(engine.get(id))
    },

    /** Add torrent: a magnet, a `.torrent`, or its URL. Manual torrents aren't imported. */
    async add(input: AddTorrentInput): Promise<TorrentView> {
      const category = input.category ?? MANUAL_CATEGORY
      if (category === MOVIES_CATEGORY)
        throw new AppError(
          'invalid',
          'movies is for the library’s grabs. Choose another category.',
          {
            field: 'category',
          },
        )
      const savePath = categoryFolder(db, deps.downloadsFolder(), category)
      if (!savePath)
        throw new AppError('invalid', `There’s no category named ${category}.`, {
          field: 'category',
        })
      let source: { torrent: Uint8Array } | { magnet: string }
      if ('url' in input.source) {
        try {
          source = await fetchRelease(
            {
              fetch: deps.fetch,
              timeoutMs: 30_000,
              now: clock.now,
              beforeRequest: async () => {},
              origin: '',
              cookie: null,
            },
            input.source.url,
          )
        } catch (e) {
          throw new AppError('unavailable', `Couldn’t fetch that torrent: ${(e as Error).message}`)
        }
      } else source = input.source
      const added = await engine.add({
        source,
        savePath,
        category,
        manual: true,
        paused: input.paused,
        rule: ruleOf(null),
      })
      if (added.existing) throw new AppError('conflict', 'That torrent is already in Downloads.')
      announce({ torrents: [added.id] })
      return torrentView(engine.get(added.id))
    },

    /**
     * The qBittorrent importer's add (6b): paused, at the data's own folder, with the totals the
     * other client counted. The engine checks the data that's there once, in the background, since
     * no other client's resume data can be trusted (ADR 0041). Safe to repeat: a torrent already in
     * Downloads is returned with `existing`, and its link is written once.
     */
    async adoptTorrent(input: AdoptTorrentInput): Promise<{ id: string; existing: boolean }> {
      if (input.category !== MANUAL_CATEGORY && input.category !== MOVIES_CATEGORY)
        if (!categoryFolder(db, deps.downloadsFolder(), input.category))
          throw new AppError('invalid', `There’s no category named ${input.category}.`, {
            field: 'category',
          })
      const added = await engine.add({
        source: { torrent: input.torrent },
        savePath: checkFolder(input.savePath),
        category: input.category,
        manual: !input.link,
        paused: true,
        rule: input.rule,
        priorities: input.priorities,
        totals: input.totals,
      })
      if (input.link && !byTorrent(added.id)) {
        const snap = engine.get(added.id)
        const now = clock.now()
        // completed: it's the movie's record of where its file came from, never imported again
        db.insert(downloads)
          .values({
            id: newId('dl'),
            torrentId: added.id,
            itemId: input.link.itemId,
            versionId: null,
            indexerId: null,
            indexerName: null,
            guid: null,
            infoHash: added.infoHash,
            releaseTitle: input.link.releaseTitle,
            quality: null,
            size: snap.size,
            release: { importedFrom: 'qbittorrent' },
            state: 'completed',
            stateReason: null,
            progressAt: now,
            grabbedAt: snap.addedAt,
            importedAt: now,
            updatedAt: now,
          })
          .run()
      }
      announce({ torrents: [added.id] })
      return { id: added.id, existing: added.existing }
    },

    /** Brings one of Radarr's blocklist entries across. Safe to repeat: the same entry is kept once. */
    importBlock(entry: ImportedBlock): boolean {
      const there = db
        .select({ id: blocklist.id })
        .from(blocklist)
        .where(
          and(
            eq(blocklist.itemId, entry.itemId),
            eq(blocklist.releaseTitle, entry.releaseTitle),
            isNull(blocklist.guid),
            isNull(blocklist.infoHash),
          ),
        )
        .get()
      if (there) return false
      db.insert(blocklist)
        .values({
          id: newId('blk'),
          itemId: entry.itemId,
          releaseTitle: entry.releaseTitle,
          indexerId: null,
          indexerName: entry.indexer,
          guid: null,
          infoHash: null,
          quality: entry.quality,
          reason: entry.reason,
          date: entry.date,
        })
        .run()
      announce({ history: true })
      return true
    },

    async deleteTorrent(id: string, deleteData: boolean) {
      engine.get(id)
      const d = byTorrent(id)
      await engine.remove(id, deleteData)
      if (d && d.state !== 'completed')
        update(d.id, { state: 'failed', stateReason: 'Removed from Downloads.', torrentId: null })
      announce({ torrents: [id], queue: d ? [d.id] : undefined })
    },

    pauseTorrent(id: string) {
      engine.pause(id)
      announce({ torrents: [id] })
    },

    resumeTorrent(id: string) {
      engine.resume(id)
      announce({ torrents: [id] })
    },

    /** Pauses downloads; seeding continues (activity-downloads.md). */
    pauseAll() {
      const ids: string[] = []
      for (const t of engine.glance())
        if (t.state === 'downloading' || t.state === 'queued' || t.state === 'checking') {
          engine.pause(t.id)
          ids.push(t.id)
        }
      announce({ torrents: ids })
    },

    resumeAll() {
      const ids: string[] = []
      for (const t of engine.glance())
        if (t.state === 'paused') {
          engine.resume(t.id)
          ids.push(t.id)
        }
      announce({ torrents: ids })
    },

    setFilePriority(id: string, path: string, priority: Priority): TorrentView {
      const snap = engine.get(id)
      if (!snap.files.some((f) => f.path === path))
        throw new AppError('not-found', 'That file isn’t in the torrent.')
      engine.setPriorities(
        id,
        snap.files.map((f) => (f.path === path ? priority : f.priority)),
      )
      announce({ torrents: [id] })
      return torrentView(engine.get(id))
    },

    limits(): { downloadRate: number; uploadRate: number } {
      const s = settings()
      return { downloadRate: s.downloadRate, uploadRate: s.uploadRate }
    },

    setLimits(patch: { downloadRate?: number; uploadRate?: number }) {
      const next = downloadClientSchema.parse({ ...settings(), ...patch })
      writeSetting(db, DOWNLOAD_CLIENT_KEY, next, clock.now())
      applySettings(next)
      return { downloadRate: next.downloadRate, uploadRate: next.uploadRate }
    },

    // -------------------------------------------------------------- Settings › Download client

    settings,

    async saveSettings(value: DownloadClientSettings): Promise<DownloadClientSettings> {
      const parsed = downloadClientSchema.parse(value)
      const next = { ...parsed, ...checkWatch(parsed) }
      const before = settings()
      writeSetting(db, DOWNLOAD_CLIENT_KEY, next, clock.now())
      applySettings(next)
      if (next.port !== before.port) await engine.setPort(next.port)
      events.emit({ topic: 'settings.updated' })
      return next
    },

    // -------------------------------------------------------------- categories (6b)

    categories: categories.list,
    saveCategory: categories.save,
    removeCategory: categories.remove,
    /** The owner's categories' folders: A17 may browse and import from them. */
    categoryFolders: categories.folders,

    // -------------------------------------------------------------- the blocklist

    blocklist(): BlocklistEntry[] {
      return db
        .select()
        .from(blocklist)
        .orderBy(desc(blocklist.date), desc(blocklist.id))
        .all()
        .map((b) => {
          const movie = deps.movie(b.itemId)
          const show = movie ? null : deps.show?.(b.itemId)
          return {
            id: b.id,
            movieId: movie?.tmdbId ?? null,
            show: show ? { id: String(show.tmdbId), season: 0, episodes: [] } : null,
            title: movie?.title ?? show?.title ?? null,
            year: movie?.year ?? show?.year ?? null,
            sourceTitle: b.releaseTitle,
            indexer: b.indexerName,
            quality: b.quality,
            reason: b.reason,
            cause: b.cause,
            date: iso(b.date),
          }
        })
    },

    unblock(id: string) {
      if (!unblockOne(id))
        throw new AppError('not-found', 'That release isn’t on the blocklist any more.')
      announce({ history: true })
    },

    /** Takes releases off the blocklist, and with `search` looks again for what each was for. */
    async unblockMany(ids: readonly string[], search: boolean): Promise<ActOutcome> {
      const done: ActOutcome['ids'] = []
      const skipped: ActOutcome['skipped'] = []
      for (const id of new Set(ids)) {
        await nextTurn()
        const b = unblockOne(id)
        if (!b) {
          skipped.push({ id, title: id, reason: 'not-found' })
          continue
        }
        done.push(id)
        if (!search) continue
        const d = db
          .select({ id: downloads.id })
          .from(downloads)
          .where(and(eq(downloads.itemId, b.itemId), eq(downloads.releaseTitle, b.releaseTitle)))
          .orderBy(desc(downloads.grabbedAt))
          .get()
        searchLater(b.itemId, d?.id ?? null)
      }
      if (done.length) announce({ history: true })
      return { ids: done, skipped }
    },

    // -------------------------------------------------------------- System and the dashboard

    /** The latest total rates, bytes a second: zero before the first sample. */
    rate() {
      const s = speeds[speeds.length - 1]
      return { down: s?.down ?? 0, up: s?.up ?? 0 }
    },

    /** The last 10 minutes of total rates, a sample a second. */
    speeds() {
      return speeds.map((s) => ({ at: iso(s.at), down: s.down, up: s.up }))
    },

    issues(): {
      id: string
      level: 'warning' | 'error'
      message: string
      since: number
      /** The refused download, for what can be done about it. */
      refused?: { id: string; reason: string | null }
    }[] {
      const out: ReturnType<typeof this.issues> = []
      const problem = engine.problem()
      if (problem)
        out.push({
          id: 'torrent-client',
          level: 'error',
          message: `The torrent client can’t accept connections: ${problem}`,
          since: clock.now(),
        })
      const blocked = db.select().from(downloads).where(eq(downloads.state, 'import-blocked')).all()
      for (const d of blocked)
        out.push({
          id: `import-blocked-${d.id}`,
          level: 'warning',
          message: `${d.releaseTitle} couldn’t be imported: ${d.stateReason ?? 'no reason given'}`,
          since: d.updatedAt,
          refused: { id: d.id, reason: d.stateReason },
        })
      return out
    },
  }
}

export type Downloads = ReturnType<typeof createDownloads>
