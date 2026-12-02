// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Available tab (HT-148): the query highsea sends TMDB's discover endpoints, from their
// documented parameters (src/tmdb/discover.ts), and the recordings that answer it on any day.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  availableMovies,
  availableShows,
  keyUrl,
  localDay,
  movieDiscoverQuery,
  showDiscoverQuery,
} from '../src/index.ts'
import { DAY, setup } from './helpers.ts'

let cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups) c()
  cleanups = []
})
const open = async (options?: Parameters<typeof setup>[0]) => {
  const t = await setup(options)
  cleanups.push(t.cleanup)
  // noon UTC, so the server's local day is 2026-12-01 in any time zone within 11 hours of UTC
  t.clock.set(Date.UTC(2026, 11, 1, 12))
  return t
}

/** The request's query, without the path, as a plain object. */
const queryOf = (request: string) =>
  Object.fromEntries(new URL(request.split(' ')[1] as string, 'https://x').searchParams)

describe('the query', () => {
  test('films: digital or physical, in the region, by today, the most popular first', () => {
    expect(movieDiscoverQuery(availableMovies('2026-12-01', 'GB'))).toEqual({
      sort_by: 'popularity.desc',
      include_adult: false,
      include_video: false,
      with_release_type: '4|5',
      'release_date.lte': '2026-12-01',
      region: 'GB',
    })
  })

  test('shows: first aired by today, the most popular first', () => {
    expect(showDiscoverQuery(availableShows('2026-12-01'))).toEqual({
      sort_by: 'popularity.desc',
      include_adult: false,
      include_null_first_air_dates: false,
      'first_air_date.lte': '2026-12-01',
    })
  })

  test('a filter left out sends no parameter, for the sort and filter options to come', () => {
    expect(movieDiscoverQuery({ sort: 'vote_average.desc' })).toEqual({
      sort_by: 'vote_average.desc',
      include_adult: false,
      include_video: false,
      with_release_type: undefined,
      'release_date.lte': undefined,
      region: undefined,
    })
  })

  test('today is the server’s local day', () => {
    const d = new Date(2026, 0, 5, 23, 59)
    expect(localDay(d.getTime())).toBe('2026-01-05')
  })
})

describe('the Available list', () => {
  test('films: GET /3/discover/movie with the server’s language, region and today', async () => {
    const t = await open()
    await t.metadata.settings.update({ region: 'US' })
    t.fetch.requests.length = 0
    const page = await t.metadata.discover.list('available')
    expect(t.fetch.requests).toHaveLength(1)
    const sent = t.fetch.requests[0] as string
    expect(sent.startsWith('GET /3/discover/movie?')).toBe(true)
    expect(queryOf(sent)).toEqual({
      include_adult: 'false',
      include_video: 'false',
      language: 'en-US',
      page: '1',
      region: 'US',
      'release_date.lte': '2026-12-01',
      sort_by: 'popularity.desc',
      with_release_type: '4|5',
    })
    expect(page.page).toBe(1)
    expect(page.results.length).toBeGreaterThan(5)
    expect(page.results[0]).toMatchObject({ id: 597, title: 'Titanic' })
  })

  test('the region is the metadata settings’ region, and the page is passed on', async () => {
    const asked: URL[] = []
    const t = await open({
      onRequest: (url) => {
        asked.push(url)
        return Response.json({ page: 3, total_pages: 4, total_results: 61, results: [] })
      },
    })
    await t.metadata.settings.update({ region: 'GB' })
    const page = await t.metadata.discover.list('available', 3)
    const url = asked.at(-1) as URL
    expect(url.searchParams.get('region')).toBe('GB')
    expect(url.searchParams.get('page')).toBe('3')
    expect(page).toEqual({ page: 3, totalPages: 4, totalResults: 61, results: [] })
  })

  test('every film it answers is out at home by highsea’s own reading of its release dates', async () => {
    const t = await open()
    await t.metadata.settings.update({ region: 'US' })
    const page = await t.metadata.discover.list('available')
    for (const film of page.results) {
      const { releases } = await t.metadata.movie(film.id)
      const home = [releases.digital, releases.physical].filter((d): d is string => d !== null)
      expect(home.some((d) => d <= '2026-12-01')).toBe(true)
    }
  })

  test('shows: GET /3/discover/tv, each first aired by today', async () => {
    const t = await open()
    t.fetch.requests.length = 0
    const page = await t.metadata.discover.availableShows()
    const sent = t.fetch.requests[0] as string
    expect(sent.startsWith('GET /3/discover/tv?')).toBe(true)
    expect(queryOf(sent)).toEqual({
      'first_air_date.lte': '2026-12-01',
      include_adult: 'false',
      include_null_first_air_dates: 'false',
      language: 'en-US',
      page: '1',
      sort_by: 'popularity.desc',
    })
    expect(page.results.length).toBeGreaterThan(5)
    for (const s of page.results) expect(s.year ?? 0).toBeLessThanOrEqual(2026)
  })

  test('a recording answers on any day: its dates key relative to the day it was made', async () => {
    const t = await open()
    await t.metadata.settings.update({ region: 'US' })
    t.clock.advance(40 * DAY)
    const page = await t.metadata.discover.list('available')
    expect(queryOf(t.fetch.requests.at(-1) as string)['release_date.lte']).toBe('2027-01-10')
    expect(page.results.length).toBeGreaterThan(5)
    const dated = 'https://api.themoviedb.org/3/discover/tv?first_air_date.lte=2027-01-10'
    expect(keyUrl(dated, '2027-01-10')).toBe(
      'https://api.themoviedb.org/3/discover/tv?first_air_date.lte=today',
    )
    // HT-152: tomorrow and 45 days back are relative too; any other day is a fixed date
    expect(
      keyUrl(
        'https://api.themoviedb.org/3/discover/movie?release_date.gte=2026-11-26&release_date.lte=2027-01-11',
        '2027-01-10',
      ),
    ).toBe(
      'https://api.themoviedb.org/3/discover/movie?release_date.gte=today-45&release_date.lte=today%2B1',
    )
    expect(
      keyUrl(
        'https://api.themoviedb.org/3/discover/tv?first_air_date.lte=2010-12-31',
        '2027-01-10',
      ),
    ).toBe('https://api.themoviedb.org/3/discover/tv?first_air_date.lte=2010-12-31')
    expect(keyUrl(dated)).toBe(dated)
    // a request with no dated parameter keys as it always did
    const plain = 'https://api.themoviedb.org/3/movie/popular?language=en-US&page=1&region=US'
    expect(keyUrl(plain)).toBe(plain)
  })
})
