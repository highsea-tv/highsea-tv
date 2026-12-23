// SPDX-License-Identifier: AGPL-3.0-only
// The server idle at the owner's scale (HT-187): the runtime booted as the image boots it, under
// Node, with 185 torrents seeding (one a season pack of 22 episodes) and a library of the NAS's
// size, then left alone while the event loop's delay is recorded. Nothing reaches the network: the
// torrent engine is offline and every outside request is refused.
//
//   node apps/server/scripts/idle-load.ts --dir <folder> --seed          # once: the data, in <folder>
//   node --cpu-prof --cpu-prof-dir=<out> apps/server/scripts/idle-load.ts --dir <folder> --minutes 3
//
// `--touch` writes a file in one show's folder each minute, as something on the NAS did (HT-187).
// The torrents' files are sparse: about 1 TB as sizes go, a few MB on disk. Keep <folder> in a
// scratch space and remove it after; copying it may fill the files in.
//
// Each turn of the event loop held for longer than 200 ms is printed with its time, and at the end
// the histogram of `perf_hooks.monitorEventLoopDelay` (https://nodejs.org/api/perf_hooks.html).

import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { parseArgs } from 'node:util'
import { boot, loadConfig } from '@highsea-tv/runtime'

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    seed: { type: 'boolean', default: false },
    minutes: { type: 'string', default: '3' },
    torrents: { type: 'string', default: '185' },
    // a write in one show's folder each minute, as something on the NAS may make
    touch: { type: 'boolean', default: false },
  },
})
if (!values.dir) throw new Error('Give --dir <folder>.')
const dir = values.dir
const TORRENTS = Number(values.torrents)
const GIB = 1024 ** 3

process.env.HIGHSEA_CONFIG_DIR = join(dir, 'config')
process.env.HIGHSEA_DATA_DIR = join(dir, 'data')
process.env.HIGHSEA_CATALOG_URL = 'off'
process.env.HIGHSEA_LOG_LEVEL ??= 'info'
for (const d of ['config', 'data', 'data/movies', 'data/shows', 'data/music', 'data/downloads'])
  mkdirSync(join(dir, d), { recursive: true })

const refused = async () => {
  throw new Error('No network in this run.')
}

const runtime = await boot({
  config: loadConfig(),
  version: '0.0.0-perf',
  fetch: refused as never,
  torrent: { offline: true },
  quiet: process.env.PERF_QUIET === '1',
})

if (values.seed) {
  await seed()
  await runtime.shutdown()
  process.exit(0)
}

await measure(Number(values.minutes))
await runtime.shutdown()
process.exit(0)

/** BEP 3's bencoding, enough for a `.torrent`: keys sorted, strings as bytes. */
function bencode(v: unknown): Buffer {
  if (typeof v === 'number') return Buffer.from(`i${v}e`)
  if (typeof v === 'string' || Buffer.isBuffer(v)) {
    const b = Buffer.isBuffer(v) ? v : Buffer.from(v)
    return Buffer.concat([Buffer.from(`${b.length}:`), b])
  }
  if (Array.isArray(v))
    return Buffer.concat([Buffer.from('l'), ...v.map(bencode), Buffer.from('e')])
  const o = v as Record<string, unknown>
  const keys = Object.keys(o).sort()
  return Buffer.concat([
    Buffer.from('d'),
    ...keys.flatMap((k) => [bencode(k), bencode(o[k])]),
    Buffer.from('e'),
  ])
}

async function seed() {
  const data = join(dir, 'data')
  if (!runtime.setupComplete())
    await runtime.completeSetup(
      {
        serverName: 'perf',
        owner: { username: 'owner', displayName: 'Owner', password: 'a long enough password 1' },
        folders: {
          movies: join(data, 'movies'),
          downloads: join(data, 'downloads'),
          shows: join(data, 'shows'),
          music: join(data, 'music'),
        },
        remoteAccess: { kind: 'local-only' },
        cloudLink: false,
      },
      { address: '127.0.0.1', userAgent: 'perf' },
    )
  // the torrents: one season pack of 22 episodes of 1.4 GiB in 4 MiB pieces, then films of 2 to 9
  // GiB in 2 MiB pieces; each file a sparse one of its full size, so the engine finds them whole
  const downloads = join(data, 'downloads', 'perf')
  mkdirSync(downloads, { recursive: true })
  const made: { id: string; pieces: number; files: string[] }[] = []
  for (let i = 0; i < TORRENTS; i++) {
    const pack = i === 0
    const name = pack ? 'Show S06' : `Film ${i}`
    const fileCount = pack ? 22 : 1
    const fileSize = pack ? Math.floor(1.4 * GIB) : (2 + (i % 8)) * GIB
    const pieceLength = (pack ? 4 : 2) * 1024 ** 2
    const pieces = Math.ceil((fileCount * fileSize) / pieceLength)
    const info: Record<string, unknown> = {
      name: pack ? name : `${name}.mkv`,
      'piece length': pieceLength,
      pieces: randomBytes(pieces * 20),
    }
    const paths: string[] = []
    if (pack) {
      info.files = Array.from({ length: fileCount }, (_, e) => ({
        length: fileSize,
        path: [`${name} E${String(e + 1).padStart(2, '0')}.mkv`],
      }))
      mkdirSync(join(downloads, name), { recursive: true })
      for (let e = 0; e < fileCount; e++)
        paths.push(join(downloads, name, `${name} E${String(e + 1).padStart(2, '0')}.mkv`))
    } else {
      info.length = fileSize
      paths.push(join(downloads, `${name}.mkv`))
    }
    for (const p of paths) {
      writeFileSync(p, '')
      truncateSync(p, fileSize)
    }
    const torrent = bencode({ info, announce: 'http://127.0.0.1:9/announce' })
    const added = await runtime.engine.add({
      source: { torrent },
      savePath: downloads,
      category: pack ? 'shows' : 'movies',
      paused: true,
    })
    made.push({ id: added.id, pieces, files: paths })
  }
  // every piece verified, as for a torrent that finished and seeds: the resume data the engine
  // trusts when each file's size and time still match
  const { statSync } = await import('node:fs')
  for (const t of made) {
    const bitfield = Buffer.alloc(Math.ceil(t.pieces / 8), 0xff)
    const files = t.files.map((p) => {
      const s = statSync(p)
      return { size: s.size, mtimeMs: s.mtimeMs }
    })
    runtime.database.raw.run(
      `INSERT INTO torrent_resume (torrent_id, bitfield, files, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (torrent_id) DO UPDATE SET bitfield = excluded.bitfield, files = excluded.files`,
      t.id,
      bitfield,
      JSON.stringify(files),
      Date.now(),
    )
    runtime.database.raw.run(`UPDATE torrents SET intent = 'active' WHERE id = ?`, t.id)
  }
  console.log(`seeded ${made.length} torrents`)
  seedLibrary()
}

/** The NAS's library (docs/status.md, Phase 5): 1,360 films, 273 shows of 8,163 episodes, 6,400 songs. */
function seedLibrary() {
  const raw = runtime.database.raw
  const now = Date.now()
  const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16)
  raw.exec('BEGIN')
  for (let i = 0; i < 1360; i++) {
    raw.run(
      `INSERT OR IGNORE INTO media_items (id, type, tmdb_id, title, sort_title, year, status, monitored,
          minimum_availability, quality_profile_id, root_folder, path, added_at, updated_at)
         VALUES (?, 'movie', ?, ?, ?, ?, 'available', 1, 'released',
          (SELECT id FROM quality_profiles LIMIT 1), ?, ?, ?, ?)`,
      `itm_${hash(`m${i}`)}`,
      900_000 + i,
      `Film ${i}`,
      `film ${i}`,
      1950 + (i % 75),
      join(dir, 'data', 'movies'),
      join(dir, 'data', 'movies', `Film ${i}`),
      now,
      now,
    )
  }
  raw.exec('COMMIT')
  console.log('seeded the films')
  // 273 shows of 30 episodes, 8,190 episodes each with a file named as a scene release
  const shows = join(dir, 'data', 'shows')
  const names = ['1080p.WEB-DL.DDP5.1.H.264', '2160p.WEB-DL.DV.HDR.H.265', '720p.HDTV.x264']
  raw.exec('BEGIN')
  for (let s = 0; s < 273; s++) {
    const show = `itm_show_${s}`
    const path = join(shows, `Show ${s}`)
    mkdirSync(join(path, 'Season 01'), { recursive: true })
    const item = (id: string, type: string, tmdb: number, title: string, e: number | null) =>
      raw.run(
        `INSERT OR IGNORE INTO media_items (id, type, tmdb_id, title, sort_title, status, monitored,
          minimum_availability, quality_profile_id, root_folder, path, added_at, updated_at,
          show_id, season_number, episode_number, release_date)
         VALUES (?, ?, ?, ?, ?, 'available', 1, 'released', (SELECT id FROM quality_profiles LIMIT 1),
          ?, ?, ?, ?, ?, ?, ?, '2020-01-01')`,
        id,
        type,
        tmdb,
        title,
        title.toLowerCase(),
        shows,
        path,
        now,
        now,
        type === 'episode' ? show : null,
        type === 'episode' ? 1 : null,
        e,
      )
    item(show, 'show', 5_000_000 + s, `Show ${s}`, null)
    for (let e = 1; e <= 30; e++) {
      const id = `itm_ep_${s}_${e}`
      const scene = `Show.${s}.S01E${String(e).padStart(2, '0')}.${names[(s + e) % names.length]}-GRP`
      item(id, 'episode', 6_000_000 + s * 100 + e, `Episode ${e}`, e)
      raw.run(
        `INSERT OR IGNORE INTO versions (id, item_id, label, quality_profile_id, file_id, position, created_at)
         VALUES (?, ?, 'Main', (SELECT id FROM quality_profiles LIMIT 1), ?, 0, ?)`,
        `ver_${s}_${e}`,
        id,
        `fil_${s}_${e}`,
        now,
      )
      raw.run(
        `INSERT OR IGNORE INTO media_files (id, item_id, version_id, path, size, scene_name, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        `fil_${s}_${e}`,
        id,
        `ver_${s}_${e}`,
        join(path, 'Season 01', `${scene}.mkv`),
        2 * GIB,
        scene,
        now,
      )
    }
  }
  raw.exec('COMMIT')
  console.log('seeded the shows')
}

async function measure(minutes: number) {
  const histogram = monitorEventLoopDelay({ resolution: 20 })
  histogram.enable()
  const STEP = 100
  const started = Date.now()
  let last = performance.now()
  const long: { at: string; ms: number }[] = []
  const probe = setInterval(() => {
    const now = performance.now()
    const held = now - last - STEP
    if (held > 200) {
      const at = new Date().toISOString().slice(11, 19)
      long.push({ at, ms: Math.round(held) })
      console.log(`[perf] ${at} the event loop was held ${Math.round(held)} ms`)
    }
    last = now
  }, STEP)
  let touches = 0
  const toucher = values.touch
    ? setInterval(() => {
        writeFileSync(
          join(dir, 'data', 'shows', 'Show 7', 'Season 01', 'notes.txt'),
          String(++touches),
        )
        console.log(`[perf] ${new Date().toISOString().slice(11, 19)} wrote in Show 7's folder`)
      }, 60_000)
    : null
  await new Promise((r) => setTimeout(r, minutes * 60_000))
  clearInterval(probe)
  if (toucher) clearInterval(toucher)
  histogram.disable()
  const ms = (n: number) => (n / 1e6).toFixed(1)
  console.log(
    `[perf] ${minutes} min from ${new Date(started).toISOString().slice(11, 19)}: delay mean ${ms(histogram.mean)} ms, p50 ${ms(histogram.percentile(50))}, p99 ${ms(histogram.percentile(99))}, max ${ms(histogram.max)} ms; turns held over 200 ms: ${long.length}`,
  )
  const cpu = process.cpuUsage()
  console.log(
    `[perf] CPU ${((cpu.user + cpu.system) / 1e6).toFixed(1)} s over ${((Date.now() - started) / 1000).toFixed(0)} s`,
  )
}
