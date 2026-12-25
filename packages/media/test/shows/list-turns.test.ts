// SPDX-License-Identifier: AGPL-3.0-only
// The apps' and the admin's lists of every show give way to other work as they're read. On the
// owner's NAS (252 shows) each held the server for 2 to 4 seconds in one turn (2026-12-23). Turns
// are counted, not timed, so a slow machine can't fail this.
import { afterEach, describe, expect, test } from 'bun:test'
import { schema } from '@highsea-tv/db'
import { eq } from 'drizzle-orm'
import { SHOWS_A_TURN } from '../../src/shared/turns.ts'
import { cleanup, setup } from './fixture.ts'

const SHOWS = SHOWS_A_TURN * 3 + 1
const PROFILE = 'prf_nobody'

afterEach(cleanup)

/** Shows of one episode each, with its file. */
function seed(t: Awaited<ReturnType<typeof setup>>) {
  const now = t.clock.now()
  const profile = t.media.profiles.list()[0]?.id as string
  const { mediaItems, mediaFiles, versions } = schema
  for (let s = 10; s < 10 + SHOWS; s++) {
    const path = `${t.root}/Show ${s}`
    const base = {
      sortTitle: `show ${s}`,
      status: 'available',
      monitored: true,
      minimumAvailability: 'released',
      qualityProfileId: profile,
      rootFolder: t.root,
      path,
      addedAt: now,
      updatedAt: now,
    } as const
    const show = { ...base, id: `show_${s}`, tmdbId: 5_000_000 + s, title: `Show ${s}` }
    t.db
      .insert(mediaItems)
      .values({ ...show, type: 'show' })
      .run()
    const season = {
      ...base,
      id: `season_${s}`,
      tmdbId: 6_000_000 + s,
      title: 'Season 1',
      showId: show.id,
      parentId: show.id,
      seasonNumber: 1,
    }
    t.db
      .insert(mediaItems)
      .values({ ...season, type: 'season' })
      .run()
    const episode = {
      ...season,
      id: `episode_${s}`,
      tmdbId: 7_000_000 + s,
      title: 'Episode 1',
      parentId: season.id,
      episodeNumber: 1,
      releaseDate: '2020-01-01',
    }
    t.db
      .insert(mediaItems)
      .values({ ...episode, type: 'episode' })
      .run()
    t.db
      .insert(versions)
      .values({
        id: `version_${s}`,
        itemId: episode.id,
        label: 'Default',
        qualityProfileId: profile,
        fileId: `file_${s}`,
        position: 0,
        createdAt: now,
      })
      .run()
    t.db
      .insert(mediaFiles)
      .values({
        id: `file_${s}`,
        itemId: episode.id,
        versionId: `version_${s}`,
        path: `${path}/Show ${s} - S01E01.mkv`,
        size: 1024,
        addedAt: now,
      })
      .run()
  }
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

const LISTS: Record<
  string,
  (t: Awaited<ReturnType<typeof setup>>) => () => Promise<{ title: string }[]>
> = {
  'the apps’ list': (t) => () => t.shows.client.list(PROFILE),
  'the admin’s list': (t) => () => t.shows.admin.list(),
}

describe('listing every show', () => {
  for (const [name, reader] of Object.entries(LISTS)) {
    test(`${name} gives way between a few shows, and keeps them all in order`, async () => {
      const t = await setup()
      seed(t)
      const { value, turns } = await turnsDuring(reader(t))
      expect(turns).toBeGreaterThanOrEqual(3)
      expect(value.map((s) => s.title)).toEqual(
        Array.from({ length: SHOWS }, (_, i) => `Show ${10 + i}`),
      )
    })

    test(`${name} leaves out a show removed while it was being read`, async () => {
      const t = await setup()
      seed(t)
      const last = `show_${10 + SHOWS - 1}`
      const { value } = await turnsDuring(reader(t), (turn) => {
        if (turn !== 1) return
        // its episodes and then the show, as Remove does
        t.db.delete(schema.mediaItems).where(eq(schema.mediaItems.showId, last)).run()
        t.db.delete(schema.mediaItems).where(eq(schema.mediaItems.id, last)).run()
      })
      expect(value).toHaveLength(SHOWS - 1)
    })
  }
})

test('the admin’s search finds shows by name: accents and case aside, best first, at most eight', async () => {
  const t = await setup()
  seed(t)
  const name = (id: number, title: string, sortTitle: string) =>
    t.db
      .update(schema.mediaItems)
      .set({ title, sortTitle })
      .where(eq(schema.mediaItems.id, `show_${id}`))
      .run()
  name(10, 'Les Misérables', 'les miserables')
  name(11, 'The Misfits', 'misfits')
  name(12, 'Chemistry', 'chemistry')
  const { find } = t.shows.admin
  expect(find('miserables')).toEqual([
    { kind: 'show', id: '5000010', title: 'Les Misérables', year: null, artist: null, art: null },
  ])
  // a word's start before the middle of one
  expect(find('mis').map((m) => m.title)).toEqual(['The Misfits', 'Les Misérables', 'Chemistry'])
  expect(find('show')).toHaveLength(8)
  // an episode or a season is never a match, and % is a character like any other
  expect(find('episode')).toEqual([])
  expect(find('%')).toEqual([])
  expect(find('  ')).toEqual([])
})
