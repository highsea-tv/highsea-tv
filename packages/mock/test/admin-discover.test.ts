// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters as the mock answers them (HT-152): HT-150's prototype cases, moved
// from the page's client to the routes. Each filter narrows and Sort only reorders; Trending gives
// way to Popular while a filter is on; the library's state reads on through TMDB's pages, or answers
// from the library alone; the panel's options, the people search and the network search, before
// and after TMDB's network list is fetched.
import { describe, expect, test } from 'bun:test'
import { routes } from '@highsea-tv/api-contract'
import { createMockFetch, memoryStorage } from '@highsea-tv/mock/transport'
import { createClient, type HighseaClient } from '@highsea-tv/sdk'

const LAN = 'http://192.168.1.20:3000'
const device = { name: 'Ines’s Mac', client: 'desktop' as const, appVersion: '0.3.0' }

async function signedIn(networks: 'fetched' | 'before' = 'fetched') {
  const fetch = createMockFetch({ latency: 0, storage: memoryStorage(), state: { networks } })
  const anon = createClient({ baseUrl: LAN, fetch })
  let r = await anon.auth.signIn({ body: { username: 'ines', password: 'x', device } })
  if (r.status === 'two-factor')
    r = await anon.auth.twoFactor({ body: { challenge: r.challenge, code: '123456' } })
  if (r.status !== 'signed-in' || !r.token) throw new Error('not signed in')
  return createClient({ baseUrl: LAN, fetch, token: r.token })
}

type Schema = { parse(value: unknown): unknown }
const shaped = (route: { responses: Record<number, unknown> }, value: unknown) =>
  (
    route.responses as Record<number, { content: { 'application/json': { schema: Schema } } }>
  )[200]?.content['application/json'].schema.parse(value)

type Films = NonNullable<Parameters<HighseaClient['movies']['discover']>[0]>['query']
type Shows = NonNullable<Parameters<HighseaClient['series']['discover']>[0]>['query']

/** Every answer from the first page on, each asking for the page the last said to read next. */
async function all<T>(
  read: (page: number) => Promise<{ items: T[]; nextPage: number | null }>,
): Promise<T[]> {
  const items: T[] = []
  for (let page: number | null = 1, n = 0; page !== null && n < 50; n++) {
    const a = await read(page)
    items.push(...a.items)
    page = a.nextPage
  }
  return items
}

const films = (c: HighseaClient, q: Films = {}) =>
  all((page) => c.movies.discover({ query: { ...q, page } }))
const shows = (c: HighseaClient, q: Shows = {}) =>
  all((page) => c.series.discover({ query: { ...q, page } }))

describe('films', () => {
  test('every filter keeps some and drops some; two at once keep only both', async () => {
    const c = await signedIn()
    const every = await films(c)
    const keaton = (await c.movies.discoverPeople({ query: { query: 'Buster Keaton' } })).items[0]
    expect(keaton?.name).toBe('Buster Keaton')
    const cases: Record<string, Films> = {
      'not added': { have: 'not-added' },
      missing: { have: 'missing' },
      'at home': { release: 'home' },
      'coming soon': { release: 'upcoming' },
      '1920s': { from: 1920, to: 1929 },
      'four stars': { rating: '4' },
      comedy: { genre: '35' },
      keaton: { people: String(keaton?.id) },
      short: { runtime: 'short' },
      german: { lang: 'de' },
    }
    for (const [name, q] of Object.entries(cases)) {
      const kept = (await films(c, q)).length
      expect({ name, some: kept > 0, fewer: kept < every.length }).toEqual({
        name,
        some: true,
        fewer: true,
      })
    }
    const both = await films(c, { genre: '35', from: 1920, to: 1929 })
    expect(both.length).toBeGreaterThan(0)
    expect(both.every((x) => x.year !== null && x.year >= 1920 && x.year <= 1929)).toBe(true)
    expect(both.every((x) => x.genres.some((g) => /comedy/i.test(g)))).toBe(true)
  })

  test('Sort reorders and narrows nothing, but Top rated’s votes and Newest’s today', async () => {
    const c = await signedIn()
    const every = await films(c)
    const keys = every.map((x) => x.id).sort()
    for (const sort of ['popular', 'oldest', 'title'] as const)
      expect((await films(c, { sort })).map((x) => x.id).sort()).toEqual(keys)
    const titles = (await films(c, { sort: 'title' })).map((x) => x.title)
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    const newest = await films(c, { sort: 'newest' })
    const days = newest.map((x) => x.releaseDate ?? '')
    expect(days).toEqual([...days].sort().reverse())
    // released by today: the mock's coming films are left out, as TMDB's bound leaves them
    expect(newest.length).toBeLessThan(every.length)
    expect((await films(c, { sort: 'rating' })).every((x) => x.voteCount >= 200)).toBe(true)
  })

  test('Trending is Popular while a filter is on; any other choice stands', async () => {
    const c = await signedIn()
    const plain = await c.movies.discover({ query: {} })
    shaped(routes.movies.discover, plain)
    expect(plain.sortInForce).toBe('trending')
    expect((await c.movies.discover({ query: { genre: '35' } })).sortInForce).toBe('popular')
    expect((await c.movies.discover({ query: { have: 'missing,not-added' } })).sortInForce).toBe(
      'popular',
    )
    expect((await c.movies.discover({ query: { genre: '35', sort: 'title' } })).sortInForce).toBe(
      'title',
    )
    // a search sets the filters aside
    const found = await c.movies.discover({ query: { query: 'steel', genre: '27' } })
    expect(found.items.map((x) => x.title)).toContain('Tears of Steel')
  })

  test('the library’s state reads on through the pages, or answers from the library', async () => {
    const c = await signedIn()
    const first = await c.movies.discover({ query: { have: 'not-added' } })
    expect(first.items.every((x) => x.libraryState === 'not-added')).toBe(true)
    expect(first.items.length).toBeLessThanOrEqual(20)
    expect(first.more).toBe(first.nextPage !== null)
    // a first page with library films among TMDB's 20 reads the next to fill the answer
    if (first.more) expect(first.nextPage).toBeGreaterThan(1)
    const added = await c.movies.discover({ query: { have: 'in-library,missing' } })
    expect(added.more).toBe(false)
    expect(added.nextPage).toBeNull()
    expect(added.items.length).toBeGreaterThan(0)
    expect(added.items.every((x) => ['in-library', 'missing'].includes(x.libraryState))).toBe(true)
  })

  test('the panel’s options and the people search', async () => {
    const c = await signedIn()
    const options = await c.movies.discoverOptions()
    shaped(routes.movies.discoverOptions, options)
    expect(options.genres).toContainEqual({ id: 35, name: 'Comedy' })
    expect(options.languages).toContainEqual({ code: 'de', name: 'German' })
    const people = await c.movies.discoverPeople({ query: { query: 'keat' } })
    shaped(routes.movies.discoverPeople, people)
    const keaton = people.items.find((p) => p.name === 'Buster Keaton')
    expect(keaton?.knownFor.length).toBeGreaterThan(0)
    expect(keaton?.knownFor.length).toBeLessThanOrEqual(3)
    expect((await c.movies.discoverPeople({ query: { query: 'k' } })).items).toEqual([])
  })
})

describe('shows', () => {
  test('status, network, aired and the rest each narrow', async () => {
    const c = await signedIn()
    const every = await shows(c)
    const cases: Record<string, Shows> = {
      'not added': { have: 'not-added' },
      unaired: { release: 'unaired' },
      ended: { status: 'ended' },
      'BBC Two': { network: 332 },
      japanese: { lang: 'ja' },
      'four and a half stars': { rating: '4.5' },
    }
    for (const [name, q] of Object.entries(cases)) {
      const kept = (await shows(c, q)).length
      expect({ name, some: kept > 0, fewer: kept < every.length }).toEqual({
        name,
        some: true,
        fewer: true,
      })
    }
    // both windows, or both statuses, are no filter, and Trending stands
    const both = await c.series.discover({
      query: { release: 'aired,unaired', status: 'returning,ended' },
    })
    expect(both.sortInForce).toBe('trending')
    expect((await shows(c, { release: 'aired,unaired' })).length).toBe(every.length)
  })

  test('the network search: the library’s first, by id, and before the list is fetched', async () => {
    const c = await signedIn()
    const bbc = await c.series.discoverNetworks({ query: { query: 'bbc' } })
    shaped(routes.series.discoverNetworks, bbc)
    expect(bbc.source).toBe('tmdb')
    // BBC Two has a library show, so it leads BBC One
    expect(bbc.items.map((n) => n.name)).toEqual(['BBC Two', 'BBC One'])
    expect((await c.series.discoverNetworks({ query: { id: 332 } })).items).toEqual([
      { id: 332, name: 'BBC Two' },
    ])
    // "max" starts a word in HBO Max only
    expect((await c.series.discoverNetworks({ query: { query: 'max' } })).items[0]?.name).toBe(
      'HBO Max',
    )

    const before = await signedIn('before')
    const library = await before.series.discoverNetworks({ query: {} })
    expect(library.source).toBe('library')
    expect(library.items.length).toBeGreaterThan(0)
    expect(library.items.some((n) => n.name === 'BBC One')).toBe(false)
  })

  test('the options: TMDB’s TV genres', async () => {
    const c = await signedIn()
    const options = await c.series.discoverOptions()
    shaped(routes.series.discoverOptions, options)
    expect(options.genres).toContainEqual({ id: 10765, name: 'Sci-Fi & Fantasy' })
    expect(options.languages.map((l) => l.code)).toContain('ja')
  })
})
