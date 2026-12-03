// SPDX-License-Identifier: AGPL-3.0-only
// Shows in the admin (D3 of the one client platform, answer 5), rendered against a fake of the
// drafted `series` routes: drawn only when public info's `sources` lists `shows`, the not-found
// page otherwise; the library's bulk bar edits each show in turn; a show's page monitors and
// searches a season and an episode, and opens Files at its own address; Discover's Shows adds one.
// Since HT-147 every Discover card opens its show's page, and a show not in the library opens one
// from TMDB's metadata with Add show, which turns it into the library's in place. The shell and
// Next's router are stood in for.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'
import { shown } from './modal.ts'
import { navigation, Routed, router } from './router.tsx'

mock.module('../src/navigation.tsx', () => navigation)
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role: 'owner' }),
  AdminPage: ({
    title,
    actions,
    hero,
    children,
  }: {
    title: ReactNode
    actions?: ReactNode
    hero?: ReactNode
    children?: ReactNode
  }) => (
    <main>
      <h1>{title}</h1>
      {actions}
      {hero}
      {children}
    </main>
  ),
}))

const { act, cleanup, render, within } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider, Toaster } = await import('@highsea-tv/ui/native')
const { ShowsLibrary } = await import('../src/shows-library.tsx')
const { ShowDetail } = await import('../src/show-detail.tsx')
const { DiscoverShows } = await import('../src/discover-shows.tsx')
const { Discover } = await import('../src/discover.tsx')

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const episode = (n: number, over: Record<string, unknown> = {}) => ({
  id: `lk-s01e0${n}`,
  show: 'the-lantern-keepers',
  season: 1,
  number: n,
  title: `Episode ${n}`,
  aired: `2026-01-0${n}`,
  runtimeMinutes: 50,
  monitored: true,
  status: 'available',
  file: {
    path: `/data/media/tv/The Lantern Keepers (2024)/Season 01/S01E0${n}.mkv`,
    size: 1e9,
    quality: 'WEB 1080p',
    releaseGroup: 'NTb',
    episodes: [n],
  },
  markers: {
    intro: { start: 72, end: 124 },
    introSource: 'audio',
    credits: 2850,
    creditsSource: 'chapters',
    checked: true,
  },
  ...over,
})

const show = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  tmdbId: 100,
  title,
  sortTitle: title.toLowerCase(),
  year: 2024,
  endYear: null,
  airing: true,
  network: 'Channel 4',
  genres: ['Drama'],
  synopsis: 'Keepers of a light.',
  rating: 4,
  certification: '15',
  runtimeMinutes: 50,
  monitored: true,
  qualityProfileId: 'qp-hd',
  languageProfileId: 'lp-en',
  rootFolder: '/data/media/tv',
  path: `/data/media/tv/${title} (2024)`,
  seasonFolders: true,
  addedAt: '2026-10-20T10:00:00.000Z',
  art: { poster: '', backdrop: '' },
  seasons: 1,
  episodes: { monitored: 2, have: 1, total: 2 },
  size: 1e9,
  nextAiring: null,
  stopUpgrading: false,
  ...over,
})

const lantern = () => ({
  ...show('the-lantern-keepers', 'The Lantern Keepers'),
  seasonList: [
    {
      number: 1,
      title: 'Season 1',
      monitored: true,
      poster: '',
      episodes: [episode(1), episode(2, { status: 'missing', file: null, markers: null })],
    },
  ],
})

/** A show TMDB finds that isn't here. */
const harbour = () => ({
  id: 'harbour-lights',
  tmdbId: 200,
  title: 'Harbour Lights',
  year: 2025,
  endYear: null,
  seasons: 1,
  network: 'BBC One',
  genres: [],
  synopsis: 'A harbour at night.',
  rating: 3.5,
  art: { poster: '', backdrop: '' },
  inLibrary: false,
  libraryState: 'not-added',
})
/** A film on films' Discover, titled for the list it came from. */
const film = (list: string) => ({
  id: 900,
  title: `A film from ${list}`,
  year: 2025,
  runtimeMinutes: null,
  genres: [],
  synopsis: '',
  rating: 3,
  voteCount: 10,
  releaseDate: '2025-03-01',
  art: { poster: null, backdrop: null, logo: null },
  inLibrary: false,
  libraryState: 'not-added',
})
/** A title too long for a card's one line. */
const LONG = 'The Long Quiet of the Northern Harbour Lights After Midnight'

const FOUND = '2026-11-18T10:00:00.000Z'
const UNMATCHED = [
  {
    path: '/data/media/tv/Harbour Lights',
    kind: 'show-folder',
    rootFolder: '/data/media/tv',
    show: null,
    reason: 'ambiguous',
    message: 'TMDB has more than one show by this name.',
    size: 4e9,
    foundAt: FOUND,
  },
  {
    path: '/data/media/tv/The Lantern Keepers (2024)/Season 01/Recap.mkv',
    kind: 'episode-file',
    rootFolder: '/data/media/tv',
    show: '100',
    reason: 'no-episode-number',
    message: 'Its name gives no season and episode.',
    size: 7e8,
    foundAt: FOUND,
  },
]
let unmatched: typeof UNMATCHED = []
/** Whether Harbour Lights has been added, and whether Discover lists a library show too. */
let harbourAdded = false
let discoverHere = false

/** TMDB's Harbour Lights by its id, for its page before it's added (HT-147). */
const harbourPreview = () => ({
  ...harbour(),
  art: { poster: '', backdrop: '', logo: null },
  airing: true,
  certification: '',
  runtimeMinutes: 45,
  seasonList: [
    {
      number: 1,
      title: 'Season 1',
      poster: '',
      episodes: [
        {
          id: 'hl-1',
          season: 1,
          number: 1,
          title: 'Low Tide',
          aired: '2025-03-01',
          runtimeMinutes: 45,
        },
        { id: 'hl-2', season: 1, number: 2, title: 'Fog Bank', aired: null, runtimeMinutes: 45 },
      ],
    },
  ],
})
const harbourHere = () => ({
  ...lantern(),
  id: 'harbour-lights',
  tmdbId: 200,
  title: 'Harbour Lights',
})

let sources: string[] = []
/** Discover's first page in place of Harbour Lights, when a test sets it. */
let discovered: unknown[] | null = null
type Request = { method: string; path: string; body: unknown }
let requests: Request[] = []

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  const method = init.method ?? 'GET'
  if (u.pathname === '/api/v1/events')
    return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  requests.push({ method, path: u.pathname + u.search, body })
  const route = `${method} ${u.pathname}`
  switch (route) {
    case 'GET /api/v1/system/info/public':
      return json({ name: 'highsea', version: '0.4.0', sources })
    case 'GET /api/v1/series':
      return json([
        show('the-lantern-keepers', 'The Lantern Keepers'),
        show('small-town-radio', 'Small Town Radio', { airing: false, stopUpgrading: true }),
      ])
    case 'GET /api/v1/series/unmatched':
      return json(unmatched)
    case 'POST /api/v1/series/unmatched/match':
    case 'POST /api/v1/series/unmatched/dismiss':
    case 'POST /api/v1/series/the-lantern-keepers/refresh':
      return new Response(null, { status: 204 })
    case 'GET /api/v1/series/the-lantern-keepers':
      return json(lantern())
    case 'GET /api/v1/series/harbour-lights':
      return harbourAdded
        ? json(harbourHere())
        : json({ error: { code: 'not-found', message: 'That show isn’t in the library.' } }, 404)
    case 'GET /api/v1/series/harbour-lights/metadata':
      return json({ ...harbourPreview(), inLibrary: harbourAdded })
    case 'GET /api/v1/series/rootfolders':
      return json(['/data/media/tv'])
    case 'GET /api/v1/qualityprofiles':
      return json([{ id: 'qp-hd', name: 'HD 1080p' }])
    case 'GET /api/v1/languageprofiles':
      return json([{ id: 'lp-en', name: 'English', languages: [], cutoff: 'en', minScore: 80 }])
    case 'GET /api/v1/discover/movies':
      // films' Discover: one film, named for what it asked (HT-152: a sort or a window)
      return json({
        page: 1,
        totalPages: 1,
        totalResults: 1,
        items: [film(u.searchParams.get('release') ?? u.searchParams.get('sort') ?? 'trending')],
      })
    case 'GET /api/v1/discover/shows':
      // two of TMDB's pages with no search: the grid reads the second as it reaches its end
      if (u.searchParams.get('page') === '2')
        return json({
          page: 2,
          totalPages: 2,
          totalResults: 2,
          items: [{ ...harbour(), id: 'quiet', tmdbId: 201, title: LONG }],
        })
      return json({
        page: 1,
        totalPages: u.searchParams.has('query') || discoverHere ? 1 : 2,
        totalResults: 1,
        items: discovered ?? [
          harbour(),
          ...(discoverHere
            ? [
                {
                  ...harbour(),
                  id: 'the-lantern-keepers',
                  title: 'The Lantern Keepers',
                  inLibrary: true,
                  libraryState: 'in-library',
                },
              ]
            : []),
        ],
      })
    case 'POST /api/v1/series':
      harbourAdded = true
      return json(harbourHere())
    case 'POST /api/v1/series/the-lantern-keepers/search':
      return json({ found: 1 })
  }
  if (method === 'PATCH' && u.pathname.startsWith('/api/v1/series/')) return json(lantern())
  if (method === 'PUT' && u.pathname.startsWith('/api/v1/series/')) return json(lantern())
  if (method === 'DELETE' && u.pathname.endsWith('/markers'))
    return new Response(null, { status: 204 })
  return json({ error: { code: 'not-found', message: `Nothing at ${u.pathname}.` } }, 404)
}

beforeEach(() => {
  requests = []
  unmatched = []
  discovered = null
  harbourAdded = false
  discoverHere = false
  sources = ['shows', 'music', 'profiles']
  localStorage.setItem('highsea:shows-view', 'table')
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** Lets the fetches answer, then ends any dialog's fade (modal.ts). */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
  })
  shown()
}

async function open(page: ReactNode) {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>
          {page}
          <Toaster label="Notifications" />
        </ThemeProvider>
      </ClientProvider>,
    )
  })
  await settle()
  return { user: userEvent.setup(), page: within(document.body) }
}

const sent = (method: string, prefix: string) =>
  requests.filter((r) => r.method === method && r.path.startsWith(prefix))

describe('Shows, only when the server serves them', () => {
  test('a server without shows draws the not-found page and asks nothing of /series', async () => {
    sources = []
    const { page } = await open(<ShowsLibrary />)
    expect(
      page.getByText('This page is built in a later checkpoint of the server plan.'),
    ).toBeTruthy()
    expect(sent('GET', '/api/v1/series')).toEqual([])
  })

  test('Discover’s Movies and Shows choice is there only beside a server with shows', async () => {
    sources = []
    const { page } = await open(<Discover />)
    expect(page.queryByRole('radiogroup', { name: 'Find' })).toBeNull()
    cleanup()
    sources = ['shows']
    const again = await open(<Discover />)
    expect(again.page.getByLabelText('Find')).toBeTruthy()
  })
})

describe('the library', () => {
  test('lists the shows, and the bulk bar monitors each selected show in turn', async () => {
    const { user, page } = await open(<ShowsLibrary />)
    expect(page.getByText('The Lantern Keepers')).toBeTruthy()
    expect(page.getByText('Small Town Radio')).toBeTruthy()
    await user.click(page.getByRole('checkbox', { name: 'Select every show shown' }))
    const bar = within(page.getByRole('toolbar', { name: 'Bulk edit' }))
    await user.click(bar.getByRole('button', { name: 'Edit' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Stop monitoring' }))
    await settle()
    expect(sent('PATCH', '/api/v1/series/').map((r) => [r.path, r.body])).toEqual([
      // in the table's order, by title
      ['/api/v1/series/small-town-radio', { monitored: false }],
      ['/api/v1/series/the-lantern-keepers', { monitored: false }],
    ])
    expect(page.getByText('2 shows no longer monitored')).toBeTruthy()
  })

  test('the Not upgrading chip, and Stop upgrading with Undo for the shows it changed (HT-172)', async () => {
    const { user, page } = await open(<ShowsLibrary />)
    await user.click(page.getByRole('button', { name: 'Show only shows that stopped upgrading' }))
    await settle()
    expect(page.queryByText('The Lantern Keepers')).toBeNull()
    expect(page.getByText('Small Town Radio')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Show only shows that stopped upgrading' }))
    await settle()
    await user.click(page.getByRole('checkbox', { name: 'Select every show shown' }))
    const bar = within(page.getByRole('toolbar', { name: 'Bulk edit' }))
    await user.click(bar.getByRole('button', { name: 'Edit' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Stop upgrading' }))
    await settle()
    expect(sent('PATCH', '/api/v1/series/').map((r) => [r.path, r.body])).toEqual([
      ['/api/v1/series/small-town-radio', { stopUpgrading: true }],
      ['/api/v1/series/the-lantern-keepers', { stopUpgrading: true }],
    ])
    expect(page.getByText('2 shows stopped upgrading')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Undo' }))
    await settle()
    // Small Town Radio had stopped already, so it stays
    expect(
      sent('PATCH', '/api/v1/series/')
        .slice(2)
        .map((r) => [r.path, r.body]),
    ).toEqual([['/api/v1/series/the-lantern-keepers', { stopUpgrading: false }]])
  })
})

describe('Unmatched', () => {
  test('its tab is drawn only once something is unmatched, with the count', async () => {
    const { page } = await open(<ShowsLibrary />)
    expect(page.queryByRole('tablist', { name: 'Shows sections' })).toBeNull()
    cleanup()
    unmatched = UNMATCHED
    const again = await open(<ShowsLibrary />)
    const tabs = within(again.page.getByRole('tablist', { name: 'Shows sections' }))
    expect(tabs.getByRole('tab', { name: /Unmatched/ }).textContent).toContain('2')
  })

  test('a file is matched to its episodes, a folder to a show found on TMDB, one ignored', async () => {
    unmatched = UNMATCHED
    const { user, page } = await open(<ShowsLibrary tab="unmatched" />)
    expect(page.getByText('Its name gives no season and episode.')).toBeTruthy()
    expect(page.getByText('More than one match')).toBeTruthy()

    // an episode file: its season and episodes
    const file = UNMATCHED[1]?.path as string
    await user.click(page.getByRole('button', { name: `Match ${file}` }))
    await settle()
    let dialog = within(page.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Match' }))
    expect(dialog.getByText('A season is a number.')).toBeTruthy()
    expect(sent('POST', '/api/v1/series/unmatched/match')).toEqual([])
    await user.type(dialog.getByLabelText('Season'), '1')
    await user.type(dialog.getByLabelText('Episodes'), '3-4')
    await user.click(dialog.getByRole('button', { name: 'Match' }))
    await settle()
    expect(sent('POST', '/api/v1/series/unmatched/match').map((r) => r.body)).toEqual([
      {
        path: file,
        episodes: [
          { season: 1, episode: 3 },
          { season: 1, episode: 4 },
        ],
      },
    ])

    // a show folder: TMDB searched by the folder's name, a show picked
    const folder = UNMATCHED[0]?.path as string
    await user.click(page.getByRole('button', { name: `Match ${folder}` }))
    await settle()
    dialog = within(page.getByRole('dialog'))
    expect(sent('GET', '/api/v1/discover/shows').at(-1)?.path).toContain('query=Harbour+Lights')
    await user.click(dialog.getByRole('button', { name: 'Show' }))
    await settle()
    await user.click(page.getByRole('menuitemradio', { name: 'Harbour Lights (2025)' }))
    await settle()
    await user.click(within(page.getByRole('dialog')).getByRole('button', { name: 'Match' }))
    await settle()
    expect(sent('POST', '/api/v1/series/unmatched/match').at(-1)?.body).toEqual({
      path: folder,
      show: '200',
    })

    await user.click(page.getByRole('button', { name: `Ignore ${folder}` }))
    await settle()
    await user.click(within(page.getByRole('dialog')).getByRole('button', { name: 'Ignore' }))
    await settle()
    expect(sent('POST', '/api/v1/series/unmatched/dismiss').map((r) => r.body)).toEqual([
      { path: folder },
    ])
  })
})

describe('a show’s page', () => {
  const at = (path: string) => (
    <Routed<'files'> base="/shows/the-lantern-keepers" at={path}>
      {(tab) => <ShowDetail id="the-lantern-keepers" tab={tab} />}
    </Routed>
  )

  test('monitors an episode, searches for one, and opens Files at its address', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    expect(page.getByText('Episode 2')).toBeTruthy()
    await user.click(page.getByRole('switch', { name: 'Monitor S01E02 Episode 2' }))
    await settle()
    expect(sent('PUT', '/api/v1/series/').map((r) => [r.path, r.body])).toEqual([
      ['/api/v1/series/the-lantern-keepers/episodes/lk-s01e02/monitored', { monitored: false }],
    ])
    await user.click(page.getByRole('button', { name: 'Search for S01E02 Episode 2' }))
    await settle()
    expect(sent('POST', '/api/v1/series/the-lantern-keepers/search').map((r) => r.body)).toEqual([
      { episode: 'lk-s01e02' },
    ])
    expect(page.getByText('Searching for The Lantern Keepers S01E02')).toBeTruthy()
    await user.click(page.getByRole('tab', { name: 'Files' }))
    await settle()
    expect(router.history).toEqual(['/shows/the-lantern-keepers/files'])
    expect(page.getByText('S01E01.mkv')).toBeTruthy()
  })

  test('an episode’s intro and credits are corrected or cleared in its row', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    expect(page.getByText('Intro 1:12–2:04 · Credits 47:30')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Intro and credits of S01E01 Episode 1' }))
    await settle()
    const dialog = within(page.getByRole('dialog'))
    expect(dialog.getByText('Found from the sound the season’s episodes share')).toBeTruthy()
    expect(dialog.getByText('Found from the file’s chapters')).toBeTruthy()
    /** Empties a field as a person does: everything selected, then deleted. */
    const empty = async (name: string) => {
      await user.tripleClick(dialog.getByLabelText(name))
      await user.keyboard('{Backspace}')
    }
    // the intro needs both times
    await empty('Intro starts')
    expect(dialog.getByText('Give the intro both times, or neither.')).toBeTruthy()
    expect(dialog.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled')).toBe('true')
    await empty('Intro ends')
    await empty('Credits start')
    await user.type(dialog.getByLabelText('Credits start'), '47:02')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await settle()
    expect(sent('PUT', '/api/v1/series/').map((r) => [r.path, r.body])).toEqual([
      [
        '/api/v1/series/the-lantern-keepers/episodes/lk-s01e01/markers',
        { intro: null, credits: 2822 },
      ],
    ])
    // an episode without a file has no line
    expect(page.queryByRole('button', { name: 'Intro and credits of S01E02 Episode 2' })).toBeNull()
  })

  test('Edit sits in More, as on a film’s page, with Change artwork for the show (HT-105)', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    expect(page.queryByRole('button', { name: 'Edit' })).toBeNull()
    await user.click(page.getByRole('button', { name: 'More actions' }))
    await settle()
    expect(page.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Edit',
      'Change artwork',
      'Refresh metadata',
      'Remove from library',
    ])
    await user.click(page.getByRole('menuitem', { name: 'Change artwork' }))
    await settle()
    expect(page.getByRole('dialog', { name: 'Artwork' })).toBeTruthy()
    expect(requests.some((r) => r.method === 'GET' && r.path === '/api/v1/artwork/show/100')).toBe(
      true,
    )
  })

  test('Stop upgrading is the switch beside Monitored (HT-172)', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    const toggle = page.getByRole('switch', { name: /^Stop upgrading/ })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await user.click(toggle)
    await settle()
    expect(sent('PATCH', '/api/v1/series/the-lantern-keepers').map((r) => r.body)).toEqual([
      { stopUpgrading: true },
    ])
  })

  test('Refresh metadata asks the server for TMDB’s refresh', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    await user.click(page.getByRole('button', { name: 'More actions' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Refresh metadata' }))
    await settle()
    expect(sent('POST', '/api/v1/series/the-lantern-keepers/refresh')).toHaveLength(1)
    expect(page.getByText('Refreshing from TMDB')).toBeTruthy()
  })

  test('Remove can delete the files too', async () => {
    const { user, page } = await open(at('/shows/the-lantern-keepers'))
    await user.click(page.getByRole('button', { name: 'More actions' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Remove from library' }))
    await settle()
    const confirm = page.getByRole('dialog', { name: /Remove/ })
    await user.click(
      within(confirm).getByRole('checkbox', { name: 'Also delete its files from disk' }),
    )
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }))
    await settle()
    expect(sent('DELETE', '/api/v1/series/').map((r) => r.path)).toEqual([
      '/api/v1/series/the-lantern-keepers?deleteFiles=true',
    ])
  })
})

describe('Discover’s shows', () => {
  test('TMDB’s pages come into one grid as it reaches its end, with no Show more (HT-115)', async () => {
    const { page } = await open(<DiscoverShows />)
    await settle()
    expect(page.getByRole('button', { name: 'Sort by' }).textContent).toContain('Trending')
    expect(page.getByRole('button', { name: 'Add Harbour Lights' })).toBeTruthy()
    expect(page.getByRole('button', { name: `Add ${LONG}` })).toBeTruthy()
    expect(sent('GET', '/api/v1/discover/shows?').map((r) => r.path)).toEqual([
      '/api/v1/discover/shows?page=1',
      '/api/v1/discover/shows?page=2',
    ])
    expect(page.queryByRole('button', { name: /Show more/ })).toBeNull()
  })

  test('a search sets Sort aside and shows its results (HT-153: Sort and Filters, not tabs)', async () => {
    const { user, page } = await open(<DiscoverShows />)
    expect(page.queryByRole('tablist')).toBeNull()
    await user.type(page.getByRole('textbox', { name: 'Search for a show' }), 'Harbour')
    await settle()
    expect(sent('GET', '/api/v1/discover/shows').at(-1)?.path).toBe(
      '/api/v1/discover/shows?query=Harbour&page=1',
    )
    expect(page.getByRole('heading', { name: 'Results for “Harbour”' })).toBeTruthy()
    expect(page.getByRole('button', { name: 'Sort by' }).getAttribute('aria-disabled')).toBe('true')
  })

  test('each show says not added, Missing, Downloading or In library, in its own tone (HT-146)', async () => {
    const at = (id: string, title: string, libraryState: string) => ({
      ...harbour(),
      id,
      tmdbId: Number(id),
      title,
      inLibrary: libraryState !== 'not-added',
      libraryState,
    })
    discovered = [
      at('301', 'North Light', 'not-added'),
      at('302', 'Salt Road', 'missing'),
      at('303', 'Tide Tables', 'downloading'),
      at('304', 'Low Water', 'in-library'),
    ]
    const { page } = await open(<DiscoverShows />)
    await settle()
    expect(page.getByRole('button', { name: 'Add North Light' })).toBeTruthy()
    for (const [label, title, id] of [
      ['Missing', 'Salt Road', '302'],
      ['Downloading', 'Tide Tables', '303'],
      ['In library', 'Low Water', '304'],
    ] as const) {
      const link = page.getByRole('link', { name: `${label}: ${title}` })
      expect(link.getAttribute('href')).toBe(`/shows/${id}`)
      expect(within(link).getByText(label)).toBeTruthy()
    }
    expect(page.queryByRole('button', { name: 'Add Salt Road' })).toBeNull()
    // the owner's colours: green In library, purple Downloading, red Missing
    const { LIBRARY_MARK } = await import('../src/media-sections.tsx')
    expect(Object.fromEntries(Object.entries(LIBRARY_MARK).map(([k, v]) => [k, v.tone]))).toEqual({
      'in-library': 'success',
      downloading: 'incoming',
      missing: 'danger',
    })
  })

  test('a card’s mark is strong and in Add’s measure, at the same place on every card (HT-149)', async () => {
    const at = (id: string, title: string, libraryState: string, rating: number) => ({
      ...harbour(),
      id,
      tmdbId: Number(id),
      title,
      rating,
      inLibrary: libraryState !== 'not-added',
      libraryState,
    })
    discovered = [
      at('301', 'North Light', 'not-added', 4.1),
      at('302', 'Salt Road', 'missing', 0),
      at('303', 'Tide Tables', 'downloading', 3.2),
      at('304', 'Low Water', 'in-library', 0),
    ]
    const { page } = await open(<DiscoverShows />)
    await settle()
    const { parseColor } = await import('@highsea-tv/tokens')
    const { nativeTokens } = await import('@highsea-tv/tokens/native')
    const style = (el: Element) => getComputedStyle(el)
    const add = page.getByRole('button', { name: 'Add North Light' })
    const mark = (title: string) =>
      page.getByRole('link', { name: new RegExp(`: ${title}$`) }).firstElementChild as Element
    const rgb = (css: string) => {
      const c = parseColor(css)
      return [c.r, c.g, c.b].map(Math.round).join(' ')
    }
    const colors = nativeTokens.themes.default.colors
    for (const [title, fill] of [
      ['Salt Road', 'badge-danger-fill'],
      ['Tide Tables', 'badge-incoming-fill'],
      ['Low Water', 'badge-success-fill'],
    ] as const) {
      const m = mark(title)
      // one family: Add's height and corner
      expect(style(m).minHeight).toBe(style(add).minHeight)
      expect(style(m).borderTopLeftRadius).toBe(style(add).borderTopLeftRadius)
      // strong: the state's own solid fill, under the page's dark label
      expect(rgb(style(m).backgroundColor)).toBe(rgb(colors[fill]))
      expect(rgb(style(within(m as HTMLElement).getByText(/./)).color)).toBe(
        rgb(colors['on-badge']),
      )
    }
    // the line under each title keeps a caption's height without a rating, so the marks line up
    // (a card: the poster and its caption line, then the mark's slot)
    for (const title of ['Salt Road', 'Low Water']) {
      const slot = mark(title).parentElement?.parentElement
      const caption = slot?.previousElementSibling?.lastElementChild as Element
      const year = within(caption as HTMLElement).getByText(String(harbour().year))
      expect(style(caption).minHeight).toBe(style(year).lineHeight)
    }
  })

  test('Add a show sends the dialog’s choices', async () => {
    const { user, page } = await open(<DiscoverShows />)
    await user.click(page.getByRole('button', { name: 'Add Harbour Lights' }))
    await settle()
    const dialog = page.getByRole('dialog', { name: /Add Harbour Lights/ })
    await user.click(within(dialog).getByRole('button', { name: 'Add and search' }))
    await settle()
    expect(sent('POST', '/api/v1/series').map((r) => r.body)).toEqual([
      {
        tmdbId: 200,
        title: 'Harbour Lights',
        year: 2025,
        rootFolder: '/data/media/tv',
        qualityProfileId: 'qp-hd',
        languageProfileId: 'lp-en',
        monitor: 'all',
        seasonFolders: true,
        search: true,
      },
    ])
    expect(page.getByText('Harbour Lights added')).toBeTruthy()
  })

  test('every show opens its page, in the library or not (HT-147)', async () => {
    discoverHere = true
    const { page } = await open(<DiscoverShows />)
    await settle()
    const href = (name: string) =>
      page
        .getAllByRole('link')
        .find((a) => a.textContent?.includes(name) && a.getAttribute('href')?.startsWith('/shows/'))
        ?.getAttribute('href')
    expect(href('Harbour Lights')).toBe('/shows/harbour-lights')
    expect(href('The Lantern Keepers')).toBe('/shows/the-lantern-keepers')
    // the library's show keeps its In library link; the other its Add
    expect(page.getByRole('link', { name: 'In library: The Lantern Keepers' })).toBeTruthy()
    expect(page.getByRole('button', { name: 'Add Harbour Lights' })).toBeTruthy()
  })
})

describe('a show that isn’t in the library (HT-147)', () => {
  const at = (path: string) => (
    <Routed<'files'> base="/shows/harbour-lights" at={path}>
      {(tab) => <ShowDetail id="harbour-lights" tab={tab} />}
    </Routed>
  )

  test('opens TMDB’s show: its seasons and episodes, without the library’s controls', async () => {
    const { page } = await open(at('/shows/harbour-lights'))
    expect(page.getByRole('heading', { name: 'Harbour Lights', level: 1 })).toBeTruthy()
    expect(page.getByText('Not in the library')).toBeTruthy()
    // the hero's count and the season's
    expect(page.getAllByText('2 episodes')).toHaveLength(2)
    expect(page.getByText('Low Tide')).toBeTruthy()
    expect(page.getByText('Fog Bank')).toBeTruthy()
    // what only an added show has waits for Add
    expect(page.queryByRole('switch')).toBeNull()
    expect(page.queryByRole('tab', { name: 'Files' })).toBeNull()
    expect(page.queryByRole('button', { name: 'More actions' })).toBeNull()
    expect(page.queryByRole('button', { name: 'Search' })).toBeNull()
    expect(sent('GET', '/api/v1/series/harbour-lights/metadata')).toHaveLength(1)
  })

  test('Files isn’t there before it’s added', async () => {
    const { page } = await open(<ShowDetail id="harbour-lights" tab="files" />)
    expect(page.getAllByText('There’s nothing here yet').length).toBeGreaterThan(0)
  })

  test('Add show adds it with the dialog’s choices and the page becomes the library’s', async () => {
    const { user, page } = await open(at('/shows/harbour-lights'))
    await user.click(page.getByRole('button', { name: 'Add show' }))
    await settle()
    const dialog = page.getByRole('dialog', { name: /Add Harbour Lights/ })
    await user.click(within(dialog).getByRole('button', { name: 'Add and search' }))
    await settle()
    expect(sent('POST', '/api/v1/series').map((r) => r.body)).toEqual([
      {
        tmdbId: 200,
        title: 'Harbour Lights',
        year: 2025,
        rootFolder: '/data/media/tv',
        qualityProfileId: 'qp-hd',
        languageProfileId: 'lp-en',
        monitor: 'all',
        seasonFolders: true,
        search: true,
      },
    ])
    await settle()
    // in place, with no reload: the library's switches and Files tab are there now
    expect(page.queryByText('Not in the library')).toBeNull()
    expect(page.getByRole('tab', { name: 'Files' })).toBeTruthy()
    expect(page.getAllByRole('switch').length).toBeGreaterThan(0)
    expect(router.history).toEqual([])
  })
})

describe('a mark’s time', () => {
  test('is written m:ss, or h:mm:ss past an hour, and read back either way or in seconds', async () => {
    const { markTime, readMarkTime } = await import('../src/show-data.ts')
    expect(markTime(72)).toBe('1:12')
    expect(markTime(3725.4)).toBe('1:02:05')
    expect(readMarkTime('1:12')).toBe(72)
    expect(readMarkTime(' 1:02:05 ')).toBe(3725)
    expect(readMarkTime('72.5')).toBe(72.5)
    expect(readMarkTime('')).toBeNull()
    expect(readMarkTime('1:75')).toBeUndefined()
    expect(readMarkTime('soon')).toBeUndefined()
  })
})
