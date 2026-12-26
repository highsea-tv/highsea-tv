// SPDX-License-Identifier: AGPL-3.0-only

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { FANART_ATTRIBUTION, type ServerSource } from '@highsea-tv/api-contract'
import { type Auth, createAuth, type Issued, type RequestMeta } from '@highsea-tv/auth'
import {
  CATALOG_SETTINGS_KEY,
  type Catalog,
  createCatalog,
  createChallengeCatalog,
  createVpnProviderCatalog,
  defaultCatalogSettings,
  SEED_DIR,
  type TrustedKey,
  trustedKeys,
} from '@highsea-tv/catalog'
import {
  AppError,
  type Clock,
  createEventBus,
  createLogger,
  createLoopWatch,
  createSealer,
  type EventBus,
  type Fetch,
  generateSecretKey,
  jsonSink,
  type Level,
  type Logger,
  type LogSink,
  labelled,
  type MemorySink,
  memorySink,
  newId,
  SECRET_KEY_BYTES,
  type Sealer,
  systemClock,
} from '@highsea-tv/core'
import { unref } from '@highsea-tv/core/timers'
import { type Collections, createCollections } from '@highsea-tv/curation/collections'
import { type Curation, createCuration } from '@highsea-tv/curation/service'
import {
  createUpkeep,
  type Database,
  type Db,
  migrate,
  openDatabase,
  readSetting,
  schema,
  writeSetting,
} from '@highsea-tv/db'
import type { Role } from '@highsea-tv/db/schema'
import {
  createDownloads,
  createIpBlocklist,
  createWatchFolder,
  DEFAULT_DOWNLOAD_CLIENT,
  DOWNLOAD_CLIENT_KEY,
  type DownloadClientSettings,
  type Downloads,
  type WatchFolder,
} from '@highsea-tv/downloads'
import {
  createQbittorrentImporter,
  type QbittorrentImporter,
} from '@highsea-tv/importers/qbittorrent'
import { createRadarrImporter, type RadarrImporter } from '@highsea-tv/importers/radarr'
import { createSonarrImporter, type SonarrImporter } from '@highsea-tv/importers/sonarr'
import {
  chromiumLauncher,
  createIndexers,
  createSolver,
  type Indexers,
  type Launcher,
} from '@highsea-tv/indexers'
import { createJobQueue, type JobQueue } from '@highsea-tv/jobs'
import { createLists, type Lists } from '@highsea-tv/lists/service'
import { createTrakt } from '@highsea-tv/lists/trakt'
import { createMovies, type Movies } from '@highsea-tv/media/movies'
import {
  createMusic,
  createMusicPlayback,
  ffmpegCoverExtractor,
  ffmpegLoudnessMeter,
  ffmpegMusicTranscoder,
  type Music,
  type MusicPlayback,
} from '@highsea-tv/media/music'
import {
  checkPath,
  createLibraryWatch,
  createMedia,
  ffprobeBinary,
  isWithin,
  type LibraryWatch,
  type Media,
  trackIndex,
  unarAvailable,
  unarBinary,
  vetFiles,
  type WatchFn,
} from '@highsea-tv/media/shared'
import { createShows, type Shows } from '@highsea-tv/media/shows'
import { createMetadata, type Metadata, TMDB_ATTRIBUTION } from '@highsea-tv/metadata'
import type { MdnsResponder } from '@highsea-tv/network'
import { createNotifications, type Notifications } from '@highsea-tv/notifications/service'
import {
  type Branding,
  createPersonalization,
  type Personalization,
  type WidgetSource,
} from '@highsea-tv/personalization'
import { isTextSubtitle } from '@highsea-tv/stream/decision'
import type { AccelPath } from '@highsea-tv/stream/hardware'
import { createTranscodes, type Transcodes } from '@highsea-tv/stream/hls'
import { createSubtitles, type RunSync, type Subtitles } from '@highsea-tv/subtitles/movies'
import { PROVIDER_INFO } from '@highsea-tv/subtitles/providers'
import { isLanguageCode } from '@highsea-tv/subtitles/shared'
import {
  binaryAvailable,
  ffmpegBinary,
  SYNC_WORKER,
  type SyncOutcome,
} from '@highsea-tv/subtitles/sync'
import { createTorrentEngine, HASH_WORKER, type TorrentEngine } from '@highsea-tv/torrent'
import { CommandFailed, createVpn, installFrom, type Vpn, type VpnInstall } from '@highsea-tv/vpn'
import { and, eq, sql } from 'drizzle-orm'
import { createAhead } from './ahead.ts'
import { type Automation, createAutomation } from './automation.ts'
import {
  appliedMigrations,
  BACKUPS_KEY,
  type BackupSettings,
  beginRestore,
  defaultBackupSettings,
  packBackup,
  takeRestoreFailure,
} from './backups.ts'
import { type BrowseListing, browse, browseFolders, type FolderListing } from './browse.ts'
import { createCollectionLibrary } from './collection-library.ts'
import { type Config, workDir } from './config.ts'
import { guardConfigDir } from './config-guard.ts'
import { type ContainerNetwork, detectContainerNetwork } from './container-network.ts'
import { createCurationLibrary } from './curation-library.ts'
import { createDashboardFigures, type DashboardFigures } from './dashboard-figures.ts'
import { scheduleFileFacts } from './file-facts.ts'
import { createHardware, type Host } from './hardware.ts'
import {
  actionsOf,
  checkView,
  createDismissals,
  type HealthCheckView,
  refusedActions,
} from './health.ts'
import { homeRows } from './home-rows.ts'
import { ffmpegResizer } from './image-resize.ts'
import { createListLibrary } from './list-library.ts'
import { createLogFiles } from './logs.ts'
import { createMailBrand } from './mail-brand.ts'
import { createMarkers } from './markers.ts'
import { createNetworkService, type NetworkService } from './network.ts'
import { createNetworkActivity, type NetworkActivityService } from './network-activity.ts'
import { createNotify, HEALTH_EVERY_MS, type Notify } from './notify.ts'
import { createNowPlaying, type NowPlayingService } from './now-playing.ts'
import {
  createOperations,
  GENERAL_KEY,
  type GeneralSettings,
  isTimeZone,
  type Operations,
  UPDATES_TOPIC,
} from './operations.ts'
import { createPlayback, type Playback } from './playback.ts'
import { createPlaybackSettings, type PlaybackSettingsService } from './playback-settings.ts'
import {
  ADDRESS_KEY,
  type AdvertisedAddress,
  checkSetup,
  type DetectedFolders,
  detectAddress,
  detectFolders,
  detectServerName,
  FOLDERS_KEY,
  isSetupComplete,
  type LibraryKind,
  libraryReadOnly,
  type MediaFolders,
  type RemoteAccessInput,
  saveSetup,
  setupDefaults,
} from './setup.ts'
import { createShowSearchJobs, type ShowSearchJobs } from './show-search.ts'
import {
  createResourceMonitor,
  type Disk,
  disks,
  folderIssues,
  type HealthIssue,
  hardlinkIssues,
  type Resources,
} from './system.ts'
import { createTrickplay } from './trickplay.ts'
import { createWeather, type WeatherService } from './weather.ts'
import { createWorkerPool, type WorkerPool } from './workers.ts'

/** Milestone 1 has the server, the movie library, indexers, downloads and subtitles; later checkpoints add theirs (4.3a, playback). */
const SOURCES: WidgetSource[] = [
  'system',
  'movies',
  'indexers',
  'downloads',
  'subtitles',
  'curation',
  'playback',
]

/** A provider's credit, in the wording its terms ask for. */
export type Attribution = { name: string; notice: string; url: string }

/**
 * TMDB's terms ask for its notice in an About or Credits section
 * (https://www.themoviedb.org/api-terms-of-use): public info carries it to every app.
 */
const ATTRIBUTIONS: Attribution[] = [
  { name: 'TMDB', notice: TMDB_ATTRIBUTION, url: 'https://www.themoviedb.org' },
  // OpenSubtitles.com's terms for integrators ask for its credit where subtitles are used
  {
    name: 'OpenSubtitles.com',
    notice: PROVIDER_INFO.opensubtitles.attribution ?? '',
    url: PROVIDER_INFO.opensubtitles.url,
  },
  // fanart.tv's API key rules ask for its credit and an invitation to add artwork (ADR 0070)
  { ...FANART_ATTRIBUTION },
]

export type ServerIdentity = { id: string; name: string; createdAt: number }

export type PublicInfo = {
  id: string
  name: string
  version: string
  /** Where this server answers on the local network (`http://192.168.1.20:3000`). */
  localAddresses: string[]
  publicUrl: string | null
  setupComplete: boolean
  auth: { local: boolean; oidc: { name: string } | null; passkeys: boolean }
  /**
   * What this server can do so far. Clients show a widget only when its source is here, so a
   * server keeps working while later milestones add the rest.
   */
  sources: ServerSource[]
  /** The data providers to credit in each app's About. */
  attributions: Attribution[]
}

/** The status bar's server. */
export type ServerView = {
  id: string
  name: string
  version: string
  branding: Branding
  addresses: { local: string[]; public: string | null }
  setupComplete: boolean
  clientsConnected: number
  /** The main catalog's installed version; null before one is installed. */
  catalogVersion: string | null
}

export type SystemStatus = {
  version: string
  startedAt: number
  /** Seconds since the server started. */
  uptime: number
  clientsConnected: number
  catalogVersion: string | null
  addresses: { local: string[]; public: string | null }
  disks: Disk[]
} & Resources

export type SetupInput = {
  serverName: string
  owner: { username: string; displayName: string; password: string }
  folders: MediaFolders
  remoteAccess: RemoteAccessInput
  /** Remembered for when highsea cloud exists; false when absent (4.3c's Review shows it off). */
  cloudLink?: boolean
  /**
   * The owner's own TMDB key, if they added one on Review (else highsea's own is used), and the
   * metadata language and region from the browser.
   */
  metadata?: { key?: string; language?: string; region?: string }
  /** An IANA zone, the browser's unless changed on Review (4.3c). */
  timeZone?: string
  /** The address apps on the network use, `host:port` (4.3c; ADR 0020). */
  address?: string
  /** The indexer step: definition ids from the starter pack. */
  indexers?: string[]
  /** The subtitles step: language codes, in order, for the first language profile. */
  subtitleLanguages?: string[]
}

export type HealthReport = {
  status: 'ok' | 'degraded'
  checks: { name: string; ok: boolean; message?: string }[]
}

/** What setup found by itself (install-simplicity.md B); null where setup asks or guesses. */
export type SetupDetected = {
  serverName: string | null
  folders: DetectedFolders | null
  address: string | null
  graphics: { name: string; path: AccelPath } | null
}

export type Runtime = {
  config: Config
  version: string
  startedAt: number
  clock: Clock
  logger: Logger
  /** The last log entries, for System › Logs. */
  logs: MemorySink
  events: EventBus
  database: Database
  db: Db
  jobs: JobQueue
  sealer: Sealer
  workers: WorkerPool
  auth: Auth
  network: NetworkService
  personalization: Personalization
  /** TMDB, the metadata cache and images (ADR 0029, 0030). */
  metadata: Metadata
  /** What every media type shares: profiles, formats, quality sizes and root folders (ADR 0036). */
  media: Media
  /** The movie library. */
  movies: Movies
  /** The shows (Phase 5 B): the apps' and the admin's, playback and the library's own scan. */
  shows: Shows
  /** Music read from the Music root folders (Phase 5 D): the admin's, the apps', covers. */
  music: Music
  /** Playing a song (HT-101): direct play or AAC, and the plays kept. */
  musicPlayback: MusicPlayback
  /** Play sessions, the decision and `/stream` (checkpoint 4.1a). */
  playback: Playback
  /** The films' HLS runs and the transcode slots they hold (ADR 0051). */
  transcodes: Transcodes
  /** Now playing (4.3a): the live sessions as the admin shows them, and 30 days of history. */
  nowPlaying: NowPlayingService
  /** The dashboard's Network (HT-60): the torrents' rates and what `/stream` sends, an hour in memory. */
  networkActivity: NetworkActivityService
  /** The dashboard's Weather (HT-60): Open-Meteo, asked by the server and kept 15 minutes. */
  weather: WeatherService
  /**
   * The dashboard's HT-173 widgets: what needs a person, the week's downloads, the library, what
   * was watched, and the history behind Storage's forecast and the redrawn widgets.
   */
  dashboard: DashboardFigures
  /** Settings › Playback: transcodes at once, the encoder, the remote ceiling and the cache (4.3a). */
  playbackSettings: PlaybackSettingsService
  /** Subtitles for the movie library (checkpoint 7a). */
  subtitles: Subtitles
  /** Signed definitions: the seed, the main catalog, extra catalogs and local ones (ADR 0034). */
  catalog: Catalog
  /** Indexers, their health and release search (ADR 0035). */
  indexers: Indexers
  /** RSS, the backlog sweep and each movie's search (checkpoint 8a, ADR 0045). */
  automation: Automation
  /** A show's Search and interactive search (Phase 5 C1). */
  showSearch: ShowSearchJobs
  /** Import lists (checkpoint 8a): TMDB, Trakt and generic lists adding movies. */
  lists: Lists
  /** Curation (checkpoint 8c): announcements, featured sections and the apps' home. */
  curation: Curation
  /** Smart collections (checkpoint 8d): the admin's, and the apps' Library › Collections. */
  collections: Collections
  /** "Don't add it again from lists": library movies excluded, before they're deleted. */
  excludeFromLists(tmdbIds: number[]): void
  /** The BitTorrent engine (ADR 0037). */
  engine: TorrentEngine
  /** Grabs, the queue, the monitor and the blocklist (ADR 0038); categories (6b). */
  downloads: Downloads
  /** The watch folder (6b): `tick()` looks once; the runtime looks every 10 seconds. */
  watchFolder: WatchFolder
  /** VPN connections: the mode, the tunnel, the checks and the binding (ADR 0040). */
  vpn: Vpn
  /** The one-time importers from Radarr, Sonarr and qBittorrent: Settings › Migration (ADR 0041). */
  importers: { radarr: RadarrImporter; sonarr: SonarrImporter; qbittorrent: QbittorrentImporter }
  /**
   * Watching the root folders (6b): a change asks for a scan of its title folder. `sync()` after
   * root folders change; a root that can't be watched is a health note, and the 12-hourly scan
   * covers it.
   */
  libraryWatch: Pick<LibraryWatch, 'problems' | 'watching'> & { sync(): void }
  /** Setup's movies and downloads folders. */
  folders(): MediaFolders
  /** A folder inside the data root, a root folder or the downloads folder (A17's Browse). */
  browse(path?: string): BrowseListing
  /**
   * The folder picker's folders (HT-91): inside the data root, a root folder, the downloads folder
   * or a category's, never the config folder. Without `path`, the data root.
   */
  browseFolders(path?: string): FolderListing
  /** A library movie's row id, from its TMDB id; not-found when it isn't in the library. */
  itemId(tmdbId: number): string
  identity(): ServerIdentity
  rename(name: string): void
  /** `origin` is the browser's, when known: passkeys depend on it. */
  publicInfo(origin?: string): PublicInfo
  setupComplete(): boolean
  /** Setup's indexer step: public starters that need no setting, so each adds in a click. */
  starterPack(): ReturnType<Indexers['catalog']>
  /** What setup fills in by itself (4.3c). */
  detectSetup(): SetupDetected
  /** Setup's last step: the owner, the server's name and choices, and the owner signed in. */
  completeSetup(input: SetupInput, meta: RequestMeta): Promise<Issued>
  server(): ServerView
  status(): SystemStatus
  /** What needs attention, for the status bar's dot and System › Health. */
  issues(): HealthIssue[]
  /** `issues` as `role` sees them: what they can do about each, the dismissed ones left out. */
  healthChecks(role: Role): HealthCheckView[]
  /** The checks dismissed that are still so. */
  dismissedChecks(role: Role): HealthCheckView[]
  /** Dismisses a warning or a notice; false for an error, and for an id there's no check of. */
  dismissIssue(id: string): boolean
  /** Shows a dismissed check again; false when it wasn't. */
  restoreIssue(id: string): boolean
  /** Tries what a check says failed again, and waits for it; null when there's nothing to try. */
  retryIssue(id: string): Promise<'fixed' | 'failed' | null>
  health(): HealthReport
  /**
   * The owner's tools (8b, ADR 0047): General's settings, the log and its level, crash reports,
   * backups and restore, updates and `/metrics`.
   */
  operations: Operations
  /**
   * Notifications (8b, ADR 0046): the connections and their messages, and what the runtime hears
   * for them: `checkHealth` compares the issues with the last ones seen (every minute; tests call
   * it), `movieAdded` is a person's add, `verifyImage` checks a poster's signed address, and
   * `mailLink` emails an invite or reset link through the server's mail.
   */
  notifications: Notifications &
    Pick<Notify, 'checkHealth' | 'movieAdded' | 'verifyImage' | 'mailLink'>
  /** Runs `fn` on shutdown, before the database closes (last registered, first run). */
  onShutdown(fn: () => Promise<void> | void): void
  shutdown(): Promise<void>
}

export type BootOptions = {
  config: Config
  version: string
  clock?: Clock
  /** Extra log sinks; stdout gets JSON lines unless `quiet`. */
  sinks?: LogSink[]
  quiet?: boolean
  /** An in-memory database, for tests. */
  memory?: boolean
  /** Don't tick the job queue on a timer (tests tick it by hand). */
  manualTicks?: boolean
  /** Answer LAN discovery and advertise over mDNS. Off unless asked: the server entry turns it on. */
  discovery?: boolean
  mdns?: () => Promise<MdnsResponder>
  /**
   * Every outside request: single sign-on's provider and TMDB (ADR 0029). Tests, the sweeps and
   * the replay mode pass `createReplayFetch()` from `@highsea-tv/metadata/replay`.
   */
  fetch?: Fetch
  /**
   * Where the catalog comes from. By default the seed shipped in `@highsea-tv/catalog`, the keys the
   * config trusts, and `config.catalogUrl`. Tests and the sweeps pass a locally signed one.
   */
  catalog?: {
    seedDir?: string | null
    trustedKeys?: readonly TrustedKey[]
    mainUrl?: string | null
  }
  /** Each indexer's time to answer; tests shorten it. */
  indexerTimeoutMs?: number
  /**
   * The browser check solver (ADR 0071). By default the image's Chromium, which stays off and
   * says why wherever it can't run (outside the Linux image, a host refusing the user switch).
   * `permit` widens what its browser may reach: only the end-to-end run's fixtures.
   */
  challenges?: { launcher?: Launcher; permit?: (address: string, port: number) => boolean }
  /**
   * The container's network (`detectContainerNetwork`), read once at boot: it changes only when
   * the container is recreated. Tests pass one to play host networking or a bridge.
   */
  containerNetwork?: ContainerNetwork
  /** How highsea was installed; by default from `HIGHSEA_INSTALL`. */
  install?: VpnInstall | null
  /**
   * The torrent engine's listening port and DHT. By default Settings › Download client's port and
   * the DHT on; an in-memory runtime (tests) takes any free port and no DHT. `offline` never hands
   * the engine a binding, so no torrent opens a socket: tests that don't download pass it.
   */
  torrent?: { port?: number; dht?: boolean; offline?: boolean }
  /** ffprobe, the downloads folder and the rest the import pipeline takes; tests pass clips. */
  importing?: Parameters<typeof createMovies>[0]['importing']
  /** `fs.watch` for the root folders; tests pass one that fails. */
  watch?: WatchFn
  /**
   * The subtitle providers' fetch and highsea's OpenSubtitles.com key. By default the outside
   * fetch and the configured key; tests and the sweeps pass `@highsea-tv/subtitles/fake`.
   */
  subtitles?: {
    fetch?: Fetch
    openSubtitlesKey?: string | null
    /** The sync engine; the worker pool when absent. Tests answer with a set outcome. */
    sync?: RunSync
  }
  /**
   * The import lists' fetch and highsea's Trakt application. By default the outside fetch and the
   * configured Client ID and secret; tests and the sweeps pass `@highsea-tv/lists/fake`.
   */
  lists?: { fetch?: Fetch; traktClientId?: string | null; traktClientSecret?: string | null }
  /**
   * The notification channels' fetch and the VAPID contact. By default the outside fetch; tests
   * and the sweeps pass `@highsea-tv/notifications/fake`'s.
   */
  notifications?: { fetch?: Fetch; vapidSubject?: string | null }
  /**
   * The Weather widget's fetch (HT-60). By default the outside fetch; tests and the sweeps pass
   * `@highsea-tv/runtime/weather-fake`'s (`HIGHSEA_WEATHER_FAKE=1`).
   */
  weather?: { fetch?: Fetch }
  /**
   * The disks the dashboard samples and forecasts (HT-173); the status' disks unless given. Tests
   * pass their own, so a forecast never reads the machine's disk, whose free space moves under it.
   */
  dashboard?: { disks?: () => { path: string; free: number; total: number }[] }
  /**
   * Restarts the server after a restore's marker is written (8b). The server entry stops and exits
   * so Docker's restart policy brings it back; tests pass their own.
   */
  restart?: () => void
  /** How hardware acceleration looks at the host (4.3b); tests pass `bareHost()`, which has none. */
  hardware?: Host
  /**
   * Makes the process follow General's time zone, at boot and when it's changed. The server entry
   * passes one when Docker gave no `TZ`, so setup's time zone from the browser is the logs' and
   * dates' too; tests leave the process's zone alone.
   */
  followTimeZone?: (zone: string) => void
}

const g = globalThis as typeof globalThis & { __highsea?: Runtime }

/** The booted runtime. Next-rendered code and API handlers read it here. */
export function getRuntime(): Runtime {
  if (!g.__highsea) throw new Error('The highsea runtime hasn’t booted.')
  return g.__highsea
}

export const hasRuntime = () => g.__highsea !== undefined

/**
 * Boots, after putting a backup in place when a restore asked for one (8b): if that boot fails, the
 * database it replaced goes back, and the next boot says why in System › Health.
 */
export async function boot(options: BootOptions): Promise<Runtime> {
  const restore = options.memory
    ? null
    : await beginRestore(
        options.config.configDir,
        createLogger({ sinks: options.quiet ? [] : [jsonSink()], clock: options.clock }),
      )
  try {
    const runtime = await bootServer(options)
    restore?.finish()
    return runtime
  } catch (e) {
    restore?.undo(e)
    throw e
  }
}

/**
 * Boots in order: folders and the secret key, the database (backed up, then migrated), events,
 * jobs (recovering interrupted ones), workers. Later checkpoints add the torrent engine, the
 * download monitor, catalog sync, discovery and the filesystem watcher.
 */
async function bootServer(options: BootOptions): Promise<Runtime> {
  const { config, version, clock = systemClock } = options
  const logs = memorySink()
  const sinks = [logs, ...(options.sinks ?? [])]
  if (!options.quiet) sinks.push(jsonSink())
  // the log on disk (8b), a file a day; the level is General's once the database says it
  const logFiles = createLogFiles(join(config.configDir, 'logs'))
  sinks.push(logFiles.sink)
  let logLevel: Level = config.logLevel
  const logger = createLogger({ level: () => logLevel, sinks, clock })
  const log = logger.child('runtime')

  mkdirSync(config.configDir, { recursive: true })
  const restoreFailure = takeRestoreFailure(config.configDir)

  const sealer = createSealer(loadSecretKey(join(config.configDir, 'secret.key')))

  const database = openDatabase(options.memory ? ':memory:' : join(config.configDir, 'highsea.db'))
  // the folder and its secrets for the server's user only: the browser's user reads none (ADR 0071)
  guardConfigDir(config.configDir, log)
  // before an update: the database as it was, zipped as a backup of that kind (8b)
  const previous = {
    migrations: appliedMigrations(database.raw),
    version: readSettingSafely(database.db, VERSION_KEY, { version: null as string | null })
      .version,
    folder: readSettingSafely<BackupSettings>(
      database.db,
      BACKUPS_KEY,
      defaultBackupSettings(config.configDir),
    ).folder,
  }
  mkdirSync(previous.folder, { recursive: true })
  const { applied, backup } = migrate(database.raw, {
    backupDir: previous.folder,
    now: clock.now(),
  })
  if (applied.length) log.info('migrated the database', { applied })
  if (backup)
    try {
      const id = await packBackup({
        folder: previous.folder,
        database: backup,
        at: clock.now(),
        kind: 'before-update',
        version: previous.version,
        migrations: previous.migrations,
      })
      log.info('backed up the database before migrating it', { id })
    } catch (e) {
      log.warn('couldn’t zip the backup made before migrating', {
        file: backup,
        error: (e as Error).message,
      })
    }
  const db = database.db
  writeSetting(db, VERSION_KEY, { version }, clock.now())
  logLevel = readSetting<Pick<GeneralSettings, 'logLevel'>>(db, GENERAL_KEY, { logLevel }).logLevel

  const events = createEventBus({ now: () => clock.now() })
  const jobs = createJobQueue({ db, clock, logger, events })
  jobs.recover()
  if (!options.manualTicks) jobs.startTicking()

  const workers = createWorkerPool()
  // the database's checkpoints and copies, off the thread that answers requests (ADR 0019)
  const upkeep = createUpkeep(database, {
    onCheckpoint: ({ checkpointed, of, ms }) => {
      if (ms >= SLOW_CHECKPOINT_MS)
        log.info('the disk was slow to take the database’s changes', {
          ms,
          pages: checkpointed,
          of,
        })
    },
    onError: (e) => log.warn('the database’s own thread had a problem', { error: e.message }),
  })
  const shutdownHooks: (() => Promise<void> | void)[] = []
  const startedAt = clock.now()
  // The hardlink check (install-simplicity.md › A), once per downloads and movies folder while the
  // server runs: it writes a file, so Health's polls don't repeat it
  const linkChecked = new Map<string, ReturnType<typeof hardlinkIssues>>()
  const linkCheck = (roots: string[]) =>
    roots.flatMap((root) => {
      const key = `${folders().downloads}\0${root}`
      if (!linkChecked.has(key)) linkChecked.set(key, hardlinkIssues(folders().downloads, [root]))
      return linkChecked.get(key) ?? []
    })

  /** The folders whose disks are shown, with the bytes highsea has in each when they're given. */
  const diskFolders = (use?: { filed: Map<string, number>; downloaded: number }) => [
    // a root folder's files are its kind's: films', episodes' or tracks'
    ...media.rootFolders.list().map((f) => ({
      label: f.kind === 'movies' ? 'Movies' : f.kind === 'shows' ? 'Shows' : 'Music',
      path: f.path,
      [f.kind]: use?.filed.get(f.path) ?? 0,
    })),
    { label: 'Downloads', path: folders().downloads, downloads: use?.downloaded ?? 0 },
    { label: 'Media', path: config.dataDir },
    { label: 'Config', path: config.configDir },
  ]

  const identity = (): ServerIdentity => {
    const row = db.select().from(schema.settings).where(eq(schema.settings.key, 'server')).get()
    if (row) return row.value as ServerIdentity
    const created: ServerIdentity = { id: newId('srv'), name: 'highsea', createdAt: clock.now() }
    db.insert(schema.settings)
      .values({ key: 'server', value: created, updatedAt: created.createdAt })
      .run()
    return created
  }
  identity()

  const rename = (name: string) => {
    const current = identity()
    db.update(schema.settings)
      .set({ value: { ...current, name }, updatedAt: clock.now() })
      .where(eq(schema.settings.key, 'server'))
      .run()
    events.emit({ topic: 'server.updated' })
  }

  /** The address apps use, as a URL: HIGHSEA_PUBLISHED_URL, else setup's, else none. */
  const advertised = (): string | null => {
    if (config.publishedUrl) return new URL(config.publishedUrl).origin
    const { address } = readSetting<AdvertisedAddress>(db, ADDRESS_KEY, { address: '' })
    return address ? `http://${address}` : null
  }

  const publicInfo = (origin?: string): PublicInfo => {
    const { id, name } = identity()
    return {
      id,
      name,
      version,
      // the advertised address first, so apps try the one that reaches the host (ADR 0020, 4.3c)
      localAddresses: [
        ...new Set([
          ...(advertised() ? [advertised() as string] : []),
          ...localAddresses(config.port),
        ]),
      ],
      publicUrl: network.externalUrl(),
      setupComplete: isSetupComplete(db),
      auth: auth.methods(origin),
      // profiles are served since A2b (ADR 0068), shows since Phase 5 B; music is still a draft
      sources: [...SOURCES, 'profiles', 'shows', 'music'],
      attributions: ATTRIBUTIONS,
    }
  }

  const network = createNetworkService({
    db,
    config,
    clock,
    events,
    logger,
    answer: () => publicInfo(),
    mdnsInfo: () => ({ ...identity(), version }),
    responder: options.mdns,
    discovery: options.discovery ?? false,
  })

  const auth = createAuth({
    db,
    clock,
    sealer,
    events,
    logger: logger.child('auth'),
    version,
    serverName: () => identity().name,
    addresses: () => ({
      externalUrl: network.externalUrl(),
      localOrigins: [...localAddresses(config.port), `http://localhost:${config.port}`],
    }),
    fetch: options.fetch,
  })

  const metadata = createMetadata({
    db,
    jobs,
    clock,
    logger,
    events,
    sealer,
    fetch: options.fetch ?? globalThis.fetch,
    imagesDir: join(workDir(config), 'images'),
    builtInKey: config.tmdbKey,
    fanartKey: config.fanartKey,
    // MusicBrainz's User-Agent: highsea/<version> ( https://highsea.tv ) (ADR 0065)
    version,
    // uploaded artwork's sizes (HT-66); a failure serves the original
    resizeImage: ffmpegResizer(ffmpegBinary()),
  })
  metadata.jobs.schedule(clock.now())

  const outside = options.fetch ?? globalThis.fetch
  const catalog = createCatalog({
    db,
    jobs,
    clock,
    logger,
    events,
    fetch: outside,
    configDir: config.configDir,
    trustedKeys: options.catalog?.trustedKeys ?? trustedKeys(config.catalogDevKey ?? false),
    seedDir: options.catalog?.seedDir === undefined ? SEED_DIR : options.catalog.seedDir,
    mainUrl:
      options.catalog?.mainUrl === undefined
        ? (config.catalogUrl ?? null)
        : options.catalog.mainUrl,
  })
  catalog.defineJobs()
  catalog.start()
  catalog.schedule(clock.now())

  // the VPN providers, the catalog's `vpn-providers` kind (ADR 0042 › 6b), on its channel
  const vpnProviders = createVpnProviderCatalog({
    logger,
    clock,
    jobs,
    fetch: outside,
    configDir: config.configDir,
    trustedKeys: options.catalog?.trustedKeys ?? trustedKeys(config.catalogDevKey ?? false),
    seedDir: join(SEED_DIR, 'vpn-providers'),
    mainUrl:
      options.catalog?.mainUrl === undefined
        ? (config.catalogUrl ?? null)
        : options.catalog.mainUrl,
    settings: () => {
      const s = readSetting(db, CATALOG_SETTINGS_KEY, defaultCatalogSettings)
      return { channel: s.channel, autoUpdate: s.autoUpdate }
    },
  })
  vpnProviders.defineJobs()
  vpnProviders.start()
  vpnProviders.schedule(clock.now())

  // indexer searches and .torrent downloads go through the VPN when its switch is on (answer V6);
  // the VPN is created after the engine, so they reach it through this
  let vpnRef: Vpn | null = null
  const indexerFetch: Fetch = (input, init) =>
    vpnRef ? vpnRef.indexerFetch(input, init) : outside(input, init)

  // the browser checks' markers, the catalog's `challenges` kind (ADR 0071), on its channel
  const challengeMarkers = createChallengeCatalog({
    logger,
    clock,
    jobs,
    fetch: outside,
    configDir: config.configDir,
    trustedKeys: options.catalog?.trustedKeys ?? trustedKeys(config.catalogDevKey ?? false),
    seedDir: join(SEED_DIR, 'challenges'),
    mainUrl:
      options.catalog?.mainUrl === undefined
        ? (config.catalogUrl ?? null)
        : options.catalog.mainUrl,
    settings: () => {
      const s = readSetting(db, CATALOG_SETTINGS_KEY, defaultCatalogSettings)
      return { channel: s.channel, autoUpdate: s.autoUpdate }
    },
  })
  challengeMarkers.defineJobs()
  challengeMarkers.start()
  challengeMarkers.schedule(clock.now())

  // the solver's browser leaves the way searches do: direct, or the VPN's tunnel (ADR 0042)
  const solver = createSolver({
    db,
    sealer,
    logger,
    clock,
    launcher: options.challenges?.launcher ?? chromiumLauncher(),
    markers: () => challengeMarkers.markers(),
    egress: () => (vpnRef ? vpnRef.indexerEgress() : { id: 'direct' }),
    ...(options.challenges?.permit ? { permit: options.challenges.permit } : {}),
  })

  const indexers = createIndexers({
    db,
    jobs,
    clock,
    logger,
    events,
    sealer,
    fetch: indexerFetch,
    solver,
    browserChecks: () =>
      readSetting(db, CATALOG_SETTINGS_KEY, defaultCatalogSettings).browserChecks,
    definitions: catalog,
    timeoutMs: options.indexerTimeoutMs,
  })
  indexers.defineJobs()
  indexers.schedule()
  const stopIndexers = indexers.start()

  const folders = (): MediaFolders => readSetting(db, FOLDERS_KEY, setupDefaults(config).folders)
  const { mediaItems } = schema
  const movieRow = (tmdbId: number) =>
    db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.type, 'movie'), eq(mediaItems.tmdbId, tmdbId)))
      .get()
  /** A library row's movie, as downloads names it. */
  /** The film or show (Phase 5 C1) a download's item is, for its TMDB id and the queue's title. */
  // prepared once: the dashboard's Queue asks it for every row it shows, each second
  // (https://orm.drizzle.team/docs/perf-queries#prepared-statement)
  const titleRow = db
    .select({ tmdbId: mediaItems.tmdbId, title: mediaItems.title, year: mediaItems.year })
    .from(mediaItems)
    .where(
      and(eq(mediaItems.id, sql.placeholder('id')), eq(mediaItems.type, sql.placeholder('type'))),
    )
    .prepare()
  const titleOf = (itemId: string, type: 'movie' | 'show') => {
    const row = titleRow.get({ id: itemId, type })
    return row?.tmdbId != null ? { tmdbId: row.tmdbId, title: row.title, year: row.year } : null
  }
  const movieOf = (itemId: string) => titleOf(itemId, 'movie')
  /** A show's episode items' season and numbers, in order: the queue's `S01E02–E03`. */
  const episodeRows = db
    .select({ season: mediaItems.seasonNumber, episode: mediaItems.episodeNumber })
    .from(mediaItems)
    // one statement for any number of episodes (https://www.sqlite.org/json1.html#jeach)
    .where(sql`${mediaItems.id} IN (SELECT value FROM json_each(${sql.placeholder('ids')}))`)
    .prepare()
  const episodeNumbers = (ids: readonly string[]) => {
    if (!ids.length) return null
    const rows = episodeRows
      .all({ ids: JSON.stringify(ids) })
      .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))
    if (!rows.length) return null
    return { season: rows[0]?.season ?? 0, episodes: rows.map((r) => r.episode ?? 0) }
  }

  // what every media type shares: profiles, formats, sizes and root folders
  // notifications are made last; what happens before then has nothing to tell yet
  let notify: Notify | null = null
  const media = createMedia({
    db,
    clock,
    logger,
    onHistory: (id, entry) => notify?.onHistory(id, entry),
  })
  media.seed()
  // subtitles before the library: the import's hooks keep a release's subtitles and the hash
  const subtitles = createSubtitles({
    db,
    clock,
    logger,
    sealer,
    jobs,
    events,
    media,
    fetch: options.subtitles?.fetch ?? outside,
    // a film's subtitles when highsea only reads its folder (ADR 0063)
    heldDir: join(config.configDir, 'subtitles'),
    userAgent: `highsea v${version}`,
    openSubtitlesKey:
      options.subtitles?.openSubtitlesKey !== undefined
        ? options.subtitles.openSubtitlesKey
        : (config.opensubtitlesKey ?? null),
    // the sync engine in the pool: the worker spawns ffmpeg itself, and the job's signal stops it
    sync:
      options.subtitles?.sync ??
      ((task, signal) =>
        workers.run<SyncOutcome>({ module: SYNC_WORKER, fn: 'sync', input: task }, { signal })),
  })
  subtitles.seed()
  subtitles.defineJobs()
  subtitles.schedule()
  // 0026 gave the shows imported before it their root folder's subtitle profile (HT-92): their
  // episodes' wanted rows are written once, at the jobs' pace
  if (applied.includes('0026_unmatched_dismissed')) subtitles.profileChanged()
  const stopSubtitles = subtitles.start()
  // Node's official builds carry full ICU, which decoding subtitles' legacy encodings needs
  // (https://nodejs.org/api/intl.html)
  if (!process.versions.icu)
    log.warn('this Node has no ICU, so subtitles in legacy encodings may not decode')
  // trickplay (4.1b): the scrubber's previews, made after each import and filled in behind
  const trickplay = createTrickplay({
    db,
    jobs,
    clock,
    logger,
    root: join(workDir(config), 'trickplay'),
    ffmpeg: ffmpegBinary(),
  })
  // what a stream needs that takes a read of the whole file (phase 5's A1): each file's keyframes
  // and its own text subtitles, read after the import, not at the first play
  const ahead = createAhead({
    db,
    jobs,
    clock,
    logger,
    root: join(workDir(config), 'webvtt'),
    ffmpeg: ffmpegBinary(),
    ffprobe: ffprobeBinary(),
    textTracks: (fileId) =>
      subtitles
        .clientTracks(fileId)
        .filter((t) => t.kind === 'embedded' && isTextSubtitle(t.format))
        .flatMap((t) => trackIndex(fileId, t.id) ?? []),
  })
  // an episode's intro and credits (Phase 5 C2, ADR 0067): a season at a time behind the imports,
  // never one being played; `playback` is read when the job runs, after it's made below
  const markers = createMarkers({
    db,
    jobs,
    clock,
    logger,
    ffmpeg: ffmpegBinary(),
    ffprobe: ffprobeBinary(),
    workers,
    busy: () => new Set(playback.sessions().map((s) => s.file.id)),
  })
  const movies = createMovies(
    {
      db,
      jobs,
      clock,
      events,
      logger,
      metadata,
      // the owner's categories may keep their torrents outside the downloads folder (6b)
      importing: {
        ...options.importing,
        hooks: options.importing?.hooks ?? {
          replacing: (tx, from, to) => subtitles.hooks.replacing?.(tx, from, to),
          // the subtitles' failure is logged by the import, and the previews are only queued
          afterImport: async (file) => {
            await trickplay.afterImport()
            await ahead.afterImport()
            await subtitles.hooks.afterImport?.(file)
          },
        },
        downloadDirs: () => [folders().downloads, ...downloads.categoryFolders()],
      },
      subtitles: { forFile: subtitles.clientTracks },
      search: {
        canSearch: () => indexers.hasEnabled(),
        queue: (tmdbIds) => automation.queue(tmdbIds),
      },
    },
    media,
  )
  movies.jobs.schedule(clock.now())
  // shows: added from TMDB, the ones on disk imported in place and scanned, served to the admin
  // and the apps (Phase 5 B); an episode's subtitles are a film's: its sidecars kept, its file
  // hashed and what its show's profile wants searched, then the previews, as a film's import does
  const shows = createShows(
    {
      db,
      jobs,
      clock,
      events,
      logger,
      metadata,
      subtitles: { forFile: subtitles.clientTracks, profileChanged: subtitles.profileChanged },
      files: {
        probe: options.importing?.probe,
        sampleSeconds: options.importing?.sampleSeconds,
        // a show's download is imported from these, as a film's (Phase 5 C1)
        downloadDirs: () => [folders().downloads, ...downloads.categoryFolders()],
        fs: options.importing?.fs,
        extract: options.importing?.extract,
        hooks: options.importing?.hooks ?? {
          afterImport: async (file) => {
            await trickplay.afterImport()
            await ahead.afterImport()
            await markers.afterImport()
            await subtitles.hooks.afterImport?.(file)
          },
        },
      },
    },
    media,
  )
  shows.jobs.schedule(clock.now())
  // music (Phase 5 D, ADR 0065): the Music root folders read where they are, grouped by their tags,
  // MusicBrainz where they carry an id; covers and pictures kept in the data folder's
  // `images/music` (HT-101)
  const music = createMusic(
    {
      db,
      jobs,
      clock,
      events,
      logger,
      metadata,
      imagesDir: join(workDir(config), 'images', 'music'),
      extractCover: ffmpegCoverExtractor(ffmpegBinary()),
      measureLoudness: ffmpegLoudnessMeter(ffmpegBinary()),
    },
    media,
  )
  music.jobs.schedule(clock.now())
  // the loudness of tracks a scan before HT-117 found, or a stopped job left (one job per album)
  music.loudness.queuePending()
  scheduleFileFacts({ db, jobs, clock })
  trickplay.start()
  ahead.start()
  void markers.start()

  // HLS made on demand (4.1b, ADR 0051): one folder per play session in the data folder's
  // `transcodes/`, emptied on boot, since no session outlives the process
  const playbackLog = logger.child('playback')
  const transcodes = createTranscodes({
    root: join(workDir(config), 'transcodes'),
    ffmpeg: ffmpegBinary(),
    ffprobe: ffprobeBinary(),
    logger: logger.child('stream'),
    now: () => clock.now(),
    // Settings › Playback (4.3a): transcodes at once, the cache's limit and the encoder
    limits: () => playbackSettings.limits(),
    // the GPU path a check passed and tone mapping (4.3b, ADR 0056); a run that fails on it goes
    // on on the processor, and its check is marked failed
    hardware: () => hardware.current(),
    onHardwareFailure: (path, log) => hardware.failedPlaying(path, log),
    // where a start's time went, with the sessions' own lines (System › Logs' `playback`)
    timings: (message, data) => playbackLog.info(message, data),
  })
  const hardware = createHardware({
    db,
    clock,
    events,
    logger,
    dataDir: workDir(config),
    ffmpeg: ffmpegBinary(),
    settings: () => playbackSettings.get(),
    host: options.hardware,
  })
  // what the host has, looked at in the background, so boot doesn't wait on ffmpeg; then each
  // path found without a check is checked, so a new install uses its chip with nothing to press
  const lookingAtHardware = hardware
    .start()
    .then(() => hardware.checkNew())
    .catch((e: Error) =>
      logger.warn('couldn’t look for hardware acceleration', { error: e.message }),
    )
  const playbackSettings = createPlaybackSettings({
    db,
    clock,
    events,
    logger,
    dataDir: workDir(config),
    transcodes,
    trickplayRoot: join(workDir(config), 'trickplay'),
    shared: () => [...media.rootFolders.list().map((f) => f.path), folders().downloads],
    streaming: () => playback.sessions().length > 0,
    hardware,
  })
  await playbackSettings.start()

  /** A title's poster for Now playing: a film's own, an episode's (by its row) its show's. */
  const posterOf = (tmdbId: number, itemId?: string | null): string | null => {
    const row = itemId
      ? db
          .select({ type: schema.mediaItems.type, showId: schema.mediaItems.showId })
          .from(schema.mediaItems)
          .where(eq(schema.mediaItems.id, itemId))
          .get()
      : undefined
    if (row?.type !== 'episode' || !row.showId)
      return metadata.cachedMovie(tmdbId)?.art.poster ?? null
    const show = db
      .select({ tmdbId: schema.mediaItems.tmdbId })
      .from(schema.mediaItems)
      .where(eq(schema.mediaItems.id, row.showId))
      .get()
    return show ? (metadata.cachedShow(show.tmdbId)?.art.poster ?? null) : null
  }
  // Now playing (4.3a): hears playback's sessions, and keeps 30 days of what was watched
  const nowPlaying = createNowPlaying({
    db,
    clock,
    events,
    jobs,
    logger,
    transcodes,
    live: () => playback.sessions(),
    displayName: (userId) => {
      try {
        return auth.users.get(userId).displayName
      } catch {
        return null
      }
    },
    profileName: (profileId) => auth.profiles.nameOf(profileId),
    device: (deviceId) => auth.devices.find(deviceId),
    poster: (tmdbId, itemId) => posterOf(tmdbId, itemId),
    onStarted: (p) => notify?.playbackStarted(p),
    music: {
      sessions: () => musicPlayback.sessions(),
      history: (userId) => musicPlayback.history(userId),
      prune: () => musicPlayback.prune(),
    },
  })
  nowPlaying.schedule(clock.now())

  // playback (4.1a): sessions in memory, ended when the person's access to them goes
  const playback = createPlayback({
    db,
    clock,
    events,
    logger,
    movies,
    shows,
    librariesOf: (userId) => {
      try {
        return auth.users.get(userId).libraries
      } catch {
        return null
      }
    },
    deviceExists: (deviceId) => auth.devices.find(deviceId) !== null,
    transcodes,
    ceiling: () => playbackSettings.ceiling(),
    mobileCeiling: () => playbackSettings.mobileCeiling(),
    // personalization is made further down; it's only read once a film starts
    preferences: (userId, deviceId) => personalization.preferences.resolve(userId, deviceId).values,
    hardware: () => hardware.current(),
    ahead,
    subtitles: subtitles.clientTracks,
    trickplay,
    hooks: nowPlaying.hooks,
  })

  // songs (HT-101): played as they are or made AAC whole, in the data folder's `transcodes-music`,
  // emptied on boot as the films' folder is; the device profiles are playback's
  const userOf = (userId: string) => {
    try {
      return auth.users.get(userId)
    } catch {
      return null
    }
  }
  const musicPlayback = createMusicPlayback(
    { db, jobs, clock, events, logger, metadata },
    {
      dir: join(workDir(config), 'transcodes-music'),
      transcode: ffmpegMusicTranscoder(ffmpegBinary()),
      level: (trackId) => music.loudness.levelOf(trackId),
      profileFor: (deviceId, named) => playback.profileFor(deviceId, named),
      away: (address) => playback.away(address),
      displayName: (userId) => userOf(userId)?.displayName ?? null,
      profileName: (profileId) => auth.profiles.nameOf(profileId),
      device: (deviceId) => auth.devices.find(deviceId),
      allowed: (userId, deviceId) => {
        const libraries = userOf(userId)?.libraries
        const hears = libraries === 'all' || (libraries?.includes('music') ?? false)
        return hears && (!deviceId || auth.devices.find(deviceId) !== null)
      },
    },
  )
  void musicPlayback.clean({ all: true })

  // watching only speeds the library scan up: a change asks for its title folder's scan
  const watch = createLibraryWatch({
    // each change goes to its root folder's kind
    onChange: (folder) =>
      media.rootFolders.list('shows').some((r) => isWithin(r.path, folder))
        ? shows.libraryScan.queue(folder)
        : media.rootFolders.list('music').some((r) => isWithin(r.path, folder))
          ? music.libraryScan.queue(folder)
          : movies.libraryScan.queue(folder),
    watch: options.watch,
    log: logger.child('watch'),
  })
  const syncWatch = () =>
    watch.sync(
      [
        ...media.rootFolders.list('movies'),
        ...media.rootFolders.list('shows'),
        ...media.rootFolders.list('music'),
      ].map((f) => f.path),
    )
  syncWatch()
  // root folders added or removed announce `settings.updated` (the root folder routes)
  const stopWatchSync = events.subscribe((e) => {
    if (e.topic === 'settings.updated') syncWatch()
  })
  // ffmpeg, for syncing subtitles to the audio: missing is a health warning, and each sync fails
  // with the same reason (ADR 0044)
  let ffmpegMissing = false
  void binaryAvailable(ffmpegBinary()).then((ok) => {
    ffmpegMissing = !ok
    if (!ok) log.warn('ffmpeg isn’t installed, so subtitles can’t be synced to the audio')
  })
  // unar, found as ffprobe is: missing is a health note and a clear reason on each archive's import
  let unarMissing = false
  void unarAvailable(unarBinary()).then((ok) => {
    unarMissing = !ok
    if (!ok) log.warn('unar isn’t installed, so downloads in archives can’t be imported')
  })

  // the torrent engine: hashing in the worker pool, every torrent's files vetted before a byte
  // downloads, and no networking until the VPN hands it a binding (ADR 0037, 0040)
  const client = readSetting<DownloadClientSettings>(
    db,
    DOWNLOAD_CLIENT_KEY,
    DEFAULT_DOWNLOAD_CLIENT,
  )
  const torrentLog = logger.child('downloads')
  let onEngineEvent: Parameters<typeof createTorrentEngine>[0]['emit'] = () => {}
  const engine = createTorrentEngine({
    db,
    logger,
    clock,
    hash: (data) => workers.run<string>({ module: HASH_WORKER, fn: 'sha1', input: data }),
    vet: (files) => vetFiles(files.map((f) => f.path)),
    port: options.torrent?.port ?? (options.memory ? 0 : client.port),
    dht: (options.torrent?.dht ?? !options.memory) ? { enabled: true } : undefined,
    utp: client.utp,
    emit: (e) => onEngineEvent?.(e),
    encryption: client.encryption,
    // 6b: the router opens the port only with the UPnP switch on and no VPN set: a mapping on the
    // home router does nothing for a tunnel (the plan's Production features)
    portMapping: {
      wanted: () =>
        readSetting<DownloadClientSettings>(db, DOWNLOAD_CLIENT_KEY, DEFAULT_DOWNLOAD_CLIENT)
          .upnp && vpn.direct(),
    },
  })
  await engine.start()

  const downloads = createDownloads({
    db,
    clock,
    logger: torrentLog,
    events,
    jobs,
    engine,
    indexers,
    fetch: indexerFetch,
    movie: movieOf,
    async search(itemId, versionId) {
      const movie = movieOf(itemId)
      const input = movie ? automation.inputFor(movie.tmdbId, versionId) : null
      return input ? (await indexers.search(input)).releases : []
    },
    show: (itemId) => titleOf(itemId, 'show'),
    episodeNumbers,
    async searchEpisodes(itemId, scope) {
      const show = titleOf(itemId, 'show')
      const input = show ? showSearch.inputFor(show.tmdbId, scope) : null
      // the grabs it leads to are automatic: a site that lists only anime is passed by
      return input
        ? (await indexers.searchEpisodes({ ...input.search, automatic: true })).releases
        : []
    },
    downloadsFolder: () => folders().downloads,
    history: (entry) => {
      media.history.write(entry)
    },
    failed: (failure) => notify?.onFailed(failure),
    async importer(input) {
      if (input.episodeIds) {
        const shown = await shows.importDownload({
          showItemId: input.itemId,
          episodeIds: input.episodeIds,
          folder: input.path,
          releaseTitle: input.releaseTitle,
          quality: input.quality,
          indexer: input.indexer,
          downloadId: input.downloadId,
          grabbedAnyway: input.grabbedAnyway,
          force: input.force,
        })
        if (shown.status === 'imported') {
          // one message for the download, a season pack's for its season (HT-109)
          notify?.episodesImported({
            downloadId: input.downloadId,
            showItemId: input.itemId,
            files: shown.files,
          })
          return { ok: true, transfer: shown.transfer }
        }
        return { ok: false, reason: shown.reason, ...(shown.replace ? { replace: true } : {}) }
      }
      const result = await movies.importDownload({
        itemId: input.itemId,
        versionId: input.versionId,
        folder: input.path,
        releaseTitle: input.releaseTitle,
        quality: input.quality,
        indexer: input.indexer,
        downloadId: input.downloadId,
        grabbedAnyway: input.grabbedAnyway,
        force: input.force,
      })
      if (result.status === 'imported') return { ok: true, transfer: result.transfer }
      return result.status === 'blocked' && result.replace
        ? { ok: false, reason: result.reason, replace: true }
        : { ok: false, reason: result.reason }
    },
    // a category's folder and the watch folder: inside the data root or the downloads folder,
    // checked the way the importer checks paths (symlinks resolved first)
    checkFolder: (path) => checkPath(path, [resolve(config.dataDir), folders().downloads]),
  })
  onEngineEvent = downloads.onEngineEvent
  // shows' searches, their sweep and RSS's grabs for them (Phase 5 C1, HT-109)
  const showSearch = createShowSearchJobs({
    jobs,
    events,
    logger,
    shows,
    indexers,
    downloads,
    now: () => clock.now(),
  })
  showSearch.schedule(clock.now())
  // RSS, the backlog sweep and each movie's search (checkpoint 8a)
  const automation = createAutomation({
    jobs,
    events,
    logger,
    movies,
    indexers,
    downloads,
    itemId: (tmdbId) => movieRow(tmdbId)?.id ?? null,
    now: () => clock.now(),
    shows: showSearch,
  })
  automation.schedule(clock.now())
  // import lists (checkpoint 8a): through the fetch seam, Trakt's account sealed in a setting
  const listFetch = options.lists?.fetch ?? outside
  const listLibrary = createListLibrary({
    db,
    media,
    movies,
    canSearch: () => indexers.hasEnabled(),
  })
  const pick = (given: string | null | undefined, configured: string | undefined) =>
    given !== undefined ? (given ?? undefined) : configured
  const lists = createLists({
    db,
    clock,
    events,
    jobs,
    logger,
    fetch: listFetch,
    metadata,
    trakt: createTrakt({
      db,
      clock,
      sealer,
      fetch: listFetch,
      clientId: pick(options.lists?.traktClientId, config.traktClientId),
      clientSecret: pick(options.lists?.traktClientSecret, config.traktClientSecret),
      userAgent: `highsea/${version}`,
    }),
    library: listLibrary,
    onAdded: (run) => notify?.onListAdded(run),
  })
  lists.schedule(clock.now())
  downloads.defineJobs()
  // the stall check every few minutes (ADR 0038), as indexers.schedule() does for its jobs
  downloads.schedule()
  const stopDownloads = downloads.start()

  // the dashboard's Network (HT-60): the torrents' rates, and the bytes `/stream` sends
  const networkActivity = createNetworkActivity({
    clock,
    torrents: () => downloads.rate(),
    counts: () => downloads.counts(),
    streams: () => {
      const playing = nowPlaying.list().sessions.filter((x) => !x.stopped && x.state !== 'paused')
      return {
        local: playing.filter((x) => x.network !== 'remote').length,
        remote: playing.filter((x) => x.network === 'remote').length,
      }
    },
  })
  // tests take their samples by hand
  const stopNetworkActivity = options.manualTicks ? () => {} : networkActivity.start()
  // the dashboard's Weather (HT-60): asks nothing until a widget has a place
  const weather = createWeather({ fetch: options.weather?.fetch ?? outside, clock, logger })
  // the dashboard's HT-173 widgets, and the daily disk sample Storage's forecast reads
  const dismissals = createDismissals({ db, clock })
  const dashboard = createDashboardFigures({
    raw: database.raw,
    clock,
    logger,
    jobs,
    // free space alone: what uses each disk adds up the library, for every ask of Needs you
    disks: options.dashboard?.disks ?? (() => disks(diskFolders())),
    issues: () => runtime.issues(),
    dismissed: (i) => dismissals.has(i),
    indexers: () => indexers.list(),
    history: () => nowPlaying.history(),
  })
  dashboard.schedule(clock.now())
  // the watch folder (6b): a timer the runtime owns; tests tick it by hand
  const watchFolder = createWatchFolder({
    clock,
    logger: torrentLog,
    settings: downloads.settings,
    checkFolder: (path) => checkPath(path, [resolve(config.dataDir), folders().downloads]),
    add: (input) => downloads.add(input),
  })
  const stopWatching = options.manualTicks ? () => {} : watchFolder.start()

  // the IP blocklist (6b): fetched daily through the fetch seam, kept in the config folder
  const ipBlocklist = createIpBlocklist({
    db,
    jobs,
    clock,
    logger: torrentLog,
    events,
    fetch: outside,
    engine,
    configDir: config.configDir,
  })
  ipBlocklist.defineJobs()
  const stopIpBlocklist = ipBlocklist.start()

  const containerNetwork =
    options.containerNetwork !== undefined ? options.containerNetwork : detectContainerNetwork()
  // the store that wrote highsea's compose file or template sets HIGHSEA_INSTALL; a compose file
  // the owner wrote doesn't (ADR 0042, 2026-11-19)
  const installKind =
    options.install !== undefined ? options.install : installFrom(process.env.HIGHSEA_INSTALL)
  const vpn = createVpn({
    db,
    sealer,
    logger,
    clock,
    events,
    fetch: outside,
    providers: () => vpnProviders.providers(),
    hostNetwork: () => containerNetwork === 'host',
    install: () => installKind,
    // an in-memory runtime (tests, the sweeps) never changes the host's network
    ...(options.memory
      ? {
          runner: async (cmd) => {
            throw new CommandFailed(cmd.op, 'platform', 'Not in an in-memory runtime.')
          },
        }
      : {}),
    onBinding: (binding) => (options.torrent?.offline ? undefined : engine.setBinding(binding)),
    // a forwarded port becomes the engine's listening port (6b); none keeps the one it has
    onForwardedPort: (port) => {
      if (port !== null && !options.torrent?.offline)
        engine.setPort(port).catch((e) =>
          torrentLog.warn('couldn’t listen on the forwarded port', {
            error: (e as Error).message,
          }),
        )
    },
    listeningPort: () => engine.port(),
  })
  vpnRef = vpn
  vpn.start()

  // the one-time importers (ADR 0041): Radarr, Sonarr and qBittorrent through the fetch seam, credentials
  // sealed in the job's payload, root folders added only inside the data root
  const migrationLog = logger.child('migration')
  const radarr = createRadarrImporter({
    db,
    jobs,
    clock,
    events,
    logger: migrationLog,
    fetch: outside,
    sealer,
    media,
    movies,
    downloads,
    allowedRoots: () => [resolve(config.dataDir)],
  })
  const sonarr = createSonarrImporter({
    db,
    jobs,
    clock,
    events,
    logger: migrationLog,
    fetch: outside,
    sealer,
    media,
    shows,
    allowedRoots: () => [resolve(config.dataDir)],
  })
  const qbittorrent = createQbittorrentImporter({
    db,
    jobs,
    clock,
    events,
    logger: migrationLog,
    fetch: outside,
    sealer,
    downloads,
    engine,
    checkFolder: (path) => checkPath(path, [resolve(config.dataDir), folders().downloads]),
    grabs: radarr.grabs,
  })

  const personalization = createPersonalization(
    {
      db,
      clock,
      events,
      serverName: () => identity().name,
      rename,
    },
    // the person's live featured rows (checkpoint 8c), then the built-in ones
    { homeRows: (userId) => [...curation.rows(userId), ...homeRows(db)] },
  )

  // curation (8c): announcements and featured sections, resolved per person and app
  // smart collections (8d): answered in SQL when read; a change tells curation, whose sections
  // may draw on one
  const collections = createCollections({
    db,
    clock,
    events,
    logger,
    library: createCollectionLibrary({
      db,
      clock,
      movies,
      certifications: () => metadata.certifications()?.map((c) => c.certification) ?? null,
      artPick: metadata.artwork.pick,
    }),
    changed: () => curation.refresh(),
  })
  collections.adoptFilterSections()

  const curation = createCuration({
    db,
    clock,
    events,
    jobs,
    logger,
    library: createCurationLibrary({ db, clock, movies, shows, music }),
    smart: collections,
    arrangement: (who) => personalization.home.layout(who),
  })
  curation.defineJobs()
  curation.schedule(clock.now())

  // the owner's tools (8b): settings, logs, crash reports, backups, updates and /metrics
  const operations = createOperations({
    db,
    raw: database.raw,
    copyDatabase: upkeep.copyTo,
    jobs,
    clock,
    logger,
    events,
    configDir: config.configDir,
    version,
    startedAt,
    defaultLogLevel: config.logLevel,
    setLogLevel: (level) => {
      logLevel = level
    },
    followTimeZone: options.followTimeZone,
    logs,
    logFiles,
    catalog,
    restart: () => {
      const restart =
        options.restart ??
        (() => void runtime.shutdown().finally(() => process.exit(RESTART_EXIT_CODE)))
      // after the response that asked for it has gone
      unref(setTimeout(restart, 250))
    },
    sources: {
      clientsConnected: () => network.clientsConnected(),
      engine: () => engine.status(),
    },
  })
  sinks.push(operations.logs.announce)

  // notifications (8b): the connections, and the runtime's ears for them
  const notifications = createNotifications({
    db,
    clock,
    events,
    jobs,
    logger,
    sealer,
    fetch: options.notifications?.fetch ?? outside,
    locale: () => operations.general.get().language,
    mail: createMailBrand({
      serverName: () => identity().name,
      externalUrl: () => network.externalUrl(),
      general: () => operations.general.get(),
      mark: () => personalization.appearance.mark(),
      poster: (tmdbId) => metadata.cachedMovie(tmdbId)?.art.poster ?? null,
      image: (parts) => metadata.images.get(parts),
    }),
    // a connection with tags hears only movies sharing one (checkpoint 8c)
    movieTags: (tmdbId) => media.tags.ofMovie(tmdbId),
    // and an episode's event only shows sharing one (HT-109)
    showTags: (tmdbId) => media.tags.ofShow(tmdbId),
    vapidSubject: () => {
      if (options.notifications?.vapidSubject !== undefined)
        return options.notifications.vapidSubject
      // RFC 8292 § 2.1: an https URL the push service can reach the operator at
      const url = network.externalUrl()
      return url?.startsWith('https:') ? url : null
    },
  })
  notifications.schedule(clock.now())
  notify = createNotify({
    db,
    clock,
    logger,
    sealer,
    notifications,
    poster: (tmdbId) => metadata.cachedMovie(tmdbId)?.art.poster ?? null,
    showPoster: (tmdbId) => metadata.cachedShow(tmdbId)?.art.poster ?? null,
    externalUrl: () => network.externalUrl(),
    issues: () => runtime.issues(),
    dismissals,
    general: () => operations.general.get(),
  })
  const notifyRef = notify
  // before operations start: they announce an update the catalog already knows
  const stopUpdateNotes = events.subscribe((e) => {
    const version = e.topic === UPDATES_TOPIC ? e.ids?.[0] : undefined
    if (version) notifyRef.updateAvailable(version)
  })
  const healthTimer = options.manualTicks
    ? null
    : setInterval(() => {
        try {
          labelled('health check', notifyRef.checkHealth)
        } catch (e) {
          log.warn('couldn’t compare the health issues', { error: (e as Error).message })
        }
      }, HEALTH_EVERY_MS)
  unref(healthTimer)
  // a turn of the event loop held past a second gets a line in the log, naming the timer's work
  // or the jobs running (HT-187): the NAS's 10-second stalls had none
  const loopWatch = createLoopWatch({
    logger: logger.child('event-loop'),
    context: () => {
      const running = jobs.runningTypes()
      return running.length ? { jobs: running } : {}
    },
    // how much of a long turn this thread spent computing: the rest was waiting, on the disk or
    // for a processor ffmpeg had (https://nodejs.org/api/process.html#processthreadcpuusagepreviousvalue)
    cpuMs: () => {
      const { user, system } = process.threadCpuUsage()
      return (user + system) / 1000
    },
  })
  if (!options.manualTicks) loopWatch.start()

  const stopOperations = operations.start(clock.now())
  const resources = createResourceMonitor()
  if (!options.manualTicks) resources.start()

  const runtime: Runtime = {
    config,
    version,
    startedAt,
    clock,
    logger,
    logs,
    events,
    database,
    db,
    jobs,
    sealer,
    workers,
    auth,
    network,
    personalization,
    metadata,
    media,
    movies,
    shows,
    music,
    musicPlayback,
    playback,
    transcodes,
    nowPlaying,
    networkActivity,
    weather,
    dashboard,
    playbackSettings,
    subtitles,
    catalog,
    indexers,
    automation,
    showSearch,
    lists,
    curation,
    collections,
    excludeFromLists: (tmdbIds) => lists.exclude(listLibrary.titles(tmdbIds)),
    engine,
    downloads,
    watchFolder,
    vpn,
    importers: { radarr, sonarr, qbittorrent },
    libraryWatch: { sync: syncWatch, problems: watch.problems, watching: watch.watching },
    folders,
    // starts in the downloads folder, where stray files usually are (A17), else the data root
    browse: (path) =>
      browse(
        [
          resolve(config.dataDir),
          ...media.rootFolders.list().map((f) => f.path),
          folders().downloads,
          ...downloads.categoryFolders(),
        ],
        path ?? (existsSync(folders().downloads) ? folders().downloads : undefined),
      ),
    browseFolders: (path) =>
      browseFolders(
        [
          resolve(config.dataDir),
          ...media.rootFolders.list().map((f) => f.path),
          folders().downloads,
          ...downloads.categoryFolders(),
        ],
        [config.configDir],
        path,
      ),
    itemId(tmdbId) {
      const row = movieRow(tmdbId)
      if (!row) throw new AppError('not-found', 'That movie isn’t in the library.')
      return row.id
    },
    identity,
    rename,
    publicInfo,
    setupComplete: () => isSetupComplete(db),
    starterPack: () =>
      indexers
        .catalog({ starter: true })
        .filter((d) => d.settings.every((f) => !f.required || f.default !== undefined)),
    detectSetup() {
      const accel = hardware.current().accel
      return {
        serverName: detectServerName(),
        folders: detectFolders(config),
        address: detectAddress(config),
        graphics: accel
          ? {
              name: hardware.paths().find((p) => p.id === accel.path)?.name ?? accel.device ?? '',
              path: accel.path,
            }
          : null,
      }
    },
    async completeSetup(input, meta) {
      if (isSetupComplete(db)) throw new AppError('not-found', 'Setup is already complete.')
      // everything that can be checked before the owner exists, so a mistake leaves nothing behind
      checkSetup(config, input)
      if (input.timeZone !== undefined && !isTimeZone(input.timeZone))
        throw new AppError('invalid', 'Choose a time zone from the list.', { field: 'timeZone' })
      const languages = [...new Set(input.subtitleLanguages ?? [])]
      if (languages.some((code) => !isLanguageCode(code)))
        throw new AppError('invalid', 'Choose subtitle languages from the list.', {
          field: 'subtitleLanguages',
        })
      const md = input.metadata ?? {}
      const key = md.key?.trim()
      // the key step checked the key already; checking again keeps a bad one from being stored
      if (key) await metadata.settings.checkKey(key)
      // decided before saveSetup makes a missing folder, from what the folders held when setup began
      const readOnlyAtSetup: Partial<Record<LibraryKind, boolean>> = {}
      for (const kind of ['movies', 'shows', 'music'] as const) {
        const path = input.folders[kind]?.trim()
        if (path) readOnlyAtSetup[kind] = libraryReadOnly(input.folders, kind, resolve(path))
      }
      const owner = await auth.createOwner(input.owner, meta)
      saveSetup({ db, config, clock, events }, input, rename, input.serverName)
      // the browser's time zone, or the one picked on Review, over the host's (4.3c)
      if (input.timeZone)
        operations.general.update({ ...operations.general.get(), timeZone: input.timeZone })
      // remote access by a forwarded port asks the router now, with the owner's consent given
      void network.applyRouter()
      // the contract checked their shape; the owner's locale when the step sent them
      if (md.language !== undefined || md.region !== undefined)
        metadata.settings.update({ language: md.language, region: md.region })
      // setup's movies folder is the first root folder (setup.ts › MediaFolders). Shows' and
      // music's are kept as root folders of their kind, for parts B and D. Each is one highsea only
      // reads when the owner said so on Review, or by default when it already held something
      // (ADR 0063, 2026-11-17); one mounted read-only is read-only whatever was chosen
      const kinds = [
        ['movies', input.folders.movies],
        ['shows', input.folders.shows],
        ['music', input.folders.music],
      ] as const
      for (const [kind, path] of kinds) {
        if (!path?.trim()) continue
        try {
          if (!media.rootFolders.find(resolve(path)))
            media.rootFolders.add({
              path: resolve(path),
              kind,
              readOnly: readOnlyAtSetup[kind] ?? false,
            })
        } catch (e) {
          log.warn('couldn’t add a folder from setup as a root folder', {
            kind,
            error: (e as Error).message,
          })
        }
      }
      syncWatch()
      if (key)
        try {
          await metadata.settings.setKey(key)
        } catch (e) {
          // the owner exists now: setup finishes, and the key is added in Settings › General
          log.warn('couldn’t save the TMDB key at setup', { error: (e as Error).message })
        }
      // the movies already in the folder, matched with the key just saved
      const folder = resolve(input.folders.movies)
      if (media.rootFolders.find(folder)) movies.libraryScan.queue(folder)
      // and the shows: each folder added where it is when it's identified surely
      const showsFolder = input.folders.shows?.trim() ? resolve(input.folders.shows) : null
      if (showsFolder && media.rootFolders.find(showsFolder, 'shows'))
        shows.libraryScan.queue(showsFolder)
      // and the music: read where it is, grouped by its tags
      const musicFolder = input.folders.music?.trim() ? resolve(input.folders.music) : null
      if (musicFolder && media.rootFolders.find(musicFolder, 'music'))
        music.libraryScan.queue(musicFolder)
      // the indexer step: added once the owner exists, each tested first. Not awaited, so a slow
      // or unreachable site doesn't hold up Finish for its 30 seconds; they appear on the
      // dashboard as they pass, and one that fails is logged and can be added from Indexers
      const pack = new Set(runtime.starterPack().map((d) => d.id))
      const chosen = [...new Set(input.indexers ?? [])].filter((id) => pack.has(id))
      if (chosen.length)
        void Promise.allSettled(
          chosen.map((id) =>
            indexers.add(id).catch((e) => {
              log.warn('couldn’t add an indexer at setup', {
                definition: id,
                error: (e as Error).message,
              })
            }),
          ),
        )
      // the subtitle step: the chosen languages into the seeded profile
      if (languages.length) subtitles.profiles.fromSetup(languages)
      log.info('setup complete', { owner: owner.username })
      return auth.signInAfterSetup(owner.id, meta)
    },
    server() {
      const { id, name } = identity()
      return {
        id,
        name,
        version,
        branding: personalization.appearance.branding(),
        addresses: { local: localAddresses(config.port), public: network.externalUrl() },
        setupComplete: isSetupComplete(db),
        clientsConnected: network.clientsConnected(),
        catalogVersion: catalog.version(),
      }
    },
    status() {
      const filed = new Map(
        database.raw
          .all(
            `SELECT i.root_folder AS root, coalesce(sum(f.size), 0) AS n FROM media_files f
             JOIN media_items i ON i.id = f.item_id GROUP BY i.root_folder
             UNION ALL
             SELECT a.root_folder AS root, coalesce(sum(t.size), 0) AS n FROM music_tracks t
             JOIN music_albums a ON a.id = t.album_id GROUP BY a.root_folder`,
          )
          .map((r) => [String(r.root), Number(r.n)]),
      )
      const downloaded = Number(
        database.raw.all('SELECT coalesce(sum(downloaded), 0) AS n FROM torrents')[0]?.n ?? 0,
      )
      return {
        version,
        startedAt,
        uptime: Math.max(0, Math.floor((clock.now() - startedAt) / 1000)),
        clientsConnected: network.clientsConnected(),
        catalogVersion: catalog.version(),
        addresses: { local: localAddresses(config.port), public: network.externalUrl() },
        ...resources.now(),
        disks: disks(diskFolders({ filed, downloaded })),
      }
    },
    healthChecks: (role) =>
      runtime
        .issues()
        .filter((i) => !dismissals.has(i))
        .map((i) => checkView(i, role)),
    dismissedChecks: (role) =>
      runtime
        .issues()
        .filter((i) => dismissals.has(i))
        .map((i) => checkView(i, role)),
    dismissIssue(id) {
      const issue = runtime.issues().find((i) => i.id === id)
      if (!issue || !dismissals.dismiss(issue)) return false
      events.emit({ topic: 'health.updated' })
      return true
    },
    restoreIssue(id) {
      if (!dismissals.restore(id)) return false
      events.emit({ topic: 'health.updated' })
      return true
    },
    async retryIssue(id) {
      const issue = runtime.issues().find((i) => i.id === id)
      if (!issue || !actionsOf(issue).some((a) => a.kind === 'retry')) return null
      try {
        if (id === 'ip-blocklist') await ipBlocklist.refresh()
        else await catalog.check()
      } catch (e) {
        // each keeps what went wrong itself, for the check's message
        logger.warn('Trying a health check again failed.', { id, error: e })
      }
      events.emit({ topic: 'health.updated' })
      return runtime.issues().some((i) => i.id === id) ? 'failed' : 'fixed'
    },
    issues() {
      const out: HealthIssue[] = []
      const report = runtime.health()
      for (const c of report.checks)
        if (!c.ok)
          out.push({
            id: c.name,
            source: c.name,
            level: 'error',
            message: c.message ?? '',
            since: startedAt,
          })
      const tls = network.tlsProblem()
      if (tls)
        out.push({ id: 'tls', source: 'Network', level: 'error', message: tls, since: startedAt })
      const discovery = network.discoveryProblem()
      if (discovery)
        out.push({
          id: 'discovery',
          source: 'Network',
          level: 'warning',
          message: discovery,
          since: startedAt,
        })
      const net = network.settings()
      if (net.remoteAccess !== 'local-only' && net.externalUrl.startsWith('http:'))
        out.push({
          id: 'external-url',
          source: 'Network',
          level: 'warning',
          message:
            'The external URL isn’t HTTPS: passwords cross the internet unencrypted, and passkeys can’t work there.',
          since: startedAt,
        })
      // a reverse proxy highsea isn't set for (HT-53): an offer the owner confirms, never applied
      const proxy = network.proxyNotice()
      if (proxy) {
        const query = new URLSearchParams({
          proxy: '1',
          externalUrl: proxy.externalUrl,
          trustedProxies: proxy.trustedProxies,
        })
        out.push({
          id: 'reverse-proxy',
          source: 'Network',
          level: 'notice',
          message: `A reverse proxy looks to be in front of highsea, for ${proxy.host}. Set highsea up for it, so it knows who’s visiting and whether they came over HTTPS.`,
          since: proxy.since,
          actions: [{ kind: 'reverse-proxy', path: `/settings/network?${query}` }],
        })
      }
      // no key from the owner or the image (install-simplicity.md B): nothing new can be found
      const key = metadata.settings.get().key
      if (!key.set && !key.builtIn)
        out.push({
          id: 'tmdb-key',
          source: 'Metadata',
          level: 'warning',
          message:
            'There’s no TMDB key, so Discover, adding movies and refreshing their details don’t work. Add one in Settings › General › Metadata.',
          since: startedAt,
        })
      const router = network.router()
      if (router?.state === 'open')
        out.push({
          id: 'router',
          source: 'Network',
          level: 'ok',
          message: `Your router forwards port ${router.port} to highsea, through ${router.via === 'upnp' ? 'UPnP' : 'NAT-PMP'}.`,
          since: startedAt,
        })
      else if (router?.state === 'failed')
        out.push({
          id: 'router',
          source: 'Network',
          level: 'warning',
          message: `Your router didn’t forward port ${router.port} when highsea asked with UPnP or NAT-PMP. In your router’s settings, forward TCP port ${router.port} to this server, or turn on UPnP.`,
          since: startedAt,
        })
      for (const i of catalog.issues()) out.push({ ...i, source: 'Catalog', since: startedAt })
      for (const i of indexers.issues()) out.push({ ...i, source: 'Indexers' })
      for (const { refused, ...i } of downloads.issues())
        out.push({
          ...i,
          source: 'Downloads',
          ...(refused ? { actions: refusedActions(refused) } : {}),
        })
      for (const i of ipBlocklist.issues()) out.push({ ...i, source: 'Downloads' })
      for (const i of vpn.issues()) out.push({ ...i, source: 'VPN' })
      for (const i of subtitles.issues()) out.push({ ...i, source: 'Subtitles' })
      for (const i of notifications.issues()) out.push({ ...i, source: 'Connections' })
      if (ffmpegMissing)
        out.push({
          id: 'ffmpeg-missing',
          source: 'Subtitles',
          level: 'warning',
          message:
            'ffmpeg isn’t installed, so subtitles can’t be synced to the audio. Install FFmpeg, or set HIGHSEA_FFMPEG to its path.',
          since: startedAt,
        })
      if (unarMissing)
        out.push({
          id: 'unar-missing',
          source: 'Import',
          level: 'warning',
          message:
            'unar isn’t installed, so downloads that come as archives can’t be imported. Install unar, or set HIGHSEA_UNAR to its path.',
          since: startedAt,
        })
      if (restoreFailure)
        out.push({
          id: 'restore-failed',
          source: 'Backups',
          level: 'error',
          message: `The restore from ${restoreFailure.id} didn’t work, so the server went back to the database it had: ${restoreFailure.message}`,
          since: restoreFailure.at,
        })
      if (isSetupComplete(db)) {
        const library = [
          ...media.rootFolders.list().map((f) => ({
            label: f.kind,
            path: f.path,
            readOnly: f.readOnly,
          })),
          { label: 'downloads', path: folders().downloads },
        ]
        for (const i of folderIssues(library))
          out.push({ ...i, source: 'Library', since: startedAt })
      }
      // imports that had to copy, and before the first one, what the hardlink check found at start
      const copied = new Set(movies.copying().map((c) => c.root))
      if (isSetupComplete(db))
        for (const i of linkCheck(
          // a folder highsea only reads takes no imports, so hardlinks don't matter there
          media.rootFolders
            .list('movies')
            .filter((f) => !f.readOnly)
            .map((f) => f.path),
        ))
          if (!copied.has(i.id.slice('copying:'.length)))
            out.push({ ...i, source: 'Import', since: startedAt })
      for (const c of movies.copying())
        out.push({
          id: `copying:${c.root}`,
          source: 'Import',
          level: 'warning',
          message:
            c.fallback === 'cross-device'
              ? `Imports into ${c.root} are copied, not hardlinked, because the downloads folder is on another disk. Each film takes its space twice while it seeds. Keep downloads and movies under one /data folder, on one disk.`
              : `Imports into ${c.root} are copied, not hardlinked, because the disk doesn’t support hardlinks. Each film takes its space twice while it seeds.`,
          since: c.since,
        })
      for (const p of watch.problems())
        out.push({
          id: `watch:${p.root}`,
          source: 'Library',
          level: 'notice',
          message: `${p.root} isn’t watched for changes (${p.message}). The library scan still finds them every 12 hours.`,
          since: startedAt,
        })
      for (const i of hardware.issues())
        out.push({ ...i, source: 'Playback', level: 'notice', since: startedAt })
      // Storage's forecast (HT-173): a disk that fills within 60 days at its pace
      out.push(...dashboard.forecastIssues())
      return out
    },
    health() {
      const checks: HealthReport['checks'] = []
      try {
        database.raw.all('SELECT 1')
        checks.push({ name: 'database', ok: true })
      } catch (e) {
        checks.push({ name: 'database', ok: false, message: (e as Error).message })
      }
      return { status: checks.every((c) => c.ok) ? 'ok' : 'degraded', checks }
    },
    operations,
    notifications: Object.assign(notifications, {
      checkHealth: notifyRef.checkHealth,
      movieAdded: notifyRef.movieAdded,
      verifyImage: notifyRef.verifyImage,
      mailLink: notifyRef.mailLink,
    }),
    onShutdown(fn) {
      shutdownHooks.push(fn)
    },
    async shutdown() {
      log.info('shutting down')
      for (const fn of shutdownHooks.reverse()) {
        try {
          await fn()
        } catch (e) {
          log.error('a shutdown step failed', { error: (e as Error).message })
        }
      }
      // what the hardware check runs is stopped, and waited for, before the data folder can go
      hardware.stop()
      await lookingAtHardware
      await solver.stop()
      await vpn.stop()
      stopWatching()
      stopWatchSync()
      watch.stop()
      stopDownloads()
      stopNetworkActivity()
      stopIpBlocklist()
      await engine.close()
      playback.close()
      nowPlaying.close()
      playbackSettings.close()
      await transcodes.close()
      movies.close()
      shows.close()
      markers.close()
      stopSubtitles()
      stopIndexers()
      await network.close()
      await jobs.drain()
      await workers.close()
      stopOperations()
      operations.stop()
      stopUpdateNotes()
      if (healthTimer) clearInterval(healthTimer)
      loopWatch.stop()
      resources.stop()
      await upkeep.close()
      database.raw.close()
      logFiles.close()
      if (g.__highsea === runtime) g.__highsea = undefined
    },
  }
  g.__highsea = runtime
  await network.startDiscovery()
  void network.applyRouter()
  log.info('booted', { version, database: database.driver, configDir: config.configDir })
  return runtime
}

/** Where the version that last ran is kept, for the manifest of a backup made before an update. */
/** A checkpoint slower than this is logged: the disk was busy, though nothing waited for it. */
const SLOW_CHECKPOINT_MS = 1_000
const VERSION_KEY = 'runtime.version'

/**
 * EX_TEMPFAIL from sysexits(3): a temporary failure, to be retried. Docker's `unless-stopped` and
 * `on-failure` restart policies both bring the container back on it (Docker's docs, "Start
 * containers automatically").
 */
export const RESTART_EXIT_CODE = 75

/** A setting, or its defaults when the database is new and has no settings table yet. */
function readSettingSafely<T extends object>(db: Db, key: string, defaults: T): T {
  try {
    return readSetting(db, key, defaults)
  } catch {
    return defaults
  }
}

/** Reads `/config/secret.key`, creating it (readable by this user only) on first boot. */
function loadSecretKey(path: string): Uint8Array {
  if (existsSync(path)) {
    const key = readFileSync(path)
    if (key.length !== SECRET_KEY_BYTES)
      throw new Error(
        `${path} isn’t a highsea secret key (${key.length} bytes, not ${SECRET_KEY_BYTES}).`,
      )
    return key
  }
  const key = generateSecretKey()
  writeFileSync(path, key, { mode: 0o600 })
  chmodSync(path, 0o600)
  return key
}

/** Non-internal IPv4 addresses, as URLs on `port`. */
export function localAddresses(port: number): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => `http://${a?.address}:${port}`)
}
