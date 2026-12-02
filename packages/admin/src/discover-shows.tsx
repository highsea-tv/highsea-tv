'use client'
import type { DiscoverSeries } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import type { HighseaClient } from '@highsea-tv/sdk'
// SPDX-License-Identifier: AGPL-3.0-only
// Discover's shows (docs/product/shows.md#discover), moved from the prototype with D3 of the one
// client platform (one-client-platform-d.md, answer 5): a Movies and Shows choice beside the
// search, and `/discover/shows` with TMDB's trending shows until you type, then results; with HT-148
// Trending and Available (an episode aired) are tabs, as films' lists are. A poster opens the
// show's page, in the library or not (HT-147, as a film's does); Add a show for the rest. Drawn
// only when the server serves shows
// (serves.tsx). TMDB's pages come one at a time into the libraries' windowed grid, as films' do
// (HT-115, ./discover-grid.tsx).
import { admin } from '@highsea-tv/tokens'
import {
  EmptyState,
  Poster,
  SearchField,
  SegmentedControl,
  Tabs,
  Text,
  tokens,
} from '@highsea-tv/ui/native'
import { type ReactNode, useDeferredValue, useState } from 'react'
import { View } from 'react-native'
import { AddShowDialog } from './add-show-dialog.tsx'
import { useAddressParam } from './address.ts'
import { DiscoverGrid } from './discover-grid.tsx'
import { useDiscoverPages } from './discover-pages.ts'
import { Loadable, PosterSkeletons } from './loadable.tsx'
import { PosterCaption, TitleMark } from './media-sections.tsx'
import { useRouter } from './navigation.tsx'
import { Served, useServes } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import { showPath } from './show-data.ts'
import { SHOWS_TOPICS } from './shows-library.tsx'
import { shows as messages } from './shows-messages.ts'

type Kind = 'movies' | 'shows'

/** Movies or Shows, beside Discover's search: nothing while the server serves only films. */
export function FindKind({
  value,
  base = '/discover',
}: {
  value: Kind
  /** Where films are: shows are at its `/shows` (the drafted filters' page's own, HT-150). */
  base?: string
}) {
  const t = useT(messages)
  const router = useRouter()
  const shows = useServes('shows')
  if (!shows) return null
  return (
    <SegmentedControl
      aria-label={t('find')}
      value={value}
      onValueChange={(v) => v !== value && router.push(v === 'shows' ? `${base}/shows` : base)}
      options={[
        { value: 'movies', label: t('find.movies'), icon: 'movie' },
        { value: 'shows', label: t('find.shows'), icon: 'tv' },
      ]}
    />
  )
}

/** The row Discover's choice and search share, wrapping on a narrow window. */
export function FindRow({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: tokens.space['3'],
      }}
    >
      {children}
    </View>
  )
}

/** `/discover/shows`. */
export function DiscoverShows() {
  return (
    <Served source="shows">
      <Page />
    </Served>
  )
}

/** The tabs, each the route's filters (HT-152): Available is Aired; Trending is the default. */
const TABS = { trending: {}, available: { release: 'aired' } } as const
const LISTS = Object.keys(TABS) as (keyof typeof TABS)[]
type List = keyof typeof TABS

const fetchPage = (list: List, query: string) => (c: HighseaClient, page: number) =>
  c.series.discover({ query: query ? { query, page } : { ...TABS[list], page } })

const idOf = (s: DiscoverSeries) => s.id

function Page() {
  const t = useT(messages)
  const [query, setQuery] = useAddressParam<string>('q', '')
  // the tab, in the address as films' is (`?list=`), so Back returns to it (HT-148)
  const [list, setList] = useAddressParam<List>('list', 'trending', LISTS)
  const deferred = useDeferredValue(query.trim())
  const pages = useDiscoverPages(
    `discover-shows:${deferred ? `q:${deferred}` : list}`,
    fetchPage(list, deferred),
    idOf,
    SHOWS_TOPICS,
  )
  const [adding, setAdding] = useState<DiscoverSeries | null>(null)
  const listLabel = t(`discover.list.${list}`)

  const results = (
    <Loadable query={pages.query} what={t('discover.what')} skeleton={<PosterSkeletons />}>
      {(shows) =>
        shows.length === 0 ? (
          deferred ? (
            <EmptyState icon="search" title={t('discover.nothing', { query: deferred })}>
              {t('discover.queryBody')}
            </EmptyState>
          ) : (
            <EmptyState
              icon="discover"
              title={t(list === 'available' ? 'discover.emptyAvailable' : 'discover.empty')}
            >
              {t('discover.emptyBody')}
            </EmptyState>
          )
        ) : (
          <DiscoverGrid
            items={shows}
            pages={pages}
            keyOf={idOf}
            label={deferred ? t('discover.results', { query: deferred }) : listLabel}
            render={(s) => <ShowResult show={s} onAdd={setAdding} />}
          />
        )
      }
    </Loadable>
  )

  return (
    <AdminPage title={t('discover.title')} description={t('discover.description')}>
      <FindRow>
        <FindKind value="shows" />
        <View style={SEARCH}>
          <SearchField
            label={t('discover.search')}
            value={query}
            onChangeText={setQuery}
            placeholder={t('discover.placeholder')}
            spellCheck={false}
            autoCorrect={false}
          />
        </View>
      </FindRow>
      {deferred ? (
        <>
          <Text variant="title" role="heading" aria-level={2}>
            {t('discover.results', { query: deferred })}
          </Text>
          {results}
        </>
      ) : (
        // Trending and Available as tabs, drawn as films' are (HT-148)
        <View style={{ gap: tokens.space['5'] }}>
          <Tabs
            aria-label={t('discover.lists')}
            value={list}
            onValueChange={(v) => setList(v as List)}
            options={LISTS.map((l) => ({ value: l, label: t(`discover.list.${l}`) }))}
          />
          {results}
        </View>
      )}
      <AddShowDialog show={adding} onOpenChange={(o) => !o && setAdding(null)} />
    </AdminPage>
  )
}

/** A show's card in Discover's grid (and the drafted filters' page's, HT-150). */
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

/**
 * The search beside the choice: it takes the rest of the row up to the web's max-w-xl (576), and
 * a row of its own below 256 (the prototype's basis-64).
 */
export const SEARCH = {
  flexGrow: 1,
  flexBasis: admin.search.basis,
  minWidth: 0,
  maxWidth: admin.search.maxWidth,
} as const
