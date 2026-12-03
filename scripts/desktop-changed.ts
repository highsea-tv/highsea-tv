// SPDX-License-Identifier: AGPL-3.0-only
// Does a change reach the desktop app? One script, two modes (release-without-desktop.md, ADR
// 0050's 2026-12-02 section on the desktop app):
//
//   bun scripts/desktop-changed.ts release --input auto|always|never --version 0.4.21
//       --prerelease false --commit <sha> --dir <baseline>
//     In the release's `prepare`: whether this release builds the desktop app. <dir> holds what the
//     workflow downloaded from GitHub, any of it missing when it couldn't: the Latest release's
//     latest.json, its baseline release's SHA256SUMS, and assets.json, the baseline release's asset
//     names. Writes `desktop` (true or false) and `baseline` to $GITHUB_OUTPUT and the decision,
//     with why, to $GITHUB_STEP_SUMMARY when they're set, and prints it.
//   bun scripts/desktop-changed.ts pr <base> <head>
//     In desktop.yml's `changes`, for a pull request into next: HT-111's narrow list, as HT-168 left
//     it, and nothing more. Writes `run=true|false`. The owner's constraint of 2026-12-02: a pull
//     request into next must not start Desktop more often than before.
//   bun scripts/desktop-changed.ts explain <from> <to>
//     The release mode's matches between two refs, for replaying it on past releases.
//
// The release mode. The desktop app is `apps/desktop` (the Rust shell, its config, its Cargo.lock)
// around the client's web export (tauri.conf.json's beforeBuildCommand runs `export:desktop`), so
// it is built from `apps/client` and every workspace package Metro may bundle for it: the closure
// of `apps/client`'s and `apps/desktop`'s dependencies, peer and optional dependencies through the
// workspace's package.json files, found from the graph rather than typed here, so a package the
// client starts to depend on counts from that commit on. The dependencies' resolved versions count
// too (bun.lock's entries reachable from those workspaces, the root's overrides and patches), and
// so do what the release's `desktop` job itself runs (its job in release.yml, the apt script, the
// page check, `.nvmrc`). Tests and markdown in those workspaces don't. A release commit's own
// version edits (release-versions.ts' VERSIONED) are read past: a bump alone changes no screen.
//
// It fails toward building: no Latest feed, a feed whose installers aren't all on its release, a
// baseline tag that isn't there, or a diff it can't read all build; so does a minor or major
// release (the owner's answer 3). A prerelease builds no desktop app, as before (answer 4). The
// baseline is the version in the Latest release's latest.json, the last version installed apps
// were offered (https://v2.tauri.app/plugin/updater/#static-json-file); GitHub's Latest release is
// the newest that isn't a prerelease or a draft
// (https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases).
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { VERSIONED } from './release-versions.ts'

/** Where each release's assets are downloaded from (release.ts' REPOSITORY, pinned by a test). */
export const DOWNLOADS = 'https://github.com/highsea-tv/highsea-tv/releases/download/'

// --- the pull request mode ---

/**
 * HT-111's list, as desktop.yml's `changes` had it until 2026-12-02 (HT-168 took bun.lock out):
 * bash `case` patterns, where `*` matches `/` too. Kept exactly, so no more pull requests start
 * Desktop than before.
 */
export const PR_PATTERNS = [
  'apps/desktop/*',
  'scripts/sweeps/desktop*',
  '.github/workflows/desktop.yml',
  'apps/client/app.config.ts',
  'apps/client/metro.config.js',
  'apps/client/package.json',
] as const

const globToRegExp = (glob: string) =>
  new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
const PR_REGEXPS = PR_PATTERNS.map(globToRegExp)

/** Whether a pull request into next that changes `file` runs Desktop without `full-ci`. */
export const prTouches = (file: string) => PR_REGEXPS.some((r) => r.test(file))

// --- the workspace graph ---

export type Manifest = {
  name?: string
  version?: string
  workspaces?: string[]
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  [field: string]: unknown
}

/** A tree to read: the working tree, or a commit's through git. */
export type Tree = {
  read(path: string): string | null
  /** The names directly in a folder. */
  list(dir: string): string[]
}

/** The desktop app's own workspaces, where the closure starts. */
export const ROOTS = ['apps/client', 'apps/desktop'] as const

/** What Metro can bundle from: a package's own dependencies, not its devDependencies. */
const BUNDLED = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const

/** The workspaces by folder, from the root package.json's `workspaces` (`apps/*` and the like). */
export function workspacesOf(tree: Tree): Map<string, Manifest> {
  const root = JSON.parse(tree.read('package.json') ?? '{}') as Manifest
  const found = new Map<string, Manifest>()
  for (const glob of root.workspaces ?? []) {
    const dirs = glob.endsWith('/*')
      ? tree.list(glob.slice(0, -2)).map((d) => `${glob.slice(0, -2)}/${d}`)
      : [glob]
    for (const dir of dirs) {
      const text = tree.read(`${dir}/package.json`)
      if (text) found.set(dir, JSON.parse(text) as Manifest)
    }
  }
  return found
}

/** The folders of ROOTS and every workspace they may bundle, through BUNDLED, sorted. */
export function closure(workspaces: Map<string, Manifest>): string[] {
  const byName = new Map([...workspaces].map(([dir, m]) => [m.name, dir]))
  const seen = new Set<string>()
  const queue: string[] = [...ROOTS]
  while (queue.length) {
    const dir = queue.pop() as string
    if (seen.has(dir) || !workspaces.has(dir)) continue
    seen.add(dir)
    const m = workspaces.get(dir) as Manifest
    for (const field of BUNDLED)
      for (const name of Object.keys(m[field] ?? {})) {
        const next = byName.get(name)
        if (next) queue.push(next)
      }
  }
  return [...seen].sort()
}

// --- bun.lock ---

type Lock = {
  workspaces?: Record<string, Manifest>
  packages?: Record<string, unknown[]>
  [field: string]: unknown
}

/** bun.lock's text as data: JSON with trailing commas (https://bun.com/docs/pm/lockfile). */
const parseLock = (text: string) => Bun.JSONC.parse(text) as Lock

/** The package a `packages` key names: its last name, scoped or not (`a/@b/c` is `@b/c`). */
function nameOfKey(key: string): string {
  const parts = key.split('/')
  const last = parts.at(-1) as string
  const before = parts.at(-2)
  return before?.startsWith('@') ? `${before}/${last}` : last
}

/**
 * The `packages` keys the closure's workspaces can resolve to: their dependencies of every kind
 * (the client's devDependencies include what its build runs, such as @babel/runtime), then each
 * resolved package's own, under any key that names it (bun.lock nests a package under its parent's
 * key when versions differ, `parent/child`). It errs toward more: every nested copy of a name counts.
 */
export function reachable(lock: Lock, dirs: readonly string[]): Set<string> {
  const keysByName = new Map<string, string[]>()
  for (const key of Object.keys(lock.packages ?? {})) {
    const name = nameOfKey(key)
    keysByName.set(name, [...(keysByName.get(name) ?? []), key])
  }
  const names: string[] = []
  for (const dir of dirs) {
    const ws = lock.workspaces?.[dir]
    for (const field of ['dependencies', 'devDependencies', ...BUNDLED.slice(1)] as const)
      names.push(...Object.keys(ws?.[field] ?? {}))
  }
  const keys = new Set<string>()
  const seenNames = new Set<string>()
  while (names.length) {
    const name = names.pop() as string
    if (seenNames.has(name)) continue
    seenNames.add(name)
    for (const key of keysByName.get(name) ?? []) {
      keys.add(key)
      const meta = (lock.packages?.[key]?.[2] ?? {}) as Manifest
      for (const field of BUNDLED) names.push(...Object.keys(meta[field] ?? {}))
    }
  }
  return keys
}

/** The names behind `reachable`'s keys. */
export const reachableNames = (lock: Lock, dirs: readonly string[]) =>
  new Set([...reachable(lock, dirs)].map(nameOfKey))

/** bun.lock's top-level fields that change what any workspace installs. */
const LOCK_FIELDS = [
  'overrides',
  'patchedDependencies',
  'catalog',
  'catalogs',
  'trustedDependencies',
]

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const withoutVersion = (m: Manifest | undefined) => {
  if (!m) return m
  const { version: _, ...rest } = m
  return rest
}

/**
 * Whether bun.lock's change reaches the desktop app: the closure's own workspace entries (their
 * versions aside), the fields every install reads, or a package entry the closure can reach.
 */
export function lockTouchesApp(before: string, after: string, dirs: readonly string[]): boolean {
  const [a, b] = [parseLock(before), parseLock(after)]
  for (const dir of dirs)
    if (!same(withoutVersion(a.workspaces?.[dir]), withoutVersion(b.workspaces?.[dir]))) return true
  for (const field of LOCK_FIELDS) if (!same(a[field], b[field])) return true
  for (const key of new Set([...reachable(a, dirs), ...reachable(b, dirs)]))
    if (!same(a.packages?.[key], b.packages?.[key])) return true
  return false
}

/** The root package.json's fields that change what the app installs (its scripts and tools don't). */
const ROOT_FIELDS = [
  'workspaces',
  'overrides',
  'resolutions',
  'patchedDependencies',
  'trustedDependencies',
  'catalog',
  'catalogs',
]

// --- the release mode ---

/** A changed file, with its text before and after where its rule reads it. */
export type Change = { file: string; before?: string | null; after?: string | null }
export type Match = { file: string; why: string }

/** Files the release's `desktop` job runs or installs with, beside the workspaces. */
const JOB_FILES = ['.nvmrc', '.github/scripts/apt.sh']
const RELEASE_WORKFLOW = '.github/workflows/release.yml'

/** The files whose rule reads their text (the CLI reads only these). */
export const needsText = (file: string) =>
  file in VERSIONED || file === 'package.json' || file === RELEASE_WORKFLOW

/** Tests and notes inside a workspace: nothing Metro or Cargo builds into the app. */
export function isTestOrNote(path: string): boolean {
  const parts = path.split('/')
  const name = parts.at(-1) as string
  if (/\.md$|\.(test|spec)\.[cm]?[jt]sx?$|^jest\.(config|setup)\.[cm]?[jt]s$/.test(name))
    return true
  // the folders tests live in, and the client's iOS UI tests and its Maestro and D-pad walks
  return parts.some((p) =>
    ['test', 'tests', '__tests__', '__mocks__', 'uitest', '.maestro', 'dpad-walk'].includes(p),
  )
}

/**
 * The release's `desktop` job as it is in release.yml's text, or null when it can't be read. Its
 * `if:` and time limit are left out: they say whether and how long it runs, not what it builds.
 */
function desktopJob(text: string | null | undefined): string | null {
  if (!text) return null
  try {
    const jobs = (Bun.YAML.parse(text) as { jobs?: Record<string, Record<string, unknown>> }).jobs
    const { if: _, 'timeout-minutes': __, ...job } = jobs?.desktop ?? {}
    return JSON.stringify(job)
  } catch {
    return null
  }
}

/** Why a release's change reaches the desktop app, or null when it doesn't. */
export function releaseMatch(
  change: Change,
  dirs: readonly string[],
  patched: ReadonlySet<string>,
): string | null {
  const { file, before, after } = change
  const normalise = VERSIONED[file]
  if (normalise && before != null && after != null) {
    const [a, b] = [normalise(before, '0.0.0'), normalise(after, '0.0.0')]
    if (a === b) return null // the release's own version edit
    if (file === 'bun.lock')
      return lockTouchesApp(a, b, dirs) ? 'bun.lock: what the app resolves changed' : null
    return 'more than its version changed'
  }
  if (file === 'bun.lock') return 'bun.lock is new or gone'
  if (file === 'package.json') {
    if (before == null || after == null) return 'the root package.json is new or gone'
    const [a, b] = [JSON.parse(before), JSON.parse(after)] as Manifest[]
    const changed = ROOT_FIELDS.filter((f) => !same(a?.[f], b?.[f]))
    return changed.length ? `the root package.json's ${changed.join(', ')}` : null
  }
  if (file.startsWith('patches/')) {
    const name = file.slice('patches/'.length).replace(/@[^@/]*\.patch$/, '')
    return patched.has(name) ? `a patch to ${name}, which the app resolves` : null
  }
  if (file === RELEASE_WORKFLOW) {
    const [a, b] = [desktopJob(before), desktopJob(after)]
    return a === null || a !== b ? "release.yml's desktop job" : null
  }
  if (JOB_FILES.includes(file) || file.startsWith('scripts/sweeps/desktop'))
    return "what the release's desktop job runs"
  const dir = dirs.find((d) => file.startsWith(`${d}/`))
  if (dir && !isTestOrNote(file.slice(dir.length + 1)))
    return ROOTS.includes(dir as (typeof ROOTS)[number]) ? dir : `${dir}, which the app bundles`
  return null
}

/** Every change that reaches the desktop app, with why. */
export function releaseMatches(
  changes: Change[],
  dirs: readonly string[],
  patched: ReadonlySet<string>,
): Match[] {
  const found: Match[] = []
  for (const change of changes) {
    const why = releaseMatch(change, dirs, patched)
    if (why) found.push({ file: change.file, why })
  }
  return found
}

// --- the baseline and the decision ---

export type Input = 'auto' | 'always' | 'never'
export type Baseline = { version: string } | { problem: string }

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/

/** SHA256SUMS' file names (`sha256sum`'s lines: the hash, a space, then ` ` or `*` and the name). */
export function sumsNames(sums: string): string[] | null {
  const names: string[] = []
  for (const line of sums.split('\n').filter(Boolean)) {
    const m = /^[0-9a-f]{64} [ *](.+)$/.exec(line)
    if (!m) return null
    names.push(m[1] as string)
  }
  return names
}

/**
 * The version installed apps were last offered, from the Latest release's latest.json, once it is
 * safe to carry: a stable version with its tag, every installer the feed names on that version's
 * release (the feed's URLs name the release that holds them), and every file its SHA256SUMS names,
 * latest.json among them, still attached there. Anything short of that is a problem, and a
 * problem builds.
 */
export function baselineOf(o: {
  feed: string | null
  sums: string | null
  assets: string[] | null
  tags: string[]
}): Baseline {
  if (!o.feed) return { problem: 'the Latest release has no latest.json that could be read' }
  let feed: { version?: unknown; platforms?: Record<string, { url?: unknown }> }
  try {
    feed = JSON.parse(o.feed)
  } catch {
    return { problem: 'the Latest release’s latest.json isn’t JSON' }
  }
  const version = typeof feed.version === 'string' ? feed.version : ''
  if (!STABLE.test(version))
    return { problem: `latest.json's version, ${String(feed.version)}, isn't a stable version` }
  if (!o.tags.includes(`v${version}`)) return { problem: `there is no tag v${version}` }
  const urls = Object.values(feed.platforms ?? {}).map((p) => String(p.url ?? ''))
  if (!urls.length) return { problem: 'latest.json names no installer' }
  const prefix = `${DOWNLOADS}v${version}/`
  const outside = urls.find((u) => !u.startsWith(prefix))
  if (outside) return { problem: `latest.json names ${outside}, not on v${version}'s release` }
  if (!o.sums) return { problem: `v${version}'s release has no SHA256SUMS that could be read` }
  const names = sumsNames(o.sums)
  if (!names) return { problem: `v${version}'s SHA256SUMS can't be read` }
  for (const url of urls) {
    const file = decodeURIComponent(url.slice(prefix.length))
    if (!names.includes(file)) return { problem: `v${version}'s SHA256SUMS lacks ${file}` }
  }
  if (!names.includes('latest.json'))
    return { problem: `v${version}'s SHA256SUMS lacks latest.json` }
  if (!o.assets) return { problem: `v${version}'s release assets couldn't be listed` }
  const missing = names.filter((n) => !o.assets?.includes(n))
  if (missing.length)
    return {
      problem: `v${version}'s release lacks ${missing.join(', ')}, which its SHA256SUMS names`,
    }
  return { version }
}

export type Decision = {
  /** Whether the release builds the desktop app. */
  build: boolean
  /** Why, in a line. */
  why: string
  /** What auto found, when the input overrode it or for the summary. */
  auto?: { build: boolean; why: string }
  /** The version a skipped release carries the app from. */
  baseline?: string
  matches?: Match[]
  /** Set when the release must stop: `never` with nothing to carry. */
  error?: string
}

/** What `auto` decides, given the baseline and, when it was read, what changed since it. */
export function autoDecision(
  version: string,
  baseline: Baseline,
  matches: Match[] | { problem: string } | null,
): { build: boolean; why: string } {
  if ('problem' in baseline)
    return { build: true, why: `nothing safe to carry: ${baseline.problem}` }
  const line = (v: string) => STABLE.exec(v)?.slice(1, 3).join('.')
  if (line(version) !== line(baseline.version))
    return {
      build: true,
      why: `${version} is a minor or major release after ${baseline.version} (or another line), which always builds`,
    }
  if (!matches) return { build: true, why: 'what changed couldn’t be read' }
  if ('problem' in matches)
    return { build: true, why: `what changed couldn’t be read: ${matches.problem}` }
  if (matches.length)
    return {
      build: true,
      why: `${matches.length} changed ${matches.length === 1 ? 'file reaches' : 'files reach'} the app since ${baseline.version}`,
    }
  return { build: false, why: `nothing the app embeds changed since ${baseline.version}` }
}

/** The one decision, from the input, the release and what auto found. */
export function decide(o: {
  input: Input
  version: string
  prerelease: boolean
  baseline: Baseline
  matches: Match[] | { problem: string } | null
}): Decision {
  const base = 'version' in o.baseline ? o.baseline.version : undefined
  const matches = Array.isArray(o.matches) ? o.matches : undefined
  if (o.prerelease)
    return { build: false, why: 'a prerelease builds no desktop app, whatever the input' }
  const auto = autoDecision(o.version, o.baseline, o.matches)
  if (o.input === 'always') return { build: true, why: 'the input is always', auto, matches }
  if (o.input === 'never') {
    if (!base)
      return {
        build: false,
        why: 'the input is never',
        auto,
        error: `The input is never, but there is no desktop app to carry: ${'problem' in o.baseline ? o.baseline.problem : ''}. Run it with auto or always.`,
      }
    return { build: false, why: 'the input is never', auto, baseline: base, matches }
  }
  return {
    build: auto.build,
    why: auto.why,
    auto,
    baseline: auto.build ? undefined : base,
    matches,
  }
}

/** The decision for the run's summary, in markdown. */
export function summary(d: Decision, input: Input): string {
  const lines = [
    '## The desktop app',
    '',
    `${d.build ? '**Built**' : '**Not built**'}: ${d.why} (input: ${input}).`,
  ]
  if (d.auto && input !== 'auto')
    lines.push('', `auto would have ${d.auto.build ? 'built it' : 'skipped it'}: ${d.auto.why}.`)
  if (!d.build && d.baseline)
    lines.push(
      '',
      `The release carries ${d.baseline}'s latest.json, installers and SHA256SUMS, unchanged.`,
    )
  if (d.matches?.length) {
    lines.push('', 'What reaches the app:', '')
    for (const m of d.matches.slice(0, 30)) lines.push(`- \`${m.file}\`: ${m.why}`)
    if (d.matches.length > 30) lines.push(`- and ${d.matches.length - 30} more`)
  }
  if (d.error) lines.push('', `**Stopped:** ${d.error}`)
  return `${lines.join('\n')}\n`
}

// --- reading git and files ---

const readIf = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null)

const git = (args: string[]) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

/** A commit's tree, read through git. */
export function gitTree(ref: string): Tree {
  return {
    read(path) {
      try {
        return git(['show', `${ref}:${path}`])
      } catch {
        return null
      }
    },
    list(dir) {
      try {
        return git(['ls-tree', '--name-only', `${ref}:${dir}`])
          .split('\n')
          .filter(Boolean)
      } catch {
        return []
      }
    },
  }
}

/** The working tree under `root`. */
export function diskTree(root: string): Tree {
  return {
    read: (path) => readIf(join(root, path)),
    list: (dir) => {
      try {
        return readdirSync(join(root, dir))
      } catch {
        return []
      }
    },
  }
}

/** Every file that differs between two commits, with the text its rule reads. */
function changesBetween(from: string, to: string): Change[] {
  const [a, b] = [gitTree(from), gitTree(to)]
  return git(['diff', '--name-only', '--no-renames', from, to])
    .split('\n')
    .filter(Boolean)
    .map((file) =>
      needsText(file) ? { file, before: a.read(file), after: b.read(file) } : { file },
    )
}

/** What reaches the app between two commits, read from `to`'s workspaces. */
export function matchesBetween(from: string, to: string): Match[] {
  const tree = gitTree(to)
  const dirs = closure(workspacesOf(tree))
  const lock = tree.read('bun.lock')
  const patched = lock ? reachableNames(parseLock(lock), dirs) : new Set<string>()
  return releaseMatches(changesBetween(from, to), dirs, patched)
}

function arg(name: string): string {
  const at = process.argv.indexOf(`--${name}`)
  const value = at > 0 ? process.argv[at + 1] : undefined
  if (value === undefined) throw new Error(`--${name} is needed`)
  return value
}

if (import.meta.main) {
  const command = process.argv[2]
  try {
    if (command === 'pr') {
      const [base, head] = process.argv.slice(3)
      if (!base || !head) throw new Error('Usage: bun scripts/desktop-changed.ts pr <base> <head>')
      const files = git(['diff', '--name-only', '--no-renames', `${base}...${head}`])
        .split('\n')
        .filter(Boolean)
      const touched = files.filter(prTouches)
      for (const file of touched) console.error(`touches the desktop app: ${file}`)
      const line = `run=${touched.length > 0}`
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`)
      console.log(line)
    } else if (command === 'release') {
      const input = arg('input') as Input
      if (!['auto', 'always', 'never'].includes(input))
        throw new Error(`--input is auto, always or never, not ${input}`)
      const version = arg('version')
      const prerelease = arg('prerelease') === 'true'
      const commit = arg('commit')
      const dir = arg('dir')
      const assetsText = readIf(join(dir, 'assets.json'))
      const baseline = baselineOf({
        feed: readIf(join(dir, 'latest.json')),
        sums: readIf(join(dir, 'SHA256SUMS')),
        assets: assetsText ? (JSON.parse(assetsText) as string[]) : null,
        tags: git(['tag', '--list', 'v*']).split('\n').filter(Boolean),
      })
      let matches: Match[] | { problem: string } | null = null
      if (!prerelease && 'version' in baseline)
        try {
          matches = matchesBetween(`v${baseline.version}`, commit)
        } catch (error) {
          matches = { problem: (error as Error).message.split('\n')[0] as string }
        }
      const decision = decide({ input, version, prerelease, baseline, matches })
      const text = summary(decision, input)
      console.log(text)
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
      if (decision.error) throw new Error(decision.error)
      const out = `desktop=${decision.build}\nbaseline=${decision.baseline ?? ''}\n`
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out)
      else process.stdout.write(out)
    } else if (command === 'explain') {
      const [from, to] = process.argv.slice(3)
      if (!from || !to) throw new Error('Usage: bun scripts/desktop-changed.ts explain <from> <to>')
      const matches = matchesBetween(from, to)
      for (const m of matches) console.log(`${m.file}: ${m.why}`)
      console.log(matches.length ? `builds (${matches.length} files)` : 'skips')
    } else {
      console.error(
        'bun scripts/desktop-changed.ts release --input … --version … --prerelease … --commit … --dir …, pr <base> <head>, or explain <from> <to>',
      )
      process.exit(2)
    }
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
}
