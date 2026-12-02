'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Discover's results a page at a time, gathered into one list for the libraries' windowed grid
// (HT-115): the owner asked that Discover's grids load and page as Movies and Shows do, with no
// Show more. The libraries read every page of the server's before drawing; TMDB's search and lists
// answer 20 a page and up to 500 pages (`page`, which the contract takes 1–500;
// https://developer.themoviedb.org/reference/search-movie), so Discover reads the first and asks
// for the next as the grid draws its last row (VirtualGrid's `onEnd`, after FlatList's onEndReached). A result TMDB repeats on a later
// page, as its lists move while they're read, is kept once. Live topics fetch the pages shown
// again quietly, so In library flips in place, as the single query did.
//
// Since HT-153 an answer narrowed by the library's state may add nothing yet have more to read (the
// server reads on up to 5 of TMDB's pages an answer; docs/plans/discover-filters.md › The library's
// state). The grid asks for more only as its last row draws, which an answer adding nothing never
// does, so the hook asks again at once, up to 4 answers in a row (20 of TMDB's pages), then stops
// and says how many titles it looked through, for the page's Keep looking. That bound holds whether
// or not the grid shows titles: the grid's own ask (`more`) is refused once an answer has added
// nothing, so only the bounded reading on goes on; `more` changes only when a page lands (the
// windowed list asks again whenever its handler changes while the last row is drawn,
// packages/ui/src/native/virtual.tsx); and each page is asked once, however many ask in a commit.
import { RESET_TOPIC } from '@highsea-tv/api-contract'
import type { HighseaClient } from '@highsea-tv/sdk'
import { type Query, useClient } from '@highsea-tv/sdk/react'
import { useCallback, useEffect, useRef, useState } from 'react'

/** The most pages TMDB answers, as the contract's `page` takes them. */
export const TMDB_PAGES = 500

/**
 * One answer: its items and TMDB's next page to read (HT-152). An answer filtered by the library's
 * state may span several of TMDB's pages, so the next is the server's word, not `page + 1`.
 */
export type Answer<T> = {
  items: T[]
  totalPages: number
  nextPage?: number | null
  /** The order the items are in: Popular in Trending's place while a filter is on. */
  sortInForce?: string
}

/** Answers in a row that may add nothing before the page asks the person (Keep looking). */
export const READ_ON = 4
/** TMDB answers 20 titles a page (https://developer.themoviedb.org/reference/discover-movie). */
const PER_PAGE = 20

type State<T> = {
  key: string
  first: { status: 'loading' } | { status: 'error'; error: Error } | { status: 'success' }
  pages: T[][]
  /** The page each answer was asked for, so the live topics ask for the same again. */
  starts: number[]
  /** The next page to ask for; null at the end. */
  next: number | null
  more: { status: 'idle' } | { status: 'loading' } | { status: 'error'; error: Error }
  /** Answers in a row that added nothing, since the last that did or the last Keep looking. */
  idle: number
  /** TMDB's titles read since an answer last added one. */
  looked: number
  /** The first answer's order in force. */
  sortInForce: string | null
}

/** How many of TMDB's titles an answer read: its pages, from the one asked to the next it names. */
const readBy = (a: Answer<unknown>, page: number) =>
  Math.max(1, (a.nextPage ?? page + 1) - page) * PER_PAGE

/** The answer's next page, or the one after when it doesn't say; null past TMDB's last. */
const nextOf = (a: Answer<unknown>, page: number) => {
  const next = a.nextPage !== undefined ? a.nextPage : page < a.totalPages ? page + 1 : null
  return next !== null && next <= TMDB_PAGES ? next : null
}

export type DiscoverPages<T> = {
  /** The first page's state, with every page read so far as its data, for Loadable. */
  query: Query<T[]>
  /**
   * The grid's ask for the next page, as its last row draws: once a page; nothing while one is on
   * its way, after an error, at the end, or once an answer has added nothing (the reading on's,
   * bounded). The same function until a page lands.
   */
  more: () => void
  /** The next page is on its way. */
  loading: boolean
  /** The next page failed: its error, and Try again. */
  error: Error | null
  retry: () => void
  /** Every page TMDB has is read. */
  done: boolean
  /**
   * Answers in a row added nothing and there's more to read: the page asks the person. The number
   * of TMDB's titles looked through since one last matched; null while reading or after a match.
   */
  stalled: number | null
  /** Read on past `stalled`: up to READ_ON more answers. */
  keepLooking: () => void
  /** The first answer's order in force (`sortInForce`), once it's come. */
  sortInForce: string | null
}

const fresh = <T>(key: string): State<T> => ({
  key,
  first: { status: 'loading' },
  pages: [],
  starts: [],
  next: null,
  more: { status: 'idle' },
  idle: 0,
  looked: 0,
  sortInForce: null,
})

export function useDiscoverPages<T>(
  key: string,
  fetchPage: (client: HighseaClient, page: number) => Promise<Answer<T>>,
  keyOf: (item: T) => string,
  live: string[] = [],
): DiscoverPages<T> {
  const client = useClient()
  const [state, setState] = useState<State<T>>(() => fresh(key))
  const fetchRef = useRef(fetchPage)
  fetchRef.current = fetchPage
  // the state's own key: an answer for another search or list is dropped
  const current = useRef(key)
  current.current = key
  const shown = state.key === key ? state : fresh<T>(key)
  // the state as last drawn, for the asks below, which keep their identity across draws
  const stateRef = useRef(shown)
  stateRef.current = shown
  const keyOfRef = useRef(keyOf)
  keyOfRef.current = keyOf
  // every page asked for, by key: a page is asked once, however many ask for it in one commit
  const asked = useRef(new Set<string>())

  const loadFirst = useCallback(() => {
    const at = key
    asked.current = new Set()
    setState(fresh(at))
    fetchRef.current(client, 1).then(
      (a) =>
        current.current === at &&
        setState({
          ...fresh<T>(at),
          first: { status: 'success' },
          pages: [a.items],
          starts: [1],
          next: nextOf(a, 1),
          idle: a.items.length === 0 ? 1 : 0,
          looked: a.items.length === 0 ? readBy(a, 1) : 0,
          sortInForce: a.sortInForce ?? null,
        }),
      (error: Error) =>
        current.current === at && setState({ ...fresh<T>(at), first: { status: 'error', error } }),
    )
  }, [client, key])

  useEffect(loadFirst, [loadFirst])

  const done = shown.first.status === 'success' && shown.next === null

  /** Ask for the state's next page, unless it's been asked (a failed one is forgotten by retry). */
  const ask = useCallback(() => {
    const shown = stateRef.current
    if (shown.first.status !== 'success' || shown.next === null) return
    if (shown.key !== current.current) return
    const at = shown.key
    const page = shown.next
    const id = `${at}#${page}`
    if (asked.current.has(id)) return
    asked.current.add(id)
    const count = shown.pages.length
    setState((s) => (s.key === at ? { ...s, more: { status: 'loading' } } : s))
    fetchRef.current(client, page).then(
      (a) =>
        setState((s) => {
          if (s.key !== at || s.pages.length !== count) return s
          // what this answer adds: a title an earlier page had (TMDB's lists move) adds nothing
          const had = new Set(s.pages.flatMap((p) => p.map(keyOfRef.current)))
          const added = a.items.some((x) => !had.has(keyOfRef.current(x)))
          return {
            ...s,
            pages: [...s.pages, a.items],
            starts: [...s.starts, page],
            next: nextOf(a, page),
            more: { status: 'idle' },
            idle: added ? 0 : s.idle + 1,
            looked: added ? 0 : s.looked + readBy(a, page),
          }
        }),
      (error: Error) =>
        setState((s) => (s.key === at ? { ...s, more: { status: 'error', error } } : s)),
    )
  }, [client])

  // the grid's ask: refused once an answer has added nothing, as reading on is then bounded below
  const pagesRead = shown.pages.length
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new function only as each page lands, so the windowed list asks again only then
  const more = useCallback(() => {
    const s = stateRef.current
    if (s.more.status !== 'idle' || s.idle > 0) return
    ask()
  }, [ask, key, pagesRead])
  const retry = () => {
    const s = stateRef.current
    if (s.key !== key || s.more.status !== 'error' || s.next === null) return
    asked.current.delete(`${s.key}#${s.next}`)
    stateRef.current = { ...s, more: { status: 'idle' } }
    ask()
  }

  // an answer that added nothing, with more to read: ask again at once, up to READ_ON in a row
  const reading =
    shown.idle > 0 &&
    shown.idle < READ_ON &&
    shown.more.status === 'idle' &&
    shown.next !== null &&
    shown.first.status === 'success'
  // which answer in the row this is, so each one asks once (and `ask` never asks a page twice)
  const readOn = reading ? shown.idle : 0
  useEffect(() => {
    if (readOn > 0 && stateRef.current.more.status === 'idle') ask()
  }, [readOn, ask])
  const stalled =
    shown.idle >= READ_ON && shown.next !== null && shown.more.status === 'idle'
      ? shown.looked
      : null
  const keepLooking = () => {
    if (stalled === null) return
    // the next answer counts again from the first of READ_ON
    setState((s) => (s.key === key ? { ...s, idle: 0 } : s))
    ask()
  }

  // a library change fetches the pages shown again, quietly
  const count = shown.pages.length
  const startsKey = shown.starts.join(',')
  const liveKey = live.join(',')
  useEffect(() => {
    if (!liveKey || count === 0) return
    const topics = new Set(liveKey.split(','))
    let queued = false
    return client.events.subscribe((e) => {
      if ((!topics.has(e.topic) && e.topic !== RESET_TOPIC) || queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        const at = current.current
        const starts = startsKey.split(',').map(Number)
        Promise.all(starts.map((page) => fetchRef.current(client, page))).then(
          (answers) =>
            setState((s) =>
              s.key === at && s.pages.length === count
                ? { ...s, pages: answers.map((a) => a.items) }
                : s,
            ),
          () => {},
        )
      })
    })
  }, [client, liveKey, count, startsKey])

  // every page read so far, each result once
  const seen = new Set<string>()
  const items: T[] = []
  for (const page of shown.pages)
    for (const item of page) {
      const k = keyOf(item)
      if (seen.has(k)) continue
      seen.add(k)
      items.push(item)
    }

  const refresh = () => {
    loadFirst()
    return Promise.resolve(items)
  }
  const query: Query<T[]> =
    shown.first.status === 'loading'
      ? { status: 'loading', data: undefined, error: undefined, refetch: loadFirst, refresh }
      : shown.first.status === 'error'
        ? {
            status: 'error',
            data: undefined,
            error: shown.first.error,
            refetch: loadFirst,
            refresh,
          }
        : { status: 'success', data: items, error: undefined, refetch: loadFirst, refresh }

  return {
    query,
    more,
    loading: shown.more.status === 'loading',
    error: shown.more.status === 'error' ? shown.more.error : null,
    retry,
    done,
    stalled,
    keepLooking,
    sortInForce: shown.sortInForce,
  }
}
