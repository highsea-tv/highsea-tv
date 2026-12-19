// SPDX-License-Identifier: AGPL-3.0-only
// Weighing every episode's file against its cutoff at the owner's scale (HT-187): 273 shows of 30
// episodes each, about the NAS's 8,163, every one with a file. On the NAS this ran as one turn of
// the event loop after each scan of a show's folder, and held the server for 10 to 16 seconds.
import { afterEach, describe, expect, test } from 'bun:test'
import { schema } from '@highsea-tv/db'
import { cleanup, setup } from './fixture.ts'

const SHOWS = 273
const EPISODES = 30

afterEach(cleanup)

const GROUPS = ['NTb', 'FLUX', 'CMRG', 'KiNGS', 'SiGMA', 'TEPES', 'GRP']
const NAMES = [
  '1080p.WEB-DL.DDP5.1.H.264',
  '2160p.WEB-DL.DDP5.1.DV.HDR.H.265',
  '720p.HDTV.x264',
  '1080p.BluRay.x264',
  '1080p.AMZN.WEB-DL.DDP5.1.H.264',
]

/** The library: shows of season folders, each episode filed with a scene-named file. */
function seed(t: Awaited<ReturnType<typeof setup>>) {
  const now = t.clock.now()
  const profile = t.media.profiles.list()[0]?.id as string
  const { mediaItems, mediaFiles, versions } = schema
  t.db.transaction((tx) => {
    for (let s = 0; s < SHOWS; s++) {
      const showId = `itm_show_${s}`
      const path = `${t.root}/Show ${s}`
      const base = {
        tmdbId: 5_000_000 + s,
        sortTitle: `show ${s}`,
        status: 'available',
        monitored: true,
        minimumAvailability: 'released',
        qualityProfileId: profile,
        rootFolder: t.root,
        addedAt: now,
        updatedAt: now,
      } as const
      tx.insert(mediaItems)
        .values({ ...base, id: showId, type: 'show', title: `Show ${s}`, path })
        .run()
      for (let e = 1; e <= EPISODES; e++) {
        const id = `itm_ep_${s}_${e}`
        const name = `Show.${s}.S01E${String(e).padStart(2, '0')}.${NAMES[(s + e) % NAMES.length]}-${GROUPS[e % GROUPS.length]}`
        tx.insert(mediaItems)
          .values({
            ...base,
            tmdbId: 6_000_000 + s * 100 + e,
            id,
            type: 'episode',
            title: `Episode ${e}`,
            path,
            showId,
            seasonNumber: 1,
            episodeNumber: e,
            releaseDate: '2020-01-01',
          })
          .run()
        tx.insert(versions)
          .values({
            id: `ver_${s}_${e}`,
            itemId: id,
            label: 'Main',
            qualityProfileId: profile,
            fileId: `fil_${s}_${e}`,
            position: 0,
            createdAt: now,
          })
          .run()
        tx.insert(mediaFiles)
          .values({
            id: `fil_${s}_${e}`,
            itemId: id,
            versionId: `ver_${s}_${e}`,
            path: `${path}/Season 01/${name}.mkv`,
            size: 2 * 1024 ** 3,
            quality: null,
            sceneName: name,
            addedAt: now,
          })
          .run()
      }
    }
  })
}

/**
 * The longest turn of the event loop while `work` runs: a timer every millisecond, and the widest
 * gap between two of its calls. Bun's and Node's timers both run between macrotasks, so a gap is a
 * turn the work held.
 */
async function longestTurn<T>(work: () => Promise<T>): Promise<{ result: T; worst: number }> {
  let last = performance.now()
  let worst = 0
  const timer = setInterval(() => {
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
  }, 1)
  last = performance.now()
  const result = await work()
  worst = Math.max(worst, performance.now() - last)
  clearInterval(timer)
  return { result, worst }
}

/**
 * One show of 30 episodes takes about a millisecond here; generous for slow CI machines. Before
 * HT-187 the whole library was one turn: about 1.1 s here with nothing to change, 10 s and more on
 * the owner's Celeron.
 */
const TURN_BUDGET_MS = 100

describe(`the shows’ cutoff at ${SHOWS * EPISODES} episodes`, () => {
  test('the backfill weighs one show a turn, and the custom formats once', async () => {
    const t = await setup()
    seed(t)
    const reads = { formats: 0 }
    const read = t.media.customFormats
    t.media.customFormats = Object.assign(() => {
      reads.formats++
      return read()
    }, read)
    const first = await longestTurn(() => t.shows.wanted.backfill())
    const again = await longestTurn(() => t.shows.wanted.backfill())
    console.log(
      `backfill of ${SHOWS * EPISODES} episodes: longest turn ${first.worst.toFixed(1)} ms (${first.result} changed); again, ${again.worst.toFixed(1)} ms`,
    )
    expect(first.result).toBeGreaterThan(0)
    expect(again.result).toBe(0)
    expect(reads.formats).toBe(2)
    expect({ worst: first.worst < TURN_BUDGET_MS }).toEqual({ worst: true })
    expect({ worst: again.worst < TURN_BUDGET_MS }).toEqual({ worst: true })
  }, 120_000)

  test('a folder’s scan weighs the shows in it, not the library', async () => {
    const t = await setup()
    seed(t)
    await t.shows.wanted.backfill()
    // every file now one a profile would upgrade: a scan of one show's folder weighs that show
    // alone, so the rest keep what they had until their own scan or the backfill
    t.db.update(schema.mediaFiles).set({ sceneName: 'Show.S01E01.480p.HDTV.x264-GRP' }).run()
    const unmet = () =>
      t.db
        .select()
        .from(schema.mediaItems)
        .all()
        .filter((r) => r.cutoffUnmet)
        .map((r) => r.id)
    const before = new Set(unmet())
    t.shows.libraryScan.queue(`${t.root}/Show 7`)
    await t.runJobs()
    const after = new Set(unmet())
    const moved = [...new Set([...before, ...after])].filter(
      (id) => before.has(id) !== after.has(id),
    )
    expect(moved.length).toBeGreaterThan(0)
    expect(moved.every((id) => id.startsWith('itm_ep_7_'))).toBe(true)
    // the whole backfill still finds the others
    expect(await t.shows.wanted.backfill()).toBeGreaterThan(EPISODES)
  }, 120_000)
})
