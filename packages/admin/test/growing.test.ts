// SPDX-License-Identifier: AGPL-3.0-only
// The rows a long live list asks for, and how a part read again takes its place (src/growing.ts).
import { describe, expect, test } from 'bun:test'
import { mergeRows, windowOf } from '../src/growing.ts'

const rows = (...ids: string[]) => ids.map((id) => ({ id }))
const ids = (list: { id: string }[]) => list.map((x) => x.id).join('')

describe('windowOf', () => {
  test('the first screen asks for the first page', () => {
    expect(windowOf(0, 40)).toEqual({ from: 0, limit: 100 })
  })

  test('it covers what’s drawn and some past each end, and stays small however far down', () => {
    for (let first = 0; first < 5_000; first += 7) {
      const last = first + 45
      const { from, limit } = windowOf(first, last)
      expect(from).toBeLessThanOrEqual(Math.max(0, first - 25))
      expect(from + limit).toBeGreaterThan(last + 25)
      expect(limit).toBeLessThanOrEqual(250)
    }
  })

  test('a little scrolling asks for nothing new', () => {
    expect(windowOf(400, 440)).toEqual(windowOf(410, 450))
  })
})

describe('mergeRows', () => {
  const held = rows('a', 'b', 'c', 'd', 'e', 'f')

  test('a part replaces its own rows and keeps the others', () => {
    const page = {
      items: [
        { id: 'c', at: 2 },
        { id: 'd', at: 2 },
      ],
      from: 2,
      total: 6,
    }
    const merged = mergeRows<{ id: string; at?: number }>(held, page)
    expect(ids(merged)).toBe('abcdef')
    expect(merged[2]).toEqual({ id: 'c', at: 2 })
  })

  test('the next part goes on the end', () => {
    expect(ids(mergeRows(held, { items: rows('f', 'g', 'h'), from: 5, total: 8 }))).toBe('abcdefgh')
  })

  test('a row that moved is there once, and the list is never longer than it is', () => {
    expect(ids(mergeRows(held, { items: rows('f', 'c'), from: 2, total: 6 }))).toBe('abfce')
    expect(ids(mergeRows(held, { items: rows('b', 'c'), from: 0, total: 3 }))).toBe('bcd')
  })
})
