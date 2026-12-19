// SPDX-License-Identifier: AGPL-3.0-only
// What TMDB knows about a title, a person or a collection, in any state (media-pages.md, ADR 0014):
// the metadata cache's side of a media page. Titles, people and collections are addressed by their
// TMDB ids (ADR 0014's 2026-10-20 amendment), so every `id` here is TMDB's number and there's no
// second one. Art is served by this server from its image cache; clients never contact TMDB
// (checkpoint 4, decision 4).
import { createRoute, z } from '@hono/zod-openapi'
import { API_PREFIX, access, errors, IsoDate, IsoDay, json, TmdbIdParam } from './common.ts'

// ---------------------------------------------------------------- vocabulary

/** TMDB's 12 departments (`/3/configuration/jobs`). Cast is Acting. */
export const DEPARTMENTS = [
  'Acting',
  'Directing',
  'Writing',
  'Production',
  'Sound',
  'Camera',
  'Editing',
  'Art',
  'Costume & Make-Up',
  'Visual Effects',
  'Crew',
  'Lighting',
] as const

/** TMDB's video types. */
export const VIDEO_KINDS = [
  'Trailer',
  'Teaser',
  'Clip',
  'Featurette',
  'Behind the Scenes',
  'Bloopers',
  'Opening Credits',
] as const

// ---------------------------------------------------------------- Discover's Sort and Filters (HT-152)

/**
 * Discover's Sort (HT-152, ADR 0072): orders only. Trending is TMDB's trending list while nothing
 * narrows; with a filter on it's Popular, and the answer says so (`sortInForce`).
 */
export const DISCOVER_SORTS = [
  'trending',
  'popular',
  'rating',
  'newest',
  'oldest',
  'title',
] as const
/** Films' release windows, one at a time: in cinemas, coming soon, out to watch at home. */
export const FILM_WINDOWS = ['cinemas', 'upcoming', 'home'] as const
/** Shows' release windows, either or both. */
export const SHOW_WINDOWS = ['aired', 'unaired'] as const
/** Films' runtimes, one: under 40 minutes, 40 to 120, over 120. */
export const RUNTIMES = ['short', 'feature', 'long'] as const
/** Shows' status, either or both. */
export const SHOW_STATUSES = ['returning', 'ended'] as const
/** The rating filter's stars, at least. */
export const STAR_RATINGS = ['3', '3.5', '4', '4.5'] as const

/**
 * Where a title TMDB knows stands with the library (HT-146, with the owner's Downloading of
 * 2026-12-01): `not-added`; `missing`, added with nothing grabbed and no file; `downloading`, a
 * release grabbed or downloading (or importing) and no file imported yet; `in-library`, at least one
 * file imported. For a show: `in-library` once any episode has a file, else `downloading` while
 * any of its episodes is on its way, else `missing`. There's no partial state.
 */
export const LIBRARY_STATES = ['not-added', 'missing', 'downloading', 'in-library'] as const

export const LibraryState = z.enum(LIBRARY_STATES).openapi('LibraryState')

/**
 * Why a metadata route couldn't answer, in the error's `details.reason`, as @highsea-tv/metadata
 * throws them:
 * - `no-tmdb-key`: no TMDB key is set and the cache doesn't have it (503 `unavailable`);
 * - `tmdb-unreachable`: TMDB didn't answer, or answered with a server error (503 `unavailable`);
 * - `tmdb-rate-limited`: TMDB kept answering 429 after the retries (429 `rate-limited`);
 * - `tmdb-key-rejected`: TMDB didn't accept the key (400 `invalid`, when saving or checking it).
 */
export const METADATA_REASONS = [
  'no-tmdb-key',
  'tmdb-unreachable',
  'tmdb-rate-limited',
  'tmdb-key-rejected',
] as const

/** The owners, kinds and sizes of cached images: @highsea-tv/metadata's `image-url.ts`. */
export const IMAGE_OWNERS = ['movie', 'person', 'collection', 'show'] as const
export const IMAGE_KINDS = ['poster', 'backdrop', 'profile', 'still', 'logo'] as const

/** The notice TMDB's terms ask for, in their wording (https://www.themoviedb.org/api-terms-of-use). */
export const TMDB_ATTRIBUTION = {
  name: 'TMDB',
  notice:
    'This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
  url: 'https://www.themoviedb.org',
} as const

/**
 * fanart.tv's credit (HT-74, ADR 0070). Its API key rules ask a program for the public to tell its
 * users about fanart.tv and the images it uses, and to ask them to add artwork of their own
 * (https://fanart.tv/get-an-api-key/). In English, as the other providers' credits are.
 */
export const FANART_ATTRIBUTION = {
  name: 'fanart.tv',
  notice: 'Artwork from fanart.tv, made by its community. Add your own at fanart.tv.',
  url: 'https://fanart.tv',
} as const

export const Department = z.enum(DEPARTMENTS).openapi('Department')

// ---------------------------------------------------------------- art

/**
 * A cached image's address on this server: `/api/v1/images/{owner}/{ownerId}/{kind}/{size}/{file}`,
 * relative to the server's origin as `Branding.mark` is. The owner is what the image shows (a
 * movie, a person, a collection), so it's purged with it. `size` is one of TMDB's size names
 * (`w342`, `w1280`, `h632`); a client may swap it for another the server serves for that kind.
 */
export const ImageUrl = z
  .string()
  .openapi({ example: '/api/v1/images/movie/603/poster/w342/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg' })

export const Art = z
  .object({
    /** 2:3. Null when TMDB has none. */
    poster: ImageUrl.nullable(),
    /** 16:9. Null when TMDB has none. */
    backdrop: ImageUrl.nullable(),
    /**
     * The title's logo: its name drawn, on a transparent background, any shape (HT-66). TMDB's in
     * the metadata language (else English, else none), or one an admin chose; null when there's
     * neither, and in lists, which carry no logos unless one was chosen.
     */
    logo: ImageUrl.nullable(),
  })
  .openapi('Art')

// ---------------------------------------------------------------- titles

/**
 * `rating` is out of 5 for the five-star `Rating` component, converted at the API's edge from
 * TMDB's `vote_average` (0 to 10, halved and rounded to one decimal). The cache stores TMDB's value.
 */
const Rating = z.number().min(0).max(5).openapi({
  description: 'Out of 5: TMDB’s vote_average (0–10) halved, to one decimal',
  example: 4.3,
})

/**
 * Someone from TMDB's person search, for Discover's Cast and crew (HT-152): their department and
 * up to three titles they're known for (TMDB's `known_for_department` and `known_for`).
 */
export const DiscoverPerson = z
  .object({
    id: z.number().int(),
    name: z.string(),
    photo: ImageUrl.nullable(),
    /** TMDB's `known_for_department` ("Acting"), as TMDB names it. */
    department: z.string(),
    knownFor: z.array(z.string()),
  })
  .openapi('DiscoverPerson')

/** A movie as a list shows it: Discover, filmographies, collections, recommendations. */
export const DiscoverMovie = z
  .object({
    /** TMDB's id: the movie's address, in the library or not. */
    id: z.number().int().openapi({ example: 603 }),
    title: z.string().openapi({ example: 'The Matrix' }),
    /** Null when TMDB has no release date. */
    year: z.number().int().nullable().openapi({ example: 1999 }),
    /** Minutes. Null in lists that TMDB returns without it (Discover, recommendations). */
    runtimeMinutes: z.number().int().nullable(),
    genres: z.array(z.string()),
    synopsis: z.string(),
    rating: Rating,
    /** How many votes `rating` rests on. */
    voteCount: z.number().int(),
    /** The primary release date; null when TMDB has none. */
    releaseDate: IsoDay.nullable(),
    art: Art,
    /** Added: highsea has a record of it, with a file or not. `libraryState` says which. */
    inLibrary: z.boolean(),
    libraryState: LibraryState,
  })
  .openapi('DiscoverMovie')

/** A person's part in a title: a character (cast) or a job (crew). */
export const Credit = z
  .object({
    /**
     * Unique within the title's cast or crew (one person can have several credits on a title).
     * A key for lists, not an address.
     */
    id: z.string(),
    personId: z.number().int(),
    name: z.string(),
    photo: ImageUrl.nullable(),
    department: Department,
    /** Cast: who they play. */
    character: z.string().nullable(),
    /** Crew: what they did ("Director", "Screenplay"). */
    job: z.string().nullable(),
  })
  .openapi('Credit')

/**
 * A trailer or extra, embedded from youtube-nocookie.com only when someone plays it
 * (media-pages.md). TMDB gives no duration, so there's no length.
 */
export const Video = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(VIDEO_KINDS),
    site: z.enum(['YouTube', 'Vimeo']),
    /** The video's id at the site. */
    key: z.string(),
    official: z.boolean(),
    publishedAt: IsoDate.nullable(),
    /**
     * The video's own thumbnail, fetched from YouTube by the server and served from the image route
     * as the title's art is (HT-184), so a page tells YouTube nothing before someone presses play;
     * the title's backdrop stands in when YouTube has none.
     */
    still: ImageUrl.nullable(),
  })
  .openapi('Video')

export const CollectionRef = z
  .object({ id: z.number().int(), name: z.string() })
  .openapi('CollectionRef')

/** `GET /api/v1/movies/{id}/metadata`: everything TMDB knows about a movie, in any state. */
export const MovieMetadata = DiscoverMovie.extend({
  originalTitle: z.string(),
  /** ISO 639-1. */
  originalLanguage: z.string().openapi({ example: 'en' }),
  tagline: z.string().nullable(),
  /**
   * The certification in the server's region ("PG-13"): from the theatrical release first, then
   * digital, then any (checkpoint 4, decision 5). Null when there's none.
   */
  certification: z.string().nullable(),
  /** USD; null when unknown. */
  budget: z.number().nullable(),
  revenue: z.number().nullable(),
  studios: z.array(z.string()),
  imdbId: z.string().nullable().openapi({ example: 'tt0133093' }),
  wikidataId: z.string().nullable().openapi({ example: 'Q83495' }),
  /** In billing order. */
  cast: z.array(Credit),
  crew: z.array(Credit),
  videos: z.array(Video),
  collection: CollectionRef.nullable(),
  /** TMDB removed or merged this id: shown as "TMDB no longer has this movie". */
  gone: z.boolean(),
  /** When the server last fetched it from TMDB. */
  fetchedAt: IsoDate,
}).openapi('MovieMetadata')

export const Collection = CollectionRef.extend({
  overview: z.string(),
  art: Art,
  /** Oldest first; those without a date last. */
  parts: z.array(DiscoverMovie),
}).openapi('Collection')

/** A title in a person's filmography, with their part in it. One entry per credit. */
export const PersonCredit = DiscoverMovie.extend({
  /** Unique within the filmography: one row per title and department. */
  creditId: z.string(),
  /** The character, or the job. */
  role: z.string(),
  department: Department,
}).openapi('PersonCredit')

export const Person = z
  .object({
    id: z.number().int().openapi({ example: 6384 }),
    name: z.string(),
    photo: ImageUrl.nullable(),
    knownFor: Department.nullable(),
    bio: z.string().nullable(),
    /** Null when TMDB has neither; either part may be missing. */
    born: z.object({ date: IsoDay.nullable(), place: z.string().nullable() }).nullable(),
    /** TMDB has no place of death. */
    died: z.object({ date: IsoDay }).nullable(),
    imdbId: z.string().nullable(),
    wikidataId: z.string().nullable(),
    /** Newest first; titles without a date first, as they're still to come. */
    credits: z.array(PersonCredit),
  })
  .openapi('Person')

/**
 * What a Discover answer adds to TMDB's page (HT-152): where to read on, and the order in force.
 * With the library's state among the filters an answer may hold fewer than 20, or none with more to
 * read; `totalResults` then counts TMDB's titles before that filter. From the server's own rows
 * (only added states picked) it's every match, in one answer.
 */
export const DiscoverPaging = {
  /** The page read first: TMDB's, 1-based, 20 a page, at most 500. */
  page: z.number().int(),
  totalPages: z.number().int(),
  totalResults: z.number().int(),
  /** TMDB's next page to read, to ask for as `page`; null at the end. */
  nextPage: z.number().int().nullable(),
  /** There's more to read: `nextPage` isn't null. */
  more: z.boolean(),
  /** The order the items are in: Popular in Trending's place while a filter is on. */
  sortInForce: z.enum(DISCOVER_SORTS),
}

export const DiscoverPage = z
  .object({ items: z.array(DiscoverMovie), ...DiscoverPaging })
  .openapi('DiscoverPage')

/** What Discover's panel offers for a kind (HT-152): TMDB's genres and languages. */
export const DiscoverOptions = z
  .object({
    /** TMDB's genres in the metadata language, by name; `genre` takes their ids. */
    genres: z.array(z.object({ id: z.number().int(), name: z.string() })),
    /** ISO 639-1 with TMDB's English name, by name; `lang` takes the code. */
    languages: z.array(z.object({ code: z.string(), name: z.string() })),
  })
  .openapi('DiscoverOptions')

export const DiscoverPeople = z.object({ items: z.array(DiscoverPerson) }).openapi('DiscoverPeople')

/** A TV network TMDB has: its daily export names each by id and name, nothing more. */
export const DiscoverNetwork = z
  .object({ id: z.number().int(), name: z.string() })
  .openapi('DiscoverNetwork')

export const DiscoverNetworks = z
  .object({
    items: z.array(DiscoverNetwork),
    /**
     * `tmdb`: every network, from TMDB's export; `library`: only those the server's cached shows
     * name, before the export's first download (the panel says more will come).
     */
    source: z.enum(['tmdb', 'library']),
  })
  .openapi('DiscoverNetworks')

/** A comma-joined list of these values: `have=not-added,missing`. */
const listOf = (values: readonly string[]) => {
  const one = `(${values.join('|')})`
  return z.string().regex(new RegExp(`^${one}(,${one})*$`))
}
/** A comma-joined list of TMDB ids, up to 20. */
const idList = z.string().regex(/^\d{1,9}(,\d{1,9}){0,19}$/)
/** The years Discover's `from` and `to` take; the admin keeps what it sends within them. */
export const DISCOVER_YEARS = { min: 1870, max: 2200 } as const
const year = z.coerce.number<number>().int().min(DISCOVER_YEARS.min).max(DISCOVER_YEARS.max)

/**
 * The parameters both Discover routes take (HT-152): the names the admin keeps in its address, so
 * it passes its address through. Within a list any value matches; across parameters, all must.
 */
export const DiscoverQuery = {
  /** TMDB's search; every other parameter is set aside while it's given. */
  query: z.string().max(200).optional(),
  sort: z.enum(DISCOVER_SORTS).optional(),
  /** The library's state, several: `not-added`, `missing`, `downloading`, `in-library`. */
  have: listOf(LIBRARY_STATES).optional(),
  /** Released (or first aired) in or after this year. */
  from: year.optional(),
  /** In or before this year. */
  to: year.optional(),
  /** Stars out of 5, at least. */
  rating: z.enum(STAR_RATINGS).optional(),
  /** TMDB genre ids, several, any of them. */
  genre: idList.optional(),
  /** The original language, ISO 639-1. */
  lang: z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional(),
  /** TMDB's page to read first. */
  page: z.coerce.number<number>().int().min(1).max(500).optional(),
}

/** Shows' windows, statuses, and films' people, as their routes take them. */
export const DiscoverLists = {
  showWindows: listOf(SHOW_WINDOWS),
  statuses: listOf(SHOW_STATUSES),
  people: idList,
}

// ---------------------------------------------------------------- routes

const notCached =
  'Answers 503 with `details.reason` `no-tmdb-key` or `tmdb-unreachable`, or 429 with `tmdb-rate-limited`, when the cache can’t answer and TMDB is needed.'

export const metadata = {
  movie: createRoute({
    method: 'get',
    path: `${API_PREFIX}/movies/{id}/metadata`,
    tags: ['Metadata'],
    summary: 'Everything TMDB knows about a movie, in the library or not',
    description: `By TMDB id, for any movie on TMDB: from the cache, or from TMDB when the server hasn’t seen it. Nothing is added to the library. ${notCached}`,
    ...access('user'),
    request: { params: TmdbIdParam },
    responses: {
      200: json(MovieMetadata, 'The metadata'),
      ...errors('unauthorized', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
  recommendations: createRoute({
    method: 'get',
    path: `${API_PREFIX}/movies/{id}/recommendations`,
    tags: ['Metadata'],
    summary: 'More like this',
    description: `TMDB’s recommendations, or its “similar” list when those are empty (checkpoint 4, decision 6). At most 20. ${notCached}`,
    ...access('user'),
    request: { params: TmdbIdParam },
    responses: {
      200: json(z.array(DiscoverMovie), 'Movies'),
      ...errors('unauthorized', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
  collection: createRoute({
    method: 'get',
    path: `${API_PREFIX}/collections/{id}`,
    tags: ['Metadata'],
    summary: 'A collection and its parts',
    description: `By TMDB id. Each part says whether it’s in the library. ${notCached}`,
    ...access('user'),
    request: { params: TmdbIdParam },
    responses: {
      200: json(Collection, 'The collection'),
      ...errors('unauthorized', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
  person: createRoute({
    method: 'get',
    path: `${API_PREFIX}/people/{id}`,
    tags: ['Metadata'],
    summary: 'A person and their filmography',
    description: `By TMDB id. Each credit says whether its movie is in the library. ${notCached}`,
    ...access('user'),
    request: { params: TmdbIdParam },
    responses: {
      200: json(Person, 'The person'),
      ...errors('unauthorized', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
  image: createRoute({
    method: 'get',
    path: `${API_PREFIX}/images/{owner}/{ownerId}/{kind}/{size}/{file}`,
    tags: ['Metadata'],
    summary: 'A poster, backdrop, photo or logo from the image cache',
    description:
      'Art URLs in every response point here. Served with `Cache-Control: private, max-age=31536000, immutable` and an ETag: TMDB gives a changed image a new file name. Fetched from TMDB the first time; apps send their token with image requests as with any other. 404 for an owner, kind, size or file the server doesn’t serve.',
    ...access('user'),
    request: {
      params: z.object({
        owner: z
          .enum(IMAGE_OWNERS)
          .openapi({ param: { name: 'owner', in: 'path' }, example: 'movie' }),
        ownerId: z.coerce
          .number<number>()
          .int()
          .positive()
          .openapi({ param: { name: 'ownerId', in: 'path' }, example: 603 }),
        kind: z
          .enum(IMAGE_KINDS)
          .openapi({ param: { name: 'kind', in: 'path' }, example: 'poster' }),
        size: z
          .string()
          .regex(/^[wh]\d{2,4}$/)
          .openapi({ param: { name: 'size', in: 'path' }, example: 'w342' }),
        file: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/)
          .openapi({
            param: { name: 'file', in: 'path' },
            example: 'f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
          }),
      }),
    },
    responses: {
      200: {
        description: 'The image',
        content: {
          'image/jpeg': { schema: z.string().openapi({ format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ format: 'binary' }) },
        },
      },
      304: { description: 'Not modified' },
      ...errors('unauthorized', 'not-found', 'rate-limited', 'unavailable'),
    },
  }),
} as const

export type Department = z.infer<typeof Department>
export type Art = z.infer<typeof Art>
export type LibraryState = z.infer<typeof LibraryState>
export type DiscoverMovie = z.infer<typeof DiscoverMovie>
export type DiscoverPerson = z.infer<typeof DiscoverPerson>
export type Credit = z.infer<typeof Credit>
export type Video = z.infer<typeof Video>
export type CollectionRef = z.infer<typeof CollectionRef>
export type MovieMetadata = z.infer<typeof MovieMetadata>
export type Collection = z.infer<typeof Collection>
export type PersonCredit = z.infer<typeof PersonCredit>
export type Person = z.infer<typeof Person>
export type DiscoverPage = z.infer<typeof DiscoverPage>
export type DiscoverOptions = z.infer<typeof DiscoverOptions>
export type DiscoverPeople = z.infer<typeof DiscoverPeople>
export type DiscoverNetwork = z.infer<typeof DiscoverNetwork>
export type DiscoverNetworks = z.infer<typeof DiscoverNetworks>
export type DiscoverSort = (typeof DISCOVER_SORTS)[number]
