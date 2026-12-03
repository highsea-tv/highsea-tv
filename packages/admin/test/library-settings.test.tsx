// SPDX-License-Identifier: AGPL-3.0-only
// Checkpoint 4's settings and the widgets the library switches on, rendered against a fake of the
// API: Settings › General › Metadata, Media management's root folders, Profiles and formats and
// Quality sizes (their editors are quality-editors-screen.test.tsx), System › About with TMDB's
// notice, and the Upcoming, Calendar, Recently added and Storage widgets with and without the
// `movies` source. Checkpoint 5 adds Settings › General › Catalog, the catalog's version in About,
// and the Indexers widget; checkpoint 6a, Media management's Naming and Importing. Setup is
// setup-screen.test.tsx. The shell and Next's router are stood in for.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'

let role: 'owner' | 'admin' = 'owner'

mock.module('../src/navigation.tsx', () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role }),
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
const { createClient } = await import('@highsea-tv/sdk')
const { ClientProvider } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { TMDB_ATTRIBUTION } = await import('@highsea-tv/api-contract')
const { General } = await import('../src/general.tsx')
const { shown } = await import('./modal.ts')
const { MediaManagement } = await import('../src/media-management.tsx')
const { Profiles, QualitySizes } = await import('../src/profiles.tsx')
const { System } = await import('../src/system.tsx')
const { SettingsIndex } = await import('../src/settings.tsx')
const { seesArea } = await import('../src/settings-areas.ts')
const { widgetRenderers } = await import('../src/widgets.tsx')
const { filmBytes, foldersOnDisk, localDay, MIB, releasesByDay } = await import(
  '../src/library-figures.ts'
)
const { errorReason, maskedKey, metadataLocale, metadataOptions } = await import(
  '../src/metadata-locale.ts'
)

// ---------------------------------------------------------------- the fake API

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const failure = (code: string, message: string, status: number, details?: unknown) =>
  json({ error: { code, message, details } }, status)
const noContent = () => new Response(null, { status: 204 })

/** Today on the local calendar, `YYYY-MM-DD`. */
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const movie = (id: number, title: string, releaseDate: string | null, labels = ['HD 1080p']) => ({
  id,
  type: 'movie',
  title,
  originalTitle: title,
  sortTitle: title.toLowerCase(),
  year: releaseDate ? Number(releaseDate.slice(0, 4)) : null,
  runtimeMinutes: 120,
  genres: [],
  synopsis: '',
  rating: 4,
  voteCount: 10,
  releaseDate,
  art: { poster: `/api/v1/images/w342/p${id}.jpg`, backdrop: null },
  status: 'not-released',
  monitored: true,
  minimumAvailability: 'released',
  languageProfileId: null,
  qualityProfileId: 'qp-hd',
  rootFolder: '/data/media/movies',
  path: `/data/media/movies/${title}`,
  addedAt: '2026-10-19T10:00:00.000Z',
  versions: labels.map((label, i) => ({
    id: `v${i}`,
    label,
    qualityProfileId: 'qp-hd',
    fileId: null,
  })),
  gone: false,
})

const folder = (id: string, path: string, total: number | null, movies: number, waiting = 0) => ({
  id,
  path,
  kind: 'movies' as const,
  free: total === null ? null : total / 2,
  total,
  device: total === null ? null : 'sda1',
  accessible: total !== null,
  readOnly: false,
  mountedReadOnly: false,
  movies,
  languageProfileId: null as string | null,
  waiting,
})

type Request = { method: string; path: string; body: unknown }
let state: {
  sources: string[]
  metadata: {
    key: { set: boolean; last4: string | null; builtIn: boolean }
    fanart: { set: boolean; last4: string | null; project: boolean }
    language: string
    region: string
  }
  folders: ReturnType<typeof folder>[]
  upcoming: ReturnType<typeof movie>[]
  recent: ReturnType<typeof movie>[]
  requests: Request[]
  checkedAt: string | null
  catalog: {
    channel: 'stable' | 'beta'
    autoUpdate: boolean
    extras: { url: string; keyId: string; publicKey: string }[]
    browserChecks: boolean
  }
  media: Record<string, unknown>
  /** Shows' drafted settings, asked for only when `sources` lists `shows` (D3's answer 5). */
  episodes: Record<string, unknown>
  indexers: {
    id: string
    name: string
    enabled: boolean
    health: string
    backoffUntil: null
    stats: { grabs24h: number; avgResponseMs: number | null }
  }[]
}

const GOOD_KEY = 'eyJhbGciOiJIUzI1NiJ9.good-token-3f9a'
/** Not a real key: the fake server takes this one and refuses any other. */
const GOOD_FANART_KEY = 'personalfanartkeye7d1'

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  const method = init.method ?? 'GET'
  const path = u.pathname
  if (path === '/api/v1/events')
    return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  state.requests.push({ method, path: path + u.search, body })
  switch (`${method} ${path}`) {
    case 'GET /api/v1/system/info/public':
      return json({
        id: 'srv_1',
        name: 'Harbor',
        version: '0.4.0',
        setupComplete: true,
        auth: { oidc: false, passkeys: true },
        sources: state.sources,
        attributions: [TMDB_ATTRIBUTION],
      })
    case 'GET /api/v1/settings/metadata':
      return json(state.metadata)
    case 'PUT /api/v1/settings/metadata':
      if (body.key && body.key !== GOOD_KEY)
        return failure('invalid', 'Invalid API key.', 400, { reason: 'tmdb-key-rejected' })
      if (body.fanartKey && body.fanartKey !== GOOD_FANART_KEY)
        return failure('invalid', 'fanart.tv didn’t accept that key.', 400, {
          reason: 'fanart-key-rejected',
        })
      state.metadata = {
        ...state.metadata,
        ...(body.language ? { language: body.language } : {}),
        ...(body.region ? { region: body.region } : {}),
        ...(body.key ? { key: { set: true, last4: body.key.slice(-4), builtIn: false } } : {}),
        ...(body.fanartKey
          ? { fanart: { set: true, last4: body.fanartKey.slice(-4), project: true } }
          : {}),
      }
      return json(state.metadata)
    case 'DELETE /api/v1/settings/metadata/fanart':
      state.metadata = { ...state.metadata, fanart: { set: false, last4: null, project: true } }
      return json(state.metadata)
    case 'DELETE /api/v1/settings/metadata':
      state.metadata = { ...state.metadata, key: { set: false, last4: null, builtIn: false } }
      return json(state.metadata)
    // 8b's groups on the same page: Region, Updates and Diagnostics
    case 'GET /api/v1/settings/general':
      return json({
        language: 'en',
        timeZone: 'Europe/London',
        updateChannel: 'stable',
        logLevel: 'info',
        crashReports: false,
      })
    case 'GET /api/v1/settings/metrics':
      return json({ enabled: false })
    case 'GET /api/v1/settings/mediaManagement':
      return json(state.media)
    case 'PUT /api/v1/settings/mediaManagement':
      if (String(body.fileFormat).includes('{Nonsense}'))
        return failure('invalid', 'highsea doesn’t know the token {Nonsense}.', 400, {
          reason: 'fileFormat',
        })
      state.media = body
      return json(state.media)
    case 'GET /api/v1/settings/episodeNaming':
      return json(state.episodes)
    case 'PUT /api/v1/settings/episodeNaming':
      state.episodes = body
      return json(state.episodes)
    case 'GET /api/v1/settings/episodeSizes':
      return json([{ quality: 'WEBDL-1080p', min: 15, preferred: null, max: null }])
    case 'GET /api/v1/quality/profileUsage':
      return json([{ profileId: 'qp-hd', movies: 12, shows: 1 }])
    // the folder picker (HT-91): the data folder holds media, which holds movies and shows
    case 'GET /api/v1/fs/folders': {
      const at = u.searchParams.get('path') || '/data'
      const tree: Record<string, string[]> = {
        '/data': ['media'],
        '/data/media': ['movies', 'shows'],
        '/data/media/movies': [],
        '/data/media/shows': [],
      }
      const names = tree[at]
      if (!names)
        return failure('not-found', `${at} doesn’t exist on the server.`, 404, {
          reason: 'missing',
        })
      return json({
        path: at,
        root: '/data',
        parent: at === '/data' ? null : at.slice(0, at.lastIndexOf('/')),
        folders: names.map((name) => ({ name, path: `${at}/${name}` })),
        more: 0,
        writable: true,
      })
    }
    case 'GET /api/v1/rootfolders':
      return json(state.folders)
    case 'POST /api/v1/rootfolders':
      if (body.path === '/nowhere')
        return failure('invalid', '/nowhere doesn’t exist.', 400, { reason: 'not-found' })
      if (body.path === '/data/media/movies/inner')
        return failure('conflict', 'Inside a root folder.', 409)
      if (body.path === '/volume1/data/media/locked' && !body.readOnly)
        return failure('invalid', 'Can’t write.', 400, { reason: 'not-writable' })
      state.folders = [
        ...state.folders,
        {
          ...folder('rf9', body.path, 4e12, 0),
          kind: body.kind ?? 'movies',
          readOnly: !!body.readOnly,
        },
      ]
      return json(state.folders.at(-1), 201)
    case 'GET /api/v1/qualityprofiles':
      return json([
        {
          id: 'qp-hd',
          name: 'HD 1080p',
          items: [
            { name: 'Remux-1080p', qualities: ['Remux-1080p'], allowed: false },
            { name: 'Bluray-1080p', qualities: ['Bluray-1080p'], allowed: true },
            { name: 'WEB 1080p', qualities: ['WEBDL-1080p', 'WEBRip-1080p'], allowed: true },
          ],
          cutoff: 'Bluray-1080p',
          upgradeAllowed: true,
          minFormatScore: 0,
          cutoffFormatScore: 10000,
          minUpgradeFormatScore: 1,
          formats: [{ formatId: 'cf-x265', score: -100 }],
          language: 'original',
          waitMinutes: 0,
          builtIn: true,
        },
      ])
    case 'GET /api/v1/customformats':
      return json([
        {
          id: 'cf-x265',
          name: 'x265',
          source: 'preset',
          trashId: null,
          edited: false,
          conditions: [
            {
              kind: 'title',
              name: 'x265',
              value: '[xh][ .]?265|hevc',
              negate: false,
              required: false,
            },
          ],
        },
      ])
    case 'GET /api/v1/settings/qualitySizes':
      return json([
        { quality: 'Bluray-1080p', min: 50.4, preferred: 95, max: 400 },
        { quality: 'Remux-2160p', min: 204.4, preferred: null, max: null },
      ])
    case 'GET /api/v1/catalog':
    case 'POST /api/v1/catalog/check':
      if (method === 'POST') state.checkedAt = new Date().toISOString()
      return json({
        version: '2026.10.20',
        channel: state.catalog.channel,
        autoUpdate: state.catalog.autoUpdate,
        engineVersion: '1',
        lastCheck: state.checkedAt ? { at: state.checkedAt, ok: true, message: null } : null,
        available: null,
        changes: [],
        extras: [],
        brokenLocal: [],
      })
    case 'GET /api/v1/catalog/settings':
      return json(state.catalog)
    case 'PATCH /api/v1/catalog/settings':
      if (body.extras?.some((x: { url: string }) => !x.url.startsWith('https://')))
        return failure('invalid', 'Use an https address for an extra catalog.', 400)
      state.catalog = { ...state.catalog, ...body }
      return json(state.catalog)
    case 'GET /api/v1/indexers':
      return json(state.indexers)
    case 'GET /api/v1/movies/upcoming':
      return json(state.upcoming)
    case 'GET /api/v1/movies/recent':
      return json(state.recent)
    case 'GET /api/v1/widgets/storage':
      // a new server: two days sampled, so no pace yet (HT-173)
      return json({
        disks: [
          {
            path: '/data',
            total: 2e12,
            free: 1e12,
            days: [
              { day: '2026-10-19', used: 0.99e12 },
              { day: '2026-10-20', used: 1e12 },
            ],
            perDay: null,
            fullIn: null,
          },
        ],
      })
    case 'GET /api/v1/system/status':
      // the whole of 8b's status, since System opens on it
      return json({
        version: '0.4.0',
        startedAt: '2026-10-20T00:00:00.000Z',
        uptime: 3600,
        clientsConnected: 1,
        catalogVersion: '2026.10.20',
        addresses: { local: ['http://192.168.1.20:3000'], public: null },
        cpu: 3,
        memory: { used: 1, total: 2 },
        process: { cpu: 1, memory: 1 },
        disks: [
          {
            path: '/data',
            label: 'Media',
            free: 1e12,
            total: 2e12,
            usedBy: { movies: 9e11, downloads: 0, other: 1e11 },
          },
        ],
      })
  }
  if (method === 'PATCH' && path.startsWith('/api/v1/rootfolders/')) {
    const id = path.split('/').pop()
    state.folders = state.folders.map((f) => (f.id === id ? { ...f, ...body } : f))
    return json(state.folders.find((f) => f.id === id))
  }
  if (method === 'POST' && /^\/api\/v1\/rootfolders\/[^/]+\/scan$/.test(path)) return noContent()
  if (method === 'DELETE' && path.startsWith('/api/v1/rootfolders/')) {
    const id = path.split('/').pop()
    state.folders = state.folders.filter((f) => f.id !== id)
    return noContent()
  }
  return failure('not-found', `Nothing at ${path}.`, 404)
}

beforeEach(() => {
  role = 'owner'
  localStorage.clear()
  state = {
    sources: ['system', 'movies'],
    metadata: {
      key: { set: true, last4: 'ab12', builtIn: false },
      fanart: { set: false, last4: null, project: true },
      language: 'en-GB',
      region: 'GB',
    },
    folders: [folder('rf1', '/data/media/movies', 2e12, 3)],
    upcoming: [movie(1, 'Dune: Part Three', today(), ['HD 1080p', '4K HDR'])],
    recent: [movie(2, 'Sintel', '2010-09-30'), movie(3, 'Tears of Steel', '2012-09-26')],
    requests: [],
    checkedAt: null,
    catalog: { channel: 'stable', autoUpdate: true, extras: [], browserChecks: true },
    media: {
      rename: true,
      folderFormat: '{Movie Title} ({Release Year})',
      fileFormat: '{Movie Title} ({Release Year}) {Quality Full}',
      colonReplacement: 'smart',
      hardlinks: true,
      nfo: false,
      unmonitorDeleted: true,
      permissions: false,
      chmod: '755',
      recycleBin: '',
      recycleBinDays: 7,
    },
    episodes: {
      rename: true,
      standardFormat: '{Series Title} - S{season:00}E{episode:00} - {Episode Title} {Quality Full}',
      dailyFormat: '{Series Title} - {Air-Date} - {Episode Title} {Quality Full}',
      seriesFolderFormat: '{Series Title} ({Series Year})',
      seasonFolderFormat: 'Season {season:00}',
      multiEpisodeStyle: 'prefixed-range',
    },
    indexers: [],
  }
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

const requested = (method: string, path: string) =>
  state.requests.filter((r) => r.method === method && r.path.split('?')[0] === path)

// ---------------------------------------------------------------- settings

describe('Settings', () => {
  test('Security and Backups are the owner’s; an admin doesn’t see them (ADR 0032)', async () => {
    const areas = (page: Awaited<ReturnType<typeof open>>['page']) =>
      page.getAllByRole('link').map((l) => l.textContent)
    const asOwner = await open(<SettingsIndex />)
    expect(areas(asOwner.page)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Security/),
        expect.stringMatching(/^Backups/),
      ]),
    )
    cleanup()
    role = 'admin'
    const asAdmin = await open(<SettingsIndex />)
    expect(areas(asAdmin.page).some((a) => /^(Security|Backups)/.test(a ?? ''))).toBe(false)
    expect(areas(asAdmin.page).some((a) => a?.startsWith('Users and devices'))).toBe(true)
    expect(seesArea('security', 'admin')).toBe(false)
    expect(seesArea('backups', 'owner')).toBe(true)
  })
})

describe('Settings › General › Metadata', () => {
  test('shows the key by its last four; Replace checks the new one on Save', async () => {
    const { user, page } = await open(<General />)
    const group = page.getByRole('region', { name: 'Metadata' })
    expect(within(group).getByText('Set')).toBeTruthy()
    expect(within(group).getByText(maskedKey('ab12'))).toBeTruthy()
    expect(page.getByRole('region', { name: 'Region' })).toBeTruthy()

    await user.click(within(group).getByRole('button', { name: 'Replace' }))
    await user.type(within(group).getByLabelText('New TMDB key'), 'wrong')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(
      page.getByText('TMDB didn’t accept that key. Copy it again from your TMDB account.'),
    ).toBeTruthy()
    expect(state.metadata.key.last4).toBe('ab12')

    await user.clear(within(group).getByLabelText('New TMDB key'))
    await user.type(within(group).getByLabelText('New TMDB key'), GOOD_KEY)
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(requested('PUT', '/api/v1/settings/metadata').at(-1)?.body).toEqual({
      language: 'en-GB',
      region: 'GB',
      key: GOOD_KEY,
    })
    expect(page.getByText(maskedKey('3f9a'))).toBeTruthy()
  })

  test('Remove asks first, then the group says no key is set', async () => {
    const { user, page } = await open(<General />)
    await user.click(page.getByRole('button', { name: 'Remove' }))
    await settle()
    // the library's ConfirmDialog is read as a dialog on the web (confirm-dialog.tsx)
    shown()
    const dialog = page.getByRole('dialog')
    expect(within(dialog).getByText(/The library and its pages keep working/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Remove key' }))
    await settle()
    expect(requested('DELETE', '/api/v1/settings/metadata')).toHaveLength(1)
    expect(page.getByText('Not set')).toBeTruthy()
    expect(page.getByLabelText('New TMDB key')).toBeTruthy()
  })

  test('fanart.tv: highsea’s key until a personal one is added, checked on Save, and removed', async () => {
    const { user, page } = await open(<General />)
    const group = page.getByRole('region', { name: 'Metadata' })
    expect(within(group).getByText('highsea’s key')).toBeTruthy()
    expect(within(group).getByText(/Add your personal key to see new images sooner/)).toBeTruthy()
    expect(
      within(group).getByRole('link', { name: 'Open fanart.tv’s API page' }).getAttribute('href'),
    ).toBe('https://fanart.tv/get-an-api-key/')

    await user.type(within(group).getByLabelText('Personal fanart.tv key'), 'wrongwrongwrong')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(
      page.getByText(
        'fanart.tv didn’t accept that key. Copy it again from your fanart.tv account.',
      ),
    ).toBeTruthy()
    expect(state.metadata.fanart.set).toBe(false)

    await user.clear(within(group).getByLabelText('Personal fanart.tv key'))
    await user.type(within(group).getByLabelText('Personal fanart.tv key'), GOOD_FANART_KEY)
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(requested('PUT', '/api/v1/settings/metadata').at(-1)?.body).toEqual({
      language: 'en-GB',
      region: 'GB',
      fanartKey: GOOD_FANART_KEY,
    })
    expect(page.getByText(maskedKey('e7d1'))).toBeTruthy()

    const removes = within(page.getByRole('region', { name: 'Metadata' })).getAllByRole('button', {
      name: 'Remove',
    })
    await user.click(removes.at(-1) as HTMLElement)
    await settle()
    shown()
    const dialog = page.getByRole('dialog')
    expect(within(dialog).getByText('highsea goes back to its own fanart.tv key.')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Remove key' }))
    await settle()
    expect(requested('DELETE', '/api/v1/settings/metadata/fanart')).toHaveLength(1)
    expect(requested('DELETE', '/api/v1/settings/metadata')).toHaveLength(0)
    expect(page.getByText('highsea’s key')).toBeTruthy()
  })

  test('admins see the settings but can’t change them', async () => {
    role = 'admin'
    const { page } = await open(<General />)
    expect(page.getByText(/Only the owner can change/)).toBeTruthy()
    expect(page.queryByRole('button', { name: 'Replace' })).toBeNull()
  })
})

describe('Settings › Media management › root folders', () => {
  test('each folder with its space, device and movies; one in use can’t be removed', async () => {
    state.folders.push(folder('rf2', '/mnt/old', null, 0))
    const { page } = await open(<MediaManagement />)
    const list = page.getByRole('list', { name: 'Movies folders' })
    expect(within(list).getByText('1.0 TB free of 2.0 TB · 3 movies')).toBeTruthy()
    expect(within(list).getByText('Can’t be read now')).toBeTruthy()
    const inUse = page.getByRole('button', { name: 'Remove /data/media/movies' })
    expect(inUse.hasAttribute('disabled')).toBe(true)
    expect(page.getByText(/3 movies are filed under it/)).toBeTruthy()
  })

  test('a folder says how many of the scan’s new folders wait for a match (4.1a’s review)', async () => {
    state.folders.push(folder('rf2', '/data/media/more', 2e12, 4, 2))
    const { page } = await open(<MediaManagement />)
    const list = page.getByRole('list', { name: 'Movies folders' })
    expect(
      within(list).getByText(
        '1.0 TB free of 2.0 TB · 4 movies · 2 folders need a match in Library import',
      ),
    ).toBeTruthy()
    // none waiting says nothing
    expect(within(list).getByText('1.0 TB free of 2.0 TB · 3 movies')).toBeTruthy()
  })

  test('each folder opens Library import for what’s already in it (6b)', async () => {
    const { page } = await open(<MediaManagement />)
    const link = page.getByRole('link', {
      name: 'Import what’s already in /data/media/movies',
    }) as HTMLAnchorElement
    expect(link.textContent).toBe('Import what’s already here')
    expect(link.getAttribute('href')).toBe(
      `/activity/import?mode=library&root=${encodeURIComponent('/data/media/movies')}`,
    )
  })

  test('Browse picks a folder on the server and fills the field (HT-91)', async () => {
    const { user, page } = await open(<MediaManagement />)
    const field = page.getByLabelText('Add a Shows folder') as HTMLInputElement
    // Shows' section is the second, so its Browse is the second
    await user.click(page.getAllByRole('button', { name: 'Browse' })[1] as HTMLElement)
    await settle()
    shown()
    const picker = page.getByRole('dialog', { name: 'Choose a shows folder' })
    // an empty field opens where browsing starts: the data folder
    expect(requested('GET', '/api/v1/fs/folders').at(-1)?.path).toBe('/api/v1/fs/folders')
    await user.click(within(picker).getByRole('button', { name: 'media' }))
    await settle()
    await user.click(within(picker).getByRole('button', { name: 'shows' }))
    await settle()
    expect(
      within(picker).getByText('No folders inside. Use this one, or go up a level.'),
    ).toBeTruthy()
    await user.click(within(picker).getByRole('button', { name: 'Use this folder' }))
    expect(field.value).toBe('/data/media/shows')
    // nothing's added until Add folder
    expect(requested('POST', '/api/v1/rootfolders')).toHaveLength(0)
  })

  test('adding checks the path; the server’s reasons read as plain sentences', async () => {
    const { user, page } = await open(<MediaManagement />)
    const field = page.getByLabelText('Add a Movies folder')
    // Movies' section comes first, so its Add folder is the first
    const add = () =>
      user.click(page.getAllByRole('button', { name: 'Add folder' })[0] as HTMLElement)
    await user.type(field, 'relative/path')
    await add()
    expect(page.getByText('Use the full path, starting with /.')).toBeTruthy()
    expect(requested('POST', '/api/v1/rootfolders')).toHaveLength(0)

    await user.clear(field)
    await user.type(field, '/nowhere')
    await add()
    await settle()
    expect(page.getByText('That folder doesn’t exist on the server.')).toBeTruthy()

    await user.clear(field)
    await user.type(field, '/data/media/movies/inner')
    await add()
    await settle()
    expect(page.getByText(/a root folder already, or inside or around one/)).toBeTruthy()

    await user.clear(field)
    await user.type(field, '/data/media/films')
    await add()
    await settle()
    expect(page.getByText('/data/media/films')).toBeTruthy()
    expect(requested('POST', '/api/v1/rootfolders').at(-1)?.body).toEqual({
      path: '/data/media/films',
      kind: 'movies',
      readOnly: false,
    })
  })

  test('one kind per section; music’s folders wait for its part, shows’ are read (Phase 5 B)', async () => {
    const { page } = await open(<MediaManagement />)
    for (const kind of ['Movies', 'Shows', 'Music'])
      expect(page.getByRole('heading', { name: kind })).toBeTruthy()
    expect(page.getByText('No Shows folders yet. Add the folder your shows live in.')).toBeTruthy()
    expect(page.getByText('No Music folders yet. Add the folder your music lives in.')).toBeTruthy()
    expect(page.queryByText(/reads them once it has shows/)).toBeNull()
    expect(page.getByPlaceholderText('/data/media/tv')).toBeTruthy()
    expect(page.getByPlaceholderText('/data/media/music')).toBeTruthy()
  })

  test('a library another app manages is added read-only, and can be switched (ADR 0063)', async () => {
    const { user, page } = await open(<MediaManagement />)
    const field = page.getByLabelText('Add a Movies folder')
    await user.type(field, '/volume1/data/media/locked')
    const add = page.getAllByRole('button', { name: 'Add folder' })[0] as HTMLElement
    await user.click(add)
    await settle()
    expect(page.getByText(/turn on Only read it/)).toBeTruthy()
    await user.click(page.getAllByRole('switch', { name: 'Only read it' })[0] as HTMLElement)
    await user.click(add)
    await settle()
    expect(requested('POST', '/api/v1/rootfolders').at(-1)?.body).toEqual({
      path: '/volume1/data/media/locked',
      kind: 'movies',
      readOnly: true,
    })
    const list = page.getByRole('list', { name: 'Movies folders' })
    expect(within(list).getByText('Only read')).toBeTruthy()
    const only = within(list).getAllByRole('switch', { name: 'Only read this folder' })
    expect(only.map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    await user.click(only[1] as HTMLElement)
    await settle()
    expect(requested('PATCH', '/api/v1/rootfolders/rf9').at(-1)?.body).toEqual({ readOnly: false })
  })

  test('Scan now looks through a folder again', async () => {
    const { user, page } = await open(<MediaManagement />)
    await user.click(page.getByRole('button', { name: 'Scan /data/media/movies now' }))
    await settle()
    expect(requested('POST', '/api/v1/rootfolders/rf1/scan')).toHaveLength(1)
  })

  test('removing an unused folder asks first', async () => {
    state.folders.push(folder('rf2', '/data/media/old', 2e12, 0))
    const { user, page } = await open(<MediaManagement />)
    await user.click(page.getByRole('button', { name: 'Remove /data/media/old' }))
    await settle()
    shown()
    // the library's native ConfirmDialog is read as `dialog` on the web (confirm-dialog.tsx)
    await user.click(
      within(page.getByRole('dialog')).getByRole('button', { name: 'Remove folder' }),
    )
    await settle()
    expect(requested('DELETE', '/api/v1/rootfolders/rf2')).toHaveLength(1)
    expect(page.queryByText('/data/media/old')).toBeNull()
  })
})

describe('Settings › Media management › naming and importing', () => {
  test('shows what Sintel would become, and saves the whole draft', async () => {
    const { user, page } = await open(<MediaManagement />)
    expect(page.getByText('Sintel (2010)')).toBeTruthy()
    expect(page.getByText('Sintel (2010) Bluray-1080p.mkv')).toBeTruthy()
    expect(page.queryByText(/arrive in a later checkpoint/)).toBeNull()
    // permissions and the bin's days wait for their switches (a native Input that's disabled is
    // read-only on the web, react-native-web's `editable={false}`)
    expect((page.getByLabelText('Folder permissions') as HTMLInputElement).readOnly).toBe(true)
    expect((page.getByLabelText('Keep deleted files for') as HTMLInputElement).readOnly).toBe(true)
    expect(page.getByLabelText('Keep deleted files for').getAttribute('aria-disabled')).toBe('true')

    await user.click(page.getByRole('switch', { name: 'Write NFO files' }))
    await user.type(page.getByLabelText('Recycle bin'), '/data/.recycle')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(requested('PUT', '/api/v1/settings/mediaManagement')[0]?.body).toMatchObject({
      nfo: true,
      recycleBin: '/data/.recycle',
      recycleBinDays: 7,
    })
    expect(page.queryByRole('region', { name: 'Unsaved changes' })).toBeNull()
  })

  test('a format the server refuses shows its sentence under the field', async () => {
    const { user, page } = await open(<MediaManagement />)
    const file = page.getByLabelText('File')
    await user.clear(file)
    await user.type(file, '{{Nonsense}')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(page.getAllByText('highsea doesn’t know the token {Nonsense}.').length).toBeGreaterThan(
      0,
    )
  })

  test('folder permissions are checked before saving', async () => {
    const { user, page } = await open(<MediaManagement />)
    await user.click(page.getByRole('switch', { name: 'Set folder permissions' }))
    const chmod = page.getByLabelText('Folder permissions')
    await user.clear(chmod)
    await user.type(chmod, '789')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(page.getByText('Use three digits from 0 to 7, like 755.')).toBeTruthy()
    expect(requested('PUT', '/api/v1/settings/mediaManagement')).toHaveLength(0)
  })
})

describe('Settings › Media management › episode naming (shows, drafted)', () => {
  test('a server without shows draws none of it, and doesn’t ask', async () => {
    const { page } = await open(<MediaManagement />)
    expect(page.queryByText('Episode naming')).toBeNull()
    expect(requested('GET', '/api/v1/settings/episodeNaming')).toHaveLength(0)
  })

  test('with shows, a format without the episode is refused; then both are saved', async () => {
    state.sources = ['system', 'movies', 'shows']
    const { user, page } = await open(<MediaManagement />)
    expect(page.getByText('Episode naming')).toBeTruthy()
    const episode = page.getByLabelText('Episode')
    await user.clear(episode)
    await user.type(episode, '{{Series Title} {{Episode Title}')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(
      page.getByText('The format needs {episode:00}, so episodes can be told apart.'),
    ).toBeTruthy()
    expect(requested('PUT', '/api/v1/settings/episodeNaming')).toHaveLength(0)

    await user.clear(episode)
    await user.type(episode, '{{Series Title} S{{season:00}E{{episode:00}')
    await user.click(page.getByRole('button', { name: 'Save' }))
    await settle()
    expect(requested('PUT', '/api/v1/settings/episodeNaming')[0]?.body).toMatchObject({
      standardFormat: '{Series Title} S{season:00}E{episode:00}',
    })
  })
})

describe('Settings › Profiles and formats, Quality sizes', () => {
  test('profiles list their allowed qualities with the cutoff; Edit opens the editor', async () => {
    const { page } = await open(<Profiles />)
    const profile = page.getByText('HD 1080p').closest('li') as HTMLElement
    expect(within(profile).queryByText('Remux-1080p')).toBeNull()
    expect(within(profile).getByText('Bluray-1080p, the cutoff')).toBeTruthy()
    expect(
      within(profile).getByText(/Upgrades until Bluray-1080p · 1 custom format score/),
    ).toBeTruthy()
    expect(within(profile).getByRole('link', { name: 'Edit HD 1080p' }).getAttribute('href')).toBe(
      '/settings/profiles/qp-hd',
    )
    expect(page.getByRole('link', { name: 'New profile' }).getAttribute('href')).toBe(
      '/settings/profiles/new',
    )
    const formats = page.getByRole('table', { name: 'Custom formats' })
    expect(within(formats).getByRole('link', { name: 'x265' }).getAttribute('href')).toBe(
      '/settings/profiles/formats/cf-x265',
    )
    expect(within(formats).getByText('Preset')).toBeTruthy()
  })

  test('sizes read in MiB, with what a 2-hour film comes to; Edit sizes opens the editor', async () => {
    const { page } = await open(<QualitySizes />)
    expect(page.getByRole('link', { name: 'Edit sizes' }).getAttribute('href')).toBe(
      '/settings/quality/sizes',
    )
    const table = page.getByRole('table', { name: 'Sizes per minute of runtime' })
    expect(within(table).queryByRole('spinbutton')).toBeNull()
    expect(within(table).getByText('6.3 GB–50.3 GB')).toBeTruthy()
    expect(within(table).getByText('No limit')).toBeTruthy()
    expect(page.getByText(/MB here are MiB/)).toBeTruthy()
  })

  test('without shows, no profile says what uses it and the sizes have no switch', async () => {
    const profiles = await open(<Profiles />)
    expect(profiles.page.queryByText(/Used by|Not used yet/)).toBeNull()
    cleanup()
    await open(<QualitySizes />)
    expect(document.querySelector('[aria-label="Sizes for"]')).toBeNull()
    expect(requested('GET', '/api/v1/quality/profileUsage')).toHaveLength(0)
    expect(requested('GET', '/api/v1/settings/episodeSizes')).toHaveLength(0)
  })

  test('with shows, each profile says what uses it, and Shows switches to episodes’ sizes', async () => {
    state.sources = ['system', 'movies', 'shows']
    const profiles = await open(<Profiles />)
    const profile = profiles.page.getByText('HD 1080p').closest('li') as HTMLElement
    expect(within(profile).getByText('Used by 12 movies and 1 show')).toBeTruthy()
    cleanup()
    const { user, page } = await open(<QualitySizes />)
    await user.click(page.getByRole('radio', { name: 'Shows' }))
    await settle()
    const table = page.getByRole('table', { name: 'Sizes per minute of an episode' })
    expect(within(table).getByText('A 45-minute episode')).toBeTruthy()
    expect(within(table).getByText(/or more/)).toBeTruthy()
  })
})

describe('System › About', () => {
  test('the server, its version and TMDB’s logo and notice', async () => {
    const { page } = await open(<System />)
    const about = page.getByRole('region', { name: 'About' })
    expect(within(about).getByText('Harbor')).toBeTruthy()
    expect(within(about).getByText('0.4.0')).toBeTruthy()
    expect(within(about).getByText(TMDB_ATTRIBUTION.notice)).toBeTruthy()
    expect(within(about).getByRole('link', { name: 'TMDB' }).getAttribute('href')).toBe(
      TMDB_ATTRIBUTION.url,
    )
  })
})

describe('System › About › Indexer catalog', () => {
  test('the installed version, and Check now asks the catalog service', async () => {
    const { user, page } = await open(<System />)
    const about = page.getByRole('region', { name: 'About' })
    expect(within(about).getByText('2026.10.20')).toBeTruthy()
    await user.click(within(about).getByRole('button', { name: 'Check now' }))
    await settle()
    expect(requested('POST', '/api/v1/catalog/check')).toHaveLength(1)
    expect(within(about).getByText(/^Checked .* ago$/)).toBeTruthy()
  })
})

describe('Settings › General › Indexer catalog', () => {
  test('the channel and automatic updates save at once', async () => {
    const { user, page } = await open(<General />)
    const group = page.getByRole('region', { name: 'Indexer catalog' })
    await user.click(within(group).getByRole('switch', { name: /Install new versions/ }))
    await settle()
    expect(requested('PATCH', '/api/v1/catalog/settings')[0]?.body).toEqual({ autoUpdate: false })
    expect(state.catalog.autoUpdate).toBe(false)
    // one Save bar on the page, Metadata's, and it stays hidden
    expect(page.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  test('Pass browser checks: on by default, saved at once, with its limit said', async () => {
    const { user, page } = await open(<General />)
    const group = page.getByRole('region', { name: 'Indexer catalog' })
    const check = within(group).getByRole('switch', { name: /Pass browser checks/ })
    expect(check.getAttribute('aria-checked')).toBe('true')
    expect(within(group).getByText(/runs without Chromium’s sandbox/)).toBeTruthy()
    await user.click(check)
    await settle()
    expect(requested('PATCH', '/api/v1/catalog/settings')[0]?.body).toEqual({
      browserChecks: false,
    })
    expect(state.catalog.browserChecks).toBe(false)
  })

  test('an extra catalog is added with its key, refused in place, and removed after asking', async () => {
    const { user, page } = await open(<General />)
    const group = page.getByRole('region', { name: 'Indexer catalog' })
    await user.click(within(group).getByRole('button', { name: 'Add catalog' }))
    expect(
      within(group).getByText(/Fill in the address, the key ID and the public key/),
    ).toBeTruthy()
    expect(requested('PATCH', '/api/v1/catalog/settings')).toHaveLength(0)

    await user.type(within(group).getByLabelText('Manifest address'), 'http://plain.example')
    await user.type(within(group).getByLabelText('Key ID'), 'friend')
    await user.type(within(group).getByLabelText('Public key'), 'AAAA')
    await user.click(within(group).getByRole('button', { name: 'Add catalog' }))
    await settle()
    expect(within(group).getByText('Use an https address for an extra catalog.')).toBeTruthy()

    await user.clear(within(group).getByLabelText('Manifest address'))
    await user.type(
      within(group).getByLabelText('Manifest address'),
      'https://friend.example/manifest.json',
    )
    await user.click(within(group).getByRole('button', { name: 'Add catalog' }))
    await settle()
    expect(state.catalog.extras).toEqual([
      { url: 'https://friend.example/manifest.json', keyId: 'friend', publicKey: 'AAAA' },
    ])
    expect(within(group).getByText('Key friend')).toBeTruthy()

    await user.click(
      within(group).getByRole('button', { name: 'Remove https://friend.example/manifest.json' }),
    )
    await settle()
    shown()
    const dialog = page.getByRole('dialog')
    expect(within(dialog).getByText(/Its definitions go with it/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Remove catalog' }))
    await settle()
    expect(state.catalog.extras).toEqual([])
  })

  test('an admin gets a line saying it’s the owner’s, and nothing is read', async () => {
    role = 'admin'
    const { page } = await open(<General />)
    expect(page.getByText(/Only the owner can see and change the catalog/)).toBeTruthy()
    expect(requested('GET', '/api/v1/catalog/settings')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- widgets

const W = {
  upcoming: widgetRenderers.upcoming,
  calendar: widgetRenderers.calendar,
  recent: widgetRenderers['recently-added'],
  storage: widgetRenderers.storage,
}

const frame = (id: string, span = 2, rows = 3) => ({ span, rows, 'data-widget-id': id }) as never

describe('the Indexers widget', () => {
  const Indexers = widgetRenderers.indexers
  const ix = (id: string, name: string, health: string, ms: number | null) => ({
    id,
    name,
    enabled: health !== 'disabled',
    health,
    backoffUntil: null,
    stats: { grabs24h: 3, avgResponseMs: ms },
  })

  test('lists each indexer with its health and response time', async () => {
    state.sources = ['system', 'movies', 'indexers']
    state.indexers = [
      ix('ix1', 'Internet Archive', 'healthy', 412),
      ix('ix2', 'Torznab', 'failing', null),
    ]
    const { page } = await open(<Indexers frame={frame('i', 2)} settings={{}} />)
    expect(page.getByText('1 of 2 healthy')).toBeTruthy()
    expect(page.getByText(': Failing')).toBeTruthy()
    expect(page.getByText('412 ms')).toBeTruthy()
    expect(page.getByText('no queries yet')).toBeTruthy()
    expect(page.getAllByText('3 grabs')).toHaveLength(2)
  })

  test('with none installed it offers the catalog; without the source it calls nothing', async () => {
    state.sources = ['system', 'movies', 'indexers']
    const { page } = await open(<Indexers frame={frame('i', 1)} settings={{}} />)
    expect(page.getByText('No indexers yet')).toBeTruthy()
    cleanup()
    state.sources = ['system', 'movies']
    state.requests = []
    const again = await open(<Indexers frame={frame('i', 1)} settings={{}} />)
    expect(again.page.getByText('No indexers yet')).toBeTruthy()
    expect(requested('GET', '/api/v1/indexers')).toHaveLength(0)
  })
})

describe('the widgets the library switches on', () => {
  test('Upcoming lists monitored releases with their versions, linked by TMDB id', async () => {
    const { page } = await open(<W.upcoming frame={frame('u')} settings={{ days: 14 }} />)
    const link = page.getByRole('link', { name: 'Dune: Part Three' })
    expect(link.getAttribute('href')).toBe('/movies/1')
    expect(page.getByText('HD 1080p + 4K HDR')).toBeTruthy()
    expect(requested('GET', '/api/v1/movies/upcoming')[0]?.path).toBe(
      '/api/v1/movies/upcoming?days=14',
    )
  })

  test('Calendar marks today’s release; Recently added shows posters', async () => {
    const { page } = await open(
      <>
        <W.calendar frame={frame('c')} settings={{}} />
        <W.recent frame={frame('r')} settings={{}} />
      </>,
    )
    expect(page.getByText(': Dune: Part Three')).toBeTruthy()
    expect(page.queryByText('No releases this month.')).toBeNull()
    expect(page.getByRole('link', { name: /Sintel/ }).getAttribute('href')).toBe('/movies/2')
  })

  // HT-173: Storage is HT-165's redraw, the space by kind and a forecast, in place of the root
  // folders it listed (the owner's answer of 2026-12-02)
  test('Storage says what uses the disk, and waits for a week of samples before a forecast', async () => {
    const { page } = await open(<W.storage frame={frame('s', 2, 3)} settings={{}} />)
    expect(page.getByText('The forecast starts after a week of daily samples')).toBeTruthy()
    expect(requested('GET', '/api/v1/widgets/storage')).toHaveLength(1)
    expect(requested('GET', '/api/v1/rootfolders')).toHaveLength(0)
  })

  test('without the movies source they keep their empty states and call nothing', async () => {
    state.sources = ['system']
    const { page } = await open(
      <>
        <W.upcoming frame={frame('u')} settings={{ days: 14 }} />
        <W.calendar frame={frame('c')} settings={{}} />
        <W.recent frame={frame('r')} settings={{}} />
        <W.storage frame={frame('s')} settings={{}} />
      </>,
    )
    expect(page.getByText('Nothing due in the next 14 days')).toBeTruthy()
    expect(page.getByText('Nothing added yet')).toBeTruthy()
    expect(page.getByText('No releases this month.')).toBeTruthy()
    expect(requested('GET', '/api/v1/movies/upcoming')).toHaveLength(0)
    expect(requested('GET', '/api/v1/movies/recent')).toHaveLength(0)
    expect(requested('GET', '/api/v1/rootfolders')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- the figures

describe('figures', () => {
  test('a release day is the local calendar day, not UTC’s', () => {
    const d = localDay('2026-10-24')
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 9, 24])
    const byDay = releasesByDay(
      [
        { title: 'A', releaseDate: '2026-10-24' },
        { title: 'B', releaseDate: '2026-10-24' },
        { title: 'C', releaseDate: '2026-11-01' },
        { title: 'D', releaseDate: null },
      ],
      2026,
      9,
    )
    expect([...byDay]).toEqual([[24, ['A', 'B']]])
  })

  test('quality sizes are MiB a minute', () => {
    expect(filmBytes(1)).toBe(120 * MIB)
    expect(filmBytes(10, 110)).toBe(1100 * 1024 * 1024)
  })

  test('a folder is on a disk by its filesystem’s size, or by path when it can’t be read', () => {
    const disk = {
      path: '/data',
      label: 'Media',
      free: 1,
      total: 2e12,
      usedBy: { movies: 0, downloads: 0, other: 0 },
    }
    const folders = [
      folder('a', '/data/media/movies', 2e12, 0),
      folder('b', '/data/other-mount', 5e12, 0),
      folder('c', '/data/unplugged', null, 0),
      folder('d', '/mnt/same-size', 2e12, 0),
      folder('e', '/database', null, 0),
    ]
    expect(foldersOnDisk(folders, disk).map((f) => f.id)).toEqual(['a', 'c', 'd'])
  })

  test('the owner’s locale becomes the metadata language and region', () => {
    expect(metadataLocale('en-GB')).toEqual({ language: 'en-GB', region: 'GB' })
    expect(metadataLocale('fr')).toEqual({ language: 'fr-FR', region: 'FR' })
    expect(metadataLocale('zh-Hant-TW')).toEqual({ language: 'zh-TW', region: 'TW' })
    expect(metadataLocale('not a locale')).toEqual({})
    expect(metadataLocale(undefined)).toEqual({})
  })

  test('options are named in the admin’s locale and keep a saved value that isn’t listed', () => {
    const regions = metadataOptions('region', 'IS', 'en')
    expect(regions.find((o) => o.value === 'IS')?.label).toBe('Iceland')
    expect(metadataOptions('language', 'pt-BR', 'en').find((o) => o.value === 'pt-BR')?.label).toBe(
      'Brazilian Portuguese',
    )
    expect(errorReason({ details: { reason: 'tmdb-key-rejected' } })).toBe('tmdb-key-rejected')
    expect(errorReason(new Error('x'))).toBeUndefined()
  })
})
