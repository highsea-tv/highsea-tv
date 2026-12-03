// SPDX-License-Identifier: AGPL-3.0-only
// The admin's shows routes through the mock transport (one-client-platform-d.md › D3, answer 5):
// drafted in the contract (`series`) and served since Phase 5 B, answered from the mock's shows in the contract's shapes, and
// refused as the server would refuse them.
import { describe, expect, test } from 'bun:test'
import { isDraft, routes } from '@highsea-tv/api-contract'
import { createMockFetch, memoryStorage } from '@highsea-tv/mock/transport'
import { type ApiError, createClient } from '@highsea-tv/sdk'

const LAN = 'http://192.168.1.20:3000'
const device = { name: 'Theo’s Mac', client: 'web' as const, appVersion: '0.4.0' }

const setup = async (as = 'theo') => {
  const role = as === 'theo' ? 'admin' : 'user'
  const fetch = createMockFetch({ latency: 0, storage: memoryStorage(), state: { role } })
  const anon = createClient({ baseUrl: LAN, fetch })
  const r = await anon.auth.signIn({ body: { username: as, password: 'x', device } })
  if (r.status !== 'signed-in' || !r.token) throw new Error('not signed in')
  return createClient({ baseUrl: LAN, fetch, token: r.token })
}

const caught = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return e as ApiError
  }
  throw new Error('it answered')
}

type Schema = { parse(value: unknown): unknown }
const shaped = (route: { responses: Record<number, unknown> }, value: unknown) => {
  const ok = route.responses[200] as { content: { 'application/json': { schema: Schema } } }
  return ok.content['application/json'].schema.parse(value)
}

describe('the admin’s shows', () => {
  // HT-176: the page shows Search off for it; the server's refusal is unchanged (HT-109)
  test('a show in a folder highsea only reads is refused a search, and isn’t wanted', async () => {
    const c = await setup()
    const id = 'a-season-of-bees'
    const show = await c.series.get({ params: { id } })
    expect(show.readOnly).toBe(true)
    expect(show.rootFolder).toBe('/data/media/tv-archive')
    for (const p of [
      c.series.search({ params: { id }, body: {} }),
      c.series.interactiveSearch({ params: { id }, body: { season: 1 } }),
    ]) {
      const e = await caught(p)
      expect(e.status).toBe(409)
      expect(e.message).toBe(
        'highsea only reads this show’s root folder, so it doesn’t search for it.',
      )
    }
    expect((await c.series.get({ params: { id: 'the-lantern-keepers' } })).readOnly).toBe(false)
  })

  // served since Phase 5 B (HT-83), but the episode search, part C1's
  test('every route is served, the episode search since Phase 5 C1', () => {
    const drafts = Object.entries(routes.series).filter(([, r]) => isDraft(r))
    expect(drafts.map(([k]) => k)).toEqual([])
  })

  test('lists a season’s releases and an episode’s, and grabs one', async () => {
    const c = await setup()
    const id = 'the-lantern-keepers'
    const show = await c.series.get({ params: { id } })
    const season = show.seasonList.find((s) => s.number > 0 && s.episodes.length > 0)
    if (!season) throw new Error('no season')
    const found = await c.series.interactiveSearch({
      params: { id },
      body: { season: season.number },
    })
    shaped(routes.series.interactiveSearch, found)
    // the pack first among its kind, then each episode's
    expect(found.releases.some((r) => r.pack)).toBe(true)
    expect(found.releases.filter((r) => !r.pack).length).toBe(season.episodes.length * 2)
    const kept = await c.series.releases({ params: { id }, query: { season: season.number } })
    expect(kept.map((r) => r.guid)).toEqual(found.releases.map((r) => r.guid))

    const episode = season.episodes[0]
    if (!episode) throw new Error('no episode')
    const one = await c.series.interactiveSearch({
      params: { id },
      body: { season: season.number, episode: episode.id },
    })
    expect(one.releases.every((r) => !r.pack && r.episodes[0] === episode.number)).toBe(true)
    const r = one.releases[0]
    if (!r) throw new Error('no release')
    const scope = { season: season.number, episode: episode.id }
    const grabbed = await c.series.grabRelease({
      params: { id, guid: r.guid },
      body: { indexerId: r.indexerId, ...scope, ...(r.approved ? {} : { force: true }) },
    })
    shaped(routes.series.grabRelease, grabbed)
    expect(grabbed.show).toEqual({ id, season: season.number, episodes: [episode.number] })
    const gone = await caught(
      c.series.grabRelease({
        params: { id, guid: 'nothing' },
        body: { indexerId: r.indexerId, ...scope },
      }),
    )
    expect(gone.status).toBe(404)
  })

  test('lists the library and opens a show with its seasons', async () => {
    const c = await setup()
    const list = await c.series.list()
    shaped(routes.series.list, list)
    expect(list.length).toBeGreaterThan(0)
    const keepers = list.find((s) => s.id === 'the-lantern-keepers')
    if (!keepers) throw new Error('no Lantern Keepers')
    const show = await c.series.get({ params: { id: keepers.id } })
    shaped(routes.series.get, show)
    expect(show.seasonList.length).toBeGreaterThan(0)
    const missing = await caught(c.series.get({ params: { id: 'nowhere' } }))
    expect(missing.status).toBe(404)
  })

  test('edits a show, monitors a season and an episode, and searches', async () => {
    const c = await setup()
    const id = 'the-lantern-keepers'
    const edited = await c.series.update({ params: { id }, body: { seasonFolders: false } })
    expect(edited.seasonFolders).toBe(false)
    const show = await c.series.get({ params: { id } })
    const season = show.seasonList.find((s) => s.episodes.length > 0)
    if (!season) throw new Error('no season')
    await c.series.monitorSeason({
      params: { id, season: season.number },
      body: { monitored: false },
    })
    const off = (await c.series.get({ params: { id } })).seasonList.find(
      (s) => s.number === season.number,
    )
    expect(off?.monitored).toBe(false)
    expect(off?.episodes.every((e) => !e.monitored)).toBe(true)
    const first = season.episodes[0]
    if (!first) throw new Error('no episode')
    await c.series.monitorEpisode({
      params: { id, episodeId: first.id },
      body: { monitored: true },
    })
    const again = (await c.series.get({ params: { id } })).seasonList.find(
      (s) => s.number === season.number,
    )
    expect(again?.episodes.find((e) => e.id === first.id)?.monitored).toBe(true)
    const r = await c.series.search({ params: { id }, body: {} })
    expect(r.found).toBeGreaterThanOrEqual(0)
  })

  test('finds shows to add, adds one and removes it', async () => {
    const c = await setup()
    const found = await c.series.discover({ query: {} })
    shaped(routes.series.discover, found)
    const there = found.items.find((s) => s.libraryState === 'not-added')
    expect(found.items.some((s) => s.libraryState === 'in-library')).toBe(true)
    if (!there) throw new Error('nothing to add')
    const [folder] = await c.series.rootFolders()
    if (!folder) throw new Error('no folder')
    const added = await c.series.add({
      body: {
        tmdbId: there.tmdbId,
        title: there.title,
        year: there.year,
        qualityProfileId: 'qp-hd',
        languageProfileId: 'lp-en',
        rootFolder: folder,
        monitor: 'all',
        seasonFolders: true,
        search: false,
      },
    })
    shaped(routes.series.add, added)
    const now = (await c.series.discover({ query: { query: there.title } })).items[0]
    expect(now?.inLibrary).toBe(true)
    // added with no episode file: Missing (HT-146)
    expect(now?.libraryState).toBe('missing')
    await c.series.remove({ params: { id: added.id }, query: {} })
    expect((await c.series.list()).some((s) => s.id === added.id)).toBe(false)
  })

  test('opens a show by its id before it’s added, with the seasons Add then keeps (HT-147)', async () => {
    const c = await setup()
    const there = (await c.series.discover({ query: {} })).items.find((s) => !s.inLibrary)
    if (!there) throw new Error('nothing to add')
    expect((await caught(c.series.get({ params: { id: there.id } }))).status).toBe(404)
    const before = await c.series.metadata({ params: { id: there.id } })
    shaped(routes.series.metadata, before)
    expect(before).toMatchObject({ id: there.id, title: there.title, inLibrary: false })
    expect(before.seasonList.length).toBe(there.seasons)
    const [folder] = await c.series.rootFolders()
    const added = await c.series.add({
      body: {
        tmdbId: there.tmdbId,
        qualityProfileId: 'qp-hd',
        rootFolder: folder ?? '/data/media/tv',
        monitor: 'none',
        seasonFolders: true,
        search: false,
      },
    })
    expect(added.id).toBe(there.id)
    const after = await c.series.metadata({ params: { id: there.id } })
    expect(after.inLibrary).toBe(true)
    // the page showed what Add then kept: the same episodes by id and air date
    const episodes = (x: typeof before) =>
      x.seasonList.flatMap((s) => s.episodes.map((e) => `${e.id} ${e.aired}`)).sort()
    expect(episodes(after)).toEqual(episodes(before))
    expect((await caught(c.series.metadata({ params: { id: 'no-such-show' } }))).status).toBe(404)
  })

  test('a user is refused', async () => {
    const c = await setup('ruth')
    const e = await caught(c.series.list())
    expect(e.status).toBe(403)
  })
})
