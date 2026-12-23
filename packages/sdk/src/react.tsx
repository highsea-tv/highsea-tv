// SPDX-License-Identifier: AGPL-3.0-only
// React bindings with the prototype's shapes (ADR 0018): `useQuery(key, call, topics)` keeps a
// result and refetches it in place when an event names one of its topics; `useAction(call)`
// wraps a change. A `reset` event (the stream fell behind) refetches every live query.
//
// Under a `ClientProvider` with `cache`, every query shares the client's one cache (./cache.ts,
// HT-116): a screen opened again draws at once from the answer the app has and fetches again
// quietly behind it, and the same key asked by two screens is one request. The client's apps and
// the admin (HT-119) pass it; without it (the prototypes) each component keeps its own answer.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { cacheFor, onTabSeen, QueryCache } from './cache.ts'
import type { HighseaClient } from './client.ts'

export { QueryCache } from './cache.ts'

const ClientContext = createContext<HighseaClient | null>(null)
const CacheContext = createContext<QueryCache | null>(null)
const WritesContext = createContext(false)

/**
 * The client every hook below uses. With `cache`, its queries share the client's one cache; a new
 * client (another server, a sign-in or a sign-out) starts with an empty one. With `writesStale`
 * too, every change made through `useAction` marks the answers no screen shows stale, so a page
 * opened after a save draws at once and asks again behind it, whether or not the server announces
 * the change (the admin, HT-119, whose changes touch lists on other pages).
 */
export function ClientProvider({
  client,
  cache = false,
  writesStale = false,
  children,
}: {
  client: HighseaClient
  cache?: boolean
  writesStale?: boolean
  children: ReactNode
}) {
  const shared = cache ? cacheFor(client) : null
  return (
    <ClientContext.Provider value={client}>
      <CacheContext.Provider value={shared}>
        <WritesContext.Provider value={writesStale}>{children}</WritesContext.Provider>
      </CacheContext.Provider>
    </ClientContext.Provider>
  )
}

/** The client's shared cache, or null when the provider keeps none. */
export const useQueryCache = (): QueryCache | null => useContext(CacheContext)

export function useClient(): HighseaClient {
  const client = useContext(ClientContext)
  if (!client) throw new Error('useClient needs a ClientProvider')
  return client
}

/**
 * `refetch` starts over from loading (a Retry); `refresh` fetches again quietly, keeping what's on
 * screen until the answer comes (after a save, so the controls a person is on stay put). `refresh`
 * returns that fetch: it resolves with the answer and rejects with its error, while a failure
 * keeps the old data on screen, so a pull to refresh can end when it settles. Calling it without
 * waiting is safe: a failure nobody awaits isn't an unhandled rejection.
 */
export type Query<T> = (
  | { status: 'loading'; data: undefined; error: undefined }
  | { status: 'error'; data: undefined; error: Error }
  | { status: 'success'; data: T; error: undefined }
) & { refetch: () => void; refresh: () => Promise<T> }

const LOADING_STATE = { status: 'loading', data: undefined, error: undefined } as const

export type QueryOptions = {
  /**
   * Refetch quietly this often, in milliseconds, for numbers no event announces (CPU, memory). A
   * polled answer is live: from the shared cache it's drawn only until it's this old.
   */
  interval?: number
  /**
   * What must be current to be shown at all (downloads, the queue, who's watching, logs, work
   * marks): from the shared cache it's drawn only while no event has named it since it came;
   * otherwise the screen loads it again (cache.ts, HT-119).
   */
  live?: boolean
}

export function useQuery<T>(
  key: string,
  fetch: (client: HighseaClient) => Promise<T>,
  topics: string[] = [],
  options: QueryOptions = {},
): Query<T> {
  const client = useClient()
  const shared = useContext(CacheContext)
  // without a shared cache, a cache of the component's own that keeps nothing it doesn't show
  const own = useMemo(
    () => (shared ? null : new QueryCache(client, { staleMs: 0, gcMs: 0 })),
    [shared, client],
  )
  const cache = shared ?? (own as QueryCache)
  const fetchRef = useRef(fetch)
  fetchRef.current = fetch
  const call = useCallback((c: HighseaClient) => fetchRef.current(c), [])
  const subscribe = useCallback((l: () => void) => cache.subscribe(key, l), [cache, key])
  const read = () => cache.read<T>(key)
  const stored = useSyncExternalStore(subscribe, read, read)
  const topicsKey = topics.join(',')
  const { interval, live: liveOption = false } = options
  const live = liveOption || Boolean(interval)
  // the key this component has shown: until its effect runs, a live answer that isn't current is
  // drawn as loading, so a screen's first frame never paints an old one as now (the effect then
  // fetches it again: cache.show)
  const shownKey = useRef<string | null>(null)
  const state =
    live &&
    shownKey.current !== key &&
    stored.status === 'success' &&
    !cache.isCurrent(key, interval)
      ? LOADING_STATE
      : stored

  useEffect(() => {
    const hide = cache.show(key, call, topicsKey ? topicsKey.split(',') : [], {
      live,
      every: interval,
    })
    shownKey.current = key
    return () => {
      shownKey.current = null
      hide()
    }
  }, [cache, key, call, topicsKey, live, interval])

  useEffect(() => {
    if (!interval) return
    const ask = () => cache.poll(key, call)
    const timer = setInterval(ask, interval)
    // a hidden tab polls nothing, so it asks at once when it's seen again
    const unsee = onTabSeen(ask)
    return () => {
      clearInterval(timer)
      unsee()
    }
  }, [interval, cache, key, call])

  return {
    ...state,
    refetch: () => {
      void cache.fetch(key, call, { silent: false, fresh: true })
    },
    refresh: () => cache.fetch(key, call, { silent: true, fresh: true }),
  } as Query<T>
}

/**
 * A query as a hook reads it and a prefetch asks for it ahead (HT-116, shared with the admin in
 * HT-119): its key, its fetch and the topics that make it stale, in one place so both ask the same.
 */
export type QueryDef<T> = {
  key: string
  fetch: (c: HighseaClient) => Promise<T>
  topics: string[]
}

/** `useQuery` for a `QueryDef`. */
export const useQueryDef = <T,>(q: QueryDef<T>, options?: QueryOptions): Query<T> =>
  useQuery(q.key, q.fetch, q.topics, options)

/**
 * Fetches ahead what a press, a hover or a focus is likely to open. Bounded by the cache (two at a
 * time, the newest first); without a shared cache it does nothing.
 */
export function useAhead() {
  const cache = useContext(CacheContext)
  return useMemo(
    () => ({
      /** Queued behind other guesses (QueryCache.prefetch). */
      query: <T,>(q: QueryDef<T>) => cache?.prefetch(q.key, q.fetch, q.topics),
      /** A query the screen on view reads next: fetched now, not queued (QueryCache.warm). */
      now: <T,>(q: QueryDef<T>) => cache?.warm(q.key, q.fetch, q.topics),
      /** Whether the cache has any answer for a query yet, fresh or not. */
      has: <T,>(q: QueryDef<T>) => cache?.data(q.key) !== undefined,
    }),
    [cache],
  )
}

/** Wraps a change: `run(...)` returns its promise; `pending` and `error` follow the last call. */
export function useAction<A extends unknown[], R>(
  action: (client: HighseaClient, ...args: A) => Promise<R>,
) {
  const client = useClient()
  const cache = useContext(CacheContext)
  const writesStale = useContext(WritesContext)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const ref = useRef(action)
  ref.current = action
  const run = useCallback(
    async (...args: A): Promise<R> => {
      setPending(true)
      setError(null)
      try {
        const result = await ref.current(client, ...args)
        // what the change touched on other pages is asked again when they're next shown
        if (writesStale && cache) cache.invalidate((key) => !cache.shown(key))
        return result
      } catch (e) {
        setError(e as Error)
        throw e
      } finally {
        setPending(false)
      }
    },
    [client, cache, writesStale],
  )
  return { run, pending, error, reset: () => setError(null) }
}
