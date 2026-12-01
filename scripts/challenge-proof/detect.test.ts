// SPDX-License-Identifier: AGPL-3.0-only
// X0's proof: its pure parts, offline. The page below is written for the test in the shape of
// 1337x's search page (no cookie, clearance or address; nothing saved from the site).
import { describe, expect, test } from 'bun:test'
import { Framer } from './cdp.ts'
import {
  cookieHeader,
  isChallengeAnswer,
  isChallengeTitle,
  isPassed,
  pageTitle,
  parse1337xSearch,
  parseBrands,
  replayHeaders,
} from './detect.ts'

const SEARCH_PAGE = `<html><head><title>Search sintel - 1337x</title></head><body>
<table class="table-list"><tbody>
<tr><td class="coll-1 name"><a href="/sub/42/0/" class="icon"><i class="flaticon-hd"></i></a><a href="/torrent/1001/Sintel-2010-1080p/">Sintel 2010 1080p</a></td><td class="coll-2 seeds">12</td></tr>
<tr><td class="coll-1 name"><a href="/sub/42/0/" class="icon"></a><a href="/torrent/1002/Sintel-Tom-&amp;-Jerry/">Sintel Tom &amp; Jerry</a><span class="comments">3</span></td></tr>
<tr><td class="coll-1 name"><a href="/sub/42/0/" class="icon"></a></td></tr>
</tbody></table></body></html>`

describe('detecting a challenge', () => {
  test('cf-mitigated: challenge marks one, any case', () => {
    expect(isChallengeAnswer(new Headers({ 'cf-mitigated': 'Challenge' }))).toBe(true)
    expect(isChallengeAnswer(new Headers({ server: 'cloudflare' }))).toBe(false)
  })

  test("the waiting page's title", () => {
    expect(isChallengeTitle('Just a moment...')).toBe(true)
    expect(isChallengeTitle(' just a moment… ')).toBe(true)
    expect(isChallengeTitle('Search sintel - 1337x')).toBe(false)
  })

  test('passed needs the clearance, a page past the challenge and an answer that is not one', () => {
    const passed = {
      title: 'Search sintel - 1337x',
      documentStatus: 200,
      documentChallenged: false,
      hasClearance: true,
    }
    expect(isPassed(passed)).toBe(true)
    expect(isPassed({ ...passed, hasClearance: false })).toBe(false)
    expect(isPassed({ ...passed, title: 'Just a moment...' })).toBe(false)
    expect(isPassed({ ...passed, documentChallenged: true })).toBe(false)
    expect(isPassed({ ...passed, documentStatus: 403 })).toBe(false)
    expect(isPassed({ ...passed, documentStatus: null })).toBe(false)
  })
})

describe("reading 1337x's search page", () => {
  test('each release with its page, entities decoded, cells without a release skipped', () => {
    expect(parse1337xSearch(SEARCH_PAGE)).toEqual([
      { name: 'Sintel 2010 1080p', path: '/torrent/1001/Sintel-2010-1080p/' },
      { name: 'Sintel Tom & Jerry', path: '/torrent/1002/Sintel-Tom-&amp;-Jerry/' },
    ])
    expect(pageTitle(SEARCH_PAGE)).toBe('Search sintel - 1337x')
  })

  test('a page without results', () => {
    expect(parse1337xSearch('<html><title>x</title><p>No results were returned.</p>')).toEqual([])
    expect(pageTitle('<p>no title</p>')).toBeNull()
  })
})

describe("sending the browser's headers again", () => {
  test("in Chrome's order, without what fetch sets, the cookie or a form's own headers", () => {
    const sent: [string, string][] = [
      ['accept', 'text/html'],
      ['accept-encoding', 'gzip'],
      ['accept-language', 'en-US,en;q=0.9'],
      ['cache-control', 'max-age=0'],
      ['content-type', 'application/x-www-form-urlencoded'],
      ['cookie', 'secret'],
      ['Host', '1337x.to'],
      [':authority', '1337x.to'],
      ['origin', 'https://1337x.to'],
      ['priority', 'u=0, i'],
      ['sec-ch-ua', '"Chromium";v="156"'],
      ['sec-ch-ua-arch', '"arm"'],
      ['sec-ch-ua-bitness', '"64"'],
      ['sec-ch-ua-mobile', '?0'],
      ['sec-ch-ua-platform', '"Linux"'],
      ['sec-fetch-dest', 'document'],
      ['sec-fetch-mode', 'navigate'],
      ['sec-fetch-site', 'same-origin'],
      ['sec-fetch-user', '?1'],
      ['upgrade-insecure-requests', '1'],
      ['User-Agent', 'Mozilla/5.0'],
    ]
    expect(replayHeaders(sent).map(([k]) => k)).toEqual([
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'sec-ch-ua-arch',
      'sec-ch-ua-bitness',
      'upgrade-insecure-requests',
      'user-agent',
      'accept',
      'sec-fetch-site',
      'sec-fetch-mode',
      'sec-fetch-user',
      'sec-fetch-dest',
      'accept-language',
      'priority',
    ])
  })

  test('the cookie header and the brands', () => {
    expect(
      cookieHeader([
        { name: 'cf_clearance', value: 'a' },
        { name: 'b', value: 'c' },
      ]),
    ).toBe('cf_clearance=a; b=c')
    expect(parseBrands('"Not:A-Brand";v="8", "Chromium";v="156"')).toEqual([
      { brand: 'Not:A-Brand', version: '8' },
      { brand: 'Chromium', version: '156' },
    ])
  })
})

describe("the protocol's framing", () => {
  test('messages end with a NUL byte and may arrive split or together', () => {
    const f = new Framer()
    expect(f.push('{"id":1}\0{"id"')).toEqual(['{"id":1}'])
    expect(f.push(':2}\0')).toEqual(['{"id":2}'])
    expect(f.push('{"a":1}\0{"b":2}\0')).toEqual(['{"a":1}', '{"b":2}'])
  })
})
