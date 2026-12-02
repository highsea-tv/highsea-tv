// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu, prototyped (HT-155; streaming-quality.md › By hand and Part 1b,
// player.md › Quality, waiting for the owner's approval): Automatic, Original and Settings ›
// Playback's caps, only those at or under what this person is sent away from home, the current
// choice marked, what plays now in words, and a link to Settings › Playback. A choice is a new
// session at the same place (ADR 0051), which is Try again's start with the choice in it; the
// failed state offers Play original quality when every transcode is in use (the plan's answer 7).
//
// Only in mock mode for now: the mock answers each session by the choice (its transport's
// setQuality) and the toolbar's Quality says where the stream goes, so a real build has no menu
// until stage 1b builds it, with the choice in the play request and the ceiling from the server.
// The toolbar's Quality menu says where it opens from, both drawn for the owner's review: its own
// button beside Audio and subtitles (`button`), or a group inside that panel (`panel`).
import { playbackOptions } from '@highsea-tv/client/prefs'
import {
  createQualityText,
  type QualityChoice,
  qualityChoices,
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

export type QualityMenu = {
  /** Where it opens from: its own button, or a group in Audio and subtitles. */
  entry: 'button' | 'panel'
  /** Its own panel is open (with `entry` 'button'). */
  open: boolean
  setOpen: (open: boolean) => void
  /** The choices offered, with each one's name. */
  choices: { value: QualityChoice; label: string }[]
  choice: QualityChoice
  /** A new session at the same place, sent as `c`. */
  choose: (c: QualityChoice) => void
  /** What plays now, or that it's starting again. */
  now: string
  /** Away from home, the most this server sends, when choices are left out. */
  ceiling: string | null
  /** Settings › Playback. */
  settings: () => void
  /** The failed state's Play original quality, when every transcode is in use. */
  offer: (() => void) | null
  words: ReturnType<typeof createQualityText>
}

/** The menu for this play, or null outside mock mode, where the player has none yet. */
export function useQualityMenu(p: Playback): QualityMenu | null {
  const locale = useLocale()
  const toolbar = useFrameState()
  const words = useMemo(() => createQualityText(locale, playbackOptions(locale).quality), [locale])
  // for this play: each player starts at Automatic, told to the mock before its first session
  const [choice, setChoice] = useState<QualityChoice>(() => {
    mock?.transport.setQuality('auto')
    return 'auto'
  })
  const [open, setOpen] = useState(false)
  const place = toolbar.quality ?? 'home'
  const { retry } = p
  const retryRef = useRef(retry)
  retryRef.current = retry
  // the toolbar moved the stream (home, away, mobile data): a new session there, at Automatic
  const placed = useRef(place)
  useEffect(() => {
    if (placed.current === place) return
    placed.current = place
    setChoice('auto')
    mock?.transport.setQuality('auto', { switching: true })
    retryRef.current()
  }, [place])

  // a stream that didn't start asks what to do, taking the focus: the menu gives way to it
  const failed = p.state.phase === 'failed'
  useEffect(() => {
    if (failed) setOpen(false)
  }, [failed])

  if (!mock) return null
  const ceiling = mock.ceilingOf(place)
  const choose = (c: QualityChoice) => {
    if (c === choice && p.state.phase !== 'failed') return
    setChoice(c)
    mock?.transport.setQuality(c, { switching: true })
    retry()
  }
  const busy = p.state.phase === 'failed' && p.state.error === TRANSCODE_LIMIT
  const offered = qualityChoices(ceiling, choice)
  return {
    entry: toolbar.qualityEntry ?? 'button',
    open,
    setOpen,
    choices: offered.map((value) => ({ value, label: words.label(value) })),
    choice,
    choose,
    now: words.now(p.session ? qualityNow(p.session.decision, p.version) : null),
    ceiling: ceiling && offered.length < 6 ? words.t('ceiling', { mbps: ceiling.mbps }) : null,
    settings: () => router.push(PLAYBACK_SETTINGS as Href),
    offer: busy && choice !== 'original' ? () => choose('original') : null,
    words,
  }
}
