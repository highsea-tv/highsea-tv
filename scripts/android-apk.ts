// SPDX-License-Identifier: AGPL-3.0-only
// The Android TV release APK (docs/plans/android-tv.md › Building (T1)), from apps/client:
//
//   bun run --cwd apps/client android:tv:apk              prebuild, then the release APK, signed
//                                                         with the development key
//   bun run --cwd apps/client android:tv:apk --debug-key  the same signed with the debug key (CI)
//   bun run --cwd apps/client android:tv:apk --no-prebuild   reuse android/ as it is
//   bun run --cwd apps/client android:tv:keystore         makes the development key, once
//   bun run --cwd apps/client android:tv:install <serial> installs the APK on a device by serial
//
// The release build is `./gradlew assembleRelease` (https://reactnative.dev/docs/signed-apk-android).
// It carries both ARM builds and leaves out x86: TVs often run a 32-bit system on a 64-bit chip
// (the owner's Sony lists armeabi-v7a alone), and the emulator on this Mac is arm64-v8a. React
// Native takes the list from the `reactNativeArchitectures` property, which the generated
// gradle.properties says may be given with -P.
//
// The development key lives outside the repository, in ~/.android beside Android's own debug key
// (or HIGHSEA_ANDROID_KEYS): a PKCS12 keystore and a properties file of mode 600 holding its
// password, made with keytool (https://docs.oracle.com/en/java/javase/17/docs/specs/man/keytool.html)
// reading the password from the environment (`-storepass:env`), so it's never on a command line or
// printed. The build hands it to Gradle as ORG_GRADLE_PROJECT_* variables
// (https://docs.gradle.org/current/userguide/build_environment.html#setting_a_project_property),
// which packages/native/plugins' withAndroidReleaseSigning reads. T5 brings the owner's release key.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { SIGNING_PROPERTIES } from '../packages/native/plugins/index.ts'
import { androidEnv, sdkRoot } from './android-env.ts'

const ROOT = resolve(import.meta.dir, '..')
const CLIENT = join(ROOT, 'apps/client')
export const APK = join(CLIENT, 'android/app/build/outputs/apk/release/app-release.apk')

/** The processor types the release APK carries. */
export const ARCHITECTURES = ['armeabi-v7a', 'arm64-v8a'] as const

/** Where the development key is kept. */
export const keysDir = (env: NodeJS.ProcessEnv = process.env) =>
  env.HIGHSEA_ANDROID_KEYS || join(homedir(), '.android')
export const KEYSTORE = 'highsea-dev.keystore'
export const KEY_PROPERTIES = 'highsea-dev.properties'
export const KEY_ALIAS = 'highsea-dev'

/** `key=value` lines, as Java's properties files write them (no escapes are used here). */
export function parseProperties(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const at = t.indexOf('=')
    if (at > 0) out[t.slice(0, at).trim()] = t.slice(at + 1).trim()
  }
  return out
}

/** The environment that names the key to Gradle, from the key's folder and its properties. */
export function signingEnv(dir: string, props: Record<string, string>): Record<string, string> {
  const password = props.password
  if (!password) throw new Error(`${join(dir, KEY_PROPERTIES)} has no password`)
  const p = (name: string) => `ORG_GRADLE_PROJECT_${name}`
  return {
    [p(SIGNING_PROPERTIES.storeFile)]: join(dir, KEYSTORE),
    [p(SIGNING_PROPERTIES.storePassword)]: password,
    [p(SIGNING_PROPERTIES.keyAlias)]: props.alias || KEY_ALIAS,
    // a PKCS12 keystore has one password for the store and its key (keytool's -keypass)
    [p(SIGNING_PROPERTIES.keyPassword)]: password,
  }
}

/** Gradle's arguments for the release APK. */
export const gradleArgs = () => [
  'assembleRelease',
  `-PreactNativeArchitectures=${ARCHITECTURES.join(',')}`,
]

/** The processor types an APK carries, from `unzip -l`'s listing of its lib/ folder. */
export function apkAbis(listing: string): string[] {
  const abis = new Set<string>()
  for (const m of listing.matchAll(/\blib\/([^/\s]+)\/[^\s]+\.so\b/g)) if (m[1]) abis.add(m[1])
  return [...abis].sort()
}

/** The newest build-tools folder, for apksigner. */
function buildTools(sdk: string): string | undefined {
  const dir = join(sdk, 'build-tools')
  if (!existsSync(dir)) return undefined
  const versions = spawnSync('ls', [dir], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const last = versions.at(-1)
  return last ? join(dir, last) : undefined
}

function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }) {
  const r = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (r.error) throw r.error
  if (r.status !== 0) process.exit(r.status ?? 1)
}

function keystore() {
  const dir = keysDir()
  const store = join(dir, KEYSTORE)
  if (existsSync(store)) {
    console.log(`the development key is already at ${store}; nothing changed`)
    return
  }
  mkdirSync(dir, { recursive: true })
  const password = randomBytes(24).toString('base64url')
  const env = { ...androidEnv(), HIGHSEA_KEY_PASSWORD: password }
  // a 4,096-bit RSA key valid for 30 years, as the plan's release key will be
  run(
    'keytool',
    [
      '-genkeypair',
      '-keystore',
      store,
      '-storetype',
      'PKCS12',
      '-alias',
      KEY_ALIAS,
      '-keyalg',
      'RSA',
      '-keysize',
      '4096',
      '-validity',
      '10950',
      '-dname',
      'CN=highsea development',
      '-storepass:env',
      'HIGHSEA_KEY_PASSWORD',
    ],
    { env },
  )
  const props = join(dir, KEY_PROPERTIES)
  writeFileSync(
    props,
    `# highsea's Android development key (scripts/android-apk.ts); never commit or share it\nalias=${KEY_ALIAS}\npassword=${password}\n`,
    { mode: 0o600 },
  )
  chmodSync(store, 0o600)
  console.log(`made the development key: ${store} (its password in ${props}, mode 600)`)
}

function build(args: string[]) {
  const debugKey = args.includes('--debug-key')
  let signing: Record<string, string> = {}
  if (!debugKey) {
    const dir = keysDir()
    const props = join(dir, KEY_PROPERTIES)
    if (!existsSync(props) || !existsSync(join(dir, KEYSTORE))) {
      console.error(
        `no development key in ${dir}: make it with \`bun run --cwd apps/client android:tv:keystore\`, or build with --debug-key`,
      )
      process.exit(1)
    }
    signing = signingEnv(dir, parseProperties(readFileSync(props, 'utf8')))
  }
  const env = { ...androidEnv(), EXPO_TV: '1', EXPO_NO_TELEMETRY: '1' }
  if (!args.includes('--no-prebuild'))
    run('bunx', ['expo', 'prebuild', '--platform', 'android', '--clean'], {
      cwd: CLIENT,
      env: { ...env, CI: '1' },
    })
  const started = Date.now()
  run('./gradlew', gradleArgs(), { cwd: join(CLIENT, 'android'), env: { ...env, ...signing } })
  const seconds = Math.round((Date.now() - started) / 1000)
  report(seconds, debugKey ? 'the debug key' : `the development key (${keysDir()})`)
}

function report(seconds: number, key: string) {
  const bytes = statSync(APK).size
  const listing = spawnSync('unzip', ['-l', APK], { encoding: 'utf8' }).stdout
  const sha = spawnSync('shasum', ['-a', '256', APK], { encoding: 'utf8' }).stdout.split(' ')[0]
  console.log(`\n${APK}`)
  console.log(`  ${(bytes / 1024 / 1024).toFixed(1)} MB (${bytes} bytes), Gradle ${seconds} s`)
  console.log(`  processor types: ${apkAbis(listing).join(', ')}`)
  console.log(`  SHA-256 ${sha}`)
  console.log(`  signed with ${key}`)
  const tools = buildTools(sdkRoot())
  if (tools) {
    const v = spawnSync(join(tools, 'apksigner'), ['verify', '--print-certs', APK], {
      encoding: 'utf8',
      env: androidEnv(),
    })
    const cert = v.stdout.split('\n').find((l) => l.includes('certificate SHA-256 digest'))
    console.log(`  ${v.status === 0 ? 'apksigner verified it' : 'apksigner failed'}; ${cert ?? ''}`)
  }
}

function install(args: string[]) {
  const serial = args.find((a) => !a.startsWith('-'))
  if (!serial) {
    console.error(
      'usage: bun run --cwd apps/client android:tv:install <serial> (from `adb devices`)',
    )
    process.exit(2)
  }
  if (!existsSync(APK)) {
    console.error(`no APK at ${APK}: build it with \`bun run --cwd apps/client android:tv:apk\``)
    process.exit(1)
  }
  run('adb', ['-s', serial, 'install', '-r', APK], { env: androidEnv() })
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'keystore') keystore()
  else if (command === 'build') build(args)
  else if (command === 'install') install(args)
  else {
    console.error(
      'usage: bun scripts/android-apk.ts keystore | build [--debug-key] [--no-prebuild] | install <serial>',
    )
    process.exit(2)
  }
}
