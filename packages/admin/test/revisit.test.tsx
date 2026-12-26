// SPDX-License-Identifier: AGPL-3.0-only
// The admin on the shared cache (HT-119), against a fake of the API with an event stream to push
// on: a page seen before draws at once with no loading state and is asked again behind it; an event
// makes a hidden page's answer stale; a save marks what no page shows stale, and its event shows
// the change on the page at once; a live page (the queue) never shows an old answer as now. The
// shell is stood in for, except for its session read, which keeps the stream open as it does.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test'
import type { ReactNode } from 'react'
import { navigation } from './router.tsx'

mock.module('../src/navigation.tsx', () => navigation)
mock.module('../src/shell.tsx', () => ({
  useShell: () => ({ role: 'owner' }),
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

const { act, cleanup, render, waitFor, within } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { createClient } = await import('@highsea-tv/sdk')
const { cacheFor } = await import('../../sdk/src/cache.ts')
const { ClientProvider, useQuery } = await import('@highsea-tv/sdk/react')
const { ThemeProvider, Toaster } = await import('@highsea-tv/ui/native')
const { MoviesLibrary } = await import('../src/library.tsx')
const { Downloads } = await import('../src/downloads.tsx')
const { shown } = await import('./modal.ts')

import { blocklistPage, downloadRow, downloadsPage } from './downloads-page.ts'

// ---------------------------------------------------------------- the fake API

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const movie = (id: number, title: string, monitored = true) => ({
  id,
  type: 'movie',
  title,
  originalTitle: title,
  sortTitle: title.toLowerCase(),
  year: 2010,
  runtimeMinutes: 90,
  genres: [],
  synopsis: '',
  rating: 4,
  voteCount: 10,
  releaseDate: '2010-09-30',
  art: { poster: null, backdrop: null, logo: null },
  status: monitored ? 'available' : 'unmonitored',
  monitored,
  minimumAvailability: 'released',
  languageProfileId: 'lp-en',
  qualityProfileId: 'qp-hd',
  rootFolder: '/data/media/movies',
  path: `/data/media/movies/${title} (2010)`,
  addedAt: '2026-10-20T10:00:00.000Z',
  versions: [{ id: `v${id}`, label: '1080p', qualityProfileId: 'qp-hd', fileId: null }],
  gone: false,
})

const queued = (id: string, title: string) =>
  downloadRow({ id, title, name: `${title}.2010.1080p.BluRay.x264-GRP` })

let state: {
  titles: string[]
  monitored: boolean
  queue: ReturnType<typeof queued>[]
  /** GET paths, in order. */
  gets: string[]
  push: ((topic: string) => void) | null
  /** Holds every answer until released, as a slow connection does. */
  hold: Promise<void> | null
}
let eventId = 0

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, 'http://localhost')
  const method = init.method ?? 'GET'
  if (u.pathname === '/api/v1/events')
    return new Response(
      new ReadableStream({
        start(c) {
          state.push = (topic) =>
            c.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ id: ++eventId, topic, at: 0 })}\n\n`,
              ),
            )
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  if (method === 'GET') state.gets.push(u.pathname)
  if (state.hold) await state.hold
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  switch (`${method} ${u.pathname}`) {
    case 'GET /api/v1/auth/session':
      return json({ user: { id: 'u1', role: 'owner', displayName: 'Owner' } })
    case 'GET /api/v1/movies': {
      const items = state.titles.map((t, i) => movie(i + 1, t, state.monitored))
      return json({ items, next: null, total: items.length, counts: { all: items.length } })
    }
    case 'GET /api/v1/qualityprofiles':
      return json([{ id: 'qp-hd', name: 'HD 1080p' }])
    case 'GET /api/v1/languageprofiles':
      return json([{ id: 'lp-en', name: 'English', languages: [], cutoff: 'en', minScore: 80 }])
    case 'GET /api/v1/indexers':
    case 'GET /api/v1/import-lists':
    case 'GET /api/v1/tags':
    case 'GET /api/v1/system/work':
    case 'GET /api/v1/torrents/categories':
      return json([])
    case 'GET /api/v1/torrents/limits':
      return json({ downloadRate: 0, uploadRate: 0 })
    case 'GET /api/v1/blocklist/search':
      return json(blocklistPage([], u.searchParams))
    case 'GET /api/v1/downloads':
      return json(downloadsPage(state.queue, u.searchParams))
    case 'POST /api/v1/movies/bulk':
      state.monitored = body.action !== 'unmonitor'
      return json({ ids: body.ids, missing: [] })
  }
  return json({ error: { code: 'not-found', message: `Nothing at ${u.pathname}.` } }, 404)
}

/** The shell's own session read: it stays on view across pages, so the cache keeps listening. */
function Shell({ children }: { children: ReactNode }) {
  useQuery('session', (c) => c.auth.session(), ['users.updated'])
  return <>{children}</>
}

type Page = 'movies' | 'downloads' | 'none'
const PAGES: Record<Page, ReactNode> = {
  movies: <MoviesLibrary />,
  downloads: <Downloads />,
  none: null,
}

/** The admin's providers, as apps/server's are; `staleMs` shortens the cache's fresh window. */
function admin(staleMs?: number) {
  const client = createClient({ fetch: api as never })
  // the provider's cache is the client's one: made here first, it has this window
  if (staleMs !== undefined) cacheFor(client, { staleMs })
  const tree = (page: Page) => (
    <ClientProvider client={client} cache writesStale>
      <ThemeProvider>
        <Shell>{PAGES[page]}</Shell>
        <Toaster label="Notifications" />
      </ThemeProvider>
    </ClientProvider>
  )
  let view: ReturnType<typeof render>
  return {
    /** Goes to `page` and says what drew in its first frame, before any answer comes. */
    go: (page: Page) => {
      act(() => {
        if (view) view.rerender(tree(page))
        else view = render(tree(page))
      })
      return {
        busy: document.querySelector('[aria-busy="true"]') !== null,
        text: document.body.textContent ?? '',
      }
    },
  }
}

/** Lets the fetches answer and the events arrive. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
  })
  shown()
}

const asked = (path: string) => state.gets.filter((p) => p === path).length

beforeEach(() => {
  state = {
    titles: ['Sintel', 'Big Buck Bunny'],
    monitored: true,
    queue: [queued('q1', 'Sintel')],
    gets: [],
    push: null,
    hold: null,
  }
  localStorage.setItem('highsea:movies-view', 'table')
})
afterEach(() => {
  setSystemTime()
  cleanup()
  localStorage.clear()
})

describe('pages seen before (HT-119)', () => {
  test('a page gone back to draws its answer at once, with no loading state, and asks again behind it', async () => {
    // the cache's fresh window is read against Date.now(): the test holds the clock and moves it
    // itself (https://bun.sh/docs/test/time), so a slow runner's real time changes nothing
    const start = Date.parse('2026-11-30T12:00:00Z')
    setSystemTime(start)
    const a = admin(100)
    const first = a.go('movies')
    expect(first.busy).toBe(true)
    await settle()
    expect(document.body.textContent).toContain('Big Buck Bunny')
    a.go('downloads')
    await settle()

    // the server has a new film, and answers slowly: the page draws what it had meanwhile
    setSystemTime(start + 150)
    state.titles = ['Sintel', 'Big Buck Bunny', 'Tears of Steel']
    let release = () => {}
    state.hold = new Promise((r) => {
      release = r
    })
    const before = asked('/api/v1/movies')
    const back = a.go('movies')
    expect(back.busy).toBe(false)
    expect(back.text).toContain('Big Buck Bunny')
    expect(back.text).not.toContain('Tears of Steel')

    // past its fresh window (30 seconds in the admin, 100 ms here) it's asked again behind it, and
    // the new film appears without a loading state in between
    expect(asked('/api/v1/movies')).toBe(before + 1)
    state.hold = null
    release()
    await settle()
    expect(document.body.textContent).toContain('Tears of Steel')

    // within the window, an answer no event has named since it came is current: drawn, not asked
    a.go('downloads')
    await settle()
    const fresh = asked('/api/v1/movies')
    a.go('movies')
    await settle()
    expect(asked('/api/v1/movies')).toBe(fresh)

    // an event naming movies while the page is away makes it stale: not asked while hidden; back,
    // it's drawn at once and asked again
    a.go('downloads')
    await settle()
    state.titles = ['Sintel', 'Big Buck Bunny', 'Tears of Steel', 'Spring']
    state.push?.('movies.updated')
    await settle()
    expect(asked('/api/v1/movies')).toBe(fresh)
    const again = a.go('movies')
    expect(again.busy).toBe(false)
    expect(again.text).toContain('Tears of Steel')
    expect(again.text).not.toContain('Spring')
    await settle()
    expect(asked('/api/v1/movies')).toBe(fresh + 1)
    expect(document.body.textContent).toContain('Spring')
  })

  test('a save shows on the page when its event comes, and marks what no page shows stale', async () => {
    const a = admin()
    a.go('downloads')
    await settle()
    a.go('movies')
    await settle()
    const queueAsked = asked('/api/v1/downloads')
    const user = userEvent.setup()
    const page = within(document.body)
    await user.click(page.getByRole('checkbox', { name: 'Select Sintel' }))
    const bar = within(page.getByRole('toolbar', { name: /./ }))
    await user.click(bar.getByRole('button', { name: 'Edit' }))
    await settle()
    await user.click(page.getByRole('menuitem', { name: 'Stop monitoring' }))
    await settle()
    // the server says movies changed: the page on view asks again at once and shows it
    const moviesAsked = asked('/api/v1/movies')
    state.push?.('movies.updated')
    await waitFor(() => expect(asked('/api/v1/movies')).toBe(moviesAsked + 1))
    await settle()
    expect(state.monitored).toBe(false)
    // the queue, hidden and fresh, was marked stale by the save: back to it, it's asked again
    expect(asked('/api/v1/downloads')).toBe(queueAsked)
    a.go('downloads')
    await settle()
    expect(asked('/api/v1/downloads')).toBe(queueAsked + 1)
  })

  test('a live page never shows an old answer as now: after its event it loads again', async () => {
    const a = admin()
    a.go('downloads')
    await settle()
    expect(document.body.textContent).toContain('Sintel')
    a.go('none')
    await settle()

    // nothing changed: the queue is current, so it's drawn at once
    const current = a.go('downloads')
    expect(current.busy).toBe(false)
    expect(current.text).toContain('Sintel')
    a.go('none')
    await settle()

    // the queue changed while it was away: the old answer isn't drawn, the new one is loaded
    state.queue = [queued('q2', 'Cosmos Laundromat')]
    state.push?.('queue.updated')
    await settle()
    const changed = a.go('downloads')
    expect(changed.busy).toBe(true)
    expect(changed.text).not.toContain('Sintel.2010')
    await settle()
    expect(document.body.textContent).toContain('Cosmos Laundromat')
  })
})
