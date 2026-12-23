# 0059. The native apps: Expo on React Native, two apps sharing ui-native and the client

- **Status:** Proposed
- **Date:** 2026-10-29

Scoped at Phase 4's checkpoint 4.5 ([phase-4-checkpoint-5.md](../plans/phase-4-checkpoint-5.md)) and started in 4.5a, the phone app on iOS. It stays Proposed until 4.5c, when the TV app and Android have tested it too.

## Context

[ADR 0053](0053-clients-build-and-distribution.md) chose React Native with Expo for the phone and the TV, sharing logic with the web through `@highsea-tv/client` ([ADR 0055](0055-clients-shared-logic.md)). The owner joined the TV and phone checkpoints on 2026-10-29, Apple's platforms first. What 0053 left open: how the apps are laid out in the monorepo, how their native projects are made and built, how they draw the design system, how they find servers and keep tokens, how they play, and how they're tested, all under the owner's rules (exact versions at least two weeks old, AGPL-compatible licences, no network in tests).

## Decision

- **Expo SDK 58 and React Native 0.88**, with Expo Router 58 for the screens as files (`apps/mobile/src/app/`), its protected routes for the gate (C1 before the tabs; [Expo › Protected routes](https://docs.expo.dev/router/advanced/protected/)), and its tab navigator with highsea's own tab bar. The phone app is on `react-native` 0.88.0. The TV app goes on `react-native-tvos` in 4.5b, which can be pinned from 2026-10-31.
- **Two apps, not one with a switch:** `apps/mobile` now and `apps/tv` in 4.5b, each with its own `app.config.ts`, bundle identifier (`tv.highsea.mobile`) and layouts. A prebuild targets one platform, and the prototypes keep separate layouts.
- **Generated native projects:** `ios/` is made by `expo prebuild` from `app.config.ts` and its config plugins, and is never committed ([Expo › Prebuild](https://docs.expo.dev/workflow/prebuild/)). Builds are local and in CI with `xcodebuild`, not EAS Build. Signing stays on the owner's Mac now, and in the `release` environment once there's a membership.
- **Bun's isolated installs work with Metro** as they are. Two of Expo's native packages had to be held together in the root `package.json`'s `overrides`: `expo-modules-core` 58.0.19 with `expo-modules-jsi` 58.0.14. With jsi 58.0.21 the app stops at launch with a missing `createHostObject` symbol, because core 58.0.19 was built against jsi 58.0.14's headers.
- **`@highsea-tv/ui-native`:** the design system for React Native. It has the same components as ui-web, by name and shape, on `@highsea-tv/tokens`' native export. Icons are Lucide through `lucide-react-native`, by ui-web's names, and a test keeps both the names and the glyphs in step. Motion uses Reanimated and respects Reduce Motion.
- **The servers it knows:** `@highsea-tv/client/servers` holds the pure list, as the desktop app's `servers.rs` does. The phone keeps names and addresses in `servers.json` in its documents, and each server's device token in the iOS keychain through expo-secure-store ([Expo › SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/)). Each server gets an SDK `ServerConnection`, which probes its addresses and fails over, over Expo's streaming `fetch`, so the event stream works.
- **Discovery:** a local Expo module (`apps/mobile/modules/discovery`) browses for `_highsea._tcp` with Network framework's `NWBrowser`, and resolves each result with an `NWConnection`. The local-network prompt shows as `NWBrowser` waiting with `PolicyDenied`, and the app explains it as the approved prototype does ([Apple TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)).
- **Single sign-on** opens the server's OIDC start in `ASWebAuthenticationSession` (expo-web-browser's `openAuthSessionAsync`) with PKCE from expo-crypto, back through `highsea://oidc` (RFC 8252, [ADR 0024](0024-sign-in-methods-and-sessions.md)).
- **Playback** is expo-video, which is AVPlayer on iOS ([Expo › Video](https://docs.expo.dev/versions/latest/sdk/video/)):
  - The player is driven by `@highsea-tv/client/player`'s reducer, with the same session flow as the web's (`apps/mobile/src/lib/playback.ts`).
  - It uses the `ios` built-in profile from `@highsea-tv/stream/profiles` ([ADR 0052](0052-device-profiles.md)'s dated section). AVPlayer has no way to ask what it decodes, so the phone doesn't report.
  - The stream is loaded with the device token in a header.
  - Subtitles are fetched as the session's WebVTT and drawn by the app with the person's offset, through `parseCues` and `cuesAt`.
  - Now Playing and the lock screen come from `showNowPlayingNotification`, with the source's title and artwork.
  - AirPlay is `VideoAirPlayButton` with `allowsExternalPlayback`. Picture in picture is AVKit's.
- **Tests:**
  - Jest with `jest-expo` and React Native Testing Library, as [Expo › Unit testing](https://docs.expo.dev/develop/unit-testing/) documents, for components and screens. Its files end in `.jest.tsx`, which Bun's runner leaves alone, and `bun run test` runs Bun's tests, then Jest's.
  - Reanimated uses its Jest resolver and `setUpTests()`, and worklets use their mock, as their testing guides say.
  - Under Bun's isolated installs, `node_modules/.bun` is let through to Babel, and `@babel/runtime` is mapped for the workspace's packages.
  - Logic stays in plain modules tested by Bun.
- **The licence audit** reads the pods: each pod in `Podfile.lock` gets its licence from its spec in `Pods/Local Podspecs` ([CocoaPods › license](https://guides.cocoapods.org/syntax/podspec.html#license)). CI's `native.yml` runs it after a prebuild.

## Consequences

- One codebase gives two apps' layouts, and the TV and Android follow from the same packages. The cost is two configs and two prebuilds.
- Nothing native is committed, so a new Expo SDK is a version bump and a prebuild. The cost is that a local module, like discovery, is the only Swift highsea keeps.
- The phone can't say what it decodes, so its profile is Apple's documented formats. A future report from AVFoundation's asset checks could refine it.
- Expo's native packages have to be held in step by hand when their releases disagree, as core and jsi did. Each override is listed, and dropped once the pinnable versions agree.
- The end-to-end run on the simulator (Maestro) and the TV's D-pad walk (XCUITest) are the plan's, and wait on the owner's word to install Maestro (4.5a's report).

## 2026-10-29: the TV app (checkpoint 4.5b)

- **`apps/tv` is on `react-native-tvos` 0.88.0-0,** pinned two days before it was two weeks old on the owner's word of 2026-10-29, as the phone already was ([Expo › Building for TV](https://docs.expo.dev/guides/building-for-tv/)). `@react-native-tvos/config-tv` 0.1.7 retargets the prebuild to tvOS 16.4 (`EXPO_TV=1 expo prebuild`), with the brand's Apple TV icons from an inline config plugin. Its bundle identifier is `tv.highsea.tv`. The app is written for Android TV too: shared code asks `Platform.isTV`, never the OS, and only discovery and the player have a part per platform.
- **`@highsea-tv/native`** holds what the phone and the TV share beyond drawing, moved out of `apps/mobile`: the servers and their keychain, discovery (the local module is now `packages/native/ios`), the session, media, the player (`playback.ts`) and the interface sounds (`sound.ts`, the sound packs rendered to WAV and played with expo-audio). Its `plugins/` hands CocoaPods `NODE_PATH` and `REACT_NATIVE_NODE_MODULES_DIR`, since Bun's isolated store hides `react-native` from the Podfile's scripts.
- **Focus is tvOS's engine,** reached through react-native-tvos's `Pressable` focus events, `TVFocusGuideView` (`autoFocus` for each row's memory, `destinations` and `trapFocus*` for `tv.md`'s guides) and `useTVEventHandler` for the keys ([react-native-tvos › README](https://github.com/react-native-tvos/react-native-tvos)). `ui-native/tv` lays highsea's model over it: the units, the hero's dwell, the page's lift, Back, and Play/Pause playing the focused title. UIKit's focus engine skips views under 0.01 alpha, hidden views and views without user interaction, so controls that fade keep a trace of opacity or take `pointerEvents` away on purpose ([Apple › About focus interactions](https://developer.apple.com/documentation/uikit/about-focus-interactions-for-apple-tv)).
- **Back** is the Menu key through `TVEventControl`. react-native-screens 4.30.0 took it for UIKit's own back gesture on a pushed screen, so the Menu key never reached JavaScript ([react-native-screens#4618](https://github.com/software-mansion/react-native-screens/issues/4618)). The fix, #4665, is merged and not yet released, so it's backported in `patches/react-native-screens@4.30.0.patch` through Bun's `patchedDependencies`, always on for tvOS. The patch goes when a pinnable release has it.
- **The player** is the phone's engine without picture in picture, Now Playing or AirPlay, which expo-video doesn't list for tvOS. Audio is picked by the server's decision in a new session, as for a transcode, the same on both platforms, so `audioTrack` isn't needed on tvOS (the plan's question 8).
- **The D-pad walk** is an XCUITest on `XCUIRemote` (`apps/tv/uitest/DpadWalk.swift`, run by `scripts/sweeps/tv.ts`). The plan had it added to the generated project by a config plugin; the `xcode` package the plugins edit with has no UI-testing target type, so the test is its own project, generated with XcodeGen from `apps/tv/uitest/project.yml`, and launches the installed app by its bundle identifier ([Apple › XCUIApplication(bundleIdentifier:)](https://developer.apple.com/documentation/xctest/xcuiapplication/init(bundleidentifier:))). `ui-native`'s focus stops carry test ids (`tv:`, the row and index, then the label), which tvOS exposes as accessibility identifiers.
- **The licence audit** also reads pods from CocoaPods' trunk (expo-image's SDWebImage and codecs), from the specs `pod install` keeps in `~/.cocoapods/repos/trunk`, and the TV's pods beside the phone's.

## 2026-11-01: ui-native joined with ui-web (design system 1.1)

[ADR 0060](0060-one-design-system-one-library.md) joins `@highsea-tv/ui-native` and `@highsea-tv/ui-web` as one package, `@highsea-tv/ui`, chosen by the `react-native` export condition. The phone and the TV import `@highsea-tv/ui` (and `@highsea-tv/ui/tv`) and get the React Native renderer. Its controls take their sizes from the tokens' control spec: touch draws 36, with `hitSlop` making up 44, and the TV's controls are the TV rule of the same components rather than components of their own. The phone's Jest maps `react` to the app's copy, as Expo's Metro does in a workspace.

## 2026-11-02: the TV's screens on shared parts (apps-catch-up.md › part B)

Part B brought `apps/tv` up to the prototype. The TV's parts that any app on the TV's rule needs went into `@highsea-tv/ui/tv` rather than into the app, as data-only components that take words, artwork and actions as props and import no router, server, media or sound (the owner, 2026-11-02: one kit, extensible to clients still to come). They are:

- the page: `TvHead` and `TvHeadStop`, `TvPage` and `Kept`, `TvGrid`, `TvWords`, `TvAmbient` and `TvLetterRail`;
- the rows and cards: `TvFilmRow`, `TvFeaturedCard`, `TvNoticeCard` and `TvMenu`;
- a title's page: `TvBackdrop`, `TvRoundAction`, `TvPersonTile`, `TvInfoCard` and `TvProgressLine`;
- the dialogs: `TvSideDialog` and `TvConfirm`.

`apps/tv` keeps only its wiring: the routes, the data hooks, Back and the head's destinations (`kit.tsx`). The library's `library/` routes became `movies/` and `collections/`, as the prototype's are, with `people/[id]` and `alerts` added. The player's Back follows `backStep`, and its Next up follows `filmUpNext`: the next part counts down when Autoplay is on, and three More like this choices wait to be picked. `src/shared/parity.ts` gives each of these parts its reason for being on the React Native side only.

## 2026-11-03: `apps/client`, to replace `apps/mobile` and `apps/tv` (one client platform, part A)

The two apps become one Expo project, `apps/client`, with the web ([ADR 0061](0061-one-client-platform.md)). This undoes "two apps, not one with a switch": one `app.config.ts` gives the iPhone's project, or the Apple TV's with `EXPO_TV=1`, which react-native-tvos's config plugin retargets ([Expo › Building for TV](https://docs.expo.dev/guides/building-for-tv/)). The two share `ios/`, so each prebuild starts it afresh. Both are on `react-native-tvos` 0.88 under the `react-native` alias. The Apple TV icon plugin moved to `@highsea-tv/native`'s `plugins/`, where `apps/tv` takes it too. A screen asks the form-factor rule, never `Platform.isTV` or the OS. What a device can do (haptics, the Menu key, a browser) still asks the platform.

`apps/mobile` and `apps/tv` keep working, and keep shipping, until part B moves their screens and removes them. Until then `apps/client` installs beside them under its own identifiers and scheme.

Two platform behaviours carried over from `apps/tv`:

- **The Menu key** reaches the app on tvOS only while `TVEventControl.enableTVMenuKey()` holds it; letting it go at a screen's root sends Back to the Apple TV's home screen ([react-native-tvos › README](https://github.com/react-native-tvos/react-native-tvos#readme)). `apps/client/src/back-key.ts` holds it or lets it go, from `back.tsx`'s `BackKeys` in one place, and only where `Platform.isTVOS`. Android TV takes Back through `BackHandler` with nothing to hold, and the web's side (`back-key.web.ts`) hears Escape and Backspace as the remote's `menu`.
- **expo-web-browser stays off tvOS.** It has no tvOS module ([Expo › WebBrowser](https://docs.expo.dev/versions/latest/sdk/webbrowser/)), and loading it there fails with a missing native module. So the TV's build leaves its config plugin out, and `apps/client/src/browser.ts` loads it only off the TV. The TV signs in from the phone, by code, and never needs a browser.

The phone's and the TV's tests in `apps/client` run in Jest with `jest-expo`, as `apps/mobile`'s do. Its iPhone and Apple TV mock builds are captured by an XCUITest, `apps/client/uitest`, generated with XcodeGen as the TV's D-pad walk is, for the layout check.

## 2026-11-04: `apps/mobile` and `apps/tv` removed (one client platform, part B2)

With B2, `apps/client` builds the phone and the TV with every films screen, so the two apps are removed ([ADR 0061](0061-one-client-platform.md)'s 2026-11-04 section). `native.yml` builds `apps/client` for iOS and tvOS. Maestro's flow moved to `apps/client/.maestro/`, and the TV's D-pad walk to `apps/client/dpad-walk` (its own XcodeGen project beside the layout check's `uitest/`), launching `tv.highsea.client.tv`. The licence audit reads the pods from `apps/client/ios`, which holds the iPhone's project or the Apple TV's after `prebuild:tv`.

## 2026-11-04: highsea's shipping identifiers (one client platform, part C2)

On the owner's answer 6 to part C's scope, `apps/client` takes the identifiers the 4.5a app shipped under: `tv.highsea.mobile` for the iPhone, `tv.highsea.tv` for the Apple TV, and the URL scheme `highsea`, which connectivity.md's links (`highsea://connect`, `highsea://link` and `highsea://oidc`) already use (`apps/client/app.config.ts`). Until now it built as `tv.highsea.client.mobile` and `tv.highsea.client.tv` with the scheme `highsea-client`, so it installed beside the 4.5a app rather than over it.

An app's keychain items belong to its bundle identifier's access group ([Apple › Sharing access to keychain items among a collection of apps](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps)), so a client installed over the 4.5a app reads the servers and device tokens it kept. `scripts/sweeps/phone.ts`, `tv.ts` and `layout.ts`, the Maestro flow and the two XCUITests launch the new identifiers. The test runners' own XcodeGen projects keep their `tv.highsea.client` prefix: they're separate apps that drive the client and never ship. Installing the client over the 4.5a app on the owner's iPhone is a one-way step the owner takes after C2's checks.

## 2026-11-15: expo-video's player view in the view controller hierarchy on tvOS (one client platform, part E3)

On the TV, focus is the remote's only way through the player, and the player's scrubber (Position) is where it lands. At E3's checks the D-pad walk (`scripts/sweeps/tv.ts`) found focus on the picture instead, with nothing reachable from there. expo-video 58.0.11 (`ios/VideoView.swift`) adds AVPlayerViewController's view to its own as a plain subview, without view controller containment, and with `nativeControls` off that view still takes user interaction. The client's `pointerEvents="none"` on the picture's wrapper (`apps/client/src/player/picture.tsx`) reaches only the wrapper, not the controller's view.

On the owner's decision of 2026-11-15 it's patched in `patches/expo-video@58.0.11.patch` through Bun's `patchedDependencies`, as react-native-screens' Back is ([Bun › Patch dependencies](https://bun.sh/docs/install/patch)), on tvOS only:

- **The controller is a child view controller** of the one that holds the view: `addChild(_:)` while its view is in the hierarchy, then `didMove(toParent:)`, as UIKit's containment asks of a view controller whose view is embedded in another's ([Apple › Creating a custom container view controller](https://developer.apple.com/documentation/uikit/creating-a-custom-container-view-controller), [Apple › addChild(_:)](https://developer.apple.com/documentation/uikit/uiviewcontroller/addchild(_:))). It leaves its parent (`willMove(toParent: nil)`, `removeFromParent()`) when the view leaves the window, before the fullscreen presentation (a child can't be presented) and when the player changes the controller, and comes back after. Inside the hierarchy it's in the focus environments' tree, where the app's focus updates from its root view apply ([Apple › setNeedsFocusUpdate()](https://developer.apple.com/documentation/uikit/uifocusenvironment/setneedsfocusupdate())).
- **Without controls of its own, its view takes no user interaction** (`isUserInteractionEnabled` follows `showsPlaybackControls`), so the focus engine passes it by, as it does every view that can't take user interaction ([Apple › About focus interactions for Apple TV](https://developer.apple.com/documentation/uikit/about-focus-interactions-for-apple-tv)).

Containment alone left focus on the controller's view; with both, it lands on Position, and the walk reaches every stop on every screen, the player's included. An issue is to be filed upstream on expo/expo. The patch goes when a pinnable expo-video release does the same.

## 2026-12-19: the Android TV build (android-tv.md › T1, HT-186)

The one client's TV config has two parts, `appleTV` (`ios`) and `androidTV` (`android`), each read by its own platform's prebuild, with config-tv's options for both ([Expo › Building for TV](https://docs.expo.dev/guides/building-for-tv/)). Android TV is `tv.highsea.tv` (the owner's answer 6), leanback required (`androidTVRequired`, a TV-only app), with the brand's 320×180 banner and adaptive icon. It blocks CAMERA and RECORD_AUDIO, which Expo's prebuild adds by applying expo-camera's plugin whenever the package is installed, and leaves expo-camera out of Android's autolinking: the TV never loads it, and it brought Google's ML Kit, Play services and Firebase, which aren't open source. The release build allows plain HTTP (`android:usesCleartextTraffic`), the counterpart of `NSAllowsLocalNetworking`. Release APKs carry `armeabi-v7a` and `arm64-v8a`, signed by a key named through Gradle properties (`withAndroidReleaseSigning`): a development key outside the repository until T5's release key, the debug key in CI. Android TV still names the `tvos` playback profile until T3's own. The Android phone build is still to come.
