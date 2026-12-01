// SPDX-License-Identifier: AGPL-3.0-only
// A small catalog kind read whole (ADR 0034): the VPN providers (`vpn-providers`, ADR 0042) and the
// browser checks' markers (`challenges`, ADR 0071). Each is a short list kept in memory and in
// `/config/catalog/{kind}/`, not in the definitions table, and signed and verified exactly as the
// indexers are.
//
// Where the entries come from, newest version first:
// - the main catalog, `{mainUrl}/{kind}/{channel}/manifest.json`, verified with the release keys
//   only, and cached once installed;
// - the seed snapshot shipped in the server, `seed/{kind}/{channel}/`. It's verified with the
//   release keys and the development key: it ships inside the build, as trusted as the code, and
//   the kind must work before publishing begins (judgement call in the 6b report).
// A failure keeps what was there; nothing unsigned or tampered is loaded.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock, Fetch, Logger } from '@highsea-tv/core'
import type { JobQueue } from '@highsea-tv/jobs'
import { z } from 'zod'
import {
  bundleSchema,
  type CatalogKind,
  type Channel,
  compareCatalogVersions,
  type Manifest,
  manifestSchema,
} from './format.ts'
import { DEVELOPMENT_KEY } from './keys.ts'
import { SignatureError, sha256, type TrustedKey, verifyEnvelope } from './signing.ts'

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 30_000
const MAX_BYTES = 2 * 1024 * 1024

export type EntryCatalogDeps = {
  logger: Logger
  clock: Clock
  fetch: Fetch
  /** `/config`: verified updates are cached in `catalog/{kind}/{channel}/`. */
  configDir: string
  /** The release keys (and the development key in development builds). */
  trustedKeys: readonly TrustedKey[]
  /** Holds `{channel}/manifest.json` and its bundle; null when the build ships none. */
  seedDir: string | null
  /** The main catalog's base URL; null until publishing begins (decision 5). */
  mainUrl: string | null
  /** The indexer catalog's channel and automatic updates, which every kind follows. */
  settings(): { channel: Channel; autoUpdate: boolean }
  jobs?: JobQueue
}

/** What sets one kind apart: its name, how an entry is checked, and the words in the log. */
export type EntryKind<T extends { id: string }> = {
  kind: Exclude<CatalogKind, 'indexers'>
  /** The job that checks the main catalog for it. */
  checkJob: string
  /** An entry checked, or why it isn't one. */
  validate(raw: unknown): { ok: true; value: T } | { ok: false; message: string }
  /** Whether this server can use an entry needing that engine version. */
  supports(minEngineVersion: string): boolean
  minEngineVersion(entry: T): string
  /** `VPN providers`, `browser check markers`: for the log. */
  label: string
}

type Installed<T> = { version: string; entries: T[] }

export function createEntryCatalog<T extends { id: string }>(
  spec: EntryKind<T>,
  deps: EntryCatalogDeps,
) {
  const log = deps.logger.child('catalog')
  let installed: Installed<T> | null = null
  const cacheDir = (channel: Channel) =>
    join(deps.configDir, 'catalog', spec.kind, channel)

  function verify(envelope: unknown, bytes: Uint8Array, keys: readonly TrustedKey[]) {
    const manifest = manifestSchema.parse(JSON.parse(verifyEnvelope(envelope, keys)))
    if (manifest.kind !== spec.kind)
      throw new SignatureError(`That catalog isn’t ${spec.label}.`)
    if (bytes.byteLength !== manifest.bundle.size || sha256(bytes) !== manifest.bundle.sha256)
      throw new SignatureError('The catalog bundle doesn’t match its signed manifest.')
    const bundle = bundleSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')))
    if (bundle.version !== manifest.version || bundle.kind !== manifest.kind)
      throw new SignatureError('The catalog bundle doesn’t match its signed manifest.')
    return { manifest, bundle }
  }

  /** The entries this server can use; the rest are logged and skipped. */
  function entries(raw: readonly unknown[]): T[] {
    const out: T[] = []
    for (const item of raw) {
      const result = spec.validate(item)
      if (!result.ok) {
        log.warn(`skipped one of the ${spec.label} that doesn’t validate`, {
          problems: result.message,
        })
        continue
      }
      if (!spec.supports(spec.minEngineVersion(result.value))) {
        log.info(`skipped one of the ${spec.label} for a newer server`, { id: result.value.id })
        continue
      }
      out.push(result.value)
    }
    return out
  }

  /** A verified pair of files on disk, or null. */
  function readDir(dir: string, keys: readonly TrustedKey[]) {
    const file = join(dir, 'manifest.json')
    if (!existsSync(file)) return null
    try {
      const envelope: unknown = JSON.parse(readFileSync(file, 'utf8'))
      const peek = manifestSchema.parse(
        JSON.parse(z.object({ manifest: z.string() }).parse(envelope).manifest),
      )
      return verify(envelope, readFileSync(join(dir, peek.bundle.path)), keys)
    } catch (e) {
      log.warn(`couldn’t use a catalog of ${spec.label}`, { dir, error: (e as Error).message })
      return null
    }
  }

  function install(manifest: Manifest, definitions: readonly unknown[]) {
    installed = { version: manifest.version, entries: entries(definitions) }
    log.info(`installed ${spec.label}`, {
      version: manifest.version,
      entries: installed.entries.length,
    })
  }

  function load() {
    const channel = deps.settings().channel
    const seedKeys = [
      ...deps.trustedKeys,
      ...(deps.trustedKeys.some((k) => k.id === DEVELOPMENT_KEY.id) ? [] : [DEVELOPMENT_KEY]),
    ]
    const found = [
      deps.seedDir ? readDir(join(deps.seedDir, channel), seedKeys) : null,
      readDir(cacheDir(channel), deps.trustedKeys),
    ].filter((f) => f !== null && f.manifest.channel === channel) as ReturnType<typeof verify>[]
    const newest = found.sort((a, b) =>
      compareCatalogVersions(b.manifest.version, a.manifest.version),
    )[0]
    installed = null
    if (newest) install(newest.manifest, newest.bundle.definitions)
  }

  async function get(url: string) {
    return deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  }

  async function bytesOf(response: Response) {
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES)
      throw new Error('The catalog bundle is too large.')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MAX_BYTES) throw new Error('The catalog bundle is too large.')
    return bytes
  }

  /** Checks the main catalog for newer entries. Returns what happened, for the log. */
  async function check(): Promise<'off' | 'unchanged' | 'waiting' | 'installed'> {
    if (!deps.mainUrl) return 'off'
    const { channel, autoUpdate } = deps.settings()
    const root = `${deps.mainUrl.replace(/\/+$/, '')}/${spec.kind}/${channel}`
    const response = await get(`${root}/manifest.json`)
    if (!response.ok) throw new Error(`The catalog answered ${response.status}.`)
    const envelope: unknown = await response.json()
    const manifest = manifestSchema.parse(JSON.parse(verifyEnvelope(envelope, deps.trustedKeys)))
    if (manifest.channel !== channel)
      throw new SignatureError('The catalog manifest is for another channel.')
    if (installed && compareCatalogVersions(manifest.version, installed.version) <= 0)
      return 'unchanged'
    // "Ask first" holds these back too; they install with the next automatic update
    if (!autoUpdate) return 'waiting'
    const bundleResponse = await get(`${root}/${manifest.bundle.path}`)
    if (!bundleResponse.ok) throw new Error(`The catalog bundle answered ${bundleResponse.status}.`)
    const bytes = await bytesOf(bundleResponse)
    const verified = verify(envelope, bytes, deps.trustedKeys)
    const dir = cacheDir(channel)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, verified.manifest.bundle.path), bytes)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(envelope, null, 2))
    install(verified.manifest, verified.bundle.definitions)
    return 'installed'
  }

  return {
    /** Loads the newest verified entries: the seed or what's cached. Call once at boot. */
    start: load,
    /** Reads them again, after the channel changes. */
    reload: load,
    check,
    defineJobs() {
      deps.jobs?.define({
        type: spec.checkJob,
        payload: z.object({}),
        attempts: 2,
        timeoutMs: 5 * 60_000,
        async run() {
          try {
            log.info(`checked the ${spec.label}`, { result: await check() })
          } catch (e) {
            log.warn(`a check of the ${spec.label} failed`, { error: (e as Error).message })
          }
        },
      })
    },
    schedule(now: number) {
      deps.jobs?.schedule(spec.checkJob, CHECK_EVERY_MS, { firstRunAt: now + 90_000 })
    },
    entries: (): T[] => installed?.entries ?? [],
    version: () => installed?.version ?? null,
  }
}

export type EntryCatalog<T extends { id: string }> = ReturnType<typeof createEntryCatalog<T>>
