// SPDX-License-Identifier: AGPL-3.0-only
// How the release signs the Mac app, and the check that it did (ADR 0058's 2026-12-03 section,
// HT-182). Run by release.yml's `desktop` job on macOS:
//
//   bun scripts/mac-signing.ts mode
//     Which of the three ways the release environment's secrets allow, printed for the job's next
//     lines: `developer-id` (APPLE_CERTIFICATE and the rest: signed with the Developer ID
//     certificate and notarized), `self-signed` (MACOS_SELF_SIGNED_CERTIFICATE and its password:
//     signed with the owner's own certificate, not notarized) or `ad-hoc` (neither). Developer ID
//     wins when both are there, so moving to it is a matter of adding its secrets. A set that's
//     half there fails, naming what's missing, rather than signing some other way.
//   bun scripts/mac-signing.ts check <app>
//     After the build: the app's designated requirement is the one the mode promises, or the job
//     fails. Reads MAC_SIGNING (the mode) and, for `self-signed`, MAC_SIGNING_CERTIFICATE (the
//     certificate's SHA-1, as `security find-identity` gives it). Writes one line saying how the
//     app was signed to $GITHUB_STEP_SUMMARY when it's set, and prints it.
//
// Why the designated requirement (DR): it is how macOS tells a new version of an app from another
// app. The keychain records the DR of the app that made an item, and of each app given "Always
// Allow", and lets in code that satisfies it (TN2206, "Code Signing and Policy", its table's
// Keychain Access Controls row); privacy permissions do the same (TN3127, "Designated
// requirement"). An ad hoc signature has no certificate, so its DR is the code's own hash
// (`cdhash H"…"`, one per architecture in a universal app), "tied to that specific version of the
// code" (TN3127): every update is another app to them, and asks again. Signed with a certificate,
// the DR is `identifier "tv.highsea.desktop" and certificate leaf = H"<the certificate's SHA-1>"`
// for a self-signed one, which every build signed with the same certificate satisfies; and
// `anchor apple generic and identifier … and certificate leaf[subject.OU] = <team>` for Developer
// ID (TN3127, "Default and Xcode designated requirements"). A release that had a certificate but
// came out with a code hash has fallen back to ad hoc without saying so: this check stops it.
//
// https://developer.apple.com/library/archive/technotes/tn2206/_index.html
// https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Mode = 'developer-id' | 'self-signed' | 'ad-hoc'
export const MODES: readonly Mode[] = ['developer-id', 'self-signed', 'ad-hoc']

/** The release environment's secrets for each signed mode; the first is the one that decides. */
export const SECRETS = {
  'developer-id': [
    'APPLE_CERTIFICATE',
    'APPLE_CERTIFICATE_PASSWORD',
    'APPLE_SIGNING_IDENTITY',
    'APPLE_API_ISSUER',
    'APPLE_API_KEY',
    'APPLE_API_KEY_P8',
  ],
  'self-signed': ['MACOS_SELF_SIGNED_CERTIFICATE', 'MACOS_SELF_SIGNED_CERTIFICATE_PASSWORD'],
} as const satisfies Record<Exclude<Mode, 'ad-hoc'>, readonly string[]>

/** Which mode the secrets that are set allow; only whether each is set is read, never its value. */
export function modeOf(env: Record<string, string | undefined>): Mode {
  const set = (name: string) => (env[name] ?? '') !== ''
  for (const mode of ['developer-id', 'self-signed'] as const) {
    const [decides, ...rest] = SECRETS[mode]
    if (!set(decides)) continue
    const missing = rest.filter((name) => !set(name))
    if (missing.length)
      throw new Error(
        `${decides} is set but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not: ` +
          'add the rest to the release environment (apps/desktop/keys/README.md), or remove it.',
      )
    return mode
  }
  return 'ad-hoc'
}

/** The DR in `codesign --display -r-`'s output: explicit, or implied (a `#` comment). */
export function designated(output: string): string | null {
  const line = output.split('\n').find((l) => /^#?\s*designated => /.test(l))
  return line ? line.replace(/^#?\s*designated => /, '').trim() : null
}

/**
 * Whether a DR is the one `mode` promises: null when it is, else what's wrong. `identifier` is the
 * app's (tauri.conf.json's); `certificate` the self-signed certificate's SHA-1.
 */
export function problem(
  dr: string | null,
  mode: Mode,
  identifier: string,
  certificate?: string,
): string | null {
  if (!dr) return 'codesign shows no designated requirement: is the app signed at all?'
  const hashOnly = /^cdhash H"[0-9a-f]+"( or cdhash H"[0-9a-f]+")*$/i.test(dr)
  if (mode === 'ad-hoc')
    return hashOnly ? null : `expected an ad hoc signature (a code hash), found: ${dr}`
  if (/cdhash/i.test(dr))
    return `expected a certificate's requirement, found a code hash: it fell back to ad hoc (${dr})`
  if (!dr.includes(`identifier "${identifier}"`))
    return `expected the identifier "${identifier}" in the requirement, found: ${dr}`
  if (mode === 'self-signed') {
    const sha1 = certificate?.toLowerCase() ?? ''
    if (!/^[0-9a-f]{40}$/.test(sha1)) return "MAC_SIGNING_CERTIFICATE isn't the certificate's SHA-1"
    return dr.toLowerCase().includes(`certificate leaf = h"${sha1}"`)
      ? null
      : `expected the self-signed certificate ${sha1} as the leaf, found: ${dr}`
  }
  return dr.includes('anchor apple generic') && dr.includes('certificate leaf[subject.OU]')
    ? null
    : `expected a Developer ID requirement (anchor apple generic, a team), found: ${dr}`
}

/** The run summary's one line for a mode that checked out. */
export function summary(mode: Mode, certificate?: string): string {
  switch (mode) {
    case 'developer-id':
      return 'The Mac app is signed with the Developer ID certificate and notarized: updates keep their keychain access and permissions, and Gatekeeper opens it.'
    case 'self-signed':
      return `The Mac app is signed with the owner's self-signed certificate (SHA-1 ${certificate?.toLowerCase()}), not notarized: updates keep their keychain access; a first install still needs approving in Privacy & Security.`
    case 'ad-hoc':
      return 'The Mac app is signed ad hoc (no certificate in the release environment): each update asks again for the keychain and the local network.'
  }
}

function run(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string }
    throw new Error(`${command} ${args.join(' ')} failed: ${e.stderr ?? ''}${e.stdout ?? ''}`)
  }
}

if (import.meta.main) {
  const [command, app] = process.argv.slice(2)
  try {
    if (command === 'mode') {
      console.log(modeOf(process.env))
    } else if (command === 'check' && app) {
      const mode = process.env.MAC_SIGNING as Mode
      if (!MODES.includes(mode)) throw new Error(`MAC_SIGNING is "${mode ?? ''}", not a mode`)
      const certificate = process.env.MAC_SIGNING_CERTIFICATE
      const config = join(import.meta.dir, '../apps/desktop/src-tauri/tauri.conf.json')
      const { identifier } = JSON.parse(readFileSync(config, 'utf8')) as { identifier: string }
      // the signature is whole and the app satisfies its own DR (`codesign` man page, -v), then
      // the DR itself (`-r-` writes the requirements to standard output)
      run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
      const dr = designated(run('codesign', ['--display', '-r-', app]))
      console.log(`designated => ${dr}`)
      const wrong = problem(dr, mode, identifier, certificate)
      if (wrong) throw new Error(wrong)
      // notarized means a ticket stapled to the app (`stapler` man page); Tauri staples it
      if (mode === 'developer-id') run('xcrun', ['stapler', 'validate', app])
      const line = summary(mode, certificate)
      console.log(line)
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
    } else {
      console.error('usage: bun scripts/mac-signing.ts mode | check <app>')
      process.exit(2)
    }
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
}
