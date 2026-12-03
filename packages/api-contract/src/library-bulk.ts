// SPDX-License-Identifier: AGPL-3.0-only
// Managing the library in bulk (docs/plans/library-in-bulk.md), drafted for its prototype round
// (HT-167): every route here is a draft the prototypes' mock answers and a real server answers 501
// (common.ts › draft), and the admin draws them only when public info lists the round
// (PublicInfo.drafts), until its part is built. The shapes are the plan's first draft of the API,
// for the owner's review; each part's build settles them.
//
// - Part A, built (HT-172): Stop monitoring and Stop upgrading from Wanted, for a row, its season
//   or its show, and in bulk (`bulk.wanted`, served), with Undo as the same call the other way.
//   Films' Stop and Resume upgrading joined `POST /movies/bulk` (movies.ts › BulkInput).
// - Part B: one bulk route per resource (`bulk.*`), each answering what it did and what it skipped
//   and why, so a failure for one row never stops the rest.
// - Part C: a title's files side by side, the one to keep, the titles with more than one file, the
//   bar's Keep one file with its dry run, and the recycle bin with Empty the bin.
// - Part D: a merge's plan (the dry run), the run with its progress, Stop and Run again, and Edit's
//   folder change as the same plan for one title.
import { createRoute, z } from '@hono/zod-openapi'
import {
  API_PREFIX,
  access,
  body,
  draft,
  errors,
  IsoDate,
  json,
  noContent,
  notServed,
} from './common.ts'
import { LibraryKind, MinimumAvailability } from './movies.ts'

const LIBRARY = `${API_PREFIX}/library`
const BULK = `${API_PREFIX}/bulk`

// ---------------------------------------------------------------- results

/** Why a bulk action left a row alone. */
export const BULK_SKIPS = [
  'read-only',
  'no-indexers',
  'not-found',
  'one-file',
  'no-files',
  'not-monitored',
  'in-use',
  'already',
] as const
export const BulkSkip = z
  .object({
    id: z.string(),
    title: z.string(),
    reason: z.enum(BULK_SKIPS),
  })
  .openapi('BulkSkip')

/** What a drafted bulk route did: the rows it changed or queued, and the ones it skipped. */
export const BulkOutcome = z
  .object({
    /** The rows done, as strings (a film's TMDB id, a show's, a torrent's). */
    ids: z.array(z.string()),
    /** Episodes done, for Wanted's season and show forms. */
    episodes: z.number().int().optional(),
    skipped: z.array(BulkSkip),
    /** File work queued as jobs: the bar follows them (`bulk.job`). */
    job: z.string().nullable(),
  })
  .openapi('BulkOutcome')

const StrIds = z.array(z.string().min(1).max(64)).min(1).max(10_000)
const NumIds = z.array(z.number().int().positive()).min(1).max(10_000)

// ---------------------------------------------------------------- the bulk routes (A, B)

/**
 * Movies' actions the plan adds to `POST /movies/bulk` once built (that route's union gains them);
 * Stop and Resume upgrading are there already (A, HT-172).
 */
export const MovieBulkDraft = z
  .discriminatedUnion('action', [
    /** Keep the file the profile prefers and send the rest to the recycle bin (C). */
    z.object({ action: z.literal('keepOneFile'), ids: NumIds }),
    /** Remove from the library and delete the files through the one service (C). */
    z.object({ action: z.literal('delete'), ids: NumIds, deleteFiles: z.boolean() }),
  ])
  .openapi('MovieBulkDraft')

/** `POST /series/bulk` (B1): Shows' bar in one call, where the page loops today. */
export const SeriesBulkInput = z
  .discriminatedUnion('action', [
    z.object({ action: z.literal('monitor'), ids: StrIds }),
    z.object({ action: z.literal('unmonitor'), ids: StrIds }),
    z.object({ action: z.literal('stopUpgrading'), ids: StrIds }),
    z.object({ action: z.literal('resumeUpgrading'), ids: StrIds }),
    z.object({
      action: z.literal('setQualityProfile'),
      ids: StrIds,
      qualityProfileId: z.string().min(1).max(64),
    }),
    z.object({ action: z.literal('search'), ids: StrIds }),
    z.object({ action: z.literal('refresh'), ids: StrIds }),
    z.object({ action: z.literal('keepOneFile'), ids: StrIds }),
    z.object({ action: z.literal('delete'), ids: StrIds, deleteFiles: z.boolean() }),
  ])
  .openapi('SeriesBulkInput')

/** An episode on Wanted, as Search takes it. */
const EpisodeRef = z.object({
  show: z.string().min(1).max(64),
  season: z.number().int().min(0),
  episode: z.number().int().min(0),
})

/**
 * `POST /bulk/wanted` (A, served since HT-172). `scope` widens an episode's action to its season or
 * its show (Missing's and Cutoff unmet's row menus); `all` acts on every row of a list that
 * matches, less `except` (`movie:{id}`, `episode:{id}`). Undo is the same call with the other
 * action and the outcome's `ids`, which name exactly the rows changed, so `scope` is ignored there.
 */
export const WantedBulkInput = z
  .object({
    action: z.enum(['stopMonitoring', 'monitor', 'stopUpgrading', 'resumeUpgrading', 'search']),
    scope: z.enum(['item', 'season', 'show']).optional(),
    movies: z.array(z.number().int().positive()).max(10_000).optional(),
    episodes: z.array(EpisodeRef).max(10_000).optional(),
    all: z.enum(['missing', 'cutoff']).optional(),
    kind: z.enum(['movies', 'episodes']).optional(),
    except: z.array(z.string().max(64)).max(10_000).optional(),
    /**
     * Rows as an outcome named them (a film's id, `episode:{id}`, `show:{id}`): Undo sends them
     * back, each as itself.
     */
    ids: z.array(z.string().max(64)).max(10_000).optional(),
  })
  .openapi('WantedBulkInput')

/** `POST /queue/bulk` (B2): Activity › Queue's bar. */
export const QueueBulkInput = z
  .object({
    action: z.enum(['pause', 'resume', 'remove', 'blocklist']),
    ids: StrIds,
    /** With `remove`: delete what's downloaded too. */
    deleteData: z.boolean().optional(),
  })
  .openapi('QueueBulkInput')

/** `POST /torrents/bulk` (B2): Downloads' bar. No priority: the engine has no queue order (answer 9). */
export const TorrentBulkInput = z
  .object({
    action: z.enum(['pause', 'resume', 'remove', 'setCategory']),
    ids: StrIds,
    deleteData: z.boolean().optional(),
    category: z.string().min(1).max(40).optional(),
  })
  .openapi('TorrentBulkInput')

/** `POST /blocklist/bulk` (B2): Activity › Blocklist's Unblock for many. */
export const BlocklistBulkInput = z
  .object({ action: z.literal('unblock'), ids: StrIds })
  .openapi('BlocklistBulkInput')

/** Discover's Add n (answer 11): one folder, profile and monitoring for every film picked. */
export const AddManyInput = z
  .object({
    tmdbIds: NumIds,
    rootFolder: z.string().min(1).max(4096),
    qualityProfileId: z.string().min(1).max(64),
    monitored: z.boolean(),
    minimumAvailability: MinimumAvailability,
    searchNow: z.boolean().optional(),
  })
  .openapi('AddManyInput')

/** A job the bar follows: file work (Keep one file, Remove with files) done a title at a time. */
export const BulkJob = z
  .object({
    id: z.string(),
    what: z.enum(['keep-one-file', 'delete-files', 'move']),
    done: z.number().int(),
    total: z.number().int(),
    state: z.enum(['running', 'done']),
  })
  .openapi('BulkJob')

// ---------------------------------------------------------------- files (C)

/** Why a title is listed under More than one file. */
export const DUPLICATE_REASONS = [
  /** Two versions with files in one resolution tier ("two 1080p versions"). */
  'same-tier',
  /** An upgrade arrived while Keep both was on, and the old file waits for a choice. */
  'replaced-kept',
  /** A video in the title's folder that the library doesn't hold. */
  'stray',
  /** The halves of one episode (S01E02A and B): one is played, the other waits for C2. */
  'halves',
] as const
export const DuplicateReason = z.enum(DUPLICATE_REASONS).openapi('DuplicateReason')

/** One file of a title, with every fact the compare shows. */
export const LibraryFile = z
  .object({
    id: z.string(),
    path: z.string(),
    /** The file's own name. */
    name: z.string(),
    size: z.number().nonnegative(),
    /** The version it belongs to, or null for a stray. */
    version: z.string().nullable(),
    resolution: z.string(),
    videoCodec: z.string(),
    hdr: z.string().nullable(),
    /** The probe's best audio track: "TrueHD Atmos 7.1". */
    audio: z.string(),
    /** Subtitle languages, embedded and beside it. */
    subtitles: z.array(z.string()),
    /** Bits a second: size over runtime. */
    bitrate: z.number().nonnegative(),
    releaseGroup: z.string().nullable(),
    sceneName: z.string().nullable(),
    addedAt: IsoDate,
    quality: z.string(),
    formatScore: z.number().int(),
    /** The one the profile prefers: quality, then revision, then format score. */
    preferred: z.boolean(),
    /** An older file kept by Keep both until the owner chooses. */
    replaced: z.boolean(),
    /** Not in the library: a video in the folder with no version (a stray). */
    stray: z.boolean(),
    /** It has other names (a seeding torrent's): deleting it frees nothing. */
    seeding: z.boolean(),
    /** In a folder highsea only reads: never deleted. */
    readOnly: z.boolean(),
    /** For a multi-episode file, the episodes it holds ("S01E01–E02"). */
    episodes: z.array(z.string()).optional(),
    /** For the halves of one episode, which part it is (A, B). */
    part: z.string().optional(),
  })
  .openapi('LibraryFile')

/** Where a deleted file goes: the recycle bin, kept a while, or nowhere. */
export const RecycleBin = z
  .object({
    /** On, with a folder; off, a delete is permanent. */
    enabled: z.boolean(),
    path: z.string(),
    days: z.number().int().min(0),
    files: z.number().int().nonnegative(),
    bytes: z.number().nonnegative(),
    /** The bin was never chosen: an install that predates the default is asked once. */
    unset: z.boolean(),
  })
  .openapi('RecycleBin')

export const FileKind = z.enum(['movie', 'episode']).openapi('FileKind')

/** A title's files side by side: the Files tab's compare. */
export const FileCompare = z
  .object({
    kind: FileKind,
    id: z.string(),
    title: z.string(),
    files: z.array(LibraryFile),
    reason: DuplicateReason.nullable(),
    bin: RecycleBin,
  })
  .openapi('FileCompare')

/** A title under More than one file. */
export const DuplicateRow = z
  .object({
    kind: FileKind,
    /** The film's TMDB id, or the episode's id. */
    id: z.string(),
    /** The page it opens: the film's, or the episode's show's. */
    href: z.string(),
    title: z.string(),
    /** An episode's place: "S01E02". */
    code: z.string().nullable(),
    year: z.number().int().nullable(),
    poster: z.string().nullable(),
    reason: DuplicateReason,
    /** The tier of a same-tier pair: "1080p". */
    tier: z.string().nullable(),
    files: z.number().int(),
    bytes: z.number().nonnegative(),
    /** What Keep the preferred would free. */
    freed: z.number().nonnegative(),
  })
  .openapi('DuplicateRow')

export const DuplicateList = z
  .object({
    items: z.array(DuplicateRow),
    /** Kept on purpose, never listed: a 4K and a 1080p version. */
    deliberate: z.number().int(),
  })
  .openapi('DuplicateList')

/** What Keep one file would do to each title: the dry run before the bar's action. */
export const KeepOnePlan = z
  .object({
    titles: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        keep: z.string(),
        remove: z.array(z.object({ name: z.string(), size: z.number(), seeding: z.boolean() })),
      }),
    ),
    skipped: z.array(BulkSkip),
    files: z.number().int(),
    bytes: z.number().nonnegative(),
    bin: RecycleBin,
  })
  .openapi('KeepOnePlan')

/** What a file's removal did. */
export const FilesRemoved = z
  .object({
    removed: z.array(z.object({ name: z.string(), size: z.number() })),
    /** Into the bin, or deleted for good. */
    binned: z.boolean(),
  })
  .openapi('FilesRemoved')

// ---------------------------------------------------------------- merging folders (D)

/** How a title's folder moves: a rename on one filesystem, or a copy then the source removed. */
export const MOVE_METHODS = ['rename', 'copy', 'copy-unlinks'] as const

export const MergeMove = z
  .object({
    id: z.string(),
    kind: z.enum(['movie', 'show']),
    title: z.string(),
    year: z.number().int().nullable(),
    from: z.string(),
    to: z.string(),
    files: z.number().int(),
    bytes: z.number().nonnegative(),
    /** `copy-unlinks`: a copy across volumes that ends a seeding torrent's shared file. */
    method: z.enum(MOVE_METHODS),
  })
  .openapi('MergeMove')

export const CONFLICT_KINDS = [
  /** The same title already has a folder in the main one. */
  'exists',
  /** Two titles would take one name. */
  'same-name',
  /** In a folder highsea only reads: never moved from. */
  'read-only',
  /** A source on another volume: every title is copied. */
  'cross-volume',
  /** Not enough free space on the main's volume. */
  'space',
  /** A source that can't be read now (a disk not mounted): refused whole. */
  'unreadable',
] as const

export const CONFLICT_CHOICES = ['keep-preferred', 'add-version', 'skip'] as const

export const MergeConflict = z
  .object({
    id: z.string(),
    kind: z.enum(CONFLICT_KINDS),
    /** The title, for a title's conflict; null for a source's or the plan's. */
    title: z.string().nullable(),
    source: z.string().nullable(),
    /** The folder it would take, or the one already there. */
    path: z.string().nullable(),
    /** The other title, for `same-name`. */
    other: z.string().nullable(),
    /** For `exists`: both files, the preferred first. */
    files: z
      .array(
        z.object({
          name: z.string(),
          where: z.string(),
          quality: z.string(),
          size: z.number(),
          preferred: z.boolean(),
        }),
      )
      .optional(),
    /** The choices it offers, and the one taken (the profile's preferred by default). */
    choices: z.array(z.enum(CONFLICT_CHOICES)),
    choice: z.enum(CONFLICT_CHOICES).nullable(),
    /** Bytes it concerns: what a cross-volume copy writes, or what's missing for `space`. */
    bytes: z.number().nullable(),
    /** For `cross-volume`: how long the copy may take, in minutes. */
    minutes: z.number().int().nullable(),
  })
  .openapi('MergeConflict')

export const MergeSource = z
  .object({
    path: z.string(),
    readOnly: z.boolean(),
    readable: z.boolean(),
    sameVolume: z.boolean(),
    titles: z.number().int(),
    bytes: z.number().nonnegative(),
  })
  .openapi('MergeSource')

/** The dry run: every move and every conflict, nothing written. */
export const MergePlan = z
  .object({
    id: z.string(),
    kind: LibraryKind,
    main: z.string(),
    sources: z.array(MergeSource),
    moves: z.array(MergeMove),
    conflicts: z.array(MergeConflict),
    totals: z.object({
      titles: z.number().int(),
      files: z.number().int(),
      bytes: z.number().nonnegative(),
      /** What crosses volumes, copied rather than renamed. */
      copied: z.number().nonnegative(),
    }),
    free: z.object({ bytes: z.number().nullable(), needed: z.number().nonnegative() }),
    createdAt: IsoDate,
  })
  .openapi('MergePlan')

export const MergePlanInput = z
  .object({
    kind: LibraryKind,
    main: z.string().min(1).max(4096),
    sources: z.array(z.string().min(1).max(4096)).min(1).max(20),
  })
  .openapi('MergePlanInput')

/** Edit's folder change, and the bar's Move to folder: the same plan for these titles. */
export const MovePlanInput = z
  .object({
    kind: z.enum(['movie', 'show']),
    ids: StrIds,
    rootFolder: z.string().min(1).max(4096),
  })
  .openapi('MovePlanInput')

export const MergeStart = z
  .object({ choices: z.record(z.string(), z.enum(CONFLICT_CHOICES)).optional() })
  .openapi('MergeStart')

export const MergeRun = z
  .object({
    id: z.string(),
    planId: z.string(),
    state: z.enum(['running', 'stopping', 'stopped', 'done']),
    done: z.number().int(),
    total: z.number().int(),
    bytesDone: z.number().nonnegative(),
    bytesTotal: z.number().nonnegative(),
    /** The title moving now. */
    current: z.string().nullable(),
    skipped: z.number().int(),
    failed: z.array(z.object({ title: z.string(), reason: z.string() })),
    /** The folders taken out of the library once empty of titles. */
    removed: z.array(z.string()),
    startedAt: IsoDate,
    finishedAt: IsoDate.nullable(),
  })
  .openapi('MergeRun')

const IdIn = z.object({ id: z.string().openapi({ param: { name: 'id', in: 'path' } }) })
const FileIn = z.object({
  kind: FileKind.openapi({ param: { name: 'kind', in: 'path' } }),
  id: z.string().openapi({ param: { name: 'id', in: 'path' } }),
})

const drafted = (summary: string) => ({
  tags: ['Library'],
  summary,
  ...access('staff'),
  ...draft(),
})

const done = <T extends z.ZodType>(schema: T, what = 'Done') => ({
  200: json(schema, what),
  ...errors('invalid', 'unauthorized', 'forbidden', 'not-found', 'conflict'),
  ...notServed,
})

export const bulkRoutes = {
  movies: createRoute({
    method: 'post',
    path: `${BULK}/movies`,
    ...drafted('Stop or resume upgrading, keep one file or remove with files, for many films'),
    request: { ...body(MovieBulkDraft) },
    responses: done(BulkOutcome),
  }),
  series: createRoute({
    method: 'post',
    path: `${BULK}/series`,
    ...drafted('Shows’ bar in one call'),
    request: { ...body(SeriesBulkInput) },
    responses: done(BulkOutcome),
  }),
  wanted: createRoute({
    method: 'post',
    path: `${BULK}/wanted`,
    tags: ['Wanted'],
    summary: 'Stop monitoring or stop upgrading Wanted’s rows, their season or show, or search',
    description:
      'Part A of managing the library in bulk (HT-172). Each row is done or skipped with a reason (`skipped`); one row never stops the rest. `search` skips a film in a folder highsea only reads, and answers 409 `no-indexers` until an indexer is set up. Undo is the same call the other way with the outcome’s `ids`.',
    ...access('staff'),
    request: { ...body(WantedBulkInput) },
    responses: {
      200: json(BulkOutcome, 'Done, with what was skipped'),
      ...errors('invalid', 'unauthorized', 'forbidden', 'conflict'),
    },
  }),
  queue: createRoute({
    method: 'post',
    path: `${BULK}/queue`,
    ...drafted('Pause, resume, remove or blocklist many downloads in the queue'),
    request: { ...body(QueueBulkInput) },
    responses: done(BulkOutcome),
  }),
  torrents: createRoute({
    method: 'post',
    path: `${BULK}/torrents`,
    ...drafted('Pause, resume, remove or set the category of many torrents'),
    request: { ...body(TorrentBulkInput) },
    responses: done(BulkOutcome),
  }),
  blocklist: createRoute({
    method: 'post',
    path: `${BULK}/blocklist`,
    ...drafted('Unblock many releases'),
    request: { ...body(BlocklistBulkInput) },
    responses: done(BulkOutcome),
  }),
  addMovies: createRoute({
    method: 'post',
    path: `${BULK}/movies/add`,
    ...drafted('Add many films from Discover with one folder, profile and monitoring'),
    request: { ...body(AddManyInput) },
    responses: done(BulkOutcome),
  }),
  job: createRoute({
    method: 'get',
    path: `${BULK}/jobs/{id}`,
    ...drafted('How far a bulk action’s file work is'),
    request: { params: IdIn },
    responses: done(BulkJob),
  }),
}

export const filesRoutes = {
  compare: createRoute({
    method: 'get',
    path: `${LIBRARY}/files/{kind}/{id}`,
    ...drafted('A title’s files side by side, the preferred one marked'),
    request: { params: FileIn },
    responses: done(FileCompare),
  }),
  keep: createRoute({
    method: 'post',
    path: `${LIBRARY}/files/{kind}/{id}/keep`,
    ...drafted('Keep this file and send the title’s others to the recycle bin'),
    request: { params: FileIn, ...body(z.object({ fileId: z.string().min(1).max(64) })) },
    responses: done(FilesRemoved),
  }),
  remove: createRoute({
    method: 'post',
    path: `${LIBRARY}/files/{kind}/{id}/remove`,
    ...drafted('Send one file to the recycle bin, or delete it when no bin is set'),
    request: { params: FileIn, ...body(z.object({ fileId: z.string().min(1).max(64) })) },
    responses: done(FilesRemoved),
  }),
  addStray: createRoute({
    method: 'post',
    path: `${LIBRARY}/files/{kind}/{id}/add`,
    ...drafted('Add a file that isn’t in the library as a version of the title'),
    request: { params: FileIn, ...body(z.object({ fileId: z.string().min(1).max(64) })) },
    responses: done(FileCompare),
  }),
  duplicates: createRoute({
    method: 'get',
    path: `${LIBRARY}/duplicates`,
    ...drafted('The titles with more than one file, each with why'),
    request: { query: z.object({ kind: z.enum(['movies', 'shows']) }) },
    responses: done(DuplicateList),
  }),
  dismiss: createRoute({
    method: 'post',
    path: `${LIBRARY}/duplicates/dismiss`,
    ...drafted('Leave a title’s files as they are, and off the list'),
    request: { ...body(z.object({ kind: FileKind, id: z.string().min(1).max(64) })) },
    responses: {
      ...noContent,
      ...errors('invalid', 'unauthorized', 'forbidden', 'not-found'),
      ...notServed,
    },
  }),
  keepPlan: createRoute({
    method: 'post',
    path: `${LIBRARY}/keep-one/plan`,
    ...drafted('What Keep one file would remove from each title (the dry run)'),
    request: {
      ...body(z.object({ kind: z.enum(['movie', 'show']), ids: StrIds })),
    },
    responses: done(KeepOnePlan),
  }),
  bin: createRoute({
    method: 'get',
    path: `${LIBRARY}/recycle-bin`,
    ...drafted('What’s in the recycle bin: how many files and how much space'),
    responses: done(RecycleBin),
  }),
  emptyBin: createRoute({
    method: 'post',
    path: `${LIBRARY}/recycle-bin/empty`,
    ...drafted('Delete everything in the recycle bin for good'),
    responses: done(RecycleBin),
  }),
}

export const mergeRoutes = {
  plan: createRoute({
    method: 'post',
    path: `${LIBRARY}/merge/plan`,
    ...drafted(
      'Plan merging root folders into a main one: every move and conflict, nothing written',
    ),
    request: { ...body(MergePlanInput) },
    responses: done(MergePlan),
  }),
  movePlan: createRoute({
    method: 'post',
    path: `${LIBRARY}/move/plan`,
    ...drafted('Plan moving titles to another root folder (Edit’s folder change, Move to folder)'),
    request: { ...body(MovePlanInput) },
    responses: done(MergePlan),
  }),
  start: createRoute({
    method: 'post',
    path: `${LIBRARY}/merge/{id}/start`,
    ...drafted('Run an approved plan, with a choice for each conflict'),
    request: { params: IdIn, ...body(MergeStart) },
    responses: done(MergeRun),
  }),
  run: createRoute({
    method: 'get',
    path: `${LIBRARY}/merge/runs/{id}`,
    ...drafted('How far a merge is'),
    request: { params: IdIn },
    responses: done(MergeRun),
  }),
  stop: createRoute({
    method: 'post',
    path: `${LIBRARY}/merge/runs/{id}/stop`,
    ...drafted('Stop after the title moving now'),
    request: { params: IdIn },
    responses: done(MergeRun),
  }),
  again: createRoute({
    method: 'post',
    path: `${LIBRARY}/merge/runs/{id}/again`,
    ...drafted('Run a stopped merge again from where it stopped'),
    request: { params: IdIn },
    responses: done(MergeRun),
  }),
}

/** The topic the drafted file work raises. */
export const BULK_TOPICS = { files: 'files.updated', merge: 'merge.updated' } as const

export type BulkSkip = z.infer<typeof BulkSkip>
export type BulkOutcome = z.infer<typeof BulkOutcome>
export type MovieBulkDraft = z.infer<typeof MovieBulkDraft>
export type SeriesBulkInput = z.infer<typeof SeriesBulkInput>
export type WantedBulkInput = z.infer<typeof WantedBulkInput>
export type QueueBulkInput = z.infer<typeof QueueBulkInput>
export type TorrentBulkInput = z.infer<typeof TorrentBulkInput>
export type BlocklistBulkInput = z.infer<typeof BlocklistBulkInput>
export type AddManyInput = z.infer<typeof AddManyInput>
export type BulkJob = z.infer<typeof BulkJob>
export type DuplicateReason = z.infer<typeof DuplicateReason>
export type LibraryFile = z.infer<typeof LibraryFile>
export type RecycleBin = z.infer<typeof RecycleBin>
export type FileKind = z.infer<typeof FileKind>
export type FileCompare = z.infer<typeof FileCompare>
export type DuplicateRow = z.infer<typeof DuplicateRow>
export type DuplicateList = z.infer<typeof DuplicateList>
export type KeepOnePlan = z.infer<typeof KeepOnePlan>
export type FilesRemoved = z.infer<typeof FilesRemoved>
export type MergeMove = z.infer<typeof MergeMove>
export type MergeConflict = z.infer<typeof MergeConflict>
export type MergeSource = z.infer<typeof MergeSource>
export type MergePlan = z.infer<typeof MergePlan>
export type MergePlanInput = z.infer<typeof MergePlanInput>
export type MovePlanInput = z.infer<typeof MovePlanInput>
export type MergeRun = z.infer<typeof MergeRun>
export type MergeStart = z.infer<typeof MergeStart>
export type ConflictChoice = (typeof CONFLICT_CHOICES)[number]
