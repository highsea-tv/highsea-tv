// SPDX-License-Identifier: AGPL-3.0-only
// Extension messages from a peer (BEP 10): one we never offered, `ut_pex` (BEP 11) and
// `ut_metadata` (BEP 9) sent out of turn or malformed, and our own PEX timer ticking for a peer
// that never offered `ut_pex`. Whatever a peer sends costs that message or that peer, never the
// process. A hand-driven peer on loopback; nothing leaves 127.0.0.1. An error thrown out of a socket's
// data or a timer is what reached `uncaughtException` on the NAS; Bun's runner fails the test it
// happens in, with that error.
import { afterEach, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import net from 'node:net'
import bencode from 'bencode'
import Wire from 'bittorrent-protocol'
import { toMagnet } from '../src/index.ts'
import {
  LOOPBACK,
  makeTorrent,
  randomData,
  tempDir,
  testEngine,
  until,
  writeFiles,
} from './helpers.ts'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

/** ut_pex 5.0.2 sends every 65 s (index.js, PEX_INTERVAL): those timers are held to tick by hand. */
const PEX_INTERVAL = 65_000

/** Holds back each PEX timer the engine starts, so the test can fire it at once. */
function holdPexTimers() {
  const realInterval = globalThis.setInterval
  const held: (() => void)[] = []
  // biome-ignore lint/suspicious/noExplicitAny: setInterval's overloads, passed straight through
  const wrapped: any = (fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === PEX_INTERVAL) held.push(fn)
    return realInterval(fn, ms, ...rest)
  }
  globalThis.setInterval = wrapped
  cleanups.push(() => {
    globalThis.setInterval = realInterval
  })
  return {
    count: () => held.length,
    /** Each fires once from the event loop, as it would 65 s on. */
    tick: async () => {
      for (const fn of held.splice(0)) await new Promise<void>((r) => setImmediate(() => r(fn())))
    },
  }
}

/**
 * A peer driven by hand. Its BEP 10 handshake offers only the extensions in `offers` (name → id),
 * with `extra` fields; it learns our ids, so it can write to them whatever it likes.
 */
async function rawPeer(
  port: number,
  infoHash: string,
  offers: Record<string, number> = {},
  extra: Record<string, unknown> = {},
) {
  const socket = net.connect(port, '127.0.0.1')
  const wire = new Wire()
  socket.pipe(wire).pipe(socket)
  socket.on('error', () => {})
  wire.on('error', () => {})
  // bittorrent-protocol builds `m` from `extendedMapping` (index.js, _sendExtendedHandshake)
  for (const [name, id] of Object.entries(offers)) wire.extendedMapping[id] = name
  Object.assign(wire.extendedHandshake, extra)
  const heard: string[] = []
  wire.on('extended', (ext: string | number) => heard.push(String(ext)))
  let closed = false
  socket.once('close', () => {
    closed = true
  })
  cleanups.push(() => {
    socket.destroy()
  })
  await new Promise<void>((r) => socket.once('connect', () => r()))
  wire.handshake(infoHash, randomBytes(20).toString('hex'), { dht: false })
  const ours = wire.peerExtendedMapping
  await until(() => !!ours.ut_pex && !!ours.ut_metadata, 5_000, 'the engine’s handshake')
  return {
    /** Our id for each extension, from our handshake. */
    ours: (name: 'ut_pex' | 'ut_metadata') => ours[name] as number,
    /** An extension message on id `id`, these bytes as they are. */
    send: (id: number, payload: Uint8Array) => wire.extended(id, payload),
    /** The extension messages it has had from us, by the name it gave them. */
    heard,
    closed: () => closed,
  }
}

async function engineWith(source: 'seeding' | 'magnet') {
  const files = [{ path: 'Sintel.mkv', data: randomData(200_000) }]
  const t = makeTorrent({ name: 'Sintel.mkv', files })
  const dir = tempDir('ext')
  if (source === 'seeding') writeFiles(dir, files)
  const e = testEngine()
  cleanups.push(() => e.engine.close())
  await e.engine.start()
  await e.engine.setBinding(LOOPBACK)
  const magnet = toMagnet({ infoHash: t.infoHash, name: 'Sintel.mkv', trackers: [] })
  const { id } = await e.engine.add({
    source: source === 'seeding' ? { torrent: t.torrent } : { magnet },
    savePath: dir,
    category: 'movies',
  })
  if (source === 'seeding')
    await until(() => e.engine.get(id).state === 'seeding', 10_000, 'the seeder')
  return { ...e, ...t, id }
}

const settle = () => new Promise((r) => setTimeout(r, 150))
const pieceMessage = (piece: number, totalSize: number, bytes: number) =>
  Buffer.concat([
    bencode.encode({ msg_type: 1, piece, total_size: totalSize }),
    Buffer.alloc(bytes),
  ])

describe('extension messages from a peer', () => {
  test('a peer that never offers ut_pex gets no PEX timer, and nothing throws 65 s on', async () => {
    const pex = holdPexTimers()
    const e = await engineWith('seeding')
    const p = await rawPeer(e.port, e.infoHash)
    await settle()
    // before HT-143 the timer started on the plain handshake and threw `Unrecognized extension`
    await pex.tick()
    await settle()
    expect(p.heard).not.toContain('ut_pex')
    expect(p.closed()).toBe(false)
    expect(e.engine.get(e.id).state).toBe('seeding')
  }, 30_000)

  test('a peer that offers ut_pex gets PEX messages', async () => {
    const pex = holdPexTimers()
    const e = await engineWith('seeding')
    const p = await rawPeer(e.port, e.infoHash, { ut_pex: 1 })
    await until(() => pex.count() > 0, 5_000, 'the PEX timer')
    await pex.tick()
    await until(() => p.heard.includes('ut_pex'), 5_000, 'a PEX message')
    expect(p.closed()).toBe(false)
  }, 30_000)

  test('an id we never gave is ignored; PEX sent too often or malformed costs only that peer', async () => {
    holdPexTimers()
    const e = await engineWith('seeding')
    const p = await rawPeer(e.port, e.infoHash, { ut_pex: 1 })
    // BEP 10: an extension id we never gave is ignored, and the peer stays
    p.send(99, Buffer.from('not ours'))
    await settle()
    expect(p.closed()).toBe(false)
    // BEP 11: a PEX message, then a malformed one within the minute (ut_pex hangs up on it)
    p.send(p.ours('ut_pex'), bencode.encode({ added: Buffer.from([127, 0, 0, 1, 0x1a, 0xe1]) }))
    p.send(p.ours('ut_pex'), Buffer.from('d5:added'))
    await until(() => p.closed(), 5_000, 'the peer to be dropped')
    expect(e.engine.get(e.id).state).toBe('seeding')
  }, 30_000)

  test('a ut_metadata request from a peer that never offered ut_metadata gets no answer', async () => {
    const e = await engineWith('seeding')
    // BEP 9: the peer's handshake gave no ut_metadata id, so there's nothing to answer on
    const p = await rawPeer(e.port, e.infoHash)
    p.send(p.ours('ut_metadata'), bencode.encode({ msg_type: 0, piece: 0 }))
    await settle()
    expect(p.heard).not.toContain('ut_metadata')
    expect(e.engine.get(e.id).state).toBe('seeding')
  }, 30_000)

  test('a metadata piece before its size, or past its end, drops that peer while fetching a magnet', async () => {
    const e = await engineWith('magnet')
    // a piece before the peer's handshake said how big the metadata is
    const p = await rawPeer(e.port, e.infoHash, { ut_metadata: 3 })
    p.send(p.ours('ut_metadata'), pieceMessage(0, 10, 10))
    await until(() => p.closed(), 5_000, 'the first peer to be dropped')
    // a piece far past the size the peer gave
    const q = await rawPeer(e.port, e.infoHash, { ut_metadata: 3 }, { metadata_size: 100 })
    q.send(q.ours('ut_metadata'), pieceMessage(999, 100, 100))
    await until(() => q.closed(), 5_000, 'the second peer to be dropped')
    expect(e.engine.get(e.id).hasMetadata).toBe(false)
  }, 30_000)
})
