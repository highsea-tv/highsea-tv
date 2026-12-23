// SPDX-License-Identifier: AGPL-3.0-only
// The indexers service: the owner's installed indexers, each made from a catalog definition and
// its settings; testing, health, stats and interactive search (ADR 0033, ADR 0035).
import { AppError, iso, newId } from '@highsea-tv/core'
import { schema } from '@highsea-tv/db'
import {
  categoryName,
  type Definition,
  ENGINE_VERSION,
  protocolOf,
  type SettingField,
} from '@highsea-tv/schemas/indexers'
import { and, asc, eq, gt } from 'drizzle-orm'
import { z } from 'zod'
import {
  hostOf,
  NoAddressReached,
  onEachAddress,
  ordered,
  overAddresses,
  type Skipped,
} from './addresses.ts'
import { passingFetch } from './challenge/fetch.ts'
import {
  type DefinitionSource,
  HEALTH_TOPIC,
  INDEXERS_TOPIC,
  type IndexersDeps,
  type SourceDefinition,
  type SourceStatus,
} from './context.ts'
import {
  addressesOf,
  baseUrlOf,
  cookieOf,
  type RunContext,
  type RunResult,
  readDetails,
  runSearch,
  type SearchQuery,
  signInTo,
} from './engine.ts'
import {
  createEpisodeSearch,
  type EpisodeReleaseView,
  type EpisodeScope,
  type ShowRssTarget,
  type ShowSearchInput,
} from './episode-search.ts'
import type { Caps } from './feed.ts'
import { type Fetched, fetchRelease } from './grab.ts'
import {
  createHealth,
  type Health,
  healthOf,
  type IndexerStats,
  isResting,
  summarize,
} from './health.ts'
import { IndexerError, redact } from './http.ts'
import { indexerT } from './messages.ts'
import { createRateLimiter } from './rate-limit.ts'
import { readsDetails } from './scrape.ts'
import {
  createSearch,
  type ReleaseView,
  type RssResult,
  type RssTarget,
  type SearchInput,
} from './search.ts'
import {
  migrateSettings,
  openSettings,
  prepareSettings,
  type SettingsView,
  type StoredSettings,
  secretsOf,
  viewSettings,
} from './settings.ts'

const { indexers, releases: releasesTable } = schema

export const DEFAULT_PRIORITY = 25
/** Each indexer's time to answer a search (owner's answer 7). */
export const SEARCH_TIMEOUT_MS = 30_000
/**
 * How much longer a search may take while it waits on its site's browser check (HT-142): the
 * search's own 30 seconds stop for that wait, which the solver bounds itself (two launches of up to
 * 15 seconds, a solve of up to 60, and maybe another site's solve ahead in its queue), and this
 * keeps a bound over the whole so nothing waits for ever.
 */
export const BROWSER_CHECK_ALLOWANCE_MS = 150_000
/** Capabilities change rarely; a day keeps a search to one request. */
const CAPS_TTL_MS = 24 * 60 * 60 * 1000
export const INDEXERS_PRUNE_JOB = 'indexers.prune'

export type IndexerView = {
  id: string
  definitionId: string
  name: string
  privacy: Definition['privacy'] | null
  kind: Definition['kind'] | null
  protocol: 'torrent' | 'usenet' | null
  enabled: boolean
  /** 1 to 50, lower first. */
  priority: number
  health: Health
  backoffUntil: string | null
  failingSince: string | null
  lastError: string | null
  /** A new definition version needs a setting, or the definition went away. */
  needsAttention: boolean
  /** The definition is gone from every catalog. */
  missing: boolean
  /** The definition comes from `/config/definitions`. */
  local: boolean
  definitionVersion: string
  logo: string | null
  settings: SettingsView
  stats: IndexerStats
  /** Seeding rules from this indexer; null fields use the global default. */
  seeding: { ratio: number | null; minutes: number | null; minMinutes: number | null }
  /** Tag ids (checkpoint 8c): used only for movies sharing one; empty for every movie. */
  tags: string[]
  addedAt: string
  /** What its catalog says of the definition's upkeep, a retired one's included; absent: nothing. */
  check?: DefinitionCheck
  /** Where its site's browser check stands (ADR 0071); absent when the site shows none. */
  browserCheck?: BrowserCheck
  /**
   * The one address the owner chose from its definition's (ADR 0033, 2026-12-02), which turns the
   * fallback off for it; null for Automatic. Absent when the definition offers no choice
   * (`choiceOf`).
   */
  address?: string | null
  /** Where it last answered since the server started; null before. Absent with `address`. */
  answeredAt?: string | null
}

/** Where an indexer's browser check stands (@highsea-tv/api-contract's `BROWSER_CHECK_STATES`). */
export type BrowserCheck = 'solving' | 'cleared' | 'refused' | 'captcha' | 'off'

/** A definition's upkeep as A9 reads it (ADR 0069): the catalog's status, less its name. */
export type DefinitionCheck = SourceStatus

/**
 * What A9 is told of a definition's upkeep: nothing for a local one, nor a private one (the weekly
 * check skips them, so its silence would read as "not checked yet"), nor one its catalog says
 * nothing about (a bundle built before stages).
 */
export function checkOf(
  loaded: Pick<SourceDefinition, 'definition' | 'origin' | 'status'> | null,
  status: SourceStatus | null | undefined,
): DefinitionCheck | null {
  if (loaded && (loaded.origin === 'local' || loaded.definition.privacy === 'private')) return null
  if (!status) return null
  const { stage, status: s, since, note, checked, result, verified } = status
  return { stage, status: s, since, note, checked, result, verified }
}

export type CatalogEntry = {
  id: string
  version: string
  name: string
  description: string
  privacy: Definition['privacy']
  language: string
  kind: Definition['kind']
  protocol: 'torrent' | 'usenet'
  categories: string[]
  settings: SettingField[]
  source: Definition['source']
  license: string
  minEngineVersion: string
  starter: boolean
  links: string[]
  logo: string | null
  local: boolean
  origin: string
  /** How many installed indexers use it. */
  installed: number
  /** What its catalog says of its upkeep; absent: nothing. */
  check?: DefinitionCheck
  /** The site asks browsers to pass a check first (the definition's `challenge`, engine 1.6). */
  browserCheck?: boolean
  /** The addresses the owner can choose between in Edit (`choiceOf`); absent: no choice. */
  addresses?: string[]
}

export type TestResult = { ok: boolean; message: string; latencyMs: number }

/** A grabbed release, fetched: what the download client is handed. */
export type GrabbedRelease<V extends ReleaseView = ReleaseView> = {
  release: V
  source: Fetched
  /** The indexer's seeding rules; null where it uses the global default. */
  seeding: { ratio: number | null; minutes: number | null; minMinutes: number | null }
}

export type IndexerPatch = {
  name?: string
  enabled?: boolean
  priority?: number
  settings?: Record<string, unknown>
  /** Its own seeding rules; a null field falls back to Settings › Download client's. */
  seeding?: { ratio: number | null; minutes: number | null; minMinutes: number | null }
  /** Tag ids (checkpoint 8c), checked by the caller: empty serves every movie. */
  tags?: string[]
  /** One of the definition's addresses (`choiceOf`) to use alone, or null for Automatic. */
  address?: string | null
}

/**
 * The addresses an owner can choose between for a definition (ADR 0033, 2026-12-02): its `links`,
 * in order, when it lists more than one. None for a generic definition, whose one address is a
 * setting the owner typed, nor a Local one, written by the owner and kept to its first address.
 */
export function choiceOf(
  loaded: Pick<SourceDefinition, 'definition' | 'origin'> | null | undefined,
): string[] | null {
  if (!loaded || loaded.origin === 'local' || loaded.definition.baseUrl) return null
  const all = addressesOf(loaded.definition, {})
  return all.length > 1 ? all : null
}

type Row = typeof indexers.$inferSelect

function checkPriority(priority: number) {
  if (!Number.isInteger(priority) || priority < 1 || priority > 50)
    throw new AppError('invalid', 'Priority is a whole number from 1 to 50.', { field: 'priority' })
}

function checkName(name: string) {
  if (!name.trim() || name.trim().length > 60)
    throw new AppError('invalid', 'Give the indexer a name of up to 60 characters.', {
      field: 'name',
    })
}

/**
 * A search's limit (HT-142). Its own `ms` covers the indexer's requests and their retries, and it
 * stops while the search waits on the browser (`browserTime`): the solver bounds a solve itself, and
 * a first solve after a start, its browser launched, took 29 seconds on the owner's NAS. `ms +
 * extraMs` bounds the whole, the wait included, and says the check took too long.
 */
function searchTimer(ms: number, extraMs: number) {
  let fail: (e: IndexerError) => void = () => {}
  const expired = new Promise<never>((_, reject) => {
    fail = reject
  })
  const ownTimeout = () =>
    fail(
      new IndexerError(
        'timeout',
        `The indexer didn’t answer within ${Math.round(ms / 1000)} seconds.`,
      ),
    )
  let done = false
  let left = ms
  let since = Date.now()
  let own: ReturnType<typeof setTimeout> | undefined = setTimeout(ownTimeout, ms)
  /** How many waits on the browser are open: a search's requests can run side by side. */
  let waiting = 0
  const overall = setTimeout(
    () =>
      fail(
        new IndexerError(
          'timeout',
          indexerT('challenge.tooLong', { seconds: Math.round((ms + extraMs) / 1000) }),
        ),
      ),
    ms + extraMs,
  )
  return {
    expired,
    async browserTime<T>(work: () => Promise<T>): Promise<T> {
      if (waiting++ === 0 && own) {
        clearTimeout(own)
        own = undefined
        left -= Date.now() - since
      }
      try {
        return await work()
      } finally {
        if (--waiting === 0 && !done) {
          since = Date.now()
          own = setTimeout(ownTimeout, Math.max(0, left))
        }
      }
    },
    clear() {
      done = true
      clearTimeout(own)
      clearTimeout(overall)
    },
  }
}

export function createIndexers(deps: IndexersDeps) {
  const { db, clock, events, sealer } = deps
  const logger = deps.logger.child('indexers')
  const source: DefinitionSource = deps.definitions
  const random = deps.random ?? Math.random
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const timeoutMs = deps.timeoutMs ?? SEARCH_TIMEOUT_MS
  const allowanceMs = deps.browserCheckAllowanceMs ?? BROWSER_CHECK_ALLOWANCE_MS
  const health = createHealth(db, random)
  const limiter = createRateLimiter(clock, sleep)
  const capsCache = new Map<string, { caps: Caps; version: string; at: number }>()
  /**
   * Where each indexer last answered, when its definition lists several addresses (ADR 0033,
   * 2026-12-02): the next search or grab starts there. Kept in memory until the next restart, so a
   * site's default address is tried first again after one.
   */
  const answeredAt = new Map<string, string>()

  /**
   * The addresses to try for an indexer, where it last answered first. A Local definition, written
   * by the owner, and a generic one, whose address the owner typed, have their one address only.
   */
  function addressesFor(key: string, def: Definition, opened: RunContext['settings']): string[] {
    const chosen = chosenOf(key, def)
    if (chosen) return [chosen.address]
    const local = source.definition(def.id)?.origin === 'local'
    const all = local ? [baseUrlOf(def, opened)] : addressesOf(def, opened)
    return ordered(all, answeredAt.get(key))
  }

  /**
   * The one address the owner chose for an installed indexer (ADR 0033, 2026-12-02), and how many
   * of its definition's others it leaves untried; null on Automatic, before it's installed, or once
   * the definition no longer lists it (`reconcile` then puts it back on Automatic).
   */
  function chosenOf(key: string, def: Definition): { address: string; others: number } | null {
    const address = row(key)?.address
    if (!address) return null
    const choice = choiceOf(source.definition(def.id))
    return choice?.includes(address) ? { address, others: choice.length - 1 } : null
  }

  /**
   * A chosen address that couldn't be reached says it's the only one used, so the owner knows
   * highsea didn't try the others (the owner's answer 4 of 2026-12-02); any other failure as it is.
   */
  function onlyChosen(err: IndexerError, chosen: { address: string; others: number } | null) {
    if (!chosen || !err.unreachable) return err
    const words = {
      host: hostOf(chosen.address),
      code: err.unreachable.code,
      others: chosen.others,
    }
    return new IndexerError(
      'unavailable',
      indexerT(
        err.unreachable.here ? 'addresses.chosenUnreachedHere' : 'addresses.chosenUnreached',
        words,
      ),
      err.retryAfterMs,
      null,
      err.unreachable,
    )
  }

  /** Says in the log which addresses were skipped and why, and which answered; keeps the latter. */
  function noteAddresses(
    key: string,
    indexer: string,
    skipped: Skipped[],
    answered: string | null,
  ) {
    for (const s of skipped)
      logger.warn('an indexer’s address couldn’t be reached', {
        indexer,
        address: s.host,
        code: s.code,
      })
    if (!answered) return
    if (skipped.length)
      logger.info('an indexer answered at another of its addresses', {
        indexer,
        address: hostOf(answered),
      })
    answeredAt.set(key, answered)
  }
  /** An indexer's fetch: through the solver where the server has one, a solve counting as a request. */
  const browserChecks = () => deps.browserChecks?.() ?? true
  const fetchFor = (
    beforeSolve: () => Promise<void>,
    id?: string,
    browserTime?: <T>(work: () => Promise<T>) => Promise<T>,
  ) =>
    deps.solver
      ? passingFetch({
          fetch: deps.fetch,
          solver: deps.solver,
          enabled: browserChecks,
          ...(browserTime ? { browserTime } : {}),
          beforeSolve: async () => {
            await beforeSolve()
            // A9 says it's passing the check now (its Browser check state)
            if (id) emit([id], false)
          },
        })
      : deps.fetch

  /**
   * Where an indexer's browser check stands (A9's Browser check, indexer-challenges.md › What the
   * admin shows), or null for a site that shows none: its definition says it has one (engine 1.6),
   * or its last failure was one. Off when the owner turned browser checks off; then passing one
   * now, a captcha, refused, and a clearance held, in that order.
   */
  function browserCheckOf(
    def: Definition | null,
    stored: StoredSettings,
    status: { challenge: 'page' | 'captcha' | 'block' | null; failures: number } | undefined,
  ): BrowserCheck | null {
    const failed = status && status.failures > 0 ? status.challenge : null
    if (!def?.challenge && !failed) return null
    if (!browserChecks()) return 'off'
    let origin: string | null = null
    try {
      origin = new URL(
        baseUrlOf(def as Definition, openSettings(def as Definition, stored, sealer)),
      ).origin
    } catch {}
    const now = origin && deps.solver ? deps.solver.status(origin) : null
    if (now === 'solving') return 'solving'
    if (failed === 'captcha') return 'captcha'
    if (failed) return 'refused'
    return now
  }

  const rows = () =>
    db.select().from(indexers).orderBy(asc(indexers.priority), asc(indexers.name)).all()
  const row = (id: string) => db.select().from(indexers).where(eq(indexers.id, id)).get()
  const required = (id: string): Row => {
    const r = row(id)
    if (!r) throw new AppError('not-found', 'That indexer isn’t installed.')
    return r
  }
  const definitionOf = (r: Pick<Row, 'definitionId'>) => source.definition(r.definitionId)

  function emit(ids: string[], healthChanged: boolean) {
    events.emit({ topic: INDEXERS_TOPIC, ids })
    if (healthChanged) events.emit({ topic: HEALTH_TOPIC })
  }

  function view(r: Row, stats = health.stats(clock.now()), status = health.get(r.id)): IndexerView {
    const loaded = definitionOf(r)
    const def = loaded?.definition ?? null
    const now = clock.now()
    // a retired definition is gone from definitions(); its catalog still says why
    const check = checkOf(
      loaded,
      loaded ? loaded.status : (source.statusOf?.(r.definitionId) ?? null),
    )
    const browserCheck = browserCheckOf(def, r.settings as StoredSettings, status)
    const choice = choiceOf(loaded)
    return {
      id: r.id,
      definitionId: r.definitionId,
      name: r.name,
      privacy: def?.privacy ?? null,
      kind: def?.kind ?? null,
      protocol: def ? protocolOf(def) : null,
      enabled: r.enabled,
      priority: r.priority,
      health: healthOf(status, r.enabled, now),
      backoffUntil:
        status?.backoffUntil && status.backoffUntil > now ? iso(status.backoffUntil) : null,
      failingSince: status?.failingSince ? iso(status.failingSince) : null,
      lastError: status?.lastError ?? null,
      needsAttention: r.needsAttention,
      missing: !def,
      local: loaded?.origin === 'local',
      definitionVersion: r.definitionVersion,
      logo: loaded?.logo ?? null,
      settings: viewSettings(def, r.settings as StoredSettings),
      stats: summarize(stats.get(r.id)),
      seeding: { ratio: r.seedRatio, minutes: r.seedMinutes, minMinutes: r.minSeedMinutes },
      tags: r.tags,
      addedAt: iso(r.addedAt),
      ...(check ? { check } : {}),
      ...(browserCheck ? { browserCheck } : {}),
      ...(choice
        ? {
            address: r.address && choice.includes(r.address) ? r.address : null,
            answeredAt: answeredAt.get(r.id) ?? null,
          }
        : {}),
    }
  }

  /** One run against an indexer, recording health and stats when it's installed. */
  async function run(
    key: string,
    def: Definition,
    stored: StoredSettings,
    query: SearchQuery,
    record: { id: string; session: string | null } | null,
  ): Promise<RunResult> {
    const opened = openSettings(def, stored, sealer)
    const secrets = secretsOf(def, opened)
    const cached = record ? capsCache.get(record.id) : undefined
    const caps =
      cached && cached.version === def.version && clock.now() - cached.at < CAPS_TTL_MS
        ? cached.caps
        : null
    const before = record ? health.get(record.id) : undefined
    const timer = searchTimer(timeoutMs, allowanceMs)
    const who = record?.id ?? key
    const chosen = chosenOf(key, def)
    try {
      const result = await Promise.race([
        runSearch(
          {
            definition: def,
            settings: opened,
            addresses: addressesFor(key, def, opened),
            session: record?.session ?? null,
            caps,
            fetch: fetchFor(
              () => limiter.acquire(key, def.rateLimit),
              record?.id,
              timer.browserTime,
            ),
            timeoutMs,
            now: clock.now,
            beforeRequest: () => limiter.acquire(key, def.rateLimit),
          },
          query,
        ),
        timer.expired,
      ])
      noteAddresses(key, who, result.skipped, result.address)
      if (record) {
        if (result.caps)
          capsCache.set(record.id, { caps: result.caps, version: def.version, at: clock.now() })
        health.success(
          record.id,
          clock.now(),
          result.ms,
          result.session ? sealer.seal(result.session) : undefined,
        )
        const after = health.get(record.id)
        emit(
          [record.id],
          healthOf(before, true, clock.now()) !== healthOf(after, true, clock.now()),
        )
      }
      return result
    } catch (e) {
      const err = onlyChosen(
        e instanceof IndexerError
          ? e
          : new IndexerError(
              'parse',
              `The indexer’s answer couldn’t be read: ${(e as Error).message}`,
            ),
        chosen,
      )
      if (e instanceof NoAddressReached) noteAddresses(key, who, e.tried, null)
      const message = redact(err.message, secrets)
      if (record) {
        health.failure(
          record.id,
          clock.now(),
          err.kind,
          message,
          err.retryAfterMs,
          err.atOnce,
          err.challenge,
        )
        const after = health.get(record.id)
        emit(
          [record.id],
          healthOf(before, true, clock.now()) !== healthOf(after, true, clock.now()),
        )
        logger.warn('an indexer failed', { indexer: record.id, kind: err.kind, error: message })
      }
      throw new IndexerError(err.kind, message, err.retryAfterMs)
    } finally {
      timer.clear()
    }
  }

  async function test(
    def: Definition,
    stored: StoredSettings,
    record: { id: string; session: string | null } | null,
    name: string,
  ): Promise<TestResult> {
    const started = clock.now()
    const wall = Date.now()
    try {
      const result = await run(
        record?.id ?? `definition:${def.id}`,
        def,
        stored,
        { keywords: def.test.keywords },
        record,
      )
      const n = result.releases.length
      return {
        ok: true,
        message:
          n === 0
            ? `Connected to ${name}. The test search found nothing, which can be normal for a quiet indexer.`
            : `Connected to ${name}. The test search found ${n} ${n === 1 ? 'release' : 'releases'}.`,
        latencyMs: Math.max(clock.now() - started, Date.now() - wall, result.ms),
      }
    } catch (e) {
      // an installed indexer's failure is logged by `run`; an add's test (HT-140 had nothing to go on)
      if (!record)
        logger.warn('an indexer’s test failed', {
          definition: def.id,
          kind: e instanceof IndexerError ? e.kind : 'parse',
          error: (e as Error).message,
          ms: Math.max(clock.now() - started, Date.now() - wall),
        })
      return {
        ok: false,
        message: (e as Error).message,
        latencyMs: Math.max(clock.now() - started, Date.now() - wall),
      }
    }
  }

  function uniqueName(name: string): string {
    const taken = new Set(rows().map((r) => r.name))
    if (!taken.has(name)) return name
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
  }

  /** Carries every indexer to its definition's current version. Safe to repeat. */
  function reconcile(): string[] {
    const changed: string[] = []
    for (const r of rows()) {
      const loaded = definitionOf(r)
      const def = loaded?.definition
      // a catalog update that drops the address the owner chose puts the indexer back on Automatic
      if (loaded && r.address && !choiceOf(loaded)?.includes(r.address)) {
        db.update(indexers)
          .set({ address: null, updatedAt: clock.now() })
          .where(eq(indexers.id, r.id))
          .run()
        health.reset(r.id)
        capsCache.delete(r.id)
        answeredAt.delete(r.id)
        changed.push(r.id)
        logger.info(
          'an indexer’s chosen address is gone from its definition, so it’s on Automatic',
          {
            indexer: r.id,
            address: hostOf(r.address),
          },
        )
      }
      if (!def) {
        if (!r.needsAttention) {
          db.update(indexers)
            .set({ needsAttention: true, updatedAt: clock.now() })
            .where(eq(indexers.id, r.id))
            .run()
          changed.push(r.id)
        }
        continue
      }
      if (def.version === r.definitionVersion && !r.needsAttention) continue
      const { settings, needsAttention } = migrateSettings(
        def,
        r.settings as StoredSettings,
        sealer,
      )
      if (def.version === r.definitionVersion && needsAttention === r.needsAttention) continue
      if (!changed.includes(r.id)) changed.push(r.id)
      db.update(indexers)
        .set({ settings, needsAttention, definitionVersion: def.version, updatedAt: clock.now() })
        .where(eq(indexers.id, r.id))
        .run()
      capsCache.delete(r.id)
      logger.info('an indexer moved to a new definition version', {
        indexer: r.id,
        from: r.definitionVersion,
        to: def.version,
        needsAttention,
      })
    }
    if (changed.length) emit(changed, true)
    return changed
  }

  const searchDeps = {
    db,
    clock,
    logger,
    candidates: () => {
      const now = clock.now()
      const out: { row: Row; definition: Definition; blocked: boolean }[] = []
      for (const r of rows()) {
        if (!r.enabled || r.needsAttention) continue
        const def = definitionOf(r)?.definition
        // Usenet waits for a download client that speaks it (owner's answer 2)
        if (!def || protocolOf(def) !== 'torrent') continue
        const status = health.get(r.id)
        if (isResting(status, now)) continue
        out.push({ row: r, definition: def, blocked: healthOf(status, true, now) === 'failing' })
      }
      return out
    },
    run: (r: Row, def: Definition, query: SearchQuery) =>
      run(r.id, def, r.settings as StoredSettings, query, { id: r.id, session: openSession(r.id) }),
    isFailing: (id: string) => healthOf(health.get(id), true, clock.now()) === 'failing',
  }
  const search = createSearch(searchDeps)
  const episodeSearch = createEpisodeSearch(searchDeps)

  type Link = {
    download: string | null
    magnet: string | null
    infohash: string | null
    /** The release's own page; absent in results cached before engine 1.5. */
    details?: string | null
  }

  /**
   * Fetches a cached release by its indexer: its `.torrent` through the indexer's rate limit and
   * sign-in, or its magnet. A grab counts in the indexer's stats; a failure counts against its
   * health as a search's does.
   */
  async function fetchGrab<V extends ReleaseView>(
    indexerId: string,
    release: V,
    link: Link,
  ): Promise<GrabbedRelease<V>> {
    const r = required(indexerId)
    const loaded = definitionOf(r)
    if (!loaded) throw new AppError('conflict', `${r.name}’s definition is gone from the catalog.`)
    const def = loaded.definition
    const seeding = {
      ratio: r.seedRatio,
      minutes: r.seedMinutes,
      minMinutes: r.minSeedMinutes,
    }
    const done = (source: Fetched): GrabbedRelease<V> => {
      health.grab(r.id, clock.now())
      emit([r.id], false)
      return { release, source, seeding }
    }
    // a site whose search rows carry no magnet or torrent link gives it on each release's own
    // page, read now (engine 1.5) and never during the search
    const byPage = !link.download && !link.magnet && !link.infohash
    if (byPage && !(link.details && readsDetails(def)))
      throw new AppError('conflict', 'That release has nothing to download.')
    const magnetOf = (l: Link) =>
      l.magnet ?? (l.infohash ? `magnet:?xt=urn:btih:${l.infohash.toLowerCase()}` : null)
    if (!byPage && !link.download) return done({ magnet: magnetOf(link) as string })
    const stored = r.settings as StoredSettings
    const opened = openSettings(def, stored, sealer)
    const secrets = secretsOf(def, opened)
    const grabFetch = fetchFor(() => limiter.acquire(r.id, def.rateLimit), r.id)
    const runCtx: RunContext = {
      definition: def,
      settings: opened,
      session: openSession(r.id),
      caps: null,
      fetch: grabFetch,
      timeoutMs,
      now: clock.now,
      beforeRequest: () => limiter.acquire(r.id, def.rateLimit),
    }
    const before = health.get(r.id)
    /** One clock for the whole grab, its page and its `.torrent` alike (`overAddresses`' bound). */
    const since = clock.now()
    /**
     * The `.torrent` from where the search found it, or from the same path on the indexer's next
     * address when that one can't be reached (ADR 0033, 2026-12-02). A form sign-in happens at the
     * address being asked, so it moves with the download; the cookie goes only to that address.
     */
    const fetchTorrent = async (target: string): Promise<Fetched> => {
      const addresses = addressesFor(r.id, def, opened)
      const form = def.login.method === 'form'
      let session = runCtx.session
      const reached = await overAddresses(
        onEachAddress(target, addresses),
        (at) => hostOf(at.url),
        grabFetch,
        async (at, fetch) => {
          const base = at.address ?? (addresses[0] as string)
          const get = (cookie: string | null) =>
            fetchRelease(
              {
                fetch,
                timeoutMs,
                now: clock.now,
                beforeRequest: runCtx.beforeRequest,
                origin: new URL(base).origin,
                cookie,
              },
              at.url,
            )
          if (!form) return get(cookieOf(runCtx))
          const here = { ...runCtx, fetch }
          if (!session) session = await signInTo(here, base)
          try {
            return await get(session)
          } catch (e) {
            // a session that ran out sends the sign-in page: sign in once more, here, and try again
            if (!(e instanceof IndexerError && e.kind === 'auth')) throw e
            session = await signInTo(here, base)
            return await get(session)
          }
        },
        { now: clock.now, ms: timeoutMs, since },
      )
      noteAddresses(r.id, r.id, reached.skipped, reached.item.address)
      if (form && session && session !== runCtx.session)
        health.saveSession(r.id, clock.now(), sealer.seal(session))
      return reached.value
    }
    try {
      runCtx.since = since
      runCtx.addresses = addressesFor(r.id, def, opened)
      let target: Link = link
      if (byPage) {
        const page = await readDetails(runCtx, {
          ...link,
          details: link.details ?? null,
          title: release.title,
        })
        noteAddresses(r.id, r.id, page.skipped, page.address)
        target = page.release
        if (page.session) {
          runCtx.session = page.session
          health.saveSession(r.id, clock.now(), sealer.seal(page.session))
        }
        if (!target.download) return done({ magnet: magnetOf(target) as string })
      }
      const source = await fetchTorrent(target.download as string)
      return done(source)
    } catch (e) {
      const err = onlyChosen(
        e instanceof IndexerError ? e : new IndexerError('parse', (e as Error).message),
        chosenOf(r.id, def),
      )
      if (e instanceof NoAddressReached) noteAddresses(r.id, r.id, e.tried, null)
      const message = redact(err.message, secrets)
      health.failure(
        r.id,
        clock.now(),
        err.kind,
        message,
        err.retryAfterMs,
        err.atOnce,
        err.challenge,
      )
      emit(
        [r.id],
        healthOf(before, true, clock.now()) !== healthOf(health.get(r.id), true, clock.now()),
      )
      logger.warn('a grab failed', { indexer: r.id, kind: err.kind, error: message })
      throw new AppError('unavailable', `${r.name} couldn’t send the release: ${message}`)
    }
  }

  function openSession(id: string): string | null {
    const s = health.get(id)?.session
    if (!s) return null
    try {
      return sealer.open(s)
    } catch {
      return null
    }
  }

  return {
    start() {
      reconcile()
      return source.onDefinitionsChanged(() => reconcile())
    },

    /** Hourly: drops stats past two days and search results past their 30 minutes. */
    defineJobs() {
      deps.jobs.define({
        type: INDEXERS_PRUNE_JOB,
        payload: z.object({}),
        attempts: 2,
        async run() {
          health.prune(clock.now())
          await search.prune()
          await episodeSearch.prune()
        },
      })
    },

    schedule() {
      deps.jobs.schedule(INDEXERS_PRUNE_JOB, 60 * 60 * 1000)
    },

    list(): IndexerView[] {
      const stats = health.stats(clock.now())
      return rows().map((r) => view(r, stats))
    },

    get(id: string): IndexerView {
      return view(required(id))
    },

    /** Whether any enabled indexer can search: the 409 `no-indexers` asks this. */
    hasEnabled(): boolean {
      return rows().some((r) => r.enabled)
    },

    catalog(options: { starter?: boolean } = {}): CatalogEntry[] {
      const counts = new Map<string, number>()
      for (const r of rows()) counts.set(r.definitionId, (counts.get(r.definitionId) ?? 0) + 1)
      return source
        .definitions()
        .filter(
          (d) => !options.starter || (d.definition.starter && d.definition.privacy === 'public'),
        )
        .map((loaded) => {
          const { definition: d, origin, logo } = loaded
          const check = checkOf(loaded, loaded.status)
          const addresses = choiceOf(loaded)
          return {
            id: d.id,
            version: d.version,
            name: d.name,
            description: d.description,
            privacy: d.privacy,
            language: d.language,
            kind: d.kind,
            protocol: protocolOf(d),
            categories: [...new Set(d.categories.map((c) => categoryName(c.standard)))],
            settings: d.settings,
            source: d.source,
            license: d.license,
            minEngineVersion: d.minEngineVersion,
            starter: d.starter,
            links: d.links,
            logo,
            local: origin === 'local',
            origin,
            installed: counts.get(d.id) ?? 0,
            ...(check ? { check } : {}),
            ...(d.challenge ? { browserCheck: true } : {}),
            ...(addresses ? { addresses } : {}),
          }
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    },

    engineVersion: () => ENGINE_VERSION,

    /** Tests the settings, then adds the indexer only if the test passed. */
    async add(
      definitionId: string,
      input: {
        settings?: Record<string, unknown>
        name?: string
        priority?: number
        tags?: string[]
      } = {},
    ): Promise<{ indexer: IndexerView; test: TestResult }> {
      const loaded = source.definition(definitionId)
      if (!loaded) throw new AppError('not-found', 'That indexer isn’t in the catalog.')
      const def = loaded.definition
      const priority = input.priority ?? DEFAULT_PRIORITY
      checkPriority(priority)
      if (input.name !== undefined) checkName(input.name)
      const settings = prepareSettings(def, input.settings ?? {}, null, sealer)
      const name = uniqueName(input.name?.trim() || def.name)
      const result = await test(def, settings, null, name)
      if (!result.ok)
        throw new AppError('invalid', result.message, { field: 'settings', test: result })
      const now = clock.now()
      const id = newId('ix')
      db.insert(indexers)
        .values({
          id,
          definitionId: def.id,
          definitionVersion: def.version,
          name,
          enabled: true,
          priority,
          settings,
          needsAttention: false,
          tags: [...new Set(input.tags ?? [])],
          addedAt: now,
          updatedAt: now,
        })
        .run()
      // where its test answered is where it starts (ADR 0033, 2026-12-02)
      const answered = answeredAt.get(`definition:${def.id}`)
      if (answered) answeredAt.set(id, answered)
      emit([id], true)
      return { indexer: view(required(id)), test: result }
    },

    /** Tests an installed indexer, or a definition with settings before it's added. */
    async test(idOrDefinitionId: string, settings?: Record<string, unknown>): Promise<TestResult> {
      const installed = row(idOrDefinitionId)
      if (installed) {
        const loaded = definitionOf(installed)
        if (!loaded)
          throw new AppError('conflict', 'This indexer’s definition is gone from the catalog.')
        const stored = settings
          ? prepareSettings(
              loaded.definition,
              settings,
              installed.settings as StoredSettings,
              sealer,
            )
          : (installed.settings as StoredSettings)
        // unsaved settings don't change the saved indexer's health
        const record = settings ? null : { id: installed.id, session: openSession(installed.id) }
        return test(loaded.definition, stored, record, installed.name)
      }
      const loaded = source.definition(idOrDefinitionId)
      if (!loaded)
        throw new AppError('not-found', 'That indexer isn’t installed or in the catalog.')
      const stored = prepareSettings(loaded.definition, settings ?? {}, null, sealer)
      return test(loaded.definition, stored, null, loaded.definition.name)
    },

    update(id: string, patch: IndexerPatch): IndexerView {
      const r = required(id)
      const set: Partial<Row> = { updatedAt: clock.now() }
      let healthChanged = false
      // the address it uses (ADR 0033, 2026-12-02): one of its definition's, or null for Automatic
      const address = patch.address
      if (address !== undefined && address !== null) {
        const choice = choiceOf(definitionOf(r))
        if (!choice?.includes(address))
          throw new AppError('invalid', 'That address isn’t one its definition lists.', {
            field: 'address',
          })
      }
      if (patch.name !== undefined) {
        checkName(patch.name)
        set.name = patch.name.trim()
      }
      if (patch.priority !== undefined) {
        checkPriority(patch.priority)
        set.priority = patch.priority
      }
      if (patch.enabled !== undefined && patch.enabled !== r.enabled) {
        set.enabled = patch.enabled
        healthChanged = true
      }
      if (patch.settings !== undefined) {
        const def = definitionOf(r)?.definition
        if (!def)
          throw new AppError('conflict', 'This indexer’s definition is gone from the catalog.')
        set.settings = prepareSettings(def, patch.settings, r.settings as StoredSettings, sealer)
        set.definitionVersion = def.version
        set.needsAttention = false
        // new settings start over: no backoff, no old sign-in, fresh capabilities
        health.reset(id)
        capsCache.delete(id)
        healthChanged = true
      }
      if (patch.seeding !== undefined) {
        set.seedRatio = patch.seeding.ratio
        set.seedMinutes = patch.seeding.minutes
        set.minSeedMinutes = patch.seeding.minMinutes
      }
      if (patch.tags !== undefined) set.tags = [...new Set(patch.tags)]
      if (address !== undefined && address !== (r.address ?? null)) {
        set.address = address
        // a new choice starts over, as new settings do: where it answered no longer holds
        health.reset(id)
        capsCache.delete(id)
        answeredAt.delete(id)
        healthChanged = true
      }
      db.update(indexers).set(set).where(eq(indexers.id, id)).run()
      emit([id], healthChanged)
      return view(required(id))
    },

    /** Retry now. */
    retry(id: string): IndexerView {
      required(id)
      health.clearBackoff(id, clock.now())
      emit([id], true)
      return view(required(id))
    },

    remove(id: string) {
      required(id)
      db.delete(indexers).where(eq(indexers.id, id)).run()
      capsCache.delete(id)
      limiter.forget(id)
      emit([id], true)
    },

    reconcile,

    /** Searches every usable indexer for a movie and judges each release. */
    search: (input: SearchInput) => search.search(input),

    /** The last search's releases for a movie, while they're fresh. */
    releases: (tmdbId: number) => search.cached(tmdbId),

    /**
     * RSS sync (checkpoint 8a): every usable indexer's newest releases, matched to the targets and
     * judged by each one's search input. Indexers resting after failures aren't read.
     */
    rss: (targets: readonly RssTarget[], inputFor: (tmdbId: number) => SearchInput | null) =>
      search.rss(targets, inputFor),

    /**
     * RSS for films and shows in one read of the feeds (HT-109): a release numbered as an episode
     * or a season is matched to the shows, the rest to the films. `shows` lists each show's season
     * with a new approved release, kept as that season's results for `episodeReleases`.
     */
    async rssAll(
      targets: readonly RssTarget[],
      inputFor: (tmdbId: number) => SearchInput | null,
      shows: {
        targets: readonly ShowRssTarget[]
        inputFor: (tmdbId: number, scope: EpisodeScope) => ShowSearchInput | null
      },
    ): Promise<RssResult & { shows: { tmdbId: number; scope: EpisodeScope }[] }> {
      const episodes = episodeSearch.rss(shows.targets, shows.inputFor)
      const result = await search.rss(targets, inputFor, episodes)
      return { ...result, shows: episodes.finish(clock.now()) }
    },

    /**
     * Fetches a release from the last search by its indexer and guid: its `.torrent` through the
     * indexer's rate limit and sign-in, or its magnet. A grab counts in the indexer's stats; a
     * failure counts against its health as a search's does.
     */
    async grab(input: {
      tmdbId: number
      indexerId: string
      guid: string
    }): Promise<GrabbedRelease> {
      const cached = db
        .select()
        .from(releasesTable)
        .where(
          and(
            eq(releasesTable.tmdbId, input.tmdbId),
            eq(releasesTable.indexerId, input.indexerId),
            eq(releasesTable.guid, input.guid),
            gt(releasesTable.expiresAt, clock.now()),
          ),
        )
        .get()
      if (!cached)
        throw new AppError(
          'not-found',
          'That release is no longer in the search results. Search again.',
        )
      const { rank: _rank, ...release } = cached.data as ReleaseView & { rank: number }
      return fetchGrab(input.indexerId, release, cached.download as Link)
    },

    /** Searches every usable indexer for a show's season or episode, and judges each release. */
    searchEpisodes: (input: ShowSearchInput) => episodeSearch.search(input),

    /** The last search's releases for a show's season or episode, while they're fresh. */
    episodeReleases: (tmdbId: number, scope: EpisodeScope) => episodeSearch.cached(tmdbId, scope),

    /** Fetches a show's release from the last search of its scope, as `grab` does a film's. */
    async grabEpisodes(input: {
      tmdbId: number
      scope: EpisodeScope
      indexerId: string
      guid: string
    }): Promise<GrabbedRelease<EpisodeReleaseView>> {
      const cached = episodeSearch.find(input.tmdbId, input.scope, input.indexerId, input.guid)
      if (!cached)
        throw new AppError(
          'not-found',
          'That release is no longer in the search results. Search again.',
        )
      return fetchGrab(input.indexerId, cached.release, cached.download)
    },
    /** Seeding rules for an indexer: null fields use the global default. */
    setSeeding(
      id: string,
      rules: { ratio: number | null; minutes: number | null; minMinutes: number | null },
    ): IndexerView {
      required(id)
      db.update(indexers)
        .set({
          seedRatio: rules.ratio,
          seedMinutes: rules.minutes,
          minSeedMinutes: rules.minMinutes,
          updatedAt: clock.now(),
        })
        .where(eq(indexers.id, id))
        .run()
      emit([id], false)
      return view(required(id))
    },

    /** How many indexers a search would ask, for "Searching {n} indexers…". */
    searchable: () => search.count(),

    /** What System › Health shows. */
    issues(): { id: string; level: 'warning' | 'error'; message: string; since: number }[] {
      const all = rows()
      const out: { id: string; level: 'warning' | 'error'; message: string; since: number }[] = []
      const now = clock.now()
      if (!all.some((r) => r.enabled))
        out.push({
          id: 'indexers-none',
          level: 'warning',
          message: 'No indexers are enabled, so searches find nothing. Add one in Indexers.',
          since: Math.min(now, ...all.map((r) => r.updatedAt)),
        })
      for (const r of all) {
        const status = health.get(r.id)
        if (healthOf(status, r.enabled, now) === 'failing' && status)
          out.push({
            id: `indexer-${r.id}`,
            level: 'error',
            message: `${r.name} has been failing${status.lastError ? `: ${status.lastError}` : '.'}`,
            since: status.failingSince ?? now,
          })
        else if (r.needsAttention)
          out.push({
            id: `indexer-${r.id}-attention`,
            level: 'warning',
            message: definitionOf(r)
              ? `${r.name} needs a setting its new definition asks for. Open it in Indexers.`
              : `${r.name}’s definition is gone from the catalog, so it can’t search.`,
            since: r.updatedAt,
          })
      }
      return out
    },
  }
}

export type Indexers = ReturnType<typeof createIndexers>
