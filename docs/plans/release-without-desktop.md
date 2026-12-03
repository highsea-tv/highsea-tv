# Plan: a release that skips the desktop builds when only the server changed

- **Status:** scoped on 2026-12-02 (HT-170); approved the same day with [the owner's answers of 2026-12-02](#the-owners-answers), every recommendation taken. **Part A built on 2026-12-02 (HT-171), waiting for the owner's review and the approved dry run with `desktop: never`** ([Progress](#progress)).
- **Asked for by the owner on 2026-12-02,** in their words: "i would really prefer to not have to wait 30-60 minutes per new feature release while still in active development and testing."
- **Gate:** one gated part ([below](#the-size-of-this-and-its-parts)); the owner reviews it before a release uses it.
- **Parent plans:** [next-branch.md](next-branch.md) (CI by branch), [ADR 0050](../adr/0050-release-and-versioning.md) (releases), [ADR 0058](../adr/0058-desktop-app.md) (the desktop app and its updater). [Phase 3's standing rules](phase-3-server.md) apply. A sibling plan (HT-169), moving the heavy checks from pushes to `next` to the release, is being written at the same time; [where the two meet](#where-this-meets-the-heavy-checks-moving-to-the-release) says how.

## Read first

1. `CLAUDE.md` (the git rules; never tag, publish an image or run the release workflow without the owner's word) and `docs/status.md`.
2. `.github/workflows/release.yml` end to end (949 lines; the jobs are listed [below](#what-the-release-builds-and-publishes)), and `scripts/release-gate.ts`, the one rule for which jobs must pass.
3. ADR 0050's 2026-10-29 section (the desktop app on each stable release) and its 2026-11-17 and 2026-11-18 sections; ADR 0058's Updates paragraph.
4. `scripts/release.ts` (`desktopFeed`, `prepare`, `check`) and `apps/desktop/src-tauri/src/updates.rs`.
5. Tauri's [updater plugin](https://v2.tauri.app/plugin/updater/) (static JSON file; checking for updates) and GitHub's [Linking to releases](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases) (what `releases/latest` points at).

## Goal

A release whose changes can't reach the desktop app doesn't build it. The owner runs the same one click, leaves the version blank, and a server-only release finishes in about the time of the image's build (6 minutes) plus its checks, instead of waiting 13 minutes more for Windows and the Mac. Installed desktop apps are never left without a working feed, no link to an installer breaks, and a release that does change the app builds it exactly as today. A wrong guess costs one more release, never a broken one.

## Out of scope

- **A desktop app with its own version number or its own release.** The app keeps the release's number (ADR 0050's 4.4 section); [the numbering](#the-version-numbering) says what the owner sees.
- **Skipping the image, the catalog or the Synology package.** They are always built, for the reasons [below](#what-the-same-question-means-for-the-synology-package-and-the-image).
- **Faster desktop builds** (caching Rust, a cheaper Mac runner). A separate question; this plan avoids the build instead of speeding it.
- **The checks' own time** (`reuse` waits up to 45 minutes for next's runs; the sibling plan changes who runs them).
- **Prereleases.** They already skip the package and the desktop app (`release.yml:492`, `:519-521`).
- **Phone and TV apps.** The release builds none of them (ADR 0050's 2026-11-04 section).

## Where things stand

### What the release builds and publishes

`release.yml`, run by hand on `next` (`workflow_dispatch`, inputs `version` and `dry-run`, `:49-61`). Jobs, in order, with what each needs:

| Job | Needs | Runs when | What it makes | Time in the last six runs |
| --- | --- | --- | --- | --- |
| `prepare` (`:83`) | | always | the version, the release commit (bumps six desktop version files too), the changelog section, `release-files`, `release-notes`, `release-bundle` artifacts | under 1 min |
| `reuse` (`:253`) | | always | whether next's own runs of `ci.yml` and `e2e.yml` for this commit passed | up to 13 min |
| `ci`, `e2e` (`:284`, `:292`) | `prepare`, `reuse` | unless reused | the whole of `ci.yml` and `e2e.yml` as reusable workflows (`uses: ./.github/workflows/…`, the only two the release calls) | |
| `checks` (`:306`) | `prepare`, `reuse`, `ci`, `e2e`, `spk` | `!cancelled()` | one verdict, so one approval of the `release` environment covers every keyed job | seconds |
| `image` (`:342`) | `prepare`, `checks` | always | the image for amd64 and arm64, pushed by digest (`no-cache: true`, `:426`) | 6 min |
| `catalog` (`:469`) | `prepare`, `checks` | always | the signed catalog with the release's entry, then deployed by `pages` | under 1 min |
| `spk` (`:491`) | `prepare` | stable only | the Synology package and `highsea-spk.json` (`scripts/spk.ts build`) | under 1 min |
| `desktop` (`:518`) | `prepare`, `checks` | stable only | the app on macOS (universal), Windows and Linux, signed for the updater; the page check on macOS (`:611`) | 16 min Mac, 21 min Linux; about 13 of a release's 17 minutes by the owner's count |
| `desktop-feed` (`:631`) | `prepare`, `desktop` | stable only | `latest.json` (`release.ts feed`) and `SHA256SUMS` | under 1 min |
| `publishable` (`:676`) | every build above | `!cancelled()` | the gate: `scripts/release-gate.ts builds` | under 1 min |
| `merge`, `pages` (`:714`, `:755`) | `publishable` | real release | the image's tags; the catalog on GitHub Pages | about 1 min |
| `github-release` (`:792`) | `prepare`, `checks` (reads the rest through the jobs API, `:825`) | real release | the tag, the GitHub release with the spk, the installers, `latest.json` and `SHA256SUMS` (`:874-879`), and `next` and `main` moved | |
| `outcome` (`:922`) | everything | `!cancelled()` | the run's verdict, same rule | seconds |

`scripts/release-gate.ts:70-83` (`wanted`) is where "stable release" becomes "must pass": `spk`, `desktop` and `desktop-feed` are wanted when it isn't a prerelease. `scripts/release-gate.test.ts` holds every job after `checks` to `!cancelled()` and a named `needs` result. The critical path is `prepare` → `reuse`/`checks` → `desktop` (16 to 21 minutes alone) → `desktop-feed` → `publishable` → `github-release`; the image (6 minutes) is never the long pole.

### What the desktop app embeds

- **The client's web export, and nothing from the server.** `tauri.conf.json:6-8` runs `bun run --cwd ../client export:desktop` before building, and serves `../../client/dist-desktop`. `export:desktop` is `expo export --platform web` with `EXPO_PUBLIC_HIGHSEA_APP=desktop` (`apps/client/package.json:19`). So the app is `apps/desktop/**` (the Rust shell, its config, its `Cargo.lock`) plus whatever Metro bundles for `apps/client`.
- **What Metro bundles** is `apps/client` and the workspace packages it depends on (`apps/client/package.json:30-40`): `api-contract`, `brand`, `client`, `core`, `fixtures`, `i18n`, `mock`, `native`, `sdk`, `tokens`, `ui`, and what those depend on in turn. The admin (`packages/admin`) is not among them, and neither are the server, the database, the media, indexers, catalog, runtime or the platform packages.
- **So a server-only change is** a change to `apps/server/**`, `packages/admin/**`, and the packages outside that closure (`db`, `media`, `indexers`, `catalog`, `runtime`, `platform` and the like), plus docs, `catalog/**`, `apps/docs/**`, `apps/packages/**`, `templates/**` and the Synology scripts. A change to `api-contract` or `sdk` is **not** server-only even when it reads as a server change: the client bundles them.
- **The image also contains the client** (`Dockerfile:44` runs `export:web`), so a client change always changes the image. That's one more reason the image is never skipped.
- **Already written down once:** `desktop.yml`'s `changes` job (HT-111, `desktop.yml:85`) lists `apps/desktop/*`, `scripts/sweeps/desktop*`, `apps/client/app.config.ts`, `metro.config.js`, `package.json` and itself. That list is for a pull request, where the packages are left out on purpose and `next` finds a break afterwards ([next-branch.md](next-branch.md#progress)). A release can't take that bargain: the app it ships must contain the screens the release changed. So the release needs the full closure, not HT-111's list.
- **The version files.** `release.ts prepare` writes the release's number into six desktop and client places (`tauri.conf.json`, `Cargo.toml`, `Cargo.lock`, `apps/desktop/package.json`, `apps/client/package.json`, and three `bun.lock` workspace entries; `scripts/release.ts:49-59`, `:74-90`), and `check` fails when they disagree. A bump alone changes no screen; the closure must therefore **ignore a release commit's own version edits** or every release would count as a desktop change.

### How the desktop app finds a new version

- The app's `tauri.conf.json:52` has one endpoint: `https://github.com/highsea-tv/highsea-tv/releases/latest/download/latest.json`. GitHub's `releases/latest` is the newest release that isn't a prerelease or a draft and isn't marked `--latest=false` ([Linking to releases](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)); `release.yml:868` makes every stable release Latest unless it's an older line.
- `latest.json` is Tauri's [static JSON](https://v2.tauri.app/plugin/updater/#static-json-file): `version`, `notes`, `pub_date`, and per platform a `signature` and a `url`. `desktopFeed` (`scripts/release.ts:538-557`) writes each `url` as `…/releases/download/v<version>/<installer>`, so **a feed names the release that holds its installers**, not the release that holds the feed.
- The plugin compares the feed's `version` with the app's, and only a higher one is an update. The app checks at start and every six hours (`updates.rs:161`; ADR 0058's updater section).
- **If a release has no `latest.json`,** the endpoint answers 404 once that release is Latest. Tauri's check returns an error, and the app writes "check failed, tried again at the next check" to `updates.log` (`updates.rs:162-165`) every six hours, never "up to date" and never a window. No data is lost, but the owner's updates stop silently and permanently until a release brings the file back. This is the one thing a skipped build must not do.
- **If a release carries the previous `latest.json` unchanged,** the feed still says 0.4.18, its URLs still point at `v0.4.18`'s installers (which stay where they are), and an app at 0.4.18 reads "up to date". Nothing else is needed for updates to keep working, and the next release that builds the app writes a new feed as today.

### What else assumes every release has every asset

| Reader | What it assumes | On a release with no desktop build |
| --- | --- | --- |
| The updater, `tauri.conf.json:52` | `releases/latest/download/latest.json` exists | 404, silently (above) |
| Get the apps, `packages/ui/src/native/get-the-apps.tsx:25` (the client's Profile, Settings › About, the web's Downloads, the admin's System › Status) | `releases/latest` lists the installers by name | The page opens with no installer on it |
| The guide, `apps/docs/content/watch/desktop-app.mdx:23-29` | "The installers are attached to each highsea release … open the latest release" | The same: the table's files aren't in Assets |
| Package Center, `apps/packages/api/index.ts:138` | `releases/latest/download/highsea-spk.json` | Unaffected: the spk is always built. It does mean **the server-only release must be Latest** (`--latest`), so it can't be solved by hiding it from Latest |
| The server's version check, `packages/runtime/src/operations.ts:207-220` | the catalog's `releases` list (the signed manifest `catalog` deploys) and `deps.version` (the server's own) | Unaffected: it reads the server's versions only and never the desktop app's. `catalog/indexers/releases.json` keeps getting every release |
| The server and the app's versions | Nothing found enforces a match: `appVersion` is only recorded on a device when it signs in (`packages/api-contract/src/accounts.ts:71`), and a search for a minimum client version in `apps/` and `packages/` found none | An app at 0.4.18 against a server at 0.4.21 works as an app at 0.4.12 did against a newer server; the Devices page shows the app's real number |
| `release-gate.ts` | `desktop` and `desktop-feed` must pass on a stable release | A skipped build would stop the release, so the gate needs the decision too |
| `github-release` (`:850-854`) | the `desktop` artifact exists on a stable release | `download-artifact` fails when it doesn't |

Where the app and the server disagree on a version today is nowhere a person is told. After this change the disagreement is routine, so the notes and the guide should say it is expected.

### What the same question means for the Synology package and the image

- **The image is always built.** It contains the server, the admin and the client's web export (`Dockerfile:44`), and it carries the release's version as a label and the catalog's seed. A release with no server change is a release with nothing to say; a release that changes only the client still changes the image. The 6 minutes aren't the cost, and `no-cache: true` is a rule about keys (`release.yml:423-426`).
- **The Synology package is always built,** and builds in under a minute (`scripts/spk.ts`). Its version is the server's plus a build number (`spkVersion`, `spk.ts:38`), and it runs this release's image as a Container Manager project, so it has to follow every image tag or Package Center would offer an older image than `latest`. It also doesn't contain the desktop app.
- **Neither is affected by the skip,** and neither needs a decision beyond "build as today".

## The proposal

### How a release decides

**Recommended: both.** A new input on the workflow, `desktop`, with three choices: **auto** (the default), **always** and **never**. `prepare` computes the answer once and every later job reads it from one output, the way `prerelease` is read today.

- **auto** builds the desktop app when the files changed since the app was last built touch what it embeds, and skips it when they don't. Details:
  - **The baseline is the feed.** The last desktop build's version is the `version` in the Latest release's `latest.json`, so the baseline is the tag `v<that version>`; no new tag or state file is needed, and it stays right across several skipped releases (changes accumulate until one touches the app). `prepare` reads it with `gh release download --pattern latest.json`.
  - **The test** is a new `bun scripts/release.ts desktop-changed <baseline>` (testable offline, like the rest of `release.ts`): `git diff --name-only <baseline>..HEAD`, minus the release commits' own version edits (the files in `FILES` that `prepare` writes, but only their version lines; the plan's script compares the tree with the versions normalised), against a list built from the workspace graph: `apps/desktop/**`, `apps/client/**` except its tests, every package in `apps/client`'s and `apps/desktop`'s dependency closure, the root `package.json` and `bun.lock` entries those packages use, `scripts/sweeps/desktop*`, `.nvmrc`, and `release.yml`'s own `desktop` job and the apt script it calls. The list is derived from `bun`'s workspace data rather than typed, so a new package the client starts to use is picked up without anyone remembering. A test pins the derived list against today's, so a surprising change is seen in review.
  - **When it can't tell, it builds.** No `latest.json` on the Latest release, no baseline tag, a diff that fails, a prerelease flag that disagrees, or `minor`/`major` asked for: build. A skip is only ever a proven absence of changes.
- **always** and **never** are for the owner: `always` after a signing-key or Rust-toolchain change or whenever they want a fresh app; `never` is for the rare case they want a server-only release even though a client file moved (for example, a typo in a test the list counts). `never` still prints what auto would have done.
- **Why both and not either alone.** Only the workflow input is a flag the owner has to remember on every release, and wrongly skipping ships a stale app; only auto has no way out when it's wrong or when they want the app anyway. The sum costs one input and one script.

### What the GitHub release, the feed and the download links show

**Recommended: the release looks like any other, with the feed carried over.** On a skipped release, `github-release`:

- attaches the spk and its manifest (as today), and **copies the Latest release's `latest.json` unchanged** (`gh release download` of the baseline's file, then `gh release create` with it), so `releases/latest/download/latest.json` keeps working and the feed still says the version that has installers;
- also copies the installers and `SHA256SUMS` from the baseline release (about 200 MB, a minute), so the Latest release lists every file Get the apps and the guide name, and nothing outside this plan needs to change. The copies keep their own names (`highsea_0.4.18_universal.dmg`), so it is plain which version they are;
- says so in its notes, in one line the workflow writes above the changelog: "Desktop app: unchanged since 0.4.18; its installers are attached from that release." (A line in the job's step summary says the same, and so does the dry run's gate output.)

Alternatives are in the questions. A release with no installers at all, or marked not-Latest, was ruled out by the table above: the first breaks the updater and the download links, the second breaks Package Center.

### The version numbering

**Recommended: one number, as now.** The release is 0.4.21 everywhere it exists: the tag, the image, the spk, the catalog, the changelog, and the six version files in the tree. The desktop app is built from that tree later, so its next build is correctly labelled. What changes is only what a person can see: the installed app can read 0.4.18 while the server reads 0.4.21, which Settings › About and the Devices page already show truthfully (the app's number is the one it reports when it signs in). The guide gets two sentences saying the app's number can be older than the server's and that the feed keeps it current when it matters.

Not recommended: a separate `desktop-v…` version, or leaving the desktop version files unbumped on a skipped release. The first doubles the version story ADR 0050 keeps single; the second makes `release.ts check` and `prepare` read a condition they don't have today, to save nothing.

### The work, by area

All in one part (A):

- **`.github/workflows/release.yml`.** The `desktop` input; `prepare` outputs `desktop` (`true` or `false`) and a line in its summary saying why. `desktop` and `desktop-feed` add `&& needs.prepare.outputs.desktop == 'true'` to their `if:` (`:519-521`, `:633`). `github-release`: the `desktop` artifact step (`:850-854`) runs only when built; when not, a step downloads the baseline's `latest.json`, installers and `SHA256SUMS` into `assets/` with `gh release download` (`:877` globs already pick them up). `publishable` and `outcome` pass `DESKTOP`. The notes line.
- **`scripts/release-gate.ts` and its test.** `Release` gains `desktop: boolean`; `wanted` reads `!prerelease && desktop` for `desktop` and `desktop-feed`; `release()` reads `DESKTOP`. Tests: a stable release without the app (skipped jobs pass, a built one that failed still stops it), and the dry run's verdict.
- **`scripts/release.ts` and its test.** `desktop-changed`, the closure from the workspace graph, the version-line normalisation, the baseline from a feed, and `desktop: always|never|auto` resolved in one function. Tests for: only the server changed (skip); `packages/ui` changed (build); only `bun.lock` version lines changed (skip); no feed (build); `minor` (build).
- **The docs.** ADR 0050 gets a dated section (2026-12-02) and 0058's Updates paragraph a sentence; `docs/architecture.md`'s release commands; the public guide `apps/docs/content/watch/desktop-app.mdx` gets the version note (the `guide` skill; no screenshot changes). `apps/docs` stays separate from the internal docs.
- **Checks.** `actionlint` and `shellcheck` on the workflow, `bun run test` for the two scripts, and **one dry run with `desktop: never`** to see the gate go green with the app's jobs skipped. Running it is the owner's word to give (CLAUDE.md); this plan runs nothing.

## Where this meets the heavy checks moving to the release

**Update, 2026-12-02:** HT-169 (the heavy checks move from pushes to `next` to the release, with a nightly run) is being built now and changes `release.yml` and `desktop.yml`. This plan's build starts from `next` after HT-169 lands, and the points below are re-read against what it did.

I couldn't read the sibling plan: `docs/plans/next-branch.md` hasn't gained its entry on `next`, which is at `b67137c3` and holds the release workflow quoted above. From the task's description and `CLAUDE.md`'s memory line (heavy checks only when releasing), they meet in four places:

1. **`desktop.yml` and `native.yml` become part of the release.** Today the release calls only `ci.yml` and `e2e.yml` (`release.yml:287`, `:295`); `desktop.yml` (three unsigned builds, 16 to 21 minutes) and `native.yml` (iOS and tvOS on macOS) run on pushes to `next`. If they move into the release, `desktop.yml`'s builds are a second 16 to 21 minutes of the same app, and **this plan saves nothing unless `desktop.yml` skips on the same answer** as `release.yml`'s `desktop` job. So the decision has to be made in one place and read by both: `prepare`'s `desktop` output, passed to `desktop.yml` as a `workflow_call` input. Recommended in either order of landing.
2. **One list of what the app embeds, not two.** HT-111's `changes` job in `desktop.yml` (`:85`) and this plan's `desktop-changed` answer the same question; they differ only because a pull request may leave out the packages and a release may not. `desktop-changed` is the script both call, with a mode flag. **Decided by the owner (2026-12-02): a pull request into `next` must not wait on heavy builds more than it does today** ("the only time we should be waiting for all of the heaviest checks and jobs is when actually releasing"). So the **pull-request mode keeps HT-111's narrow list** and starts Desktop on no more pull requests than that list does; **only the release mode uses the full closure.** The two lists live side by side in the script, so a release can't forget a package the narrow list leaves out.
3. **`native.yml` is a different question** (the client's native side: iOS and tvOS), not the desktop app's. It may be a separate skip decision (the client's native files and `packages/native`); this plan leaves it alone and says so, since it holds macOS runners too and may be the next long pole once the desktop builds are skipped.
4. **The workflow file.** Both change `release.yml` (`checks`' `needs`, `reuse`, the inputs). Whichever lands second rebases. If `reuse` goes away because next no longer runs the checks, `checks`' `needs` list and `check()` lines (`:308`, `:317-320`) change with it; nothing in this plan depends on `reuse`.

## ADRs

- **Dated section: 0050,** "2026-12-02: a release builds the desktop app only when it changed" (the input, the baseline, the carried feed and the one version number). No new ADR: it adds a rule to the release, it doesn't change the architecture.
- **Dated section: 0058,** a sentence under Updates: the Latest release always carries a feed, which may be the one of an earlier release.

## Risks

- **A wrong skip ships a stale app.** The test is a derived list, and it fails toward building. The case it can miss is a dependency the workspace graph doesn't show (a script `export:desktop` calls, an environment variable). The mitigation is the list's pinned test and `always`.
- **A wrong build costs 13 minutes,** which is today's price. That is why the default errs toward building.
- **Carrying the feed makes an old file look new.** A feed on 0.4.21's release says `0.4.18`. Tauri reads only the contents, so the app is right, and the notes line says why. If the baseline release is ever deleted, the carried URLs 404; `auto` refuses to skip when the baseline release's installers can't be listed.
- **The gate has one more input.** A job skipped by `if:` passes in GitHub's accounting, which is exactly how run 44267473765 skipped every build (ADR 0050's 2026-11-18 note). `release-gate.ts` must treat "skipped, and the release wanted it" as a failure and "skipped on purpose" as a pass; the test file is where that is held, and the dry run proves it once.
- **The first release after merging this.** The Latest release's feed is 0.4.20's; if `latest.json` is missing from it, auto builds. Nothing to prepare.
- **`gh release download` of ~200 MB each time** is a few seconds on a runner and no cost, but it is a new network step in `github-release`, which is after the tag. It runs before the tag is pushed (the tag step is `:858`), so a failure takes nothing back.
- **The two plans collide** ([above](#where-this-meets-the-heavy-checks-moving-to-the-release)).

## The size of this, and its parts

One gated part, A, about half a day for one worker on Opus: the workflow and the gate (the longest, and the one that needs the dry run), the changed-paths script and its tests, the docs. The dry run is the only thing that proves the workflow end to end and needs the owner's word. Nothing in the client, the server or the prototypes changes, and no new dependency.

## Progress

- **Part A built, 2026-12-02 (HT-171), waiting for the owner's review and the dry run.**
  - **What the owner sees.** Run workflow on `next` has a third field, **desktop**: `auto` (the default), `always` or `never`. The run's summary says under "The desktop app" whether it's built and why: the input, or the files that reach the app since the baseline, or, for `always` and `never`, what `auto` would have done. A release that doesn't build it opens its notes with "The desktop app is unchanged since 0.4.18, so this release attaches that version's installers." The guide (`apps/docs/content/watch/desktop-app.mdx`) says the app's version can be older than the server's.
  - **How the decision is made** (`scripts/desktop-changed.ts release`, once in `prepare`, its `desktop` output read by every later job). A prerelease builds no app, whatever the input. `always` builds. `never` skips and carries the baseline, and stops the release when there's nothing whole to carry, rather than leave the updater a 404. `auto`: the baseline is the `version` in the Latest release's `latest.json`; it builds when the baseline can't be trusted (no feed, a feed naming installers outside its own release, a `SHA256SUMS` that doesn't name them and `latest.json`, a listed file missing from the release, no tag), when the release is in another minor or major line than the baseline (so a minor or major release always builds), when the diff can't be read, or when a file changed since `v<baseline>` reaches the app. What reaches it: `apps/desktop/**`, `apps/client/**` and every workspace package in the closure of their `dependencies`, `peerDependencies` and `optionalDependencies` (read from the workspaces' `package.json` files at the release commit, so a new dependency joins by itself; a test pins today's list), minus tests and markdown; `bun.lock` when the closure's workspace entries, the install-wide fields or any package entry those workspaces can reach changed; the root `package.json`'s overrides, patches and workspaces (not its scripts or tools); a patch to a package the app resolves; `release.yml`'s `desktop` job (its `if:` and time limit aside); `.github/scripts/apt.sh`, `scripts/sweeps/desktop*` and `.nvmrc`. The release commit's own version edits (the six files and `bun.lock`'s workspace lines `prepare` writes, now in `scripts/release-versions.ts`, which `release.ts` imports) are read past by writing the same placeholder version into both sides.
  - **What a skipped release carries.** A new job, `desktop-carry`, runs when `prepare` says skip on a stable release: it downloads the baseline release's `SHA256SUMS`, then exactly the files it names (`latest.json` and the installers), checks them with `sha256sum --check --strict`, checks that nothing else came and that the feed's version is the baseline, and uploads them as the `desktop` artifact `desktop-feed` would have made. `github-release` attaches it as before. It needs no key, so it runs outside the `release` environment and needs no approval, and it runs on a dry run too, so the dry run proves it. GitHub keeps the names (`highsea_0.4.18_universal.dmg`) and takes files under 2 GiB each ([Upload a release asset](https://docs.github.com/en/rest/releases/assets#upload-a-release-asset), [About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)).
  - **The gate.** `scripts/release-gate.ts` has a ninth job, `desktop-carry`, and reads `DESKTOP` (prepare's output): `desktop` and `desktop-feed` are wanted when it's `true`, `desktop-carry` when it's `false`, each on a stable release only. A skip counts only when `DESKTOP` is exactly `false`; anything else, a missing output included, wants the build. `publishable`, `outcome` and `github-release`'s gate pass it in. HT-169's ordering is untouched: nothing publishes before `checks`, and every keyed job still needs `prepare` alone.
  - **Pull requests.** `desktop.yml`'s `changes` job now runs `bun scripts/desktop-changed.ts pr` (Bun only, no `bun install`; the script imports nothing that needs one). Its list is HT-111's as HT-168 left it, kept exactly, as the owner asked.
  - **Adapted to `next` as HT-169 left it.** The plan was written before HT-169; the file won. `reuse` is gone, so nothing here touches it. HT-169 didn't make `desktop.yml` part of the release (the release builds the app in its own `desktop` job), so the plan's "pass `prepare`'s `desktop` output to `desktop.yml` as a `workflow_call` input" has nothing to pass to: the one decision is read by the release's own jobs, and `desktop.yml` shares only the script. The plan's table puts the carrying in `github-release`; it became its own job, `desktop-carry`, so it runs and is checked on a dry run (where `github-release` doesn't) and the artifact `github-release` downloads is the same either way.
  - **Replayed** (`bun scripts/desktop-changed.ts explain <from> <to>`, and the same rules on each pull request; the replay script stays out of the repo):

    | Range | auto | Why, mostly |
    | --- | --- | --- |
    | 0.4.8 → 0.4.9 | builds (54 files) | `packages/subtitles`, `apps/client` |
    | 0.4.9 → 0.4.10 | builds (11) | `packages/mock`, the apt script |
    | 0.4.10 → 0.4.11 | builds (140) | `packages/media`, `apps/client` |
    | 0.4.11 → 0.4.12 | builds (71) | `packages/brand`, `apps/client` |
    | 0.4.12 → 0.4.13 | builds (19) | `apps/desktop` |
    | 0.4.13 → 0.4.14 | builds (7) | `apps/client`, `packages/schemas` |
    | 0.4.14 → 0.4.15 | builds (20) | `packages/db`, `packages/schemas` |
    | 0.4.15 → 0.4.16 | builds (2) | the apt script, `bun.lock` (`ws`, which Expo's CLI resolves, #144) |
    | 0.4.16 → 0.4.17 | builds (29) | `packages/mock`, `packages/metadata` |
    | 0.4.17 → 0.4.18 | builds (37) | `packages/metadata`, `packages/mock` |
    | 0.4.18 → 0.4.19 | builds (30) | `apps/client`, `packages/mock` |
    | 0.4.19 → 0.4.20 | builds (74) | `apps/client`, `packages/ui` |

    Each of the last twelve releases touched the client or a package it bundles, so each would still have built, rightly. Released one pull request at a time, 14 of the last 40 merged into `next` would have skipped (#172, #171, #170, #161, #160, #155, #149, #148, #147, #146, #145, #143, #137, #136: the server's indexers and torrent, the catalog's sites, plans and NAS logs), saving about 13 minutes each. The pull-request mode, against HT-111's bash `case` list run as it was, on all 165 merged pull requests into `next`: Desktop starts on the same 20 before and after, none differing.
  - **Minutes.** A release that skips: the desktop builds (13 to 26 minutes, about 13 of a 17-minute release) give way to `desktop-carry` (about 200 MB from GitHub, a minute or so), so it ends when the checks (about 7) and the image's push do, about 9 to 10 minutes. A release that builds is as before, plus a few seconds in `prepare`.
  - **Checked by:** `actionlint` (with `shellcheck`) on every workflow, clean; `scripts/desktop-changed.test.ts` (30 tests: each input, a client change, a server-only change, a contract change, a version-only commit on the real version files, a version file with more changed, minor and major, a prerelease, no feed and every way the baseline can't be trusted, `bun.lock`, the root manifest, patches, `release.yml`'s job, the pinned closure, the pull-request list), `scripts/release-gate.test.ts` (36 tests, 9 new: a carried release passes only with `DESKTOP=false`, a wanted build that failed or was skipped stops it, the carrying failing stops it, the dry run with `never`, the jobs' `if:` from prepare's outputs, both jobs making the one `desktop` artifact) and `scripts/release.test.ts`; the release mode run locally against the real Latest release (0.4.20's feed, sums and assets read with `gh`) with each input; and `desktop-carry`'s shell run in `ubuntu:24.04` with stand-ins for `gh` and `jq`: it passes on whole files and stops on a tampered installer and on a feed of another version.
  - **Judgement calls.** (1) The closure follows `dependencies`, `peerDependencies` and `optionalDependencies`, not `devDependencies` (Metro bundles a package's own dependencies; `packages/config` and the test tools stay out), but `bun.lock`'s reach starts from the closure workspaces' dependencies of every kind, `@babel/runtime` being a devDependency the client's build reads. (2) `@highsea-tv/mock` is followed like any other: the client reaches it by type imports and one `require` behind `EXPO_PUBLIC_` flags, and its dependencies take in `media`, `db`, `schemas`, `metadata`, `subtitles`, `vpn`, `auth`, `jobs` and `parser`, so a server change there builds. Not following its dependencies would skip 4 more of the 40 pull requests, but it would be a hand-kept exception resting on what Metro removes, which no documentation here promises; left for the owner if the builds stay frequent. (3) Tests and markdown in those workspaces don't count (`test/`, `tests/`, `__tests__/`, `__mocks__/`, `*.test.*`, `*.spec.*`, `jest.config`/`jest.setup`, the client's `uitest/`, `.maestro/` and `dpad-walk/`, `*.md`); everything else does, native folders and scripts included. (4) "A minor or major release" is read as a release in another `major.minor` than the baseline, which also builds a fix to an older line. (5) `never` with no baseline stops the release with a message, rather than building against the input or carrying nothing. (6) `.nvmrc` counts, as the plan listed, although the desktop job takes Node from the runner image. (7) A `release.yml` change counts only inside the `desktop` job, its `if:` and `timeout-minutes` aside. (8) `desktop.yml`'s `changes` job gained `setup-bun` (already pinned elsewhere; no new action). (9) The version helpers moved from `release.ts` to `release-versions.ts`, so the pull-request mode needs no `bun install`. (10) The plan's sentence under ADR 0058's Updates paragraph is a dated section instead, as the `adr` skill keeps accepted text unchanged.
  - **Not proven until it runs.** The dry run with `desktop: never` (approved; the coordinator starts it): watch `prepare`'s summary (Not built, the input, what `auto` would have done, "carries 0.4.20's"), `desktop`, `desktop-feed` skipped and `desktop-carry` green with its `ls -l` of the six files and its sums `OK`, `publishable` and `outcome` passing with `desktop-carry: success` and `desktop: skipped`, and the `release-notes` artifact opening with the unchanged line. Only the first real skipped release proves the rest: the release Latest with the carried assets attached under their own names, `releases/latest/download/latest.json` answering with the baseline's feed, an installed app's `updates.log` reading up to date rather than a failed check, Get the apps and the guide's table finding each installer, and Package Center still reading `highsea-spk.json`.

## Open questions for the owner

1. **How a release decides.**
   **Recommended:** both: a `desktop` input (`auto`, `always`, `never`), with `auto` as the default and the changed paths since the feed's version deciding it.
   Or: only the input, default `never`. Simplest to read, but the owner must remember `always` for every release that touches the client, or an installed app goes stale without a word.
   Or: only the paths, no input. No way to force an app after a key or toolchain change without an empty commit.
2. **What a server-only release carries for the desktop app.**
   **Recommended:** the previous `latest.json`, the installers and `SHA256SUMS`, copied unchanged from the baseline release, so every link and the guide keep working without a line of change elsewhere. About 200 MB of assets per release.
   Or: only `latest.json` (the updater works), with the notes and the guide pointing to the release that holds the installers, and Get the apps' link following the feed's version. Lighter, but three readers change and the guide's table is wrong on most releases.
   Or: nothing, and make the updater and the links tolerate it. Rejected: the updater would log a failed check every six hours until the next app release.
3. **A minor or major release.**
   **Recommended:** always builds the desktop app, whatever `auto` finds (a milestone ships a fresh app).
   Or: the same rule as a patch. Faster, and `always` is there when wanted.
4. **A prerelease.**
   **Recommended:** unchanged: no app, no package (`release.yml:492`, `:519-521`).
   Or: build the app on a prerelease when asked (`always`) and keep it off the updater. A new path no one has asked for.
5. **The version the app shows.**
   **Recommended:** one number everywhere, the app's older than the server's when it hasn't changed, and two sentences in the guide saying so.
   Or: a separate version for the app. Tells the truth more precisely, at the cost of a second version story and a feed that no longer matches the release's tag.
6. **The sibling plan's `desktop.yml` and `native.yml` runs.**
   **Recommended:** `prepare`'s `desktop` output is the one answer, passed to `desktop.yml`, and HT-111's `changes` list in it is replaced by the same script in a pull-request mode that keeps the narrow list (no more pull requests start Desktop than today). `native.yml` stays as it is until the owner says the iOS and tvOS runs are the next wait.
   Or: leave `desktop.yml` with its own HT-111 list. Simpler to land, but the release can build the app twice when the app changed, and it skips the check on a release that changes only the packages, which the app embeds.
7. **The dry run.**
   **Recommended:** the owner approves one dry run with `desktop: never` after it is built, to see the gate and the notes line; nothing is published.
   Or: only the tests and `actionlint`. Proves the script and the gate's rule, not the workflow's wiring, which is where the 2026-11-18 failure was.

## The owner's changes

## The owner's answers

On 2026-12-02 the owner took every recommendation for questions 1 to 7:

1. A `desktop` input (auto, always, never), `auto` the default, deciding from the paths changed since the feed's version.
2. A skipped release carries the previous `latest.json`, the installers and `SHA256SUMS`, copied unchanged from the baseline release.
3. A minor or major release always builds the desktop app.
4. A prerelease is unchanged: no app, no package.
5. One version number everywhere; the app's may be older than the server's, and the guide says so.
6. One shared rule for the release and `desktop.yml` (`prepare`'s `desktop` output). **Constraint from the owner, the same day:** a pull request into `next` must not wait on heavy builds more than it does today, so the script's pull-request mode keeps HT-111's narrow list and only the release uses the full closure. `native.yml` stays as it is.
7. One dry run with `desktop: never`, approved once it is built; nothing published.

**Order of work:** HT-169 changes `release.yml` and `desktop.yml` and lands first; this plan's build starts from `next` after it.
