// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu (streaming-quality.md › By hand, stage 1's second part; player.md ›
// Quality), prototyped in HT-155 and waiting for the owner's approval: which choices a play is
// offered, what the stream playing now is in words, and the menu's words. Pure, so each form
// factor's menu draws the same list and lines, and the mock answers by the same choices.
//
// The choices are Automatic, then Settings › Playback's own (`QUALITY_CAPS`: Original, 20, 8, 4
// and 2 Mbit/s, each with the picture it allows), named as Settings names them. Away from home
// only those at or under the most this person is sent are offered: the server's ceiling, and from
// stage 2 their admin's cap. A choice is for this play; the person's lasting default stays in
// Settings › Playback.
//
// What plays now is read from the session's decision: a transcode's picture and bitrate, or the
// original as it is, and why from its reasons. The reasons' codes here are drafts the mock alone
// sends (`QUALITY_REASONS`); part 1a names the server's, and these follow them when it's built.
import type { ClientVersion, PlaybackDecision } from '@highsea-tv/api-contract'
import { createT, defineMessages } from '@highsea-tv/i18n'
import { QUALITY_CAPS, type QualityCap } from '../prefs/caps.ts'

/** Automatic (the route and the network kind decide), or one of Settings › Playback's caps. */
export type QualityChoice = 'auto' | QualityCap

/** Every choice, in the menu's order: Automatic, Original, then the caps highest first. */
export const QUALITY_CHOICES: readonly QualityChoice[] = [
  'auto',
  ...QUALITY_CAPS.map((c) => c.value),
]

/** The most a stream is sent: its bits a second in Mbit/s and its tallest picture. */
export type Ceiling = { mbps: number; height: number }

/** A cap's ceiling, as the server's `capOf` reads it; none for Original. */
export function capCeiling(cap: QualityCap): Ceiling | null {
  const c = QUALITY_CAPS.find((x) => x.value === cap)
  return c?.height ? { mbps: Number(c.value), height: c.height } : null
}

/**
 * The choices a play offers. `ceiling` is the most this person is sent where they are: null at
 * home, where everything is offered. Under one, Automatic and the caps at or under it are; the
 * original isn't, since a film's file is above any ceiling it's transcoded under. The current
 * choice always stays, so the original chosen from the failed state's offer shows marked.
 */
export function qualityChoices(
  ceiling: Ceiling | null,
  current: QualityChoice = 'auto',
): QualityChoice[] {
  return QUALITY_CHOICES.filter(
    (c) =>
      c === 'auto' ||
      c === current ||
      ceiling === null ||
      (c !== 'original' && Number(c) <= ceiling.mbps),
  )
}

/**
 * Why a stream is sent as it is, as the decision's reasons name it: drafts the mock sends (HT-155),
 * for part 1a's server to name for real.
 */
export const QUALITY_REASONS = {
  /** Sent under the server's ceiling, away from home. */
  away: 'quality.away',
  /** Sent under the lower ceiling on mobile data. */
  mobile: 'quality.mobile',
  /** Sent as the person chose in the player. */
  chosen: 'quality.chosen',
  /** Played from a lighter version of the film than the one picked, away from home. */
  lighter: 'version.lighter',
} as const

/** What the stream playing now is, for the menu's line. */
export type QualityNow =
  | { kind: 'original'; quality: string | null; lighter: boolean }
  | {
      kind: 'sent'
      height: number
      mbps: number
      why: 'away' | 'mobile' | 'chosen' | null
      lighter: boolean
    }

/** The stream the session sends, from its decision; null before one, or when nothing plays. */
export function qualityNow(
  decision: PlaybackDecision | null | undefined,
  version: Pick<ClientVersion, 'quality' | 'label'> | null,
): QualityNow | null {
  if (!decision || decision.method === 'unplayable') return null
  const has = (code: string) => decision.reasons.some((r) => r.code === code)
  const lighter = has(QUALITY_REASONS.lighter)
  const video = decision.video
  if (video?.action === 'transcode')
    return {
      kind: 'sent',
      height: video.height,
      mbps: Math.round(video.bitrate / 100_000) / 10,
      why: has(QUALITY_REASONS.chosen)
        ? 'chosen'
        : has(QUALITY_REASONS.mobile)
          ? 'mobile'
          : has(QUALITY_REASONS.away)
            ? 'away'
            : null,
      lighter,
    }
  return { kind: 'original', quality: version?.quality ?? version?.label ?? null, lighter }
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
  fromLighter: 'It’s made from a lighter version of this film, which is quicker to send.',
  starting: 'Starting again from here.',
  /** Away from home, when choices are left out. */
  ceiling: 'Away from home, this server sends up to {mbps} Mbit/s.',
  onlyNow: 'Only for this play.',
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
      if (n.kind === 'original')
        return n.lighter
          ? t('nowLighter')
          : n.quality
            ? t('nowOriginal', { quality: n.quality })
            : t('nowOriginalPlain')
      const why = n.why === 'away' ? t('whyAway') : n.why === 'mobile' ? t('whyMobile') : null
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
