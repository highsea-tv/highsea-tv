// SPDX-License-Identifier: AGPL-3.0-only
// `bun run android:emulator`: boots the highsea_tv Android TV emulator and returns once Android has
// finished starting, leaving it running (docs/plans/android-tv.md › T0).
//
//   bun run android:emulator              boots it in a window, with the host GPU drawing
//   bun run android:emulator --headless   the same without a window, for sweeps (-no-window)
//   bun run android:emulator --stop       shuts it down (adb emu kill)
//   bun run android:emulator --create     makes the AVD again from the TV image, as a TV is set
//
// The emulator's flags are its documented ones (https://developer.android.com/studio/run/emulator-commandline):
// `-avd`, `-gpu host`, `-no-window`, `-no-audio`, `-port`. Android has finished starting when
// `getprop sys.boot_completed` answers 1. The AVD is made with `avdmanager create avd`
// (https://developer.android.com/tools/avdmanager) on the `tv_1080p` device, then given the TV's
// 2 GB, the host GPU and a 10 GB data partition in its config.ini, the values the earlier
// highsea_tv had (the plan's "What's on the Mac now").
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TV_IMAGE } from './android-doctor.ts'
import { AVD, androidEnv, avdHome, sdkRoot } from './android-env.ts'

/** The console port, so the device is always emulator-5554 (the first of the documented range). */
export const PORT = 5554
export const SERIAL = `emulator-${PORT}`
const BOOT_TIMEOUT_MS = 5 * 60_000

/** The AVD's values that make it a TV like the owner's, over avdmanager's defaults. */
export const TV_SETTINGS: Record<string, string> = {
  'hw.ramSize': '2048',
  'hw.gpu.enabled': 'yes',
  'hw.gpu.mode': 'host',
  'disk.dataPartition.size': '10G',
  'hw.keyboard': 'yes',
  'hw.dPad': 'yes',
  showDeviceFrame: 'no',
}

/** config.ini with `settings` set: each key replaced where it is, or added at the end. */
export function withSettings(config: string, settings: Record<string, string> = TV_SETTINGS) {
  const lines = config.split('\n').filter((l, i, all) => l !== '' || i < all.length - 1)
  for (const [key, value] of Object.entries(settings)) {
    const at = lines.findIndex((l) => l.split('=')[0]?.trim() === key)
    if (at >= 0) lines[at] = `${key}=${value}`
    else lines.push(`${key}=${value}`)
  }
  return `${lines.join('\n')}\n`
}

/** The emulator's arguments. */
export function emulatorArgs(headless: boolean): string[] {
  return [
    '-avd',
    AVD,
    '-port',
    String(PORT),
    '-gpu',
    // without a window the GPU is still the host's, through its offscreen surface
    'host',
    ...(headless ? ['-no-window', '-no-audio'] : []),
    '-no-boot-anim',
  ]
}

const env = androidEnv()
const sdk = sdkRoot(env)
const adb = join(sdk, 'platform-tools/adb')

function adbOut(...args: string[]): string {
  const run = spawnSync(adb, args, { env, encoding: 'utf8', timeout: 15_000 })
  return (run.stdout ?? '').trim()
}

/** Whether our emulator answers adb, and has finished starting. */
function state(): 'off' | 'starting' | 'ready' {
  if (
    !adbOut('devices')
      .split('\n')
      .some((l) => l.startsWith(`${SERIAL}\t`))
  )
    return 'off'
  return adbOut('-s', SERIAL, 'shell', 'getprop', 'sys.boot_completed') === '1'
    ? 'ready'
    : 'starting'
}

async function waitFor(want: 'off' | 'ready', timeout = BOOT_TIMEOUT_MS) {
  const until = Date.now() + timeout
  let dots = 0
  while (Date.now() < until) {
    if (state() === want) return true
    if (++dots % 15 === 0)
      console.log(`  still waiting (${Math.round((until - Date.now()) / 1000)} s left)`)
    await Bun.sleep(2000)
  }
  return false
}

async function boot(headless: boolean) {
  const now = state()
  if (now === 'ready') return console.log(`${AVD} is already running as ${SERIAL}.`)
  if (now === 'off') {
    if (!existsSync(join(avdHome(env), `${AVD}.avd`, 'config.ini'))) {
      console.error(`There's no ${AVD} AVD. Run bun run android:doctor, which says how to make it.`)
      process.exit(1)
    }
    const log = join(tmpdir(), `highsea-android-emulator.log`)
    const out = openSync(log, 'w')
    const child = spawn(join(sdk, 'emulator/emulator'), emulatorArgs(headless), {
      env,
      detached: true,
      stdio: ['ignore', out, out],
    })
    child.unref()
    console.log(`Booting ${AVD}${headless ? ' without a window' : ''} (its log: ${log})…`)
  }
  const started = Date.now()
  if (!(await waitFor('ready'))) {
    console.error(
      `${AVD} didn't finish starting in ${BOOT_TIMEOUT_MS / 60_000} minutes; see its log.`,
    )
    process.exit(1)
  }
  console.log(`${AVD} is ready as ${SERIAL} (${Math.round((Date.now() - started) / 1000)} s).`)
  console.log('Next: bun run --cwd apps/client android:tv')
}

async function stop() {
  if (state() === 'off') return console.log(`${AVD} isn't running.`)
  adbOut('-s', SERIAL, 'emu', 'kill')
  if (!(await waitFor('off', 60_000))) {
    console.error(`${AVD} didn't stop within a minute.`)
    process.exit(1)
  }
  console.log(`${AVD} has stopped.`)
}

function create() {
  const avdmanager = join(sdk, 'cmdline-tools/latest/bin/avdmanager')
  const made = spawnSync(
    avdmanager,
    ['create', 'avd', '--force', '-n', AVD, '-k', TV_IMAGE, '-d', 'tv_1080p'],
    { env, stdio: ['pipe', 'inherit', 'inherit'], input: 'no\n' },
  )
  if (made.status !== 0) process.exit(made.status ?? 1)
  const config = join(avdHome(env), `${AVD}.avd`, 'config.ini')
  writeFileSync(config, withSettings(readFileSync(config, 'utf8')))
  console.log(
    `Made ${AVD} from ${TV_IMAGE}, with ${Object.entries(TV_SETTINGS)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}.`,
  )
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const known = ['--headless', '--stop', '--create']
  const unknown = args.filter((a) => !known.includes(a))
  if (unknown.length) {
    console.error(`android:emulator: unknown ${unknown.join(' ')}; it takes ${known.join(', ')}`)
    process.exit(2)
  }
  if (args.includes('--stop')) await stop()
  else if (args.includes('--create')) create()
  else await boot(args.includes('--headless'))
}
