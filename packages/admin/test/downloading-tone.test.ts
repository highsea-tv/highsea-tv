// SPDX-License-Identifier: AGPL-3.0-only
// Every badge that says a title, an episode or a release is on its way is the owner's purple,
// `incoming`, not the accent (HT-149); a download's bar stays the accent, as it moves. The
// screens' modules load after dom.ts has stood react-native-web in, as the other screens' tests do.
import './dom.ts'
import { describe, expect, test } from 'bun:test'

describe('Downloading is purple', () => {
  test('a film, an episode, a download and a title’s library mark', async () => {
    const { movieStatus } = await import('../src/media-links.ts')
    const { episodeStatus } = await import('../src/show-data.ts')
    const { torrentTone } = await import('../src/downloads-status.ts')
    const { LIBRARY_MARK } = await import('../src/media-sections.tsx')
    expect(movieStatus.downloading.tone).toBe('incoming')
    expect(episodeStatus.downloading.tone).toBe('incoming')
    expect(torrentTone.downloading).toEqual({ tone: 'incoming', bar: 'accent' })
    expect(LIBRARY_MARK.downloading.tone).toBe('incoming')
  })
})
