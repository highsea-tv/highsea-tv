// SPDX-License-Identifier: AGPL-3.0-only
// One cache of answers per signed-in client (HT-116, ADR 0055's 2026-11-19 section), so a screen
// opened again draws at once from what the app already has and asks again quietly behind it:
// stale-while-revalidate (RFC 5861 § 3, https://www.rfc-editor.org/rfc/rfc5861#section-3), the
// behaviour TanStack Query's docs describe as its default caching
// (https://tanstack.com/query/v5/docs/framework/react/guides/caching), kept here in one place rather
// than taken on as a dependency, since `useQuery` already has that library's shape (ADR 0018).
//
// - An answer is fresh for `staleMs`; a screen mounting on a fresh one asks nothing, one on a stale
//   one shows it and fetches again quietly (TanStack's `staleTime`). One whose query names no
//   topics is never fresh, since no event would say it changed.
// - An answer nobody shows is forgotten after `gcMs` (TanStack's `gcTime`, five minutes there too).
// - The same key asked twice at once is one request.
// - A server event naming a query's topic makes it stale: shown, it's fetched again quietly; not
//   shown, it's fetched when a screen next shows it (TanStack's `invalidateQueries`). While nobody
//   shows anything the cache doesn't listen, so every answer events keep fresh goes stale.
// - Prefetches run two at a time, the newest first, and a queue of more than four drops its oldest,
//   so a remote's quick focus across a grid doesn't flood a slow connection.
// - A live answer (HT-119: downloads' rates, who's watching, the queue, logs, work marks) is drawn
//   from the cache only while it's current: polled, younger than its interval; kept by events, none
//   has named it since it came and the stream has been open throughout. Otherwise the screen loads
//   it again rather than show an old one as now.
// - An answer asked again keeps every part that didn't change (TanStack's structural sharing,
//   https://tanstack.com/query/v5/docs/framework/react/guides/render-optimizations#structural-sharing),
//   and one that comes back the same changes nothing at all: no screen draws again (HT-120: every
//   revisit asks again behind what it shows, and the answer is almost always the same).
// - A server slower than its events isn't asked faster than it answers: an event that comes while
//   the query is being fetched leaves that fetch to finish and draw, then asks once more, and the
//   next waits as long as the last one took. A poll waits for the one before it. Asking anew each
//   time, a busy server never got an answer on screen and fell further behind.
// - A browser tab nobody sees asks for nothing on a timer or an event; back in view, it asks once
//   for what went stale (https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API).
import { RESET_TOPIC } from '@highsea-tv/api-contract'
import type { HighseaClient } from './client.ts'

export type CacheState<T = unknown> =
  | { status: 'loading'; data: undefined; error: undefined }
  | { status: 'error'; data: undefined; error: Error }
  | { status: 'success'; data: T; error: undefined }

type Fetcher<T> = (client: HighseaClient) => Promise<T>

type Entry = {
  state: CacheState
  /** When the answer came, or 0 when it's stale. */
  at: number
  run: number
  inflight: Promise<unknown> | null
  /** When the last fetch was sent, when it ended and how long it took. */
  sentAt: number
  endedAt: number
  took: number
  /** An event named it while it was being fetched: ask once more when that ends. */
  again: boolean
  /** The next fetch an event asked for, waiting its turn. */
  waiting: ReturnType<typeof setTimeout> | null
  fetch: Fetcher<unknown> | null
  topics: Set<string>
  listeners: Set<() => void>
  shown: number
  forget: ReturnType<typeof setTimeout> | null
}

/**
 * How a screen shows a query: `live` answers are drawn only while current (above); `every` is how
 * often it's polled, the age past which a live answer isn't.
 */
export type ShowOptions = { live?: boolean; every?: number }

export type QueryCacheOptions = {
  /** How long an answer counts as fresh, in milliseconds. */
  staleMs?: number
  /** How long an answer nobody shows is kept, in milliseconds. */
  gcMs?: number
}

/**
 * Thirty seconds fresh: the server's events say when something changes, so a fresh answer isn't
 * asked for again on every screen, and the window keeps a quick back-and-forth to one request.
 */
export const STALE_MS = 30_000
export const GC_MS = 5 * 60_000
const PREFETCHES = 2
const PREFETCH_QUEUE = 4

/** The longest an event's refetch waits after a slow answer. */
const MAX_WAIT_MS = 10_000
/** A fetch out this long is taken as lost, and the next poll or event asks again over it. */
const LOST_MS = 60_000

/** Whether this is a browser tab nobody sees; never on a phone or a TV, which have no document. */
export const tabHidden = () =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** Calls `back` when a hidden browser tab is seen again; returns what stops it. */
export function onTabSeen(back: () => void): () => void {
  if (typeof document === 'undefined' || !document.addEventListener) return () => {}
  const heard = () => {
    if (!tabHidden()) back()
  }
  document.addEventListener('visibilitychange', heard)
  return () => document.removeEventListener('visibilitychange', heard)
}

const LOADING: CacheState = { status: 'loading', data: undefined, error: undefined }

export class QueryCache {
  readonly client: HighseaClient
  readonly staleMs: number
  readonly gcMs: number
  private entries = new Map<string, Entry>()
  private shownTotal = 0
  private unlisten: (() => void) | null = null
  private unsee: (() => void) | null = null
  private queued = new Map<string, boolean>()
  private flushing = false
  private prefetchQueue: { key: string; fetch: Fetcher<unknown>; topics: string[] }[] = []
  private prefetching = 0

  constructor(client: HighseaClient, { staleMs = STALE_MS, gcMs = GC_MS }: QueryCacheOptions = {}) {
    this.client = client
    this.staleMs = staleMs
    this.gcMs = gcMs
  }

  private entry(key: string): Entry {
    let e = this.entries.get(key)
    if (!e) {
      e = {
        state: LOADING,
        at: 0,
        run: 0,
        inflight: null,
        sentAt: 0,
        endedAt: 0,
        took: 0,
        again: false,
        waiting: null,
        fetch: null,
        topics: new Set(),
        listeners: new Set(),
        shown: 0,
        forget: null,
      }
      this.entries.set(key, e)
      this.scheduleForget(key, e)
    }
    return e
  }

  private set(e: Entry, state: CacheState) {
    e.state = state
    for (const l of [...e.listeners]) l()
  }

  private scheduleForget(key: string, e: Entry) {
    if (e.forget) clearTimeout(e.forget)
    e.forget = null
    if (e.shown > 0 || e.inflight) return
    e.forget = setTimeout(() => {
      if (this.entries.get(key) === e && e.shown === 0 && !e.inflight) this.entries.delete(key)
    }, this.gcMs)
    // a timer only to tidy up doesn't keep a process open (Node's and Bun's `unref`; a browser's
    // and React Native's timers are numbers without one)
    ;(e.forget as { unref?: () => void }).unref?.()
  }

  /** What the cache holds for `key` now: the same object until it changes. */
  read<T>(key: string): CacheState<T> {
    return (this.entries.get(key)?.state ?? LOADING) as CacheState<T>
  }

  /** The answer for `key`, if there is one. */
  data<T>(key: string): T | undefined {
    const s = this.entries.get(key)?.state
    return s?.status === 'success' ? (s.data as T) : undefined
  }

  /** Every answer the cache holds, by key, to look for what a screen already knows. */
  *answers(): Generator<[string, unknown]> {
    for (const [key, e] of this.entries) if (e.state.status === 'success') yield [key, e.state.data]
  }

  /** Calls `listener` whenever `key`'s state changes. */
  subscribe(key: string, listener: () => void): () => void {
    const e = this.entry(key)
    e.listeners.add(listener)
    return () => {
      e.listeners.delete(listener)
    }
  }

  /**
   * A screen shows `key`: fetch it when there's no answer, or quietly when its answer is stale.
   * Returns what to call when the screen stops showing it.
   */
  show<T>(
    key: string,
    fetch: Fetcher<T>,
    topics: readonly string[],
    { live = false, every }: ShowOptions = {},
  ): () => void {
    const e = this.entry(key)
    e.fetch = fetch as Fetcher<unknown>
    for (const t of topics) e.topics.add(t)
    e.shown++
    this.shownTotal++
    if (e.forget) clearTimeout(e.forget)
    e.forget = null
    // a query with no topics hears nothing (a page nobody's signed in to keeps no stream open)
    if (topics.length > 0) this.listen()
    if (live && e.state.status === 'success' && !this.current(e, every)) {
      // an old answer isn't shown as now: the screen loads it again
      void this.fetch(key, fetch, { silent: false })
    } else if (e.state.status !== 'success') {
      if (!e.inflight || e.state.status === 'error') void this.fetch(key, fetch, { silent: false })
    } else if (this.stale(e)) {
      void this.fetch(key, fetch, { silent: true }).catch(() => {})
    }
    return () => {
      e.shown--
      this.shownTotal--
      this.scheduleForget(key, e)
      if (this.shownTotal === 0) this.deafen()
    }
  }

  /**
   * Whether an answer is to be asked for again. One whose query names no topics has no event to say
   * it changed, so it's never fresh: shown at once, it's always asked again behind it.
   */
  private stale(e: Entry) {
    return e.topics.size === 0 || e.at === 0 || Date.now() - e.at >= this.staleMs
  }

  /**
   * Whether a live answer is current: one polled `every` so often is, until that long has passed;
   * one events keep is while no event has named it since it came and the cache has listened
   * throughout (listening stopped, every such answer went stale: `deafen`).
   */
  private current(e: Entry, every?: number) {
    if (e.state.status !== 'success' || e.at === 0) return false
    if (every) return Date.now() - e.at < every
    return e.topics.size > 0 && this.unlisten !== null
  }

  /** Whether a live answer for `key` may be drawn as now (`current` above). */
  isCurrent(key: string, every?: number): boolean {
    const e = this.entries.get(key)
    return e ? this.current(e, every) : false
  }

  /** Whether a screen shows `key` now. */
  shown(key: string): boolean {
    return (this.entries.get(key)?.shown ?? 0) > 0
  }

  /**
   * Fetches `key`. Quietly (`silent`), what's shown stays until the answer comes and a failure keeps
   * it; otherwise the query goes back to loading first (a Retry). A fetch already on its way is
   * shared rather than sent again, unless `fresh` asks for a new one.
   */
  fetch<T>(
    key: string,
    fetch: Fetcher<T>,
    { silent, fresh = false }: { silent: boolean; fresh?: boolean },
  ): Promise<T> {
    const e = this.entry(key)
    e.fetch = fetch as Fetcher<unknown>
    if (!silent && e.state.status !== 'loading') this.set(e, LOADING)
    if (e.inflight && !fresh) return e.inflight as Promise<T>
    const id = ++e.run
    // this one is sent after whatever an event said, so it covers it
    e.again = false
    if (e.waiting) clearTimeout(e.waiting)
    e.waiting = null
    e.sentAt = Date.now()
    const answer = fetch(this.client)
    e.inflight = answer
    if (e.forget) clearTimeout(e.forget)
    e.forget = null
    const settle = () => {
      if (e.run !== id) return
      e.inflight = null
      e.endedAt = Date.now()
      e.took = e.endedAt - e.sentAt
      this.scheduleForget(key, e)
      if (!e.again) return
      // an event named it on the way: what came may already be old
      e.again = false
      e.at = 0
      this.refetch(key)
    }
    answer.then(
      (data) => {
        if (e.run !== id) return
        e.at = Date.now()
        settle()
        const before = e.state.status === 'success' ? e.state.data : undefined
        const kept = before === undefined ? data : sameWhereEqual(before, data)
        // the same answer again: what's shown stays as it is, and nothing draws again
        if (kept === before) return
        this.set(e, { status: 'success', data: kept, error: undefined })
      },
      (error: Error) => {
        if (e.run !== id) return
        settle()
        // a quiet fetch that fails keeps what's on screen
        if (e.state.status !== 'success') this.set(e, { status: 'error', data: undefined, error })
      },
    )
    // handled here, so a caller that doesn't wait leaves no unhandled rejection
    answer.catch(() => {})
    return answer
  }

  /** A poll's turn: asks again quietly, unless the last one is still out or nobody sees the tab. */
  poll<T>(key: string, fetch: Fetcher<T>) {
    if (tabHidden() || this.out(this.entry(key))) return
    void this.fetch(key, fetch, { silent: true, fresh: true }).catch(() => {})
  }

  /** Whether a fetch is on its way and may still answer. */
  private out(e: Entry) {
    return e.inflight !== null && Date.now() - e.sentAt < LOST_MS
  }

  /** Asks again for what an event made stale, no faster than the server answers (above). */
  private refetch(key: string) {
    const e = this.entries.get(key)
    if (!e?.fetch || e.shown === 0) return
    if (this.out(e)) {
      e.again = true
      return
    }
    if (tabHidden() || e.waiting) return
    const wait = e.endedAt + Math.min(e.took, MAX_WAIT_MS) - Date.now()
    if (wait <= 0) {
      void this.fetch(key, e.fetch, { silent: true, fresh: true })
      return
    }
    e.waiting = setTimeout(() => {
      e.waiting = null
      if (this.entries.get(key) === e) this.refetch(key)
    }, wait)
  }

  /**
   * Fetches `key` ahead of a screen that may show it (a card pressed or focused, the next tab), when
   * there's no fresh answer and none on its way: two at a time, the newest first.
   */
  prefetch<T>(key: string, fetch: Fetcher<T>, topics: readonly string[] = []) {
    const e = this.entries.get(key)
    if (e && (e.inflight || (e.state.status === 'success' && !this.stale(e)))) return
    this.prefetchQueue = this.prefetchQueue.filter((p) => p.key !== key)
    this.prefetchQueue.push({ key, fetch: fetch as Fetcher<unknown>, topics: [...topics] })
    if (this.prefetchQueue.length > PREFETCH_QUEUE) this.prefetchQueue.shift()
    this.pump()
  }

  /**
   * Fetches `key` now, quietly, for a screen that's on view and will show it in a moment (a page
   * asking what it reads next beside its first read rather than after it): unlike `prefetch`, not
   * queued behind guesses. Nothing is sent when there's a fresh answer or one on its way.
   */
  warm<T>(key: string, fetch: Fetcher<T>, topics: readonly string[] = []) {
    const e = this.entry(key)
    for (const t of topics) e.topics.add(t)
    if (e.inflight || (e.state.status === 'success' && !this.stale(e))) return
    void this.fetch(key, fetch, { silent: true }).catch(() => {})
  }

  private pump() {
    while (this.prefetching < PREFETCHES && this.prefetchQueue.length > 0) {
      const next = this.prefetchQueue.pop()
      if (!next) return
      const e = this.entry(next.key)
      if (e.inflight || (e.state.status === 'success' && !this.stale(e))) continue
      for (const t of next.topics) e.topics.add(t)
      this.prefetching++
      void this.fetch(next.key, next.fetch, { silent: true })
        .catch(() => {})
        .finally(() => {
          this.prefetching--
          this.pump()
        })
    }
  }

  /**
   * Changes the answer for `key` at once, as a person's own change (Mark as watched) is shown before
   * the server's event comes. A key with no answer is left alone.
   */
  update<T>(key: string, change: (data: T) => T) {
    const e = this.entries.get(key)
    if (e?.state.status !== 'success') return
    this.set(e, { status: 'success', data: change(e.state.data as T), error: undefined })
  }

  /**
   * Marks the answers `which` picks stale (every one without it): those shown are fetched again
   * quietly, the rest when a screen next shows them.
   */
  invalidate(which: (key: string) => boolean = () => true) {
    for (const [key, e] of this.entries) {
      if (!which(key)) continue
      e.at = 0
      if (e.shown > 0) this.queue(key)
    }
  }

  /**
   * Forgets every answer but those `keep` picks, which go stale: another person's or profile's
   * answers are never shown. Screens showing a forgotten one go back to loading and fetch it again.
   */
  clear(keep: (key: string) => boolean = () => false) {
    for (const [key, e] of this.entries) {
      if (keep(key)) {
        e.at = 0
        if (e.shown > 0) this.queue(key)
        continue
      }
      this.forget(key)
    }
    this.prefetchQueue = []
  }

  /**
   * Forgets the answer for `key`, as an action that ends what it answered does (a pairing code
   * used): a screen showing it loads it again, and one opening it later never sees the old one.
   */
  forget(key: string) {
    const e = this.entries.get(key)
    if (!e) return
    e.run++
    e.inflight = null
    e.again = false
    if (e.waiting) clearTimeout(e.waiting)
    e.waiting = null
    e.at = 0
    if (e.shown === 0) {
      if (e.forget) clearTimeout(e.forget)
      this.entries.delete(key)
      return
    }
    this.set(e, LOADING)
    if (e.fetch) void this.fetch(key, e.fetch, { silent: false })
  }

  /**
   * Several events in one tick fetch each query once. A person's own change is asked for at once,
   * over any fetch sent before it; an event's waits its turn (`refetch`).
   */
  private queue(key: string, event = false) {
    this.queued.set(key, event && (this.queued.get(key) ?? true))
    if (this.flushing) return
    this.flushing = true
    queueMicrotask(() => {
      this.flushing = false
      const keys = [...this.queued]
      this.queued.clear()
      for (const [k, byEvent] of keys) {
        if (byEvent) {
          this.refetch(k)
          continue
        }
        const e = this.entries.get(k)
        if (e?.fetch && e.shown > 0) void this.fetch(k, e.fetch, { silent: true, fresh: true })
      }
    })
  }

  private listen() {
    if (this.unlisten) return
    this.unlisten = this.client.events.subscribe((event) => {
      if (event.topic === RESET_TOPIC) return this.invalidate()
      for (const [key, e] of this.entries) {
        if (!e.topics.has(event.topic)) continue
        e.at = 0
        if (e.shown > 0) this.queue(key, true)
      }
    })
    this.unsee = onTabSeen(() => {
      for (const [key, e] of this.entries)
        if (e.shown > 0 && e.at === 0 && e.topics.size > 0 && !e.inflight) this.refetch(key)
    })
  }

  private deafen() {
    if (!this.unlisten) return
    this.unlisten()
    this.unlisten = null
    this.unsee?.()
    this.unsee = null
    // nothing heard from here on: whatever changes meanwhile, each answer kept fresh by events is
    // asked again when shown
    for (const e of this.entries.values()) if (e.topics.size > 0) e.at = 0
  }
}

/**
 * `next`, with every part deeply equal to `prev`'s taken from `prev`: `prev` itself when nothing
 * changed. TanStack Query's `replaceEqualDeep`, for what JSON gives (plain objects and arrays).
 */
export function sameWhereEqual<T>(prev: unknown, next: T): T {
  if (prev === next) return prev as T
  const arrays = Array.isArray(prev) && Array.isArray(next)
  if (!arrays && !(isPlain(prev) && isPlain(next))) return next
  const a = prev as Record<string, unknown>
  const b = next as Record<string, unknown>
  const keys = Object.keys(b)
  const out: Record<string, unknown> | unknown[] = arrays ? [] : {}
  let same = arrays
    ? (prev as unknown[]).length === keys.length
    : Object.keys(a).length === keys.length
  for (const k of keys) {
    const v = sameWhereEqual(a[k], b[k])
    ;(out as Record<string, unknown>)[k] = v
    if (v !== a[k] || (v === undefined && !(k in a))) same = false
  }
  return (same ? prev : out) as T
}

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

const caches = new WeakMap<HighseaClient, QueryCache>()

/** The client's one cache: every screen of a signed-in app shares it. A new client, a new cache. */
export function cacheFor(client: HighseaClient, options?: QueryCacheOptions): QueryCache {
  let c = caches.get(client)
  if (!c) {
    c = new QueryCache(client, options)
    caches.set(client, c)
  }
  return c
}
