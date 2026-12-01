// SPDX-License-Identifier: AGPL-3.0-only
// A9's Browser check, as the service serves it (indexer-challenges.md › X2): the catalog says a
// definition's site has one, and an installed indexer says where its check stands, from the
// definition, the solver and Settings' "Pass browser checks". The fake site and fake browser on
// loopback; no network, no Chromium.

import { afterEach, describe, expect, test } from 'bun:test'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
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
import { type Definition, validateDefinition } from '@highsea-tv/schemas/indexers'
import { createSolver } from '../../src/challenge/solver.ts'
import { createIndexers } from '../../src/index.ts'
import { challengeSite, fakeLauncher, type SiteMode, testMarkers } from '../fake/challenge/index.ts'
import { memorySource } from '../helpers.ts'

const HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'
const RESULTS = `<!DOCTYPE html><html><body><table class="results">
<tr><td class="name">Sintel 2010 1080p WEB H264</td><td class="hash">${HASH}</td><td class="size">1.2 GB</td></tr>
</table></body></html>`

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

function definitionFor(origin: string, challenge: boolean): Definition {
  const r = validateDefinition({
    id: challenge ? 'behind-check' : 'plain-site',
    version: '1.0.0',
    minEngineVersion: challenge ? '1.6.0' : '1.0.0',
    name: challenge ? 'Behind a check' : 'Plain site',
    description: 'A site on loopback.',
    kind: 'html',
    privacy: 'public',
    language: 'en',
    links: [`${origin}/`],
    ...(challenge ? { challenge: 'cloudflare' } : {}),
    categories: [{ id: 'movies', standard: 2000 }],
    search: {
      request: { path: '/search', query: { q: '{{ .Query.Keywords }}' } },
      rows: { selector: 'table.results tr' },
      fields: {
        title: { selector: 'td.name' },
        infohash: { selector: 'td.hash' },
        size: { selector: 'td.size', filters: [{ filter: 'size' }] },
      },
      supports: ['q'],
    },
    test: { keywords: 'Sintel' },
    source: { author: 'highsea', documentation: 'https://highsea.tv/' },
    license: 'CC0-1.0',
  })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.definition
}

async function setup() {
  let mode: SiteMode = 'managed'
  const site = challengeSite(
    () => mode,
    () => ({ type: 'text/html', body: RESULTS }),
  )
  const server = http.createServer(site.handle)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  const origin = `http://127.0.0.1:${port}`
  cleanup.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  )
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  const clock = createFakeClock(1_000_000)
  const events = createEventBus({ now: clock.now })
  const logger = createLogger({ sinks: [memorySink()], level: 'debug', clock })
  const sealer = createSealer(generateSecretKey())
  const fake = fakeLauncher()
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
  })
  cleanup.push(() => solver.stop())
  let browserChecks = true
  const indexers = createIndexers({
    db,
    jobs: createJobQueue({ db, clock, events }),
    clock,
    logger,
    events,
    sealer,
    fetch: globalThis.fetch,
    solver,
    browserChecks: () => browserChecks,
    definitions: memorySource([definitionFor(origin, true), definitionFor(origin, false)]),
    sleep: async (ms) => clock.advance(ms),
    random: () => 0.5,
    timeoutMs: 8000,
  })
  return {
    indexers,
    clock,
    fake,
    setMode(m: SiteMode) {
      mode = m
    },
    setBrowserChecks(on: boolean) {
      browserChecks = on
    },
  }
}

describe('A9’s Browser check', () => {
  test('the catalog says which sites have one', async () => {
    const t = await setup()
    const entries = Object.fromEntries(t.indexers.catalog().map((e) => [e.id, e.browserCheck]))
    expect(entries).toEqual({ 'behind-check': true, 'plain-site': undefined })
  })

  test('an installed indexer says where its check stands', async () => {
    const t = await setup()
    // added through its test, which meets the check and passes it
    const { indexer } = await t.indexers.add('behind-check')
    expect(t.fake.launches.length).toBe(1)
    expect(indexer.browserCheck).toBe('cleared')

    // the owner turns browser checks off: it says so, whatever the solver holds
    t.setBrowserChecks(false)
    expect(t.indexers.get(indexer.id).browserCheck).toBe('off')
    t.setBrowserChecks(true)

    // a captcha, remembered from the failure until a search works again
    t.setMode('captcha')
    t.clock.advance(4 * 60 * 60_000)
    const failed = await t.indexers.test(indexer.id)
    expect(failed.ok).toBe(false)
    expect(t.indexers.get(indexer.id).browserCheck).toBe('captcha')

    // the site refuses highsea outright
    t.setMode('block')
    await t.indexers.retry(indexer.id)
    await t.indexers.test(indexer.id)
    expect(t.indexers.get(indexer.id).browserCheck).toBe('refused')

    // a search that works clears it: the clearance it holds is what it says
    t.setMode('managed')
    expect((await t.indexers.test(indexer.id)).ok).toBe(true)
    expect(t.indexers.get(indexer.id).browserCheck).toBe('cleared')
  }, 30_000)

  test('with browser checks off, a site that shows one is refused at its add, the browser never started', async () => {
    const t = await setup()
    t.setBrowserChecks(false)
    // the definition needn't say so: the check is met all the same
    await expect(t.indexers.add('plain-site')).rejects.toThrow('turned off in Settings › General')
    expect(t.indexers.list()).toEqual([])
    expect(t.fake.launches.length).toBe(0)
  })
})
