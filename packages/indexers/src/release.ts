// SPDX-License-Identifier: AGPL-3.0-only
// One search result, as every kind of indexer is normalized to before parsing and judging.
import { normalizeImdbId, parseDate, parseNumber, parseSize } from './values.ts'

export type IndexerRelease = {
  title: string
  /** Unique per indexer; the cache and checkpoint 6's grab key on it. */
  guid: string
  /** The .torrent or .nzb address. Never sent to clients: it can carry a passkey. */
  download: string | null
  magnet: string | null
  infohash: string | null
  /** The release's page on the site. */
  details: string | null
  /** Bytes. */
  size: number | null
  seeders: number | null
  leechers: number | null
  grabs: number | null
  files: number | null
  /** ISO. */
  published: string | null
  imdbId: string | null
  tmdbId: number | null
  /** TheTVDB's id for a show's release, where the feed gives it (Torznab's `tvdbid`). */
  tvdbId: number | null
  /** Standard categories (2000, 2040…). */
  categories: number[]
  /** 0 is freeleech, 0.5 halfleech (Torznab's `downloadvolumefactor`). */
  downloadVolumeFactor: number | null
  uploadVolumeFactor: number | null
  minimumRatio: number | null
  /** Seconds. */
  minimumSeedTime: number | null
}

const int = (v: string | null | undefined) => {
  const n = parseNumber(v)
  return n === null ? null : Math.round(n)
}

/** Reads the text fields a definition read into a release's values; a missing one is null. */
function valuesOf(
  fields: Readonly<Record<string, string | null | undefined>>,
  now: number,
): Omit<IndexerRelease, 'title' | 'guid' | 'categories'> {
  const download = fields.download?.trim() || null
  const magnet = fields.magnet?.trim() || null
  const infohash = fields.infohash?.trim().toLowerCase() || null
  const seeders = int(fields.seeders)
  const peers = int(fields.peers)
  let leechers = int(fields.leechers)
  // Torznab's peers counts seeders and leechers together
  if (leechers === null && peers !== null && seeders !== null)
    leechers = Math.max(0, peers - seeders)
  const tmdb = int(fields.tmdbId)
  const tvdb = int(fields.tvdbId)
  return {
    download,
    magnet,
    infohash,
    details: fields.details?.trim() || null,
    size: parseSize(fields.size),
    seeders,
    leechers,
    grabs: int(fields.grabs),
    files: int(fields.files),
    published: parseDate(fields.published, 'text', now),
    imdbId: normalizeImdbId(fields.imdbId),
    tmdbId: tmdb && tmdb > 0 ? tmdb : null,
    tvdbId: tvdb && tvdb > 0 ? tvdb : null,
    downloadVolumeFactor: parseNumber(fields.downloadVolumeFactor),
    uploadVolumeFactor: parseNumber(fields.uploadVolumeFactor),
    minimumRatio: parseNumber(fields.minimumRatio),
    minimumSeedTime: int(fields.minimumSeedTime),
  }
}

/** Whether a release can be fetched as it stands: a `.torrent` link, a magnet or a hash. */
export const fetchable = (r: Pick<IndexerRelease, 'download' | 'magnet' | 'infohash'>) =>
  Boolean(r.download || r.magnet || r.infohash)

/**
 * Builds a release from the text fields a definition read. Returns null when the row can't be
 * used: no title, or no way to fetch it. `byDetails` is a definition that reads each release's own
 * page at a grab (engine 1.5): its link to that page is then the way to fetch it.
 */
export function toRelease(
  fields: Readonly<Record<string, string | null | undefined>>,
  categories: number[],
  now: number,
  byDetails = false,
): IndexerRelease | null {
  const title = fields.title?.trim()
  const values = valuesOf(fields, now)
  if (!title || !(fetchable(values) || (byDetails && values.details))) return null
  return {
    title,
    guid:
      fields.guid?.trim() ||
      values.download ||
      values.magnet ||
      values.infohash ||
      (values.details as string),
    ...values,
    categories,
  }
}

/**
 * A release with what its own page gave (engine 1.5): each of its values the search row left empty
 * (null) is filled from the page; the row's own values stay, and so does its page's address. Works
 * on a whole release or on the links a search kept for a grab.
 */
export function withPage<R extends Partial<IndexerRelease>>(
  release: R,
  fields: Readonly<Record<string, string | null | undefined>>,
  now: number,
): R {
  const page = valuesOf(fields, now)
  const out: Record<string, unknown> = { ...release }
  for (const [key, value] of Object.entries(page)) {
    if (key === 'details' || !(key in out)) continue
    if (out[key] === null && value !== null) out[key] = value
  }
  return out as R
}
