// SPDX-License-Identifier: AGPL-3.0-only
// A refresh writes only what TMDB changed. The daily update refreshes everything on TMDB's change
// lists, about a thousand titles on the owner's NAS, and most come back with the same cast and
// crew: writing a film's hundreds of rows again held that server for 0.4 to 1.6 s at a time
// (2026-12-23). Rows are counted, not timed, so a slow machine can't fail this.
import { afterEach, describe, expect, test } from 'bun:test'
import { schema } from '@highsea-tv/db'
import { eq } from 'drizzle-orm'
import type { CacheKind } from '../src/types.ts'
import { setup } from './helpers.ts'

const { credits, movieTerms, seasonMetadata } = schema

let cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups) c()
  cleanups = []
})
const open = async () => {
  const t = await setup()
  cleanups.push(t.cleanup)
  /** The rows `work` inserted, changed or deleted (https://sqlite.org/lang_corefunc.html#total_changes). */
  const written = async (work: () => Promise<unknown>) => {
    const total = () => Number(t.raw.all('SELECT total_changes() AS n')[0]?.n)
    const before = total()
    await work()
    return total() - before
  }
  return { ...t, written }
}
type Opened = Awaited<ReturnType<typeof open>>

/** Every kind the cache refreshes, with the rows its answer itself takes: a new kind says its own. */
const KINDS: Record<CacheKind, { id: number; own: (t: Opened) => number }> = {
  movie: { id: 19, own: () => 1 },
  show: { id: 87108, own: (t) => 1 + t.db.select().from(seasonMetadata).all().length },
  person: { id: 9839, own: () => 1 },
  collection: { id: 11140, own: () => 1 },
}

describe('a refresh that brings nothing new', () => {
  for (const [kind, { id, own }] of Object.entries(KINDS) as [
    CacheKind,
    (typeof KINDS)[CacheKind],
  ][])
    test(`${kind}: writes the answer and nothing else`, async () => {
      const t = await open()
      await t.metadata.refreshNow(kind, id)
      expect(await t.written(() => t.metadata.refreshNow(kind, id))).toBe(own(t))
    })
})

describe('a refresh that brings changes', () => {
  test('writes the cast, crew and terms that differ, and leaves the rest where they are', async () => {
    const t = await open()
    await t.metadata.movie(19)
    const all = () => t.db.select().from(credits).where(eq(credits.movieId, 19)).all()
    const terms = () => t.db.select().from(movieTerms).where(eq(movieTerms.movieId, 19)).all()
    const [was, wereTerms] = [all(), terms()]
    const [changed, missing] = was
    if (!changed || !missing) throw new Error('The recording has no cast.')
    t.db.update(credits).set({ role: 'Before' }).where(eq(credits.id, changed.id)).run()
    t.db.delete(credits).where(eq(credits.id, missing.id)).run()
    t.db
      .insert(credits)
      .values({ ...missing, id: 'gone-from-tmdb' })
      .run()
    t.db.update(movieTerms).set({ label: 'Before' }).where(eq(movieTerms.kind, 'genre')).run()
    const genres = wereTerms.filter((r) => r.kind === 'genre').length

    // the film, two rows for the changed credit, one missing, one gone, two for each genre
    expect(await t.written(() => t.metadata.refreshNow('movie', 19))).toBe(
      1 + 2 + 1 + 1 + 2 * genres,
    )
    const byId = (rows: typeof was) => rows.toSorted((a, b) => a.id.localeCompare(b.id))
    expect(byId(all())).toEqual(byId(was))
    const byKey = (rows: typeof wereTerms) =>
      rows.toSorted((a, b) => `${a.kind}:${a.value}`.localeCompare(`${b.kind}:${b.value}`))
    expect(byKey(terms())).toEqual(byKey(wereTerms))
  })
})
