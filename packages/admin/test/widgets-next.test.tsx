// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard's HT-173 widgets against a fake of the API that answers their routes with the
// mock's figures (packages/mock's dashboard-drafts.ts): each draws at every size it allows with its
// charts named for assistive technology and axe finding nothing (WCAG 2.2 AA, contrast left to the
// token tests); each shows the server's real loading, failure and empty answers; Watched lately
// names no one when the server, asked by an admin who isn't the owner, sends no names; and the
// prototype's review page draws them.
import './dom.ts'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'
import * as figures from '../../mock/src/dashboard-drafts.ts'

mock.module('../src/navigation.tsx', () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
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
const { NEW_WIDGETS, VARIANT_WIDGETS, WidgetsNext } = await import('../src/widgets-next.tsx')
const { widgetRenderers } = await import('../src/widgets.tsx')
const { widgetDefinition } = await import('@highsea-tv/personalization/widgets')
// axe reads `window` as it loads: imported once happy-dom has one (ui's parts.test.tsx)
const { default: axe } = await import('axe-core')

// ---------------------------------------------------------------- the fake API

const GB = 1_000_000_000
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const ix = (id: string, name: string, health: string, ms: number | null) => ({
  id,
  name,
  enabled: health !== 'disabled',
  health,
  backoffUntil: health === 'backoff' ? new Date(Date.now() + 240_000).toISOString() : null,
  stats: { grabs24h: 3, avgResponseMs: ms },
})
const film = {
  id: 603,
  type: 'movie',
  title: 'Safety Last!',
  year: 1923,
  runtimeMinutes: 70,
  genres: ['Comedy'],
  synopsis: 'A store clerk climbs the outside of a twelve-storey building.',
  rating: 4,
  addedAt: '2026-05-01T12:00:00.000Z',
  art: { poster: null, backdrop: null, still: null },
  versions: [{ id: 'v1', label: '1080p' }],
}

/** How the fake server answers the widgets' own routes: as it is, never, failing or empty. */
type Mode = 'live' | 'loading' | 'error' | 'empty'
let mode: Mode = 'live'
/** Whether the asker is the owner: an admin is told no one's name, as the server does. */
let owner = true
const DISK = { path: '/data', total: 16_000 * GB, free: 6_200 * GB }

const EMPTY: Record<string, unknown> = {
  '/api/v1/widgets/attention': { items: [] },
  '/api/v1/widgets/downloads': { days: [], largest: null, queued: 0 },
  '/api/v1/widgets/watching': {
    days: [],
    viewers: 0,
    people: [],
    methods: { direct: 0, stream: 0, transcode: 0 },
  },
  '/api/v1/widgets/library': { kinds: [], quality: [], decades: [], genres: [], months: [] },
  '/api/v1/widgets/storage': { disks: [] },
  '/api/v1/widgets/health': { checks: [] },
  '/api/v1/widgets/indexers': { indexers: [] },
  '/api/v1/widgets/subtitles': { days: [], coverage: [] },
  '/api/v1/system/status': { disks: [] },
  '/api/v1/system/health': [],
  '/api/v1/indexers': [],
  '/api/v1/subtitles/stats': { syncedToday: 0, waiting: 0, avgOffsetMs: 0, avgConfidence: 0 },
  '/api/v1/widgets/pick': { film: null },
}

/** What Pick for tonight's second film waits for. */
let held: Promise<void> = Promise.resolve()

async function api(url: string): Promise<Response> {
  const path = new URL(url, 'http://localhost').pathname
  const now = Date.now()
  if (path in EMPTY && mode !== 'live') {
    if (mode === 'loading') return new Promise(() => {})
    if (mode === 'error')
      return new Response(
        JSON.stringify({ error: { code: 'unavailable', message: 'The server is restarting.' } }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      )
    return json(EMPTY[path])
  }
  switch (path) {
    case '/api/v1/widgets/attention':
      return json(figures.attention(now))
    case '/api/v1/widgets/downloads':
      return json(figures.downloadsWeek(now))
    case '/api/v1/widgets/watching':
      return json(figures.watching(now, owner))
    case '/api/v1/widgets/library':
      return json(figures.library(now))
    case '/api/v1/widgets/storage':
      return json(figures.storageTrend(now, [DISK]))
    case '/api/v1/widgets/health':
      return json(figures.healthChecked())
    case '/api/v1/widgets/indexers':
      return json(
        figures.indexerTrend(now, [
          { id: 'lighthouse', avgResponseMs: 212, health: 'healthy' },
          { id: 'keel', avgResponseMs: 900, health: 'backoff' },
          { id: 'old', avgResponseMs: null, health: 'disabled' },
        ]),
      )
    case '/api/v1/widgets/subtitles':
      return json(figures.subtitleWeek(now))
    case '/api/v1/system/info/public':
      return json({
        sources: ['system', 'movies', 'indexers', 'subtitles', 'downloads', 'playback'],
        attributions: [],
      })
    case '/api/v1/system/status':
      return json({
        disks: [
          {
            path: '/data',
            label: 'data',
            total: 16_000 * GB,
            free: 6_200 * GB,
            usedBy: {
              movies: 6_100 * GB,
              downloads: 1_800 * GB,
              other: 1_300 * GB,
              shows: 600 * GB,
            },
          },
        ],
      })
    case '/api/v1/system/health':
      return json([
        {
          id: 'h1',
          source: 'Indexers',
          level: 'warning',
          message: 'Keel is backing off.',
          since: new Date(Date.now() - 600_000).toISOString(),
        },
        {
          id: 'h2',
          source: 'Downloads',
          level: 'notice',
          message: '1 download was blocked because it contained an executable file.',
          since: new Date(Date.now() - 7_200_000).toISOString(),
        },
      ])
    case '/api/v1/indexers':
      return json([
        ix('lighthouse', 'Lighthouse', 'healthy', 212),
        ix('keel', 'Keel', 'backoff', 900),
        ix('old', 'Old', 'disabled', null),
      ])
    case '/api/v1/subtitles/stats':
      return json({ syncedToday: 12, waiting: 30, avgOffsetMs: 770, avgConfidence: 0.92 })
    case '/api/v1/widgets/pick': {
      const turn = Number(new URL(url, 'http://localhost').searchParams.get('turn'))
      // the second pick takes until the test lets it go
      if (turn > 0) await held
      return json({ film: turn > 0 ? { ...film, id: 604, title: 'The General' } : film })
    }
    default:
      return json([])
  }
}

afterEach(() => {
  cleanup()
  mode = 'live'
  owner = true
})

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

type Range = { width: [number, number]; height: [number, number] }
const sizes = ({ width, height }: Range) => {
  const all: { span: number; rows: number }[] = []
  for (let span = width[0]; span <= width[1]; span++)
    for (let rows = height[0]; rows <= height[1]; rows++) all.push({ span, rows })
  return all
}
const frame = (span: number, rows: number) => ({ span, rows, editing: false }) as never

/** What axe finds, by WCAG 2.2 AA's rules, contrast aside. */
async function violations(): Promise<string[]> {
  const result = await axe.run(
    { include: [document.body] },
    {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      rules: { 'color-contrast': { enabled: false } },
    },
  )
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))
}

const regions = () => document.querySelectorAll('[role="region"]')
const charts = () =>
  [...document.querySelectorAll('[role="img"]')].map((x) => x.getAttribute('aria-label') ?? '')

// ---------------------------------------------------------------- the widgets

type Kind = Parameters<typeof widgetDefinition>[0]
/** The five new widgets, Storage and System health as redrawn, and the two charts' looks. */
const all: { name: string; kind: Kind; variant?: string }[] = [
  ...NEW_WIDGETS.map((kind) => ({ name: kind, kind })),
  { name: 'storage', kind: 'storage' },
  { name: 'system-health', kind: 'system-health' },
  ...VARIANT_WIDGETS.map((x) => ({ name: `${x.kind}, chart`, kind: x.kind, variant: 'chart' })),
]
const draw = (w: (typeof all)[number], span: number, rows: number) => {
  const Render = widgetRenderers[w.kind]
  const settings = widgetDefinition(w.kind).settings.parse(w.variant ? { variant: w.variant } : {})
  return <Render key={`${span}x${rows}`} settings={settings} frame={frame(span, rows)} />
}
const sizeOf = (kind: Kind): Range => {
  const d = widgetDefinition(kind)
  return { width: [d.width[0], d.width[1]], height: [d.height[0], d.height[1]] }
}

describe('each widget', () => {
  for (const w of all)
    test(`${w.name}: draws at every size, its charts with a text equivalent, and axe finds nothing`, async () => {
      const every = sizes(sizeOf(w.kind))
      await open(<>{every.map(({ span, rows }) => draw(w, span, rows))}</>)
      expect(regions()).toHaveLength(every.length)
      // nothing still loading, and none failed
      expect(document.querySelector('[aria-busy="true"]')).toBeNull()
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0)
      // every chart is one image with words for what it shows
      for (const label of charts()) expect(label.length).toBeGreaterThan(5)
      expect(await violations()).toEqual([])
    })

  for (const w of all)
    test(`${w.name}: loading, failed with Try again, and empty, from the server`, async () => {
      const d = widgetDefinition(w.kind)
      const [span, rows] = [d.width[0], d.height[0] + 1]
      mode = 'loading'
      await open(draw(w, span, rows))
      expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
      cleanup()
      mode = 'error'
      const { page } = await open(draw(w, span, rows))
      expect(page.getByText('The server is restarting.')).toBeTruthy()
      expect(page.getByRole('button', { name: 'Try again' })).toBeTruthy()
      cleanup()
      mode = 'empty'
      await open(draw(w, span, rows))
      // an empty widget says so in a heading, with no chart; health with nothing raised says all pass
      if (w.kind === 'system-health') expect(document.body.textContent).toContain('pass')
      else expect(document.querySelector('[role="heading"][aria-level="4"]')).not.toBeNull()
      expect(charts()).toEqual([])
      expect(await violations()).toEqual([])
    })
})

describe('what they say', () => {
  test('Needs you leads with the count and the worst of it at its smallest', async () => {
    const { page } = await open(draw({ name: 'attention', kind: 'attention' }, 1, 2))
    expect(page.getByText('5')).toBeTruthy()
    expect(page.getByText('2 broken · 3 to look at')).toBeTruthy()
    expect(page.getByText('2 downloads need importing by hand')).toBeTruthy()
    expect(page.queryByText('12 files are missing subtitles')).toBeNull()
  })

  test('Needs you names a missing language, not its code', async () => {
    const { page } = await open(draw({ name: 'attention', kind: 'attention' }, 2, 4))
    expect(page.getByText('Portuguese: None of the providers had them.')).toBeTruthy()
  })

  test('Pick for tonight keeps its film until another comes', async () => {
    let send = () => {}
    held = new Promise((r) => {
      send = r
    })
    const { page, user } = await open(draw({ name: 'pick', kind: 'pick' }, 2, 3))
    expect(page.getAllByText('Safety Last!').length).toBeGreaterThan(0)
    await user.click(page.getByRole('button', { name: /another/i }))
    expect(page.getAllByText('Safety Last!').length).toBeGreaterThan(0)
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
    send()
    await settle()
    expect(page.getAllByText('The General').length).toBeGreaterThan(0)
    expect(page.queryByText('Safety Last!')).toBeNull()
  })

  test('Storage says when the disk fills at the server’s pace', async () => {
    const { page } = await open(draw({ name: 'storage', kind: 'storage' }, 2, 3))
    expect(page.getByText(/^Full in about \d+ months?, around/)).toBeTruthy()
    expect(charts().some((l) => l.startsWith('Used over the last 90 days'))).toBe(true)
  })

  test('System health counts every check it lists, a notice included', async () => {
    const { page } = await open(draw({ name: 'system-health', kind: 'system-health' }, 2, 3))
    // a warning and a notice listed, of the 14 checks the server runs
    expect(page.getByText('2 of 14 checks need a look')).toBeTruthy()
    expect(page.getByText('Warning')).toBeTruthy()
    expect(page.getByText('Notice')).toBeTruthy()
  })

  test('Watched lately names people to the owner, and no one to an admin', async () => {
    const { page } = await open(draw({ name: 'watching', kind: 'watching' }, 2, 4))
    expect(page.getByText('Who watched')).toBeTruthy()
    expect(page.getByText('Ines')).toBeTruthy()
    cleanup()
    owner = false
    const admin = await open(draw({ name: 'watching', kind: 'watching' }, 2, 4))
    expect(admin.page.queryByText('Who watched')).toBeNull()
    expect(admin.page.queryByText('Ines')).toBeNull()
    expect(admin.page.getByText('Who watched what is for the owner.')).toBeTruthy()
    // the totals stay: the hours and how many people
    expect(admin.page.getByText(/5 people/)).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  test('Library switches its make-up between quality, decade and genre where it’s wide', async () => {
    const { user, page } = await open(draw({ name: 'library', kind: 'library' }, 4, 4))
    // the tiers count films and episodes, under a headline that counts titles: it says which
    expect(page.getByText('2,246')).toBeTruthy()
    expect(page.getByText('72% of films and episodes in 1080p')).toBeTruthy()
    await user.click(page.getByRole('radio', { name: 'Decade' }))
    expect(page.getByText('Mostly from the 2010s')).toBeTruthy()
    await user.click(page.getByRole('radio', { name: 'Genre' }))
    expect(page.getByText('Drama leads, with 612')).toBeTruthy()
  })

  test('Indexers as a chart says when every indexer is off', async () => {
    const { page } = await open(
      draw({ name: 'indexers', kind: 'indexers', variant: 'chart' }, 2, 3),
    )
    expect(page.getByText('1 of 2 answering')).toBeTruthy()
  })
})

describe('the review page', () => {
  test('shows the new widgets, the two looks side by side, and one at every size', async () => {
    const { user, page } = await open(<WidgetsNext />)
    expect(page.getByRole('heading', { name: 'Needs you', level: 3 })).toBeTruthy()
    expect(regions()).toHaveLength(NEW_WIDGETS.length)
    await user.click(page.getByRole('radio', { name: 'Two looks' }))
    await settle()
    expect(page.getAllByText('Chart')).toHaveLength(VARIANT_WIDGETS.length)
    expect(regions()).toHaveLength(VARIANT_WIDGETS.length * 2)
    await user.click(page.getByRole('radio', { name: 'Error' }))
    await settle()
    // the Data control fails the charts; the lists are the widgets as they were, unreviewed
    expect(page.getAllByText('The server didn’t answer in time.')).toHaveLength(
      VARIANT_WIDGETS.length,
    )
    await user.click(page.getByRole('radio', { name: 'One at every size' }))
    await user.click(page.getByRole('radio', { name: 'Mock' }))
    await settle()
    // Needs you: 4 columns by 4 heights
    expect(regions()).toHaveLength(16)
    expect(page.getByText('1 × 2')).toBeTruthy()
    expect(page.getByText('4 × 5')).toBeTruthy()
    expect(await violations()).toEqual([])
  })
})
