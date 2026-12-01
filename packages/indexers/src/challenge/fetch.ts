// SPDX-License-Identifier: AGPL-3.0-only
// The engine's fetch, passing browser checks (ADR 0071; docs/plans/indexer-challenges.md, answer
// 10). The engine's own request always goes first: a site that shows no challenge never starts the
// browser. With a clearance for the site from the way out searches take now, the request carries
// its cookies, the browser's exact user agent and the browser's navigation headers in Chrome's
// order (X0: on 1337x the clearance is bound to the cookie and the user agent; the order is kept
// for sites that check it). On a challenge page the solver passes it, and the request is sent once
// more. If the site challenges that again, straight after a solve, that site's GET requests are
// fetched by the browser itself from then on (the second way), until its clearance is dropped.
import type { Fetch } from '@highsea-tv/core'
import { IndexerError } from '../http.ts'
import { challengeCopy } from './copy.ts'
import { challengeOf, cookieHeader, type Found } from './detect.ts'
import type { Clearance, Solver } from './solver.ts'

export type PassingOptions = {
  fetch: Fetch
  solver: Solver
  /** Waits the indexer's rate limit: a solve counts as one request against it. */
  beforeSolve: () => Promise<void>
  /**
   * Settings' "Pass browser checks" (the plan's answer 7), on unless it says otherwise. Off, a
   * challenge page is named as one the owner turned off, and the browser never starts.
   */
  enabled?: () => boolean
  /**
   * Wraps every wait on the browser (a solve with its launch and its turn in the solver's queue, or
   * a page the browser fetches): the search's own timer stops for it, since the solver has its own
   * limits (HT-142). By default it only runs the work.
   */
  browserTime?: <T>(work: () => Promise<T>) => Promise<T>
}

/** The request's headers with the clearance's, the browser's first and in Chrome's order. */
export function withClearance(given: RequestInit['headers'], c: Clearance, host: string): Headers {
  const own = new Headers(given)
  const out = new Headers()
  for (const [name, value] of c.headers) {
    if (name === 'user-agent') out.set(name, c.userAgent)
    // a header the engine sets itself (a definition's, a Torznab `accept`) keeps its value
    else out.set(name, own.get(name) ?? value)
  }
  if (!out.has('user-agent')) out.set('user-agent', c.userAgent)
  for (const [name, value] of own) if (!out.has(name) && name !== 'cookie') out.set(name, value)
  const cookies = c.cookies.filter((k) => {
    const d = k.domain.replace(/^\./, '').toLowerCase()
    return host === d || host.endsWith(`.${d}`)
  })
  if (cookies.length) out.set('cookie', cookieHeader(cookies, own.get('cookie')))
  else if (own.has('cookie')) out.set('cookie', own.get('cookie') as string)
  return out
}

/**
 * What the answer is, read from a copy so the engine still reads the body. Only an answer that
 * could be one is read: an error status, or a challenge header.
 */
async function inspect(res: Response, markers: Parameters<typeof challengeOf>[3]) {
  const flagged = markers.some((m) =>
    m.detect.headers.some((h) => res.headers.get(h.name)?.toLowerCase() === h.value.toLowerCase()),
  )
  if (!flagged && res.status < 400) return null
  let body = ''
  try {
    body = await res.clone().text()
  } catch {
    return null
  }
  return challengeOf(res.status, res.headers, body, markers)
}

function refuse(found: Exclude<Found, { kind: 'page' }>): never {
  if (found.kind === 'captcha')
    throw new IndexerError('challenge', challengeCopy.captcha(found.name), null, 'captcha')
  throw new IndexerError('challenge', challengeCopy.block(found.service), null, 'block')
}

const methodOf = (input: string | URL | Request, init?: RequestInit) =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()

/** A page the browser fetched, as the engine's fetch would have answered. */
function asResponse(b: { status: number; headers: Record<string, string>; body: string }) {
  const headers = new Headers()
  for (const [k, v] of Object.entries(b.headers)) {
    const name = k.toLowerCase()
    // the browser has decoded the body; its length and encoding no longer hold
    if (name === 'content-encoding' || name === 'content-length' || name === 'set-cookie') continue
    // the protocol joins a repeated header's values with a newline
    for (const part of v.split('\n')) if (part) headers.append(name, part)
  }
  return new Response(b.body, { status: b.status || 200, headers })
}

/** The fetch an indexer's requests go through when the server has a solver. */
export function passingFetch(options: PassingOptions): Fetch {
  const { solver } = options
  const browserTime = options.browserTime ?? (<T>(work: () => Promise<T>) => work())
  return async (input, init) => {
    const markers = solver.markers()
    if (!markers.length) return options.fetch(input, init)
    if (options.enabled && !options.enabled()) {
      const res = await options.fetch(input, init)
      const found = await inspect(res, markers)
      if (!found) return res
      if (found.kind !== 'page') refuse(found)
      throw new IndexerError('challenge', challengeCopy.off(found.service), null, 'page')
    }
    const url = new URL(input instanceof Request ? input.url : input.toString())
    const origin = url.origin
    const host = url.hostname.toLowerCase()
    const get = methodOf(input, init) === 'GET'

    const send = (c: Clearance | null, fresh = false) =>
      options.fetch(input, {
        ...init,
        ...(c ? { headers: withClearance(init?.headers, c, host) } : {}),
        // the second try after a solve gets its own time: the first's may be nearly spent
        ...(fresh && init?.signal ? { signal: AbortSignal.timeout(30_000) } : {}),
      })

    const viaBrowser = async (service: Found & { kind: 'page' }) => {
      const page = await browserTime(() => solver.browse(url.href, service.markers))
      const res = asResponse(page)
      const found = await inspect(res, markers)
      if (!found) return res
      // the browser itself was challenged: the clearance is spent, the next search solves again
      solver.forget(origin)
      if (found.kind !== 'page') refuse(found)
      throw new IndexerError('challenge', challengeCopy.failed(found.service), null, 'page')
    }

    let clearance = solver.clearance(origin)
    if (clearance?.way === 'browser' && get) {
      const m = markers.find((k) => k.id === clearance?.service)
      if (m) return viaBrowser({ kind: 'page', service: m.name, markers: m })
    }
    const first = await send(clearance)
    const found = await inspect(first, markers)
    if (!found) return first
    if (found.kind !== 'page') refuse(found)
    // a challenge: whatever clearance was sent no longer holds
    if (clearance) solver.forget(origin)
    // a GET is solved on its own page; anything else on the site's front page
    const solveAt = get ? url.href : `${origin}/`
    clearance = await browserTime(() => solver.pass(solveAt, found.markers, options.beforeSolve))
    const second = await send(clearance, true)
    const again = await inspect(second, markers)
    if (!again) return second
    if (again.kind !== 'page') refuse(again)
    if (!get) throw new IndexerError('challenge', challengeCopy.failed(again.service), null, 'page')
    // challenged again straight after a solve: this site's pages go through the browser (answer 10)
    solver.throughBrowser(clearance)
    return viaBrowser(again)
  }
}
