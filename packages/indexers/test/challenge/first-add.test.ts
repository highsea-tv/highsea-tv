// SPDX-License-Identifier: AGPL-3.0-only
// An add behind a browser check whose first solve is slower than the search's own limit (HT-142):
// on the owner's NAS the first add of 1337x after a start timed out while the browser launched and
// solved, and the second passed on the clearance the first had stored. The time spent on the
// browser no longer counts against the search; the whole still has a bound, which says the check
// took too long. All on loopback with the fake site and the fake browser: no network.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  createEventBus,
  createFakeClock,
  createLogger,
  createSealer,
  generateSecretKey,
  memorySink,
} from '@highsea-tv/core'
import { migrate, openDatabase } from '@highsea-tv/db'
import { createJobQueue } from '@highsea-tv/jobs'
import { validateDefinition } from '@highsea-tv/schemas/indexers'
import { createSolver } from '../../src/challenge/solver.ts'
import { createIndexers } from '../../src/index.ts'
import { fakeLauncher, startChallengeSite, testMarkers } from '../fake/challenge/index.ts'
import { memorySource } from '../helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/** A JSON indexer at the fake site, as the end-to-end run's `e2e-challenged` (scripts/e2e). */
function definitionAt(origin: string) {
  const result = validateDefinition({
    id: 'checked',
    version: '1.0.0',
    minEngineVersion: '1.0.0',
    name: 'Checked',
    description: 'An indexer behind a browser check, on loopback.',
    kind: 'json',
    privacy: 'public',
    language: 'en',
    links: [`${origin}/`],
    categories: [{ id: '2040', standard: 2040, name: 'Movies HD' }],
    search: {
      request: { path: '/search', query: { q: '{{ .Query.Keywords }}' } },
      rows: { path: 'torrents' },
      fields: {
        title: { path: 'name' },
        guid: { path: 'id' },
        download: { path: 'link' },
        size: { path: 'size', filters: [{ filter: 'size' }] },
        seeders: { path: 'seeders' },
        leechers: { path: 'leechers' },
        category: { path: 'cat' },
      },
      supports: ['q'],
    },
    rateLimit: { requests: 30, seconds: 60 },
    test: { keywords: 'sintel' },
    source: { author: 'highsea', documentation: 'https://highsea.tv/' },
    license: 'CC0-1.0',
  })
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.definition
}

async function setup(options: { slowMs: number; timeoutMs: number; allowanceMs?: number }) {
  const site = await startChallengeSite('managed', (url) => ({
    type: 'application/json',
    body: JSON.stringify({
      torrents: [
        {
          id: 'sintel-1',
          name: `Sintel 2010 1080p ${url.searchParams.get('q') ?? ''}`.trim(),
          link: `${url.origin}/dl/sintel-1.torrent`,
          size: '1.2 GB',
          seeders: 12,
          leechers: 1,
          cat: '2040',
        },
      ],
    }),
  }))
  cleanup.push(site.close)
  const port = Number(new URL(site.origin).port)
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  const clock = createFakeClock(1_000_000)
  const logs = memorySink()
  const logger = createLogger({ sinks: [logs], level: 'debug', clock })
  const sealer = createSealer(generateSecretKey())
  const events = createEventBus({ now: clock.now })
  const fake = fakeLauncher({ slowMs: options.slowMs })
  const solver = createSolver({
    db,
    sealer,
    logger,
    clock,
    launcher: fake.launcher,
    markers: () => [testMarkers()],
    egress: () => ({ id: 'direct' }),
    permit: (address, p) => address === '127.0.0.1' && p === port,
    limitMs: 8000,
    idleMs: 60_000,
  })
  cleanup.push(() => solver.stop())
  const indexers = createIndexers({
    db,
    jobs: createJobQueue({ db, clock, events }),
    clock,
    logger,
    events,
    sealer,
    fetch: globalThis.fetch,
    solver,
    definitions: memorySource([definitionAt(site.origin)]),
    random: () => 0.5,
    timeoutMs: options.timeoutMs,
    ...(options.allowanceMs ? { browserCheckAllowanceMs: options.allowanceMs } : {}),
  })
  return { site, logs, fake, indexers }
}

describe('the first add behind a browser check (HT-142)', () => {
  test('passes on the first try when the browser is slower than the search’s limit', async () => {
    // the browser takes 1.5 s to answer, the search's own limit is 1 s
    const t = await setup({ slowMs: 1500, timeoutMs: 1000 })
    const { indexer, test: result } = await t.indexers.add('checked')
    expect(result.ok).toBe(true)
    expect(result.message).toBe('Connected to Checked. The test search found 1 release.')
    expect(indexer.name).toBe('Checked')
    expect(t.fake.launches.length).toBe(1)
    expect(t.site.hits.passes).toBe(1)
  }, 20_000)

  test('a check that takes longer than the whole bound says so, and leaves a log line', async () => {
    const t = await setup({ slowMs: 1500, timeoutMs: 300, allowanceMs: 300 })
    const err = await t.indexers.add('checked').catch((e) => e)
    expect(err.code).toBe('invalid')
    expect(err.message).toBe(
      'The site’s browser check took longer than highsea waits for one, 1 second. If highsea’s browser still gets through, it keeps the pass, so the next try should work.',
    )
    const line = t.logs.entries().find((e) => e.message === 'an indexer’s test failed')
    expect(line?.fields).toMatchObject({ definition: 'checked', kind: 'timeout' })
  }, 20_000)
})
