// SPDX-License-Identifier: AGPL-3.0-only
// A definition's addresses (ADR 0033, 2026-12-02): the next is tried when one can't be reached at
// all, never on an answer, and the one that answered is where the next search starts. Against the
// fake indexer, with unreachable hosts thrown as Node's fetch throws them; nothing leaves the process.
import { describe, expect, test } from 'bun:test'
import type { Definition } from '@highsea-tv/schemas/indexers'
import { addressOf, onEachAddress, ordered } from '../src/addresses.ts'
import { addressesOf } from '../src/engine.ts'
import { IndexerError, unreachableCode } from '../src/http.ts'
import { FAKE_CREDENTIALS, FAKE_ORIGIN, fakeJson, madeUpTorrent } from './fake/index.ts'
import { catalogDefinition, setup, sintelSearch } from './helpers.ts'

const A = 'https://old.fake-indexer.test'
const B = 'https://new.fake-indexer.test'
const C = 'https://mirror.fake-indexer.test'

/** Node's fetch: a `TypeError` whose `cause` carries the code (undici's Errors doc). */
const fetchFailed = (code: string, name = 'Error') =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code, name }) })

/** Node's fetch when every resolved address refuses: an `AggregateError` with the code. */
const refusedEveryFamily = () =>
  new TypeError('fetch failed', {
    cause: Object.assign(new AggregateError([new Error('v4'), new Error('v6')]), {
      code: 'ECONNREFUSED',
    }),
  })

const UNREACHABLE: [string, () => Error][] = [
  ['a name that doesn’t resolve', () => fetchFailed('ENOTFOUND')],
  ['a refused connection', () => fetchFailed('ECONNREFUSED')],
  ['a refused connection on every address family', refusedEveryFamily],
  ['an expired certificate', () => fetchFailed('CERT_HAS_EXPIRED')],
  ['a certificate for another name', () => fetchFailed('ERR_TLS_CERT_ALTNAME_INVALID')],
  [
    'a connection not made in time',
    () => fetchFailed('UND_ERR_CONNECT_TIMEOUT', 'ConnectTimeoutError'),
  ],
  // node:http, the VPN's bound fetch, puts the code on the error itself
  [
    'a name that doesn’t resolve through the VPN',
    () => Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
  ],
]

/** The fake's JSON API listed at several addresses, every one served by the fake. */
const mirrored = (...links: string[]): Definition => ({ ...fakeJson(FAKE_ORIGIN), links })
const settings = { passkey: FAKE_CREDENTIALS.jsonPasskey }

function withHosts(definition: Definition) {
  const hosts = new Map<string, (url: URL) => Response | Error>()
  const asked: string[] = []
  const t = setup({ definitions: [definition], hosts })
  const down = (address: string, error: () => Error | Response) =>
    hosts.set(new URL(address).hostname, (url) => {
      asked.push(url.host)
      return error()
    })
  const up = (address: string) => hosts.delete(new URL(address).hostname)
  const reached = () => t.fake.requests.map((r) => r.url.host)
  const lines = (message: string) =>
    t.logs
      .entries()
      .filter((e) => e.message === message)
      .map((e) => e.fields)
  return { ...t, down, up, asked, reached, lines }
}

describe('which failures mean an address can’t be reached', () => {
  test('the platform’s codes for no answer at all, from the error or its cause', () => {
    for (const [, error] of UNREACHABLE) expect(unreachableCode(error())).not.toBeNull()
  })

  test('never a timeout of highsea’s own, a reset, or a slow answer', () => {
    expect(unreachableCode(new DOMException('timed out', 'TimeoutError'))).toBeNull()
    expect(unreachableCode(fetchFailed('ECONNRESET'))).toBeNull()
    expect(unreachableCode(fetchFailed('ETIMEDOUT'))).toBeNull()
    expect(unreachableCode(fetchFailed('UND_ERR_HEADERS_TIMEOUT'))).toBeNull()
    expect(unreachableCode(fetchFailed('UND_ERR_BODY_TIMEOUT'))).toBeNull()
    expect(unreachableCode(new Error('Indexer searches are waiting for the VPN.'))).toBeNull()
  })
})

describe('a definition’s addresses', () => {
  test('a public site’s links in order; a generic one’s typed address alone', () => {
    expect(addressesOf(mirrored(A, B, A), {})).toEqual([A, B])
    const generic = { ...catalogDefinition('generic-torznab'), links: [A] }
    expect(addressesOf(generic, { baseUrl: `${B}/torznab` })).toEqual([`${B}/torznab`])
  })

  test('where one answered last goes first', () => {
    expect(ordered([A, B, C], C)).toEqual([C, A, B])
    expect(ordered([A, B, C], 'https://gone.test')).toEqual([A, B, C])
  })

  test('a link the site gave moves to each address, keeping its own path', () => {
    const link = `${B}/sub/json/download/7?passkey=k`
    expect(addressOf(link, [A, `${B}/sub`])).toBe(`${B}/sub`)
    expect(onEachAddress(link, [`${B}/sub`, A]).map((x) => x.url)).toEqual([
      link,
      `${A}/json/download/7?passkey=k`,
    ])
    expect(onEachAddress('https://elsewhere.test/x.torrent', [A, B])).toEqual([
      { url: 'https://elsewhere.test/x.torrent', address: null },
    ])
  })
})

describe('searching a site whose first address can’t be reached', () => {
  for (const [why, error] of UNREACHABLE)
    test(`${why}: the next address answers`, async () => {
      const t = withHosts(mirrored(A, B))
      t.down(A, error)
      const { indexer, test: result } = await t.indexers.add('fake-json', { settings })
      expect(result.ok).toBe(true)
      expect(t.reached().every((h) => h === new URL(B).host)).toBe(true)
      expect(t.indexers.get(indexer.id).health).toBe('healthy')
      const code = unreachableCode(error()) as string
      expect(t.lines('an indexer’s address couldn’t be reached')).toEqual([
        { indexer: 'definition:fake-json', address: new URL(A).host, code },
      ])
      expect(t.lines('an indexer answered at another of its addresses')).toEqual([
        { indexer: 'definition:fake-json', address: new URL(B).host },
      ])
    })

  test('the address that answered is where the next search starts', async () => {
    const t = withHosts(mirrored(A, B, C))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(A, () => fetchFailed('ENOTFOUND'))
    t.down(B, () => fetchFailed('ECONNREFUSED'))
    expect((await t.indexers.test(indexer.id)).ok).toBe(true)
    expect(t.asked).toEqual([new URL(A).host, new URL(B).host])
    t.asked.length = 0
    const before = t.reached().length
    const result = await t.indexers.search(sintelSearch())
    expect(result.releases.length).toBeGreaterThan(0)
    // straight to C: A and B aren't asked again until a restart
    expect(t.asked).toEqual([])
    expect(
      t
        .reached()
        .slice(before)
        .every((h) => h === new URL(C).host),
    ).toBe(true)
  })

  test('every address unreachable: the error and the health reason say so', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(A, () => fetchFailed('ENOTFOUND'))
    t.down(B, () => fetchFailed('CERT_HAS_EXPIRED'))
    const result = await t.indexers.test(indexer.id)
    const reason =
      'None of the indexer’s 2 addresses could be reached: old.fake-indexer.test (ENOTFOUND), new.fake-indexer.test (CERT_HAS_EXPIRED). The site may be down, or it may have moved.'
    expect(result).toMatchObject({ ok: false, message: reason })
    const view = t.indexers.get(indexer.id)
    expect(view.lastError).toBe(reason)
    expect(view.health).toBe('backoff')
    expect(t.lines('an indexer’s address couldn’t be reached')).toEqual([
      { indexer: indexer.id, address: 'old.fake-indexer.test', code: 'ENOTFOUND' },
      { indexer: indexer.id, address: 'new.fake-indexer.test', code: 'CERT_HAS_EXPIRED' },
    ])
  })
})

describe('an answer on the first address is never passed over', () => {
  const answers: [string, () => Response, string][] = [
    ['an HTTP 500', () => new Response('error', { status: 500 }), 'HTTP 500'],
    ['an HTTP 403', () => new Response('no', { status: 403 }), 'HTTP 403'],
    [
      'a Cloudflare challenge',
      () => new Response('<html>', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
      'Cloudflare challenge',
    ],
  ]
  for (const [what, answer, said] of answers)
    test(`${what} fails the search, and the next address isn’t asked`, async () => {
      const t = withHosts(mirrored(A, B))
      const { indexer } = await t.indexers.add('fake-json', { settings })
      t.down(A, answer)
      const before = t.reached().length
      const result = await t.indexers.test(indexer.id)
      expect(result.ok).toBe(false)
      expect(result.message).toContain(said)
      expect(t.reached().length).toBe(before)
      expect(t.lines('an indexer’s address couldn’t be reached')).toEqual([])
    })

  test('highsea’s own timeout on the first address isn’t passed over either', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(A, () => new DOMException('The operation timed out.', 'TimeoutError'))
    const before = t.reached().length
    const result = await t.indexers.test(indexer.id)
    expect(result.message).toBe('The indexer didn’t answer within 2 seconds.')
    expect(t.reached().length).toBe(before)
  })
})

describe('addresses the owner chose are never replaced', () => {
  test('a definition with one address fails exactly as before', async () => {
    const t = withHosts(fakeJson(FAKE_ORIGIN))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(FAKE_ORIGIN, () => fetchFailed('ENOTFOUND'))
    const result = await t.indexers.test(indexer.id)
    expect(result).toMatchObject({ ok: false, message: 'Couldn’t reach the indexer.' })
    expect(t.indexers.get(indexer.id).lastError).toBe('Couldn’t reach the indexer.')
    expect(t.lines('an indexer’s address couldn’t be reached')).toEqual([])
    t.up(FAKE_ORIGIN)
    expect((await t.indexers.test(indexer.id)).ok).toBe(true)
  })

  test('a generic indexer uses the owner’s address only, whatever links it lists', async () => {
    const generic = { ...catalogDefinition('generic-torznab'), links: [FAKE_ORIGIN] }
    const t = withHosts(generic)
    t.down(A, () => fetchFailed('ENOTFOUND'))
    const result = await t.indexers.test('generic-torznab', {
      baseUrl: `${A}/torznab`,
      apiKey: FAKE_CREDENTIALS.torznabKey,
    })
    expect(result).toMatchObject({ ok: false, message: 'Couldn’t reach the indexer.' })
    expect(t.asked).toEqual([new URL(A).host])
    expect(t.reached()).toEqual([])
  })

  test('a Local definition, written by the owner, keeps to its first address', async () => {
    const t = withHosts(mirrored(A, B))
    t.source.put(mirrored(A, B), 'local')
    t.down(A, () => fetchFailed('ENOTFOUND'))
    const result = await t.indexers.test('fake-json', settings)
    expect(result).toMatchObject({ ok: false, message: 'Couldn’t reach the indexer.' })
    expect(t.reached()).toEqual([])
  })
})

describe('a grab from a site whose address went away', () => {
  test('the .torrent comes from the same path on the next address', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    // found at A; then A goes away and only B answers
    t.down(A, () => fetchFailed('ECONNREFUSED'))
    const grabbed = await t.indexers.grab({
      tmdbId: 45745,
      indexerId: indexer.id,
      guid: best?.guid as string,
    })
    expect(grabbed.source).toEqual({ torrent: madeUpTorrent(best?.title as string) })
    const last = t.fake.requests.at(-1)
    expect(last?.url.host).toBe(new URL(B).host)
    expect(last?.url.pathname).toStartWith('/json/download/')
    expect(t.lines('an indexer answered at another of its addresses')).toEqual([
      { indexer: indexer.id, address: new URL(B).host },
    ])
  })

  test('an HTTP error from the .torrent’s own address isn’t passed over', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    t.down(A, () => new Response('gone', { status: 404 }))
    const before = t.reached().length
    await expect(
      t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: best?.guid as string }),
    ).rejects.toThrow('HTTP 404')
    expect(t.reached().length).toBe(before)
  })
})

test('an unreachable error keeps its code for the engine', () => {
  const e = new IndexerError('unavailable', 'x', null, null, 'ENOTFOUND')
  expect(e.unreachable).toBe('ENOTFOUND')
  expect(new IndexerError('unavailable', 'x').unreachable).toBeNull()
})
