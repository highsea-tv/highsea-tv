'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// A4 Discover (docs/product/movies.md#discover-a4, shows.md › Discover): the page films' and shows'
// Discover both draw (./discover.tsx, ./discover-shows.tsx), the prototype the owner approved in
// HT-150 built on the real routes in HT-153 (docs/plans/discover-filters.md, F2). One Sort orders,
// and a Filters panel on the right narrows: availability (the library's state and the release
// window), release year, rating, genre, cast and crew (films), then runtime and language (films) or
// status, network and language (shows). The filters in force stand over the grid as chips that
// each remove one, with Clear all, and the panel's heading counts them.
//
// How it does it (each call is in HT-150's, HT-152's and HT-153's PR bodies):
// - Sort and the filters go to Discover's routes, which ask TMDB's Discover (ADR 0072); the page
//   draws what comes, reading on with `nextPage`. The panel's genres and languages are the options
//   route's, Cast and crew TMDB's person search, Network the server's network search, with a quiet
//   line while the server hasn't fetched TMDB's list yet (the answer's `source`);
// - Sort and every filter live in the address beside `q`, so Back returns to them (./address.ts);
//   genres, people and the network by TMDB's ids. An old `?list=` address (the tabs before HT-153)
//   is rewritten in place to the same titles, history replaced so Back doesn't loop;
// - while a search is typed, Sort and the filters step back: TMDB's search takes neither
//   (https://developer.themoviedb.org/reference/search-movie), so the results come in its order
//   and the panel says the filters are kept for after;
// - Trending can't be narrowed (TMDB's trending takes no filters,
//   https://developer.themoviedb.org/reference/trending-movies): while a filter is on the answer is
//   by Popular and says so (`sortInForce`), and a quiet line under the chips says it too; the
//   address keeps only the person's own choice (`sort` absent is Trending), so clearing the filters
//   brings Trending back by itself (the owner's answer of 2026-12-01);
// - films' release window and runtime are one choice each, since TMDB takes one window's dates and
//   one runtime range (the owner's answers 2 and 3 of 2026-12-02), so they're radios, not checkboxes;
// - an answer the library's state narrowed to nothing, with more to read, reads on by itself a few
//   times, then says how many titles it looked through and offers Keep looking (./discover-pages.ts);
// - a compact window has no room beside the grid: a Filters button with the count opens the panel
//   in a sheet; a wider one shows it as a right column beside the grid's, a line between them, and
//   Hide filters folds it away, remembered in this browser;
// - films only have Cast and crew: TMDB's Discover for shows can't ask for people (the owner's
//   answer of 2026-12-01). No Age rating (the owner's change of 2026-12-02);
// - no TMDB key says so, and links to Settings › General (checkpoint 4, decision 1).
import type { DiscoverOptions, DiscoverPerson } from '@highsea-tv/api-contract'
import { DISCOVER_YEARS, LIBRARY_STATES } from '@highsea-tv/api-contract'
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
  Radio,
  RangeField,
  ScrollView,
  SearchField,
  SegmentedControl,
  Select,
  Sheet,
  Text,
  tokens,
  useFormFactor,
  useTheme,
} from '@highsea-tv/ui/native'
import { type ReactNode, useDeferredValue, useEffect, useState, useSyncExternalStore } from 'react'
import { View, type ViewStyle } from 'react-native'
import { useAddressParam } from './address.ts'
import { discoverFilters as messages } from './discover-filters-messages.ts'
import { DiscoverGrid } from './discover-grid.tsx'
import { discover as movieMessages } from './discover-messages.ts'
import { type Answer, type DiscoverPages, useDiscoverPages } from './discover-pages.ts'
import { Loadable, PosterSkeletons } from './loadable.tsx'
import { shell } from './messages.ts'
import { isNoMetadataKey, METADATA_SETTINGS } from './movie-data.ts'
import { usePathname, useRouter, useSearchParams } from './navigation.tsx'
import { useServes } from './serves.tsx'
import { AdminPage } from './shell.tsx'
import { shows as showMessages } from './shows-messages.ts'

const s = tokens.space

export type Kind = 'movies' | 'shows'

/** Sort's choices, as the routes take them (api-contract's DISCOVER_SORTS). */
export const SORTS = ['trending', 'popular', 'rating', 'newest', 'oldest', 'title'] as const
export type Sort = (typeof SORTS)[number]

export const FILM_WINDOWS = ['cinemas', 'upcoming', 'home'] as const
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

/** A year the routes take (the contract's DISCOVER_YEARS), else nothing: kept as typed, not sent. */
const yearOf = (v: string) => {
  if (!/^\d{4}$/.test(v)) return null
  const y = Number(v)
  return y >= DISCOVER_YEARS.min && y <= DISCOVER_YEARS.max ? y : null
}
const isId = (v: string) => /^\d{1,9}$/.test(v)
/** A TMDB network id, which the shows route takes from 1. */
const isNetwork = (v: string) => isId(v) && Number(v) >= 1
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
    put('network', isNetwork(f.network) ? Number(f.network) : null)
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

/**
 * The tabs before HT-153 (`?list=`), each as the sort and filters that show the same titles
 * (docs/plans/discover-filters.md › Old addresses): Trending is the default, a list no longer known
 * is simply dropped.
 */
export const OLD_LISTS: Record<Kind, Record<string, Record<string, string>>> = {
  movies: {
    trending: {},
    popular: { sort: 'popular' },
    'now-playing': { release: 'cinemas' },
    upcoming: { release: 'upcoming' },
    available: { release: 'home' },
  },
  shows: { trending: {}, available: { release: 'aired' } },
}

/** An address with `?list=` as its sort and filters, the rest (`q`) kept; null without one. */
export function rewriteList(kind: Kind, search: URLSearchParams): string | null {
  const list = search.get('list')
  if (list === null) return null
  const next = new URLSearchParams(search)
  next.delete('list')
  for (const [k, v] of Object.entries(OLD_LISTS[kind][list] ?? {})) if (!next.has(k)) next.set(k, v)
  return next.toString()
}

type Params = Record<string, string | number>

/**
 * Discover for a kind: the route's pages for the search or the sort and filters in the address,
 * each result drawn by `render`; `children` are the page's dialogs (Add). An old `?list=` address
 * is first rewritten in place: the router's replace, so Back doesn't return to it, and the page is
 * drawn once the address holds its filters, so each reads its own from there.
 */
export function DiscoverPage<T>(props: {
  kind: Kind
  /** The route's page, for the search or the sort and filters. */
  ask: (client: HighseaClient, query: Params) => Promise<Answer<T>>
  keyOf: (item: T) => string
  /** The live topics that fetch the pages shown again (the library's state flips in place). */
  live: string[]
  render: (item: T) => ReactNode
  children?: ReactNode
  /** Drawn under the search (HT-167's round): Discover's bar while cards are picked. */
  bar?: ReactNode
}) {
  const search = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const rewritten = rewriteList(props.kind, search)
  useEffect(() => {
    if (rewritten !== null) router.replace(rewritten ? `${pathname}?${rewritten}` : pathname)
  }, [rewritten, pathname, router])
  return rewritten === null ? <Page {...props} /> : null
}

function Page<T>({
  kind,
  ask,
  keyOf,
  live,
  render,
  children,
  bar,
}: Parameters<typeof DiscoverPage<T>>[0]) {
  const q = useSearch()
  const chosen = useFilters()
  const { params, key } = asked(kind, q.deferred, chosen)
  const query = q.deferred
  const pages = useDiscoverPages<T>(
    key,
    (c, page) => ask(c, query ? { query, page } : { ...params, page }),
    keyOf,
    live,
  )
  return (
    <FiltersPage
      kind={kind}
      page={q}
      chosen={chosen}
      pages={pages}
      keyOf={keyOf}
      render={render}
      bar={bar}
    >
      {children}
    </FiltersPage>
  )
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
  return { params, key: `discover:${kind}:${deferred ? `q:${deferred}` : query}` }
}

/** The kind's genres and languages, from the options route. */
function useOptions(kind: Kind) {
  return useQuery<DiscoverOptions>(`discover-options:${kind}`, (c) =>
    kind === 'movies' ? c.movies.discoverOptions() : c.series.discoverOptions(),
  )
}

/** People picked this visit, by id, so a chip names them (the address keeps only the id). */
const knownPeople = new Map<string, DiscoverPerson>()

function FiltersPage<T>({
  kind,
  page: { query, setQuery, deferred },
  chosen: { sort, setSort, filters, set, clear },
  pages,
  keyOf,
  render,
  children,
  bar,
}: {
  kind: Kind
  page: Search
  chosen: Chosen
  pages: DiscoverPages<T>
  keyOf: (item: T) => string
  render: (item: T) => ReactNode
  children?: ReactNode
  bar?: ReactNode
}) {
  const t = useT(messages)
  const m = useT(movieMessages)
  const sh = useT(showMessages)
  const sl = useT(shell)
  const compact = useFormFactor().widthClass === 'compact'
  const searching = deferred !== ''
  const [panelShown, showPanel] = useStoredPanel()
  const [sheet, openSheet] = useState(false)
  const options = useOptions(kind)
  const films = kind === 'movies'

  const chips = useChips(kind, filters, set, options.data ?? null)
  const count = chips.length
  // the server's word once it's come; till then what it will be
  const answered = SORTS.find((x) => x === pages.sortInForce)
  const order = searching ? sort : (answered ?? sortInForce(sort, count > 0))
  const shown = pages.query.data ?? []
  const noKey = pages.query.status === 'error' && isNoMetadataKey(pages.query.error)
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

  // the library's state narrowed the answers read so far to nothing: how far it looked, and on
  const looking =
    pages.stalled !== null ? (
      <Text numeric variant="caption" color="text-3">
        {t('looked', { count: pages.stalled })}
      </Text>
    ) : null
  const keepLooking = (
    <Button size="sm" onPress={pages.keepLooking}>
      {t('keepLooking')}
    </Button>
  )

  const grid = noKey ? (
    <EmptyState
      icon="key"
      title={films ? m('noKey') : sh('discover.noKey')}
      action={<Button href={METADATA_SETTINGS}>{m('noKey.link')}</Button>}
    />
  ) : (
    <Loadable
      query={pages.query}
      what={films ? m('what') : sh('discover.what')}
      skeleton={<PosterSkeletons />}
    >
      {(items) =>
        items.length === 0 ? (
          searching ? (
            <EmptyState
              icon="search"
              title={
                films
                  ? m('empty.query', { query: deferred })
                  : sh('discover.nothing', { query: deferred })
              }
            >
              {films ? m('empty.queryBody') : sh('discover.queryBody')}
            </EmptyState>
          ) : pages.stalled !== null ? (
            <EmptyState
              icon="filter"
              title={t('looked', { count: pages.stalled })}
              action={
                <Button variant="primary" onPress={pages.keepLooking}>
                  {t('keepLooking')}
                </Button>
              }
            >
              {t('lookedBody')}
            </EmptyState>
          ) : pages.error ? (
            // a read-on that failed: nothing is known to match or not, so it says so, as the grid does
            <EmptyState
              icon="discover"
              title={sl('load.error', { what: m('more.what') })}
              action={<Button onPress={pages.retry}>{sl('retry')}</Button>}
            />
          ) : pages.done ? (
            count > 0 ? (
              <EmptyState
                icon="filter"
                title={t('empty.title')}
                action={<Button onPress={clear}>{t('empty.clear')}</Button>}
              >
                {t('empty.body')}
              </EmptyState>
            ) : (
              <EmptyState icon="discover" title={films ? m('empty.list') : sh('discover.empty')}>
                {films ? m('empty.listBody') : sh('discover.emptyBody')}
              </EmptyState>
            )
          ) : (
            <PosterSkeletons />
          )
        ) : (
          <View style={{ gap: s['5'] }}>
            <DiscoverGrid
              items={items}
              pages={pages}
              keyOf={keyOf}
              label={
                searching
                  ? films
                    ? m('results', { query: deferred })
                    : sh('discover.results', { query: deferred })
                  : t('gridLabel', { kind: t(`kind.${kind}`), sort: t(`sort.${order}`) })
              }
              render={render}
            />
            {looking ? (
              <View style={{ alignItems: 'flex-start', gap: s['2'] }}>
                {looking}
                {keepLooking}
              </View>
            ) : null}
          </View>
        )
      }
    </Loadable>
  )

  // over the grid: the search's heading, or the filters in force and why the order changed
  const above = searching ? (
    <Text variant="title" role="heading" aria-level={2}>
      {films ? m('results', { query: deferred }) : sh('discover.results', { query: deferred })}
    </Text>
  ) : count > 0 ? (
    <View style={{ gap: s['2'] }}>
      <ActiveFilters
        label={t('inForce')}
        items={chips}
        clearLabel={t('clearAll')}
        onClear={clear}
      />
      {sort === 'trending' && order === 'popular' ? (
        <Text variant="caption" color="text-3">
          {t('trendingFiltered')}
        </Text>
      ) : null}
    </View>
  ) : null

  return (
    <AdminPage
      title={films ? m('title') : sh('discover.title')}
      description={films ? m('description') : sh('discover.description')}
    >
      {/* Movies or Shows beside the search, only when the server serves shows (D3, answer 5) */}
      <FindRow>
        <FindKind value={kind} />
        <View style={SEARCH}>
          <SearchField
            label={films ? m('search') : sh('discover.search')}
            value={query}
            onChangeText={setQuery}
            placeholder={films ? m('placeholder') : sh('discover.placeholder')}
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
      {bar}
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
      {children}
    </AdminPage>
  )
}

/** Movies or Shows, beside Discover's search: nothing while the server serves only films. */
export function FindKind({ value }: { value: Kind }) {
  const t = useT(showMessages)
  const router = useRouter()
  const shows = useServes('shows')
  if (!shows) return null
  return (
    <SegmentedControl
      aria-label={t('find')}
      value={value}
      onValueChange={(v) =>
        v !== value && router.push(v === 'shows' ? '/discover/shows' : '/discover')
      }
      options={[
        { value: 'movies', label: t('find.movies'), icon: 'movie' },
        { value: 'shows', label: t('find.shows'), icon: 'tv' },
      ]}
    />
  )
}

/** The row Discover's choice, search, Sort and Filters share, wrapping on a narrow window. */
export function FindRow({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['3'] }}>
      {children}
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

/** Room between the panel's content and its scroll bar, so no field or chevron touches it. */
const SCROLL_INSET = s['6']

/** `position: sticky`, which React Native's style types don't name (./library-grid.tsx's). */
const STICKY = { position: 'sticky', top: s['4'] } as unknown as ViewStyle

/**
 * The panel's column on the right of the grid's: as tall as the grid, with a line between them, the
 * panel held in view as the page scrolls and scrolling on its own.
 */
function SidePanel({ children }: { children: ReactNode }) {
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
          // the window's height in CSS, not useWindowDimensions(): react-native-web's Dimensions
          // are 0 in the server render, and React doesn't patch a style that differs at hydration
          // (https://react.dev/reference/react-dom/client/hydrateRoot#caveats; ./auth-card.tsx)
          style={{ maxHeight: `calc(100vh - ${s['16']}px)` as never }}
          contentContainerStyle={{ paddingRight: SCROLL_INSET }}
        >
          {children}
        </ScrollView>
      </View>
    </View>
  )
}

type Setters = ReturnType<typeof useFilters>['set']

/**
 * The people the address names, by id: those picked this visit as the search found them, the rest
 * from their TMDB page (`/people/{id}`, as Collections' rules name theirs), so a chip reads as a
 * name after a reload. While that's on its way the chip says so; if TMDB can't say, it says that.
 */
function usePeopleNames(ids: string[]) {
  const t = useT(messages)
  const unknown = ids.filter((id) => isId(id) && !knownPeople.has(id))
  const found = useQuery(`discover-people-names:${unknown.join(',')}`, (c) =>
    Promise.all(
      unknown.map((id) =>
        c.metadata.person({ params: { id: Number(id) } }).then(
          (p) => [id, p.name] as const,
          () => [id, null] as const,
        ),
      ),
    ),
  )
  const names = new Map(found.data ?? [])
  return (id: string) =>
    knownPeople.get(id)?.name ??
    names.get(id) ??
    (found.status === 'loading' ? t('nameLoading') : t('personUnknown'))
}

/** The network the address names, by the network search's `id`. */
function useNetworkName(kind: Kind, id: string) {
  const asked = kind === 'shows' && isNetwork(id)
  const found = useQuery(`discover-network:${asked ? id : ''}`, (c) =>
    asked
      ? c.series.discoverNetworks({ query: { id: Number(id) } })
      : Promise.resolve({ items: [], source: 'tmdb' as const }),
  )
  const t = useT(messages)
  if (!asked) return null
  return (
    found.data?.items[0]?.name ??
    (found.status === 'loading' ? t('nameLoading') : t('networkUnknown'))
  )
}

/** The filters in force as chips, each removing its own value, in the panel's order. */
function useChips(kind: Kind, f: Filters, set: Setters, options: DiscoverOptions | null) {
  const t = useT(messages)
  const names = languageNames(options)
  const genreNames = new Map((options?.genres ?? []).map((g) => [String(g.id), g.name]))
  const network = useNetworkName(kind, f.network)
  const personName = usePeopleNames(kind === 'movies' ? f.people : [])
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
          .map((id) => chip(`person:${id}`, personName(id), () => set.people(toggle(f.people, id))))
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
    ...(!films && params.network ? [chip('network', network ?? '', () => set.network(''))] : []),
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

/**
 * What's typed once typing pauses for `ms`, so a search asks once a pause rather than once a key
 * (`useDeferredValue` only defers drawing; it doesn't wait, https://react.dev/reference/react/useDeferredValue).
 */
function useSettled(value: string, ms = 250) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (value === settled) return
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, settled, ms])
  return settled
}

/** Cast and crew: TMDB's person search, each with their department and titles. */
function PeopleSection({ f, set }: { f: Filters; set: Setters }) {
  const t = useT(messages)
  const [who, setWho] = useState('')
  const typed = who.trim()
  const asked = useSettled(typed)
  const found = useQuery(`discover-people:${asked}`, (c) =>
    asked.length >= 2
      ? c.movies.discoverPeople({ query: { query: asked } })
      : Promise.resolve({ items: [] as DiscoverPerson[] }),
  )
  // the route answers nobody under two letters: until then, and until TMDB answers what's typed,
  // the list says nothing
  const answered = typed.length >= 2 && asked === typed && found.status === 'success'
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
  const personName = usePeopleNames(f.people)
  const picked = f.people.filter(isId).map((id) => {
    const p = knownPeople.get(id)
    return p ? asPicked(p) : { id, name: personName(id), photo: null, detail: '' }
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
        answered={answered}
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
 * Network: a search of the networks the server knows, picked one at a time (TMDB's `with_networks`
 * takes one id, https://developer.themoviedb.org/reference/discover-tv), as Cast and crew is
 * without photos; a quiet line while the server hasn't fetched TMDB's list yet (the owner's
 * answer 13 of 2026-12-02).
 */
function NetworkSection({ f, set }: { f: Filters; set: Setters }) {
  const t = useT(messages)
  const [what, setWhat] = useState('')
  const typed = what.trim()
  const asked = useSettled(typed)
  // asked from the first draw, so the line shows before anything's typed
  const found = useQuery(`discover-networks:${asked}`, (c) =>
    c.series.discoverNetworks({ query: asked ? { query: asked } : {} }),
  )
  const current = useNetworkName('shows', f.network)
  const asPicked = (n: { id: number; name: string }): PickedPerson => ({
    id: String(n.id),
    name: n.name,
    photo: null,
    detail: '',
  })
  const matches = (found.data?.items ?? [])
    .filter((n) => String(n.id) !== f.network)
    .slice(0, 8)
    .map(asPicked)
  const picked = isNetwork(f.network)
    ? [{ ...asPicked({ id: 0, name: current ?? '' }), id: f.network }]
    : []
  return (
    <View role="group" aria-label={t('network')} style={{ gap: s['2'] }}>
      <Text variant="caption" color="text-3">
        {t('network')}
      </Text>
      <PeoplePicker
        photos={false}
        label={t('networkSearch')}
        placeholder={t('networkPlaceholder')}
        query={what}
        onQueryChange={setWhat}
        answered={asked === typed && found.status === 'success'}
        matches={matches}
        picked={picked}
        // one network: a pick replaces the one before
        onPick={(n) => {
          set.network(n.id)
          setWhat('')
        }}
        onRemove={() => set.network('')}
        matchesLabel={t('networkMatches', { query: what.trim() })}
        noMatches={t('networkNone')}
        removeLabel={(n) => t('remove', { name: n.name })}
        pickLabel={(n) => t('networkPick', { name: n.name })}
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
            <Text numeric variant="caption" color="text-3">
              {t('searchingKept', { count })}
            </Text>
          ) : null}
        </View>
      </FilterPanel>
    )

  const films = kind === 'movies'
  // films' one window and one runtime, as the route is asked them (paramsOf)
  const window = f.release.find(among(FILM_WINDOWS)) ?? ''
  const runtime = f.runtime.find(among(RUNTIMES)) ?? ''
  const genres = options?.genres ?? []
  const languages = (options?.languages ?? []).map((l) => ({ value: l.code, label: l.name }))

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
      <FilterSection
        title={t('availability')}
        detail={n([...f.library, ...(films ? (window ? [window] : []) : f.release)])}
      >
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
        {films ? (
          // one window at a time: each is its own query of TMDB's (the owner's answer 2)
          <View role="radiogroup" aria-label={t('release')}>
            <FilterGroup label={t('release')} row={false}>
              {['', ...FILM_WINDOWS].map((v) => (
                <Radio
                  key={v || 'any'}
                  label={v ? t(`release.${v}` as 'release.home') : t('release.any')}
                  checked={window === v}
                  onCheckedChange={() => set.release(v ? [v] : [])}
                />
              ))}
            </FilterGroup>
          </View>
        ) : (
          <FilterGroup label={t('release')} row={false}>
            {SHOW_WINDOWS.map((v) => (
              <Checkbox
                key={v}
                label={t(`release.${v}`)}
                checked={f.release.includes(v)}
                onCheckedChange={() => set.release(toggle(f.release, v))}
              />
            ))}
          </FilterGroup>
        )}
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
          detail={n([...(runtime ? [runtime] : []), ...(f.language ? [f.language] : [])])}
          defaultOpen={false}
        >
          {/* one range: TMDB takes one with_runtime.gte and .lte (the owner's answer 3) */}
          <View role="radiogroup" aria-label={t('runtime')}>
            <FilterGroup label={t('runtime')}>
              <Chip
                size="sm"
                accessibilityRole="radio"
                selected={runtime === ''}
                onPress={() => set.runtime([])}
              >
                {t('runtime.any')}
              </Chip>
              {RUNTIMES.map((v) => (
                <Chip
                  key={v}
                  size="sm"
                  accessibilityRole="radio"
                  selected={runtime === v}
                  onPress={() => set.runtime([v])}
                >
                  {t(`runtime.${v}`)}
                </Chip>
              ))}
            </FilterGroup>
          </View>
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
          <NetworkSection f={f} set={set} />
          {language}
        </FilterSection>
      )}
    </FilterPanel>
  )
}

/** Any, or one value: a language. */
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
