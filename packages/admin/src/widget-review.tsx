'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// The review page's hold on HT-165's drafts (widgets-next.tsx): what the drafts without a route are
// drawn from, which the host hands in (the prototype, from @highsea-tv/mock's dashboard-drafts.ts),
// since a screen here asks only the API and the API has none of them; and the page's Data control,
// which shows every draft and redraw loading, empty or failed, as the real widgets would be.
import type {
  Attention,
  DownloadsWeek,
  HealthChecked,
  IndexerTrend,
  LibraryFigures,
  StorageTrend,
  SubtitleWeek,
  Watching,
} from '@highsea-tv/api-contract'
import type { Query } from '@highsea-tv/sdk/react'
import { createContext, useContext, useMemo } from 'react'

/** What the drafts are drawn from, each made for a moment. */
export type DraftData = {
  attention: (now: number) => Attention
  downloadsWeek: (now: number) => DownloadsWeek
  watching: (now: number) => Watching
  library: (now: number) => LibraryFigures
  storageTrend: (now: number, used?: number) => StorageTrend
  indexerTrend: (
    now: number,
    indexers: { id: string; avgResponseMs: number | null; health: string }[],
  ) => IndexerTrend
  subtitleWeek: (now: number) => SubtitleWeek
  healthChecked: () => HealthChecked
}

export const DATA_STATES = ['live', 'loading', 'empty', 'error'] as const
export type DataState = (typeof DATA_STATES)[number]

export const DraftDataContext = createContext<DraftData | null>(null)
export const DataStateContext = createContext<DataState>('live')

export function useDraftData(): DraftData {
  const data = useContext(DraftDataContext)
  if (!data) throw new Error('A draft widget needs the review page’s data.')
  return data
}

const noop = () => {}
/** The error a draft shows when the Data control says Error: what a server that can't be reached says. */
export const REVIEW_ERROR = 'The server didn’t answer in time.'

/** A query as the Data control has it: as it is, loading, empty (`empty`) or failed. */
export function useReviewed<T>(query: Query<T>, empty: T): Query<T> {
  const state = useContext(DataStateContext)
  return useMemo(() => {
    const refresh = query.refresh
    if (state === 'loading')
      return { status: 'loading', data: undefined, error: undefined, refetch: noop, refresh }
    if (state === 'error')
      return {
        status: 'error',
        data: undefined,
        error: new Error(REVIEW_ERROR),
        refetch: noop,
        refresh,
      }
    if (state === 'empty' && query.status === 'success') return { ...query, data: empty }
    return query
  }, [query, state, empty])
}

/** A draft's data as a query that has answered: the Data control then has its way with it. */
export function useDraft<T>(make: () => T, deps: unknown[], empty: T): Query<T> {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what `make` reads
  const data = useMemo(make, deps)
  const query = useMemo<Query<T>>(
    () => ({
      status: 'success',
      data,
      error: undefined,
      refetch: noop,
      refresh: () => Promise.resolve(data),
    }),
    [data],
  )
  return useReviewed(query, empty)
}
