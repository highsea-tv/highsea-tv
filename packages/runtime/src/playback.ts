// SPDX-License-Identifier: AGPL-3.0-only
// Playback (checkpoint 4.1a, ADR 0051 and 0052): the runtime joins the movie library, the device's
// profile and `@highsea-tv/stream`'s decision into a play session, and answers `/stream` for it.
//
// - A device's profile is the built-in one it names, with its latest report laid over it
//   (`device_profiles`).
// - At home, streams are never limited; away, Settings › Playback's remote ceiling applies
//   (playback-settings.md). Home is a private address (RFC 1918, RFC 4193 and loopback,
//   `PRIVATE_RANGES`), as the client's address is resolved through trusted proxies.
// - A library the person can't see answers 404, as the reads do, and taking it away, or signing
//   the device out, ends their sessions at once (`users.updated`).
// - A direct stream or a transcode is HLS made on demand (4.1b, ADR 0051): each session has a
//   folder in the data folder's `transcodes/`, which goes when the session ends. A direct stream's
//   segments follow the file's keyframes, read once by ffprobe and kept (`file_keyframes`), after
//   the import rather than at the first play (`ahead.ts`).
// - The person's own playback preferences (client-settings.md › Playback, ADR 0027's 2026-11-01
//   section) start a film in their audio language and with their subtitles, unless they've picked
//   for that title already, and cap its quality at home and away; the remote ceiling still holds.
// - Text subtitles are sent as WebVTT. A stream's come in segments, in step with the picture
//   (HT-49): the film's own written by the session's runs as they read it, a sidecar converted
//   once a session. A file played as it is has them whole; picture subtitles aren't sent.
// - Where a start's time went is logged, a few lines a play (phase 5, A1's finding of 2026-11-17):
//   the decision with the start position, a file's keyframes when they had to be read, and the
//   first segment a player is served, with how long it waited and how long it took to send. The
//   runner's own lines (ffmpeg's start, its first segment) come through the same source.
// - Now playing (4.3a) hears each session start, report and end through `hooks`, and staff stop a
//   session with `stopFor`: its player's next report gets a 404 saying who stopped it and why,
//   and the person hears `playback.stopped` so it asks at once.

import { readFile } from 'node:fs/promises'
import type {
  PlaybackDecision as ApiDecision,
  PlaySession as ApiSession,
  ClientSubtitle,
  DeviceReport,
  PlayQuality,
  PlayRequest,
  QualityChoice,
} from '@highsea-tv/api-contract'
import { QUALITY_CHOICES, SESSIONS_TOPICS } from '@highsea-tv/api-contract'
import { AppError, type Clock, type EventBus, type Logger } from '@highsea-tv/core'
import { unref } from '@highsea-tv/core/timers'
import { type Db, schema } from '@highsea-tv/db'
import type { Movies, PlaySource } from '@highsea-tv/media/movies'
import { type MediaInfo, trackIndex } from '@highsea-tv/media/shared'
import type { Shows } from '@highsea-tv/media/shows'
import { PRIVATE_RANGES, parseTrustedProxies } from '@highsea-tv/network'
import { capOf, type Preferences } from '@highsea-tv/personalization/keys'
import {
  type Ceiling,
  type CeilingSource,
  chooseVersion,
  type DecisionInput,
  decide,
  fittingVersion,
  isTextSubtitle,
  type PlaybackDecision,
  type SubtitlePick,
  type SubtitlePlan,
  streamT,
  tierHeight,
} from '@highsea-tv/stream/decision'
import { toneMapOn } from '@highsea-tv/stream/hardware'
import {
  cueBlocks,
  type Hardware,
  type HlsSource,
  mediaPlaylist,
  multivariantPlaylist,
  type SubtitleRendition,
  scaledSize,
  subtitlePlaylist,
  type Transcode,
  type Transcodes,
  transcodeCodecs,
  webvttSegment,
} from '@highsea-tv/stream/hls'
import {
  builtIn,
  type DeviceProfile,
  ReportedProfile,
  withReport,
} from '@highsea-tv/stream/profiles'
import { createSessions, type EndReason, type PlaySession } from '@highsea-tv/stream/sessions'
import type { TrickplayManifest } from '@highsea-tv/stream/trickplay'
import { toLanguageCode } from '@highsea-tv/subtitles/shared'
import { and, eq } from 'drizzle-orm'
import type { Ahead } from './ahead.ts'
import type { NowPlayingService } from './now-playing.ts'
import { isCommentary, matchAudio, matchSubtitle, type SubtitleFacts } from './track-match.ts'
import type { Trickplay } from './trickplay.ts'

const { deviceProfiles, subtitleFiles } = schema

/** The profile for a device that names none and never reported one. */
const DEFAULT_PROFILE = 'web-chromium'
const SWEEP_MS = 60_000
/** How long a stopped session's player can still learn who stopped it. */
const NOTICE_MS = 10 * 60_000

/** The MIME types of the containers a browser plays as they are (RFC 6381; MDN's container guide). */
const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mpegts: 'video/mp2t',
  ogg: 'video/ogg',
  avi: 'video/x-msvideo',
}

export type Viewer = {
  userId: string
  /** The profile watching now on the device (ADR 0068). */
  profileId: string
  deviceId: string | null
  libraries: 'all' | string[]
}

/** What's played: a film, or an episode (Phase 5 B), each by its own TMDB id. */
export type TitleType = 'movie' | 'episode'

/** The library a title's in, as a person's `libraries` names it. */
const LIBRARY: Record<TitleType, string> = { movie: 'movies', episode: 'shows' }

const sees = (libraries: 'all' | string[], type: TitleType = 'movie') =>
  libraries === 'all' || libraries.includes(LIBRARY[type])

const notHere = (type: TitleType = 'movie') =>
  new AppError(
    'not-found',
    type === 'episode' ? 'That episode isn’t in the library.' : 'That movie isn’t in the library.',
  )
const noSession = () => new AppError('not-found', 'That play session has ended.')
const NO_HARDWARE: Hardware = { accel: null, toneMapping: false, cpuToneMap: false }

/** The tighter of two ceilings, each part on its own. */
export function under(a: Ceiling | null, b: Ceiling | null): Ceiling | null {
  if (!a || !b) return a ?? b
  const least = (x: number | null, y: number | null) =>
    x === null ? y : y === null ? x : Math.min(x, y)
  return { bitrate: least(a.bitrate, b.bitrate), height: least(a.height, b.height) }
}

/**
 * What Automatic is capped at on each kind of device (streaming-quality.md › Caps per device,
 * HT-162; the owner's ask of 2026-12-02, the values the coordinator's): a phone's screen, the
 * app's or the web's on a phone-sized screen, gains nothing past 1080p at 8 Mbit/s, Apple's own
 * top H.264 variant being 1080p at 7.8 (HLS authoring specification, 1.25); a tablet's larger
 * screen shows more of a higher bitrate, up to 20 Mbit/s at 1080p, the highest of Settings ›
 * Playback's caps at that height. A TV, the desktop app and the web on a larger screen have none.
 * Held here only, so the values change in one place; no setting for now (a later choice).
 */
export const DEVICE_CAPS: Readonly<Record<string, Ceiling>> = {
  phone: { bitrate: 8_000_000, height: 1080 },
  'web-small': { bitrate: 8_000_000, height: 1080 },
  tablet: { bitrate: 20_000_000, height: 1080 },
}

/** The cap for a kind of device a play request names; none for one without, unknown or unnamed. */
export const deviceCap = (device: string | null | undefined): Ceiling | null =>
  device && Object.hasOwn(DEVICE_CAPS, device) ? (DEVICE_CAPS[device] ?? null) : null

/**
 * The ceiling a play meets, and which limit it is (streaming-quality.md, part 1a). At home only
 * the person's own cap; away, the remote ceiling, the ceiling on mobile data when the phone says
 * it's on it, and the person's cap for away, laid on each other with `under`. The limit named is
 * the one with the lowest bitrate, mobile data first on a tie, so its reason is said.
 *
 * A quality chosen in the player (part 1b) is for this play: it stands in for the person's own cap
 * and for Automatic's ceiling on mobile data, and away it's laid under the remote ceiling, so it
 * lowers what's sent and never raises it past the server's limit. Original is no cap of its own:
 * the film as it is at home, and away the remote ceiling, except when every transcode is in use
 * by others (`full`), where the original goes past it, since a file sent as it is holds no
 * transcode's slot (the plan's answer 7; player.md's Play original quality). That's only ever the
 * file as it is: `play` decides again under the remote ceiling when it would be a transcode.
 */
export function ceilingFor(o: {
  away: boolean
  remote: Ceiling | null
  mobile: Ceiling | null
  person: Ceiling | null
  /** The player's choice; Automatic when absent. */
  choice?: QualityChoice
  /** Every transcode's slot is held. */
  full?: boolean
  /**
   * The cap for the kind of device playing (`deviceCap`, HT-162): Automatic's only, and away
   * only, laid under the rest; at home it never makes a transcode (`play` prefers a version that
   * fits instead), and a choice in the player isn't held by it.
   */
  device?: Ceiling | null
}): { ceiling: Ceiling | null; from: CeilingSource | null } {
  const choice = o.choice ?? 'auto'
  if (choice !== 'auto') {
    const chosen = choice === 'original' ? null : capOf(choice)
    if (!o.away) return { ceiling: chosen, from: chosen ? 'chosen' : null }
    // past the ceiling only when there is one: with No limit there's nothing to go past
    if (choice === 'original' && o.full && o.remote) return { ceiling: null, from: 'original' }
    const ceiling = under(o.remote, chosen)
    const from: CeilingSource | null =
      chosen && ceiling?.bitrate === chosen.bitrate ? 'chosen' : o.remote ? 'remote' : null
    return { ceiling, from }
  }
  if (!o.away) return { ceiling: o.person, from: o.person ? 'person' : null }
  const others = under(under(o.remote, o.mobile), o.person)
  const ceiling = under(others, o.device ?? null)
  const order: [CeilingSource, Ceiling | null][] = [
    ['mobile', o.mobile],
    ['remote', o.remote],
    ['person', o.person],
  ]
  // the device's cap is named when it held something the others didn't, its bits or its picture
  // (a tablet's 1080p under a 20 Mbps ceiling at 4K): on a tie it's theirs
  const lower = (a: number | null | undefined, b: number | null | undefined) =>
    a != null && (b == null || a < b)
  const device =
    !!o.device &&
    (lower(ceiling?.bitrate, others?.bitrate) || lower(ceiling?.height, others?.height))
  const from: CeilingSource | null = device
    ? 'device'
    : (order.find(([, c]) => c?.bitrate != null && c.bitrate === ceiling?.bitrate)?.[0] ??
      order.find(([, c]) => c)?.[0] ??
      null)
  return { ceiling, from }
}

/**
 * The choices the player's Quality menu offers for a play (streaming-quality.md › By hand;
 * player.md › The Quality menu), in its order. Automatic always; away from home only the caps at
 * or under the remote ceiling (`remote`, null at home or with No limit), and the original only
 * where there's no ceiling. A cap the film is already under, in its bits and its picture, is left
 * out: it would send the film as it is (the owner's answer of 2026-12-02 to the prototype's
 * question 4). The choice the session was sent by is always kept, so Play original quality shows
 * marked.
 */
export function qualityOffered(o: {
  remote: Ceiling | null
  /** The file's bits a second and its picture's height (`tierHeight`), when known. */
  file: { bitrate: number | null; height: number | null }
  current: QualityChoice
}): QualityChoice[] {
  const { remote, file } = o
  return QUALITY_CHOICES.filter((c) => {
    if (c === 'auto' || c === o.current) return true
    if (c === 'original') return !remote
    const cap = capOf(c)
    if (!cap) return false
    if (remote?.bitrate != null && cap.bitrate > remote.bitrate) return false
    if (remote?.height != null && cap.height > remote.height) return false
    const asIs =
      file.bitrate !== null &&
      file.height !== null &&
      file.bitrate <= cap.bitrate &&
      file.height <= cap.height
    return !asIs
  })
}

export function createPlayback(deps: {
  db: Db
  clock: Clock
  events: EventBus
  logger: Logger
  movies: Movies
  /** Episodes (Phase 5 B): played through the films' path, by the episode's TMDB id. */
  shows?: Pick<Shows, 'playback' | 'client'>
  /** The person's libraries now, or null when they're gone. */
  librariesOf(userId: string): 'all' | string[] | null
  /** Whether the device is still signed in. */
  deviceExists(deviceId: string): boolean
  /** The sessions' folders and their ffmpeg runs (`@highsea-tv/stream/hls`). */
  transcodes: Transcodes
  /** Settings › Playback's remote ceiling, or null for none (4.3a). */
  ceiling(): Ceiling | null
  /** Its ceiling on a phone's mobile data, laid under the remote one (streaming-quality.md, 1a). */
  mobileCeiling?: () => Ceiling | null
  /** The person's preferences on the device, resolved through ADR 0027's layers. */
  preferences?: (userId: string, deviceId: string | null) => Preferences
  /** A file's keyframes and its own text subtitles, read ahead of the first play (`ahead.ts`). */
  ahead: Pick<Ahead, 'keyframes' | 'subtitle'>
  /** A file's subtitle tracks, as the client API lists them. */
  subtitles(fileId: string): ClientSubtitle[]
  /** The scrubber's previews, by file. */
  trickplay: Pick<Trickplay, 'manifest' | 'sheet'>
  /** Now playing (4.3a): hears sessions start, move and end. */
  hooks?: NowPlayingService['hooks']
  /** The path transcodes take and tone mapping (4.3b, ADR 0056); the processor without. */
  hardware?: () => Hardware
}) {
  const { db, clock, events, movies, transcodes } = deps
  const log = deps.logger.child('playback')

  /** A title's side of playback: the films', or the shows' for an episode. */
  const sideOf = (type: TitleType = 'movie') => {
    if (type === 'movie') return movies.playback
    if (!deps.shows) throw notHere(type)
    return deps.shows.playback
  }
  /**
   * Where the profile stopped in the title, for a play that doesn't say where to start, and what
   * Now playing calls it: an episode by its show and place ("Slow Horses · S1, E2 · Failure's
   * Contagious").
   */
  const titleOf = (type: TitleType, tmdbId: number, profileId: string, fallback: string) => {
    if (type === 'movie')
      return {
        resume: movies.client.byIds([tmdbId], profileId)[0]?.position ?? 0,
        title: fallback,
      }
    const item = deps.shows?.client.episodeItems([tmdbId], profileId)[0]
    return {
      resume: item?.position ?? 0,
      title: item?.show ? `${item.show.title} · ${item.show.code} · ${item.title}` : fallback,
    }
  }
  /** A session's place saved, through its title's side. */
  const save = (s: PlaySession, position: number) =>
    sideOf(s.type).position(s, s.tmdbId, position, s.duration)
  /** Whether a film with this HDR is tone mapped here, as the runner will (`toneMapOn`). */
  const toneMaps = (hdr: string) => {
    const hw = deps.hardware?.() ?? NO_HARDWARE
    return hw.toneMapping && toneMapOn(hdr, hw.accel, hw.cpuToneMap) !== null
  }
  const home = parseTrustedProxies(PRIVATE_RANGES.join(',')).trusted
  /** Sessions staff stopped: who and why, for the player's next report. */
  const notices = new Map<
    string,
    { userId: string; by: string; message: string | null; at: number }
  >()
  /**
   * Each live HLS session's start, and when its playlist was first answered, until its first
   * segment is served: what the "first segment served" line counts from.
   */
  const served = new Map<string, { startedAt: number; playlistAt: number | null }>()
  /**
   * How many segments each live HLS session has been sent whole. One that ends with one or none
   * is a player that gave up (HT-56: a resume Chrome couldn't decode left only "first segment
   * served" behind), so its end is said at warn; every other end stays at debug.
   */
  const segmentsSent = new Map<string, number>()
  const sessions = createSessions({
    now: () => clock.now(),
    onEnd: (s, why: EndReason) => {
      const segments = segmentsSent.get(s.id)
      segmentsSent.delete(s.id)
      if (segments !== undefined && segments <= 1)
        log.warn('play session ended early', { session: s.id, why, segments })
      else log.debug('play session ended', { session: s.id, why })
      served.delete(s.id)
      void transcodes.end(s.id)
      const notice = notices.get(s.id)
      deps.hooks?.ended(s, why, notice && { name: notice.by, message: notice.message })
    },
  })

  // whoever's access changed: their sessions end if the library or the device is gone
  const unsubscribe = events.subscribe((event) => {
    if (event.topic !== 'users.updated') return
    for (const userId of event.ids ?? [...new Set(sessions.list().map((s) => s.userId))]) {
      const libraries = deps.librariesOf(userId)
      sessions.revoke(
        userId,
        (s) =>
          !!libraries &&
          sees(libraries, s.type) &&
          (s.deviceId === null || deps.deviceExists(s.deviceId)),
      )
    }
  })
  const timer = setInterval(() => {
    sessions.sweep()
    transcodes.sweep()
    const t = clock.now()
    for (const [id, n] of notices) if (t - n.at >= NOTICE_MS) notices.delete(id)
  }, SWEEP_MS)
  unref(timer)

  /** The device's profile: the built-in one it names (or reported from), with its report over it. */
  function profileFor(deviceId: string | null, named?: string): DeviceProfile {
    const stored = deviceId
      ? db.select().from(deviceProfiles).where(eq(deviceProfiles.deviceId, deviceId)).get()
      : undefined
    const id = named ?? stored?.base ?? DEFAULT_PROFILE
    const base = builtIn(id)
    if (!base)
      throw new AppError('invalid', `There’s no device profile called ${id}.`, {
        field: 'profile',
      })
    if (!stored || stored.base !== id) return base
    const report = ReportedProfile.safeParse(stored.report)
    return report.success ? withReport(base, report.data) : base
  }

  /** Keeps a device's report, laid over the built-in profile it names. */
  function report(deviceId: string | null, input: DeviceReport) {
    if (!deviceId)
      throw new AppError('conflict', 'Only a signed-in device can report what it plays.', {
        reason: 'no-device',
      })
    if (!builtIn(input.base))
      throw new AppError('invalid', `There’s no device profile called ${input.base}.`, {
        field: 'base',
      })
    const { base, ...rest } = input
    const parsed = ReportedProfile.safeParse(rest)
    if (!parsed.success)
      throw new AppError('invalid', 'That report isn’t a device profile.', {
        reason: parsed.error.issues[0]?.message,
      })
    const now = clock.now()
    db.insert(deviceProfiles)
      .values({ deviceId, base, report: parsed.data, reportedAt: now })
      .onConflictDoUpdate({
        target: deviceProfiles.deviceId,
        set: { base, report: parsed.data, reportedAt: now },
      })
      .run()
  }

  /** A subtitle track id as the decision takes it: the file's own stream, or a sidecar of it. */
  function subtitlePick(fileId: string, id: string | null): SubtitlePick | null {
    if (!id) return null
    const index = trackIndex(fileId, id)
    if (index !== null) return { kind: 'embedded', index }
    const row = db
      .select({ id: subtitleFiles.id, format: subtitleFiles.format })
      .from(subtitleFiles)
      .where(and(eq(subtitleFiles.id, id), eq(subtitleFiles.mediaFileId, fileId)))
      .get()
    if (!row)
      throw new AppError('invalid', 'That subtitle track isn’t this version’s.', {
        field: 'subtitleId',
      })
    return { kind: 'sidecar', id: row.id, format: row.format }
  }

  /** The film's track in a language, the default one first. */
  function audioIn(info: MediaInfo, language: string): number | null {
    const tracks = info.audio.filter((a) => toLanguageCode(a.language) === language)
    return (tracks.find((a) => a.default) ?? tracks[0])?.index ?? null
  }

  /**
   * The person's subtitles for a film they haven't picked for: a full track in their language
   * (forced ones are for foreign lines only), unless they want them only for foreign audio and
   * this is in their language.
   */
  function subtitleFor(
    fileId: string,
    info: MediaInfo,
    audio: number | null,
    mine: Preferences,
  ): string | null {
    const wanted = mine['playback.subtitles']
    if (wanted === 'off') return null
    const heard = info.audio.find((a) => a.index === audio) ?? info.audio.find((a) => a.default)
    const spoken = toLanguageCode((heard ?? info.audio[0])?.language)
    if (mine['playback.onlyForeign'] && spoken === wanted) return null
    const tracks = deps.subtitles(fileId).filter((t) => t.language === wanted && !t.forced)
    return (tracks.find((t) => !t.hi) ?? tracks[0])?.id ?? null
  }

  /** What a run burns in (4.3): the film's picture track, or ASS from the film or a sidecar. */
  function burnInOf(
    file: { path: string },
    info: MediaInfo,
    d: PlaybackDecision,
  ): HlsSource['burnIn'] {
    const pick = d.subtitle?.delivery === 'burn-in' ? d.subtitle.pick : null
    if (!pick) return null
    if (pick.kind === 'sidecar') {
      const row = db
        .select({ path: subtitleFiles.path })
        .from(subtitleFiles)
        .where(eq(subtitleFiles.id, pick.id))
        .get()
      return row ? { kind: 'text', input: row.path, index: null } : null
    }
    const codec = info.subtitles.find((s) => s.index === pick.index)?.codec
    return isTextSubtitle(codec ?? '')
      ? { kind: 'text', input: file.path, index: pick.index }
      : { kind: 'picture', index: pick.index }
  }

  type SubtitleDelivery = SubtitlePlan['delivery']

  /** The decision in the API's shape: tracks by their ids rather than stream indexes. */
  function toApi(d: PlaybackDecision, fileId: string, subtitleId: string | null): ApiDecision {
    return {
      method: d.method,
      container: d.container,
      video: d.video,
      audio: d.audio
        ? {
            id: `${fileId}:${d.audio.index}`,
            action: d.audio.action,
            codec: d.audio.action === 'transcode' ? d.audio.codec : null,
            channels: d.audio.action === 'transcode' ? d.audio.channels : null,
          }
        : null,
      subtitle: d.subtitle && subtitleId ? { id: subtitleId, delivery: d.subtitle.delivery } : null,
      bitrate: d.bitrate,
      reasons: d.reasons,
    }
  }

  const isHls = (d: PlaybackDecision) => d.method === 'direct-stream' || d.method === 'transcode'

  /** What the player loads: the file, or the multivariant playlist; the token is the session's. */
  function urlOf(s: PlaySession): string | null {
    if (s.decision.method === 'direct-play') return `/stream/files/${sessions.token(s)}`
    return isHls(s.decision) ? `/stream/hls/${sessions.token(s)}/main.m3u8` : null
  }

  const toApiSession = (
    s: PlaySession,
    decision: ApiDecision,
    quality: PlayQuality,
    start: number,
    delivery: (trackId: string) => SubtitleDelivery,
  ): ApiSession => ({
    id: s.id,
    versionId: s.versionId,
    decision,
    quality,
    url: urlOf(s),
    subtitles: deps.subtitles(s.file.id).map((t) => ({
      id: t.id,
      // a stream's text tracks come in segments, in step with the picture (HT-49); a file played
      // as it is has its tracks whole
      url: !isTextSubtitle(t.format)
        ? null
        : isHls(s.decision)
          ? `/stream/hls/${sessions.token(s)}/subs/${encodeURIComponent(t.id)}.m3u8`
          : `/stream/subtitles/${sessions.token(s)}/${encodeURIComponent(t.id)}.vtt`,
      delivery: delivery(t.id),
    })),
    start,
    duration: s.duration,
    expiresAt: new Date(s.expiresAt).toISOString(),
  })

  /** Starts a title on a device: the version, the picks, the decision and the session. */
  function play(
    viewer: Viewer,
    tmdbId: number,
    request: PlayRequest,
    { address, locale, type = 'movie' }: { address: string; locale?: string; type?: TitleType },
  ): ApiSession {
    if (!sees(viewer.libraries, type)) throw notHere(type)
    const asked = clock.now()
    const side = sideOf(type)
    const mine = deps.preferences?.(viewer.userId, viewer.deviceId) ?? null
    const prefs = side.prefs(viewer, tmdbId)
    // the person's languages stand back once they've picked anything for the title
    const own = side.hasPrefs(viewer, tmdbId)
    const profile = profileFor(viewer.deviceId, request.profile)
    const away = !home.has(address)
    const network = request.network ?? null
    const choice = request.quality ?? 'auto'
    const remote = deps.ceiling()
    // the kind of device playing and its cap for Automatic (HT-162); unknown or unnamed, none
    const device = request.device ?? null
    const deviceLimit = choice === 'auto' ? deviceCap(device) : null
    const limits = {
      away,
      remote,
      mobile: away && network === 'cellular' ? (deps.mobileCeiling?.() ?? null) : null,
      person: mine && capOf(mine[away ? 'playback.qualityAway' : 'playback.qualityHome']),
      choice,
      device: deviceLimit,
    }
    let limit = ceilingFor({
      ...limits,
      // asked only for Play original quality, which goes past the ceiling when no slot is free;
      // the slots this account holds itself don't count, so it can't fill them to get it
      full:
        choice === 'original' &&
        away &&
        transcodes.full((id) =>
          sessions.list().some((s) => s.id === id && s.userId === viewer.userId),
        ),
    })

    /**
     * The decision's input for the version that plays: the tracks asked for, which must be its
     * own, else the person's picks for the title, else their languages. Another version the server
     * weighs away (below) is judged with the same tracks, found in its file by what they are.
     */
    const inputFor = (src: PlaySource) => {
      const info = src.file.info as MediaInfo
      const askedAudio = request.audioId
      const audioId = askedAudio !== undefined ? askedAudio : prefs.audioId
      let audio = audioId ? trackIndex(src.file.id, audioId) : null
      if (askedAudio && audio === null)
        throw new AppError('invalid', 'That sound track isn’t this version’s.', {
          field: 'audioId',
        })
      if (audio === null && askedAudio === undefined && mine) {
        const language = mine['playback.audio']
        if (language !== 'original') audio = audioIn(info, language)
      }
      const askedSubtitle = request.subtitleId
      const wanted =
        askedSubtitle !== undefined
          ? askedSubtitle
          : mine && !own
            ? subtitleFor(src.file.id, info, audio, mine)
            : prefs.subtitleId
      let subtitleId = wanted
      let subtitle: SubtitlePick | null
      try {
        subtitle = subtitlePick(src.file.id, wanted)
      } catch (e) {
        // a remembered pick from another version is dropped; one asked for now is an error
        if (askedSubtitle !== undefined) throw e
        subtitle = null
        subtitleId = null
      }
      const input: DecisionInput = {
        file: { path: src.file.path, size: src.file.size, info },
        profile,
        audio,
        subtitle,
        ceiling: limit.ceiling,
        ceilingFrom: limit.from,
        // tone mapped when it's on and something here can: the path in use, or the processor (4.3b)
        server: { burnIn: true, toneMapping: toneMaps(info.video?.hdr ?? 'none') },
        locale,
      }
      return { input, subtitleId }
    }

    /** A subtitle as matching sees it: the file's track, and whether its title says commentary. */
    const subtitleFacts = (o: PlaySource): SubtitleFacts[] => {
      const info = o.file.info as MediaInfo
      return deps.subtitles(o.file.id).map((t) => {
        const index = trackIndex(o.file.id, t.id)
        const title = index === null ? null : info.subtitles.find((x) => x.index === index)?.title
        return {
          id: t.id,
          language: t.language,
          forced: t.forced,
          hi: t.hi,
          format: t.format,
          commentary: isCommentary(title),
        }
      })
    }

    /** The first version's input for another of its versions, its tracks matched; null when not. */
    const carried = (
      o: PlaySource,
      from: PlaySource,
      made: { input: DecisionInput; subtitleId: string | null | undefined },
    ): { input: DecisionInput; subtitleId: string | null } | null => {
      const info = o.file.info as MediaInfo
      const heard =
        made.input.audio === null
          ? null
          : ((from.file.info as MediaInfo).audio.find((a) => a.index === made.input.audio) ?? null)
      const audio = heard ? matchAudio(heard, info.audio) : null
      if (heard && audio === null) return null
      const wanted = made.subtitleId
        ? (subtitleFacts(from).find((t) => t.id === made.subtitleId) ?? null)
        : null
      if (made.subtitleId && !wanted) return null
      const subtitleId = wanted ? matchSubtitle(wanted, subtitleFacts(o)) : null
      if (wanted && subtitleId === null) return null
      return {
        input: {
          ...made.input,
          file: { path: o.file.path, size: o.file.size, info },
          audio,
          subtitle: subtitlePick(o.file.id, subtitleId),
          server: { burnIn: true, toneMapping: toneMaps(info.video?.hdr ?? 'none') },
        },
        subtitleId,
      }
    }

    // At home on a device with a cap (HT-162), a version the server sent and the player names
    // back (not the person's pick) is chosen again: Automatic's fits the device, and a choice in
    // the player, which the device's cap doesn't hold, plays the person's own version
    const ownId = side.sources(tmdbId).find((o) => o.versionId === prefs.versionId)?.versionId
    const resend =
      !away &&
      !!deviceCap(device) &&
      request.versionId !== undefined &&
      !request.versionPicked &&
      request.versionId !== ownId
    let src = side.source(tmdbId, viewer, request.versionId)
    if (!src.file.info)
      throw new AppError('conflict', 'That file hasn’t been read yet. Try again in a minute.', {
        reason: 'no-probe',
      })
    let { input, subtitleId } = inputFor(src)
    let chosen: PlaybackDecision | null = null
    // a pick that waits for its file is no pick for this play: away, the lightest version plays
    const instead = src.instead
    /**
     * The versions to weigh against the first: each other with a file that's been read, judged
     * with the first's sound and subtitle, matched in its own file by what they are; one without
     * a match for a chosen track isn't weighed. Null when there's no other.
     */
    const versionOptions = () => {
      const others = side
        .sources(tmdbId)
        .filter((o) => o.file.info && o.versionId !== src.versionId)
      if (!others.length) return null
      const first = { input, subtitleId }
      return [
        { id: src.versionId, label: src.label, input, src, made: first },
        ...others.flatMap((o) => {
          const made = carried(o, src, first)
          return made ? [{ id: o.versionId, label: o.label, input: made.input, src: o, made }] : []
        }),
      ]
    }
    // away, a play that names no version and has no pick for the title goes to the version that
    // needs the least work (streaming-quality.md, answer 5), and its reasons say so
    if (away && request.versionId === undefined && (!prefs.versionId || instead)) {
      const options = versionOptions()
      if (options) {
        const best = chooseVersion(options)
        const option = options.find((o) => o.id === best?.option.id)
        if (best && option) {
          src = option.src
          input = option.made.input
          subtitleId = option.made.subtitleId
          chosen = best.decision
        }
      }
    }
    // at home, Automatic on a device with a cap plays a version that fits it where the film has
    // one, never a transcode for it (HT-162): weighed as `fittingVersion` says; with none, as before
    // and a version sent before and named back is weighed from the person's own, as a first play
    // is. The fitting version, else the person's own, with the tracks carried to it
    let fits = false
    const theirs = resend ? side.source(tmdbId, viewer, undefined) : src
    if (resend || (!away && deviceLimit && request.versionId === undefined)) {
      const options = versionOptions()
      const at = options?.findIndex((o) => o.id === theirs.versionId) ?? -1
      if (options && at >= 0) {
        const ordered = [options[at], ...options.filter((_, i) => i !== at)].filter((o) => !!o)
        // the person's pick for the title plays as it is, unless it waits for its file
        const free = !prefs.versionId || !!theirs.instead
        const fitId = deviceLimit && free ? fittingVersion(ordered, deviceLimit)?.id : undefined
        const fit = ordered.find((o) => o.id === fitId)
        const option = fit ?? (resend ? ordered[0] : null)
        if (option) {
          src = option.src
          input = option.made.input
          subtitleId = option.made.subtitleId
          fits = !!fit
        }
      }
    }
    const info = src.file.info as MediaInfo
    let decision = chosen ?? decide(input)
    if (fits)
      decision.reasons.unshift({
        kind: 'warning',
        code: 'version.device',
        message: streamT(locale)('version.device', { version: src.label }),
      })
    // the original past the ceiling is the file as it is, never a transcode: one this device
    // needs (a codec it lacks, a subtitle drawn in) is laid under the remote ceiling as any is
    if (limit.from === 'original' && decision.method === 'transcode') {
      limit = ceilingFor({ ...limits, full: false })
      ;({ input, subtitleId } = inputFor(src))
      decision = decide(input)
    }
    // each later session of a play the server sent a lighter version names that version, so it
    // says so again: the player's Quality menu reads it from every session, not only the first
    // (streaming-quality.md, part 1b). The person's own is their pick, else the first with a file
    if (away && !chosen && request.versionId !== undefined && !request.versionPicked) {
      const files = side.sources(tmdbId)
      const own = files.find((o) => o.versionId === prefs.versionId) ?? files[0]
      if (own && own.versionId !== src.versionId) {
        const code = decision.video?.action === 'transcode' ? 'version.lighter' : 'version.asIs'
        decision.reasons.unshift({
          kind: 'warning',
          code,
          message: streamT(locale)(code, { version: src.label }),
        })
      }
    }
    if (instead)
      decision.reasons.unshift({
        kind: 'warning',
        code: 'version.noFile',
        message: streamT(locale)('version.noFile', { wanted: instead, version: src.label }),
      })
    const decisionMs = clock.now() - asked
    if (isHls(decision) && !src.duration)
      throw new AppError('conflict', 'That file’s length isn’t known, so it can’t be streamed.', {
        reason: 'no-duration',
      })
    const { resume, title } = titleOf(type, tmdbId, viewer.profileId, src.item.title)
    const start = request.start ?? resume
    const session = sessions.start({
      userId: viewer.userId,
      profileId: viewer.profileId,
      deviceId: viewer.deviceId,
      itemId: src.item.id,
      type,
      tmdbId,
      title,
      versionId: src.versionId,
      file: { id: src.file.id, path: src.file.path, size: src.file.size },
      decision,
      position: start,
      duration: src.duration,
      address,
      away,
    })
    deps.hooks?.started(session, { info, year: src.item.year })
    // the session's folder; a stream's first run starts now, where the player will
    const video = info.video
    const sound = info.audio.find((a) => a.index === decision.audio?.index)
    const source: HlsSource = {
      input: src.file.path,
      duration: src.duration ?? 0,
      decision,
      video: video
        ? {
            index: video.index,
            codec: video.codec,
            width: video.width,
            height: video.height,
            hdr: video.hdr,
            bitDepth: video.bitDepth,
          }
        : null,
      start,
      keyframes: async () => {
        if (!video) return []
        const from = clock.now()
        const { times, read } = await deps.ahead.keyframes(src.file, video.index)
        // kept from the read after the import, this takes no time and says nothing
        if (read)
          log.info('keyframes read', {
            session: session.id,
            keyframes: times.length,
            ms: clock.now() - from,
          })
        return times
      },
      audio: sound ? { channels: sound.channels, layout: sound.layout } : null,
      burnIn: burnInOf(src.file, info, decision),
      // the film's own text subtitles, written by every run from the read it makes (HT-49)
      subtitles: info.subtitles.filter((t) => isTextSubtitle(t.codec)).map((t) => t.index),
    }
    const transcode = transcodes.open(session.id, source)
    if (isHls(decision)) {
      transcode.prepare()
      segmentsSent.set(session.id, 0)
    }
    served.set(session.id, { startedAt: asked, playlistAt: null })
    log.info('play session started', {
      session: session.id,
      type,
      tmdbId,
      method: decision.method,
      profile: profile.id,
      // where the player starts, in seconds: past 0 is a resume
      start,
      decisionMs,
      // how the route was decided (streaming-quality.md, part 1a): the address it was decided
      // from, through the trusted proxies, what the device said its connection is, and the
      // ceiling that applied and which limit it was
      away,
      address,
      network,
      ceilingMbps: limit.ceiling?.bitrate ? limit.ceiling.bitrate / 1_000_000 : null,
      ceilingHeight: limit.ceiling?.height ?? null,
      // `device` when the cap for the kind of device held it (HT-162); at home, where that cap
      // only chooses a version, `version.device` among the reasons says so instead
      limitedBy: limit.from,
      // the kind of device the request named (HT-162), null when it named none
      device,
      // the player's Quality menu's choice (part 1b): auto unless the person chose
      quality: choice,
      version: src.versionId,
      sentAs:
        decision.video?.action === 'transcode'
          ? `${decision.video.height}p at ${decision.video.bitrate / 1_000_000} Mbps`
          : null,
    })
    // how each track would be sent on this device, so the player knows which start a new stream:
    // the decision's own, made with that track picked
    const delivery = (trackId: string): SubtitleDelivery => {
      if (trackId === subtitleId && decision.subtitle) return decision.subtitle.delivery
      const pick = subtitlePick(src.file.id, trackId)
      return decide({ ...input, subtitle: pick }).subtitle?.delivery ?? 'unavailable'
    }
    // the player's Quality menu for this play (part 1b): the remote ceiling counts away only
    const awayCeiling = away ? remote : null
    const asIs = decide({ ...input, ceiling: null, ceilingFrom: null }).method
    // Original that went as a transcode is what Automatic sends: the menu marks what plays
    const sentAs: QualityChoice =
      choice === 'original' && decision.method === 'transcode' ? 'auto' : choice
    const quality: PlayQuality = {
      choice: sentAs,
      offered: qualityOffered({
        remote: awayCeiling,
        file: { bitrate: decision.bitrate, height: video ? tierHeight(video) : null },
        current: sentAs,
      }),
      ceilingMbps: awayCeiling?.bitrate ? awayCeiling.bitrate / 1_000_000 : null,
      original: asIs === 'direct-play' || asIs === 'direct-stream',
    }
    return toApiSession(session, toApi(decision, src.file.id, subtitleId), quality, start, delivery)
  }

  /** A report from the player: saves the place every few seconds, and renews the URL. */
  function progress(userId: string, id: string, report: { position: number; paused: boolean }) {
    const s = sessions.get(id, userId)
    if (!s) throw ended(userId, id)
    const was = s.paused
    const { save: saveNow } = sessions.heard(s, report)
    const watched = saveNow ? save(s, report.position).watched : false
    if (watched) s.finished = true
    deps.hooks?.heard(s.paused, was)
    return { watched, expiresAt: new Date(s.expiresAt).toISOString() }
  }

  /** Leaving the player: saves the place last reported, then ends the session and its URL. */
  function stop(userId: string, id: string) {
    const s = sessions.get(id, userId)
    if (!s) throw ended(userId, id)
    if (s.heardAt > s.startedAt && s.savedAt < s.heardAt) save(s, s.position)
    sessions.end(id)
  }

  /** A session that's gone: a 404 that says who stopped it, when someone did (`StoppedDetails`). */
  function ended(userId: string, id: string): AppError {
    const n = notices.get(id)
    if (!n || n.userId !== userId) return noSession()
    return new AppError('not-found', `${n.by} stopped this stream.`, {
      reason: 'stopped',
      by: n.by,
      message: n.message,
    })
  }

  /**
   * Now playing's Stop: ends someone's session and its URL at once, keeps who stopped it and why
   * for their player, and tells them over the event stream.
   */
  function stopFor(id: string, by: { name: string }, message: string) {
    const s = sessions.list().find((x) => x.id === id)
    if (!s) throw new AppError('not-found', 'That stream has already ended.')
    notices.set(id, { userId: s.userId, by: by.name, message: message || null, at: clock.now() })
    if (s.heardAt > s.startedAt && s.savedAt < s.heardAt) save(s, s.position)
    sessions.end(id, 'staff')
    events.emit({ topic: SESSIONS_TOPICS.stopped, ids: [id], to: [s.userId] })
    log.info('play session stopped from Now playing', { session: id })
  }

  /**
   * The session a `/stream` request's token names, or null. The token must be this server's, its
   * session live, and the person still able to see the library from a signed-in device.
   */
  function live(token: string): PlaySession | null {
    const s = sessions.verify(token)
    if (!s) return null
    const libraries = deps.librariesOf(s.userId)
    if (!libraries || !sees(libraries, s.type) || (s.deviceId && !deps.deviceExists(s.deviceId))) {
      sessions.end(s.id, 'revoked')
      return null
    }
    return s
  }

  /** The file a `/stream/files/{token}` request may read, or null. */
  function open(token: string): { path: string; size: number; type: string } | null {
    const s = live(token)
    if (!s) return null
    return {
      path: s.file.path,
      size: s.file.size,
      type: TYPES[s.decision.container ?? ''] ?? 'application/octet-stream',
    }
  }

  /** A stream's session and its transcode, for `/stream/hls/{token}/…`; null when it's gone. */
  function streamOf(token: string): { s: PlaySession; t: Transcode } | null {
    const s = live(token)
    const t = s && isHls(s.decision) ? transcodes.get(s.id) : null
    return s && t ? { s, t } : null
  }

  /** The text tracks as HLS renditions, each with a name of its own (RFC 8216 § 4.3.4.1.1). */
  function renditions(s: PlaySession): SubtitleRendition[] {
    const seen = new Map<string, number>()
    return deps
      .subtitles(s.file.id)
      .filter((t) => isTextSubtitle(t.format))
      .map((t) => {
        const n = (seen.get(t.label) ?? 0) + 1
        seen.set(t.label, n)
        return {
          name: n > 1 ? `${t.label} (${n})` : t.label,
          language: t.language || null,
          forced: t.forced,
          uri: `subs/${encodeURIComponent(t.id)}.m3u8`,
        }
      })
  }

  /** `main.m3u8`, the one variant and its subtitles, or `video.m3u8`, its segments. */
  async function playlist(token: string, name: 'main' | 'video'): Promise<string | null> {
    const stream = streamOf(token)
    if (!stream) return null
    const { s, t } = stream
    if (name === 'video') {
      const segments = await t.segments()
      const timing = served.get(s.id)
      if (timing && timing.playlistAt === null) timing.playlistAt = clock.now()
      return mediaPlaylist(segments, { start: t.source.start })
    }
    const d = s.decision
    const plan = d.video
    const source = t.source.video
    const size =
      plan?.action === 'transcode' && source ? scaledSize(source, plan.height) : (source ?? null)
    const audioBits = d.audio?.action === 'transcode' ? d.audio.bitrate : 0
    // a copy's codecs are the file's, which the player reads from the init; RFC 8216 says SHOULD
    const transcoded = plan?.action === 'transcode' && d.audio?.action !== 'copy'
    return multivariantPlaylist(
      {
        bandwidth: plan?.action === 'transcode' ? plan.bitrate + audioBits : (d.bitrate ?? 0),
        codecs: transcoded && size ? transcodeCodecs(size.height, !!d.audio) : null,
        width: size?.width ?? null,
        height: size?.height ?? null,
        uri: 'video.m3u8',
      },
      renditions(s),
    )
  }

  /** A segment's pieces in order, made if they aren't yet; null when the session's gone. */
  async function segment(token: string, index: number): Promise<string[] | null> {
    const stream = streamOf(token)
    return stream ? stream.t.segment(index) : null
  }

  /**
   * A segment was sent whole: the session's first is logged, with how long the player waited for
   * it to be made, how long it took to send (the network's part) and when the playlist was ready.
   */
  function sent(
    token: string,
    index: number,
    took: { waitMs: number; sendMs: number; bytes: number },
  ) {
    const s = sessions.verify(token)
    const count = s && segmentsSent.get(s.id)
    if (s && count !== undefined && count !== null) segmentsSent.set(s.id, count + 1)
    const timing = s && served.get(s.id)
    if (!s || !timing) return
    served.delete(s.id)
    const now = clock.now()
    log.info('first segment served', {
      session: s.id,
      segment: index,
      ...took,
      playlistMs: timing.playlistAt === null ? null : timing.playlistAt - timing.startedAt,
      sincePlayMs: now - timing.startedAt,
    })
  }

  /** The stream's initialization section. */
  async function init(token: string): Promise<string | null> {
    const stream = streamOf(token)
    return stream ? stream.t.init() : null
  }

  /** Where a session's text track is read from: the film's own stream, or a sidecar. */
  function subtitleInput(s: PlaySession, trackId: string) {
    const track = deps.subtitles(s.file.id).find((t) => t.id === trackId)
    if (!track || !isTextSubtitle(track.format)) return null
    const index = trackIndex(s.file.id, trackId)
    if (index !== null) return { input: s.file.path, index }
    const row = db
      .select({ path: subtitleFiles.path })
      .from(subtitleFiles)
      .where(and(eq(subtitleFiles.id, trackId), eq(subtitleFiles.mediaFileId, s.file.id)))
      .get()
    return row ? { input: row.path, index: null } : null
  }

  /**
   * A text track's rendition playlist (HT-49): a WebVTT segment for each of the picture's, at
   * `subs/{track}/{i}.vtt`, beside the playlist.
   */
  async function subtitleList(token: string, trackId: string): Promise<string | null> {
    const stream = streamOf(token)
    if (!stream || !subtitleInput(stream.s, trackId)) return null
    const segments = await stream.t.segments()
    return subtitlePlaylist(segments, (i) => `${encodeURIComponent(trackId)}/${i}.vtt`)
  }

  /**
   * Segment `i` of a text track, as WebVTT, or null. The film's own track is cut from what the
   * session's runs have read (`subtitleSegment`), so nothing reads the film for it; a sidecar, a
   * small file of its own, is converted once a session and cut from that.
   */
  async function subtitleSegment(token: string, trackId: string, i: number) {
    const stream = streamOf(token)
    const from = stream && subtitleInput(stream.s, trackId)
    if (!stream || !from) return null
    const { t } = stream
    const segment = (await t.segments())[i]
    if (!segment) return null
    if (from.index !== null) return t.subtitleSegment(from.index, i)
    const path = await t.subtitle(trackId, from.input, null)
    const cues = cueBlocks(await readFile(path, 'utf8'))
    return webvttSegment(cues, segment.start, segment.start + segment.duration)
  }

  /**
   * A text track as WebVTT, whole: the file's path, or null. A file played as it is (only MP4,
   * MOV and WebM are, `profiles`) has no runs to read its subtitles, so the film's own track is
   * taken out once and kept (`ahead.ts`); a sidecar, a small file of its own, is converted once
   * a session.
   */
  async function subtitle(token: string, trackId: string): Promise<string | null> {
    const s = live(token)
    const from = s && subtitleInput(s, trackId)
    if (!s || !from) return null
    if (from.index !== null) {
      const asked = clock.now()
      const { path, made } = await deps.ahead.subtitle(s.file, from.index)
      if (made)
        log.info('subtitle converted', { session: s.id, track: trackId, ms: clock.now() - asked })
      return path
    }
    const t = transcodes.get(s.id)
    return t ? t.subtitle(trackId, from.input, from.index) : null
  }

  /** A version's previews for the scrubber; the manifest is null until they're made. */
  function trickplay(
    viewer: Viewer,
    tmdbId: number,
    versionId?: string,
    type: TitleType = 'movie',
  ): { versionId: string; manifest: TrickplayManifest | null; fileId: string } {
    if (!sees(viewer.libraries, type)) throw notHere(type)
    const src = sideOf(type).source(tmdbId, viewer, versionId)
    return {
      versionId: src.versionId,
      fileId: src.file.id,
      manifest: deps.trickplay.manifest(src.file.id, src.file.size),
    }
  }

  /** A sheet of a version's previews: its path, or a 404 when there's no such sheet. */
  function trickplaySheet(
    viewer: Viewer,
    tmdbId: number,
    n: number,
    versionId?: string,
    type: TitleType = 'movie',
  ): string {
    const { fileId, manifest } = trickplay(viewer, tmdbId, versionId, type)
    if (!manifest || n >= manifest.sheets)
      throw new AppError('not-found', 'Those previews aren’t made yet.')
    return deps.trickplay.sheet(fileId, n)
  }

  return {
    play,
    trickplay,
    trickplaySheet,
    progress,
    stop,
    stopFor,
    report,
    profileFor,
    open,
    /** Whether an address is away from home: the test that applies the remote ceiling. */
    away: (address: string) => !home.has(address),
    hls: { playlist, segment, init, subtitleList, subtitleSegment, sent },
    subtitle,
    /** The live sessions, for Now playing (4.3) and the test page. */
    sessions: () => sessions.list(),
    close() {
      clearInterval(timer)
      unsubscribe()
    },
  }
}

export type Playback = ReturnType<typeof createPlayback>
