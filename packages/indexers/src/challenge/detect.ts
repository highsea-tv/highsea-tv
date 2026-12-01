// SPDX-License-Identifier: AGPL-3.0-only
// What a browser check looks like, from the catalog's markers (`challenges`, ADR 0071): is this
// answer a challenge page, a captcha that waits for a person, or a refusal; is a solve finished; and
// which of the browser's request headers the engine sends again. Pure, so the engine, the solver
// and `catalog:verify` share it, and it's tested offline.
import type { ChallengeMarkers } from '@highsea-tv/schemas/challenges'

type HeaderBag = { get(name: string): string | null }

const has = (haystack: string, needle: string) =>
  haystack.toLowerCase().includes(needle.toLowerCase())

/** What an answer turned out to be. `service` and `name` are for people: "Cloudflare", "an hCaptcha". */
export type Found =
  | { kind: 'page'; service: string; markers: ChallengeMarkers }
  | { kind: 'captcha'; name: string }
  | { kind: 'block'; service: string }

/** The service whose challenge-page header the answer carries, or null. */
export function challengeHeader(
  headers: HeaderBag,
  markers: readonly ChallengeMarkers[],
): ChallengeMarkers | null {
  for (const m of markers)
    for (const h of m.detect.headers)
      if (headers.get(h.name)?.toLowerCase() === h.value.toLowerCase()) return m
  return null
}

/** The page's `<title>`, without logging the body. */
export function pageTitle(html: string): string | null {
  return /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? null
}

const titleIs = (title: string | null, titles: readonly string[]) =>
  title !== null && titles.some((t) => t.toLowerCase() === title.trim().toLowerCase())

/**
 * What kind of browser check an answer is, or null. A challenge page is told by its header (every
 * kind of Cloudflare challenge page carries `cf-mitigated: challenge`,
 * https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/),
 * or by its title together with its script or an element of its own (a title alone breaks on a
 * translated page, Byparr's v3.0.2). A refusal (error 1020) is a block, not a challenge. A captcha
 * is named only where the answer is an error or a challenge already (or `anyPage` asks): a site's
 * own page may carry a widget beside its results.
 */
export function challengeOf(
  status: number,
  headers: HeaderBag,
  body: string,
  markers: readonly ChallengeMarkers[],
  /** `anyPage`: name a captcha on any page, as `catalog:verify` does for a site's search page. */
  options: { anyPage?: boolean } = {},
): Found | null {
  const byHeader = challengeHeader(headers, markers)
  const html = /html/i.test(headers.get('content-type') ?? '') || /^\s*</.test(body)
  if (!byHeader && !html) return null
  const head = body.slice(0, 200_000).toLowerCase()
  const title = pageTitle(body.slice(0, 20_000))
  for (const m of markers) {
    if (m.blocks.texts.some((t) => has(head, t)) || titleIs(title, m.blocks.titles))
      return { kind: 'block', service: m.name }
  }
  if (status >= 400 || byHeader || options.anyPage)
    for (const m of markers)
      for (const c of m.captchas)
        // a challenge page loads the service's own widget; that's the page, not a site's captcha
        if (has(head, c.pattern) && !(byHeader === m && m.click && has(c.pattern, m.click.frame)))
          return { kind: 'captcha', name: c.name }
  if (byHeader) return { kind: 'page', service: byHeader.name, markers: byHeader }
  for (const m of markers) {
    if (!titleIs(title, m.detect.titles)) continue
    if (
      m.detect.scripts.some((s) => has(head, s)) ||
      m.detect.elementIds.some((id) => has(head, `id="${id}"`))
    )
      return { kind: 'page', service: m.name, markers: m }
  }
  return null
}

/** What the browser shows while a solve runs, read over the protocol each poll. */
export type SolveSignals = {
  title: string
  /** The last main-document answer the browser received. */
  documentStatus: number | null
  documentChallenged: boolean
  /** Whether the first of the markers' clearance cookies is set for the site. */
  hasClearance: boolean
}

/** Passed: the clearance is set, the page isn't the challenge's, and the last document wasn't. */
export function isPassed(s: SolveSignals, markers: ChallengeMarkers): boolean {
  return (
    s.hasClearance &&
    !titleIs(s.title, markers.detect.titles) &&
    !s.documentChallenged &&
    s.documentStatus !== null &&
    s.documentStatus < 400
  )
}

/**
 * The order Chromium 156 sends a navigation's headers in, read in X0 from a server on loopback (the
 * protocol can't say: its Network.Headers is an object, and Chromium sorts it). The client hints a
 * site asks for (`sec-ch-ua-arch` and the rest) follow the three it always sends.
 */
export const CHROME_NAVIGATION_ORDER = [
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'upgrade-insecure-requests',
  'user-agent',
  'accept',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-user',
  'sec-fetch-dest',
  'referer',
  'accept-language',
  'priority',
]

/**
 * Left out of the headers sent again: HTTP/2 pseudo-headers, `host`, `connection` and
 * `content-length` (fetch sets them), `cookie` (set from the solve's cookies), `accept-encoding`
 * (fetch sets what it can decode), `referer` (it names the page the solve was on), and what only a
 * form's POST carries (`content-type`, `origin`, `cache-control`), which X0 found turned 1337x's
 * search into an empty one.
 */
const DROPPED = new Set([
  'host',
  'connection',
  'cookie',
  'content-length',
  'accept-encoding',
  'referer',
  'content-type',
  'origin',
  'cache-control',
])

function rank(name: string): number {
  const i = CHROME_NAVIGATION_ORDER.indexOf(name)
  if (i >= 0) return i
  // a hint the site asked for goes after sec-ch-ua-platform, before upgrade-insecure-requests
  if (name.startsWith('sec-ch-ua-')) return 2.5
  return CHROME_NAVIGATION_ORDER.length
}

/** The browser's own navigation headers, kept to send again from the engine, in Chrome's order. */
export function replayHeaders(sent: ReadonlyArray<readonly [string, string]>): [string, string][] {
  return sent
    .map(([k, v]): [string, string] => [k.toLowerCase(), v])
    .filter(([k]) => !k.startsWith(':') && !DROPPED.has(k))
    .sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === 2.5 ? a.localeCompare(b) : 0))
}

export type Cookie = { name: string; value: string; domain: string; expires: number }

/** Whether a cookie the browser holds goes to `host` (RFC 6265 § 5.1.3, domain matching). */
export function cookieFor(cookie: Pick<Cookie, 'domain'>, host: string): boolean {
  const domain = cookie.domain.replace(/^\./, '').toLowerCase()
  const h = host.toLowerCase()
  return h === domain || h.endsWith(`.${domain}`)
}

/** A `cookie` header from the solve's cookies, joined to one the request already had. */
export function cookieHeader(
  cookies: ReadonlyArray<Pick<Cookie, 'name' | 'value'>>,
  existing: string | null = null,
): string {
  const names = new Set(cookies.map((c) => c.name))
  const kept = (existing ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !names.has(p.split('=')[0] as string))
  return [...kept, ...cookies.map((c) => `${c.name}=${c.value}`)].join('; ')
}
