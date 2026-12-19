// SPDX-License-Identifier: AGPL-3.0-only
// The Android TV release APK's pure parts (scripts/android-apk.ts) and the signing config the
// prebuild writes (packages/native/plugins' withAndroidReleaseSigning), on fixtures: no SDK, no key.
import { describe, expect, test } from 'bun:test'
import { releaseSigning, SIGNING_PROPERTIES } from '../packages/native/plugins/index.ts'
import { apkAbis, gradleArgs, parseProperties, signingEnv } from './android-apk.ts'

/** The template's signing configs and build types, as Expo SDK 58's prebuild writes them. */
const TEMPLATE = `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
        }
    }
`

describe('the release signing config', () => {
  test('adds a release key named by properties, and signs a release with it when it is set', () => {
    const out = releaseSigning(TEMPLATE)
    expect(out).toContain(
      `release {\n            if (findProperty('${SIGNING_PROPERTIES.storeFile}'))`,
    )
    expect(out).toContain(`keyPassword findProperty('${SIGNING_PROPERTIES.keyPassword}')`)
    expect(out).toContain(
      `signingConfig findProperty('${SIGNING_PROPERTIES.storeFile}') ? signingConfigs.release : signingConfigs.debug\n            def enableShrinkResources`,
    )
    // the debug build keeps the debug key
    expect(out).toContain('debug {\n            signingConfig signingConfigs.debug\n        }')
  })

  test('changes nothing the second time, and refuses a template it does not know', () => {
    const once = releaseSigning(TEMPLATE)
    expect(releaseSigning(once)).toBe(once)
    expect(() => releaseSigning('android {}')).toThrow(/signing configs have moved/)
  })
})

describe('the release APK', () => {
  test('reads the key’s properties and hands them to Gradle through the environment', () => {
    const props = parseProperties('# a comment\nalias=highsea-dev\n\npassword = s3cret=x\n')
    expect(props).toEqual({ alias: 'highsea-dev', password: 's3cret=x' })
    expect(signingEnv('/keys', props)).toEqual({
      ORG_GRADLE_PROJECT_HIGHSEA_SIGNING_STORE_FILE: '/keys/highsea-dev.keystore',
      ORG_GRADLE_PROJECT_HIGHSEA_SIGNING_STORE_PASSWORD: 's3cret=x',
      ORG_GRADLE_PROJECT_HIGHSEA_SIGNING_KEY_ALIAS: 'highsea-dev',
      ORG_GRADLE_PROJECT_HIGHSEA_SIGNING_KEY_PASSWORD: 's3cret=x',
    })
    expect(() => signingEnv('/keys', { alias: 'a' })).toThrow(/no password/)
  })

  test('builds both ARM types and leaves x86 out', () => {
    expect(gradleArgs()).toEqual([
      'assembleRelease',
      '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a',
    ])
  })

  test('reads the processor types from the APK’s lib folder', () => {
    const listing = [
      '  Length      Date    Time    Name',
      '   123456  01-01-1981 01:01   lib/arm64-v8a/libhermes.so',
      '   654321  01-01-1981 01:01   lib/armeabi-v7a/libhermes.so',
      '    99999  01-01-1981 01:01   lib/armeabi-v7a/libreactnative.so',
      '     1000  01-01-1981 01:01   assets/index.android.bundle',
    ].join('\n')
    expect(apkAbis(listing)).toEqual(['arm64-v8a', 'armeabi-v7a'])
    expect(apkAbis('')).toEqual([])
  })
})
