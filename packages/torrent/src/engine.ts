// SPDX-License-Identifier: AGPL-3.0-only
// The engine behind `TorrentEngine` (ADR 0005, ADR 0037): every session, the one listening port for
// TCP and the DHT, the global limits, the download queue, fast resume and the network binding.
// Nothing here opens a socket itself; the socket factory does, bound to what `@highsea-tv/vpn` hands
// over, and when the binding goes every torrent's networking stops at once.
//
// 6b: each address family the binding allows (sockets.ts) gets a TCP listener and a UDP socket on
// the same port. The UDP socket carries uTP (utp.ts) and that family's DHT (dht.ts), split by
// udp.ts; the IPv6 DHT is BEP 32's second DHT, with the IPv4 one's node id.

import type net from 'node:net'
import { AppError, type Clock, type Logger, newId, systemClock } from '@highsea-tv/core'
import { labelled } from '@highsea-tv/core/loop'
import { unref } from '@highsea-tv/core/timers'
import { type Db, readSetting, schema, writeSetting } from '@highsea-tv/db'
import { asc, eq } from 'drizzle-orm'
import { NO_BLOCKLIST, type RangeSet } from './blocklist.ts'
import { DEFAULT_BOOTSTRAP, DEFAULT_BOOTSTRAP6, type Dht, startDht } from './dht.ts'
import { createBucket } from './limits.ts'
import type { Metainfo } from './metainfo.ts'
import { parseInfo, parseMagnet, parseTorrentFile, toMagnet } from './metainfo.ts'
import { type EncryptionPolicy, secureIncoming } from './mse.ts'
import { createPortMapper, type MappingStatus, type PortMapperOptions } from './portmap.ts'
import type { Binding, Family, PeerSocket, SocketRecord } from './sockets.ts'
import { addressKey, createSocketFactory } from './sockets.ts'
import type { Priority } from './storage.ts'
import type {
  EngineState,
  PeerInfo,
  SeedRule,
  Session,
  SessionOutline,
  SessionStats,
} from './torrent.ts'
import { createSession } from './torrent.ts'
import { newPeerId } from './trackers.ts'
import { createUdpMux, type UdpMux, type UdpSend } from './udp.ts'
import { createUtp, type Utp } from './utp.ts'
import { PeerWire } from './wire.ts'

const { torrents, torrentFiles, torrentResume } = schema

export type Limits = {
  /** Bytes per second; 0 is unlimited. */
  downloadRate: number
  uploadRate: number
  /** Torrents downloading at once; the rest wait as queued. */
  maxActive: number
  /** Peer connections across every torrent. */
  maxConnections: number
}

export const DEFAULT_LIMITS: Limits = {
  downloadRate: 0,
  uploadRate: 0,
  maxActive: 3,
  maxConnections: 200,
}

/** 6881 for TCP and the DHT, as the roadmap, the Dockerfile and ADR 0020 say. */
export const DEFAULT_PORT = 6881

export type EngineEvent =
  | { type: 'changed'; ids: string[] }
  | { type: 'metadata'; id: string }
  | { type: 'finished'; id: string }
  | { type: 'seeded'; id: string }
  | { type: 'refused'; id: string; reason: string }
  | { type: 'network'; up: boolean }

export type AddInput = {
  /** A `.torrent` file's bytes, or a magnet link. */
  source: { torrent: Uint8Array } | { magnet: string }
  savePath: string
  category: string
  manual?: boolean
  paused?: boolean
  rule?: SeedRule
  priorities?: Priority[]
  /**
   * What another client already moved for it (the qBittorrent importer, 6b): its uploaded and
   * downloaded totals and time seeded, so ratios and seeding rules carry on rather than restart.
   */
  totals?: { uploaded: number; downloaded: number; seedingMs: number }
}

export type TorrentSnapshot = SessionStats & {
  id: string
  infoHash: string
  category: string
  savePath: string
  manual: boolean
  addedAt: number
  rule: SeedRule
  private: boolean
  sequential: boolean
  /** The queue position: lower starts first. */
  position: number
}

export type EngineStatus = {
  up: boolean
  port: number
  listening: boolean
  binding: Binding | null
  /** Why the listener or the DHT couldn't start, in plain words. */
  problem: string | null
  downRate: number
  upRate: number
  dhtNodes: number
  connections: number
  /** The router's mapping of the listening port (UPnP or NAT-PMP), when one is in place. */
  portMapping: MappingStatus | null
  /** Ranges on the IP blocklist; 0 when there's none. */
  blocklistRanges: number
}

/** A torrent as `glance` has it. */
export type TorrentGlance = {
  id: string
  category: string
  state: EngineState
  downRate: number
  upRate: number
}

/** A torrent as `outline` has it. */
export type TorrentOutline = TorrentGlance & SessionOutline & { addedAt: number }

const NO_RULE: SeedRule = { ratio: null, minutes: null, minMinutes: null }
const RESUME_EVERY_MS = 30_000
/**
 * How often a torrent that only seeds, sending nothing, has its seeding time written. A crash loses
 * at most this much of it, so it seeds that much longer; a shutdown writes it exactly.
 */
const SEEDING_TIME_EVERY_MS = 10 * 60_000
const CHANGE_EVERY_MS = 1_000
/** Connection attempts a second, across every torrent: libtorrent's default `connection_speed`. */
export const CONNECTION_SPEED = 30
const DHT_KEY = 'torrentDht'
const DHT6_KEY = 'torrentDht6'

/** One address family's networking: its listener, its UDP socket, uTP and the DHT on it. */
type Stack = {
  family: Family
  server: net.Server | null
  mux: UdpMux | null
  utp: Utp | null
  dht: Dht | null
}

/** A torrent's row as the engine keeps it in memory: all but its info dictionary. */
type Row = Omit<typeof torrents.$inferSelect, 'info'>

export type TorrentEngine = ReturnType<typeof createTorrentEngine>

export function createTorrentEngine(options: {
  db: Db
  logger: Logger
  /** SHA-1 of a piece, in the worker pool. */
  hash(data: Uint8Array): Promise<string>
  /** Looks at a torrent's files before anything downloads: a reason to refuse, or null. */
  vet?(files: Metainfo['files']): string | null
  port?: number
  limits?: Partial<Limits>
  /** Off for tests and private-only setups. `bootstrap` defaults to the public routers. */
  dht?: { enabled: boolean; bootstrap?: string[]; bootstrap6?: string[] }
  /** uTP (BEP 29) for peers, beside TCP; on by default. */
  utp?: boolean
  /** Tests only: web seeds' back-off and timeout (webseed.ts). */
  webSeeds?: { backoff?: { firstMs: number; maxMs: number }; timeoutMs?: number }
  /** Tests only: what every UDP datagram passes through on its way out (a lossy link). */
  udpWrap?: (send: UdpSend) => UdpSend
  clock?: Clock
  audit?: (r: SocketRecord) => void
  emit?: (event: EngineEvent) => void
  /** Settings › Download client's encryption (6b, mse.ts); prefer by default. */
  encryption?: EncryptionPolicy
  /**
   * Port mapping (6b, portmap.ts): `wanted` says whether the router should open the port now (the
   * runtime: the UPnP switch is on and no VPN is set). The rest is for tests.
   */
  portMapping?: { wanted(): boolean } & Partial<Omit<PortMapperOptions, 'udp' | 'log'>>
}) {
  const { db } = options
  const clock = options.clock ?? systemClock
  const log = options.logger.child('torrent')
  let encryption: EncryptionPolicy = options.encryption ?? 'prefer'
  let blocklist: RangeSet = NO_BLOCKLIST
  const sockets = createSocketFactory({
    audit: options.audit,
    refuse: (host) => blocklist.has(host),
  })
  const peerId = newPeerId()
  const key = Math.floor(Math.random() * 0xffffffff)
  const down = createBucket()
  const up = createBucket()
  let limits: Limits = { ...DEFAULT_LIMITS, ...options.limits }
  down.setRate(limits.downloadRate)
  up.setRate(limits.uploadRate)
  let port = options.port ?? DEFAULT_PORT
  const sessions = new Map<string, Session>()
  const byHash = new Map<string, Session>()
  let stacks: Stack[] = []
  let utpOn = options.utp ?? true
  // bumped by goOffline: a goOnline still awaiting its listener or the DHT (which resolves the
  // bootstrap names first) sees it went stale and stops what it started
  let generation = 0
  let problem: string | null = null
  let started = false
  let closing = false
  const checkQueue: string[] = []
  let checking = false
  const changed = new Set<string>()
  let changeTimer: ReturnType<typeof setTimeout> | null = null
  let resumeTimer: ReturnType<typeof setInterval> | null = null
  const emit = (e: EngineEvent) => {
    try {
      options.emit?.(e)
    } catch (err) {
      log.warn('An engine listener failed.', { error: String(err) })
    }
  }

  const flushChanges = () => {
    changeTimer = null
    if (!changed.size) return
    const ids = [...changed]
    changed.clear()
    emit({ type: 'changed', ids })
  }

  const markChanged = (id: string) => {
    changed.add(id)
    if (!changeTimer) {
      changeTimer = setTimeout(flushChanges, CHANGE_EVERY_MS)
      unref(changeTimer)
    }
  }

  /**
   * Each torrent's row, without its info dictionary. The engine is the table's only writer, so this
   * copy is the row. Read from the database, a row costs its piece hashes too, 150 KB of them for a
   * film: SQLite reaches the columns after a long value by following its overflow pages one by one
   * (https://sqlite.org/fileformat2.html#cell_payload_overflow_pages), chosen or not. The lists and
   * `schedule` read every torrent, so at 1,700 that held the thread for seconds on a NAS.
   */
  const rows = new Map<string, Row>()

  /** Writes to a torrent's row, and to the copy here. */
  const write = (id: string, values: Partial<typeof torrents.$inferSelect>) => {
    db.update(torrents).set(values).where(eq(torrents.id, id)).run()
    const r = rows.get(id)
    if (!r) return
    const { info: _, ...rest } = values
    rows.set(id, { ...r, ...rest })
  }

  /** Every row in queue order. */
  const inOrder = () => [...rows.values()].sort((a, b) => a.position - b.position)

  const ruleOf = (r: Row): SeedRule => ({
    ratio: r.seedRatio,
    minutes: r.seedMinutes,
    minMinutes: r.minSeedMinutes,
  })

  // Connection attempts a second across every torrent (HT-180): libtorrent's `connection_speed`,
  // "the number of connection attempts that are made per second", 30 by default
  // (https://www.libtorrent.org/reference-Settings.html). Each torrent also keeps at most
  // HALF_OPEN attempts open (torrent.ts), but 185 torrents at 8 each could start well over a
  // thousand handshakes at once, each with its key exchange on the main thread. The allowance
  // refills smoothly, so the attempts spread over the second rather than come in a burst.
  let allowance = CONNECTION_SPEED
  let allowanceAt = Date.now()
  /** The turn's count of open connections (`connectionsThisTurn`), null until it's asked for. */
  let counted: number | null = null
  const mayConnect = () => {
    const now = Date.now()
    allowance = Math.min(
      CONNECTION_SPEED,
      allowance + ((now - allowanceAt) / 1000) * CONNECTION_SPEED,
    )
    allowanceAt = now
    if (allowance < 1) return false
    allowance--
    // the attempt counts against the limit for the rest of the turn
    if (counted !== null) counted++
    return true
  }

  const connections = () => {
    let n = 0
    for (const s of sessions.values()) n += s.connections()
    return n
  }
  /**
   * The open connections as a torrent's connection timer asks for them (HT-187): every torrent's
   * timer fires each second and asked for the sum over every torrent, square in the torrents, about
   * 1 s of each 81 in the owner's NAS profile. Counted once a turn of the event loop and reused:
   * the timers started together run in one turn, and the count only bounds attempts, which
   * `mayConnect` paces anyway and adds each attempt to.
   */
  const connectionsThisTurn = () => {
    if (counted === null) {
      counted = connections()
      setImmediate(() => {
        counted = null
      })
    }
    return counted
  }

  const writeFiles = (id: string, m: Metainfo, priorities: Priority[]) => {
    db.delete(torrentFiles).where(eq(torrentFiles.torrentId, id)).run()
    if (m.files.length)
      db.insert(torrentFiles)
        .values(
          m.files.map((f, i) => ({
            torrentId: id,
            index: i,
            path: f.path,
            size: f.length,
            priority: priorities[i] ?? 'normal',
          })),
        )
        .run()
  }

  /** What was last written for each torrent: the pieces' revision, and when its totals were. */
  const saved = new Map<string, { revision: number | null; totalsAt: number }>()

  /** Writes a session's fast-resume data and totals. Safe to repeat. */
  const persist = async (s: Session) => {
    // read before the files are: a piece that lands meanwhile is written next time
    const revision = s.revision()
    const r = await s.resume()
    if (!sessions.has(s.id)) return
    write(s.id, {
      uploaded: r.uploaded,
      downloaded: r.downloaded,
      seedingMs: r.seedingMs,
      completedAt: r.completedAt,
    })
    saved.set(s.id, { revision, totalsAt: clock.now() })
    if (!r.have) return
    // pieces still being assembled aren't on disk yet: they're left out and fetched again
    db.insert(torrentResume)
      .values({
        torrentId: s.id,
        bitfield: Buffer.from(r.have),
        files: r.files,
        updatedAt: clock.now(),
      })
      .onConflictDoUpdate({
        target: torrentResume.torrentId,
        set: { bitfield: Buffer.from(r.have), files: r.files, updatedAt: clock.now() },
      })
      .run()
  }

  const persistAll = async () => {
    for (const s of sessions.values())
      await persist(s).catch((e) =>
        log.warn('Resume data couldn’t be written.', { id: s.id, error: String(e) }),
      )
  }

  let saving: Promise<void> | null = null
  /**
   * The timer's save: only what changed, as libtorrent's `only_if_modified` does
   * (https://www.libtorrent.org/reference-Torrent_Handle.html). Writing every torrent each time put
   * several megabytes in the write-ahead log, and past 1,000 pages the commit that gets there also
   * copies the log into the database and syncs it, on this thread
   * (https://www.sqlite.org/wal.html, 2.3): a pause on a NAS's disks.
   */
  const persistChanged = () => {
    saving ??= writeChanged().finally(() => {
      saving = null
    })
    return saving
  }

  const writeChanged = async () => {
    // seeding time moves for every seeding torrent, so those take turns
    let turns = Math.ceil((sessions.size * RESUME_EVERY_MS) / SEEDING_TIME_EVERY_MS)
    for (const s of [...sessions.values()]) {
      if (closing) return
      const row = rows.get(s.id)
      if (!row || !sessions.has(s.id)) continue
      const last = saved.get(s.id)
      try {
        if (last?.revision !== s.revision()) await persist(s)
        else {
          const t = s.totals()
          const moved =
            t.uploaded !== row.uploaded ||
            t.downloaded !== row.downloaded ||
            t.completedAt !== row.completedAt
          const due =
            t.seedingMs !== row.seedingMs &&
            clock.now() - last.totalsAt >= SEEDING_TIME_EVERY_MS &&
            turns > 0
          if (!moved && !due) continue
          if (!moved) turns--
          write(s.id, t)
          last.totalsAt = clock.now()
        }
      } catch (e) {
        log.warn('Resume data couldn’t be written.', { id: s.id, error: String(e) })
      }
      // requests are answered between one torrent's write and the next
      await new Promise((r) => setImmediate(r))
    }
  }

  /** Runs the checks waiting, one at a time. */
  const runChecks = async () => {
    if (checking) return
    checking = true
    try {
      while (checkQueue.length && !closing) {
        const id = checkQueue.shift() as string
        const s = sessions.get(id)
        if (!s) continue
        await s.check()
        await persist(s)
        schedule()
      }
    } finally {
      checking = false
    }
  }

  const queueCheck = (id: string) => {
    if (!checkQueue.includes(id)) checkQueue.push(id)
    void runChecks()
  }

  /**
   * Who runs: seeding torrents always, downloading ones in queue order up to the limit, nothing
   * while the network is down.
   */
  const schedule = () => {
    if (!started || closing) return
    let active = 0
    for (const r of inOrder()) {
      const s = sessions.get(r.id)
      if (!s) continue
      const st = s.state()
      if (st === 'checking' || checkQueue.includes(r.id)) continue
      if (st === 'error' || st === 'completed') continue
      if (r.intent === 'paused') {
        if (st !== 'paused') void s.stop('paused')
        continue
      }
      // resumed while there's no binding (the VPN is down): it waits as queued, not paused
      if (!sockets.up()) {
        if (st === 'paused') void s.stop('queued')
        continue
      }
      const finished = st === 'seeding' || s.complete()
      if (!finished) {
        if (active >= limits.maxActive) {
          if (s.running() || st !== 'queued') void s.stop('queued')
          continue
        }
        active++
      }
      if (!s.running()) s.start()
    }
  }

  const sessionFor = (
    r: typeof torrents.$inferSelect,
    files: Priority[] | null,
    have: Uint8Array | null,
  ) => {
    let m: Metainfo | null = null
    if (r.info) {
      try {
        m = parseInfo(new Uint8Array(r.info), r.trackers, r.webSeeds ?? [])
      } catch (e) {
        log.warn('A stored torrent couldn’t be read.', { id: r.id, error: String(e) })
      }
    }
    const magnet = r.magnet ? parseMagnet(r.magnet) : null
    const s = createSession(
      {
        id: r.id,
        infoHash: r.infoHash,
        metainfo: m,
        magnet,
        savePath: r.savePath,
        priorities: files,
        sequential: r.sequential,
        have,
        downloaded: r.downloaded,
        uploaded: r.uploaded,
        completedAt: r.completedAt,
        seedingMs: r.seedingMs,
        rule: ruleOf(r),
      },
      {
        sockets,
        peerId,
        port: () => port,
        key,
        down,
        up,
        hash: options.hash,
        vet: (fs) => {
          const reason = options.vet?.(fs) ?? null
          if (reason) {
            write(r.id, { error: reason })
            queueMicrotask(() => emit({ type: 'refused', id: r.id, reason }))
          }
          return reason
        },
        encryption: () => encryption,
        blocked: (host) => blocklist.has(host),
        webSeedOptions: options.webSeeds,
        dhtLookup: (h) => {
          for (const st of stacks) st.dht?.lookup(h)
        },
        dhtAnnounce: (h) => {
          for (const st of stacks) st.dht?.announce(h, port)
        },
        utp: (host, p) => {
          if (!utpOn || !sockets.reachable(host)) return null
          const family: Family = host.includes(':') ? 6 : 4
          const u = stacks.find((st) => st.family === family)?.utp
          if (!u) return null
          return sockets.adopt(u.connect(host, p), family, addressKey(host, p))
        },
        connectionsFree: () => limits.maxConnections - connectionsThisTurn(),
        mayConnect,
        changed: () => markChanged(r.id),
        gotMetadata: (meta) => {
          write(r.id, { info: Buffer.from(meta.info), name: meta.name, private: meta.private })
          writeFiles(r.id, meta, s.priorities())
          emit({ type: 'metadata', id: r.id })
        },
        finished: () => {
          void persist(s)
          emit({ type: 'finished', id: r.id })
          queueMicrotask(schedule)
        },
        seeded: () => {
          write(r.id, { seededAt: clock.now() })
          void persist(s)
          emit({ type: 'seeded', id: r.id })
          queueMicrotask(schedule)
        },
        log: (level, message, fields) => log[level](message, { id: r.id, ...fields }),
      },
    )
    if (r.error) s.refuse(r.error)
    const { info: _, ...kept } = r
    rows.set(r.id, kept)
    sessions.set(r.id, s)
    byHash.set(r.infoHash, s)
    return s
  }

  // --- the network -----------------------------------------------------------------------------

  /** A connection that came in: over TCP from a listener, or over uTP. */
  const accept = (socket: PeerSocket, transport: 'tcp' | 'utp' = 'tcp', family: Family = 4) => {
    if (transport === 'tcp') sockets.accepted(socket as net.Socket)
    else
      sockets.adopt(socket, family, addressKey(socket.remoteAddress ?? '', socket.remotePort ?? 0))
    socket.on('error', () => {})
    // a blocked address is hung up on before a byte is read (6b, blocklist.ts)
    if (blocklist.has((socket.remoteAddress ?? '').replace(/^::ffff:/, ''))) {
      socket.destroy()
      return
    }
    const timer = setTimeout(() => socket.destroy(), 25_000)
    unref(timer)
    socket.once('close', () => clearTimeout(timer))
    // plaintext or MSE, as the policy allows (mse.ts); the wire reads what comes after
    secureIncoming(socket, encryption, () => byHash.keys()).then(
      ({ stream, method, infoHash }) => {
        const wire = new PeerWire()
        stream.pipe(wire).pipe(stream)
        wire.on('error', () => wire.destroy())
        wire.once('close', () => {
          clearTimeout(timer)
          socket.destroy()
        })
        wire.once('handshake', (hash: string) => {
          clearTimeout(timer)
          const s = byHash.get(hash)
          // an encrypted handshake names its torrent twice: both must agree
          if (!s || (infoHash && infoHash !== hash)) {
            wire.destroy()
            return
          }
          s.adopt(wire, socket, method, transport)
        })
      },
      () => socket.destroy(),
    )
  }

  const mapper = createPortMapper({
    ...options.portMapping,
    udp: () => sockets.udp(0),
    log: (level, message, fields) => log[level](message, fields),
  })
  const wantMapping = () => {
    try {
      return options.portMapping?.wanted() ?? false
    } catch {
      return false
    }
  }

  /** The IPv4 DHT's file of saved nodes, or the IPv6 one's. */
  const dhtKey = (family: Family) => (family === 6 ? DHT6_KEY : DHT_KEY)

  /** One family's listener, UDP socket and uTP. A failure on IPv6 beside IPv4 is only logged. */
  const openStack = async (family: Family, quiet: boolean): Promise<Stack> => {
    const st: Stack = { family, server: null, mux: null, utp: null, dht: null }
    const name = family === 6 ? 'IPv6' : 'IPv4'
    const fail = (what: string, e: unknown) => {
      const message = `highsea couldn’t ${what} on port ${port} over ${name}: ${(e as Error).message}`
      if (quiet) log.info(message)
      else {
        problem ??= message
        log.warn(message)
      }
    }
    try {
      const server = await sockets.listen(port, family)
      server.on('connection', (socket: net.Socket) => accept(socket, 'tcp', family))
      server.on('error', (e) => log.warn('The torrent listener failed.', { error: String(e) }))
      st.server = server
    } catch (e) {
      fail('listen', e)
    }
    try {
      const mux = createUdpMux(await sockets.udp(port, family), options.udpWrap)
      // the socket always takes uTP packets, so a refused connection gets a reset at once and the
      // peer tries TCP (libtorrent does the same with outgoing uTP off)
      const utp = createUtp({
        send: mux.send,
        accept: () => utpOn && sockets.up(),
        onConnection: (stream) => accept(stream, 'utp', family),
      })
      mux.onUtp((buf, from) => utp.handle(buf, from))
      mux.onClose(() => utp.close())
      st.mux = mux
      st.utp = utp
    } catch (e) {
      fail('open the UDP socket', e)
    }
    return st
  }

  const goOnline = async () => {
    const mine = generation
    problem = null
    const locals = sockets.locals()
    for (const [i, l] of locals.entries()) {
      const st = await openStack(l.family, i > 0)
      if (mine !== generation) return
      stacks.push(st)
    }
    const dhtOptions = options.dht
    if (dhtOptions && dhtOptions.enabled !== false) {
      let nodeId: Uint8Array | undefined
      for (const st of stacks) {
        if (!st.mux) continue
        try {
          const node = await startDht({
            socket: st.mux.krpc(),
            family: st.family,
            resolve: (host) => sockets.resolve(host, st.family),
            bootstrap:
              st.family === 6
                ? (dhtOptions.bootstrap6 ?? dhtOptions.bootstrap ?? DEFAULT_BOOTSTRAP6)
                : (dhtOptions.bootstrap ?? DEFAULT_BOOTSTRAP),
            nodes: readSetting<{ nodes: string[] }>(db, dhtKey(st.family), { nodes: [] }).nodes,
            nodeId,
            onPeer: (hash, address) => byHash.get(hash)?.addPeers([address]),
            current: () => mine === generation,
          })
          if (!node || mine !== generation) {
            await node?.destroy().catch(() => {})
            return
          }
          st.dht = node
          nodeId ??= node.id()
        } catch (e) {
          const name = st.family === 6 ? 'IPv6' : 'IPv4'
          if (st === stacks[0])
            problem ??= `The DHT couldn’t start on port ${port}: ${(e as Error).message}`
          log.warn(`The ${name} DHT couldn’t start.`, { error: String(e) })
        }
      }
    }
    if (mine === generation && stacks.some((st) => st.server) && wantMapping())
      void mapper.start(port)
    schedule()
  }

  const goOffline = async () => {
    generation++
    const gone = stacks
    stacks = []
    for (const st of gone) {
      if (st.dht) {
        const nodes = st.dht.saved()
        if (nodes.length)
          writeSetting(db, dhtKey(st.family), { nodes: nodes.slice(0, 200) }, clock.now())
        await st.dht.destroy().catch(() => {})
      }
      st.utp?.close()
    }
    for (const s of sessions.values()) s.offline()
  }

  const engine = {
    /** Loads every torrent, trusts fast resume where the files match, and checks the rest. */
    async start() {
      if (started) return
      started = true
      const stored = db.select().from(torrents).orderBy(asc(torrents.position)).all()
      for (const r of stored) {
        const files = db
          .select()
          .from(torrentFiles)
          .where(eq(torrentFiles.torrentId, r.id))
          .orderBy(asc(torrentFiles.index))
          .all()
        const resume = db
          .select()
          .from(torrentResume)
          .where(eq(torrentResume.torrentId, r.id))
          .get()
        const s = sessionFor(
          r,
          files.length ? files.map((f) => f.priority) : null,
          resume ? new Uint8Array(resume.bitfield) : null,
        )
        if (r.seededAt) continue
        if (!s.metainfo()) continue
        if (resume) {
          if (!(await s.resumable(resume.files))) {
            log.info('A torrent’s files changed since it stopped: checking it again.', { id: r.id })
            queueCheck(r.id)
          } else saved.set(r.id, { revision: s.revision(), totalsAt: clock.now() })
        } else if ((await s.storage()?.fileStats())?.some((f) => f !== null)) queueCheck(r.id)
      }
      resumeTimer = setInterval(
        () => void labelled('torrent resume data', persistChanged),
        RESUME_EVERY_MS,
      )
      unref(resumeTimer)
      schedule()
    },

    /**
     * Where torrent traffic goes, from `@highsea-tv/vpn`. Null stops every torrent's networking at
     * once: the listener, the peers, the trackers and the DHT. A new binding starts them again.
     */
    async setBinding(next: Binding | null) {
      const was = sockets.binding()
      if (
        was &&
        next &&
        was.address === next.address &&
        was.address6 === next.address6 &&
        was.dns.join() === next.dns.join()
      )
        return
      await mapper.stop()
      sockets.rebind(next)
      await goOffline()
      if (next && !closing) await goOnline()
      emit({ type: 'network', up: next !== null })
    },

    async setPort(next: number) {
      if (next === port) return
      port = next
      const b = sockets.binding()
      if (!b) return
      await mapper.stop()
      sockets.rebind(b)
      await goOffline()
      await goOnline()
      for (const s of sessions.values()) s.reannounce()
    },

    setLimits(next: Partial<Limits>) {
      limits = { ...limits, ...next }
      down.setRate(limits.downloadRate)
      up.setRate(limits.uploadRate)
      schedule()
    },

    limits: () => limits,

    /** Settings › Download client's encryption: new connections follow it at once. */
    setEncryption(next: EncryptionPolicy) {
      encryption = next
    },

    /** The IP blocklist, or null for none: blocked peers are refused from now on. */
    setBlocklist(next: RangeSet | null) {
      blocklist = next ?? NO_BLOCKLIST
    },

    /** Opens or closes the router's mapping when `wanted` changed (the setting, or the VPN). */
    async refreshPortMapping() {
      const want = sockets.up() && stacks.some((st) => st.server) && !closing && wantMapping()
      if (want && !mapper.active()) await mapper.start(port)
      else if (!want && mapper.active()) await mapper.stop()
    },

    /**
     * uTP on or off. Off, new connections go over TCP and incoming uTP connections are refused with
     * a reset, so the peer falls back to TCP; connections already open stay.
     */
    setUtp(on: boolean) {
      utpOn = on
    },

    utp: () => utpOn,

    async add(input: AddInput): Promise<{ id: string; infoHash: string; existing: boolean }> {
      let infoHash: string
      let m: Metainfo | null = null
      let magnet: string | null = null
      let name: string
      let trackers: string[][]
      let webSeeds: string[] = []
      if ('torrent' in input.source) {
        m = parseTorrentFile(input.source.torrent)
        infoHash = m.infoHash
        name = m.name
        trackers = m.trackers
        webSeeds = m.webSeeds
      } else {
        const mg = parseMagnet(input.source.magnet)
        infoHash = mg.infoHash
        name = mg.name ?? mg.infoHash
        trackers = mg.trackers
        webSeeds = mg.webSeeds
        magnet = toMagnet(mg)
      }
      const existing = db
        .select({ id: torrents.id })
        .from(torrents)
        .where(eq(torrents.infoHash, infoHash))
        .get()
      if (existing) return { id: existing.id, infoHash, existing: true }
      const id = newId('tor')
      const last = db
        .select({ p: torrents.position })
        .from(torrents)
        .orderBy(asc(torrents.position))
        .all()
      const position = last.length ? Math.max(...last.map((x) => x.p)) + 1 : 0
      const rule = input.rule ?? NO_RULE
      const priorities = m ? m.files.map((_, i) => input.priorities?.[i] ?? 'normal') : []
      db.insert(torrents)
        .values({
          id,
          infoHash,
          name,
          info: m ? Buffer.from(m.info) : null,
          trackers,
          webSeeds,
          magnet,
          savePath: input.savePath,
          category: input.category,
          intent: input.paused ? 'paused' : 'active',
          private: m?.private ?? false,
          manual: input.manual ?? false,
          position,
          seedRatio: rule.ratio,
          seedMinutes: rule.minutes,
          minSeedMinutes: rule.minMinutes,
          uploaded: Math.max(0, Math.round(input.totals?.uploaded ?? 0)),
          downloaded: Math.max(0, Math.round(input.totals?.downloaded ?? 0)),
          seedingMs: Math.max(0, Math.round(input.totals?.seedingMs ?? 0)),
          addedAt: clock.now(),
        })
        .run()
      if (m) writeFiles(id, m, priorities)
      const r = db
        .select()
        .from(torrents)
        .where(eq(torrents.id, id))
        .get() as typeof torrents.$inferSelect
      const s = sessionFor(r, m ? priorities : null, null)
      if (m) {
        const reason = options.vet?.(m.files) ?? null
        if (reason) {
          write(id, { error: reason })
          s.refuse(reason)
          queueMicrotask(() => emit({ type: 'refused', id, reason }))
          return { id, infoHash, existing: false }
        }
        // data already in the save folder (a re-add, or files moved in): check what's there
        if ((await s.storage()?.fileStats())?.some((f) => f !== null)) queueCheck(id)
      }
      markChanged(id)
      schedule()
      return { id, infoHash, existing: false }
    },

    /** Removes a torrent, and its files with `deleteData`. */
    async remove(id: string, deleteData: boolean) {
      const s = sessions.get(id)
      if (!s) throw new AppError('not-found', 'That torrent isn’t in the list any more.')
      sessions.delete(id)
      byHash.delete(s.infoHash)
      const i = checkQueue.indexOf(id)
      if (i >= 0) checkQueue.splice(i, 1)
      if (deleteData) await s.removeData()
      else await s.close(true)
      db.delete(torrents).where(eq(torrents.id, id)).run()
      rows.delete(id)
      saved.delete(id)
      markChanged(id)
      schedule()
    },

    pause(id: string) {
      engine.get(id)
      write(id, { intent: 'paused' })
      schedule()
    },

    resume(id: string) {
      const s = sessions.get(id)
      if (!s) throw new AppError('not-found', 'That torrent isn’t in the list any more.')
      write(id, { intent: 'active', error: null })
      if (s.state() === 'error') s.clearError()
      schedule()
    },

    recheck(id: string) {
      engine.get(id)
      queueCheck(id)
    },

    reannounce(id: string) {
      sessions.get(id)?.reannounce()
    },

    setPriorities(id: string, priorities: Priority[]) {
      const s = sessions.get(id)
      const m = s?.metainfo()
      if (!s || !m) throw new AppError('not-found', 'That torrent’s files aren’t known yet.')
      s.setPriorities(priorities)
      writeFiles(id, m, s.priorities())
      schedule()
    },

    setRule(id: string, rule: SeedRule) {
      const s = sessions.get(id)
      if (!s) throw new AppError('not-found', 'That torrent isn’t in the list any more.')
      s.setRule(rule)
      write(id, {
        seedRatio: rule.ratio,
        seedMinutes: rule.minutes,
        minSeedMinutes: rule.minMinutes,
      })
    },

    setSequential(id: string, on: boolean) {
      sessions.get(id)?.setSequential(on)
      write(id, { sequential: on })
    },

    /** Moves torrents to the top or the bottom of the queue, in the order they're in now. */
    move(ids: readonly string[], to: 'top' | 'bottom') {
      const picked = new Set(ids)
      const order = inOrder()
      const moving = order.filter((r) => picked.has(r.id))
      const first = order[0]
      const last = order[order.length - 1]
      if (!first || !last || !moving.length) return
      const from = to === 'top' ? first.position - moving.length : last.position + 1
      db.transaction(() => {
        for (const [i, r] of moving.entries()) write(r.id, { position: from + i })
      })
      for (const r of moving) markChanged(r.id)
      schedule()
    },

    /** The category alone: its files stay where they are. */
    setCategory(id: string, category: string) {
      engine.get(id)
      write(id, { category })
      markChanged(id)
    },

    has: (id: string) => sessions.has(id),
    idOf: (infoHash: string) => byHash.get(infoHash.toLowerCase())?.id ?? null,

    get(id: string): TorrentSnapshot {
      const s = sessions.get(id)
      const r = rows.get(id)
      if (!s || !r) throw new AppError('not-found', 'That torrent isn’t in the list any more.')
      return {
        ...s.stats(),
        id,
        infoHash: r.infoHash,
        category: r.category,
        savePath: r.savePath,
        manual: r.manual,
        addedAt: r.addedAt,
        rule: ruleOf(r),
        private: s.metainfo()?.private ?? r.private,
        sequential: r.sequential,
        position: r.position,
      }
    },

    /**
     * Every torrent's state, category and rates alone, in the list's order: no walk over files,
     * pieces or peers. What counts and pages of the whole list ask, at well over a thousand torrents.
     */
    glance(): TorrentGlance[] {
      const now = Date.now()
      return inOrder().flatMap((r) => {
        const s = sessions.get(r.id)
        if (!s) return []
        const rates = s.rates(now)
        const { id, category } = r
        return [{ id, category, state: s.state(), downRate: rates.down, upRate: rates.up }]
      })
    },

    /** `glance`, with what Downloads sorts and searches by. */
    outline(): TorrentOutline[] {
      const now = Date.now()
      return engine.glance().flatMap((g) => {
        const s = sessions.get(g.id)
        const r = rows.get(g.id)
        return s && r ? [{ ...g, ...s.outline(now), addedAt: r.addedAt }] : []
      })
    },

    list(): TorrentSnapshot[] {
      return inOrder()
        .filter((r) => sessions.has(r.id))
        .map((r) => engine.get(r.id))
    },

    peers(id: string): PeerInfo[] {
      const s = sessions.get(id)
      if (!s) throw new AppError('not-found', 'That torrent isn’t in the list any more.')
      return s.peers()
    },

    /** The `.torrent` (or the magnet's metadata once known), for the files' paths and pieces. */
    metainfo: (id: string) => sessions.get(id)?.metainfo() ?? null,

    /** Whether the engine can reach peers now: `status().up`, without the totals. */
    up: () => sockets.up(),

    /** The port peers reach, and what keeps it from listening: `status()` without the totals. */
    port: () => port,
    problem: () => problem,

    status(): EngineStatus {
      let downRate = 0
      let upRate = 0
      // the rates alone: a full stats per torrent here made the downloads list, which asks this
      // for every torrent, square in the torrents (HT-180)
      const now = Date.now()
      for (const s of sessions.values()) {
        const r = s.rates(now)
        downRate += r.down
        upRate += r.up
      }
      return {
        up: sockets.up(),
        port,
        listening: stacks.some((st) => st.server?.listening),
        binding: sockets.binding(),
        problem,
        downRate,
        upRate,
        dhtNodes: stacks.reduce((n, st) => n + (st.dht?.nodes() ?? 0), 0),
        connections: connections(),
        portMapping: mapper.status(),
        blocklistRanges: blocklist.size,
      }
    },

    /** Writes what changed since the last save, as the timer does every RESUME_EVERY_MS. */
    save: () => persistChanged(),

    /**
     * Shutdown (parent plan, The server process): resume data for every torrent, `stopped` to the
     * trackers within a short deadline, then every socket closed.
     */
    async close() {
      if (closing) return
      closing = true
      if (resumeTimer) clearInterval(resumeTimer)
      if (changeTimer) clearTimeout(changeTimer)
      await mapper.stop()
      await saving
      await persistAll()
      await Promise.all([...sessions.values()].map((s) => s.close(true).catch(() => {})))
      await goOffline()
      sockets.rebind(null)
      down.flush()
      up.flush()
    },
  }
  return engine
}
