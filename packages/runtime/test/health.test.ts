// SPDX-License-Identifier: AGPL-3.0-only
// System › Health's actions and dismissals (health.ts).
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrate, openDatabase } from '@highsea-tv/db'
import {
  actionsOf,
  checkView,
  createDismissals,
  DISMISSAL_OVER_MS,
  HEALTH_ACTION_IDS,
  refusedActions,
} from '../src/health.ts'
import type { HealthIssue } from '../src/system.ts'

const closers: (() => void)[] = []
afterEach(() => {
  for (const c of closers.splice(0)) c()
})

const issue = (id: string, level: HealthIssue['level'] = 'warning'): HealthIssue => ({
  id,
  level,
  source: 'Test',
  message: 'Something.',
  since: 1,
})

function setup() {
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  closers.push(() => raw.close())
  let now = 1_000_000
  const clock = { now: () => now }
  return {
    make: () => createDismissals({ db, clock }),
    pass: (ms: number) => {
      now += ms
    },
  }
}

describe('what can be done about a check', () => {
  test('every check in the table has something to do, and an OK line nothing', () => {
    for (const id of HEALTH_ACTION_IDS) expect(actionsOf(issue(`${id}x`)).length).toBeGreaterThan(0)
    expect(actionsOf(issue('router', 'ok'))).toEqual([])
  })

  test('every guide link leads to a page and a heading that exist', () => {
    const content = join(import.meta.dir, '../../../apps/docs/content')
    const slug = (h: string) =>
      h
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s/g, '-')
    for (const id of HEALTH_ACTION_IDS)
      for (const a of actionsOf(issue(id))) {
        if (a.kind !== 'guide') continue
        const url = new URL(a.url)
        const base = join(content, url.pathname.replace(/\/$/, ''))
        const file = [`${base}.mdx`, join(base, 'index.mdx')].find((f) => existsSync(f))
        expect(file, a.url).toBeDefined()
        const headings = [...readFileSync(file as string, 'utf8').matchAll(/^#{2,4} (.+)$/gm)]
        expect(
          headings.map((m) => slug(m[1] as string)),
          a.url,
        ).toContain(url.hash.slice(1))
      }
  })

  test('a refused download: remove it, or import it when that would work', () => {
    const kinds = (reason: string | null) => refusedActions({ id: 'd1', reason }).map((a) => a.kind)
    expect(kinds('Not an upgrade: the file is Bluray-1080p with format score 0')).toEqual([
      'remove',
      'import',
    ])
    expect(kinds('The release contains an executable file (setup.exe).')).toEqual([
      'remove',
      'import',
    ])
    expect(kinds('The download’s files are gone.')).toEqual(['open', 'remove'])
    expect(kinds(null)).toEqual(['open', 'remove'])
  })

  test('no one is offered what their role can’t do', () => {
    const kinds = (id: string, role: 'owner' | 'admin') =>
      checkView(issue(id), role).actions.map((a) => a.kind)
    expect(kinds('vpn-down', 'owner')).toEqual(['open'])
    expect(kinds('vpn-down', 'admin')).toEqual([])
    expect(kinds('ip-blocklist', 'admin')).toEqual(['retry'])
    expect(checkView(issue('vpn-down'), 'admin').dismissible).toBe(false)
    expect(checkView(issue('vpn-down', 'error'), 'owner').dismissible).toBe(false)
    expect(checkView(issue('tmdb-key'), 'owner').dismissible).toBe(true)
  })
})

describe('dismissals', () => {
  test('a warning stays dismissed over a restart, until it gets worse', () => {
    const { make } = setup()
    expect(make().dismiss(issue('a'))).toBe(true)
    const after = make()
    expect(after.has(issue('a'))).toBe(true)
    expect(after.has(issue('a', 'notice'))).toBe(true)
    expect(after.has(issue('a', 'error'))).toBe(false)
  })

  test('an error can’t be dismissed', () => {
    const d = setup().make()
    expect(d.dismiss(issue('a', 'error'))).toBe(false)
    expect(d.has(issue('a', 'error'))).toBe(false)
  })

  test('once the problem has been gone a while, its next time shows', () => {
    const { make, pass } = setup()
    const d = make()
    d.dismiss(issue('a'))
    d.sweep([])
    pass(DISMISSAL_OVER_MS - 1)
    // back before it counts as over, as after a restart: still dismissed, and counted afresh
    d.sweep([issue('a')])
    expect(d.has(issue('a'))).toBe(true)
    d.sweep([])
    pass(DISMISSAL_OVER_MS)
    d.sweep([])
    expect(d.has(issue('a'))).toBe(false)
  })

  test('restored, it shows at once', () => {
    const d = setup().make()
    d.dismiss(issue('a'))
    expect(d.restore('a')).toBe(true)
    expect(d.has(issue('a'))).toBe(false)
    expect(d.restore('a')).toBe(false)
  })
})
