// SPDX-License-Identifier: AGPL-3.0-only
// The public API's contract (ADR 0006): every route's method, path, inputs and responses, as zod
// schemas with OpenAPI metadata. The server implements these routes; the SDK calls them; the
// OpenAPI document is generated from them. The prototype's draft types
// (packages/mock/src/types.ts) move here a route group at a time.
export * from './accounts.ts'
export * from './artwork.ts'
export * from './collections.ts'
export * from './common.ts'
export * from './connections.ts'
export * from './curation.ts'
export * from './download-lists.ts'
export * from './downloads.ts'
export * from './events.ts'
export * from './importers.ts'
export * from './indexers.ts'
export * from './item-work.ts'
export * from './kinds.ts'
export * from './library.ts'
// drafted with HT-167, last so the OpenAPI document's schemas keep their order
export * from './library-bulk.ts'
export * from './library-import.ts'
export * from './lists.ts'
export * from './metadata.ts'
export * from './movies.ts'
export * from './music.ts'
export * from './music-library.ts'
export * from './operations.ts'
export * from './personalization.ts'
export * from './playback.ts'
export * from './playback-settings.ts'
export * from './profiles.ts'
export * from './quality.ts'
export * from './series.ts'
export * from './series-settings.ts'
export * from './sessions.ts'
export * from './settings.ts'
export * from './setup.ts'
export * from './shows.ts'
export * from './subtitles.ts'
export * from './system.ts'
export * from './tags.ts'
export * from './vpn.ts'
export * from './wanted.ts'
export * from './widgets.ts'

import { apiKeys, audit, auth, devices, links, me, users } from './accounts.ts'
import { artwork } from './artwork.ts'
import { collections, libraryCollections } from './collections.ts'
import { connections, pushSubscriptions } from './connections.ts'
import { announcements, clientHome, curation } from './curation.ts'
import { downloadLists } from './download-lists.ts'
import {
  blocklist,
  downloadSettingsRoutes,
  downloads,
  fs,
  history,
  manualImport,
  movieDownloadRoutes,
  queue,
  speedRoutes,
} from './downloads.ts'
import { importers } from './importers.ts'
import { catalog, indexers, releaseRoutes } from './indexers.ts'
import { itemWorkRoutes } from './item-work.ts'
import { library } from './library.ts'
import { bulkRoutes, filesRoutes, mergeRoutes } from './library-bulk.ts'
import { libraryImport } from './library-import.ts'
import { importLists } from './lists.ts'
import { metadata } from './metadata.ts'
import { movies, rootFolders } from './movies.ts'
import { music, playlists } from './music.ts'
import { musicLibrary } from './music-library.ts'
import { operationsSettings } from './operations.ts'
import { appearance, dashboard, home, preferences } from './personalization.ts'
import { playback } from './playback.ts'
import { playbackSettings, playbackStatusRoutes } from './playback-settings.ts'
import { profiles } from './profiles.ts'
import { quality } from './quality.ts'
import { series } from './series.ts'
import { seriesSettings } from './series-settings.ts'
import { sessions } from './sessions.ts'
import { settings } from './settings.ts'
import { setup } from './setup.ts'
import { shows } from './shows.ts'
import { subtitles } from './subtitles.ts'
import { system } from './system.ts'
import { tags } from './tags.ts'
import { vpn } from './vpn.ts'
import { wanted } from './wanted.ts'
import { widgets } from './widgets.ts'

/** Every route, by group. The SDK builds its methods from this. */
export const routes = {
  system: { ...system, ...speedRoutes, ...itemWorkRoutes },
  setup,
  auth,
  links,
  me,
  users,
  devices,
  apiKeys,
  settings: { ...settings, ...downloadSettingsRoutes, ...operationsSettings, ...playbackSettings },
  audit,
  dashboard,
  widgets,
  preferences,
  home: { ...home, ...clientHome },
  appearance,
  movies: { ...movies, ...releaseRoutes, ...movieDownloadRoutes },
  metadata,
  artwork,
  quality,
  rootFolders,
  library: { ...library, ...libraryCollections },
  playback: { ...playback, ...playbackStatusRoutes },
  sessions,
  indexers,
  catalog,
  queue,
  history,
  blocklist,
  downloads,
  downloadLists,
  fs,
  manualImport,
  libraryImport,
  importers,
  vpn,
  subtitles,
  wanted,
  importLists,
  connections,
  pushSubscriptions,
  curation,
  collections,
  announcements,
  tags,
  // drafted with B3 (one-client-platform-b.md), served since Phase 5 (shows B, music D)
  shows,
  music,
  playlists,
  profiles,
  // drafted with D3 (one-client-platform-d.md, answer 5): the admin's shows, as `shows` above
  // with Shows' settings (series-settings.ts): episode naming, episode sizes, profiles' use
  series: { ...series, ...seriesSettings },
  // drafted with HT-68 and served since Phase 5's part D: the admin's music, as `series` above
  musicLibrary,
  // drafted with HT-167 (library-in-bulk.md): served by the prototypes' mock only, 501 here
  bulk: bulkRoutes,
  files: filesRoutes,
  merge: mergeRoutes,
} as const
