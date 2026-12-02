// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters as the mock answers them (HT-152, ADR 0072): the server's way over the
// mock's own titles, so the prototype (flow A4f) and the admin's tests ask the routes as the server
// is asked. What HT-150's prototype did on the client (passes, sorted) is here now:
// - each filter narrows as TMDB's Discover does: release windows by date in the region (In cinemas,
//   the last 45 days; Coming soon, from tomorrow; At home, before that), years, stars with at least
//   50 votes, genres by TMDB's ids (any), people by id (all), runtime (under 40, 40 to 120, over 120
//   minutes), the original language; shows' Aired by first year, status, network by id;
// - Sort orders as TMDB's `sort_by` does (Popular by votes, the mock's stand-in for popularity; Top
//   rated with at least 200 votes; Newest bounded by today unless Coming soon is picked); Trending
//   is the mock's own order (the newest first) while nothing narrows, else Popular, said in
//   `sortInForce`;
// - TMDB's pages are 20 titles; with the library's state among the filters each page is filtered on
//   our side and the answer reads on, up to 5 pages, until 20 (`nextPage`, `more`); with only added
//   states picked the library's own titles answer, every match at once;
// - the options are the genres and languages the mock's titles have, by TMDB's ids and names; the
//   people are those in its films' credits; the networks a short list with TMDB's ids where it has
//   the network (the export read for answer 12), made-up ones for the mock's own.
// Before the network export's first download (the toolbar's Networks: Before the first download),
// the network search answers only the library's shows' networks, `source: 'library'`.
import type {
  DiscoverMovie,
  DiscoverNetworks,
  DiscoverOptions,
  DiscoverPerson,
  DiscoverSeries,
  LibraryState,
} from '@highsea-tv/api-contract'
import { portraitArt } from '@highsea-tv/fixtures'
import { tmdbNumber } from '../films.ts'
import { movieMetadata, personId } from '../metadata.ts'
import type { ServerState } from '../seed.ts'

export const DISCOVER_PAGE = 20
/** The most of TMDB's pages one answer reads while the library's state filters them. */
export const READ_ON_PAGES = 5
const DAY = 86_400_000
/** In cinemas: a theatrical release in the last 45 days (the plan's window). */
const CINEMA_DAYS = 45
const RATED_VOTES = 50
const TOP_RATED_VOTES = 200

const STATES: readonly LibraryState[] = ['not-added', 'missing', 'downloading', 'in-library']
type Sort = 'trending' | 'popular' | 'rating' | 'newest' | 'oldest' | 'title'

/** The routes' parameters, as the contract parses them. */
export type DiscoverParams = {
  query?: string
  sort?: Sort
  have?: string
  from?: number
  to?: number
  rating?: string
  genre?: string
  lang?: string
  page?: number
  release?: string
  people?: string
  runtime?: string
  status?: string
  network?: number
}

// ---------------------------------------------------------------- TMDB's ids for the mock's names

/** TMDB's film genres (`/genre/movie/list`), as the metadata package's fallback names them. */
const FILM_GENRES: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Science Fiction',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
}
/** TMDB's TV genres (`/genre/tv/list`): science fiction is "Sci-Fi & Fantasy" there. */
const SHOW_GENRES: Record<number, string> = {
  10759: 'Action & Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  9648: 'Mystery',
  10765: 'Sci-Fi & Fantasy',
  10768: 'War & Politics',
  37: 'Western',
}
/** The mock's own genre names that TMDB names otherwise. */
const ALIASES: Record<string, { film: string[]; show: string[] }> = {
  'horror comedy': { film: ['Horror', 'Comedy'], show: ['Comedy'] },
  musical: { film: ['Music'], show: [] },
  'science fiction': { film: ['Science Fiction'], show: ['Sci-Fi & Fantasy'] },
  'sci-fi': { film: ['Science Fiction'], show: ['Sci-Fi & Fantasy'] },
  fantasy: { film: ['Fantasy'], show: ['Sci-Fi & Fantasy'] },
  adventure: { film: ['Adventure'], show: ['Action & Adventure'] },
  action: { film: ['Action'], show: ['Action & Adventure'] },
  // TMDB's TV genres have none of these: a show's is its nearest
  thriller: { film: ['Thriller'], show: ['Mystery'] },
  horror: { film: ['Horror'], show: ['Mystery'] },
  history: { film: ['History'], show: ['War & Politics'] },
  romance: { film: ['Romance'], show: ['Drama'] },
}

const byName = (table: Record<number, string>) =>
  new Map(Object.entries(table).map(([id, name]) => [name.toLowerCase(), Number(id)]))
const FILM_IDS = byName(FILM_GENRES)
const SHOW_IDS = byName(SHOW_GENRES)

/** A title's genres as TMDB's ids for its kind. */
function genreIds(names: string[], kind: 'film' | 'show'): number[] {
  const ids = kind === 'film' ? FILM_IDS : SHOW_IDS
  const out = new Set<number>()
  for (const name of names) {
    const key = name.toLowerCase()
    for (const n of ALIASES[key]?.[kind] ?? [name]) {
      const id = ids.get(n.toLowerCase())
      if (id !== undefined) out.add(id)
    }
  }
  return [...out]
}

/**
 * The mock's networks: TMDB's ids where the export read on 2026-12-02 has the network, made-up ones
 * (from 900001) for those it hasn't or the mock made up; others beside the library's, for a search.
 */
export const MOCK_NETWORKS: { id: number; name: string }[] = [
  { id: 2, name: 'ABC' },
  { id: 2552, name: 'Apple TV+' },
  { id: 4, name: 'BBC One' },
  { id: 332, name: 'BBC Two' },
  { id: 16, name: 'CBS' },
  { id: 26, name: 'Channel 4' },
  { id: 2739, name: 'Disney+' },
  { id: 88, name: 'FX' },
  { id: 49, name: 'HBO' },
  { id: 3186, name: 'HBO Max' },
  { id: 453, name: 'Hulu' },
  { id: 9, name: 'ITV' },
  { id: 6, name: 'NBC' },
  { id: 213, name: 'Netflix' },
  { id: 900001, name: 'Northlight' },
  { id: 900002, name: 'NRK' },
  { id: 14, name: 'PBS' },
  { id: 1024, name: 'Prime Video' },
  { id: 67, name: 'Showtime' },
]
const NETWORK_IDS = new Map(MOCK_NETWORKS.map((n) => [n.name, n.id]))

// ---------------------------------------------------------------- the mock's titles, as facts

/** One title, as the filters and Sort read it. */
export type Facts<T> = {
  id: number
  title: string
  /** The release's or first air's day, ms; null when there's none. */
  date: number | null
  year: number | null
  stars: number
  votes: number
  genres: number[]
  people: number[]
  runtime: number | null
  language: string
  status: 'returning' | 'ended' | null
  network: number | null
  /** Where the mock's own order (Trending's) puts it. */
  order: number
  item: T
}

/** The shows' languages and votes, by title: made up, as the shows are (HT-150's). */
const SHOW_FACTS: Record<string, { language?: string; votes: number }> = {
  'The Glass Orchard': { votes: 412 },
  'Deep Field': { votes: 1890 },
  'Kitchen Porters': { votes: 2604 },
  'Low Country': { votes: 986 },
  'The Lantern Keepers': { votes: 744 },
  Saltmarsh: { votes: 5120 },
  Orbital: { votes: 3301 },
  'Paper Kingdoms': { votes: 1544 },
  'Night Shift at Hollow Creek': { votes: 655 },
  Wildwater: { language: 'nl', votes: 2203 },
  'The Cartographers': { language: 'ja', votes: 1288 },
  'Iron & Ivy': { votes: 921 },
  'Ghost Signal': { votes: 1730 },
  Fathom: { votes: 2410 },
  'Small Town Radio': { votes: 803 },
  'A Season of Bees': { language: 'fr', votes: 377 },
  Nordlys: { language: 'no', votes: 268 },
  'The Long Weekend': { votes: 1402 },
  Undertow: { votes: 3015 },
  'Hollow Pines': { votes: 0 },
  'Night Ferry': { language: 'ja', votes: 0 },
}

/** A person's TMDB number in the mock: their name's, as the people pages have it. */
const personNumber = (name: string) => tmdbNumber(personId(name))

export function filmFacts(
  state: ServerState,
  films: { film: { id: string; releaseDate: string }; item: DiscoverMovie }[],
  now: number,
): Facts<DiscoverMovie>[] {
  return films.map(({ film: f, item }, i) => {
    const meta = movieMetadata(state, f.id, now)
    const date = f.releaseDate ? Date.parse(f.releaseDate) : null
    return {
      id: item.id,
      title: item.title,
      date: date !== null && Number.isFinite(date) ? date : null,
      year: item.year,
      stars: item.rating,
      votes: item.voteCount,
      genres: genreIds(item.genres, 'film'),
      people: [...(meta?.cast ?? []), ...(meta?.crew ?? [])].map((c) => personNumber(c.name)),
      runtime: item.runtimeMinutes,
      language: meta?.originalLanguage ?? 'en',
      status: null,
      network: null,
      order: i,
      item,
    }
  })
}

export function showFacts(shows: DiscoverSeries[]): Facts<DiscoverSeries>[] {
  return shows.map((s, i) => ({
    id: s.tmdbId,
    title: s.title,
    date: s.year ? Date.UTC(s.year, 0, 1) : null,
    year: s.year || null,
    stars: s.rating,
    votes: SHOW_FACTS[s.title]?.votes ?? 0,
    genres: genreIds(s.genres, 'show'),
    people: [],
    runtime: null,
    language: SHOW_FACTS[s.title]?.language ?? 'en',
    status: s.endYear === null ? 'returning' : 'ended',
    network: NETWORK_IDS.get(s.network) ?? null,
    order: i,
    item: s,
  }))
}

// ---------------------------------------------------------------- filters and Sort

const list = (v: string | undefined) => (v ? [...new Set(v.split(','))] : [])
const numbers = (v: string | undefined) => list(v).map(Number)

/** Whether a filter is on: Sort's Trending gives way to Popular. */
export function narrows(p: DiscoverParams, kind: 'film' | 'show'): boolean {
  const both = !!(p.from || p.to || p.rating || p.genre || p.lang)
  return kind === 'film'
    ? both || !!(p.release || p.people || p.runtime)
    : // both windows, or both statuses, are no filter
      both || p.network !== undefined || showWindows(p).length === 1 || list(p.status).length === 1
}

const showWindows = (p: DiscoverParams) => list(p.release)

/** Whether a title passes the filters TMDB's Discover takes (the library's state is ours). */
function passes<T>(x: Facts<T>, p: DiscoverParams, kind: 'film' | 'show', now: number): boolean {
  const today = Math.floor(now / DAY) * DAY
  const date = x.date
  if (kind === 'film') {
    if (
      p.release === 'cinemas' &&
      !(date !== null && date <= now && date > now - CINEMA_DAYS * DAY)
    )
      return false
    if (p.release === 'upcoming' && !(date !== null && date >= today + DAY)) return false
    if (p.release === 'home' && !(date !== null && date <= now - CINEMA_DAYS * DAY)) return false
    const people = numbers(p.people)
    if (people.length && !people.every((id) => x.people.includes(id))) return false
    if (p.runtime) {
      const r = x.runtime
      if (r === null) return false
      if (p.runtime === 'short' && r > 39) return false
      if (p.runtime === 'feature' && (r < 40 || r > 120)) return false
      if (p.runtime === 'long' && r < 121) return false
    }
  } else {
    const windows = showWindows(p)
    if (windows.length === 1) {
      const aired = date !== null && date <= now
      if (windows[0] === 'aired' ? !aired : aired) return false
    }
    const statuses = list(p.status)
    if (statuses.length === 1 && x.status !== statuses[0]) return false
    if (p.network !== undefined && x.network !== p.network) return false
  }
  if (p.from !== undefined && !(x.year !== null && x.year >= p.from)) return false
  if (p.to !== undefined && !(x.year !== null && x.year <= p.to)) return false
  if (p.rating && !(x.stars >= Number(p.rating) && x.votes >= RATED_VOTES)) return false
  const genres = numbers(p.genre)
  if (genres.length && !genres.some((g) => x.genres.includes(g))) return false
  if (p.lang && x.language !== p.lang) return false
  return true
}

const by =
  <T>(key: (x: Facts<T>) => number | string | null, descending: boolean) =>
  (a: Facts<T>, b: Facts<T>) => {
    const x = key(a)
    const y = key(b)
    if (x === y) return a.order - b.order
    if (x === null) return 1
    if (y === null) return -1
    const d = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
    return descending ? -d : d
  }

/** The titles in Sort's order, with TMDB's floors: Top rated's votes, Newest's today. */
function ordered<T>(xs: Facts<T>[], sort: Sort, p: DiscoverParams, now: number): Facts<T>[] {
  const upcoming = p.release === 'upcoming' || showWindows(p).join() === 'unaired'
  const kept =
    sort === 'rating'
      ? xs.filter((x) => x.votes >= TOP_RATED_VOTES)
      : sort === 'newest' && !upcoming
        ? xs.filter((x) => x.date !== null && x.date <= now)
        : xs
  const order: Record<Sort, (a: Facts<T>, b: Facts<T>) => number> = {
    trending: (a, b) => a.order - b.order,
    popular: by((x) => x.votes, true),
    rating: by((x) => x.stars, true),
    newest: by((x) => x.date, true),
    oldest: by((x) => x.date, false),
    title: by((x) => x.title, false),
  }
  return [...kept].sort(order[sort])
}

/** The library states picked; null when none or all four are, which narrows nothing. */
function haveOf(have: string | undefined): LibraryState[] | null {
  const picked = list(have).filter((s): s is LibraryState => STATES.includes(s as LibraryState))
  return picked.length && picked.length < STATES.length ? picked : null
}

export type Browse<T> = {
  items: T[]
  page: number
  totalPages: number
  totalResults: number
  nextPage: number | null
  more: boolean
  sortInForce: Sort
}

/**
 * One answer, as the server's (`@highsea-tv/media/shared` › discoverWith): a search in its own
 * order, unfiltered; TMDB's pages read on while the library's state filters them; or the library's
 * own titles when only added states are picked.
 */
export function browse<T>(
  all: Facts<T>[],
  search: (query: string) => Facts<T>[],
  p: DiscoverParams,
  kind: 'film' | 'show',
  stateOf: (x: Facts<T>) => LibraryState,
  now: number,
): Browse<T> {
  const sort: Sort = p.sort ?? 'trending'
  const query = p.query?.trim() ?? ''
  const start = p.page ?? 1
  if (query) return pages(search(query), start, sort, null)
  const have = haveOf(p.have)
  const inForce: Sort = sort === 'trending' && (narrows(p, kind) || have) ? 'popular' : sort
  const found = ordered(
    all.filter((x) => passes(x, p, kind, now)),
    inForce,
    p,
    now,
  )
  if (have && !have.includes('not-added')) {
    const items = found.filter((x) => have.includes(stateOf(x))).map((x) => x.item)
    return {
      items,
      page: 1,
      totalPages: 1,
      totalResults: items.length,
      nextPage: null,
      more: false,
      sortInForce: inForce,
    }
  }
  return pages(found, start, inForce, have ? (x) => have.includes(stateOf(x)) : null)
}

/** TMDB's pages of 20 from `start`, reading on through up to 5 while `keep` drops titles. */
function pages<T>(
  found: Facts<T>[],
  start: number,
  sortInForce: Sort,
  keep: ((x: Facts<T>) => boolean) | null,
): Browse<T> {
  const totalPages = Math.max(1, Math.ceil(found.length / DISCOVER_PAGE))
  const pageOf = (n: number) => found.slice((n - 1) * DISCOVER_PAGE, n * DISCOVER_PAGE)
  const items: T[] = []
  let page = start
  let read = 0
  do {
    const rows = pageOf(page)
    for (const x of keep ? rows.filter(keep) : rows) items.push(x.item)
    page++
    read++
  } while (keep && items.length < DISCOVER_PAGE && read < READ_ON_PAGES && page <= totalPages)
  const nextPage = page <= totalPages ? page : null
  return {
    items,
    page: start,
    totalPages,
    totalResults: found.length,
    nextPage,
    more: nextPage !== null,
    sortInForce,
  }
}

// ---------------------------------------------------------------- the panel's lists

const fold = (v: string) =>
  v
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** A language's English name, as TMDB's `/configuration/languages` gives it. */
function languageName(code: string): string {
  if (code === 'zxx') return 'No Language'
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** The genres and languages the titles have, by name, as TMDB's lists name them. */
export function optionsOf<T>(all: Facts<T>[], kind: 'film' | 'show'): DiscoverOptions {
  const table = kind === 'film' ? FILM_GENRES : SHOW_GENRES
  const genres = [...new Set(all.flatMap((x) => x.genres))]
    .map((id) => ({ id, name: table[id] ?? String(id) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const languages = [...new Set(all.map((x) => x.language))]
    .map((code) => ({ code, name: languageName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { genres, languages }
}

/**
 * The people in the films' credits whose name has the query, as TMDB's person search answers: at
 * least two characters, up to 20, those in the most films first, each with up to three titles.
 */
export function peopleOf(
  state: ServerState,
  films: { id: string; title: string }[],
  query: string,
  now: number,
): DiscoverPerson[] {
  const q = fold(query.trim())
  if (q.length < 2) return []
  const found = new Map<number, { p: DiscoverPerson; titles: string[] }>()
  for (const f of films) {
    const meta = movieMetadata(state, f.id, now)
    for (const c of [...(meta?.cast ?? []), ...(meta?.crew ?? [])]) {
      if (!fold(c.name).includes(q)) continue
      const id = personNumber(c.name)
      const had = found.get(id)
      if (had) {
        if (!had.titles.includes(f.title)) had.titles.push(f.title)
        continue
      }
      found.set(id, {
        p: {
          id,
          name: c.name,
          photo: portraitArt(c.name),
          department: c.department,
          knownFor: [],
        },
        titles: [f.title],
      })
    }
  }
  return [...found.values()]
    .sort((a, b) => b.titles.length - a.titles.length || a.p.name.localeCompare(b.p.name))
    .slice(0, 20)
    .map(({ p, titles }) => ({ ...p, knownFor: titles.slice(0, 3) }))
}

/**
 * Networks for a query, ranked as the server ranks them: a name starting with it at a word first,
 * the library's shows' networks first within each, then by name. Before the export's first
 * download only the library's shows' networks answer.
 */
export function networksOf(
  libraryNetworks: string[],
  query: { query?: string; id?: number },
  fetched: boolean,
): DiscoverNetworks {
  const ofLibrary = new Set(libraryNetworks)
  const source = fetched ? 'tmdb' : 'library'
  const pool = fetched ? MOCK_NETWORKS : MOCK_NETWORKS.filter((n) => ofLibrary.has(n.name))
  if (query.id !== undefined) return { items: pool.filter((n) => n.id === query.id), source }
  const q = fold(query.query?.trim() ?? '')
  const rank = (n: { name: string }) => {
    const name = fold(n.name)
    const atWord = !q || name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))
    return (atWord ? 0 : 2) + (ofLibrary.has(n.name) ? 0 : 1)
  }
  const items = pool
    .filter((n) => !q || fold(n.name).includes(q))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, 20)
  return { items, source }
}
