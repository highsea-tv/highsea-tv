// SPDX-License-Identifier: AGPL-3.0-only
// X0's proof only (docs/plans/indexer-challenges.md), never imported by the server; X1 replaces it.
//
// The pure parts of the proof: is this a challenge, is it passed, what did the search find, and
// which of the browser's request headers the engine sends again. Tested offline
// (detect.test.ts).

/**
 * Cloudflare's challenge page carries `cf-mitigated: challenge` on every kind
 * (https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/).
 */
export function isChallengeAnswer(headers: { get(name: string): string | null }): boolean {
  return headers.get('cf-mitigated')?.toLowerCase() === 'challenge'
}

/**
 * The challenge page's title while it waits, in English. FlareSolverr (MIT) waits on the same
 * title (`CHALLENGE_TITLES` in its src/flaresolverr_service.py); Byparr's v3.0.2 notes that a title
 * alone breaks on a translated page, so the proof launches the browser with `--lang=en-US` and
 * also asks for the clearance cookie and a document that isn't challenged.
 */
const CHALLENGE_TITLES = ['just a moment...', 'just a moment…', 'attention required! | cloudflare']

export function isChallengeTitle(title: string): boolean {
  return CHALLENGE_TITLES.includes(title.trim().toLowerCase())
}

export type SolveSignals = {
  title: string
  /** The last main-document answer the browser received. */
  documentStatus: number | null
  documentChallenged: boolean
  hasClearance: boolean
}

/** Passed: the clearance is set, the page isn't the challenge's, and the last document wasn't. */
export function isPassed(s: SolveSignals): boolean {
  return (
    s.hasClearance &&
    !isChallengeTitle(s.title) &&
    !s.documentChallenged &&
    s.documentStatus !== null &&
    s.documentStatus < 400
  )
}

export type Result = { name: string; path: string }

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
}

/**
 * 1337x's search page lists each release in a `td.coll-1.name` cell whose second link is the
 * release's own page (its magnet is only on that page: F3's details-page step).
 */
export function parse1337xSearch(html: string): Result[] {
  const out: Result[] = []
  const cell = /<td class="coll-1 name">([\s\S]*?)<\/td>/g
  for (const m of html.matchAll(cell)) {
    const link = /<a href="(\/torrent\/[^"]+)"[^>]*>([^<]+)<\/a>/.exec(m[1] ?? '')
    if (!link?.[1] || !link[2]) continue
    out.push({ path: link[1], name: link[2].replace(/&[a-z#0-9]+;/g, (e) => ENTITIES[e] ?? e) })
  }
  return out
}

/**
 * The order Chromium 156 sends a navigation's headers in, read by `proof.ts headers` from a server
 * on loopback (the protocol can't say: its Network.Headers is an object, and Chromium sorts it).
 * The client hints a site asks for (`sec-ch-ua-arch` and the rest) follow the three it always
 * sends.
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
 * The browser's own navigation headers, to send again from the engine's `fetch` in Chrome's order
 * (answer 10). Left out: HTTP/2 pseudo-headers, `host`, `connection` and `content-length` (fetch
 * sets them), `cookie` (set from the solve's cookies), `accept-encoding` (fetch sets what it can
 * decode), and what only a form's POST carries (`content-type`, `origin`, `cache-control`).
 */
const DROPPED = new Set([
  'host',
  'connection',
  'cookie',
  'content-length',
  'accept-encoding',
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

export function replayHeaders(sent: ReadonlyArray<readonly [string, string]>): [string, string][] {
  return sent
    .map(([k, v]): [string, string] => [k.toLowerCase(), v])
    .filter(([k]) => !k.startsWith(':') && !DROPPED.has(k))
    .sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === 2.5 ? a.localeCompare(b) : 0))
}

/** A `cookie` header from the cookies the solve set for the site, never logged. */
export function cookieHeader(cookies: ReadonlyArray<{ name: string; value: string }>): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ')
}

/** The page's `<title>`, to tell a result page from another page without logging the body. */
export function pageTitle(html: string): string | null {
  return /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? null
}

/** Parses a `sec-ch-ua` value (`"Chromium";v="156", "Not-A.Brand";v="24"`) into brands. */
export function parseBrands(secChUa: string): { brand: string; version: string }[] {
  return [...secChUa.matchAll(/"([^"]+)";v="([^"]+)"/g)].map((m) => ({
    brand: m[1] ?? '',
    version: m[2] ?? '',
  }))
}
