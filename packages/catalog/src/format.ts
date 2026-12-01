// SPDX-License-Identifier: AGPL-3.0-only
// What a catalog publishes on each channel (ADR 0034):
//
//   {channel}/manifest.json        the signed envelope: the manifest's exact text, its signature
//                                  and the id of the key that made it
//   {channel}/{bundle.path}        the bundle the manifest names by SHA-256
//
// The signature covers the manifest's bytes as published, so nothing is re-serialized before it's
// checked. The manifest names the bundle's hash, so one signature covers both.
import { z } from 'zod'

export const CATALOG_FORMAT = 1
export const CHANNELS = ['stable', 'beta'] as const
export type Channel = (typeof CHANNELS)[number]
/**
 * Indexers, since checkpoint 6b the VPN providers the built-in VPN connects to (ADR 0042), and since
 * HT-135 the browser checks' markers (ADR 0071); presets and sound packs can ride the same format
 * later (owner's answer 8).
 */
export const CATALOG_KINDS = ['indexers', 'vpn-providers', 'challenges'] as const
export type CatalogKind = (typeof CATALOG_KINDS)[number]

/** `2026.10.21`, or `2026.10.21.2` for a second release that day. */
const CATALOG_VERSION = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:\.(\d{1,3}))?$/

export function isCatalogVersion(value: string): boolean {
  return CATALOG_VERSION.test(value)
}

/** Negative when `a` is older than `b`. */
export function compareCatalogVersions(a: string, b: string): number {
  const pa = CATALOG_VERSION.exec(a)
  const pb = CATALOG_VERSION.exec(b)
  if (!pa || !pb) throw new Error(`"${pa ? b : a}" isn’t a catalog version like 2026.10.21.`)
  for (let i = 1; i <= 4; i++) {
    const d = Number(pa[i] ?? 1) - Number(pb[i] ?? 1)
    if (d) return d
  }
  return 0
}

const version = z.string().refine(isCatalogVersion, 'Use a version like 2026.10.21.')

export const changeSchema = z.object({
  version,
  /** ISO date. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.array(z.string().min(1).max(300)).min(1).max(50),
})
export type CatalogChange = z.infer<typeof changeSchema>

/** highsea's own versions: `1.0.1`, or `1.1.0-beta.2` on the beta channel. */
const APP_VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

/**
 * A highsea release, for System › Updates (checkpoint 8b, the owner's answer 11): the server learns
 * of new versions from the catalog it already checks, so nothing else is fetched. Checkpoint 9
 * publishes the entries.
 */
export const releaseSchema = z.object({
  version: z.string().regex(APP_VERSION),
  /** Stable releases reach both channels; beta ones only servers on Beta. */
  channel: z.enum(CHANNELS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.array(z.string().min(1).max(300)).max(50),
  /** The release's page, for the full notes. */
  url: z.url({ protocol: /^https$/ }).optional(),
})
export type HighseaRelease = z.infer<typeof releaseSchema>

/** SemVer 2.0.0 § 11's precedence, without build metadata. Negative when `a` is older. */
export function compareAppVersions(a: string, b: string): number {
  const pa = APP_VERSION.exec(a)
  const pb = APP_VERSION.exec(b)
  if (!pa || !pb) return 0
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i])
    if (d) return d
  }
  const [ra, rb] = [pa[4], pb[4]]
  if (ra === rb) return 0
  if (ra === undefined) return 1
  if (rb === undefined) return -1
  const xa = ra.split('.')
  const xb = rb.split('.')
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    const [x, y] = [xa[i], xb[i]]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)]
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y)
    if (nx !== ny) return nx ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export const manifestSchema = z.object({
  format: z.literal(CATALOG_FORMAT),
  kind: z.enum(CATALOG_KINDS),
  channel: z.enum(CHANNELS),
  version,
  /** The oldest engine any definition in the bundle needs. */
  minEngineVersion: z.string(),
  bundle: z.object({
    path: z.string().regex(/^[a-z0-9.-]+\.json$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.number().int().positive(),
  }),
  /** The most recent versions' notes, newest first, for What changed. */
  changes: z.array(changeSchema).max(20),
  /** highsea's newest releases, newest first. Optional, so older manifests still verify. */
  releases: z.array(releaseSchema).max(20).optional(),
})
export type Manifest = z.infer<typeof manifestSchema>

export const envelopeSchema = z.object({
  keyId: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** The manifest's exact JSON text. */
  manifest: z.string().max(256 * 1024),
  /** Base64 ed25519 signature over the manifest's UTF-8 bytes. */
  signature: z.string().regex(/^[A-Za-z0-9+/]+=*$/),
})
export type Envelope = z.infer<typeof envelopeSchema>

export const bundleSchema = z.object({
  format: z.literal(CATALOG_FORMAT),
  kind: z.enum(CATALOG_KINDS),
  version,
  /** Each definition as its author wrote it; the server validates every one on load. */
  definitions: z.array(z.unknown()).max(5000),
  /** Logos by file name, as data URLs. */
  logos: z.record(z.string(), z.string()).default({}),
  /**
   * Each definition's stage, status and last check by id, and recently retired ones' notes
   * (`definitionStatusSchema` in stages.ts, read entry by entry with `readStatuses`). Optional and
   * unparsed here, so a bundle without it, or with an entry a later build adds, still installs.
   */
  status: z.record(z.string(), z.unknown()).optional(),
})
export type Bundle = z.infer<typeof bundleSchema>
