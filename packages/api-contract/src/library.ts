// SPDX-License-Identifier: AGPL-3.0-only
// The client API (client-library.md, client-detail.md, client-search.md): what the household's apps
// read. A title is addressed by its type and TMDB id, so a show and a movie with the same number
// stay apart. Each person's watch state rides along: where they are, and whether they've watched
// it (checkpoint 4.1, ADR 0054).
import { createRoute, z } from '@hono/zod-openapi'
import { API_PREFIX, access, errors, IsoDate, IsoDay, json } from './common.ts'
import {
  ClientAlbum,
  ClientArtist,
  ClientShow,
  EpisodePlace,
  SearchEpisode,
  SearchSong,
} from './kinds.ts'
import { Art, CollectionRef, Credit, DiscoverMovie, ImageUrl, Video } from './metadata.ts'
import { MOVIE_SORTS, MovieStatus } from './movies.ts'

/** The media types the library has so far. Shows, music and books join later. */
export const ITEM_TYPES = ['movie'] as const

/**
 * What a title's address can name: a movie, or an episode (drafted with B3: the mock plays one, and
 * the real server answers an episode's address 501 until it has shows). The library's list stays
 * `ITEM_TYPES`.
 */
export const TITLE_TYPES = ['movie', 'episode'] as const

/** A title as the clients see it: the library item plus this person's watch state. */
export const ClientItem = z
  .object({
    /** TMDB's id; with `type`, the title's address. */
    id: z.number().int().openapi({ example: 603 }),
    type: z.enum(TITLE_TYPES),
    title: z.string(),
    year: z.number().int().nullable(),
    runtimeMinutes: z.number().int().nullable(),
    genres: z.array(z.string()),
    synopsis: z.string(),
    rating: z.number().min(0).max(5).openapi({
      description: 'Out of 5: TMDB’s vote_average (0–10) halved, to one decimal',
    }),
    voteCount: z.number().int(),
    releaseDate: IsoDay.nullable(),
    addedAt: IsoDate,
    status: MovieStatus,
    /**
     * Whether a version has a file to play. Any file plays, transcoded where the device can't take
     * it as it is (checkpoint 4.1), so the codec doesn't matter.
     */
    playable: z.boolean(),
    art: Art,
    /** 0–1 through the title, or null when not started or finished. */
    progress: z.number().min(0).max(1).nullable(),
    /** Seconds in, for Resume; 0 when not started. */
    position: z.number().min(0),
    /** Watched to the end (past 90%) or marked watched, and not marked unwatched since. */
    watched: z.boolean(),
    /**
     * Drafted (B3): an episode on Home's cards and Continue watching, with its show, its place and
     * its own title; its card is the show's name over "S2, E6". Absent for a film.
     */
    show: z
      .object({ id: z.number().int(), title: z.string(), code: z.string(), episode: z.string() })
      .optional(),
    /**
     * Drafted (B3): a show on a featured section's card, beside its films: the card opens the
     * show, Play starts `play` (the episode it's on, or its first), and the meta line is its
     * seasons and years. Absent for films and episodes.
     */
    series: z
      .object({
        seasons: z.number().int(),
        endYear: z.number().int().nullable(),
        play: z.number().int(),
      })
      .optional(),
  })
  .openapi('ClientItem')

export const ClientSubtitle = z
  .object({
    id: z.string(),
    language: z.string().openapi({ example: 'en' }),
    /** "English (forced)". */
    label: z.string(),
    forced: z.boolean(),
    hi: z.boolean(),
    format: z.string(),
    kind: z.enum(['embedded', 'external', 'bundled']),
  })
  .openapi('ClientSubtitle')

/** One of a file's sound tracks. */
export const ClientAudio = z
  .object({
    /** `{fileId}:{stream index}`, as the player's picks name it. */
    id: z.string(),
    /** ISO 639-1 where the file says, otherwise empty. */
    language: z.string().openapi({ example: 'en' }),
    /** "English · Commentary", or "English · 5.1". */
    label: z.string(),
    /** The track's title, or its channels ("5.1"). */
    detail: z.string().nullable(),
    codec: z.string().openapi({ example: 'eac3' }),
    channels: z.number().int(),
    default: z.boolean(),
  })
  .openapi('ClientAudio')

export const ClientVersion = z
  .object({
    id: z.string(),
    label: z.string().openapi({ example: '4K HDR' }),
    /** "4K · HDR10 · HEVC · 18.2 GB" once it has a file; null until then. */
    detail: z.string().nullable(),
    /**
     * What its file is, for the player's badge and the tags by a film's title: "4K HDR", "1080p".
     * The label is the owner's name for the version (often its quality profile's, "Ultra HD"),
     * which needn't match the file. Null until it has a file, or when the probe can't tell.
     */
    quality: z.string().nullable().openapi({ example: '4K HDR' }),
    playable: z.boolean(),
    /** Its sound tracks, in the file's order. */
    audio: z.array(ClientAudio),
    /**
     * Its subtitle tracks (checkpoint 7): the file's own streams, then the sidecars highsea keeps.
     * Text tracks play as WebVTT from checkpoint 4.1b.
     */
    subtitles: z.array(ClientSubtitle),
  })
  .openapi('ClientVersion')

/** A title's page and the player read the same shape. */
export const ClientDetail = z
  .object({
    item: ClientItem,
    originalTitle: z.string(),
    tagline: z.string().nullable(),
    /** In the server's region. */
    certification: z.string().nullable(),
    studios: z.array(z.string()),
    cast: z.array(Credit),
    directors: z.array(Credit),
    /** The rest of the crew TMDB lists, without the directors and producers (client-detail.md). */
    crew: z.array(Credit),
    videos: z.array(Video),
    collection: CollectionRef.nullable(),
    versions: z.array(ClientVersion),
    /** TMDB's recommendations that are in the library here. */
    related: z.array(ClientItem),
    /** Drafted (B3): an episode's show and place, for the player; absent for a film. */
    episode: EpisodePlace.optional(),
  })
  .openapi('ClientDetail')

export const ClientItemPage = z
  .object({
    items: z.array(ClientItem),
    next: z.string().nullable(),
    total: z.number().int(),
  })
  .openapi('ClientItemPage')

/** A collection as clients see it: only its parts here count. */
export const ClientCollection = z
  .object({
    id: z.number().int(),
    name: z.string(),
    overview: z.string(),
    art: Art,
    /** How many of its titles are here. */
    count: z.number().int(),
    /** "2010–2016", or one year. */
    years: z.string(),
  })
  .openapi('ClientCollection')

/** A person in search results, with how many titles here they're in. */
export const SearchPerson = z
  .object({
    id: z.number().int(),
    name: z.string(),
    photo: z.string().nullable(),
    titles: z.number().int(),
  })
  .openapi('SearchPerson')

/**
 * One kind of result. New media types join as new kinds; clients show the sections in the order
 * the server ranks them and skip kinds they don't know. `discover` is TMDB's titles that aren't
 * here, to request, only for people who may ask for titles.
 */
export const SearchSection = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('movies'), items: z.array(ClientItem) }),
    z.object({ kind: z.literal('collections'), items: z.array(ClientCollection) }),
    z.object({ kind: z.literal('people'), items: z.array(SearchPerson) }),
    z.object({ kind: z.literal('discover'), items: z.array(DiscoverMovie) }),
    // drafted with B3: only a server that serves shows or music sends these
    z.object({ kind: z.literal('shows'), items: z.array(ClientShow) }),
    z.object({ kind: z.literal('episodes'), items: z.array(SearchEpisode) }),
    z.object({ kind: z.literal('artists'), items: z.array(ClientArtist) }),
    z.object({ kind: z.literal('albums'), items: z.array(ClientAlbum) }),
    z.object({ kind: z.literal('songs'), items: z.array(SearchSong) }),
  ])
  .openapi('SearchSection')

/** Results grouped by kind, the best-matching kind first. Empty kinds are left out. */
export const SearchResults = z.object({ sections: z.array(SearchSection) }).openapi('SearchResults')

/** What the admin's search finds beside films. A new media type joins as a new kind. */
export const LIBRARY_MATCH_KINDS = ['show', 'artist', 'album'] as const

/** A show, an artist or an album by name, with only what a search row draws. */
export const LibraryMatch = z
  .object({
    kind: z.enum(LIBRARY_MATCH_KINDS),
    /** Its id in the admin's addresses: a show's is its TMDB id. */
    id: z.string(),
    title: z.string(),
    year: z.number().int().nullable(),
    /** An album's artist. */
    artist: z.string().nullable(),
    /** A show's poster, an artist's picture or an album's cover; null without one. */
    art: ImageUrl.nullable(),
  })
  .openapi('LibraryMatch')

/** The most of each kind one search answers. */
export const LIBRARY_FIND_LIMIT = 8

export const ItemParams = z.object({
  type: z.enum(TITLE_TYPES).openapi({ param: { name: 'type', in: 'path' } }),
  id: z.coerce
    .number<number>()
    .int()
    .positive()
    .openapi({ param: { name: 'id', in: 'path' }, example: 603 }),
})

export const ITEMS = `${API_PREFIX}/items`

export const library = {
  list: createRoute({
    method: 'get',
    path: ITEMS,
    tags: ['Library'],
    summary: 'The library for the apps, a page at a time, with your watch state',
    ...access('user'),
    request: {
      query: z.object({
        type: z.enum(ITEM_TYPES).optional().openapi({ description: 'Every type when absent' }),
        genre: z.string().max(100).optional(),
        /** Only titles with a file to play. */
        playable: z.enum(['true', 'false']).optional(),
        sort: z.enum(MOVIE_SORTS).optional().openapi({ description: 'Title when absent' }),
        dir: z.enum(['asc', 'desc']).optional(),
        cursor: z.string().max(500).optional(),
        limit: z.coerce.number<number>().int().min(1).max(200).optional(),
      }),
    },
    responses: {
      200: json(ClientItemPage, 'A page of titles'),
      ...errors('invalid', 'unauthorized'),
    },
  }),
  item: createRoute({
    method: 'get',
    path: `${ITEMS}/{type}/{id}`,
    tags: ['Library'],
    summary: 'A title for its page and the player',
    description: '404 when the title isn’t in the library here.',
    ...access('user'),
    request: { params: ItemParams },
    responses: { 200: json(ClientDetail, 'The title'), ...errors('unauthorized', 'not-found') },
  }),
  search: createRoute({
    method: 'get',
    path: `${API_PREFIX}/search`,
    tags: ['Library'],
    summary: 'Search the library: titles, collections and people',
    description:
      'Titles by name, genre or person; collections by name or a part’s title; people by name. A kind with a name starting with the query (at a word) ranks first, then one containing it. For people who may ask for titles, a `discover` section adds TMDB’s matches that aren’t here, to request; it’s left out when TMDB can’t be reached, and for everyone until requests arrive.',
    ...access('user'),
    request: { query: z.object({ query: z.string().max(200) }) },
    responses: { 200: json(SearchResults, 'Results'), ...errors('invalid', 'unauthorized') },
  }),
  find: createRoute({
    method: 'get',
    path: `${API_PREFIX}/library/find`,
    tags: ['Library'],
    summary: 'Shows, artists and albums by name, for the admin’s search',
    description: `At most ${LIBRARY_FIND_LIMIT} of each kind, the best match first. Films have their own list, \`GET /movies?title=\`.`,
    ...access('staff'),
    request: { query: z.object({ query: z.string().max(200) }) },
    responses: {
      200: json(z.array(LibraryMatch), 'What matches'),
      ...errors('invalid', 'unauthorized', 'forbidden'),
    },
  }),
} as const

export type ClientItem = z.infer<typeof ClientItem>
export type ClientAudio = z.infer<typeof ClientAudio>
export type ClientSubtitle = z.infer<typeof ClientSubtitle>
export type ClientVersion = z.infer<typeof ClientVersion>
export type ClientDetail = z.infer<typeof ClientDetail>
export type ClientItemPage = z.infer<typeof ClientItemPage>
export type ClientCollection = z.infer<typeof ClientCollection>
export type LibraryMatch = z.infer<typeof LibraryMatch>
export type SearchPerson = z.infer<typeof SearchPerson>
export type SearchSection = z.infer<typeof SearchSection>
export type SearchResults = z.infer<typeof SearchResults>
