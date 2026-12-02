// SPDX-License-Identifier: AGPL-3.0-only
// Recordings of TMDB's answers (ADR 0029): one JSON file per request, keyed by the method and the
// URL with its query sorted and the credential stripped. The replaying `fetch` and the record script
// share these rules, so a request has one key and one file name.
import { createHash } from 'node:crypto'
import { DATED_PARAMS, daysBetween, RELATIVE_DAYS } from './tmdb/discover.ts'

/** Whether the request carried a credential TMDB accepts: a bad key is recorded as `invalid`. */
export type RecordedCredential = 'valid' | 'invalid'

export type Recording = {
  request: {
    method: string
    url: string
    credential: RecordedCredential
    /**
     * The server's day the request was made, `YYYY-MM-DD`, when it has a dated parameter
     * (`DATED_PARAMS`): its relative days key against it.
     */
    recordedOn?: string
  }
  response: { status: number; headers: Record<string, string>; body: unknown }
}

/** Query parameters that carry the credential, and never reach a recording. */
export const SECRET_PARAMS = ['api_key']

/** encodeURIComponent, the same as the record script and the fixtures' generator use. */
const enc = (s: string) => encodeURIComponent(s)

/** The URL without its credential, its query sorted by name, then value. */
export function canonicalUrl(input: string | URL): string {
  const url = new URL(input)
  const pairs = [...url.searchParams.entries()]
    .filter(([k]) => !SECRET_PARAMS.includes(k))
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1))
  const query = pairs.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&')
  return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`
}

/** What a dated parameter's day stands as in a key, by its distance from the request's day. */
export const relativeDay = (offset: number) =>
  offset === 0 ? 'today' : offset > 0 ? `today+${offset}` : `today${offset}`

/**
 * The canonical URL with each dated parameter's day (`release_date.lte`) as how far it is from
 * `today` (`today`, `today+1`, `today-45`), when it's one of the days Discover asks relative to now
 * (`RELATIVE_DAYS`): a request bounded by the day it's made has one recording, which answers it on
 * any day. A year's bound (`first_air_date.lte=2010-12-31`) keeps its own day, as does any day
 * without a `today` to measure from. The recording itself keeps the day it was made
 * (`recordedOn`), and `record:tmdb` asks again with the day it runs.
 */
export function keyUrl(input: string | URL, today?: string): string {
  const url = new URL(input)
  if (today)
    for (const p of DATED_PARAMS) {
      const v = url.searchParams.get(p)
      if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) continue
      const offset = daysBetween(today, v)
      if ((RELATIVE_DAYS as readonly number[]).includes(offset))
        url.searchParams.set(p, relativeDay(offset))
    }
  return canonicalUrl(url)
}

/** Whether a URL has a dated parameter, so its recording keeps the day it was made. */
export const isDated = (input: string | URL) =>
  DATED_PARAMS.some((p) => new URL(input).searchParams.has(p))

export const recordingKey = (
  method: string,
  url: string,
  credential: RecordedCredential,
  today?: string,
) => `${method.toUpperCase()} ${keyUrl(url, today)} ${credential}`

/** `get_3_movie_19.b46c0820.json`: the path to read, and a hash to keep queries apart. */
export function recordingName(
  method: string,
  url: string,
  credential: RecordedCredential,
  today?: string,
) {
  const canonical = canonicalUrl(url)
  const hash = createHash('sha256')
    .update(recordingKey(method, url, credential, today))
    .digest('hex')
    .slice(0, 8)
  return `${method.toLowerCase()}${new URL(canonical).pathname.replaceAll('/', '_')}.${hash}.json`
}

/**
 * What a TMDB credential looks like: a v3 API key (32 hex characters) or a Read Access Token (a
 * JWT). The leak check refuses any recording with either in it.
 */
export const CREDENTIAL_PATTERNS = [/\b[0-9a-f]{32}\b/i, /eyJ[\w-]+\.[\w-]+\.[\w-]+/, /api_key=/i]

export function leaksCredential(text: string, secrets: string[] = []): boolean {
  return (
    CREDENTIAL_PATTERNS.some((p) => p.test(text)) ||
    secrets.some((s) => s.length >= 8 && text.includes(s)) ||
    /"authorization"/i.test(text)
  )
}
