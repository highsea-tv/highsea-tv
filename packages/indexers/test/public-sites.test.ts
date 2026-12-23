// SPDX-License-Identifier: AGPL-3.0-only
// The catalog's public sites (HT-77): YTS, Knaben, BitSearch and Torrents-CSV, and the TV and anime
// sites (HT-110): EZTV, Nyaa, SubsPlease and showRSS, each run by the engine against saved answers
// in its API's documented shape (test/fake/sites/). Nothing leaves the process.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeClock } from '@highsea-tv/core'
import { parse } from '@highsea-tv/parser'
import { type Definition, validateDefinition } from '@highsea-tv/schemas/indexers'
import { type RunContext, runSearch, type SearchQuery } from '../src/engine.ts'
import type { IndexerError } from '../src/http.ts'
import { createRateLimiter, MAX_RATE_WAIT_MS } from '../src/rate-limit.ts'
import { loadHtml, scrapeHtml, scrapeJson } from '../src/scrape.ts'
import { onlyAnime, onlyMusic, searchable, servesFilms } from '../src/search.ts'
import { FAKE_CREDENTIALS, FAKE_NOW, FAKE_ORIGIN, fakeJson, MOVIES } from './fake/index.ts'
import { catalogDefinition, setup } from './helpers.ts'

const SITES = join(import.meta.dir, 'fake/sites')
const saved = (file: string) => readFileSync(join(SITES, file), 'utf8')

const sintel: SearchQuery = {
  title: MOVIES.sintel.title,
  year: MOVIES.sintel.year,
  imdbId: MOVIES.sintel.imdbId,
  tmdbId: MOVIES.sintel.tmdbId,
}

/** Answers each request from `route`, which picks a saved answer by the address. */
function context(definition: Definition, route: (url: URL) => string | null) {
  const requests: URL[] = []
  const fetch = async (input: Request | string | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    requests.push(url)
    const body = route(url)
    return body === null
      ? new Response('bad request', { status: 400 })
      : new Response(body, { headers: { 'content-type': 'application/json' } })
  }
  const ctx: RunContext = {
    definition,
    settings: {},
    session: null,
    caps: null,
    fetch: fetch as RunContext['fetch'],
    timeoutMs: 2000,
    now: createFakeClock(FAKE_NOW).now,
    beforeRequest: async () => {},
  }
  return { ctx, requests }
}

describe('YTS', () => {
  const yts = catalogDefinition('yts')
  const route = (url: URL) => {
    if (url.hostname !== 'movies-api.accel.li' || url.pathname !== '/api/v2/list_movies.json')
      return null
    const term = url.searchParams.get('query_term')
    if (term === null) return saved('yts-latest.json')
    return term === 'tt1727587' ? saved('yts-imdb.json') : saved('yts-none.json')
  }

  test('finds a film by its IMDb id, one release per torrent, named for the parser', async () => {
    const { ctx, requests } = context(yts, route)
    const result = await runSearch(ctx, sintel)
    expect(result.by).toBe('imdbid')
    expect(requests.map((u) => u.searchParams.get('query_term'))).toEqual(['tt1727587'])
    expect(requests[0]?.searchParams.get('limit')).toBe('50')
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Sintel 2010 720p BluRay x264 2.0-YTS',
        guid: 'yts:A779FA758F2229586EEBC2E5960EB32FE5659596',
        infohash: 'a779fa758f2229586eebc2e5960eb32fe5659596',
        download: null,
        details: 'https://yts.pw/movies/sintel-2010',
        imdbId: 'tt1727587',
        categories: [2040],
        size: 143_151_596,
        seeders: 36,
        leechers: 39,
        published: '2024-06-15T08:48:29.000Z',
      }),
      expect.objectContaining({
        title: 'Sintel 2010 2160p WEBRip x265 10bit 5.1 REPACK-YTS',
        categories: [2045],
      }),
    ])
    const magnet = new URL(result.releases[0]?.magnet as string)
    expect(magnet.protocol).toBe('magnet:')
    expect(magnet.searchParams.get('xt')).toBe('urn:btih:A779FA758F2229586EEBC2E5960EB32FE5659596')
    expect(magnet.searchParams.get('dn')).toBe('Sintel')
    expect(magnet.searchParams.getAll('tr')).toContain('udp://tracker.opentrackr.org:1337/announce')

    const [hd, uhd] = result.releases.map((r) => parse(r.title))
    expect(hd?.quality).toMatchObject({ source: 'bluray', resolution: 720 })
    expect(uhd?.quality).toMatchObject({
      source: 'webrip',
      resolution: 2160,
      revision: { repack: true },
    })
    expect(uhd?.releaseGroup).toBe('YTS')
  })

  test('without an IMDb id it searches the title and year, and no match is no results', async () => {
    const { ctx, requests } = context(yts, route)
    const result = await runSearch(ctx, { title: 'Sintel', year: 2010 })
    expect(requests.map((u) => u.searchParams.get('query_term'))).toEqual(['Sintel 2010'])
    // YTS leaves "movies" out of an answer with nothing in it
    expect(result.releases).toEqual([])
  })

  test('its test lists the newest films, falling back to the original title', async () => {
    const { ctx, requests } = context(yts, route)
    const result = await runSearch(ctx, { keywords: yts.test.keywords })
    expect(requests[0]?.searchParams.has('query_term')).toBe(false)
    // a film whose list of torrents is empty gives none
    expect(result.releases.map((r) => [r.title, r.categories])).toEqual([
      ['Tears of Steel 2012 1080p WEBRip x265 2.0-YTS', [2040]],
    ])
    expect(result.releases[0]?.published).toBe('2026-11-18T19:01:07.000Z')
  })
})

describe('Knaben', () => {
  const knaben = catalogDefinition('knaben')
  const route = (url: URL) =>
    url.hostname !== 'api.knaben.org'
      ? null
      : url.pathname === '/v2/search' && url.searchParams.get('q')
        ? saved('knaben-search.json')
        : url.pathname === '/v2/browse' && !url.searchParams.has('q')
          ? saved('knaben-browse.json')
          : null

  test('searches films by title and year, taking the magnet over the .torrent', async () => {
    const { ctx, requests } = context(knaben, route)
    const result = await runSearch(ctx, sintel)
    expect(result.by).toBe('title')
    expect(requests[0]?.pathname).toBe('/v2/search')
    expect(requests[0]?.searchParams.get('q')).toBe('Sintel 2010')
    expect(requests[0]?.searchParams.get('c')?.split(',')).toContain('3000000')
    expect(requests[0]?.searchParams.get('s')).toBe('100')
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Sintel (2010) 720p BRRip x264 -YTS',
        guid: 'knaben:91dc135f18e6001e30111601e25991df769332d3',
        magnet: expect.stringMatching(/^magnet:\?xt=urn:btih:A779FA/),
        // with a magnet, no .torrent: a grab would take the .torrent first
        download: null,
        infohash: 'a779fa758f2229586eebc2e5960eb32fe5659596',
        details: 'https://yts.gg/movies/sintel-2010',
        categories: [2040],
        size: 143_151_596,
        seeders: 23,
        leechers: 4,
        grabs: 197,
        published: '2024-06-15T08:48:29.000Z',
      }),
      expect.objectContaining({
        title: 'Sintel.2010.1080p.WEB.H264-CLASSiCALHD',
        magnet: null,
        download: 'https://knaben.org/live/dl/other/?path=def',
        details: null,
      }),
    ])
  })

  test('its test browses the newest films', async () => {
    const { ctx, requests } = context(knaben, route)
    const result = await runSearch(ctx, { keywords: knaben.test.keywords })
    expect(requests[0]?.pathname).toBe('/v2/browse')
    expect(result.releases.map((r) => [r.title, r.categories])).toEqual([
      ['Tears of Steel (2012) (2160p UHD BluRay x265 HDR10 5.1) [QxR]', [2045]],
      // its first category is anime, which isn't mapped: kept, and matched by title
      ['[Group] An Open Short - 07 [1080p]', []],
    ])
  })
})

describe('BitSearch', () => {
  const bitsearch = catalogDefinition('bitsearch')
  const route = (url: URL) =>
    url.hostname === 'bitsearch.eu' &&
    url.pathname === '/api/v1/search' &&
    url.searchParams.get('q') &&
    url.searchParams.get('category') === '2'
      ? saved('bitsearch-search.json')
      : null

  test('searches films, building each magnet from the info hash', async () => {
    const { ctx, requests } = context(bitsearch, route)
    const result = await runSearch(ctx, sintel)
    expect(requests.map((u) => u.searchParams.get('q'))).toEqual(['Sintel 2010'])
    expect(requests[0]?.searchParams.get('limit')).toBe('100')
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Sintel (2010) [720p] [BluRay] [YTS.MX]',
        guid: 'bitsearch:666da89bcf6b5b0715b6f41f',
        magnet:
          'magnet:?xt=urn:btih:A779FA758F2229586EEBC2E5960EB32FE5659596&dn=Sintel%20(2010)%20%5B720p%5D%20%5BBluRay%5D%20%5BYTS.MX%5D',
        infohash: 'a779fa758f2229586eebc2e5960eb32fe5659596',
        categories: [2000],
        size: 143_156_284,
        seeders: 751,
        leechers: 495,
        published: null,
      }),
      expect.objectContaining({
        title: 'Sintel.2010.Theora.Ogv-VODO',
        published: '2016-12-16T00:54:31.000Z',
      }),
    ])
  })

  test('it can’t list its newest releases, so it tests with keywords and RSS passes it by', () => {
    expect(bitsearch.latest).toBe(false)
    expect(bitsearch.test.keywords).not.toBe('')
    // 200 a day from one address (bitsearch.eu/api), with a margin
    expect(bitsearch.rateLimit).toEqual({ requests: 180, seconds: 86_400, minGapMs: 2000 })
  })
})

describe('Torrents-CSV', () => {
  const csv = catalogDefinition('torrents-csv')
  const route = (url: URL) =>
    url.hostname === 'torrents-csv.com' &&
    url.pathname === '/service/search' &&
    url.searchParams.get('q')
      ? saved('torrents-csv-search.json')
      : null

  test('searches by title and year, building each magnet from the info hash', async () => {
    const { ctx, requests } = context(csv, route)
    const result = await runSearch(ctx, sintel)
    expect(requests[0]?.searchParams.get('q')).toBe('Sintel 2010')
    expect(requests[0]?.searchParams.get('size')).toBe('100')
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Sintel (2010) [720p] [BluRay] [YTS.MX]',
        guid: 'torrents-csv:a779fa758f2229586eebc2e5960eb32fe5659596',
        magnet: expect.stringMatching(
          /^magnet:\?xt=urn:btih:a779fa758f2229586eebc2e5960eb32fe5659596&dn=Sintel/,
        ),
        categories: [],
        size: 143_156_284,
        seeders: 25,
        leechers: 16,
        grabs: 705,
        published: '2024-06-20T05:10:00.000Z',
      }),
    ])
  })

  test('an empty query is a bad request there, so it can’t list its newest', async () => {
    expect(csv.latest).toBe(false)
    const { ctx } = context(csv, route)
    const err = (await runSearch(ctx, { keywords: '' }).catch((e) => e)) as IndexerError
    expect(err.kind).toBe('unavailable')
    expect((await runSearch(ctx, { keywords: csv.test.keywords })).releases).toHaveLength(1)
  })
})

describe('the engine’s additions for them', () => {
  const base = catalogDefinition('yts') as Extract<Definition, { kind: 'json' }>
  const scrape = (def: Definition, body: unknown) =>
    scrapeJson(
      {
        definition: def as typeof base,
        config: {},
        pageUrl: 'https://example.org/api',
        mapCategory: () => null,
        now: FAKE_NOW,
      },
      JSON.stringify(body),
    )

  test('rows inside rows, down a dotted path, sharing the outer row', () => {
    const def = {
      ...base,
      search: {
        ...base.search,
        rows: { path: 'list', each: 'media.files', optional: false },
        fields: {
          title: { path: 'name', filters: [], optional: false },
          infohash: { path: 'media.files.hash', filters: [], optional: false },
          size: { path: 'media.kind', filters: [], optional: true },
        },
      },
    } satisfies Definition
    const releases = scrape(def, {
      list: [
        { name: 'A', media: { kind: 'film', files: [{ hash: 'aa' }, { hash: 'bb' }] } },
        { name: 'B', media: { kind: 'film' } },
      ],
    })
    expect(releases.map((r) => [r.title, r.infohash])).toEqual([
      ['A', 'aa'],
      ['A', 'bb'],
    ])
  })

  test('a missing list is no results only when the definition says so', () => {
    const strict = {
      ...base,
      search: { ...base.search, rows: { path: 'data.movies', optional: false } },
    }
    expect(scrape(base, { data: {} })).toEqual([])
    expect(() => scrape(strict, { data: {} })).toThrow('no results list')
  })

  test('a site that can’t list its newest needs test keywords', () => {
    const raw = Bun.YAML.parse(
      readFileSync(
        join(import.meta.dir, '../../../catalog/indexers/definitions/bitsearch.yml'),
        'utf8',
      ),
    ) as Record<string, unknown>
    const result = validateDefinition({ ...raw, test: { keywords: '' } })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.map((e) => e.path)).toEqual(['test.keywords'])
  })

  test('a limit used up for longer than a minute fails at once, with when it frees up', async () => {
    const clock = createFakeClock(FAKE_NOW)
    const sleeps: number[] = []
    const limiter = createRateLimiter(clock, async (ms) => {
      sleeps.push(ms)
      clock.advance(ms)
    })
    const daily = { requests: 2, seconds: 86_400, minGapMs: 0 }
    await limiter.acquire('ix', daily)
    clock.advance(60 * 60 * 1000)
    await limiter.acquire('ix', daily)
    const err = (await limiter.acquire('ix', daily).catch((e) => e)) as IndexerError
    expect(err.kind).toBe('rate-limited')
    expect(err.retryAfterMs).toBe(23 * 60 * 60 * 1000)
    expect(err.message).toBe(
      'highsea has sent this indexer the 2 requests its site allows in 24 hours. It tries again in 23 hours.',
    )
    expect(sleeps).toEqual([])
    // a short wait is still waited out, and the queue goes on after a refusal
    const minute = { requests: 1, seconds: MAX_RATE_WAIT_MS / 1000, minGapMs: 0 }
    await limiter.acquire('other', minute)
    await limiter.acquire('other', minute)
    expect(sleeps).toEqual([MAX_RATE_WAIT_MS])
  })

  test('RSS reads one feed a turn of the event loop, so requests are answered in between', async () => {
    const definition = { ...fakeJson(FAKE_ORIGIN), test: { keywords: 'Sintel' } }
    const t = setup({ definitions: [definition] })
    for (const name of ['One', 'Two', 'Three'])
      await t.indexers.add('fake-json', {
        name,
        settings: { passkey: FAKE_CREDENTIALS.jsonPasskey },
      })
    // each feed's guids are written in one transaction; count the turns between the writes
    let turn = 0
    let counting = true
    const tick = () => {
      turn++
      if (counting) setImmediate(tick)
    }
    setImmediate(tick)
    const wrote: number[] = []
    const transaction = t.db.transaction.bind(t.db)
    t.db.transaction = ((...args: Parameters<typeof transaction>) => {
      wrote.push(turn)
      return transaction(...args)
    }) as typeof t.db.transaction
    const result = await t.indexers.rss([], () => null)
    counting = false
    expect(result.read).toBe(3)
    expect(wrote).toHaveLength(3)
    expect(new Set(wrote).size).toBe(3)
  })

  test('RSS passes by an indexer that can’t list its newest releases', async () => {
    const definition = { ...fakeJson(FAKE_ORIGIN), latest: false, test: { keywords: 'Sintel' } }
    const t = setup({ definitions: [definition] })
    await t.indexers.add('fake-json', { settings: { passkey: FAKE_CREDENTIALS.jsonPasskey } })
    const before = t.fake.requests.length
    const result = await t.indexers.rss([], () => null)
    expect(result.read).toBe(0)
    expect(t.fake.requests.length).toBe(before)
  })
})

/** A show's search as the episode search asks it. */
const harbourLights: SearchQuery = {
  title: 'Harbour Lights',
  imdbId: 'tt9900001',
  tv: { season: 3, episode: 7 },
}

describe('EZTV', () => {
  const eztv = catalogDefinition('eztv')
  const route = (url: URL) => {
    if (url.hostname !== 'eztvx.to' || url.pathname !== '/api/get-torrents') return null
    const id = url.searchParams.get('imdb_id')
    return id === '9900001' ? saved('eztv-show.json') : saved('eztv-none.json')
  }

  test('a show is looked up by its IMDb id alone, and its releases read in full', async () => {
    const { ctx, requests } = context(eztv, route)
    const result = await runSearch(ctx, harbourLights)
    expect(result.by).toBe('imdbid')
    // the id without its "tt", the API's most a page; no title, season or episode
    expect(requests.map((u) => u.search)).toEqual(['?imdb_id=9900001&limit=100&page=1'])
    expect(result.releases).toHaveLength(3)
    expect(result.releases[0]).toMatchObject({
      // the site's name after the group's is dropped
      title: 'Harbour Lights S03E07 1080p HEVC x265-GROUP',
      guid: 'eztv:4100003',
      magnet: expect.stringMatching(/^magnet:\?xt=urn:btih:3a5f0c1e/),
      download: null,
      infohash: '3a5f0c1e9b7d2a4c6e8f0a1b3c5d7e9f1a2b3c4d',
      imdbId: 'tt9900001',
      size: 812345678,
      seeders: 214,
      leechers: 31,
      published: new Date(1795500000 * 1000).toISOString(),
    })
    // every title numbers its episode
    const parsed = result.releases.map((r) => parse(r.title))
    expect(parsed.every((p) => p.title === 'Harbour Lights')).toBe(true)
  })

  test('a show without an IMDb id isn’t asked: the API takes no title', async () => {
    const { ctx, requests } = context(eztv, route)
    const result = await runSearch(ctx, { ...harbourLights, imdbId: null })
    expect(requests).toHaveLength(0)
    expect(result).toMatchObject({ releases: [], by: 'none' })
  })

  test('an id EZTV doesn’t know answers without torrents: nothing found', async () => {
    const { ctx } = context(eztv, route)
    const result = await runSearch(ctx, { ...harbourLights, imdbId: 'tt9900002' })
    expect(result.releases).toEqual([])
  })

  test('its test lists the newest releases of every show', async () => {
    const { ctx, requests } = context(eztv, () => saved('eztv-show.json'))
    const result = await runSearch(ctx, { keywords: eztv.test.keywords })
    expect(requests[0]?.searchParams.has('imdb_id')).toBe(false)
    expect(result.releases).toHaveLength(3)
  })

  test('a film’s search passes it by', () => {
    expect(servesFilms(eztv)).toBe(false)
    expect(onlyAnime(eztv)).toBe(false)
  })
})

describe('Nyaa', () => {
  const nyaa = catalogDefinition('nyaa')
  const route = (url: URL) =>
    url.hostname === 'nyaa.si' && url.searchParams.get('page') === 'rss'
      ? saved('nyaa-search.xml')
      : null

  test('a show is searched by its words, in Anime, and the feed’s own elements read', async () => {
    const { ctx, requests } = context(nyaa, route)
    const result = await runSearch(ctx, { title: 'Kumo no Michi', tv: { season: 2, episode: 7 } })
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      page: 'rss',
      q: 'Kumo no Michi S02E07',
      c: '1_0',
      f: '0',
    })
    // the music video isn't a show's
    expect(result.releases.map((r) => r.guid)).toEqual([
      'https://nyaa.si/view/9000003',
      'https://nyaa.si/view/9000002',
    ])
    expect(result.releases[0]).toMatchObject({
      title: '[SubsPlease] Kumo no Michi S2 - 07 (1080p) [0A1B2C3D].mkv',
      download: 'https://nyaa.si/download/9000003.torrent',
      details: 'https://nyaa.si/view/9000003',
      infohash: '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567',
      size: Math.round(1.4 * 1024 ** 3),
      seeders: 812,
      leechers: 37,
      grabs: 5120,
      categories: [5070],
      published: '2026-11-18T17:31:00.000Z',
    })
  })

  test('its test keeps every kind, though none is a film’s', async () => {
    const { ctx, requests } = context(nyaa, route)
    const result = await runSearch(ctx, { keywords: '' })
    expect(requests[0]?.searchParams.get('q')).toBeNull()
    expect(result.releases).toHaveLength(3)
  })

  test('it lists only anime: the automatic search and a film’s pass it by', () => {
    expect(onlyAnime(nyaa)).toBe(true)
    expect(servesFilms(nyaa)).toBe(false)
    expect(searchable(nyaa)).toBe(true)
  })
})

describe('the feeds of newest releases: SubsPlease and showRSS', () => {
  const subsplease = catalogDefinition('subsplease')
  const showrss = catalogDefinition('showrss')

  test('SubsPlease: its feed read, magnets and sizes', async () => {
    const { ctx, requests } = context(subsplease, (url) =>
      url.hostname === 'subsplease.org' && url.pathname === '/rss/'
        ? saved('subsplease-rss.xml')
        : null,
    )
    const result = await runSearch(ctx, { keywords: subsplease.test.keywords })
    expect(requests.map((u) => u.href)).toEqual(['https://subsplease.org/rss/'])
    expect(result.releases).toHaveLength(2)
    expect(result.releases[0]).toMatchObject({
      title: '[SubsPlease] Kumo no Michi S2 - 07 (1080p) [0A1B2C3D].mkv',
      guid: 'BIFSYPKOL5QHDEUTUS24NVXI7EASGRLH',
      magnet: expect.stringMatching(/^magnet:\?xt=urn:btih:BIFSYPKOL5QHDEUTUS24NVXI7EASGRLH/),
      download: null,
      size: Math.round(1.39 * 1024 ** 3),
      published: '2026-11-18T17:30:12.000Z',
    })
  })

  test('showRSS: the release’s own name, its hash, and no size from a magnet’s enclosure', async () => {
    const { ctx, requests } = context(showrss, (url) =>
      url.hostname === 'showrss.info' && url.pathname === '/other/all.rss'
        ? saved('showrss-all.xml')
        : null,
    )
    const result = await runSearch(ctx, { keywords: showrss.test.keywords })
    expect(requests).toHaveLength(1)
    expect(result.releases.map((r) => r.title)).toEqual([
      'Harbour Lights S03E07 720p HDTV H264 GROUP',
      'Harbour Lights S03E07 1080p HDTV H264 OTHER',
    ])
    expect(result.releases[0]).toMatchObject({
      infohash: '4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f',
      magnet: expect.stringMatching(/^magnet:\?xt=urn:btih:4D6F8A0C/),
      size: null,
    })
  })

  test('neither can be searched: a show’s search asks nothing of them', async () => {
    for (const def of [subsplease, showrss]) {
      expect(searchable(def)).toBe(false)
      const { ctx, requests } = context(def, () => '')
      const result = await runSearch(ctx, harbourLights)
      expect(requests).toHaveLength(0)
      expect(result.releases).toEqual([])
    }
  })
})

// HT-127: the general film and show sites, each keeping adult and every other kind out by a
// required `category` field that matches only the film and TV ids it maps
const harbourLightsS1: SearchQuery = { ...harbourLights, tv: { season: 1, episode: 2 } }

describe('The Pirate Bay', () => {
  const tpb = catalogDefinition('thepiratebay')
  const FILMS = '201,202,207,209,210,211'
  const route = (url: URL) => {
    if (url.hostname !== 'apibay.org' || url.pathname !== '/q.php') return null
    const q = url.searchParams.get('q')
    if (q === 'tt1727587') return saved('thepiratebay-imdb.json')
    if (q === 'category:200') return saved('thepiratebay-video.json')
    return saved('thepiratebay-none.json')
  }

  test('finds a film by its IMDb id in the film categories, dropping every other kind', async () => {
    const { ctx, requests } = context(tpb, route)
    const result = await runSearch(ctx, sintel)
    expect(result.by).toBe('imdbid')
    expect(requests.map((u) => [u.searchParams.get('q'), u.searchParams.get('cat')])).toEqual([
      ['tt1727587', FILMS],
    ])
    // the clip (204) and the adult film (505) aren't listed, though the answer holds them
    expect(result.releases.map((r) => r.title)).toEqual([
      'Sintel.2010.1080p.WEB.H264-CLASSiCALHD',
      'Sintel.2010.HDRip.XviD.AC3-ViSiON',
    ])
    expect(result.releases[0]).toMatchObject({
      guid: 'thepiratebay:79925957',
      infohash: '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d',
      magnet: expect.stringMatching(
        /^magnet:\?xt=urn:btih:1A2B3C4D5E6F708192A3B4C5D6E7F8091A2B3C4D&dn=Sintel\.2010\.1080p.*&tr=udp%3A%2F%2Ftracker\.opentrackr\.org/,
      ),
      download: null,
      details: 'https://thepiratebay.org/description.php?id=79925957',
      categories: [2040],
      imdbId: 'tt1727587',
      size: 583_689_809,
      seeders: 22,
      leechers: 3,
      published: new Date(1753213824 * 1000).toISOString(),
    })
    expect(result.releases[1]).toMatchObject({ categories: [2000], imdbId: null })
  })

  test('without an IMDb id it searches the title and year; nothing found is no results', async () => {
    const { ctx, requests } = context(tpb, route)
    const result = await runSearch(ctx, { ...sintel, imdbId: null })
    expect(requests.map((u) => [u.searchParams.get('q'), u.searchParams.get('cat')])).toEqual([
      ['Sintel 2010', FILMS],
    ])
    // the one row "No results returned", id 0, isn't a release
    expect(result).toMatchObject({ releases: [], by: 'title' })
  })

  test('a show is searched by its title and episode in the TV categories', async () => {
    const { ctx, requests } = context(tpb, route)
    await runSearch(ctx, harbourLightsS1)
    expect(requests.map((u) => [u.searchParams.get('q'), u.searchParams.get('cat')])).toEqual([
      ['Harbour Lights S01E02', '205,208,212'],
    ])
  })

  test('its newest are Video’s browse, without the music video', async () => {
    const { ctx, requests } = context(tpb, route)
    const result = await runSearch(ctx, { keywords: '', both: true })
    // main.js sends no cat with a browse; the engine leaves an empty value out
    expect(requests[0]?.search).toBe('?q=category%3A200')
    expect(result.releases.map((r) => [r.title, r.categories])).toEqual([
      ['Harbour Lights S01E02 720p HDTV x264-GRP', [5040]],
      ['Sintel.2010.2160p.WEB.H265-GRP', [2045]],
    ])
    expect(servesFilms(tpb)).toBe(true)
    expect(tpb.latest).toBe(true)
  })
})

describe('LimeTorrents', () => {
  const lime = catalogDefinition('limetorrents')
  const route = (url: URL) => {
    if (url.hostname !== 'www.limetorrents.fun') return null
    if (url.pathname.startsWith('/search/movies/')) return saved('limetorrents-movies.html')
    if (url.pathname.startsWith('/search/tv/')) return saved('limetorrents-tv.html')
    return null
  }

  test('searches films on the Movies page, dropping the sponsored row and Other', async () => {
    const { ctx, requests } = context(lime, route)
    const result = await runSearch(ctx, sintel)
    // it takes no id: the title and year, as the search form would send them
    expect(result.by).toBe('title')
    expect(requests.map((u) => u.pathname)).toEqual(['/search/movies/Sintel%202010/'])
    expect(result.releases.map((r) => r.title)).toEqual([
      'Sintel 2010 1080p WEB H264-GRP',
      'Sintel.2010.2K.X264-VODO',
    ])
    expect(result.releases[0]).toMatchObject({
      guid: 'limetorrents:8192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4',
      infohash: '8192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4',
      magnet:
        'magnet:?xt=urn:btih:8192A3B4C5D6E7F8091A2B3C4D5E6F708192A3B4&dn=Sintel%202010%201080p%20WEB%20H264-GRP',
      download: null,
      details: 'https://www.limetorrents.fun/Sintel-2010-1080p-WEB-H264-GRP-torrent-19099188.html',
      categories: [2000],
      size: Math.round(556.65 * 1024 * 1024),
      seeders: 4,
      leechers: 5,
      published: new Date(FAKE_NOW - 3 * 24 * 60 * 60 * 1000).toISOString(),
    })
  })

  test('searches a show’s episode on the TV page', async () => {
    const { ctx, requests } = context(lime, route)
    const result = await runSearch(ctx, harbourLightsS1)
    expect(requests.map((u) => u.pathname)).toEqual(['/search/tv/Harbour%20Lights%20S01E02/'])
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Harbour Lights S01E02 1080p WEB H264-GRP',
        categories: [5000],
      }),
    ])
  })

  test('its newest list has no hashes, so it tests with keywords and RSS passes it by', () => {
    expect(lime.latest).toBe(false)
    expect(lime.test.keywords).toBe('Sintel')
    expect(servesFilms(lime)).toBe(true)
  })
})

// TorrentDownload (HT-144), against pages written by hand in the shape torrentdownload.info served
// on 2026-12-01. Not Torrent Downloads (torrentdownloads.pro), which has its own definition.
describe('TorrentDownload', () => {
  const td = catalogDefinition('torrentdownload') as Extract<Definition, { kind: 'html' }>
  const route = (url: URL) => {
    if (url.hostname !== 'www.torrentdownload.info' || url.pathname !== '/search') return null
    const q = url.searchParams.get('q') ?? ''
    return q.startsWith('Harbour Lights')
      ? saved('torrentdownload-tv.html')
      : saved('torrentdownload-search.html')
  }

  test('searches by words and keeps films, each with the hash its row links', async () => {
    const { ctx, requests } = context(td, route)
    const result = await runSearch(ctx, sintel)
    expect(result.by).toBe('title')
    expect(requests.map((u) => u.href)).toEqual([
      'https://www.torrentdownload.info/search?q=Sintel+2010',
    ])
    // the sponsored row, Other (where adult is filed), the game and the soundtrack are dropped
    expect(result.releases.map((r) => [r.title, r.categories])).toEqual([
      ['Sintel 2010 1080p WEB H264-GRP', [2000]],
      ['Sintel (2010) 2160p DMRip x265-GRP', [2000]],
    ])
    expect(result.releases[0]).toMatchObject({
      guid: 'torrentdownload:c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7',
      infohash: 'c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7',
      magnet:
        'magnet:?xt=urn:btih:C4D5E6F708192A3B4C5D6E7F8091A2B3C4D5E6F7&dn=Sintel%202010%201080p%20WEB%20H264-GRP',
      download: null,
      details:
        'https://www.torrentdownload.info/C4D5E6F708192A3B4C5D6E7F8091A2B3C4D5E6F7/Sintel-2010-1080p-WEB-H264-GRP',
      size: Math.round(556.65 * 1024 * 1024),
      seeders: 1204,
      leechers: 5,
      published: new Date(FAKE_NOW - 3 * 24 * 60 * 60 * 1000).toISOString(),
    })
  })

  test('finds a show’s episode by its words', async () => {
    const { ctx, requests } = context(td, route)
    const result = await runSearch(ctx, harbourLightsS1)
    expect(requests.map((u) => u.searchParams.get('q'))).toEqual(['Harbour Lights S01E02'])
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: 'Harbour Lights S01E02 1080p WEB H264-GRP',
        categories: [5000],
      }),
    ])
  })

  test('maps Movies, TV shows and Music by the name each row gives, and nothing else', () => {
    const releases = scrapeHtml(
      {
        definition: td,
        config: {},
        pageUrl: 'https://www.torrentdownload.info/search?q=sintel',
        mapCategory: (text) =>
          td.categories.find((c) => c.id.toLowerCase() === text.toLowerCase())?.standard ?? null,
        now: FAKE_NOW,
      },
      loadHtml(saved('torrentdownload-search.html')),
    )
    expect(releases.map((r) => [r.title, r.categories])).toEqual([
      ['Sintel 2010 1080p WEB H264-GRP', [2000]],
      ['Sintel (2010) 2160p DMRip x265-GRP', [2000]],
      ['Sintel Original Soundtrack 2010 FLAC', [3000]],
    ])
  })

  test('its newest list isn’t read, so it tests with keywords and RSS passes it by', () => {
    expect(td.latest).toBe(false)
    expect(td.test.keywords).toBe('Sintel')
    expect(td.minEngineVersion).toBe('1.4.0')
    expect(td.rateLimit?.minGapMs).toBeGreaterThanOrEqual(1000)
    expect(servesFilms(td)).toBe(true)
  })
})

// The anime sites of HT-131: nekoBT, Bangumi Moe and Shana Project, each against answers written
// by hand in the shape it served on 2026-11-30, for the made-up anime Kumo no Michi and the made-up
// anime film Hoshi no Kaze.
const hoshiNoKaze: SearchQuery = { title: 'Hoshi no Kaze', year: 2024, tmdbId: 9000001 }
const kumoNoMichi: SearchQuery = { title: 'Kumo no Michi', tv: { season: 2, episode: 7 } }

describe('nekoBT', () => {
  const nekobt = catalogDefinition('nekobt')
  const route = (url: URL) => {
    if (url.hostname !== 'nekobt.to' || url.pathname !== '/api/torznab/api') return null
    if (url.searchParams.get('t') !== 'search') return null
    return url.searchParams.get('tmdbid') ? saved('nekobt-film.xml') : saved('nekobt-search.xml')
  }

  test('finds a film by its TMDB id with t=search, the function its API documents', async () => {
    const { ctx, requests } = context(nekobt, route)
    const result = await runSearch(ctx, hoshiNoKaze)
    expect(result.by).toBe('tmdbid')
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      t: 'search',
      tmdbid: '9000001',
    })
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: '[Group] Hoshi no Kaze (2024) (BD 1080p HEVC Opus) {Tags:L3;V9;C2;A=ja;S=en;}',
        guid: 'https://nekobt.to/torrents/100000000002',
        infohash: '2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e',
        size: 8_589_934_592,
        seeders: 12,
        leechers: 1,
        grabs: 95,
      }),
    ])
    expect(result.releases[0]?.categories).toContain(2000)
    expect(result.releases[0]?.magnet).toStartWith(
      'magnet:?xt=urn:btih:2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e',
    )
  })

  test('finds an episode by its words, and drops the film', async () => {
    const { ctx, requests } = context(nekobt, route)
    const result = await runSearch(ctx, kumoNoMichi)
    expect(requests[0]?.searchParams.get('q')).toBe('Kumo no Michi S02E07')
    expect(result.releases.map((r) => r.guid)).toEqual(['https://nekobt.to/torrents/100000000001'])
    expect(result.releases[0]?.categories).toContain(5070)
  })

  test('its test and newest read keep the episodes beside the films (engine 1.3)', async () => {
    const { ctx, requests } = context(nekobt, route)
    const result = await runSearch(ctx, { keywords: '' })
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({ t: 'search' })
    expect(result.releases).toHaveLength(2)
  })

  test('it lists only anime, films among them: the automatic show search passes it by', () => {
    expect(nekobt.minEngineVersion).toBe('1.3.0')
    expect(onlyAnime(nekobt)).toBe(true)
    expect(servesFilms(nekobt)).toBe(true)
    expect(searchable(nekobt)).toBe(true)
  })
})

describe('Bangumi Moe', () => {
  const bangumi = catalogDefinition('bangumi-moe')
  /** Like `context`, but keeps each request's form body too: the site's API takes a POST. */
  function posting() {
    const sent: { path: string; method: string; body: Record<string, string> }[] = []
    const { ctx } = context(bangumi, () => null)
    ctx.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')))
      sent.push({ path: url.pathname, method: init?.method ?? 'GET', body })
      const file =
        url.hostname !== 'bangumi.moe'
          ? null
          : url.pathname === '/api/torrent/search' && body.type === 'tag'
            ? 'bangumi-moe-tag.json'
            : url.pathname === '/api/v2/torrent/search' && body.query === 'Hoshi no Kaze 2024'
              ? 'bangumi-moe-search.json'
              : url.pathname === '/api/v2/torrent/search'
                ? 'bangumi-moe-none.json'
                : null
      return file
        ? new Response(saved(file), { headers: { 'content-type': 'application/json' } })
        : new Response('not found', { status: 404 })
    }) as RunContext['fetch']
    return { ctx, sent }
  }

  test('posts a title search to its v2 search, as its own pages do', async () => {
    const { ctx, sent } = posting()
    const result = await runSearch(ctx, hoshiNoKaze)
    expect(sent[0]).toEqual({
      path: '/api/v2/torrent/search',
      method: 'POST',
      body: { query: 'Hoshi no Kaze 2024', type: '', tag_id: '' },
    })
    expect(result.releases).toEqual([
      expect.objectContaining({
        title: '[字幕组] 星之风 / Hoshi no Kaze (2024) [BDRip 1080p HEVC FLAC]',
        guid: 'bangumi-moe:6b0000000000000000000002',
        details: 'https://bangumi.moe/torrent/6b0000000000000000000002',
        infohash: '4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70',
        categories: [2000],
        size: Math.round(8.02 * 1024 ** 3),
        seeders: 9,
        leechers: 1,
        grabs: 60,
        published: '2026-10-17T08:00:00.000Z',
      }),
    ])
    expect(result.releases[0]?.magnet).toBe(
      'magnet:?xt=urn:btih:4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70&dn=%5B%E5%AD%97%E5%B9%95%E7%BB%84%5D%20%E6%98%9F%E4%B9%8B%E9%A3%8E%20%2F%20Hoshi%20no%20Kaze%20(2024)%20%5BBDRip%201080p%20HEVC%20FLAC%5D',
    )
  })

  test('a search that finds nothing answers {}: no results, not an error', async () => {
    const { ctx } = posting()
    const result = await runSearch(ctx, kumoNoMichi)
    expect(result.releases).toEqual([])
  })

  test('its newest are the Anime tag’s, episodes and films, without the music', async () => {
    const { ctx, sent } = posting()
    const result = await runSearch(ctx, { keywords: '' })
    expect(sent[0]).toEqual({
      path: '/api/torrent/search',
      method: 'POST',
      body: { query: '', type: 'tag', tag_id: '549ef207fe682f7549f1ea90' },
    })
    expect(result.releases.map((r) => r.categories)).toEqual([[5070], [2000]])
  })

  test('it lists only anime, films among them: the automatic show search passes it by', () => {
    expect(bangumi.minEngineVersion).toBe('1.3.0')
    expect(onlyAnime(bangumi)).toBe(true)
    expect(servesFilms(bangumi)).toBe(true)
  })
})

describe('Shana Project', () => {
  const shana = catalogDefinition('shanaproject')
  const route = (url: URL) =>
    url.hostname === 'www.shanaproject.com' && (url.pathname === '/search/' || url.pathname === '/')
      ? saved('shanaproject-search.html')
      : null

  test('searches a show’s title, reads the file names and the dates in UTC', async () => {
    const { ctx, requests } = context(shana, route)
    const result = await runSearch(ctx, { keywords: 'Kumo no Michi' })
    expect(requests.map((u) => `${u.pathname}${u.search}`)).toEqual([
      '/search/?title=Kumo+no+Michi',
    ])
    expect(result.releases.map((r) => r.title)).toEqual([
      '[Fansub] Kumo no Michi S2 - 07 (1080p) [0A1B2C3D].mkv',
      '[Fansub] Kumo no Michi S2 - 06 (1080p) [1B2C3D4E].mkv',
      '[Fansub] Kumo no Michi S2 - 05 (1080p) [2C3D4E5F].mkv',
    ])
    expect(result.releases[0]).toMatchObject({
      guid: 'shanaproject:900002',
      download: 'https://www.shanaproject.com/download/900002/',
      details: 'https://nyaa.si/view/9000003',
      // the row's "Hash" is the file's CRC32, not the torrent's
      infohash: null,
      size: Math.round(1.4 * 1024 ** 3),
      seeders: null,
      categories: [5070],
      published: '2026-10-18T17:31:00.000Z',
    })
    // "noon", and an hour without minutes
    expect(result.releases.map((r) => r.published)).toEqual([
      '2026-10-18T17:31:00.000Z',
      '2026-09-11T12:00:00.000Z',
      '2026-09-04T09:00:00.000Z',
    ])
  })

  test('its newest are its home page’s', async () => {
    const { ctx, requests } = context(shana, route)
    const result = await runSearch(ctx, { keywords: '' })
    expect(requests.map((u) => `${u.pathname}${u.search}`)).toEqual(['/'])
    expect(result.releases).toHaveLength(3)
  })

  test('it lists only anime and no films', () => {
    expect(onlyAnime(shana)).toBe(true)
    expect(servesFilms(shana)).toBe(false)
  })
})

// The music sites of HT-132: PandaCD's and BT.etree's feeds of their newest releases, against
// answers written by hand in each feed's shape on 2026-11-30, and The Pirate Bay's and LimeTorrents'
// music mapped to the audio group (engine 1.4)
describe('the music feeds: PandaCD and BT.etree', () => {
  const pandacd = catalogDefinition('pandacd')
  const etree = catalogDefinition('etree')

  test('PandaCD: its feed of new uploads, each linking its .torrent', async () => {
    const { ctx, requests } = context(pandacd, (url) =>
      url.hostname === 'pandacd.io' && url.pathname === '/index.php'
        ? saved('pandacd-feed.xml')
        : null,
    )
    const result = await runSearch(ctx, { keywords: pandacd.test.keywords })
    expect(requests.map((u) => u.href)).toEqual([
      'https://pandacd.io/index.php?p=feeds&type=torrents_all',
    ])
    expect(result.releases.map((r) => r.title)).toEqual([
      'Harbour Lights Ensemble - Tidal Notes [2024 / FLAC / Lossless / WEB]',
      'Harbour Lights Ensemble - Tidal Notes [2024 / MP3 / V0 (VBR) / WEB]',
    ])
    expect(result.releases[0]).toMatchObject({
      guid: 'https://pandacd.io/index.php?p=release&action=download&id=90002',
      download: 'https://pandacd.io/index.php?p=release&action=download&id=90002',
      magnet: null,
      details: 'https://pandacd.io/index.php?p=release&id=40001#thread',
      // the feed gives no size or seeders
      size: null,
      seeders: null,
      published: '2026-11-29T14:46:23.000Z',
    })
  })

  test('BT.etree: its feed, the enclosure as the .torrent and the guid as its page', async () => {
    const { ctx, requests } = context(etree, (url) =>
      url.hostname === 'bt.etree.org' && url.pathname === '/rss/bt_etree_org.rdf'
        ? saved('etree-feed.rdf')
        : null,
    )
    const result = await runSearch(ctx, { keywords: etree.test.keywords })
    expect(requests.map((u) => u.href)).toEqual(['https://bt.etree.org/rss/bt_etree_org.rdf'])
    expect(result.releases).toHaveLength(2)
    expect(result.releases[0]).toMatchObject({
      title: 'Harbour Lights Band The Pier Ballroom 11/28/2026 (FOB 24 Bit)',
      download: 'http://bt.etree.org/download.php/900002/hlb2026-11-28.flac24.torrent',
      details: 'http://bt.etree.org/details.php?id=900002',
      size: null,
      // its dates name no zone, so they're read as the server's own time (ECMAScript's Date.parse)
      published: new Date('2026-11-29T14:27:57').toISOString(),
    })
  })

  test('each lists only music and can’t be searched: no film’s or show’s search asks it', async () => {
    expect(pandacd.categories.map((c) => c.standard)).toEqual([3000])
    expect(etree.categories.map((c) => c.standard)).toEqual([3040])
    for (const def of [pandacd, etree]) {
      expect(def.minEngineVersion).toBe('1.4.0')
      expect(onlyMusic(def)).toBe(true)
      expect(servesFilms(def)).toBe(false)
      expect(searchable(def)).toBe(false)
      const { ctx, requests } = context(def, () => '')
      expect((await runSearch(ctx, harbourLights)).releases).toEqual([])
      expect(requests).toHaveLength(0)
    }
  })

  test('a site with films or shows, or a feed whose caps say, isn’t music-only', () => {
    for (const id of ['thepiratebay', 'limetorrents', 'yts', 'generic-torznab', 'generic-rss'])
      expect(onlyMusic(catalogDefinition(id))).toBe(false)
  })
})

describe('music on The Pirate Bay and LimeTorrents', () => {
  const tpb = catalogDefinition('thepiratebay') as Extract<Definition, { kind: 'json' }>
  const lime = catalogDefinition('limetorrents') as Extract<Definition, { kind: 'html' }>
  const mapCategory = (def: Definition) => (text: string) =>
    def.categories.find((c) => c.id === text || c.name === text)?.standard ?? null
  const scrapeContext = <D extends Definition>(definition: D) => ({
    definition,
    config: {},
    pageUrl: 'https://example.org/',
    mapCategory: mapCategory(definition),
    now: FAKE_NOW,
  })
  const row = (id: string, category: string) => ({
    id,
    name: `Harbour Lights Ensemble - Tidal Notes (2024) ${category}`,
    info_hash: `${id}`.padStart(40, 'A'),
    seeders: '1',
    leechers: '0',
    size: '1000',
    num_files: '1',
    added: '1796093600',
    category,
    imdb: '',
  })

  test('The Pirate Bay: Music, FLAC and Music videos are audio; audiobooks and clips stay out', () => {
    expect(tpb.version).toBe('1.1.0')
    expect(tpb.minEngineVersion).toBe('1.4.0')
    const releases = scrapeJson(
      scrapeContext(tpb),
      JSON.stringify([
        row('1', '101'),
        row('2', '104'),
        row('3', '203'),
        row('4', '102'),
        row('5', '103'),
      ]),
    )
    expect(releases.map((r) => r.categories)).toEqual([[3000], [3040], [3020]])
  })

  test('LimeTorrents: a row in Music is audio', () => {
    expect(lime.version).toBe('1.1.0')
    expect(lime.minEngineVersion).toBe('1.4.0')
    const page = saved('limetorrents-tv.html').replace('- in TV shows', '- in Music')
    const releases = scrapeHtml(scrapeContext(lime), loadHtml(page))
    expect(releases.map((r) => r.categories)).toEqual([[3000]])
  })

  test('a film’s search still asks only for films, and keeps no music', async () => {
    const { ctx, requests } = context(tpb, () => JSON.stringify([row('1', '101'), row('6', '207')]))
    const result = await runSearch(ctx, sintel)
    expect(requests[0]?.searchParams.get('cat')).toBe('201,202,207,209,210,211')
    expect(result.releases.map((r) => r.categories)).toEqual([[2040]])
  })
})
