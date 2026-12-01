// SPDX-License-Identifier: AGPL-3.0-only
// The solver end to end on loopback: the engine's fetch meets the fake site's challenge, the fake
// browser process passes it through the proxy, and the clearance carries the next requests. No
// network, no Chromium.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  createFakeClock,
  createLogger,
  createSealer,
  generateSecretKey,
  memorySink,
} from '@highsea-tv/core'
import { migrate, openDatabase, schema } from '@highsea-tv/db'
import type { ChallengeMarkers } from '@highsea-tv/schemas/challenges'
import { passingFetch } from '../../src/challenge/fetch.ts'
import type { Egress } from '../../src/challenge/proxy.ts'
import { createSolver } from '../../src/challenge/solver.ts'
import type { IndexerError } from '../../src/http.ts'
import {
  FAKE_BROWSER_UA,
  FAKE_CLEARANCE,
  fakeLauncher,
  startChallengeSite,
  startStuckUpstream,
  testMarkers,
} from '../fake/challenge/index.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

async function setup(
  options: {
    mode?: Parameters<typeof startChallengeSite>[0]
    behaviour?: 'silent' | 'needs-no-sandbox'
    unavailable?: string | null
    markers?: ChallengeMarkers[]
    limitMs?: number
    /** Settings' "Pass browser checks"; on when absent. */
    enabled?: () => boolean
    /** What the launcher says of the kernel's sandbox (`Launcher.noSandbox`). */
    noSandbox?: string | null
    /** A loopback port the fake browser opens a tunnel to at its first page, and the proxy permits. */
    tunnelTo?: number
  } = {},
) {
  const site = await startChallengeSite(options.mode ?? 'managed')
  cleanup.push(site.close)
  const port = Number(new URL(site.origin).port)
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  const clock = createFakeClock(1_000_000)
  const logs = memorySink()
  const sealer = createSealer(generateSecretKey())
  const fake = fakeLauncher({
    ...(options.behaviour ? { behaviour: options.behaviour } : {}),
    unavailable: options.unavailable ?? null,
    ...(options.noSandbox !== undefined ? { noSandbox: options.noSandbox } : {}),
    ...(options.tunnelTo ? { tunnelTo: options.tunnelTo } : {}),
  })
  let egress: Egress | null = { id: 'direct' }
  const solver = createSolver({
    db,
    sealer,
    logger: createLogger({ sinks: [logs], level: 'debug', clock }),
    clock,
    launcher: fake.launcher,
    markers: () => options.markers ?? [testMarkers()],
    egress: () => egress,
    // the fake site, and only it, on its loopback port
    permit: (address, p) => address === '127.0.0.1' && (p === port || p === options.tunnelTo),
    limitMs: options.limitMs ?? 8000,
    idleMs: 60_000,
  })
  cleanup.push(() => solver.stop())
  let solveRequests = 0
  let statusWhileSolving: ReturnType<typeof solver.status> = null
  const fetch = passingFetch({
    fetch: globalThis.fetch,
    solver,
    beforeSolve: async () => {
      solveRequests++
      statusWhileSolving = solver.status(site.origin)
    },
    ...(options.enabled ? { enabled: options.enabled } : {}),
  })
  return {
    site,
    db,
    clock,
    logs,
    solver,
    fake,
    fetch,
    solveRequests: () => solveRequests,
    statusWhileSolving: () => statusWhileSolving,
    setEgress(e: Egress | null) {
      egress = e
    },
    search: (q = 'sintel') =>
      fetch(`${site.origin}/search?q=${q}`, { headers: { 'user-agent': 'highsea' } }),
  }
}

const failure = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return e as IndexerError
  }
  throw new Error('it didn’t fail')
}

describe('the solver', () => {
  test('a site that shows no challenge never starts the browser', async () => {
    const t = await setup({ mode: 'managed' })
    t.site.setMode('managed')
    // the fake site challenges every first request; a plain page elsewhere doesn't
    const res = await t.fetch(`${t.site.origin}/__pass?next=/`, { redirect: 'manual' })
    expect(res.status).toBe(302)
    expect(t.fake.launches.length).toBe(0)
  })

  test('passes a managed challenge, then the engine’s own fetch carries the clearance', async () => {
    const t = await setup({ mode: 'managed' })
    const first = await t.search()
    expect(first.status).toBe(200)
    expect(await first.text()).toContain('Sintel')
    expect(t.fake.launches.length).toBe(1)
    expect(t.solveRequests()).toBe(1)
    // the clearance is kept sealed: the cookie's value never sits in the database in the clear
    const rows = t.db.select().from(schema.indexerClearances).all()
    expect(rows.length).toBe(1)
    expect(rows[0]?.egress).toBe('direct')
    expect(rows[0]?.data).not.toContain(FAKE_CLEARANCE)
    // the next search is the engine's own request, the browser not used again
    const passes = t.site.hits.passes
    const second = await t.search('big buck bunny')
    expect(second.status).toBe(200)
    expect(t.site.hits.passes).toBe(passes)
    expect(t.solver.clearance(t.site.origin)?.userAgent).toBe(FAKE_BROWSER_UA)
    // nothing the log keeps carries the cookie
    expect(JSON.stringify(t.logs.entries())).not.toContain(FAKE_CLEARANCE)
  }, 20_000)

  test('clicks the widget’s frame when the challenge waits for it', async () => {
    const t = await setup({ mode: 'click' })
    const res = await t.search()
    expect(res.status).toBe(200)
    const line = t.logs.entries().find((e) => e.message === 'a browser check')
    expect(line?.fields?.clicks).toBeGreaterThanOrEqual(1)
  }, 20_000)

  test('a site that challenges the engine’s fetch again goes through the browser (the second way)', async () => {
    const t = await setup({ mode: 'strict' })
    const res = await t.search()
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('Sintel')
    expect(t.solver.clearance(t.site.origin)?.way).toBe('browser')
    // the next search is the browser's, with no new solve
    const passes = t.site.hits.passes
    const again = await t.search('big buck bunny')
    expect(await again.text()).toContain('Sintel')
    expect(t.site.hits.passes).toBe(passes)
  }, 20_000)

  test('a captcha fails at once, without starting the browser', async () => {
    const t = await setup({ mode: 'captcha' })
    const e = await failure(t.search())
    expect(e.kind).toBe('challenge')
    expect(e.challenge).toBe('captcha')
    expect(e.atOnce).toBe(true)
    expect(e.message).toContain('an hCaptcha')
    expect(t.fake.launches.length).toBe(0)
  })

  test('a refusal is one, not a challenge to solve', async () => {
    const t = await setup({ mode: 'block' })
    const e = await failure(t.search())
    expect(e.challenge).toBe('block')
    expect(t.fake.launches.length).toBe(0)
  })

  test('a challenge that never passes stops the browser at the limit, and a second try waits 10 minutes', async () => {
    const t = await setup({ mode: 'loop', limitMs: 1500 })
    const e = await failure(t.search())
    expect(e.kind).toBe('challenge')
    expect(e.atOnce).toBe(false)
    expect(t.fake.running()).toBe(0)
    const soon = await failure(t.search())
    expect(soon.message).toContain('at most once every 10 minutes')
    expect(t.fake.launches.length).toBe(1)
    t.clock.advance(10 * 60_000)
    t.site.setMode('managed')
    expect((await t.search()).status).toBe(200)
  }, 20_000)

  test('a clearance from another way out is dropped', async () => {
    const t = await setup({ mode: 'managed' })
    expect((await t.search()).status).toBe(200)
    expect(t.solver.clearance(t.site.origin)).not.toBeNull()
    t.setEgress({ id: 'vpn:10.2.0.2' })
    expect(t.solver.clearance(t.site.origin)).toBeNull()
    expect(t.db.select().from(schema.indexerClearances).all().length).toBe(0)
  }, 20_000)

  test('while the VPN meant for indexers is down, the browser waits too', async () => {
    const t = await setup({ mode: 'managed' })
    t.setEgress(null)
    const e = await failure(t.search())
    expect(e.kind).toBe('unavailable')
    expect(t.fake.launches.length).toBe(0)
  })

  test('where it can’t run, it says why and never starts', async () => {
    const t = await setup({ unavailable: 'its browser isn’t installed here' })
    const e = await failure(t.search())
    expect(e.message).toContain('its browser isn’t installed here')
    expect(t.solver.state()).toEqual({
      state: 'unavailable',
      reason: 'its browser isn’t installed here',
    })
    expect(t.fake.launches.length).toBe(0)
  })

  test('tries Chromium’s sandbox first and goes on without it where it can’t start', async () => {
    const t = await setup({ behaviour: 'needs-no-sandbox' })
    expect((await t.search()).status).toBe(200)
    expect(t.fake.launches.map((l) => l.sandbox)).toEqual([true, false])
    expect(t.solver.state()).toEqual({ state: 'running', sandbox: false })
  }, 30_000)

  test('a kernel with no user namespaces starts the browser without the sandbox, in one launch', async () => {
    const t = await setup({
      behaviour: 'needs-no-sandbox',
      noSandbox: 'this kernel has no user namespaces',
    })
    expect((await t.search()).status).toBe(200)
    expect(t.fake.launches.map((l) => l.sandbox)).toEqual([false])
    expect(
      t.logs.entries().some((e) => e.message.includes('since this kernel has no user namespaces')),
    ).toBe(true)
  }, 30_000)

  test('a kernel that may have them still tries the sandbox first', async () => {
    const t = await setup({ noSandbox: null })
    expect((await t.search()).status).toBe(200)
    expect(t.fake.launches.map((l) => l.sandbox)).toEqual([true])
  }, 30_000)

  test('a stop with a tunnel left half-closed returns promptly and holds no later solve', async () => {
    // HT-142: on the NAS the idle stop waited 16 minutes on three such tunnels
    const up = await startStuckUpstream()
    cleanup.push(up.close)
    const t = await setup({ tunnelTo: up.port })
    expect((await t.search()).status).toBe(200)
    for (let i = 0; i < 50 && up.connections() === 0; i++) await Bun.sleep(20)
    expect(up.connections()).toBe(1)
    const started = Date.now()
    // the stop goes first in the solver's queue, the next solve behind it
    const stopping = t.solver.stop()
    t.solver.forget(t.site.origin)
    t.clock.advance(11 * 60_000)
    const next = await t.search('again')
    await stopping
    expect(next.status).toBe(200)
    expect(t.fake.launches.length).toBe(2)
    expect(Date.now() - started).toBeLessThan(5000)
  }, 20_000)

  test('two searches at once share one solve', async () => {
    const t = await setup({ mode: 'managed' })
    const [a, b] = await Promise.all([t.search('a'), t.search('b')])
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(t.solveRequests()).toBe(1)
    expect(t.fake.launches.length).toBe(1)
  }, 20_000)

  test('says where a site’s check stands: solving, then cleared, and nothing for another way out', async () => {
    const t = await setup({ mode: 'managed' })
    expect(t.solver.status(t.site.origin)).toBeNull()
    expect((await t.search()).status).toBe(200)
    expect(t.statusWhileSolving()).toBe('solving')
    expect(t.solver.status(t.site.origin)).toBe('cleared')
    // reading it keeps the clearance: status only reads
    t.setEgress({ id: 'vpn:10.2.0.2' })
    expect(t.solver.status(t.site.origin)).toBeNull()
    t.setEgress({ id: 'direct' })
    expect(t.solver.status(t.site.origin)).toBe('cleared')
  }, 20_000)

  test('with browser checks turned off, a challenge page says so and the browser never starts', async () => {
    let on = false
    const t = await setup({ mode: 'managed', enabled: () => on })
    const e = await failure(t.search())
    expect(e.kind).toBe('challenge')
    expect(e.challenge).toBe('page')
    expect(e.message).toBe(
      'The site showed a Cloudflare challenge page, which highsea can’t pass with browser checks turned off in Settings › General.',
    )
    expect(t.fake.launches.length).toBe(0)
    // a captcha is still a captcha
    t.site.setMode('captcha')
    expect((await failure(t.search())).challenge).toBe('captcha')
    // turned on again, the next search passes it
    on = true
    t.site.setMode('managed')
    expect((await t.search()).status).toBe(200)
    expect(t.fake.launches.length).toBe(1)
  }, 20_000)

  test('stops the browser on the server’s stop', async () => {
    const t = await setup({ mode: 'managed' })
    await t.search()
    expect(t.fake.running()).toBe(1)
    await t.solver.stop()
    expect(t.fake.running()).toBe(0)
  }, 20_000)
})
