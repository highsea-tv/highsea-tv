// SPDX-License-Identifier: AGPL-3.0-only
// A trailer's own picture (HT-184): YouTube's thumbnail for the video, fetched by the server and
// served from the image route as every other picture is (images.ts; owner's decision 4: art is
// never hotlinked). So opening a title's page tells Google nothing; only pressing play does, from
// youtube-nocookie.com (docs/product/media-pages.md). No key and no API call: thumbnails are public
// files at `https://i.ytimg.com/vi/<id>/<name>.jpg`, the addresses the YouTube Data API's
// `snippet.thumbnails` gives (https://developers.google.com/youtube/v3/docs/thumbnails). Its sizes
// for a video:
//
// - `default` 120×90, `medium` (`mqdefault`) 320×180 and `high` (`hqdefault`) 480×360 exist for
//   every video;
// - `standard` (`sddefault`) 640×480 and `maxres` (`maxresdefault`) 1280×720 only for some, "depending
//   on the resolution of the original image or video".
//
// `high` and `standard` are 4:3: a 16:9 video sits in them between black bands, which a 16:9 frame
// drawn with `cover` (every trailer card and the trailer dialog) crops away exactly. `medium` and
// `maxres` are 16:9 already.
//
// In an image address the thumbnail is the title's `backdrop` (its kind and sizes: it stands where
// the backdrop stood) under a name of highsea's, `/yt_` and the video's id, so it's purged with the
// title and nothing outside the id is ever asked for.
import { AppError, type Fetch } from '@highsea-tv/core'

/** YouTube's thumbnail host, as the Data API's thumbnail `url`s give it. */
export const YOUTUBE_THUMBNAILS = 'i.ytimg.com'

/** highsea's name for a video's thumbnail in an image address. */
export const YOUTUBE_PREFIX = 'yt_'

/** A YouTube video id: eleven of the URL-safe base64 letters. */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const FILE = /^\/yt_([A-Za-z0-9_-]{11})\.jpg$/

/** The image file for a video's thumbnail (`/yt_<id>.jpg`), or null for an id that isn't one. */
export const youtubeFile = (key: string) =>
  VIDEO_ID.test(key) ? `/${YOUTUBE_PREFIX}${key}.jpg` : null

/** The video id in a thumbnail's file name, or null when the file isn't one. */
export const youtubeKeyOf = (file: string) => FILE.exec(file)?.[1] ?? null

/**
 * The thumbnails to try for a size, best first. Each ends at `hqdefault`, which every video has:
 * when that's missing too, the video is gone. The card's width (`w300`) is served from `medium`,
 * the 16:9 one closest to it; larger sizes from `maxres`, then `standard`.
 */
export function thumbnailsFor(size: string): readonly string[] {
  return size === 'w300' ? ['mqdefault', 'hqdefault'] : ['maxresdefault', 'sddefault', 'hqdefault']
}

export const thumbnailUrl = (key: string, name: string) =>
  `https://${YOUTUBE_THUMBNAILS}/vi/${key}/${name}.jpg`

/**
 * Fetches a thumbnail. Only YouTube's thumbnail host is asked, over https, for at most ten seconds:
 * a trailer's picture never holds a page up (its title's backdrop stands in when YouTube is slow).
 */
export function createYoutubeThumbnails(fetch: Fetch) {
  return async function thumbnail(url: string): Promise<Response> {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.hostname !== YOUTUBE_THUMBNAILS)
      throw new AppError('not-found', 'There’s no image at that address.')
    return fetch(u, { headers: { accept: 'image/*' }, signal: AbortSignal.timeout(10_000) })
  }
}
