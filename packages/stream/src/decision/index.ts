// SPDX-License-Identifier: AGPL-3.0-only
// The playback decision (ADR 0051): a version's streams, the person's picks, the client's
// profile (ADR 0052) and the bitrate ceiling in; direct play, direct stream or a transcode out,
// with what's copied and what's made again for each stream, and the reasons as it goes. Pure, so
// its tests run every built-in profile against every kind of file without a device or ffmpeg.
import type { ValuesFor } from '@highsea-tv/i18n'
import type { AudioInfo, MediaInfo, SubtitleInfo, VideoInfo } from '@highsea-tv/media/shared'
import { type Container, containerOf, type DeviceProfile, type Hdr } from '../profiles/index.ts'
import { type StreamMessageId, type StreamMessages, streamT } from './messages.ts'

export { type StreamMessageId, streamMessages, streamT } from './messages.ts'

export type Reason = {
  kind: 'accepted' | 'rejected' | 'warning'
  code: StreamMessageId
  message: string
}

/** The most a stream is sent (Settings › Playback): bits a second, and a picture height. */
export type Ceiling = { bitrate: number | null; height: number | null }

/**
 * Which limit is the tightest, for the reasons and the log (streaming-quality.md, part 1a):
 * Settings › Playback's remote ceiling, its ceiling on mobile data, or the person's own cap; from
 * part 1b, a quality chosen in the player (`chosen`), or Play original quality past the ceiling
 * when every transcode is in use (`original`, with no ceiling); from HT-162, the cap for the kind
 * of device playing (`device`), which holds Automatic away from home.
 */
export type CeilingSource = 'remote' | 'mobile' | 'person' | 'chosen' | 'original' | 'device'

export type SubtitlePick =
  | { kind: 'embedded'; index: number }
  /** A sidecar file (ADR 0043), by its format: `srt`, `ass`, `vtt`. */
  | { kind: 'sidecar'; id: string; format: string }

export type DecisionInput = {
  file: { path: string; size: number; info: MediaInfo }
  profile: DeviceProfile
  /** The audio stream's index; unset picks the file's default. */
  audio?: number | null
  subtitle?: SubtitlePick | null
  /** Null at home, where streams are never limited. */
  ceiling?: Ceiling | null
  /** Which limit the ceiling is: on mobile data, the transcode says so. */
  ceilingFrom?: CeilingSource | null
  /** What the server can do (ADR 0051): burning in subtitles (4.3a) and tone mapping (4.3b). */
  server?: { burnIn: boolean; toneMapping: boolean }
  locale?: string
}

export type Method = 'direct-play' | 'direct-stream' | 'transcode' | 'unplayable'

export type VideoPlan =
  | { action: 'copy' }
  | {
      action: 'transcode'
      codec: 'h264'
      /** The picture's height, at most the source's and the ceiling's. */
      height: number
      /** Bits a second, for `-maxrate`. */
      bitrate: number
      /** Made into SDR: with tone mapping when the server has it (4.3), plainly until then. */
      toSdr: boolean
    }

export type AudioPlan =
  | { index: number; action: 'copy' }
  | {
      index: number
      action: 'transcode'
      codec: 'aac'
      channels: number
      /** Bits a second, for `-b:a` (`audioBitrate`). */
      bitrate: number
    }

/**
 * A ceiling below this that holds a transcode down sends its sound as stereo at 128 kb/s, so the
 * bits go to the picture (the streaming-quality plan's answer 8); at or above it, or with no
 * ceiling holding the stream down, 5.1 is kept where the client takes it.
 */
export const STEREO_BELOW = 8_000_000

/**
 * A transcode's AAC bitrate: 384 kb/s for 5.1 and 160 kb/s for stereo (ADR 0051), and 128 kb/s
 * for the stereo of a transcode under `STEREO_BELOW`. ffmpeg's own AAC encoder takes it as `-b:a`,
 * constant bitrate, and is 128 kb/s when it's unset (https://ffmpeg.org/ffmpeg-codecs.html#aac).
 */
export const audioBitrate = (channels: number, low = false) =>
  channels > 2 ? 384_000 : low ? 128_000 : 160_000

export type SubtitlePlan = {
  pick: SubtitlePick
  /** `external`: sent as WebVTT; `embedded`: the client draws it from the file. */
  delivery: 'external' | 'embedded' | 'burn-in' | 'unavailable'
}

export type PlaybackDecision = {
  method: Method
  container: Container | null
  /** Null when the file has no picture. */
  video: VideoPlan | null
  audio: AudioPlan | null
  subtitle: SubtitlePlan | null
  /** The file's bits a second, from its size and length; null when its length isn't known. */
  bitrate: number | null
  reasons: Reason[]
}

/** Codecs HLS carries in fragmented MP4 (RFC 8216 § 3.3; Apple's HLS authoring specification). */
const HLS_VIDEO = new Set(['h264', 'hevc', 'av1'])
const HLS_AUDIO = new Set(['aac', 'ac3', 'eac3', 'flac', 'opus', 'mp3', 'alac'])

const TEXT_SUBTITLES: Record<string, string> = {
  subrip: 'srt',
  srt: 'srt',
  ass: 'ass',
  ssa: 'ass',
  webvtt: 'webvtt',
  vtt: 'webvtt',
  mov_text: 'srt',
  text: 'srt',
}
/** Whether a subtitle format, ffmpeg's codec name or the library's, is text, sent as WebVTT. */
export const isTextSubtitle = (format: string) => Object.hasOwn(TEXT_SUBTITLES, format)

const IMAGE_SUBTITLES: Record<string, string> = {
  hdmv_pgs_subtitle: 'pgs',
  dvd_subtitle: 'vobsub',
  dvb_subtitle: 'dvb',
}

/**
 * A transcode's bitrate when nothing caps it, by height: the tiers Settings › Playback offers
 * (playback-settings.md), at the higher of each, since a stream at home is never limited.
 */
const transcodeBitrate = (height: number) =>
  height <= 480 ? 2_000_000 : height <= 720 ? 4_000_000 : height <= 1080 ? 12_000_000 : 40_000_000

const VIDEO_NAMES: Record<string, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
  vp8: 'VP8',
  vp9: 'VP9',
  mpeg4: 'MPEG-4',
  mpeg2video: 'MPEG-2',
  vc1: 'VC-1',
}
const AUDIO_NAMES: Record<string, string> = {
  aac: 'AAC',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  flac: 'FLAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  alac: 'ALAC',
}
const CONTAINER_NAMES: Record<Container, string> = {
  mp4: 'MP4',
  mov: 'QuickTime',
  mkv: 'Matroska',
  webm: 'WebM',
  mpegts: 'MPEG-TS',
  avi: 'AVI',
  ogg: 'Ogg',
}
const HDR_NAMES: Record<Hdr, string> = {
  hdr10: 'HDR10',
  hdr10plus: 'HDR10+',
  hlg: 'HLG',
  dv: 'Dolby Vision',
}
const SUBTITLE_NAMES: Record<string, string> = {
  srt: 'SRT',
  ass: 'ASS',
  webvtt: 'WebVTT',
  pgs: 'PGS',
  vobsub: 'VobSub',
  dvb: 'DVB',
}

const videoName = (codec: string) => VIDEO_NAMES[codec] ?? codec.toUpperCase()
const audioName = (a: AudioInfo) =>
  a.codec === 'dts' && a.profile
    ? a.profile
    : (AUDIO_NAMES[a.codec] ?? (a.codec.startsWith('pcm_') ? 'PCM' : a.codec.toUpperCase()))
const mbps = (bits: number) => `${(bits / 1_000_000).toFixed(bits < 10_000_000 ? 1 : 0)} Mbps`
/** A setting's bitrate as Settings › Playback names it: 4 Mbps, 2.5 Mbps. */
const settingMbps = (bits: number) =>
  Number.isInteger(bits / 1_000_000) ? `${bits / 1_000_000} Mbps` : mbps(bits)

/**
 * The picture's height as the ceiling's tiers mean it: a 1920 × 800 film is 1080p, so the width
 * counts as well, at 16:9.
 */
export const tierHeight = (v: Pick<VideoInfo, 'width' | 'height'>) =>
  Math.max(v.height, Math.round((v.width * 9) / 16))

/** The track a player picks by itself: the first marked default, else the first. */
const defaultAudio = (audio: AudioInfo[]) => audio.find((a) => a.default) ?? audio[0] ?? null

/**
 * What the probe's HDR needs from the client: the format it is, and what it falls back to on a
 * client without it (Dolby Vision profile 8.1 carries an HDR10 base layer, 8.4 HLG, 8.2 SDR;
 * profile 5 has none: https://professionalsupport.dolby.com/s/article/What-is-Dolby-Vision-Profile).
 */
function hdrNeed(v: VideoInfo): { format: Hdr; fallback: Hdr | 'sdr' | null } | null {
  switch (v.hdr) {
    case 'none':
      return null
    case 'pq':
    case 'hdr10':
      return { format: 'hdr10', fallback: null }
    case 'hdr10plus':
      return { format: 'hdr10plus', fallback: 'hdr10' }
    case 'hlg':
      return { format: 'hlg', fallback: null }
    case 'dv':
      return { format: 'dv', fallback: null }
    case 'dv-hdr10':
      return { format: 'dv', fallback: 'hdr10' }
    case 'dv-hdr10plus':
      return { format: 'dv', fallback: 'hdr10plus' }
    case 'dv-hlg':
      return { format: 'dv', fallback: 'hlg' }
    case 'dv-sdr':
      return { format: 'dv', fallback: 'sdr' }
  }
}

export function decide(input: DecisionInput): PlaybackDecision {
  const { file, profile } = input
  const { info } = file
  const server = input.server ?? { burnIn: false, toneMapping: false }
  const t = streamT(input.locale)
  const client = profile.name
  const reasons: Reason[] = []
  const say = <K extends StreamMessageId>(
    kind: Reason['kind'],
    code: K,
    ...values: ValuesFor<StreamMessages[K]>
  ) => {
    reasons.push({ kind, code, message: t(code, ...values) })
  }

  // The container
  const container = containerOf(info.container, file.path)
  const containerOk = container !== null && profile.containers.includes(container)
  if (!container) say('rejected', 'container.unknown')
  else if (containerOk)
    say('accepted', 'container.supported', { client, container: CONTAINER_NAMES[container] })
  else say('rejected', 'container.unsupported', { client, container: CONTAINER_NAMES[container] })

  // The picture: can it be copied, and can it be played from this very file
  const v = info.video
  let videoCopy = true
  let videoAsIs = true
  let toSdr = false
  if (!v) say('accepted', 'video.none')
  else {
    const codec = videoName(v.codec)
    const support = profile.video.find((s) => s.codec === v.codec)
    const vp = v.profile?.toLowerCase() ?? null
    if (!support) {
      videoCopy = false
      say('rejected', 'video.codec', { client, codec })
    } else if (support.profiles && vp && !support.profiles.includes(vp)) {
      videoCopy = false
      say('rejected', 'video.profile', { client, codec, profile: v.profile ?? '' })
    } else if (!support.bitDepths.includes(v.bitDepth)) {
      videoCopy = false
      say('rejected', 'video.bitDepth', { client, codec, bitDepth: v.bitDepth })
    } else if (
      (support.maxWidth && v.width > support.maxWidth) ||
      (support.maxHeight && v.height > support.maxHeight)
    ) {
      videoCopy = false
      say('rejected', 'video.size', { client, width: v.width, height: v.height })
    } else {
      say('accepted', 'video.supported', { client, codec, bitDepth: v.bitDepth })
      // A remux into HLS writes the tag the client needs, so only playing the file needs it
      if (
        support.tag &&
        (container === 'mp4' || container === 'mov') &&
        v.codecTag !== support.tag
      ) {
        videoAsIs = false
        say('rejected', 'video.tag', { client, tag: support.tag, actual: v.codecTag ?? '' })
      }
    }

    const need = hdrNeed(v)
    if (need) {
      const shows = (f: Hdr) =>
        profile.hdr.formats.includes(f) &&
        (f !== 'dv' || profile.hdr.dolbyVision.includes(v.dolbyVision?.profile ?? -1))
      const hdr = HDR_NAMES[need.format]
      if (shows(need.format) || (need.format === 'hdr10plus' && shows('hdr10')))
        say('accepted', 'hdr.supported', { client, hdr })
      else if (need.fallback === 'sdr')
        say('accepted', 'hdr.fallback', { client, hdr, fallback: 'SDR' })
      else if (need.fallback && shows(need.fallback))
        say('accepted', 'hdr.fallback', { client, hdr, fallback: HDR_NAMES[need.fallback] })
      else {
        videoCopy = false
        toSdr = true
        say('rejected', 'hdr.unsupported', { client, hdr })
        // tone mapped where the runner finds it can (4.3b, `toneMapOn`); without, only relabelled
        if (server.toneMapping) say('accepted', 'hdr.toneMapped', { hdr })
        else say('warning', 'hdr.washedOut')
      }
    }
  }

  // The bitrate and the picture's size against the ceiling
  const bitrate =
    info.duration && info.duration > 0 ? Math.round((file.size * 8) / info.duration) : null
  const limits = [profile.maxBitrate, input.ceiling?.bitrate ?? null].filter(
    (n): n is number => !!n,
  )
  const limit = limits.length ? Math.min(...limits) : null
  const maxHeight = input.ceiling?.height ?? null
  if (v && limit !== null && bitrate !== null && bitrate > limit) {
    videoCopy = false
    say('rejected', 'bitrate.over', { bitrate: mbps(bitrate), limit: mbps(limit) })
  }
  if (v && maxHeight !== null && tierHeight(v) > maxHeight) {
    videoCopy = false
    say('rejected', 'bitrate.height', { height: tierHeight(v), limit: maxHeight })
  }

  // Sound
  const picked = info.audio.find((a) => a.index === input.audio) ?? defaultAudio(info.audio)
  let audioCopy = false
  let audioAsIs = true
  let channels = 2
  if (!picked) say('accepted', 'audio.none')
  else {
    const codec = audioName(picked)
    const support = profile.audio.find((s) => s.codec === picked.codec)
    const aac = profile.audio.find((s) => s.codec === 'aac')
    channels = Math.min(picked.channels, (aac?.maxChannels ?? 2) >= 6 ? 6 : 2)
    if (profile.passthrough.includes(picked.codec)) {
      audioCopy = true
      say('accepted', 'audio.passthrough', { codec })
    } else if (!support) say('rejected', 'audio.codec', { client, codec })
    else if (picked.channels > support.maxChannels)
      say('rejected', 'audio.channels', { client, codec, max: support.maxChannels })
    else {
      audioCopy = true
      say('accepted', 'audio.supported', { client, codec, channels: picked.channels })
    }
    if (picked !== defaultAudio(info.audio) && !profile.audioTracks) {
      audioAsIs = false
      say('rejected', 'audio.track', { client, track: picked.title ?? picked.language ?? codec })
    }
  }

  // Subtitles
  let subtitle: SubtitlePlan | null = null
  if (input.subtitle) {
    const pick = input.subtitle
    const stream: SubtitleInfo | undefined =
      pick.kind === 'embedded' ? info.subtitles.find((s) => s.index === pick.index) : undefined
    const raw = pick.kind === 'embedded' ? (stream?.codec ?? '') : pick.format
    const text = TEXT_SUBTITLES[raw]
    const image = IMAGE_SUBTITLES[raw]
    const format = SUBTITLE_NAMES[text ?? image ?? ''] ?? raw.toUpperCase()
    // ASS the client can't draw keeps its styling only burned in (4.3); without that, it's sent as
    // WebVTT, plain
    const styled = text === 'ass' && !profile.subtitles.includes('ass')
    if (text && !(styled && server.burnIn)) {
      subtitle = { pick, delivery: 'external' }
      say('accepted', 'subtitle.external', { format })
      if (styled) say('warning', 'subtitle.styling')
    } else if (image && pick.kind === 'embedded' && profile.subtitles.includes(image as 'pgs')) {
      subtitle = { pick, delivery: 'embedded' }
      say('accepted', 'subtitle.embedded', { client, format })
    } else if (((image && pick.kind === 'embedded') || styled) && server.burnIn) {
      subtitle = { pick, delivery: 'burn-in' }
      videoCopy = false
      say('rejected', 'subtitle.burnIn', { client, format })
    } else {
      subtitle = { pick, delivery: 'unavailable' }
      say('warning', 'subtitle.unavailable', { format })
    }
  }

  // The method, in ADR 0051's order
  const audioPlan = (copy: boolean, low = false): AudioPlan | null => {
    if (!picked) return null
    if (copy) return { index: picked.index, action: 'copy' }
    const n = low ? Math.min(channels, 2) : channels
    return {
      index: picked.index,
      action: 'transcode',
      codec: 'aac',
      channels: n,
      bitrate: audioBitrate(n, low),
    }
  }
  // Play original quality past the ceiling, every transcode being in use (part 1b): said when
  // the original goes as it is, which holds no slot
  const pastCeiling = () => {
    if (input.ceilingFrom === 'original') say('warning', 'ceiling.original')
  }
  if (containerOk && videoCopy && videoAsIs && (audioCopy || !picked) && audioAsIs) {
    pastCeiling()
    say('accepted', 'method.directPlay')
    return {
      method: 'direct-play',
      container,
      video: v ? { action: 'copy' } : null,
      audio: audioPlan(true),
      subtitle,
      bitrate,
      reasons,
    }
  }
  if (!profile.hls.supported) {
    say('rejected', 'method.unplayable', { client })
    return { method: 'unplayable', container, video: null, audio: null, subtitle, bitrate, reasons }
  }
  // HLS can't carry an image subtitle for the client to draw: it's burned in or not shown
  if (subtitle?.delivery === 'embedded') subtitle = { pick: subtitle.pick, delivery: 'unavailable' }
  const audioHls = audioCopy && !!picked && HLS_AUDIO.has(picked.codec)
  if (!v || (videoCopy && HLS_VIDEO.has(v.codec))) {
    pastCeiling()
    say('accepted', 'method.directStream', { client })
    return {
      method: 'direct-stream',
      container,
      video: v ? { action: 'copy' } : null,
      audio: audioPlan(audioHls),
      subtitle,
      bitrate,
      reasons,
    }
  }
  const height = Math.min(tierHeight(v), maxHeight ?? Number.POSITIVE_INFINITY)
  const cap = Math.min(limit ?? transcodeBitrate(height), transcodeBitrate(height))
  say('accepted', 'method.transcode', { height })
  if (input.ceilingFrom === 'mobile' && limit === input.ceiling?.bitrate)
    say('rejected', 'ceiling.mobile', { height, bitrate: settingMbps(cap) })
  // Where a ceiling under 8 Mbit/s holds the stream down (the remote one, the mobile one or the
  // person's cap: bits or height below what the film would be sent at), its sound is stereo AAC at
  // 128 kb/s, so the bits go to the picture (answer 8); only stereo AAC is copied as it is. A
  // stream no ceiling holds down keeps its sound as before, at home above all.
  const ceilingBits = input.ceiling?.bitrate ?? null
  const held =
    (ceilingBits !== null && ceilingBits < transcodeBitrate(height)) ||
    (maxHeight !== null && tierHeight(v) > maxHeight)
  // a quality chosen in the player that holds the stream down says so (part 1b), for Now playing
  // and the player's own line
  if (input.ceilingFrom === 'chosen' && held) say('warning', 'ceiling.chosen')
  // the cap for the kind of device (HT-162), when it's the lowest and holds the stream down
  if (input.ceilingFrom === 'device' && held) say('warning', 'ceiling.device')
  const low = held && ceilingBits !== null && ceilingBits < STEREO_BELOW
  const keep = audioHls && (!low || (picked?.codec === 'aac' && picked.channels <= 2))
  if (low && picked && !keep && picked.channels > 2)
    say('rejected', 'audio.stereo', { bitrate: settingMbps(cap) })
  return {
    method: 'transcode',
    container,
    video: { action: 'transcode', codec: 'h264', height, bitrate: cap, toSdr },
    audio: audioPlan(keep, low),
    subtitle,
    bitrate,
    reasons,
  }
}

/** A version a title could play from, with the decision's input for it. */
export type VersionOption = { id: string; label: string; input: DecisionInput }

/**
 * How much work a decision asks of the server, least first, compared in order: no transcode of the
 * picture, then a transcode that keeps SDR over one that tone maps, then the smaller source picture
 * (1080p over 4K: fewer pixels to decode), then the smaller file a second. Unplayable is last.
 */
function workOf(d: PlaybackDecision, info: MediaInfo): number[] {
  if (d.method === 'unplayable') return [2]
  if (d.video?.action !== 'transcode') return [0]
  const v = info.video
  return [1, d.video.toSdr ? 1 : 0, v ? v.width * v.height : 0, d.bitrate ?? 0]
}

const lighter = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

/**
 * A film with more than one version, away from home (streaming-quality.md, part 1a, answer 5):
 * the first option (the version the person would play) unless it needs a transcode and another
 * needs none, or less work (`workOf`); the earliest wins a tie. The version chosen instead says so
 * in its reasons. Pure: the runtime gives it the versions with a file that's been read.
 */
export function chooseVersion(
  options: VersionOption[],
): { option: VersionOption; decision: PlaybackDecision } | null {
  const first = options[0]
  if (!first) return null
  let best = { option: first, decision: decide(first.input) }
  let bestWork = workOf(best.decision, first.input.file.info)
  // a version that needs no transcode is kept as it is
  if (bestWork[0] === 0) return best
  for (const option of options.slice(1)) {
    const decision = decide(option.input)
    const work = workOf(decision, option.input.file.info)
    if (lighter(work, bestWork)) {
      best = { option, decision }
      bestWork = work
    }
  }
  if (best.option !== first) {
    const t = streamT(best.option.input.locale)
    const code = bestWork[0] === 0 ? 'version.asIs' : 'version.lighter'
    best.decision.reasons.unshift({
      kind: 'warning',
      code,
      message: t(code, { version: best.option.label }),
    })
  }
  return best
}

/** How much a method asks of the server, least first; a version may only trade down. */
const METHOD_RANK: Record<Method, number> = {
  'direct-play': 0,
  'direct-stream': 1,
  transcode: 2,
  unplayable: 3,
}

/**
 * At home, the version that fits the device playing (streaming-quality.md › Caps per device,
 * HT-162; the coordinator's rule of 2026-12-02). The first option is the person's own version (their
 * pick, else the first with a file); the rest are the title's other versions, each with its own
 * input (the person's cap at home as its ceiling, never the device's, so nothing is transcoded
 * for it). At home the network carries any bitrate, so the picture is what counts:
 *
 * - the person's own version is kept when its picture already fits the cap's height, whatever its
 *   bitrate;
 * - otherwise a version may be chosen only if its picture fits and it plays as it is (direct
 *   play), so the device's cap never turns a direct play into a remux or a transcode. When the
 *   person's own version doesn't play as it is either, a fitting version whose method is no heavier
 *   than the own version's may be chosen instead (a remux for a remux, say);
 * - among those, the tallest picture; at that height one under the cap's bitrate, the highest
 *   such, else the lowest bitrate; then the lighter method, then the title's order.
 *
 * Null when the own version is kept or none qualifies: it plays as it would without a cap. Pure.
 */
export function fittingVersion(options: VersionOption[], cap: Ceiling): VersionOption | null {
  const [own, ...others] = options
  if (!own) return null
  const heightOf = (o: VersionOption) => {
    const v = o.input.file.info.video
    return v ? tierHeight(v) : null
  }
  const fits = (h: number | null) => h !== null && (cap.height === null || h <= cap.height)
  if (fits(heightOf(own))) return null
  const ownRank = METHOD_RANK[decide(own.input).method]
  const most = ownRank === 0 ? 0 : Math.min(ownRank, METHOD_RANK.transcode)
  const under = (b: number | null) => b !== null && (cap.bitrate === null || b <= cap.bitrate)
  const candidates = others.flatMap((option, order) => {
    const height = heightOf(option)
    if (height === null || !fits(height)) return []
    const d = decide(option.input)
    const rank = METHOD_RANK[d.method]
    return rank <= most ? [{ option, height, bitrate: d.bitrate, rank, order }] : []
  })
  candidates.sort((a, b) => {
    if (a.height !== b.height) return b.height - a.height
    const ua = under(a.bitrate)
    const ub = under(b.bitrate)
    if (ua !== ub) return ua ? -1 : 1
    const ba = a.bitrate ?? Number.POSITIVE_INFINITY
    const bb = b.bitrate ?? Number.POSITIVE_INFINITY
    if (ba !== bb) return ua ? bb - ba : ba - bb
    if (a.rank !== b.rank) return a.rank - b.rank
    return a.order - b.order
  })
  return candidates[0]?.option ?? null
}
