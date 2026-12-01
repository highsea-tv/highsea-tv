// SPDX-License-Identifier: AGPL-3.0-only
// The catalog pipeline's build (ADR 0034): validate every definition, bundle them with their logos,
// write a manifest naming the bundle's hash, and sign it. Deterministic: the same sources and key
// give the same bytes (ed25519 signatures are deterministic, RFC 8032 § 5.1.6), so a test can tell
// when the committed seed snapshot is stale. Publishing is a separate step that stays off until the
// owner says so (decision 5).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import {
  type ChallengeMarkers,
  compareChallengeVersions,
  formatMarkersIssues,
  validateChallengeMarkers,
} from '@highsea-tv/schemas/challenges'
import { compareVersions, type Definition } from '@highsea-tv/schemas/indexers'
import {
  compareProviderVersions,
  formatProviderIssues,
  type VpnProviderDefinition,
  validateVpnProvider,
} from '@highsea-tv/schemas/vpn'
import type { z } from 'zod'
import {
  type Bundle,
  CATALOG_FORMAT,
  type CatalogChange,
  type CatalogKind,
  CHANNELS,
  type Channel,
  changeSchema,
  type HighseaRelease,
  isCatalogVersion,
  type Manifest,
  releaseSchema,
} from './format.ts'
import { type BrokenFile, type LoadedFile, loadDefinitionFiles, loadEntryFiles } from './load.ts'
import { sha256, signManifest } from './signing.ts'
import {
  bundleStatuses,
  type StagesFile,
  stagesFileSchema,
  starterProblem,
  type VerifiedFileData,
  verifiedFileSchema,
} from './stages.ts'

/** How many versions' notes a manifest carries. */
const CHANGES_KEPT = 10

export type CatalogSources = {
  /** `definitions/` ships on both channels, `beta/` on beta only. */
  root: string
}

export class BuildError extends Error {
  override name = 'BuildError'
  readonly problems: BrokenFile[]
  constructor(message: string, problems: BrokenFile[] = []) {
    super(
      problems.length
        ? `${message}\n${problems.map((p) => `${p.file}: ${p.message}`).join('\n')}`
        : message,
    )
    this.problems = problems
  }
}

/** `## 2026.10.21` headings with `- note` bullets, newest first. */
export function parseChanges(text: string): CatalogChange[] {
  const out: CatalogChange[] = []
  for (const line of text.split('\n')) {
    const heading = /^##\s+(\S+)\s*$/.exec(line)
    if (heading) {
      const version = heading[1] as string
      if (!isCatalogVersion(version))
        throw new BuildError(`CHANGES.md: "${version}" isn’t a catalog version.`)
      const [y, m, d] = version.split('.')
      out.push({ version, date: `${y}-${m?.padStart(2, '0')}-${d?.padStart(2, '0')}`, notes: [] })
      continue
    }
    const note = /^[-*]\s+(.+)$/.exec(line.trim())
    if (note && out.length) out[out.length - 1]?.notes.push(note[1] as string)
  }
  if (!out.length) throw new BuildError('CHANGES.md has no versions.')
  for (const c of out) {
    if (!c.notes.length) throw new BuildError(`CHANGES.md: ${c.version} has no notes.`)
    // the manifest's own limit: a server refuses a whole manifest with a note over it (HT-127)
    const parsed = changeSchema.safeParse(c)
    if (!parsed.success)
      throw new BuildError(
        `CHANGES.md: ${c.version}: ${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message}`,
      )
  }
  return out
}

function logosOf(dir: string): Record<string, string> {
  const types: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png' }
  const out: Record<string, string> = {}
  let files: string[] = []
  try {
    files = readdirSync(dir).sort()
  } catch {
    return out
  }
  for (const f of files) {
    const type = types[extname(f)]
    if (type) out[f] = `data:${type};base64,${readFileSync(join(dir, f)).toString('base64')}`
  }
  return out
}

export type BuiltChannel<T = Definition> = {
  channel: Channel
  manifest: Manifest
  /** The envelope's JSON text, as published. */
  envelope: string
  bundle: string
  definitions: T[]
}

/** `releases.json`'s entries, checked; null when there's no file. */
function releasesOf(root: string): HighseaRelease[] | null {
  const file = join(root, 'releases.json')
  if (!existsSync(file)) return null
  const parsed = releaseSchema
    .array()
    .max(20)
    .safeParse(JSON.parse(readFileSync(file, 'utf8')))
  if (!parsed.success)
    throw new BuildError(`releases.json doesn’t validate: ${parsed.error.issues[0]?.message}`)
  return parsed.data
}

/** A JSON file beside the definitions, checked with its schema; null when there's none. */
function sideFile<T>(root: string, name: string, schema: z.ZodType<T>): T | null {
  const file = join(root, name)
  if (!existsSync(file)) return null
  const parsed = schema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new BuildError(`${name} doesn’t validate: ${issue?.path.join('.')}: ${issue?.message}`)
  }
  return parsed.data
}

/** What the build needs to know about a kind's entries. */
type KindRules<T extends { id: string; minEngineVersion: string; logo?: string }> = {
  kind: CatalogKind
  load(dir: string): { loaded: LoadedFile<T>[]; broken: BrokenFile[] }
  compare(a: string, b: string): number
}

function buildKind<T extends { id: string; minEngineVersion: string; logo?: string }>(
  rules: KindRules<T>,
  sources: CatalogSources,
  key: { privateKey: string; keyId: string },
): BuiltChannel<T>[] {
  const stable = rules.load(join(sources.root, 'definitions'))
  const beta = rules.load(join(sources.root, 'beta'))
  const broken = [...stable.broken, ...beta.broken]
  if (broken.length) throw new BuildError('Some definitions don’t validate.', broken)
  const changes = parseChanges(readFileSync(join(sources.root, 'CHANGES.md'), 'utf8'))
  const version = (changes[0] as CatalogChange).version
  const logos = logosOf(join(sources.root, 'logos'))
  // highsea's releases ride the main catalog (8b): an optional `releases.json`, newest first
  const releases = rules.kind === 'indexers' ? releasesOf(sources.root) : null
  // each definition's stage, status and last check ride the indexers' bundle (ADR 0069)
  const verified: VerifiedFileData | null =
    rules.kind === 'indexers' ? sideFile(sources.root, 'verified.json', verifiedFileSchema) : null
  const stages: StagesFile | null =
    rules.kind === 'indexers' ? sideFile(sources.root, 'stages.json', stagesFileSchema) : null
  const betaIds = new Set(beta.loaded.map((f) => f.definition.id))
  if (stages) {
    const problems = [
      ...stable.loaded.map((f) => ({ f, from: 'stable' as const })),
      ...beta.loaded.map((f) => ({ f, from: 'beta' as const })),
    ].flatMap(({ f, from }) => {
      const d = f.definition as unknown as { id: string; starter?: boolean; privacy?: string }
      const problem = starterProblem(
        { id: d.id, starter: d.starter === true, privacy: d.privacy ?? '' },
        from,
        stages.starters,
      )
      return problem ? [{ file: f.file, message: problem }] : []
    })
    if (problems.length) throw new BuildError('Some definitions can’t be starters.', problems)
  }

  return CHANNELS.map((channel) => {
    const byId = new Map(stable.loaded.map((f) => [f.definition.id, f]))
    // a beta definition replaces the stable one with its id
    if (channel === 'beta') for (const f of beta.loaded) byId.set(f.definition.id, f)
    const chosen = [...byId.values()].sort((a, b) => a.definition.id.localeCompare(b.definition.id))
    for (const f of chosen) {
      const logo = f.definition.logo
      if (logo && !logos[logo]) throw new BuildError(`${f.file}: logo ${logo} isn’t in logos/.`)
    }
    const usedLogos = Object.fromEntries(
      Object.entries(logos).filter(([name]) => chosen.some((f) => f.definition.logo === name)),
    )
    const status =
      rules.kind === 'indexers'
        ? bundleStatuses({
            channel,
            chosen: chosen.map((f) => {
              const d = f.definition as unknown as { id: string; name: string; version: string }
              const from: Channel = channel === 'beta' && betaIds.has(d.id) ? 'beta' : 'stable'
              return { id: d.id, name: d.name, version: d.version, from }
            }),
            verified,
            stages,
            today: (changes[0] as CatalogChange).date,
          })
        : {}
    const bundleData: Bundle = {
      format: CATALOG_FORMAT,
      kind: rules.kind,
      version,
      definitions: chosen.map((f) => f.raw),
      logos: usedLogos,
      // the indexers' only: the VPN providers' bundles stay byte for byte what they were
      ...(Object.keys(status).length ? { status } : {}),
    }
    const bundle = JSON.stringify(bundleData)
    const minEngineVersion = chosen
      .map((f) => f.definition.minEngineVersion)
      .reduce((a, b) => (rules.compare(a, b) >= 0 ? a : b), '1.0.0')
    const manifest: Manifest = {
      format: CATALOG_FORMAT,
      kind: rules.kind,
      channel,
      version,
      minEngineVersion,
      bundle: {
        path: `${rules.kind}-${version}.json`,
        sha256: sha256(bundle),
        size: Buffer.byteLength(bundle),
      },
      changes: changes.slice(0, CHANGES_KEPT),
      // left out when there are none, so a manifest without them is byte for byte what it was
      ...(releases ? { releases } : {}),
    }
    const envelope = `${JSON.stringify(signManifest(JSON.stringify(manifest, null, 2), key.privateKey, key.keyId), null, 2)}\n`
    return { channel, manifest, envelope, bundle, definitions: chosen.map((f) => f.definition) }
  })
}

/** Builds and signs the indexers' channels in memory. Throws `BuildError` listing every broken file. */
export function buildCatalog(
  sources: CatalogSources,
  key: { privateKey: string; keyId: string },
): BuiltChannel[] {
  return buildKind(
    { kind: 'indexers', load: loadDefinitionFiles, compare: compareVersions },
    sources,
    key,
  )
}

/** Checks a VPN provider entry with `@highsea-tv/schemas/vpn`, for the loader. */
export function validateProviderEntry(raw: unknown) {
  const result = validateVpnProvider(raw)
  return result.ok
    ? { ok: true as const, value: result.definition }
    : { ok: false as const, message: formatProviderIssues(result.errors) }
}

/** The same for the VPN providers (`catalog/vpn-providers`, ADR 0042). */
export function buildVpnProviderCatalog(
  sources: CatalogSources,
  key: { privateKey: string; keyId: string },
): BuiltChannel<VpnProviderDefinition>[] {
  return buildKind(
    {
      kind: 'vpn-providers',
      load: (dir) => loadEntryFiles(dir, validateProviderEntry),
      compare: compareProviderVersions,
    },
    sources,
    key,
  )
}

/** Checks a browser check's markers with `@highsea-tv/schemas/challenges`, for the loader. */
export function validateChallengeEntry(raw: unknown) {
  const result = validateChallengeMarkers(raw)
  return result.ok
    ? { ok: true as const, value: result.definition }
    : { ok: false as const, message: formatMarkersIssues(result.errors) }
}

/** The browser checks' markers in a folder of sources, for `catalog:verify`. */
export function loadChallengeFiles(dir: string) {
  return loadEntryFiles(dir, validateChallengeEntry)
}

/** The same for the browser checks' markers (`catalog/challenges`, ADR 0071). */
export function buildChallengeCatalog(
  sources: CatalogSources,
  key: { privateKey: string; keyId: string },
): BuiltChannel<ChallengeMarkers>[] {
  return buildKind(
    {
      kind: 'challenges',
      load: (dir) => loadEntryFiles(dir, validateChallengeEntry),
      compare: compareChallengeVersions,
    },
    sources,
    key,
  )
}

/** Writes `{out}/{channel}/manifest.json` and the bundle beside it. */
export function writeCatalog(built: readonly BuiltChannel<unknown>[], out: string): void {
  for (const b of built) {
    const dir = join(out, b.channel)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'manifest.json'), b.envelope)
    writeFileSync(join(dir, b.manifest.bundle.path), b.bundle)
  }
}
