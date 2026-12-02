// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu (streaming-quality.md › By hand and Part 1b; player.md › The Quality
// menu), prototyped in HT-155 and approved by the owner on 2026-12-02, built in HT-158: what the
// stream playing now is in words, and the menu's words. Pure, so each form factor's menu draws the
// same lines, and the mock answers by the same choices.
//
// The choices are Automatic, then Settings › Playback's own (`QUALITY_CAPS`: Original, 20, 8, 4
// and 2 Mbit/s, each with the picture it allows), named as Settings names them. Which a play
// offers is the server's to say (`PlaySession.quality.offered`): away from home only those at or
// under its ceiling, and none the film is already under. A choice is for this play; the person's
// lasting default stays in Settings › Playback.
//
// What plays now is read from the session: a transcode's picture and bitrate, or the original as
// it is, and why from its decision's reasons (`QUALITY_REASONS`, the server's codes) and the
// ceiling away.
import {
  type ClientVersion,
  type PlaySession,
  QUALITY_CHOICES,
  type QualityChoice,
} from '@highsea-tv/api-contract'
import { createT, defineMessages } from '@highsea-tv/i18n'
import { QUALITY_CAPS, type QualityCap } from '../prefs/caps.ts'

export { QUALITY_CHOICES, type QualityChoice }

/** The most a stream is sent: its bits a second in Mbit/s and its tallest picture. */
export type Ceiling = { mbps: number; height: number }

/** A cap's ceiling, as the server's `capOf` reads it; none for Original. */
export function capCeiling(cap: QualityCap): Ceiling | null {
  const c = QUALITY_CAPS.find((x) => x.value === cap)
  return c?.height ? { mbps: Number(c.value), height: c.height } : null
}

/**
 * The choices a play offers, as the server's runtime decides them (`qualityOffered` in
 * packages/runtime's playback.ts), for the mock to answer the same. `ceiling` is the most the
 * server sends away from home: null at home, where every cap is offered. Under one, Automatic and
 * the caps at or under it are, and not the original. A cap the film is already under, in its bits
 * and its picture, is left out: it would send the film as it is. The current choice always stays,
 * so the original chosen from the failed state's offer shows marked.
 */
export function qualityChoices(
  ceiling: Ceiling | null,
  current: QualityChoice = 'auto',
  file: Ceiling | null = null,
): QualityChoice[] {
  return QUALITY_CHOICES.filter((c) => {
    if (c === 'auto' || c === current) return true
    if (c === 'original') return ceiling === null
    const cap = capCeiling(c)
    if (!cap) return false
    if (ceiling && (cap.mbps > ceiling.mbps || cap.height > ceiling.height)) return false
    return !(file && file.mbps <= cap.mbps && file.height <= cap.height)
  })
}

/** Why a stream is sent as it is, as the server's decision names it in its reasons. */
export const QUALITY_REASONS = {
  /** Sent under the lower ceiling on mobile data (part 1a). */
  mobile: 'ceiling.mobile',
  /** Sent as the person chose in the player (part 1b). */
  chosen: 'ceiling.chosen',
  /** Held by the cap for the kind of device playing, away from home (HT-162). */
  device: 'ceiling.device',
  /** At home, a version of the film that fits the device playing (HT-162). */
  fits: 'version.device',
  /** The original past the ceiling, every transcode being in use (part 1b). */
  original: 'ceiling.original',
  /** Played from a lighter version of the film than the person's own, away, transcoded. */
  lighter: 'version.lighter',
  /** The same, sent as it is. */
  asIs: 'version.asIs',
} as const

/** What the stream playing now is, for the menu's line. */
export type QualityNow =
  | {
      kind: 'original'
      quality: string | null
      lighter: boolean
      /** A version that fits this device, chosen at home (HT-162). */
      fits: boolean
    }
  | {
      kind: 'sent'
      height: number
      mbps: number
      why: 'away' | 'mobile' | 'chosen' | 'device' | null
      lighter: boolean
    }

/**
 * The stream the session sends, from its decision and the ceiling away; null before one, or when
 * nothing plays. A transcode sent at the ceiling away from home, chosen by nobody, is held down by
 * it: the server names that limit in its log, not in a reason, since its `bitrate.over` says so.
 */
export function qualityNow(
  session: Pick<PlaySession, 'decision' | 'quality'> | null | undefined,
  version: Pick<ClientVersion, 'quality' | 'label'> | null,
): QualityNow | null {
  const decision = session?.decision
  if (!session || !decision || decision.method === 'unplayable') return null
  const has = (code: string) => decision.reasons.some((r) => r.code === code)
  const lighter = has(QUALITY_REASONS.lighter) || has(QUALITY_REASONS.asIs)
  const video = decision.video
  if (video?.action === 'transcode') {
    const mbps = Math.round(video.bitrate / 100_000) / 10
    return {
      kind: 'sent',
      height: video.height,
      mbps,
      why: has(QUALITY_REASONS.chosen)
        ? 'chosen'
        : has(QUALITY_REASONS.mobile)
          ? 'mobile'
          : has(QUALITY_REASONS.device)
            ? 'device'
            : session.quality.ceilingMbps !== null && mbps === session.quality.ceilingMbps
              ? 'away'
              : null,
      lighter,
    }
  }
  return {
    kind: 'original',
    quality: version?.quality ?? version?.label ?? null,
    lighter,
    fits: has(QUALITY_REASONS.fits),
  }
}

export const qualityMessages = defineMessages({
  quality: 'Quality',
  /** The choices' heading in the menu's own panel, under its title. */
  thisPlay: 'For this play',
  auto: 'Automatic',
  /** The line under the choices: the stream playing now. */
  nowOriginal: 'Playing the original, {quality}.',
  nowOriginalPlain: 'Playing the original.',
  nowLighter: 'Playing a lighter version of this film, as it is.',
  nowSent: 'Playing {height}p at {mbps} Mbit/s.',
  whyAway: 'That’s the most this server sends away from home.',
  whyMobile: 'Lower on mobile data, so it starts sooner and uses less.',
  /** Automatic held by the cap for this kind of device, or a version chosen to fit it (HT-162). */
  whyDevice: 'Fits this device.',
  fromLighter: 'It’s made from a lighter version of this film, which is quicker to send.',
  starting: 'Starting again from here.',
  /** Away from home, when choices are left out. */
  ceiling: 'Away from home, this server sends up to {mbps} Mbit/s.',
  settings: 'Playback settings',
  settingsHint: 'Your usual quality at home and away is in Settings.',
  /** The failed state's offer when every transcode is in use (the plan's answer 7). */
  busyBody:
    'The server is already converting as many films as it’s set to. The original plays as it is, but it may pause on a slow connection.',
  playOriginal: 'Play original quality',
})

/**
 * The menu's words in a language: each choice's name, the caps' as Settings › Playback names them
 * (`playbackOptions(locale).quality` from @highsea-tv/client/prefs), and the line saying what plays
 * now.
 */
export function createQualityText(
  locale: string,
  options: readonly { value: string; label: string }[],
) {
  const t = createT(qualityMessages, locale)
  const label = (c: QualityChoice) =>
    c === 'auto' ? t('auto') : (options.find((o) => o.value === c)?.label ?? c)
  return {
    t,
    label,
    /** One or two sentences: what plays, then why when there's a reason to say. */
    now(n: QualityNow | null): string {
      if (!n) return t('starting')
      if (n.kind === 'original') {
        const now = n.lighter
          ? t('nowLighter')
          : n.quality
            ? t('nowOriginal', { quality: n.quality })
            : t('nowOriginalPlain')
        return n.fits ? `${now} ${t('whyDevice')}` : now
      }
      const why =
        n.why === 'away'
          ? t('whyAway')
          : n.why === 'mobile'
            ? t('whyMobile')
            : n.why === 'device'
              ? t('whyDevice')
              : null
      return [
        t('nowSent', { height: n.height, mbps: n.mbps }),
        why,
        n.lighter ? t('fromLighter') : null,
      ]
        .filter(Boolean)
        .join(' ')
    },
  }
}
