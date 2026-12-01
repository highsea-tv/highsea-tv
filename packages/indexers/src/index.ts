// SPDX-License-Identifier: AGPL-3.0-only

export {
  BROWSER_USER,
  chromiumArgs,
  chromiumLauncher,
  type Launcher,
  type LaunchOptions,
  type Started,
} from './challenge/browser.ts'
export { Cdp, type CdpEvent } from './challenge/cdp.ts'
export { challengeOf, type Found } from './challenge/detect.ts'
export { passingFetch, withClearance } from './challenge/fetch.ts'
export {
  type BrowserProxy,
  type Egress,
  hostAllowed,
  isPublicAddress,
  startProxy,
} from './challenge/proxy.ts'
export {
  type Clearance,
  createSolver,
  type Solver,
  type SolverDeps,
  type SolverState,
} from './challenge/solver.ts'
export * from './context.ts'
export {
  baseUrlOf,
  episodeTag,
  type RunContext,
  type RunResult,
  readDetails,
  runSearch,
  type SearchQuery,
  type SettingValue,
} from './engine.ts'
export {
  ASSUMED_EPISODE_MINUTES,
  chooseReleases,
  type EpisodeFacts,
  type EpisodeLeftOutReason,
  type EpisodeReleaseView,
  type EpisodeScope,
  type EpisodeSearchResult,
  episodeReasons,
  episodesOf,
  matchesShow,
  runtimeOf,
  type ShowRssTarget,
  type ShowSearchInput,
  scopeKey,
  showMatcher,
} from './episode-search.ts'
export { type Caps, readCaps, readItems, tvCategoryIds } from './feed.ts'
export { type Fetched, fetchRelease, MAX_TORRENT_BYTES } from './grab.ts'
export {
  BACKOFF_STEPS_MS,
  backoffDelay,
  FAILING_AFTER_MS,
  type Health,
  type IndexerStats,
} from './health.ts'
export { type ChallengeKind, type FailureKind, IndexerError, joinUrl, redact } from './http.ts'
export { createRateLimiter, type RateLimiter, type RateRule } from './rate-limit.ts'
export { fetchable, type IndexerRelease } from './release.ts'
export { readsDetails } from './scrape.ts'
export {
  DEFAULT_MINIMUM_SEEDERS,
  flagsOf,
  type LeftOutReason,
  matchesMovie,
  RELEASES_TTL_MS,
  type ReleaseView,
  RSS_SEEN_MS,
  type RssResult,
  type RssTarget,
  rssMatcher,
  type SearchInput,
  type SearchResult,
} from './search.ts'
export * from './service.ts'
export type { SettingsView } from './settings.ts'
export { parseDate, parseSize } from './values.ts'
