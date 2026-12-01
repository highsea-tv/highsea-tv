// SPDX-License-Identifier: AGPL-3.0-only
// The browser check solver (ADR 0071; docs/plans/indexer-challenges.md › X1): one browser for the
// server, started at the first challenge and stopped after 5 idle minutes (answer 5), one solve at a
// time, at most one solve per site every 10 minutes, 60 seconds for each before the browser is
// killed. What a solve earns is kept per site and way out, sealed in the database (answer 9), and
// sent with every later request to that site until the site challenges again: X0 measured a
// clearance on 1337x lasting 220 to 240 minutes, and the cookie's own year-long expiry says nothing
// about it, so highsea solves again on a challenge, never on a timer.
import type { Clock, Logger, Sealer } from '@highsea-tv/core'
import type { Db } from '@highsea-tv/db'
import { schema } from '@highsea-tv/db'
import type { ChallengeMarkers } from '@highsea-tv/schemas/challenges'
import { and, eq, ne } from 'drizzle-orm'
import { IndexerError } from '../http.ts'
import type { Launcher, Started } from './browser.ts'
import { Cdp } from './cdp.ts'
import { challengeCopy } from './copy.ts'
import type { Cookie } from './detect.ts'
import { type BrowserProxy, type Egress, startProxy } from './proxy.ts'
import { type Browsed, browse, openPage, type Page, solve } from './solve.ts'

const { indexerClearances } = schema

/** How long a stop waits for the browser's proxy to close (HT-142). */
const PROXY_CLOSE_MS = 5000

/** A clearance as the engine uses it. Never logged, never in the API. */
export type Clearance = {
  origin: string
  egress: string
  /** The markers' id the solve passed (`cloudflare`). */
  service: string
  cookies: Pick<Cookie, 'name' | 'value' | 'domain'>[]
  userAgent: string
  headers: [string, string][]
  /** `fetch`: the engine's own requests carry it; `browser`: the browser fetches that site's pages. */
  way: 'fetch' | 'browser'
  earnedAt: number
  expiresAt: number | null
}

type Sealed = Pick<Clearance, 'service' | 'cookies' | 'userAgent' | 'headers' | 'way'>

export type SolverDeps = {
  db: Db
  sealer: Sealer
  logger: Logger
  clock: Clock
  launcher: Launcher
  /** The catalog's markers, the newest installed (the `challenges` kind). */
  markers(): readonly ChallengeMarkers[]
  /** The way out indexer searches take now, or null while it's down (the VPN meant but not up). */
  egress(): Egress | null
  /** Tests and the end-to-end run only: what the browser's proxy lets it reach (`ProxyOptions`). */
  permit?: (address: string, port: number) => boolean
  /** The idle stop, 5 minutes (answer 5). */
  idleMs?: number
  /** One solve's limit, 60 seconds (the plan's What they converge on, 6). */
  limitMs?: number
  /** The least time between two solves of one site, 10 minutes (How often the browser runs). */
  minGapMs?: number
}

/** What the solver says of itself, for the log and System's health checks. */
export type SolverState =
  | { state: 'unknown' }
  | { state: 'unavailable'; reason: string }
  | { state: 'idle'; sandbox: boolean | null }
  | { state: 'running'; sandbox: boolean }

type Running = { started: Started; cdp: Cdp; page: Page; proxy: BrowserProxy; sandbox: boolean }

export function createSolver(deps: SolverDeps) {
  const log = deps.logger.child('browser-checks')
  const idleMs = deps.idleMs ?? 5 * 60_000
  const limitMs = deps.limitMs ?? 60_000
  const minGapMs = deps.minGapMs ?? 10 * 60_000
  const now = () => deps.clock.now()

  let unavailable: string | null | undefined
  /** Whether Chromium's own sandbox starts here; learned at the first launch. */
  let sandboxWorks: boolean | null = null
  let running: Running | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  /** The hosts the browser may reach during the current solve or page. */
  let allowed = new Set<string>()
  /** One at a time: every use of the browser waits on the one before. */
  let queue: Promise<unknown> = Promise.resolve()
  /** A solve per origin already running, which a second request joins. */
  const inFlight = new Map<string, Promise<Clearance>>()
  /** When each origin was last tried, passed or not. */
  const lastTry = new Map<string, number>()
  const cache = new Map<string, Clearance | null>()

  const key = (origin: string, egress: string) => `${egress} ${origin}`

  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  // ------------------------------------------------------------------ the clearances

  function read(origin: string, egress: string): Clearance | null {
    const k = key(origin, egress)
    if (cache.has(k)) return cache.get(k) ?? null
    const row = deps.db
      .select()
      .from(indexerClearances)
      .where(and(eq(indexerClearances.origin, origin), eq(indexerClearances.egress, egress)))
      .get()
    let found: Clearance | null = null
    if (row)
      try {
        const data = JSON.parse(deps.sealer.open(row.data)) as Sealed
        found = { origin, egress, ...data, earnedAt: row.earnedAt, expiresAt: row.expiresAt }
      } catch {
        // sealed with a key that's gone (a restored backup): it's only a clearance, solve again
        found = null
      }
    cache.set(k, found)
    return found
  }

  function write(c: Clearance): void {
    const data = deps.sealer.seal(
      JSON.stringify({
        service: c.service,
        cookies: c.cookies,
        userAgent: c.userAgent,
        headers: c.headers,
        way: c.way,
      } satisfies Sealed),
    )
    const values = { data, earnedAt: c.earnedAt, expiresAt: c.expiresAt }
    deps.db
      .insert(indexerClearances)
      .values({ origin: c.origin, egress: c.egress, ...values })
      .onConflictDoUpdate({
        target: [indexerClearances.origin, indexerClearances.egress],
        set: values,
      })
      .run()
    cache.set(key(c.origin, c.egress), c)
  }

  function drop(origin: string, egress: string): void {
    deps.db
      .delete(indexerClearances)
      .where(and(eq(indexerClearances.origin, origin), eq(indexerClearances.egress, egress)))
      .run()
    cache.set(key(origin, egress), null)
  }

  // ------------------------------------------------------------------ the browser

  function armIdle(): void {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      void exclusive(() => stopBrowser('idle'))
    }, idleMs)
    // the idle stop never keeps the process alive by itself
    ;(idleTimer as { unref?: () => void }).unref?.()
  }

  async function stopBrowser(why: 'idle' | 'limit' | 'failed' | 'stop'): Promise<void> {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    const r = running
    running = null
    if (!r) return
    try {
      if (!r.cdp.isClosed)
        await Promise.race([
          r.cdp.send('Browser.close'),
          new Promise((res) => setTimeout(res, 3000)),
        ])
    } catch {}
    await r.started.stop()
    // bounded: this runs in the solver's queue, and a solve waiting behind it must not wait on a
    // stuck tunnel (HT-142: the NAS's idle stop finished 16 minutes late); the proxy destroys its
    // sockets itself, so this only guards against what nobody has seen yet
    let timer: ReturnType<typeof setTimeout> | undefined
    const closed = await Promise.race([
      r.proxy.close().then(() => true),
      new Promise<boolean>((res) => {
        timer = setTimeout(() => res(false), PROXY_CLOSE_MS)
      }),
    ])
    clearTimeout(timer)
    if (!closed) log.warn('the browser’s proxy didn’t close in time', { ms: PROXY_CLOSE_MS })
    log.info('stopped the browser', { why, refused: r.proxy.refused().length })
  }

  async function launchOnce(proxy: BrowserProxy, sandbox: boolean): Promise<Running | null> {
    const started = await deps.launcher.launch({ proxyPort: proxy.port, sandbox })
    const cdp = new Cdp(started.toBrowser, started.fromBrowser)
    const answered = await Promise.race([
      cdp.send('Browser.getVersion').then(
        () => true,
        () => false,
      ),
      new Promise<boolean>((res) => setTimeout(() => res(false), 15_000)),
    ])
    if (!answered) {
      log.info('the browser didn’t answer', { sandbox, said: started.stderr().slice(-400) })
      await started.stop()
      return null
    }
    const page = await openPage(cdp)
    return { started, cdp, page, proxy, sandbox }
  }

  /** The running browser, started if need be: with Chromium's sandbox where it starts, else without. */
  async function browser(service: string): Promise<Running> {
    if (running && !running.cdp.isClosed) return running
    if (running) await stopBrowser('failed')
    const proxy = await startProxy({
      allowed: () => allowed,
      egress: deps.egress,
      logger: deps.logger,
      ...(deps.permit ? { permit: deps.permit } : {}),
    })
    try {
      // a kernel with no user namespaces can't start the sandbox: no launch is spent finding out
      const noSandbox = sandboxWorks === null ? await deps.launcher.noSandbox?.() : null
      const tries = sandboxWorks !== null ? [sandboxWorks] : noSandbox ? [false] : [true, false]
      for (const sandbox of tries) {
        const r = await launchOnce(proxy, sandbox)
        if (!r) continue
        if (sandboxWorks === null) {
          // remembered for the life of the process: every later launch starts the way that worked
          sandboxWorks = sandbox
          // X0: under Docker's default seccomp profile the namespace sandbox can't start
          log.info(
            sandbox
              ? 'the browser runs with Chromium’s sandbox'
              : noSandbox
                ? `the browser runs without Chromium’s sandbox, since ${noSandbox}; its own user and proxy contain it`
                : 'the browser runs without Chromium’s sandbox, which this container doesn’t allow; its own user and proxy contain it',
          )
        }
        running = r
        return r
      }
    } catch (e) {
      log.warn('the browser didn’t start', { error: (e as Error).message })
    }
    await proxy.close()
    throw new IndexerError('challenge', challengeCopy.browserFailed(service), null, 'page')
  }

  /** Why the solver can't run on this server, or null; asked once. */
  async function reason(): Promise<string | null> {
    if (unavailable === undefined) {
      unavailable = await deps.launcher.unavailable()
      if (unavailable)
        log.info('browser checks can’t be passed on this server', { why: unavailable })
    }
    return unavailable
  }

  // ------------------------------------------------------------------ solving

  async function solveNow(
    origin: string,
    url: string,
    markers: ChallengeMarkers,
    egress: Egress,
  ): Promise<Clearance> {
    const r = await browser(markers.name)
    const host = new URL(origin).hostname.toLowerCase()
    allowed = new Set([host, ...markers.hosts])
    const result = await solve(r.cdp, r.page, url, markers, limitMs).catch(() => null)
    allowed = new Set()
    if (!result) {
      await stopBrowser('failed')
      throw new IndexerError('challenge', challengeCopy.browserFailed(markers.name), null, 'page')
    }
    log.info('a browser check', {
      site: host,
      passed: result.passed,
      ms: result.ms,
      clicks: result.clicks,
      ...(result.passed ? {} : { why: result.why }),
    })
    if (!result.passed) {
      // past the limit, the browser is killed with everything it started (the plan's Its lifetime)
      if (result.why === 'timeout') await stopBrowser('limit')
      else armIdle()
      if (result.why === 'captcha')
        throw new IndexerError(
          'challenge',
          challengeCopy.captcha(result.captcha ?? 'a captcha'),
          null,
          'captcha',
        )
      throw new IndexerError('challenge', challengeCopy.failed(markers.name), null, 'page')
    }
    armIdle()
    const clearance: Clearance = {
      origin,
      egress: egress.id,
      service: markers.id,
      cookies: result.earned.cookies.map(({ name, value, domain }) => ({ name, value, domain })),
      userAgent: result.earned.userAgent,
      headers: result.earned.headers,
      way: 'fetch',
      earnedAt: now(),
      expiresAt: result.earned.expiresAt,
    }
    write(clearance)
    return clearance
  }

  return {
    /** The catalog's markers, the newest installed. */
    markers: deps.markers,

    state(): SolverState {
      if (unavailable) return { state: 'unavailable', reason: unavailable }
      if (running) return { state: 'running', sandbox: running.sandbox }
      if (unavailable === null) return { state: 'idle', sandbox: sandboxWorks }
      return { state: 'unknown' }
    },

    /**
     * The clearance for a site from the way out searches take now, or null. One earned another way
     * (before the VPN went up or down) is dropped: a clearance from one address is no good from
     * another (Cloudflare's How challenges work › Limitations).
     */
    clearance(origin: string): Clearance | null {
      const egress = deps.egress()
      if (!egress) return null
      deps.db
        .delete(indexerClearances)
        .where(and(eq(indexerClearances.origin, origin), ne(indexerClearances.egress, egress.id)))
        .run()
      for (const k of cache.keys())
        if (k.endsWith(` ${origin}`) && !k.startsWith(`${egress.id} `)) cache.delete(k)
      const c = read(origin, egress.id)
      if (c?.expiresAt && c.expiresAt <= now()) {
        drop(origin, egress.id)
        return null
      }
      return c
    },

    /**
     * Passes the challenge `url` showed, for its site, or joins a solve of that site already
     * running. `beforeSolve` waits the indexer's rate limit: a solve counts as one request. Throws
     * an `IndexerError` of kind `challenge` saying why when it can't.
     */
    async pass(url: string, markers: ChallengeMarkers, beforeSolve: () => Promise<void>) {
      const origin = new URL(url).origin
      const running = inFlight.get(origin)
      if (running) return running
      const why = await reason()
      if (why)
        throw new IndexerError(
          'challenge',
          challengeCopy.unavailable(markers.name, why),
          null,
          'page',
        )
      const egress = deps.egress()
      if (!egress) throw new IndexerError('unavailable', challengeCopy.noWayOut)
      const last = lastTry.get(origin)
      if (last !== undefined && now() - last < minGapMs)
        throw new IndexerError('challenge', challengeCopy.tooSoon(markers.name), null, 'page')
      const work = (async () => {
        // a turn first, so the solve is in flight, and `status` says so, before its rate limit
        await Promise.resolve()
        await beforeSolve()
        lastTry.set(origin, now())
        drop(origin, egress.id)
        return exclusive(() => solveNow(origin, url, markers, egress))
      })()
      inFlight.set(origin, work)
      try {
        return await work
      } finally {
        inFlight.delete(origin)
      }
    },

    /** From now on that site's pages are fetched by the browser itself (answer 10). */
    throughBrowser(c: Clearance): Clearance {
      const next = { ...c, way: 'browser' as const }
      write(next)
      log.info('a site’s searches go through the browser', { site: new URL(c.origin).hostname })
      return next
    },

    /**
     * Where a site's check stands, for A9 (indexer-challenges.md › What the admin shows): a solve
     * of it running now, or a clearance held from the way out searches take now. Reads only: an
     * expired or other-way clearance is left for `clearance` to drop.
     */
    status(origin: string): 'solving' | 'cleared' | null {
      if (inFlight.has(origin)) return 'solving'
      const egress = deps.egress()
      if (!egress) return null
      const c = read(origin, egress.id)
      if (!c || (c.expiresAt && c.expiresAt <= now())) return null
      return 'cleared'
    },

    /** Forgets a site's clearance: the site challenged it. */
    forget(origin: string): void {
      const egress = deps.egress()
      if (egress) drop(origin, egress.id)
    },

    /** The second way: the browser fetches `url` itself, with what its earlier solve earned. */
    async browse(url: string, markers: ChallengeMarkers): Promise<Browsed> {
      const why = await reason()
      if (why)
        throw new IndexerError(
          'challenge',
          challengeCopy.unavailable(markers.name, why),
          null,
          'page',
        )
      return exclusive(async () => {
        const r = await browser(markers.name)
        allowed = new Set([new URL(url).hostname.toLowerCase(), ...markers.hosts])
        try {
          return await browse(r.cdp, r.page, url, limitMs)
        } catch {
          await stopBrowser('failed')
          throw new IndexerError(
            'challenge',
            challengeCopy.browserFailed(markers.name),
            null,
            'page',
          )
        } finally {
          allowed = new Set()
          if (running) armIdle()
        }
      })
    },

    /** Stops the browser, for the server's shutdown. */
    stop(): Promise<void> {
      return exclusive(() => stopBrowser('stop'))
    },
  }
}

export type Solver = ReturnType<typeof createSolver>
