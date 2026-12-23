# Plan: the Android TV client

- **Status:** scoped on 2026-11-30 (HT-125); **approved** on 2026-11-30 with [the owner's answers](#the-owners-answers) (every recommendation). T0 is built (HT-126); T1 is built (HT-186) and signed off by the owner on 2026-12-19; T2 has started.
- **Asked for by the owner on 2026-11-30:** "the next thing i'd like to start working on is the android tv client".
- **Gate:** each part below is reviewed by the owner before the next starts. Part T0 is the ground: nothing else starts until the app can be built, installed and driven on a local Android TV emulator on this Mac, with a repo command for each step. Part T1 then puts the app on the owner's TV before anything else is polished.
- **Parent plans:** [phase-4-checkpoint-5.md](phase-4-checkpoint-5.md) › [Android and Android TV (4.5c)](phase-4-checkpoint-5.md#android-and-android-tv-45c), which this plan replaces for the TV, and [phase-5-real-use.md](phase-5-real-use.md), whose answer 13 held 4.5c "until the owner has an Android device to use it on". The owner has one now and moved it forward. [phase-3-server.md](phase-3-server.md)'s standing rules apply.

## Read first

1. [phase-4-checkpoint-5.md](phase-4-checkpoint-5.md): 4.5c, the owner's answers, and 4.5a's and 4.5b's progress, for what the Apple TV taught (Hermes' missing `Intl`, the keychain on an unsigned build, focus asked for again on each screen).
2. [one-client-platform.md](one-client-platform.md) and [part E](one-client-platform-e.md): the one client and why Android TV comes from the same project.
3. ADRs [0059](../adr/0059-native-apps.md) (native apps, Proposed until Android is checked), [0053](../adr/0053-clients-build-and-distribution.md) (build and distribution, Proposed for the same reason), [0052](../adr/0052-device-profiles.md) (device profiles), [0061](../adr/0061-one-client-platform.md), [0060](../adr/0060-one-design-system-one-library.md), [0062](../adr/0062-next-branch-and-ci-by-branch.md) (its section of 2026-11-30 on GitHub's short macOS runners), [0058](../adr/0058-desktop-app.md) (the desktop app's updater, the model for T5), [0020](../adr/0020-discovery-port.md) and [0065](../adr/0065-music-on-the-server.md)'s section on gapless and loudness.
4. [install-simplicity.md](install-simplicity.md) › E (discovery with `NsdManager`, the stores' conditions).
5. The specs the TV is built to, which are locked: [connectivity.md](../product/connectivity.md), [player.md](../product/player.md) › TV, [client-home.md](../product/client-home.md), [client-library.md](../product/client-library.md), [client-detail.md](../product/client-detail.md), [client-settings.md](../product/client-settings.md), [music.md](../product/music.md), and the TV prototypes in `design/prototypes/src/tv/`. Nothing here changes them.
6. [docs/architecture.md § Commands](../architecture.md#commands) and `scripts/sweeps/README.md`, where T0 writes the Android setup down.
7. The code: `apps/client/app.config.ts`, `apps/client/src/back-key.ts`, `apps/client/src/tv-focus.tsx`, `apps/client/src/player/tv.tsx` and `picture.tsx`, `packages/ui/src/native/tv/` (`focusable.tsx`, `engine.tsx`), `packages/native/src/` (`device.ts`, `discovery.ts`, `nearby.ts`, `playback.ts`, `server-store.ts`, `now-playing.ts`) and `packages/native/ios/` (the discovery module), `apps/client/src/music-player/output-native.ts`, `apps/client/dpad-walk/`, `apps/client/uitest/`, `scripts/sweeps/README.md`, `.github/workflows/native.yml` and `release.yml`.

## Goal

highsea runs on the owner's Sony Google TV as it runs on the Apple TV: it finds the server, signs in with the phone or a password, and every TV screen works with the remote, as the locked prototypes draw it. Films and episodes play on the TV's own decoders, sent as they are where the TV can play them, because the app tells the server what the TV decodes. Music plays gapless with even loudness. The app is built in CI on Linux, signed with the owner's own key, reaches the TV without a store, and updates itself. The guides say how. ADRs 0053 and 0059 become Accepted.

## Out of scope

- **The Android phone build** (answered: [answer 2](#answered-before-review)). It comes from the same project without `EXPO_TV`, so it would add a second prebuild and CI job, touch layouts at phone sizes on Android (the safe areas, the system bars, the soft keyboard), the phone's own permissions (the camera for pairing, notifications, `ACCESS_LOCAL_NETWORK` on Android 17), predictive back, and a phone check on an emulator and a real phone. It's a later plan once the TV has shipped; nothing here blocks it, and the shared parts T2 and T3 build (discovery, the device report) serve it too.
- **The owner's TCL Roku TV.** It runs Roku OS, not Android TV, and can't run this app. A Roku app is written in Roku's own languages, "SceneGraph and BrightScript … SceneGraph is Roku's proprietary object-oriented XML framework … BrightScript is Roku's scripting language" ([Roku › Getting started](https://developer.roku.com/dev/docs/getting-started)), so it would be a separate app outside the one React Native client, against [one place for everything](one-client-platform.md). A possible later item, not planned.
- **Fire TV.** Fire OS "is a fork of Android, so if your app runs on Android, it will most likely run on Amazon's Fire devices too" ([Amazon › Fire OS overview](https://developer.amazon.com/docs/fire-tv/fire-os-overview)), but Amazon's newer devices run Vega OS, which is React Native for Vega, not Android ([install-simplicity.md](install-simplicity.md) › E). Fire OS is a later item ([question 4](#open-questions-for-the-owner)); Vega is its own platform.
- **Google Play.** Internal testing is a later decision ([question 3](#open-questions-for-the-owner)); nothing here uploads anything.
- **Google TV's home screen** (Continue watching on the launcher, through the Engage SDK or the older Watch Next channel). A later item ([later](#google-tvs-home-screen-later)).
- **Downloads to a device (4.6).** The TV has none in the specs.
- **Any change to the locked design.** The TV prototypes are the reference. Where Android forces a difference, it's the smallest one, listed in that part's report.

## Answered before review

On 2026-11-30, before this plan's review, the coordinator passed on the owner's answers:

1. **The device:** the owner has a **Sony Google TV**, the real device every part is checked on. Its model and Android TV OS version aren't known yet ([question 1](#open-questions-for-the-owner)). The owner also has a TCL Roku TV, which can't run the app ([Out of scope](#out-of-scope)).
2. **Android TV only.** The Android phone build is out of scope for now.
3. **Beside Phase 5** (the coordinator's call): this work runs beside Phase 5's remaining parts, which mostly wait on the owner's real use and review. Phase 5's findings keep their priority when they need a fix; this plan's parts fill the time between.
4. **A local Android setup first** (the owner's word, passed on by the coordinator): a local way to develop and test against Android on this Mac is essential, and it's the first gated part's ground. Nothing else starts until the app can be built, installed and driven on a local Android TV emulator. That is [T0](#android-on-this-mac-t0).

## Where things stand

More of this is in place than the "4.5c" label suggests, because 4.5b wrote the TV for Android TV as much as tvOS ([4.5b's progress](phase-4-checkpoint-5.md#progress), the owner's request of 2026-10-29: "shared code asks `Platform.isTV`, not the OS").

- **One project.** `apps/client` is Expo SDK 58.0.11 on `react-native-tvos` 0.88.0-0 with `@react-native-tvos/config-tv` 0.1.7. `app.config.ts` has two configs, the phone's and the Apple TV's (`EXPO_TV=1`); both prebuild `--platform ios` only. There's no Android config, no `android/` and no Android script.
- **The platform is named in two places.** `packages/native/src/device.ts` already answers `androidtv` for `deviceClient` on a non-Apple TV, and the server's `DeviceInput` accepts `androidtv` (`packages/api-contract/src/accounts.ts`). `playbackProfile` answers `tvos` on any TV, which is wrong on Android and is T3's.
- **Focus.** `Focusable` and the TV's parts (`packages/ui/src/native/tv/`) use react-native-tvos's props, `TVFocusGuideView` and `useTVEventHandler`, which the fork implements on Android TV too. `tv-focus.tsx` asks again for a screen's stop because tvOS's preferred focus is asked once; why Android's engine needs it or not is T2's to find.
- **Back.** `back-key.ts` hears `BackHandler`'s `hardwareBackPress`, which react-native-tvos sends for Android TV's Back; a handler that passes lets Android leave the app. `holdMenuKey` is tvOS's alone.
- **Discovery** is a local Expo module on `NWBrowser` (`packages/native/ios/HighseaDiscoveryModule.swift`, `expo-module.config.json` lists only `apple`). On Android, `requireNativeModule('HighseaDiscovery')` would throw today.
- **The keychain.** `server-store.ts` keeps tokens through expo-secure-store, whose config plugin (on by default, `configureAndroidBackup`) keeps its entries out of Android's backups.
- **The player.** expo-video 58.0.11, which on Android is Media3 1.9.1 (ExoPlayer, its HLS and session modules; expo-video's `android/build.gradle`). highsea draws its own controls (`nativeControls={false}` in `picture.tsx`) and its own subtitles from the session's WebVTT, and changes the sound by a new session. Now Playing is turned off on any TV (`playback.ts`). highsea's patch to expo-video touches iOS files only.
- **Music** plays through expo-audio's playlist (`output-native.ts`, HT-117), which has an Android side (`AudioPlaylist.kt` over ExoPlayer).
- **The brand** already has the Android TV banner, 320×180 and 1280×720 (`packages/brand/assets/icons/android-tv/`, [docs/brand/logo.md](../brand/logo.md)), and Android's adaptive icons.
- **Checks on the Apple TV:** `scripts/sweeps/tv.ts` is an XCUITest D-pad walk (`apps/client/dpad-walk/`), `layout.ts` compares screens on the web, iPhone and Apple TV, and `native.yml` builds iOS and tvOS on `macos-26`.
- **This Mac** (read on 2026-11-30, nothing installed or changed): an Apple M2 Max with 64 GB of memory, macOS 26.6.2, 132 GiB free (`df`). [T0](#android-on-this-mac-t0) has the details. In short:
  - an Android SDK at `~/Library/Android/sdk` from 2026-10-29 (1.8 GB), without the versions this React Native needs;
  - a TV system image whose download never finished;
  - two AVDs that were never booted;
  - Homebrew's OpenJDK 17;
  - Maestro.
  
  There's no Android Studio, no `ANDROID_HOME`, and no `adb` on the PATH. The repository documents none of it.

## The parts, and their size

There are six gated parts, each a task or two:

- T0 makes Android local on this Mac.
- T1 puts the app on the owner's TV.
- T2 makes it right screen by screen.
- T3 plays films and episodes.
- T4 plays music.
- T5 ships it.

From T1 on, each part is reviewed on the TV.

| Part | What the owner sees | Rough size | Touches |
| --- | --- | --- | --- |
| **T0. Android on this Mac** | `bun run android:doctor` says what's missing, then that everything's ready; the Android TV emulator boots with one command; `bun run --cwd apps/client android:tv` builds highsea, installs it and opens it there; a Maestro flow drives it with the D-pad | 1 day, most of it downloads | the SDK on this Mac (with the owner's go-ahead), `scripts/android-doctor.ts`, scripts in `package.json` and `apps/client/package.json`, the Android TV config's first lines in `app.config.ts`, `docs/architecture.md` § Commands, CLAUDE.md's commands, the `checks` skill |
| **T1. On the TV** | highsea in the TV's apps row with its banner; sign in by address and code; Home; a film plays (transcoded, to be safe) | 1 to 2 days | `app.config.ts`, signing, `device.ts`'s profile, discovery's guard, `native.yml`, the licence audit |
| **T2. Every screen with the remote** | every TV screen walked with the D-pad and Back; the server found by itself; profiles; signed in again after a restart | 2 to 3 days | `packages/ui/src/native/tv/`, `tv-focus.tsx`, `back-key.ts`, discovery's Android side, the sweeps (`tv.ts`, `layout.ts`) |
| **T3. Playing on the TV's decoders** | films sent as they are where the Sony plays them; subtitles, sound, trickplay, Next up, Skip intro; the remote's play and pause from anywhere | 2 to 3 days | a device report from the TV, the `androidtv` profile, `playback.ts`, the media session |
| **T4. Music** | albums gapless and even in loudness; Next and Previous from the remote; music on while the TV shows other apps | 1 day | `output-native.ts`, expo-audio's service |
| **T5. Shipping** | a signed release on GitHub; the app updates itself; the guide | 1 to 2 days | `release.yml`, `scripts/release.ts`, the keystore in the `release` environment, an update check, `apps/docs/content/watch/android-tv.mdx`, ADRs |

## Progress

- **2026-12-19, T2 started.** The owner signed off T1 and said to move on.
- **2026-12-19, T1 built (HT-186), signed off by the owner on 2026-12-19** after merging [PR #191](https://github.com/highsea-tv/highsea-tv/pull/191) (the full CI run green, the new `androidtv` job included). They approved discovery brought forward from T2. highsea runs on the owner's Sony from a signed release APK; the owner signed in with the phone and played Zoolander.
  - **The Sony** (read with `adb shell getprop` and `wm`, answering [question 1](#open-questions-for-the-owner)): Sony BRAVIA 4K VH2 (`BRAVIA_VH2_UC`), Android TV OS 12 (API 31, build `STT2.230505.001.S176`, security patch 2026-10-01), MediaTek MT5895, ABIs `armeabi-v7a,armeabi` only (a 32-bit system on an `armv8l` kernel, so the APK must carry `armeabi-v7a`), 2.9 GB of memory, a 3840×2160 panel drawn at 1920×1080 and 320 dpi, wired at 192.168.86.33. adb needed no pairing code: `adb connect 192.168.86.33:5555` and the TV's one-time prompt (`docs/architecture.md` corrected).
  - **The config:** `app.config.ts`'s TV config is now its `appleTV` and `androidTV` parts. Android TV adds config-tv's `androidTVRequired` (leanback required) and the 320×180 `android-tv/banner.png`, the brand's adaptive icon, and blocks CAMERA and RECORD_AUDIO: Expo's prebuild applies expo-camera's plugin whenever the package is installed (`@expo/prebuild-config`'s withDefaultPlugins, its legacy list), which adds both. expo-camera is also left out of Android's autolinking (`expo.autolinking.android.exclude`), since the TV never loads it and its native side brought ML Kit, Google Play services and Firebase (not open source) and ML Kit's portrait-only activities: the APK went from 65.1 to 55.3 MB. The phone's Android build links it again. The iOS side of both configs is unchanged (`expo config --type prebuild` before and after).
  - **Two Android pieces T1 needed beyond the plan:** Android's discovery (`NsdManager` in the local module's Kotlin side, the same events as `NWBrowser`), from T2 on the owner's word of 2026-12-19, since the TV's Choose a server lists only servers it finds; on the Sony it found HIGHSEA.TV at 192.168.86.84:3000 in 2 s and took it without asking. And plain HTTP in the release build (`android:usesCleartextTraffic`, `withLocalHttp`), the counterpart of `NSAllowsLocalNetworking`, without which the found server's public info was refused.
  - **The release APK:** `bun run --cwd apps/client android:tv:apk`, `assembleRelease` with `armeabi-v7a` and `arm64-v8a`, signed with a development key made by `android:tv:keystore` at `~/.android/highsea-dev.keystore` (PKCS12, RSA 4,096, 30 years; its password in a mode-600 properties file beside it, given to Gradle through `ORG_GRADLE_PROJECT_*`); certificate SHA-256 `f6629f55…2960eb270`. 55.3 MB; Gradle 2 min 51 s with its cache warm (5 min 43 s the first time). `android:tv:install <serial>` is `adb -s <serial> install -r`.
  - **Playback:** Android TV keeps sending the `tvos` profile until T3's own, since a server refuses a profile it doesn't know and the NAS runs 0.4.22. Zoolander played at 14 minutes with its subtitles drawn, video on the Sony's `OMX.MTK.VIDEO.DECODER.AVC` hardware decoder and sound on `c2.android.aac.decoder`; the screenshot shows the picture, not black, on this Sony. The app used 235 MB (PSS) after playing.
  - **CI and licences:** `native.yml`'s `androidtv` job on `ubuntu-24.04` in the heavy tier (the bundle check `client-androidtv`, the APK with the debug key, the licence audit), not yet run. The audit reads the release build's runtime classpath (`gradlew :app:dependencies`) and each library's POM: 176 Maven libraries, Apache-2.0, MIT and BSD, two plain "BSD License" POMs reviewed into the exceptions.
  - **The emulator:** the TV image's system image had gone missing since T0 (only the kernel left, the folder changed 2026-12-07) and was downloaded again (8.1 GB). The release APK installs and passes the Maestro first-screen flow in 14 s, without the debug build's LogBox banner. Its network is the emulator's own, so discovery shows only on the Sony.
  - **For T2:** the leftover implied features (`android.hardware.wifi` from expo-network's ACCESS_WIFI_STATE, which only Google Play reads); Sign in with your phone shows "…" for a moment before the code; the D-pad walk on the Sony; the app's memory over a long Library scroll on a 2.9 GB TV.
  - **Not proven:** the `androidtv` CI job (runs with `full-ci` or nightly), a photo of the TV, the password sign-in, the TV restarted while signed in (T2).
- **2026-12-19, T1 started (HT-186).** The owner's word of 2026-12-19, "focus on getting the android tv client app built and working on my tv", moves the work on from T0's gate to T1: the Android TV config, a signed release APK, `native.yml`'s Linux build, and highsea on the owner's Sony.
- **2026-11-30, T0 built (HT-126), waiting at its gate.** The owner's nine answers are recorded ([below](#the-owners-answers)) and the plan approved.
  - **The commands:** `bun run android:doctor` (`scripts/android-doctor.ts`, reading only, with tests on fixtures), `bun run android:emulator` (`--headless`, `--stop`, `--create`; `scripts/android-emulator.ts`), `bun run --cwd apps/client android:tv` and `prebuild:android-tv`, all setting `ANDROID_HOME`, `JAVA_HOME` and the PATH for themselves (`scripts/android-env.ts`); `bun run clean` removes `apps/client/android`. Written down in `docs/architecture.md` › Commands (Android on the Mac), CLAUDE.md, `scripts/sweeps/README.md` and the `checks` skill.
  - **Installed on this Mac** with `sdkmanager`: platform 37 (`platforms;android-37.0`: from 37 the SDK names the release with its minor version, and there's no plain `android-37`), build-tools 37.0.0 (192 MB), NDK 27.1.12297006 (2.4 GB), and the Android TV image for API 36 on ARM64 again (8.2 GB unpacked, more than the 2 to 4 GB guessed; `sdkmanager` counted the half-downloaded one as installed, so it was removed with `--uninstall` first). Gradle added CMake 3.22.1 (94 MB) by itself on the first build, the Android Gradle plugin's default for React Native's C++, so the doctor asks for it too. The `highsea_tv` AVD was made again (`--create`); `highsea_phone` and its half-downloaded `google_apis` image are untouched. The Google TV image for API 36 on ARM64 exists (`system-images;android-36;google-tv;arm64-v8a`) but wasn't installed, as answer 7 named the Android TV one.
  - **Disk:** the SDK went from 1.8 to 13 GB, the AVD's data 3.5 GB after a few boots, Gradle's cache 3.9 GB, and `apps/client/android` 1.2 to 1.5 GB (removed by `bun run clean`): about 19 GB in all, against the 10 to 25 GB expected.
  - **Times:** the emulator boots in 37 seconds (headless). The first `android:tv` took 5 min 15 s to the app opening (Gradle 5 min 6 s, 309 tasks run); a rebuild with nothing native changed 11 s (Gradle 4 s); after `bun run clean`, the prebuild and build again with Gradle's cache warm 44 s (Gradle 39 s).
  - **Two app changes beyond the config, both needed to see the first screen:** discovery's guard (`requireOptionalNativeModule`, so browsing fails at once on Android as on the web, instead of the app stopping on "Cannot find native module 'HighseaDiscovery'"), which the plan had in T1; and no screen orientation on a TV, since Android TV letterboxed the phone's portrait lock into a 9:16 column (`requestedOrientation=SCREEN_ORIENTATION_PORTRAIT`, `letterboxReason=FIXED_ORIENTATION`); tvOS ignored it, so the Apple TV doesn't change. The TV config gained `android.package` `tv.highsea.tv` (answer 6), the least a prebuild needs; its iOS side is unchanged (`expo config --type prebuild` before and after differ in `android` alone).
  - **The emulator's decoders** (`adb shell dumpsys media.player`): `c2.goldfish.*` for H.264, HEVC, VP8 and VP9, marked vendor and hardware-accelerated (they hand the work to the Mac); `c2.android.*` software decoders for those and AV1, MPEG-2, MPEG-4, H.263, APV, AAC, MP3, Opus, Vorbis, FLAC, AMR, G.711, IAMF and raw PCM. No AC-3, E-AC-3 or DTS. So T3's report would claim hardware decoding on the emulator that says nothing of a TV.
  - **Driving it:** `apps/client/.maestro/androidtv/first-screen.yaml` passes on the emulator in 17 seconds: Choose a server with Look again focused, the arrows keeping focus there, OK, and Back leaving for the launcher. Seen on the way: the debug build shows React Native's LogBox warning banner (require cycles, a Reanimated warning), which a release build doesn't; the generated manifest asks for CAMERA and RECORD_AUDIO on the TV, from autolinked modules' defaults, for T1 to look at.
  - **Not proven:** the Sony (T1), a release build, playback, any screen past the first, adb over the network (written down, not tried).

## Android on this Mac (T0)

This part comes from the owner's word ([answer 4](#answered-before-review)): nothing else starts until the app can be built, installed and driven on a local Android TV emulator, with repo commands for each step, as the iOS ones are. T0 is only that ground. Its app change is the least a prebuild needs: an Android TV config with config-tv's defaults. T1 adds the banner, the identifier, signing and the Sony.

### What's on the Mac now

Read on 2026-11-30. Nothing was installed or changed, and nothing on the network was read.

- **Shell:** `ANDROID_HOME` is unset, and `adb`, `emulator`, `sdkmanager` and `avdmanager` aren't on the PATH.
- **The SDK** is at `~/Library/Android/sdk`, from 2026-10-29, 1.8 GB in all. It holds:
  - `platforms/android-36` and `build-tools/36.0.0`;
  - `cmdline-tools/latest` (`sdkmanager`, `avdmanager`), emulator 37.2.13 and platform-tools 37.0.1;
  - no NDK.
  
  The licence files are in `licenses/`, `android-sdk-license` and `android-googletv-license` among them, so the licences were accepted then.
- **The system images are incomplete.** `system-images/android-36/android-tv/arm64-v8a` holds 21 MB and `google_apis/arm64-v8a` 33 MB. Each has a kernel (`kernel-ranchu`), `build.prop`, `data/` and the package files, but no system or vendor image. The downloads stopped part way.
- **The AVDs were never booted.** `~/.android/avd/highsea_tv.avd` and `highsea_phone.avd` hold only `config.ini`, with no data or snapshot files. `highsea_tv` asks for:
  - `android-36/android-tv/arm64-v8a`, without the Play Store;
  - 1920×1080 at 320 dpi;
  - 2,048 MB of memory;
  - the host GPU (`hw.gpu.mode=host`);
  - a 10 GB data partition.
- **Java:** Homebrew's `openjdk@17` (17.0.21) is first on the PATH. `~/.zshrc` sets `JAVA_HOME` to `/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home`. macOS's `/usr/libexec/java_home` finds no JDK, since Homebrew's formula doesn't register with it.
- **Acceleration:** `emulator -accel-check` answers `Hypervisor.Framework OS X Version 26.6 … accel`, so the emulator runs hardware-accelerated. On macOS it uses Apple's Hypervisor.Framework ([Android › Configure hardware acceleration](https://developer.android.com/studio/run/emulator-acceleration)).
- **Other tools:** Maestro is at `~/.maestro/bin/maestro`. There's no Android Studio.
- **The repository** documents none of this. `apps/client` has no `android/` and no Android script.

### What the build needs

The generated project's versions come from react-native-tvos 0.88.0-0's `gradle/libs.versions.toml`. Expo's root project plugin (`expo-modules-autolinking` 58.0.16, `ExpoRootProject`) falls back to the same values.

| | Needs | On the Mac |
| --- | --- | --- |
| compileSdk | 37 | 36 only |
| build-tools | 37.0.0 | 36.0.0 only |
| minSdk, targetSdk | 24, 36 | |
| NDK | 27.1.12297006 | none |
| Android Gradle plugin | 9.2.1 | (fetched by Gradle) |
| Kotlin | 2.2.0 | (fetched by Gradle) |
| Gradle | 9.4.1 (the wrapper) | (fetched by the wrapper) |

- **The JDK: 17.**
  - React Native's guide: "we recommend JDK 17. You may encounter problems using higher JDK versions". It suggests Azul Zulu 17 from Homebrew ([React Native › Set up your environment, macOS and Android](https://reactnative.dev/docs/set-up-your-environment?os=macos&platform=android)).
  - Android Gradle plugin 9.2's JDK row: minimum 17, default 17 ([Android › AGP 9.2.0 release notes](https://developer.android.com/build/releases/agp-9-2-0-release-notes)).
  - **Recommended:** keep the Homebrew OpenJDK 17 already set as `JAVA_HOME`. It's an OpenJDK 17 like Zulu, so nothing needs installing ([question 7](#open-questions-for-the-owner)).
- **`ANDROID_HOME` and the PATH.** React Native's guide gives:
  - `export ANDROID_HOME=$HOME/Library/Android/sdk`
  - `export PATH=$PATH:$ANDROID_HOME/emulator`
  - `export PATH=$PATH:$ANDROID_HOME/platform-tools`
  - and, for `sdkmanager` and `avdmanager`, `$ANDROID_HOME/cmdline-tools/latest/bin` too.
  
  The owner's `~/.zshrc` is theirs, so T0 doesn't edit it. The doctor prints these lines. The repo's Android scripts set `ANDROID_HOME` themselves when it's unset and the SDK is at that default place, as the Node rule does for the PATH.
- **The SDK's packages,** installed with `sdkmanager <packages>` ([Android › sdkmanager](https://developer.android.com/tools/sdkmanager)):
  - `"platforms;android-37"`
  - `"build-tools;37.0.0"`
  - `"ndk;27.1.12297006"`
  - the TV image again: `"system-images;android-36;android-tv;arm64-v8a"`. The Google TV image, if `sdkmanager --list` shows one for API 36 on ARM64, is the closer match to the Sony.
  - `platform-tools` and `emulator`, which are there.
  
  Expo's guide asks for "an Android TV system image at API 31 or later" and says "For Apple silicon, choose the ARM 64 image" ([Expo › Building for TV](https://docs.expo.dev/guides/building-for-tv/)). If the first build names a missing package, such as the CMake React Native's C++ step uses, T0 adds it to the doctor's list. `sdkmanager --licenses` confirms the licences; new ones, if any, are accepted then.
- **The AVD.** It's made again once the image is whole: `avdmanager create avd -n highsea_tv -k "system-images;android-36;android-tv;arm64-v8a" -d tv_1080p`, then the old config's values (2 GB, as a TV has; the host GPU; 10 GB of data). Android Studio's device list has both "Android TV" and "Google TV" types ([Android › Create and manage virtual devices](https://developer.android.com/studio/run/managing-avds)).
  - Booted with `emulator -avd highsea_tv -gpu host`, or with `-no-window` for the sweeps.
  - Ready when `adb shell getprop sys.boot_completed` answers `1`.
  - `highsea_phone` stays as it is, since the phone build is out of scope.
- **Video in the emulator.** The UI draws on the host GPU. Decoding is another matter:
  - The emulator's own decoders aren't the TV's, and Android's compatibility definition says codecs named `c2.android.*` or `OMX.google.*` "MUST NOT be characterized as … hardware-accelerated" ([Android 11 CDD › 5.1.10](https://source.android.com/docs/compatibility/11/android-11-cdd)).
  - T0 records the emulator's decoders, each with its name and whether Android marks it hardware-accelerated. Nobody then reads the emulator's playback as the Sony's.
  - The emulator proves the flow (a session starts, HLS plays, subtitles draw), not the TV's decoders, HDR or passthrough.

### The repo's commands

These sit beside the iOS ones:

- **`bun run android:doctor`** (`scripts/android-doctor.ts`) only reads, and installs nothing. It checks:
  - Node 26.11.1;
  - `JAVA_HOME` and `java -version` at 17;
  - the SDK at `ANDROID_HOME` or the default place;
  - each package above, present and complete (a system image with its system and vendor images, not only a kernel);
  - the licence files;
  - `emulator -accel-check`;
  - the `highsea_tv` AVD and the image it points at;
  - `adb`;
  - the free disk.
  
  For each missing piece, it prints the exact command that fixes it and exits non-zero. Its checks are pure functions over what it reads, so its tests use fixtures (no network, no SDK needed).
- **`bun run android:emulator`** boots `highsea_tv` with the host GPU, waits for `sys.boot_completed` and says when it's ready. `--headless` adds `-no-window`.
- **`bun run --cwd apps/client prebuild:android-tv`** runs `EXPO_TV=1 expo prebuild --platform android --clean`.
- **`bun run --cwd apps/client android:tv`** runs `EXPO_TV=1 expo run:android`, from Expo's TV guide. It builds the debug app, installs it on the running emulator or a connected TV, and starts Metro.
- **`bun run clean`** also removes `apps/client/android` and its build output. Gradle's own cache in `~/.gradle` is left alone, as Xcode's is.

### Driving it

- **The D-pad.** A Maestro flow (`apps/client/.maestro/androidtv/`, beside the phone's flow) opens highsea on the emulator, moves with the remote's keys and presses Back. Maestro's `pressKey` takes "Remote Dpad Up/Down/Left/Right/Center" ([Maestro › pressKey](https://docs.maestro.dev/reference/commands-available/presskey)); it has no remote Back key (Maestro 2.11's key list, read at T0), so Back is its `back` command. It takes a screenshot at each stop. `adb shell input keyevent` (`KEYCODE_DPAD_*`, `KEYCODE_BACK`) is the fallback by hand.
- **Screenshots:** `adb exec-out screencap -p`.
- **UI tests:** the screen walk and the layout comparison grow from this flow in T2 (`scripts/sweeps/tv.ts --android`, `layout.ts`), as the XCUITest walk does on tvOS.

### adb to the Sony over the network

T1 uses it, and T0 documents it.

1. Turn on developer options on the TV: Settings › System › About, then press Android TV OS build several times ([Android › Create and run a TV app](https://developer.android.com/training/tv/get-started/create)).
2. Turn on network debugging under Developer options.
3. Connect:
   - On Android TV OS 11 or later: `adb pair <address>:<port>` with the code the TV shows, then `adb connect` ([Android › adb › Connect to a device over Wi-Fi](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi)).
   - On older versions: `adb connect <address>:5555` once debugging over the network is on.

Which applies depends on the Sony's version ([question 1](#open-questions-for-the-owner)). T0 writes the steps into `docs/architecture.md`. T1 follows them on the TV and corrects them to what the Sony shows.

### Where it's written down

- **`docs/architecture.md` § Commands:** an "Android on the Mac" block with the setup (JDK, `ANDROID_HOME`, the packages, the AVD), the four commands, the emulator's limits and adb over the network.
- **CLAUDE.md's Commands:** one line, `bun run android:doctor` then `bun run --cwd apps/client android:tv`, the Android counterpart of the iOS line.
- **`scripts/sweeps/README.md`:** the Maestro flow.
- **The `checks` skill:** when the Android build is checked locally.

### Disk

The doctor reads the free disk. T0's report measures each piece with `du`. Expected:

| Piece | Size |
| --- | --- |
| The TV system image | about 2 to 4 GB unpacked |
| The NDK | about 2 to 3 GB |
| Platform 37 and build-tools 37 | a few hundred MB |
| Gradle's cache | 2 to 4 GB after the first build |
| The app's build output | 1 to 2 GB |
| The AVD's data | grows toward its 10 GB partition as it's used |

That's roughly 10 to 25 GB, against 132 GiB free on 2026-11-30.

### Proof

- The doctor's output before the install (what's missing) and after (all ready).
- `du` for each piece.
- The time of the first build and of a rebuild.
- The emulator's codec list.
- Screenshots: highsea's first screen on the emulator, and the Maestro flow's stops.

## Building (T1)

- **The config.** `app.config.ts` gains an `androidTV` config beside `appleTV`, chosen by `EXPO_TV=1` with `--platform android`, from Expo's TV guide: "Set the `EXPO_TV` environment variable, and run prebuild … `npx expo run:android`" ([Expo › Building for TV](https://docs.expo.dev/guides/building-for-tv/)). T0 has already added the scripts (`prebuild:android-tv`, `android:tv`) and the config's first lines. `android/` is generated and never committed, as `ios/` isn't (ADR 0059); `.gitignore` and `.dockerignore` already leave `android` out ([part D2](one-client-platform-d.md)).
- **What config-tv writes** (read from 0.1.7's `withTVAndroidManifest.js`, matching Android's own rules in [Android › Create and run a TV app](https://developer.android.com/training/tv/get-started/create)):
  - `LEANBACK_LAUNCHER` added to the main intent, without which the app "does not appear in the TV user interface" when loaded with developer tools;
  - `android.hardware.touchscreen` and `android.hardware.faketouch` as not required, and `android.software.leanback`, `required="false"` by default, or `true` with `androidTVRequired`, which "configures the manifest for Android TV only". Recommended: `true`, since this build is TV only and the phone is a separate build;
  - the phone's portrait orientation removed;
  - the banner and TV icon from `androidTVBanner` and `androidTVIcon`, pointed at the brand's `android-tv/banner.png` (320×180, "an xhdpi resource with a size of 320 x 180 px. Text must be included", which the lockup does).
- **The identifier.** The Android application id is what an installed app is updated by, so it can't change later without a reinstall that loses the sign-in. Recommended: `tv.highsea.tv`, the Apple TV's bundle identifier ([question 6](#open-questions-for-the-owner)).
- **The minimum Android version.** The generated project gets `minSdkVersion` 24 (Android 7.0), compiles against 37 and targets 36 (react-native-tvos 0.88's version catalog and Expo's root project plugin, [T0](#what-the-build-needs)). Recommended: keep 24, the default. Every Google TV runs Android TV OS 10 or later, so raising it gains nothing, and the generated project stays as Expo makes it. Targeting 36 also matters for discovery: Android 17's local network permission applies to "apps targeting Android 17" ([Android › Behavior changes, 17](https://developer.android.com/about/versions/17/behavior-changes-17#local-network-protection-permission)), so it arrives with a later Expo SDK, not now ([Discovery](#discovery-t2)).
- **Processor types.** React Native builds `armeabi-v7a`, `arm64-v8a`, `x86` and `x86_64` by default. TVs often ship a 32-bit system on a 64-bit chip, so both ARM builds stay in the APK; the TV's own list is read in T1 with `adb shell getprop ro.product.cpu.abilist`. The x86 builds are left out of the release APK and kept for the emulator in CI (Linux runners are x86_64).
- **Debug and release builds.** Debug: `expo run:android` against Metro, on the emulator and the TV. Release: `./gradlew assembleRelease` in `android/`, an APK the TV installs. An AAB (`bundleRelease`) is only for Google Play, so not before [question 3](#open-questions-for-the-owner).
- **Signing.** Android installs an update only when "you must sign all versions of your app with the same key" ([Android › Sign your app](https://developer.android.com/studio/publish/app-signing)). So:
  - T1 to T4 sign with a development keystore made on this Mac, outside the repository, and a debug key in CI;
  - T5 makes the owner's release keystore (`keytool`, an RSA key of 4,096 bits, valid for 30 years), kept in the GitHub `release` environment as the desktop app's update key is (ADR 0058), with a copy the owner keeps offline. Losing it means every TV reinstalls.
  - A build signed by the development key can't be updated by the release key; the owner reinstalls once at T5.
- **Proof:** the app in the Sony's apps row with its banner, opened with the remote; signed in by address and code (the phone approves it from the QR); Home drawn; Sintel playing. Photos of the TV, screenshots from `adb exec-out screencap` (the video itself is black there, since a secure surface isn't captured), and the release APK's size.

## Every part of the TV client on Android TV

### Focus (T2)

- **The engine.** `Focusable` keeps Android TV's own focus engine through react-native-tvos, as the one client platform chose for both TVs ([one-client-platform.md](one-client-platform.md), question 5). The fork maps `hasTVPreferredFocus`, `requestTVFocus()`, `nextFocus*` and `TVFocusGuideView` onto Android's views ([react-native-tvos › README](https://github.com/react-native-tvos/react-native-tvos#readme)); Android's own guidance is D-pad navigation with "clear focus and selection" ([Android › TV navigation](https://developer.android.com/training/tv/get-started/navigation)).
- **What differs from tvOS, to find and list:**
  - Android moves focus to the nearest view in the pressed direction, not tvOS's geometric search over focus guides, so a guide's `destinations` and a row's ends may land elsewhere. Each difference is fixed in the shared part or listed.
  - `tv-focus.tsx` asks again for a screen's stop because tvOS answers once. Android's `requestFocus` may not need the repeats; they stay unless they misbehave, since they're harmless where focus is already right.
  - The player's chrome hides by fading, relying on tvOS dropping focus "from a view under 0.01 alpha" (`player/tv.tsx`). Android doesn't do that, so the scrubber keeps focus while hidden, which is what the player wants; it's checked, not assumed.
  - expo-video's `PlayerView` must not take focus or keys from highsea's controls. highsea doesn't use expo-video's controls, so the known issue with their focus highlight on Android TV ([expo #37367](https://github.com/expo/expo/issues/37367), "Focused video control not properly highlighted", closed as stale) doesn't apply, but the view under them is checked.
- **The focus ring** is highsea's own (`focusable.tsx`, a box shadow and a lift), drawn the same on every platform. Android draws a default highlight on focused views in some cases; any such highlight is turned off on the stops, not restyled.
- **Proof:** the D-pad walk on the emulator ([Checking it](#checking-it-t0-to-t5)), each screen's stops reached by arrows, and a short screen recording of the Sony.

### The D-pad and Back (T2)

- The arrows, OK and Play/Pause arrive through `useTVEventHandler` as on tvOS.
- **Back** is `hardwareBackPress`, already handled; at a screen's root the handler passes and Android closes the app, which is Android TV's convention (the remote's Home is the launcher's).
- **To check against the docs before relying on it:** Android 16 changes back handling for apps targeting 36 (predictive back by default, `onBackPressed` no longer called; [Android › Behavior changes, 16](https://developer.android.com/about/versions/16/behavior-changes-16)). React Native's activity handles Back through AndroidX's back dispatcher, so it should be unaffected; T1 reads that in the generated `MainActivity` and React Native's source, and T2 checks it on an Android 16 emulator image as well as the Sony.

### The player (T3)

- **Engine:** expo-video on Media3 ExoPlayer, driven by `@highsea-tv/client/player`'s reducer as on every client. HLS through `media3-exoplayer-hls`; direct play of an MP4 or MKV file, which ExoPlayer reads ([Media3 › Supported formats](https://developer.android.com/media/media3/exoplayer/supported-formats)). The stream's device token goes in a header, as on Apple's.
- **Subtitles:** drawn by the app from the session's WebVTT with the person's offset, as on the Apple TV, the same for direct play and HLS. ExoPlayer would draw an HLS subtitle rendition itself in `PlayerView`'s `SubtitleView` (expo-video's `SubtitleUtils.configureSubtitleView`), so its text track stays off; the iPhone's lesson ("a subtitle showed with Subtitles off", 4.5a) is checked here from the start.
- **Audio tracks:** by a new session, as on both Apple platforms (ADR 0052's section of 2026-10-29), so the server's decision picks the track. expo-video does list `audioTrack` on Android (`VideoPlayerAudioTracks.kt`), but one way on every native client is simpler; [question 9](#open-questions-for-the-owner).
- **Trickplay, Next up, Skip intro and credits, Shuffle:** the app's own, unchanged.
- **The media session.** On Android TV, playback should run through a media session so the remote's media keys and Google TV's controls work ([Android › Media apps on TV](https://developer.android.com/training/tv/playback)). expo-video's `showNowPlayingNotification` starts Media3's session service (`ExoPlayerPlaybackService`). `playback.ts` turns it off on every TV because the docs don't list it for tvOS; on Android TV it's turned on.
- **Leaving:** a film pauses and its position is saved when the app goes to the background (Home on the remote), as on the Apple TV; it doesn't play on behind the launcher.
- **Proof:** on the Sony, against the owner's server: an H.264 MKV (direct play or direct stream), a 4K HEVC HDR10 file, a Dolby Vision file if the TV shows it, a film with an E-AC-3 or TrueHD track to a soundbar if there is one, a film with PGS subtitles (burned in), and Sintel's WebVTT; each with the server's decision and its reasons from Now playing, and whether it played.

### Playback profiles (T3, ADR 0052)

- **A device report, for the first time on a native app.** AVPlayer can't be asked what it decodes; Android can. A small Kotlin side of `packages/native` (the same local module as discovery, `expo-module.config.json` gaining `android`) reads:
  - **video decoders** from `MediaCodecList` (`REGULAR_CODECS`): each type, its profiles and levels, and its largest size, from `MediaCodecInfo.CodecCapabilities` and `VideoCapabilities` ([Android › MediaCodecList](https://developer.android.com/reference/android/media/MediaCodecList), [› MediaCodecInfo](https://developer.android.com/reference/android/media/MediaCodecInfo)), hardware decoders only (`isHardwareAccelerated`, API 29), so a software fallback that can't keep up isn't claimed;
  - **HDR** from the display: `Display.getHdrCapabilities()` and, on API 34, `Display.Mode.getSupportedHdrTypes()` ([Android › Display](https://developer.android.com/reference/android/view/Display)): HDR10, HDR10+, HLG, Dolby Vision; and Dolby Vision's own decoder (`video/dolby-vision`) and profiles from the codec list;
  - **audio passthrough** to a receiver (AC-3, E-AC-3, DTS, TrueHD) from `AudioManager`'s direct playback support (`getDirectProfilesForAttributes`, API 33; `isDirectPlaybackSupported`, API 29), which is what Media3's `AudioCapabilities` uses.
  
  It's sent as a `DeviceReport` with `base: 'androidtv'` (the contract's comment gains it), so the server keeps it per device and uses it in place of the built-in profile (ADR 0052's Decision).
- **The built-in `androidtv` profile,** for the first play before a report and for a TV whose report fails: conservative, as ADR 0052 asks ("a codec is in a built-in profile only where the platform's own documentation says it plays"). H.264, HEVC Main and Main 10, VP9, AAC, AC-3 and E-AC-3 decoding are taken from the Android compatibility definition's requirements for television devices ([Android CDD › 5. Multimedia compatibility](https://source.android.com/docs/compatibility/cdd)), each checked against the CDD's own words at T3; MP4, MKV and MPEG-TS containers ([Media3 › Supported formats](https://developer.android.com/media/media3/exoplayer/supported-formats)); HLS played natively by ExoPlayer; subtitles as WebVTT drawn by the app; no HDR until a report says the screen shows it.
- **Which devices matter, and what differs:**
  - **Sony's Google TVs** (the owner's): Sony lists H.264, HEVC and VP8 among the media player's formats ([Sony › Supported file formats for Android TV or Google TV](https://www.sony.com/electronics/support/articles/00202025)) and HDR10, HLG and, on some series, Dolby Vision, model by model ([Sony › Compatible HDR formats](https://www.sony.com/electronics/support/articles/00161421)). Sony's pages don't speak to apps' decoders, so the report is what decides; T3 records the Sony's report beside Sony's table.
  - **Chromecast with Google TV and the Google TV Streamer:** AV1 on the Streamer; Dolby Vision and Atmos passthrough. Not checked: no device.
  - **Nvidia Shield:** broad passthrough, including TrueHD and DTS-HD; older Android TV OS. Not checked.
  - **Fire TV on Fire OS:** Android 9 (API 28) on most devices ([Amazon › Fire TV](https://developer.amazon.com/apps-and-games/fire-tv)), so the report's API 29 and 33 calls fall back to the built-in profile there; a later item.
  - What differs between them is the codec list, HDR and passthrough, which is exactly what the report carries, so no profile per device is written.
- **Profiles' test:** the decision tests gain `androidtv` against every clip, as for every built-in profile, and a report from the Sony recorded as a fixture (no network in tests).

### Music (T4)

- **The output:** expo-audio's playlist on Android (`AudioPlaylist.kt`), ExoPlayer's playlist underneath, behind the same `AudioOutput` seam as HT-117. ExoPlayer moves to the next item without a gap and trims encoder padding where the file says how much, as AVFoundation does; neither promises a sample-exact join. T4 measures the join on the emulator with HT-117's tone cut in three, against its iOS and web figures (1 to 16 ms).
- **Loudness:** one gain per song from the play's levels, as on the Apple TV; the playlist's volume is the same seam.
- **Next and Previous:** from the remote's media keys and Google TV's controls through expo-audio's media session (`setActiveForLockScreen` with `showNextTrack` and `showPreviousTrack`, whose Android side is Media3's `MediaSession`). The playlist's Previous lesson from HT-117 applies unchanged.
- **Background:** `enableBackgroundPlayback` (already in `app.config.ts`) adds expo-audio's foreground service on Android, so music goes on while the TV shows another app, with Google TV's Now playing card ([Android › Display a Now Playing card](https://developer.android.com/training/tv/playback/now-playing)).
- **Proof:** an album played through on the Sony, each song counted once on the server; the join measured on the emulator; Next and Previous from the remote.

### Discovery (T2)

- **`NsdManager`** in the local module's Kotlin side, browsing `_highsea._tcp` and resolving each found service's addresses, sending the same `onFound` and `onState` events as `NWBrowser` ([Android › NsdManager](https://developer.android.com/reference/android/net/nsd/NsdManager)). `discovery.ts` and `nearby.ts` don't change.
- **Permission:** none while the app targets API 36. Android 17 enforces `ACCESS_LOCAL_NETWORK` for apps targeting 37; Android 16 "temporarily used `NEARBY_WIFI_DEVICES`" ([Android › Local network permission](https://developer.android.com/privacy-and-security/local-network-permission)). When a later Expo SDK targets 37, two paths exist: the runtime permission, or NSD's system picker (`FLAG_SHOW_PICKER`), which "allows finding devices without the permission" but shows one server the person picks in a system dialog. The picker doesn't match the locked C1, which lists the servers answering nearby, so the recommendation then is the permission, with C1's asking and refused states, which the phone already draws and `nearby.ts` already handles. Recorded in ADR 0020's section; nothing to build now.
- **Proof:** on the emulator and the Sony, the seeded server and the owner's NAS found by themselves on Choose a server.

### Sign-in and pairing (T1, T2)

- By code with its QR, which the phone (the iPhone app) approves, and by password with two-step codes, on Android TV's own keyboard. Single sign-on isn't offered on the TV (`browser.ts` loads no browser on a TV), unchanged.
- `highsea://` links are the config's `scheme`, which Expo turns into an intent filter. A TV rarely opens links; they matter for the launcher's channels later.

### The keychain's counterpart (T2)

- expo-secure-store on Android keeps values in the app's preferences, encrypted with a key in the Android Keystore ([Expo › SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/)); its config plugin keeps them out of Auto Backup, since a restored entry couldn't be decrypted with a new device's key. `server-store.ts` doesn't change.
- **Proof:** signed in, the app stopped (`adb shell am force-stop`), the TV restarted: still signed in, on Home.

### Profiles and Who's watching (T2)

Shared code with nothing per platform (ADR 0068). Walked with the D-pad: Who's watching at launch, a PIN, switching, and the TV's own profile settings.

### Images and caches (T2)

expo-image is Glide on Android, with its own memory and disk caches. TVs have less memory than phones (often 2 to 3 GB for the whole system), so T2 watches the app's memory on the Sony over a long scroll of Library (`adb shell dumpsys meminfo`) and keeps the posters at the sizes the TV draws them, as `packages/native/src/media.ts` already asks the server for.

### Google TV's home screen (later)

Continue watching on Google TV's own home screen comes through the Engage SDK ([Android › Engage SDK Watch](https://developer.android.com/guide/playcore/engage/watch)) or, on older Android TV, the Watch Next channel ([Android › Add programs to the Watch Next channel](https://developer.android.com/training/tv/discovery/watch-next-add-programs)). Engage is part of Google Play services and its publishing is reviewed by Google, so it waits for Google Play. Not in these parts.

## Checking it (T0 to T5)

- **The emulator on this Mac** is T0's: an ARM64 TV image on Hypervisor.Framework, booted by `bun run android:emulator`, with the host GPU drawing and software decoders playing. It proves the flow on every part; it doesn't prove the Sony's decoders, HDR or passthrough ([T0](#android-on-this-mac-t0)). Memory: the AVD's 2 GB, as a TV has, which this Mac has many times over.
- **The D-pad walk:** Maestro, already installed, presses the Android TV remote's keys (`pressKey` with the remote's D-pad keys, [Maestro › pressKey](https://docs.maestro.dev/reference/commands-available/presskey), and `back` for Back), as 4.5c planned. `scripts/sweeps/tv.ts` gains `--android`, walking the same screens as the XCUITest; `layout.ts` gains Android TV beside the web, iPhone and Apple TV. Both run on the emulator.
- **CI on Linux, not macOS:** an Android build needs no Mac, which matters while GitHub's macOS arm64 runners are short (ADR 0062's section of 2026-11-30). `native.yml` gains an `androidtv` job on `ubuntu-24.04` from T1: the prebuild, `assembleRelease` signed with a debug key, and the bundle's check for the web renderer, in the heavy tier as the iOS and tvOS jobs are. GitHub's Linux runners give the emulator hardware acceleration ([GitHub changelog, 2024-04-02](https://github.blog/changelog/2024-04-02-github-actions-hardware-accelerated-android-virtualization-now-available/)), so the Maestro walk on an x86_64 TV image can run in CI too; that's [question 8](#open-questions-for-the-owner).
- **The licence audit** reads the pods today. The Android build adds Maven libraries (Media3, AndroidX, OkHttp, Glide), each with a licence in its POM; `scripts/license-audit.ts` gains a reader of the resolved Gradle dependencies' POMs, as it reads each pod's spec. Done at T1 so every later part is audited.
- **Only the real TV proves:** the Sony's decoders, HDR and Dolby Vision on its panel, passthrough to a receiver, its focus feel, its memory, discovery on the home network, and how fast it starts. Every part's proof includes the Sony.

## Shipping it to the owner (T1, T5)

- **Sideloading with adb** (T1 onwards): Developer options on the TV (Settings › System › About, pressing Android TV OS build until it says so, as [Android › Run on a physical device](https://developer.android.com/training/tv/get-started/create#run-physical) describes), then USB or network debugging, then `adb connect <tv's address>` and `adb install -r highsea.apk` from this Mac ([Android › adb, connect over Wi-Fi](https://developer.android.com/tools/adb#wireless)). Sony documents installing apps from Google Play only ([Sony › Install applications on Google TV](https://www.sony.com/electronics/support/articles/00147386)), so the steps are Android's own; T1 records them as the Sony shows them.
- **Google's developer verification** doesn't block this. Installs over adb "won't require verification", and for apps outside Google Play "enforcement will only apply to mobile and tablet form factors in the selected regions" ([Android › Developer verification FAQ](https://developer.android.com/developer-verification/guides/faq), updated 2026-03-25). A TV is neither, today. If that changes, the FAQ's limited distribution account ("up to 20 specific devices … without ID verification") covers the owner's TVs. Recorded as a risk.
- **Updates without a store** (T5, [question 2](#open-questions-for-the-owner)). Recommended: the app's own update check, as the desktop app's (ADR 0058's section of 2026-11-30): the release attaches the signed APK and a small `latest-androidtv.json` (version and the APK's SHA-256) to the GitHub release; the app checks it at launch and once a day, and when a newer version is there it offers it in Settings, downloads it, checks the hash and hands it to Android's `PackageInstaller`, which asks the person to confirm. That needs `REQUEST_INSTALL_PACKAGES` and, once, "Install unknown apps" for highsea in the TV's settings ([Android › PackageInstaller](https://developer.android.com/reference/android/content/pm/PackageInstaller)). The server's version is beside it, so the app can say when it's older than its server.
  - Or Obtainium, which installs from GitHub releases and checks for updates itself: nothing to build, but it's a phone-first app on a TV, one more app for the owner to keep, and highsea's guide would depend on it.
  - Or adb only: nothing to build; every update is a command from the Mac.
- **Versions:** `versionName` is the release's version, `versionCode` counts up from it (`scripts/release.ts prepare` sets both, as it sets the Apple build numbers; ADR 0050's section).
- **Google Play's internal testing** (later, [question 3](#open-questions-for-the-owner)): an internal test needs a developer account but no review period; production for a personal account created after 2023-11-13 needs "a closed test … with a minimum of 12 testers who have been opted in continuously for at least 14 days" ([Play Console › Testing requirements for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465)), which an organisation account doesn't, as install-simplicity.md found. A Play TV listing also needs the TV quality review ([Android › TV app quality](https://developer.android.com/docs/quality-guidelines/tv-app-quality)).
- **Fire TV** is its own later item ([question 4](#open-questions-for-the-owner)): Amazon's Appstore or sideloading on Fire OS, the banner set in Amazon's submission rather than the manifest (config-tv's README), and Fire OS's API 28.

## The guides (T5)

- **New:** `apps/docs/content/watch/android-tv.mdx`, "The highsea app for Android TV": installing it (turning on developer options, allowing installs from highsea or adb, until a store), signing in with the phone or a password, the remote's keys (Back, Play/Pause), watching, updates, and what to do when it doesn't find the server. Built from the app, as `apple-tv.mdx` is, with its sources in a comment. "Written for highsea" the release's version.
- **Changed:** `watch/meta.json` lists it; `watch/index.mdx` names Android TV among the apps; the "Get the apps" lines point at the release's APK.
- Screenshots from the emulator, through the `guide` skill.

## ADRs

- **0059 (native apps):** a dated section at each part (the local Android setup and its commands at T0; the Android TV config and identifier at T1; focus, Back and the differences from tvOS at T2; the device report at T3; music at T4), and **Accepted** at T5's sign-off, since its "Proposed until 4.5c checks Android" is then met for the TV. The phone's Android build is named as still to come.
- **0053 (build and distribution):** a section at T5 for the APK, the signing key and the update check, and **Accepted** with 0059.
- **0052 (device profiles):** a section at T3: the `androidtv` built-in profile and the first native report, from `MediaCodecList`, the display's HDR and the audio route.
- **0020 (discovery):** a section at T2: `NsdManager`, and the local network permission once the app targets Android 17.
- **0050 (release and versioning):** a section at T5: `versionCode`, the APK on the release, `latest-androidtv.json`.
- **0062 (CI by branch):** a section at T1: the `androidtv` job on Linux in the heavy tier.
- **0009 (licences):** a section at T1: the audit reads the Android build's Maven libraries.
- **New ADR 0071, at T5: Android TV distribution without a store:** the owner's signing key and where it's kept, sideloading, the update check against GitHub releases, and the conditions for moving to Google Play.

## Risks

- **No Sony details yet.** The model and Android TV OS version decide the API calls the report can make and the HDR it shows ([question 1](#open-questions-for-the-owner)). Older Android TV OS (10, 11) has no `getDirectProfilesForAttributes`; the report falls back to `isDirectPlaybackSupported` or the built-in profile.
- **Android's focus isn't tvOS's.** The shared parts were written against tvOS's engine, and Android's nearest-view search may land differently in rows and around focus guides. T2 is sized for it; what can't be fixed in a shared part is listed, never forked per platform.
- **The emulator isn't the TV.** Software decoders and no HDR, so playback checks there prove the flow only. Every part's proof includes the Sony.
- **Android 16's back handling** for apps targeting 36 may change how Back reaches React Native. Read in the docs and source at T1, checked at T2.
- **Losing the signing key** strands every installed TV on its version. The key goes in the `release` environment and offline at T5, never in the repository.
- **Developer verification may widen** past phones and tablets. adb installs stay exempt by the FAQ, and the limited distribution account covers 20 devices.
- **expo-video's Android side is less used by highsea than its iOS side.** highsea's iOS patch doesn't apply; Android may need its own fix (subtitle rendering, the session service on a TV). Any patch follows the documented cause first, as the rules ask.
- **Memory on the TV.** Library's posters and the player at once on a 2 to 3 GB TV; watched at T2 and T3.
- **Disk on this Mac.** T0 adds roughly 10 to 25 GB (its [Disk](#disk) table). Each part's report says what it used, and `bun run clean` removes the Android build's output.

## Open questions for the owner

Each has a recommendation; the first option is it.

1. **Your Sony's model and Android TV OS version.** Needed for the report's API calls, HDR and Dolby Vision, and the guide's steps.
   - **Recommended:** tell us the model (the back label or Settings › System › About) and the Android TV OS version and build on that screen, and whether the TV is wired or on Wi-Fi. Nothing on the network is read to find out.
   - Or: T1 reads them over adb once developer options are on (`getprop`), and you confirm. No looking up, but it waits for T1.
2. **How builds reach the TV.**
   - **Recommended:** adb from this Mac until T5, then the app's own update check against GitHub releases, which downloads the signed APK and asks you to confirm. One step on the TV per update, and it works like the desktop app's.
   - Or: Obtainium from GitHub releases. Nothing to build, but a phone-first app to keep on the TV and in the guide.
   - Or: adb only. Nothing to build; every update is a command from the Mac.
3. **Google Play.**
   - **Recommended:** later, its own decision once the app has been in real use on the TV. Sideloading serves one household, and Play brings a developer account, a review and the TV quality checks.
   - Or: internal testing now, with a personal developer account (a one-time fee). Updates come from Play, but production still needs the 12 testers for 14 days, or an organisation account.
4. **Fire TV.**
   - **Recommended:** a later item, not in these parts. Without a Fire TV device it can't be checked, and Fire OS is Android 9, older than the report's best calls.
   - Or: a Fire OS build and listing after T5, if you have or buy a Fire TV Stick on Fire OS (not Vega).
5. **The order of the parts.** T0 comes first either way (answer 4).
   - **Recommended:** T1 to T5 as written: the app on the TV first, then the screens, then playback, music and shipping.
   - Or: playback (T3) before the screens (T2), so films play properly sooner, with some screens unpolished meanwhile.
6. **The app's identifier on Android.** It can't change later without a reinstall.
   - **Recommended:** `tv.highsea.tv`, the Apple TV's bundle identifier, with the phone's Android build later as `tv.highsea.mobile`, the iPhone's. Two apps, as on Apple's platforms, each with its own listing.
   - Or: one Android app id for phone and TV (`tv.highsea.app`), as Google Play allows with `leanback` not required. One listing, but the two builds come from different prebuilds and would have to be merged into one APK.
7. **Installing the Android pieces on this Mac (T0).** About 10 to 25 GB with Gradle's cache and the AVD's data, against 132 GiB free.
   - **Recommended:** the command-line tools only, as on the Mac now. With `sdkmanager`, add platform 37, build-tools 37.0.0 and NDK 27.1.12297006, and download the Android TV (or Google TV) image for API 36 on ARM64 again. Remake the `highsea_tv` AVD. Keep the Homebrew OpenJDK 17 that `JAVA_HOME` already names. No Android Studio.
   - Or: Azul Zulu 17, the JDK React Native's guide suggests. It's the same Java version as what's there, so it's one more JDK to keep for no gain.
   - Or: Android Studio as well. Its device manager and layout inspector help with focus, at a few GB more. Its bundled JDK is newer than 17, which React Native's guide warns about, so `JAVA_HOME` would still point at 17.
8. **The D-pad walk in CI.**
   - **Recommended:** the Android TV build in CI from T1 (Linux, cheap), and the Maestro walk on the emulator locally at each report; the walk joins CI at T5 if it proves steady. An emulator in CI adds about 10 minutes to the heavy tier.
   - Or: the walk in CI from T2. Catches regressions between reviews, at that cost from the start.
   - Or: locally only. Nothing added to CI.
9. **Changing the sound in the player.**
   - **Recommended:** a new session, as on both Apple platforms, so the server picks the track and every native client works one way.
   - Or: expo-video's `audioTrack` on Android, which switches within the stream without a restart, but only where the session carries every track (direct play, or a direct stream with all audio).

## The owner's changes

None yet.

## The owner's answers

On 2026-11-30 the owner answered the nine [open questions](#open-questions-for-the-owner) with "go with all your defaults", so each takes its recommendation, with question 1 taking its second option since the model and version aren't given yet. The plan is approved; T0 starts. The four answered before review are [above](#answered-before-review).

1. **The Sony's model and Android TV OS version:** read over adb at T1 (2026-12-19): a Sony BRAVIA 4K VH2 on Android TV OS 12 (API 31), a 32-bit system (`armeabi-v7a`), wired. The details are in [Progress](#progress).
2. **How builds reach the TV:** adb from this Mac until T5, then the app's own update check against GitHub releases.
3. **Google Play:** later, its own decision.
4. **Fire TV:** a later item, not in these parts.
5. **The order:** the parts as written, T1 to T5.
6. **The app's identifier:** `tv.highsea.tv`.
7. **Installing the Android pieces on this Mac:** approved. The command-line tools only, no Android Studio; `sdkmanager` adds platform 37, build-tools 37.0.0, NDK 27.1.12297006 and the Android TV image for API 36 on ARM64 again; the `highsea_tv` AVD is made again; Homebrew's OpenJDK 17 that `JAVA_HOME` names stays.
8. **The D-pad walk in CI:** the Android TV build in CI from T1; the Maestro walk on the emulator locally at each report; the walk joins CI at T5 if it proves steady.
9. **Changing the sound:** a new session, as on Apple's platforms.
