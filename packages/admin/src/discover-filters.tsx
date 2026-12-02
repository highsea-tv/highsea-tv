'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Discover with Sort apart from its filters (HT-150): a prototype for the owner's review, drawn only
// by the prototypes (`#/admin/discover-filters` and `/shows`); the server's Discover stays as it is
// until the owner says yes. Discover's tabs mixed an order (Trending, Popular) with a filter (Now
// playing, Upcoming, Available are release windows); here Sort only orders, by the search, and a
// Filters panel on the right only narrows: availability (the library's state and the release
// window), release year, rating, genre, cast and crew, then runtime, language and age rating (films)
// or status and network (shows). The filters in force stand over the grid as chips that each
// remove one, with Clear all, and the panel's heading counts them.
//
// How the prototype does it (each call is in the PR's body):
// - every page of TMDB's list is read and the filters and Sort apply on the client, from the
//   result's drafted facets (api-contract's DISCOVER_FACETS, served only by the mock); the built
//   feature would ask TMDB's Discover with them as parameters instead;
// - Sort and every filter live in the address beside `q`, so Back returns to them (./address.ts);
// - while a search is typed, Sort and the filters step back: TMDB's search takes neither
//   (https://developer.themoviedb.org/reference/search-movie), so the results come in its order
//   and the panel says the filters are kept for after;
// - Trending can't be narrowed (TMDB's trending takes no filters,
//   https://developer.themoviedb.org/reference/trending-movies): while a filter is on and Trending is
//   the choice, the titles are by Popular, and a quiet line under the chips says so; the address
//   keeps only the person's own choice (`sort` absent is Trending), so clearing the filters brings
//   Trending back by itself (the owner's answer of 2026-12-01);
// - a compact window has no room beside the grid: a Filters button with the count opens the panel
//   in a sheet; a wider one shows it as a right column beside the grid's, a line between them, and
//   Hide filters folds it away, remembered in this browser;
// - films only have Cast and crew: TMDB's Discover for shows can't ask for people (the owner's
//   answer of 2026-12-01).
import type { DiscoverMovie, DiscoverPerson, DiscoverSeries } from '@highsea-tv/api-contract'
import { LIBRARY_STATES, type LibraryState } from '@highsea-tv/api-contract'
import { useT } from '@highsea-tv/i18n/react'
import type { HighseaClient } from '@highsea-tv/sdk'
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
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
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

/** This page's own place in the prototypes: its films, and its shows at `/shows`. */
export const DISCOVER_FILTERS = '/discover-filters'

export type Kind = 'movies' | 'shows'

/** Orders only: nothing here narrows what's shown. */
export const SORTS = ['trending', 'popular', 'rating', 'newest', 'oldest', 'title'] as const
export type Sort = (typeof SORTS)[number]

const FILM_WINDOWS = ['cinemas', 'upcoming', 'home'] as const
const SHOW_WINDOWS = ['aired', 'unaired'] as const
export const RUNTIMES = ['short', 'feature', 'long'] as const
const STATUSES = ['returning', 'ended'] as const
const RATINGS = ['3', '3.5', '4', '4.5'] as const
/** The US boards' order, for the age ratings the results have. */
const AGE_ORDER = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'NR']

/** Days after release a film is out to watch at home, the mock's stand-in for TMDB's digital date. */
const HOME_AFTER_DAYS = 45
const DAY_MS = 86_400_000

/** One result, as the filters and Sort read it, whichever kind. */
export type Title<T = unknown> = {
  key: string
  title: string
  year: number | null
  /** The release's or first air's time; null when TMDB has none. */
  date: number | null
  rating: number
  votes: number
  genres: string[]
  state: LibraryState
  language: string | null
  certification: string | null
  people: DiscoverPerson[]
  runtime: number | null
  status: 'returning' | 'ended' | null
  network: string | null
  /** Where TMDB's list put it: Trending's order. */
  order: number
  item: T
}

const ofMovie = (m: DiscoverMovie, order: number): Title<DiscoverMovie> => ({
  key: String(m.id),
  title: m.title,
  year: m.year,
  date: m.releaseDate ? Date.parse(m.releaseDate) : null,
  rating: m.rating,
  votes: m.voteCount,
  genres: m.genres,
  state: m.libraryState,
  language: m.originalLanguage ?? null,
  certification: m.certification ?? null,
  people: m.people ?? [],
  runtime: m.runtimeMinutes,
  status: null,
  network: null,
  order,
  item: m,
})

const ofShow = (x: DiscoverSeries, order: number): Title<DiscoverSeries> => ({
  key: x.id,
  title: x.title,
  year: x.year,
  date: Date.UTC(x.year, 0, 1),
  rating: x.rating,
  votes: x.voteCount ?? 0,
  genres: x.genres,
  state: x.libraryState,
  language: x.originalLanguage ?? null,
  certification: null,
  people: [],
  runtime: null,
  status: x.status ?? null,
  network: x.network,
  order,
  item: x,
})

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
  age: string[]
  status: string[]
  network: string
}

const genreKey = (g: string) => g.toLowerCase()

const releaseOf = (t: Title, kind: Kind, now: number) => {
  if (kind === 'shows')
    return t.year !== null && t.year <= new Date(now).getUTCFullYear() ? 'aired' : 'unaired'
  if (t.date === null || t.date > now) return 'upcoming'
  return now - t.date < HOME_AFTER_DAYS * DAY_MS ? 'cinemas' : 'home'
}

const runtimeOf = (minutes: number | null) =>
  minutes === null ? null : minutes < 40 ? 'short' : minutes <= 120 ? 'feature' : 'long'

const yearOf = (v: string) => (/^\d{4}$/.test(v) ? Number(v) : null)

/**
 * Whether a title passes every filter: one value of a section's list, and every section. A filter
 * the kind hasn't (people, runtime and age for shows; status and network for films) is left out, as
 * its chip is, so one carried in the address can't narrow unseen.
 */
export function passes(t: Title, f: Filters, kind: Kind, now: number): boolean {
  const films = kind === 'movies'
  const from = yearOf(f.from)
  const to = yearOf(f.to)
  const ids = new Set(t.people.map((p) => String(p.id)))
  const genres = new Set(t.genres.map(genreKey))
  return (
    (f.library.length === 0 || f.library.includes(t.state)) &&
    (f.release.length === 0 || f.release.includes(releaseOf(t, kind, now))) &&
    (from === null || (t.year !== null && t.year >= from)) &&
    (to === null || (t.year !== null && t.year <= to)) &&
    (!f.rating || t.rating >= Number(f.rating)) &&
    (f.genres.length === 0 || f.genres.some((g) => genres.has(g))) &&
    // several people: the titles with all of them (TMDB's `with_people` joined by commas)
    (!films || f.people.every((id) => ids.has(id))) &&
    (!films || f.runtime.length === 0 || f.runtime.includes(runtimeOf(t.runtime) ?? '')) &&
    (!f.language || t.language === f.language) &&
    (!films || f.age.length === 0 || f.age.includes(t.certification ?? '')) &&
    (films || f.status.length === 0 || f.status.includes(t.status ?? '')) &&
    (films || !f.network || t.network === f.network)
  )
}

const by =
  <K extends number | string>(key: (t: Title) => K | null, descending: boolean) =>
  (a: Title, b: Title) => {
    const x = key(a)
    const y = key(b)
    if (x === y) return a.order - b.order
    if (x === null) return 1
    if (y === null) return -1
    const d = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
    return descending ? -d : d
  }

/** The titles in Sort's order; Trending keeps TMDB's. */
export function sorted<T extends Title>(titles: T[], sort: Sort): T[] {
  const order: Record<Sort, (a: Title, b: Title) => number> = {
    trending: (a, b) => a.order - b.order,
    popular: by((t) => t.votes, true),
    rating: by((t) => t.rating, true),
    newest: by((t) => t.date, true),
    oldest: by((t) => t.date, false),
    title: by((t) => t.title, false),
  }
  return [...titles].sort(order[sort])
}

/**
 * The order the titles come in: the choice, but Popular for Trending while a filter is on, since
 * TMDB's trending list takes no filters. Never written to the address: clearing the filters brings
 * Trending back.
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
  const [age, setAge] = useAddressParam<string>('age', '')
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
    age: list(age),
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
    age: (v: string[]) => setAge(join(v)),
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
      setAge,
      setStatus,
      setNetwork,
    ])
      f('')
  }
  return { sort, setSort, filters, set, clear }
}

const toggle = (values: string[], v: string) =>
  values.includes(v) ? values.filter((x) => x !== v) : [...values, v]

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

const fetchMovies = (query: string) => (c: HighseaClient, page: number) =>
  c.movies.discover({ query: query ? { query, page } : { list: 'trending', page } })
const fetchShows = (query: string) => (c: HighseaClient, page: number) =>
  c.series.discover({ query: query ? { query, page } : { list: 'trending', page } })

/** The most of TMDB's pages read for the filters: the trending week's list is about this long. */
const PAGES_READ = 25

/** The next page is asked for once one comes: the filters read every page, not just those drawn. */
function useEveryPage<T>(pages: DiscoverPages<T>) {
  const read = pages.query.status === 'success' ? pages.query.data.length : -1
  useEffect(() => {
    if (read < 0 || pages.done || pages.loading || pages.error || read >= PAGES_READ * 20) return
    pages.more()
  }, [read, pages])
  return pages
}

type Page = { query: string; setQuery: (q: string) => void; deferred: string }

function useQuery(): Page {
  const [query, setQuery] = useAddressParam<string>('q', '')
  return { query, setQuery, deferred: useDeferredValue(query.trim()) }
}

function MoviesPage() {
  const q = useQuery()
  const pages = useEveryPage(
    useDiscoverPages<DiscoverMovie>(
      `discover-filters:movies:${q.deferred ? `q:${q.deferred}` : 'all'}`,
      fetchMovies(q.deferred),
      (m) => String(m.id),
      ['movies.updated'],
    ),
  )
  return <FiltersPage kind="movies" page={q} pages={pages} />
}

function ShowsPage() {
  const q = useQuery()
  const pages = useEveryPage(
    useDiscoverPages<DiscoverSeries>(
      `discover-filters:shows:${q.deferred ? `q:${q.deferred}` : 'all'}`,
      fetchShows(q.deferred),
      (x) => x.id,
      SHOWS_TOPICS,
    ),
  )
  return <FiltersPage kind="shows" page={q} pages={pages} />
}

function FiltersPage({
  kind,
  page: { query, setQuery, deferred },
  pages: typed,
}: {
  kind: Kind
  page: Page
  pages: DiscoverPages<DiscoverMovie> | DiscoverPages<DiscoverSeries>
}) {
  const pages = typed as DiscoverPages<DiscoverMovie | DiscoverSeries>
  const t = useT(messages)
  const m = useT(movieMessages)
  const sh = useT(showMessages)
  const compact = useFormFactor().widthClass === 'compact'
  const searching = deferred !== ''
  const { sort, setSort, filters, set, clear } = useFilters()
  const [panelShown, showPanel] = useStoredPanel()
  const [sheet, openSheet] = useState(false)
  const [addingMovie, setAddingMovie] = useState<DiscoverMovie[]>([])
  const [addingShow, setAddingShow] = useState<DiscoverSeries | null>(null)

  const now = Date.now()
  const all = useMemo(
    () =>
      (pages.query.data ?? []).map((x, i) =>
        kind === 'movies' ? ofMovie(x as DiscoverMovie, i) : ofShow(x as DiscoverSeries, i),
      ),
    [pages.query.data, kind],
  )
  const chips = useChips(kind, filters, set, all)
  const count = chips.length
  const order = sortInForce(sort, count > 0)
  const shown = searching
    ? all
    : sorted(
        all.filter((x) => passes(x, filters, kind, now)),
        order,
      )
  const panel = (
    <Panel
      kind={kind}
      all={all}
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
      {() =>
        shown.length === 0 ? (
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
            items={shown}
            pages={{ ...pages, more: () => {} } as unknown as DiscoverPages<Title>}
            keyOf={(x) => x.key}
            label={
              searching
                ? kind === 'movies'
                  ? m('results', { query: deferred })
                  : sh('discover.results', { query: deferred })
                : t('gridLabel', { kind: t(`kind.${kind}`), sort: t(`sort.${order}`) })
            }
            render={(x) =>
              kind === 'movies' ? (
                <MovieResult movie={x.item as DiscoverMovie} onAdd={(mv) => setAddingMovie([mv])} />
              ) : (
                <ShowResult show={x.item as DiscoverSeries} onAdd={setAddingShow} />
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

/** The filters in force as chips, each removing its own value, in the panel's order. */
function useChips(kind: Kind, f: Filters, set: Setters, all: Title[]) {
  const t = useT(messages)
  const names = languageNames()
  const peopleById = new Map(all.flatMap((x) => x.people).map((p) => [String(p.id), p]))
  const genreNames = new Map(all.flatMap((x) => x.genres).map((g) => [genreKey(g), g]))
  const chip = (key: string, text: string, onRemove: () => void) => ({
    key,
    text,
    removeLabel: t('remove', { name: text }),
    onRemove,
  })
  const years = yearText(t, f.from, f.to)
  return [
    ...f.library.map((v) =>
      chip(`have:${v}`, t(`library.${v}` as 'library.missing'), () =>
        set.library(toggle(f.library, v)),
      ),
    ),
    ...f.release.map((v) =>
      chip(`release:${v}`, t(`release.${v}` as 'release.home'), () =>
        set.release(toggle(f.release, v)),
      ),
    ),
    ...(years ? [chip('years', years, () => set.years('', ''))] : []),
    ...(f.rating
      ? [chip('rating', t('rating.chip', { stars: f.rating }), () => set.rating(''))]
      : []),
    ...f.genres.map((g) =>
      chip(`genre:${g}`, genreNames.get(g) ?? g, () => set.genres(toggle(f.genres, g))),
    ),
    ...(kind === 'movies'
      ? f.people.map((id) =>
          chip(`person:${id}`, peopleById.get(id)?.name ?? id, () =>
            set.people(toggle(f.people, id)),
          ),
        )
      : []),
    ...(kind === 'movies'
      ? f.runtime.map((v) =>
          chip(`runtime:${v}`, t(`runtime.${v}` as 'runtime.long'), () =>
            set.runtime(toggle(f.runtime, v)),
          ),
        )
      : []),
    ...(f.language ? [chip('lang', names(f.language), () => set.language(''))] : []),
    ...(kind === 'movies'
      ? f.age.map((v) => chip(`age:${v}`, v, () => set.age(toggle(f.age, v))))
      : []),
    ...(kind === 'shows'
      ? f.status.map((v) =>
          chip(`status:${v}`, t(`status.${v}` as 'status.ended'), () =>
            set.status(toggle(f.status, v)),
          ),
        )
      : []),
    ...(kind === 'shows' && f.network ? [chip('network', f.network, () => set.network(''))] : []),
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

/** A language's name in English, by its ISO 639-1 code ("fr": French); the code if it has none. */
function languageNames() {
  const names = new Intl.DisplayNames(['en'], { type: 'language' })
  return (code: string) => {
    try {
      return code === 'zxx' ? 'No language' : (names.of(code) ?? code)
    } catch {
      return code
    }
  }
}

/** Each value once, by how many results have it, then by name. */
const valuesOf = (values: (string | null)[]) => {
  const n = new Map<string, number>()
  for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1)
  return [...n.keys()].sort((a, b) => a.localeCompare(b))
}

function Panel({
  kind,
  all,
  filters: f,
  set,
  searching,
  count,
  onClear,
  inSheet,
}: {
  kind: Kind
  all: Title[]
  filters: Filters
  set: Setters
  searching: boolean
  count: number
  onClear: () => void
  inSheet: boolean
}) {
  const t = useT(messages)
  const [who, setWho] = useState('')
  const names = languageNames()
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

  // the people in these titles, each once, with how many titles they're in
  const people = new Map<string, { p: DiscoverPerson; titles: number }>()
  for (const x of all)
    for (const p of x.people) {
      const k = String(p.id)
      const had = people.get(k)
      people.set(k, { p, titles: (had?.titles ?? 0) + 1 })
    }
  const asPicked = ({ p, titles }: { p: DiscoverPerson; titles: number }): PickedPerson => ({
    id: String(p.id),
    name: p.name,
    photo: p.photo,
    detail: t('peopleDetail', { department: p.department, count: titles }),
  })
  const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const q = fold(who.trim())
  const matches = q
    ? [...people.values()]
        .filter(({ p }) => !f.people.includes(String(p.id)) && fold(p.name).includes(q))
        .sort((a, b) => b.titles - a.titles || a.p.name.localeCompare(b.p.name))
        .slice(0, 8)
        .map(asPicked)
    : []
  const picked = f.people.flatMap((id) => {
    const x = people.get(id)
    return x ? [asPicked(x)] : []
  })

  const genres = new Map<string, string>()
  for (const x of all)
    for (const g of x.genres) if (!genres.has(genreKey(g))) genres.set(genreKey(g), g)
  const genreList = [...genres].sort((a, b) => a[1].localeCompare(b[1]))
  const languages = valuesOf(all.map((x) => x.language))
  const ages = valuesOf(all.map((x) => x.certification)).sort(
    (a, b) => AGE_ORDER.indexOf(a) - AGE_ORDER.indexOf(b),
  )
  const networks = valuesOf(all.map((x) => x.network))
  const windows = kind === 'movies' ? FILM_WINDOWS : SHOW_WINDOWS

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
              onCheckedChange={() => set.release(toggle(f.release, v))}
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
          {genreList.map(([k, name]) => (
            <Chip
              key={k}
              size="sm"
              selected={f.genres.includes(k)}
              onPress={() => set.genres(toggle(f.genres, k))}
            >
              {name}
            </Chip>
          ))}
        </FilterGroup>
      </FilterSection>

      {kind === 'movies' ? (
        <FilterSection title={t('people')} detail={n(f.people)}>
          <PeoplePicker
            label={t('peopleSearch')}
            placeholder={t('peoplePlaceholder')}
            query={who}
            onQueryChange={setWho}
            matches={matches}
            picked={picked}
            onPick={(p) => {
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
      ) : null}

      {kind === 'movies' ? (
        <FilterSection
          title={t('more')}
          detail={n([...f.runtime, ...f.age, ...(f.language ? [f.language] : [])])}
          defaultOpen={false}
        >
          <FilterGroup label={t('runtime')}>
            {RUNTIMES.map((v) => (
              <Chip
                key={v}
                size="sm"
                selected={f.runtime.includes(v)}
                onPress={() => set.runtime(toggle(f.runtime, v))}
              >
                {t(`runtime.${v}`)}
              </Chip>
            ))}
          </FilterGroup>
          <OneSelect
            label={t('language')}
            any={t('language.any')}
            value={f.language}
            onChange={set.language}
            options={languages.map((c) => ({ value: c, label: names(c) }))}
          />
          <FilterGroup label={t('age')}>
            {ages.map((v) => (
              <Chip
                key={v}
                size="sm"
                selected={f.age.includes(v)}
                onPress={() => set.age(toggle(f.age, v))}
              >
                {v}
              </Chip>
            ))}
          </FilterGroup>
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
          <OneSelect
            label={t('network')}
            any={t('network.any')}
            value={f.network}
            onChange={set.network}
            options={networks.map((v) => ({ value: v, label: v }))}
          />
          <OneSelect
            label={t('language')}
            any={t('language.any')}
            value={f.language}
            onChange={set.language}
            options={languages.map((c) => ({ value: c, label: names(c) }))}
          />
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
