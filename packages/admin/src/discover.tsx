'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// A4 Discover's films (docs/product/movies.md#discover-a4): the page Discover's films and shows
// share (./discover-filters.tsx: Sort, the Filters panel, the search, the grid that reads TMDB's
// pages as it scrolls) asking films' route, with each film's card. A poster opens the movie's page,
// the same page whether it's in the library or not (ADR 0014, by TMDB id). Add opens the add dialog.
// Drawn with the library's native renderer since D2 (one-client-platform-d.md).
import type { DiscoverMovie } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import { line } from '@highsea-tv/tokens'
import {
  alpha,
  BulkAction,
  BulkBar,
  Poster,
  SelectBox,
  type Selection,
  tokens,
  useSelection,
  useTheme,
} from '@highsea-tv/ui/native'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { AddMovieDialog } from './add-dialog.tsx'
import { DiscoverPage } from './discover-filters.tsx'
import { discover as messages } from './discover-messages.ts'
import { moviePath } from './media-links.ts'
import { PosterCaption, TitleMark } from './media-sections.tsx'
import { useDraft } from './serves.tsx'

/** Library changes flip a result's In library badge in place. */
const LIVE = ['movies.updated']

const idOf = (m: DiscoverMovie) => String(m.id)
/** Discover's grid reads TMDB's pages as it scrolls: no order to run a range along. */
const NO_ORDER: number[] = []

/** A film's card in Discover's grid. */
export function MovieResult({
  movie: m,
  onAdd,
  selection,
}: {
  movie: DiscoverMovie
  onAdd: (m: DiscoverMovie) => void
  /**
   * The round's select-and-add (HT-167): a box over the poster's corner of each film not yet added,
   * and the poster outlined once it's picked (the owner's answer 5 of 2026-12-02).
   */
  selection?: Selection<number>
}) {
  const t = useT(messages)
  const theme = useTheme()
  const pickable = selection && m.libraryState === 'not-added'
  const picked = pickable && selection.has(m.id)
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
        {picked ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              aspectRatio: 2 / 3,
              borderRadius: tokens.radius.poster * theme.u,
              borderWidth: line.thick,
              borderColor: theme.colors.accent,
            }}
          />
        ) : null}
        {pickable ? (
          <View
            style={{
              position: 'absolute',
              top: tokens.space['2'],
              left: tokens.space['2'],
              padding: tokens.space['1'],
              borderRadius: tokens.radius.xs,
              backgroundColor: alpha(theme.colors.bg, 0.72),
            }}
          >
            <SelectBox selection={selection} id={m.id} label={t('select', { title: m.title })} />
          </View>
        ) : null}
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
  const t = useT(messages)
  const [adding, setAdding] = useState<DiscoverMovie[]>([])
  // the round (HT-167): cards picked, then one folder, profile and monitoring for all
  const draft = useDraft('library-in-bulk')
  const selection = useSelection<number>({ order: NO_ORDER, total: 0 })
  const seen = useRef(new Map<number, DiscoverMovie>())
  const bar = draft ? (
    <BulkBar selection={selection} label={t('bulk')} counted={(n) => t('selected', { count: n })}>
      <BulkAction
        icon="add"
        onPress={() => setAdding(selection.ids.flatMap((id) => seen.current.get(id) ?? []))}
      >
        {t('addMany', { count: selection.count })}
      </BulkAction>
    </BulkBar>
  ) : null
  return (
    <DiscoverPage<DiscoverMovie>
      kind="movies"
      ask={(c, query) => c.movies.discover({ query })}
      keyOf={idOf}
      live={LIVE}
      bar={bar}
      render={(m) => {
        seen.current.set(m.id, m)
        return (
          <MovieResult
            movie={m}
            onAdd={(x) => setAdding([x])}
            selection={draft ? selection : undefined}
          />
        )
      }}
    >
      <AddMovieDialog
        movies={adding}
        onOpenChange={(o) => {
          if (o) return
          // closed, added or not: the picks are done with
          if (adding.length > 1) selection.clear()
          setAdding([])
        }}
      />
    </DiscoverPage>
  )
}
