// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu (streaming-quality.md › By hand and Part 1b; player.md › The Quality
// menu), prototyped in HT-155, approved by the owner on 2026-12-02 and built in HT-158: Automatic,
// Original and Settings › Playback's caps, as the session offers them (away from home only those
// at or under the server's ceiling, none the film is already under), the current choice marked,
// what plays now in words, and a link to Settings › Playback. A choice is a new session at the
// same place (ADR 0051): the engine's start with the choice in the play request, holding the last
// frame where the platform can. When every transcode is in use, the failed state offers Play
// original quality (the plan's answer 7), which the server sends past the ceiling then.
//
// It opens from its own Quality button (the owner's answer 1): a right panel with a pointer, a
// sheet on touch, a side dialog on the TV.
import type { PlayQuality } from '@highsea-tv/api-contract'
import { playbackOptions } from '@highsea-tv/client/prefs'
import {
  createQualityText,
  QUALITY_CHOICES,
  type QualityChoice,
  qualityNow,
} from '@highsea-tv/client/quality'
import { useLocale } from '@highsea-tv/i18n/react'
import { type Playback, TRANSCODE_LIMIT } from '@highsea-tv/native/playback'
import { type Href, router } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrameState } from '../frame-channel.ts'
import { mock } from '../transport.ts'

/** Settings › Playback, where the person's lasting quality at home and away is. */
const PLAYBACK_SETTINGS = '/settings?section=playback'

/** What a play said nothing about yet offers: Automatic, and the original when it's asked for. */
const UNSAID: PlayQuality = { choice: 'auto', offered: ['auto'], ceilingMbps: null, original: true }

export type QualityMenu = {
  /** Its panel, sheet or dialog is open. */
  open: boolean
  setOpen: (open: boolean) => void
  /** The choices offered, with each one's name. */
  choices: { value: QualityChoice; label: string }[]
  choice: QualityChoice
  /** A new session at the same place, sent as `c`. */
  choose: (c: QualityChoice) => void
  /** What plays now, or that it's starting again. */
  now: string
  /** Away from home, the most this server sends. */
  ceiling: string | null
  /** Settings › Playback. */
  settings: () => void
  /** The failed state's Play original quality, when every transcode is in use. */
  offer: (() => void) | null
  words: ReturnType<typeof createQualityText>
}

/**
 * The menu for this play, once a session has said what it offers; before the first, none. The
 * last session's offer is kept while the next one starts, so the menu stays as it was.
 */
export function useQualityMenu(p: Playback): QualityMenu | null {
  const locale = useLocale()
  const words = useMemo(() => createQualityText(locale, playbackOptions(locale).quality), [locale])
  const [open, setOpen] = useState(false)
  const last = useRef<Playback['session']>(null)
  if (p.session) last.current = p.session

  // in mock mode the toolbar's Quality moves the stream (home, away, mobile data, busy): a new
  // session there, at Automatic, as the prototype's player did (HT-155)
  const place = useFrameState().quality
  const placed = useRef(place)
  const restart = useRef(() => {})
  restart.current = () => (p.quality === 'auto' ? p.retry() : p.setQuality('auto'))
  useEffect(() => {
    if (!mock || placed.current === place) return
    placed.current = place
    restart.current()
  }, [place])

  // a stream that didn't start asks what to do, taking the focus: the menu gives way to it
  const failed = p.state.phase === 'failed'
  useEffect(() => {
    if (failed) setOpen(false)
  }, [failed])

  // the original holds no transcode's slot: offered when it plays as it is here. A play refused
  // before any session (the mock's full house) has said nothing, and offers it
  const busy = failed && p.state.error === TRANSCODE_LIMIT
  const offered = last.current?.quality ?? (busy ? UNSAID : null)
  if (!offered) return null
  // marked: what the session says it was sent as (Original that went as a transcode is
  // Automatic's), and while the next starts, what it asks for
  const choice = p.session?.quality.choice ?? p.quality
  const choose = (c: QualityChoice) => {
    // the same choice again only starts again after a failure, as Try again does
    if (c === choice) {
      if (failed) p.retry()
      return
    }
    // asked for already but sent as another (Original while a slot was free): ask again
    if (c === p.quality) p.retry()
    else p.setQuality(c)
  }
  const choices = QUALITY_CHOICES.filter((c) => c === choice || offered.offered.includes(c))
  return {
    open,
    setOpen,
    choices: choices.map((value) => ({ value, label: words.label(value) })),
    choice,
    choose,
    now: words.now(p.session ? qualityNow(p.session, p.version) : null),
    ceiling:
      offered.ceilingMbps !== null ? words.t('ceiling', { mbps: offered.ceilingMbps }) : null,
    settings: () => router.push(PLAYBACK_SETTINGS as Href),
    offer: busy && choice !== 'original' && offered.original ? () => choose('original') : null,
    words,
  }
}
