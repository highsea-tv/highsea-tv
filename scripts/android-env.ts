// SPDX-License-Identifier: AGPL-3.0-only
// The Android build's environment on this Mac (docs/plans/android-tv.md › T0), shared by
// `bun run android:doctor`, `bun run android:emulator` and the client's `android:tv`.
//
// React Native's guide sets ANDROID_HOME to the SDK and puts its `emulator` and `platform-tools` on
// the PATH, and asks for JDK 17 (https://reactnative.dev/docs/set-up-your-environment?os=macos&platform=android);
// `sdkmanager` and `avdmanager` live in `cmdline-tools/latest/bin`
// (https://developer.android.com/tools/sdkmanager). The owner's shell profile is theirs, so these
// scripts set the three for themselves when they're unset and the pieces are at their default
// places, as the Node rule does for the PATH.
//
// Run with a command, it runs that command in this environment:
// `bun scripts/android-env.ts expo run:android`.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

/** Where Android Studio and the command-line tools put the SDK on a Mac (React Native's guide). */
export const DEFAULT_SDK = join(homedir(), 'Library/Android/sdk')

/** Homebrew's OpenJDK 17, which doesn't register with /usr/libexec/java_home (its caveats). */
export const DEFAULT_JDK = '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'

/** The AVDs' folder (https://developer.android.com/tools/variables#android_avd_home). */
export const avdHome = (env: NodeJS.ProcessEnv = process.env) =>
  env.ANDROID_AVD_HOME ?? join(env.ANDROID_USER_HOME ?? join(homedir(), '.android'), 'avd')

/** The emulator the TV client is built and driven on. */
export const AVD = 'highsea_tv'

/** The SDK: ANDROID_HOME, then the older ANDROID_SDK_ROOT, then the default place. */
export function sdkRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.ANDROID_HOME || env.ANDROID_SDK_ROOT || DEFAULT_SDK
}

/** JAVA_HOME, or Homebrew's OpenJDK 17 when that's unset and installed. */
export function javaHome(env: NodeJS.ProcessEnv = process.env, exists = existsSync) {
  if (env.JAVA_HOME) return env.JAVA_HOME
  return exists(DEFAULT_JDK) ? DEFAULT_JDK : undefined
}

/** The SDK's tool folders, in the order the PATH gets them. */
export const toolDirs = (sdk: string) => [
  join(sdk, 'platform-tools'),
  join(sdk, 'emulator'),
  join(sdk, 'cmdline-tools/latest/bin'),
]

/** `env` with ANDROID_HOME, JAVA_HOME and the SDK's tools added where they're missing. */
export function androidEnv(
  env: NodeJS.ProcessEnv = process.env,
  exists = existsSync,
): NodeJS.ProcessEnv {
  const sdk = sdkRoot(env)
  const java = javaHome(env, exists)
  const path = (env.PATH ?? '').split(delimiter).filter(Boolean)
  const add = [...(java ? [join(java, 'bin')] : []), ...toolDirs(sdk)].filter(
    (dir) => !path.includes(dir),
  )
  return {
    ...env,
    ANDROID_HOME: sdk,
    ...(java ? { JAVA_HOME: java } : {}),
    PATH: [...add, ...path].join(delimiter),
  }
}

/** The lines that put the same in the owner's own shell, which the doctor prints. */
export function shellLines(sdk = DEFAULT_SDK, java = DEFAULT_JDK): string[] {
  return [
    `export ANDROID_HOME="${sdk.replace(homedir(), '$HOME')}"`,
    `export JAVA_HOME="${java}"`,
    'export PATH="$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin"',
  ]
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (!command) {
    console.error('usage: bun scripts/android-env.ts <command> [args…]')
    process.exit(2)
  }
  const run = spawnSync(command, args, { stdio: 'inherit', env: androidEnv() })
  if (run.error) {
    console.error(run.error.message)
    process.exit(1)
  }
  process.exit(run.status ?? 1)
}
