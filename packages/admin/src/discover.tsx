'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// A4 Discover's films (docs/product/movies.md#discover-a4): the page Discover's films and shows
// share (./discover-filters.tsx: Sort, the Filters panel, the search, the grid that reads TMDB's
// pages as it scrolls) asking films' route, with each film's card. A poster opens the movie's page,
// the same page whether it's in the library or not (ADR 0014, by TMDB id). Add opens the add dialog.
// Drawn with the library's native renderer since D2 (one-client-platform-d.md).
import type { DiscoverMovie } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import { Poster, tokens } from '@highsea-tv/ui/native'
import { useState } from 'react'
import { View } from 'react-native'
import { AddMovieDialog } from './add-dialog.tsx'
import { DiscoverPage } from './discover-filters.tsx'
import { discover as messages } from './discover-messages.ts'
import { moviePath } from './media-links.ts'
import { PosterCaption, TitleMark } from './media-sections.tsx'

/** Library changes flip a result's In library badge in place. */
const LIVE = ['movies.updated']

const idOf = (m: DiscoverMovie) => String(m.id)

/** A film's card in Discover's grid. */
export function MovieResult({
  movie: m,
  onAdd,
}: {
  movie: DiscoverMovie
  onAdd: (m: DiscoverMovie) => void
}) {
  const t = useT(messages)
  return (
    <View style={{ gap: tokens.space['2'] }}>
      <View>
        <Poster
          title={m.title}
          src={m.art.poster ?? undefined}
          href={moviePath(m.id)}
          showTitle
          titleSize="ui"
        />
        <PosterCaption year={m.year} rating={m.rating} />
      </View>
      <TitleMark
        state={m.libraryState}
        href={moviePath(m.id)}
        title={m.title}
        add={{
          text: t('add'),
          label: t('add.label', { title: m.title }),
          onPress: () => onAdd(m),
        }}
      />
    </View>
  )
}

/** `/discover`. */
export function Discover() {
  const [adding, setAdding] = useState<DiscoverMovie[]>([])
  return (
    <DiscoverPage<DiscoverMovie>
      kind="movies"
      ask={(c, query) => c.movies.discover({ query })}
      keyOf={idOf}
      live={LIVE}
      render={(m) => <MovieResult movie={m} onAdd={(x) => setAdding([x])} />}
    >
      <AddMovieDialog movies={adding} onOpenChange={(o) => !o && setAdding([])} />
    </DiscoverPage>
  )
}
