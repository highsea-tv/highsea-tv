// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters, asked of TMDB (HT-152, docs/plans/discover-filters.md, ADR 0072):
// - with nothing narrowing, Trending is TMDB's trending list ("no filters and no sort"); with a
//   filter on (the library's state included) it's Popular, and the answer says so (`sortInForce`);
// - every other sort and every filter is a Discover query (./tmdb/discover.ts › movieQuery,
//   showQuery);
// - the library's state is ours, not TMDB's: with Not added among the picks, each TMDB page is
//   filtered on our side (`keep`) and the next read until a page's worth (20) or 5 pages, the answer
//   saying where to read on (`nextPage`); with only added states, the server answers from its own
//   rows and the cached facts instead (`cachedMovies`, `cachedShows`; the owner's answer 1);
// - the panel's options: TMDB's genres in the metadata language and its languages, read weekly
//   into settings, as the certifications are;
// - Cast and crew: TMDB's person search, each person's department and known titles.
// TMDB's raw list and search pages are kept in memory for 10 minutes (./tmdb/client.ts), so a
// library change re-reading the pages on screen asks TMDB nothing (ADR 0030's 2026-12-02 section).

import type { Db } from '@highsea-tv/db'
import { readSetting, schema, writeSetting } from '@highsea-tv/db'
import { and, inArray, isNull } from 'drizzle-orm'
import { DEFAULT_SIZES, imageUrl } from './image-url.ts'
import { type ArtPick, GENRES, toDiscoverMovie, toPage } from './map.ts'
import { showListing, TV_GENRES, toDiscoverShow } from './map-shows.ts'
import type { TmdbApi } from './tmdb/api.ts'
import type { Credential } from './tmdb/client.ts'
import {
  addDays,
  CINEMA_DAYS,
  type DiscoverSort,
  localDay,
  type MovieFilters,
  movieQuery,
  narrows,
  RATED_VOTES,
  type ShowFilters,
  STATUS_TEXT,
  showQuery,
  sortInForce,
  TOP_RATED_VOTES,
} from './tmdb/discover.ts'
import type { TmdbMovie, TmdbShow } from './tmdb/types.ts'
import type {
  Browse,
  DiscoverMovie,
  DiscoverOptions,
  DiscoverShow,
  Page,
  PersonMatch,
} from './types.ts'

const { movieMetadata, showMetadata } = schema
const DAY = 24 * 60 * 60 * 1000

/** TMDB's page size. */
export const PAGE_SIZE = 20
/** The most of TMDB's pages one answer reads while filtering on our side. */
export const READ_ON_PAGES = 5
/** The last page TMDB answers. */
export const LAST_PAGE = 500
/** The settings row the panel's options are kept in. */
export const OPTIONS_KEY = 'metadata.discover-options'
/** How long the options are kept before they're read again. */
export const OPTIONS_MS = 7 * DAY

/** Which library states to keep, for one page's ids: the caller's (the library is ours). */
export type Keep = (ids: number[]) => (id: number) => boolean

type StoredOptions = {
  language: string
  movie: { id: number; name: string }[]
  tv: { id: number; name: string }[]
  languages: { code: string; name: string }[]
  fetchedAt: number
}

export type BrowseDeps = {
  db: Db
  clock: { now(): number }
  logger: { warn(message: string, fields?: Record<string, unknown>): void }
  api: TmdbApi
  requireKey: () => Credential
  credential: () => Credential | null
  language: () => string
  region: () => string
  pick: ArtPick
}

/**
 * Reads TMDB's pages from `first` until `keep` has kept a page's worth, `READ_ON_PAGES` were read,
 * or there are no more; without `keep`, one page. Each title once.
 */
export async function readOn<T extends { id: number }>(
  read: (page: number) => Promise<Page<T>>,
  first: number,
  keep?: Keep,
): Promise<Omit<Browse<T>, 'sortInForce'>> {
  const results: T[] = []
  const seen = new Set<number>()
  let page = first
  for (let reads = 1; ; reads++) {
    const answer = await read(page)
    const ok = keep ? keep(answer.results.map((r) => r.id)) : () => true
    for (const r of answer.results)
      if (ok(r.id) && !seen.has(r.id)) {
        seen.add(r.id)
        results.push(r)
      }
    const last = Math.min(answer.totalPages, LAST_PAGE)
    const nextPage = page < last ? page + 1 : null
    if (!keep || results.length >= PAGE_SIZE || nextPage === null || reads >= READ_ON_PAGES)
      return {
        page: first,
        totalPages: answer.totalPages,
        totalResults: answer.totalResults,
        results,
        nextPage,
      }
    page = nextPage
  }
}

const clampPage = (n: number | undefined) =>
  Math.min(Math.max(Math.trunc(n ?? 1) || 1, 1), LAST_PAGE)

// ---------------------------------------------------------------- the cached facts' side

/** A film's earliest date in the region among these release types, `YYYY-MM-DD`. */
function earliestOf(movie: TmdbMovie, region: string, types: number[]): string | null {
  const dates =
    movie.release_dates?.results
      .find((r) => r.iso_3166_1 === region)
      ?.release_dates.filter((d) => types.includes(d.type))
      .map((d) => d.release_date.slice(0, 10))
      .sort() ?? []
  return dates[0] ?? null
}

/**
 * Whether a cached film passes the filters, as TMDB's Discover would answer them (./tmdb/discover.ts
 * › movieQuery), from its cached response. The facts are as fresh as the cache's last refresh
 * (ADR 0030: weekly changes, a monthly sweep), so a rating or a popularity may be a week old.
 */
function moviePasses(
  m: TmdbMovie,
  sort: DiscoverSort,
  f: MovieFilters,
  today: string,
  region: string,
): boolean {
  const released = m.release_date ? m.release_date.slice(0, 10) : null
  const year = released ? Number(released.slice(0, 4)) : null
  const tomorrow = addDays(today, 1)
  if (f.release === 'home') {
    const home = earliestOf(m, region, [4, 5])
    if (!home || home > today) return false
  } else if (f.release === 'cinemas') {
    // the wide release's date when there is one, as `3|2` asks TMDB
    const cinema = earliestOf(m, region, [3]) ?? earliestOf(m, region, [2])
    if (!cinema || cinema > today || cinema < addDays(today, -CINEMA_DAYS)) return false
  } else if (f.release === 'upcoming') {
    const first = earliestOf(m, region, [2, 3, 4, 5])
    if (!first || first < tomorrow) return false
  }
  if (f.from !== undefined && (year === null || year < f.from)) return false
  if (f.to !== undefined && (year === null || year > f.to)) return false
  if (sort === 'newest' && f.release !== 'upcoming' && (!released || released > today)) return false
  const votes = m.vote_count ?? 0
  if (f.rating !== undefined && ((m.vote_average ?? 0) < f.rating * 2 || votes < RATED_VOTES))
    return false
  if (sort === 'rating' && votes < TOP_RATED_VOTES) return false
  if (f.genres?.length && !m.genres?.some((g) => f.genres?.includes(g.id))) return false
  if (f.people?.length) {
    const ids = new Set([
      ...(m.credits?.cast ?? []).map((c) => c.id),
      ...(m.credits?.crew ?? []).map((c) => c.id),
    ])
    if (!f.people.every((p) => ids.has(p))) return false
  }
  if (f.runtime) {
    const r = m.runtime ?? null
    const [least, most] = ({ short: [0, 39], feature: [40, 120], long: [121, Infinity] } as const)[
      f.runtime
    ]
    if (r === null || r < least || r > most) return false
  }
  if (f.language && m.original_language !== f.language) return false
  return true
}

function showPasses(s: TmdbShow, sort: DiscoverSort, f: ShowFilters, today: string): boolean {
  const first = s.first_air_date ? s.first_air_date.slice(0, 10) : null
  const year = first ? Number(first.slice(0, 4)) : null
  const windows = new Set(f.release ?? [])
  const aired = windows.has('aired') && !windows.has('unaired')
  const unaired = windows.has('unaired') && !windows.has('aired')
  if (aired && (!first || first > today)) return false
  if (unaired && first && first <= today) return false
  if (f.from !== undefined && (year === null || year < f.from)) return false
  if (f.to !== undefined && (year === null || year > f.to)) return false
  if (sort === 'newest' && !unaired && (!first || first > today)) return false
  const votes = s.vote_count ?? 0
  if (f.rating !== undefined && ((s.vote_average ?? 0) < f.rating * 2 || votes < RATED_VOTES))
    return false
  if (sort === 'rating' && votes < TOP_RATED_VOTES) return false
  if (f.genres?.length && !s.genres?.some((g) => f.genres?.includes(g.id))) return false
  if (f.language && s.original_language !== f.language) return false
  const statuses = new Set(f.status ?? [])
  if (statuses.size === 1) {
    const status = STATUS_TEXT[s.status ?? '']
    if (!status || !statuses.has(status)) return false
  }
  if (f.network !== undefined && !s.networks?.some((n) => n.id === f.network)) return false
  return true
}

type Facts = { title: string; date: string | null; popularity: number; rating: number }

/** The most cached titles' summaries kept per kind before the store is emptied and rebuilt. */
const SUMMARY_LIMIT = 20_000

/** Sort's order over cached facts: undated titles last under Newest and Oldest. */
function order(sort: DiscoverSort) {
  return (a: Facts, b: Facts) => {
    switch (sort) {
      case 'rating':
        return b.rating - a.rating || b.popularity - a.popularity
      case 'newest':
      case 'oldest': {
        if (a.date === b.date) return b.popularity - a.popularity
        if (a.date === null) return 1
        if (b.date === null) return -1
        return sort === 'newest' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
      }
      case 'title':
        return a.title.localeCompare(b.title)
      default:
        // Trending can't be asked of our own rows: an added state is a filter, so it's Popular
        return b.popularity - a.popularity
    }
  }
}

export function createBrowse(deps: BrowseDeps) {
  const { db, clock, api, requireKey, pick } = deps
  const today = () => localDay(clock.now())

  async function movies(
    sort: DiscoverSort,
    filters: MovieFilters,
    options: { query?: string; page?: number; keep?: Keep } = {},
  ): Promise<Browse<DiscoverMovie>> {
    const page = clampPage(options.page)
    const q = options.query?.trim() ?? ''
    const credential = requireKey()
    const language = deps.language()
    if (q) {
      // a search steps Sort and the filters aside: TMDB's search takes neither
      const found = await readOn(
        async (n) =>
          toPage(await api.search(credential, q, n, language), (m) => toDiscoverMovie(m, pick)),
        page,
      )
      return { ...found, sortInForce: sort }
    }
    const inForce = sortInForce(sort, narrows(filters) || !!options.keep)
    const read =
      inForce === 'trending'
        ? (n: number) => api.list(credential, 'trending', n, language, deps.region())
        : (n: number) =>
            api.discoverMovies(
              credential,
              movieQuery(inForce, filters, today(), deps.region()),
              n,
              language,
            )
    const found = await readOn(
      async (n) => toPage(await read(n), (m) => toDiscoverMovie(m, pick)),
      page,
      options.keep,
    )
    return { ...found, sortInForce: inForce }
  }

  async function shows(
    sort: DiscoverSort,
    filters: ShowFilters,
    options: { query?: string; page?: number; keep?: Keep } = {},
  ): Promise<Browse<DiscoverShow>> {
    const page = clampPage(options.page)
    const q = options.query?.trim() ?? ''
    const credential = requireKey()
    const language = deps.language()
    if (q) {
      const found = await readOn(
        async (n) =>
          toPage(await api.searchShows(credential, q, n, language), (s) => toDiscoverShow(s, pick)),
        page,
      )
      return { ...found, sortInForce: sort }
    }
    const inForce = sortInForce(sort, narrows(filters) || !!options.keep)
    const read =
      inForce === 'trending'
        ? (n: number) => api.trendingShows(credential, n, language)
        : (n: number) =>
            api.discoverShows(credential, showQuery(inForce, filters, today()), n, language)
    const found = await readOn(
      async (n) => toPage(await read(n), (s) => toDiscoverShow(s, pick)),
      page,
      options.keep,
    )
    return { ...found, sortInForce: inForce }
  }

  /**
   * The facts the filters and the grid read, per cached title, kept in memory and rebuilt only when
   * the row's `fetched_at` changes (the coordinator's review of 2026-12-02): an added-only answer
   * reads the cache's ids and stamps, an indexed and JSON-free query, and parses only rows fetched
   * since the last answer, not each title's whole response (about 56 KB a film) every time. A title
   * gone from the cache or marked gone isn't in the stamps, so it drops out of the answer.
   */
  function summarised<T>(
    store: Map<number, { fetchedAt: number; value: T }>,
    table: typeof movieMetadata | typeof showMetadata,
    ids: readonly number[],
    build: (data: unknown) => T,
  ): T[] {
    const out: T[] = []
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      const stamps = db
        .select({ id: table.tmdbId, fetchedAt: table.fetchedAt })
        .from(table)
        .where(and(inArray(table.tmdbId, chunk), isNull(table.goneAt)))
        .all()
      const stale = stamps
        .filter((r) => store.get(r.id)?.fetchedAt !== r.fetchedAt)
        .map((r) => r.id)
      if (stale.length)
        for (const r of db
          .select({ id: table.tmdbId, fetchedAt: table.fetchedAt, data: table.data })
          .from(table)
          .where(inArray(table.tmdbId, stale))
          .all())
          store.set(r.id, { fetchedAt: r.fetchedAt, value: build(r.data) })
      for (const r of stamps) {
        const kept = store.get(r.id)
        if (kept) out.push(kept.value)
      }
    }
    // bounded by the library's size; a library that shrank leaves a few entries, cleared past this
    if (store.size > SUMMARY_LIMIT) store.clear()
    return out
  }

  type MovieSummary = { slim: TmdbMovie; movie: DiscoverMovie; facts: Facts }
  const movieSummaries = new Map<number, { fetchedAt: number; value: MovieSummary }>()
  const summariseMovie = (data: unknown): MovieSummary => {
    const m = data as TmdbMovie
    // only what `moviePasses` reads: credits come down to their ids
    const slim = {
      id: m.id,
      title: m.title,
      release_date: m.release_date,
      release_dates: m.release_dates,
      vote_average: m.vote_average,
      vote_count: m.vote_count,
      genres: m.genres,
      runtime: m.runtime,
      original_language: m.original_language,
      credits: {
        cast: (m.credits?.cast ?? []).map((c) => ({ id: c.id })),
        crew: (m.credits?.crew ?? []).map((c) => ({ id: c.id })),
      },
    } as TmdbMovie
    const movie = {
      ...toDiscoverMovie(
        { ...m, overview: m.overview ?? undefined, genre_ids: m.genres?.map((g) => g.id) },
        pick,
      ),
      runtimeMinutes: m.runtime ?? null,
    }
    return {
      slim,
      movie,
      facts: {
        title: m.title,
        date: movie.releaseDate,
        popularity: m.popularity ?? 0,
        rating: m.vote_average ?? 0,
      },
    }
  }

  type ShowSummary = { slim: TmdbShow; show: DiscoverShow; facts: Facts }
  const showSummaries = new Map<number, { fetchedAt: number; value: ShowSummary }>()
  const summariseShow = (data: unknown): ShowSummary => {
    const s = data as TmdbShow
    const slim = {
      id: s.id,
      name: s.name,
      first_air_date: s.first_air_date,
      vote_average: s.vote_average,
      vote_count: s.vote_count,
      genres: s.genres,
      original_language: s.original_language,
      status: s.status,
      networks: s.networks,
    } as TmdbShow
    const show = {
      ...toDiscoverShow(
        {
          ...s,
          overview: s.overview ?? undefined,
          first_air_date: s.first_air_date ?? undefined,
          genre_ids: s.genres?.map((g) => g.id),
        },
        pick,
      ),
      // what the grid's card reads from the cached show, so it isn't parsed a second time
      listing: showListing(s),
    }
    return {
      slim,
      show,
      facts: {
        title: s.name,
        date: show.firstAired,
        popularity: s.popularity ?? 0,
        rating: s.vote_average ?? 0,
      },
    }
  }

  const answer = <T>(results: T[], inForce: DiscoverSort): Browse<T> => ({
    page: 1,
    totalPages: 1,
    totalResults: results.length,
    results,
    nextPage: null,
    sortInForce: inForce,
  })

  /**
   * Added films only (the owner's answer 1): `ids` are the library's films in the states picked;
   * their cached facts are filtered and sorted here, complete and in one answer, with no TMDB call.
   * A film whose facts were never fetched can't be filtered, and is left out until they are.
   */
  function cachedMovies(
    ids: readonly number[],
    sort: DiscoverSort,
    filters: MovieFilters,
  ): Browse<DiscoverMovie> {
    const inForce = sortInForce(sort, true)
    const day = today()
    const region = deps.region()
    const kept = summarised(movieSummaries, movieMetadata, ids, summariseMovie).filter((k) =>
      moviePasses(k.slim, inForce, filters, day, region),
    )
    kept.sort((a, b) => order(inForce)(a.facts, b.facts))
    return answer(
      kept.map((k) => k.movie),
      inForce,
    )
  }

  /** Added shows only, as `cachedMovies`. */
  function cachedShows(
    ids: readonly number[],
    sort: DiscoverSort,
    filters: ShowFilters,
  ): Browse<DiscoverShow> {
    const inForce = sortInForce(sort, true)
    const day = today()
    const kept = summarised(showSummaries, showMetadata, ids, summariseShow).filter((k) =>
      showPasses(k.slim, inForce, filters, day),
    )
    kept.sort((a, b) => order(inForce)(a.facts, b.facts))
    return answer(
      kept.map((k) => k.show),
      inForce,
    )
  }

  // ---------------------------------------------------------------- the panel's options

  const stored = () =>
    readSetting<StoredOptions>(db, OPTIONS_KEY, {
      language: '',
      movie: [],
      tv: [],
      languages: [],
      fetchedAt: 0,
    })

  /**
   * Reads TMDB's genres (both kinds, in the metadata language) and languages, at most weekly or
   * when the language changes. A failure keeps what's stored.
   */
  async function refreshOptions(credential: Credential | null = deps.credential()) {
    const had = stored()
    const language = deps.language()
    if (!credential) return
    if (had.language === language && clock.now() - had.fetchedAt < OPTIONS_MS) return
    try {
      const [movie, tv, languages] = await Promise.all([
        api.genres(credential, 'movie', language),
        api.genres(credential, 'tv', language),
        api.languages(credential),
      ])
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
      writeSetting<StoredOptions>(
        db,
        OPTIONS_KEY,
        {
          language,
          movie: movie.genres.map((g) => ({ id: g.id, name: g.name })).sort(byName),
          tv: tv.genres.map((g) => ({ id: g.id, name: g.name })).sort(byName),
          languages: languages
            .filter((l) => /^[a-z]{2}$/.test(l.iso_639_1))
            .map((l) => ({ code: l.iso_639_1, name: l.english_name || l.iso_639_1 }))
            .sort(byName),
          fetchedAt: clock.now(),
        },
        clock.now(),
      )
    } catch (e) {
      deps.logger.warn('couldn’t read TMDB’s genres and languages', {
        error: (e as Error).message,
      })
    }
  }

  /**
   * The panel's genres and languages for a kind: TMDB's, read when they're due. Until TMDB has
   * answered once, the genres are highsea's own English table (./map.ts › GENRES) and no languages.
   */
  async function options(kind: 'movie' | 'tv'): Promise<DiscoverOptions> {
    await refreshOptions()
    const had = stored()
    const genres = had[kind].length
      ? had[kind]
      : Object.entries(kind === 'movie' ? GENRES : TV_GENRES)
          .map(([id, name]) => ({ id: Number(id), name }))
          .sort((a, b) => a.name.localeCompare(b.name))
    return { genres, languages: had.languages }
  }

  // ---------------------------------------------------------------- people

  /**
   * TMDB's person search, first page (20), adults left out: each with their department and up to
   * three titles they're known for (the owner's answer 9). Under two characters, nobody.
   */
  async function people(query: string): Promise<PersonMatch[]> {
    const q = query.trim()
    if (q.length < 2) return []
    const credential = requireKey()
    const page = await api.searchPeople(credential, q, deps.language())
    return page.results
      .filter((p) => !p.adult)
      .map((p) => ({
        id: p.id,
        name: p.name,
        photo: imageUrl('person', p.id, 'profile', DEFAULT_SIZES.profile, p.profile_path),
        department: p.known_for_department || 'Acting',
        knownFor: (p.known_for ?? [])
          .map((k) => k.title ?? k.name ?? '')
          .filter(Boolean)
          .slice(0, 3),
      }))
  }

  return { movies, shows, cachedMovies, cachedShows, options, refreshOptions, people }
}

export type BrowseApi = ReturnType<typeof createBrowse>
