'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Discover's shows (docs/product/shows.md#discover): the page Discover's films and shows share
// (./discover-filters.tsx) asking shows' route, with each show's card, at `/discover/shows` beside
// films' (one-client-platform-d.md, answer 5). A poster opens the show's page, in the library or
// not (HT-147, as a film's does); Add a show for the rest. Drawn only when the server serves shows
// (serves.tsx).
import type { DiscoverSeries } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import { Poster, tokens } from '@highsea-tv/ui/native'
import { useState } from 'react'
import { View } from 'react-native'
import { AddShowDialog } from './add-show-dialog.tsx'
import { DiscoverPage } from './discover-filters.tsx'
import { PosterCaption, TitleMark } from './media-sections.tsx'
import { Served } from './serves.tsx'
import { showPath } from './show-data.ts'
import { SHOWS_TOPICS } from './shows-library.tsx'
import { shows as messages } from './shows-messages.ts'

const idOf = (s: DiscoverSeries) => s.id

/** `/discover/shows`. */
export function DiscoverShows() {
  const [adding, setAdding] = useState<DiscoverSeries | null>(null)
  return (
    <Served source="shows">
      <DiscoverPage<DiscoverSeries>
        kind="shows"
        ask={(c, query) => c.series.discover({ query })}
        keyOf={idOf}
        live={SHOWS_TOPICS}
        render={(s) => <ShowResult show={s} onAdd={setAdding} />}
      >
        <AddShowDialog show={adding} onOpenChange={(o) => !o && setAdding(null)} />
      </DiscoverPage>
    </Served>
  )
}

/** A show's card in Discover's grid. */
export function ShowResult({
  show: s,
  onAdd,
}: {
  show: DiscoverSeries
  onAdd: (s: DiscoverSeries) => void
}) {
  const t = useT(messages)
  return (
    <View style={{ gap: tokens.space['2'] }}>
      <View>
        <Poster
          title={s.title}
          src={s.art.poster}
          // every show opens its page, added or not, as a film does (HT-147, ADR 0014)
          href={showPath(s.id)}
          showTitle
          titleSize="ui"
        />
        <PosterCaption year={s.year} rating={s.rating} />
      </View>
      <TitleMark
        state={s.libraryState}
        href={showPath(s.id)}
        title={s.title}
        add={{
          text: t('discover.add'),
          label: t('discover.addLabel', { title: s.title }),
          onPress: () => onAdd(s),
        }}
      />
    </View>
  )
}
