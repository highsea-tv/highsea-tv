// SPDX-License-Identifier: AGPL-3.0-only
// The catalog's `challenges` kind (ADR 0071): the repo's markers build, the seed is up to date and
// verifies, an update comes only signed with a release key, and another kind can't pass for it.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFakeClock, silentLogger } from '@highsea-tv/core'
import { validateChallengeMarkers } from '@highsea-tv/schemas/challenges'
import { stringify } from 'yaml'
import { buildChallengeCatalog, buildVpnProviderCatalog, writeCatalog } from '../src/build.ts'
import { createChallengeCatalog } from '../src/challenges.ts'
import { SEED_DIR } from '../src/index.ts'
import { createStaticHost } from '../src/static-host.ts'
import { keyPair, tmp } from './helpers.ts'

const ROOT = join(import.meta.dir, '../../..')
const DEV_KEY = () => ({
  privateKey: readFileSync(join(ROOT, 'catalog/keys/development.pem'), 'utf8'),
  keyId: 'development',
})

function markers(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    version: '1.0.0',
    minEngineVersion: '1.0.0',
    name: id,
    detect: { headers: [{ name: 'x-check', value: 'challenge' }] },
    clearance: { cookies: ['clearance'] },
    sources: [`https://${id}.test/docs`],
    ...patch,
  }
}

function sources(defs: object[], version: string) {
  const root = tmp('challenges-src')
  for (const dir of ['definitions', 'beta']) mkdirSync(join(root, dir), { recursive: true })
  for (const d of defs)
    writeFileSync(join(root, 'definitions', `${(d as { id: string }).id}.yaml`), stringify(d))
  writeFileSync(join(root, 'CHANGES.md'), `# Changes\n\n## ${version}\n\n- Markers.\n`)
  return root
}

function reader(options: {
  seedDir?: string | null
  mainUrl?: string | null
  trusted?: ReturnType<typeof keyPair>['trusted'][]
  hostDir?: string
  configDir?: string
}) {
  return createChallengeCatalog({
    logger: silentLogger,
    clock: createFakeClock(),
    fetch: createStaticHost(options.hostDir ?? tmp('host')),
    configDir: options.configDir ?? tmp('config'),
    trustedKeys: options.trusted ?? [],
    seedDir: options.seedDir === undefined ? join(SEED_DIR, 'challenges') : options.seedDir,
    mainUrl: options.mainUrl ?? null,
    settings: () => ({ channel: 'stable', autoUpdate: true }),
  })
}

describe('The browser check markers', () => {
  test('the repo’s markers build, and the seed snapshot is up to date', () => {
    const built = buildChallengeCatalog({ root: join(ROOT, 'catalog/challenges') }, DEV_KEY())
    for (const b of built) {
      const dir = join(SEED_DIR, 'challenges', b.channel)
      expect(
        readFileSync(join(dir, 'manifest.json'), 'utf8'),
        'run bun run catalog:build --seed',
      ).toBe(b.envelope)
      expect(readFileSync(join(dir, b.manifest.bundle.path), 'utf8')).toBe(b.bundle)
      expect(b.manifest.kind).toBe('challenges')
    }
  })

  test('the seed verifies, and Cloudflare’s markers say what the solver needs', () => {
    const r = reader({})
    r.start()
    const [cloudflare] = r.markers()
    expect(r.markers().map((m) => m.id)).toEqual(['cloudflare'])
    expect(cloudflare?.detect.headers).toContainEqual({ name: 'cf-mitigated', value: 'challenge' })
    expect(cloudflare?.clearance.cookies[0]).toBe('cf_clearance')
    expect(cloudflare?.hosts).toContain('challenges.cloudflare.com')
    expect(cloudflare?.click?.frame).toBe('challenges.cloudflare.com')
    expect(cloudflare?.sources.length).toBeGreaterThan(0)
  })

  test('an update installs only when signed with a release key', async () => {
    const release = keyPair('release')
    const hostDir = tmp('host')
    writeCatalog(
      buildChallengeCatalog(
        { root: sources([markers('newcheck')], '2027.1.1') },
        { privateKey: release.privateKey, keyId: 'release' },
      ),
      join(hostDir, 'challenges'),
    )
    const r = reader({ hostDir, mainUrl: 'https://catalog.test', trusted: [release.trusted] })
    r.start()
    expect(await r.check()).toBe('installed')
    expect(r.markers().map((m) => m.id)).toEqual(['newcheck'])

    const stranger = reader({ hostDir, mainUrl: 'https://catalog.test' })
    stranger.start()
    await expect(stranger.check()).rejects.toThrow()
    expect(stranger.markers().map((m) => m.id)).toEqual(['cloudflare'])
  })

  test('VPN providers can’t pass for markers', () => {
    const seedDir = tmp('seed')
    writeCatalog(
      buildVpnProviderCatalog({ root: join(ROOT, 'catalog/vpn-providers') }, DEV_KEY()),
      seedDir,
    )
    const r = reader({ seedDir })
    r.start()
    expect(r.markers()).toEqual([])
  })

  test('an entry that can’t tell a challenge, or an unknown field, fails', () => {
    expect(validateChallengeMarkers(markers('x', { detect: {} })).ok).toBe(false)
    expect(validateChallengeMarkers(markers('x', { script: 'alert(1)' })).ok).toBe(false)
    expect(validateChallengeMarkers(markers('x', { hosts: ['127.0.0.1'] })).ok).toBe(false)
    expect(() =>
      buildChallengeCatalog(
        { root: sources([markers('x', { detect: {} })], '2027.1.1') },
        DEV_KEY(),
      ),
    ).toThrow()
  })
})
