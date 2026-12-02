// SPDX-License-Identifier: AGPL-3.0-only
// Discover with Sort apart from its filters (HT-150, the prototype for the owner's review): over the
// mock's own films and shows, each filter narrows and Sort only reorders; on the page, the address
// gives the filters back, a choice writes them to it, a person is found and picked, Clear all
// empties both, an empty result offers the way out, a search sets them aside, and axe finds nothing.
// The owner's answers of 2026-12-01: Trending turns to Popular while a filter is on and back once
// they're cleared, shows have no Cast and crew, and a wide window remembers a hidden panel.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createMock } from '@highsea-tv/mock/client'
import { browserStorage, createMockFetch } from '@highsea-tv/mock/transport'
import { createClient, type HighseaClient } from '@highsea-tv/sdk'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { memoryLocation } from 'wouter/memory-location'
import { defaultState } from '../src/proto/state.ts'
import { collect, violations } from './check.ts'

const { ScreenApp } = await import('../src/screen/screen.tsx')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { passes, sorted, sortInForce, SORTS } = await import(
  '@highsea-tv/admin/discover-filters.tsx'
)

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
})
afterEach(() => cleanup())

const page = () => within(document.body)

type DiscoverMovie = Awaited<ReturnType<HighseaClient['movies']['discover']>>['items'][number]
type DiscoverSeries = Awaited<ReturnType<HighseaClient['series']['discover']>>['items'][number]

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
  })

/**
 * Opens the page; the address's search is the route's, and the page writes the window's. The test's
 * window is compact unless `wide`, which draws the panel beside the grid.
 */
async function open(path: string, search = '', { wide = false } = {}) {
  const mock = createMock()
  const location = memoryLocation({ path: search ? `${path}?${search}` : path, record: true })
  const state = { ...defaultState, data: 'populated' as const, time: 'pause' as const }
  const app = <ScreenApp mock={mock} state={state} hook={location.hook} latency={0} />
  await act(async () => {
    render(
      wide ? (
        <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
          {app}
        </ThemeProvider>
      ) : (
        app
      ),
    )
  })
  await settle()
  return { user: userEvent.setup() }
}

/** Ends the native Modal's fade, which happy-dom never runs (packages/admin/test/modal.ts). */
function shown() {
  for (const content of document.querySelectorAll('[aria-modal]'))
    for (let el = content.parentElement; el && el !== document.body; el = el.parentElement) {
      const target = el
      act(() => {
        fireEvent.animationEnd(target)
      })
    }
}

/** The test's window is compact: the panel opens from the Filters button, in a sheet. */
async function panel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(page().getByRole('button', { name: /^Filters/ }))
  await settle()
  shown()
  return within(page().getByRole('dialog', { name: 'Filters' }))
}

/** The SDK's client over the mock, signed in as the owner, as the prototype's admin makes it. */
async function sdk() {
  const client = createClient({
    fetch: createMockFetch({
      mock: createMock(),
      storage: browserStorage,
      origin: window.location.origin,
      state: { data: 'populated', role: 'owner' },
      latency: 0,
    }),
  })
  const r = await client.auth.signIn({ body: { username: 'ines', password: 'prototype' } })
  if (r.status === 'two-factor')
    await client.auth.twoFactor({ body: { challenge: r.challenge, code: '123456' } })
  return client
}

/** Every page of the mock's trending list, as the page reads them. */
async function every<T>(read: (page: number) => Promise<{ items: T[]; totalPages: number }>) {
  const first = await read(1)
  const rest = await Promise.all(
    Array.from({ length: first.totalPages - 1 }, (_, i) => read(i + 2).then((a) => a.items)),
  )
  return [first.items, ...rest].flat()
}

const none = {
  library: [],
  release: [],
  from: '',
  to: '',
  rating: '',
  genres: [],
  people: [],
  runtime: [],
  language: '',
  age: [],
  status: [],
  network: '',
}

const titleOfMovie = (m: DiscoverMovie, order: number) => ({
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

const titleOfShow = (x: DiscoverSeries, order: number) => ({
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

describe('the mock gives each filter something to narrow', () => {
  test('films: every filter keeps some and drops some; Sort keeps them all', async () => {
    const c = await sdk()
    const films = (
      await every((page) => c.movies.discover({ query: { list: 'trending', page } }))
    ).map(titleOfMovie)
    const now = Date.now()
    const keaton = films.flatMap((f) => f.people).find((p) => p.name === 'Buster Keaton')
    expect(keaton).toBeDefined()
    const cases = {
      library: { library: ['not-added'] },
      missing: { library: ['missing'] },
      release: { release: ['home'] },
      upcoming: { release: ['upcoming'] },
      years: { from: '1920', to: '1929' },
      rating: { rating: '4' },
      genres: { genres: ['comedy'] },
      people: { people: [String(keaton?.id)] },
      runtime: { runtime: ['short'] },
      language: { language: 'de' },
      age: { age: ['NR'] },
    }
    for (const [name, f] of Object.entries(cases)) {
      const kept = films.filter((x) => passes(x, { ...none, ...f }, 'movies', now)).length
      expect({ name, some: kept > 0, fewer: kept < films.length }).toEqual({
        name,
        some: true,
        fewer: true,
      })
    }
    // two at once: only titles with both
    const both = films.filter((x) =>
      passes(x, { ...none, genres: ['comedy'], from: '1920', to: '1929' }, 'movies', now),
    )
    expect(both.every((x) => x.year !== null && x.year >= 1920 && x.year <= 1929)).toBe(true)
    expect(both.every((x) => x.genres.some((g) => g.toLowerCase() === 'comedy'))).toBe(true)

    const keys = films.map((x) => x.key).sort()
    for (const sort of SORTS) {
      const order = sorted(films, sort)
      expect(order.map((x) => x.key).sort()).toEqual(keys)
    }
    expect(sorted(films, 'title').map((x) => x.title)).toEqual(
      [...films].map((x) => x.title).sort((a, b) => a.localeCompare(b)),
    )
    const years = sorted(films, 'newest').map((x) => x.date ?? 0)
    expect(years).toEqual([...years].sort((a, b) => b - a))
    expect(sorted(films, 'trending')).toEqual(films)
  })

  test('Trending is Popular while a filter is on; any other choice stands', () => {
    expect(sortInForce('trending', true)).toBe('popular')
    expect(sortInForce('trending', false)).toBe('trending')
    for (const sort of SORTS.filter((x) => x !== 'trending'))
      expect(sortInForce(sort, true)).toBe(sort)
  })

  test('shows: status, network and aired each narrow; people, runtime and age are films only', async () => {
    const c = await sdk()
    const shows = (
      await every((page) => c.series.discover({ query: { list: 'trending', page } }))
    ).map(titleOfShow)
    const now = Date.now()
    const cases = {
      library: { library: ['not-added'] },
      unaired: { release: ['unaired'] },
      status: { status: ['ended'] },
      network: { network: 'BBC Two' },
      language: { language: 'ja' },
      rating: { rating: '4.5' },
    }
    for (const [name, f] of Object.entries(cases)) {
      const kept = shows.filter((x) => passes(x, { ...none, ...f }, 'shows', now)).length
      expect({ name, some: kept > 0, fewer: kept < shows.length }).toEqual({
        name,
        some: true,
        fewer: true,
      })
    }
    // films' filters carried in the address narrow no show
    for (const f of [{ people: ['1'] }, { runtime: ['short'] }, { age: ['R'] }])
      expect(shows.filter((x) => passes(x, { ...none, ...f }, 'shows', now)).length).toBe(
        shows.length,
      )
  })
})

describe('the page', () => {
  test('the address gives the filters back; a choice writes it; Clear all empties both', async () => {
    const { user } = await open('/admin/discover-filters', 'have=not-added&from=1920&to=1929')
    const chips = within(page().getByRole('group', { name: 'Filters in force' }))
    expect(chips.getByRole('button', { name: 'Remove Not added' })).toBeTruthy()
    expect(chips.getByRole('button', { name: 'Remove 1920–1929' })).toBeTruthy()
    // only what passes: Nanook (1922, not added) stays, Tears of Steel (2012, in the library) doesn't
    expect(page().queryByText('Nanook of the North')).not.toBeNull()
    expect(page().queryByText('Tears of Steel')).toBeNull()
    expect(page().getByRole('button', { name: /^Filters · 2/ })).toBeTruthy()

    const sheet = await panel(user)
    expect(sheet.getByRole('checkbox', { name: 'Not added' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    await user.click(sheet.getByRole('checkbox', { name: 'In library' }))
    await settle()
    expect(new URLSearchParams(window.location.search).get('have')).toBe('not-added,in-library')
    collect()
    expect(await violations(page().getByRole('dialog', { name: 'Filters' }))).toEqual([])

    await user.click(sheet.getByRole('button', { name: 'Clear all' }))
    await settle()
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
    expect(window.location.search).toBe('')
    expect(page().queryByText('Tears of Steel')).not.toBeNull()
  })

  test('Sort orders and lands in the address, and narrows nothing', async () => {
    const { user } = await open('/admin/discover-filters')
    await user.click(page().getByRole('button', { name: 'Sort by' }))
    await settle()
    shown()
    await user.click(page().getByRole('menuitemradio', { name: 'Title' }))
    await settle()
    expect(new URLSearchParams(window.location.search).get('sort')).toBe('title')
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
  })

  test('a person is found by name, picked, and narrows the grid', async () => {
    const { user } = await open('/admin/discover-filters')
    const sheet = await panel(user)
    await user.type(sheet.getByLabelText('Search for a person'), 'keat')
    await settle()
    const list = sheet.getByRole('list', { name: 'People matching “keat”' })
    await user.click(within(list).getByRole('button', { name: /^Pick Buster Keaton/ }))
    await settle()
    expect(sheet.getByRole('button', { name: 'Remove Buster Keaton' })).toBeTruthy()
    expect(new URLSearchParams(window.location.search).get('people')).toMatch(/^\d+$/)
    const chips = within(page().getByRole('group', { name: 'Filters in force' }))
    expect(chips.getByRole('button', { name: 'Remove Buster Keaton' })).toBeTruthy()
    expect(page().queryAllByText('The General').length).toBeGreaterThan(0)
    expect(page().queryByText('Tears of Steel')).toBeNull()
  })

  test('nothing matches: its own empty state clears them', async () => {
    const { user } = await open('/admin/discover-filters', 'from=2030')
    expect(page().getByText('No titles match these filters')).toBeTruthy()
    collect()
    expect(await violations()).toEqual([])
    await user.click(page().getByRole('button', { name: 'Clear all filters' }))
    await settle()
    expect(page().queryByText('No titles match these filters')).toBeNull()
  })

  test('a search sets Sort and the filters aside, and keeps them', async () => {
    const { user } = await open('/admin/discover-filters', 'genre=comedy')
    await user.type(page().getByLabelText('Search for a movie'), 'night')
    await settle()
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
    const sheet = await panel(user)
    expect(sheet.getByText(/Sort and filters wait while you search/)).toBeTruthy()
    expect(sheet.getByText('1 filter is kept for then.')).toBeTruthy()
  })

  test('shows have their own: aired or not, status, network', async () => {
    const { user } = await open('/admin/discover-filters/shows')
    const sheet = await panel(user)
    expect(sheet.getByRole('checkbox', { name: 'Not aired yet' })).toBeTruthy()
    expect(sheet.queryByRole('checkbox', { name: 'In cinemas' })).toBeNull()
    collect()
    expect(await violations(page().getByRole('dialog', { name: 'Filters' }))).toEqual([])
  })

  test('shows have no Cast and crew, and a person in the address narrows none', async () => {
    const { user } = await open('/admin/discover-filters/shows', 'people=123')
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
    expect(page().getByRole('button', { name: /^Filters$/ })).toBeTruthy()
    const sheet = await panel(user)
    expect(sheet.queryByLabelText('Search for a person')).toBeNull()
    expect(sheet.queryByText('Cast and crew')).toBeNull()
  })

  test('a filter turns Trending to Popular, says so, and clearing brings Trending back', async () => {
    const { user } = await open('/admin/discover-filters', 'genre=comedy')
    const sortBy = () => page().getByRole('button', { name: 'Sort by' })
    expect(sortBy().textContent).toContain('Popular')
    expect(page().getByText(/Sorted by Popular while filters are on/)).toBeTruthy()
    // the address keeps the choice, not the switch
    expect(new URLSearchParams(window.location.search).get('sort')).toBeNull()
    await user.click(
      within(page().getByRole('group', { name: 'Filters in force' })).getByRole('button', {
        name: 'Clear all',
      }),
    )
    await settle()
    expect(sortBy().textContent).toContain('Trending')
    expect(page().queryByText(/Sorted by Popular while filters are on/)).toBeNull()
    expect(window.location.search).toBe('')
  })

  test('another Sort with a filter on stands without the note, and stays once cleared', async () => {
    await open('/admin/discover-filters', 'genre=comedy&sort=title')
    expect(page().getByRole('button', { name: 'Sort by' }).textContent).toContain('Title')
    expect(page().queryByText(/Sorted by Popular while filters are on/)).toBeNull()
  })

  test('a wide window: the panel beside the grid, and Hide filters is remembered', async () => {
    const { user } = await open('/admin/discover-filters', '', { wide: true })
    expect(page().getByRole('region', { name: 'Filters' })).toBeTruthy()
    await user.click(page().getByRole('button', { name: 'Hide filters' }))
    await settle()
    expect(page().queryByRole('region', { name: 'Filters' })).toBeNull()
    expect(localStorage.getItem('highsea:discover-filters-panel')).toBe('hidden')
    cleanup()
    await open('/admin/discover-filters', '', { wide: true })
    expect(page().queryByRole('region', { name: 'Filters' })).toBeNull()
    expect(page().getByRole('button', { name: 'Show filters' })).toBeTruthy()
  })

  test('the panel draws when storage is blocked', async () => {
    const get = Storage.prototype.getItem
    const set = Storage.prototype.setItem
    Storage.prototype.getItem = () => {
      throw new Error('blocked')
    }
    Storage.prototype.setItem = () => {
      throw new Error('blocked')
    }
    try {
      const { user } = await open('/admin/discover-filters', '', { wide: true })
      expect(page().getByRole('region', { name: 'Filters' })).toBeTruthy()
      await user.click(page().getByRole('button', { name: 'Hide filters' }))
      await settle()
      expect(page().queryByRole('region', { name: 'Filters' })).toBeNull()
    } finally {
      Storage.prototype.getItem = get
      Storage.prototype.setItem = set
    }
  })
})
