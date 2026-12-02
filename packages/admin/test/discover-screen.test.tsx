// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters on the live page (HT-153, docs/plans/discover-filters.md F2), against
// a fake of the routes F1 built: each filter in the panel reaches the route's request, Sort only
// reorders, films' release window and runtime are one choice each, the network is a search with
// one pick and its quiet line before TMDB's list, an answer narrowed to nothing reads on a few
// times and then offers Keep looking, the Trending note follows the answer's `sortInForce`, and no
// TMDB key says so. The address's own round trip and the old `?list=` addresses are the prototype's
// tests (design/prototypes/test/discover-filters.test.tsx), over a real router. The test's window
// is compact, so the panel opens in its sheet.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'
import { shown } from './modal.ts'
import { navigation } from './router.tsx'

// the address as the page reads it: the window's, so a test can open the page at one
mock.module('../src/navigation.tsx', () => ({
  ...navigation,
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role: 'owner' }),
  AdminPage: ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}))

const { act, cleanup, render, within } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { Discover } = await import('../src/discover.tsx')
const { DiscoverShows } = await import('../src/discover-shows.tsx')
const { rewriteList } = await import('../src/discover-filters.tsx')

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const film = (id: number, title: string) => ({
  id,
  title,
  year: 2001,
  runtimeMinutes: null,
  genres: [],
  synopsis: '',
  rating: 3,
  voteCount: 10,
  releaseDate: '2001-03-01',
  art: { poster: null, backdrop: null, logo: null },
  inLibrary: false,
  libraryState: 'not-added',
})

const show = (id: string, title: string) => ({
  id,
  tmdbId: Number(id),
  title,
  year: 2020,
  endYear: null,
  seasons: 1,
  network: 'BBC Two',
  genres: [],
  synopsis: '',
  rating: 3.5,
  art: { poster: '', backdrop: '' },
  inLibrary: false,
  libraryState: 'not-added',
})

const paging = (page: number, over: Record<string, unknown> = {}) => ({
  page,
  totalPages: 1,
  totalResults: 1,
  nextPage: null,
  more: false,
  sortInForce: 'trending',
  ...over,
})

type Request = { path: string; params: Record<string, string> }
let requests: Request[] = []
/** Films' answers: each request's own, by default one film and nothing more. */
let films: (u: URL) => Response = () => json({ ...paging(1), items: [film(1, 'Spirited Away')] })
/** Where the network search answers from: TMDB's export, or the cached shows before it. */
let networkSource: 'tmdb' | 'library' = 'tmdb'
/** The people search's answer: by default Hayao Miyazaki, at once. */
let peopleAnswer: () => Promise<Response> | Response = () =>
  json({
    items: [
      {
        id: 1,
        name: 'Hayao Miyazaki',
        photo: null,
        department: 'Directing',
        knownFor: ['Spirited Away', 'Princess Mononoke'],
      },
    ],
  })
/** A person's page (`/people/{id}`), which names a person carried in the address. */
let personAnswer: (id: string) => Response = (id) =>
  id === '8635'
    ? json({ id: 8635, name: 'Buster Keaton' })
    : json({ error: { code: 'not-found', message: 'No one.' } }, 404)

const NETWORKS = [
  { id: 332, name: 'BBC Two' },
  { id: 4, name: 'BBC One' },
  { id: 49, name: 'HBO' },
]

async function api(url: string): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  if (u.pathname === '/api/v1/events')
    return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })
  requests.push({ path: u.pathname, params: Object.fromEntries(u.searchParams) })
  const q = u.searchParams
  switch (u.pathname) {
    case '/api/v1/system/info/public':
      return json({ name: 'highsea', version: '0.4.0', sources: ['shows'] })
    case '/api/v1/discover/movies':
      return films(u)
    case '/api/v1/discover/shows':
      return json({
        ...paging(1, { sortInForce: q.has('status') && !q.has('sort') ? 'popular' : 'trending' }),
        items: [show('1396', 'North Light')],
      })
    case '/api/v1/discover/movies/options':
    case '/api/v1/discover/shows/options':
      return json({
        genres: [
          { id: 35, name: 'Comedy' },
          { id: 18, name: 'Drama' },
        ],
        languages: [
          { code: 'en', name: 'English' },
          { code: 'ja', name: 'Japanese' },
        ],
      })
    case '/api/v1/discover/people':
      return peopleAnswer()
    case '/api/v1/discover/networks': {
      const id = q.get('id')
      const query = (q.get('query') ?? '').toLowerCase()
      const items = id
        ? NETWORKS.filter((n) => String(n.id) === id)
        : NETWORKS.filter((n) => n.name.toLowerCase().includes(query))
      return json({ items, source: networkSource })
    }
  }
  const person = u.pathname.match(/^\/api\/v1\/people\/(\d+)$/)
  if (person) return personAnswer(person[1] as string)
  return json({ error: { code: 'not-found', message: `Nothing at ${u.pathname}.` } }, 404)
}

const firstPeople = peopleAnswer
const firstPerson = personAnswer
beforeEach(() => {
  requests = []
  networkSource = 'tmdb'
  films = () => json({ ...paging(1), items: [film(1, 'Spirited Away')] })
  peopleAnswer = firstPeople
  personAnswer = firstPerson
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** Long enough for a search to ask, after typing pauses (the searches wait 250 ms). */
const pause = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300))
  })
  await settle()
}

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
  })
  shown()
}

async function open(page: ReactNode) {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>{page}</ThemeProvider>
      </ClientProvider>,
    )
  })
  await settle()
  return { user: userEvent.setup(), page: within(document.body) }
}

/** The last request to a route, its parameters without the page. */
const last = (path: string) => {
  const r = requests.filter((x) => x.path === path).at(-1)
  if (!r) return null
  const { page: _, ...rest } = r.params
  return rest
}

async function sheetOf(user: ReturnType<typeof userEvent.setup>, page: ReturnType<typeof within>) {
  await user.click(page.getByRole('button', { name: /^Filters/ }))
  await settle()
  return within(page.getByRole('dialog', { name: 'Filters' }))
}

describe('films', () => {
  test('each filter in the panel reaches the route’s request', async () => {
    const { user, page } = await open(<Discover />)
    expect(last('/api/v1/discover/movies')).toEqual({})
    const sheet = await sheetOf(user, page)

    await user.click(sheet.getByRole('checkbox', { name: 'Not added' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({ have: 'not-added' })

    await user.click(sheet.getByRole('radio', { name: 'In cinemas' }))
    await settle()
    await user.type(sheet.getByLabelText('From'), '1990')
    await user.type(sheet.getByLabelText('To'), '2009')
    await settle()
    await user.click(sheet.getByRole('radio', { name: 'At least 4 out of 5' }))
    await user.click(sheet.getByRole('button', { name: 'Comedy' }))
    await settle()
    await user.type(sheet.getByLabelText('Search for a person'), 'miya')
    await pause()
    expect(last('/api/v1/discover/people')).toEqual({ query: 'miya' })
    await user.click(sheet.getByRole('button', { name: /^Pick Hayao Miyazaki, Directing/ }))
    await settle()
    // More folds Runtime and Original language away until it's opened
    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    await user.click(sheet.getByRole('radio', { name: 'Over 2 hours' }))
    await settle()

    expect(last('/api/v1/discover/movies')).toEqual({
      have: 'not-added',
      release: 'cinemas',
      from: '1990',
      to: '2009',
      rating: '4',
      genre: '35',
      people: '1',
      runtime: 'long',
    })
    const chips = within(page.getByRole('group', { name: 'Filters in force' }))
    for (const name of [
      'Not added',
      'In cinemas',
      '1990–2009',
      'Rated 4+',
      'Comedy',
      'Hayao Miyazaki',
      'Over 2 hours',
    ])
      expect(chips.getByRole('button', { name: `Remove ${name}` })).toBeTruthy()
  })

  test('the release window and the runtime are one choice each; Any clears them', async () => {
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('radio', { name: 'In cinemas' }))
    await user.click(sheet.getByRole('radio', { name: 'At home' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({ release: 'home' })
    expect(sheet.getByRole('radio', { name: 'In cinemas' }).getAttribute('aria-checked')).toBe(
      'false',
    )
    await user.click(sheet.getByRole('radio', { name: 'Any time' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({})

    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    await user.click(sheet.getByRole('radio', { name: 'Under 40 min' }))
    await user.click(sheet.getByRole('radio', { name: '40 min to 2 hours' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({ runtime: 'feature' })
    const runtime = within(sheet.getByRole('radiogroup', { name: 'Runtime' }))
    await user.click(runtime.getByRole('radio', { name: 'Any' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({})
  })

  test('Sort only reorders: it reaches the request and adds no filter', async () => {
    const { user, page } = await open(<Discover />)
    await user.click(page.getByRole('button', { name: 'Sort by' }))
    await settle()
    await user.click(page.getByRole('menuitemradio', { name: 'Top rated' }))
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({ sort: 'rating' })
    expect(page.queryByRole('group', { name: 'Filters in force' })).toBeNull()
    expect(page.getByRole('button', { name: /^Filters$/ })).toBeTruthy()
  })

  test('the Trending note follows the answer’s order in force', async () => {
    films = (u) =>
      json({
        ...paging(1, { sortInForce: u.searchParams.has('genre') ? 'popular' : 'trending' }),
        items: [film(1, 'Spirited Away')],
      })
    const { user, page } = await open(<Discover />)
    expect(page.queryByText(/Sorted by Popular while filters are on/)).toBeNull()
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('button', { name: 'Drama' }))
    await settle()
    expect(page.getByText(/Sorted by Popular while filters are on/)).toBeTruthy()
    expect(page.getByRole('button', { name: 'Sort by' }).textContent).toContain('Popular')
  })

  test('answers narrowed to nothing read on a few times, then Keep looking asks again', async () => {
    // Not added over a list the library holds: every answer reads 5 of TMDB's pages, finds none
    films = (u) => {
      const page = Number(u.searchParams.get('page') ?? 1)
      if (!u.searchParams.has('have')) return json({ ...paging(1), items: [film(1, 'Held')] })
      return json({ ...paging(page, { nextPage: page + 5, more: true }), items: [] })
    }
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('checkbox', { name: 'Not added' }))
    await settle()
    await settle()
    const asked = () =>
      requests.filter((r) => r.path === '/api/v1/discover/movies' && r.params.have)
    // 4 answers in a row, each 5 pages on: 20 of TMDB's pages, 400 titles
    expect(asked().map((r) => r.params.page)).toEqual(['1', '6', '11', '16'])
    expect(page.getByText('Looked through 400 titles, none matched yet')).toBeTruthy()
    // the sheet's footer says nothing's shown yet
    expect(page.getByRole('button', { name: 'No titles to show' })).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'No titles to show' }))
    await settle()
    await user.click(page.getByRole('button', { name: 'Keep looking' }))
    await settle()
    await settle()
    expect(asked().map((r) => r.params.page)).toEqual([
      '1',
      '6',
      '11',
      '16',
      '21',
      '26',
      '31',
      '36',
    ])
    expect(page.getByText('Looked through 800 titles, none matched yet')).toBeTruthy()
  })

  test('with a title shown, answers that add nothing stop after a few, each page asked once', async () => {
    // one answer finds a title; every later one adds nothing, to TMDB's last page
    films = (u) => {
      const page = Number(u.searchParams.get('page') ?? 1)
      if (!u.searchParams.has('have')) return json({ ...paging(1), items: [film(1, 'Held')] })
      return json({
        ...paging(page, {
          totalPages: 500,
          nextPage: page + 5 > 500 ? null : page + 5,
          more: true,
        }),
        items: page === 6 ? [film(7, 'Found at last')] : [],
      })
    }
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('checkbox', { name: 'Not added' }))
    for (let i = 0; i < 6; i++) await settle()
    const asked = () =>
      requests
        .filter((r) => r.path === '/api/v1/discover/movies' && r.params.have)
        .map((r) => r.params.page)
    expect(page.getByText('Found at last')).toBeTruthy()
    // the find, then READ_ON answers that add nothing, and no page twice
    expect(asked()).toEqual(['1', '6', '11', '16', '21', '26'])
    expect(page.getByText('Looked through 400 titles, none matched yet')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Show 1 title' }))
    await settle()
    await user.click(page.getByRole('button', { name: 'Keep looking' }))
    for (let i = 0; i < 6; i++) await settle()
    expect(asked()).toEqual(['1', '6', '11', '16', '21', '26', '31', '36', '41', '46'])
  })

  test('a read-on that fails says so with Try again, not that nothing matches', async () => {
    let fail = true
    films = (u) => {
      const page = Number(u.searchParams.get('page') ?? 1)
      if (!u.searchParams.has('have')) return json({ ...paging(1), items: [film(1, 'Held')] })
      if (page === 6 && fail)
        return json({ error: { code: 'unavailable', message: 'TMDB is away.' } }, 503)
      return json({
        ...paging(page, { nextPage: page + 5, more: true }),
        items: page === 6 ? [film(7, 'Found at last')] : [],
      })
    }
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('checkbox', { name: 'Not added' }))
    await settle()
    await settle()
    await user.click(page.getByRole('button', { name: 'No titles to show' }))
    await settle()
    expect(page.queryByText('No titles match these filters')).toBeNull()
    expect(page.getByText('Couldn’t load more results')).toBeTruthy()
    fail = false
    await user.click(page.getByRole('button', { name: 'Try again' }))
    await settle()
    await settle()
    expect(page.getByText('Found at last')).toBeTruthy()
  })

  test('no TMDB key says so and links to Settings', async () => {
    films = () =>
      json(
        {
          error: { code: 'unavailable', message: 'No key.', details: { reason: 'no-tmdb-key' } },
        },
        503,
      )
    const { page } = await open(<Discover />)
    expect(page.getByText('Add a TMDB key to find movies.')).toBeTruthy()
    expect(page.getByRole('link', { name: 'Go to Settings › General' })).toBeTruthy()
  })
})

describe('shows', () => {
  test('Aired, status and a network picked by a search reach the request', async () => {
    const { user, page } = await open(<DiscoverShows />)
    const sheet = await sheetOf(user, page)
    expect(sheet.queryByRole('radio', { name: 'In cinemas' })).toBeNull()
    await user.click(sheet.getByRole('checkbox', { name: 'Aired' }))
    await user.click(sheet.getByRole('checkbox', { name: 'Not aired yet' }))
    await settle()
    expect(last('/api/v1/discover/shows')).toEqual({ release: 'aired,unaired' })
    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    await user.click(sheet.getByRole('button', { name: 'Returning' }))
    await user.type(sheet.getByLabelText('Search for a network'), 'bbc')
    await pause()
    expect(last('/api/v1/discover/networks')).toEqual({ query: 'bbc' })
    const list = within(sheet.getByRole('list', { name: 'Networks matching “bbc”' }))
    expect(list.queryByRole('button', { name: 'Pick HBO' })).toBeNull()
    await user.click(list.getByRole('button', { name: 'Pick BBC Two' }))
    await settle()
    expect(last('/api/v1/discover/shows')).toEqual({
      release: 'aired,unaired',
      status: 'returning',
      network: '332',
    })
    // one network: a second pick replaces the first
    await user.type(sheet.getByLabelText('Search for a network'), 'hbo')
    await pause()
    await user.click(sheet.getByRole('button', { name: 'Pick HBO' }))
    await settle()
    expect(last('/api/v1/discover/shows')?.network).toBe('49')
    const chips = within(page.getByRole('group', { name: 'Filters in force' }))
    expect(chips.getByRole('button', { name: 'Remove HBO' })).toBeTruthy()
    expect(chips.queryByRole('button', { name: 'Remove BBC Two' })).toBeNull()
    // no network line once TMDB's list is in
    expect(sheet.queryByText(/More networks appear/)).toBeNull()
  })

  test('before TMDB’s network list, the search says more will come', async () => {
    networkSource = 'library'
    const { user, page } = await open(<DiscoverShows />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    expect(
      sheet.getByText('More networks appear once highsea has fetched TMDB’s list.'),
    ).toBeTruthy()
  })
})

describe('what the routes would refuse', () => {
  test('a year outside the contract’s bounds is kept as typed but not sent', async () => {
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    await user.type(sheet.getByLabelText('From'), '0123')
    await user.type(sheet.getByLabelText('To'), '9999')
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({})
    expect(page.queryByRole('group', { name: 'Filters in force' })).toBeNull()
    await user.clear(sheet.getByLabelText('From'))
    await user.type(sheet.getByLabelText('From'), '1870')
    await settle()
    expect(last('/api/v1/discover/movies')).toEqual({ from: '1870' })
  })

  test('an address’s year or network the route would refuse is dropped, not sent', async () => {
    window.history.replaceState(null, '', '/discover?from=1200&to=2200')
    await open(<Discover />)
    expect(last('/api/v1/discover/movies')).toEqual({ to: '2200' })
    cleanup()
    window.history.replaceState(null, '', '/discover/shows?network=0')
    await open(<DiscoverShows />)
    expect(last('/api/v1/discover/shows')).toEqual({})
    expect(requests.some((r) => r.path === '/api/v1/discover/networks' && r.params.id)).toBe(false)
  })
})

describe('names and searches', () => {
  test('a person carried in the address is named from TMDB, never shown as an id', async () => {
    let answer: (r: Response) => void = () => {}
    personAnswer = () => new Promise<Response>((r) => (answer = r)) as never
    window.history.replaceState(null, '', '/discover?people=8635')
    const { page } = await open(<Discover />)
    const chips = () => within(page.getByRole('group', { name: 'Filters in force' }))
    expect(chips().queryByText('8635')).toBeNull()
    expect(chips().getByRole('button', { name: 'Remove Loading name' })).toBeTruthy()
    await act(async () => answer(json({ id: 8635, name: 'Buster Keaton' })))
    await settle()
    expect(chips().getByRole('button', { name: 'Remove Buster Keaton' })).toBeTruthy()
  })

  test('a person TMDB can’t name says so in words', async () => {
    window.history.replaceState(null, '', '/discover?people=777')
    const { page } = await open(<Discover />)
    const chips = within(page.getByRole('group', { name: 'Filters in force' }))
    expect(chips.queryByText('777')).toBeNull()
    expect(chips.getByRole('button', { name: 'Remove Someone on TMDB' })).toBeTruthy()
  })

  test('the people search waits for a pause, and says nobody only once TMDB has', async () => {
    const { user, page } = await open(<Discover />)
    const sheet = await sheetOf(user, page)
    const people = () => requests.filter((r) => r.path === '/api/v1/discover/people')
    // one letter: nothing asked, nothing said
    await user.type(sheet.getByLabelText('Search for a person'), 'm')
    await pause()
    expect(people()).toEqual([])
    expect(sheet.queryByText('No one by that name on TMDB.')).toBeNull()
    // typing on asks once, for what was typed
    await user.type(sheet.getByLabelText('Search for a person'), 'iya')
    await pause()
    expect(people().map((r) => r.params.query)).toEqual(['miya'])
    // while an answer is on its way, nothing is said
    let answer: (r: Response) => void = () => {}
    peopleAnswer = () => new Promise<Response>((r) => (answer = r))
    await user.clear(sheet.getByLabelText('Search for a person'))
    await user.type(sheet.getByLabelText('Search for a person'), 'zzz')
    await pause()
    expect(sheet.queryByText('No one by that name on TMDB.')).toBeNull()
    await act(async () => answer(json({ items: [] })))
    await settle()
    expect(sheet.getByText('No one by that name on TMDB.')).toBeTruthy()
  })

  test('the network search waits for a pause too', async () => {
    const { user, page } = await open(<DiscoverShows />)
    const sheet = await sheetOf(user, page)
    await user.click(sheet.getByRole('button', { name: /^More/ }))
    await settle()
    const asked = () =>
      requests.filter((r) => r.path === '/api/v1/discover/networks' && r.params.query)
    await user.type(sheet.getByLabelText('Search for a network'), 'xyz')
    await settle()
    expect(asked()).toEqual([])
    expect(sheet.queryByText('No network by that name.')).toBeNull()
    await pause()
    expect(asked().map((r) => r.params.query)).toEqual(['xyz'])
    expect(sheet.getByText('No network by that name.')).toBeTruthy()
  })
})

describe('old addresses', () => {
  test('each `?list=` is its sort or window; the search stays', () => {
    const at = (kind: 'movies' | 'shows', search: string) =>
      rewriteList(kind, new URLSearchParams(search))
    expect(at('movies', 'q=dune')).toBeNull()
    expect(at('movies', 'list=trending')).toBe('')
    expect(at('movies', 'list=popular')).toBe('sort=popular')
    expect(at('movies', 'list=now-playing')).toBe('release=cinemas')
    expect(at('movies', 'list=upcoming')).toBe('release=upcoming')
    expect(at('movies', 'list=available&q=dune')).toBe('q=dune&release=home')
    expect(at('shows', 'list=available')).toBe('release=aired')
    expect(at('shows', 'list=trending')).toBe('')
    // a list no longer known is dropped
    expect(at('movies', 'list=nonsense')).toBe('')
  })
})
