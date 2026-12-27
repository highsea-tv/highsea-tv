<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Changelog

What changes in each release of highsea, written for the people who run it. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning 2.0.0](https://semver.org/).

While highsea is at 0.x, any release may change how something works. When one does, its notes say what to do.

## [Unreleased]

## [0.4.35] - 2026-12-27

### Changed

- Refresh only the downloads near the screen ([#215](https://github.com/highsea-tv/highsea-tv/pull/215))
- Serve the subtitles a stopped run read but never counted ([#216](https://github.com/highsea-tv/highsea-tv/pull/216))

## [0.4.34] - 2026-12-26

### Changed

- Combine Downloads and Activity into one Downloads page ([#213](https://github.com/highsea-tv/highsea-tv/pull/213))

## [0.4.33] - 2026-12-26

### Changed

- Keep TMDB's suggestions below the library in the Cmd+K search ([#212](https://github.com/highsea-tv/highsea-tv/pull/212))

## [0.4.32] - 2026-12-25

### Added

- Show posters in the admin's lists and find shows and music in search ([#211](https://github.com/highsea-tv/highsea-tv/pull/211))

## [0.4.31] - 2026-12-25

### Fixed

- Fix Remove all in System › Health ([#208](https://github.com/highsea-tv/highsea-tv/pull/208))

## [0.4.30] - 2026-12-25

### Changed

- Retake the guides' screenshots with the new sidebar ([#205](https://github.com/highsea-tv/highsea-tv/pull/205))
- Keep the Network graph's points in place between refreshes ([#206](https://github.com/highsea-tv/highsea-tv/pull/206))
- Make System › Health's warnings and errors actionable ([#207](https://github.com/highsea-tv/highsea-tv/pull/207))

## [0.4.29] - 2026-12-25

### Changed

- Hand a Mac update's sign-ins to the next version, so it doesn't ask for the keychain ([#202](https://github.com/highsea-tv/highsea-tv/pull/202))
- Make the dashboard's refreshes cheaper ([#203](https://github.com/highsea-tv/highsea-tv/pull/203))
- Group the admin's sidebar, with Media together, and fix its phone menu ([#204](https://github.com/highsea-tv/highsea-tv/pull/204))

## [0.4.28] - 2026-12-24

### Changed

- Move the database's disk work off the server's thread, and start jobs a turn each ([#201](https://github.com/highsea-tv/highsea-tv/pull/201))

## [0.4.27] - 2026-12-23

### Changed

- Follow current titles daily, and refetch only for edits highsea shows ([#199](https://github.com/highsea-tv/highsea-tv/pull/199))
- Read Home a few titles a turn, and each film once ([#200](https://github.com/highsea-tv/highsea-tv/pull/200))

## [0.4.26] - 2026-12-23

### Changed

- Have the admin's tests wait for what an event brings ([#195](https://github.com/highsea-tv/highsea-tv/pull/195))
- Keep the daily metadata update's progress and read its lists faster ([#196](https://github.com/highsea-tv/highsea-tv/pull/196))
- List what RSS wants from indexes alone, for every media type ([#197](https://github.com/highsea-tv/highsea-tv/pull/197))
- Read the Shows lists a few shows a turn, and name requests in the stall log ([#198](https://github.com/highsea-tv/highsea-tv/pull/198))

## [0.4.25] - 2026-12-23

### Changed

- Shorten the RSS check's pause and speed up Needs you ([#193](https://github.com/highsea-tv/highsea-tv/pull/193))

## [0.4.24] - 2026-12-23

### Changed

- HT-186 Android TV, T1: highsea on the owner's Sony Google TV ([#191](https://github.com/highsea-tv/highsea-tv/pull/191))
- Keep the server answering at 1,700 downloads: dashboard, Downloads, Activity and movie pages ([#192](https://github.com/highsea-tv/highsea-tv/pull/192))
- HT-187 Server: the main thread stops for about 10 seconds once a minute on the NAS ([#190](https://github.com/highsea-tv/highsea-tv/pull/190))

## [0.4.23] - 2026-12-19

### Changed

- HT-185 Clear the dependency check's five expired exceptions ([#189](https://github.com/highsea-tv/highsea-tv/pull/189))
- HT-184 Trailers and featurettes: each video's own thumbnail, not the title's banner ([#188](https://github.com/highsea-tv/highsea-tv/pull/188))

## [0.4.22] - 2026-12-04

### Changed

- HT-181 Desktop app: ask before updating, show progress, restart, then what's new ([#184](https://github.com/highsea-tv/highsea-tv/pull/184))
- HT-180 Desktop app: fix the 30-second empty window at start and slow sign-in codes ([#185](https://github.com/highsea-tv/highsea-tv/pull/185))
- HT-182 Desktop app on the Mac: a stable signing identity so updates keep their permissions ([#186](https://github.com/highsea-tv/highsea-tv/pull/186))

## [0.4.21] - 2026-12-03

### Changed

- HT-164 Prototype: choosing an indexer's address in the Edit dialog ([#168](https://github.com/highsea-tv/highsea-tv/pull/168))
- HT-165 Prototype: new dashboard widgets, and existing ones redrawn ([#169](https://github.com/highsea-tv/highsea-tv/pull/169))
- HT-167 Prototype: managing the library in bulk (selection bar, Wanted, file compare, merge folders) ([#173](https://github.com/highsea-tv/highsea-tv/pull/173))
- Skip the desktop builds on a release when the app didn't change (HT-171) ([#175](https://github.com/highsea-tv/highsea-tv/pull/175))
- Query the bulk bar's count within the bar, not the whole page (HT-177) ([#177](https://github.com/highsea-tv/highsea-tv/pull/177))
- HT-176 A title in a read-only folder: show Search, disabled, with why ([#179](https://github.com/highsea-tv/highsea-tv/pull/179))
- HT-174 Indexers: choosing an indexer's address, built for real ([#178](https://github.com/highsea-tv/highsea-tv/pull/178))
- HT-172 Library in bulk, part A: stop monitoring and upgrading from Wanted ([#182](https://github.com/highsea-tv/highsea-tv/pull/182))
- HT-173 Dashboard: build the five new widgets and the redraws ([#181](https://github.com/highsea-tv/highsea-tv/pull/181))
- Give Cutoff unmet's counts their own index (HT-179) ([#183](https://github.com/highsea-tv/highsea-tv/pull/183))

## [0.4.20] - 2026-12-02

### Changed

- Round song lengths to whole seconds, in one clock ([#163](https://github.com/highsea-tv/highsea-tv/pull/163))
- HT-158 Streaming quality, part 1b: the Quality menu, built for real ([#162](https://github.com/highsea-tv/highsea-tv/pull/162))
- HT-161 Admin tables with live data: fixed column widths, no layout shift ([#165](https://github.com/highsea-tv/highsea-tv/pull/165))
- HT-163 Desktop: the app aborts while a song plays ([#167](https://github.com/highsea-tv/highsea-tv/pull/167))
- HT-160 Numbers in the clients: tabular figures with a slashed zero ([#164](https://github.com/highsea-tv/highsea-tv/pull/164))
- HT-162 Streaming quality: caps per device ([#166](https://github.com/highsea-tv/highsea-tv/pull/166))

## [0.4.19] - 2026-12-02

### Changed

- HT-157 Indexer catalog: the candidates file and its test ([#161](https://github.com/highsea-tv/highsea-tv/pull/161))
- HT-153 Discover's Sort and Filters, F2: the live screens ([#157](https://github.com/highsea-tv/highsea-tv/pull/157))
- HT-154 Streaming quality, stage 1a: mobile data, stereo and a lighter version away ([#158](https://github.com/highsea-tv/highsea-tv/pull/158))
- HT-156 Indexers: try a definition's next address when the first can't be reached ([#160](https://github.com/highsea-tv/highsea-tv/pull/160))
- HT-155 Prototype: the player's Quality menu ([#159](https://github.com/highsea-tv/highsea-tv/pull/159))

## [0.4.18] - 2026-12-02

### Changed

- HT-150 Prototype: Discover with Sort apart from a Filters panel on the right ([#154](https://github.com/highsea-tv/highsea-tv/pull/154))
- HT-152 Discover's Sort and Filters, F1: the server and the contract ([#156](https://github.com/highsea-tv/highsea-tv/pull/156))

## [0.4.17] - 2026-12-02

### Added

- Add TorrentDownload to the catalog's Beta channel (HT-144) ([#148](https://github.com/highsea-tv/highsea-tv/pull/148))
- Add an Available tab to Discover for films and shows (HT-148) ([#152](https://github.com/highsea-tv/highsea-tv/pull/152))

### Changed

- HT-146 A Missing label for titles that are added but not yet in the library ([#150](https://github.com/highsea-tv/highsea-tv/pull/150))
- HT-147 Discover: open any show, added or not, as films already do ([#151](https://github.com/highsea-tv/highsea-tv/pull/151))
- HT-149 Library status labels: stronger, purple for every Downloading, uniform with Add ([#153](https://github.com/highsea-tv/highsea-tv/pull/153))

## [0.4.16] - 2026-12-01

### Changed

- Read the second batch of challenged sites and leave all five out (HT-139) ([#143](https://github.com/highsea-tv/highsea-tv/pull/143))
- Move ws to 8.23.0 and 7.5.14 for GHSA-37g9-w4hg-h9qr ([#144](https://github.com/highsea-tv/highsea-tv/pull/144))
- Start PEX only for peers that offer it, and keep peers' extension messages off the process (HT-143) ([#146](https://github.com/highsea-tv/highsea-tv/pull/146))
- HT-142 Browser checks: the first add times out and the idle stop hangs (found on the NAS) ([#147](https://github.com/highsea-tv/highsea-tv/pull/147))

## [0.4.15] - 2026-12-01

### Changed

- Read a release's own page at a grab, and add three sites to the catalog (HT-134) ([#138](https://github.com/highsea-tv/highsea-tv/pull/138))
- HT-135 Indexer challenges X1: the solver in the server ([#140](https://github.com/highsea-tv/highsea-tv/pull/140))
- HT-136 Prototype: the Browser check badge and supported categories on Indexers (A9) ([#139](https://github.com/highsea-tv/highsea-tv/pull/139))
- HT-137 Indexer challenges X2: the badge, the switch, engine 1.6 and the first challenged sites ([#141](https://github.com/highsea-tv/highsea-tv/pull/141))

## [0.4.14] - 2026-12-01

### Added

- Add The Pirate Bay and LimeTorrents to the catalog (HT-127) ([#132](https://github.com/highsea-tv/highsea-tv/pull/132))
- Add nekoBT, Bangumi Moe and Shana Project to the catalog (HT-131) ([#134](https://github.com/highsea-tv/highsea-tv/pull/134))
- Add the audio group, PandaCD and BT.etree to the catalog (HT-132) ([#135](https://github.com/highsea-tv/highsea-tv/pull/135))

### Changed

- Build Android on this Mac: the doctor, the emulator and the TV build (HT-126) ([#130](https://github.com/highsea-tv/highsea-tv/pull/130))
- Typecheck one workspace at a time, so CI's runner keeps its memory (HT-133) ([#136](https://github.com/highsea-tv/highsea-tv/pull/136))

## [0.4.13] - 2026-11-30

### Changed

- Scan a new Music folder at once, and keep the plays Most played counts ([#123](https://github.com/highsea-tv/highsea-tv/pull/123))
- Keep an unchanged answer as it was, so a revisit draws once (HT-120) ([#126](https://github.com/highsea-tv/highsea-tv/pull/126))
- HT-119 Admin: pages seen before draw at once, from the client's cache of answers ([#127](https://github.com/highsea-tv/highsea-tv/pull/127))
- HT-122 Desktop: updates install by themselves, without the page ([#125](https://github.com/highsea-tv/highsea-tv/pull/125))

## [0.4.12] - 2026-11-20

### Changed

- Make the mark bigger in the app icons, and the favicon the mark alone ([#120](https://github.com/highsea-tv/highsea-tv/pull/120))
- Keep one cache of answers so the client's screens open without waiting (HT-116) ([#121](https://github.com/highsea-tv/highsea-tv/pull/121))
- HT-117 Music: gapless play, even loudness, Next and Previous on the lock screen (D, 4) ([#122](https://github.com/highsea-tv/highsea-tv/pull/122))

## [0.4.11] - 2026-11-20

### Added

- Add TV and anime indexers to the catalog (F2) ([#113](https://github.com/highsea-tv/highsea-tv/pull/113))

### Changed

- HT-102 Two flaky checks: the HLS resume test, and the Firefox subtitle check ([#106](https://github.com/highsea-tv/highsea-tv/pull/106))
- HT-105 Show artwork, the clients' hero on media pages, toasts clear of the status bar ([#107](https://github.com/highsea-tv/highsea-tv/pull/107))
- HT-106 Admin: show when a job is working on an item, on its page and in the library ([#108](https://github.com/highsea-tv/highsea-tv/pull/108))
- Serve music: routes, covers, playback, plays and the admin's Music ([#109](https://github.com/highsea-tv/highsea-tv/pull/109))
- HT-104 Shows: Skip intro and Skip credits (C2) ([#110](https://github.com/highsea-tv/highsea-tv/pull/110))
- HT-103 Shows: monitor, search, grab and import episodes (C1, 1) ([#111](https://github.com/highsea-tv/highsea-tv/pull/111))
- HT-109 Shows run by themselves: RSS, the backlog sweep, upgrades, Wanted, the calendar (C1, 2) ([#115](https://github.com/highsea-tv/highsea-tv/pull/115))
- HT-112 A Sonarr importer: shows move over with their monitoring and files (C1, 3) ([#116](https://github.com/highsea-tv/highsea-tv/pull/116))
- Never search for films in a read-only root folder (HT-113) ([#117](https://github.com/highsea-tv/highsea-tv/pull/117))
- Make the test certificate's serial always valid DER ([#118](https://github.com/highsea-tv/highsea-tv/pull/118))
- HT-108 Music in the clients: songs play (D, 3) ([#114](https://github.com/highsea-tv/highsea-tv/pull/114))
- HT-115 Discover's shows filled, Discover paged as the libraries, bigger cards with one-line titles ([#119](https://github.com/highsea-tv/highsea-tv/pull/119))

## [0.4.10] - 2026-11-19

### Changed

- HT-100 Downloads: show where the data comes from, peers or web seeds ([#104](https://github.com/highsea-tv/highsea-tv/pull/104))
- HT-107 Let the desktop app's styles load and its top bar drag the window ([#105](https://github.com/highsea-tv/highsea-tv/pull/105))

## [0.4.9] - 2026-11-19

### Added

- Let wireguard-go open a TUN device on Synology, and say why it can't ([#103](https://github.com/highsea-tv/highsea-tv/pull/103))

### Changed

- HT-95 Indexers in the admin: Report a problem, and the catalog's upkeep prototyped ([#96](https://github.com/highsea-tv/highsea-tv/pull/96))
- HT-92 Shows on the server: episode subtitles, unmatched files, the rest of B ([#100](https://github.com/highsea-tv/highsea-tv/pull/100))
- HT-99 Indexers: Checked working on and stages, from the server ([#102](https://github.com/highsea-tv/highsea-tv/pull/102))
- HT-96 Shuffle a show's episodes and a collection's films ([#98](https://github.com/highsea-tv/highsea-tv/pull/98))

## [0.4.8] - 2026-11-19

### Changed

- HT-91 A folder picker on every folder field in the admin ([#94](https://github.com/highsea-tv/highsea-tv/pull/94))
- Indexer catalog upkeep: stages, the weekly check, the catalog-only publish ([#95](https://github.com/highsea-tv/highsea-tv/pull/95))
- Make the built-in VPN work out of the box on every install ([#99](https://github.com/highsea-tv/highsea-tv/pull/99))
- HT-93 Music on the server: the model, tags, MusicBrainz, import (D, 1) ([#97](https://github.com/highsea-tv/highsea-tv/pull/97))

## [0.4.7] - 2026-11-19

### Changed

- HT-73 Shows on the server: import, files matched to episodes, the scan (B, 2 of 4) ([#79](https://github.com/highsea-tv/highsea-tv/pull/79))
- HT-74 fanart.tv as a second artwork source, and the refetch after an update ([#84](https://github.com/highsea-tv/highsea-tv/pull/84))
- Merge the 0.4.6 release into next
- Say what a release search leaves out, and log every search (HT-85) ([#89](https://github.com/highsea-tv/highsea-tv/pull/89))
- HT-82 VPN: the built-in VPN, NordVPN, and Test ([#86](https://github.com/highsea-tv/highsea-tv/pull/86))
- Land TV focus on the page's own stop on arrival and on Back ([#87](https://github.com/highsea-tv/highsea-tv/pull/87))
- Issue forms for the indexer catalog (HT-84) ([#88](https://github.com/highsea-tv/highsea-tv/pull/88))
- Import a release whose name gives no quality at the file's quality ([#91](https://github.com/highsea-tv/highsea-tv/pull/91))
- Serve shows: routes, episode playback and each profile's place ([#90](https://github.com/highsea-tv/highsea-tv/pull/90))
- HT-87 NordVPN by access token alone ([#92](https://github.com/highsea-tv/highsea-tv/pull/92))

## [0.4.6] - 2026-11-19

### Added

- Add a live check of each catalog definition against its real site ([#80](https://github.com/highsea-tv/highsea-tv/pull/80))

### Changed

- HT-70 Hero banner without paging dots, the player's wrong Ultra HD badge, and a clipped card in Recently added ([#75](https://github.com/highsea-tv/highsea-tv/pull/75))
- HT-67 Shows on the server: the model, the episode parser and TMDB's TV metadata (B, 1 of 4) ([#77](https://github.com/highsea-tv/highsea-tv/pull/77))
- HT-68 Music in the admin, prototyped for the owner's approval (D, stage 7) ([#74](https://github.com/highsea-tv/highsea-tv/pull/74))
- HT-72 Flaky tests: find and fix the causes, and a way to see the next one ([#78](https://github.com/highsea-tv/highsea-tv/pull/78))
- HT-77 Indexers: YTS, Knaben, BitSearch and Torrents-CSV in the catalog ([#82](https://github.com/highsea-tv/highsea-tv/pull/82))
- Record the owner's answers to the indexer catalog plan's questions ([#85](https://github.com/highsea-tv/highsea-tv/pull/85))
- Download from web seeds, and say why a torrent waits (HT-76) ([#83](https://github.com/highsea-tv/highsea-tv/pull/83))

## [0.4.5] - 2026-11-19

### Changed

- HT-64 The iPhone fails to start a resumed direct-stream film most of the time ([#72](https://github.com/highsea-tv/highsea-tv/pull/72))
- HT-66 Admins can change a title's artwork: poster, banner and logo ([#71](https://github.com/highsea-tv/highsea-tv/pull/71))
- HT-65 Collection pages and the home hero get the movie page's hero treatment ([#73](https://github.com/highsea-tv/highsea-tv/pull/73))

## [0.4.4] - 2026-11-18

### Changed

- HT-53 Notice a reverse proxy, HTTPS only behind one, and the audit exceptions ([#60](https://github.com/highsea-tv/highsea-tv/pull/60))
- HT-55 Dashboard widgets' scrolling bodies reachable by keyboard (axe) ([#63](https://github.com/highsea-tv/highsea-tv/pull/63))
- HT-52 Profiles on the server, served to every client (A2b) ([#61](https://github.com/highsea-tv/highsea-tv/pull/61))
- HT-57 Admin libraries show the whole library, with the clients' A–Z quick-jump ([#64](https://github.com/highsea-tv/highsea-tv/pull/64))
- HT-56 Resuming a direct-stream film fails in the web player on 0.4.3 ([#65](https://github.com/highsea-tv/highsea-tv/pull/65))
- HT-58 The phone's player turns with the device, and Now Playing shows artwork ([#66](https://github.com/highsea-tv/highsea-tv/pull/66))
- Keep each stream piece's keyframe at its own time, and seek the open-GOP film in the sweep (HT-59) ([#68](https://github.com/highsea-tv/highsea-tv/pull/68))
- HT-60 Dashboard widgets on real data: Recently added, Network, date and time, weather ([#70](https://github.com/highsea-tv/highsea-tv/pull/70))

## [0.4.3] - 2026-11-18

### Changed

- Run scoped checks in tasks and leave the full gate to CI ([#50](https://github.com/highsea-tv/highsea-tv/pull/50))
- Cut CI's wait: shard the tests, cache cargo-audit, reuse next's results ([#48](https://github.com/highsea-tv/highsea-tv/pull/48))
- HT-44 Toasts above sheets, floating side sheets, 0.4.2 recorded ([#51](https://github.com/highsea-tv/highsea-tv/pull/51))
- HT-45 Client error reports (A2a) ([#53](https://github.com/highsea-tv/highsea-tv/pull/53))
- HT-46 Faster playback start and resume, with timings in the logs ([#54](https://github.com/highsea-tv/highsea-tv/pull/54))
- HT-48 Read keyframes from the file's index, not the whole film ([#56](https://github.com/highsea-tv/highsea-tv/pull/56))
- HT-49 Send a film's own subtitles in segments, in step with the picture ([#57](https://github.com/highsea-tv/highsea-tv/pull/57))
- HT-47 Prototype the dashboard widgets' next round ([#55](https://github.com/highsea-tv/highsea-tv/pull/55))

## [0.4.2] - 2026-11-17

### Added

- Usernames can be changed. The Owner changes anyone else's in Settings › Users and devices › **Edit**, and each person changes their own in **Your account** with their current password. Every device stays signed in, and the new name is the one to sign in with from then on.

### Fixed

- The web app at `/web` shows posters, backdrops, stills, covers and portraits again, and the player's scrubbing previews. In 0.4.1 it showed none. The apps for phones, TVs and computers weren't affected.
- In the iPhone app, sign-in's password field takes a password as typed, with no capital first letter, autocorrect or space added after a paste, as the username field already did. A password manager fills the username and password it saved for highsea.

## [0.4.1] - 2026-11-17

### Added

- Setup asks whether highsea manages each library folder it adds or only reads it. A folder that already holds something starts as **Only read**, so finishing setup without a look leaves another app's library as it is. **Change** on Review lets highsea manage one.
- Updating the Synology package can ask for **Your shared folder** again, with the one highsea uses now first. Keep it, or choose another to move highsea there, then check the library's folders in Settings › Media management. An update that doesn't ask, such as an automatic one, keeps the folder.

### Changed

- The Synology package's install wizard lists the NAS's shared folders to choose from, or a new `highsea` one, and asks for nothing else. The folders in it that hold your films, shows and music, wherever they are, are chosen in setup and Settings › Media management.
- On the Synology package, scrub previews, transcodes and the rest of what highsea makes always go in a `highsea` folder in the shared folder. After the update, an install highsea managed makes them there again; its old `trickplay` and `transcodes` folders can be deleted.

### Removed

- **Who manages your films** is gone from the Synology package, with its second, read-only mount of the `media` folder, so a shared folder no longer needs one. Folders highsea only reads stay that way after the update, kept by highsea's own check.

### Fixed

- An update of the Synology package to a shared folder that won't do is refused before the old version is uninstalled, and highsea carries on as it was. Before, a refused update could leave behind a Container Manager project that stopped highsea installing again.

## [0.4.0] - 2026-11-16

### Added

- A page for each person: the cast and crew on a film's page, and the people in search, open a page with their photo, biography and the films they're part of on this server, by department.
- Trailers on a film's page in the web app and the highsea app, played from YouTube's privacy-enhanced embed once you open one.
- **Remove from Continue watching**, in its row's menu, takes a film off the row without marking it watched.
- Settings › Playback in the apps: the audio and subtitle languages to start with, subtitles only for foreign speech, and the quality to ask for at home and away. They follow you to every device you're signed in on.
- Alerts, a page of the owner's announcements, in place of the bars across the top.
- Libraries another app manages: a root folder added with **Only read it**, or switched with **Only read this folder**, is never written to, renamed or deleted from. Downloads aren't imported into it, and its films' subtitles are kept in highsea's data folder. A folder mounted read-only is found by itself.
- Library import and the scan read a film's NFO first (`movie.nfo`, or one named after the film), so a TMDB or IMDb id in it matches the film without a search. When the NFO names another film than its folder does, the film waits for you to check, with the folder name's match offered instead.
- Films in parts (`cd1`, `part1`, `disc1` and the like) are one film, and `Screenshots`, `Proof`, `Plex Versions`, samples and trailers are left out as extras. A folder with no film in it, or with several, says so and waits.
- **Scan now** on each of Settings › Media management's movies folders.
- Setup finds the shows' and music's folders beside the films' and adds each as a root folder of its kind, kept for when highsea has shows and music.
- The Synology package asks at install who manages your films. When another app does, highsea gets the media folder read-only and keeps what it makes (artwork, previews, transcodes and its downloads) in a `highsea` folder of its own in the shared folder. Upgrades keep the answer.
- `HIGHSEA_WORK_DIR` names the folder for what highsea makes, for a Docker install beside another app's; the Docker guide shows the media folder mounted again read-only. Unset, it's the data folder, as before.
- **Compose for highsea connects** in Settings › VPN: the lines highsea's own service needs for its tunnel, ready to copy. When highsea is on host networking, where highsea connects can't run, the status says so and what to change.
- In the web app and the highsea app, `/` opens Search and `?` lists the keyboard shortcuts.

### Changed

- The web app at `/web` and the highsea app for computers are rebuilt on the same code as highsea's iPhone and Apple TV apps, so every app has the same screens: Home, the library, collections, a film's page, search, the player, settings and choosing a server. They look as before, with the changes above.
- Two addresses in the web app moved: `/web/library/collections` and `/web/settings/<section>`. Old bookmarks to them open a page that says so, with a way back to Home.
- In the highsea app, choosing the server's name at the top left opens **Choose a server**, with the servers you use, the others on your network, and adding one by address.
- In Choose a server, a server found at the address of one already listed takes its place, with its sign-in, so a server set up again isn't listed twice.
- The admin is drawn with the same parts as the apps and looks as before. Its icon rail is gone: the sidebar shows in a window 768 pixels wide or more, and a menu in a narrower one.
- In the admin, Settings' areas fold into a menu until the window has room for them beside the page, and the page behind the command palette, dialogs and sheets is blurred.
- Long lists in the apps and the admin draw only the rows on screen, so a library of thousands of films scrolls smoothly. A long path in the admin's tables ends in an ellipsis and shows whole when you point at it.
- Settings › Media management lists the root folders under Movies, Shows and Music, each with its own Add field. The root folders you already have are Movies folders that highsea manages, as before. System › Health lists the folders highsea only reads, as a notice.
- Curation's preview shows announcements in Alerts on the web and the TV, as the apps do.
- One compose file: `compose.bridge.yaml`, `compose.gluetun.yaml` and `compose.connects.yaml` are gone. The Docker guide has the setup for a Mac or Windows, and Settings › VPN writes the lines for gluetun and for highsea connects. A compose file you made from one of them keeps working.

### Fixed

- HDR films converted to SDR for a device that can't show HDR no longer keep HDR's colour labels, which some players refused.

## [0.3.0] - 2026-10-29

### Added

- The highsea app for macOS, Windows and Linux. It finds highsea servers on your network without typing an address, signs in with your password or single sign-on, keeps a list of servers to switch between, and plays films with the computer's media keys and its Now Playing controls. It updates itself, checking each update against highsea's signature. The installers are attached to each release; downloading films to keep offline comes in a later release.
- A Synology package source at `https://packages.highsea.tv`: added in Package Center, it installs highsea from Community and keeps it up to date. The package is attached to each release too, for Manual Install.

### Changed

- The web app's scrollbar is thin and drawn over the page, so it no longer leaves a strip beside the artwork and the top bar.
- The top bar over a film's artwork no longer shows a line under it before the page scrolls.
- Clicking the top of a poster opens the film again; only its buttons take the click, and their glass no longer appears late as they fade in.
- Downloads in the browser says to use the highsea app to keep films for offline.

## [0.2.0] - 2026-10-29

### Added

- Watching in the browser: every server has a web app at `/web`, with Home, the library, collections, search, each film's page and settings, for the Owner, Admins and Users alike. Users who sign in are taken there, and **Watch on highsea** in the admin's sidebar opens it.
- A player in the web app: films play as they are where the browser can, and otherwise are repackaged or converted as they play. Audio, subtitles and the version can be changed while watching, subtitles can be moved earlier or later in 50 ms steps, and the position bar shows previews of the film.
- Picking up where you stopped: the place in each film is kept for each person, on every device, and a film counts as watched past 90%. Smart collections can use what each person has watched.
- Next up, near the end of a film in a collection, and picture in picture where the browser has it.
- Hardware acceleration: highsea transcodes on Intel and AMD graphics (VAAPI and Intel Quick Sync), NVIDIA graphics (NVENC) and a Mac's own graphics (VideoToolbox). If the chip fails partway through a film, the processor makes the rest.
- highsea checks the graphics it finds by itself when it starts, and uses one only after its check passes. Settings › Playback shows what it found and lets you change it.
- HDR films are converted for screens that can't show HDR, on the graphics chip where it can, so their colours look right.
- Now playing, in the admin and as a dashboard widget: who is watching what, how each stream is sent and why, what made it, and the last 30 days. The Owner and Admins can stop a stream with a message.
- Settings › Playback: how many transcodes run at once, the encoder's speed, the most sent to someone away from home, and the cache's folder and limit.
- Picture subtitles and styled ASS subtitles that a browser can't draw are drawn into the picture.
- A Playback started notification, off until it's ticked for a connection.
- An installer for a Linux machine with Docker: `curl -fsSL https://get.highsea.tv | sh` writes a compose file and starts highsea.
- highsea comes with its own TMDB key, so setup no longer asks for one. A key of your own in Settings › General › Metadata is used instead.
- Servers announce themselves through the host's avahi when the container can reach `/run/dbus`, so apps on the network find them on NAS systems that run avahi.
- An Unraid template for NVIDIA graphics, and apps for TrueNAS's community train, Umbrel and CasaOS.

### Changed

- Setup asks only what highsea can't find out by itself: an owner account, then a review of what it found, the server's name, the media folders, the address apps use and the graphics, each changeable in place. It asks for media folders only when it finds none under `/data`.
- The compose file and the NAS templates work without edits. highsea runs as the user that owns `/data`, hands the graphics chip over when there is one, and takes the time zone from your browser at setup. System › Health says when imports will be copied because downloads and the library can't be hardlinked.
- The router is asked to forward the HTTPS port only once you choose to reach highsea away from home, and System › Health says whether it worked.
- Adding a root folder now scans it, and adds the films in it that highsea can match with confidence.
- 5.1 and 7.1 sound made into stereo keeps dialogue at the level the mix intended.
- The image runs on Node 26 and Debian trixie, and the admin on Next.js 16.4. It has Intel's and AMD's graphics drivers on amd64, which make it about 135 MB larger there.
- Long names, labels and numbers no longer spill out of their buttons, badges and panels in the admin on narrow screens.

## [0.1.0] - 2026-10-23

### Added

- The first release of highsea: one server for finding, downloading and organising films, with their subtitles, in place of Radarr, Prowlarr, qBittorrent and Bazarr.
- A setup wizard that takes a new server from its name and owner to folders, indexers, subtitles and remote access.
- People and access: an Owner, Admins and Users, invitations, two-step sign-in, passkeys, devices and API keys.
- Discover and Movies: search TMDB, add films with a quality profile, and browse the library with filters, sorting and the details of every file.
- Quality profiles with presets for each kind of screen, custom formats and size limits, and the reason for every release highsea takes or turns down.
- Indexers from a signed catalog, added in one click, with health checks, plus any Torznab feed, including Prowlarr's and Jackett's.
- A built-in torrent client: the queue, seeding rules, a blocklist, a watch folder, categories, and an IP blocklist.
- VPN support: highsea can connect through its own WireGuard tunnel on Linux, through a gluetun container, or through an interface you choose. Torrents stop if the tunnel drops.
- Importing: finished downloads are renamed into the library with hardlinks where they can be. Archives are unpacked, and an existing library can be brought in.
- Subtitles from OpenSubtitles.com, Subdl and SubSource, scored and kept per language profile, and synced to each film's speech.
- Wanted and the calendar: missing films and films below their profile's cutoff, searched on a schedule and from RSS, with an iCal feed.
- Import lists from TMDB, Trakt, StevenLu and MDBList, synced every six hours.
- Notifications to Discord, Slack, Telegram, ntfy, Gotify, Pushover, Matrix, email, webhooks, Apprise and the browser.
- Backups on a schedule and by hand, a restore that puts everything back, log files, crash reports, health checks, `/metrics`, and System › Updates.
- Curation: announcements for the people on your server, featured sections, and smart collections built from rules.
- Personal dashboards, themes, branding and sound packs.
- A one-time migration from Radarr and qBittorrent in Settings › Migration.
- Images for amd64 and arm64 at `ghcr.io/highsea-tv/highsea`, with compose files and templates for Unraid, TrueNAS and Synology.


































[unreleased]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.35...HEAD
[0.4.35]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.34...v0.4.35
[0.4.34]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.33...v0.4.34
[0.4.33]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.32...v0.4.33
[0.4.32]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.31...v0.4.32
[0.4.31]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.30...v0.4.31
[0.4.30]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.29...v0.4.30
[0.4.29]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.28...v0.4.29
[0.4.28]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.27...v0.4.28
[0.4.27]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.26...v0.4.27
[0.4.26]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.25...v0.4.26
[0.4.25]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.24...v0.4.25
[0.4.24]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.23...v0.4.24
[0.4.23]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.22...v0.4.23
[0.4.22]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.21...v0.4.22
[0.4.21]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.20...v0.4.21
[0.4.20]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.19...v0.4.20
[0.4.19]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.18...v0.4.19
[0.4.18]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.17...v0.4.18
[0.4.17]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.16...v0.4.17
[0.4.16]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.15...v0.4.16
[0.4.15]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.14...v0.4.15
[0.4.14]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.13...v0.4.14
[0.4.13]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.12...v0.4.13
[0.4.12]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.11...v0.4.12
[0.4.11]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.10...v0.4.11
[0.4.10]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.9...v0.4.10
[0.4.9]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.8...v0.4.9
[0.4.8]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.7...v0.4.8
[0.4.7]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.6...v0.4.7
[0.4.6]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/highsea-tv/highsea-tv/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/highsea-tv/highsea-tv/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/highsea-tv/highsea-tv/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/highsea-tv/highsea-tv/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/highsea-tv/highsea-tv/releases/tag/v0.1.0
