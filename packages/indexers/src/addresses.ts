// SPDX-License-Identifier: AGPL-3.0-only
// A definition's addresses (ADR 0033, 2026-12-02): a public site lists every address it answers at
// in `links`, first the default. When one can't be reached at all (`unreachableCode`: a name that
// doesn't resolve, a refused connection, a TLS failure, a connection that couldn't be made in
// time), the next is tried, in order; never on an answer of any kind, so a site that's up but
// failing isn't hidden. The engine holds no state: the caller passes the order and keeps which
// address answered.
import type { Fetch } from '@highsea-tv/core'
import { IndexerError } from './http.ts'
import { indexerT } from './messages.ts'

/** An address that couldn't be reached, by its host (never the whole address: it can hold a key). */
export type Skipped = { host: string; code: string }

export const hostOf = (address: string): string => {
  try {
    return new URL(address).host
  } catch {
    return 'an address that isn’t one'
  }
}

/** Every address was tried and none could be reached; `tried` says each one's code. */
export class NoAddressReached extends IndexerError {
  readonly tried: Skipped[]
  constructor(tried: Skipped[]) {
    super(
      'unavailable',
      indexerT('addresses.noneReached', {
        count: tried.length,
        tried: tried.map((t) => `${t.host} (${t.code})`).join(', '),
      }),
      null,
      null,
      tried.at(-1)?.code ?? null,
    )
    this.tried = tried
  }
}

/** The addresses with `first` moved to the front when it's among them: where one answered last. */
export function ordered(addresses: readonly string[], first: string | null | undefined): string[] {
  if (!first || !addresses.includes(first) || addresses[0] === first) return [...addresses]
  return [first, ...addresses.filter((a) => a !== first)]
}

const trimmed = (address: string) => address.replace(/[?#].*$/, '').replace(/\/+$/, '')

/** Which of the addresses `url` is on: the longest whose origin and path it starts with. */
export function addressOf(url: string, addresses: readonly string[]): string | null {
  let best: string | null = null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  for (const address of addresses) {
    let a: URL
    try {
      a = new URL(address)
    } catch {
      continue
    }
    if (a.origin !== u.origin) continue
    const path = trimmed(a.pathname)
    if (path && u.pathname !== path && !u.pathname.startsWith(`${path}/`)) continue
    if (!best || address.length > best.length) best = address
  }
  return best
}

/**
 * The same link on each of the addresses, in their order, for a link the site gave on one of them
 * (a release's page, its `.torrent`). A link on no address (another host) has only itself.
 */
export function onEachAddress(
  url: string,
  addresses: readonly string[],
): { url: string; address: string | null }[] {
  const own = addressOf(url, addresses)
  if (!own) return [{ url, address: null }]
  const from = new URL(own)
  const rest = url.slice(from.origin.length + trimmed(from.pathname).length)
  return addresses.map((address) => {
    const to = new URL(address)
    return { url: `${to.origin}${trimmed(to.pathname)}${rest}`, address }
  })
}

/**
 * Runs `work` on each item in turn until one answers. It moves on only when the item's address
 * couldn't be reached at all and nothing on it answered during this try (a later request failing
 * after the site answered is the site's failure, not a moved address). With one item, its failure
 * is thrown as it is, exactly as before addresses were tried. It stops moving on once `bound.ms`
 * has passed since the first try, so several unreachable addresses can't stretch a wait.
 */
export async function overAddresses<I, T>(
  items: readonly I[],
  hostOfItem: (item: I) => string,
  fetch: Fetch,
  work: (item: I, fetch: Fetch) => Promise<T>,
  bound: { now: () => number; ms: number },
): Promise<{ value: T; item: I; skipped: Skipped[] }> {
  const skipped: Skipped[] = []
  const started = bound.now()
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
      skipped.push({ host: hostOfItem(item), code: e.unreachable })
      if (i < items.length - 1 && bound.now() - started >= bound.ms) break
    }
  }
  throw new NoAddressReached(skipped)
}
