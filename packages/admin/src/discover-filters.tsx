'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Discover with Sort apart from its filters (HT-150): a prototype for the owner's review, drawn only
// by the prototypes (`#/admin/discover-filters` and `/shows`); the server's Discover keeps its tabs
// until F2 redraws it (docs/plans/discover-filters.md). Sort only orders, and a Filters panel on the
// right only narrows: availability (the library's state and the release window), release year,
// rating, genre, cast and crew, then runtime and language (films) or status, network and language
// (shows). The filters in force stand over the grid as chips that each remove one, with Clear all,
// and the panel's heading counts them.
//
// How the prototype does it (each call is in HT-150's and HT-152's PR bodies):
// - since HT-152 Sort and the filters go to Discover's routes, which answer them as TMDB's Discover
//   does (the mock answers the same way, packages/mock/src/admin/discover.ts): the page draws what
//   comes, reading on with `nextPage`; the panel's genres and languages are the options route's,
//   Cast and crew is TMDB's person search, and Network the network search, with a quiet line while
//   the server hasn't fetched TMDB's list yet (the toolbar's Networks);
// - Sort and every filter live in the address beside `q`, so Back returns to them (./address.ts);
//   genres, people and the network by TMDB's ids;
// - while a search is typed, Sort and the filters step back: TMDB's search takes neither
//   (https://developer.themoviedb.org/reference/search-movie), so the results come in its order
//   and the panel says the filters are kept for after;
// - Trending can't be narrowed (TMDB's trending takes no filters,
//   https://developer.themoviedb.org/reference/trending-movies): while a filter is on the answer is
//   by Popular (`sortInForce`) and a quiet line under the chips says so; the address keeps only the
//   person's own choice (`sort` absent is Trending), so clearing the filters brings Trending back by
//   itself (the owner's answer of 2026-12-01);
// - films' release window and runtime are one at a time, as the route takes them (a second choice
//   replaces the first); F2 draws them as such;
// - a compact window has no room beside the grid: a Filters button with the count opens the panel
//   in a sheet; a wider one shows it as a right column beside the grid's, a line between them, and
//   Hide filters folds it away, remembered in this browser;
// - films only have Cast and crew: TMDB's Discover for shows can't ask for people (the owner's
//   answer of 2026-12-01). No Age rating (the owner's answer of 2026-12-02).
import type {
  DiscoverMovie,
  DiscoverOptions,
  DiscoverPerson,
  DiscoverSeries,
} from '@highsea-tv/api-contract'
import { LIBRARY_STATES } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import type { HighseaClient } from '@highsea-tv/sdk'
import { useQuery } from '@highsea-tv/sdk/react'
import { admin, line } from '@highsea-tv/tokens'
import {
  ActiveFilters,
  Button,
  Checkbox,
  Chip,
  EmptyState,
  FilterGroup,
  FilterPanel,
  FilterSection,
  PeoplePicker,
  type PickedPerson,
  RangeField,
  ScrollView,
  SearchField,
  Select,
  Sheet,
  Text,
  tokens,
  useFormFactor,
  useTheme,
} from '@highsea-tv/ui/native'
import { type ReactNode, useDeferredValue, useEffect, useState, useSyncExternalStore } from 'react'
import { useWindowDimensions, View, type ViewStyle } from 'react-native'
import { AddMovieDialog } from './add-dialog.tsx'
import { AddShowDialog } from './add-show-dialog.tsx'
import { useAddressParam } from './address.ts'
import { MovieResult } from './discover.tsx'
import { discoverFilters as messages } from './discover-filters-messages.ts'
import { DiscoverGrid } from './discover-grid.tsx'
import { discover as movieMessages } from './discover-messages.ts'
import { type DiscoverPages, useDiscoverPages } from './discover-pages.ts'
import { FindKind, FindRow, SEARCH, ShowResult } from './discover-shows.tsx'
import { Loadable, PosterSkeletons } from './loadable.tsx'
import { Served } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import { SHOWS_TOPICS } from './shows-library.tsx'
import { shows as showMessages } from './shows-messages.ts'

const s = tokens.space

/** The page's path; `/shows` beside it for shows. */
export const DISCOVER_FILTERS = '/discover-filters'

export type Kind = 'movies' | 'shows'

/** Sort's choices, as the routes take them (api-contract's DISCOVER_SORTS). */
export const SORTS = ['trending', 'popular', 'rating', 'newest', 'oldest', 'title'] as const
export type Sort = (typeof SORTS)[number]

const FILM_WINDOWS = ['cinemas', 'upcoming', 'home'] as const
const SHOW_WINDOWS = ['aired', 'unaired'] as const
export const RUNTIMES = ['short', 'feature', 'long'] as const
const STATUSES = ['returning', 'ended'] as const
const RATINGS = ['3', '3.5', '4', '4.5'] as const

/** The filters, as the address keeps them: a list is its values joined by commas. */
export type Filters = {
  library: string[]
  release: string[]
  from: string
  to: string
  rating: string
  genres: string[]
  people: string[]
  runtime: string[]
  language: string
  status: string[]
  network: string
}

const yearOf = (v: string) => (/^\d{4}$/.test(v) ? Number(v) : null)
const isId = (v: string) => /^\d{1,9}$/.test(v)
const among =
  <T extends string>(values: readonly T[]) =>
  (v: string): v is T =>
    values.includes(v as T)

/**
 * What the route is asked, from the address's filters: only what the kind has and the route takes,
 * so a filter carried in the address that the kind hasn't (people for shows, status for films)
 * never narrows unseen, and a value the route wouldn't take is left out.
 */
export function paramsOf(kind: Kind, sort: Sort, f: Filters): Record<string, string | number> {
  const q: Record<string, string | number> = {}
  const put = (k: string, v: string | number | null | undefined) => {
    if (v !== null && v !== undefined && v !== '') q[k] = v
  }
  if (sort !== 'trending') put('sort', sort)
  put('have', f.library.filter(among(LIBRARY_STATES)).join(','))
  put('from', yearOf(f.from))
  put('to', yearOf(f.to))
  put(
    'rating',
    RATINGS.find((r) => r === f.rating),
  )
  put('genre', f.genres.filter(isId).slice(0, 20).join(','))
  put('lang', /^[a-z]{2}$/.test(f.language) ? f.language : null)
  if (kind === 'movies') {
    put('release', f.release.find(among(FILM_WINDOWS)))
    put('people', f.people.filter(isId).slice(0, 20).join(','))
    put('runtime', f.runtime.find(among(RUNTIMES)))
  } else {
    put('release', f.release.filter(among(SHOW_WINDOWS)).join(','))
    put('status', f.status.filter(among(STATUSES)).join(','))
    put('network', isId(f.network) ? Number(f.network) : null)
  }
  return q
}

/**
 * The order the titles come in: the choice, but Popular for Trending while a filter is on, since
 * TMDB's trending list takes no filters. Never written to the address: clearing the filters brings
 * Trending back. The answer says it too (`sortInForce`); this draws Sort before it comes.
 */
export const sortInForce = (sort: Sort, filtering: boolean): Sort =>
  filtering && sort === 'trending' ? 'popular' : sort

/** Whether the filters' panel is shown beside the grid, remembered per browser. */
const PANEL_KEY = 'highsea:discover-filters-panel'
const panelListeners = new Set<() => void>()
/** For this page's life when storage is blocked (a private window, cleared site data). */
let unstoredPanel = true

function readPanel(): boolean {
  try {
    return localStorage.getItem(PANEL_KEY) !== 'hidden'
  } catch {
    return unstoredPanel
  }
}

/** As the libraries' stored view (./library.tsx): shown on the server and at hydration. */
function useStoredPanel(): [boolean, (shown: boolean) => void] {
  const value = useSyncExternalStore(
    (l) => {
      panelListeners.add(l)
      return () => panelListeners.delete(l)
    },
    readPanel,
    () => true,
  )
  return [
    value,
    (shown) => {
      unstoredPanel = shown
      try {
        localStorage.setItem(PANEL_KEY, shown ? 'shown' : 'hidden')
      } catch {}
      for (const l of panelListeners) l()
    },
  ]
}

const list = (v: string) => (v ? v.split(',') : [])
const join = (v: string[]) => v.join(',')

/** Sort and every filter, each in the address beside `q`. */
function useFilters() {
  const [sort, setSort] = useAddressParam<Sort>('sort', 'trending', SORTS)
  const [library, setLibrary] = useAddressParam<string>('have', '')
  const [release, setRelease] = useAddressParam<string>('release', '')
  const [from, setFrom] = useAddressParam<string>('from', '')
  const [to, setTo] = useAddressParam<string>('to', '')
  const [rating, setRating] = useAddressParam<string>('rating', '')
  const [genres, setGenres] = useAddressParam<string>('genre', '')
  const [people, setPeople] = useAddressParam<string>('people', '')
  const [runtime, setRuntime] = useAddressParam<string>('runtime', '')
  const [language, setLanguage] = useAddressParam<string>('lang', '')
  const [status, setStatus] = useAddressParam<string>('status', '')
  const [network, setNetwork] = useAddressParam<string>('network', '')
  const filters: Filters = {
    library: list(library),
    release: list(release),
    from,
    to,
    rating,
    genres: list(genres),
    people: list(people),
    runtime: list(runtime),
    language,
    status: list(status),
    network,
  }
  const set = {
    library: (v: string[]) => setLibrary(join(v)),
    release: (v: string[]) => setRelease(join(v)),
    years: (a: string, b: string) => {
      setFrom(a)
      setTo(b)
    },
    rating: setRating,
    genres: (v: string[]) => setGenres(join(v)),
    people: (v: string[]) => setPeople(join(v)),
    runtime: (v: string[]) => setRuntime(join(v)),
    language: setLanguage,
    status: (v: string[]) => setStatus(join(v)),
    network: setNetwork,
  }
  const clear = () => {
    for (const f of [
      setLibrary,
      setRelease,
      setFrom,
      setTo,
      setRating,
      setGenres,
      setPeople,
      setRuntime,
      setLanguage,
      setStatus,
      setNetwork,
    ])
      f('')
  }
  return { sort, setSort, filters, set, clear }
}

const toggle = (values: string[], v: string) =>
  values.includes(v) ? values.filter((x) => x !== v) : [...values, v]
/** One at a time: a second choice replaces the first, the same again clears it. */
const one = (values: string[], v: string) => (values.includes(v) ? [] : [v])

/** `/discover-filters`: films. */
export function DiscoverFilters() {
  return <MoviesPage />
}

/** `/discover-filters/shows`: shows, when the server serves them. */
export function DiscoverFiltersShows() {
  return (
    <Served source="shows">
      <ShowsPage />
    </Served>
  )
}

type Params = Record<string, string | number>

const fetchMovies = (query: string, params: Params) => (c: HighseaClient, page: number) =>
  c.movies.discover({ query: query ? { query, page } : { ...params, page } })
const fetchShows = (query: string, params: Params) => (c: HighseaClient, page: number) =>
  c.series.discover({ query: query ? { query, page } : { ...params, page } })

/**
 * An answer the library's state filtered to nothing, with more to read, asks for the next: F2 draws
 * Keep looking instead (docs/plans/discover-filters.md).
 */
function useReadOnWhileEmpty<T>(pages: DiscoverPages<T>) {
  const none = pages.query.status === 'success' && pages.query.data.length === 0
  useEffect(() => {
    if (none && !pages.done && !pages.loading && !pages.error) pages.more()
  }, [none, pages])
  return pages
}

type Search = { query: string; setQuery: (q: string) => void; deferred: string }

function useSearch(): Search {
  const [query, setQuery] = useAddressParam<string>('q', '')
  return { query, setQuery, deferred: useDeferredValue(query.trim()) }
}

type Chosen = ReturnType<typeof useFilters>

/**
 * The route's parameters and the pages' key, for the search or the filters. The page reads its
 * address once, here, and hands it down: each `useAddressParam` keeps its own state.
 */
function asked(kind: Kind, deferred: string, { sort, filters }: Chosen) {
  const params = paramsOf(kind, sort, filters)
  const query = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  ).toString()
  return { params, key: `discover-filters:${kind}:${deferred ? `q:${deferred}` : query}` }
}

function MoviesPage() {
  const q = useSearch()
  const chosen = useFilters()
  const { params, key } = asked('movies', q.deferred, chosen)
  const pages = useReadOnWhileEmpty(
    useDiscoverPages<DiscoverMovie>(key, fetchMovies(q.deferred, params), (m) => String(m.id), [
      'movies.updated',
    ]),
  )
  return <FiltersPage kind="movies" page={q} chosen={chosen} pages={pages} />
}

function ShowsPage() {
  const q = useSearch()
  const chosen = useFilters()
  const { params, key } = asked('shows', q.deferred, chosen)
  const pages = useReadOnWhileEmpty(
    useDiscoverPages<DiscoverSeries>(
      key,
      fetchShows(q.deferred, params),
      (x) => x.id,
      SHOWS_TOPICS,
    ),
  )
  return <FiltersPage kind="shows" page={q} chosen={chosen} pages={pages} />
}

/** The kind's genres and languages, from the options route. */
function useOptions(kind: Kind) {
  return useQuery<DiscoverOptions>(`discover-options:${kind}`, (c) =>
    kind === 'movies' ? c.movies.discoverOptions() : c.series.discoverOptions(),
  )
}

/** People picked this visit, by id, so a chip names them (the address keeps only the id). */
const knownPeople = new Map<string, DiscoverPerson>()

function FiltersPage({
  kind,
  page: { query, setQuery, deferred },
  chosen: { sort, setSort, filters, set, clear },
  pages: typed,
}: {
  kind: Kind
  page: Search
  chosen: Chosen
  pages: DiscoverPages<DiscoverMovie> | DiscoverPages<DiscoverSeries>
}) {
  const pages = typed as DiscoverPages<DiscoverMovie | DiscoverSeries>
  const t = useT(messages)
  const m = useT(movieMessages)
  const sh = useT(showMessages)
  const compact = useFormFactor().widthClass === 'compact'
  const searching = deferred !== ''
  const [panelShown, showPanel] = useStoredPanel()
  const [sheet, openSheet] = useState(false)
  const [addingMovie, setAddingMovie] = useState<DiscoverMovie[]>([])
  const [addingShow, setAddingShow] = useState<DiscoverSeries | null>(null)
  const options = useOptions(kind)

  const chips = useChips(kind, filters, set, options.data ?? null)
  const count = chips.length
  const order = sortInForce(sort, count > 0)
  const shown = pages.query.data ?? []
  const panel = (
    <Panel
      kind={kind}
      options={options.data ?? null}
      filters={filters}
      set={set}
      searching={searching}
      count={count}
      onClear={clear}
      inSheet={compact}
    />
  )

  const sortSelect = (
    <View style={{ width: admin.selectWidth }}>
      <Select
        value={order}
        onValueChange={(v) => setSort(v as Sort)}
        aria-label={t('sortBy')}
        disabled={searching}
        // Trending can't be narrowed: while a filter is on it can't be chosen
        options={SORTS.map((k) => ({
          value: k,
          label: t(`sort.${k}`),
          disabled: k === 'trending' && count > 0,
        }))}
      />
    </View>
  )

  const grid = (
    <Loadable
      query={pages.query}
      what={kind === 'movies' ? m('what') : sh('discover.what')}
      skeleton={<PosterSkeletons />}
    >
      {(items) =>
        items.length === 0 ? (
          searching ? (
            <EmptyState
              icon="search"
              title={
                kind === 'movies'
                  ? m('empty.query', { query: deferred })
                  : sh('discover.nothing', { query: deferred })
              }
            >
              {kind === 'movies' ? m('empty.queryBody') : sh('discover.queryBody')}
            </EmptyState>
          ) : pages.done || pages.error ? (
            <EmptyState
              icon="filter"
              title={t('empty.title')}
              action={count > 0 ? <Button onPress={clear}>{t('empty.clear')}</Button> : undefined}
            >
              {t('empty.body')}
            </EmptyState>
          ) : (
            <PosterSkeletons />
          )
        ) : (
          <DiscoverGrid
            items={items}
            pages={pages}
            keyOf={(x) => String(x.id)}
            label={
              searching
                ? kind === 'movies'
                  ? m('results', { query: deferred })
                  : sh('discover.results', { query: deferred })
                : t('gridLabel', { kind: t(`kind.${kind}`), sort: t(`sort.${order}`) })
            }
            render={(x) =>
              kind === 'movies' ? (
                <MovieResult movie={x as DiscoverMovie} onAdd={(mv) => setAddingMovie([mv])} />
              ) : (
                <ShowResult show={x as DiscoverSeries} onAdd={setAddingShow} />
              )
            }
          />
        )
      }
    </Loadable>
  )

  // over the grid: the search's heading, or the filters in force and why the order changed
  const above = searching ? (
    <Text variant="title" role="heading" aria-level={2}>
      {kind === 'movies'
        ? m('results', { query: deferred })
        : sh('discover.results', { query: deferred })}
    </Text>
  ) : count > 0 ? (
    <View style={{ gap: s['2'] }}>
      <ActiveFilters
        label={t('inForce')}
        items={chips}
        clearLabel={t('clearAll')}
        onClear={clear}
      />
      {sort === 'trending' ? (
        <Text variant="caption" color="text-3">
          {t('trendingFiltered')}
        </Text>
      ) : null}
    </View>
  ) : null

  return (
    <AdminPage
      title={kind === 'movies' ? m('title') : sh('discover.title')}
      description={kind === 'movies' ? m('description') : sh('discover.description')}
    >
      <FindRow>
        <FindKind value={kind} base={DISCOVER_FILTERS} />
        <View style={SEARCH}>
          <SearchField
            label={kind === 'movies' ? m('search') : sh('discover.search')}
            value={query}
            onChangeText={setQuery}
            placeholder={kind === 'movies' ? m('placeholder') : sh('discover.placeholder')}
            spellCheck={false}
            autoCorrect={false}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'] }}>
          {sortSelect}
          {compact ? (
            <Button icon="filter" hasPopup="dialog" onPress={() => openSheet(true)}>
              {count > 0 ? t('filtersCount', { count }) : t('filters')}
            </Button>
          ) : (
            <Button
              variant="ghost"
              icon="filter"
              accessibilityState={{ expanded: panelShown }}
              onPress={() => showPanel(!panelShown)}
            >
              {panelShown ? t('hideFilters') : t('showFilters')}
            </Button>
          )}
        </View>
      </FindRow>
      {compact ? (
        <>
          {above}
          {grid}
          <Sheet
            open={sheet}
            onClose={() => openSheet(false)}
            title={t('filters')}
            // from the right, where the wide window's panel stands
            side="right"
            footer={
              <Button variant="primary" onPress={() => openSheet(false)}>
                {t('showResults', { count: shown.length })}
              </Button>
            }
          >
            {panel}
          </Sheet>
        </>
      ) : (
        // two columns from one line: the chips and the grid fill the left, the panel stands on the
        // right with a line between, so with few titles the grid's room still reads as its own
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          <View style={{ flex: 1, minWidth: 0, gap: s['5'] }}>
            {above}
            {grid}
          </View>
          {panelShown ? <SidePanel>{panel}</SidePanel> : null}
        </View>
      )}
      <AddMovieDialog movies={addingMovie} onOpenChange={(o) => !o && setAddingMovie([])} />
      <AddShowDialog show={addingShow} onOpenChange={(o) => !o && setAddingShow(null)} />
    </AdminPage>
  )
}

/** Room between the panel's content and its scroll bar, so no field or chevron touches it. */
const SCROLL_INSET = s['6']

/** `position: sticky`, which React Native's style types don't name (./library-grid.tsx's). */
const STICKY = { position: 'sticky', top: s['4'] } as unknown as ViewStyle

/**
 * The panel's column on the right of the grid's: as tall as the grid, with a line between them, the
 * panel held in view as the page scrolls and scrolling on its own.
 */
function SidePanel({ children }: { children: ReactNode }) {
  const height = useWindowDimensions().height
  const { colors } = useTheme()
  return (
    <View
      style={{
        // the panel's own width, plus the line's gap on the left and the scroll bar's on the right
        width: admin.discoverFilters.panel + SCROLL_INSET + s['6'],
        flexShrink: 0,
        marginLeft: s['6'],
        paddingLeft: s['6'],
        borderLeftWidth: line.thin,
        borderColor: colors.line,
      }}
    >
      <View style={STICKY}>
        <ScrollView
          style={{ maxHeight: height - s['16'] }}
          contentContainerStyle={{ paddingRight: SCROLL_INSET }}
        >
          {children}
        </ScrollView>
      </View>
    </View>
  )
}

type Setters = ReturnType<typeof useFilters>['set']

/** The network the address names, by the network search's `id`. */
function useNetworkName(kind: Kind, id: string) {
  const asked = kind === 'shows' && isId(id)
  const found = useQuery(`discover-network:${asked ? id : ''}`, (c) =>
    asked
      ? c.series.discoverNetworks({ query: { id: Number(id) } })
      : Promise.resolve({ items: [], source: 'tmdb' as const }),
  )
  return found.data?.items[0]?.name ?? null
}

/** The filters in force as chips, each removing its own value, in the panel's order. */
function useChips(kind: Kind, f: Filters, set: Setters, options: DiscoverOptions | null) {
  const t = useT(messages)
  const names = languageNames(options)
  const genreNames = new Map((options?.genres ?? []).map((g) => [String(g.id), g.name]))
  const network = useNetworkName(kind, f.network)
  const chip = (key: string, text: string, onRemove: () => void) => ({
    key,
    text,
    removeLabel: t('remove', { name: text }),
    onRemove,
  })
  const params = paramsOf(kind, 'trending', f)
  const years = yearText(t, f.from, f.to)
  const films = kind === 'movies'
  return [
    ...f.library
      .filter(among(LIBRARY_STATES))
      .map((v) => chip(`have:${v}`, t(`library.${v}`), () => set.library(toggle(f.library, v)))),
    ...String(params.release ?? '')
      .split(',')
      .filter(Boolean)
      .map((v) =>
        chip(`release:${v}`, t(`release.${v}` as 'release.home'), () =>
          set.release(toggle(f.release, v)),
        ),
      ),
    ...(years ? [chip('years', years, () => set.years('', ''))] : []),
    ...(params.rating
      ? [chip('rating', t('rating.chip', { stars: f.rating }), () => set.rating(''))]
      : []),
    ...f.genres
      .filter(isId)
      .map((g) =>
        chip(`genre:${g}`, genreNames.get(g) ?? g, () => set.genres(toggle(f.genres, g))),
      ),
    ...(films
      ? f.people
          .filter(isId)
          .map((id) =>
            chip(`person:${id}`, knownPeople.get(id)?.name ?? id, () =>
              set.people(toggle(f.people, id)),
            ),
          )
      : []),
    ...(films && params.runtime
      ? [
          chip(`runtime:${params.runtime}`, t(`runtime.${params.runtime}` as 'runtime.long'), () =>
            set.runtime([]),
          ),
        ]
      : []),
    ...(params.lang ? [chip('lang', names(f.language), () => set.language(''))] : []),
    ...(!films
      ? f.status
          .filter(among(STATUSES))
          .map((v) => chip(`status:${v}`, t(`status.${v}`), () => set.status(toggle(f.status, v))))
      : []),
    ...(!films && params.network
      ? [chip('network', network ?? f.network, () => set.network(''))]
      : []),
  ]
}

function yearText(t: ReturnType<typeof useT<typeof messages>>, from: string, to: string) {
  const a = yearOf(from)
  const b = yearOf(to)
  if (a !== null && b !== null) return a === b ? String(a) : t('yearRange', { from: a, to: b })
  if (a !== null) return t('yearFromOnly', { from: a })
  if (b !== null) return t('yearToOnly', { to: b })
  return null
}

/** A language's name: TMDB's, from the options, else English's by its ISO 639-1 code. */
function languageNames(options: DiscoverOptions | null) {
  const tmdb = new Map((options?.languages ?? []).map((l) => [l.code, l.name]))
  const names = new Intl.DisplayNames(['en'], { type: 'language' })
  return (code: string) => {
    const known = tmdb.get(code)
    if (known) return known
    try {
      return names.of(code) ?? code
    } catch {
      return code
    }
  }
}

/** Cast and crew: TMDB's person search, each with their department and titles. */
function PeopleSection({ f, set }: { f: Filters; set: Setters }) {
  const t = useT(messages)
  const [who, setWho] = useState('')
  const asked = useDeferredValue(who.trim())
  const found = useQuery(`discover-people:${asked}`, (c) =>
    asked.length >= 2
      ? c.movies.discoverPeople({ query: { query: asked } })
      : Promise.resolve({ items: [] as DiscoverPerson[] }),
  )
  const asPicked = (p: DiscoverPerson): PickedPerson => ({
    id: String(p.id),
    name: p.name,
    photo: p.photo,
    detail: p.knownFor.length
      ? t('peopleDetail', { department: p.department, titles: p.knownFor.join(', ') })
      : p.department,
  })
  const matches = (found.data?.items ?? [])
    .filter((p) => !f.people.includes(String(p.id)))
    .slice(0, 8)
    .map(asPicked)
  const picked = f.people.filter(isId).map((id) => {
    const p = knownPeople.get(id)
    return p ? asPicked(p) : { id, name: id, photo: null, detail: '' }
  })
  return (
    <FilterSection
      title={t('people')}
      detail={f.people.length ? String(f.people.length) : undefined}
    >
      <PeoplePicker
        label={t('peopleSearch')}
        placeholder={t('peoplePlaceholder')}
        query={who}
        onQueryChange={setWho}
        matches={matches}
        picked={picked}
        onPick={(p) => {
          const person = found.data?.items.find((x) => String(x.id) === p.id)
          if (person) knownPeople.set(p.id, person)
          set.people([...f.people, p.id])
          setWho('')
        }}
        onRemove={(p) => set.people(toggle(f.people, p.id))}
        matchesLabel={t('peopleMatches', { query: who.trim() })}
        noMatches={t('peopleNone')}
        removeLabel={(p) => t('remove', { name: p.name })}
        pickLabel={(p) => t('peoplePick', { name: p.name, detail: p.detail })}
      />
      {f.people.length > 1 ? (
        <Text variant="caption" color="text-3">
          {t('peopleAll')}
        </Text>
      ) : null}
    </FilterSection>
  )
}

/**
 * Network: the network search's first 20 (the library's shows' first), and the one the address
 * names; a quiet line while the server hasn't fetched TMDB's list yet.
 */
function NetworkSelect({ f, set }: { f: Filters; set: Setters }) {
  const t = useT(messages)
  const found = useQuery('discover-networks:', (c) => c.series.discoverNetworks({ query: {} }))
  const current = useNetworkName('shows', f.network)
  const items = found.data?.items ?? []
  const options = [
    ...items.map((n) => ({ value: String(n.id), label: n.name })),
    ...(current && !items.some((n) => String(n.id) === f.network)
      ? [{ value: f.network, label: current }]
      : []),
  ]
  return (
    <View style={{ gap: s['2'] }}>
      <OneSelect
        label={t('network')}
        any={t('network.any')}
        value={isId(f.network) ? f.network : ''}
        onChange={set.network}
        options={options}
      />
      {found.data?.source === 'library' ? (
        <Text variant="caption" color="text-3">
          {t('networksLater')}
        </Text>
      ) : null}
    </View>
  )
}

function Panel({
  kind,
  options,
  filters: f,
  set,
  searching,
  count,
  onClear,
  inSheet,
}: {
  kind: Kind
  options: DiscoverOptions | null
  filters: Filters
  set: Setters
  searching: boolean
  count: number
  onClear: () => void
  inSheet: boolean
}) {
  const t = useT(messages)
  const thisYear = new Date().getUTCFullYear()

  if (searching)
    return (
      <FilterPanel
        title={t('filters')}
        count={count}
        countLabel={t('filtersOn', { count })}
        clearLabel={t('clearAll')}
        onClear={onClear}
        hideHeader={inSheet}
      >
        <View style={{ gap: s['1'], paddingVertical: s['3'] }}>
          <Text variant="caption" color="text-2">
            {t('searching')}
          </Text>
          {count > 0 ? (
            <Text variant="caption" color="text-3">
              {t('searchingKept', { count })}
            </Text>
          ) : null}
        </View>
      </FilterPanel>
    )

  const films = kind === 'movies'
  const genres = options?.genres ?? []
  const languages = (options?.languages ?? []).map((l) => ({ value: l.code, label: l.name }))
  const windows = films ? FILM_WINDOWS : SHOW_WINDOWS
  const pickWindow = (v: string) => set.release(films ? one(f.release, v) : toggle(f.release, v))

  const decades = [2020, 2010, 2000, 1990]
  const quick: { key: string; label: string; from: string; to: string }[] = [
    { key: 'this', label: t('year.this'), from: String(thisYear), to: String(thisYear) },
    ...decades.map((d) => ({
      key: String(d),
      label: t('year.decade', { decade: d }),
      from: String(d),
      to: String(d + 9),
    })),
    { key: 'before', label: t('year.before', { year: 1950 }), from: '', to: '1949' },
  ]
  const years = yearText(t, f.from, f.to)
  const n = (v: string[]) => (v.length ? String(v.length) : undefined)
  const language = (
    <OneSelect
      label={t('language')}
      any={t('language.any')}
      value={f.language}
      onChange={set.language}
      options={languages}
    />
  )

  return (
    <FilterPanel
      title={t('filters')}
      count={count}
      countLabel={t('filtersOn', { count })}
      clearLabel={t('clearAll')}
      onClear={onClear}
      hideHeader={inSheet}
    >
      <FilterSection title={t('availability')} detail={n([...f.library, ...f.release])}>
        <FilterGroup label={t('library')} row={false}>
          {LIBRARY_STATES.map((v) => (
            <Checkbox
              key={v}
              label={t(`library.${v}`)}
              checked={f.library.includes(v)}
              onCheckedChange={() => set.library(toggle(f.library, v))}
            />
          ))}
        </FilterGroup>
        <FilterGroup label={t('release')} row={false}>
          {windows.map((v) => (
            <Checkbox
              key={v}
              label={t(`release.${v}`)}
              checked={f.release.includes(v)}
              onCheckedChange={() => pickWindow(v)}
            />
          ))}
        </FilterGroup>
      </FilterSection>

      <FilterSection title={t('year')} detail={years ?? undefined}>
        <RangeField
          fromLabel={t('yearFrom')}
          toLabel={t('yearTo')}
          from={f.from}
          to={f.to}
          fromPlaceholder="1900"
          toPlaceholder={String(thisYear + 1)}
          onChange={set.years}
        />
        <FilterGroup>
          {quick.map((x) => {
            const on = f.from === x.from && f.to === x.to
            return (
              <Chip
                key={x.key}
                size="sm"
                selected={on}
                onPress={() => (on ? set.years('', '') : set.years(x.from, x.to))}
              >
                {x.label}
              </Chip>
            )
          })}
        </FilterGroup>
      </FilterSection>

      <FilterSection
        title={t('rating')}
        detail={f.rating ? t('rating.min', { stars: f.rating }) : undefined}
      >
        <View role="radiogroup" aria-label={t('rating')}>
          <FilterGroup>
            <Chip
              size="sm"
              accessibilityRole="radio"
              selected={!f.rating}
              onPress={() => set.rating('')}
            >
              {t('rating.any')}
            </Chip>
            {RATINGS.map((v) => (
              <Chip
                key={v}
                size="sm"
                accessibilityRole="radio"
                accessibilityLabel={t('rating.minLabel', { stars: v })}
                selected={f.rating === v}
                onPress={() => set.rating(v)}
              >
                {t('rating.min', { stars: v })}
              </Chip>
            ))}
          </FilterGroup>
        </View>
      </FilterSection>

      <FilterSection title={t('genre')} detail={n(f.genres)}>
        <FilterGroup>
          {genres.map((g) => (
            <Chip
              key={g.id}
              size="sm"
              selected={f.genres.includes(String(g.id))}
              onPress={() => set.genres(toggle(f.genres, String(g.id)))}
            >
              {g.name}
            </Chip>
          ))}
        </FilterGroup>
      </FilterSection>

      {films ? <PeopleSection f={f} set={set} /> : null}

      {films ? (
        <FilterSection
          title={t('more')}
          detail={n([...f.runtime, ...(f.language ? [f.language] : [])])}
          defaultOpen={false}
        >
          <FilterGroup label={t('runtime')}>
            {RUNTIMES.map((v) => (
              <Chip
                key={v}
                size="sm"
                selected={f.runtime.includes(v)}
                onPress={() => set.runtime(one(f.runtime, v))}
              >
                {t(`runtime.${v}`)}
              </Chip>
            ))}
          </FilterGroup>
          {language}
        </FilterSection>
      ) : (
        <FilterSection
          title={t('more')}
          detail={n([
            ...f.status,
            ...(f.language ? [f.language] : []),
            ...(f.network ? [f.network] : []),
          ])}
          defaultOpen={false}
        >
          <FilterGroup label={t('status')}>
            {STATUSES.map((v) => (
              <Chip
                key={v}
                size="sm"
                selected={f.status.includes(v)}
                onPress={() => set.status(toggle(f.status, v))}
              >
                {t(`status.${v}`)}
              </Chip>
            ))}
          </FilterGroup>
          <NetworkSelect f={f} set={set} />
          {language}
        </FilterSection>
      )}
    </FilterPanel>
  )
}

/** Any, or one value: a language, a network. */
const ANY = '*'

function OneSelect({
  label,
  any,
  value,
  onChange,
  options,
}: {
  label: string
  any: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <View style={{ gap: s['2'] }}>
      <Text variant="caption" color="text-3">
        {label}
      </Text>
      <Select
        value={value || ANY}
        onValueChange={(v) => onChange(v === ANY ? '' : v)}
        aria-label={label}
        options={[{ value: ANY, label: any }, ...options]}
      />
    </View>
  )
}
