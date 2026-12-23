// SPDX-License-Identifier: AGPL-3.0-only
// Home gives way to other requests as it's read, and reads each film once however many rows it's
// in. On the owner's NAS (1,299 films, 252 shows) it held the server for 0.8 s in one turn
// (2026-12-23). Turns and reads are counted, not timed, so a slow machine can't fail this.
import { describe, expect, test } from 'bun:test'
import {
  createEventBus,
  createFakeClock,
  createSealer,
  generateSecretKey,
  silentLogger,
} from '@highsea-tv/core'
import { type Db, migrate, openDatabase, schema } from '@highsea-tv/db'
import { createJobQueue } from '@highsea-tv/jobs'
import { createMovies } from '@highsea-tv/media/movies'
import { createMedia } from '@highsea-tv/media/shared'
import { createShows } from '@highsea-tv/media/shows'
import { createMetadata } from '@highsea-tv/metadata'
import { createReplayFetch } from '@highsea-tv/metadata/replay'
import { createCurationLibrary } from '../src/curation-library.ts'

const PROFILE = 'prf_ines'
const FILMS = 60
const SHOWS = 12
const GENRES = [
  { id: 18, name: 'Drama' },
  { id: 35, name: 'Comedy' },
  { id: 27, name: 'Horror' },
]

const { mediaItems, versions, movieMetadata, movieTerms, showMetadata, watchPositions } = schema

/** Every film in every genre, so the genres' rows and Recently added share their films. */
function seed(db: Db, now: number) {
  const base = {
    status: 'available',
    monitored: true,
    minimumAvailability: 'released',
    qualityProfileId: 'qp-hd',
    rootFolder: '/library',
    updatedAt: now,
  } as const
  const file = (itemId: string) =>
    db
      .insert(versions)
      .values({
        id: `ver_${itemId}`,
        itemId,
        label: '1080p',
        qualityProfileId: 'qp-hd',
        fileId: `file_${itemId}`,
        position: 0,
        createdAt: now,
      })
      .run()
  for (let i = 0; i < FILMS; i++) {
    const tmdbId = 1000 + i
    const title = `Film ${i}`
    db.insert(movieMetadata)
      .values({
        tmdbId,
        title,
        originalTitle: title,
        language: 'en-US',
        data: { id: tmdbId, title, original_title: title, genres: GENRES },
        fetchedAt: now,
      })
      .run()
    for (const g of GENRES)
      db.insert(movieTerms)
        .values({ movieId: tmdbId, kind: 'genre', value: String(g.id), label: g.name })
        .run()
    const id = `film_${i}`
    db.insert(mediaItems)
      .values({
        ...base,
        id,
        type: 'movie',
        tmdbId,
        title,
        sortTitle: title,
        rating: i / 10,
        path: `/library/${title}`,
        addedAt: now + i,
      })
      .run()
    file(id)
  }
  for (let s = 0; s < SHOWS; s++) {
    const tmdbId = 5000 + s
    const title = `Show ${s}`
    db.insert(showMetadata)
      .values({
        tmdbId,
        name: title,
        originalName: title,
        language: 'en-US',
        data: { id: tmdbId, name: title, original_name: title },
        fetchedAt: now,
      })
      .run()
    const show = { ...base, title, sortTitle: title, path: `/library/${title}`, addedAt: now + s }
    db.insert(mediaItems)
      .values({ ...show, id: `show_${s}`, type: 'show', tmdbId })
      .run()
    db.insert(mediaItems)
      .values({
        ...show,
        id: `episode_${s}`,
        type: 'episode',
        tmdbId: 7000 + s,
        title: 'Episode 1',
        showId: `show_${s}`,
        parentId: `show_${s}`,
        seasonNumber: 1,
        episodeNumber: 1,
      })
      .run()
    file(`episode_${s}`)
    // every show part way, so each is on Continue watching
    db.insert(watchPositions)
      .values({
        userId: PROFILE,
        profileId: PROFILE,
        itemId: `episode_${s}`,
        positionSeconds: 600,
        durationSeconds: 3600,
        updatedAt: now + s,
      })
      .run()
  }
}

function setup() {
  const { db, raw } = openDatabase(':memory:')
  migrate(raw)
  // rows straight into SQLite, without the accounts and files they'd point at
  raw.exec('PRAGMA foreign_keys = OFF')
  const clock = createFakeClock()
  const events = createEventBus({ now: clock.now })
  const jobs = createJobQueue({ db, clock, events })
  const real = createMetadata({
    db,
    jobs,
    clock,
    logger: silentLogger,
    events,
    sealer: createSealer(generateSecretKey()),
    fetch: createReplayFetch(),
    imagesDir: '/nowhere',
    sleep: async (ms) => clock.advance(ms),
  })
  const reads: number[] = []
  const metadata: typeof real = {
    ...real,
    cachedMovie: (id) => {
      reads.push(id)
      return real.cachedMovie(id)
    },
  }
  const media = createMedia({ db, clock, logger: silentLogger })
  media.seed()
  seed(db, clock.now())
  const deps = { db, jobs, clock, events, logger: silentLogger, metadata }
  const movies = createMovies(deps, media)
  const shows = createShows(deps, media)
  const library = createCurationLibrary({ db, clock, movies, shows })
  return { raw, library, movies, reads, close: () => shows.close() }
}

/** Runs `read` and says how many turns of the event loop other work got meanwhile. */
async function turnsDuring<T>(read: () => Promise<T>, onTurn?: (turn: number) => void) {
  let turns = 0
  let reading = true
  const tick = () => {
    if (!reading) return
    turns += 1
    onTurn?.(turns)
    setImmediate(tick)
  }
  setImmediate(tick)
  const value = await read()
  reading = false
  return { value, turns }
}

describe('Home', () => {
  test('gives way between a few titles, and reads each film once', async () => {
    const t = setup()
    const { value: rows, turns } = await turnsDuring(() => t.library.home(PROFILE).builtIn())
    const films = Array.from({ length: FILMS }, (_, i) => 1000 + i)
    const best = films.toReversed().slice(0, 20)
    expect(rows.map((r) => [r.id, r.items.length])).toEqual([
      ['continue', SHOWS],
      ['next-up', 0],
      ['new-episodes', 0],
      ['recent-shows', SHOWS],
      ['recent', 20],
      ['genre:35', 20],
      ['genre:18', 20],
      ['genre:27', 20],
    ])
    // the newest are the best rated here, so the four rows hold the same films, in order
    for (const r of rows.slice(4))
      expect(r.items.map((m) => ('id' in m ? m.id : null))).toEqual(best)
    expect(t.reads.toSorted()).toEqual(best.toSorted())
    // 12 shows twice at four a turn, and 20 films at ten
    expect(turns).toBeGreaterThanOrEqual(6)
    t.close()
  })

  test('a section and the rows share what was read, as one by one would answer', async () => {
    const t = setup()
    const reader = t.library.home(PROFILE)
    const section = await reader.items([1059, 1001, 9999, 1059])
    expect(section).toEqual(t.movies.client.byIds([1059, 1001, 9999, 1059], PROFILE))
    t.reads.length = 0
    await reader.builtIn()
    expect(t.reads).not.toContain(1059)
    t.close()
  })

  test('leaves out a show removed while it was being read', async () => {
    const t = setup()
    const { value: rows } = await turnsDuring(
      () => t.library.home(PROFILE).builtIn(),
      (turn) => {
        if (turn !== 1) return
        t.raw.exec("DELETE FROM media_items WHERE id IN ('episode_0', 'show_0')")
      },
    )
    expect(rows.find((r) => r.id === 'continue')?.items).toHaveLength(SHOWS - 1)
    expect(rows.find((r) => r.id === 'recent-shows')?.items).toHaveLength(SHOWS - 1)
    t.close()
  })
})
