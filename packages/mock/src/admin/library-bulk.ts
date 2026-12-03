// SPDX-License-Identifier: AGPL-3.0-only
// Managing the library in bulk's drafted routes (docs/plans/library-in-bulk.md, HT-167), answered
// for the prototype round only (a real server answers them 501): the bulk routes of every page,
// a title's files side by side, More than one file, the recycle bin, and merging folders.
//
// What the round keeps beside the mock, per server state (`roundOf`):
// - Stop upgrading, for films, shows and episodes (a show's is its episodes' default);
// - files the mock's library doesn't hold: Hero's older 720p file kept by Keep both, a stray video
//   in Glass Half's folder, and the B half of an episode (C2 isn't in this round), each removed or
//   added by the compare's actions;
// - the recycle bin's contents (14 files to start), which Keep and Remove add to and Empty the bin
//   empties; a title dismissed from More than one file;
// - merge plans and their runs: a run moves a title a step at a time on the wall clock, so its
//   progress, Stop and Run again can be watched;
// - the bulk routes' jobs, done a title a step at a time the same way.
// The plans' titles in the owner's other folders are the library's own (library-bulk-seed.ts); the
// main folder's stray copy, the two titles that would take one name and the volumes are the
// round's own cases, so every kind of conflict the plan lists can be seen.
import {
  BULK_TOPICS,
  type BulkOutcome,
  type BulkSkip,
  type DuplicateReason,
  type DuplicateRow,
  type FileCompare,
  type LibraryFile,
  MEDIA_TOPICS,
  type MergeConflict,
  type MergeMove,
  type MergePlan,
  type MergeRun,
  type Movie,
  type RecycleBin,
  type Series,
  type WantedEpisode,
} from '@highsea-tv/api-contract'
import { ARCHIVE_ROOT, HIGHSEA_ROOT, USB_ROOT } from '../library-bulk-seed.ts'
import type { ServerState } from '../seed.ts'
import type { MediaFile, MediaItem } from '../types.ts'
import { type AdminKit, type Answers, type Ctx, refuse } from './kit.ts'

const GB = 1e9
/** How long a run or a job takes per title in the prototype, so its progress can be seen. */
const STEP_MS = 1_600
/** Past this many titles a bulk delete asks for the number to be typed (the owner's answer 8). */
export const TYPE_PAST = 50

type Extra = {
  id: string
  /** `movie:<tmdbId>` or `episode:<episodeId>`. */
  owner: string
  file: LibraryFile
}

type Round = {
  stop: Set<string>
  /** An episode resumed on its own while its show's upgrading is stopped (HT-172). */
  resumed: Set<string>
  extra: Extra[]
  dismissed: Set<string>
  bin: { files: number; bytes: number }
  plans: Map<string, MergePlan>
  /** A run, when it last (re)started and how far it was then. */
  runs: Map<string, Held>
  jobs: Map<string, { what: 'keep-one-file' | 'delete-files' | 'move'; total: number; at: number }>
  seq: number
  /** The halves' episode, found once. */
  halves: { show: string; episode: string; code: string; title: string } | null
}

type Held = { run: MergeRun; at: number; base: number; titles: MergeMove[] }

const rounds = new WeakMap<ServerState, Round>()

/** The round's memory for this server, made on first use. */
export function roundOf(state: ServerState): Round {
  let r = rounds.get(state)
  if (!r) {
    r = {
      stop: new Set(),
      resumed: new Set(),
      extra: [],
      dismissed: new Set(),
      bin: { files: 14, bytes: 63 * GB },
      plans: new Map(),
      runs: new Map(),
      jobs: new Map(),
      seq: 0,
      halves: null,
    }
    rounds.set(state, r)
    seedRound(state, r)
  }
  return r
}

const movies = (state: ServerState) => state.items.filter((m) => m.type === 'movie')
const byTitle = (state: ServerState, title: string) =>
  movies(state).find((m) => m.title === title) ?? null

function seedRound(state: ServerState, r: Round) {
  // The Hitch-Hiker stopped upgrading by hand: the Not upgrading chip lists it
  const hitch = byTitle(state, 'The Hitch-Hiker')
  if (hitch) r.stop.add(`movie:${hitch.tmdbId}`)
  // Hero: a better file arrived while Keep both was on; the old 720p waits for a choice
  const hero = byTitle(state, 'Hero')
  const heroFile = hero && state.files.find((f) => f.itemId === hero.id)
  if (hero && heroFile) {
    const old = fileOf(state, hero, heroFile)
    r.extra.push({
      id: 'x-hero-720p',
      owner: `movie:${hero.tmdbId}`,
      file: {
        ...old,
        id: 'x-hero-720p',
        name: 'Hero (2018) [720p].mkv',
        path: `${hero.path}/Hero (2018) [720p].mkv`,
        size: 1.4 * GB,
        resolution: '720p',
        videoCodec: 'H.264',
        audio: 'AAC 2.0',
        subtitles: ['English'],
        bitrate: Math.round((1.4 * GB * 8) / ((hero.runtimeMinutes || 14) * 60)),
        releaseGroup: 'YIFY',
        sceneName: 'Hero.2018.720p.WEB-DL.x264-YIFY',
        addedAt: new Date(Date.parse(heroFile.addedAt) - 40 * 86_400_000).toISOString(),
        quality: 'WEBDL-720p',
        formatScore: 0,
        preferred: false,
        replaced: true,
      },
    })
  }
  // Glass Half: a video in its folder the library doesn't hold
  const glass = byTitle(state, 'Glass Half')
  const glassFile = glass && state.files.find((f) => f.itemId === glass.id)
  if (glass && glassFile) {
    const base = fileOf(state, glass, glassFile)
    r.extra.push({
      id: 'x-glass-stray',
      owner: `movie:${glass.tmdbId}`,
      file: {
        ...base,
        id: 'x-glass-stray',
        version: null,
        name: 'Glass.Half.2015.1080p.WEB.h264-STRAY.mkv',
        path: `${glass.path}/Glass.Half.2015.1080p.WEB.h264-STRAY.mkv`,
        size: 0.9 * GB,
        videoCodec: 'H.264',
        audio: 'AAC 2.0',
        subtitles: [],
        releaseGroup: 'STRAY',
        sceneName: 'Glass.Half.2015.1080p.WEB.h264-STRAY',
        quality: 'WEBDL-1080p',
        formatScore: -10,
        preferred: false,
        stray: true,
      },
    })
  }
}

// ---------------------------------------------------------------- files as the compare shows them

const RANK: Record<string, number> = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 }
const TIER: Record<string, string> = {
  '2160p': '4K',
  '1080p': '1080p',
  '720p': '720p',
  '480p': 'SD',
}

/** A mock file as the compare lists it, with what the probe and the import would have kept. */
function fileOf(state: ServerState, m: MediaItem, f: MediaFile): LibraryFile {
  const video = f.streams.find((s) => s.type === 'video')
  const audio = f.streams.filter((s) => s.type === 'audio')
  const subs = f.streams.filter((s) => s.type === 'subtitle')
  const best = audio[0]
  const version = m.versions.find((v) => v.id === f.versionId)
  const readOnly = state.settings.rootFolders.some(
    (r) => r.readOnly && f.path.startsWith(`${r.path}/`),
  )
  const hdr = video && video.type === 'video' && video.hdr !== 'none' ? video.hdr : null
  return {
    id: f.id,
    path: f.path,
    name: f.path.split('/').pop() ?? f.path,
    size: f.size,
    version: version?.label ?? null,
    resolution: f.quality.resolution,
    videoCodec: video?.type === 'video' ? (video.codec === 'hevc' ? 'HEVC' : 'H.264') : '',
    hdr: hdr ? (hdr === 'dolby-vision' ? 'Dolby Vision' : hdr.toUpperCase()) : null,
    audio: best && best.type === 'audio' ? `${best.codec.toUpperCase()} ${best.channels}` : '',
    subtitles: [...new Set(subs.map((s) => (s.type === 'subtitle' ? s.language : '')))]
      .filter(Boolean)
      .map(language),
    bitrate: Math.round((f.size * 8) / ((m.runtimeMinutes || 90) * 60)),
    releaseGroup: f.releaseGroup,
    sceneName: f.sceneName,
    addedAt: f.addedAt,
    quality: `${f.quality.source === 'WEB-DL' ? 'WEBDL' : f.quality.source}-${f.quality.resolution}`,
    formatScore: f.quality.codec === 'x265' ? 15 : f.releaseGroup === 'HSEA' ? 40 : 10,
    preferred: false,
    replaced: false,
    stray: false,
    // the library's files arrived by hardlink from a torrent that's still seeding
    seeding: f.releaseGroup === 'HSEA' && m.title === 'Sprite Fright',
    readOnly,
  }
}

const language = (code: string) =>
  ({ en: 'English', fr: 'French', de: 'German', es: 'Spanish', nl: 'Dutch' })[code] ?? code

/** Marks the profile's preferred one: resolution, then the source's rank, then the format score. */
function ranked(files: LibraryFile[]): LibraryFile[] {
  const kept = files.filter((f) => !f.stray)
  const score = (f: LibraryFile) =>
    (RANK[f.resolution] ?? 0) * 1000 + (f.quality.startsWith('Bluray') ? 100 : 0) + f.formatScore
  const best = [...kept].sort((a, b) => score(b) - score(a))[0]
  return files.map((f) => ({ ...f, preferred: f === best }))
}

/** A film's files, its versions' and the round's, the preferred first among the library's. */
function movieFiles(state: ServerState, m: MediaItem): LibraryFile[] {
  const r = roundOf(state)
  const own = state.files.filter((f) => f.itemId === m.id).map((f) => fileOf(state, m, f))
  const extra = r.extra.filter((x) => x.owner === `movie:${m.tmdbId}`).map((x) => x.file)
  return ranked([...own, ...extra])
}

/** Why a film is under More than one file, if it is: a 4K beside a 1080p is never flagged. */
function reasonOf(files: LibraryFile[]): { reason: DuplicateReason; tier: string | null } | null {
  if (files.some((f) => f.replaced)) return { reason: 'replaced-kept', tier: null }
  if (files.some((f) => f.stray)) return { reason: 'stray', tier: null }
  const tiers = new Map<string, number>()
  for (const f of files) tiers.set(f.resolution, (tiers.get(f.resolution) ?? 0) + 1)
  for (const [tier, n] of tiers) if (n > 1) return { reason: 'same-tier', tier: TIER[tier] ?? tier }
  return null
}

function binOf(state: ServerState): RecycleBin {
  const r = roundOf(state)
  const media = state.settings.media
  const enabled = Boolean(media.recycleBin)
  return {
    enabled,
    path: media.recycleBin,
    days: media.recycleBinDays,
    files: enabled ? r.bin.files : 0,
    bytes: enabled ? r.bin.bytes : 0,
    unset: !enabled,
  }
}

// ---------------------------------------------------------------- the library's drafted fields

/** A film with the round's drafted fields: Stop upgrading, its files on disk, More than one file. */
export function draftMovie(state: ServerState, m: Movie): Movie {
  const item = movies(state).find((x) => x.tmdbId === m.id)
  if (!item) return m
  const r = roundOf(state)
  const files = movieFiles(state, item)
  const key = `movie:${m.id}`
  const why = r.dismissed.has(key) ? null : reasonOf(files)
  return {
    ...m,
    stopUpgrading: r.stop.has(key),
    onDisk: { files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) },
    duplicate: why?.reason ?? null,
  }
}

/** The drafted counts beside the status tabs': Unmonitored, Not upgrading, More than one file. */
export function draftCounts(state: ServerState, all: Movie[]) {
  const drafted = all.map((m) => draftMovie(state, m))
  return {
    notMonitored: drafted.filter((m) => !m.monitored).length,
    notUpgrading: drafted.filter((m) => m.stopUpgrading).length,
    moreThanOneFile: drafted.filter((m) => m.duplicate).length,
  }
}

/** The episode whose two halves are on disk: the first show's second episode, as Invader Zim's. */
export function findHalves(ctx: Ctx): Round['halves'] {
  const r = roundOf(ctx.srv.state)
  if (r.halves) return r.halves
  for (const s of ctx.api.shows.list()) {
    const ep = ctx.api.shows
      .get(s.id)
      .seasonList.flatMap((x) => x.episodes)
      .find((e) => e.season === 1 && e.number === 2 && e.file)
    if (ep) {
      r.halves = { show: s.id, episode: ep.id, code: 'S01E02', title: s.title }
      return r.halves
    }
  }
  return null
}

/** A show with Stop upgrading, and whether one of its episodes has its halves listed. */
export function draftSeries(state: ServerState, s: Series): Series {
  const r = roundOf(state)
  return {
    ...s,
    stopUpgrading: r.stop.has(`show:${s.id}`),
    duplicate:
      r.halves?.show === s.id && !r.dismissed.has(`episode:${r.halves.episode}`) ? 'halves' : null,
  }
}

/** Stop upgrading set from a title's page (MovieUpdate's and SeriesUpdate's drafted field). */
export function setStopUpgrading(state: ServerState, key: string, on: boolean) {
  const r = roundOf(state)
  r.resumed.delete(key)
  if (on) r.stop.add(key)
  else r.stop.delete(key)
}

/**
 * An episode's own Stop or Resume upgrading, kept only where it differs from its show's default,
 * as the server keeps it (HT-172).
 */
function setEpisodeStop(state: ServerState, show: string, episode: string, on: boolean) {
  const r = roundOf(state)
  const key = `episode:${episode}`
  r.stop.delete(key)
  r.resumed.delete(key)
  if (on === r.stop.has(`show:${show}`)) return
  if (on) r.stop.add(key)
  else r.resumed.add(key)
}

/**
 * Whether a title's upgrading is stopped: true or false where it has a value of its own, else
 * undefined (an episode then follows its show, HT-172).
 */
export const stopsUpgrading = (state: ServerState, key: string): boolean | undefined => {
  const r = roundOf(state)
  return r.stop.has(key) ? true : r.resumed.has(key) ? false : undefined
}

// ---------------------------------------------------------------- the answers

export function libraryBulkAnswers(kit: AdminKit): Answers {
  const next = (r: Round, prefix: string) => `${prefix}-${++r.seq}`
  const now = () => Date.now()
  const iso = (ms: number) => new Date(ms).toISOString()
  const filmIn = (ctx: Ctx, id: number) => movies(ctx.srv.state).find((m) => m.tmdbId === id)
  const rootOf = (ctx: Ctx, path: string) =>
    ctx.srv.state.settings.rootFolders.find((f) => path === f.path || path.startsWith(`${f.path}/`))
  const readOnly = (ctx: Ctx, m: { path: string; rootFolder: string }) =>
    Boolean(rootOf(ctx, m.rootFolder)?.readOnly || rootOf(ctx, m.path)?.readOnly)
  const outcome = (
    ids: string[],
    skipped: BulkSkip[],
    job: string | null = null,
    episodes?: number,
  ): BulkOutcome => ({
    ids,
    skipped,
    job,
    ...(episodes === undefined ? {} : { episodes }),
  })
  const queueJob = (ctx: Ctx, what: 'keep-one-file' | 'delete-files' | 'move', total: number) => {
    const r = roundOf(ctx.srv.state)
    const id = next(r, 'job')
    r.jobs.set(id, { what, total, at: now() })
    return id
  }
  /** The episodes of a show, for Wanted's season and show forms. */
  const episodesOf = (ctx: Ctx, show: string) =>
    ctx.api.shows.get(show).seasonList.flatMap((s) => s.episodes)

  /** Sends a film's other files to the bin: the one service's work, in the mock's terms. */
  const keepOnly = (ctx: Ctx, m: MediaItem, keepId: string) => {
    const state = ctx.srv.state
    const r = roundOf(state)
    const files = movieFiles(state, m)
    const keep = files.find((f) => f.id === keepId)
    if (!keep) throw refuse('not-found', 'That file isn’t this title’s.')
    const gone = files.filter((f) => f.id !== keepId && !f.readOnly)
    removeFiles(
      ctx,
      m,
      gone.map((f) => f.id),
    )
    // a stray kept becomes the title's version
    if (keep.stray) addStray(ctx, m, keep.id)
    r.dismissed.delete(`movie:${m.tmdbId}`)
    return gone
  }

  const removeFiles = (ctx: Ctx, m: MediaItem, ids: string[]) => {
    const state = ctx.srv.state
    const r = roundOf(state)
    const files = movieFiles(state, m)
    for (const id of ids) {
      const f = files.find((x) => x.id === id)
      if (!f) continue
      if (f.readOnly)
        throw refuse('conflict', 'That file is in a folder highsea only reads.', {
          reason: 'read-only',
        })
      r.extra = r.extra.filter((x) => x.id !== id)
      const own = state.files.find((x) => x.id === id)
      if (own) {
        state.files = state.files.filter((x) => x !== own)
        const v = m.versions.find((x) => x.fileId === id)
        // a version kept on purpose stays, without its file; a second one in the same tier goes
        if (v && m.versions.length > 1) m.versions = m.versions.filter((x) => x !== v)
        else if (v) v.fileId = null
      }
      if (binOf(state).enabled) {
        r.bin.files += 1
        r.bin.bytes += f.size
      }
    }
    kit.emit(MEDIA_TOPICS.movies)
    kit.emit(MEDIA_TOPICS.item)
    kit.emit(BULK_TOPICS.files)
  }

  const addStray = (ctx: Ctx, m: MediaItem, id: string) => {
    const state = ctx.srv.state
    const r = roundOf(state)
    const x = r.extra.find((e) => e.id === id)
    if (!x) throw refuse('not-found', 'That file isn’t this title’s.')
    r.extra = r.extra.filter((e) => e !== x)
    const versionId = `${m.id}-v${m.versions.length + 1}`
    const label = `${x.file.resolution === '2160p' ? '4K' : x.file.resolution} WEB`
    m.versions.push({ id: versionId, label, qualityProfileId: 'qp-hd', fileId: x.id })
    state.files.push({
      id: x.id,
      itemId: m.id,
      versionId,
      path: x.file.path,
      size: x.file.size,
      quality: { resolution: x.file.resolution as '1080p', source: 'WEB-DL', codec: 'x264' },
      releaseGroup: x.file.releaseGroup,
      sceneName: x.file.sceneName ?? '',
      addedAt: x.file.addedAt,
      streams: [],
    })
    kit.emit(MEDIA_TOPICS.movies)
    kit.emit(MEDIA_TOPICS.item)
  }

  /** The compare for a film or an episode. */
  const compareOf = (ctx: Ctx, kind: 'movie' | 'episode', id: string): FileCompare => {
    const state = ctx.srv.state
    const r = roundOf(state)
    if (kind === 'episode') {
      const halves = halvesOf(ctx)
      if (!halves || halves.episode !== id) throw refuse('not-found', 'That episode has one file.')
      return {
        kind,
        id,
        title: `${halves.title} · ${halves.code}`,
        files: halvesFiles(halves),
        reason: 'halves',
        bin: binOf(state),
      }
    }
    const m = filmIn(ctx, Number(id))
    if (!m) throw refuse('not-found', 'That film isn’t in the library.')
    const files = movieFiles(state, m)
    return {
      kind,
      id,
      title: m.title,
      files,
      reason: r.dismissed.has(`movie:${m.tmdbId}`) ? null : (reasonOf(files)?.reason ?? null),
      bin: binOf(state),
    }
  }

  const halvesOf = findHalves
  const halvesFiles = (h: NonNullable<Round['halves']>): LibraryFile[] =>
    (['A', 'B'] as const).map((part, i) => ({
      id: `half-${part}`,
      path: `/data/media/tv/${h.title}/Season 01/${h.title} S01E02${part}.mkv`,
      name: `${h.title} S01E02${part}.mkv`,
      size: (0.61 + i * 0.04) * GB,
      version: i === 0 ? 'HDTV' : null,
      resolution: '1080p',
      videoCodec: 'H.264',
      hdr: null,
      audio: 'AC3 2.0',
      subtitles: ['English'],
      bitrate: 6_400_000,
      releaseGroup: 'HSEA',
      sceneName: `${h.title.replace(/\W+/g, '.')}.S01E02${part}.1080p.WEB-DL`,
      addedAt: iso(now() - 3 * 86_400_000),
      quality: 'WEBDL-1080p',
      formatScore: 10,
      preferred: i === 0,
      replaced: false,
      stray: i === 1,
      seeding: false,
      readOnly: false,
      part,
    }))

  // ---------------------------------------------------------------- merge

  const planOf = (
    ctx: Ctx,
    kind: MergePlan['kind'],
    main: string,
    sources: string[],
    only?: MediaItem[],
  ): MergePlan => {
    const state = ctx.srv.state
    const r = roundOf(state)
    const mainRoot = rootOf(ctx, main)
    if (!mainRoot || mainRoot.kind !== kind)
      throw refuse('invalid', 'Choose a main folder of the same kind.', { field: 'main' })
    if (mainRoot.readOnly)
      throw refuse('invalid', 'highsea only reads that folder, so nothing can move into it.', {
        field: 'main',
        reason: 'read-only',
      })
    const moves: MergeMove[] = []
    const conflicts: MergeConflict[] = []
    const src = sources.map((path) => {
      const root = rootOf(ctx, path)
      const titles = (only ?? movies(state)).filter((m) => m.rootFolder === path)
      const bytes = titles.reduce(
        (n, m) => n + state.files.filter((f) => f.itemId === m.id).reduce((a, f) => a + f.size, 0),
        0,
      )
      // the owner's other folders sit on a second volume; the 4K folder shares the main's
      const sameVolume = path !== HIGHSEA_ROOT && path !== USB_ROOT
      return {
        path,
        readOnly: Boolean(root?.readOnly),
        readable: root?.accessible !== false,
        sameVolume,
        titles: titles.length,
        bytes,
        list: titles,
      }
    })
    let n = 0
    let crossed = 0
    for (const s of src) {
      if (!s.readable) {
        conflicts.push(conflict(`c-${++n}`, 'unreadable', { source: s.path }))
        continue
      }
      if (s.readOnly) {
        conflicts.push(conflict(`c-${++n}`, 'read-only', { source: s.path, titlesCount: s.titles }))
        continue
      }
      // what crosses is what moves: filled in once the source's moves are known
      const crossing = s.sameVolume
        ? null
        : conflict(`c-${++n}`, 'cross-volume', { source: s.path })
      if (crossing) conflicts.push(crossing)
      const before = moves.length
      // a title in both folders moves its preferred file across too
      let alongside = 0
      for (const m of s.list) {
        const files = state.files.filter((f) => f.itemId === m.id)
        const folder = m.path.split('/').pop() ?? m.title
        const to = `${main}/${folder}`
        const bytes = files.reduce((a, f) => a + f.size, 0)
        const seeding = files.some((f) => f.releaseGroup === 'HSEA') && m.title === 'Dementia 13'
        // the round's cases: Meet John Doe's folder is already in the main one (a stray copy),
        // and The Stranger would take the name of a folder the library already files there
        if (!only && m.title === 'Meet John Doe') {
          conflicts.push(
            conflict(`c-${++n}`, 'exists', {
              title: m.title,
              source: s.path,
              path: to,
              files: [
                {
                  name: `${m.title} (${m.year}) [1080p].mkv`,
                  where: s.path,
                  quality: 'Bluray-1080p',
                  size: bytes,
                  preferred: true,
                },
                {
                  name: `${m.title}.${m.year}.720p.HDTV.x264.mkv`,
                  where: main,
                  quality: 'HDTV-720p',
                  size: 1.1 * GB,
                  preferred: false,
                },
              ],
              choices: ['keep-preferred', 'add-version', 'skip'],
              choice: 'keep-preferred',
            }),
          )
          alongside += bytes
          continue
        }
        if (!only && m.title === 'The Stranger') {
          conflicts.push(
            conflict(`c-${++n}`, 'same-name', {
              title: `${m.title} (${m.year})`,
              source: s.path,
              path: to,
              other: `${m.title} (1946), TMDB 1946 remaster`,
              choices: ['skip'],
              choice: 'skip',
            }),
          )
          continue
        }
        moves.push({
          id: `m-${m.tmdbId}`,
          kind: 'movie',
          title: m.title,
          year: m.year || null,
          from: m.path,
          to,
          files: files.length,
          bytes,
          method: s.sameVolume ? 'rename' : seeding ? 'copy-unlinks' : 'copy',
        })
      }
      if (crossing) {
        const bytes = moves.slice(before).reduce((a, x) => a + x.bytes, 0) + alongside
        crossed += bytes
        Object.assign(crossing, { bytes, minutes: Math.max(1, Math.round(bytes / (180e6 * 60))) })
      }
    }
    const kept = conflicts.filter((c) => c.kind === 'exists' && c.choice !== 'skip')
    // what's copied across volumes is the room it needs: a rename takes none
    const copied = crossed
    const needed = copied
    const free = mainRoot.accessible ? mainRoot.free : null
    if (free !== null && needed > free)
      conflicts.push(conflict(`c-${++n}`, 'space', { bytes: needed - free, path: main }))
    const plan: MergePlan = {
      id: next(r, 'plan'),
      kind,
      main,
      sources: src.map(({ list: _, ...s }) => s),
      moves,
      conflicts,
      // a title in both folders moves too, unless its choice is to leave it
      totals: {
        titles: moves.length + kept.length,
        files: moves.reduce((a, x) => a + x.files, 0) + kept.length,
        bytes:
          moves.reduce((a, x) => a + x.bytes, 0) +
          kept.reduce((a, c) => a + (c.files?.find((f) => f.preferred)?.size ?? 0), 0),
        copied,
      },
      free: { bytes: free, needed },
      createdAt: iso(now()),
    }
    r.plans.set(plan.id, plan)
    return plan
  }

  /** The run as it stands on the wall clock: a title a step, until stopped or done. */
  const runNow = (ctx: Ctx, id: string): MergeRun => {
    const held = roundOf(ctx.srv.state).runs.get(id)
    if (!held) throw refuse('not-found', 'There’s no such merge.')
    const { run, titles } = held
    if (run.state === 'running') {
      run.done = Math.min(run.total, held.base + Math.floor((now() - held.at) / STEP_MS))
      run.bytesDone = titles.slice(0, run.done).reduce((a, x) => a + x.bytes, 0)
      if (run.done >= run.total) {
        run.state = 'done'
        run.current = null
        run.finishedAt = iso(now())
        finish(ctx, held)
      } else run.current = titles[run.done]?.title ?? null
    }
    return { ...run }
  }

  /** Files the moved titles under the main folder, and takes emptied sources out of the library. */
  const finish = (ctx: Ctx, held: Held) => {
    const state = ctx.srv.state
    const plan = roundOf(state).plans.get(held.run.planId)
    if (!plan) return
    for (const mv of held.titles) {
      const m = movies(state).find((x) => `m-${x.tmdbId}` === mv.id)
      if (!m) continue
      for (const f of state.files.filter((x) => x.itemId === m.id))
        f.path = f.path.replace(mv.from, mv.to)
      m.rootFolder = plan.main
      m.path = mv.to
    }
    const left = (path: string) => movies(state).some((m) => m.rootFolder === path)
    const removed = plan.sources.filter((s) => s.readable && !s.readOnly && !left(s.path))
    held.run.removed = removed.map((s) => s.path)
    state.settings.rootFolders = state.settings.rootFolders.filter(
      (f) => !held.run.removed.includes(f.path),
    )
    kit.emit(MEDIA_TOPICS.movies)
    kit.emit('settings.updated')
  }

  const answers = {
    bulk: {
      movies: ({ body }: { body: import('@highsea-tv/api-contract').MovieBulkDraft }, ctx: Ctx) => {
        const state = ctx.srv.state
        const r = roundOf(state)
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        let work = 0
        for (const id of body.ids) {
          const m = filmIn(ctx, id)
          if (!m) {
            skipped.push({ id: String(id), title: String(id), reason: 'not-found' })
            continue
          }
          const key = `movie:${id}`
          switch (body.action) {
            case 'keepOneFile': {
              const files = movieFiles(state, m)
              if (files.length < 2) {
                skipped.push({ id: String(id), title: m.title, reason: 'one-file' })
                break
              }
              if (readOnly(ctx, m)) {
                skipped.push({ id: String(id), title: m.title, reason: 'read-only' })
                break
              }
              const best = files.find((f) => f.preferred)
              if (best) keepOnly(ctx, m, best.id)
              ids.push(String(id))
              work++
              break
            }
            case 'delete': {
              if (body.deleteFiles && readOnly(ctx, m)) {
                // the title leaves the library; its files in a folder highsea only reads stay
                skipped.push({ id: String(id), title: m.title, reason: 'read-only' })
              } else if (body.deleteFiles) {
                const files = movieFiles(state, m)
                if (binOf(state).enabled) {
                  r.bin.files += files.length
                  r.bin.bytes += files.reduce((a, f) => a + f.size, 0)
                }
                work++
              }
              ctx.api.movies.delete(m.id, { deleteFiles: false })
              state.files = state.files.filter((f) => f.itemId !== m.id)
              r.extra = r.extra.filter((x) => x.owner !== key)
              ids.push(String(id))
              break
            }
          }
        }
        kit.emit(MEDIA_TOPICS.movies)
        kit.emit('wanted.updated')
        const what = body.action === 'keepOneFile' ? 'keep-one-file' : 'delete-files'
        return outcome(ids, skipped, work ? queueJob(ctx, what, work) : null)
      },
      series: (
        { body }: { body: import('@highsea-tv/api-contract').SeriesBulkInput },
        ctx: Ctx,
      ) => {
        const r = roundOf(ctx.srv.state)
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        for (const id of body.ids) {
          const s = ctx.api.shows.list().find((x) => x.id === id)
          if (!s) {
            skipped.push({ id, title: id, reason: 'not-found' })
            continue
          }
          const ro = ctx.srv.state.settings.rootFolders.some(
            (f) => f.readOnly && s.rootFolder === f.path,
          )
          switch (body.action) {
            case 'monitor':
            case 'unmonitor':
              ctx.api.shows.edit(id, { monitored: body.action === 'monitor' })
              break
            case 'stopUpgrading':
              r.stop.add(`show:${id}`)
              break
            case 'resumeUpgrading':
              r.stop.delete(`show:${id}`)
              break
            case 'setQualityProfile':
              ctx.api.shows.edit(id, { qualityProfileId: body.qualityProfileId })
              break
            case 'search':
              if (ro || !s.monitored) {
                skipped.push({ id, title: s.title, reason: ro ? 'read-only' : 'not-monitored' })
                continue
              }
              ctx.api.shows.search(id, {})
              break
            case 'refresh':
              break
            case 'keepOneFile':
              if (r.halves?.show !== id) {
                skipped.push({ id, title: s.title, reason: 'one-file' })
                continue
              }
              break
            case 'delete':
              if (body.deleteFiles && ro) {
                skipped.push({ id, title: s.title, reason: 'read-only' })
                continue
              }
              ctx.api.shows.remove(id)
              break
          }
          ids.push(id)
        }
        kit.emit('shows.updated')
        return outcome(ids, skipped)
      },
      wanted: (
        { body }: { body: import('@highsea-tv/api-contract').WantedBulkInput },
        ctx: Ctx,
      ) => {
        const state = ctx.srv.state
        const r = roundOf(state)
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        let episodes = 0
        const movieIds = [...(body.movies ?? [])]
        const epRefs = [...(body.episodes ?? [])]
        const shows: string[] = []
        // Undo: the rows an outcome named, each as itself (the server ignores `scope` there)
        const exact = Boolean(body.ids?.length)
        const scope = exact ? 'item' : (body.scope ?? 'item')
        for (const id of body.ids ?? []) {
          if (/^\d+$/.test(id)) movieIds.push(Number(id))
          else if (id.startsWith('show:')) shows.push(id.slice('show:'.length))
          else if (id.startsWith('episode:')) {
            const ep = ctx.api.shows
              .list()
              .flatMap((x) => episodesOf(ctx, x.id).map((e) => ({ show: x.id, e })))
              .find(({ e }) => `episode:${e.id}` === id)
            if (ep) epRefs.push({ show: ep.show, season: ep.e.season, episode: ep.e.number })
          }
        }
        if (body.all) {
          // every row of the list that matches, less those unticked since
          const except = new Set(body.except ?? [])
          if (body.kind !== 'episodes')
            for (const m of movies(state))
              if (
                m.monitored &&
                m.status === (body.all === 'missing' ? 'missing' : 'cutoff-unmet') &&
                !(body.all === 'cutoff' && r.stop.has(`movie:${m.tmdbId}`)) &&
                !except.has(`movie:${m.tmdbId}`)
              )
                movieIds.push(m.tmdbId)
          if (body.kind !== 'movies')
            for (const e of ctx.api.shows.wanted(
              body.all === 'missing' ? 'missing' : 'cutoff-unmet',
            ))
              if (!except.has(`episode:${e.episode.id}`))
                epRefs.push({
                  show: e.show.id,
                  season: e.episode.season,
                  episode: e.episode.number,
                })
        }
        for (const id of movieIds) {
          const m = filmIn(ctx, id)
          if (!m) {
            skipped.push({ id: String(id), title: String(id), reason: 'not-found' })
            continue
          }
          const key = `movie:${id}`
          if (body.action === 'stopMonitoring' || body.action === 'monitor')
            ctx.api.movies.update(m.id, { monitored: body.action === 'monitor' })
          else if (body.action === 'stopUpgrading') r.stop.add(key)
          else if (body.action === 'resumeUpgrading') r.stop.delete(key)
          else if (body.action === 'search') {
            if (readOnly(ctx, m)) {
              skipped.push({ id: String(id), title: m.title, reason: 'read-only' })
              continue
            }
            ctx.api.movies.bulkSearch([m.id])
          }
          ids.push(String(id))
        }
        const showWide = (show: string) => {
          if (body.action === 'stopMonitoring' || body.action === 'monitor')
            ctx.api.shows.edit(show, { monitored: body.action === 'monitor' })
          else setStopUpgrading(state, `show:${show}`, body.action === 'stopUpgrading')
          ids.push(`show:${show}`)
          episodes += episodesOf(ctx, show).length
        }
        for (const show of shows) showWide(show)
        for (const ref of epRefs) {
          const eps = episodesOf(ctx, ref.show)
          const ep = eps.find((e) => e.season === ref.season && e.number === ref.episode)
          if (!ep) continue
          if (body.action === 'search') {
            ctx.api.shows.search(ref.show, { episode: ep.id })
            ids.push(`episode:${ep.id}`)
            episodes += 1
            continue
          }
          if (scope === 'show') {
            showWide(ref.show)
            continue
          }
          const reach = scope === 'season' ? eps.filter((e) => e.season === ref.season) : [ep]
          if (body.action === 'stopMonitoring' || body.action === 'monitor') {
            const on = body.action === 'monitor'
            // only what changes, so Undo puts back exactly these
            const changing = reach.filter((e) => e.monitored !== on)
            if (scope === 'season') ctx.api.shows.monitorSeason(ref.show, ref.season, on)
            else if (changing.length) ctx.api.shows.monitorEpisode(ref.show, ep.id, on)
            for (const e of changing) ids.push(`episode:${e.id}`)
          } else {
            for (const e of reach)
              setEpisodeStop(state, ref.show, e.id, body.action === 'stopUpgrading')
            for (const e of reach) ids.push(`episode:${e.id}`)
          }
          episodes += reach.length
        }
        kit.emit(MEDIA_TOPICS.movies)
        kit.emit('shows.updated')
        kit.emit('wanted.updated')
        return outcome(ids, skipped, null, episodes)
      },
      queue: ({ body }: { body: import('@highsea-tv/api-contract').QueueBulkInput }, ctx: Ctx) => {
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        const queue = ctx.api.queue.list()
        for (const id of body.ids) {
          const q = queue.find((x) => x.torrentId === id || x.id === id)
          const t = ctx.srv.state.torrents.find((x) => x.id === (q?.torrentId ?? id))
          if (!q || !t) {
            skipped.push({ id, title: id, reason: 'not-found' })
            continue
          }
          if (body.action === 'pause') {
            if (t.state === 'paused') {
              skipped.push({ id, title: t.name, reason: 'already' })
              continue
            }
            ctx.api.queue.pause(t.id)
          } else if (body.action === 'resume') {
            if (t.state !== 'paused') {
              skipped.push({ id, title: t.name, reason: 'already' })
              continue
            }
            ctx.api.queue.resume(t.id)
          } else if (body.action === 'blocklist') ctx.api.queue.searchAlternative(t.id)
          else ctx.api.queue.remove(t.id, body.deleteData ?? false)
          ids.push(id)
        }
        kit.emit('queue.updated')
        kit.emit('history.updated')
        return outcome(ids, skipped)
      },
      torrents: (
        { body }: { body: import('@highsea-tv/api-contract').TorrentBulkInput },
        ctx: Ctx,
      ) => {
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        for (const id of body.ids) {
          const t = ctx.srv.state.torrents.find((x) => x.id === id)
          if (!t) {
            skipped.push({ id, title: id, reason: 'not-found' })
            continue
          }
          if (body.action === 'pause') {
            if (t.state === 'paused') {
              skipped.push({ id, title: t.name, reason: 'already' })
              continue
            }
            ctx.api.downloads.pause(id)
          } else if (body.action === 'resume') {
            if (t.state !== 'paused') {
              skipped.push({ id, title: t.name, reason: 'already' })
              continue
            }
            ctx.api.downloads.resume(id)
          } else if (body.action === 'setCategory') {
            if (t.category === 'movies' || t.category === 'shows') {
              // the library's grabs stay in their own category, so the import finds them
              skipped.push({ id, title: t.name, reason: 'in-use' })
              continue
            }
            t.category = body.category ?? t.category
          } else ctx.api.downloads.delete(id, body.deleteData ?? false)
          ids.push(id)
        }
        kit.emit('downloads.updated')
        kit.emit('queue.updated')
        return outcome(ids, skipped)
      },
      blocklist: (
        { body }: { body: import('@highsea-tv/api-contract').BlocklistBulkInput },
        ctx: Ctx,
      ) => {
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
        kit.emit('history.updated')
        return outcome(ids, skipped)
      },
      addMovies: (
        { body }: { body: import('@highsea-tv/api-contract').AddManyInput },
        ctx: Ctx,
      ) => {
        const ids: string[] = []
        const skipped: BulkSkip[] = []
        for (const tmdbId of body.tmdbIds) {
          if (filmIn(ctx, tmdbId)) {
            skipped.push({ id: String(tmdbId), title: String(tmdbId), reason: 'already' })
            continue
          }
          const d = ctx.srv.state.discoverCatalog.find((x) => x.tmdbId === tmdbId)
          if (!d) {
            skipped.push({ id: String(tmdbId), title: String(tmdbId), reason: 'not-found' })
            continue
          }
          ctx.api.movies.add({
            tmdbId,
            title: d.title,
            year: d.year,
            rootFolder: body.rootFolder,
            qualityProfileId: body.qualityProfileId,
            languageProfileId: '',
            monitored: body.monitored,
            minimumAvailability: body.minimumAvailability,
            searchNow: body.searchNow ?? false,
          })
          ids.push(String(tmdbId))
        }
        kit.emit(MEDIA_TOPICS.movies)
        return outcome(ids, skipped)
      },
      job: ({ params }: { params: { id: string } }, ctx: Ctx) => {
        const j = roundOf(ctx.srv.state).jobs.get(params.id)
        if (!j) throw refuse('not-found', 'There’s no such job.')
        const done = Math.min(j.total, Math.floor((now() - j.at) / STEP_MS) + 1)
        return {
          id: params.id,
          what: j.what,
          done,
          total: j.total,
          state: done >= j.total ? ('done' as const) : ('running' as const),
        }
      },
    },
    files: {
      compare: ({ params }: { params: { kind: 'movie' | 'episode'; id: string } }, ctx: Ctx) =>
        compareOf(ctx, params.kind, params.id),
      keep: (
        {
          params,
          body,
        }: { params: { kind: 'movie' | 'episode'; id: string }; body: { fileId: string } },
        ctx: Ctx,
      ) => {
        const state = ctx.srv.state
        if (params.kind === 'episode') {
          roundOf(state).dismissed.add(`episode:${params.id}`)
          return { removed: [], binned: binOf(state).enabled }
        }
        const m = filmIn(ctx, Number(params.id))
        if (!m) throw refuse('not-found', 'That film isn’t in the library.')
        const gone = keepOnly(ctx, m, body.fileId)
        return {
          removed: gone.map((f) => ({ name: f.name, size: f.size })),
          binned: binOf(state).enabled,
        }
      },
      remove: (
        {
          params,
          body,
        }: { params: { kind: 'movie' | 'episode'; id: string }; body: { fileId: string } },
        ctx: Ctx,
      ) => {
        const state = ctx.srv.state
        const m = filmIn(ctx, Number(params.id))
        if (!m) throw refuse('not-found', 'That film isn’t in the library.')
        const files = movieFiles(state, m)
        const f = files.find((x) => x.id === body.fileId)
        if (!f) throw refuse('not-found', 'That file isn’t this title’s.')
        // Keep must name one that stays: a title's only file can't be removed from the compare
        if (files.filter((x) => !x.stray).length < 2 && !f.stray)
          throw refuse('conflict', 'This is the title’s only file.', { reason: 'only-file' })
        removeFiles(ctx, m, [f.id])
        return { removed: [{ name: f.name, size: f.size }], binned: binOf(state).enabled }
      },
      addStray: (
        {
          params,
          body,
        }: { params: { kind: 'movie' | 'episode'; id: string }; body: { fileId: string } },
        ctx: Ctx,
      ) => {
        const m = filmIn(ctx, Number(params.id))
        if (!m) throw refuse('not-found', 'That film isn’t in the library.')
        addStray(ctx, m, body.fileId)
        return compareOf(ctx, 'movie', params.id)
      },
      duplicates: ({ query }: { query: { kind: 'movies' | 'shows' } }, ctx: Ctx) => {
        const state = ctx.srv.state
        const r = roundOf(state)
        if (query.kind === 'shows') {
          const h = halvesOf(ctx)
          const show = h && ctx.api.shows.list().find((s) => s.id === h.show)
          const items: DuplicateRow[] =
            h && show && !r.dismissed.has(`episode:${h.episode}`)
              ? [
                  {
                    kind: 'episode',
                    id: h.episode,
                    href: `/shows/${h.show}`,
                    title: show.title,
                    code: h.code,
                    year: show.year,
                    poster: show.art.poster || null,
                    reason: 'halves',
                    tier: null,
                    files: 2,
                    bytes: 1.26 * GB,
                    freed: 0,
                  },
                ]
              : []
          return { items, deliberate: 0 }
        }
        const items: DuplicateRow[] = []
        let deliberate = 0
        for (const m of movies(state)) {
          const files = movieFiles(state, m)
          if (files.length < 2) continue
          const why = reasonOf(files)
          if (!why) {
            deliberate++
            continue
          }
          if (r.dismissed.has(`movie:${m.tmdbId}`)) continue
          const bytes = files.reduce((a, f) => a + f.size, 0)
          const keep = files.find((f) => f.preferred)
          items.push({
            kind: 'movie',
            id: String(m.tmdbId),
            href: `/movies/${m.tmdbId}`,
            title: m.title,
            code: null,
            year: m.year || null,
            poster: m.art.poster || null,
            reason: why.reason,
            tier: why.tier,
            files: files.length,
            bytes,
            freed: bytes - (keep?.size ?? 0),
          })
        }
        return { items, deliberate }
      },
      dismiss: ({ body }: { body: { kind: 'movie' | 'episode'; id: string } }, ctx: Ctx) => {
        roundOf(ctx.srv.state).dismissed.add(`${body.kind}:${body.id}`)
        kit.emit(MEDIA_TOPICS.movies)
        kit.emit(BULK_TOPICS.files)
        return undefined
      },
      keepPlan: ({ body }: { body: { kind: 'movie' | 'show'; ids: string[] } }, ctx: Ctx) => {
        const state = ctx.srv.state
        const titles: import('@highsea-tv/api-contract').KeepOnePlan['titles'] = []
        const skipped: BulkSkip[] = []
        for (const id of body.ids) {
          const m = filmIn(ctx, Number(id))
          if (!m) {
            skipped.push({ id, title: id, reason: 'not-found' })
            continue
          }
          const files = movieFiles(state, m)
          if (files.length < 2) {
            skipped.push({ id, title: m.title, reason: 'one-file' })
            continue
          }
          if (readOnly(ctx, m)) {
            skipped.push({ id, title: m.title, reason: 'read-only' })
            continue
          }
          const keep = files.find((f) => f.preferred) ?? files[0]
          titles.push({
            id,
            title: m.title,
            keep: keep?.name ?? '',
            remove: files
              .filter((f) => f !== keep)
              .map((f) => ({ name: f.name, size: f.size, seeding: f.seeding })),
          })
        }
        const gone = titles.flatMap((x) => x.remove)
        return {
          titles,
          skipped,
          files: gone.length,
          bytes: gone.reduce((a, f) => a + f.size, 0),
          bin: binOf(state),
        }
      },
      bin: (_: unknown, ctx: Ctx) => binOf(ctx.srv.state),
      emptyBin: (_: unknown, ctx: Ctx) => {
        const r = roundOf(ctx.srv.state)
        r.bin = { files: 0, bytes: 0 }
        kit.emit(BULK_TOPICS.files)
        return binOf(ctx.srv.state)
      },
    },
    merge: {
      plan: ({ body }: { body: import('@highsea-tv/api-contract').MergePlanInput }, ctx: Ctx) =>
        planOf(
          ctx,
          body.kind,
          body.main,
          body.sources.filter((s) => s !== body.main),
        ),
      movePlan: (
        { body }: { body: import('@highsea-tv/api-contract').MovePlanInput },
        ctx: Ctx,
      ) => {
        const titles = body.ids.flatMap((id) => {
          const m = filmIn(ctx, Number(id))
          return m && m.rootFolder !== body.rootFolder ? [m] : []
        })
        const sources = [...new Set(titles.map((m) => m.rootFolder))]
        return planOf(ctx, 'movies', body.rootFolder, sources, titles)
      },
      start: (
        {
          params,
          body,
        }: { params: { id: string }; body: import('@highsea-tv/api-contract').MergeStart },
        ctx: Ctx,
      ) => {
        const r = roundOf(ctx.srv.state)
        const plan = r.plans.get(params.id)
        if (!plan) throw refuse('not-found', 'That plan has gone: plan the merge again.')
        if (plan.conflicts.some((c) => c.kind === 'space'))
          throw refuse('conflict', 'There isn’t room on the main folder’s disk.', {
            reason: 'space',
          })
        const choices = body.choices ?? {}
        // a conflict kept by the profile's preferred file moves too; skipped ones stay
        const extra = plan.conflicts
          .filter((c) => c.kind === 'exists' && (choices[c.id] ?? c.choice) !== 'skip')
          .map((c) => ({
            id: `c:${c.id}`,
            kind: 'movie' as const,
            title: c.title ?? '',
            year: null,
            from: `${c.source}/${c.title}`,
            to: c.path ?? '',
            files: 1,
            bytes: c.files?.[0]?.size ?? 0,
            method: 'copy' as const,
          }))
        const titles = [...plan.moves, ...extra]
        const run: MergeRun = {
          id: next(r, 'run'),
          planId: plan.id,
          state: 'running',
          done: 0,
          total: titles.length,
          bytesDone: 0,
          bytesTotal: titles.reduce((a, x) => a + x.bytes, 0),
          current: titles[0]?.title ?? null,
          skipped: plan.conflicts.filter((c) => c.title && (choices[c.id] ?? c.choice) === 'skip')
            .length,
          failed: [],
          removed: [],
          startedAt: iso(now()),
          finishedAt: null,
        }
        r.runs.set(run.id, { run, at: now(), base: 0, titles })
        kit.emit(BULK_TOPICS.merge)
        return { ...run }
      },
      run: ({ params }: { params: { id: string } }, ctx: Ctx) => runNow(ctx, params.id),
      stop: ({ params }: { params: { id: string } }, ctx: Ctx) => {
        const held = roundOf(ctx.srv.state).runs.get(params.id)
        if (!held) throw refuse('not-found', 'There’s no such merge.')
        const run = runNow(ctx, params.id)
        if (run.state === 'running') {
          // the title in flight is finished, never left half moved
          held.run.state = 'stopped'
          held.run.done = Math.min(run.total, run.done + 1)
          held.run.bytesDone = held.titles.slice(0, held.run.done).reduce((a, x) => a + x.bytes, 0)
          held.run.current = null
        }
        kit.emit(BULK_TOPICS.merge)
        return { ...held.run }
      },
      again: ({ params }: { params: { id: string } }, ctx: Ctx) => {
        const held = roundOf(ctx.srv.state).runs.get(params.id)
        if (!held) throw refuse('not-found', 'There’s no such merge.')
        if (held.run.state === 'stopped') {
          held.run.state = 'running'
          held.at = now()
          held.base = held.run.done
          held.run.current = held.titles[held.run.done]?.title ?? null
        }
        kit.emit(BULK_TOPICS.merge)
        return runNow(ctx, params.id)
      },
    },
  }
  return answers as unknown as Answers
}

type Conflict = Partial<Omit<MergeConflict, 'id' | 'kind'>> & { titlesCount?: number }

function conflict(id: string, kind: MergeConflict['kind'], c: Conflict): MergeConflict {
  return {
    id,
    kind,
    title: c.title ?? null,
    source: c.source ?? null,
    path: c.path ?? null,
    other: c.other ?? null,
    ...(c.files ? { files: c.files } : {}),
    choices: c.choices ?? [],
    choice: c.choice ?? null,
    bytes: c.bytes ?? null,
    minutes: c.minutes ?? null,
  }
}

/** Wanted's episode with how far its season and show forms reach (WantedEpisode.reach). */
export function withReach(ctx: Ctx, e: WantedEpisode): WantedEpisode {
  const eps = ctx.api.shows.get(e.show.id).seasonList.flatMap((s) => s.episodes)
  return {
    ...e,
    reach: {
      season: eps.filter((x) => x.season === e.episode.season).length,
      show: eps.length,
    },
  }
}

export { ARCHIVE_ROOT, HIGHSEA_ROOT, USB_ROOT }
