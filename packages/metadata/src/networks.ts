// SPDX-License-Identifier: AGPL-3.0-only
// Every TV network TMDB has, for Discover's Network search (HT-152, ADR 0072; the owner's change 2
// of 2026-12-02). TMDB has no API that lists or searches networks
// ([Network › Details](https://developer.themoviedb.org/reference/network-details) answers one), so
// they come from its daily network export
// ([Daily ID exports](https://developer.themoviedb.org/docs/daily-id-exports)):
// - `https://files.tmdb.org/p/exports/tv_network_ids_MM_DD_YYYY.json.gz`: "These files themselves
//   are not a valid JSON object. Instead, each line is", so the file is gunzipped with `node:zlib`
//   and read a line at a time. The page lists no fields; one file read on 2026-12-02 had
//   `{"id":…,"name":…}` on every one of its 5,816 lines and nothing more (the owner's answer 12), so
//   there's no country to keep;
// - "The export job runs every day starting at around 7:00 AM UTC, and all files are available by
//   8:00 AM UTC": today's file is asked for once it's past 08:00 UTC, else yesterday's;
// - "These files are only made available for 3 months": a day without a file steps back, at most a
//   week. files.tmdb.org answers a missing file with 403 (S3's way, seen on 2026-12-02), not 404, so
//   either steps back;
// - "There is currently no authentication on these files": no key is sent, and the job needs none.
//
// `metadata.networks` reads the file weekly. One transaction writes it: each network upserted by
// id, those gone from the file removed, the file's day kept in settings. The same file twice leaves
// the same table, so the job is safe to repeat (ADR 0022). A failure is logged and waits for the
// next run; the table keeps what it had. So does a file holding under half the table's networks
// (`KEEP_SHARE`): a short but valid file would otherwise empty the search for a week.
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { AppError, type Clock, type Fetch, type Logger } from '@highsea-tv/core'
import { type Db, readSetting, schema, writeSetting } from '@highsea-tv/db'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'

const { tmdbNetworks, showMetadata, mediaItems } = schema

export const EXPORTS_BASE = 'https://files.tmdb.org/p/exports/'
/** The settings row the job keeps its last file in. */
export const NETWORKS_KEY = 'metadata.networks'
/** The export is ready by this hour, UTC. */
export const EXPORT_READY_HOUR_UTC = 8
/** The most days the job steps back looking for a file. */
export const EXPORT_DAYS_BACK = 7
/** The most networks a search answers. */
export const NETWORK_RESULTS = 20
/** A file with fewer networks than this share of the table's is kept out, for the next run. */
export const KEEP_SHARE = 0.5
/** The most bytes of the gzipped file read: one is about 54 KB (2026-12-02). */
export const EXPORT_MAX_BYTES = 16 * 1024 * 1024

const gunzipped = promisify(gunzip)

/** One line of the export: the fields it was read to have (the owner's answer 12). */
export const NetworkLine = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1),
})

export type Network = { id: number; name: string }
/** Where a search answered from: the export's table, or the cached shows before it's read. */
export type NetworkSource = 'tmdb' | 'library'

type State = { file: string | null; count: number; fetchedAt: number }

/** Case and accents folded, as the people search and the palette fold. */
export const fold = (v: string) =>
  v
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** The export's file for a day (`YYYY-MM-DD`): `tv_network_ids_MM_DD_YYYY.json.gz`. */
export function exportUrl(day: string): string {
  const [y, m, d] = day.split('-')
  return `${EXPORTS_BASE}tv_network_ids_${m}_${d}_${y}.json.gz`
}

/** The newest file's day: today in UTC once it's past 08:00 UTC, else yesterday. */
export function newestExportDay(now: number): string {
  const at = new Date(now)
  const ready = at.getUTCHours() >= EXPORT_READY_HOUR_UTC
  return new Date(now - (ready ? 0 : 86_400_000)).toISOString().slice(0, 10)
}

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

export type NetworksDeps = { db: Db; fetch: Fetch; clock: Clock; logger: Logger }

export function createNetworks({ db, fetch, clock, logger }: NetworksDeps) {
  const log = logger.child('networks')

  /** The newest file there is, stepping back a day on a missing one; null after a week of none. */
  async function download(): Promise<{ day: string; res: Response } | null> {
    let day = newestExportDay(clock.now())
    for (let i = 0; i < EXPORT_DAYS_BACK; i++, day = dayBefore(day)) {
      const res = await fetch(exportUrl(day), { signal: AbortSignal.timeout(120_000) })
      if (res.ok && res.body) return { day, res }
      await res.body?.cancel()
      if (res.status !== 404 && res.status !== 403)
        throw new AppError('unavailable', `TMDB’s network export answered ${res.status}.`, {
          reason: 'tmdb-export',
        })
    }
    return null
  }

  /**
   * Each network in the file once, and how many lines didn't parse. The body is read whole (the
   * file is about 54 KB) and gunzipped with zlib's callback API, promisified as Node's zlib docs
   * show (https://nodejs.org/api/zlib.html#zlib), so a body that drops midway, the timeout firing
   * during it, or a corrupt file each rejects into the job's own handling. A stream `.pipe()` into
   * gunzip doesn't forward the source's errors (https://nodejs.org/api/stream.html#readablepipedestination-options:
   * "if the Readable stream emits an error during processing, the Writable destination is not
   * closed automatically"), and an `'error'` with no listener is thrown
   * (https://nodejs.org/api/events.html#error-events), so that crashed the process
   * (the coordinator's review of 2026-12-02).
   */
  async function read(res: Response) {
    const body = Buffer.from(await res.arrayBuffer())
    if (body.byteLength > EXPORT_MAX_BYTES)
      throw new AppError('unavailable', 'TMDB’s network export is larger than expected.', {
        reason: 'tmdb-export',
      })
    const text = (await gunzipped(body)).toString('utf8')
    const networks = new Map<number, Network>()
    let skipped = 0
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      let parsed: z.ZodSafeParseResult<Network>
      try {
        parsed = NetworkLine.safeParse(JSON.parse(line))
      } catch {
        skipped++
        continue
      }
      if (parsed.success) networks.set(parsed.data.id, parsed.data)
      else skipped++
    }
    return { networks, skipped }
  }

  /** Writes the file's networks in one transaction: upserted, the gone removed, the day kept. */
  function write(day: string, networks: Map<number, Network>) {
    const now = clock.now()
    return db.transaction((tx) => {
      const had = tx.select({ id: tmdbNetworks.id }).from(tmdbNetworks).all()
      const gone = had.map((r) => r.id).filter((id) => !networks.has(id))
      for (let i = 0; i < gone.length; i += 500)
        tx.delete(tmdbNetworks)
          .where(inArray(tmdbNetworks.id, gone.slice(i, i + 500)))
          .run()
      for (const n of networks.values()) {
        const row = { id: n.id, name: n.name, searchName: fold(n.name) }
        tx.insert(tmdbNetworks)
          .values(row)
          .onConflictDoUpdate({
            target: tmdbNetworks.id,
            set: { name: row.name, searchName: row.searchName },
          })
          .run()
      }
      writeSetting<State>(
        tx as unknown as Db,
        NETWORKS_KEY,
        { file: day, count: networks.size, fetchedAt: now },
        now,
      )
      return gone.length
    })
  }

  /**
   * The weekly job: the newest export into `tmdb_networks`. Returns what it did; a failure throws
   * for the queue's log and retry, and the table keeps what it had.
   */
  async function run() {
    const found = await download()
    if (!found) {
      log.warn('no TMDB network export in the last week')
      return { file: null, networks: 0, skipped: 0, removed: 0, kept: true }
    }
    const { networks, skipped } = await read(found.res)
    const had = db.select({ n: sql<number>`count(*)` }).from(tmdbNetworks).get()?.n ?? 0
    if (!networks.size || networks.size < had * KEEP_SHARE) {
      log.warn('TMDB’s network export is far shorter than the table; the table is kept', {
        file: found.day,
        networks: networks.size,
        table: had,
      })
      return { file: found.day, networks: networks.size, skipped, removed: 0, kept: true }
    }
    const removed = write(found.day, networks)
    if (skipped) log.warn('lines of TMDB’s network export skipped', { file: found.day, skipped })
    log.info('TMDB networks read', { file: found.day, networks: networks.size, removed })
    return { file: found.day, networks: networks.size, skipped, removed, kept: false }
  }

  const state = () => readSetting<State>(db, NETWORKS_KEY, { file: null, count: 0, fetchedAt: 0 })

  /** Whether the export has been read into the table yet. */
  const loaded = () => !!db.select({ id: tmdbNetworks.id }).from(tmdbNetworks).limit(1).get()

  /**
   * The networks the cached shows name, by id: the library's shows' first. Before the first
   * download the search answers from these (the owner's answer 13); after it, they rank first.
   * Reading them parses every cached show, so they're kept until the cached shows or the library's
   * shows change, told by a stamp of counts, sums and the newest fetch: indexed aggregates, no JSON
   * read (the coordinator's review of 2026-12-02: not a parse per keystroke).
   */
  let kept: { stamp: string; all: Map<number, Network>; ofLibrary: Set<number> } | null = null
  function cachedNetworks() {
    const meta = db
      .select({
        n: sql<number>`count(*)`,
        ids: sql<number>`coalesce(sum(${showMetadata.tmdbId}), 0)`,
        at: sql<number>`coalesce(max(${showMetadata.fetchedAt}), 0)`,
      })
      .from(showMetadata)
      .get()
    const shows = db
      .select({
        n: sql<number>`count(*)`,
        ids: sql<number>`coalesce(sum(${mediaItems.tmdbId}), 0)`,
      })
      .from(mediaItems)
      .where(eq(mediaItems.type, 'show'))
      .get()
    const stamp = `${meta?.n}:${meta?.ids}:${meta?.at}:${shows?.n}:${shows?.ids}`
    if (kept?.stamp === stamp) return kept
    const rows = db
      .select({ id: showMetadata.tmdbId, data: showMetadata.data })
      .from(showMetadata)
      .all()
    const library = new Set(
      db
        .select({ id: mediaItems.tmdbId })
        .from(mediaItems)
        .where(eq(mediaItems.type, 'show'))
        .all()
        .map((r) => r.id),
    )
    const all = new Map<number, Network>()
    const ofLibrary = new Set<number>()
    for (const r of rows) {
      const networks = (r.data as { networks?: { id: number; name: string }[] }).networks ?? []
      for (const n of networks) {
        if (!n?.id || !n.name) continue
        all.set(n.id, { id: n.id, name: n.name })
        if (library.has(r.id)) ofLibrary.add(n.id)
      }
    }
    kept = { stamp, all, ofLibrary }
    return kept
  }

  /**
   * Up to 20 networks for a query, as the palette ranks: a name that starts with the query at a
   * word first, then one that has it anywhere; within each, the library's shows' networks first,
   * then by name. An empty query lists the library's networks first, then any. Before the export
   * has been read, it answers from the networks the cached shows name, and says so.
   */
  function search(query: string): { items: Network[]; source: NetworkSource } {
    const q = fold(query.trim())
    const cached = cachedNetworks()
    const source: NetworkSource = loaded() ? 'tmdb' : 'library'
    let candidates: Network[]
    if (source === 'tmdb') {
      const words = q
        ? db
            .select({ id: tmdbNetworks.id, name: tmdbNetworks.name })
            .from(tmdbNetworks)
            // instr, not LIKE: the query's own % and _ match themselves
            .where(sql`instr(${tmdbNetworks.searchName}, ${q}) > 0`)
            .orderBy(asc(tmdbNetworks.name))
            .all()
        : [
            ...(cached.ofLibrary.size
              ? db
                  .select({ id: tmdbNetworks.id, name: tmdbNetworks.name })
                  .from(tmdbNetworks)
                  .where(inArray(tmdbNetworks.id, [...cached.ofLibrary]))
                  .all()
              : []),
            ...db
              .select({ id: tmdbNetworks.id, name: tmdbNetworks.name })
              .from(tmdbNetworks)
              .orderBy(asc(tmdbNetworks.name))
              .limit(NETWORK_RESULTS)
              .all(),
          ]
      candidates = words
    } else {
      candidates = [...cached.all.values()].filter((n) => !q || fold(n.name).includes(q))
    }
    const rank = (n: Network) => {
      const name = fold(n.name)
      const atWord =
        !q || name.startsWith(q) || name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))
      return (atWord ? 0 : 2) + (cached.ofLibrary.has(n.id) ? 0 : 1)
    }
    const seen = new Set<number>()
    const items = candidates
      .filter((n) => !seen.has(n.id) && seen.add(n.id))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.id - b.id)
      .slice(0, NETWORK_RESULTS)
    return { items, source }
  }

  /** One network by id, so a chip carried in the address is named; null when none has it. */
  function byId(id: number): { items: Network[]; source: NetworkSource } {
    const source: NetworkSource = loaded() ? 'tmdb' : 'library'
    const row =
      source === 'tmdb'
        ? db
            .select({ id: tmdbNetworks.id, name: tmdbNetworks.name })
            .from(tmdbNetworks)
            .where(eq(tmdbNetworks.id, id))
            .get()
        : cachedNetworks().all.get(id)
    return { items: row ? [row] : [], source }
  }

  return { run, search, byId, loaded, state }
}

export type Networks = ReturnType<typeof createNetworks>
