// SPDX-License-Identifier: AGPL-3.0-only
// Requests to indexers and what can go wrong with them. Every failure becomes an `IndexerError`
// of one kind, because the kind decides what health does next (ADR 0035): credentials fail at
// once, a 429 waits as long as it's told, everything else backs off on the schedule.
import { type Fetch, retryAfterMs } from '@highsea-tv/core'

export type FailureKind =
  /** The indexer refused the credentials. Retrying never helps, so health fails at once. */
  | 'auth'
  /** The indexer asked us to slow down. */
  | 'rate-limited'
  /** A 5xx, or the host can't be reached. */
  | 'unavailable'
  | 'timeout'
  /** The answer isn't what the definition expects: a changed layout, or malformed XML or JSON. */
  | 'parse'
  /** The indexer's settings can't make a request: a missing setting, an address on another host. */
  | 'config'
  /**
   * A browser check stood in the way (ADR 0071): a challenge page highsea couldn't pass, a captcha
   * that waits for a person, or a page that refuses. `IndexerError.challenge` says which.
   */
  | 'challenge'

/**
 * What kind of browser check: a challenge page (passed by the solver when it can), a captcha that
 * needs a person (never tried, so health fails at once, as a refused credential does), or a page
 * that refuses outright (Cloudflare's error 1020).
 */
export type ChallengeKind = 'page' | 'captcha' | 'block'

export class IndexerError extends Error {
  override name = 'IndexerError'
  readonly kind: FailureKind
  /** From `Retry-After`, when the indexer sent one. */
  readonly retryAfterMs: number | null
  /** With kind `challenge`, which kind of check it was. */
  readonly challenge: ChallengeKind | null
  /**
   * With kind `unavailable`, why the address couldn't be reached at all (`unreachableOf`): the
   * engine then tries the definition's next address (ADR 0033).
   */
  readonly unreachable: Unreachable | null
  constructor(
    kind: FailureKind,
    message: string,
    retryAfter: number | null = null,
    challenge: ChallengeKind | null = null,
    unreachable: Unreachable | null = null,
  ) {
    super(message)
    this.kind = kind
    this.retryAfterMs = retryAfter
    this.challenge = challenge
    this.unreachable = unreachable
  }
  /** Retrying won't help: a refused credential, or a captcha that waits for a person. */
  get atOnce(): boolean {
    return this.kind === 'auth' || this.challenge === 'captcha'
  }
}

/**
 * Why an address couldn't be reached at all: the platform's code, and whether the failure is this
 * server's own (`here`: its resolver couldn't answer, or it has no route) rather than the site's.
 */
export type Unreachable = { code: string; here: boolean }

/**
 * The codes that mean an address can't be reached at all, so another of the site's addresses may
 * answer (ADR 0033, 2026-12-02). Node's fetch rejects with a `TypeError` whose `cause` carries the
 * code (undici's Errors doc: "from `error.code` or (for wrapped fetch errors) from
 * `error.cause?.code`", https://github.com/nodejs/undici/blob/main/docs/docs/api/Errors.md);
 * node:http, which the VPN's bound fetch uses, rejects with the code on the error itself.
 *
 * - A refused connection: `ECONNREFUSED` from a connect (not from a lookup, below).
 * - No route: `EHOSTUNREACH`, `ENETUNREACH` (Node's common system errors,
 *   https://nodejs.org/api/errors.html#common-system-errors). Counted as this server's: it can't
 *   tell its own missing route from the site's, so it never says the site moved for it alone.
 * - A TLS failure: the X509 certificate codes (https://nodejs.org/api/tls.html#x509-certificate-error-codes)
 *   and Node's own `ERR_TLS_*` and OpenSSL's `ERR_SSL_*`.
 * - A connection that couldn't be made in time: undici's `UND_ERR_CONNECT_TIMEOUT`, its
 *   `connect.timeout` (10 seconds unless set), which covers only the connection phase. Not
 *   `ETIMEDOUT`, which Node documents as "a connect or send request" failing, nor a headers or
 *   body timeout, nor highsea's own timeout: a site that's up but slow isn't hidden.
 * - A name that couldn't be looked up: any error from a lookup (`syscall` `getaddrinfo`, for
 *   `dns.lookup`, or `query*`, for a `dns.Resolver`, which the VPN's bound fetch asks). Only an
 *   answer that the name has no address is the site's: `ENOTFOUND` ("Domain name not found") and
 *   `ENODATA` ("DNS server returned an answer with no data"), Node's dns error codes
 *   (https://nodejs.org/api/dns.html#error-codes). Every other lookup failure is the resolver's,
 *   this server's: `ECONNREFUSED` ("Could not contact DNS servers"), `ETIMEOUT`, `EREFUSED`,
 *   `ESERVFAIL`, and getaddrinfo's `EAI_AGAIN` ("temporary failure", getaddrinfo(3)). Node warns
 *   that `ENOTFOUND` from `dns.lookup` may also mean the lookup failed in other ways; it's still
 *   read as the name's, the likeliest reading.
 *
 * Never an HTTP status and never a challenge: those are answers, and a site that answers is up.
 */
const CONNECT = new Set([
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_CRL',
  'UNABLE_TO_DECRYPT_CERT_SIGNATURE',
  'UNABLE_TO_DECRYPT_CRL_SIGNATURE',
  'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY',
  'CERT_SIGNATURE_FAILURE',
  'CRL_SIGNATURE_FAILURE',
  'CERT_NOT_YET_VALID',
  'CERT_HAS_EXPIRED',
  'CRL_NOT_YET_VALID',
  'CRL_HAS_EXPIRED',
  'ERROR_IN_CERT_NOT_BEFORE_FIELD',
  'ERROR_IN_CERT_NOT_AFTER_FIELD',
  'ERROR_IN_CRL_LAST_UPDATE_FIELD',
  'ERROR_IN_CRL_NEXT_UPDATE_FIELD',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_CHAIN_TOO_LONG',
  'CERT_REVOKED',
  'INVALID_CA',
  'PATH_LENGTH_EXCEEDED',
  'INVALID_PURPOSE',
  'CERT_UNTRUSTED',
  'CERT_REJECTED',
  'HOSTNAME_MISMATCH',
])
const NO_ROUTE = new Set(['EHOSTUNREACH', 'ENETUNREACH'])
/** A lookup's answer that the name has no address: the site's, not the resolver's. */
const NO_SUCH_NAME = new Set(['ENOTFOUND', 'ENODATA'])
/** getaddrinfo's codes, which come without a `syscall` through some callers. */
const LOOKUP_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN'])

const isLookup = (syscall: unknown) =>
  typeof syscall === 'string' && (syscall === 'getaddrinfo' || syscall.startsWith('query'))

/** Why an address couldn't be reached at all, from the error or its causes; null for anything else. */
export function unreachableOf(e: unknown): Unreachable | null {
  let at: unknown = e
  for (let depth = 0; depth < 4 && at instanceof Error; depth++) {
    const { code, syscall } = at as Error & { code?: unknown; syscall?: unknown }
    if (typeof code === 'string') {
      if (isLookup(syscall) || LOOKUP_CODES.has(code))
        return { code, here: !NO_SUCH_NAME.has(code) }
      if (NO_ROUTE.has(code)) return { code, here: true }
      if (CONNECT.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_'))
        return { code, here: false }
    }
    at = (at as Error & { cause?: unknown }).cause
  }
  return null
}

/** Never shorter than this, so a secret can't be a common word that redaction would mangle. */
const MIN_SECRET_LENGTH = 4

/** Replaces every secret in `text`, and any `apikey=`, `passkey=` or `password=` query value. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text
  for (const s of secrets) {
    if (s.length < MIN_SECRET_LENGTH) continue
    out = out.split(s).join('••••')
    const encoded = encodeURIComponent(s)
    if (encoded !== s) out = out.split(encoded).join('••••')
  }
  return out.replace(/((?:api_?key|passkey|password|token|auth)=)[^&\s"']+/gi, '$1••••')
}

/**
 * Joins a path to the base URL keeping the base's own path, so an indexer at
 * `https://host/prowlarr/1` answers `/api` at `https://host/prowlarr/1/api`. The result must stay
 * on the base's origin: a definition can't send a request, or the credentials, anywhere else.
 */
export function joinUrl(base: string, path: string, query: Record<string, string> = {}): URL {
  let root: URL
  try {
    root = new URL(base)
  } catch {
    throw new IndexerError('config', 'The indexer’s address isn’t a valid URL.')
  }
  if (root.protocol !== 'http:' && root.protocol !== 'https:')
    throw new IndexerError('config', 'The indexer’s address must start with http:// or https://.')
  const trimmed = root.href.replace(/[?#].*$/, '').replace(/\/+$/, '')
  const url = new URL(path === '' ? trimmed : `${trimmed}${path.startsWith('/') ? '' : '/'}${path}`)
  if (url.origin !== root.origin)
    throw new IndexerError('config', 'The definition asked for an address on another host.')
  for (const [k, v] of Object.entries(query)) if (v !== '') url.searchParams.set(k, v)
  return url
}

export type Answer = { status: number; headers: Headers; body: string; url: string; ms: number }

export type RequestOptions = {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  form?: Record<string, string>
  redirect?: 'follow' | 'manual'
  timeoutMs: number
  now: () => number
}

/** Bigger answers are refused: no search result page should come near it. */
const MAX_BODY_BYTES = 10 * 1024 * 1024

/** One request with a timeout, read to text. Throws `IndexerError` for anything but an answer. */
export async function send(fetch: Fetch, url: URL, options: RequestOptions): Promise<Answer> {
  const started = options.now()
  const headers = new Headers({ 'user-agent': 'highsea', ...options.headers })
  let body: string | undefined
  if (options.form) {
    headers.set('content-type', 'application/x-www-form-urlencoded')
    body = new URLSearchParams(options.form).toString()
  }
  let response: Response
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body,
      redirect: options.redirect ?? 'follow',
      // AbortSignal.timeout is the documented way to bound a fetch
      // (https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)
      signal: AbortSignal.timeout(options.timeoutMs),
    })
  } catch (e) {
    // a browser check the solver couldn't pass says so itself (challenge/fetch.ts)
    if (e instanceof IndexerError) throw e
    const err = e as Error
    if (err.name === 'TimeoutError' || err.name === 'AbortError')
      throw new IndexerError(
        'timeout',
        `The indexer didn’t answer within ${Math.round(options.timeoutMs / 1000)} seconds.`,
      )
    // the platform's message can carry the address, and with it a passkey: only its code is kept
    const code = (err as Error & { code?: unknown }).code
    throw new IndexerError(
      'unavailable',
      `Couldn’t reach the indexer${typeof code === 'string' && /^[\w-]{1,40}$/.test(code) ? ` (${code})` : ''}.`,
      null,
      null,
      unreachableOf(err),
    )
  }
  let text: string
  try {
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > MAX_BODY_BYTES) throw new Error('too large')
    text = await response.text()
    if (text.length > MAX_BODY_BYTES) throw new Error('too large')
  } catch (e) {
    const err = e as Error
    if (err.name === 'TimeoutError' || err.name === 'AbortError')
      throw new IndexerError(
        'timeout',
        `The indexer didn’t answer within ${Math.round(options.timeoutMs / 1000)} seconds.`,
      )
    throw new IndexerError('parse', 'The indexer’s answer was too large or cut short.')
  }
  return {
    status: response.status,
    headers: response.headers,
    body: text,
    url: response.url || url.href,
    ms: options.now() - started,
  }
}

/** Turns a status that isn't a success into the right failure. 3xx is left to the caller. */
export function checkStatus(answer: Answer, now: number): void {
  const { status } = answer
  // Cloudflare marks its challenge pages so (https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)
  // and the solver (ADR 0071) has already tried by the time an answer gets here
  if (answer.headers.get('cf-mitigated')?.toLowerCase() === 'challenge')
    throw new IndexerError(
      'challenge',
      `The site showed a Cloudflare challenge page (HTTP ${status}), which highsea can’t pass.`,
      null,
      'page',
    )
  if (status === 401)
    throw new IndexerError(
      'auth',
      'The indexer refused the credentials (HTTP 401). Check the API key or password.',
    )
  if (status === 429)
    throw new IndexerError(
      'rate-limited',
      'The indexer asked highsea to slow down (HTTP 429).',
      retryAfterMs(answer.headers.get('retry-after'), now),
    )
  if (status >= 500)
    throw new IndexerError('unavailable', `The indexer answered with an error (HTTP ${status}).`)
  if (status >= 400)
    throw new IndexerError('unavailable', `The indexer turned the request down (HTTP ${status}).`)
}
