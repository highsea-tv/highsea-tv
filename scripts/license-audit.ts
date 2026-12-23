// SPDX-License-Identifier: AGPL-3.0-only
// The third-party license audit (roadmap › [Arch] License). Every installed package's license must
// be compatible with AGPL-3.0-only (ADR 0009). GPL-2.0-only, SSPL and anything unknown fail the
// run, unless reviewed and listed in license-exceptions.json with the reason. Since 4.4a it also
// reads the desktop app's crates, on every platform, from `cargo metadata` (ADR 0058), and since
// 4.5a the native app's CocoaPods pods, once a prebuild has made its project (ADR 0059): now the one
// client's (apps/client/ios, ADR 0061), which holds the iPhone's or, after `prebuild:tv`, the Apple
// TV's. Since Android TV's T1 (docs/plans/android-tv.md) it reads the Maven libraries the Android
// build resolves too, once a prebuild has made apps/client/android.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadDefinitionFiles } from '@highsea-tv/catalog'
import { androidEnv } from './android-env.ts'

const ALLOWED = new Set([
  '0BSD',
  'AGPL-3.0',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'GPL-3.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'ISC',
  'LGPL-3.0',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'Python-2.0',
  // the Unicode licence, which the FSF lists as free and GPL-compatible
  // (https://www.gnu.org/licenses/license-list.html#Unicode); ICU4X's crates use it
  'Unicode-3.0',
  'Unlicense',
  'W3C-20150513',
  'Zlib',
])

type Exception = { package: string; reason: string }

/** Exceptions that only add permissions, so the licence they're WITH stays as compatible. */
const PERMISSIVE_EXCEPTIONS = new Set(['LLVM-exception'])

/**
 * Whether an SPDX expression can be satisfied with allowed licenses: any side of OR, all of AND,
 * AND binding tighter, brackets first (SPDX's annex D,
 * https://spdx.github.io/spdx-spec/v2.3/SPDX-license-expressions/). Cargo's old `/` is OR
 * (https://doc.rust-lang.org/cargo/reference/manifest.html#the-license-and-license-file-fields).
 */
export function compatible(expression: string): boolean {
  const tokens = expression.replace(/\s*\/\s*/g, ' OR ').match(/\(|\)|[^\s()]+/g) ?? []
  let at = 0
  const peek = () => tokens[at]?.toUpperCase()
  function or(): boolean {
    let ok = and()
    while (peek() === 'OR') {
      at++
      ok = and() || ok
    }
    return ok
  }
  function and(): boolean {
    let ok = one()
    while (peek() === 'AND') {
      at++
      ok = one() && ok
    }
    return ok
  }
  function one(): boolean {
    const t = tokens[at++]
    if (t === '(') {
      const ok = or()
      at++
      return ok
    }
    let ok = t !== undefined && ALLOWED.has(t.replace(/\+$/, '-or-later'))
    if (peek() === 'WITH') {
      at++
      ok = PERMISSIVE_EXCEPTIONS.has(tokens[at++] ?? '') && ok
    }
    return ok
  }
  return tokens.length > 0 && or() && at === tokens.length
}

function licenseOf(pkg: { license?: unknown; licenses?: unknown }): string {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license && typeof pkg.license === 'object' && 'type' in pkg.license)
    return String((pkg.license as { type: unknown }).type)
  if (Array.isArray(pkg.licenses))
    return pkg.licenses.map((l: { type?: string }) => l.type ?? 'UNKNOWN').join(' OR ')
  return 'UNKNOWN'
}

/** Every package Bun installed: node_modules/.bun/<key>/node_modules/<name>/package.json. */
function installed(root: string) {
  const store = join(root, 'node_modules/.bun')
  const found = new Map<string, string>()
  for (const key of readdirSync(store)) {
    const nm = join(store, key, 'node_modules')
    if (!existsSync(nm)) continue
    const name = key.startsWith('@')
      ? key.split('@').slice(0, 2).join('@').replace('+', '/')
      : key.split('@')[0]
    if (!name) continue
    const file = join(nm, name, 'package.json')
    if (!existsSync(file)) continue
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as {
      name: string
      version: string
      license?: unknown
    }
    found.set(`${pkg.name}@${pkg.version}`, licenseOf(pkg))
  }
  return found
}

/** The desktop app's crates from crates.io, for every platform it's built for. */
function crates(root: string) {
  const found = new Map<string, string>()
  const metadata = JSON.parse(
    execFileSync(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        '--manifest-path',
        join(root, 'apps/desktop/src-tauri/Cargo.toml'),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 },
    ).toString(),
  ) as {
    packages: { name: string; version: string; source: string | null; license: string | null }[]
  }
  // a package without a source is the app itself
  for (const p of metadata.packages)
    if (p.source) found.set(`${p.name}@${p.version}`, p.license ?? 'UNKNOWN')
  return found
}

/**
 * An app's pods (the iPhone's or the Apple TV's): each pod `Podfile.lock` names, with the licence from its spec. Every pod
 * comes from a package's podspec, which CocoaPods keeps as JSON in `Pods/Local Podspecs`
 * (https://guides.cocoapods.org/syntax/podspec.html#license: a string or `{ type, file }`), or from
 * the trunk (expo-image's SDWebImage and codecs), whose specs `pod install` keeps in
 * `~/.cocoapods/repos/trunk`, sharded by the first three hex digits of the name's MD5. The
 * iOS project is generated, so without a prebuild there's nothing to read, and the audit says so.
 */
export function pods(dir: string) {
  const lock = join(dir, 'Podfile.lock')
  if (!existsSync(lock)) return null
  const found = new Map<string, string>()
  const listed = readFileSync(lock, 'utf8').split('\nDEPENDENCIES:')[0] ?? ''
  // top-level entries only (two spaces in); a subspec (`React-Core/Default`) is its pod's
  for (const m of listed.matchAll(/^ {2}- "?([^\s/"]+)(?:\/[^\s"]+)? \(([^)]+)\)/gm)) {
    const [, name, version] = m as unknown as [string, string, string]
    const local = join(dir, 'Pods/Local Podspecs', `${name}.podspec.json`)
    const shard = createHash('md5').update(name).digest('hex').slice(0, 3).split('')
    const trunk = join(
      homedir(),
      '.cocoapods/repos/trunk/Specs',
      ...shard,
      name,
      version,
      `${name}.podspec.json`,
    )
    const spec = existsSync(local) ? local : trunk
    const license = existsSync(spec)
      ? (JSON.parse(readFileSync(spec, 'utf8')) as { license?: string | { type?: string } }).license
      : undefined
    found.set(
      `${name}@${version}`,
      (typeof license === 'string' ? license : license?.type) ?? 'UNKNOWN',
    )
  }
  return found
}

/**
 * A licence named in a POM, as an SPDX id: POMs give a name and an address in prose
 * (https://maven.apache.org/pom.html#Licenses), so the usual spellings are matched. Anything else,
 * Google's Android SDK licence among them, stays as written and fails the audit until reviewed.
 */
export function spdxOfPom(name: string, url = ''): string {
  const n = `${name} ${url}`
  if (/apache[\s\S]*?\b2(\.0)?\b|licenses\/LICENSE-2\.0/i.test(n)) return 'Apache-2.0'
  if (/\bMIT\b|opensource\.org\/licenses\/mit/i.test(n)) return 'MIT'
  if (/bsd[- ]?3|new bsd|3-clause|revised bsd/i.test(n)) return 'BSD-3-Clause'
  if (/bsd[- ]?2|simplified bsd|2-clause/i.test(n)) return 'BSD-2-Clause'
  if (/\bISC\b/.test(n)) return 'ISC'
  if (/mozilla public license[\s\S]*2\.0|MPL-2\.0/i.test(n)) return 'MPL-2.0'
  if (/\bCC0\b|publicdomain\/zero/i.test(n)) return 'CC0-1.0'
  if (/unicode/i.test(n)) return 'Unicode-3.0'
  return name.trim() || 'UNKNOWN'
}

/** The tag's text in an XML fragment, or undefined. */
const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1]

/**
 * A library's licence from its POM, or its parent POM's when it names none (Maven inherits
 * `licenses`, https://maven.apache.org/pom.html#Inheritance). "If multiple licenses are listed, it
 * is assumed that the user can select any of them" (the POM reference), so several are an OR.
 */
export function pomLicense(
  find: (group: string, artifact: string, version: string) => string | undefined,
  group: string,
  artifact: string,
  version: string,
  depth = 0,
): string {
  const pom = find(group, artifact, version)
  if (!pom) return 'UNKNOWN (no POM)'
  const xml = readFileSync(pom, 'utf8')
  const block = xml.match(/<licenses>([\s\S]*?)<\/licenses>/)?.[1]
  const found = [...(block ?? '').matchAll(/<license>([\s\S]*?)<\/license>/g)].map((m) =>
    spdxOfPom(tag(m[1] ?? '', 'name') ?? '', tag(m[1] ?? '', 'url')),
  )
  if (found.length) return [...new Set(found)].join(' OR ')
  const parent = xml.match(/<parent>([\s\S]*?)<\/parent>/)?.[1]
  if (parent && depth < 5) {
    const [g, a, v] = [tag(parent, 'groupId'), tag(parent, 'artifactId'), tag(parent, 'version')]
    if (g && a && v) return pomLicense(find, g, a, v, depth + 1)
  }
  return 'UNKNOWN'
}

/**
 * The libraries `gradle dependencies` resolved, as `group:artifact:version`: a request rewritten
 * by `->` takes the version (or the whole library) it points at; constraints `(c)` and libraries
 * not resolved `(n)` aren't in the build, and `project :x` is an npm package, audited as one
 * (https://docs.gradle.org/current/userguide/viewing_debugging_dependencies.html).
 */
export function gradleLibraries(tree: string): Set<string> {
  const out = new Set<string>()
  for (const line of tree.split('\n')) {
    const m = line.match(/[+\\]--- (.+)$/)
    if (!m?.[1] || m[1].startsWith('project ') || / \((c|n)\)$/.test(m[1])) continue
    const entry = m[1].replace(/ \(\*\)$/, '').trim()
    const [requested = '', resolved] = entry.split(' -> ')
    const parts = requested.split(':')
    let coords: string[]
    if (resolved?.includes(':')) coords = resolved.split(':')
    else if (resolved) coords = [parts[0] ?? '', parts[1] ?? '', resolved.trim()]
    else coords = parts
    const [group, artifact, version] = coords
    if (group && artifact && version && !version.startsWith('{'))
      out.add(`${group}:${artifact}:${version}`)
  }
  return out
}

/**
 * Where a POM is: Gradle's cache of downloaded modules (GRADLE_USER_HOME, by default ~/.gradle,
 * https://docs.gradle.org/current/userguide/directory_layout.html), or a Maven repository an npm
 * package ships in its folder (Expo's precompiled modules and React Native's, whose licences are
 * the packages' own and are audited as npm packages).
 */
function pomFinder(repos: string[]) {
  const cache = join(
    process.env.GRADLE_USER_HOME || join(homedir(), '.gradle'),
    'caches/modules-2/files-2.1',
  )
  return (group: string, artifact: string, version: string) => {
    const dir = join(cache, group, artifact, version)
    if (existsSync(dir))
      for (const hash of readdirSync(dir)) {
        const pom = join(dir, hash, `${artifact}-${version}.pom`)
        if (existsSync(pom)) return pom
      }
    for (const repo of repos) {
      const pom = join(repo, ...group.split('.'), artifact, version, `${artifact}-${version}.pom`)
      if (existsSync(pom)) return pom
    }
    return undefined
  }
}

/**
 * The Android app's Maven libraries with their licences, read from the release build's runtime
 * classpath (`gradlew :app:dependencies`), or null when there's no Android prebuild to read.
 * `repos` are the Maven repositories inside npm packages, whose libraries are left to the npm
 * audit.
 */
export function mavenLibraries(androidDir: string, env: NodeJS.ProcessEnv = process.env) {
  if (!existsSync(join(androidDir, 'gradlew'))) return null
  const tree = execFileSync(
    './gradlew',
    ['-q', ':app:dependencies', '--configuration', 'releaseRuntimeClasspath'],
    { cwd: androidDir, env, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 },
  ).toString()
  const repos = npmMavenRepos(join(androidDir, '../../..'))
  const cacheFind = pomFinder([])
  const find = pomFinder(repos)
  const found = new Map<string, string>()
  for (const lib of gradleLibraries(tree)) {
    const [group = '', artifact = '', version = ''] = lib.split(':')
    // a library from an npm package's own repository is that package's, audited above
    if (!cacheFind(group, artifact, version) && find(group, artifact, version)) continue
    found.set(`${group}:${artifact}@${version}`, pomLicense(find, group, artifact, version))
  }
  return found
}

/**
 * The Maven repositories npm packages carry in their folders (Expo's `local-maven-repo`, a few
 * libraries' `android/maven`), across Bun's store (node_modules/.bun/<key>/node_modules/<name>).
 */
function npmMavenRepos(root: string): string[] {
  const store = join(root, 'node_modules/.bun')
  if (!existsSync(store)) return []
  const repos: string[] = []
  for (const key of readdirSync(store)) {
    const nm = join(store, key, 'node_modules')
    if (!existsSync(nm)) continue
    for (const name of readdirSync(nm)) {
      const pkgs = name.startsWith('@')
        ? readdirSync(join(nm, name)).map((n) => join(nm, name, n))
        : [join(nm, name)]
      for (const pkg of pkgs)
        for (const repo of ['local-maven-repo', 'android/maven'])
          if (existsSync(join(pkg, repo))) repos.push(join(pkg, repo))
    }
  }
  return repos
}

/** Licences a catalog definition may carry: ours are CC0-1.0, contributions may be MIT. */
export const CATALOG_LICENSES = new Set(['CC0-1.0', 'MIT'])

/**
 * Every catalog definition records its source and licence (ADR 0007). The schema requires both;
 * this also refuses a licence the catalog doesn't accept and a definition that doesn't validate.
 */
export function auditCatalog(root: string): string[] {
  const bad: string[] = []
  for (const dir of ['definitions', 'beta']) {
    const { loaded, broken } = loadDefinitionFiles(join(root, 'catalog/indexers', dir))
    for (const b of broken) bad.push(`catalog/indexers/${dir}/${b.file}: ${b.message}`)
    for (const l of loaded)
      if (!CATALOG_LICENSES.has(l.definition.license))
        bad.push(
          `catalog/indexers/${dir}/${l.file}: licence ${l.definition.license} isn't CC0-1.0 or MIT`,
        )
  }
  return bad
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..')
  const exceptions = JSON.parse(
    readFileSync(join(import.meta.dir, 'license-exceptions.json'), 'utf8'),
  ) as Exception[]
  const excepted = new Set(exceptions.map((e) => e.package))
  const bad: string[] = []
  const all = installed(root)
  const rust = crates(root)
  const ios = pods(join(root, 'apps/client/ios'))
  const android = mavenLibraries(join(root, 'apps/client/android'), androidEnv())
  for (const [pkg, license] of [...all, ...rust, ...(ios ?? []), ...(android ?? [])]) {
    const name = pkg.slice(0, pkg.lastIndexOf('@'))
    if (!compatible(license) && !excepted.has(name) && !excepted.has(pkg))
      bad.push(`${pkg}: ${license}`)
  }
  if (bad.length) {
    console.error(
      `These licenses aren't compatible with AGPL-3.0-only, or are unknown:\n  ${bad.sort().join('\n  ')}`,
    )
    console.error(
      'Replace the package, or review it and add it to scripts/license-exceptions.json with the reason.',
    )
    process.exit(1)
  }
  const catalog = auditCatalog(root)
  if (catalog.length) {
    console.error(`These catalog definitions can't ship:\n  ${catalog.join('\n  ')}`)
    process.exit(1)
  }
  console.log(
    `license audit: ${all.size} packages, ${rust.size} crates, ${ios ? `${ios.size} pods` : 'no pods (no iOS or tvOS prebuild to read)'} and ${android ? `${android.size} Maven libraries` : 'no Maven libraries (no Android prebuild to read)'}, all compatible; catalog definitions all CC0-1.0 or MIT`,
  )
}
