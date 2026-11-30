'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// The admin's pages' first reads as one definition each (the SDK's QueryDef), so a page and a
// prefetch ask the same, and the prefetch itself (HT-119, as HT-116 did for the client): a film,
// show, artist or album link hovered or focused anywhere in the admin fetches its page's answers
// ahead, through the shared cache (two at a time, the newest first, four waiting at most).
import type { HighseaClient } from '@highsea-tv/sdk'
import { type QueryDef, useAhead, useQueryCache } from '@highsea-tv/sdk/react'
import { useEffect } from 'react'
import { MUSIC_TOPICS } from './music-data.ts'
import { SHOWS_TOPICS } from './show-data.ts'

const MOVIE_TOPICS = ['movies.updated', 'item.updated']
const METADATA_TOPICS = ['movies.updated', 'metadata.updated']

/** A film's library entry: its page's second read, once its metadata says it's in the library. */
export const movieQuery = (id: number) =>
  ({
    key: `movie:${id}`,
    fetch: (c: HighseaClient) => c.movies.get({ params: { id } }),
    topics: MOVIE_TOPICS,
  }) satisfies QueryDef<unknown>

/** A film's metadata by TMDB id, in any state: its page's first read. */
export const movieMetadataQuery = (id: number) =>
  ({
    key: `metadata:${id}`,
    fetch: (c: HighseaClient) => c.metadata.movie({ params: { id } }),
    topics: METADATA_TOPICS,
  }) satisfies QueryDef<unknown>

export const showQuery = (id: string) =>
  ({
    key: `admin-show:${id}`,
    fetch: (c: HighseaClient) => c.series.get({ params: { id } }),
    topics: SHOWS_TOPICS,
  }) satisfies QueryDef<unknown>

export const artistQuery = (id: string) =>
  ({
    key: `music:artist:${id}`,
    fetch: (c: HighseaClient) => c.musicLibrary.artist({ params: { id } }),
    topics: MUSIC_TOPICS,
  }) satisfies QueryDef<unknown>

export const albumQuery = (id: string) =>
  ({
    key: `music:album:${id}`,
    fetch: (c: HighseaClient) => c.musicLibrary.album({ params: { id } }),
    topics: MUSIC_TOPICS,
  }) satisfies QueryDef<unknown>

const MOVIE = /^\/movies\/(\d+)(?:\/|$)/
const SHOW = /^\/shows\/([^/]+)(?:\/|$)/
const ARTIST = /^\/music\/artists\/([^/]+)(?:\/|$)/
const ALBUM = /^\/music\/albums\/([^/]+)(?:\/|$)/
/** Shows' addresses that aren't a show. */
const NOT_A_SHOW = new Set(['unmatched'])

/**
 * What the page at `path` reads first. A film's library entry only when it's known to be in the
 * library (its metadata had, or the link is on the Movies library), so Discover's films aren't
 * asked for an entry they don't have.
 */
export function readsOf(path: string, inLibrary: (id: number) => boolean): QueryDef<unknown>[] {
  const movie = MOVIE.exec(path)
  if (movie) {
    const id = Number(movie[1])
    return inLibrary(id) ? [movieMetadataQuery(id), movieQuery(id)] : [movieMetadataQuery(id)]
  }
  const show = SHOW.exec(path)
  if (show?.[1] && !NOT_A_SHOW.has(show[1])) return [showQuery(decodeURIComponent(show[1]))]
  const artist = ARTIST.exec(path)
  if (artist?.[1]) return [artistQuery(decodeURIComponent(artist[1]))]
  const album = ALBUM.exec(path)
  if (album?.[1]) return [albumQuery(decodeURIComponent(album[1]))]
  return []
}

/**
 * Prefetches a page's first reads when a link to it is hovered or focused, from one listener on
 * the document rather than one per card: every poster, row and link in the admin is a plain anchor
 * (the shell's own link handling says why), and `pointerover` and `focusin` bubble
 * (https://w3c.github.io/pointerevents/#the-pointerover-event,
 * https://w3c.github.io/uievents/#event-type-focusin).
 */
export function useLinksAhead() {
  const ahead = useAhead()
  const cache = useQueryCache()
  useEffect(() => {
    if (!cache) return
    let last: string | null = null
    const onLibrary = () => window.location.pathname === '/movies'
    const inLibrary = (id: number) =>
      onLibrary() ||
      (cache.data<{ inLibrary?: boolean }>(movieMetadataQuery(id).key)?.inLibrary ?? false)
    const over = (e: Event) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      // the same link's inner parts each fire pointerover: once per link entered
      const path = a && a.origin === window.location.origin ? a.pathname : null
      if (path === last) return
      last = path
      if (path) for (const q of readsOf(path, inLibrary)) ahead.query(q)
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('focusin', over)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('focusin', over)
    }
  }, [ahead, cache])
}
