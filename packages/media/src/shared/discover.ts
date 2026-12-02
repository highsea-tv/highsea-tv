// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters, from the routes' parameters to the metadata service's (HT-152, ADR
// 0072), the same for films (apps/server's handler) and shows (../shows/admin.ts). The library's
// state is ours (the owner's answer 1 of 2026-12-02):
// - with Not added among the picks (or nothing picked), TMDB's pages are read and each filtered on
//   our side, reading on (`keep`), so a missing film shows where TMDB's order puts it;
// - with only added states picked, the library's own rows answer, filtered and sorted on their
//   cached facts, complete and in one answer, with no TMDB call.
import { AppError } from '@highsea-tv/core'
import type {
  Browse,
  DiscoverSort,
  FilmWindow,
  Keep,
  MovieFilters,
  Runtime,
  ShowFilters,
  ShowStatus,
  ShowWindow,
} from '@highsea-tv/metadata'

type LibraryState = 'not-added' | 'missing' | 'downloading' | 'in-library'
const STATES: readonly LibraryState[] = ['not-added', 'missing', 'downloading', 'in-library']

/** The routes' parameters, as the contract parses them (`@highsea-tv/api-contract` › DiscoverQuery). */
export type DiscoverParams = {
  query?: string
  sort?: DiscoverSort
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

const list = (v: string | undefined) => (v ? [...new Set(v.split(','))] : [])
const ids = (v: string | undefined) => {
  const all = list(v).map(Number)
  return all.length ? all : undefined
}

/**
 * A parameter the kind hasn't answers 400 (docs/plans/discover-filters.md › The query): the admin
 * keeps a filter the kind hasn't out of its request, so the server never narrows unseen.
 */
export function refuseOthers(
  given: Record<string, string | undefined>,
  names: readonly string[],
  kind: 'films' | 'shows',
) {
  for (const name of names)
    if (given[name] !== undefined)
      throw new AppError(
        'invalid',
        kind === 'films' ? `Films have no ${name} filter.` : `Shows have no ${name} filter.`,
        { field: name, reason: 'not-for-this-kind' },
      )
}

export const movieFilters = (p: DiscoverParams): MovieFilters => ({
  release: p.release as FilmWindow | undefined,
  from: p.from,
  to: p.to,
  rating: p.rating !== undefined ? Number(p.rating) : undefined,
  genres: ids(p.genre),
  people: ids(p.people),
  runtime: p.runtime as Runtime | undefined,
  language: p.lang,
})

export const showFilters = (p: DiscoverParams): ShowFilters => ({
  release: p.release ? (list(p.release) as ShowWindow[]) : undefined,
  from: p.from,
  to: p.to,
  rating: p.rating !== undefined ? Number(p.rating) : undefined,
  genres: ids(p.genre),
  language: p.lang,
  status: p.status ? (list(p.status) as ShowStatus[]) : undefined,
  network: p.network,
})

/** The library states picked; null when none or all four are, which narrows nothing. */
export function haveOf(have: string | undefined): LibraryState[] | null {
  const picked = list(have).filter((s): s is LibraryState => STATES.includes(s as LibraryState))
  return picked.length && picked.length < STATES.length ? picked : null
}

/** The library's side of one kind: its titles, and where each id stands. */
export type LibrarySide = {
  /** TMDB ids of every title of the kind in the library. */
  ids(): number[]
  states(ids: readonly number[]): (id: number) => LibraryState
}

/** One kind's metadata calls (`metadata.discover`'s films or shows). */
export type DiscoverSource<T, F> = {
  browse(
    sort: DiscoverSort,
    filters: F,
    options: { query?: string; page?: number; keep?: Keep },
  ): Promise<Browse<T>>
  cached(ids: readonly number[], sort: DiscoverSort, filters: F): Browse<T>
}

/**
 * The answer for one kind: TMDB's pages read on and filtered by the library's state, or, with only
 * added states picked, the library's own rows on their cached facts.
 */
export function discoverWith<T, F>(
  p: DiscoverParams,
  filters: F,
  source: DiscoverSource<T, F>,
  library: LibrarySide,
): Promise<Browse<T>> | Browse<T> {
  const sort = p.sort ?? 'trending'
  const query = p.query?.trim() ?? ''
  const have = query ? null : haveOf(p.have)
  if (have && !have.includes('not-added')) {
    const all = library.ids()
    const stateOf = library.states(all)
    return source.cached(
      all.filter((id) => have.includes(stateOf(id))),
      sort,
      filters,
    )
  }
  const keep: Keep | undefined = have
    ? (page) => {
        const stateOf = library.states(page)
        return (id) => have.includes(stateOf(id))
      }
    : undefined
  return source.browse(sort, filters, { query, page: p.page, keep })
}

/** The contract's paging fields for an answer. */
export const pagingOf = (b: Browse<unknown>) => ({
  page: b.page,
  totalPages: b.totalPages,
  totalResults: b.totalResults,
  nextPage: b.nextPage,
  more: b.nextPage !== null,
  sortInForce: b.sortInForce,
})
