// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters (HT-152, ADR 0072): each sort and filter to its TMDB parameters, the
// windows on a fixed day, the joins, the order in force, reading on while the library's state
// filters TMDB's pages (and its bound), the added-only answer from the cached facts, the 10-minute
// cache of list pages, the option lists and the person search, all over the replays.
import { afterEach, describe, expect, test } from 'bun:test'
import { schema } from '@highsea-tv/db'
import { eq } from 'drizzle-orm'
import {
  movieDiscoverQuery,
  movieQuery,
  narrows,
  PAGE_CACHE_MS,
  READ_ON_PAGES,
  showDiscoverQuery,
  showQuery,
  sortInForce,
} from '../src/index.ts'
import { setup } from './helpers.ts'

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
  await t.metadata.settings.update({ region: 'US' })
  t.fetch.requests.length = 0
  return t
}

const TODAY = '2026-12-01'
/** The query's set parameters, as TMDB is sent them. */
const films = (...a: Parameters<typeof movieQuery>) =>
  Object.fromEntries(
    Object.entries(movieDiscoverQuery(movieQuery(...a))).filter(([, v]) => v !== undefined),
  )
const shows = (...a: Parameters<typeof showQuery>) =>
  Object.fromEntries(
    Object.entries(showDiscoverQuery(showQuery(...a))).filter(([, v]) => v !== undefined),
  )
const queryOf = (request: string) =>
  Object.fromEntries(new URL(request.split(' ')[1] as string, 'https://x').searchParams)
const paths = (requests: string[]) =>
  requests.map((r) => new URL(r.split(' ')[1] as string, 'https://x').pathname)

describe('the query', () => {
  const base = { include_adult: false, include_video: false }
  test('each sort is one sort_by, with Top rated’s floor and Newest’s today', () => {
    expect(films('popular', {}, TODAY, 'US')).toEqual({ ...base, sort_by: 'popularity.desc' })
    expect(films('rating', {}, TODAY, 'US')).toEqual({
      ...base,
      sort_by: 'vote_average.desc',
      'vote_count.gte': 200,
    })
    expect(films('newest', {}, TODAY, 'US')).toEqual({
      ...base,
      sort_by: 'primary_release_date.desc',
      'primary_release_date.lte': TODAY,
    })
    expect(films('oldest', {}, TODAY, 'US').sort_by).toBe('primary_release_date.asc')
    expect(films('title', {}, TODAY, 'US').sort_by).toBe('title.asc')
    expect(shows('newest', {}, TODAY)).toMatchObject({
      sort_by: 'first_air_date.desc',
      'first_air_date.lte': TODAY,
    })
    expect(shows('title', {}, TODAY).sort_by).toBe('name.asc')
  })

  test('the release windows, in the region, on a fixed day', () => {
    expect(films('popular', { release: 'cinemas' }, TODAY, 'GB')).toMatchObject({
      with_release_type: '3|2',
      'release_date.gte': '2026-10-17',
      'release_date.lte': TODAY,
      region: 'GB',
    })
    expect(films('popular', { release: 'upcoming' }, TODAY, 'GB')).toMatchObject({
      with_release_type: '3|2|4|5',
      'release_date.gte': '2026-12-02',
      region: 'GB',
    })
    expect(films('popular', { release: 'home' }, TODAY, 'GB')).toMatchObject({
      with_release_type: '4|5',
      'release_date.lte': TODAY,
    })
    // Coming soon lifts Newest's bound
    expect(films('newest', { release: 'upcoming' }, TODAY, 'US')['primary_release_date.lte']).toBe(
      undefined,
    )
    // shows: Aired by today, Not aired yet from tomorrow with the undated counted in, both none
    expect(shows('popular', { release: ['aired'] }, TODAY)['first_air_date.lte']).toBe(TODAY)
    expect(shows('popular', { release: ['unaired'] }, TODAY)).toMatchObject({
      'first_air_date.gte': '2026-12-02',
      include_null_first_air_dates: true,
    })
    expect(shows('popular', { release: ['aired', 'unaired'] }, TODAY)).toEqual(
      shows('popular', {}, TODAY),
    )
    // Aired and a To year both bound .lte: the earlier is sent
    expect(shows('popular', { release: ['aired'], to: 2010 }, TODAY)['first_air_date.lte']).toBe(
      '2010-12-31',
    )
    expect(
      shows('popular', { release: ['unaired'], from: 2030 }, TODAY)['first_air_date.gte'],
    ).toBe('2030-01-01')
  })

  test('the joins: genres any (|), people all (,), statuses any (|); one network', () => {
    expect(
      films('popular', { genres: [878, 28], people: [8635, 10530] }, TODAY, 'US'),
    ).toMatchObject({ with_genres: '878|28', with_people: '8635,10530' })
    expect(shows('popular', { status: ['returning'] }, TODAY).with_status).toBe('0|1|2')
    expect(shows('popular', { status: ['ended'] }, TODAY).with_status).toBe('3|4')
    expect(shows('popular', { status: ['returning', 'ended'] }, TODAY).with_status).toBe(undefined)
    expect(shows('popular', { network: 49 }, TODAY).with_networks).toBe(49)
  })

  test('years, stars, runtimes and the language', () => {
    expect(films('popular', { from: 1920, to: 1929 }, TODAY, 'US')).toMatchObject({
      'primary_release_date.gte': '1920-01-01',
      'primary_release_date.lte': '1929-12-31',
    })
    expect(films('popular', { rating: 4 }, TODAY, 'US')).toMatchObject({
      'vote_average.gte': 8,
      'vote_count.gte': 50,
    })
    expect(films('rating', { rating: 4.5 }, TODAY, 'US')['vote_count.gte']).toBe(200)
    expect(films('popular', { runtime: 'short' }, TODAY, 'US')).toMatchObject({
      'with_runtime.lte': 39,
    })
    expect(films('popular', { runtime: 'feature' }, TODAY, 'US')).toMatchObject({
      'with_runtime.gte': 40,
      'with_runtime.lte': 120,
    })
    expect(films('popular', { runtime: 'long' }, TODAY, 'US')).toMatchObject({
      'with_runtime.gte': 121,
    })
    expect(films('popular', { language: 'de' }, TODAY, 'US').with_original_language).toBe('de')
  })

  test('Trending gives way to Popular while a filter is on', () => {
    expect(narrows({})).toBe(false)
    expect(narrows({ release: ['aired', 'unaired'], status: ['returning', 'ended'] })).toBe(false)
    expect(narrows({ release: ['aired'] })).toBe(true)
    expect(narrows({ genres: [35] })).toBe(true)
    expect(sortInForce('trending', true)).toBe('popular')
    expect(sortInForce('trending', false)).toBe('trending')
    expect(sortInForce('title', true)).toBe('title')
  })
})

describe('browsing TMDB', () => {
  test('nothing narrows: Trending’s list; a filter: Discover, by Popular', async () => {
    const t = await open()
    const trending = await t.metadata.discover.browseMovies('trending', {}, {})
    expect(trending.sortInForce).toBe('trending')
    expect(paths(t.fetch.requests)).toEqual(['/3/trending/movie/week'])
    const comedy = await t.metadata.discover.browseMovies('trending', { people: [8635, 10530] }, {})
    expect(comedy.sortInForce).toBe('popular')
    expect(comedy.results.map((m) => m.title)).toEqual(['The General', 'Sherlock Jr.'])
    expect(comedy.nextPage).toBeNull()
    const sent = queryOf(t.fetch.requests.at(-1) as string)
    expect(sent).toMatchObject({ sort_by: 'popularity.desc', with_people: '8635,10530' })
  })

  test('the windows answer on the recordings’ day and on any later one', async () => {
    const t = await open()
    const soon = await t.metadata.discover.browseMovies('popular', { release: 'upcoming' }, {})
    expect(soon.results.map((m) => m.title)).toEqual(['Spider-Man: Brand New Day'])
    t.clock.advance(30 * 86_400_000)
    t.fetch.requests.length = 0
    await t.metadata.discover.browseMovies('popular', { release: 'cinemas' }, {})
    expect(queryOf(t.fetch.requests[0] as string)['release_date.gte']).toBe('2026-11-16')
  })

  test('a search sets the filters aside', async () => {
    const t = await open()
    const found = await t.metadata.discover.browseMovies(
      'title',
      { genres: [27] },
      { query: 'sintel' },
    )
    expect(found.sortInForce).toBe('title')
    expect(paths(t.fetch.requests)).toEqual(['/3/search/movie'])
  })

  test('the library’s state reads on through TMDB’s pages, up to 5 an answer', async () => {
    const t = await open()
    // keep nothing on the first page, everything after: the answer reads page 2 to fill
    const page1 = (await t.metadata.discover.browseMovies('popular', {}, {})).results.map(
      (m) => m.id,
    )
    t.fetch.requests.length = 0
    const later = await t.metadata.discover.browseMovies(
      'popular',
      {},
      { keep: () => (id) => !page1.includes(id) },
    )
    expect(later.results.length).toBe(17)
    expect(later.results.some((m) => page1.includes(m.id))).toBe(false)
    expect(later.nextPage).toBeNull()

    // a long list, all dropped: five pages, then where to read on
    const long = await open({
      onRequest: (url) =>
        url.pathname === '/3/discover/movie' && url.searchParams.get('with_genres') === '99'
          ? Response.json({
              page: Number(url.searchParams.get('page')),
              total_pages: 40,
              total_results: 800,
              results: Array.from({ length: 20 }, (_, i) => ({
                id: Number(url.searchParams.get('page')) * 100 + i,
                title: `Film ${i}`,
                genre_ids: [99],
              })),
            })
          : undefined,
    })
    const none = await long.metadata.discover.browseMovies(
      'popular',
      { genres: [99] },
      { page: 3, keep: () => () => false },
    )
    expect(long.fetch.requests).toHaveLength(READ_ON_PAGES)
    expect(none).toMatchObject({ page: 3, nextPage: 8, results: [] })
  })

  test('only added states: the cached facts answer, filtered and in Sort’s order, no TMDB call', async () => {
    const t = await open()
    for (const id of [961, 992, 25768, 19]) await t.metadata.movie(id)
    t.fetch.requests.length = 0
    const keaton = t.metadata.discover.cachedMovies([961, 992, 25768, 19], 'title', {
      people: [8635],
    })
    expect(keaton.results.map((m) => m.title)).toEqual([
      'Sherlock Jr.',
      'Steamboat Bill, Jr.',
      'The General',
    ])
    expect(keaton).toMatchObject({ page: 1, totalPages: 1, nextPage: null, sortInForce: 'title' })
    const all = t.metadata.discover.cachedMovies([961, 992, 25768, 19], 'trending', {})
    expect(all.sortInForce).toBe('popular')
    expect(all.results).toHaveLength(4)
    expect(t.fetch.requests).toEqual([])
  })

  test('an added-only answer reads a title’s response once, until its row is fetched again', async () => {
    const t = await open()
    for (const id of [961, 992]) await t.metadata.movie(id)
    const ids = [961, 992]
    const titles = () =>
      t.metadata.discover.cachedMovies(ids, 'title', {}).results.map((m) => m.title)
    expect(titles()).toEqual(['Sherlock Jr.', 'The General'])
    const { movieMetadata } = schema
    const row = t.db.select().from(movieMetadata).where(eq(movieMetadata.tmdbId, 961)).get()
    const data = { ...(row?.data as object), title: 'Renamed' }
    // the response changes but not its stamp: the kept summary answers, the JSON isn't read again
    t.db.update(movieMetadata).set({ data }).where(eq(movieMetadata.tmdbId, 961)).run()
    expect(titles()).toEqual(['Sherlock Jr.', 'The General'])
    // a refresh stamps the row: read again
    t.db
      .update(movieMetadata)
      .set({ fetchedAt: (row?.fetchedAt ?? 0) + 1 })
      .where(eq(movieMetadata.tmdbId, 961))
      .run()
    expect(titles()).toEqual(['Renamed', 'Sherlock Jr.'])
    // a title marked gone drops out
    t.db.update(movieMetadata).set({ goneAt: 1 }).where(eq(movieMetadata.tmdbId, 992)).run()
    expect(titles()).toEqual(['Renamed'])
  })

  test('an added-only show carries its card’s facts, as the cached show has them', async () => {
    const t = await open()
    await t.metadata.show(87108)
    const [chernobyl] = t.metadata.discover.cachedShows([87108], 'popular', {}).results
    const cached = t.metadata.cachedShow(87108)
    expect(chernobyl?.listing).toEqual({
      endYear: cached?.endYear ?? null,
      seasons: cached?.seasons.filter((s) => s.number !== 0).length ?? 0,
      network: cached?.network ?? null,
    })
    expect(chernobyl?.listing).toEqual({ endYear: 2019, seasons: 1, network: 'HBO' })
  })

  test('the status codes pin TMDB’s names: Ended holds the shows known to have ended', async () => {
    const t = await open()
    const ended = await t.metadata.discover.browseShows('popular', { status: ['ended'] }, {})
    expect(ended.results.map((s) => s.id)).toEqual([87108, 2996])
    const hbo = await t.metadata.discover.browseShows('popular', { network: 49 }, {})
    expect(hbo.results.map((s) => s.title)).toEqual(['Chernobyl'])
  })

  test('a list page is kept 10 minutes: a second read asks TMDB nothing, after it asks again', async () => {
    const t = await open()
    await t.metadata.discover.browseMovies('rating', {}, {})
    await t.metadata.discover.browseMovies('rating', {}, {})
    expect(t.fetch.requests).toHaveLength(1)
    t.clock.advance(PAGE_CACHE_MS + 1)
    await t.metadata.discover.browseMovies('rating', {}, {})
    expect(t.fetch.requests).toHaveLength(2)
  })
})

describe('the panel’s lists', () => {
  test('TMDB’s genres and languages, read with the key, else highsea’s English genres', async () => {
    const t = await open()
    const movies = await t.metadata.discover.options('movie')
    expect(movies.genres).toContainEqual({ id: 878, name: 'Science Fiction' })
    expect(movies.languages).toContainEqual({ code: 'de', name: 'German' })
    expect((await t.metadata.discover.options('tv')).genres).toContainEqual({
      id: 10765,
      name: 'Sci-Fi & Fantasy',
    })
    const keyless = await open({ key: false })
    const fallback = await keyless.metadata.discover.options('movie')
    expect(fallback.genres).toContainEqual({ id: 35, name: 'Comedy' })
    expect(fallback.languages).toEqual([])
  })

  test('people: TMDB’s search, with their department and titles; one letter finds nobody', async () => {
    const t = await open()
    const found = await t.metadata.discover.people('keaton')
    expect(found[0]).toMatchObject({ id: 8635, name: 'Buster Keaton', department: 'Directing' })
    expect(found[0]?.knownFor.length).toBeGreaterThan(0)
    expect(found[0]?.knownFor.length).toBeLessThanOrEqual(3)
    expect(found[0]?.photo).toContain('/api/v1/images/')
    t.fetch.requests.length = 0
    expect(await t.metadata.discover.people('k')).toEqual([])
    expect(t.fetch.requests).toEqual([])
  })
})
