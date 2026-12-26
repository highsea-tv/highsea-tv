// SPDX-License-Identifier: AGPL-3.0-only
// Shows as the admin keeps them (docs/product/shows.md), drafted with D3 of the one client platform
// (one-client-platform-d.md, the owner's answer 5): Sonarr's series, seasons and episodes,
// monitored or not, each episode with its file, and Add a show from TMDB. Served since Phase 5 B
// (@highsea-tv/media/shows); Search, the release search for a season or an episode and its grab
// since part C1; the admin draws Shows when public info's `sources` lists `shows`. The routes are at `/series`,
// Sonarr's own name for them, beside the apps' `/shows` (shows.ts), as the admin's collections sit beside the apps' (`/curation/collections` and
// `/library/collections`). A show is addressed by a string id: on the server its TMDB id
// ("2996", ADR 0064), in the prototypes' mock a slug ("the-lantern-keepers"); an episode's is its
// TMDB id too.
import { createRoute, z } from '@hono/zod-openapi'
import {
  API_PREFIX,
  access,
  body,
  errors,
  IdParam,
  IsoDate,
  IsoDay,
  json,
  noContent,
} from './common.ts'
import { QueueItem } from './downloads.ts'
import { Release, ReleaseSearch } from './indexers.ts'
import {
  DiscoverLists,
  DiscoverNetworks,
  DiscoverOptions,
  DiscoverPaging,
  DiscoverQuery,
  LibraryState,
} from './metadata.ts'

/**
 * Which episodes a show added watches, as Sonarr's Monitor choice: every one, only those not yet
 * aired, those without a file, the first season, or none.
 */
export const SHOW_MONITOR = ['all', 'future', 'missing', 'first-season', 'none'] as const

/** `unaired` until its air date; `cutoff-unmet` when its file is below its profile's cutoff. */
export const EPISODE_STATUS = [
  'available',
  'missing',
  'downloading',
  'cutoff-unmet',
  'unaired',
] as const

/** Where an episode's intro or credits mark came from (ADR 0067). */
export const MARKER_SOURCES = ['chapters', 'audio', 'owner'] as const

/**
 * An episode file's intro and where its credits start, in seconds, as the server found them or
 * the owner set them (Phase 5 C2, ADR 0067): from its chapters' names, from the sound its season's
 * episodes share, or the owner's, which the server never changes. A mark that's null with the
 * owner as its source is one the owner cleared.
 */
export const EpisodeMarkers = z
  .object({
    intro: z.object({ start: z.number().nonnegative(), end: z.number().nonnegative() }).nullable(),
    introSource: z.enum(MARKER_SOURCES).nullable(),
    credits: z.number().nonnegative().nullable(),
    creditsSource: z.enum(MARKER_SOURCES).nullable(),
    /** Whether the server has looked at this file yet: false until its season's turn comes. */
    checked: z.boolean(),
  })
  .openapi('EpisodeMarkers')

/**
 * The owner's intro and credits for an episode; a mark left out stays as it is, null clears it.
 * The intro ends after it starts.
 */
export const EpisodeMarkersPatch = z
  .object({
    intro: z
      .object({ start: z.number().nonnegative(), end: z.number().nonnegative() })
      .refine((r) => r.end > r.start, { message: 'The intro ends after it starts.' })
      .nullable()
      .optional(),
    credits: z.number().nonnegative().nullable().optional(),
  })
  .openapi('EpisodeMarkersPatch')

export const SeriesEpisode = z
  .object({
    id: z.string(),
    show: z.string(),
    season: z.number().int().min(0),
    number: z.number().int().min(0),
    title: z.string(),
    /** First aired. */
    aired: IsoDay,
    runtimeMinutes: z.number().int().nonnegative(),
    monitored: z.boolean(),
    status: z.enum(EPISODE_STATUS),
    /** Its file, or null; a multi-episode file names every episode it holds in `episodes`. */
    file: z
      .object({
        path: z.string(),
        size: z.number().nonnegative(),
        quality: z.string(),
        releaseGroup: z.string().nullable(),
        episodes: z.array(z.number().int()),
      })
      .nullable(),
    /** 0–100 while it downloads. */
    progress: z.number().min(0).max(100).optional(),
    /** Its file's intro and credits (Phase 5 C2); null without a file. */
    markers: EpisodeMarkers.nullable(),
  })
  .openapi('SeriesEpisode')

export const SeriesSeason = z
  .object({
    /** 0 for specials. */
    number: z.number().int().min(0),
    /** "Season 2", or "Specials". */
    title: z.string(),
    monitored: z.boolean(),
    poster: z.string(),
    episodes: z.array(SeriesEpisode),
  })
  .openapi('SeriesSeason')

/** A show in the admin's library: Sonarr's series. */
export const Series = z
  .object({
    id: z.string(),
    tmdbId: z.number().int(),
    title: z.string(),
    sortTitle: z.string(),
    year: z.number().int(),
    endYear: z.number().int().nullable(),
    /** Still making episodes, or not. */
    airing: z.boolean(),
    network: z.string(),
    genres: z.array(z.string()),
    synopsis: z.string(),
    rating: z.number(),
    certification: z.string(),
    runtimeMinutes: z.number().int().nonnegative(),
    monitored: z.boolean(),
    qualityProfileId: z.string(),
    languageProfileId: z.string(),
    rootFolder: z.string(),
    path: z.string(),
    /**
     * Its root folder is one highsea only reads (ADR 0063): nothing is searched for or imported
     * into it, so the admin hides monitoring and Search.
     */
    readOnly: z.boolean(),
    /** Files go in "Season 01" folders. */
    seasonFolders: z.boolean(),
    addedAt: IsoDate,
    /** The logo, for the admin's hero (HT-105): absent or null when there's none. */
    art: z.object({
      poster: z.string(),
      backdrop: z.string(),
      logo: z.string().nullable().optional(),
    }),
    /** Seasons, specials not counted. */
    seasons: z.number().int().nonnegative(),
    /**
     * Aired episodes monitored or with a file (Sonarr's count), how many of them have a file, and
     * the whole show's.
     */
    episodes: z.object({
      monitored: z.number().int().nonnegative(),
      have: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
    /** Bytes on disk. */
    size: z.number().nonnegative(),
    /** The next monitored episode to air, or null. */
    nextAiring: z
      .object({ id: z.string(), code: z.string(), title: z.string(), aired: IsoDay })
      .nullable(),
    /**
     * Stop upgrading (library-in-bulk.md › A, HT-172): the episodes' default; an episode stopped or
     * resumed on its own keeps its own.
     */
    stopUpgrading: z.boolean(),
    /** Drafted (C, HT-167): why it's listed under More than one file, if one of its episodes is. */
    duplicate: z.enum(['same-tier', 'replaced-kept', 'stray', 'halves']).nullable().optional(),
  })
  .openapi('Series')

/** A show with its seasons and episodes. */
export const SeriesDetail = Series.extend({ seasonList: z.array(SeriesSeason) }).openapi(
  'SeriesDetail',
)

/** A show TMDB knows, for Discover and Add a show. */
export const DiscoverSeries = z
  .object({
    id: z.string(),
    tmdbId: z.number().int(),
    title: z.string(),
    year: z.number().int(),
    endYear: z.number().int().nullable(),
    seasons: z.number().int().nonnegative(),
    network: z.string(),
    genres: z.array(z.string()),
    synopsis: z.string(),
    rating: z.number(),
    art: z.object({ poster: z.string(), backdrop: z.string() }),
    /** Added: highsea has a record of it, with episode files or not. `libraryState` says which. */
    inLibrary: z.boolean(),
    libraryState: LibraryState,
  })
  .openapi('DiscoverSeries')

/** An episode as TMDB lists it, for the page of a show that isn't in the library (HT-147). */
export const SeriesPreviewEpisode = z
  .object({
    id: z.string(),
    season: z.number().int().min(0),
    number: z.number().int().min(0),
    title: z.string(),
    /** First aired; null until TMDB has a date. */
    aired: IsoDay.nullable(),
    runtimeMinutes: z.number().int().nonnegative(),
  })
  .openapi('SeriesPreviewEpisode')

export const SeriesPreviewSeason = z
  .object({
    /** 0 for specials. */
    number: z.number().int().min(0),
    title: z.string(),
    poster: z.string(),
    episodes: z.array(SeriesPreviewEpisode),
  })
  .openapi('SeriesPreviewSeason')

/**
 * A show TMDB knows, by its id, in the library or not (HT-147, ADR 0014): what its page draws
 * before it's added, as a film's page draws `MovieMetadata`. Seasons are listed as
 * `SeriesDetail`'s are, specials first and then newest first.
 */
export const SeriesPreview = DiscoverSeries.extend({
  /** Still making episodes, or not. */
  airing: z.boolean(),
  certification: z.string(),
  runtimeMinutes: z.number().int().nonnegative(),
  art: z.object({
    poster: z.string(),
    backdrop: z.string(),
    logo: z.string().nullable().optional(),
  }),
  seasonList: z.array(SeriesPreviewSeason),
}).openapi('SeriesPreview')

/** A page of TMDB's shows, as `DiscoverPage` is for films: read on, `nextPage`, `sortInForce`. */
export const DiscoverSeriesPage = z
  .object({ items: z.array(DiscoverSeries), ...DiscoverPaging })
  .openapi('DiscoverSeriesPage')

/**
 * What Add a show sends. The server needs only the show's TMDB id; `title` and `year` are what the
 * dialog shows and the server reads TMDB's own. No language profile is `null`, left out, or the
 * empty string (ADR 0064's 2026-11-18 section).
 */
export const AddSeriesInput = z
  .object({
    tmdbId: z.number().int(),
    title: z.string().optional(),
    year: z.number().int().optional(),
    qualityProfileId: z.string(),
    languageProfileId: z.string().nullable().optional(),
    rootFolder: z.string().min(1),
    monitor: z.enum(SHOW_MONITOR),
    seasonFolders: z.boolean(),
    /** Look for the missing episodes once it's added. */
    search: z.boolean(),
  })
  .openapi('AddSeriesInput')

/** What a show's Edit and the bulk bar change. */
export const SeriesUpdate = z
  .object({
    monitored: z.boolean(),
    qualityProfileId: z.string(),
    languageProfileId: z.string(),
    rootFolder: z.string().min(1),
    seasonFolders: z.boolean(),
    /** Stop upgrading, or resume, as the episodes' default (HT-172); Cutoff unmet follows. */
    stopUpgrading: z.boolean(),
  })
  .partial()
  .openapi('SeriesUpdate')

/** A search for the whole show, a season or one episode (its id, as `SeriesEpisode.id`). */
export const SeriesSearch = z
  .object({ season: z.number().int().min(0).optional(), episode: z.string().optional() })
  .openapi('SeriesSearch')

/** What an interactive search is for: a season, or one episode in it (its id). */
export const EpisodeScope = z
  .object({ season: z.number().int().min(0).max(9999), episode: z.string().max(40).optional() })
  .openapi('EpisodeScope')

/** A show's release: a film's, with the episodes it brings. */
export const EpisodeRelease = Release.extend({
  season: z.number().int(),
  /** Its episode numbers in the season; every one for a season pack. */
  episodes: z.array(z.number().int()),
  /** A whole season. */
  pack: z.boolean(),
}).openapi('EpisodeRelease')

export const EpisodeReleaseSearch = ReleaseSearch.extend({
  releases: z.array(EpisodeRelease),
  /**
   * What each indexer answered with that isn't in `releases`: `other-show`, `other-episode`
   * (outside the season or episode asked for), `not-episode` (no season or episode in its name) or
   * `duplicate`.
   */
  leftOut: z.array(
    z.object({
      indexerId: z.string(),
      indexer: z.string(),
      reason: z.enum(['other-show', 'other-episode', 'not-episode', 'duplicate']),
      count: z.number().int(),
      found: z.number().int(),
    }),
  ),
}).openapi('EpisodeReleaseSearch')

export const GrabEpisodeReleaseInput = z
  .object({
    indexerId: z.string(),
    /** The search the release came from. */
    season: z.number().int().min(0).max(9999),
    episode: z.string().max(40).optional(),
    /** Grab anyway: a release the decision engine rejected, or one on the blocklist. */
    force: z.boolean().optional(),
  })
  .openapi('GrabEpisodeReleaseInput')

const Monitored = z.object({ monitored: z.boolean() })

const SERIES = `${API_PREFIX}/series`
const SeasonParams = IdParam.extend({
  season: z.coerce
    .number<number>()
    .int()
    .min(0)
    .openapi({ param: { name: 'season', in: 'path' } }),
})
const EpisodeParams = IdParam.extend({
  episodeId: z.string().openapi({ param: { name: 'episodeId', in: 'path' } }),
})

const served = access('staff')
/**
 * A file or folder under a shows root folder that couldn't be placed (Phase 5 B): a show folder
 * TMDB couldn't name surely, or a file whose name gives no episode the show has. Kept with its
 * reason, never guessed, until the owner matches or dismisses it in the admin.
 */
export const UnmatchedShowPath = z
  .object({
    path: z.string(),
    kind: z.enum(['show-folder', 'episode-file']),
    rootFolder: z.string(),
    /** The show whose folder holds the file (its TMDB id as a string); null for a show folder. */
    show: z.string().nullable(),
    /** A code: `no-match`, `ambiguous`, `no-episode-number`, `unknown-season` and so on. */
    reason: z.string(),
    /** The reason in words. */
    message: z.string(),
    size: z.number().int().nonnegative(),
    foundAt: IsoDate,
  })
  .openapi('UnmatchedShowPath')

/**
 * Matches something unmatched by hand: a show folder to the show it holds (`show`, its TMDB id),
 * imported as the library import does; an episode file to the episodes it holds of the show whose
 * folder it's in (`episodes`, one or several for a multi-episode file).
 */
export const UnmatchedMatch = z
  .object({
    path: z.string().min(1).max(4096),
    show: z
      .string()
      .regex(/^\d{1,10}$/)
      .optional(),
    episodes: z
      .array(
        z.object({
          season: z.number().int().min(0).max(9999),
          episode: z.number().int().min(1).max(99999),
        }),
      )
      .max(20)
      .optional(),
  })
  .openapi('UnmatchedShowMatch')

const UnmatchedPath = z.object({ path: z.string().min(1).max(4096) })

const refused = errors('unauthorized', 'forbidden')

// Static paths come before `/series/{id}`, which would match them too: register them first.
export const series = {
  discover: createRoute({
    method: 'get',
    path: `${API_PREFIX}/discover/shows`,
    tags: ['Series'],
    summary: 'Find shows on TMDB',
    description:
      'With `query`, TMDB’s TV search, every other parameter set aside. Without one, TMDB’s shows in `sort`’s order, narrowed by the filters, as Discover’s films are (HT-152): `trending` while nothing narrows, else `popular` in its place (`sortInForce`); `have` as for films; `release` (`aired`, a first episode by today; `unaired`, from tomorrow or not dated yet; both is no filter), `from` and `to` (years of the first episode), `rating`, `genre`, `lang`, `status` (`returning`, `ended`; both is no filter) and `network` (one TMDB network id). Films’ `people` and `runtime` answer 400 `invalid`. A page at a time, 20 a page. Library shows are marked `inLibrary`.',
    ...served,
    request: {
      query: z.object({
        ...DiscoverQuery,
        release: DiscoverLists.showWindows.optional(),
        status: DiscoverLists.statuses.optional(),
        network: z.coerce.number<number>().int().min(1).optional(),
      }),
    },
    responses: {
      200: json(DiscoverSeriesPage, 'A page of shows'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'rate-limited', 'unavailable'),
    },
  }),
  discoverOptions: createRoute({
    method: 'get',
    path: `${API_PREFIX}/discover/shows/options`,
    tags: ['Series'],
    summary: 'What Discover’s filters offer for shows',
    description:
      'TMDB’s TV genres in the metadata language and its languages, read weekly (HT-152). Networks are searched instead (`/discover/networks`).',
    ...served,
    responses: {
      200: json(DiscoverOptions, 'The genres and languages'),
      ...errors('unauthorized', 'forbidden'),
    },
  }),
  discoverNetworks: createRoute({
    method: 'get',
    path: `${API_PREFIX}/discover/networks`,
    tags: ['Series'],
    summary: 'Find TV networks, for Discover’s Network filter',
    description:
      'Up to 20 of TMDB’s networks whose name has `query`, those starting with it at a word first, the library’s shows’ networks first within each, then by name (HT-152). `id` answers that one network, so a filter carried in an address is named. TMDB’s daily network export is read weekly; before its first download the answer holds only the networks the server’s cached shows name, and `source` is `library`.',
    ...served,
    request: {
      query: z.object({
        query: z.string().max(200).optional(),
        id: z.coerce.number<number>().int().min(1).optional(),
      }),
    },
    responses: {
      200: json(DiscoverNetworks, 'Networks'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  rootFolders: createRoute({
    method: 'get',
    path: `${SERIES}/rootfolders`,
    tags: ['Series'],
    summary: 'The folders shows are filed under',
    description:
      'Settings › Media management’s folders for shows, for Add a show and a show’s Edit.',
    ...served,
    responses: {
      200: json(z.array(z.string()), 'Folders'),
      ...refused,
    },
  }),
  unmatched: createRoute({
    method: 'get',
    path: `${SERIES}/unmatched`,
    tags: ['Series'],
    summary: 'What under the shows’ folders couldn’t be matched',
    description:
      'Show folders and episode files kept unmatched by the library import and the scan, with why, by path. `rootFolder` narrows it to one folder.',
    ...served,
    request: { query: z.object({ rootFolder: z.string().min(1).max(4096).optional() }) },
    responses: {
      200: json(z.array(UnmatchedShowPath), 'By path'),
      ...refused,
    },
  }),
  matchUnmatched: createRoute({
    method: 'post',
    path: `${SERIES}/unmatched/match`,
    tags: ['Series'],
    summary: 'Match something unmatched by hand',
    description:
      'A show folder is imported as the show picked (409 `running` while a library import runs); an episode file is filed under the episodes picked, an episode another file held taken from it. 404 when the path isn’t unmatched.',
    ...served,
    request: { ...body(UnmatchedMatch) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found', 'conflict'),
    },
  }),
  dismissUnmatched: createRoute({
    method: 'post',
    path: `${SERIES}/unmatched/dismiss`,
    tags: ['Series'],
    summary: 'Dismiss something unmatched',
    description:
      'It leaves the list and the scan doesn’t offer it again; the file or folder stays where it is.',
    ...served,
    request: { ...body(UnmatchedPath) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  list: createRoute({
    method: 'get',
    path: SERIES,
    tags: ['Series'],
    summary: 'The shows in the library',
    description: '',
    ...served,
    responses: {
      200: json(z.array(Series), 'The shows'),
      ...refused,
    },
  }),
  add: createRoute({
    method: 'post',
    path: SERIES,
    tags: ['Series'],
    summary: 'Add a show',
    description: 'Adding one already here answers it as it is.',
    ...served,
    request: { ...body(AddSeriesInput) },
    responses: {
      200: json(SeriesDetail, 'The show added'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
  metadata: createRoute({
    method: 'get',
    path: `${SERIES}/{id}/metadata`,
    tags: ['Series'],
    summary: 'A show TMDB knows, in the library or not',
    description:
      'By TMDB id, for any show on TMDB, as `/movies/{id}/metadata` is for a film: its facts, seasons and episodes, and whether it’s in the library. Nothing is added. Answers 503 with `details.reason` `no-tmdb-key` or `tmdb-unreachable`, or 429 with `tmdb-rate-limited`, when the cache can’t answer and TMDB is needed.',
    ...served,
    request: { params: IdParam },
    responses: {
      200: json(SeriesPreview, 'The show'),
      ...errors('unauthorized', 'forbidden', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
  get: createRoute({
    method: 'get',
    path: `${SERIES}/{id}`,
    tags: ['Series'],
    summary: 'A show with its seasons and episodes',
    description: '404 when the show isn’t here.',
    ...served,
    request: { params: IdParam },
    responses: {
      200: json(SeriesDetail, 'The show'),
      ...errors('unauthorized', 'forbidden', 'not-found'),
    },
  }),
  update: createRoute({
    method: 'patch',
    path: `${SERIES}/{id}`,
    tags: ['Series'],
    summary: 'Change a show’s monitoring, profiles or folder',
    description: '',
    ...served,
    request: { params: IdParam, ...body(SeriesUpdate) },
    responses: {
      200: json(SeriesDetail, 'The show'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  remove: createRoute({
    method: 'delete',
    path: `${SERIES}/{id}`,
    tags: ['Series'],
    summary: 'Remove a show from the library',
    description: 'It stops being monitored; its files stay on disk unless `deleteFiles`.',
    ...served,
    request: {
      params: IdParam,
      query: z.object({ deleteFiles: z.enum(['true', 'false']).optional() }),
    },
    responses: {
      ...noContent,
      ...errors('unauthorized', 'forbidden', 'not-found'),
    },
  }),
  refresh: createRoute({
    method: 'post',
    path: `${SERIES}/{id}/refresh`,
    tags: ['Series'],
    summary: 'Refresh a show’s details from TMDB',
    description:
      'Queues TMDB’s refresh of the show and its seasons; new episodes and changed titles follow when it lands (`shows.updated`).',
    ...served,
    request: { params: IdParam },
    responses: {
      ...noContent,
      ...errors('unauthorized', 'forbidden', 'not-found'),
    },
  }),
  monitorSeason: createRoute({
    method: 'put',
    path: `${SERIES}/{id}/seasons/{season}/monitored`,
    tags: ['Series'],
    summary: 'Monitor a season, with every episode in it, or stop',
    description: '',
    ...served,
    request: { params: SeasonParams, ...body(Monitored) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  monitorEpisode: createRoute({
    method: 'put',
    path: `${SERIES}/{id}/episodes/{episodeId}/monitored`,
    tags: ['Series'],
    summary: 'Monitor one episode, or stop',
    description: '',
    ...served,
    request: { params: EpisodeParams, ...body(Monitored) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  setMarkers: createRoute({
    method: 'put',
    path: `${SERIES}/{id}/episodes/{episodeId}/markers`,
    tags: ['Series'],
    summary: 'Set or clear an episode’s intro and credits',
    description:
      'The owner’s word on an episode file’s intro and where its credits start (ADR 0067). A mark set or cleared here is kept when the server looks at the season again.',
    ...served,
    request: { params: EpisodeParams, ...body(EpisodeMarkersPatch) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  findMarkers: createRoute({
    method: 'delete',
    path: `${SERIES}/{id}/episodes/{episodeId}/markers`,
    tags: ['Series'],
    summary: 'Forget an episode’s marks and find them again',
    description:
      'Forgets what was set or found for an episode file’s intro and credits, and queues its season to be looked at again, from chapters and then the sound the episodes share.',
    ...served,
    request: { params: EpisodeParams },
    responses: {
      ...noContent,
      ...errors('unauthorized', 'forbidden', 'not-found'),
    },
  }),
  search: createRoute({
    method: 'post',
    path: `${SERIES}/{id}/search`,
    tags: ['Series'],
    summary: 'Search for a show’s, a season’s or an episode’s wanted episodes',
    description:
      'Looks for monitored, aired episodes with no file and says how many; the search runs in the background, a season at a time, and grabs what it finds (Downloads follows it). 409 `no-indexers` while no indexer is enabled, `read-only` when highsea only reads the show’s root folder.',
    ...served,
    request: { params: IdParam, ...body(SeriesSearch) },
    responses: {
      200: json(z.object({ found: z.number().int().nonnegative() }), 'How many it looks for'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found', 'conflict'),
    },
  }),
  interactiveSearch: createRoute({
    method: 'post',
    path: `${SERIES}/{id}/releases/search`,
    tags: ['Series'],
    summary: 'Search every usable indexer for a season or an episode now',
    description:
      'Judged by the show’s profile and the episode sizes, approved releases first; a season pack is approved only when every episode in it is monitored, aired and missing. The results are kept for 30 minutes per season or episode. 409 `no-indexers` while no indexer is enabled.',
    ...served,
    request: { params: IdParam, ...body(EpisodeScope) },
    responses: {
      200: json(EpisodeReleaseSearch, 'The releases'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found', 'conflict'),
    },
  }),
  releases: createRoute({
    method: 'get',
    path: `${SERIES}/{id}/releases`,
    tags: ['Series'],
    summary: 'The last search’s releases for a season or an episode, while they’re fresh',
    description: 'Best first; empty when there’s been no search in the last 30 minutes.',
    ...served,
    request: {
      params: IdParam,
      query: z.object({
        season: z.coerce.number<number>().int().min(0).max(9999),
        episode: z.string().max(40).optional(),
      }),
    },
    responses: {
      200: json(z.array(EpisodeRelease), 'The releases'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
    },
  }),
  grabRelease: createRoute({
    method: 'post',
    path: `${SERIES}/{id}/releases/{guid}/grab`,
    tags: ['Series'],
    summary: 'Grab a release from the last search of a season or an episode',
    description:
      'The guid is the release’s, URL-encoded. 409 when the decision engine rejected it, it’s on the blocklist (unless `force`) or its episodes are already downloading; 404 when the search results have expired; 503 when the indexer couldn’t send it.',
    ...served,
    request: {
      params: IdParam.extend({
        guid: z.string().openapi({ param: { name: 'guid', in: 'path' } }),
      }),
      ...body(GrabEpisodeReleaseInput),
    },
    responses: {
      200: json(QueueItem, 'Grabbed'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found', 'conflict', 'unavailable'),
    },
  }),
} as const

export type SeriesEpisode = z.infer<typeof SeriesEpisode>
export type EpisodeMarkers = z.infer<typeof EpisodeMarkers>
export type EpisodeMarkersPatch = z.infer<typeof EpisodeMarkersPatch>
export type MarkerSource = (typeof MARKER_SOURCES)[number]
export type SeriesSeason = z.infer<typeof SeriesSeason>
export type Series = z.infer<typeof Series>
export type SeriesDetail = z.infer<typeof SeriesDetail>
export type DiscoverSeries = z.infer<typeof DiscoverSeries>
export type DiscoverSeriesPage = z.infer<typeof DiscoverSeriesPage>
export type SeriesPreview = z.infer<typeof SeriesPreview>
export type SeriesPreviewSeason = z.infer<typeof SeriesPreviewSeason>
export type SeriesPreviewEpisode = z.infer<typeof SeriesPreviewEpisode>
export type UnmatchedShowPath = z.infer<typeof UnmatchedShowPath>
export type UnmatchedShowMatch = z.infer<typeof UnmatchedMatch>
export type AddSeriesInput = z.infer<typeof AddSeriesInput>
export type SeriesUpdate = z.infer<typeof SeriesUpdate>
export type EpisodeScope = z.infer<typeof EpisodeScope>
export type EpisodeRelease = z.infer<typeof EpisodeRelease>
export type EpisodeReleaseSearch = z.infer<typeof EpisodeReleaseSearch>
export type GrabEpisodeReleaseInput = z.infer<typeof GrabEpisodeReleaseInput>
export type ShowMonitor = (typeof SHOW_MONITOR)[number]
export type EpisodeStatus = (typeof EPISODE_STATUS)[number]
