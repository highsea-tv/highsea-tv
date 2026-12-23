// SPDX-License-Identifier: AGPL-3.0-only
// Wanted's bulk route (library-in-bulk.md › A, HT-172) through the SDK: Stop monitoring on Missing
// and Stop upgrading on Cutoff unmet, for films and episodes, an episode's season and its show, and
// every row that matches; Undo as the same call the other way with the outcome's ids, putting back
// exactly what changed; Search for rows, a read-only folder's film skipped with its reason; and the
// title pages' Stop upgrading switch. TMDB answers from the recordings (Sintel, Big Buck Bunny,
// Chernobyl); files are rows, as the shows' API test makes them, so nothing probes them.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeClock, type Fetch } from '@highsea-tv/core'
import { schema } from '@highsea-tv/db'
import { createFakeIndexer, FAKE_CREDENTIALS, FAKE_ORIGIN } from '@highsea-tv/indexers/fake'
import { createReplayFetch } from '@highsea-tv/metadata/replay'
import type { Runtime } from '@highsea-tv/runtime'
import { createApi } from '../src/api/app.ts'
import { bootRuntime, cleanup, clientFor, failure, SIZE, withOwner } from './helpers.ts'

afterEach(cleanup)

const SINTEL = 45745
const BIG_BUCK_BUNNY = 10378
const CHERNOBYL = '87108'

/** A file for an item's first version, as an import records it, under its profile's cutoff. */
function giveFile(runtime: Runtime, item: { type: 'movie' | 'episode'; tmdbId: number }) {
  const { db } = runtime
  const row = db
    .select()
    .from(schema.mediaItems)
    .all()
    .find((r) => r.type === item.type && r.tmdbId === item.tmdbId)
  if (!row) throw new Error(`no ${item.type} ${item.tmdbId}`)
  const version = db
    .select()
    .from(schema.versions)
    .all()
    .find((v) => v.itemId === row.id)
  if (!version) throw new Error(`no version for ${item.tmdbId}`)
  const id = `fil_${item.tmdbId}`
  db.insert(schema.mediaFiles)
    .values({
      id,
      itemId: row.id,
      versionId: version.id,
      path: join(row.path, `${item.tmdbId}.1080p.WEB-DL-GRP.mkv`),
      size: SIZE,
      // a WEB 1080p file is under HD 1080p's cutoff (Bluray-1080p)
      quality: 'WEBDL-1080p',
      sceneName: `Title.${item.tmdbId}.1080p.WEB-DL-GRP`,
      addedAt: Date.now(),
    })
    .run()
  // the item's own rows, as the import leaves them (an upsert on each row's key)
  db.insert(schema.versions)
    .values({ ...version, fileId: id })
    .onConflictDoUpdate({ target: schema.versions.id, set: { fileId: id } })
    .run()
  db.insert(schema.mediaItems)
    .values({ ...row, status: 'available' })
    .onConflictDoUpdate({ target: schema.mediaItems.id, set: { status: 'available' } })
    .run()
}

async function started() {
  // a week after Chernobyl's third episode aired (2019-05-20): episodes 1 to 4 are out
  const clock = createFakeClock(Date.UTC(2019, 4, 27, 12))
  const indexer = createFakeIndexer()
  const replay = createReplayFetch()
  const fetch: Fetch = (input, init) =>
    String(input instanceof Request ? input.url : input).startsWith(FAKE_ORIGIN)
      ? indexer.fetch(input, init)
      : replay(input, init)
  const runtime = await bootRuntime({ fetch, clock })
  const app = createApi(runtime)
  const { token } = await withOwner(runtime)
  await runtime.metadata.settings.setKey('test-tmdb-key')
  runtime.metadata.settings.update({ region: 'US' })
  const movies = join(runtime.config.dataDir, 'movies')
  const shows = join(runtime.config.dataDir, 'shows')
  mkdirSync(movies, { recursive: true })
  mkdirSync(shows, { recursive: true })
  const api = clientFor(app, { token })
  await api.rootFolders.add({ body: { path: movies } })
  runtime.media.rootFolders.add({ path: shows, kind: 'shows' })
  const addFilm = (tmdbId: number) =>
    api.movies.add({
      body: {
        tmdbId,
        rootFolder: movies,
        monitored: true,
        minimumAvailability: 'released',
        versions: [{ label: '1080p', qualityProfileId: 'qp-hd' }],
      },
    })
  const addShow = () =>
    api.series.add({
      body: {
        tmdbId: Number(CHERNOBYL),
        qualityProfileId: 'qp-hd',
        rootFolder: shows,
        monitor: 'all',
        seasonFolders: true,
        search: false,
      },
    })
  /** Chernobyl's episodes' ids by their number. */
  const episodes = async () => {
    const show = await api.series.get({ params: { id: CHERNOBYL } })
    return new Map(show.seasonList.flatMap((s) => s.episodes).map((e) => [e.number, e.id]))
  }
  const indexers = () =>
    api.indexers.add({
      body: {
        definitionId: 'generic-torznab',
        settings: { baseUrl: `${FAKE_ORIGIN}/torznab`, apiKey: FAKE_CREDENTIALS.torznabKey },
      },
    })
  return { runtime, api, addFilm, addShow, episodes, indexers }
}

const missingFilms = async (api: Awaited<ReturnType<typeof started>>['api']) =>
  (await api.wanted.missing()).items.map((m) => m.id)
const cutoffFilms = async (api: Awaited<ReturnType<typeof started>>['api']) =>
  (await api.wanted.cutoff()).items.map((m) => m.id)
const missingEpisodes = async (api: Awaited<ReturnType<typeof started>>['api']) =>
  (await api.wanted.missingEpisodes({ query: {} })).items.map((i) => i.episode.number)
const cutoffEpisodes = async (api: Awaited<ReturnType<typeof started>>['api']) =>
  (await api.wanted.cutoffEpisodes({ query: {} })).items.map((i) => i.episode.number)

describe('films', () => {
  test('Stop monitoring takes a film off Missing, and Undo puts it back', async () => {
    const { api, addFilm } = await started()
    await addFilm(SINTEL)
    expect(await missingFilms(api)).toEqual([SINTEL])
    const outcome = await api.bulk.wanted({
      body: { action: 'stopMonitoring', movies: [SINTEL, 999_999_999] },
    })
    expect(outcome).toEqual({
      ids: [String(SINTEL)],
      episodes: 0,
      skipped: [{ id: '999999999', title: '999999999', reason: 'not-found' }],
      job: null,
    })
    expect(await missingFilms(api)).toEqual([])
    // the library keeps it, unmonitored: the Unmonitored tab finds it
    const film = await api.movies.get({ params: { id: SINTEL } })
    expect(film).toMatchObject({ monitored: false, status: 'unmonitored' })
    const list = await api.movies.list({ query: { monitored: 'false' } })
    expect(list.items.map((m) => m.id)).toEqual([SINTEL])
    expect(list.counts).toMatchObject({ all: 1, notMonitored: 1 })
    // Undo: the same route the other way, with the outcome's ids
    await api.bulk.wanted({ body: { action: 'monitor', ids: outcome.ids } })
    expect(await missingFilms(api)).toEqual([SINTEL])
  })

  test('Stop upgrading takes a film off Cutoff unmet and keeps it monitored; Undo and the switch', async () => {
    const { api, runtime, addFilm } = await started()
    await addFilm(BIG_BUCK_BUNNY)
    await addFilm(SINTEL)
    giveFile(runtime, { type: 'movie', tmdbId: BIG_BUCK_BUNNY })
    runtime.movies.wanted.backfill()
    expect(await cutoffFilms(api)).toEqual([BIG_BUCK_BUNNY])

    // every row of the list that matches: Cutoff unmet holds one film
    const outcome = await api.bulk.wanted({
      body: { action: 'stopUpgrading', all: 'cutoff', kind: 'movies' },
    })
    expect(outcome.ids).toEqual([String(BIG_BUCK_BUNNY)])
    expect(await cutoffFilms(api)).toEqual([])
    // Missing is untouched: a film without a file is still looked for
    expect(await missingFilms(api)).toEqual([SINTEL])
    const film = await api.movies.get({ params: { id: BIG_BUCK_BUNNY } })
    expect(film).toMatchObject({ monitored: true, stopUpgrading: true, status: 'available' })
    // the Not upgrading chip and its count
    const chip = await api.movies.list({ query: { stopUpgrading: 'true' } })
    expect(chip.items.map((m) => m.id)).toEqual([BIG_BUCK_BUNNY])
    expect(chip).toMatchObject({ total: 1, counts: { all: 2, notUpgrading: 1 } })

    await api.bulk.wanted({ body: { action: 'resumeUpgrading', ids: outcome.ids } })
    expect(await cutoffFilms(api)).toEqual([BIG_BUCK_BUNNY])

    // the film's page switch, and the library's bulk Edit
    await api.movies.update({ params: { id: BIG_BUCK_BUNNY }, body: { stopUpgrading: true } })
    expect(await cutoffFilms(api)).toEqual([])
    await api.movies.bulk({ body: { action: 'resumeUpgrading', ids: [BIG_BUCK_BUNNY] } })
    expect(await cutoffFilms(api)).toEqual([BIG_BUCK_BUNNY])
    expect(
      await api.movies.bulk({ body: { action: 'stopUpgrading', ids: [BIG_BUCK_BUNNY, 1] } }),
    ).toEqual({ ids: [BIG_BUCK_BUNNY], missing: [1] })
    expect(await cutoffFilms(api)).toEqual([])
  })

  test('all that match, less those unticked', async () => {
    const { api, addFilm } = await started()
    await addFilm(SINTEL)
    await addFilm(BIG_BUCK_BUNNY)
    expect((await missingFilms(api)).sort()).toEqual([SINTEL, BIG_BUCK_BUNNY].sort())
    const outcome = await api.bulk.wanted({
      body: { action: 'stopMonitoring', all: 'missing', except: [`movie:${SINTEL}`] },
    })
    expect(outcome.ids).toEqual([String(BIG_BUCK_BUNNY)])
    expect(await missingFilms(api)).toEqual([SINTEL])
  })

  test('Search: needs an indexer, then queues; a film in a read-only folder is skipped with why', async () => {
    const { api, runtime, addFilm, indexers } = await started()
    await addFilm(SINTEL)
    expect(
      await failure(api.bulk.wanted({ body: { action: 'search', movies: [SINTEL] } })),
    ).toMatchObject({ code: 'conflict', reason: 'no-indexers' })
    await indexers()
    expect(await api.bulk.wanted({ body: { action: 'search', movies: [SINTEL] } })).toMatchObject({
      ids: [String(SINTEL)],
      skipped: [],
    })
    expect(runtime.jobs.list({ type: 'movies.search' })).toHaveLength(1)
    const [folder] = await api.rootFolders.list({ query: { kind: 'movies' } })
    if (!folder) throw new Error('no root folder')
    await api.rootFolders.update({ params: { id: folder.id }, body: { readOnly: true } })
    expect(await api.bulk.wanted({ body: { action: 'search', movies: [SINTEL] } })).toEqual({
      ids: [],
      episodes: 0,
      skipped: [{ id: String(SINTEL), title: 'Sintel', reason: 'read-only' }],
      job: null,
    })
  })

  test('refuses an empty pick, and a member', async () => {
    const { api } = await started()
    expect(
      await failure(api.bulk.wanted({ body: { action: 'stopMonitoring', movies: [] } })),
    ).toMatchObject({ code: 'invalid' })
  })
})

describe('episodes', () => {
  test('an episode, its season and its show, each with Undo putting back exactly what changed', async () => {
    const { api, addShow, episodes } = await started()
    await addShow()
    const ids = await episodes()
    const ep = (n: number) => ({ show: CHERNOBYL, season: 1, episode: n })
    expect(await missingEpisodes(api)).toEqual([4, 3, 2, 1])
    // each row says how far its season and show forms reach
    const page = await api.wanted.missingEpisodes({ query: {} })
    expect(page.items[0]?.reach).toEqual({ season: 5, show: 5 })

    // the episode
    const one = await api.bulk.wanted({
      body: { action: 'stopMonitoring', episodes: [ep(3)], scope: 'item' },
    })
    expect(one).toMatchObject({ ids: [`episode:${ids.get(3)}`], episodes: 1, skipped: [] })
    expect(await missingEpisodes(api)).toEqual([4, 2, 1])

    // its season: every episode in it, the ids only those that were monitored
    const season = await api.bulk.wanted({
      body: { action: 'stopMonitoring', episodes: [ep(4)], scope: 'season' },
    })
    expect(season.episodes).toBe(5)
    expect([...season.ids].sort()).toEqual([1, 2, 4, 5].map((n) => `episode:${ids.get(n)}`).sort())
    expect(await missingEpisodes(api)).toEqual([])
    // Undo puts back those four, not episode 3 stopped before
    await api.bulk.wanted({ body: { action: 'monitor', ids: season.ids, scope: 'season' } })
    expect(await missingEpisodes(api)).toEqual([4, 2, 1])
    const show = await api.series.get({ params: { id: CHERNOBYL } })
    expect(show.seasonList.find((s) => s.number === 1)?.monitored).toBe(true)

    // its show: off as a whole, the episodes keep their own
    const whole = await api.bulk.wanted({
      body: { action: 'stopMonitoring', episodes: [ep(1)], scope: 'show' },
    })
    expect(whole).toMatchObject({ ids: [`show:${CHERNOBYL}`], episodes: 5 })
    expect(await missingEpisodes(api)).toEqual([])
    expect((await api.series.get({ params: { id: CHERNOBYL } })).monitored).toBe(false)
    await api.bulk.wanted({ body: { action: 'monitor', ids: whole.ids } })
    expect(await missingEpisodes(api)).toEqual([4, 2, 1])
  })

  test('Stop upgrading: an episode’s own, its season’s, and the show’s as the default, an episode’s own winning', async () => {
    const { api, runtime, addShow, episodes } = await started()
    await addShow()
    const ids = await episodes()
    for (const n of [1, 2, 3]) giveFile(runtime, { type: 'episode', tmdbId: Number(ids.get(n)) })
    await runtime.shows.wanted.backfill()
    expect(await cutoffEpisodes(api)).toEqual([3, 2, 1])
    const ep = (n: number) => ({ show: CHERNOBYL, season: 1, episode: n })

    const one = await api.bulk.wanted({
      body: { action: 'stopUpgrading', episodes: [ep(2)], scope: 'item' },
    })
    expect(await cutoffEpisodes(api)).toEqual([3, 1])
    // stopped, not unmonitored: it isn't on Missing either, and keeps its file
    expect(await missingEpisodes(api)).toEqual([4])
    await api.bulk.wanted({ body: { action: 'resumeUpgrading', ids: one.ids } })
    expect(await cutoffEpisodes(api)).toEqual([3, 2, 1])

    const season = await api.bulk.wanted({
      body: { action: 'stopUpgrading', episodes: [ep(1)], scope: 'season' },
    })
    expect(season.episodes).toBe(5)
    expect(await cutoffEpisodes(api)).toEqual([])
    await api.bulk.wanted({ body: { action: 'resumeUpgrading', ids: season.ids } })
    expect(await cutoffEpisodes(api)).toEqual([3, 2, 1])

    // the show's switch is its episodes' default
    const detail = await api.series.update({
      params: { id: CHERNOBYL },
      body: { stopUpgrading: true },
    })
    expect(detail.stopUpgrading).toBe(true)
    expect(detail.seasonList[0]?.episodes.filter((e) => e.status === 'cutoff-unmet')).toEqual([])
    expect(await cutoffEpisodes(api)).toEqual([])
    // an episode's own Resume wins over the show's default
    const own = await api.bulk.wanted({ body: { action: 'resumeUpgrading', episodes: [ep(3)] } })
    expect(await cutoffEpisodes(api)).toEqual([3])
    await api.series.update({ params: { id: CHERNOBYL }, body: { stopUpgrading: false } })
    expect(await cutoffEpisodes(api)).toEqual([3, 2, 1])
    // and its own Stop, the show's default being to upgrade
    await api.bulk.wanted({ body: { action: 'stopUpgrading', ids: own.ids } })
    expect(await cutoffEpisodes(api)).toEqual([2, 1])
    // a show stopped from an episode's row, and Undo
    const whole = await api.bulk.wanted({
      body: { action: 'stopUpgrading', episodes: [ep(1)], scope: 'show' },
    })
    expect(whole.ids).toEqual([`show:${CHERNOBYL}`])
    expect((await api.series.get({ params: { id: CHERNOBYL } })).stopUpgrading).toBe(true)
    await api.bulk.wanted({ body: { action: 'resumeUpgrading', ids: whole.ids } })
    expect((await api.series.get({ params: { id: CHERNOBYL } })).stopUpgrading).toBe(false)
  })

  test('a show whose upgrading is stopped is judged so by its searches', async () => {
    const { api, runtime, addShow, episodes } = await started()
    await addShow()
    const ids = await episodes()
    giveFile(runtime, { type: 'episode', tmdbId: Number(ids.get(1)) })
    await runtime.shows.wanted.backfill()
    await api.series.update({ params: { id: CHERNOBYL }, body: { stopUpgrading: true } })
    const input = runtime.showSearch.inputFor(Number(CHERNOBYL), { season: 1 })
    const first = input?.search.episodes.find((e) => e.episode === 1)
    expect(first?.existing).toMatchObject({ stopUpgrading: true })
    // nothing to upgrade is wanted; the missing ones still are
    expect(input?.wanted.length).toBe(3)
  })
})
