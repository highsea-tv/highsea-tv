// SPDX-License-Identifier: AGPL-3.0-only
// scripts/mac-signing.ts: which way the release signs the Mac app, and the check that a release
// with a certificate didn't fall back to ad hoc (HT-182). The requirements below are codesign's
// own output for the 0.4.21 app as released (ad hoc) and re-signed on 2026-12-03 with a throwaway
// self-signed certificate; the Developer ID one is TN3127's shape.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { designated, MODES, modeOf, problem, SECRETS, summary } from './mac-signing.ts'

const ID = 'tv.highsea.desktop'
const SHA1 = 'aabb57e988a3f49605be70d2ccabda07f0a253f9'
const AD_HOC =
  '# designated => cdhash H"0b53cd6269e726fbda715b5044f058da1bcfeb69" or cdhash H"534693756f3f34637a9182da0664bd0a8962e711"\n'
const SELF_SIGNED = `designated => identifier "${ID}" and certificate leaf = H"${SHA1}"\n`
const DEVELOPER_ID = `designated => anchor apple generic and identifier "${ID}" and (certificate leaf[field.1.2.840.113635.100.6.1.9] /* exists */ or certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = SKMME9E2Y8)\n`

const all = (mode: keyof typeof SECRETS) =>
  Object.fromEntries(SECRETS[mode].map((name) => [name, 'set']))

describe('the mode', () => {
  test('neither set of secrets: ad hoc', () => {
    expect(modeOf({})).toBe('ad-hoc')
    expect(modeOf({ APPLE_CERTIFICATE: '', MACOS_SELF_SIGNED_CERTIFICATE: '' })).toBe('ad-hoc')
  })

  test('the self-signed certificate and its password', () => {
    expect(modeOf(all('self-signed'))).toBe('self-signed')
  })

  test('Developer ID wins when both are there: adding its secrets is the whole move', () => {
    expect(modeOf(all('developer-id'))).toBe('developer-id')
    expect(modeOf({ ...all('self-signed'), ...all('developer-id') })).toBe('developer-id')
  })

  test('half a set fails and names what is missing, rather than signing another way', () => {
    expect(() => modeOf({ MACOS_SELF_SIGNED_CERTIFICATE: 'set' })).toThrow(
      'MACOS_SELF_SIGNED_CERTIFICATE_PASSWORD is not',
    )
    const { APPLE_API_KEY_P8: _, ...noKey } = all('developer-id')
    expect(() => modeOf({ ...noKey, ...all('self-signed') })).toThrow('APPLE_API_KEY_P8 is not')
  })

  test("the self-signed secrets' names don't collide with Apple's", () => {
    const apple = new Set<string>(SECRETS['developer-id'])
    for (const name of SECRETS['self-signed']) {
      expect(apple.has(name)).toBe(false)
      expect(name.startsWith('APPLE_')).toBe(false)
    }
  })
})

describe('the designated requirement', () => {
  test('read from codesign, implied (ad hoc) or explicit', () => {
    expect(designated(AD_HOC)).toStartWith('cdhash H"0b53')
    expect(designated(SELF_SIGNED)).toBe(`identifier "${ID}" and certificate leaf = H"${SHA1}"`)
    expect(designated('Executable=/x\n')).toBeNull()
  })

  test('each mode accepts its own', () => {
    expect(problem(designated(AD_HOC), 'ad-hoc', ID)).toBeNull()
    expect(problem(designated(SELF_SIGNED), 'self-signed', ID, SHA1)).toBeNull()
    expect(problem(designated(SELF_SIGNED), 'self-signed', ID, SHA1.toUpperCase())).toBeNull()
    expect(problem(designated(DEVELOPER_ID), 'developer-id', ID)).toBeNull()
  })

  test('a release with a certificate that came out ad hoc fails', () => {
    expect(problem(designated(AD_HOC), 'self-signed', ID, SHA1)).toContain('fell back to ad hoc')
    expect(problem(designated(AD_HOC), 'developer-id', ID)).toContain('fell back to ad hoc')
  })

  test('another certificate, another app or no signature fails', () => {
    expect(problem(designated(SELF_SIGNED), 'self-signed', ID, 'f'.repeat(40))).toContain(
      'expected the self-signed certificate',
    )
    expect(problem(designated(SELF_SIGNED), 'self-signed', 'tv.highsea.other', SHA1)).toContain(
      'identifier',
    )
    expect(problem(designated(SELF_SIGNED), 'developer-id', ID)).toContain('Developer ID')
    expect(problem(designated(SELF_SIGNED), 'ad-hoc', ID)).toContain('expected an ad hoc')
    expect(problem(designated(SELF_SIGNED), 'self-signed', ID, 'nope')).toContain('SHA-1')
    expect(problem(null, 'ad-hoc', ID)).toContain('no designated requirement')
  })
})

test('one summary line per mode', () => {
  for (const mode of MODES) expect(summary(mode, SHA1).split('\n')).toHaveLength(1)
  expect(summary('self-signed', SHA1)).toContain(SHA1)
})

test("release.yml's desktop job runs the mode, the check and the secrets' names as written here", () => {
  const workflow = readFileSync(join(import.meta.dir, '../.github/workflows/release.yml'), 'utf8')
  const job = workflow.slice(
    workflow.indexOf('\n  desktop:\n'),
    workflow.indexOf('\n  desktop-feed:\n'),
  )
  expect(job).toContain('bun scripts/mac-signing.ts mode')
  expect(job).toContain('bun scripts/mac-signing.ts check')
  for (const name of [...SECRETS['developer-id'], ...SECRETS['self-signed']])
    expect(job).toContain(`\${{ secrets.${name} }}`)
})
