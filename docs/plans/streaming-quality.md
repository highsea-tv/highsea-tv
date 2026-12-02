# Plan: streaming at a quality that fits the connection

- **Status:** scoped on 2026-11-18 (HT-61); approved with the owner's answers of 2026-11-18 (HT-62), two of them changes ([below](#the-owners-changes)). Part 1a's Mac half built on 2026-12-02 (HT-154), at its gate; its NAS half and measurements are the owner's ([progress](#progress)). The open questions are at the end as they were asked.
- **Gate:** stage 1 starts with its first part. Each stage is reviewed on its own. The player's Quality menu (stage 1's second part) is prototyped and approved by the owner before it's built, as for any change to a locked screen, and so are stage 2's Users and Settings › Playback rows.
- **Parent plan:** [phase-5-real-use.md](phase-5-real-use.md), whose findings log has the finding this answers (2026-11-17: "a minute to resume there is mostly the choice to send the film's own picture"), and [phase-3-server.md](phase-3-server.md)'s standing rules.

## Read first

1. [ADR 0051](../adr/0051-playback-engine.md), the playback engine, with every dated section: the decision, the HLS runner, the remote ceiling, HT-46's quick start, HT-48's keyframes, HT-49's subtitles and HT-56's open GOPs.
2. [ADR 0052](../adr/0052-device-profiles.md) (device profiles) and [ADR 0056](../adr/0056-hardware-acceleration.md) (hardware acceleration).
3. [phase-4-checkpoint-3.md](phase-4-checkpoint-3.md)'s progress, for the DS1520+'s measured transcode speeds.
4. [ADR 0026](../adr/0026-network-tls.md)'s sections of 2026-11-17 and 2026-11-18, for the two supported routes and the proxy's headers.
5. The specs: [playback-settings.md](../product/playback-settings.md), [player.md](../product/player.md), [now-playing.md](../product/now-playing.md), [client-settings.md](../product/client-settings.md) › Playback and [connectivity.md](../product/connectivity.md).
6. The code: `packages/stream/src/decision/index.ts`, `packages/stream/src/hls/` (`args.ts`, `playlist.ts`, `runner.ts`), `packages/runtime/src/playback.ts` and `playback-settings.ts`, `packages/personalization/src/keys.ts` (`QUALITY_CAPS`, `capOf`), and the players in `packages/native/src/` (`playback.web.ts` for hls.js, `playback.ts` for expo-video).

## Goal

A film started away from home, on a phone over mobile data above all, begins within a few seconds and plays without stopping, at the best quality the link and the NAS can carry. At home nothing changes: the film's own picture, as now. The person can see what they're getting and choose another quality in the player, and the owner sees in Now playing what each stream is sent as and why. Every step rests on what the DS1520+ was measured to sustain, and each stage ships on its own.

## Out of scope

- **A relay, a tunnel or a VPN.** highsea is reached on the local network or at an address the owner controls (the phase 5 plan's change 3, ADR 0026's section of 2026-11-17).
- **HEVC or AV1 output.** The J4125 can't encode HEVC 10-bit at all, and HEVC 8-bit only through shaders ([Intel's media driver](https://github.com/intel/media-driver/blob/master/README.md#decodingencoding-features), Gemini Lake is in its `BXTx` column: AVC `D/E/Es`, HEVC 8-bit `D/Es`, HEVC 10-bit `D`). Every client plays H.264 (ADR 0056's Consequences).
- **HDR kept as HDR in a transcode.** HDR is tone mapped to SDR when the picture is made again, as today; Jellyfin does the same ("doesn't support HDR to HDR tone-mapping", [Jellyfin: Transcoding](https://jellyfin.org/docs/general/post-install/transcoding/)).
- **Downloads for offline at a chosen quality.** client-settings.md already draws "Quality for new downloads"; it comes with Downloads (C8), after stage 3, and reuses its ladder.
- **Music.** Songs direct play or become AAC (the phase 5 plan's part D); they're small enough not to need this.
- **Caps at home, or per profile.** The admin's cap per user (stage 2) is for away from home and belongs to the account, so it covers every profile on it; at home nothing is capped. A cap for one profile of an account is [question 11](#open-questions-for-the-owner).

## Where things stand

More of this exists than the finding suggests. What's missing is mostly the proof that it's applied, a way to choose, and a ladder.

- **The decision** (`packages/stream/src/decision/index.ts`): direct play, direct stream, then transcode, in ADR 0051's order. A file whose bitrate (its size over its length, an average) is above the ceiling, or whose picture is taller than it, is transcoded: H.264 at `min(ceiling, tier)`, where the tiers are 2, 4, 12 and 40 Mbit/s at 480p, 720p, 1080p and 4K (`transcodeBitrate`).
- **The remote ceiling** (Settings › Playback, `playback-settings.ts`): "The most each stream is sent" away from home, 4 to 40 Mbit/s or No limit, **default 8 Mbit/s at 1080p**, per stream. At home there is none.
- **The person's own caps** (the account's, not a profile's: see [Account and profile](#account-and-profile); `client-settings.md` › Playback, `keys.ts`): **Quality at home** and **Quality away from home**, each Original, 20, 8, 4 or 2 Mbit/s (`QUALITY_CAPS`), default Original, laid under the server's ceiling (`under` in `playback.ts`). Built and in every app's Settings (`apps/client/src/app/(in)/settings.tsx`).
- **Home or away** (`playback.ts`): an address in `PRIVATE_RANGES` (RFC 1918, RFC 4193, loopback) is home. The address is the one `resolveClient` gives (`packages/network/src/proxies.ts`): the peer, or, from a trusted proxy with **Use X-Forwarded-For and X-Forwarded-Proto** on, the first untrusted address in `X-Forwarded-For`.
- **One variant per session** (ADR 0051, answer 7). The multivariant playlist lists one `EXT-X-STREAM-INF` with `BANDWIDTH` and, for a transcode, `CODECS` (`hls/playlist.ts`). A change of quality is a new session at the same position.
- **Transcodes** force a keyframe every 6 s, so their playlist is known before anything is made; direct streams are cut at the source's keyframes (HT-48's index), with short first segments where the source allows (HT-46). On the GPU, `h264_vaapi` with `-rc_mode VBR`, `-b:v` and `-maxrate` at the bitrate and `-bufsize` twice it (`hardware/index.ts`).
- **Limits:** Transcodes at once, 1 to 8, default 3. A run past the limit waits up to a minute, then fails with `limit`, which the player shows as Didn't start (ADR 0051's 4.3a section).
- **The DS1520+'s measured speeds** (phase-4-checkpoint-3.md, 2026-10-28, one run at a time, with Emby and Jellyfin running beside it): 1080p H.264 to 1080p on VAAPI 5.4× real time, to 720p 9.7×; 4K HEVC 10-bit HDR10 to 1080p, tone mapped on the chip, 3.4×, to 720p 4.5×; the processor 1.18× and 0.53×. A seek's first piece: 1.43 s and 2.56 s on VAAPI. VAAPI's check passed at 134 frames a second without low power.
- **Now playing** (now-playing.md) already shows Sent as, Network (At home or Away from home, with the address), Transcoded by with its speed, the reasons in words, Can't keep up, and Waiting for a slot.
- **The players:** hls.js 1.7.3 on the web and in the desktop app's webview (`playback.web.ts`, hls.js wherever Media Source Extensions exist, Safari's own HLS otherwise), with no ABR options set; expo-video 58.0.11 over AVPlayer on the iPhone and the Apple TV (`playback.ts`).

### Why the owner's plays were all sent at full bitrate

Not verified on the NAS, and the first thing stage 1 checks. The likeliest cause is the network setting, not the decision:

- On 2026-11-17 Settings › Network wasn't yet set for DSM's reverse proxy; the owner set it by hand on 2026-11-18 (the findings log's HT-53 entry). Until then highsea didn't read `X-Forwarded-For`, so every request through the proxy came from the proxy's own address, which is private, so every play counted as home and had no ceiling. A 20 to 80 Mbit/s Blu-ray rip then direct streams, which is what the log shows.
- With the setting on, a play from a phone on mobile data should come from the carrier's public address, count as away, meet the 8 Mbit/s ceiling and be transcoded to 1080p. Whether DSM's proxy sends `X-Forwarded-For` is what highsea's guide says (`apps/docs/content/settings/network/reverse-proxy-and-tls.mdx`); it isn't confirmed from Synology's documentation here.
- At home through `watch.highsea.tv`, the address highsea sees depends on how the router loops the request back (its LAN address, the phone's, or the home's public one). Not verified; a phone at home could be treated as away.

## The stages, and their size

Four stages, each shippable alone and each a task of its own. Stage 1 is the smallest step that makes mobile data watchable, in two parts: the first has no new screen; the second is the player's Quality menu, built once the owner has approved its prototype. The rest raise the quality and the choice.

| Stage | What it gives | Rough size | Touches |
| --- | --- | --- | --- |
| **1a. Away, proved, and mobile data** | Away plays transcoded, proved on the NAS; a lower ceiling on mobile data; stereo below 8 Mbit/s; a lighter version away; the NAS's transcodes measured; the log and Now playing say why | 1 to 2 days | `playback.ts`, the decision, the play request, the phone's network kind, Settings › Playback, Now playing's reasons |
| **1b. Quality in the player** | A Quality menu in every player | 2 to 3 days, after a prototype the owner approves | the prototypes, player.md, the clients' player, the play request's quality |
| **2. Limits: the upload and each person** | The owner's upload speed as a total budget; an admin's cap per user away from home; a full house of transcodes offers the original | 2 to 3 days, after prototype changes | the prototypes (Users, Settings › Playback, the player's failed state), users-devices.md, playback-settings.md, the runtime's budget, the user record, the contract |
| **3. An adaptive ladder** | Automatic quality that follows the link while playing, within a ladder made on demand | 1 to 2 weeks | `hls/playlist.ts`, `runner.ts`, `args.ts`, the session, hls.js and expo-video options, sweeps |
| **4. Later** | The original in the ladder with its measured peak; I-frame playlists; downloads at a quality | each its own task | the keyframe index, playlists, Downloads (C8) |

## Progress

- **2026-12-02, part 1a, what this Mac can build (HT-154), at its gate for the owner's review.** Built: the `play session started` line's route and ceiling (`away`, `address`, `network`, `ceilingMbps`, `ceilingHeight`, `limitedBy`, `version`, `sentAs`); the network kind in `PlayRequest` (`network`: `cellular`, `wifi`, `ethernet`, `other`), sent by the iPhone app from expo-network 58.0.5 (added, MIT, two weeks old; Expo's docs name `NetworkStateType.CELLULAR` on iOS); **On mobile data** in Settings › Playback (2, 4 or 8 Mbps, or Same as above; default 4 Mbps at 720p), laid under the remote ceiling with `ceilingFor`, only away; stereo AAC at 128 kb/s for transcodes under 8 Mbit/s; a lighter version away (`chooseVersion`), with `PlaySession.versionId` and the apps following the version sent. ADR 0051 and 0052 have dated sections; ADR 0056's waits for item 5. Not built here: item 1's NAS half and item 5, the owner's (their steps are in the gate report, HT-154's pull request).
  - **Where the code differed from the plan** (two weeks on): `under` was a closure inside `play`, now a module function beside `ceilingFor`; the audio bitrate was worked out from the channels in three places (`args.ts`, the playlist, Now playing), now the decision's audio plan carries it; the apps always sent a `versionId` (the player chose one itself), so "a play that names no version" never reached the server from them: they now name one only once the person picked it or a session sent it; `PlaySession` had no version, and gained `versionId`; episodes play through the same path (phase 5 B), so a show's lighter version works the same way (`sources` on both sides); ADR 0069, which this plan keeps for stage 3, was taken by the indexer catalog (HT-94), so stage 3's ADR takes the next free number.
  - **The coordinator's review (2026-12-02), three fixes, each with a test that failed first:** a picked version with no file now plays the first version with a file and says so (`version.noFile`), rather than every play failing with 409 once the apps stopped naming a version; away, the person's sound and subtitle are carried to each other version by what they are (`track-match.ts`), and a version with no match isn't weighed, so a dropped subtitle no longer makes a version win; and stereo below 8 Mbit/s applies only where a ceiling holds the stream down, so a 720p or SD transcode at home keeps its sound (the coordinator's call, for the owner to confirm).
- **2026-12-02, Part 1b step 1, the Quality menu's prototype (HT-155), approved by the owner (2026-12-02).** The player's Quality menu on the web, the phone and the TV, in the client's mock export: Automatic, Original, 20, 8, 4 and 2 Mbit/s (only those at or under the 8 Mbit/s ceiling away), the current choice marked, a line saying what Automatic plays and when it's a lighter version, and Playback settings. A choice is a new session at the same place; the failed state with every transcode in use offers **Play original quality** (answer 7). The toolbar's **Quality** puts the stream at home, away, on mobile data or away with transcodes full, and its **Quality menu** switches between its own button (recommended) and a group in Audio and subtitles. The mock plays a choice's transcode as HLS; the choice reaches it by a side channel, and the decision's reasons carry draft codes, so the contract is unchanged. [player.md › The Quality menu](../product/player.md#the-quality-menu-ht-155-prototype-approved-by-the-owner-2026-12-02-built-in-ht-158). Screenshots in `.pr/quality-menu/`. Its questions for the owner are in the pull request: where it opens from, 20 Mbit/s named 1080p (as Settings › Playback names it) or 4K (as this plan says), the lighter version shown in Version and the badge, the offer past the ceiling, and the picture held during a switch.
  - **Merged with part 1a (2026-12-02):** the mock's sessions name their `versionId`, and as the runtime's play, only a play that names no version and has no pick is sent the lighter one; the player names the version it was sent from then on, so a choice in the menu transcodes from that version. The mock keeps saying it's the lighter one on those later sessions, where the runtime's reason (`version.lighter`) is only on the first: for 1b, the server should say so on each session that plays a lighter version than the person's own, or the menu's line will say Original for it.
- **2026-12-02, Part 1b steps 2 and 3, the Quality menu built (HT-158), at its gate for the owner's review.** The owner took the prototype's eight questions as recommended. `PlayRequest.quality` (`auto`, `original`, `20`, `8`, `4`, `2`) carries the choice; `ceilingFor` lays a cap under the remote ceiling (it stands in for the person's own cap and the mobile one), so a choice lowers and never raises; Original away is laid under the ceiling too, except when every transcode's slot is held at the time of the play, when it goes as it is (`ceiling.original`). `PlaySession.quality` says the choice, the choices to offer (those under the ceiling, without caps the film is already under), the ceiling and whether the original plays as it is here. The server says the lighter version on every session that plays one. The menu is in the web's, the phone's and the Apple TV's players on its own button, reading the session; the web holds the last frame on a canvas while a choice starts (expo-video can't, so the phone and TV don't). Now playing's Why gains "Chosen in the player" (`ceiling.chosen`). The mock answers the same field, without the side channel; the toolbar's Quality menu switch is gone. ADR 0051's dated section of 2026-12-02 (part 1b). What only the NAS proves (a choice away through DSM's proxy, Original past the ceiling with the NAS's transcodes full) is the owner's.
  - **The coordinator's review (2026-12-02), three fixes, each with a test that failed first:** Original past the ceiling is only ever the file as it is (a play that would still be a transcode is decided again under the remote ceiling); the full house leaves out the asking account's own slots, so it can't fill them to get the original; a version picked in Version is named as the person's own (`PlayRequest.versionPicked`) and never called lighter, however the preferences' write is timed. With them: nothing is said of a ceiling when it's No limit; Original sent as a transcode says Automatic, so the menu marks what plays; a start after a failed one begins at the resume, not at 0; stereo under a chosen cap is stated and tested. A choice may go past On mobile data, up to the remote ceiling (the coordinator's decision for the owner, 2026-12-02).

- **2026-12-02, caps per device (HT-162), at its gate for the owner's review.** The owner's ask of 2026-12-02, in their words: "i do think it makes sense to have sensible 'caps' for different devices based on average screen size / resolution but you decide what those are". The values are the coordinator's, which the owner has seen. The play request names the kind of device (`PlayRequest.device`); the server holds the table and decides (`DEVICE_CAPS`, `packages/api-contract/src/playback.ts`, the one definition the runtime and the mock read); an unknown kind, or none, is no cap.

  | Device | `device` | Cap for Automatic |
  | --- | --- | --- |
  | Phone (the app) | `phone` | 1080p, 8 Mbit/s |
  | The web on a phone-sized screen | `web-small` | 1080p, 8 Mbit/s |
  | Tablet (the app) | `tablet` | 1080p, 20 Mbit/s |
  | Apple TV | `tv` | none |
  | The desktop app | `desktop` | none |
  | The web on a larger screen | `web-large` | none |

  - **Automatic only:** a choice by hand goes up to the remote ceiling, as part 1b built it.
  - **At home** it never makes a transcode, nor a heavier method (`fittingVersion`). The rule, decided by the coordinator on review (2026-12-02): at home the picture is what counts. If the person's own version already fits the cap's height, it's kept, whatever its bitrate. Otherwise choose among versions that fit the height and play as they are (direct play): the tallest first; at that height one under the cap's bitrate, the highest such; if none is under it, the lowest bitrate. When the own version doesn't play as it is either, a fitting one no heavier in method may be chosen. With none, as before. It says "The 1080p version plays: it fits this device" (`version.device`) on each session; a version the server sent and the player names back is weighed again from the person's own, so a choice by hand plays theirs (Original on a phone is the 4K), its tracks carried or falling back as on any change of version, and a pick waiting for its file still says so. One choice in the menu is one play request.
  - **Away** it lies under the remote, mobile-data and person's ceilings (`ceilingFor`), the lowest winning; named (`limitedBy: device`, "Fits this device", `ceiling.device`) only when it held something the others didn't, so under the default 8 Mbit/s ceiling a phone's tie names the remote one. On mobile data stays 720p at 4 Mbit/s.
  - **The class** comes from the form factor the library already lays out by: its input for the TV, and its 768 width rule on the window's shorter side for a phone against a tablet (so the turning player doesn't change it); on the web a phone-sized screen also needs a coarse pointer; the desktop app says `desktop` (`packages/native/src/device-class.ts`). Read once as a title starts and kept for that player, so Split View mid-play changes nothing; an unmeasured window names no class in the app. Safari on an iPad is `web-large`, no cap, unlike the iPad app: a known difference.
  - The menu's line and Now playing say "Fits this device"; the log's `play session started` gains `device`. ADR 0051's dated section of 2026-12-02 (caps per device). A setting for the table, per-person caps (stage 2) and the measured ladder (stage 3) are later.

## The model

Three ways to set quality, from the documents and from what highsea already has:

- **A fixed quality per play.** The server picks one variant when the play starts, from the route, the network kind and the person's choice; the player plays it; a change is a new session at the same position. It's what highsea does today, and what Jellyfin does: the client sends its profiles with a "target output bitrate", and the server transcodes to it ([Jellyfin: Transcoding](https://jellyfin.org/docs/general/post-install/transcoding/)).
- **An adaptive ladder.** The multivariant playlist lists several variants, each with `BANDWIDTH` (the peak segment bit rate) and `AVERAGE-BANDWIDTH` ([RFC 8216 § 4.3.4.2](https://www.rfc-editor.org/rfc/rfc8216#section-4.3.4.2)), and the player switches between them as its measure of the link changes, segment by segment. hls.js and AVPlayer both do this by themselves. Plex's Automatically Adjust Quality is this, for transcodes only: "videos will start at the quality that you have selected … then increase or decrease quality based on your connection speed", after 20 to 60 seconds, and "if a video starts with Play Original Quality … it will not automatically change" ([Plex: Automatically Adjust Quality](https://support.plex.tv/articles/115007570148-automatically-adjust-quality-when-streaming/)).
- **The first now, the second later.** Recommended ([question 1](#open-questions-for-the-owner)).

**Why not the ladder first.** A ladder made ahead is what Apple's specification assumes, and a NAS can't make one: every variant at once would be several transcodes for one viewer. Made on demand, only the variant the player asks for is transcoded at a time, and a switch restarts ffmpeg on the new variant at the next segment, as a seek does now (1.4 to 2.6 s to a first piece on the NAS). That works, but it needs the variants' segments on one grid, playlists with honest `BANDWIDTH` figures, and a player tuned not to switch on every wobble: a week or two of work and testing that a fixed quality doesn't need to make mobile data watchable.

**What the J4125 can sustain.** Intel documents what Gemini Lake encodes, not how many streams: "there is no concurrent encoding sessions limit on Intel iGPU" ([Jellyfin: Intel GPU](https://jellyfin.org/docs/general/post-install/transcoding/hardware-acceleration/intel)), and Jellyfin's guide puts UHD 600 in its entry tier, "adequate for personal use", with no figure. highsea's own measurements are of one run at a time: 3.4× real time for the hardest case (4K HDR to 1080p, tone mapped) and 5.4× for 1080p to 1080p. Speed shared between runs isn't documented and isn't linear, so it's measured before any default changes (stage 1):

- two and three runs at once, each 4K HDR to 1080p and 1080p to 720p, each run's speed from Now playing, beside the owner's other containers;
- the NAS's processor while they run (Resource Monitor), since audio, subtitles and the HTTP sending stay on the processor.

A run must stay above 1× with headroom for seeks; 1.5× is a working floor for "keeps up". If three 4K HDR runs at once fall below it, Transcodes at once becomes 2 for this NAS, set by the owner or, later, from the measurement by itself.

**One thing the documents and the NAS disagree on.** Intel's feature table leaves HDR10 tone mapping blank for Gemini Lake (`BXTx`, "HDR10 TM", [Intel's media driver](https://github.com/intel/media-driver/blob/master/README.md#video-processing-features)), yet `tonemap_vaapi` passed highsea's check on the DS1520+ and its output was BT.709 (phase-4-checkpoint-3.md). The output's look wasn't judged by eye. Stage 1 compares a frame tone mapped on the chip with the processor's (`zscale` and `tonemap`) on one HDR film, and the plan treats the chip's tone mapping as measured to work but not documented, so a driver update could change it. ADR 0056's fallback to the processor (0.53× for 4K HDR on this NAS, so not real time) already covers a run that fails.

## Choosing the quality (1, 2, 3)

### From the route (stage 1)

The two supported routes already tell highsea most of what it needs: the local network is fast, and anything through `watch.highsea.tv` from outside is the home's upload, shared, then whatever the viewer has. Home and away stay decided by the server from the address, as now.

- **At home:** Original. Most plays cost the server nothing (ADR 0051's Consequences), and the LAN carries any film.
- **Away:** the remote ceiling, 8 Mbit/s at 1080p per stream by default. Plex's per-stream "Limit remote video quality" is the same setting ([Plex: Bandwidth and Transcoding Limits](https://support.plex.tv/articles/227715247-server-settings-bandwidth-and-transcoding-limits/)).

### From the network kind (stage 1)

A phone knows whether it's on mobile data, and the server doesn't. The apps send it with the play request, and the server applies a lower ceiling for it.

- **iPhone:** Apple's `NWPath.isExpensive` ("an interface that is considered expensive, such as Cellular or a Personal Hotspot") and `isConstrained` (Low Data Mode) ([Apple: NWPath](https://developer.apple.com/documentation/network/nwpath/isexpensive)). In Expo, `expo-network`'s network state names the connection's type; it isn't a dependency yet, and whether its version exposes `isExpensive` is not verified. Adding it follows the `add-dependency` skill.
- **Web:** the Network Information API (`navigator.connection`) is Chromium's only ([MDN: Network Information API](https://developer.mozilla.org/en-US/docs/Web/API/Network_Information_API), its compatibility table); Safari and Firefox don't have it, so the web sends nothing and the route alone decides.
- **Apple TV and the desktop app:** sent nothing; they're on a fixed network.
- **The ceiling on mobile data:** a new setting beside the remote ceiling, default **4 Mbit/s at 720p** ([question 4](#open-questions-for-the-owner)). For scale: Apple's example ladder has 1280 × 720 at 3,000 and 4,500 kbit/s in H.264, and asks a cellular default variant of 730 kbit/s average ([HLS authoring specification](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices), 1.25 and iOS 1.32b); Plex's apps cap cellular at 0.7 Mbit/s by default ("Limit Cellular Data"). A fixed quality has no way down when the signal drops, so stage 1 picks one that a weak 4G link usually carries; stage 3's ladder can then start lower and climb.
- **The person's own cap** still applies under both, as now.

### Measured, not assumed (stage 3)

Three ways to measure the link, and why the plan uses the player's:

- **The player's own estimate.** hls.js keeps one (`hls.bandwidthEstimate`, "the current bandwidth estimate in bits/s"), starts from `abrEwmaDefaultEstimate` (500,000 by default) and switches up only when `abrBandWidthUpFactor × average > level.bitrate` (0.7) ([hls.js 1.7.3 API](https://github.com/video-dev/hls.js/blob/v1.7.3/docs/API.md)). AVPlayer measures its own and chooses a variant by itself. This is what a ladder relies on.
- **A server-side probe** (timing the segments as highsea sends them) doesn't measure the viewer's link behind a proxy: nginx, with `proxy_buffering` on by default, "receives a response from the proxied server as soon as possible" into its own buffers ([nginx: proxy_buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)), so highsea sees the LAN to the proxy. That DSM's reverse proxy is nginx with its defaults isn't confirmed from Synology's documentation.
- **A speed test before Play** adds a wait to every start, which HT-46 just removed, and measures one moment of a link that changes.

### By hand (stage 1, second part)

A **Quality** choice in the player: **Automatic** (the route and network kind; from stage 3, the ladder), **Original**, and the caps highsea already names: 20, 8, 4 and 2 Mbit/s, shown as 1080p, 1080p, 720p and 480p with their bitrates, as Settings › Playback names its ceilings (the prototype's question 2, 2026-12-02). Only the choices at or under what applies to this person away are offered: the server's ceiling, and from stage 2 their admin's cap. A choice is a new session at the same position (ADR 0051), so the picture holds while it starts. It's for this play; the person's lasting default stays in Settings › Playback (client-settings.md), which the menu links to. Plex's player has the same per-play choice ("Convert" instead of "Play Original Quality", [Plex: Automatically Adjust Quality](https://support.plex.tv/articles/115007570148-automatically-adjust-quality-when-streaming/)).

## Account and profile

highsea has several user accounts, and each account has several profiles (ADR 0068). Which setting belongs to which, from the code:

- **The account (`users`):** the role and permissions, and the new admin cap. The person's own Quality at home and Quality away from home (`playback.qualityHome`, `playback.qualityAway`, `keys.ts`) are preferences resolved by account and device (`personalization.preferences.resolve(userId, deviceId)`, layers: device, client type, user, defaults): one account's choice, which a device can override, and the same for every profile signed in on it. The server's ceilings are the server's.
- **The profile (`profiles`):** what is watched: watch history and position (`watch_history`, by `profile_id`), the player's picks for a title (`playback_prefs`, keyed by `profile_id`), the home screen's layout. None of it is a quality setting.
- **So a quality limit follows the account.** A child's profile on a parent's account is sent what the account is sent. A limit for one profile alone doesn't exist today, and isn't built here; [question 11](#open-questions-for-the-owner) asks whether it should.

## Limits and fairness (stage 2)

The upload budget, the admin's cap for each user and the full-house offer.

- **The upload as a whole.** A per-stream ceiling doesn't stop three away streams at 8 Mbit/s filling a 20 Mbit/s upload. Settings › Playback gains **Your upload speed** (Mbit/s, unset by default), as Plex's "Internet upload speed": "the total used won't exceed the value set here", using 80% of it for streams ([Plex: Bandwidth and Transcoding Limits](https://support.plex.tv/articles/227715247-server-settings-bandwidth-and-transcoding-limits/)). A new away stream gets the lesser of its ceiling and what's left of the budget, with a reason saying so; streams already playing aren't lowered (a fixed quality can't be, before stage 3). The owner's real upload speed is theirs to give ([question 6](#open-questions-for-the-owner)); highsea doesn't run a speed test against a third party.
- **Transcodes at once** stays the one processing limit (1 to 8): 3 until stage 1's measurement of two and three at once sets it ([question 10](#open-questions-for-the-owner)).
- **When it's reached:** today the play waits a minute and fails. With quality in the player, the failed state offers **Play original quality** when the original would reach the person at all (a direct stream holds no slot), with its line ("Every transcode is in use. The original may pause on a slow connection."). Recommended in [question 7](#open-questions-for-the-owner).
- **A cap per user, set by an admin** ([question 9](#open-questions-for-the-owner), the owner's change). An owner or admin sets the most a person's account is sent when away from home, as Plex's per-user remote limits do. It is for people the owner shares highsea with outside the home, and it belongs to the account (a user), so it covers every profile on it, signed in on any device.
  - **Where:** Users › Edit, for a person with the User role, as a **Quality away from home** choice beside **What they can do**: **No cap** (the default), or 20, 8, 4 or 2 Mbit/s, named as Settings › Playback names its ceilings (4K, 1080p, 720p, 480p). An owner and an admin have none: the server's ceiling already governs them, and a role that runs the server isn't limited by it. The row is a change to the locked Users sheet, so the prototype changes first and the owner approves it (users-devices.md is updated with it).
  - **How it combines:** the lowest wins. The server's remote ceiling, the cap on the person's account, the account's own Quality away from home and, on mobile data, the mobile-data ceiling are laid on each other with `under` (`playback.ts`), each part on its own (bitrate and height), as the person's cap and the ceiling are today. The plan's own logic gives no reason to let one raise another, and a person can always choose lower in their own Settings or in the player, never above their admin's cap: the Quality choices in Settings and in the player offer only what's at or under it. At home none of them applies.
  - **The upload budget** is shared by away streams after each stream's cap, so a capped person's stream takes only what it's sent as.
  - **The full-house offer** (Play original quality) isn't shown to a person with a cap: the original would go past it. For them the failed state keeps the wait and the failure.
  - **What it touches:** the user record gains the cap (a column through `bun run generate` in `packages/db`, null for no cap), `PATCH /api/v1/users/{id}` and the user in `@highsea-tv/api-contract` carry it (`bun run openapi`), the runtime reads it with the person's settings when a play starts, and Now playing's Why says "Limited by the owner for this account to 4 Mbps." when it's the lowest. The log's `play session started` line names which limit won.

## What transcoding costs (1 to 3)

- **Seeking and resuming.** HT-46's short first segments, HT-48's keyframe index and HT-56's fixes are for copies. A transcode forces its own keyframes every 6 s, so its playlist is known at once and a seek lands on its grid; `-ss` before the input seeks by the container's index, and the decoder starts at the keyframe before, so a transcode shouldn't meet HT-56's open-GOP fault: ffmpeg decodes and discards what comes before the seek point when transcoding ([ffmpeg § Main options](https://ffmpeg.org/ffmpeg.html#Main-options), `-ss`). Not yet tried on an open-GOP film; stage 1's sweep adds it. Its first segment is a full 6 s, made at 3.4× to 5.4× on the NAS, so about 1.1 to 1.8 s of encoding after the seek. Shorter first segments for transcodes (a second grid near the start, 2 s, as HT-46 did for copies) are possible because the server sets the grid per session; left until the NAS shows the start is too slow. HT-59's work isn't on this branch, so this plan doesn't account for it.
- **Subtitles.** Text subtitles are unchanged: HT-49's WebVTT segments follow the picture's segments, whatever the grid. Picture subtitles (PGS, VobSub, DVB) are burned in already whenever the picture is made again (ADR 0051's 4.3a section), drawn on the processor (download, overlay, upload) even on the GPU path, so they cost speed: measured in stage 1 alongside the rest.
- **Sound.** A transcode's sound becomes AAC, 160 kb/s stereo or 384 kb/s 5.1 (ADR 0051). At 2 and 4 Mbit/s that 384 kb/s is a tenth to a fifth of the stream; below 8 Mbit/s the plan downmixes to stereo at 128 kb/s with RFC 7845's matrices already built ([question 8](#open-questions-for-the-owner)). A separate lower-bitrate audio rendition belongs to the ladder (stage 3), where Apple's ladder shares one audio group across variants (1.23, 8.16).
- **HDR and Dolby Vision.** Away, a 4K HDR film is tone mapped to SDR 1080p on the chip (3.4× measured). Dolby Vision profiles 7 and 8 carry an HDR10 or HLG base layer that the chip tone maps; profile 5 has none ([Dolby](https://professionalsupport.dolby.com/s/article/What-is-Dolby-Vision-Profile)), and only libplacebo maps it (ADR 0056), which this NAS doesn't use. A profile 5 film away would show wrong colours; the decision says so as a reason, and where the film has another version that isn't profile 5 or isn't HDR, the plan prefers it away (a decision across versions, stage 1's last item, [question 5](#open-questions-for-the-owner)).
- **Trickplay** is unaffected: its sheets are made from the file, once, and served apart.
- **Downloads** are later (out of scope), and reuse stage 3's variants.

## The adaptive ladder (3)

Stage 3 adds a new ADR (0069) and changes ADR 0051's "one variant per session".

- **The variants:** 1080p at 8 Mbit/s, 720p at 4, 480p at 1.5, each H.264 at or under the source's height, under the ceilings that apply to this play (route, network kind, person, budget). Apple's own example ladder is close (1920 × 1080 at 6,000 and 7,800; 1280 × 720 at 3,000 and 4,500; 960 × 540 at 2,000; 1.25). Its cellular rule of a variant at 192 kbit/s or less (iOS 9.21) is for the App Store's apps; a film at 192 kbit/s isn't watchable, so the ADR records the departure.
- **One grid for every variant.** Every transcode variant forces keyframes at the same times, so segment `n` covers the same film in each: Apple's 8.22 ("SHOULD have segment boundaries at the same points in time"; a MUST on tvOS), and what lets a player switch at any segment. The 6 s grid already does this for transcodes.
- **Made on demand, one at a time.** The multivariant playlist lists them all; only the variant the player asks for runs. A request for another variant's segment stops the old run and starts the new one there, as a seek does. Segments already made are kept per variant under the cache's rules.
- **Honest figures.** `BANDWIDTH` is the peak segment bit rate and `AVERAGE-BANDWIDTH` the average (RFC 8216 § 4.3.4.2), and Apple asks both, within 10% for VOD (1.26, 1.27, 9.13, 9.14). A capped VBR encode's peak is known from `-maxrate` and `-bufsize`; the ADR sets how they're declared and the tests measure real segments against them. `CODECS` and `RESOLUTION` are known for transcodes.
- **The first variant** is the one Automatic would have chosen in stage 1 (Apple: "Defaults are the first variant listed", 1.32), so a start is no slower than a fixed quality.
- **The players:**
  - hls.js: automatic level selection is its default. Set `startLevel` to the first variant, `capLevelToPlayerSize` on phones ("limit levels usable in auto-quality by the HTML video element dimensions"), and `hls.autoLevelCapping` from the person's choice; the Quality menu sets `hls.nextLevel` for a fixed choice, `-1` for Automatic ([hls.js 1.7.3 API](https://github.com/video-dev/hls.js/blob/v1.7.3/docs/API.md)). The desktop app plays through the same code.
  - AVPlayer through expo-video: AVPlayer switches by itself. expo-video exposes `maxResolution` ("a soft preference that applies only to HLS sources" on iOS), `availableVideoTracks` with each track's bitrates, `videoTrackChange`, and `bufferOptions` ([expo-video](https://docs.expo.dev/versions/latest/sdk/video/)), but not AVPlayerItem's `preferredPeakBitRate` or `preferredPeakBitRateForExpensiveNetworks` ([Apple: preferredPeakBitRate](https://developer.apple.com/documentation/avfoundation/avplayeritem/preferredpeakbitrate)). So a cap is applied by the server, which lists only the variants under it, and a fixed choice is a playlist with one variant: no native code. The Apple TV follows the same rules.
- **The original isn't in the ladder** in stage 3: a copy is cut at the source's keyframes, which aren't on the 6 s grid. Choosing Original is a fixed, separate session, as Plex's auto quality never moves between the original and a transcode.

## Every client

| Client | Player | At home | Away | What changes |
| --- | --- | --- | --- | --- |
| Web | hls.js 1.7.3 (MSE), Safari's own HLS without MSE | Original | the ceiling; route only, no network kind outside Chromium | stage 1b's menu; stage 3's ABR options |
| Desktop app | the web's player in Tauri's webview | Original | as the web | as the web |
| iPhone | AVPlayer via expo-video 58.0.11 | Original | the ceiling, lower on mobile data | sends the network kind (1a); menu (1b); ladder needs no native code (3) |
| Apple TV | AVPlayer via expo-video | Original | rare; the ceiling | menu with the remote (1b) |

HT-46 left AVPlayer's wait for several segments before its first frame (`bufferOptions`) untried; stage 1 tries a shorter forward buffer on the iPhone over mobile data, since a lower bitrate makes each segment smaller anyway.

## The admin (1, 2)


- **Settings › Playback** (playback-settings.md, Away from home): stage 1a adds **On mobile data** under "The most each stream is sent"; stage 2 adds **Your upload speed**. **Users › Edit** gains **Quality away from home** in stage 2 (users-devices.md). Both copy in the house voice, for example "Set it to your home's upload speed. highsea uses up to 80% of it for streams away from home."
- **Now playing** already shows Sent as, Network and Transcoded by. Its Why gains the new reasons: "On mobile data, so it's sent as 720p at 4 Mbps.", "Chosen in the player.", "Your upload is shared by 3 streams, so this one is sent at 5 Mbps." Stage 2 adds "Limited by the owner for this account to 4 Mbps." From stage 3, Sent as shows the variant playing now, from the segments asked for, and the history row keeps the lowest and highest.
- **The `playback` log's** `play session started` line gains `away`, the address it was decided from, the network kind and the ceiling, so the NAS's log answers this plan's first question for every play.
- The prototypes change for Settings › Playback's two rows, Now playing's lines, the Users › Edit sheet's cap, the player's Quality menu and its failed state's offer. Stage 1a's are Settings › Playback's mobile-data row and Now playing's lines; the Quality menu's (and the failed state's offer, drawn with it) comes before stage 1b is built; the Users row and the upload speed come before stage 2. Each is listed in its report as a locked-screen change for the owner's approval.

## Stage 1 in full: away, proved, and mobile data

The smallest step that makes mobile data watchable, built on what exists, in two parts. Part 1a has no new screen; part 1b follows once the owner has approved the Quality menu's prototype.

### Part 1a


1. **The log line** above, then on the NAS, a play from the iPhone on mobile data: Now playing says Away from home with the carrier's address, and the stream is a transcode at 1080p and 8 Mbit/s. If it says At home, find the documented cause (the proxy's headers, the trusted proxies, the router's loop-back) and fix it before anything else.
2. **The network kind** from the iPhone in the play request (`PlayRequest`, `@highsea-tv/api-contract`, `bun run openapi`), and **On mobile data** in Settings › Playback, default 4 Mbit/s at 720p, laid under the remote ceiling.
3. **Stereo AAC at 128 kb/s** for transcodes under 8 Mbit/s.
4. **A lighter version away**, where a film has more than one: the decision prefers the version that needs no transcode, then the one with the least work (SDR over HDR, 1080p over 4K), and says so.
5. **Measured on the NAS:** two and three transcodes at once (as above), a frame tone mapped on the chip against the processor's, the iPhone's first frame on mobile data at 4 and 8 Mbit/s with and without a shorter forward buffer.

**Tests:** the decision against the network kind, the new ceiling and a choice of versions (pure, every profile); the play request's schema; the log line; `scripts/sweeps/start-times.ts` through a link held at 6 Mbit/s, a 25 Mbit/s film away (a test address outside `PRIVATE_RANGES`), showing a transcode and its first frame time.

**Only the owner's NAS and phone prove:** the address through DSM's proxy, a carrier's real link, the chip's speed with runs side by side, and the look of a tone-mapped frame.

### Part 1b: the Quality menu

1. **The prototype first.** The player's Quality menu on all three form factors (the TV's with the D-pad) in `design/prototypes`, with the failed state's Play original quality offer, and player.md updated; the owner approves it before anything is built. The player is a locked screen.
2. **The menu** in the web's and the phone's players and the Apple TV's, with Automatic, Original, 20, 8, 4 and 2 Mbit/s (those at or under the server's ceiling away), a link to Settings › Playback, and a choice that starts a new session at the same position. The play request carries the chosen quality; the server lays it under the remote ceiling, so a choice never goes past it. A choice may go past the On mobile data ceiling, which is Automatic's default to save data (the coordinator's decision of 2026-12-02: a choice by hand is the person overriding it for this play).
3. **Now playing's** reason "Chosen in the player."

**Tests:** the menu on all three form factors and its sweeps; the decision with a chosen quality under each ceiling.

## Stages 2 and 3, tests

- **Stage 2:** the Users sheet's and Settings › Playback's prototype changes, approved before building; the runtime's budget with three sessions; the decision with each combination of the admin's cap, the person's own cap, the mobile-data ceiling and the server's ceiling (the lowest wins, pure, every pair), and an owner or admin never capped; the cap in the user's schema and the migration; the Users sheet's tests and sweep; the failed state's offer, absent for a capped person. On the NAS: three away streams under a set upload speed, and one account capped lower than the rest, with Now playing's reasons.
- **Stage 3:** the multivariant playlist against RFC 8216's rules and Apple's (snapshots plus a checker for `BANDWIDTH`, `AVERAGE-BANDWIDTH`, `CODECS`, `RESOLUTION`); real ffmpeg making two variants of a test film and ffprobe showing their keyframes at the same times; a switch mid-film restarting the run on the new variant; hls.js in Chromium and Firefox through a link that drops from 20 to 3 Mbit/s and back, the level following (`playback.ts` sweep); AVPlayer the same through `avplayer.swift`. On the NAS and the iPhone: a walk with the phone from Wi-Fi to mobile data, and Now playing following the variant.

## ADRs

- **ADR 0051, a dated section at stage 1a:** the network kind in the play request, the mobile-data ceiling, stereo below 8 Mbit/s, a version chosen for the route, and the log's fields. **At stage 1b:** the quality chosen in the player, laid under the ceilings. **At stage 2:** the upload budget, the admin's cap per user (the lowest of the limits wins) and the original offered when transcodes are full.
- **ADR 0052, a dated section at stage 1a:** the network kind beside the profile in a play request, as a fact about this play, not the device.
- **ADR 0056, a dated section at stage 1a:** what the DS1520+ sustains with runs side by side, and the tone-mapping finding against Intel's table.
- **A new ADR at stage 3 (0069 when this was written, since taken by the indexer catalog, HT-94): an adaptive ladder made on demand.** The variants, one grid, one run per session, the figures declared, and the departures from Apple's specification (no 192 kbit/s variant, no I-frame playlists until stage 4).
- **I-frame playlists** (Apple's 6.1 asks for them, a MUST, for its own scrubbing UI) aren't needed by highsea's players, which draw trickplay themselves; stage 4 adds them if the Apple TV's native scrubbing is wanted. ADR 0051's current stream doesn't have them either.

## Risks

- **The NAS's capacity is guessed from one run at a time.** Stage 1 measures runs side by side before any default changes.
- **Tone mapping on Gemini Lake isn't in Intel's table.** It passed on this NAS; a driver update may change that, and the processor can't keep up with 4K HDR (0.53×). The fallback says so in Now playing.
- **The home's upload speed is unknown.** If it's under about 10 Mbit/s, one 8 Mbit/s stream fills it; [question 3](#open-questions-for-the-owner) and stage 2's budget answer it.
- **Average bitrate isn't peak.** The decision compares a file's average with the ceiling. Plex notes spikes of "3x, 4x, or even more the average" and assumes twice the average until its deep analysis has run ([Plex: Bandwidth and Transcoding Limits](https://support.plex.tv/articles/227715247-server-settings-bandwidth-and-transcoding-limits/)). For Blu-ray rips at 20 Mbit/s and up it doesn't matter (they're transcoded away anyway); a 6 Mbit/s file sent as it is to a phone could stall. Stage 4 measures peaks from the index, as Plex does.
- **A wrong home or away.** The router's loop-back may make a phone at home look away (a needless transcode) or the reverse. The log line shows it; the person's own choice in the player overrides it.
- **A fixed quality can't follow the signal** (stages 1 and 2). A train through a tunnel still stalls. Stage 3 answers it.
- **Switching variants restarts ffmpeg.** If players switch often, the NAS spends its time starting runs. hls.js's up-switch factor (0.7) damps it; the sweep measures switches per minute on a varying link.
- **Dolby Vision profile 5** away looks wrong without libplacebo; the reason says so, and another version is preferred.

## Open questions for the owner

Each has a recommendation; the first option is it.

1. **The model.**
   - **Recommended:** a fixed quality per play now (stages 1 and 2), the adaptive ladder after (stage 3). Mobile data becomes watchable in days, and the ladder waits for the NAS's measured capacity.
   - Or: the adaptive ladder first. The best result, but a week or two before mobile data improves at all.
   - Or: a fixed quality only. The least to build and keep; a signal that drops mid-film still stalls.
2. **The first stage.**
   - **Recommended:** stage 1 as written: prove away on the NAS, the mobile-data ceiling, stereo below 8 Mbit/s, a lighter version away, and the NAS's measurements. No new screen.
   - Or: stage 1 with the player's Quality menu in it. Choice by hand sooner, but it waits for a prototype.
   - Or: only prove away on the NAS and stop there. The least work; the phone stays at 8 Mbit/s on mobile data.
3. **Away from home's default.**
   - **Recommended:** keep 8 Mbit/s at 1080p per stream, and set it lower in Settings › Playback once you know your upload speed. Close to Apple's top H.264 variant (7.8 Mbit/s).
   - Or: 4 Mbit/s at 720p. Safer on a modest upload and a weak link; softer on a laptop away.
   - Or: 12 Mbit/s at 1080p. Better picture on a strong link; more stalls on a weak one.
4. **On mobile data.**
   - **Recommended:** 4 Mbit/s at 720p. Watchable on a phone's screen, and most 4G links carry it.
   - Or: 2 Mbit/s at 480p. Fewer stalls and less data; visibly soft.
   - Or: the same as away (no separate setting). Simpler; the phone gets 8 Mbit/s on mobile data.
5. **A lighter version away.**
   - **Recommended:** yes: where a film has more than one version, away prefers the one that needs the least work, and says so. Free where it applies.
   - Or: always the version the person picked, transcoded down.
6. **Your upload speed.**
   - **Recommended:** a setting in stage 2, unset by default, which you fill in from your provider's figure or a speed test; highsea then shares 80% of it between away streams.
   - Or: per-stream ceilings only, as now. Nothing to set; several away streams can fill the upload.
7. **When every transcode is in use.**
   - **Recommended:** the player's failed state offers Play original quality, with a line that it may pause on a slow connection.
   - Or: wait a minute and fail, as now.
   - Or: lower Transcodes at once's default and leave the rest.
8. **Sound in a low-bitrate transcode.**
   - **Recommended:** stereo AAC at 128 kb/s below 8 Mbit/s, 5.1 kept above. A phone plays stereo anyway, and the bits go to the picture.
   - Or: keep 5.1 at 384 kb/s whenever the client takes it, as now.
9. **Caps per user in the admin.**
   - **Recommended:** not now; the household is one account with profiles, and each person's own caps already exist.
   - Or: an admin cap per user, away from home, in stage 2, as Plex's per-user limits.
10. **Transcodes at once on your NAS.**
    - **Recommended:** keep 3 until stage 1 has measured two and three at once, then set it from the result (likely 2 for 4K HDR).
    - Or: set it to 2 now, before measuring.
11. **A cap for one profile of an account** (new, 2026-11-18, from the owner's correction that an account has several profiles). Stage 2's cap is the account's, so it covers every profile on it.
    - **Recommended:** the account only for now. Whoever is given an account is the person the owner limits; one of them can lower their own quality, never raise it.
    - Or: also a cap per profile, set in the same Users sheet beside the account's, the lowest of the two winning. It would let the owner limit a child's profile on a parent's account, but it adds a row for every profile and a second place a limit can come from, and a child can leave for the parent's profile unless that has a PIN.

## The owner's changes

On 2026-11-18, reviewing this scope, the owner made 3 changes:

1. **The player's Quality menu moves into stage 1** (question 2), and stage 1 ships in two parts: first the parts with no new screen (away proved on the NAS, the mobile-data ceiling, stereo below 8 Mbit/s, a lighter version away, the NAS's measurements), then the Quality menu in the same stage, once the owner has approved its prototype. The menu changes the locked player, so its prototype comes first. See [the stages](#the-stages-and-their-size), [by hand](#by-hand-stage-1-second-part) and [stage 1 in full](#stage-1-in-full-away-proved-and-mobile-data).
2. **An admin cap per user, away from home, in stage 2** (question 9). It sits in Users › Edit and the lowest limit wins. See [limits and fairness](#limits-and-fairness-stage-2).
3. **A correction to the plan's description of the product:** highsea supports several user accounts, and each account has several profiles. Question 9 as it was asked says "the household is one account with profiles", which is wrong; it stays as asked. The body now says which setting belongs to the account and which to the profile ([Account and profile](#account-and-profile)), the admin's cap is per account and covers that account's profiles, and whether to cap one profile too is the new [question 11](#open-questions-for-the-owner).

## The owner's answers

On 2026-11-18 the owner took every recommendation for questions 1 to 10 except 2 and 9:

1. The model: a fixed quality per play now (stages 1 and 2), the adaptive ladder after (stage 3).
2. **Changed by the owner:** stage 1 includes the player's Quality menu, shipped as its second part after the prototype is approved; the first part is the rest of stage 1, with no new screen.
3. Away from home's default stays 8 Mbit/s at 1080p per stream.
4. On mobile data: 4 Mbit/s at 720p.
5. A lighter version away: yes, and the player says so.
6. The home's upload speed: a setting in stage 2, unset by default, 80% shared between away streams.
7. When every transcode is in use: the player's failed state offers Play original quality.
8. Sound: stereo AAC at 128 kb/s below 8 Mbit/s, 5.1 kept above.
9. **Changed by the owner:** an admin cap per user, away from home, in stage 2.
10. Transcodes at once: keep 3 until stage 1 has measured two and three at once.
