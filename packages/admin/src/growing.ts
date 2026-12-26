// SPDX-License-Identifier: AGPL-3.0-only
// A long live list, read as it's scrolled. History and Blocklist ask for the first `limit` rows, a
// page more each time the end is drawn. Downloads, which asks again every two seconds, asks only
// for the rows near the screen and keeps the others as they were last read, so a refresh costs the
// same however far down it is.
import { LIST_PAGE } from '@highsea-tv/api-contract'
import type { Query } from '@highsea-tv/sdk/react'
import { useCallback, useRef, useState } from 'react'

/** How many rows to ask for; back to one page when `key`, the list's filter, changes. */
export function useLimit(key: string) {
  const [at, setAt] = useState({ key, limit: LIST_PAGE })
  if (at.key !== key) setAt({ key, limit: LIST_PAGE })
  const grow = useCallback(() => setAt((x) => ({ ...x, limit: x.limit + LIST_PAGE })), [])
  return { limit: at.key === key ? at.limit : LIST_PAGE, grow }
}

/** The query, showing its last answer while a longer list or another filter's is on its way. */
export function useKept<T>(query: Query<T>): Query<T> & { waiting: boolean } {
  const last = useRef<{ data: T } | null>(null)
  if (query.status === 'success') last.current = { data: query.data }
  const { refetch, refresh } = query
  if (query.status === 'loading' && last.current)
    return {
      status: 'success',
      data: last.current.data,
      error: undefined,
      refetch,
      refresh,
      waiting: true,
    }
  return { ...query, waiting: query.status === 'loading' }
}

/** Rows past each end of what's drawn that are kept current, so a short scroll finds them there. */
const AHEAD = 25
/** The list's start moves by this many rows, so scrolling a little asks for nothing new. */
const STEP = 50
/** The most rows the server sends at once. */
const MOST = 10_000

/** The rows to ask for while `first` to `last` are drawn. */
export function windowOf(first: number, last: number) {
  const from = Math.floor(Math.max(0, first - AHEAD) / STEP) * STEP
  const to = Math.ceil((last + 1 + AHEAD) / LIST_PAGE) * LIST_PAGE
  return { from, limit: Math.min(MOST, Math.max(LIST_PAGE, to - from)) }
}

type Slice<R> = { items: R[]; from: number; total: number }

/**
 * The rows held, with a newly read part in its place. A row that moved is where it was last read,
 * and only there; one that left while it was off the screen goes when its part is next read.
 */
export function mergeRows<R extends { id: string }>(held: readonly R[], page: Slice<R>): R[] {
  const fresh = new Set(page.items.map((x) => x.id))
  const old = (x: R) => !fresh.has(x.id)
  return [
    ...held.slice(0, page.from).filter(old),
    ...page.items,
    ...held.slice(page.from + page.items.length).filter(old),
  ].slice(0, page.total)
}

/** Which rows of the list `key` to ask for, from the rows its table says it draws. */
export function useWindow(key: string) {
  const start = { key, from: 0, limit: LIST_PAGE }
  const [at, setAt] = useState(start)
  if (at.key !== key) setAt(start)
  const look = useCallback(
    (first: number, last: number) =>
      setAt((x) => {
        const next = windowOf(first, last)
        return x.key !== key || (x.from === next.from && x.limit === next.limit)
          ? x
          : { key, ...next }
      }),
    [key],
  )
  const { from, limit } = at.key === key ? at : start
  return { from, limit, look }
}

/**
 * The answer for a window, holding every row read so far: the last one stays while another part or
 * another list is on its way. `own` says whether the rows are this list's yet.
 */
export function useHeldRows<R extends { id: string }, T extends Slice<R>>(
  key: string,
  query: Query<T>,
): Query<T> & { own: boolean } {
  const held = useRef<{ key: string; read: T; data: T } | null>(null)
  const was = held.current
  if (query.status === 'success' && (was?.key !== key || was.read !== query.data)) {
    const read = query.data
    const items = was?.key === key ? mergeRows(was.data.items, read) : read.items
    held.current = { key, read, data: { ...read, items } }
  }
  const now = held.current
  if (query.status === 'error' || !now) return { ...query, own: false }
  const { refetch, refresh } = query
  return {
    status: 'success',
    data: now.data,
    error: undefined,
    refetch,
    refresh,
    own: now.key === key,
  }
}
