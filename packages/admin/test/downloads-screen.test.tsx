// SPDX-License-Identifier: AGPL-3.0-only
// A8 Downloads rendered against a fake of the API: the table with its state badges and filters,
// the VPN line when off and when connected, adding a magnet and a .torrent file, the speed limits,
// and the detail sheet (pause, a file's priority, not-contacted trackers, the seeding rule's
// minimum, removing with the data). The shell is stood in for.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { Torrent, TorrentFilter } from '@highsea-tv/api-contract'
import type { ReactNode } from 'react'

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
const { torrentFilters } = await import('@highsea-tv/api-contract')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { shown } = await import('./modal.ts')
const { Downloads } = await import('../src/downloads.tsx')

// ---------------------------------------------------------------- the fake API

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const torrent = (extra: Partial<Torrent> = {}): Torrent => ({
  show: null,
  poster: null,
  id: 'tr_1',
  name: 'Sintel.2010.1080p.BluRay.x264-GRP',
  infoHash: 'ab'.repeat(20),
  movieId: 45745,
  category: 'movies',
  manual: false,
  size: 2_000_000_000,
  downloaded: 1_000_000_000,
  uploaded: 0,
  progress: 0.5,
  downRate: 3_000_000,
  upRate: 0,
  eta: 330,
  peers: { connected: 4, total: 30 },
  seeds: { connected: 12, total: 80 },
  webSeeds: { connected: 0, total: 0, hosts: [], downRate: 0 },
  ratio: 0,
  state: 'downloading',
  stateReason: null,
  indexer: 'Fake Torznab',
  quality: 'Bluray-1080p',
  addedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  completedAt: null,
  savePath: '/data/downloads/movies',
  private: true,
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
  seedingRule: { ratio: 1.5, minutes: null, minMinutes: 4320 },
  ...extra,
})

const STALLED = torrent({
  id: 'tr_2',
  name: 'Something.Else',
  movieId: null,
  category: 'manual',
  manual: true,
  indexer: null,
  state: 'stalled',
  stateReason: 'No one in the swarm has the rest.',
  downRate: 0,
  private: false,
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
  torrents: ReturnType<typeof torrent>[]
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
  const one = method === 'GET' && state.torrents.find((t) => path === `/api/v1/torrents/${t.id}`)
  if (one) return json(one)
  switch (`${method} ${path}`) {
    case 'GET /api/v1/torrents/page': {
      const q = u.searchParams
      const filter = (q.get('filter') ?? 'all') as TorrentFilter
      const limit = Number(q.get('limit') ?? 100)
      const category = q.get('category')
      state.pagesAsked.push(`${filter}:${limit}`)
      const of = (f: TorrentFilter) => state.torrents.filter((t) => torrentFilters[f](t.state))
      const matching = of(filter).filter((t) => !category || t.category === category)
      return json({
        items: matching.slice(0, limit).map(({ files: _, trackers: __, ...row }) => row),
        total: matching.length,
        counts: Object.fromEntries(
          (Object.keys(torrentFilters) as TorrentFilter[]).map((f) => [f, of(f).length]),
        ),
        categories: [...new Set(state.torrents.map((t) => t.category))].sort(),
        downRate: state.torrents.reduce((n, t) => n + t.downRate, 0),
        upRate: 0,
      })
    }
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
      return json(
        torrent({ id: 'tr_3', name: 'Added', movieId: null, category: 'manual', state: 'paused' }),
        201,
      )
    case 'POST /api/v1/torrents/tr_1/pause':
      return json(torrent({ state: 'paused' }))
    case 'PATCH /api/v1/torrents/tr_1/files':
      return json(torrent())
    case 'DELETE /api/v1/torrents/tr_1':
      return new Response(null, { status: 204 })
  }
  return json({ error: { code: 'not-found', message: `No fake for ${method} ${path}` } }, 404)
}

beforeEach(() => {
  pushed.length = 0
  state = {
    torrents: [torrent(), STALLED],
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

async function open() {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>
          <Downloads />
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

describe('A8 Downloads', () => {
  test('the table: states, by hand, totals, and the filters', async () => {
    const { user, page } = await open()
    const sintel = within(page.getByRole('row', { name: /Sintel\.2010/ }))
    expect(sintel.getByText('Downloading')).toBeTruthy()
    expect(sintel.getByText('movies · Fake Torznab')).toBeTruthy()
    expect(sintel.getByText('Peers 12/4')).toBeTruthy()
    const other = within(page.getByRole('row', { name: /Something\.Else/ }))
    expect(other.getByText('Stalled')).toBeTruthy()
    expect(other.getByText('manual · Added by hand')).toBeTruthy()

    await user.click(page.getByRole('tab', { name: /Needs attention/ }))
    await settle()
    expect(page.queryByRole('row', { name: /Sintel\.2010/ })).toBeNull()
    expect(page.getByRole('row', { name: /Something\.Else/ })).toBeTruthy()
    await user.click(page.getByRole('tab', { name: /Paused/ }))
    await settle()
    expect(page.getByText('No torrents match.')).toBeTruthy()
  })

  test('a download fed by web seeds names the host, never 0/0 alone (HT-100)', async () => {
    state.torrents = [
      torrent({
        id: 'tr_web',
        name: 'Big.Buck.Bunny.1080p',
        peers: { connected: 0, total: 0 },
        seeds: { connected: 0, total: 0 },
        webSeeds: { connected: 1, total: 1, hosts: ['archive.org'], downRate: 3_000_000 },
        trackers: [
          {
            url: 'https://archive.org/download/BigBuckBunny/',
            kind: 'web-seed',
            status: 'working',
            peers: 0,
            message: null,
            downRate: 3_000_000,
          },
        ],
      }),
      torrent({
        id: 'tr_both',
        name: 'Both.Kinds',
        webSeeds: { connected: 1, total: 2, hosts: ['archive.org'], downRate: 1_000_000 },
      }),
      torrent({
        id: 'tr_wait',
        name: 'Nobody.Yet',
        peers: { connected: 0, total: 0 },
        seeds: { connected: 0, total: 0 },
        downRate: 0,
      }),
    ]
    const { user, page } = await open()
    const web = within(page.getByRole('row', { name: /Big\.Buck\.Bunny/ }))
    expect(web.getByText('Web seed · archive.org')).toBeTruthy()
    expect(web.queryByText('0/0')).toBeNull()
    expect(
      within(page.getByRole('row', { name: /Both\.Kinds/ })).getByText('Peers 12/4 + archive.org'),
    ).toBeTruthy()
    expect(
      within(page.getByRole('row', { name: /Nobody\.Yet/ })).getByText('Waiting for peers'),
    ).toBeTruthy()

    await user.click(page.getByRole('button', { name: 'Both.Kinds' }))
    await settle()
    let sheet = within(page.getByRole('dialog'))
    // the speed's split, and how many web seeds send
    expect(sheet.getByText(/2(\.0)? MB\/s from peers · 1(\.0)? MB\/s from web seeds/)).toBeTruthy()
    expect(sheet.getByText('1 of 2 sending')).toBeTruthy()

    await user.click(page.getByRole('button', { name: 'Big.Buck.Bunny.1080p' }))
    await settle()
    sheet = within(page.getByRole('dialog'))
    await user.click(sheet.getByRole('tab', { name: /Trackers/ }))
    await settle()
    expect(sheet.getByText(/^Web seed · archive\.org · Sending 3(\.0)? MB\/s$/)).toBeTruthy()
  })

  test('a long list comes a page at a time, as its end is drawn', async () => {
    state.torrents = Array.from({ length: 105 }, (_, i) =>
      torrent({ id: `tr_${i}`, name: `Film.${i}.1080p`, state: i < 5 ? 'paused' : 'queued' }),
    )
    const { user, page } = await open()
    await settle()
    // nothing scrolls here, so every row is drawn, and the first page's end asks for the next
    expect([...new Set(state.pagesAsked)]).toEqual(['all:100', 'all:200'])
    expect(page.getAllByText(/^Film\./)).toHaveLength(105)
    // another tab starts from its own first page, and one that's all here asks for no more
    await user.click(page.getByRole('tab', { name: /Paused/ }))
    await settle()
    expect(new Set(state.pagesAsked.filter((p) => p.startsWith('paused')))).toEqual(
      new Set(['paused:100']),
    )
    expect(page.getAllByText(/^Film\./)).toHaveLength(5)
  })

  test('no torrents: the empty state offers Add', async () => {
    state.torrents = []
    const { page } = await open()
    expect(page.getByText('No torrents')).toBeTruthy()
    expect(page.getAllByRole('button', { name: 'Add torrent' })).toHaveLength(2)
  })

  test('the VPN line: off links to Settings › VPN, with the limits', async () => {
    state.limits = { downloadRate: 5_000_000, uploadRate: 0 }
    const { page } = await open()
    const status = within(page.getByRole('status'))
    expect(status.getByText('No VPN')).toBeTruthy()
    expect(status.getByRole('link', { name: 'Set up a VPN' }).getAttribute('href')).toBe(
      '/settings/vpn',
    )
    expect(status.getByText(/↓ 5(\.0)? MB\/s/)).toBeTruthy()
    expect(status.getByText(/↑ unlimited/)).toBeTruthy()
  })

  test('the VPN line: connected through a provider, with the exit and port', async () => {
    state.vpn = vpnStatus({
      mode: 'builtin',
      provider: 'Proton VPN',
      state: 'connected',
      exitIp: '185.1.2.3',
      country: 'Netherlands',
      forwardedPort: 51413,
    })
    const { page } = await open()
    const status = within(page.getByRole('status'))
    expect(status.getByText('Through Proton VPN')).toBeTruthy()
    expect(status.getByText('185.1.2.3 (Netherlands) · Port 51413')).toBeTruthy()
    expect(status.queryByRole('link')).toBeNull()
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

  test('the category filter shows one category’s torrents', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Category' }))
    await settle()
    await user.click(page.getByRole('menuitemradio', { name: 'Manual' }))
    await settle()
    expect(page.queryByRole('row', { name: /Sintel\.2010/ })).toBeNull()
    expect(page.getByRole('row', { name: /Something\.Else/ })).toBeTruthy()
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

  test('the sheet: details, pause, a file’s priority, trackers, the seeding rule', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Sintel.2010.1080p.BluRay.x264-GRP' }))
    await settle()
    const sheet = within(page.getByRole('dialog'))
    expect(sheet.getByText('Downloading · 2.0 GB')).toBeTruthy()
    expect(sheet.getByText(/^Private/)).toBeTruthy()

    await user.click(sheet.getByRole('button', { name: 'Open the movie' }))
    expect(pushed).toEqual(['/movies/45745'])

    await user.click(sheet.getByRole('button', { name: 'Pause' }))
    await settle()
    expect(sent('POST', '/api/v1/torrents/tr_1/pause')).toHaveLength(1)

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

  test('the sheet: a torrent added by hand has no movie, and shows why it’s stalled', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Something.Else' }))
    await settle()
    const sheet = within(page.getByRole('dialog'))
    expect(sheet.queryByRole('button', { name: 'Open the movie' })).toBeNull()
    expect(sheet.getByText('No one in the swarm has the rest.')).toBeTruthy()
    expect(sheet.getByText('Public')).toBeTruthy()
  })

  test('the sheet: a finished torrent added by hand can be imported into the library', async () => {
    state.torrents = [
      torrent({
        id: 'tr_4',
        name: 'Sintel (2010)',
        movieId: null,
        category: 'books',
        manual: true,
        progress: 1,
        state: 'seeding',
        savePath: '/data/downloads/books',
      }),
    ]
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Sintel (2010)' }))
    await settle()
    const sheet = within(page.getByRole('dialog'))
    await user.click(sheet.getByRole('button', { name: 'More for Sintel (2010)' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Import into the library' }))
    expect(pushed).toEqual(['/activity/import?path=%2Fdata%2Fdownloads%2Fbooks%2FSintel%20(2010)'])
  })

  test('the sheet: until it finishes, Import into the library waits; grabs have no More', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Something.Else' }))
    await settle()
    let sheet = within(page.getByRole('dialog'))
    await user.click(sheet.getByRole('button', { name: 'More for Something.Else' }))
    await settle()
    const item = page.getByRole('menuitem', {
      name: 'Import into the library when it finishes',
    })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    cleanup()

    await open()
    await user.click(page.getByRole('button', { name: 'Sintel.2010.1080p.BluRay.x264-GRP' }))
    await settle()
    sheet = within(page.getByRole('dialog'))
    expect(sheet.queryByRole('button', { name: /^More for/ })).toBeNull()
  })

  test('Remove asks first, and can delete the data', async () => {
    const { user, page } = await open()
    await user.click(page.getByRole('button', { name: 'Sintel.2010.1080p.BluRay.x264-GRP' }))
    await settle()
    await user.click(within(page.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await settle()
    const confirm = within(page.getByRole('dialog', { name: 'Remove this torrent?' }))
    await user.click(confirm.getByLabelText('Also delete the downloaded data'))
    await user.click(confirm.getByRole('button', { name: 'Remove' }))
    await settle()
    expect(sent('DELETE', '/api/v1/torrents/tr_1')[0]?.body).toEqual({ deleteData: true })
  })
})
