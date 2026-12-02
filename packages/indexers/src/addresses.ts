// SPDX-License-Identifier: AGPL-3.0-only
// A definition's addresses (ADR 0033, 2026-12-02): a public site lists every address it answers at
// in `links`, first the default. When one can't be reached at all (`unreachableOf`: a name that
// doesn't resolve, a refused connection, a TLS failure, a connection that couldn't be made in
// time), the next is tried, in order; never on an answer of any kind, so a site that's up but
// failing isn't hidden. The engine holds no state: the caller passes the order and keeps which
// address answered.
import type { Fetch } from '@highsea-tv/core'
import { IndexerError } from './http.ts'
import { indexerT } from './messages.ts'

/**
 * An address that couldn't be reached, by its host (never the whole address: it can hold a key),
 * its code, and whether the failure was this server's own (`unreachableOf`).
 */
export type Skipped = { host: string; code: string; here: boolean }

export const hostOf = (address: string): string => {
  try {
    return new URL(address).host
  } catch {
    return 'an address that isn’t one'
  }
}

/**
 * No address could be reached; `tried` says each one's code. When every one failed this server's
 * own way (its resolver, its route), the words say so rather than that the site may have moved;
 * when the time ran out before every address was tried, they say that.
 */
export class NoAddressReached extends IndexerError {
  readonly tried: Skipped[]
  constructor(tried: Skipped[], outOfTime: { ms: number } | null = null) {
    const list = tried.map((t) => `${t.host} (${t.code})`).join(', ')
    const message = outOfTime
      ? indexerT('addresses.outOfTime', { tried: list, seconds: Math.round(outOfTime.ms / 1000) })
      : tried.every((t) => t.here)
        ? indexerT('addresses.noneReachedHere', { count: tried.length, tried: list })
        : indexerT('addresses.noneReached', { count: tried.length, tried: list })
    const last = tried.at(-1)
    super('unavailable', message, null, null, last ? { code: last.code, here: last.here } : null)
    this.tried = tried
  }
}

/** The addresses with `first` moved to the front when it's among them: where one answered last. */
export function ordered(addresses: readonly string[], first: string | null | undefined): string[] {
  if (!first || !addresses.includes(first) || addresses[0] === first) return [...addresses]
  return [first, ...addresses.filter((a) => a !== first)]
}

/** An address's path without its trailing slashes, as the parser reads it. */
const pathOf = (u: URL) => u.pathname.replace(/\/+$/, '')

const parsed = (url: string): URL | null => {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** Which of the addresses `url` is on: the longest whose origin and path it starts with. */
export function addressOf(url: string, addresses: readonly string[]): string | null {
  const u = parsed(url)
  if (!u) return null
  let best: { address: string; path: string } | null = null
  for (const address of addresses) {
    const a = parsed(address)
    if (!a || a.origin !== u.origin) continue
    const path = pathOf(a)
    if (path && u.pathname !== path && !u.pathname.startsWith(`${path}/`)) continue
    if (!best || path.length > best.path.length) best = { address, path }
  }
  return best?.address ?? null
}

/**
 * The same link on each of the addresses, in their order, for a link the site gave on one of them
 * (a release's page, its `.torrent`). The link's own address keeps the link exactly as it came;
 * each other address gets the parsed link's path below its own address, its query and fragment,
 * on that address's origin, so a link never lands on any host but the definition's own addresses
 * and its own. A link on no address (another host) has only itself.
 */
export function onEachAddress(
  url: string,
  addresses: readonly string[],
): { url: string; address: string | null }[] {
  const own = addressOf(url, addresses)
  const u = parsed(url)
  if (!own || !u) return [{ url, address: null }]
  const below = u.pathname.slice(pathOf(new URL(own)).length) + u.search + u.hash
  const out: { url: string; address: string | null }[] = []
  for (const address of addresses) {
    if (address === own) {
      out.push({ url, address })
      continue
    }
    const to = parsed(address)
    if (!to) continue
    const moved = new URL(`${to.origin}${pathOf(to)}${below}`)
    // built from the address's origin, so this holds; kept as the rule the code must never break
    if (moved.origin !== to.origin) continue
    out.push({ url: moved.href, address })
  }
  return out
}

/**
 * Runs `work` on each item in turn until one answers. It moves on only when the item's address
 * couldn't be reached at all and nothing on it answered during this try (a later request failing
 * after the site answered is the site's failure, not a moved address). With one item, its failure
 * is thrown as it is, exactly as before addresses were tried. It stops moving on once `bound.ms`
 * has passed since `bound.since` (the first try when absent), so several unreachable addresses
 * can't stretch a wait; a caller with several steps (a grab's page, then its `.torrent`) passes
 * one `since` to them all.
 */
export async function overAddresses<I, T>(
  items: readonly I[],
  hostOfItem: (item: I) => string,
  fetch: Fetch,
  work: (item: I, fetch: Fetch) => Promise<T>,
  bound: { now: () => number; ms: number; since?: number },
): Promise<{ value: T; item: I; skipped: Skipped[] }> {
  const skipped: Skipped[] = []
  const since = bound.since ?? bound.now()
  for (const [i, item] of items.entries()) {
    let answered = false
    const counted: Fetch = async (input, init) => {
      const response = await fetch(input, init)
      answered = true
      return response
    }
    try {
      return { value: await work(item, counted), item, skipped }
    } catch (e) {
      if (!(e instanceof IndexerError) || !e.unreachable || answered || items.length === 1) throw e
      skipped.push({ host: hostOfItem(item), ...e.unreachable })
      if (i < items.length - 1 && bound.now() - since >= bound.ms)
        throw new NoAddressReached(skipped, { ms: bound.ms })
    }
  }
  throw new NoAddressReached(skipped)
}
