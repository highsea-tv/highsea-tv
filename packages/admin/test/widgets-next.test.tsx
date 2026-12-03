// SPDX-License-Identifier: AGPL-3.0-only
// HT-165's review page (#/admin/widgets-next) against a fake of the API, with the mock's draft data:
// each new widget and each redraw draws at every size it allows, loading, empty and failed as the
// Data control sets them, with its charts named for assistive technology; the page's views; and
// axe finds nothing in them (WCAG 2.2 AA, contrast left to the token tests).
import './dom.ts'
import { afterEach, describe, expect, mock, test } from 'bun:test'
import type { ReactNode } from 'react'
import * as drafts from '../../mock/src/dashboard-drafts.ts'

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
const review = await import('../src/widget-review.tsx')
const { NEW_WIDGETS, REDRAWN_WIDGETS, WidgetsNext } = await import('../src/widgets-next.tsx')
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

async function api(url: string): Promise<Response> {
  const path = new URL(url, 'http://localhost').pathname
  switch (path) {
    case '/api/v1/system/info/public':
      return json({ sources: ['system', 'movies', 'indexers', 'subtitles'], attributions: [] })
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
    case '/api/v1/movies':
      return json({ items: [film], next: null, total: 1 })
    default:
      return json([])
  }
}

afterEach(() => cleanup())

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
  })

async function open(ui: ReactNode, data: (typeof review.DATA_STATES)[number] = 'live') {
  const client = createClient({ fetch: api as never })
  await act(async () => {
    render(
      <ClientProvider client={client}>
        <ThemeProvider>
          <review.DraftDataContext.Provider value={drafts}>
            <review.DataStateContext.Provider value={data}>{ui}</review.DataStateContext.Provider>
          </review.DraftDataContext.Provider>
        </ThemeProvider>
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

const all = [
  ...NEW_WIDGETS.map((x) => ({ name: x.id, size: x.size as Range, Render: x.Render })),
  ...REDRAWN_WIDGETS.map((x) => {
    const d = widgetDefinition(x.kind)
    return {
      name: `${x.kind}, redrawn`,
      size: { width: [...d.width], height: [...d.height] } as Range,
      Render: x.Render,
    }
  }),
]

describe('each draft and redraw', () => {
  for (const w of all)
    test(`${w.name}: draws at every size, its charts with a text equivalent, and axe finds nothing`, async () => {
      const every = sizes(w.size)
      await open(
        <>
          {every.map(({ span, rows }) => (
            <w.Render key={`${span}x${rows}`} frame={frame(span, rows)} />
          ))}
        </>,
      )
      expect(regions()).toHaveLength(every.length)
      // nothing still loading, and no draft failed
      expect(document.querySelector('[aria-busy="true"]')).toBeNull()
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0)
      // every chart is one image with words for what it shows
      for (const label of charts()) expect(label.length).toBeGreaterThan(5)
      expect(await violations()).toEqual([])
    })

  for (const w of all)
    test(`${w.name}: loading, empty and failed`, async () => {
      const { span, rows } = { span: w.size.width[0], rows: w.size.height[0] + 1 }
      await open(<w.Render frame={frame(span, rows)} />, 'loading')
      expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
      cleanup()
      const { page } = await open(<w.Render frame={frame(span, rows)} />, 'error')
      expect(page.getByText(review.REVIEW_ERROR)).toBeTruthy()
      expect(page.getByRole('button', { name: 'Try again' })).toBeTruthy()
      cleanup()
      await open(<w.Render frame={frame(span, rows)} />, 'empty')
      // an empty widget says so in a heading, with no chart; health with nothing raised says all pass
      if (w.name.startsWith('system-health'))
        expect(document.body.textContent).toContain('checks pass')
      else expect(document.querySelector('[role="heading"][aria-level="4"]')).not.toBeNull()
      expect(charts()).toEqual([])
      expect(await violations()).toEqual([])
    })
})

describe('what the drafts say', () => {
  test('Needs you leads with the count and the worst of it at its smallest', async () => {
    const NeedsYou = NEW_WIDGETS[0]?.Render
    if (!NeedsYou) throw new Error('no Needs you draft')
    const { page } = await open(<NeedsYou frame={frame(1, 2)} />)
    expect(page.getByText('5')).toBeTruthy()
    expect(page.getByText('2 broken · 3 to look at')).toBeTruthy()
    expect(page.getByText('2 imports failed')).toBeTruthy()
    expect(page.queryByText('12 films are missing subtitles')).toBeNull()
  })

  test('Storage, redrawn, says when the disk fills at this pace', async () => {
    const storage = REDRAWN_WIDGETS.find((x) => x.kind === 'storage')
    if (!storage) throw new Error('no storage redraw')
    const { page } = await open(<storage.Render frame={frame(2, 3)} />)
    expect(page.getByText(/^Full in about \d+ months?, around/)).toBeTruthy()
    expect(charts().some((l) => l.startsWith('Used over the last 90 days'))).toBe(true)
  })

  test('System health, redrawn, counts every check it lists, a notice included', async () => {
    const health = REDRAWN_WIDGETS.find((x) => x.kind === 'system-health')
    if (!health) throw new Error('no health redraw')
    const { page } = await open(<health.Render frame={frame(2, 3)} />)
    // a warning and a notice listed: the verdict counts both, as the current widget's "2 to check"
    expect(page.getByText('2 of 12 checks need a look')).toBeTruthy()
    expect(page.getByText('Warning')).toBeTruthy()
    expect(page.getByText('Notice')).toBeTruthy()
  })

  test('Library switches its make-up between quality, decade and genre where it’s wide', async () => {
    const library = NEW_WIDGETS.find((x) => x.id === 'library')
    if (!library) throw new Error('no library draft')
    const { user, page } = await open(<library.Render frame={frame(4, 4)} />)
    // the tiers count films and episodes, under a headline that counts titles: it says which
    expect(page.getByText('2,246')).toBeTruthy()
    expect(page.getByText('72% of films and episodes in 1080p')).toBeTruthy()
    await user.click(page.getByRole('radio', { name: 'Decade' }))
    expect(page.getByText('Mostly from the 2010s')).toBeTruthy()
    await user.click(page.getByRole('radio', { name: 'Genre' }))
    expect(page.getByText('Drama leads, with 612')).toBeTruthy()
  })
})

describe('the review page', () => {
  test('shows the new widgets, the redraws beside the current, and one at every size', async () => {
    const { user, page } = await open(<WidgetsNext data={drafts} />)
    expect(page.getByRole('heading', { name: 'Needs you', level: 3 })).toBeTruthy()
    expect(regions()).toHaveLength(NEW_WIDGETS.length)
    await user.click(page.getByRole('radio', { name: 'Redrawn' }))
    await settle()
    expect(page.getAllByText('Current')).toHaveLength(REDRAWN_WIDGETS.length)
    expect(regions()).toHaveLength(REDRAWN_WIDGETS.length * 2)
    await user.click(page.getByRole('radio', { name: 'Error' }))
    await settle()
    // the drafts fail; the current widgets, on the live API, don't
    expect(page.getAllByText(review.REVIEW_ERROR)).toHaveLength(REDRAWN_WIDGETS.length)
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
