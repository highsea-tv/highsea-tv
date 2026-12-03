'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// The review page's Data control (widgets-next.tsx, the prototype's `#/admin/widgets-next`): it
// shows the dashboard's HT-173 widgets loading, empty or failed, as the real ones are when the
// server is slow, has nothing yet or can't be reached. Everywhere else the context is `live` and a
// query passes through untouched. Since HT-173 every widget reads its own route; the drafts' data
// the page once handed in (HT-165) is gone with them.
import { useT } from '@highsea-tv/i18n/react'
import type { Query } from '@highsea-tv/sdk/react'
import { createContext, useContext, useMemo } from 'react'
import { newWidgets as messages } from './widgets-new-messages.ts'

export const DATA_STATES = ['live', 'loading', 'empty', 'error'] as const
export type DataState = (typeof DATA_STATES)[number]

export const DataStateContext = createContext<DataState>('live')

const noop = () => {}

/** A query as the Data control has it: as it is, loading, empty (`empty`) or failed. */
export function useReviewed<T>(query: Query<T>, empty: T): Query<T> {
  const state = useContext(DataStateContext)
  const t = useT(messages)
  const failed = t('review.error')
  return useMemo(() => {
    if (state === 'live') return query
    const refresh = query.refresh
    if (state === 'loading')
      return { status: 'loading', data: undefined, error: undefined, refetch: noop, refresh }
    if (state === 'error')
      return {
        status: 'error',
        data: undefined,
        error: new Error(failed),
        refetch: noop,
        refresh,
      }
    if (query.status === 'success') return { ...query, data: empty }
    return query
  }, [query, state, empty, failed])
}
