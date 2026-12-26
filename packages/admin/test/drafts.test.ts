// SPDX-License-Identifier: AGPL-3.0-only
// A page never calls a route the real server only drafts (common.ts › draft, answered 501) unless it
// asks for the round first (serves.tsx › useDraft). The prototypes' mock answers the drafts, so
// nothing else here would notice: System › Health's Remove all shipped in 0.4.30 calling one.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDraft, routes } from '@highsea-tv/api-contract'

const SRC = join(import.meta.dir, '../src')

/** Drawn only by pages that ask for the round themselves (each file's header says so). */
const DRAWN_BEHIND_THE_ROUND = ['bulk-parts.tsx', 'file-compare.tsx', 'merge.tsx']

const drafts = Object.entries(routes).flatMap(([group, rs]) =>
  Object.entries(rs as Record<string, object>)
    .filter(([, route]) => isDraft(route))
    .map(([name]) => `.${group}.${name}(`),
)

describe('drafted routes', () => {
  test('are called only by pages that ask for the round', () => {
    expect(drafts).toContain('.bulk.movies(')
    const ungated = readdirSync(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !DRAWN_BEHIND_THE_ROUND.includes(f))
      .flatMap((f) => {
        const source = readFileSync(join(SRC, f), 'utf8')
        if (source.includes('useDraft(')) return []
        return drafts.filter((call) => source.includes(call)).map((call) => `${f} ${call}`)
      })
    expect(ungated).toEqual([])
  })
})
