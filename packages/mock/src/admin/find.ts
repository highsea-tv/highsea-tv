// SPDX-License-Identifier: AGPL-3.0-only
// The palette's shows, artists and albums (`library.find`), from the lists the Shows and Music
// areas already answer, matched and ranked by packages/media's own rules.
import { LIBRARY_FIND_LIMIT, type LibraryMatch } from '@highsea-tv/api-contract'
import { matchScore, rankByMatch } from '@highsea-tv/media/search'
import type { Answers } from './kit.ts'

type Lists = {
  series: Pick<NonNullable<Answers['series']>, 'list'>
  musicLibrary: Pick<NonNullable<Answers['musicLibrary']>, 'artists' | 'albums'>
}

export function findAnswers(lists: Lists): Answers {
  return {
    library: {
      find: async (req, ctx) => {
        const q = req.query.query.trim()
        if (!q) return []
        const input = req as never
        const [shows, artists, albums] = await Promise.all([
          lists.series.list?.(input, ctx) ?? [],
          lists.musicLibrary.artists?.(input, ctx) ?? [],
          lists.musicLibrary.albums?.(input, ctx) ?? [],
        ])
        const best = (rows: LibraryMatch[]) =>
          rankByMatch(
            rows.filter((r) => matchScore(r.title, q) > 0),
            (r) => matchScore(r.title, q),
          ).slice(0, LIBRARY_FIND_LIMIT)
        return [
          ...best(
            shows.map((s) => ({
              kind: 'show',
              id: s.id,
              title: s.title,
              year: s.year,
              artist: null,
              art: s.art.poster || null,
            })),
          ),
          ...best(
            artists.map((a) => ({
              kind: 'artist',
              id: a.id,
              title: a.name,
              year: null,
              artist: null,
              art: a.photo,
            })),
          ),
          ...best(
            albums.map((a) => ({
              kind: 'album',
              id: a.id,
              title: a.title,
              year: a.year,
              artist: a.artist.name,
              art: a.cover,
            })),
          ),
        ]
      },
    },
  }
}
