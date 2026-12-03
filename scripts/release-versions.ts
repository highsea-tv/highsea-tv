// SPDX-License-Identifier: AGPL-3.0-only
// Where a release writes its version in the files the desktop app and the client carry
// (ADR 0050's 4.4 section): one place for `release.ts prepare`, which writes them, and
// `desktop-changed.ts`, which reads past them to tell a version bump from a change. It imports
// nothing, so `desktop-changed.ts` runs on a pull request without `bun install`.

/** The workspaces in bun.lock that carry the release's version, by the package.json prepare sets. */
export const LOCK_WORKSPACES = ['apps/server', 'apps/desktop', 'apps/client'] as const

/** A workspace's entry in bun.lock: its key, its name line, then its version line. */
export const lockVersion = (workspace: string) =>
  new RegExp(`("${workspace}": \\{\\n\\s*"name": "[^"]+",\\n\\s*"version": ")([^"]+)(")`)

/** bun.lock with each released workspace at the version, so `bun install --frozen-lockfile` agrees. */
export function withLockVersions(lock: string, version: string): string {
  return LOCK_WORKSPACES.reduce((text, w) => text.replace(lockVersion(w), `$1${version}$3`), lock)
}

/** The desktop app's crate in Cargo.toml and Cargo.lock: its name line, then its version line. */
export const CRATE_VERSION = /(name = "highsea-desktop"\nversion = ")([^"]+)(")/

/** Sets a JSON file's top-level `version`, keeping the rest of its text as it was. */
export const withJsonVersion = (text: string, version: string) =>
  text.replace(/^(\s*"version":\s*")[^"]*(")/m, `$1${version}$2`)

/** The files prepare writes the version into that the desktop app's build reads, by path. */
export const VERSIONED: Record<string, (text: string, version: string) => string> = {
  'apps/desktop/src-tauri/tauri.conf.json': withJsonVersion,
  'apps/desktop/src-tauri/Cargo.toml': (text, v) => text.replace(CRATE_VERSION, `$1${v}$3`),
  'apps/desktop/src-tauri/Cargo.lock': (text, v) => text.replace(CRATE_VERSION, `$1${v}$3`),
  'apps/desktop/package.json': withJsonVersion,
  'apps/client/package.json': withJsonVersion,
  'bun.lock': withLockVersions,
}
