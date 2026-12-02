// SPDX-License-Identifier: AGPL-3.0-only
// The player's routes in the mock (one-client-platform-b.md › B2, the player): play sessions,
// their reports and their end, the device's report, what plays next and the trickplay manifest,
// in the contract's shapes (@highsea-tv/api-contract's playback), as packages/runtime's
// playback.ts answers them. There's no ffmpeg here: every session plays one clip the caller
// serves beside the client, Sintel's 52 s from the subtitle sync's fixtures with its English cues
// as WebVTT (design/prototypes/mock-media.ts makes both), whichever film and version is asked
// for. Without one (the phone and the TV in mock mode, and tests), a session has no URL, and the
// player waits on it as on a first transcode.
//
// The toolbar's stream state (player.md#states) picks what the session is:
// - normal: direct play of the clip, from where the person left off;
// - preparing: a transcode whose first segments never come;
// - buffering: direct play of a file that never answers, so the player waits;
// - failed: nothing this device can play (`unplayable`);
// - stopped: the clip, stopped from Now playing as it starts, by Ines with her message, so the
//   player hears `playback.stopped` and its report is the 404 that says who and why;
// - next-up: the clip from its last seconds, where Next up shows.
//
// The toolbar's Quality (the Quality menu, streaming-quality.md › Part 1b) picks where the stream
// goes, and the play request's `quality` what it's sent as, as the runtime's play lays it: at home
// the original, away from home under an 8 Mbit/s ceiling at 1080p, on mobile data 4 Mbit/s at
// 720p for Automatic, and busy, away with every transcode in use, where a play that needs one
// fails as the runtime's does after its wait (`limit`, which the player shows as TRANSCODE_LIMIT)
// and the original plays past the ceiling. A transcode still plays the clip, so the prototype has
// a picture; its decision says what the server would send, with the server's reasons
// (@highsea-tv/client/quality's QUALITY_REASONS), and the session says what the menu offers. A
// change of quality is a new session at the same place, answered after SWITCH_MS, about a
// transcode's first piece after a seek on the owner's NAS (1.4 to 2.6 s, streaming-quality.md ›
// What transcoding costs), so its loading state shows.
import type {
  ClientItem,
  ClientVersion,
  PlaybackDecision,
  PlaySession,
  ProgressResult,
  QualityChoice,
  Trickplay,
} from '@highsea-tv/api-contract'
import { NEXT_UP_S, type StreamState } from '@highsea-tv/client/player'
import {
  type Ceiling,
  capCeiling,
  QUALITY_REASONS,
  qualityChoices,
} from '@highsea-tv/client/quality'
import type { QualityPlace } from './state.ts'

/** The clip the caller serves, as the page loads it: full addresses, or paths on the page's host. */
export type MockMedia = {
  /** An MP4 (H.264 and AAC) every browser and AVPlayer plays directly. */
  clip: string
  /** The clip's cues as WebVTT. */
  subtitles: string
  /** The clip in HLS segments, which a transcode plays as the server's would (HT-155). */
  hls?: string
  /** Its length in seconds. */
  duration: number
}

/**
 * The clip's files, as design/prototypes/mock-media.ts makes them beside the client's mock export
 * (`/web/mock-media/`), and its length: the caller puts them under its own base.
 */
export const MOCK_CLIP = {
  clip: 'mock-media/sintel.mp4',
  subtitles: 'mock-media/sintel.en.vtt',
  hls: 'mock-media/sintel.m3u8',
  duration: 52,
} as const

/** Who stops a stream in the stopped state, and why: the prototype's Ines (stream-states.tsx). */
export const STOPPED_BY = { by: 'Ines', message: 'The server is restarting in five minutes.' }

/** How long after a session starts the stopped state's stop comes, in real ms. */
export const STOP_AFTER_MS = 800

/** The server's ceiling away from home, its default (playback-settings.md): 8 Mbit/s at 1080p. */
export const AWAY_CEILING: Ceiling = { mbps: 8, height: 1080 }
/** Automatic on mobile data (the plan's answer 4): 4 Mbit/s at 720p. */
export const MOBILE_CEILING: Ceiling = { mbps: 4, height: 720 }
/**
 * Automatic's cap on each kind of device, as the runtime's `DEVICE_CAPS` holds it (HT-162): a
 * phone, the app's or the web's on a phone-sized screen, 1080p at 8 Mbit/s; a tablet 1080p at 20.
 */
export const MOCK_DEVICE_CAPS: Readonly<Record<string, Ceiling>> = {
  phone: { mbps: 8, height: 1080 },
  'web-small': { mbps: 8, height: 1080 },
  tablet: { mbps: 20, height: 1080 },
}
/** The cap for a kind of device, none for one without, unknown or unnamed. */
export const mockDeviceCap = (device: string | undefined): Ceiling | null =>
  device && Object.hasOwn(MOCK_DEVICE_CAPS, device) ? (MOCK_DEVICE_CAPS[device] ?? null) : null
/** How long a new session for another quality takes to answer, in real ms. */
export const SWITCH_MS = 1800
/** The player's error when every transcode is in use (@highsea-tv/native/playback's TRANSCODE_LIMIT). */
export const TRANSCODE_LIMIT = 'transcode-limit'

/** The most a play is sent where it is: none at home. */
export const ceilingOf = (place: QualityPlace): Ceiling | null =>
  place === 'home' ? null : AWAY_CEILING

/**
 * What a version's file is, as the seed makes it (seed.ts's streams): 4K at 28 Mbit/s, or 1080p at
 * 9 Mbit/s.
 */
export const fileOf = (v: Pick<ClientVersion, 'quality' | 'label'>): Ceiling =>
  (v.quality ?? v.label).startsWith('4K') ? { mbps: 28, height: 2160 } : { mbps: 9, height: 1080 }

/** The lower of two ceilings, part by part, as the runtime's `under` lays them. */
const under = (a: Ceiling | null, b: Ceiling | null): Ceiling | null =>
  !a ? b : !b ? a : { mbps: Math.min(a.mbps, b.mbps), height: Math.min(a.height, b.height) }

/**
 * What a play is sent as, where it is and with the person's choice, as the runtime's `ceilingFor`
 * lays it: the ceiling it's laid under (null for the original as it is), and why. A choice stands
 * in for Automatic's ceiling on mobile data and lowers what's sent, never raising it past the
 * server's ceiling; Original is the file as it is at home, and away only with every transcode in
 * use (busy).
 */
export function sentAs(
  place: QualityPlace,
  choice: QualityChoice,
  file: Ceiling,
  /** The cap for the kind of device (`mockDeviceCap`): Automatic's, away only (HT-162). */
  device: Ceiling | null = null,
): { target: Ceiling | null; why: 'away' | 'mobile' | 'chosen' | 'original' | 'device' | null } {
  const ceiling = ceilingOf(place)
  if (choice === 'original' && (place === 'busy' || !ceiling))
    return { target: null, why: ceiling ? 'original' : null }
  const cap = choice === 'auto' || choice === 'original' ? null : capCeiling(choice)
  const automatic = under(ceiling, place === 'mobile' ? MOBILE_CEILING : null)
  // the device's cap holds Automatic away only, named only when it's the lower (HT-162)
  const held = ceiling && device && (!automatic || device.mbps < automatic.mbps)
  const target =
    choice === 'auto' ? (ceiling ? under(automatic, device) : automatic) : under(ceiling, cap)
  // under the target already: it plays as it is
  if (!target || (file.mbps <= target.mbps && file.height <= target.height))
    return { target: null, why: null }
  return {
    target,
    why:
      cap && target.mbps === cap.mbps
        ? 'chosen'
        : choice === 'auto' && held
          ? 'device'
          : choice === 'auto' && place === 'mobile'
            ? 'mobile'
            : 'away',
  }
}

/** A session's life: the URL works this long after the last report (the server's TTL). */
const TTL_MS = 5 * 60_000

/** A live session; every report saves its place at once, so leaving has nothing left to save. */
type Session = {
  id: string
  userId: string
  tmdbId: number
  /** A film, or an episode (B3), whose watch state the reports keep. */
  type: ClientItem['type']
  duration: number
}

/** What a session needs of the film: its place and the version's tracks, from films.ts's detail. */
export type PlayFilm = { item: ClientItem; version: ClientVersion }

const PICTURE_FORMATS = new Set(['pgs', 'hdmv_pgs_subtitle', 'vobsub', 'dvd_subtitle', 'sup'])

export type PlayRequest = {
  versionId?: string
  audioId?: string | null
  subtitleId?: string | null
  start?: number
  quality?: QualityChoice
  /** The kind of device playing (HT-162). */
  device?: string
}

/**
 * The film's other version the play used instead, lighter for away from home (HT-155), or at
 * home one that fits the device (`fits`, HT-162).
 */
export type Lighter = { lighter: boolean; fits?: boolean }

export function createPlays(o: {
  media: MockMedia | undefined
  stream: () => StreamState
  /** The toolbar's Quality: where the stream goes (HT-155). */
  quality?: () => QualityPlace
  now: () => number
  /** `playback.stopped`, to the person whose stream it was. */
  stopped: (id: string, userId: string) => void
}) {
  const sessions = new Map<string, Session>()
  const stopped = new Map<string, { userId: string; by: string; message: string }>()
  let n = 0
  const expires = () => new Date(o.now() + TTL_MS).toISOString()

  /**
   * POST /items/movie/{id}/play. `lighter` says the film's version was swapped for a lighter one
   * away from home (the transport chooses it, from the title's versions).
   */
  function play(
    userId: string,
    film: PlayFilm,
    body: PlayRequest,
    { lighter, fits = false }: Lighter = { lighter: false },
  ): PlaySession {
    const stream = o.stream()
    const place = o.quality?.() ?? 'home'
    const file = fileOf(film.version)
    const choice = body.quality ?? 'auto'
    const sent = sentAs(place, choice, file, mockDeviceCap(body.device))
    // every transcode in use: the runtime's wait ends in `limit`, a 503
    if (place === 'busy' && sent.target && stream === 'normal')
      throw Object.assign(new Error(TRANSCODE_LIMIT), { limit: true })
    const media = o.media
    const duration = media?.duration ?? (film.item.runtimeMinutes ?? 0) * 60
    const v = film.version
    const audio = v.audio.find((a) => a.id === body.audioId) ?? v.audio.find((a) => a.default)
    const subs = v.subtitles
    const subtitle = subs.find((s) => s.id === body.subtitleId) ?? null
    const text = (s: { format: string }) => !PICTURE_FORMATS.has(s.format)
    // where the person left off is the film's fraction of its length, on the clip's
    const length = (film.item.runtimeMinutes ?? 0) * 60
    const resumed = length > 0 ? (film.item.position / length) * duration : 0
    const asked = body.start ?? resumed
    const start =
      stream === 'next-up'
        ? Math.max(0, duration - NEXT_UP_S + 2)
        : asked > 0 && asked < duration - 1
          ? asked
          : 0
    // no clip served: every stream waits, as a first transcode does
    const method: PlaybackDecision['method'] =
      stream === 'failed'
        ? 'unplayable'
        : stream === 'preparing' || !media || sent.target
          ? 'transcode'
          : 'direct-play'
    // what a transcode is sent as: the quality's, or the stream state's first transcode
    const target = sent.target ?? AWAY_CEILING
    const id = `ps-mock-${++n}`
    type Reasons = PlaybackDecision['reasons']
    const decision: PlaybackDecision = {
      method,
      container: 'mp4',
      video:
        method === 'transcode'
          ? {
              action: 'transcode',
              codec: 'h264',
              height: target.height,
              bitrate: target.mbps * 1_000_000,
              toSdr: false,
            }
          : method === 'unplayable'
            ? null
            : { action: 'copy' },
      audio: audio
        ? {
            id: audio.id,
            action: method === 'transcode' ? 'transcode' : 'copy',
            codec: method === 'transcode' ? 'aac' : audio.codec,
            channels: method === 'transcode' ? 2 : audio.channels,
          }
        : null,
      subtitle: subtitle
        ? { id: subtitle.id, delivery: text(subtitle) ? 'external' : 'unavailable' }
        : null,
      bitrate: method === 'unplayable' ? null : file.mbps * 1_000_000,
      reasons: [
        // as the runtime's decision says them (@highsea-tv/stream's messages)
        ...((fits
          ? [
              {
                kind: 'warning' as const,
                code: QUALITY_REASONS.fits,
                message: `The ${film.version.label} version plays: it fits this device`,
              },
            ]
          : []) as Reasons),
        ...((lighter
          ? [
              {
                kind: 'warning' as const,
                code: method === 'transcode' ? QUALITY_REASONS.lighter : QUALITY_REASONS.asIs,
                message:
                  method === 'transcode'
                    ? `Away from home, so the ${film.version.label} version plays: it’s quicker to transcode`
                    : `Away from home, so the ${film.version.label} version plays: it’s sent without a transcode`,
              },
            ]
          : []) as Reasons),
        ...((sent.why === 'away'
          ? [
              {
                kind: 'rejected' as const,
                code: 'bitrate.over',
                message: `${file.mbps} Mbps is over the limit of ${target.mbps} Mbps`,
              },
            ]
          : sent.why === 'mobile'
            ? [
                {
                  kind: 'rejected' as const,
                  code: QUALITY_REASONS.mobile,
                  message: `On mobile data, so it’s sent as ${target.height}p at ${target.mbps} Mbps`,
                },
              ]
            : sent.why === 'chosen'
              ? [
                  {
                    kind: 'warning' as const,
                    code: QUALITY_REASONS.chosen,
                    message: 'Chosen in the player',
                  },
                ]
              : sent.why === 'device'
                ? [
                    {
                      kind: 'warning' as const,
                      code: QUALITY_REASONS.device,
                      message: 'Fits this device',
                    },
                  ]
                : sent.why === 'original'
                  ? [
                      {
                        kind: 'warning' as const,
                        code: QUALITY_REASONS.original,
                        message:
                          'Every transcode is in use, so the original is sent as it is, past the limit away from home',
                      },
                    ]
                  : []) as Reasons),
        ...((method === 'unplayable'
          ? [
              {
                kind: 'rejected',
                code: 'video.codec',
                message: 'This device can’t play the video, and the server can’t transcode it.',
              },
            ]
          : method === 'transcode'
            ? [{ kind: 'warning', code: 'method.transcode', message: 'Transcoding the video.' }]
            : []) as Reasons),
      ],
    }
    sessions.set(id, { id, userId, tmdbId: film.item.id, type: film.item.type, duration })
    if (stream === 'stopped') {
      stopped.set(id, { userId, ...STOPPED_BY })
      setTimeout(() => {
        if (sessions.delete(id)) o.stopped(id, userId)
      }, STOP_AFTER_MS)
    }
    const ceiling = ceilingOf(place)
    // Original that went as a transcode is what Automatic sends, as the runtime says
    const sentChoice = choice === 'original' && sent.target ? 'auto' : choice
    return {
      id,
      versionId: v.id,
      decision,
      quality: {
        choice: sentChoice,
        offered: qualityChoices(ceiling, sentChoice, file),
        ceilingMbps: ceiling?.mbps ?? null,
        // the clip is H.264 and AAC: every device plays the original as it is
        original: true,
      },
      // buffering: a direct play whose file never comes, so the player waits on it
      // a quality's transcode plays the clip's HLS cut, as the server's would, so it has a picture
      url:
        stream === 'buffering' || !media
          ? null
          : method === 'direct-play'
            ? media.clip
            : method === 'transcode' && sent.target
              ? (media.hls ?? null)
              : null,
      subtitles: subs.map((s) => ({
        id: s.id,
        url: text(s) && media && method !== 'unplayable' ? media.subtitles : null,
        delivery: text(s) ? 'external' : 'unavailable',
      })),
      start,
      duration: duration || null,
      expiresAt: expires(),
    }
  }

  /** The session, or the 404's details: who stopped it, when someone did. */
  function find(userId: string, id: string): Session | { stopped: typeof STOPPED_BY } | null {
    const s = sessions.get(id)
    if (s && s.userId === userId) return s
    const n = stopped.get(id)
    if (n && n.userId === userId) return { stopped: { by: n.by, message: n.message } }
    return null
  }

  return {
    play,
    find,
    /** A report renews the URL; the caller saves the place to the film. */
    heard: (): Omit<ProgressResult, 'watched'> => ({ expiresAt: expires() }),
    /** DELETE /playback/sessions/{id}: its URL stops working at once. */
    end: (s: Session) => sessions.delete(s.id),
    trickplay: (versionId: string): Trickplay => ({ versionId, manifest: null }),
    dispose: () => sessions.clear(),
  }
}

export type Plays = ReturnType<typeof createPlays>
