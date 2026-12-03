// SPDX-License-Identifier: AGPL-3.0-only
// The engine at the owner's scale (HT-180): 185 torrents, one of them a season pack of 22
// episodes, as on the NAS whose server stopped answering. The lists and the totals must stay cheap
// enough that the server keeps answering, connection attempts keep libtorrent's pace however many
// torrents there are, and an encrypted handshake's key exchange costs a fraction of a millisecond.
// Nothing leaves loopback: the peers are closed ports on 127.0.0.1.
import { afterAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import bencode from 'bencode'
import { CONNECTION_SPEED } from '../src/engine.ts'
import { keyPair } from '../src/mse.ts'
import { LOOPBACK, sha1, startTracker, tempDir, testEngine } from './helpers.ts'

const TORRENTS = 185
const GIB = 1024 ** 3
/** Generous for slow CI machines; locally the whole list takes a few milliseconds. */
const LIST_BUDGET_MS = 250
/** The longest the event loop may wait while the lists are read, as Docker's 5 s health check would see. */
const DELAY_BUDGET_MS = 250

const cleanups: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const c of cleanups.reverse()) await c()
})

/**
 * A `.torrent` of large files without their data: the pieces' hashes are random, since nothing
 * here downloads, and what's measured is the bookkeeping over pieces and files.
 */
function bigTorrent(
  name: string,
  files: number,
  fileSize: number,
  pieceLength: number,
  announce?: string,
) {
  const pieceCount = Math.ceil((files * fileSize) / pieceLength)
  const info: Record<string, unknown> = {
    name,
    'piece length': pieceLength,
    pieces: randomBytes(pieceCount * 20),
  }
  if (files === 1) info.length = fileSize
  else
    info.files = Array.from({ length: files }, (_, i) => ({
      length: fileSize,
      path: [`${name} - E${String(i + 1).padStart(2, '0')}.mkv`],
    }))
  const dict: Record<string, unknown> = { info }
  if (announce) dict.announce = announce
  return { torrent: bencode.encode(dict), infoHash: sha1(bencode.encode(info)), pieceCount }
}

const timed = <T>(fn: () => T) => {
  const started = performance.now()
  const result = fn()
  return { ms: performance.now() - started, result }
}

describe(`the engine at ${TORRENTS} torrents`, () => {
  test('the list, and each torrent’s state as the downloads list asks it, stay cheap', async () => {
    const b = testEngine({ limits: { maxActive: TORRENTS } })
    cleanups.push(() => b.engine.close())
    await b.engine.start()
    const ids: string[] = []
    // the season pack: 22 episodes of 1.4 GiB in 4 MiB pieces, about 7,900 pieces
    const pack = bigTorrent('X-Files S06', 22, Math.floor(1.4 * GIB), 4 * 1024 ** 2)
    expect(pack.pieceCount).toBeGreaterThan(7_500)
    ids.push(
      (
        await b.engine.add({
          source: { torrent: pack.torrent },
          savePath: tempDir(),
          category: 'shows',
        })
      ).id,
    )
    for (let i = 1; i < TORRENTS; i++) {
      const t = bigTorrent(`Film ${i}.mkv`, 1, (2 + (i % 8)) * GIB, 2 * 1024 ** 2)
      ids.push(
        (
          await b.engine.add({
            source: { torrent: t.torrent },
            savePath: tempDir(),
            category: 'movies',
          })
        ).id,
      )
    }
    expect(b.engine.list()).toHaveLength(TORRENTS)

    const delay = monitorEventLoopDelay({ resolution: 10 })
    delay.enable()
    let worst = 0
    // as a client polling Downloads does: the list, then each torrent's view, which asks whether
    // the engine is up and reads the totals, ten times over
    for (let round = 0; round < 10; round++) {
      const { ms } = timed(() => {
        for (const snap of b.engine.list()) {
          b.engine.up()
          void snap.progress
        }
        b.engine.status()
      })
      worst = Math.max(worst, ms)
      await new Promise((r) => setTimeout(r, 0))
    }
    delay.disable()
    const maxDelayMs = delay.max / 1e6
    console.log(
      `${TORRENTS} torrents: the list with each one's state, worst of 10 ${worst.toFixed(1)} ms; event loop delay at most ${maxDelayMs.toFixed(1)} ms`,
    )
    expect({ worst: worst < LIST_BUDGET_MS }).toEqual({ worst: true })
    expect({ delay: maxDelayMs < DELAY_BUDGET_MS }).toEqual({ delay: true })
  }, 60_000)

  test('connection attempts keep the engine’s pace across many torrents with many peers', async () => {
    const torrents = 60
    const tracker = await startTracker()
    cleanups.push(() => tracker.close())
    const b = testEngine({ limits: { maxActive: torrents }, utp: false })
    cleanups.push(() => b.engine.close())
    await b.engine.start()
    await b.engine.setBinding(LOOPBACK)
    const made = Array.from({ length: torrents }, (_, i) =>
      bigTorrent(`Film ${i}.mkv`, 1, 64 * 1024 ** 2, 1024 ** 2, tracker.httpUrl),
    )
    // 20 peers each in the tracker's swarm: closed ports on loopback, so each attempt is refused
    // at once and waits before it's tried again
    for (const t of made) {
      const hash = [...Buffer.from(t.infoHash, 'hex')]
        .map((x) => `%${x.toString(16).padStart(2, '0')}`)
        .join('')
      for (let p = 0; p < 20; p++)
        await fetch(
          `${tracker.httpUrl}?info_hash=${hash}&peer_id=${'-XX0000-'.padEnd(20, String(p % 10))}&port=${40_001 + p}&left=0`,
        )
    }
    const started = Date.now()
    for (const t of made)
      await b.engine.add({
        source: { torrent: t.torrent },
        savePath: tempDir(),
        category: 'movies',
      })
    await new Promise((r) => setTimeout(r, 2_000))
    const seconds = (Date.now() - started) / 1000
    const attempts = b.sockets.filter((s) => s.kind === 'connect' || s.kind === 'utp').length
    console.log(
      `${torrents} torrents with 20 peers each: ${attempts} connection attempts in ${seconds.toFixed(1)} s (at most ${CONNECTION_SPEED} a second)`,
    )
    // a full second's allowance at the start, then the pace
    expect(attempts).toBeGreaterThan(0)
    expect(attempts).toBeLessThanOrEqual(Math.ceil(CONNECTION_SPEED * (1 + seconds)))
  }, 30_000)
})

describe('the encrypted handshake’s key exchange', () => {
  test('agrees on the secret, and costs a fraction of a millisecond', () => {
    const a = keyPair()
    const b = keyPair()
    expect(a.secret(b.pub).equals(b.secret(a.pub))).toBe(true)
    // one of each side's key between them changes nothing: each sets its own again
    keyPair()
    expect(a.secret(b.pub).equals(b.secret(a.pub))).toBe(true)
    expect(a.pub.length).toBe(96)
    const n = 200
    const { ms } = timed(() => {
      for (let i = 0; i < n; i++) {
        const me = keyPair()
        me.secret(b.pub)
      }
    })
    console.log(`MSE key exchange: ${(ms / n).toFixed(3)} ms a handshake`)
    // a new group per handshake took about 14 ms each on an M2 Max; generous for CI
    expect(ms / n).toBeLessThan(3)
  })
})
