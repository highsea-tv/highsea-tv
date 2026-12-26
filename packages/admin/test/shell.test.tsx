// SPDX-License-Identifier: AGPL-3.0-only
// The admin's shell against a fake of the API: the server's name, version, clients and health are
// said once, in the status bar, and never in the sidebar, whose groups are the owner's of
// 2026-12-24.
import './dom.ts'
import { afterEach, expect, mock, test } from 'bun:test'

mock.module('../src/navigation.tsx', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))

// react-native-web's Dimensions reads the page's width, which happy-dom leaves at 0 without a
// layout: wide enough for the sidebar to show beside the page
Object.defineProperty(document.documentElement, 'clientWidth', { value: 1280 })

const { act, cleanup, fireEvent, render, within } = await import('@testing-library/react')
const { shown } = await import('./modal.ts')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { AdminShell } = await import('../src/shell.tsx')

/** The health checks' levels, or the server gone. */
let levels: string[] | 'gone' = []
/** What the server serves beyond films. */
let sources: string[] = []

const answers: Record<string, () => unknown> = {
  '/api/v1/system/server': () => ({
    name: 'HIGHSEA.TV',
    version: '1.2.3',
    accent: null,
    clientsConnected: 2,
  }),
  '/api/v1/system/health': () =>
    levels === 'gone'
      ? []
      : levels.map((level, i) => ({
          id: `h${i}`,
          level,
          title: 'A check',
          detail: '',
          since: '2026-12-24T00:00:00.000Z',
        })),
  '/api/v1/system/status': () => ({
    cpu: 12,
    memory: { used: 1_200_000_000, total: 8_000_000_000 },
    disks: [],
  }),
  '/api/v1/system/jobs': () => [],
  '/api/v1/system/info/public': () => ({ sources, auth: { passkeys: true } }),
  '/api/v1/movies': () => ({ items: [], total: 0, nextCursor: null }),
  // TMDB has the exact words typed, and still comes after what's in the library
  '/api/v1/discover/movies': () => ({
    items: [{ id: 7, title: 'Cher', year: null, inLibrary: false, art: { poster: null } }],
  }),
  '/api/v1/library/find': () => [
    { kind: 'show', id: '87108', title: 'Chernobyl', year: 2019, artist: null, art: '/show.jpg' },
    { kind: 'artist', id: 'ar_1', title: 'Cher', year: null, artist: null, art: null },
    {
      kind: 'album',
      id: 'al_1',
      title: 'Dear Cher',
      year: 1994,
      artist: 'Blur',
      art: '/cover.jpg',
    },
  ],
  '/api/v1/auth/session': () => ({
    user: { id: 'u1', username: 'ines', displayName: 'Ines', role: 'owner', email: null },
  }),
}

const client = createClient({
  baseUrl: 'http://highsea.test',
  fetch: (async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname
    const answer = levels === 'gone' ? undefined : answers[path]
    return new Response(JSON.stringify(answer ? answer() : {}), {
      status: answer ? 200 : 404,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch,
})

async function open() {
  const view = render(
    <ThemeProvider>
      <ClientProvider client={client}>
        <AdminShell {...{ role: 'owner' as const }}>{null}</AdminShell>
      </ClientProvider>
    </ThemeProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 50)))
  return {
    view,
    bar: within(view.getByRole('region', { name: 'Server status' })),
    sidebar: within(view.getByRole('navigation')),
  }
}

afterEach(cleanup)

test('the status bar says the server, and the sidebar does not repeat it', async () => {
  levels = ['warning']
  const { bar, sidebar } = await open()
  // a warning leaves the dot as it is: it belongs to System › Health
  expect(bar.getByText('HIGHSEA.TV').textContent).toBe('HIGHSEA.TV: Online')
  expect(bar.getByText('v1.2.3')).toBeTruthy()
  expect(bar.getByText('2 clients')).toBeTruthy()
  expect(sidebar.queryByText(/HIGHSEA\.TV|1\.2\.3|clients/)).toBeNull()
})

test('a health check at error level shows in the status bar', async () => {
  levels = ['error']
  const { bar } = await open()
  expect(bar.getByText('HIGHSEA.TV').textContent).toBe('HIGHSEA.TV: Needs attention')
})

test('a server that cannot be reached says so in the status bar', async () => {
  levels = 'gone'
  const { bar } = await open()
  expect(bar.getByText('Not connected')).toBeTruthy()
})

/** Each list in the sidebar by name, with what's in it. */
const lists = (sidebar: ReturnType<typeof within>) =>
  sidebar.getAllByRole('list').map((list: HTMLElement) => [
    list.getAttribute('aria-label'),
    ...within(list)
      .getAllByRole('link')
      .map((a) => a.textContent),
  ])

test('the sidebar groups the pages, with the media the server serves together', async () => {
  levels = []
  sources = ['movies', 'shows', 'music']
  const all = await open()
  expect(lists(all.sidebar)).toEqual([
    [null, 'Dashboard', 'Discover', 'Now playing'],
    ['Media', 'Movies', 'Shows', 'Music', 'Collections'],
    ['Getting media', 'Wanted', 'Activity', 'Downloads', 'Indexers', 'Subtitles'],
    ['Server', 'Curation', 'Settings', 'System'],
    [null, 'Watch on highsea'],
  ])
  expect(all.sidebar.getByRole('link', { current: 'page' }).textContent).toBe('Dashboard')
  cleanup()

  sources = ['movies']
  const films = await open()
  expect(lists(films.sidebar)[1]).toEqual(['Media', 'Movies', 'Collections'])
})

test("the card at the top says who's signed in, and opens their account", async () => {
  levels = []
  const { view, sidebar } = await open()
  const card = sidebar.getByRole('button', { name: 'Ines, Owner. Your account' })
  expect(view.queryByRole('dialog')).toBeNull()
  fireEvent.click(card)
  await act(() => new Promise((r) => setTimeout(r, 50)))
  shown()
  expect(view.getByRole('dialog', { name: 'Your account' })).toBeTruthy()
})

test('⌘K finds shows, artists and albums, each with its artwork', async () => {
  levels = []
  sources = ['shows', 'music']
  const { view } = await open()
  await act(async () => fireEvent.keyDown(window, { key: 'k', metaKey: true }))
  const box = view.getByRole('combobox')
  await act(async () => fireEvent.change(box, { target: { value: 'cher' } }))
  await act(() => new Promise((r) => setTimeout(r, 50)))
  const options = (heading: string) =>
    within(view.getByRole('group', { name: heading })).getAllByRole('option')
  expect(options('Shows').map((o) => o.textContent)).toEqual(['Chernobyl (2019)'])
  expect(options('Shows')[0]?.innerHTML).toContain('/show.jpg')
  expect(options('Artists').map((o) => o.textContent)).toEqual(['Cher'])
  expect(options('Artists')[0]?.querySelector('img')).toBeNull()
  expect(options('Albums').map((o) => o.textContent)).toEqual(['Dear Cher · Blur'])
  expect(options('Albums')[0]?.innerHTML).toContain('/cover.jpg')
  const tmdb = view.getByRole('group', { name: 'On TMDB' })
  for (const name of ['Shows', 'Artists', 'Albums'])
    expect(
      view.getByRole('group', { name }).compareDocumentPosition(tmdb) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
})
