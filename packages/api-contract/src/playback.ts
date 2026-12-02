// SPDX-License-Identifier: AGPL-3.0-only
// Playback (checkpoint 4.1, ADR 0051 and 0052): starting a film on a device, the decision and its
// reasons, the play session the device reports its place to, the device's reported profile, and
// each person's watch state per title (ADR 0054): played, the player's picks (player.md › Data),
// and Next up. Titles are addressed by type and TMDB id, as the library's reads are.
import { createRoute, z } from '@hono/zod-openapi'
import { API_PREFIX, access, body, errors, IdParam, IsoDate, json, noContent } from './common.ts'
import { ClientItem, ITEMS, ItemParams } from './library.ts'

/**
 * Each person's watch state moved: a position, played or unplayed, or the picks. Ids are
 * `movie:{tmdbId}`; only the person it belongs to hears it, on every device they use.
 */
export const PLAYBACK_TOPICS = { watch: 'watch.updated' } as const

/**
 * What a device reports it plays (ADR 0052), found in a browser with
 * `MediaSource.isTypeSupported()` and `MediaCapabilities.decodingInfo()`. Each list it sends
 * replaces the built-in profile's. The server checks it against `@highsea-tv/stream/profiles`.
 */
export const DeviceReport = z
  .object({
    /** The built-in profile it starts from: `web-chromium`, `web-chromium-macos`, `web-firefox`, `web-safari`, the desktop app's `desktop-macos`, `desktop-windows`, `desktop-linux`, or the native apps' `ios` and `tvos`. */
    base: z.string().max(64).openapi({ example: 'web-chromium' }),
    containers: z.array(z.string().max(16)).max(16).optional(),
    video: z
      .array(
        z.object({
          codec: z.string().max(16),
          profiles: z.array(z.string().max(32)).max(16).optional(),
          bitDepths: z.array(z.number().int()).max(4).optional(),
          maxWidth: z.number().int().positive().optional(),
          maxHeight: z.number().int().positive().optional(),
          tag: z.string().max(8).optional(),
        }),
      )
      .max(16)
      .optional(),
    hdr: z
      .object({
        formats: z.array(z.string().max(16)).max(8),
        dolbyVision: z.array(z.number().int()).max(8),
      })
      .optional(),
    audio: z
      .array(z.object({ codec: z.string().max(16), maxChannels: z.number().int().positive() }))
      .max(16)
      .optional(),
    subtitles: z.array(z.string().max(16)).max(8).optional(),
    audioTracks: z.boolean().optional(),
  })
  .openapi('DeviceReport')

export const PlaybackReason = z
  .object({
    kind: z.enum(['accepted', 'rejected', 'warning']),
    /** The message's key in `@highsea-tv/stream`'s catalog: `video.codec`, `method.transcode`. */
    code: z.string(),
    /** The reason in a sentence, in the server's language. */
    message: z.string(),
  })
  .openapi('PlaybackReason')

export const PlaybackDecision = z
  .object({
    method: z.enum(['direct-play', 'direct-stream', 'transcode', 'unplayable']),
    /** The file's container, as highsea names it; null when the probe didn't say. */
    container: z.string().nullable(),
    video: z
      .discriminatedUnion('action', [
        z.object({ action: z.literal('copy') }),
        z.object({
          action: z.literal('transcode'),
          codec: z.literal('h264'),
          height: z.number().int(),
          bitrate: z.number().int(),
          toSdr: z.boolean(),
        }),
      ])
      .nullable(),
    audio: z
      .object({
        /** The track's id, as `ClientAudio` names it. */
        id: z.string(),
        action: z.enum(['copy', 'transcode']),
        codec: z.string().nullable(),
        channels: z.number().int().nullable(),
      })
      .nullable(),
    subtitle: z
      .object({
        id: z.string(),
        /** `external`: sent beside the picture as WebVTT (4.1b); `embedded`: drawn by the device. */
        delivery: z.enum(['external', 'embedded', 'burn-in', 'unavailable']),
      })
      .nullable(),
    /** The file's bits a second; null when its length isn't known. */
    bitrate: z.number().int().nullable(),
    reasons: z.array(PlaybackReason),
  })
  .openapi('PlaybackDecision')

/** The connections a device names in a play request; only `cellular` changes the decision. */
export const NETWORK_KINDS = ['cellular', 'wifi', 'ethernet', 'other'] as const

/**
 * The player's Quality menu (streaming-quality.md, part 1b; player.md › The Quality menu):
 * Automatic, then Settings › Playback's own caps (`QUALITY_CAPS` in
 * `@highsea-tv/personalization/keys`): Original, and 20, 8, 4 and 2 Mbit/s, each with the picture
 * it allows (`capOf`). In the menu's order.
 */
export const QUALITY_CHOICES = ['auto', 'original', '20', '8', '4', '2'] as const

/**
 * The kinds of device a play request names (streaming-quality.md › Caps per device, HT-162): the
 * app on a phone or a tablet, the Apple TV, the desktop app, and the web on a phone-sized screen
 * (`web-small`) or a larger one (`web-large`). The server holds what each is capped at for
 * Automatic; the clients only say which they are.
 */
export const DEVICE_CLASSES = [
  'phone',
  'tablet',
  'tv',
  'desktop',
  'web-small',
  'web-large',
] as const

/**
 * What Automatic is capped at on each kind of device (streaming-quality.md › Caps per device,
 * HT-162; the owner's ask of 2026-12-02, the values the coordinator's): a phone's screen, the
 * app's or the web's on a phone-sized screen, gains nothing past 1080p at 8 Mbit/s, Apple's own
 * top H.264 variant being 1080p at 7.8 (HLS authoring specification, 1.25); a tablet's larger
 * screen shows more of a higher bitrate, up to 20 Mbit/s at 1080p, the highest of Settings ›
 * Playback's caps at that height. A TV, the desktop app and the web on a larger screen have none.
 * The one table: the server applies it (the runtime's play) and the mock answers by it. No setting
 * for now (a later choice).
 */
export const DEVICE_CAPS: Readonly<
  Partial<Record<DeviceClass, { bitrate: number; height: number }>>
> = {
  phone: { bitrate: 8_000_000, height: 1080 },
  'web-small': { bitrate: 8_000_000, height: 1080 },
  tablet: { bitrate: 20_000_000, height: 1080 },
}

/** The cap for a kind of device a play request names; none for one without, unknown or unnamed. */
export const deviceCap = (
  device: string | null | undefined,
): { bitrate: number; height: number } | null =>
  device && Object.hasOwn(DEVICE_CAPS, device) ? (DEVICE_CAPS[device as DeviceClass] ?? null) : null

export const PlayRequest = z
  .object({
    /**
     * The version to play. When absent, the person's pick for the title; with none, the first
     * version, or away from home the one that needs the least work (`PlaySession.versionId`).
     */
    versionId: z.string().max(64).optional(),
    /**
     * The version named is the person's own pick (Version in the player or on the title's page),
     * not one the server sent and the player follows (streaming-quality.md, part 1b). A version
     * the person picked is never said to be a lighter one, whether or not their pick has been
     * saved yet. Left out, a named version away from home that isn't their saved pick is said to
     * be the lighter one the server sent.
     */
    versionPicked: z.boolean().optional(),
    /** A track id from `ClientAudio`; the pick, then the file's default, when absent. */
    audioId: z.string().max(128).nullable().optional(),
    /** A track id from `ClientSubtitle`; null is off; the pick when absent. */
    subtitleId: z.string().max(128).nullable().optional(),
    /** Seconds in to start at; where the person stopped when absent. */
    start: z.number().min(0).optional(),
    /** A built-in profile's id, for a device that hasn't reported one. */
    profile: z.string().max(64).optional(),
    /**
     * The device's connection, as it knows it (streaming-quality.md, part 1a): the iPhone app
     * sends it from expo-network's `NetworkStateType`. Away from home, `cellular` lays Settings ›
     * Playback's ceiling on mobile data under the remote one; at home nothing is limited. A
     * device that can't tell (the web, the Apple TV, the desktop app) sends nothing, and the
     * route alone decides. A fact about this play, not the device (ADR 0052).
     */
    network: z.enum(NETWORK_KINDS).optional(),
    /**
     * The quality chosen in the player for this play (streaming-quality.md, part 1b); Automatic
     * when absent. Automatic is the route, the network kind and the person's own cap for it
     * (Settings › Playback). A cap stands in for the person's own and for the ceiling on mobile
     * data, and is laid under the server's remote ceiling away from home, so it lowers what's sent
     * but never raises it past that. Original is the file as it is at home; away it's laid under
     * the remote ceiling too, except when every transcode is in use by others and the file plays as it
     * is (`PlayQuality.original`): never a transcode past the ceiling.
     */
    quality: z.enum(QUALITY_CHOICES).optional(),
    /**
     * The kind of device playing (HT-162): one of `phone`, `tablet`, `tv`, `desktop`, `web-small`
     * or `web-large` (`DEVICE_CLASSES`), as the client's form factor tells it. The server holds a
     * cap for some of them and applies it to Automatic only: at home it only prefers a version of
     * the film that fits, never a transcode; away it's laid under the other ceilings, the lowest
     * winning. A quality chosen in the player isn't capped by it. Any other name, or none, is no
     * cap, so a client that knows a kind this server doesn't still plays; hence a string, not an
     * enum, which would refuse it.
     */
    device: z.string().max(32).optional(),
  })
  .openapi('PlayRequest')

/** A subtitle track as the player loads it (4.1b). */
export const PlaySubtitle = z
  .object({
    /** The track's id from `ClientSubtitle`. */
    id: z.string(),
    /**
     * The track as WebVTT, for a text track; null for a picture track (PGS, VobSub), which the
     * device draws itself or can't show. A stream's (HLS) is a rendition playlist (`.m3u8`) of
     * WebVTT segments at the picture's own times, cut as the server reads the film (RFC 8216
     * § 3.5), loaded around where it's playing; a file played as it is has one WebVTT file
     * (`.vtt`). It carries the session's token, as `url` does.
     */
    url: z.string().nullable(),
    /**
     * How the track would be sent on this device (4.3): `burn-in` is drawn into the picture by
     * the server, so choosing it, or leaving it, starts a new stream.
     */
    delivery: z.enum(['external', 'embedded', 'burn-in', 'unavailable']),
  })
  .openapi('PlaySubtitle')

/** What the player's Quality menu needs of a session (streaming-quality.md, part 1b). */
export const PlayQuality = z
  .object({
    /**
     * The choice this session was sent as: the request's, Automatic when it named none. Original
     * asked for but sent as a transcode (laid under the ceiling once a slot came free, or a codec
     * the device lacks) is sent as Automatic would be, and says Automatic, so the menu marks what
     * plays.
     */
    choice: z.enum(QUALITY_CHOICES),
    /**
     * The choices the menu offers for this play, in its order: Automatic, and each cap at or
     * under the server's remote ceiling away from home, leaving out a cap that would send the
     * film as it is anyway (its own bitrate and picture are under it), and the original away
     * when a ceiling holds. The choice this session was sent by is always in it.
     */
    offered: z.array(z.enum(QUALITY_CHOICES)),
    /**
     * Away from home, the most this server sends a stream, in Mbit/s: Settings › Playback's
     * remote ceiling. Null at home, and away with No limit.
     */
    ceilingMbps: z.number().nullable(),
    /**
     * Whether the original reaches this device without a transcode. When every transcode is in
     * use, the failed state offers Play original quality (the plan's answer 7), and the server
     * sends the original past the ceiling, since it holds no transcode's slot.
     */
    original: z.boolean(),
  })
  .openapi('PlayQuality')

export const PlaySession = z
  .object({
    /** The play session, which the device reports its place to. */
    id: z.string(),
    /**
     * The version playing. A play that names none may be sent another version than the person's
     * first away from home, one that needs no transcode or less work (streaming-quality.md, answer
     * 5); the decision's reasons say so.
     */
    versionId: z.string(),
    decision: PlaybackDecision,
    quality: PlayQuality,
    /**
     * What the player loads: the file itself for direct play, or an HLS multivariant playlist for
     * a direct stream or a transcode (ADR 0051); null when the device can't play it. It carries a
     * token, so it needs no header.
     */
    url: z.string().nullable(),
    /** The version's subtitle tracks, each as WebVTT when it's text; the offset is the player's. */
    subtitles: z.array(PlaySubtitle),
    /** Seconds in to start at. */
    start: z.number().min(0),
    /** The file's length in seconds, when the probe knows it. */
    duration: z.number().nullable(),
    /** When the URL stops working unless the device reports again. */
    expiresAt: IsoDate,
  })
  .openapi('PlaySession')

export const ProgressReport = z
  .object({
    /** Seconds in. */
    position: z.number().min(0),
    paused: z.boolean().default(false),
  })
  .openapi('ProgressReport')

export const ProgressResult = z
  .object({
    /** Whether the title is now watched: this report passed 90%. */
    watched: z.boolean(),
    expiresAt: IsoDate,
  })
  .openapi('ProgressResult')

export const ItemProgress = z
  .object({
    position: z.number().min(0),
    /** The film's length in seconds, when the device knows it better than the probe. */
    duration: z.number().positive().optional(),
  })
  .openapi('ItemProgress')

export const PlaybackPrefs = z
  .object({
    versionId: z.string().nullable(),
    audioId: z.string().nullable(),
    /** Null is off. */
    subtitleId: z.string().nullable(),
    /** The person's nudge to the subtitles' timing for this title, in 50 ms steps. */
    subtitleOffsetMs: z.number().int(),
  })
  .openapi('PlaybackPrefs')

export const PlaybackPrefsPatch = z
  .object({
    versionId: z.string().max(64).nullable(),
    audioId: z.string().max(128).nullable(),
    subtitleId: z.string().max(128).nullable(),
    subtitleOffsetMs: z
      .number()
      .int()
      .min(-60_000)
      .max(60_000)
      .refine((n) => n % 50 === 0, 'In 50 ms steps'),
  })
  .partial()
  .openapi('PlaybackPrefsPatch')

export const NextUp = z
  .object({
    /** The next film in the title's collection by release date, unwatched first; null when none. */
    item: ClientItem.nullable(),
  })
  .openapi('NextUp')

/** A version's previews for the scrubber (4.1b): JPEG sheets of thumbnails, left to right, then down. */
export const TrickplayManifest = z
  .object({
    /** Seconds between thumbnails: thumbnail `n` shows `n × interval`. */
    interval: z.number().int(),
    /** One thumbnail's size in pixels. */
    width: z.number().int(),
    height: z.number().int(),
    /** Thumbnails across and down a sheet. */
    columns: z.number().int(),
    rows: z.number().int(),
    /** Thumbnails in all; the last sheet may be part full. */
    count: z.number().int(),
    sheets: z.number().int(),
  })
  .openapi('TrickplayManifest')

export const Trickplay = z
  .object({
    versionId: z.string(),
    /** Null until they're made, which happens in the background after the file arrives. */
    manifest: TrickplayManifest.nullable(),
  })
  .openapi('Trickplay')

export const TrickplayQuery = z.object({
  /** The version; the person's pick for the title, then the first version, when absent. */
  versionId: z.string().max(64).optional(),
})

export const playback = {
  play: createRoute({
    method: 'post',
    path: `${ITEMS}/{type}/{id}/play`,
    tags: ['Playback'],
    summary: 'Play a title on this device',
    description:
      'Decides how the device plays the version: as it is, remuxed or transcoded, with the reasons. Without a reported profile the device names a built-in one. 404 when the title isn’t here or its library isn’t yours; 409 when the version has no file to play.',
    ...access('user'),
    request: { params: ItemParams, ...body(PlayRequest) },
    responses: {
      200: json(PlaySession, 'The play session'),
      ...errors('invalid', 'unauthorized', 'not-found', 'conflict'),
    },
  }),
  progress: createRoute({
    method: 'post',
    path: `${API_PREFIX}/playback/sessions/{id}/progress`,
    tags: ['Playback'],
    summary: 'Report the place in a play session',
    description:
      'Every few seconds while playing, and on pause and seek. Saves the place, keeps the session’s URL working, and marks the title watched past 90%.',
    ...access('user'),
    request: { params: IdParam, ...body(ProgressReport) },
    responses: {
      200: json(ProgressResult, 'Saved'),
      ...errors('invalid', 'unauthorized', 'not-found'),
    },
  }),
  stop: createRoute({
    method: 'delete',
    path: `${API_PREFIX}/playback/sessions/{id}`,
    tags: ['Playback'],
    summary: 'Leave the player',
    description: 'Ends the session; its URL stops working at once.',
    ...access('user'),
    request: { params: IdParam },
    responses: { ...noContent, ...errors('unauthorized', 'not-found') },
  }),
  report: createRoute({
    method: 'put',
    path: `${API_PREFIX}/devices/current/profile`,
    tags: ['Playback'],
    summary: 'Report what this device plays',
    description:
      'Kept for the device with its date, and laid over the built-in profile it names. Needs a signed-in device; an API key has none.',
    ...access('user'),
    request: body(DeviceReport),
    responses: { ...noContent, ...errors('invalid', 'unauthorized', 'conflict') },
  }),
  prefs: createRoute({
    method: 'get',
    path: `${ITEMS}/{type}/{id}/prefs`,
    tags: ['Playback'],
    summary: 'Your picks for a title',
    ...access('user'),
    request: { params: ItemParams },
    responses: {
      200: json(PlaybackPrefs, 'The picks'),
      ...errors('unauthorized', 'not-found'),
    },
  }),
  setPrefs: createRoute({
    method: 'put',
    path: `${ITEMS}/{type}/{id}/prefs`,
    tags: ['Playback'],
    summary: 'Save your picks for a title',
    description: 'Only the picks sent change.',
    ...access('user'),
    request: { params: ItemParams, ...body(PlaybackPrefsPatch) },
    responses: {
      200: json(PlaybackPrefs, 'The picks'),
      ...errors('invalid', 'unauthorized', 'not-found'),
    },
  }),
  played: createRoute({
    method: 'post',
    path: `${ITEMS}/{type}/{id}/played`,
    tags: ['Playback'],
    summary: 'Mark a title watched',
    description: 'Counts as one more viewing, and clears where you stopped.',
    ...access('user'),
    request: { params: ItemParams },
    responses: { ...noContent, ...errors('unauthorized', 'not-found') },
  }),
  unplayed: createRoute({
    method: 'delete',
    path: `${ITEMS}/{type}/{id}/played`,
    tags: ['Playback'],
    summary: 'Mark a title unwatched',
    description: 'As if never started: the viewings and where you stopped are cleared.',
    ...access('user'),
    request: { params: ItemParams },
    responses: { ...noContent, ...errors('unauthorized', 'not-found') },
  }),
  dismiss: createRoute({
    method: 'post',
    path: `${ITEMS}/{type}/{id}/dismiss`,
    tags: ['Playback'],
    summary: 'Remove a title from Continue watching',
    description:
      'Forgets where you stopped without marking it watched; its viewings are kept. Playing it again brings it back.',
    ...access('user'),
    request: { params: ItemParams },
    responses: { ...noContent, ...errors('unauthorized', 'not-found') },
  }),
  itemProgress: createRoute({
    method: 'post',
    path: `${ITEMS}/{type}/{id}/progress`,
    tags: ['Playback'],
    summary: 'Save where you are in a title',
    description:
      'For a device that only saves a place, without a play session. Past 90% the title is watched.',
    ...access('user'),
    request: { params: ItemParams, ...body(ItemProgress) },
    responses: {
      200: json(z.object({ watched: z.boolean() }), 'Saved'),
      ...errors('invalid', 'unauthorized', 'not-found'),
    },
  }),
  next: createRoute({
    method: 'get',
    path: `${ITEMS}/{type}/{id}/next`,
    tags: ['Playback'],
    summary: 'What plays next',
    description:
      'The next film in the title’s collection by release date, one you haven’t watched first. Only films with a file count.',
    ...access('user'),
    request: { params: ItemParams },
    responses: { 200: json(NextUp, 'Next up'), ...errors('unauthorized', 'not-found') },
  }),
  trickplay: createRoute({
    method: 'get',
    path: `${ITEMS}/{type}/{id}/trickplay`,
    tags: ['Playback'],
    summary: 'The scrubber’s previews of a version',
    description:
      'Thumbnails every 10 seconds, 320 pixels wide, in sheets of 10 × 10. The manifest is null until they’re made.',
    ...access('user'),
    request: { params: ItemParams, query: TrickplayQuery },
    responses: {
      200: json(Trickplay, 'The previews'),
      ...errors('unauthorized', 'not-found', 'conflict'),
    },
  }),
  trickplaySheet: createRoute({
    method: 'get',
    path: `${ITEMS}/{type}/{id}/trickplay/{sheet}`,
    tags: ['Playback'],
    summary: 'A sheet of the scrubber’s previews',
    description: 'Sheet `n` of the manifest, from 0, as a JPEG. 404 when it isn’t made.',
    ...access('user'),
    request: {
      params: ItemParams.extend({
        sheet: z
          .string()
          .regex(/^\d{1,5}\.jpg$/)
          .openapi({ param: { name: 'sheet', in: 'path' }, example: '0.jpg' }),
      }),
      query: TrickplayQuery,
    },
    responses: {
      200: {
        description: 'The sheet',
        content: { 'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) } },
      },
      ...errors('unauthorized', 'not-found', 'conflict'),
    },
  }),
} as const

export type DeviceReport = z.infer<typeof DeviceReport>
export type PlaybackReason = z.infer<typeof PlaybackReason>
export type PlaybackDecision = z.infer<typeof PlaybackDecision>
export type PlayRequest = z.infer<typeof PlayRequest>
export type NetworkKind = (typeof NETWORK_KINDS)[number]
export type QualityChoice = (typeof QUALITY_CHOICES)[number]
export type DeviceClass = (typeof DEVICE_CLASSES)[number]
export type PlayQuality = z.infer<typeof PlayQuality>
export type PlaySubtitle = z.infer<typeof PlaySubtitle>
export type Trickplay = z.infer<typeof Trickplay>
export type TrickplayManifest = z.infer<typeof TrickplayManifest>
export type PlaySession = z.infer<typeof PlaySession>
export type ProgressReport = z.infer<typeof ProgressReport>
export type ProgressResult = z.infer<typeof ProgressResult>
export type PlaybackPrefs = z.infer<typeof PlaybackPrefs>
export type PlaybackPrefsPatch = z.infer<typeof PlaybackPrefsPatch>
export type NextUp = z.infer<typeof NextUp>
