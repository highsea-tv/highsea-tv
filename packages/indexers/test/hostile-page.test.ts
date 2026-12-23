// SPDX-License-Identifier: AGPL-3.0-only
// A page built to hold the server (GHSA-42h4-gpjh-8xhf): domutils 3's `removeSubsets()`, which
// every `.find()` calls, searched its whole list for each node and each of its ancestors. A 39 KB
// page took 13 s on an M2 Max. `patches/domutils@3.2.2.patch` carries domutils 4.1.0's version,
// since cheerio 1.2.0 doesn't work with domutils 4. This fails if an upgrade drops the patch.
import { describe, expect, test } from 'bun:test'
import { loadHtml } from '../src/scrape.ts'

const timed = (html: string, selector: string) => {
  const $ = loadHtml(html)
  const started = performance.now()
  const found = $(selector).find('a').length
  return { found, ms: performance.now() - started }
}

describe('a page built to hold the server', () => {
  test('thousands of cells inside thousands of nested elements', () => {
    const page = `${'<b>'.repeat(4000)}<tr>${'<i><a>x</a></i>'.repeat(4000)}`
    const { found, ms } = timed(page, 'tr')
    expect(found).toBe(4000)
    expect(ms).toBeLessThan(1500)
  })

  test('a row with 40,000 cells', () => {
    const { found, ms } = timed(`<tr>${'<i></i>'.repeat(40_000)}<a>x</a></tr>`, 'tr')
    expect(found).toBe(1)
    expect(ms).toBeLessThan(1000)
  })

  test('nested rows still give each match once, in the page’s order', () => {
    const $ = loadHtml(
      '<ul><li id="1"><ul><li id="2"><a>x</a></li></ul></li><li id="3"><a>y</a></li></ul>',
    )
    expect(
      $('li')
        .find('a')
        .toArray()
        .map((a) => $(a).text()),
    ).toEqual(['x', 'y'])
  })
})
