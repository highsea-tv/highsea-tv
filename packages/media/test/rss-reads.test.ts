// SPDX-License-Identifier: AGPL-3.0-only
// What RSS wants of each media type is listed from indexes alone. The rows are strewn over the
// database, a page of the disk each, and reading them held the owner's NAS for over a second at an
// RSS check once its memory had let them go (ADR 0045's 2026-12-23 section).
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { schema } from '@highsea-tv/db'
import { setup as movies } from './movies/helpers.ts'
import { cleanup, setup as shows } from './shows/fixture.ts'

/** A title's types in the library: one added to the tree fails the type check until it's here. */
type TitleType = Exclude<schema.MediaType, 'season' | 'episode'>

const LISTS: Record<TitleType, () => Promise<{ list: () => unknown[]; close?: () => void }>> = {
  movie: async () => {
    const s = await movies()
    return { list: () => s.movies.wanted.rssTargets(), close: s.cleanup }
  },
  show: async () => {
    const s = await shows()
    return { list: () => s.shows.wanted.rssTargets() }
  },
}

/** Tables read by row on purpose: a few short rows on pages of their own. */
const SMALL = /show_details|root_folders/

afterEach(cleanup)

describe('RSS’s list of what’s wanted reads no title’s row', () => {
  for (const [type, open] of Object.entries(LISTS))
    test(type, async () => {
      const { list, close } = await open()
      const spy = spyOn(Database.prototype, 'prepare')
      list()
      const ran = spy.mock.calls.map((c) => String(c[0])).filter((q) => /^\s*select/i.test(q))
      const conn = spy.mock.contexts[0] as Database
      spy.mockRestore()
      expect(ran.some((q) => q.includes('media_items'))).toBe(true)
      const byRow = ran
        .flatMap((q) =>
          conn
            .query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${q}`)
            .all()
            .map((r) => r.detail),
        )
        .filter((d) => /^(SEARCH|SCAN) /.test(d))
        .filter((d) => !d.includes('USING COVERING INDEX') && !SMALL.test(d))
      close?.()
      expect(byRow).toEqual([])
    })
})
