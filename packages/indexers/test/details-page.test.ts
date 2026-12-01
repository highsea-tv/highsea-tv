// SPDX-License-Identifier: AGPL-3.0-only
// Engine 1.5's details-page step (HT-134): a site whose search rows carry no magnet or torrent link
// gives it on each release's own page, read only when a release is grabbed. Torrent Downloads runs
// against hand-written pages in the shape it served (test/fake/sites/); nothing leaves the process.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeClock } from '@highsea-tv/core'
import {
  type Definition,
  engineSupports,
  formatIssues,
  validateDefinition,
} from '@highsea-tv/schemas/indexers'
import { type RunContext, readDetails, runSearch } from '../src/engine.ts'
import { IndexerError } from '../src/http.ts'
import type { IndexerRelease } from '../src/release.ts'
import { loadHtml, scrapeHtml } from '../src/scrape.ts'
import { FAKE_NOW } from './fake/index.ts'
import { catalogDefinition, setup, sintelSearch } from './helpers.ts'

const SITES = join(import.meta.dir, 'fake/sites')
const saved = (file: string) => readFileSync(join(SITES, file), 'utf8')
const HOST = 'www.torrentdownloads.pro'
const PAGE = `https://${HOST}/torrent/1600000001/Sintel-2010-720p-SURROUND-x264-GRP`
const HASH = 'b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0'

type Answer = string | { status: number; body?: string; headers?: Record<string, string> } | null

/** Answers each request from `route`; a null answer is a 404. Counts the rate limiter's turns. */
function context(definition: Definition, route: (url: URL) => Answer) {
  const requests: { url: URL; cookie: string | null; agent: string | null }[] = []
  let turns = 0
  const fetch = async (input: Request | string | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const headers = new Headers(init?.headers)
    requests.push({ url, cookie: headers.get('cookie'), agent: headers.get('user-agent') })
    const answer = route(url)
    if (answer === null) return new Response('not found', { status: 404 })
    if (typeof answer === 'string')
      return new Response(answer, { headers: { 'content-type': 'text/html' } })
    return new Response(answer.body ?? '', { status: answer.status, headers: answer.headers })
  }
  const ctx: RunContext = {
    definition,
    settings: {},
    session: null,
    caps: null,
    fetch: fetch as RunContext['fetch'],
    timeoutMs: 2000,
    now: createFakeClock(FAKE_NOW).now,
    beforeRequest: async () => {
      turns++
    },
  }
  return { ctx, requests, turns: () => turns }
}

const site = (url: URL): Answer => {
  if (url.hostname !== HOST) return null
  if (url.pathname === '/search/') return saved('torrentdownloads-search.html')
  if (url.pathname.startsWith('/torrent/1600000001/')) return saved('torrentdownloads-details.html')
  return null
}

describe('Torrent Downloads: the search', () => {
  const td = catalogDefinition('torrentdownloads') as Extract<Definition, { kind: 'html' }>

  test('lists rows without reading any release’s page', async () => {
    const { ctx, requests } = context(td, site)
    const result = await runSearch(ctx, { keywords: 'Sintel' })
    expect(requests.map((r) => r.url.href)).toEqual([`https://${HOST}/search/?search=Sintel`])
    // a film's search keeps the films (the engine's keepKind)
    expect(result.releases.map((r) => [r.title, r.categories])).toEqual([
      ['Sintel 2010 720p SURROUND x264-GRP', [2000]],
      ['Sintel 2010 1080p BluRay x264-GRP', [2000]],
    ])
    expect(result.releases[0]).toMatchObject({
      guid: PAGE,
      details: PAGE,
      download: null,
      magnet: null,
      infohash: null,
      size: 228_946_084, // 218.34 MiB
      seeders: 21,
      leechers: 3,
    })
  })

  test('reads films and episodes, and drops the sponsored rows, Other and the game', () => {
    const releases = scrapeHtml(
      {
        definition: td,
        config: {},
        pageUrl: `https://${HOST}/search/?search=Sintel`,
        mapCategory: (text) => td.categories.find((c) => c.id === text)?.standard ?? null,
        now: FAKE_NOW,
      },
      loadHtml(saved('torrentdownloads-search.html')),
    )
    expect(releases.map((r) => [r.title, r.categories])).toEqual([
      ['Sintel 2010 720p SURROUND x264-GRP', [2000]],
      ['Sintel 2010 1080p BluRay x264-GRP', [2000]],
      // the link's text is cut short; its title isn't, and loses the site's leading "- "
      ['Harbour Lights S01E01 Pilot 1080p WEB H264-GRP', [5000]],
    ])
  })
})

describe('readDetails', () => {
  const td = catalogDefinition('torrentdownloads') as Extract<Definition, { kind: 'html' }>
  const release = async () => {
    const { ctx } = context(td, site)
    return (await runSearch(ctx, { keywords: 'Sintel' })).releases[0] as IndexerRelease
  }

  test('reads the release’s page once, through the rate limit, and fills in its magnet', async () => {
    const found = await release()
    const { ctx, requests, turns } = context(td, site)
    const { release: filled, session } = await readDetails(ctx, found)
    expect(requests.map((r) => r.url.href)).toEqual([PAGE])
    expect(requests[0]?.agent).toBe('highsea')
    expect(turns()).toBe(1)
    expect(session).toBeNull()
    expect(filled.magnet).toStartWith(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=Sintel`)
    expect(filled.infohash).toBe(HASH)
    // the row's own values stay: its name, its page, its counts
    expect(filled).toMatchObject({ title: found.title, guid: PAGE, details: PAGE, seeders: 21 })
  })

  test('refuses a page on another host, and sends nothing', async () => {
    const found = await release()
    const { ctx, requests } = context(td, site)
    for (const details of [
      'https://www.torrentdownload.info/torrent/1600000001/Sintel',
      `http://${HOST}.example.org/torrent/1/`,
      `ftp://${HOST}/torrent/1/`,
    ]) {
      const err = await readDetails(ctx, { ...found, details }).catch((e) => e)
      expect(err).toBeInstanceOf(IndexerError)
      expect(err.message).toContain('another host')
    }
    expect(requests).toEqual([])
  })

  test('refuses a redirect to another host, and follows one on its own', async () => {
    const found = await release()
    const moved = `https://${HOST}/torrent/1600000001/Sintel-moved`
    const away = context(td, (url) =>
      url.href === PAGE
        ? { status: 302, headers: { location: 'https://elsewhere.example/x' } }
        : null,
    )
    const err = await readDetails(away.ctx, found).catch((e) => e)
    expect(err.message).toContain('another host')
    expect(away.requests.map((r) => r.url.href)).toEqual([PAGE])

    const home = context(td, (url) =>
      url.href === PAGE ? { status: 301, headers: { location: moved } } : site(url),
    )
    const { release: filled } = await readDetails(home.ctx, found)
    expect(home.requests.map((r) => r.url.href)).toEqual([PAGE, moved])
    expect(home.turns()).toBe(2)
    expect(filled.infohash).toBe(HASH)
  })

  test('names a Cloudflare challenge on the page as one', async () => {
    const found = await release()
    const { ctx } = context(td, () => ({
      status: 403,
      body: '<!doctype html><title>Just a moment...</title>',
      headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
    }))
    const err = await readDetails(ctx, found).catch((e) => e)
    expect(err).toBeInstanceOf(IndexerError)
    expect(err.kind).toBe('unavailable')
    expect(err.message).toContain('Cloudflare challenge')
  })

  test('a page without its magnet says the layout changed', async () => {
    const found = await release()
    const page = saved('torrentdownloads-details.html').replace(/<a href="magnet:[^"]*">/, '<a>')
    const { ctx } = context(td, () => page)
    const err = await readDetails(ctx, found).catch((e) => e)
    expect(err.kind).toBe('parse')
    expect(err.message).toContain('layout')
  })

  test('a definition without the step reads nothing', async () => {
    const lime = catalogDefinition('limetorrents')
    const { ctx, requests } = context(lime, site)
    const found = { title: 'x', details: PAGE, download: null, magnet: null, infohash: null }
    expect((await readDetails(ctx, found)).release).toBe(found)
    expect(requests).toEqual([])
  })
})

describe('validation', () => {
  const raw = () =>
    Bun.YAML.parse(
      readFileSync(
        join(import.meta.dir, '../../../catalog/indexers/beta/torrentdownloads.yml'),
        'utf8',
      ),
    ) as Record<string, unknown> & {
      search: Record<string, unknown> & { fields: Record<string, unknown> }
    }
  const errors = (def: unknown) => {
    const result = validateDefinition(def)
    return result.ok ? '' : formatIssues(result.errors)
  }

  test('the definition needs engine 1.5, which a 1.4 server doesn’t have', () => {
    const td = catalogDefinition('torrentdownloads') as Extract<Definition, { kind: 'html' }>
    expect(td.minEngineVersion).toBe('1.5.0')
    expect(engineSupports(td.minEngineVersion)).toBe(true)
    expect(engineSupports(td.minEngineVersion, '1.4.0')).toBe(false)
    expect(errors({ ...raw(), minEngineVersion: '1.4.0' })).toContain(
      'A details page needs minEngineVersion 1.5.0.',
    )
  })

  test('the page is read from a details link every row has', () => {
    const def = raw()
    const { details: _, ...fields } = def.search.fields
    expect(errors({ ...def, search: { ...def.search, fields } })).toContain(
      'A details page is read from the `details` field.',
    )
    const optional = {
      ...def.search.fields,
      details: { selector: 'p > a', attribute: 'href', optional: true },
    }
    expect(errors({ ...def, search: { ...def.search, fields: optional } })).toContain(
      'A details page needs the link on every row.',
    )
  })

  test('the page gives only fetchable and judging fields, by selector', () => {
    const def = raw()
    const details = (fields: Record<string, unknown>) =>
      errors({ ...def, search: { ...def.search, details: { fields } } })
    expect(details({ magnet: { selector: 'a' }, title: { selector: 'h1' } })).toContain(
      'search.details.fields.title: A details page gives only',
    )
    expect(details({ magnet: { path: 'magnet' } })).toContain('read by selector')
    expect(details({ magnet: { text: '{{ .Result.category }}' } })).toContain(
      '.Result.category must be a field read by path or selector.',
    )
    expect(
      details({
        _hash: { selector: 'p' },
        magnet: { text: 'magnet:?xt=urn:btih:{{ .Result._hash }}' },
      }),
    ).toBe('')
    expect(details({ size: { selector: 'p' } })).toContain(
      'Every result needs a download, magnet or infohash.',
    )
  })

  test('only an HTML search has the step', () => {
    const json = catalogDefinition('thepiratebay')
    const withDetails = JSON.parse(JSON.stringify(json))
    withDetails.search.details = { fields: { magnet: { selector: 'a' } } }
    expect(validateDefinition(withDetails).ok).toBe(false)
  })
})

describe('a grab through the release’s page', () => {
  const td = catalogDefinition('torrentdownloads') as Extract<Definition, { kind: 'html' }>
  const routes = (page: (url: URL) => string) => ({
    [HOST]: (url: URL) =>
      url.pathname === '/search/' ? saved('torrentdownloads-search.html') : page(url),
  })

  test('the search reads no page; the grab reads the one it needs and sends its magnet', async () => {
    const pages: string[] = []
    const t = setup({
      definitions: [td],
      sites: routes((url) => {
        pages.push(url.pathname)
        return saved('torrentdownloads-details.html')
      }),
    })
    const { indexer } = await t.indexers.add('torrentdownloads', {})
    const result = await t.indexers.search(sintelSearch())
    expect(result.failed).toEqual([])
    expect(result.releases.length).toBeGreaterThan(0)
    expect(pages).toEqual([])
    const grabbed = await t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: PAGE })
    expect(pages).toEqual(['/torrent/1600000001/Sintel-2010-720p-SURROUND-x264-GRP'])
    expect(grabbed.source).toEqual({
      magnet: expect.stringContaining(`urn:btih:${HASH.toUpperCase()}`),
    })
  })

  test('a page that lost its magnet fails the grab and counts against health', async () => {
    const t = setup({
      definitions: [td],
      sites: routes(() => '<!doctype html><p>Nothing here</p>'),
    })
    const { indexer } = await t.indexers.add('torrentdownloads', {})
    await t.indexers.search(sintelSearch())
    await expect(
      t.indexers.grab({ tmdbId: 45745, indexerId: indexer.id, guid: PAGE }),
    ).rejects.toThrow('Torrent Downloads couldn’t send the release:')
    expect(t.indexers.get(indexer.id).lastError).toContain('layout')
  })
})
