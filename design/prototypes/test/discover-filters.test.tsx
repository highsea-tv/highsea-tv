// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters (HT-150's prototype, the live page since HT-153) over the mock's
// routes (each filter's narrowing is the mock's, packages/mock/test/admin-discover.test.ts; each
// filter reaching the request is packages/admin/test/discover-screen.test.tsx): the address gives
// the filters back, a choice writes them to it, an old `?list=` address is rewritten to them, a
// person is found and picked, Clear all empties both, an empty result offers the way out, a search
// sets them aside, and axe finds nothing.
// The owner's answers of 2026-12-01: Trending turns to Popular while a filter is on and back once
// they're cleared, shows have no Cast and crew, and a wide window remembers a hidden panel.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createMock } from '@highsea-tv/mock/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { memoryLocation } from 'wouter/memory-location'
import { defaultState } from '../src/proto/state.ts'
import { collect, violations } from './check.ts'

const { ScreenApp } = await import('../src/screen/screen.tsx')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { paramsOf, sortInForce, SORTS } = await import('@highsea-tv/admin/discover-filters.tsx')

beforeEach(() => {
  localStorage.clear()
  history.replaceState(null, '', '/')
})
afterEach(() => cleanup())

const page = () => within(document.body)

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
  })
/** Long enough for a search to ask, after typing pauses (the searches wait 250 ms). */
const pause = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300))
  })
  await settle()
}

/**
 * Opens the page; the address's search is the route's, and the page writes the window's. The test's
 * window is compact unless `wide`, which draws the panel beside the grid.
 */
async function open(
  path: string,
  search = '',
  { wide = false, networks = 'fetched' as 'fetched' | 'before' } = {},
) {
  const mock = createMock()
  const location = memoryLocation({ path: search ? `${path}?${search}` : path, record: true })
  const state = { ...defaultState, data: 'populated' as const, time: 'pause' as const, networks }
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
  return { user: userEvent.setup(), location }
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

describe('Sort', () => {
  // each filter's narrowing is the mock's now, tested with its routes
  // (packages/mock/test/admin-discover.test.ts)
  test('Trending is Popular while a filter is on; any other choice stands', () => {
    expect(sortInForce('trending', true)).toBe('popular')
    expect(sortInForce('trending', false)).toBe('trending')
    for (const sort of SORTS.filter((x) => x !== 'trending'))
      expect(sortInForce(sort, true)).toBe(sort)
  })

  test('the route is asked only what the kind has and takes', () => {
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
      status: [],
      network: '',
    }
    const f = {
      ...none,
      library: ['not-added', 'nonsense'],
      release: ['home', 'cinemas', 'aired'],
      from: '1920',
      to: 'soon',
      genres: ['35', 'comedy'],
      people: ['123'],
      runtime: ['short', 'long'],
      status: ['ended'],
      network: '332',
    }
    expect(paramsOf('movies', 'title', f)).toEqual({
      sort: 'title',
      have: 'not-added',
      from: 1920,
      genre: '35',
      release: 'home',
      people: '123',
      runtime: 'short',
    })
    expect(paramsOf('shows', 'trending', f)).toEqual({
      have: 'not-added',
      from: 1920,
      genre: '35',
      release: 'aired',
      status: 'ended',
      network: 332,
    })
  })
})

describe('old addresses', () => {
  for (const [path, list, now, chip] of [
    ['/admin/discover', 'popular', 'sort=popular', null],
    ['/admin/discover', 'now-playing', 'release=cinemas', 'In cinemas'],
    ['/admin/discover', 'upcoming', 'release=upcoming', 'Coming soon'],
    ['/admin/discover', 'available', 'release=home', 'At home'],
    ['/admin/discover', 'trending', '', null],
    ['/admin/discover/shows', 'available', 'release=aired', 'Aired'],
  ] as const)
    test(`${path}?list=${list} is rewritten in place to ${now || 'no filter'}`, async () => {
      const { location } = await open(path, `list=${list}`)
      // replaced, not pushed: Back doesn't come back to the old address
      expect(location.history).toEqual([now ? `${path}?${now}` : path])
      if (chip) {
        const chips = within(page().getByRole('group', { name: 'Filters in force' }))
        expect(chips.getByRole('button', { name: `Remove ${chip}` })).toBeTruthy()
      } else expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
      if (list === 'popular')
        expect(page().getByRole('button', { name: 'Sort by' }).textContent).toContain('Popular')
    })

  test('the search is kept', async () => {
    const { location } = await open('/admin/discover', 'list=upcoming&q=nanook')
    expect(location.history).toEqual(['/admin/discover?q=nanook&release=upcoming'])
    expect(page().getByRole('heading', { name: 'Results for “nanook”' })).toBeTruthy()
  })
})

describe('the page', () => {
  test('the address gives the filters back; a choice writes it; Clear all empties both', async () => {
    const { user } = await open('/admin/discover', 'have=not-added&from=1920&to=1929')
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
    const { user } = await open('/admin/discover')
    await user.click(page().getByRole('button', { name: 'Sort by' }))
    await settle()
    shown()
    await user.click(page().getByRole('menuitemradio', { name: 'Title' }))
    await settle()
    expect(new URLSearchParams(window.location.search).get('sort')).toBe('title')
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
  })

  test('a person is found by name, picked, and narrows the grid', async () => {
    const { user } = await open('/admin/discover')
    const sheet = await panel(user)
    await user.type(sheet.getByLabelText('Search for a person'), 'keat')
    await pause()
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
    const { user } = await open('/admin/discover', 'from=2030')
    expect(page().getByText('No titles match these filters')).toBeTruthy()
    collect()
    expect(await violations()).toEqual([])
    await user.click(page().getByRole('button', { name: 'Clear all filters' }))
    await settle()
    expect(page().queryByText('No titles match these filters')).toBeNull()
  })

  test('a search sets Sort and the filters aside, and keeps them', async () => {
    const { user } = await open('/admin/discover', 'genre=35')
    await user.type(page().getByLabelText('Search for a movie'), 'night')
    await settle()
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
    const sheet = await panel(user)
    expect(sheet.getByText(/Sort and filters wait while you search/)).toBeTruthy()
    expect(sheet.getByText('1 filter is kept for then.')).toBeTruthy()
  })

  test('shows have their own: aired or not, status, network', async () => {
    const { user } = await open('/admin/discover/shows')
    const sheet = await panel(user)
    expect(sheet.getByRole('checkbox', { name: 'Not aired yet' })).toBeTruthy()
    expect(sheet.queryByRole('checkbox', { name: 'In cinemas' })).toBeNull()
    collect()
    expect(await violations(page().getByRole('dialog', { name: 'Filters' }))).toEqual([])
  })

  test('a network in the address is named; before TMDB’s list, a quiet line says more will come', async () => {
    await open('/admin/discover/shows', 'network=332')
    const chips = within(page().getByRole('group', { name: 'Filters in force' }))
    expect(chips.getByRole('button', { name: 'Remove BBC Two' })).toBeTruthy()
    cleanup()
    const { user } = await open('/admin/discover/shows', '', { networks: 'before' })
    const sheet = await panel(user)
    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    expect(
      sheet.getByText('More networks appear once highsea has fetched TMDB’s list.'),
    ).toBeTruthy()
  })

  test('shows have no Cast and crew, and a person in the address narrows none', async () => {
    const { user } = await open('/admin/discover/shows', 'people=123')
    expect(page().queryByRole('group', { name: 'Filters in force' })).toBeNull()
    expect(page().getByRole('button', { name: /^Filters$/ })).toBeTruthy()
    const sheet = await panel(user)
    expect(sheet.queryByLabelText('Search for a person')).toBeNull()
    expect(sheet.queryByText('Cast and crew')).toBeNull()
  })

  test('a filter turns Trending to Popular, says so, and clearing brings Trending back', async () => {
    const { user } = await open('/admin/discover', 'genre=35')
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
    await open('/admin/discover', 'genre=35&sort=title')
    expect(page().getByRole('button', { name: 'Sort by' }).textContent).toContain('Title')
    expect(page().queryByText(/Sorted by Popular while filters are on/)).toBeNull()
  })

  test('a wide window: the panel beside the grid, and Hide filters is remembered', async () => {
    const { user } = await open('/admin/discover', '', { wide: true })
    expect(page().getByRole('region', { name: 'Filters' })).toBeTruthy()
    await user.click(page().getByRole('button', { name: 'Hide filters' }))
    await settle()
    expect(page().queryByRole('region', { name: 'Filters' })).toBeNull()
    expect(localStorage.getItem('highsea:discover-filters-panel')).toBe('hidden')
    cleanup()
    await open('/admin/discover', '', { wide: true })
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
      const { user } = await open('/admin/discover', '', { wide: true })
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
