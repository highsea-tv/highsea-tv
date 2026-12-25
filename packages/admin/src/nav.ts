// SPDX-License-Identifier: AGPL-3.0-only
// The admin's pages, in the sidebar's groups (admin.md#sidebar), as the prototype has them. Only the
// owner and admins open the admin (ADR 0032), so it has one shape.
import type { IconName } from '@highsea-tv/ui'
import type { shell } from './messages.ts'

type Id =
  | 'dashboard'
  | 'discover'
  | 'movies'
  | 'shows'
  | 'music'
  | 'collections'
  | 'wanted'
  | 'activity'
  | 'now-playing'
  | 'downloads'
  | 'indexers'
  | 'subtitles'
  | 'curation'
  | 'settings'
  | 'system'

export type Page = {
  id: Id
  label: `nav.${Id}` & keyof typeof shell
  keywords: `keywords.${Id}` & keyof typeof shell
  icon: IconName
  path: string
  /** Drawn only when the server serves it (`serves.ts`): Shows is drafted (D3, answer 5). */
  source?: 'shows' | 'music'
}

const page = (id: Id, icon: IconName, path: string, source?: Page['source']): Page => ({
  id,
  label: `nav.${id}`,
  keywords: `keywords.${id}`,
  icon,
  path,
  ...(source ? { source } : {}),
})

export type PageGroup = {
  /** Its heading; the first group has none. */
  heading?: `group.${'media' | 'getting' | 'server'}` & keyof typeof shell
  pages: Page[]
}

/** The sidebar's groups (the owner, 2026-12-24). A new kind of media joins Media, before Collections. */
export const pageGroups: PageGroup[] = [
  {
    pages: [
      page('dashboard', 'dashboard', '/'),
      page('discover', 'discover', '/discover'),
      page('now-playing', 'play', '/now-playing'),
    ],
  },
  {
    heading: 'group.media',
    pages: [
      page('movies', 'movie', '/movies'),
      page('shows', 'tv', '/shows', 'shows'),
      // served since HT-101 (Phase 5's part D): shown while the server lists music among its sources
      page('music', 'music', '/music', 'music'),
      page('collections', 'library', '/collections'),
    ],
  },
  {
    heading: 'group.getting',
    pages: [
      page('wanted', 'calendar', '/wanted'),
      page('activity', 'activity', '/activity'),
      page('downloads', 'downloads', '/downloads'),
      page('indexers', 'indexer', '/indexers'),
      page('subtitles', 'subtitles', '/subtitles'),
    ],
  },
  {
    heading: 'group.server',
    pages: [
      page('curation', 'curation', '/curation'),
      page('settings', 'settings', '/settings'),
      page('system', 'system', '/system'),
    ],
  },
]

/** The people who open the admin. A user is sent to the web app instead (decision 9, ADR 0032). */
export type Role = 'owner' | 'admin'

/** The page a path belongs to: `/movies/1` is under Movies. */
export function pageAt(path: string): Page | undefined {
  const all = pageGroups.flatMap((g) => g.pages)
  if (path === '/' || path === '') return all[0]
  return all.find((p) => p.path !== '/' && (path === p.path || path.startsWith(`${p.path}/`)))
}
