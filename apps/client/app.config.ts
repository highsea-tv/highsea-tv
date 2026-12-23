// SPDX-License-Identifier: AGPL-3.0-only
// The client's Expo config (one-client-platform.md › A): one project for the phone, the TV and the
// web. `expo prebuild` generates the iPhone's native project from it, or with EXPO_TV=1 the Apple
// TV's, which react-native-tvos's config plugin retargets to tvOS
// (https://docs.expo.dev/guides/building-for-tv/); the two share ios/, which is never committed.
// The web is `expo export --platform web`: a single-page app with every resource under /web, where
// the server serves the web client (ADR 0053; https://docs.expo.dev/versions/latest/config/app/
// › web.output and experiments.baseUrl). The desktop app's export (`export:desktop`, with
// EXPO_PUBLIC_HIGHSEA_APP=desktop) is the same at the window's root, where Tauri serves its folder
// of static files (https://v2.tauri.app/start/frontend/).
//
// Since part C's C2 the client is the shipping app: it takes tv.highsea.mobile and tv.highsea.tv
// and the URL scheme `highsea` that connectivity.md's links use (`highsea://connect`, `link` and
// `oidc`), so it installs over the 4.5a app and keeps the servers it knew, since a keychain item
// belongs to the app's bundle identifier and access group
// (https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps).
import type { ExpoConfig } from 'expo/config'
import { nativeFontPaths } from '../../packages/brand/src/native-fonts.ts'
import {
  withAndroidReleaseSigning,
  withAppleTVIcons,
  withLocalHttp,
  withReactNativeDir,
} from '../../packages/native/plugins/index.ts'
import { defaultTheme } from '../../packages/tokens/src/themes.ts'
import pkg from './package.json'

type Plugin = NonNullable<ExpoConfig['plugins']>[number]

const brand = '../../packages/brand/assets/icons'

/** As config-tv reads it (getenv's boolish): `1` or `true` builds for the TV. */
const tv = /^(1|true)$/i.test(process.env.EXPO_TV ?? '')

/** The desktop app's export, at the window's root rather than /web. */
const desktopApp = process.env.EXPO_PUBLIC_HIGHSEA_APP === 'desktop'

/** The default theme's page colour, behind the splash, the root view and the web's page. */
const background = defaultTheme.colors.bg

/** Geist, embedded at build time on the phone and the TV from the brand's manifest of the faces
 *  the apps carry (packages/brand/src/native-fonts.ts); the web loads the same files
 *  (src/fonts.web.ts). */
const fonts: Plugin = ['expo-font', { fonts: nativeFontPaths() }]

/**
 * expo-audio's plugin (https://docs.expo.dev/versions/latest/sdk/audio/#configuration-in-app-config):
 * `enableBackgroundPlayback` adds the `audio` background mode, so music goes on with the screen
 * locked or the app in the background (HT-108); the music player never records, so no microphone.
 */
const audio: Plugin = [
  'expo-audio',
  { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: true },
]

const splash = (imageWidth: number): Plugin => [
  'expo-splash-screen',
  { image: `${brand}/splash/mark.png`, imageWidth, backgroundColor: background },
]

const shared = {
  name: 'highsea',
  slug: 'highsea-client',
  version: pkg.version,
  // highsea://connect, link and oidc (connectivity.md)
  scheme: 'highsea',
  userInterfaceStyle: 'dark',
  backgroundColor: background,
  web: {
    output: 'single',
    // Expo makes favicon.ico's sizes from one image, which can't be an .ico itself: the mark alone
    favicon: `${brand}/web/favicon-192.png`,
    backgroundColor: background,
    themeColor: background,
  },
  experiments: { baseUrl: desktopApp ? '' : '/web' },
} satisfies Partial<ExpoConfig>

const phone: ExpoConfig = {
  ...shared,
  // every orientation in Info.plist (UISupportedInterfaceOrientations; Android's screenOrientation
  // unspecified), since iOS turns a screen only to orientations the app declares
  // (https://docs.expo.dev/versions/latest/config/app/#orientation); each screen then narrows it,
  // the player turning with the phone and the rest upright (src/orientation.ts, HT-58)
  orientation: 'default',
  icon: `${brand}/ios/icon.png`,
  ios: {
    bundleIdentifier: 'tv.highsea.mobile',
    supportsTablet: false,
    icon: {
      light: `${brand}/ios/icon.png`,
      dark: `${brand}/ios/icon-dark.png`,
      tinted: `${brand}/ios/icon-tinted.png`,
    },
    infoPlist: {
      // browsing a declared Bonjour type needs only these two (Apple TN3179)
      NSLocalNetworkUsageDescription:
        'highsea looks for your servers on this network, so you can connect without typing an address.',
      NSBonjourServices: ['_highsea._tcp'],
      // servers at home answer over plain HTTP by their LAN address or .local name
      // (https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  plugins: [
    // with EXPO_TV unset it changes nothing on Apple's platforms
    '@react-native-tvos/config-tv',
    'expo-router',
    'expo-secure-store',
    'expo-web-browser',
    fonts,
    [
      'expo-camera',
      {
        cameraPermission: 'highsea uses the camera to scan the code a TV shows.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    ['expo-video', { supportsBackgroundPlayback: true, supportsPictureInPicture: true }],
    audio,
    splash(96),
  ],
}

/**
 * The Apple TV's part of the TV config: `expo prebuild --platform ios` reads it.
 */
const appleTV: ExpoConfig['ios'] = {
  bundleIdentifier: 'tv.highsea.tv',
  infoPlist: {
    // tvOS never asks for the local network, but browsing still declares the type (Apple TN3179)
    NSBonjourServices: ['_highsea._tcp'],
    NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    ITSAppUsesNonExemptEncryption: false,
  },
}

/**
 * Android TV's part (docs/plans/android-tv.md › T1): `expo prebuild --platform android` reads it.
 * - `package`: the application id an installed app is updated by, the Apple TV's identifier (the
 *   owner's answer 6 of 2026-11-30).
 * - `adaptiveIcon`: the brand's Android icon (docs/brand/logo.md), which the TV's settings and app
 *   lists draw; the apps row draws config-tv's banner (below).
 * - `blockedPermissions`: the TV has no camera and never records. Expo's prebuild applies
 *   expo-camera's config plugin whenever the package is installed (@expo/prebuild-config's
 *   withDefaultPlugins lists it among the legacy plugins), and that plugin adds CAMERA and, by
 *   default, RECORD_AUDIO; expo-camera's own library manifest declares CAMERA too. A blocked
 *   permission is written with `tools:node="remove"`, so the manifest merger drops it from every
 *   library as well (https://docs.expo.dev/versions/latest/config/app/#blockedpermissions).
 * - expo-camera itself is left out of Android's autolinking (package.json's
 *   `expo.autolinking.android.exclude`, https://docs.expo.dev/modules/autolinking/): the TV never
 *   loads it (src/account/camera.tsx), and its native side brings CameraX's ML Kit, Google Play
 *   services and Firebase, which aren't open source, and ML Kit's portrait-only scanner activities.
 *   The Android phone's build, a later plan, links it again.
 */
const androidTV: ExpoConfig['android'] = {
  package: 'tv.highsea.tv',
  adaptiveIcon: {
    foregroundImage: `${brand}/android/adaptive-foreground.png`,
    backgroundImage: `${brand}/android/adaptive-background.png`,
    monochromeImage: `${brand}/android/adaptive-monochrome.png`,
  },
  blockedPermissions: ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO'],
}

/**
 * config-tv's options for both TVs (https://github.com/react-native-tvos/config-tv#readme):
 * `isTV` makes either a TV app; on Android it adds the leanback launcher's intent, marks the
 * touchscreen and faketouch not required and drops the phone's portrait lock (its
 * withTVAndroidManifest). `androidTVRequired` marks `android.software.leanback` required, "for
 * Android TV only", since the phone's Android build is a separate app (the plan's Building (T1));
 * `androidTVBanner` is the 320×180 banner Android asks for as an xhdpi resource, text included
 * (https://developer.android.com/design/ui/tv/guides/system/tv-app-icon-guidelines#banner).
 */
const configTV: Plugin = [
  '@react-native-tvos/config-tv',
  {
    isTV: true,
    tvosDeploymentTarget: '16.4',
    androidTVRequired: true,
    androidTVBanner: `${brand}/android-tv/banner.png`,
  },
]

/**
 * The TV's config, for the Apple TV and Android TV alike: each platform's prebuild reads its own
 * part, and config-tv's `isTV` makes either a TV app (https://docs.expo.dev/guides/building-for-tv/).
 */
const tvApp: ExpoConfig = {
  ...shared,
  ios: appleTV,
  android: androidTV,
  plugins: [configTV, 'expo-router', 'expo-secure-store', fonts, 'expo-video', audio, splash(160)],
}

// plugins written here are applied directly, since ExpoConfig's `plugins` lists names only
// (https://docs.expo.dev/config-plugins/plugins/#apply-a-plugin); Bun's isolated store hides
// react-native from the Podfile's scripts (packages/native/plugins)
export default tv
  ? withLocalHttp(withAndroidReleaseSigning(withAppleTVIcons(withReactNativeDir(tvApp))))
  : withReactNativeDir(phone)
