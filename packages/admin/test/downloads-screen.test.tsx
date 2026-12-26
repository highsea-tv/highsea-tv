// SPDX-License-Identifier: AGPL-3.0-only
// Downloads rendered against a fake of the API: the list with its order, filters, search and sorts,
// what each row and several at once can do, History, the Blocklist, the VPN banner when it's off,
// adding a magnet and a .torrent file, the speed limits, and the details (a file's priority, peers,
// not-contacted trackers, the seeding rule's minimum). The shell is stood in for.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { BlocklistEntry, DownloadRow, HistoryEvent, Torrent } from '@highsea-tv/api-contract'
import type { ReactNode } from 'react'
import {
  blocklistPage,
  downloadRow,
  downloadsPage,
  historyPage,
  outline,
} from './downloads-page.ts'

const pushed: string[] = []
mock.module('../src/navigation.tsx', () => ({
  useRouter: () => ({ push: (href: string) => pushed.push(href) }),
  usePathname: () => '/downloads',
  useSearchParams: () => new URLSearchParams(),
}))
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role: 'admin' }),
  AdminPage: ({
    title,
    actions,
    children,
  }: {
    title: ReactNode
    actions?: ReactNode
    children?: ReactNode
  }) => (
    <main>
      <h1>{title}</h1>
      <div>{actions}</div>
      {children}
    </main>
  ),
}))

const { act, cleanup, render, within } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { matchingDownloads, routes } = await import('@highsea-tv/api-contract')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { shown } = await import('./modal.ts')
const { Downloads } = await import('../src/downloads.tsx')

// ---------------------------------------------------------------- the fake API

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A row's details: the files and trackers the list leaves out. */
const details = (x: DownloadRow): Torrent => ({
  ...x,
  private: !x.manual,
  files: [
    { path: 'Sintel/Sintel.mkv', size: 1_900_000_000, progress: 0.5, priority: 'normal' },
    { path: 'Sintel/Sample.mkv', size: 100_000_000, progress: 0, priority: 'normal' },
  ],
  trackers: [
    {
      url: 'udp://tracker.test:6969',
      kind: 'tracker',
      status: 'working',
      peers: 30,
      message: null,
      downRate: 0,
    },
    {
      url: 'https://slow.test/announce',
      kind: 'tracker',
      status: 'not-contacted',
      peers: 0,
      message: null,
      downRate: 0,
    },
  ],
})

const waiting = (id: string, title: string, extra: Partial<DownloadRow> = {}) =>
  downloadRow({
    id,
    title,
    name: `${title}.2160p`,
    state: 'queued',
    progress: 0,
    downRate: 0,
    eta: null,
    ...extra,
  })

const BY_HAND = downloadRow({
  id: 'tr_2',
  title: 'Something.Else',
  name: 'Something.Else',
  year: null,
  kind: 'other',
  downloadId: null,
  movieId: null,
  category: 'manual',
  manual: true,
  indexer: null,
  state: 'stalled',
  stateReason: 'No one in the swarm has the rest.',
  downRate: 0,
})

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const event = (id: string, extra: Partial<HistoryEvent> = {}): HistoryEvent => ({
  id,
  movieId: 45745,
  show: null,
  title: 'Sintel',
  year: 2010,
  poster: null,
  type: 'grabbed',
  date: ago(5),
  sourceTitle: 'Sintel.2010.1080p.BluRay.x264-GRP',
  quality: 'Bluray-1080p',
  indexer: 'Fake Torznab',
  message: null,
  ...extra,
})

const blocked = (id: string, extra: Partial<BlocklistEntry> = {}): BlocklistEntry => ({
  id,
  movieId: 45745,
  show: null,
  title: 'Sintel',
  year: 2010,
  poster: null,
  sourceTitle: 'Sintel.2010.CAM-BAD',
  indexer: null,
  quality: null,
  reason: 'It stalled with no seeds.',
  cause: 'stalled',
  date: ago(60),
  ...extra,
})

const vpnStatus = (extra: Record<string, unknown> = {}) => ({
  mode: 'off',
  provider: null,
  state: 'off',
  message: null,
  needsCapability: false,
  exitIp: null,
  country: null,
  forwardedPort: null,
  checks: [],
  checkedAt: null,
  ...extra,
})

type Req = { method: string; path: string; body: unknown }
let state: {
  rows: DownloadRow[]
  history: HistoryEvent[]
  blocklist: BlocklistEntry[]
  vpn: ReturnType<typeof vpnStatus>
  limits: { downloadRate: number; uploadRate: number }
  requests: Req[]
  /** Each page asked for: its filter and limit. */
  pagesAsked: string[]
}

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  const method = init.method ?? 'GET'
  const path = u.pathname
  if (path === '/api/v1/events')
    return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  state.requests.push({ method, path, body })
  const one = method === 'GET' && state.rows.find((x) => path === `/api/v1/torrents/${x.torrentId}`)
  if (one) return json(details(one))
  switch (`${method} ${path}`) {
    case 'GET /api/v1/downloads':
      state.pagesAsked.push(
        `${u.searchParams.get('filter') ?? 'all'}:${u.searchParams.get('limit')}`,
      )
      return json(downloadsPage(state.rows, u.searchParams))
    case 'POST /api/v1/downloads/act': {
      const input =
        routes.downloadLists.act.request.body.content['application/json'].schema.parse(body)
      const ids = input.matching
        ? matchingDownloads(state.rows.map(outline), input.matching, input.except)
        : (input.ids ?? [])
      return json({ ids, skipped: [], job: null })
    }
    case 'GET /api/v1/downloads/tr_1/peers':
      return json([
        { address: '203.0.113.20', client: 'Test 1.0', progress: 0.5, downRate: 1000, upRate: 0 },
      ])
    case 'GET /api/v1/history/search':
      return json(historyPage(state.history, u.searchParams))
    case 'POST /api/v1/history/h_2/replace':
      return new Response(null, { status: 204 })
    case 'GET /api/v1/blocklist/search':
      return json(blocklistPage(state.blocklist, u.searchParams))
    case 'POST /api/v1/blocklist/act':
      return json({ ids: (body as { ids: string[] }).ids, skipped: [], job: null })
    case 'GET /api/v1/torrents/limits':
      return json(state.limits)
    case 'PATCH /api/v1/torrents/limits':
      state.limits = { ...state.limits, ...(body as object) }
      return json(state.limits)
    case 'GET /api/v1/torrents/categories':
      return json([
        { name: 'movies', folder: '/data/downloads/movies', fixed: true, torrents: 1 },
        { name: 'manual', folder: '/data/downloads/manual', fixed: true, torrents: 1 },
        { name: 'books', folder: '/data/downloads/books', fixed: false, torrents: 0 },
      ])
    case 'GET /api/v1/vpn/status':
      return json(state.vpn)
    case 'POST /api/v1/torrents':
      return json(details(downloadRow({ id: 'tr_3', name: 'Added', state: 'paused' })), 201)
    case 'PATCH /api/v1/torrents/tr_1/files':
      return json(details(downloadRow()))
  }
  return json({ error: { code: 'not-found', message: `No fake for ${method} ${path}` } }, 404)
}

beforeEach(() => {
  widen(1440)
  pushed.length = 0
  state = {
    rows: [downloadRow(), BY_HAND],
    history: [
      event('h_1'),
      event('h_2', {
        type: 'download-failed',
        title: 'Big Buck Bunny',
        sourceTitle: 'Big.Buck.Bunny.720p',
        movieId: 10378,
        date: ago(90),
      }),
    ],
    blocklist: [
      blocked('b_1'),
      blocked('b_2', {
        sourceTitle: 'Sintel.2010.EXE',
        cause: 'import',
        reason: 'It holds an executable.',
      }),
    ],
    vpn: vpnStatus(),
    limits: { downloadRate: 0, uploadRate: 0 },
    requests: [],
    pagesAsked: [],
  }
})
afterEach(() => cleanup())

// a dialog or sheet that has just opened is ended in, so it's in the accessibility tree
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
  })
  shown()
}

/** The file the picker would hand back: the button makes a file input and clicks it. */
function picking(file: File) {
  const click = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    Object.defineProperty(this, 'files', { value: [file] })
    this.dispatchEvent(new Event('change'))
  }
  return () => {
    HTMLInputElement.prototype.click = click
  }
}

/** The window's width, as react-native-web's Dimensions reads it: the root's clientWidth. */
const widen = (width: number) => {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: width,
  })
  window.dispatchEvent(new Event('resize'))
}

async function open(tab?: 'history' | 'blocklist') {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>
          <Downloads tab={tab} />
        </ThemeProvider>
      </ClientProvider>,
    )
  })
  await settle()
  return { user: userEvent.setup(), page: within(document.body) }
}

const sent = (method: string, path: string) =>
  state.requests.filter((r) => r.method === method && r.path === path)

// ---------------------------------------------------------------- tests

const acted = () => sent('POST', '/api/v1/downloads/act').map((r) => r.body)
/** The list's rows in order, by title. */
const order = (page: ReturnType<typeof within>) =>
  page
    .getAllByRole('row')
    .slice(1)
    .map((r: HTMLElement) => within(r).getAllByRole('button')[0]?.textContent)
const typed = () => act(async () => new Promise((r) => setTimeout(r, 250)))

describe('Downloads: the list', () => {
  test('running first, then what needs a person, then the line, numbered', async () => {
    state.rows = [waiting('w1', 'Alpha'), waiting('w2', 'Beta'), BY_HAND, downloadRow()]
    const { page } = await open()
    expect(order(page)).toEqual(['Sintel (2010)', 'Something.Else', 'Alpha (2010)', 'Beta (2010)'])
    expect(page.getByText('Next')).toBeTruthy()
    expect(page.getByText('2 in line')).toBeTruthy()
    const other = within(page.getByRole('row', { name: /Something\.Else/ }))
    expect(other.getByText('Stalled')).toBeTruthy()
    expect(other.getByText('No one in the swarm has the rest.')).toBeTruthy()
    // nothing to look for again: it was added by hand
    expect(other.queryByRole('button', { name: 'Replace' })).toBeNull()
  })

  test('Pause all turns to Resume all once only seeding is left', async () => {
    state.rows = [downloadRow({ state: 'seeding', progress: 1 }), waiting('w1', 'Alpha')]
    const first = await open()
    expect(first.page.getByRole('button', { name: 'Pause all' })).toBeTruthy()
    cleanup()
    state.rows = [
      downloadRow({ state: 'seeding', progress: 1 }),
      { ...waiting('w1', 'Alpha'), state: 'paused' },
    ]
    const { page } = await open()
    expect(page.getByRole('button', { name: 'Resume all' })).toBeTruthy()
  })

  test('the tabs, the search and a menu narrow it together, and can be cleared', async () => {
    state.rows = [downloadRow(), BY_HAND, waiting('w1', 'Alpha')]
    const { user, page } = await open()
    await user.click(page.getByRole('tab', { name: /Needs attention/ }))
    await settle()
    expect(order(page)).toEqual(['Something.Else'])
    await user.click(page.getByRole('tab', { name: /^All/ }))
    await user.type(page.getByLabelText('Search downloads'), 'alph')
    await typed()
    await settle()
    expect(order(page)).toEqual(['Alpha (2010)'])
    await user.click(page.getByRole('tab', { name: /Paused/ }))
    await settle()
    expect(page.getByText('No downloads match these filters.')).toBeTruthy()
  })

  test('a heading sorts, and again turns it round', async () => {
    state.rows = [
      waiting('w1', 'Beta', { size: 3e9 }),
      waiting('w2', 'Alpha', { size: 1e9 }),
      waiting('w3', 'Gamma', { size: 2e9 }),
    ]
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: /^Size/ }))
    await settle()
    expect(order(page)).toEqual(['Beta (2010)', 'Gamma (2010)', 'Alpha (2010)'])
    await user.click(page.getByRole('button', { name: /^Size/ }))
    await settle()
    expect(order(page)).toEqual(['Alpha (2010)', 'Gamma (2010)', 'Beta (2010)'])
  })

  test('a row: pause, next in line, and its menu', async () => {
    state.rows = [downloadRow(), waiting('w1', 'Alpha'), waiting('w2', 'Beta')]
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Pause Sintel (2010)' }))
    await settle()
    // the first in line is already next
    expect(page.queryByRole('button', { name: 'Download next: Alpha (2010)' })).toBeNull()
    await user.click(page.getByRole('button', { name: 'Download next: Beta (2010)' }))
    await settle()
    for (const item of ['Contact trackers', 'Recheck files']) {
      await user.click(page.getByRole('button', { name: 'More for Sintel (2010)' }))
      await settle()
      await user.click(page.getByRole('menuitem', { name: item }))
      await settle()
    }
    expect(acted()).toEqual([
      { action: 'pause', ids: ['tr_1'] },
      { action: 'top', ids: ['w2'] },
      { action: 'reannounce', ids: ['tr_1'] },
      { action: 'recheck', ids: ['tr_1'] },
    ])
  })

  test('a blocked import asks before it finds another', async () => {
    state.rows = [downloadRow({ state: 'import-blocked', stateReason: 'It holds an executable.' })]
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Find another' }))
    await settle()
    const ask = within(page.getByRole('dialog', { name: 'Blocklist 1 release?' }))
    expect(acted()).toEqual([])
    await user.click(ask.getByRole('button', { name: 'Blocklist and search' }))
    await settle()
    expect(acted()).toEqual([{ action: 'replace', ids: ['tr_1'] }])
  })

  test('removing asks first, and says whether the data goes', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'More for Sintel (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Remove' }))
    await settle()
    const ask = within(page.getByRole('dialog', { name: 'Remove 1 download?' }))
    await user.click(ask.getByLabelText('Also delete the downloaded data'))
    await user.click(ask.getByRole('button', { name: 'Remove' }))
    await settle()
    expect(acted()).toEqual([{ action: 'remove', deleteData: false, ids: ['tr_1'] }])
  })

  test('several at once go in one request', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('checkbox', { name: 'Select every row shown' }))
    await settle()
    expect(page.getByText('2 downloads selected')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Pause' }))
    await settle()
    expect(acted()).toEqual([{ action: 'pause', ids: ['tr_1', 'tr_2'] }])
    expect(page.queryByText('2 downloads selected')).toBeNull()
  })

  test('on a phone the rows stack, and pausing is in the menu', async () => {
    widen(390)
    const { user, page } = await open()
    expect(page.queryByRole('table')).toBeNull()
    await user.click(page.getByRole('button', { name: 'More for Sintel (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Pause' }))
    await settle()
    expect(acted()).toEqual([{ action: 'pause', ids: ['tr_1'] }])
    expect(page.getByRole('button', { name: 'Filter' })).toBeTruthy()
  })

  test('a long list comes a page at a time, as its end is drawn', async () => {
    state.rows = Array.from({ length: 105 }, (_, i) =>
      waiting(`w${i}`, `Film ${i}`, i < 5 ? { state: 'paused' } : {}),
    )
    const { user, page } = await open()
    await settle()
    // nothing scrolls here, so every row is drawn, and the first page's end asks for the next
    expect([...new Set(state.pagesAsked)]).toEqual(['all:100', 'all:200'])
    expect(order(page)).toHaveLength(105)
    // another tab starts from its own first page, and one that's all here asks for no more
    await user.click(page.getByRole('tab', { name: /Paused/ }))
    await settle()
    expect(new Set(state.pagesAsked.filter((p) => p.startsWith('paused')))).toEqual(
      new Set(['paused:100']),
    )
    expect(order(page)).toHaveLength(5)
  })

  test('no torrents: the empty state offers Add', async () => {
    state.rows = []
    const { page } = await open()
    expect(page.getByText('No torrents')).toBeTruthy()
    expect(page.getAllByRole('button', { name: 'Add torrent' })).toHaveLength(2)
  })

  test('Add: a magnet, paused when Start right away is off; a bad link is refused first', async () => {
    const { user, page } = await open()
    await user.click(page.getAllByRole('button', { name: 'Add torrent' })[0] as HTMLElement)
    await settle()
    const dialog = within(page.getByRole('dialog'))
    const link = dialog.getByLabelText('Magnet link or .torrent URL')
    await user.type(link, 'not a link')
    await user.click(dialog.getByRole('button', { name: 'Add' }))
    await settle()
    expect(dialog.getByText('That isn’t a magnet link or an address.')).toBeTruthy()
    expect(sent('POST', '/api/v1/torrents')).toHaveLength(0)

    const magnet = `magnet:?xt=urn:btih:${'cd'.repeat(20)}&dn=Something`
    await user.clear(link)
    await user.click(link)
    await user.paste(magnet)
    await user.click(dialog.getByRole('checkbox'))
    await user.click(dialog.getByRole('button', { name: 'Add' }))
    await settle()
    expect(sent('POST', '/api/v1/torrents')[0]?.body).toEqual({
      urlOrMagnet: magnet,
      paused: true,
      category: 'manual',
    })
    expect(page.queryByRole('dialog')).toBeNull()
  })

  test('Add: a .torrent file goes as base64, instead of the link', async () => {
    const { user, page } = await open()
    await user.click(page.getAllByRole('button', { name: 'Add torrent' })[0] as HTMLElement)
    await settle()
    const dialog = within(page.getByRole('dialog'))
    const file = new File([new Uint8Array([100, 56, 58, 101])], 'sintel.torrent', {
      type: 'application/x-bittorrent',
    })
    const restore = picking(file)
    await user.click(dialog.getByRole('button', { name: 'Choose a .torrent file' }))
    restore()
    await settle()
    expect(dialog.getByText(/^sintel\.torrent · /)).toBeTruthy()
    expect(
      (dialog.getByLabelText('Magnet link or .torrent URL') as HTMLInputElement).readOnly,
    ).toBe(true)
    await user.click(dialog.getByRole('button', { name: 'Add' }))
    await settle()
    expect(sent('POST', '/api/v1/torrents')[0]?.body).toEqual({
      torrent: btoa('d8:e'),
      paused: false,
      category: 'manual',
    })
  })

  test('Add: the category select offers manual and the owner’s, not movies', async () => {
    const { user, page } = await open()
    await user.click(page.getAllByRole('button', { name: 'Add torrent' })[0] as HTMLElement)
    await settle()
    const dialog = within(page.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Category' }))
    await settle()
    expect(
      page.getAllByRole('menuitemradio').map((o) => o.getAttribute('aria-label') ?? o.textContent),
    ).toEqual(['Manual', 'Books'])
    await user.click(page.getByRole('menuitemradio', { name: 'Books' }))
    await settle()
    const magnet = `magnet:?xt=urn:btih:${'cd'.repeat(20)}&dn=Something`
    await user.click(dialog.getByLabelText('Magnet link or .torrent URL'))
    await user.paste(magnet)
    await user.click(dialog.getByRole('button', { name: 'Add' }))
    await settle()
    expect(sent('POST', '/api/v1/torrents')[0]?.body).toEqual({
      urlOrMagnet: magnet,
      paused: false,
      category: 'books',
    })
  })

  test('Limits sends bytes per second, 0 for no limit', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Limits' }))
    await settle()
    const dialog = within(page.getByRole('dialog'))
    const down = dialog.getByLabelText('Download')
    await user.clear(down)
    await user.type(down, '2.5')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await settle()
    expect(sent('PATCH', '/api/v1/torrents/limits')[0]?.body).toEqual({
      downloadRate: 2_500_000,
      uploadRate: 0,
    })
  })

  test('the VPN: a banner only while it’s off or failing', async () => {
    const { page } = await open()
    expect(page.getByText('No VPN')).toBeTruthy()
    expect(page.getByRole('link', { name: 'Set up a VPN' }).getAttribute('href')).toBe(
      '/settings/vpn',
    )
    cleanup()
    state.vpn = vpnStatus({ mode: 'builtin', provider: 'Proton VPN', state: 'connected' })
    const again = await open()
    expect(again.page.queryByText('No VPN')).toBeNull()
    expect(again.page.queryByText(/Proton VPN/)).toBeNull()
  })

  test('the speeds name a limit when there is one', async () => {
    state.limits = { downloadRate: 5_000_000, uploadRate: 0 }
    const { page } = await open()
    expect(page.getAllByText(/3(\.0)? MB\/s of 5(\.0)? MB\/s/).length).toBeGreaterThan(0)
  })
})

describe('Downloads: a download’s details', () => {
  const details = async (title: string) => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: title }))
    await settle()
    return { user, page, sheet: within(page.getByRole('dialog')) }
  }

  test('its title, files, peers, trackers and seeding rule', async () => {
    const { user, page, sheet } = await details('Sintel (2010)')
    expect(sheet.getByText('Downloading · 2.0 GB')).toBeTruthy()
    expect(sheet.getByText(/^Private/)).toBeTruthy()
    expect(sheet.getByRole('link', { name: 'Open the movie' }).getAttribute('href')).toBe(
      '/movies/45745',
    )
    await user.click(sheet.getByRole('button', { name: 'Pause' }))
    await settle()
    expect(acted()).toEqual([{ action: 'pause', ids: ['tr_1'] }])

    await user.click(sheet.getByRole('tab', { name: /Files/ }))
    await settle()
    await user.click(sheet.getByRole('button', { name: 'Priority for Sample.mkv' }))
    await settle()
    await user.click(page.getByRole('menuitemradio', { name: 'Don’t download' }))
    await settle()
    expect(sent('PATCH', '/api/v1/torrents/tr_1/files')[0]?.body).toEqual({
      path: 'Sintel/Sample.mkv',
      priority: 'skip',
    })

    await user.click(sheet.getByRole('tab', { name: 'Peers' }))
    await settle()
    expect(sheet.getByText('203.0.113.20')).toBeTruthy()
    expect(sheet.getByText('Test 1.0 · has 50%')).toBeTruthy()

    await user.click(sheet.getByRole('tab', { name: /Trackers/ }))
    await settle()
    expect(sheet.getByText('Not contacted yet')).toBeTruthy()
    expect(sheet.getByText('Working')).toBeTruthy()

    await user.click(sheet.getByRole('tab', { name: /Seeding/ }))
    await settle()
    // the values are bold, nested in the sentence
    for (const v of ['1.5', 'ever'])
      expect(sheet.getByText(v).parentElement?.textContent).toMatch(/^Seeds until/)
    expect(sheet.getByText(/It never stops before/)).toBeTruthy()
  })

  test('one added by hand has no title to open, and waits to be imported', async () => {
    const { user, page, sheet } = await details('Something.Else')
    expect(sheet.queryByRole('link', { name: 'Open the movie' })).toBeNull()
    expect(sheet.getByText('No one in the swarm has the rest.')).toBeTruthy()
    expect(sheet.getByText('Public')).toBeTruthy()
    await user.click(sheet.getByRole('button', { name: 'More for Something.Else' }))
    await settle()
    const later = page.getByRole('menuitem', { name: 'Import into the library when it finishes' })
    expect(later.getAttribute('aria-disabled')).toBe('true')
    expect(page.queryByRole('menuitem', { name: 'Blocklist and search again' })).toBeNull()
  })

  test('one added by hand that finished can be imported into the library', async () => {
    state.rows = [
      {
        ...BY_HAND,
        title: 'Sintel (2010)',
        name: 'Sintel (2010)',
        progress: 1,
        state: 'seeding',
        savePath: '/data/downloads/books',
      },
    ]
    const { user, page, sheet } = await details('Sintel (2010)')
    await user.click(sheet.getByRole('button', { name: 'More for Sintel (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Import into the library' }))
    expect(pushed).toEqual(['/activity/import?path=%2Fdata%2Fdownloads%2Fbooks%2FSintel%20(2010)'])
  })
})

describe('Downloads: History', () => {
  test('its tabs, and only one title’s', async () => {
    const { user, page } = await open('history')
    expect(page.getAllByRole('row')).toHaveLength(3)
    await user.click(page.getByRole('tab', { name: /^Failed/ }))
    await settle()
    expect(page.getAllByRole('row')).toHaveLength(2)
    expect(page.getByRole('link', { name: 'Big Buck Bunny' }).getAttribute('href')).toBe(
      '/movies/10378',
    )
    await user.click(page.getByRole('tab', { name: /^All/ }))
    await settle()
    await user.click(page.getByRole('button', { name: 'More for Sintel (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Only this title’s history' }))
    await typed()
    await settle()
    expect(page.getAllByRole('row')).toHaveLength(2)
    expect(page.queryByRole('link', { name: 'Big Buck Bunny' })).toBeNull()
  })

  test('a release can be blocklisted from its event, once asked', async () => {
    const { user, page } = await open('history')
    await user.click(page.getByRole('button', { name: 'More for Big Buck Bunny (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Blocklist and search again' }))
    await settle()
    expect(sent('POST', '/api/v1/history/h_2/replace')).toHaveLength(0)
    await user.click(
      within(page.getByRole('dialog')).getByRole('button', { name: 'Blocklist and search' }),
    )
    await settle()
    expect(sent('POST', '/api/v1/history/h_2/replace')).toHaveLength(1)
  })
})

describe('Downloads: the Blocklist', () => {
  const PATH = '/api/v1/blocklist/act'

  test('by reason, and Unblock', async () => {
    const { user, page } = await open('blocklist')
    expect(page.getAllByRole('row')).toHaveLength(3)
    await user.click(page.getAllByRole('button', { name: 'Reason' })[0] as HTMLElement)
    await settle()
    await user.click(page.getByRole('menuitemradio', { name: 'Not imported' }))
    await settle()
    expect(page.getAllByRole('row')).toHaveLength(2)
    expect(page.getByText('It holds an executable.')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Unblock Sintel.2010.EXE' }))
    await settle()
    expect(sent('POST', PATH)[0]?.body).toEqual({ action: 'unblock', ids: ['b_2'] })
  })

  test('several at once', async () => {
    const { user, page } = await open('blocklist')
    await user.click(page.getByRole('checkbox', { name: 'Select every row shown' }))
    await settle()
    expect(page.getByText('2 releases selected')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Unblock' }))
    await settle()
    expect(sent('POST', PATH)[0]?.body).toEqual({ action: 'unblock', ids: ['b_1', 'b_2'] })
  })
})
