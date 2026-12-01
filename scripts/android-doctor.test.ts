// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test'
import { delimiter } from 'node:path'
import {
  checks,
  type Facts,
  packageDir,
  platformPackage,
  report,
  requiredPackages,
  TV_IMAGE,
  versionsFrom,
} from './android-doctor.ts'
import { emulatorArgs, withSettings } from './android-emulator.ts'
import { androidEnv, DEFAULT_JDK, shellLines } from './android-env.ts'
import { NODE_VERSION } from './check-node.ts'

const CATALOG = `[versions]
# Android versions
minSdk = "24"
targetSdk = "36"
compileSdk = "37"
buildTools = "37.0.0"
ndkVersion = "27.1.12297006"
agp = "9.2.1"
`
const versions = versionsFrom(CATALOG)
const SDK = '/Users/someone/Library/Android/sdk'

const ACCEL_OK = 'accel:\n0\nHypervisor.Framework OS X Version 26.6\naccel\n'
const AVD_OK =
  'avd.ini.encoding=UTF-8\nimage.sysdir.1=system-images/android-36/android-tv/arm64-v8a/\nhw.ramSize=2048\n'

/** A Mac with everything in place. */
function ready(): Facts {
  return {
    node: NODE_VERSION,
    javaHome: DEFAULT_JDK,
    javaVersion: 'openjdk version "17.0.21.0.3" 2026-10-24\nOpenJDK Runtime Environment Homebrew',
    sdk: SDK,
    sdkExists: true,
    versions,
    packages: Object.fromEntries(
      requiredPackages(versions).map((p) => [p, { installed: true, complete: true }]),
    ),
    sdkmanager: true,
    licenses: ['android-sdk-license', 'android-googletv-license'],
    accel: ACCEL_OK,
    avdConfig: AVD_OK,
    adb: 'Android Debug Bridge version 1.0.41\nVersion 37.0.1',
    maestro: true,
    freeGB: 130,
    shellHasAndroidHome: true,
  }
}

const failing = (f: Facts) => checks(f).filter((c) => !c.ok)

describe('what the build needs', () => {
  test('the versions come from react-native’s catalog', () => {
    expect(versions).toEqual({ compileSdk: '37', buildTools: '37.0.0', ndk: '27.1.12297006' })
    expect(() => versionsFrom('[versions]\nminSdk = "24"\n')).toThrow(/compileSdk/)
  })

  test('platform 37 is the SDK’s android-37.0, an older one its plain number', () => {
    expect(platformPackage('37')).toBe('platforms;android-37.0')
    expect(platformPackage('38')).toBe('platforms;android-38.0')
    expect(platformPackage('36')).toBe('platforms;android-36')
  })

  test('the packages, the TV image among them, and where each lives', () => {
    expect(requiredPackages(versions)).toEqual([
      'platform-tools',
      'emulator',
      'platforms;android-37.0',
      'build-tools;37.0.0',
      'ndk;27.1.12297006',
      'cmake;3.22.1',
      'system-images;android-36;android-tv;arm64-v8a',
    ])
    expect(packageDir(SDK, TV_IMAGE)).toBe(`${SDK}/system-images/android-36/android-tv/arm64-v8a`)
  })
})

describe('the doctor', () => {
  test('a ready Mac passes every check and says what to run next', () => {
    expect(failing(ready())).toEqual([])
    const { text, ok } = report(ready())
    expect(ok).toBe(true)
    expect(text).toContain('Everything is ready')
    expect(text).not.toContain('~/.zshrc')
  })

  test('this Mac before T0: the new packages missing, the TV image half downloaded', () => {
    const f = ready()
    for (const p of ['platforms;android-37.0', 'build-tools;37.0.0', 'ndk;27.1.12297006'])
      f.packages[p] = { installed: false, complete: false }
    f.packages[TV_IMAGE] = { installed: true, complete: false }
    const failed = failing(f)
    expect(failed.map((c) => c.name)).toEqual([
      'platforms;android-37.0',
      'build-tools;37.0.0',
      'ndk;27.1.12297006',
      TV_IMAGE,
    ])
    expect(failed[3]?.detail).toContain('stopped part way')
    // each says the exact sdkmanager command
    expect(failed[0]?.fix).toEqual([
      `"${SDK}/cmdline-tools/latest/bin/sdkmanager" "platforms;android-37.0"`,
    ])
    // the half-downloaded image is removed first, or sdkmanager counts it as installed
    expect(failed[3]?.fix).toEqual([
      `"${SDK}/cmdline-tools/latest/bin/sdkmanager" --uninstall "${TV_IMAGE}"`,
      `"${SDK}/cmdline-tools/latest/bin/sdkmanager" "${TV_IMAGE}"`,
    ])
    const { text, ok } = report(f)
    expect(ok).toBe(false)
    expect(text).toContain('4 of 16 missing')
  })

  test('another Node, another Java, or none', () => {
    const f = ready()
    f.node = '26.6.0'
    f.javaVersion = 'openjdk version "21.0.5" 2024-10-15'
    expect(failing(f).map((c) => c.name)).toEqual(['Node', 'JDK 17'])
    f.javaHome = undefined
    f.javaVersion = undefined
    expect(failing(f).find((c) => c.name === 'JDK 17')?.detail).toContain('JAVA_HOME is unset')
  })

  test('no SDK, no licence, no acceleration', () => {
    const f = ready()
    f.sdkExists = false
    f.licenses = []
    f.accel = 'accel:\n1\nHypervisor.Framework is not available\naccel\n'
    expect(failing(f).map((c) => c.name)).toEqual(['Android SDK', 'Licences', 'Acceleration'])
  })

  test('the AVD missing, or pointing at another image', () => {
    const f = ready()
    f.avdConfig = undefined
    expect(failing(f)[0]).toMatchObject({ name: 'AVD highsea_tv', detail: 'not made' })
    expect(failing(f)[0]?.fix).toEqual(['bun run android:emulator --create'])
    f.avdConfig = 'image.sysdir.1=system-images/android-36/google_apis/arm64-v8a/\n'
    expect(failing(f)[0]?.detail).toContain('google_apis')
  })

  test('no adb, no Maestro, too little disk', () => {
    const f = ready()
    f.adb = undefined
    f.maestro = false
    f.freeGB = 12
    expect(failing(f).map((c) => c.name)).toEqual(['adb', 'Maestro', 'Free disk'])
  })

  test('without ANDROID_HOME in the shell, it prints the lines for ~/.zshrc', () => {
    const f = ready()
    f.shellHasAndroidHome = false
    const { text } = report(f)
    expect(text).toContain('~/.zshrc')
    expect(text).toContain('export ANDROID_HOME=')
    expect(text).toContain('$ANDROID_HOME/platform-tools')
  })
})

describe('the scripts’ environment', () => {
  const exists = () => true

  test('sets ANDROID_HOME, JAVA_HOME and the tools when they’re unset', () => {
    const env = androidEnv({ PATH: '/usr/bin', HOME: '/Users/someone' }, exists)
    expect(env.ANDROID_HOME).toEndWith('Library/Android/sdk')
    expect(env.JAVA_HOME).toBe(DEFAULT_JDK)
    const path = env.PATH?.split(delimiter) ?? []
    expect(path[0]).toBe(`${DEFAULT_JDK}/bin`)
    expect(path.some((p) => p.endsWith('/platform-tools'))).toBe(true)
    expect(path.some((p) => p.endsWith('/emulator'))).toBe(true)
    expect(path.at(-1)).toBe('/usr/bin')
  })

  test('keeps the person’s own, and adds nothing twice', () => {
    const env = androidEnv(
      {
        PATH: `/opt/sdk/platform-tools${delimiter}/usr/bin`,
        ANDROID_HOME: '/opt/sdk',
        JAVA_HOME: '/opt/jdk',
      },
      exists,
    )
    expect(env.ANDROID_HOME).toBe('/opt/sdk')
    expect(env.JAVA_HOME).toBe('/opt/jdk')
    const path = env.PATH?.split(delimiter) ?? []
    expect(path.filter((p) => p === '/opt/sdk/platform-tools')).toHaveLength(1)
  })

  test('no JDK anywhere leaves JAVA_HOME unset', () => {
    expect(androidEnv({ PATH: '/usr/bin' }, () => false).JAVA_HOME).toBeUndefined()
  })

  test('the shell lines use $HOME', () => {
    expect(
      shellLines('/Users/x/Library/Android/sdk'.replace('/Users/x', process.env.HOME ?? ''))[0],
    ).toBe('export ANDROID_HOME="$HOME/Library/Android/sdk"')
  })
})

describe('the emulator', () => {
  test('the AVD gets the TV’s settings, replaced where they are and added where not', () => {
    const out = withSettings('hw.ramSize=1024\nhw.gpu.mode=auto\nhw.lcd.width=1920\n')
    expect(out).toContain('hw.ramSize=2048\n')
    expect(out).toContain('hw.gpu.mode=host\n')
    expect(out).toContain('hw.lcd.width=1920\n')
    expect(out).toContain('disk.dataPartition.size=10G\n')
    expect(out.match(/hw\.ramSize/g)).toHaveLength(1)
    expect(withSettings(out)).toBe(out)
  })

  test('a window by default, none for sweeps, always the host GPU', () => {
    expect(emulatorArgs(false)).toEqual([
      '-avd',
      'highsea_tv',
      '-port',
      '5554',
      '-gpu',
      'host',
      '-no-boot-anim',
    ])
    expect(emulatorArgs(true)).toContain('-no-window')
    expect(emulatorArgs(true)).toContain('-no-audio')
  })
})
