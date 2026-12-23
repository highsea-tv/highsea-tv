// SPDX-License-Identifier: AGPL-3.0-only
// A live list read from the top, a page more each time its end is drawn (Activity › Queue and
// Downloads, at well over a thousand rows): the server answers the first `limit` rows, so an event
// or a poll asks once for what's on the page, however far down it is.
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
