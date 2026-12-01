// SPDX-License-Identifier: AGPL-3.0-only
// `bun run android:doctor`: whether this Mac can build highsea for Android TV and run it on the
// emulator (docs/plans/android-tv.md › T0). It only reads, and installs nothing: for each missing
// piece it prints the command that adds it, and it exits non-zero until everything's there.
//
// The versions come from the React Native in apps/client (react-native-tvos's
// gradle/libs.versions.toml, which the generated project and Expo's root project plugin use), so
// the doctor follows an upgrade by itself. The SDK's packages are added with `sdkmanager`
// (https://developer.android.com/tools/sdkmanager), the AVD with `avdmanager`
// (https://developer.android.com/tools/avdmanager); JDK 17 is React Native's
// (https://reactnative.dev/docs/set-up-your-environment?os=macos&platform=android). Expo asks for an
// Android TV image at API 31 or later, the ARM 64 one on Apple silicon
// (https://docs.expo.dev/guides/building-for-tv/). The checks are pure functions over what
// `gather()` reads, so the tests run on fixtures.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statfsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AVD, androidEnv, avdHome, javaHome, sdkRoot, shellLines } from './android-env.ts'
import { NODE_VERSION } from './check-node.ts'

const ROOT = join(import.meta.dir, '..')
const CATALOG = join(ROOT, 'apps/client/node_modules/react-native/gradle/libs.versions.toml')

/** The emulator's image: Android TV, API 36, ARM 64 (the plan's answer 7). */
export const TV_IMAGE = 'system-images;android-36;android-tv;arm64-v8a'

/**
 * The CMake that React Native's C++ builds with (the app's and the native libraries' `cmake`
 * blocks name no version, so the Android Gradle plugin uses its default, 3.22.1:
 * https://developer.android.com/studio/projects/install-ndk#vanilla_cmake). Gradle installed it
 * by itself on the first build; the doctor asks for it so nothing is fetched mid-build.
 */
export const CMAKE = 'cmake;3.22.1'

/** The free disk the Android pieces want: the plan's upper estimate (its Disk table). */
export const DISK_NEEDED_GB = 25

export type Versions = { compileSdk: string; buildTools: string; ndk: string }

/** compileSdk, build-tools and the NDK from a Gradle version catalog's [versions]. */
export function versionsFrom(catalog: string): Versions {
  const value = (key: string) => {
    const m = catalog.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))
    if (!m) throw new Error(`android-doctor: ${key} isn't in react-native's libs.versions.toml`)
    return m[1] as string
  }
  return {
    compileSdk: value('compileSdk'),
    buildTools: value('buildTools'),
    ndk: value('ndkVersion'),
  }
}

/**
 * A compileSdk's platform package. Since Android 16 QPR2 the SDK names platforms with a minor
 * version (`android-36.1`), and from 37 the release itself is `android-37.0`, as `sdkmanager
 * --list` shows (there's no plain `android-37`); before 37 the release is the plain number.
 */
export function platformPackage(compileSdk: string): string {
  const n = Number(compileSdk)
  return `platforms;android-${Number.isInteger(n) && n >= 37 ? `${n}.0` : compileSdk}`
}

/** The SDK packages the build and the emulator need. */
export function requiredPackages(v: Versions): string[] {
  return [
    'platform-tools',
    'emulator',
    platformPackage(v.compileSdk),
    `build-tools;${v.buildTools}`,
    `ndk;${v.ndk}`,
    CMAKE,
    TV_IMAGE,
  ]
}

/** A package's folder in the SDK: its path with `;` as `/`. */
export const packageDir = (sdk: string, pkg: string) => join(sdk, ...pkg.split(';'))

/** Everything the checks look at, read by `gather()` or written by a test. */
export type Facts = {
  /** `node --version` from the PATH. */
  node: string
  /** JAVA_HOME as the scripts use it (Homebrew's 17 when unset), and its `java -version`. */
  javaHome?: string
  javaVersion?: string
  sdk: string
  sdkExists: boolean
  versions: Versions
  /** Per required package: whether its folder holds `source.properties`, which sdkmanager writes
   *  last, and for a system image whether `system.img` and `vendor.img` are there. */
  packages: Record<string, { installed: boolean; complete: boolean }>
  sdkmanager: boolean
  licenses: string[]
  /** `emulator -accel-check`'s output, or undefined when the emulator isn't there. */
  accel?: string
  /** The AVD's config.ini, or undefined when there's no such AVD. */
  avdConfig?: string
  adb?: string
  maestro: boolean
  freeGB: number
  /** Whether the person's own shell has ANDROID_HOME (for the closing lines). */
  shellHasAndroidHome: boolean
}

export type Check = { name: string; ok: boolean; detail: string; fix?: string[] }

const q = (s: string) => `"${s}"`

/** The checks, in the order they're printed. */
export function checks(f: Facts): Check[] {
  const out: Check[] = []
  const sdkmanager = q(join(f.sdk, 'cmdline-tools/latest/bin/sdkmanager'))

  out.push({
    name: 'Node',
    ok: f.node === NODE_VERSION,
    detail: f.node === NODE_VERSION ? f.node : `${f.node}, but highsea runs on ${NODE_VERSION}`,
    fix: [`export PATH="$HOME/.nvm/versions/node/v${NODE_VERSION}/bin:$PATH"`],
  })

  const major = f.javaVersion?.match(/version "(\d+)/)?.[1]
  out.push({
    name: 'JDK 17',
    ok: major === '17',
    detail: !f.javaHome
      ? 'JAVA_HOME is unset and Homebrew’s openjdk@17 isn’t installed'
      : major
        ? `${major === '17' ? '' : `Java ${major} at `}${f.javaHome}`
        : `no java at ${f.javaHome}`,
    fix: [
      'brew install openjdk@17',
      'export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"',
    ],
  })

  out.push({
    name: 'Android SDK',
    ok: f.sdkExists && f.sdkmanager,
    detail: !f.sdkExists
      ? `nothing at ${f.sdk}`
      : f.sdkmanager
        ? f.sdk
        : `${f.sdk} has no cmdline-tools/latest`,
    fix: [
      'Download the command-line tools for Mac from https://developer.android.com/studio#command-line-tools-only,',
      `then unzip them so that ${join(f.sdk, 'cmdline-tools/latest/bin/sdkmanager')} exists`,
    ],
  })

  for (const pkg of requiredPackages(f.versions)) {
    const state = f.packages[pkg] ?? { installed: false, complete: false }
    out.push({
      name: pkg,
      ok: state.installed && state.complete,
      detail: !state.installed
        ? 'not installed'
        : state.complete
          ? 'installed'
          : 'its download stopped part way (no system image in it)',
      // sdkmanager counts a package as installed once its package.xml is there, so a download
      // that stopped part way is removed before it's fetched again
      fix: [
        ...(state.installed && !state.complete ? [`${sdkmanager} --uninstall ${q(pkg)}`] : []),
        `${sdkmanager} ${q(pkg)}`,
      ],
    })
  }

  const licensed = f.licenses.includes('android-sdk-license')
  out.push({
    name: 'Licences',
    ok: licensed,
    detail: licensed ? `${f.licenses.length} accepted` : 'the SDK’s licence isn’t accepted',
    fix: [`${sdkmanager} --licenses`],
  })

  // `-accel-check` answers `accel:`, a status (0 when usable), its reason, then `accel`
  const accel = f.accel !== undefined && /^accel:\s*\n0\s*$/m.test(f.accel)
  out.push({
    name: 'Acceleration',
    ok: accel,
    detail:
      f.accel === undefined
        ? 'no emulator to ask'
        : (f.accel.trim().split('\n')[2]?.trim() ?? f.accel.trim()),
    fix: [
      'The emulator uses Hypervisor.Framework on Apple silicon: https://developer.android.com/studio/run/emulator-acceleration',
    ],
  })

  const sysdir = f.avdConfig
    ?.match(/^image\.sysdir\.1\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/\/$/, '')
  const wanted = TV_IMAGE.split(';').join('/')
  out.push({
    name: `AVD ${AVD}`,
    ok: sysdir === wanted,
    detail:
      f.avdConfig === undefined
        ? 'not made'
        : sysdir === wanted
          ? wanted
          : `points at ${sysdir ?? 'no image'}, not ${wanted}`,
    // avdmanager create avd, then the TV's 2 GB, the host GPU and 10 GB of data
    fix: ['bun run android:emulator --create'],
  })

  out.push({
    name: 'adb',
    ok: f.adb !== undefined,
    detail: f.adb?.split('\n')[0]?.trim() ?? 'not found',
    fix: [`${sdkmanager} platform-tools`],
  })

  out.push({
    name: 'Maestro',
    ok: f.maestro,
    detail: f.maestro ? 'installed' : 'not installed (it drives the D-pad flow)',
    fix: ['curl -fsSL "https://get.maestro.mobile.dev" | bash   # https://docs.maestro.dev'],
  })

  out.push({
    name: 'Free disk',
    ok: f.freeGB >= DISK_NEEDED_GB,
    detail: `${f.freeGB} GB free${f.freeGB >= DISK_NEEDED_GB ? '' : `, under the ${DISK_NEEDED_GB} GB the build and emulator can take`}`,
    fix: ['bun run clean   # and see docs/architecture.md › Disk'],
  })

  return out
}

/** The report the doctor prints, and whether everything passed. */
export function report(f: Facts): { text: string; ok: boolean } {
  const all = checks(f)
  const width = Math.max(...all.map((c) => c.name.length))
  const lines: string[] = []
  for (const c of all) {
    lines.push(`${c.ok ? '✓' : '✗'} ${c.name.padEnd(width)}  ${c.detail}`)
    if (!c.ok) for (const fix of c.fix ?? []) lines.push(`    ${fix}`)
  }
  const failed = all.filter((c) => !c.ok)
  lines.push('')
  lines.push(
    failed.length
      ? `${failed.length} of ${all.length} missing. Run the commands under each ✗, then bun run android:doctor again.`
      : `Everything is ready. Next: bun run android:emulator, then bun run --cwd apps/client android:tv.`,
  )
  if (!f.shellHasAndroidHome) {
    lines.push('')
    lines.push('The repo’s scripts find the SDK and JDK by themselves. To have adb, emulator and')
    lines.push('sdkmanager in your own shell too, add these to ~/.zshrc:')
    for (const l of shellLines(f.sdk, f.javaHome)) lines.push(`    ${l}`)
  }
  return { text: lines.join('\n'), ok: failed.length === 0 }
}

/** What a command prints, or undefined when it can't run. */
function output(cmd: string, args: string[], env: NodeJS.ProcessEnv): string | undefined {
  const run = spawnSync(cmd, args, { env, encoding: 'utf8', timeout: 30_000 })
  if (run.error || run.status !== 0) return undefined
  return `${run.stdout}${run.stderr}`
}

function readDir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Reads this Mac. */
export function gather(env: NodeJS.ProcessEnv = process.env): Facts {
  const sdk = sdkRoot(env)
  const java = javaHome(env)
  const withTools = androidEnv(env)
  const versions = versionsFrom(readFileSync(CATALOG, 'utf8'))
  const packages: Facts['packages'] = {}
  for (const pkg of requiredPackages(versions)) {
    const dir = packageDir(sdk, pkg)
    const installed = existsSync(join(dir, 'source.properties'))
    const image = pkg.startsWith('system-images;')
    packages[pkg] = {
      installed,
      complete:
        installed &&
        (!image || (existsSync(join(dir, 'system.img')) && existsSync(join(dir, 'vendor.img')))),
    }
  }
  const emulator = join(sdk, 'emulator/emulator')
  const adb = join(sdk, 'platform-tools/adb')
  const config = join(avdHome(env), `${AVD}.avd`, 'config.ini')
  const disk = statfsSync(homedir())
  return {
    // the `node` on the PATH, which Expo and Gradle's Node steps run (Bun answers its own version)
    node: output('node', ['--version'], env)?.trim().replace(/^v/, '') ?? 'not found',
    javaHome: java,
    javaVersion: java ? output(join(java, 'bin/java'), ['-version'], withTools) : undefined,
    sdk,
    sdkExists: existsSync(sdk),
    versions,
    packages,
    sdkmanager: existsSync(join(sdk, 'cmdline-tools/latest/bin/sdkmanager')),
    licenses: readDir(join(sdk, 'licenses')),
    accel: existsSync(emulator) ? output(emulator, ['-accel-check'], withTools) : undefined,
    avdConfig: existsSync(config) ? readFileSync(config, 'utf8') : undefined,
    adb: existsSync(adb) ? output(adb, ['version'], withTools) : undefined,
    maestro: existsSync(join(homedir(), '.maestro/bin/maestro')),
    freeGB: Math.floor((disk.bavail * disk.bsize) / 1e9),
    shellHasAndroidHome: Boolean(env.ANDROID_HOME),
  }
}

if (import.meta.main) {
  const { text, ok } = report(gather())
  console.log(text)
  process.exit(ok ? 0 : 1)
}
