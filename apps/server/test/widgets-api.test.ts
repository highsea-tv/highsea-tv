// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard widgets' routes (HT-60) through the SDK: the network's activity, the weather and
// the place search. Open-Meteo is the fake; staff only.
import { afterEach, describe, expect, test } from 'bun:test'
import { type Clock, createFakeClock } from '@highsea-tv/core'
import { createFakeWeather } from '@highsea-tv/runtime/weather-fake'
import { createApi } from '../src/api/app.ts'
import { addMember, bootRuntime, cleanup, clientFor, failure, withOwner } from './helpers.ts'

afterEach(cleanup)

async function started(clock?: Clock) {
  const fake = createFakeWeather()
  const runtime = await bootRuntime({ weather: { fetch: fake.fetch }, clock })
  const app = createApi(runtime)
  const { owner, token } = await withOwner(runtime)
  const member = await addMember(runtime, owner.id, 'Theo')
  return {
    runtime,
    fake,
    app,
    ownerId: owner.id,
    ownerApi: clientFor(app, { token }),
    memberApi: clientFor(app, { token: member.token }),
  }
}

describe('the network’s activity', () => {
  test('is the samples taken, with what’s running now', async () => {
    const clock = createFakeClock()
    const { runtime, ownerApi } = await started(clock)
    runtime.networkActivity.sent(2_048)
    runtime.networkActivity.sample()
    // the step the sample is in is given once it's over
    clock.advance(3_000)
    runtime.networkActivity.sample()
    const read = await ownerApi.widgets.network({ query: { minutes: 5 } })
    expect(read).toMatchObject({ minutes: 5, downloads: 0, seeding: 0 })
    expect(read.streams).toEqual({ local: 0, remote: 0 })
    expect(read.samples[0]?.streams).toBeGreaterThan(0)
    expect(read.now.streams).toBeGreaterThan(0)
  })

  test('is for staff', async () => {
    const { memberApi } = await started()
    expect(await failure(memberApi.widgets.network({ query: {} }))).toMatchObject({
      code: 'forbidden',
    })
  })
})

describe('the weather', () => {
  test('asks Open-Meteo nothing until a widget asks for a place', async () => {
    const { ownerApi, fake } = await started()
    // a dashboard with Weather and no place: the layout reads, nothing leaves the server
    await ownerApi.dashboard.saveLayout({
      body: { widgets: [{ id: 'w', kind: 'weather', span: 1, rows: 3 }] },
    })
    const layout = await ownerApi.dashboard.layout()
    expect(layout.widgets[0]?.settings).toMatchObject({ place: null, temperature: 'celsius' })
    expect(fake.asked).toEqual([])
  })

  test('is the forecast at a place, kept for the next reader', async () => {
    const { ownerApi, fake } = await started()
    const w = await ownerApi.widgets.weather({ query: { latitude: 38.72, longitude: -9.14 } })
    expect(w).toMatchObject({ stale: false, timeZone: 'Europe/Lisbon' })
    expect(w.days).toHaveLength(7)
    await ownerApi.widgets.weather({ query: { latitude: 38.72, longitude: -9.14 } })
    expect(fake.asked).toHaveLength(1)
  })

  test('is the last reading while Open-Meteo is down, and unavailable with none', async () => {
    const { ownerApi, fake } = await started()
    fake.down = true
    expect(
      await failure(ownerApi.widgets.weather({ query: { latitude: 59.91, longitude: 10.75 } })),
    ).toMatchObject({ code: 'unavailable' })
  })

  test('finds places by name', async () => {
    const { ownerApi } = await started()
    const found = await ownerApi.widgets.places({ query: { name: 'Lisb', language: 'en' } })
    expect(found.map((p) => p.name)).toEqual(['Lisbon', 'Lisburn'])
  })

  test('rejects a place off the globe, and is for staff', async () => {
    const { ownerApi, memberApi } = await started()
    expect(
      await failure(ownerApi.widgets.weather({ query: { latitude: 91, longitude: 0 } })),
    ).toMatchObject({ code: 'invalid' })
    expect(
      await failure(memberApi.widgets.weather({ query: { latitude: 1, longitude: 1 } })),
    ).toMatchObject({ code: 'forbidden' })
  })

  test('keeps a Recently added saved before its look was a setting, as Featured', async () => {
    const { ownerApi } = await started()
    await ownerApi.dashboard.saveLayout({
      body: { widgets: [{ id: 'r', kind: 'recently-added', span: 3, rows: 3 }] },
    })
    const layout = await ownerApi.dashboard.layout()
    expect(layout.widgets[0]).toMatchObject({
      kind: 'recently-added',
      span: 3,
      settings: { variant: 'featured' },
    })
  })
})

// HT-173: the widgets HT-165 drew, from what the server keeps. The figures themselves are
// packages/runtime's dashboard-figures.test.ts; here, the routes, who may ask, and what each is told.
describe('the HT-173 widgets', () => {
  test('answer from a new server, empty but whole', async () => {
    const { ownerApi } = await started()
    // a new server's one look: its TMDB key, a health warning
    expect((await ownerApi.widgets.attention()).items.map((i) => i.kind)).toEqual(['health'])
    const week = await ownerApi.widgets.downloads({ query: {} })
    expect(week.days).toHaveLength(7)
    expect(week).toMatchObject({ largest: null, queued: 0 })
    expect((await ownerApi.widgets.downloads({ query: { days: 14 } })).days).toHaveLength(14)
    expect(await ownerApi.widgets.pick({ query: { day: 20_811 } })).toEqual({ film: null })
    const library = await ownerApi.widgets.library()
    expect(library).toMatchObject({ kinds: [], quality: [], decades: [], genres: [] })
    expect(library.months).toHaveLength(12)
    const watching = await ownerApi.widgets.watching()
    expect(watching.days).toHaveLength(28)
    expect(watching).toMatchObject({ viewers: 0, people: [] })
    const storage = await ownerApi.widgets.storage()
    for (const d of storage.disks) expect(d).toMatchObject({ perDay: null, fullIn: null })
    expect((await ownerApi.widgets.health()).checks).toContain('Storage')
    expect(await ownerApi.widgets.indexers()).toEqual({ indexers: [] })
    expect((await ownerApi.widgets.subtitles()).days).toHaveLength(7)
  })

  test('refuse a week longer than 30 days', async () => {
    const { ownerApi } = await started()
    expect(await failure(ownerApi.widgets.downloads({ query: { days: 31 } }))).toMatchObject({
      code: 'invalid',
    })
  })

  test('are for staff', async () => {
    const { memberApi } = await started()
    for (const call of [
      memberApi.widgets.attention(),
      memberApi.widgets.downloads({ query: {} }),
      memberApi.widgets.pick({ query: { day: 20_811 } }),
      memberApi.widgets.library(),
      memberApi.widgets.watching(),
      memberApi.widgets.storage(),
      memberApi.widgets.health(),
      memberApi.widgets.indexers(),
      memberApi.widgets.subtitles(),
    ])
      expect(await failure(call)).toMatchObject({ code: 'forbidden' })
  })

  test('name who watched to the owner only: an admin gets the totals', async () => {
    // a fixed time half an hour past midnight UTC: the play that ended an hour before counts on
    // yesterday (a play counts on the day it ended), whatever the machine's clock or zone says
    const clock = createFakeClock(Date.UTC(2026, 11, 3, 0, 30))
    const { runtime, app, ownerId, ownerApi } = await started(clock)
    // an admin who isn't the owner, signed in as themselves
    const admin = await addMember(runtime, ownerId, 'Ruth', 'admin')
    const adminApi = clientFor(app, { token: admin.token })
    const now = clock.now()
    runtime.database.raw.run(
      `INSERT INTO playback_history (id, user_id, profile_name, device_name, client, item_id,
         tmdb_id, title, year, version, method, away, watched, finished, started_at, ended_at)
       VALUES ('h1', ?, NULL, 'TV', 'tvos', NULL, 329865, 'Arrival', 2016, '1080p', 'transcode',
         0, 3600, 1, ?, ?)`,
      ownerId,
      now - 7_200_000,
      now - 3_600_000,
    )
    const seen = await ownerApi.widgets.watching()
    expect(seen.viewers).toBe(1)
    expect(seen.people?.[0]).toMatchObject({ plays: 1, minutes: 60, last: { title: 'Arrival' } })
    expect(seen.methods.transcode).toBe(1)

    const told = await adminApi.widgets.watching()
    expect(told.people).toBeNull()
    expect(told.viewers).toBe(1)
    expect(told.days.at(-2)).toMatchObject({ day: '2026-12-02', plays: 1 })
    expect(told.days.at(-1)).toMatchObject({ day: '2026-12-03', plays: 0 })
    expect(JSON.stringify(told)).not.toContain('Arrival')
  })

  test('raise Storage’s forecast in System › Health, which a notification reads', async () => {
    // neither the machine's clock nor its disk: a fixed time half an hour before midnight UTC,
    // so a day counted in another zone would show, and a disk whose free space stays put
    const clock = createFakeClock(Date.UTC(2026, 11, 2, 23, 30))
    const disk = { path: '/data', total: 1_000e9, free: 200e9 }
    const runtime = await bootRuntime({ clock, dashboard: { disks: () => [disk] } })
    const { token } = await withOwner(runtime)
    const ownerApi = clientFor(createApi(runtime), { token })
    // 30 days of samples, today's the last, filling 10 GB a day: the free 200 GB lasts 20 days
    for (let i = 29; i >= 0; i--)
      runtime.database.raw.run(
        'INSERT INTO disk_samples (path, day, used, total, at) VALUES (?, ?, ?, ?, ?)',
        disk.path,
        new Date(clock.now() - i * 86_400_000).toISOString().slice(0, 10),
        disk.total - disk.free - i * 10e9,
        disk.total,
        clock.now() - i * 86_400_000,
      )
    const trend = (await ownerApi.widgets.storage()).disks[0]
    expect(trend?.days).toHaveLength(30)
    expect(trend?.perDay).toBeCloseTo(10e9, 0)
    expect(trend?.fullIn).toBeCloseTo(20, 6)
    const checks = await ownerApi.system.healthChecks()
    expect(checks.find((c) => c.id === 'storage-forecast:/data')).toMatchObject({
      source: 'Storage',
      level: 'warning',
    })
    // and Needs you says it, as a health warning
    expect((await ownerApi.widgets.attention()).items.map((i) => i.kind)).toContain('health')
  })
})
