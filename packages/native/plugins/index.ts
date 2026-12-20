// SPDX-License-Identifier: AGPL-3.0-only
// Config plugins the native apps use (ADR 0059), imported by apps/client's app.config.ts.
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withPodfile,
  withXcodeProject,
} from 'expo/config-plugins'

/**
 * `react-native` is react-native-tvos under an alias, which Bun links into each app's node_modules
 * but lists by its real name in its store, so two podspecs miss it: react-native-tvos's own
 * ReactNativeDependencies resolves `react-native` from inside the store, and react-native-svg's
 * rnsvg_find_config looks for a folder named `react-native` beside it. NODE_PATH, the app's
 * node_modules, is searched by every resolve
 * (https://nodejs.org/api/modules.html#loading-from-the-global-folders), as the phone's Jest
 * config does; REACT_NATIVE_NODE_MODULES_DIR is the fix react-native-svg's own error names.
 */
export const withReactNativeDir: ConfigPlugin = (config) =>
  withPodfile(config, (c) => {
    const lines = [
      "ENV['NODE_PATH'] = File.expand_path('../node_modules', __dir__)",
      "ENV['REACT_NATIVE_NODE_MODULES_DIR'] ||= File.expand_path('../node_modules', __dir__)",
    ].join('\n')
    if (!c.modResults.contents.includes(lines))
      c.modResults.contents = `${lines}\n${c.modResults.contents}`
    return c
  })

/** The brand's icons, from an app's own folder (apps/<app>, the project root config plugins get). */
const BRAND_ICONS = '../../packages/brand/assets/icons'
const TV_ICONS = 'App Icon & Top Shelf Image'

/**
 * The brand's own Apple TV catalog (the layered icon at both sizes, the App Store icon and both top
 * shelf images) copied into the asset catalog whole and named as the app icon, as Xcode's tvOS
 * template does (https://developer.apple.com/design/human-interface-guidelines/app-icons#tvOS).
 * config-tv's appleTVImages wants each layer under a distinct file name, which the catalog doesn't
 * have, so it isn't used. apps/client's Apple TV build applies it.
 */
export const withAppleTVIcons: ConfigPlugin = (config) => {
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const catalog = join(
        c.modRequest.platformProjectRoot,
        c.modRequest.projectName ?? '',
        'Images.xcassets',
      )
      mkdirSync(catalog, { recursive: true })
      cpSync(
        join(c.modRequest.projectRoot, BRAND_ICONS, 'tvos', `${TV_ICONS}.brandassets`),
        join(catalog, `${TV_ICONS}.brandassets`),
        { recursive: true },
      )
      return c
    },
  ])
  return withXcodeProject(config, (c) => {
    const configurations = c.modResults.pbxXCBuildConfigurationSection()
    for (const entry of Object.values(configurations)) {
      const settings = (entry as { buildSettings?: Record<string, string> }).buildSettings
      if (settings?.PRODUCT_NAME === undefined) continue
      settings.ASSETCATALOG_COMPILER_APPICON_NAME = `"${TV_ICONS}"`
      settings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS = 'YES'
    }
    return c
  })
}

/** The Gradle properties that name the release key (scripts/android-apk.ts sets them). */
export const SIGNING_PROPERTIES = {
  storeFile: 'HIGHSEA_SIGNING_STORE_FILE',
  storePassword: 'HIGHSEA_SIGNING_STORE_PASSWORD',
  keyAlias: 'HIGHSEA_SIGNING_KEY_ALIAS',
  keyPassword: 'HIGHSEA_SIGNING_KEY_PASSWORD',
} as const

const RELEASE_SIGNING = `
        release {
            if (findProperty('${SIGNING_PROPERTIES.storeFile}')) {
                storeFile file(findProperty('${SIGNING_PROPERTIES.storeFile}'))
                storePassword findProperty('${SIGNING_PROPERTIES.storePassword}')
                keyAlias findProperty('${SIGNING_PROPERTIES.keyAlias}')
                keyPassword findProperty('${SIGNING_PROPERTIES.keyPassword}')
            }
        }`

/** The template's release line, which signs with the debug key (React Native's Caution note). */
const DEBUG_RELEASE =
  /(\n\s*)signingConfig signingConfigs\.debug(\s*\n\s*def enableShrinkResources)/

/**
 * Android's release build signed with a key named by Gradle properties, as React Native's guide
 * does with its MYAPP_UPLOAD_* properties (https://reactnative.dev/docs/signed-apk-android), and
 * with the template's debug key when they're unset: CI builds the APK with the debug key (the
 * owner's answer 8 in docs/plans/android-tv.md). Properties come from `-P`, gradle.properties or
 * ORG_GRADLE_PROJECT_* in the environment
 * (https://docs.gradle.org/current/userguide/build_environment.html#setting_a_project_property),
 * so passwords never reach a file in the project or a command line. Android updates an installed
 * app only from one signed with the same key (https://developer.android.com/studio/publish/app-signing).
 */
export const withAndroidReleaseSigning: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (c) => {
    c.modResults.contents = releaseSigning(c.modResults.contents)
    return c
  })

/** The app's build.gradle with the release signing config added; unchanged when it's there. */
export function releaseSigning(gradle: string): string {
  if (gradle.includes(SIGNING_PROPERTIES.storeFile)) return gradle
  const debug = /signingConfigs \{\n(\s*)debug \{[^}]*\}/
  if (!debug.test(gradle) || !DEBUG_RELEASE.test(gradle))
    throw new Error("withAndroidReleaseSigning: the template's signing configs have moved")
  return gradle
    .replace(debug, (block) => `${block}${RELEASE_SIGNING}`)
    .replace(
      DEBUG_RELEASE,
      `$1signingConfig findProperty('${SIGNING_PROPERTIES.storeFile}') ? signingConfigs.release : signingConfigs.debug$2`,
    )
}

/**
 * Plain HTTP on Android, as the Apple apps' NSAllowsLocalNetworking: servers at home answer by
 * their LAN address or .local name over HTTP, which Android refuses by default from API 28
 * ("cleartext support is disabled by default", https://developer.android.com/privacy-and-security/security-config#CleartextTrafficPermitted).
 * A network security config can't name the local network's addresses (its domain-config lists
 * domains), so the application allows it, `android:usesCleartextTraffic`
 * (https://developer.android.com/guide/topics/manifest/application-element#usesCleartextTraffic),
 * as React Native's template already does in its debug build.
 */
export const withLocalHttp: ConfigPlugin = (config) =>
  withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults)
    app.$['android:usesCleartextTraffic'] = 'true'
    return c
  })
