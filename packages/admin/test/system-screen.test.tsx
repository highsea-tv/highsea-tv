// SPDX-License-Identifier: AGPL-3.0-only
// Checkpoint 6's live states outside the movie page, rendered against a fake of the API: System's
// Health list, where the torrent client's and imports' problems show, and the dashboard's Network
// and Queue widgets, which come alive with the `downloads` source; and checkpoint 7a's Subtitles
// widget, alive with the `subtitles` source; and checkpoint 8b's tabs: Status, Logs with crash
// reports, Events, Backups (the owner's, with a restore that waits out the restart) and Updates.
// The shell and Next's router are stood in for.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'
import { shown } from './modal.ts'

const pushed: string[] = []
mock.module('../src/navigation.tsx', () => ({
  useRouter: () => ({ push: (href: string) => pushed.push(href) }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))
let role: 'owner' | 'admin' = 'owner'
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role }),
  AdminPage: ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}))

const { act, cleanup, render, waitFor, within } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { System } = await import('../src/system.tsx')
const { widgetRenderers } = await import('../src/widgets.tsx')

// ---------------------------------------------------------------- the fake API

const queueItem = (n: number, state: string, extra: Record<string, unknown> = {}) => ({
  id: `q${n}`,
  torrentId: `t${n}`,
  movieId: 600 + n,
  title: `Movie ${n}`,
  year: 2010,
  release: `Movie.${n}.2010.1080p.BluRay.x264-GRP`,
  quality: 'Bluray-1080p',
  size: 4_000_000_000,
  progress: 0.5,
  downRate: state === 'downloading' ? 1_000_000 : 0,
  upRate: 0,
  eta: state === 'downloading' ? 600 : null,
  peers: { connected: state === 'downloading' ? 3 : 0, total: 9 },
  seeds: { connected: state === 'downloading' ? 2 : 0, total: 5 },
  webSeeds: { connected: 0, total: 0, hosts: [] as string[], downRate: 0 },
  ratio: 0,
  state,
  stateReason: null,
  ...extra,
})

/** What the server's summary says of a queue short enough to be all in it. */
const summaryOf = (items: ReturnType<typeof queueItem>[]) => {
  const of = (...states: string[]) => items.filter((q) => states.includes(q.state)).length
  return {
    counts: {
      all: items.length,
      downloading: of('downloading', 'queued', 'checking'),
      seeding: of('seeding', 'importing'),
      issues: of('stalled', 'import-blocked', 'error'),
    },
    downRate: items.reduce((sum, q) => sum + q.downRate, 0),
    items,
  }
}

const backup = (id: string, kind: string, createdAt: string) => ({
  id,
  kind,
  createdAt,
  size: 3_200_000,
  version: '0.6.0',
  schema: '0010_notifications',
  problem: null as string | null,
})

const STATUS = {
  version: '0.6.0',
  startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  uptime: 7200,
  clientsConnected: 3,
  catalogVersion: '2026.10.20',
  addresses: { local: ['http://192.168.1.20:3000'], public: 'https://harbor.example.net' },
  cpu: 12,
  memory: { used: 4e9, total: 16e9 },
  process: { cpu: 2, memory: 300e6 },
  disks: [
    {
      path: '/data',
      label: 'Media',
      free: 1e11,
      total: 2e12,
      usedBy: { movies: 1.5e12, downloads: 3e11, other: 0 },
    },
  ],
}

const LOG = [
  {
    at: '2026-10-21T12:00:03.000Z',
    level: 'error',
    source: 'downloads',
    message: 'Tracker refused',
  },
  {
    at: '2026-10-21T12:00:02.000Z',
    level: 'info',
    source: 'indexers',
    message: 'RSS sync found 3',
  },
  { at: '2026-10-21T12:00:01.000Z', level: 'debug', source: 'jobs', message: 'Tick' },
]

type State = {
  sources: string[]
  health: {
    id: string
    source: string
    level: string
    message: string
    since: string
    actions?: Record<string, unknown>[]
    dismissible?: boolean
  }[]
  dismissed: State['health']
  tasks: Record<string, unknown>[]
  queue: ReturnType<typeof queueItem>[]
  /** The queue's summary, when it's not simply `queue`'s. */
  summary?: Omit<ReturnType<typeof summaryOf>, 'items'> & { items: unknown[] }
  torrents: { downRate: number; upRate: number; state: string }[]
  speeds: { at: string; down: number; up: number }[]
  vpn: string
  subtitleStats: {
    syncedToday: number
    waiting: number
    avgOffsetMs: number
    avgConfidence: number
  }
  backups: Record<string, unknown>[]
  /** Whether /api/health answers: off while the server restarts. */
  up: boolean
  requests: { method: string; path: string }[]
  push: ((topic: string, ids?: string[]) => void) | null
}
let state: State

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  const method = init.method ?? 'GET'
  if (u.pathname === '/api/v1/events')
    return new Response(
      new ReadableStream({
        start(c) {
          let id = 0
          state.push = (topic, ids) =>
            c.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ id: ++id, topic, ids, at: Date.parse('2026-10-21T12:34:56Z') })}\n\n`,
              ),
            )
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  state.requests.push({ method, path: u.pathname })
  switch (`${method} ${u.pathname}`) {
    case 'GET /api/v1/system/info/public':
      return json({
        id: 'srv_1',
        name: 'Harbor',
        version: '0.6.0',
        setupComplete: true,
        auth: { oidc: false, passkeys: true },
        sources: state.sources,
        attributions: [],
      })
    case 'GET /api/health':
      if (!state.up) throw new TypeError('fetch failed')
      return json({ status: 'ok', checks: [] })
    case 'GET /api/v1/system/status':
      return json(STATUS)
    case 'GET /api/v1/system/logs': {
      const level = u.searchParams.get('level') ?? 'debug'
      const rank = ['debug', 'info', 'warn', 'error']
      return json({
        entries: LOG.filter((e) => rank.indexOf(e.level) >= rank.indexOf(level)),
        files: [
          { name: 'highsea-2026-10-20.log', date: '2026-10-20', size: 2048 },
          { name: 'highsea-2026-10-21.log', date: '2026-10-21', size: 2048 },
        ],
      })
    }
    case 'GET /api/v1/system/crashes':
      return json([
        {
          id: 'crash-1',
          at: '2026-10-21T09:00:00.000Z',
          origin: 'api',
          message: 'TypeError: Cannot read properties of undefined',
          size: 1200,
        },
      ])
    case 'GET /api/v1/system/client-reports':
      return json([
        {
          id: 'client-1',
          at: '2026-10-21T09:30:00.000Z',
          kind: 'play',
          app: 'tvos',
          version: '0.4.2',
          device: 'Apple TV 4K · tvOS 26.1',
          screen: '/play/603',
          message: 'Error: The stream stopped loading',
          size: 5200,
        },
      ])
    case 'GET /api/v1/settings/general':
      return json({
        language: 'en',
        timeZone: 'Europe/London',
        updateChannel: 'stable',
        logLevel: 'info',
        crashReports: false,
      })
    case 'GET /api/v1/system/backups':
      return json({
        backups: state.backups,
        nextRun: new Date(Date.now() + 3_600_000).toISOString(),
      })
    case 'POST /api/v1/system/backups': {
      const made = backup('highsea-manual', 'manual', '2026-10-21T12:00:00.000Z')
      state.backups.unshift(made)
      return json(made, 201)
    }
    case 'POST /api/v1/system/backups/highsea-scheduled/restore':
      state.up = false
      return new Response(null, { status: 202 })
    case 'DELETE /api/v1/system/backups/highsea-scheduled':
      state.backups = state.backups.filter((b) => b.id !== 'highsea-scheduled')
      return new Response(null, { status: 204 })
    case 'GET /api/v1/system/updates':
      return json({
        current: '0.6.0',
        channel: 'stable',
        latest: {
          version: '0.7.0',
          channel: 'stable',
          date: '2026-10-19',
          notes: ['Notifications', 'Backups and restore'],
        },
        available: true,
        checkedAt: new Date(Date.now() - 3_600_000).toISOString(),
      })
    case 'POST /api/v1/catalog/check':
      return json({ version: null, lastCheck: null, available: null })
    case 'GET /api/v1/catalog/status':
      return json({ version: null, lastCheck: null, available: null })
    case 'GET /api/v1/system/health':
      return json(state.health.map((h) => ({ actions: [], dismissible: false, ...h })))
    case 'GET /api/v1/system/health/dismissed':
      return json(state.dismissed.map((h) => ({ actions: [], dismissible: false, ...h })))
    case 'POST /api/v1/system/health/reverse-proxy/dismiss':
      state.dismissed = state.health.filter((h) => h.id === 'reverse-proxy')
      state.health = state.health.filter((h) => h.id !== 'reverse-proxy')
      return new Response(null, { status: 204 })
    case 'POST /api/v1/system/health/reverse-proxy/restore':
      state.health = state.dismissed
      state.dismissed = []
      return new Response(null, { status: 204 })
    case 'POST /api/v1/system/health/catalog-check/retry':
      state.health = []
      return json({ fixed: true })
    case 'POST /api/v1/queue/d1/forceImport':
      state.health = state.health.filter((h) => h.id !== 'import-blocked-d1')
      return json(queueItem(1, 'importing'))
    case 'DELETE /api/v1/queue/d1':
    case 'DELETE /api/v1/queue/d2': {
      const id = u.pathname.split('/').at(-1)
      state.health = state.health.filter((h) => h.id !== `import-blocked-${id}`)
      return new Response(null, { status: 204 })
    }
    case 'GET /api/v1/system/tasks':
      return json(state.tasks)
    case 'POST /api/v1/system/tasks/indexers.rss/run':
      return new Response(null, { status: 204 })
    case 'GET /api/v1/queue/summary':
      return json(state.summary ?? summaryOf(state.queue))
    case 'GET /api/v1/torrents':
      return json(state.torrents)
    case 'GET /api/v1/system/speeds':
      return json(state.speeds)
    case 'GET /api/v1/widgets/network':
      return json({
        minutes: Number(u.searchParams.get('minutes') ?? 10),
        samples: state.speeds.map((x) => ({ ...x, streams: 0 })),
        now: { down: 0, up: 0, ...state.speeds.at(-1), streams: 0 },
        downloads: state.torrents.filter((t) => t.state === 'downloading').length,
        seeding: state.torrents.filter((t) => t.state === 'seeding').length,
        streams: { local: 0, remote: 0 },
      })
    case 'GET /api/v1/subtitles/stats':
      return json(state.subtitleStats)
    case 'GET /api/v1/vpn/status':
      return json({
        mode: state.vpn === 'off' ? 'off' : 'container',
        provider: null,
        state: state.vpn,
        message: null,
        needsCapability: false,
        exitIp: null,
        country: null,
        forwardedPort: null,
        checks: [],
        checkedAt: null,
      })
  }
  return json({ error: { code: 'not-found', message: 'Not here.' } }, 404)
}

beforeEach(() => {
  state = {
    sources: ['system', 'movies', 'indexers', 'downloads'],
    health: [],
    dismissed: [],
    tasks: [],
    queue: [],
    torrents: [],
    speeds: [],
    vpn: 'off',
    subtitleStats: { syncedToday: 0, waiting: 0, avgOffsetMs: 0, avgConfidence: 0 },
    backups: [
      backup('highsea-scheduled', 'scheduled', '2026-10-20T03:30:00.000Z'),
      {
        ...backup('highsea-newer', 'manual', '2026-10-19T03:30:00.000Z'),
        problem: 'From a newer highsea',
      },
    ],
    up: true,
    requests: [],
    push: null,
  }
  role = 'owner'
})
afterEach(() => cleanup())

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
  })

async function open(ui: ReactNode) {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>{ui}</ThemeProvider>
      </ClientProvider>,
    )
  })
  await settle()
  return { user: userEvent.setup(), page: within(document.body) }
}

const requested = (path: string) => state.requests.filter((r) => r.path === path)

const frame = (id: string, span = 2, rows = 3) => ({ span, rows, 'data-widget-id': id }) as never

// ---------------------------------------------------------------- System

describe('System › Tasks', () => {
  test('names each schedule, shows a failure’s reason, and runs one now', async () => {
    const hour = 3_600_000
    state.tasks = [
      {
        id: 'indexers.rss',
        state: 'idle',
        interval: 900,
        lastRun: new Date(Date.now() - hour).toISOString(),
        nextRun: new Date(Date.now() + 10 * 60_000).toISOString(),
        lastError: null,
      },
      {
        id: 'lists.sync',
        state: 'failed',
        interval: 21_600,
        lastRun: new Date(Date.now() - 2 * hour).toISOString(),
        nextRun: new Date(Date.now() + 4 * hour).toISOString(),
        lastError: 'Trakt didn’t answer',
      },
      {
        id: 'some.new-job',
        state: 'running',
        interval: 60,
        lastRun: null,
        nextRun: null,
        lastError: null,
      },
    ]
    const { page, user } = await open(<System tab="tasks" />)
    const table = page.getByRole('table', { name: 'Scheduled tasks' })
    expect(within(table).getByText('RSS sync')).toBeTruthy()
    expect(within(table).getByText('Import lists')).toBeTruthy()
    expect(within(table).getByText('Failed')).toBeTruthy()
    expect(within(table).getByText('Trakt didn’t answer')).toBeTruthy()
    // a type without a name shows as it is, and can't run while it's running
    expect(within(table).getByText('some.new-job')).toBeTruthy()
    expect(
      (page.getByRole('button', { name: 'Run some.new-job now' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(within(table).getByText('Never')).toBeTruthy()
    await user.click(page.getByRole('button', { name: 'Run RSS sync now' }))
    await settle()
    expect(
      state.requests.some(
        (r) => r.method === 'POST' && r.path === '/api/v1/system/tasks/indexers.rss/run',
      ),
    ).toBe(true)
  })
})

describe('System › Health', () => {
  test('says everything’s healthy when nothing needs attention', async () => {
    const { page } = await open(<System tab="health" />)
    expect(page.getByText('Everything’s healthy')).toBeTruthy()
  })

  test('lists the torrent client’s and imports’ problems, and follows the queue', async () => {
    const since = new Date(Date.now() - 2 * 3_600_000).toISOString()
    state.health = [
      {
        id: 'torrent-client',
        source: 'Downloads',
        level: 'error',
        message: 'The torrent client can’t accept connections: port 6881 is in use',
        since,
      },
    ]
    const { page } = await open(<System tab="health" />)
    const list = page.getByRole('list', { name: 'Health checks' })
    expect(within(list).getByText('Error')).toBeTruthy()
    expect(within(list).getByText('Downloads')).toBeTruthy()
    expect(within(list).getByText(/port 6881 is in use/)).toBeTruthy()
    expect(within(list).getByText('since 2h ago')).toBeTruthy()

    state.health.push({
      id: 'import-blocked-d1',
      source: 'Downloads',
      level: 'warning',
      message: 'Sintel couldn’t be imported: no video file',
      since,
    })
    await act(async () => state.push?.('queue.updated'))
    await waitFor(() =>
      expect(
        within(page.getByRole('list', { name: 'Health checks' })).getByText('Warning'),
      ).toBeTruthy(),
    )
  })
})

describe('System › Health’s reverse proxy notice (HT-53)', () => {
  const notice = {
    id: 'reverse-proxy',
    source: 'Network',
    level: 'notice',
    message:
      'A reverse proxy looks to be in front of highsea, for watch.example.net. Set highsea up for it, so it knows who’s visiting and whether they came over HTTPS.',
    since: new Date(Date.now() - 60_000).toISOString(),
    actions: [
      {
        kind: 'reverse-proxy',
        path: '/settings/network?proxy=1&externalUrl=https%3A%2F%2Fwatch.example.net&trustedProxies=127.0.0.1',
      },
    ],
    dismissible: true,
  }

  test('the owner opens Settings › Network set for it, or dismisses it', async () => {
    pushed.length = 0
    state.health = [notice]
    const { page, user } = await open(<System tab="health" />)
    const list = page.getByRole('list', { name: 'Health checks' })
    expect(within(list).getByText('Notice')).toBeTruthy()
    expect(within(list).getByText(/for watch\.example\.net/)).toBeTruthy()
    await user.click(within(list).getByRole('button', { name: 'Set it up' }))
    expect(pushed).toEqual(notice.actions.map((a) => a.path))

    await user.click(within(list).getByRole('button', { name: 'Dismiss' }))
    await settle()
    expect(requested('/api/v1/system/health/reverse-proxy/dismiss')).toHaveLength(1)
    expect(page.getByText('Everything’s healthy')).toBeTruthy()

    // it waits under Dismissed, and comes back from there
    const hidden = page.getByRole('list', { name: 'Dismissed' })
    await user.click(within(hidden).getByRole('button', { name: 'Restore' }))
    await settle()
    expect(page.queryByRole('list', { name: 'Dismissed' })).toBeNull()
    expect(page.getByRole('button', { name: 'Set it up' })).toBeTruthy()
  })

  test('an admin sees it without the owner’s buttons', async () => {
    role = 'admin'
    // the server leaves out what an admin can't do
    state.health = [{ ...notice, actions: [], dismissible: false }]
    state.dismissed = [{ ...notice, id: 'router', actions: [], dismissible: false }]
    const { page } = await open(<System tab="health" />)
    expect(page.getAllByText(/for watch\.example\.net/)).toHaveLength(2)
    expect(page.queryByRole('button', { name: 'Set it up' })).toBeNull()
    expect(page.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    expect(page.queryByRole('button', { name: 'Restore' })).toBeNull()
  })
})

describe('System › Health’s actions', () => {
  const blocked = (id: string) => ({
    id: `import-blocked-${id}`,
    source: 'Downloads',
    level: 'warning',
    message: `Release ${id} couldn’t be imported: Not an upgrade.`,
    since: new Date().toISOString(),
    actions: [
      { kind: 'remove', downloadId: id, refusal: 'not-an-upgrade' },
      { kind: 'import', downloadId: id, refusal: 'not-an-upgrade' },
    ],
    dismissible: true,
  })

  test('a refused download is imported or removed once that’s confirmed', async () => {
    for (const [button, confirm, method, path] of [
      ['Import anyway', 'Import', 'POST', '/api/v1/queue/d1/forceImport'],
      ['Remove download', 'Remove', 'DELETE', '/api/v1/queue/d1'],
    ] as const) {
      state.health = [blocked('d1')]
      state.requests = []
      const { page, user } = await open(<System tab="health" />)
      await user.click(page.getByRole('button', { name: button }))
      expect(requested(path)).toHaveLength(0)
      shown()
      // the question says which download it's about
      expect(within(page.getByRole('dialog')).getByText(/Release d1/)).toBeTruthy()
      await user.click(within(page.getByRole('dialog')).getByRole('button', { name: confirm }))
      await settle()
      expect(state.requests).toContainEqual({ method, path })
      expect(page.getByText('Everything’s healthy')).toBeTruthy()
      cleanup()
    }
  })

  test('several that weren’t an upgrade are removed together', async () => {
    state.health = [blocked('d1'), blocked('d2')]
    const { page, user } = await open(<System tab="health" />)
    await user.click(page.getByRole('button', { name: 'Remove all' }))
    shown()
    const dialog = page.getByRole('dialog')
    expect(within(dialog).getByText('Remove 2 downloads?')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Remove all' }))
    await settle()
    expect(requested('/api/v1/queue/d1')).toHaveLength(1)
    expect(requested('/api/v1/queue/d2')).toHaveLength(1)
    expect(page.getByText('Everything’s healthy')).toBeTruthy()
  })

  test('one that can’t be removed doesn’t stop the rest', async () => {
    // the fake has no answer for `gone`
    state.health = [blocked('gone'), blocked('d1')]
    const { page, user } = await open(<System tab="health" />)
    await user.click(page.getByRole('button', { name: 'Remove all' }))
    shown()
    await user.click(within(page.getByRole('dialog')).getByRole('button', { name: 'Remove all' }))
    await settle()
    expect(requested('/api/v1/queue/d1')).toHaveLength(1)
    expect(page.getByText(/Release gone/)).toBeTruthy()
    expect(page.queryByText(/Release d1/)).toBeNull()
  })

  test('a page to open, the guide’s steps, and trying again', async () => {
    pushed.length = 0
    const row = { source: 'Test', level: 'error', since: new Date().toISOString() }
    state.health = [
      {
        ...row,
        id: 'vpn-down',
        message: 'The VPN is down.',
        actions: [{ kind: 'open', path: '/settings/vpn' }],
      },
      {
        ...row,
        id: 'disk-space:/data',
        message: 'The disk is full.',
        actions: [{ kind: 'guide', url: 'https://docs.highsea.tv/system/health/#library' }],
      },
      { ...row, id: 'catalog-check', message: 'No answer.', actions: [{ kind: 'retry' }] },
    ]
    const { page, user } = await open(<System tab="health" />)
    await user.click(page.getByRole('button', { name: 'Open VPN settings' }))
    expect(pushed).toEqual(['/settings/vpn'])
    expect(page.getByRole('link', { name: /See how to fix it/ }).getAttribute('href')).toBe(
      'https://docs.highsea.tv/system/health/#library',
    )
    // an error has no Dismiss
    expect(page.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    await user.click(page.getByRole('button', { name: 'Try again' }))
    await settle()
    expect(requested('/api/v1/system/health/catalog-check/retry')).toHaveLength(1)
    expect(page.getByText('Everything’s healthy')).toBeTruthy()
  })
})

describe('System › Status', () => {
  test('opens the page: the figures, resources, addresses and what uses each disk', async () => {
    const { page } = await open(<System />)
    expect(page.getByRole('tab', { name: 'Status' }).getAttribute('aria-selected')).toBe('true')
    expect(page.getByText('apps connected')).toBeTruthy()
    expect(page.getByText('3')).toBeTruthy()
    const resources = page.getByRole('region', { name: 'Resources' })
    expect(within(resources).getByText('Memory: 4.0 GB of 16.0 GB')).toBeTruthy()
    const addresses = page.getByRole('region', { name: 'Addresses' })
    expect(within(addresses).getByText('https://harbor.example.net')).toBeTruthy()
    const disks = page.getByRole('region', { name: 'Disks' })
    expect(within(disks).getByText('Movies 1.5 TB · Downloads 300 GB')).toBeTruthy()
    expect(within(disks).getByRole('progressbar', { name: 'Media: 95% used' })).toBeTruthy()
    // About comes with Status
    expect(page.getByRole('region', { name: 'About' })).toBeTruthy()
  })
})

describe('System › Logs', () => {
  test('asks for a level, searches what came back, and lists crash reports', async () => {
    const { page, user } = await open(<System tab="logs" />)
    const log = page.getByRole('list', { name: 'Log' })
    expect(within(log).getByText('Tracker refused')).toBeTruthy()
    expect(within(log).getByText('RSS sync found 3')).toBeTruthy()
    // Info and up, by default: the debug line stays out
    expect(within(log).queryByText('Tick')).toBeNull()
    expect(state.requests.some((r) => r.path === '/api/v1/system/logs')).toBe(true)
    await user.type(page.getByRole('searchbox', { name: 'Search the log' }), 'tracker')
    expect(
      within(page.getByRole('list', { name: 'Log' })).queryByText('RSS sync found 3'),
    ).toBeNull()
    expect(page.getByRole('link', { name: 'Download logs' }).getAttribute('href')).toBe(
      '/api/v1/system/logs/download',
    )
    expect(page.getByText(/every line from the last 2 days, 4.1 kB/)).toBeTruthy()
    const crashes = page.getByRole('list', { name: 'Crash reports' })
    expect(within(crashes).getByText(/Cannot read properties/)).toBeTruthy()
    expect(within(crashes).getByRole('link').getAttribute('href')).toBe(
      '/api/v1/system/crashes/crash-1',
    )
    // they're off in General, so the group says where to turn them on
    expect(page.getByRole('link', { name: /Crash reports are off/ })).toBeTruthy()
    // what the apps sent, beside them and drawn the same
    const reports = page.getByRole('list', { name: 'Reports from the apps' })
    expect(within(reports).getByText('Error: The stream stopped loading')).toBeTruthy()
    expect(within(reports).getByText('tvos 0.4.2 /play/603')).toBeTruthy()
    const download = within(reports).getByRole('link')
    expect(download.getAttribute('href')).toBe('/api/v1/system/client-reports/client-1')
    expect(download.getAttribute('aria-label')).toMatch(/^Download the tvos report from /)
  })
})

describe('System › Events', () => {
  test('shows each event as it arrives', async () => {
    const { page } = await open(<System tab="events" />)
    expect(page.getByText(/Listening/)).toBeTruthy()
    await act(async () => state.push?.('movies.updated', ['45745']))
    await settle()
    const events = page.getByRole('list', { name: 'Events' })
    expect(within(events).getByText('movies.updated')).toBeTruthy()
    expect(within(events).getByText('45745')).toBeTruthy()
  })
})

describe('System › Backups', () => {
  test('backs up now, refuses a backup it can’t restore, and deletes after asking', async () => {
    const { page, user } = await open(<System tab="backups" />)
    const table = page.getByRole('table', { name: 'Backups' })
    expect(within(table).getByText('Scheduled')).toBeTruthy()
    expect(within(table).getByText('From a newer highsea')).toBeTruthy()
    const restores = within(table).getAllByRole('button', { name: /^Restore the backup from/ })
    expect(restores.map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, true])
    expect(
      within(table)
        .getAllByRole('link', { name: /^Download the backup from/ })[0]
        ?.getAttribute('href'),
    ).toBe('/api/v1/system/backups/highsea-scheduled/download')

    await user.click(page.getByRole('button', { name: 'Back up now' }))
    await settle()
    expect(
      within(page.getByRole('table', { name: 'Backups' })).getAllByText('Made by hand'),
    ).toHaveLength(2)

    await user.click(
      within(page.getByRole('table', { name: 'Backups' })).getAllByRole('button', {
        name: /^Delete the backup from/,
      })[1] as HTMLElement,
    )
    // the native ConfirmDialog is a dialog, named by its title
    shown()
    const dialog = page.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete backup' }))
    await settle()
    expect(
      state.requests.some(
        (r) => r.method === 'DELETE' && r.path === '/api/v1/system/backups/highsea-scheduled',
      ),
    ).toBe(true)
  })

  test('a restore asks first, then waits for the server to come back', async () => {
    const { page, user } = await open(<System tab="backups" />)
    await user.click(
      page.getAllByRole('button', { name: /^Restore the backup from/ })[0] as HTMLElement,
    )
    shown()
    const dialog = page.getByRole('dialog')
    expect(within(dialog).getByText(/anything since is lost/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Restore and restart' }))
    await settle()
    expect(page.getByRole('region', { name: 'Restoring' })).toBeTruthy()
    expect(page.getByText(/This page reloads when it’s back/)).toBeTruthy()
  })

  test('an admin doesn’t see the tab, and its address opens Status', async () => {
    role = 'admin'
    const { page } = await open(<System tab="backups" />)
    expect(page.queryByRole('tab', { name: 'Backups' })).toBeNull()
    expect(page.getByRole('tab', { name: 'Status' }).getAttribute('aria-selected')).toBe('true')
    expect(state.requests.some((r) => r.path === '/api/v1/system/backups')).toBe(false)
  })
})

describe('System › Updates', () => {
  test('the newer version with its notes, the Docker note, and Check now', async () => {
    const { page, user } = await open(<System tab="updates" />)
    const update = page.getByRole('region', { name: 'Update' })
    expect(within(update).getByText('highsea 0.7.0 is out. You have 0.6.0.')).toBeTruthy()
    expect(within(update).getByText('Backups and restore')).toBeTruthy()
    expect(within(update).getByText(/pull the new image/)).toBeTruthy()
    expect(within(update).queryByRole('button', { name: /Update and restart/ })).toBeNull()
    await user.click(within(update).getByRole('button', { name: 'Check now' }))
    await settle()
    expect(state.requests.some((r) => r.path === '/api/v1/catalog/check')).toBe(true)
  })
})

// ---------------------------------------------------------------- the widgets

describe('the Network widget', () => {
  const Network = widgetRenderers.network

  test('downloads, uploads and streams now, from the server’s samples', async () => {
    state.torrents = [
      { downRate: 2_000_000, upRate: 500_000, state: 'downloading' },
      { downRate: 0, upRate: 250_000, state: 'seeding' },
    ]
    state.speeds = [{ at: new Date().toISOString(), down: 2_000_000, up: 750_000 }]
    const { page } = await open(<Network frame={frame('n')} settings={{ minutes: 10 }} />)
    expect(page.getByText('last 10 min')).toBeTruthy()
    expect(page.getByRole('radio', { name: /Downloads/ })).toBeTruthy()
    expect(page.getByRole('img', { name: /Now: downloads 2\.0 MB\/s/ })).toBeTruthy()
    expect(requested('/api/v1/widgets/network')).toHaveLength(1)
    expect(requested('/api/v1/vpn/status')).toHaveLength(1)
  })

  test('draws without the downloads source: streams are the system’s', async () => {
    state.sources = ['system']
    const { page } = await open(<Network frame={frame('n')} settings={{}} />)
    expect(page.getByRole('radio', { name: /Streams/ })).toBeTruthy()
    expect(requested('/api/v1/widgets/network')).toHaveLength(1)
    expect(requested('/api/v1/system/speeds')).toHaveLength(0)
  })
})

describe('the Queue widget', () => {
  const Queue = widgetRenderers.activity

  test('the filter tabs with counts, each item’s state and progress, live', async () => {
    state.queue = [
      queueItem(1, 'downloading'),
      queueItem(2, 'import-blocked', { stateReason: 'No video file in the download' }),
      queueItem(3, 'seeding'),
    ]
    const { page, user } = await open(<Queue frame={frame('q', 4, 5)} settings={{}} />)
    expect(page.getByText('3 items · 1.0 MB/s')).toBeTruthy()
    expect(page.getByRole('tab', { name: /All/ }).textContent).toContain('3')
    expect(page.getByText('Import blocked')).toBeTruthy()
    // the reason is the title's tooltip in the table (shown as focus comes in), its line when stacked
    if (!page.queryByText('No video file in the download'))
      act(() => page.getByRole('link', { name: 'Movie 2' }).focus())
    expect(page.getByText('No video file in the download')).toBeTruthy()
    expect(page.getByRole('progressbar', { name: 'Movie 1 progress' })).toBeTruthy()
    // where the data comes from, as Downloads shows it (HT-76, HT-100: the owner's asks)
    expect(page.getAllByText('Source').length).toBeGreaterThan(0)
    expect(page.getByText('Peers 2/3')).toBeTruthy()

    await user.click(page.getByRole('tab', { name: /Issues/ }))
    expect(page.queryByText('Movie 1')).toBeNull()
    expect(page.getByText('Movie 2')).toBeTruthy()

    state.queue = []
    await act(async () => state.push?.('queue.updated'))
    await waitFor(() => expect(page.getByText('The queue is empty')).toBeTruthy())
  })

  test('starts on the placement’s filter', async () => {
    state.queue = [queueItem(1, 'downloading'), queueItem(3, 'seeding')]
    const { page } = await open(<Queue frame={frame('q', 4, 5)} settings={{ filter: 'seeding' }} />)
    expect(page.queryByText('Movie 1')).toBeNull()
    expect(page.getByText('Movie 3')).toBeTruthy()
  })

  test('without the downloads source: the empty state, and no calls', async () => {
    state.sources = ['system']
    const { page } = await open(<Queue frame={frame('q', 4, 5)} settings={{}} />)
    expect(page.getByText('The queue is empty')).toBeTruthy()
    expect(requested('/api/v1/queue/summary')).toHaveLength(0)
  })

  test('a long queue: the counts are the whole queue’s, and the rest are a link away', async () => {
    state.summary = {
      counts: { all: 1688, downloading: 1664, seeding: 19, issues: 5 },
      downRate: 1_000_000,
      items: [queueItem(1, 'downloading'), queueItem(3, 'seeding')],
    }
    const { page, user } = await open(<Queue frame={frame('q', 4, 5)} settings={{}} />)
    expect(page.getByText('1,688 items · 1.0 MB/s')).toBeTruthy()
    expect(page.getByText(/1,686 more/)).toBeTruthy()
    await user.click(page.getByRole('tab', { name: /Seeding/ }))
    expect(page.getByText(/18 more/)).toBeTruthy()
  })
})

describe('the Subtitles widget', () => {
  const Subtitles = widgetRenderers.subtitles

  test('today’s syncs and the tracks waiting, live', async () => {
    state.sources = ['system', 'subtitles']
    state.subtitleStats = { syncedToday: 0, waiting: 3, avgOffsetMs: 0, avgConfidence: 0 }
    const { page } = await open(<Subtitles frame={frame('s')} settings={{}} />)
    expect(page.getByText('3 waiting')).toBeTruthy()
    expect(page.getByRole('progressbar', { name: 'Subtitles synced today' })).toBeTruthy()

    state.subtitleStats = { syncedToday: 0, waiting: 0, avgOffsetMs: 0, avgConfidence: 0 }
    await act(async () => state.push?.('subtitles.updated'))
    await waitFor(() => expect(page.getByText('No subtitles yet')).toBeTruthy())
  })

  test('without the subtitles source: the empty state, and no calls', async () => {
    state.sources = ['system']
    const { page } = await open(<Subtitles frame={frame('s')} settings={{}} />)
    expect(page.getByText('No subtitles yet')).toBeTruthy()
    expect(requested('/api/v1/subtitles/stats')).toHaveLength(0)
  })
})
