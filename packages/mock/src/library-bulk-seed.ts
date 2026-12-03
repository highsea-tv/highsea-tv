// SPDX-License-Identifier: AGPL-3.0-only
// The populated server's library for managing the library in bulk's prototype round
// (docs/plans/library-in-bulk.md, HT-167), so each of its states can be seen:
// - the owner's setup (phase-5-real-use.md › Progress, 2026-11-15): a second writable movies folder,
//   `movies-highsea`, on another volume, plus a folder highsea only reads (`movies-archive`) and one
//   whose disk isn't mounted (`movies-usb`), each a source a merge can be asked to take in;
// - eight of the metadata cache's classics filed there (six writable, two read-only), so the
//   library passes 50 titles (51) and a selection can too (the typed confirmation past 50); Nanook
//   of the North and Day of the Dead stay unadded, for Discover, Library import and a collection;
// - Elephants Dream with two 1080p versions (flagged: one tier twice), beside Sprite Fright's 4K and
//   1080p (deliberate, never flagged);
// - two films stopped by hand in the read-only folder, for Movies' Unmonitored tab;
// - a shows folder highsea only reads, `tv-archive`, with A Season of Bees filed there, so a show's
//   page shows Search off with why (HT-176), as Dawn of the Dead's does for a film.
// What only the round's answers keep (a replaced file kept, a stray, an episode's halves, the bin)
// is in ./admin/library-bulk.ts.

import type { ServerState } from './seed.ts'
import { type RootFolderRow, UHD_ROOT } from './settings.ts'
import type { MediaFile, MediaItem } from './types.ts'

const TB = 1e12

export const HIGHSEA_ROOT = '/data/media/movies-highsea'
export const ARCHIVE_ROOT = '/data/media/movies-archive'
export const USB_ROOT = '/data/media/movies-usb'
export const TV_ARCHIVE_ROOT = '/data/media/tv-archive'
/** The show filed in the read-only shows folder (show-admin.ts puts it there). */
export const READ_ONLY_SHOW = 'a-season-of-bees'

/** The classics filed in the owner's other folders, by title; the last two in the read-only one. */
const FILED = [
  'The Lost World',
  'The Great Train Robbery',
  'Dementia 13',
  'Meet John Doe',
  'Scarlet Street',
  'The Stranger',
  'Dawn of the Dead',
  'The Last Time I Saw Paris',
]
const READ_ONLY_FROM = 6

export function seedLibraryInBulk(state: ServerState) {
  const s = state.settings
  // the recycle bin on by default, in the data folder, 7 days (the owner's answer 4)
  s.media = { ...s.media, recycleBin: '/data/recycle', recycleBinDays: 7, betterFile: 'replace' }
  const folders: RootFolderRow[] = [
    {
      id: 'rf-movies-highsea',
      kind: 'movies',
      path: HIGHSEA_ROOT,
      free: 1.1 * TB,
      total: 8 * TB,
      accessible: true,
      titles: 0,
      artists: 0,
      waiting: 0,
      languageProfileId: 'lp-en',
    },
    {
      id: 'rf-movies-archive',
      kind: 'movies',
      path: ARCHIVE_ROOT,
      free: 0.4 * TB,
      total: 4 * TB,
      accessible: true,
      titles: 0,
      artists: 0,
      waiting: 0,
      languageProfileId: null,
      readOnly: true,
    },
    {
      id: 'rf-movies-usb',
      kind: 'movies',
      path: USB_ROOT,
      free: null as unknown as number,
      total: null as unknown as number,
      accessible: false,
      titles: 0,
      artists: 0,
      waiting: 0,
      languageProfileId: null,
    },
  ]
  // beside the movies folders, before shows and music
  const at = s.rootFolders.findIndex((f) => f.path === UHD_ROOT) + 1
  s.rootFolders.splice(at, 0, ...folders)
  // after the shows' own folder
  const tv = s.rootFolders.findIndex((f) => f.kind === 'shows') + 1
  s.rootFolders.splice(tv, 0, {
    id: 'rf-tv-archive',
    kind: 'shows',
    path: TV_ARCHIVE_ROOT,
    free: 0.4 * TB,
    total: 4 * TB,
    accessible: true,
    titles: 0,
    artists: 0,
    waiting: 0,
    languageProfileId: null,
    readOnly: true,
  })

  let n = state.items.length
  const template = state.items.find((m) => m.type === 'movie' && m.status === 'available')
  if (!template) return
  FILED.forEach((title, i) => {
    const d = state.discoverCatalog.find((x) => x.title === title)
    if (!d) return
    state.discoverCatalog = state.discoverCatalog.filter((x) => x !== d)
    const id = String(++n)
    const root = i < READ_ONLY_FROM ? HIGHSEA_ROOT : ARCHIVE_ROOT
    const folder = `${root}/${d.title} (${d.year})`
    const slug = d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const file: MediaFile = {
      id: `f-${slug}-v1`,
      itemId: id,
      versionId: `${slug}-v1`,
      path: `${folder}/${d.title} (${d.year}) [1080p].mkv`,
      size: Math.round((2.2 + (i % 4) * 0.9) * 1e9),
      quality: { resolution: '1080p', source: 'Bluray', codec: 'x264' },
      releaseGroup: 'HSEA',
      sceneName: `${d.title.replace(/[^A-Za-z0-9]+/g, '.')}.${d.year}.1080p.BluRay.x264-HSEA`,
      addedAt: template.addedAt,
      streams: [
        {
          index: 0,
          type: 'video',
          codec: 'h264',
          width: 1920,
          height: 1080,
          hdr: 'none',
          bitrate: 8_000_000,
        },
        {
          index: 1,
          type: 'audio',
          codec: 'aac',
          language: 'en',
          channels: '2.0',
          title: null,
          default: true,
        },
      ],
    }
    const item: MediaItem = {
      id,
      type: 'movie',
      parentId: null,
      title: d.title,
      sortTitle: d.title.replace(/^(the|a|an) /i, ''),
      year: d.year,
      runtimeMinutes: d.runtimeMinutes,
      genres: d.genres,
      synopsis: d.synopsis,
      rating: d.rating,
      tmdbId: d.tmdbId,
      // a read-only folder's films aren't searched for (ADR 0063): two were stopped by hand
      monitored: i < READ_ONLY_FROM,
      minimumAvailability: 'released',
      languageProfileId: 'lp-en',
      rootFolder: root,
      path: folder,
      addedAt: template.addedAt,
      releaseDate: d.releaseDate,
      status: 'available',
      versions: [
        { id: file.versionId, label: '1080p', qualityProfileId: 'qp-hd', fileId: file.id },
      ],
      quality: ['1080p'],
      art: { ...d.art },
    }
    state.items.push(item)
    state.files.push(file)
  })

  // one film, two 1080p versions: the second added by mistake, or by a profile change
  const dream = state.items.find((m) => m.type === 'movie' && m.title === 'Elephants Dream')
  const first = dream && state.files.find((f) => f.itemId === dream.id)
  if (dream && first) {
    const second: MediaFile = {
      ...structuredClone(first),
      id: `${first.id}-hevc`,
      versionId: `${dream.versions[0]?.id ?? 'dream'}-hevc`,
      path: first.path.replace('[1080p]', '[1080p HEVC]'),
      size: Math.round(first.size * 0.62),
      quality: { ...first.quality, source: 'WEB-DL', codec: 'x265' },
      releaseGroup: 'NTb',
      sceneName: 'Elephants.Dream.2006.1080p.WEB-DL.DDP5.1.x265-NTb',
      streams: first.streams.map((st) =>
        st.type === 'video' ? { ...st, codec: 'hevc', bitrate: Math.round(st.bitrate * 0.62) } : st,
      ),
    }
    dream.versions.push({
      id: second.versionId,
      label: '1080p HEVC',
      qualityProfileId: 'qp-hd',
      fileId: second.id,
    })
    state.files.push(second)
  }
}
