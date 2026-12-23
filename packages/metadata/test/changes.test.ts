// SPDX-License-Identifier: AGPL-3.0-only
// What the daily changes job refetches: the library's current titles, and of those only the ones
// TMDB's own edits say changed in something highsea shows. TMDB's answers here are in its documented
// shapes (https://developer.themoviedb.org/reference/movie-changes).
import { afterEach, describe, expect, test } from 'bun:test'
import { schema, writeSetting } from '@highsea-tv/db'
import { eq } from 'drizzle-orm'
import {
  FOLLOWED_KINDS,
  type FollowedKind,
  isCurrentFilm,
  isCurrentShow,
  worthRefetching,
} from '../src/changes.ts'
import { CHANGES_STATE_KEY, JOB_TYPES } from '../src/index.ts'
import type { TmdbItemChanges } from '../src/tmdb/types.ts'
import { DAY, setup } from './helpers.ts'

type T = Awaited<ReturnType<typeof setup>>
let cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups) c()
  cleanups = []
})

type Item = Partial<TmdbItemChanges['changes'][number]['items'][number]>
const edit = (key: string, item: Item = {}): TmdbItemChanges => ({
  changes: [
    {
      key,
      items: [
        { id: 'e1', action: 'added', time: '2026-10-16 12:00:00 UTC', iso_639_1: '', ...item },
      ],
    },
  ],
})

describe('which titles are followed daily', () => {
  test('films with no date, not out yet, or out for less than a year', () => {
    const today = '2026-10-17'
    expect(isCurrentFilm(null, today)).toBe(true)
    expect(isCurrentFilm('2027-01-01', today)).toBe(true)
    expect(isCurrentFilm('2025-10-17', today)).toBe(true)
    expect(isCurrentFilm('2025-10-16', today)).toBe(false)
    expect(isCurrentFilm('1927-02-06', today)).toBe(false)
  })
  test('shows still being made', () => {
    for (const s of ['Returning Series', 'Planned', 'In Production', 'Pilot', null])
      expect(isCurrentShow(s)).toBe(true)
    for (const s of ['Ended', 'Canceled']) expect(isCurrentShow(s)).toBe(false)
  })
})

describe('which edits are worth a refetch', () => {
  const title = { since: Date.parse('2026-10-15T00:00:00Z'), language: 'fr-FR', missing: [] }
  const worth = (
    changes: TmdbItemChanges,
    over: Partial<Parameters<typeof worthRefetching>[1]> = {},
  ) => worthRefetching(changes, { ...title, ...over })

  test('what highsea shows is, and so is a field it doesn’t know', () => {
    for (const key of [
      'title',
      'releases',
      'runtime',
      'cast',
      'status',
      'episode',
      'season',
      'new_key',
    ])
      expect([key, worth(edit(key))]).toEqual([key, true])
  })
  test('small ones aren’t: TMDB’s own example is six posters and a plot keyword', () => {
    for (const key of ['plot_keywords', 'budget', 'homepage', 'alternative_titles'])
      expect([key, worth(edit(key))]).toEqual([key, false])
    expect(worth(edit('images', { value: { poster: { file_path: '/a.jpg' } } }))).toBe(false)
    expect(worth({ changes: [] })).toBe(false)
  })
  test('an image is when the title has none of its kind', () => {
    const poster = edit('images', { value: { poster: { file_path: '/a.jpg' } } })
    expect(worth(poster, { missing: ['poster'] })).toBe(true)
    expect(worth(poster, { missing: ['logo'] })).toBe(false)
    const japanese = edit('images', { iso_639_1: 'ja', value: { poster: {} } })
    expect(worth(japanese, { missing: ['poster'] })).toBe(false)
  })
  test('another language’s text isn’t; the metadata language’s and English are', () => {
    for (const key of ['overview', 'title', 'translations', 'videos']) {
      expect([key, worth(edit(key, { iso_639_1: 'ja' }))]).toEqual([key, false])
      expect([key, worth(edit(key, { iso_639_1: 'fr' }))]).toEqual([key, true])
      expect([key, worth(edit(key, { iso_639_1: 'en' }))]).toEqual([key, true])
    }
  })
  test('one made before the title was fetched isn’t; one with no readable time is', () => {
    const since = Date.parse('2026-10-16T12:00:00Z')
    expect(worth(edit('title'), { since })).toBe(false)
    expect(worth(edit('title'), { since: since - 1 })).toBe(true)
    expect(worth(edit('title', { time: 'soon' }), { since })).toBe(true)
  })
})

/** For each followed type: a recorded title, and how to make it current or finished. */
const TITLES: Record<
  FollowedKind,
  {
    id: number
    list: string
    read: (t: T) => Promise<unknown>
    current: (t: T, on: boolean) => void
  }
> = {
  movie: {
    id: 19,
    list: 'movie',
    read: (t) => t.metadata.movie(19),
    current: (t, on) =>
      t.db
        .update(schema.movieMetadata)
        .set({ releaseDate: on ? '2026-11-20' : '1927-02-06' })
        .where(eq(schema.movieMetadata.tmdbId, 19))
        .run(),
  },
  show: {
    id: 87108,
    list: 'tv',
    read: (t) => t.metadata.show(87108),
    current: (t, on) =>
      t.db
        .update(schema.showMetadata)
        .set({ status: on ? 'Returning Series' : 'Ended' })
        .where(eq(schema.showMetadata.tmdbId, 87108))
        .run(),
  },
}

describe.each(FOLLOWED_KINDS)('the changes job, a %s', (kind) => {
  const { id, list, read, current } = TITLES[kind]
  /** A run after a day in which TMDB's list named the title, for `changes`. */
  async function run({
    changes = edit('runtime') as TmdbItemChanges | null,
    inLibrary = true,
    isCurrent = true,
  } = {}) {
    const asked: string[] = []
    const t = await setup({
      tmdb: (url) => {
        if (!url.pathname.endsWith('/changes')) return null
        asked.push(url.pathname)
        if (url.pathname === `/3/${list}/${id}/changes`)
          return Promise.resolve(
            changes ? Response.json(changes) : Response.json({}, { status: 404 }),
          )
        return Promise.resolve(
          Response.json({
            results: [{ id }, { id: 1 }],
            page: 1,
            total_pages: 1,
            total_results: 2,
          }),
        )
      },
    })
    cleanups.push(t.cleanup)
    await read(t)
    current(t, isCurrent)
    if (inLibrary) t.addToLibrary(id, kind)
    t.clock.advance(DAY)
    // fetched a day before the edit, whatever the clock's day is
    const table = kind === 'movie' ? schema.movieMetadata : schema.showMetadata
    t.db
      .update(table)
      .set({ fetchedAt: Date.parse('2026-10-15T00:00:00Z') })
      .run()
    writeSetting(t.db, CHANGES_STATE_KEY, { lastRunAt: t.clock.now() - DAY }, t.clock.now())
    const out = await t.metadata.jobs.runChanges()
    return { out, asked, queued: t.jobs.list({ type: JOB_TYPES.refresh }).map((j) => j.payload) }
  }

  test('is refetched for an edit highsea shows', async () => {
    const { out, asked, queued } = await run()
    expect(out).toEqual({ mode: 'changes', queued: 1 })
    expect(asked).toEqual([`/3/${list}/changes`, `/3/${list}/${id}/changes`])
    expect(queued).toEqual([{ kind, id }])
  })
  test('isn’t for a small one', async () => {
    const { out, queued } = await run({ changes: edit('plot_keywords') })
    expect(out).toEqual({ mode: 'changes', queued: 0 })
    expect(queued).toEqual([])
  })
  test('isn’t asked about when it’s finished, or not in the library', async () => {
    expect((await run({ isCurrent: false })).asked).toEqual([])
    expect((await run({ inLibrary: false })).asked).toEqual([])
  })
  test('is refetched when its edits can’t be read', async () => {
    expect((await run({ changes: null })).queued).toEqual([{ kind, id }])
  })
})
