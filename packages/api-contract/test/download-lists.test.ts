// SPDX-License-Identifier: AGPL-3.0-only
// The Downloads page's arranging, which the server and the prototypes' mock share: the order, the
// places in line, the tabs' counts, words, sorts, and "all that match".
import { describe, expect, test } from 'bun:test'
import { arrangeDownloads, type DownloadOutline, matchingDownloads } from '../src/index.ts'

const one = (id: string, extra: Partial<DownloadOutline> = {}): DownloadOutline => ({
  id,
  title: id,
  year: 2010,
  name: `${id}.1080p`,
  kind: 'movie',
  quality: 'Bluray-1080p',
  indexer: 'One',
  state: 'queued',
  size: 1,
  progress: 0,
  downRate: 0,
  upRate: 0,
  eta: null,
  ratio: 0,
  addedAt: 0,
  ...extra,
})
const everything = { filter: 'all', q: '', sort: 'queue', way: 'up', from: 0, limit: 100 } as const

const LIST = [
  one('seed', { state: 'seeding', upRate: 5 }),
  one('first', { size: 3 }),
  one('second', { size: 9, kind: 'show', indexer: 'Two' }),
  one('stuck', { state: 'stalled' }),
  one('running', { state: 'downloading', downRate: 7, eta: 60 }),
]

describe('arrangeDownloads', () => {
  test('running, then what needs a person, then the line, then seeding', () => {
    const got = arrangeDownloads(LIST, everything)
    expect(got.ids).toEqual(['running', 'stuck', 'first', 'second', 'seed'])
    expect([...got.places]).toEqual([
      ['first', 1],
      ['second', 2],
    ])
    expect(got).toMatchObject({ total: 5, all: 5, waiting: 2, downRate: 7, upRate: 5 })
    expect(got.indexers).toEqual(['One', 'Two'])
  })

  test('a tab’s count is what the other choices leave, and places don’t move with a filter', () => {
    const got = arrangeDownloads(LIST, { ...everything, filter: 'waiting', kind: 'show' })
    expect(got.ids).toEqual(['second'])
    expect(got.places.get('second')).toBe(2)
    expect(got.counts).toMatchObject({ all: 1, waiting: 1, seeding: 0 })
    expect(got.all).toBe(5)
  })

  test('everything is paused once only what seeds is left running', () => {
    const paused = (list: DownloadOutline[]) => arrangeDownloads(list, everything).allPaused
    const seed = one('seed', { state: 'seeding' })
    expect(paused([seed, one('a', { state: 'paused' })])).toBe(true)
    expect(paused([seed, one('a', { state: 'paused' }), one('b')])).toBe(false)
    expect(paused([seed])).toBe(false)
    expect(paused([])).toBe(false)
  })

  test('words in any order, from the title, the year or the release', () => {
    const q = (words: string) => arrangeDownloads(LIST, { ...everything, q: words }).ids
    expect(q('1080P stuck')).toEqual(['stuck'])
    expect(q('stuck 2011')).toEqual([])
  })

  test('a part of it, from any row, with the same figures', () => {
    const got = arrangeDownloads(LIST, { ...everything, from: 2, limit: 2 })
    expect(got.ids).toEqual(['first', 'second'])
    expect(got).toMatchObject({ from: 2, total: 5, all: 5 })
    expect(arrangeDownloads(LIST, { ...everything, from: 9 }).ids).toEqual([])
  })

  test('sorts both ways, with an unknown time left after the known ones', () => {
    const by = (sort: 'size' | 'eta', way: 'up' | 'down') =>
      arrangeDownloads(LIST, { ...everything, sort, way }).ids[0]
    expect(by('size', 'down')).toBe('second')
    expect(by('eta', 'up')).toBe('running')
  })
})

test('everything that matches comes past the page, in the line’s order, less what’s unticked', () => {
  const many = Array.from({ length: 1800 }, (_, i) => one(`d${i}`))
  const ids = matchingDownloads(many, { filter: 'waiting', q: '' }, ['d1'])
  expect(ids).toHaveLength(1799)
  expect(ids.slice(0, 2)).toEqual(['d0', 'd2'])
})
