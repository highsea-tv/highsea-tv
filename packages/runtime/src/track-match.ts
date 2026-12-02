// SPDX-License-Identifier: AGPL-3.0-only
// The person's sound and subtitle carried from one version of a title to another, by what they are
// rather than by id: a track's id is its file's (`{fileId}:{index}`, or a sidecar's), so it never
// names another version's track. Away from home the server weighs a title's versions (the
// streaming-quality plan's answer 5); each is judged with the tracks that match the person's, and a
// version with none for a chosen track isn't weighed (the coordinator's review of 2026-12-02).
import type { AudioInfo } from '@highsea-tv/media/shared'
import { isTextSubtitle } from '@highsea-tv/stream/decision'
import { toLanguageCode } from '@highsea-tv/subtitles/shared'

const COMMENTARY = /commentary|kommentar|commentaire|comentario/i

/** Whether a track's title says it's a commentary. */
export const isCommentary = (title: string | null | undefined) => COMMENTARY.test(title ?? '')

/** What a sound track is, for finding its match in another version. */
export const audioFacts = (a: AudioInfo) => ({
  language: toLanguageCode(a.language) ?? '',
  commentary: isCommentary(a.title),
  codec: a.codec,
  channels: a.channels,
})

/**
 * The track in `tracks` that is `want`: the same language and the same kind (commentary or not),
 * then, among those, the same codec, the same channels, the default, in that order. Null when none
 * is the same track.
 */
export function matchAudio(want: AudioInfo, tracks: AudioInfo[]): number | null {
  const w = audioFacts(want)
  const same = tracks.filter((t) => {
    const f = audioFacts(t)
    return f.language === w.language && f.commentary === w.commentary
  })
  const score = (t: AudioInfo) =>
    (t.codec === w.codec ? 4 : 0) + (t.channels === w.channels ? 2 : 0) + (t.default ? 1 : 0)
  return [...same].sort((a, b) => score(b) - score(a))[0]?.index ?? null
}

/** A subtitle as matching sees it: the client's track, with whether its title says commentary. */
export type SubtitleFacts = {
  id: string
  language: string
  forced: boolean
  hi: boolean
  format: string
  commentary: boolean
}

/**
 * The subtitle in `tracks` that is `want`: the same language, forced or not, for the hard of hearing
 * or not, commentary or not. Among those, the same format first, then text, which is sent as it is
 * rather than burned in. Null when none is the same subtitle.
 */
export function matchSubtitle(want: SubtitleFacts, tracks: SubtitleFacts[]): string | null {
  const same = tracks.filter(
    (t) =>
      t.language === want.language &&
      t.forced === want.forced &&
      t.hi === want.hi &&
      t.commentary === want.commentary,
  )
  const score = (t: SubtitleFacts) =>
    (t.format === want.format ? 2 : 0) + (isTextSubtitle(t.format) ? 1 : 0)
  return [...same].sort((a, b) => score(b) - score(a))[0]?.id ?? null
}
