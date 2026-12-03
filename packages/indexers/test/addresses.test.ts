// SPDX-License-Identifier: AGPL-3.0-only
// A definition's addresses (ADR 0033, 2026-12-02): the next is tried when one can't be reached at
// all, never on an answer, and the one that answered is where the next search starts. Against the
// fake indexer, with unreachable hosts thrown as Node's fetch throws them; nothing leaves the process.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Definition, formatIssues, validateDefinition } from '@highsea-tv/schemas/indexers'
import { addressOf, onEachAddress, ordered } from '../src/addresses.ts'
import { addressesOf } from '../src/engine.ts'
import { IndexerError, unreachableOf } from '../src/http.ts'
import { FAKE_CREDENTIALS, FAKE_ORIGIN, fakeHtml, fakeJson, madeUpTorrent } from './fake/index.ts'
import { catalogDefinition, setup, sintelSearch } from './helpers.ts'

const A = 'https://old.fake-indexer.test'
const B = 'https://new.fake-indexer.test'
const C = 'https://mirror.fake-indexer.test'

/** Node's fetch: a `TypeError` whose `cause` carries the code (undici's Errors doc). */
const fetchFailed = (code: string, name = 'Error') =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code, name }) })

/** Node's fetch when the lookup itself failed: the cause carries the lookup's `syscall`. */
const lookupFailed = (code: string, syscall: string) =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code, syscall }) })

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
  // this server's own failures still move on: another address may have another name or route
  ['a resolver that can’t be asked', () => lookupFailed('EAI_AGAIN', 'getaddrinfo')],
  [
    'the VPN’s resolver that can’t be asked',
    () => Object.assign(new Error('x'), { code: 'ECONNREFUSED', syscall: 'queryA' }),
  ],
  ['no route to the host', () => fetchFailed('EHOSTUNREACH')],
]

/** The fake's JSON API listed at several addresses, every one served by the fake. */
const mirrored = (...links: string[]): Definition => ({ ...fakeJson(FAKE_ORIGIN), links })
const settings = { passkey: FAKE_CREDENTIALS.jsonPasskey }

function withHosts(definition: Definition) {
  const hosts = new Map<string, (url: URL) => Response | Error | Promise<Response>>()
  const asked: string[] = []
  const t = setup({ definitions: [definition], hosts })
  const down = (address: string, error: (url: URL) => Error | Response) =>
    hosts.set(new URL(address).hostname, (url) => {
      asked.push(url.host)
      return error(url)
    })
  const up = (address: string) => hosts.delete(new URL(address).hostname)
  const reached = () => t.fake.requests.map((r) => r.url.host)
  const lines = (message: string) =>
    t.logs
      .entries()
      .filter((e) => e.message === message)
      .map((e) => e.fields)
  return { ...t, hosts, down, up, asked, reached, lines }
}

describe('which failures mean an address can’t be reached', () => {
  test('the platform’s codes for no answer at all, from the error or its cause', () => {
    for (const [, error] of UNREACHABLE) expect(unreachableOf(error())).not.toBeNull()
  })

  test('a lookup the resolver couldn’t answer, or no route, is this server’s; no such name is the site’s', () => {
    // a dead resolver: c-ares's "Could not contact DNS servers" (Node's dns error codes)
    const deadResolver = Object.assign(new Error('x'), { code: 'ECONNREFUSED', syscall: 'queryA' })
    expect(unreachableOf(deadResolver)).toEqual({ code: 'ECONNREFUSED', here: true })
    expect(unreachableOf(lookupFailed('EAI_AGAIN', 'getaddrinfo'))).toEqual({
      code: 'EAI_AGAIN',
      here: true,
    })
    expect(unreachableOf(lookupFailed('ETIMEOUT', 'queryAaaa'))?.here).toBe(true)
    expect(unreachableOf(fetchFailed('ENETUNREACH'))?.here).toBe(true)
    expect(unreachableOf(lookupFailed('ENOTFOUND', 'getaddrinfo'))).toEqual({
      code: 'ENOTFOUND',
      here: false,
    })
    expect(unreachableOf(lookupFailed('ENODATA', 'queryA'))?.here).toBe(false)
    // a refused connection to the site, not to the resolver
    expect(unreachableOf(fetchFailed('ECONNREFUSED'))).toEqual({
      code: 'ECONNREFUSED',
      here: false,
    })
  })

  test('never a timeout of highsea’s own, a reset, or a slow answer', () => {
    expect(unreachableOf(new DOMException('timed out', 'TimeoutError'))).toBeNull()
    expect(unreachableOf(fetchFailed('ECONNRESET'))).toBeNull()
    expect(unreachableOf(fetchFailed('ETIMEDOUT'))).toBeNull()
    expect(unreachableOf(fetchFailed('UND_ERR_HEADERS_TIMEOUT'))).toBeNull()
    expect(unreachableOf(fetchFailed('UND_ERR_BODY_TIMEOUT'))).toBeNull()
    expect(unreachableOf(new Error('Indexer searches are waiting for the VPN.'))).toBeNull()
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

  /** Every host a link lands on: the link's own, or one of the addresses'. */
  const hostsOk = (link: string, addresses: string[]) =>
    onEachAddress(link, addresses).every(
      (x) =>
        new URL(x.url).host === new URL(link).host ||
        addresses.some((a) => new URL(a).host === new URL(x.url).host),
    )

  test('a link on its own address is left exactly as the site gave it', () => {
    const links = [
      'http://nas:80/prowlarr/1/download?apikey=k',
      'https://u:p@site.org/dl/1.torrent',
      'https://bücher.example/dl/1.torrent?x=1',
      'https://site.org/dl/a b.torrent',
      'https://site.org/dl/1.torrent#frag',
    ]
    for (const link of links) {
      const own = `${new URL(link).origin}${link.includes('prowlarr') ? '/prowlarr/1' : ''}`
      expect(onEachAddress(link, [own])).toEqual([{ url: link, address: own }])
    }
  })

  test('a link moved to another address keeps its path, query and fragment, and only that host', () => {
    const nas = 'http://nas/prowlarr/1'
    const other = 'https://mirror.test/p'
    const at = (link: string, addresses: string[]) =>
      onEachAddress(link, addresses).map((x) => x.url)
    expect(at('http://nas:80/prowlarr/1/download?apikey=k', [nas, other])).toEqual([
      'http://nas:80/prowlarr/1/download?apikey=k',
      'https://mirror.test/p/download?apikey=k',
    ])
    expect(at('https://u:p@site.org/dl/1.torrent', ['https://site.org', other])).toEqual([
      'https://u:p@site.org/dl/1.torrent',
      'https://mirror.test/p/dl/1.torrent',
    ])
    expect(at('https://bücher.example/dl/1.torrent', ['https://bücher.example/', other])).toEqual([
      'https://bücher.example/dl/1.torrent',
      'https://mirror.test/p/dl/1.torrent',
    ])
    expect(at('https://site.org/dl/a b.torrent#f', ['https://site.org', other])).toEqual([
      'https://site.org/dl/a b.torrent#f',
      'https://mirror.test/p/dl/a%20b.torrent#f',
    ])
    for (const link of [
      'http://nas:80/prowlarr/1/download?apikey=k',
      'https://u:p@site.org/dl/1.torrent',
      'https://bücher.example/dl/1.torrent',
      'https://site.org/dl/a b.torrent',
    ])
      expect(hostsOk(link, [new URL(link).origin, nas, other])).toBe(true)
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
      const code = unreachableOf(error())?.code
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
  const e = new IndexerError('unavailable', 'x', null, null, { code: 'ENOTFOUND', here: false })
  expect(e.unreachable).toEqual({ code: 'ENOTFOUND', here: false })
  expect(new IndexerError('unavailable', 'x').unreachable).toBeNull()
})

describe('every address failing this server’s own way', () => {
  test('says the server couldn’t look the site up, not that the site moved', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(A, () => lookupFailed('EAI_AGAIN', 'getaddrinfo'))
    t.down(B, () => Object.assign(new Error('x'), { code: 'ECONNREFUSED', syscall: 'queryA' }))
    const result = await t.indexers.test(indexer.id)
    expect(result.message).toBe(
      'None of the indexer’s 2 addresses could be reached: old.fake-indexer.test (EAI_AGAIN), new.fake-indexer.test (ECONNREFUSED). This server couldn’t look the site up or has no route to it, so check its network, DNS or VPN; the site itself may be fine.',
    )
    expect(result.message).not.toContain('moved')
  })

  test('one address failing the site’s way keeps the words that it may have moved', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.down(A, () => fetchFailed('ENOTFOUND'))
    t.down(B, () => lookupFailed('EAI_AGAIN', 'getaddrinfo'))
    expect((await t.indexers.test(indexer.id)).message).toContain('it may have moved')
  })
})

/** A changed definition, through validation so its defaults are filled in as the catalog's are. */
function valid(input: unknown): Definition {
  const result = validateDefinition(input)
  if (!result.ok) throw new Error(formatIssues(result.errors))
  return result.definition
}

/** The fake's JSON API, its `.torrent` links written out in full at `download`. */
const withDownload = (links: string[], download: string) => {
  const def = fakeJson(FAKE_ORIGIN) as Extract<Definition, { kind: 'json' }>
  return valid({
    ...def,
    links,
    rateLimit: { requests: 100, seconds: 1 },
    search: {
      ...def.search,
      fields: { ...def.search.fields, download: { text: download } },
    },
  })
}
const PASSKEY = '?passkey={{ .Config.passkey }}'

describe('a grab’s link is never moved but to the definition’s own addresses', () => {
  test('a feed’s raw link is fetched exactly as the feed gave it', async () => {
    // a Torznab address with a path, and a feed whose links spell its origin with the default
    // port: the two spell the same origin differently (Prowlarr's links, the review's case)
    const t = withHosts(catalogDefinition('generic-torznab'))
    const raw = 'https://idx.test:443/prowlarr/1'
    t.hosts.set('idx.test', async (url) => {
      if (url.pathname.startsWith('/prowlarr/1/dl/')) {
        t.asked.push(url.href)
        return new Response(madeUpTorrent('x'))
      }
      const fake = new URL(
        url.pathname.replace('/prowlarr/1', '/torznab') + url.search,
        FAKE_ORIGIN,
      )
      const body = await (await t.fake.fetch(fake)).text()
      return new Response(body.replaceAll(`${FAKE_ORIGIN}/dl/`, `${raw}/dl/`))
    })
    const { indexer } = await t.indexers.add('generic-torznab', {
      settings: { baseUrl: 'https://idx.test/prowlarr/1', apiKey: FAKE_CREDENTIALS.torznabKey },
    })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    const grabbed = await t.indexers.grab({
      tmdbId: 45745,
      indexerId: indexer.id,
      guid: best?.guid as string,
    })
    expect(grabbed.source).toEqual({ torrent: madeUpTorrent('x') })
    expect(t.asked).toEqual([
      `https://idx.test/prowlarr/1/dl/${String(best?.guid).replace(/^fake-/, '')}.torrent`,
    ])
  })

  test('a generic Torznab with one address fetches the feed’s link byte for byte', async () => {
    const t = withHosts(catalogDefinition('generic-torznab'))
    const { indexer } = await t.indexers.add('generic-torznab', {
      settings: { baseUrl: `${FAKE_ORIGIN}/torznab`, apiKey: FAKE_CREDENTIALS.torznabKey },
    })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    await t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: best?.guid as string })
    const id = String(best?.guid).replace(/^fake-/, '')
    expect(t.fake.requests.at(-1)?.url.href).toBe(`${FAKE_ORIGIN}/dl/${id}.torrent`)
  })

  test('a link on a third-party host is fetched there alone, and never moved', async () => {
    const def = withDownload([A, B], `https://files.other.test/t/{{ .Result._id }}${PASSKEY}`)
    const t = withHosts(def)
    const { indexer } = await t.indexers.add('fake-json', { settings })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    const before = t.reached().length
    t.down('https://files.other.test', () => fetchFailed('ENOTFOUND'))
    await expect(
      t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: best?.guid as string }),
    ).rejects.toThrow('Couldn’t reach the indexer for the torrent.')
    expect(t.asked).toEqual(['files.other.test'])
    expect(t.reached().length).toBe(before)
  })
})

describe('a grab that signs in', () => {
  const html = (...links: string[]): Definition => ({ ...fakeHtml(FAKE_ORIGIN), links })
  const login = { username: FAKE_CREDENTIALS.username, password: FAKE_CREDENTIALS.password }

  async function searched(t: ReturnType<typeof withHosts>) {
    const { indexer } = await t.indexers.add('fake-html', { settings: login })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    return { id: indexer.id, guid: best?.guid as string }
  }

  test('a session that ran out signs in again at the address being asked', async () => {
    const t = withHosts(html(A, B))
    const { id, guid } = await searched(t)
    // found at A; the site forgets the session, then A goes away
    t.fake.expireSessions()
    t.down(A, () => fetchFailed('ENOTFOUND'))
    const logins = t.fake.logins
    const grabbed = await t.indexers.grab({ tmdbId: 45745, indexerId: id, guid })
    expect('torrent' in grabbed.source).toBe(true)
    expect(t.fake.logins).toBe(logins + 1)
    expect(t.fake.requests.filter((r) => r.url.pathname === '/html/login').at(-1)?.url.host).toBe(
      new URL(B).host,
    )
  })

  test('with no session, the sign-in moves to the next address with the download', async () => {
    const t = withHosts(html(A, B))
    const { id, guid } = await searched(t)
    // as after a restart: no session kept, and A gone
    t.raw.exec('update indexer_status set session = null')
    t.down(A, () => fetchFailed('ECONNREFUSED'))
    const grabbed = await t.indexers.grab({ tmdbId: 45745, indexerId: id, guid })
    expect('torrent' in grabbed.source).toBe(true)
    expect(t.fake.requests.filter((r) => r.url.pathname === '/html/login').at(-1)?.url.host).toBe(
      new URL(B).host,
    )
    expect(t.asked.every((h) => h === new URL(A).host)).toBe(true)
  })
})

describe('a grab through the release’s page', () => {
  const SITES = join(import.meta.dir, 'fake/sites')
  const saved = (file: string) => readFileSync(join(SITES, file), 'utf8')
  const td = catalogDefinition('torrentdownloads') as Extract<Definition, { kind: 'html' }>
  const H = 'https://www.torrentdownloads.pro'
  const M = 'https://mirror.torrentdownloads.test'
  const T = 'https://third.torrentdownloads.test'
  const PAGE = `${H}/torrent/1600000001/Sintel-2010-720p-SURROUND-x264-GRP`

  test('the page is read at the next address when the first can’t be reached', async () => {
    const def = valid({
      ...td,
      links: [`${H}/`, `${M}/`],
      rateLimit: { requests: 100, seconds: 1 },
    })
    const t = withHosts(def)
    t.hosts.set(new URL(H).hostname, (url) =>
      url.pathname === '/search/'
        ? new Response(saved('torrentdownloads-search.html'))
        : new Response('', { status: 404 }),
    )
    t.hosts.set(new URL(M).hostname, () => new Response(saved('torrentdownloads-details.html')))
    const { indexer } = await t.indexers.add('torrentdownloads', {})
    await t.indexers.search(sintelSearch())
    t.down(H, () => fetchFailed('ENOTFOUND'))
    const grabbed = await t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: PAGE })
    expect(grabbed.source).toEqual({ magnet: expect.stringContaining('urn:btih:') })
    expect(t.lines('an indexer answered at another of its addresses')).toEqual([
      { indexer: indexer.id, address: new URL(M).host },
    ])
  })

  test('one clock covers the whole grab: its page, then its .torrent', async () => {
    // the page gives a .torrent link, not a magnet, so the grab has two steps
    const def = valid({
      ...td,
      links: [`${H}/`, `${M}/`, `${T}/`],
      rateLimit: { requests: 100, seconds: 1 },
      search: {
        ...td.search,
        details: { fields: { download: { selector: 'a.dl', attribute: 'href' } } },
      },
    })
    const t = withHosts(def)
    t.hosts.set(new URL(H).hostname, (url) =>
      url.pathname === '/search/'
        ? new Response(saved('torrentdownloads-search.html'))
        : new Response('', { status: 404 }),
    )
    const { indexer } = await t.indexers.add('torrentdownloads', {})
    await t.indexers.search(sintelSearch())
    // the setup's indexer time is 2 seconds: the page's first address takes 1.2 of them, the
    // .torrent's 1.2 more, so the grab is out of time before a third address could be asked
    t.down(H, () => {
      t.clock.advance(1200)
      return fetchFailed('UND_ERR_CONNECT_TIMEOUT')
    })
    t.down(M, (url) => {
      if (url.pathname.startsWith('/torrent/'))
        return new Response('<!doctype html><a class="dl" href="/dl/1.torrent">get</a>')
      t.clock.advance(1200)
      return fetchFailed('UND_ERR_CONNECT_TIMEOUT')
    })
    t.down(T, () => new Response(madeUpTorrent('x')))
    await expect(
      t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: PAGE }),
    ).rejects.toThrow(
      'The indexer couldn’t be reached at mirror.torrentdownloads.test (UND_ERR_CONNECT_TIMEOUT), and highsea stopped trying its other addresses after 2 seconds.',
    )
    expect(t.asked.filter((h) => h === new URL(T).host)).toEqual([])
  })
})

describe('the address the owner chose (ADR 0033, 2026-12-03)', () => {
  test('the catalog offers the choice only for a public site listing several addresses', async () => {
    const t = withHosts(mirrored(A, B, C))
    expect(t.indexers.catalog().find((d) => d.id === 'fake-json')?.addresses).toEqual([A, B, C])
    const { indexer } = await t.indexers.add('fake-json', { settings })
    expect(indexer).toMatchObject({ address: null, answeredAt: A })
    // one address, a generic definition and a Local one: no choice, and no fields
    t.source.put(fakeJson(FAKE_ORIGIN))
    expect(t.indexers.catalog().find((d) => d.id === 'fake-json')?.addresses).toBeUndefined()
    expect(t.indexers.get(indexer.id)).not.toContainKey('address')
    expect(t.indexers.get(indexer.id)).not.toContainKey('answeredAt')
    t.source.put(mirrored(A, B), 'local')
    expect(t.indexers.catalog().find((d) => d.id === 'fake-json')?.addresses).toBeUndefined()
    const generic = withHosts({ ...catalogDefinition('generic-torznab'), links: [A, B] })
    expect(generic.indexers.catalog()[0]?.addresses).toBeUndefined()
  })

  test('a search goes to the chosen address alone, though the first answers', async () => {
    const t = withHosts(mirrored(A, B, C))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    expect(t.indexers.update(indexer.id, { address: B })).toMatchObject({
      address: B,
      answeredAt: null,
    })
    const before = t.reached().length
    expect((await t.indexers.search(sintelSearch())).releases.length).toBeGreaterThan(0)
    const hosts = t.reached().slice(before)
    expect(hosts.length).toBeGreaterThan(0)
    expect(hosts.every((h) => h === new URL(B).host)).toBe(true)
    expect(t.indexers.get(indexer.id).answeredAt).toBe(B)
    // a save that leaves the address out keeps the choice
    expect(t.indexers.update(indexer.id, { priority: 10 }).address).toBe(B)
  })

  test('a grab keeps to the chosen address too', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: B })
    const [best] = (await t.indexers.search(sintelSearch())).releases
    t.down(B, () => fetchFailed('ECONNREFUSED'))
    const before = t.reached().length
    await expect(
      t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: best?.guid as string }),
    ).rejects.toThrow(
      'new.fake-indexer.test couldn’t be reached (ECONNREFUSED). It’s set to use only this address, so highsea doesn’t try its other address.',
    )
    expect(t.reached().length).toBe(before)
  })

  test('a chosen address that can’t be reached fails alone, and says it’s the only one used', async () => {
    const t = withHosts(mirrored(A, B, C))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: A })
    t.down(A, () => fetchFailed('ENOTFOUND'))
    const before = t.reached().length
    const result = await t.indexers.test(indexer.id)
    const reason =
      'old.fake-indexer.test couldn’t be reached (ENOTFOUND). It’s set to use only this address, so highsea doesn’t try its other 2 addresses. The site may be down, or it may have moved.'
    expect(result).toMatchObject({ ok: false, message: reason })
    expect(t.indexers.get(indexer.id).lastError).toBe(reason)
    // neither B nor C was asked, and nothing was logged as skipped
    expect(t.asked).toEqual([new URL(A).host])
    expect(t.reached().length).toBe(before)
    expect(t.lines('an indexer’s address couldn’t be reached')).toEqual([])
  })

  test('this server’s own failure on a chosen address says so, not that the site moved', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: B })
    t.down(B, () => lookupFailed('EAI_AGAIN', 'getaddrinfo'))
    expect((await t.indexers.test(indexer.id)).message).toBe(
      'new.fake-indexer.test couldn’t be reached (EAI_AGAIN). It’s set to use only this address, so highsea doesn’t try its other address. This server couldn’t look the site up or has no route to it, so check its network, DNS or VPN; the site itself may be fine.',
    )
  })

  test('an answer of the site’s own on a chosen address is reported as before', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: B })
    t.down(B, () => new Response('error', { status: 500 }))
    const result = await t.indexers.test(indexer.id)
    expect(result.message).toContain('HTTP 500')
    expect(result.message).not.toContain('only this address')
  })

  test('back on Automatic, it starts over at the first address and moves on as before', async () => {
    const t = withHosts(mirrored(A, B, C))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: C })
    t.down(C, () => fetchFailed('ENOTFOUND'))
    await t.indexers.test(indexer.id)
    expect(t.indexers.get(indexer.id).health).not.toBe('healthy')
    // the new choice starts over: no backoff, and where it answered is forgotten
    const automatic = t.indexers.update(indexer.id, { address: null })
    expect(automatic).toMatchObject({ address: null, answeredAt: null, health: 'healthy' })
    expect(automatic.lastError).toBeNull()
    t.down(A, () => fetchFailed('ECONNREFUSED'))
    t.asked.length = 0
    expect((await t.indexers.test(indexer.id)).ok).toBe(true)
    // A first, then B, which answers: C, the old choice, isn't reached for
    expect(t.asked).toEqual([new URL(A).host])
    expect(t.indexers.get(indexer.id).answeredAt).toBe(B)
  })

  test('an address its definition doesn’t list is refused, and nothing changes', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    let refused: unknown
    try {
      t.indexers.update(indexer.id, { name: 'Renamed', address: 'https://elsewhere.test' })
    } catch (e) {
      refused = e
    }
    expect(refused).toMatchObject({ code: 'invalid', details: { field: 'address' } })
    expect(t.indexers.get(indexer.id)).toMatchObject({ name: 'Fake JSON', address: null })
    // nor any address at all on a definition with one
    t.source.put(fakeJson(FAKE_ORIGIN))
    expect(() => t.indexers.update(indexer.id, { address: FAKE_ORIGIN })).toThrow(
      'That address isn’t one its definition lists.',
    )
  })

  test('the choice is stored with the indexer', async () => {
    const t = withHosts(mirrored(A, B))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: B })
    expect(t.raw.all('select address from indexers where id = ?', indexer.id)).toEqual([
      { address: B },
    ])
    t.indexers.update(indexer.id, { address: null })
    expect(t.raw.all('select address from indexers where id = ?', indexer.id)).toEqual([
      { address: null },
    ])
  })

  test('a catalog update that drops the chosen address puts it back on Automatic', async () => {
    const t = withHosts(mirrored(A, B, C))
    const { indexer } = await t.indexers.add('fake-json', { settings })
    t.indexers.update(indexer.id, { address: C })
    t.source.put({ ...mirrored(A, B), version: '1.0.1' })
    expect(t.indexers.reconcile()).toEqual([indexer.id])
    expect(t.indexers.get(indexer.id)).toMatchObject({ address: null, answeredAt: null })
    expect(
      t.lines('an indexer’s chosen address is gone from its definition, so it’s on Automatic'),
    ).toEqual([{ indexer: indexer.id, address: new URL(C).host }])
    // one that keeps it keeps the choice
    t.indexers.update(indexer.id, { address: B })
    t.source.put({ ...mirrored(B, A), version: '1.0.2' })
    t.indexers.reconcile()
    expect(t.indexers.get(indexer.id).address).toBe(B)
  })
})
