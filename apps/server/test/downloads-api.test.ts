// SPDX-License-Identifier: AGPL-3.0-only
// The checkpoint 6a routes through the SDK: grabbing a release from the fake indexer into the
// queue and Downloads, the blocklist, history, manual import's folder browser, the settings areas
// and the VPN's status; 6b's categories. The engine is offline (helpers.ts), so a grab is added and nothing
// downloads; the downloads package's tests cover the swarm. Who may call what: the guard table.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Fetch } from '@highsea-tv/core'
import { createFakeIndexer, FAKE_CREDENTIALS, FAKE_ORIGIN } from '@highsea-tv/indexers/fake'
import { createReplayFetch } from '@highsea-tv/metadata/replay'
import { createApi } from '../src/api/app.ts'
import { addMember, bootRuntime, cleanup, clientFor, failure, withOwner } from './helpers.ts'

afterEach(cleanup)

const SINTEL = 45745
/** A WireGuard configuration with made-up keys, as a provider's download has it. */
const WG_CONFIG = `[Interface]
PrivateKey = ${Buffer.alloc(32, 1).toString('base64')}
Address = 10.2.0.2/32
DNS = 10.2.0.1

[Peer]
PublicKey = ${Buffer.alloc(32, 2).toString('base64')}
AllowedIPs = 0.0.0.0/0
Endpoint = 185.159.157.4:51820
`
const torznab = { baseUrl: `${FAKE_ORIGIN}/torznab`, apiKey: FAKE_CREDENTIALS.torznabKey }

async function started() {
  const fake = createFakeIndexer()
  const replay = createReplayFetch()
  const fetch: Fetch = (input, init) =>
    String(input instanceof Request ? input.url : input).startsWith(FAKE_ORIGIN)
      ? fake.fetch(input, init)
      : replay(input, init)
  const runtime = await bootRuntime({ fetch })
  const app = createApi(runtime)
  const { owner, token } = await withOwner(runtime)
  const admin = await addMember(runtime, owner.id, 'Ruth', 'admin')
  await runtime.metadata.settings.setKey('test-tmdb-key')
  runtime.metadata.settings.update({ region: 'US' })
  const folder = join(runtime.config.dataDir, 'media', 'movies')
  mkdirSync(folder, { recursive: true })
  const ownerApi = clientFor(app, { token })
  const adminApi = clientFor(app, { token: admin.token })
  await adminApi.rootFolders.add({ body: { path: folder } })
  await adminApi.movies.add({
    body: {
      tmdbId: SINTEL,
      rootFolder: folder,
      monitored: true,
      minimumAvailability: 'released',
      versions: [{ label: '1080p', qualityProfileId: 'qp-hd' }],
    },
  })
  const { indexer } = await adminApi.indexers.add({
    body: { definitionId: 'generic-torznab', settings: torznab },
  })
  return { runtime, app, owner, fake, folder, ownerApi, adminApi, indexer }
}

describe('grabbing', () => {
  test('a grab joins the queue and Downloads, and history says so', async () => {
    const { adminApi, indexer } = await started()
    const found = await adminApi.movies.interactiveSearch({ params: { id: SINTEL } })
    const best = found.releases.find((r) => r.approved)
    if (!best) throw new Error('expected an approved release')

    const item = await adminApi.movies.grabRelease({
      params: { id: SINTEL, guid: best.guid },
      body: { indexerId: indexer.id },
    })
    expect(item).toMatchObject({ movieId: SINTEL, title: 'Sintel', release: best.title })
    // every list that names the film carries its poster
    const poster = (await adminApi.movies.get({ params: { id: SINTEL } })).art.poster
    expect(poster).toStartWith(`/api/v1/images/movie/${SINTEL}/poster/`)
    expect(item.poster).toBe(poster)

    const queue = await adminApi.queue.list()
    expect(queue.map((q) => q.id)).toEqual([item.id])
    const summary = await adminApi.queue.summary()
    expect(summary.counts.all).toBe(1)
    expect(summary.items.map((q) => q.id)).toEqual([item.id])
    expect(summary.items[0]?.poster).toBe(poster)
    expect(await adminApi.movies.queue({ params: { id: SINTEL } })).toMatchObject([{ id: item.id }])
    expect(await failure(adminApi.movies.queue({ params: { id: 603 } }))).toMatchObject({
      code: 'not-found',
    })
    const torrents = await adminApi.downloads.list()
    expect(torrents).toHaveLength(1)
    expect(torrents[0]).toMatchObject({ movieId: SINTEL, category: 'movies' })
    // the Downloads page: the same torrent, without what only its sheet shows
    const lists = adminApi.downloadLists
    const page = await lists.downloads({ query: { q: 'sintel', kind: 'movie' } })
    expect(page).toMatchObject({ total: 1, all: 1, counts: { all: 1 }, kinds: ['movie'] })
    expect(page.items[0]).toMatchObject({
      id: torrents[0]?.id,
      downloadId: item.id,
      title: 'Sintel',
      poster,
    })
    expect(page.items[0]).not.toHaveProperty('files')
    expect(page.from).toBe(0)
    expect(await lists.downloads({ query: { from: 1 } })).toMatchObject({
      items: [],
      from: 1,
      total: 1,
    })
    expect((await lists.downloads({ query: { q: 'something else' } })).total).toBe(0)
    expect((await lists.downloads({ query: { kind: 'show' } })).total).toBe(0)
    const one = await adminApi.downloads.get({ params: { id: torrents[0]?.id ?? '' } })
    expect(one.files.length).toBeGreaterThan(0)

    const history = await adminApi.movies.history({ params: { id: SINTEL }, query: {} })
    expect(history.items[0]).toMatchObject({ type: 'grabbed', movieId: SINTEL, poster })
    expect((await adminApi.history.list()).items).toMatchObject([{ poster }])
    const said = await lists.history({ query: { q: 'SINTEL', filter: 'grabbed', since: 'day' } })
    expect(said).toMatchObject({ total: 1, all: 1, counts: { all: 1, grabbed: 1, failed: 0 } })
    expect(said.items).toMatchObject([{ downloadId: item.id, poster }])
    expect((await lists.history({ query: { q: '100%' } })).total).toBe(0)
    expect((await lists.history({ query: { kind: 'show' } })).counts.all).toBe(0)

    // the same release again is refused
    expect(
      await failure(
        adminApi.movies.grabRelease({
          params: { id: SINTEL, guid: best.guid },
          body: { indexerId: indexer.id },
        }),
      ),
    ).toMatchObject({ code: 'conflict' })
  })

  test('the picked rows are acted on together, and each skip says why', async () => {
    const { adminApi, indexer } = await started()
    const found = await adminApi.movies.interactiveSearch({ params: { id: SINTEL } })
    const best = found.releases.find((r) => r.approved)
    if (!best) throw new Error('expected an approved release')
    const { torrentId } = await adminApi.movies.grabRelease({
      params: { id: SINTEL, guid: best.guid },
      body: { indexerId: indexer.id },
    })
    const id = torrentId ?? ''
    const lists = adminApi.downloadLists
    expect(await lists.act({ body: { action: 'pause', ids: [id, 'gone'] } })).toMatchObject({
      ids: [id],
      skipped: [{ id: 'gone', reason: 'not-found' }],
      job: null,
    })
    expect((await lists.downloads({ query: { filter: 'paused' } })).total).toBe(1)
    // everything that matches, less what was unticked; and one or the other has to be said
    expect(
      (await lists.act({ body: { action: 'resume', matching: { q: 'nothing like it' } } })).ids,
    ).toEqual([])
    expect(
      (await lists.act({ body: { action: 'resume', matching: {}, except: [id] } })).ids,
    ).toEqual([])
    expect(
      (await lists.act({ body: { action: 'resume', matching: { filter: 'paused' } } })).ids,
    ).toEqual([id])
    expect(await failure(lists.act({ body: { action: 'pause' } }))).toMatchObject({
      code: 'invalid',
    })
    expect(await lists.peers({ params: { id } })).toEqual([])
    expect(await failure(lists.peers({ params: { id: 'gone' } }))).toMatchObject({
      code: 'not-found',
    })
    expect(await failure(lists.act({ body: { action: 'setCategory', ids: [id] } }))).toMatchObject({
      code: 'invalid',
    })

    // from its history entry: blocklisted, and gone from the list
    const [entry] = (await lists.history({ query: {} })).items
    await lists.blockEvent({ params: { id: entry?.id ?? '' } })
    expect((await lists.downloads({ query: { q: best.title } })).total).toBe(0)
    const blocked = await lists.blocklist({ query: { cause: 'you', q: 'sintel' } })
    expect(blocked).toMatchObject({ total: 1, all: 1, items: [{ sourceTitle: best.title }] })
    expect((await lists.blocklist({ query: { cause: 'stalled' } })).total).toBe(0)
    const ids = blocked.items.map((b) => b.id)
    expect((await lists.blocklistAct({ body: { action: 'unblock', ids } })).ids).toEqual(ids)
    expect((await lists.blocklist({ query: {} })).all).toBe(0)
  })

  test('a rejected release needs Grab anyway', async () => {
    const { adminApi, indexer } = await started()
    const found = await adminApi.movies.interactiveSearch({ params: { id: SINTEL } })
    const rejected = found.releases.find((r) => !r.approved)
    if (!rejected) throw new Error('expected a rejected release')
    const grab = (force?: boolean) =>
      adminApi.movies.grabRelease({
        params: { id: SINTEL, guid: rejected.guid },
        body: { indexerId: indexer.id, force },
      })
    expect(await failure(grab())).toMatchObject({ code: 'conflict' })
    expect((await grab(true)).release).toBe(rejected.title)
  })

  test('removing with blocklist puts the release on the blocklist, and it comes off', async () => {
    const { adminApi, indexer } = await started()
    const found = await adminApi.movies.interactiveSearch({ params: { id: SINTEL } })
    const best = found.releases.find((r) => r.approved)
    if (!best) throw new Error('expected an approved release')
    const item = await adminApi.movies.grabRelease({
      params: { id: SINTEL, guid: best.guid },
      body: { indexerId: indexer.id },
    })
    await adminApi.queue.remove({
      params: { id: item.id },
      body: { deleteData: true, blocklist: true },
    })
    expect(await adminApi.queue.list()).toEqual([])
    expect(await adminApi.downloads.list()).toEqual([])
    const blocked = await adminApi.blocklist.list()
    expect(blocked).toHaveLength(1)
    expect(blocked[0]).toMatchObject({
      movieId: SINTEL,
      sourceTitle: best.title,
      poster: item.poster,
    })

    await adminApi.blocklist.remove({ params: { id: blocked[0]?.id ?? '' } })
    expect(await adminApi.blocklist.list()).toEqual([])
  })
})

describe('Downloads', () => {
  test('adds a magnet by hand, pauses, resumes and deletes it', async () => {
    const { adminApi } = await started()
    const magnet = `magnet:?xt=urn:btih:${'ab'.repeat(20)}&dn=Something`
    const added = await adminApi.downloads.add({ body: { urlOrMagnet: magnet, paused: true } })
    expect(added).toMatchObject({ category: 'manual', movieId: null, state: 'paused' })
    expect(await failure(adminApi.downloads.add({ body: { urlOrMagnet: magnet } }))).toMatchObject({
      code: 'conflict',
    })
    expect(
      await failure(adminApi.downloads.add({ body: { urlOrMagnet: 'not a link' } })),
    ).toMatchObject({ code: 'invalid' })

    expect((await adminApi.downloads.resume({ params: { id: added.id } })).state).not.toBe('paused')
    expect((await adminApi.downloads.pause({ params: { id: added.id } })).state).toBe('paused')
    await adminApi.downloads.delete({ params: { id: added.id }, body: { deleteData: true } })
    expect(await adminApi.downloads.list()).toEqual([])
  })

  test('sets the speed limits', async () => {
    const { adminApi } = await started()
    expect(await adminApi.downloads.limits()).toEqual({ downloadRate: 0, uploadRate: 0 })
    const saved = await adminApi.downloads.setLimits({ body: { downloadRate: 5_000_000 } })
    expect(saved).toEqual({ downloadRate: 5_000_000, uploadRate: 0 })
    expect(Array.isArray(await adminApi.system.speeds())).toBe(true)
  })
})

describe('categories (6b)', () => {
  test('staff list them; the owner adds and removes; a torrent saves to its folder', async () => {
    const { adminApi, ownerApi, runtime } = await started()
    const downloads = runtime.folders().downloads
    expect((await adminApi.downloads.categories()).map((c) => c.name)).toEqual([
      'movies',
      'shows',
      'manual',
    ])

    expect(
      await failure(adminApi.downloads.saveCategory({ body: { name: 'books' } })),
    ).toMatchObject({ code: 'forbidden' })
    const saved = await ownerApi.downloads.saveCategory({ body: { name: 'books' } })
    expect(saved).toEqual({
      name: 'books',
      folder: join(downloads, 'books'),
      fixed: false,
      torrents: 0,
    })
    expect(
      await failure(ownerApi.downloads.saveCategory({ body: { name: 'movies' } })),
    ).toMatchObject({ code: 'invalid' })
    expect(
      await failure(
        ownerApi.downloads.saveCategory({ body: { name: 'odd', folder: '/etc/highsea' } }),
      ),
    ).toMatchObject({ code: 'invalid' })

    const magnet = `magnet:?xt=urn:btih:${'cd'.repeat(20)}&dn=Notes`
    const added = await adminApi.downloads.add({
      body: { urlOrMagnet: magnet, paused: true, category: 'books' },
    })
    expect(added).toMatchObject({
      category: 'books',
      manual: true,
      savePath: join(downloads, 'books'),
    })
    expect(
      await failure(ownerApi.downloads.removeCategory({ params: { name: 'books' } })),
    ).toMatchObject({ code: 'conflict' })
    expect(
      await failure(adminApi.downloads.removeCategory({ params: { name: 'books' } })),
    ).toMatchObject({ code: 'forbidden' })

    await adminApi.downloads.delete({ params: { id: added.id }, body: { deleteData: false } })
    await ownerApi.downloads.removeCategory({ params: { name: 'books' } })
    expect((await adminApi.downloads.categories()).map((c) => c.name)).toEqual([
      'movies',
      'shows',
      'manual',
    ])
  })
})

describe('manual import', () => {
  test('browses inside the data root only, and scans a folder', async () => {
    const { adminApi, runtime } = await started()
    const downloads = runtime.folders().downloads
    const dir = join(downloads, 'Sintel.2010.1080p.BluRay.x264-GRP')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'notes.txt'), 'not a video')

    const listing = await adminApi.fs.list({ query: { path: downloads } })
    expect(listing.entries.map((e) => e.name)).toContain('Sintel.2010.1080p.BluRay.x264-GRP')
    expect(await failure(adminApi.fs.list({ query: { path: '/etc' } }))).toMatchObject({
      code: 'forbidden',
    })

    const found = await adminApi.manualImport.scan({ body: { path: dir } })
    expect(Array.isArray(found)).toBe(true)
  })
})

describe('the folder picker', () => {
  test('lists folders only, for staff, inside the allowed folders and never the config folder', async () => {
    const { adminApi, ownerApi, runtime, app, owner, folder } = await started()
    const member = await addMember(runtime, owner.id, 'Tomas')
    const memberApi = clientFor(app, { token: member.token })
    const signedOut = clientFor(app)
    mkdirSync(join(folder, 'Sintel (2010)'), { recursive: true })
    writeFileSync(join(folder, 'notes.txt'), 'a file')
    symlinkSync(tmpdir(), join(folder, 'out'))

    const top = await adminApi.fs.folders({ query: {} })
    expect(top.path).toBe(runtime.config.dataDir)
    const movies = await ownerApi.fs.folders({ query: { path: folder } })
    // the link out is listed by name, but files never are
    expect(movies.folders.map((f) => f.name)).toEqual(['out', 'Sintel (2010)'])
    expect(movies).toMatchObject({ root: runtime.config.dataDir, writable: true, more: 0 })

    expect(await failure(adminApi.fs.folders({ query: { path: join(folder, 'out') } }))).toEqual({
      code: 'forbidden',
      reason: 'outside',
    })
    expect(
      await failure(adminApi.fs.folders({ query: { path: `${folder}/../../../../etc` } })),
    ).toMatchObject({ code: 'forbidden', reason: 'outside' })
    expect(
      await failure(adminApi.fs.folders({ query: { path: runtime.config.configDir } })),
    ).toMatchObject({ code: 'forbidden', reason: 'outside' })
    expect(await failure(adminApi.fs.folders({ query: { path: join(folder, 'gone') } }))).toEqual({
      code: 'not-found',
      reason: 'missing',
    })
    expect(await failure(memberApi.fs.folders({ query: {} }))).toMatchObject({ code: 'forbidden' })
    expect(await failure(signedOut.fs.folders({ query: {} }))).toMatchObject({
      code: 'unauthorized',
    })
  })
})

describe('settings', () => {
  test('media management saves, and refuses a bad format', async () => {
    const { adminApi } = await started()
    const current = await adminApi.settings.mediaManagement()
    expect(current.rename).toBe(true)
    const saved = await adminApi.settings.saveMediaManagement({ body: { ...current, nfo: true } })
    expect(saved.nfo).toBe(true)
    expect(
      await failure(
        adminApi.settings.saveMediaManagement({ body: { ...current, fileFormat: '{Nonsense}' } }),
      ),
    ).toMatchObject({ code: 'invalid' })
  })

  test('the download client and the VPN are the owner’s', async () => {
    const { adminApi, ownerApi } = await started()
    expect(await failure(adminApi.settings.downloadClient())).toMatchObject({ code: 'forbidden' })
    expect(await failure(adminApi.vpn.settings())).toMatchObject({ code: 'forbidden' })
    expect(await failure(adminApi.vpn.test({ body: { mode: 'interface' } }))).toMatchObject({
      code: 'forbidden',
    })

    const client = await ownerApi.settings.downloadClient()
    expect(client.port).toBe(6881)
    expect(client.utp).toBe(true)
    const saved = await ownerApi.settings.saveDownloadClient({
      body: { ...client, maxActive: 5, utp: false },
    })
    expect(saved.maxActive).toBe(5)
    expect(saved.utp).toBe(false)

    const status = await adminApi.vpn.status()
    // the built-in VPN is the default, not connected until a provider is saved (ADR 0042, 2026-11-19)
    expect(status).toMatchObject({ mode: 'builtin', state: 'off', provider: null, install: null })
    expect((await ownerApi.vpn.providers()).length).toBeGreaterThan(0)
    const vpn = await ownerApi.vpn.settings()
    expect(vpn.mode).toBe('builtin')
    // Test with nothing to test, and with an interface that isn't there: nothing is saved
    expect(await failure(ownerApi.vpn.test({ body: { mode: 'off' } }))).toMatchObject({
      code: 'invalid',
    })
    const missing = await ownerApi.vpn.test({
      body: { mode: 'interface', interface: 'hswgtest9' },
    })
    expect(missing.ok).toBe(false)
    expect(missing.checks[0]).toMatchObject({ id: 'tunnel', result: 'fail' })
    expect((await ownerApi.vpn.settings()).mode).toBe('builtin')
  })
})

describe('the VPN on host networking', () => {
  test('the status says which network highsea is on, and the built-in VPN won’t start on the host’s', async () => {
    const off = await bootRuntime()
    const { token } = await withOwner(off)
    expect(await clientFor(createApi(off), { token }).vpn.status()).toMatchObject({
      state: 'off',
      hostNetwork: false,
    })
    await cleanup()

    const runtime = await bootRuntime({ containerNetwork: 'host' })
    const owner = await withOwner(runtime)
    const api = clientFor(createApi(runtime), { token: owner.token })
    expect(await api.vpn.status()).toMatchObject({ state: 'off', hostNetwork: true })
    // Test refuses before anything touches the network, and says why in the tunnel line
    const tested = await api.vpn.test({
      body: { mode: 'builtin', provider: 'proton', config: WG_CONFIG },
    })
    expect(tested.ok).toBe(false)
    expect(tested.checks[0]?.title).toMatch(/^On host networking/)
    await api.vpn.save({ body: { mode: 'builtin', provider: 'proton', config: WG_CONFIG } })
    await runtime.vpn.settled()
    expect(await api.vpn.status()).toMatchObject({
      mode: 'builtin',
      state: 'failed',
      hostNetwork: true,
      message: expect.stringMatching(/^On host networking/),
    })
  })
})

describe('indexer seeding rules', () => {
  test('an indexer keeps its own seeding rule', async () => {
    const { adminApi, indexer } = await started()
    expect(indexer.seeding).toEqual({ ratio: null, minutes: null, minMinutes: null })
    const saved = await adminApi.indexers.update({
      params: { id: indexer.id },
      body: { seeding: { ratio: 1.5, minutes: null, minMinutes: 4320 } },
    })
    expect(saved.seeding).toEqual({ ratio: 1.5, minutes: null, minMinutes: 4320 })
  })
})
