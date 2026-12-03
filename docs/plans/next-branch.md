# A `next` branch, and CI by branch

A follow-up asked for by the owner on 2026-11-06, while the first round of D3's review fixes (HT-1 to HT-3) waited on CI: running every workflow on every pull request is slow and uses a lot of compute. Scoped on 2026-11-06, and approved with the owner's answers of 2026-11-06 (every recommendation). It's built now, between rounds: after HT-1 to HT-3 and HT-5 are accepted, and before HT-4 starts.

## Read first

1. `CLAUDE.md` (the git rules) and `docs/status.md`.
2. The six workflows in `.github/workflows/`: `ci.yml`, `e2e.yml`, `desktop.yml`, `native.yml`, `catalog.yml` and `release.yml`.
3. [ADR 0050](../adr/0050-release-and-versioning.md) (releases come from `main`; its 2026-10-23 section has the docs deploying from `main`).
4. The `signoff`, `checks` and `handoff` skills in `.claude/skills/`, and the folder's Shepherdr settings (`herdr-task config --json`).

## Goal

Work collects on a `next` branch, and `main` changes only when the owner merges `next` into it. Each task's pull request into `next` runs only the fast check, so it's back in about 12 minutes. The heavy jobs run once for each push to `next`, and in full on the pull request from `next` into `main`. Releases, the docs' deploy and the catalog work as they do now.

## Out of scope

- **Narrower path filters** (for example, iOS and tvOS only when `apps/client` changes). Most changes touch `packages/**`, which nearly every workflow watches, so this saves little. It can follow on its own. (It did, on 2026-11-19, HT-111: see [Progress](#progress).)
- **Self-hosted or larger runners.** The repository is public, so standard GitHub-hosted runners cost nothing ([GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). Waiting time is the problem, not cost.
- **The release workflow's steps.** `release.yml` already calls `ci.yml` and `e2e.yml` whole from `main`, and that stays.
- **The flaky scale tests.** HT-5 gives their setup more time, separately.
- **How the coordinator spaces each task's ports.** That's in the task briefs, not the repository.

## Where things stand

- **Every pull request runs about 13 jobs,** whatever its base branch:
  - `ci.yml`: `check`, `playback`, `leak` and `image` on two platforms.
  - `e2e.yml`: the end-to-end run.
  - `desktop.yml`: three builds.
  - `native.yml`: `ios` and `tvos`.

  Three of them run on macOS: the Mac desktop build, `ios` and `tvos`. GitHub Free allows 20 jobs at once, and only 5 on macOS ([Actions limits](https://docs.github.com/en/actions/reference/limits)). So three pull requests open together queue behind each other. On 2026-11-06, PR #4's `ios` job waited more than half an hour.
- **Pushes:** every workflow but the release runs on a push to `main`. `cancel-in-progress` is already set per branch, so a newer push cancels an older run on the same branch.
- **Branches:**
  - The work branch is `claude/determined-maxwell-xohgoy`. The task pull requests target it, because Shepherdr's worktrees branch from the checkout's `HEAD`, and the folder's `base` setting is empty.
  - `main` has no protection and no rulesets.
  - On 2026-11-06, GitHub's copy of the work branch was two commits behind this checkout: D2 (`9a2fc14`) and D3 (`d741191`). So PR #4 listed 598 changed files where its own commit changes 2. That is fixed by pushing the work branch, which the owner decides.
- **Deploys:**
  - Vercel's `highsea-docs` deploys pushes to `main` and makes previews for other branches (ADR 0050's 2026-10-23 section).
  - `highsea-packages` deploys `main` only when what it depends on changed.
  - Releases fail on purpose unless they run from `main` (`release.yml`'s "A real release comes from main").

## The size of this, and its parts

One gated part. It's small, but it changes how every later change lands, so it's reviewed before the next round of tasks starts.

## Progress

- **The branch (A), done on 2026-11-06:** `claude/determined-maxwell-xohgoy` was pushed with D2 and D3, HT-1 to HT-3 and HT-5 accepted into it, and it was renamed `next` on GitHub and in the owner's checkout. Shepherdr's tasks now branch from `next` and merge into it.
- **CI by branch, the workflow around it and the ADRs (A), built on 2026-11-06 (HT-6) and accepted by the owner on 2026-11-06 (PR #8 merged into `next`):**
  - `ci.yml`'s `check` runs on every pull request and every push to `next` or `main`. Its pull requests have no path filter any more, so `check` always reports and both branches can require it; a docs-only pull request now runs it too.
  - The heavy jobs (`ci.yml`'s `playback`, `leak` and `image`, `e2e.yml`, `desktop.yml`, `native.yml`) carry one condition per workflow, with its reason and GitHub's docs beside it, repeated with a YAML alias where a workflow has several jobs: a push to `next`, a pull request into `main`, a pull request with `full-ci`, and a release. The heavy workflows push on `next` only, take every pull request with `labeled` added to the types, and keep their paths. A push to `main` runs only `check`. Every action stays pinned to its SHA.
  - The `signoff`, `checks` and `handoff` skills, CLAUDE.md's git rule and "Now", and `docs/architecture.md`'s commands follow; ADR 0062 and 0050's 2026-11-06 section record it.
  - Checked with `actionlint` and `bun run lint`, and by this part's own pull request into `next` (#8), which ran only `check` while every heavy job showed as skipped.
  - Left for the coordinator after the owner's Accept: the `full-ci` label and the two rulesets (their bodies are in HT-6's Accept card). Still to prove after the merge: the first push to `next` running everything, and a pull request with `full-ci` running everything.
  - Not done here: the `work-through-shepherdr-tasks` memory lives outside the repository, so the coordinator updates it.
  - **Applied by the coordinator after the Accept, on 2026-11-06:** the `full-ci` label, and the rulesets `next` (a pull request, `check`, no force-push) and `main` (the same, with `playback`, `leak` and both `image` matrix checks), each bypassed by organisation admins. The coordinator's memory is updated. Still to prove: the first push to `next` running every job (running for `a5b68ae` at the sign-off), a pull request with `full-ci`, the pull request from `next` into `main` reporting the image checks by the names `main` requires, and a release run.
- **`check` stopped hanging and stalling, on 2026-11-06 (HT-8):** the first push to `next` (run 42309034028) hung in `apps/server/test/stream-hls.test.ts` for four hours. The cause is Bun's issue #47257: Bun 1.4.0 to 1.4.3 can lose a sync spawn's exit, and the call never returns; CI pins 1.4.2, and 1.4.4 has the fix. The tests' ffmpeg, ffprobe and unar calls now have a 30 s limit (`TOOL_LIMIT` in `@highsea-tv/media/testing`), the HLS file makes its clip without blocking and always cleans up, and every job in `ci.yml`, `desktop.yml` and `native.yml` has a `timeout-minutes` from its history (`check` 40, its tests 25). The apt step keeps its .debs in the Actions cache, since the Azure mirror sometimes sends them at about 40 kB/s.
- **Bun 1.4.4, on 2026-11-15 (HT-16), by the owner's decision:** the same Bun bug hung `check` again, in `apps/server/test/library-import-api.test.ts` for 24 minutes on two of three attempts of PR #18 (run 43769100418), after its `beforeAll` made clips with a sync spawn. `TOOL_LIMIT` didn't end it: the test's 5 s timeout killed ffmpeg first, and the lost exit left the call waiting. Every workflow and the Dockerfile now pin Bun 1.4.4, which has the fix, and that file's clips are made without blocking. ADR 0002's 2026-11-15 section has the detail. Merged by the owner into `next` on 2026-11-15 (HT-16, pull request #19).
- **`check` skipped on a pull request of internal docs alone, on 2026-11-17 (HT-29), asked for by the owner** after pull request #32 ran the whole of `check`. `ci.yml`'s new `changes` job decides, and `check` keeps its name, so the `next` and `main` rulesets still find it; the heavy jobs don't need `check` and are unchanged. ADR 0062's 2026-11-17 section records it. Checked with `actionlint`, by replaying the job's script on earlier pull requests (#23 and #24 skip; #28, #29 and #32 run `check`, #32 because `catalog/keys/README.md` is outside the list), and by this change's own pull request, which runs `changes` and then `check`.
- **`main` takes only merge commits, on 2026-11-17:** pull request #31 (`next` into `main`, for 0.4.0) was squash-merged, so `main`'s `7f1d23b` wasn't in `next`'s history, and the next pull request from `next` into `main` (#38, for 0.4.1) conflicted on every file changed since. `main`'s tree at `7f1d23b` was the same as `next`'s at `81b9b45`, so pull request #39 recorded `main` in `next`'s history with `git merge -s ours`, changing no files, and was merged with a merge commit. Since 2026-11-17, `main`'s ruleset allows only merge commits, so a merge of `next` into `main` keeps `next`'s history and the next one doesn't conflict. Pull requests into `next` are unchanged.
- **Superseded runs on `next` cancelled, and apt bounded, on 2026-11-19 (HT-89):** the 0.4.7 release sat for half an hour with nothing failing. After a night of merges four Native runs held or queued for the macOS runners (GitHub Free runs 5 macOS jobs at once), since each push to `next` had a concurrency group of its own, and the release's `desktop (macos-15)` waited 27 minutes until the coordinator cancelled three by hand. Its Linux desktop job meanwhile spent 28 minutes in "Linux libraries", which had no limit of its own: the step finished, so it was the slow Azure mirror `ci.yml` already describes, not a hang.
- **End to end on a pull request that touches its own stack, on 2026-11-19 (HT-97):** #95 changed the catalog's build rules, and the fixtures' catalog (only `e2e.yml` builds it) stopped building; the pull request skipped End to end, so `next` found it after the merge. `e2e.yml` gains a `changes` job, as `ci.yml`'s: a pull request into `next` whose files include `catalog/**`, `packages/catalog/**`, `scripts/e2e/**`, the Dockerfile or `.dockerignore` runs End to end without `full-ci`. Every other pull request into `next` skips it as before. Checked with `actionlint`.
  - **Concurrency:** `ci.yml`, `e2e.yml`, `desktop.yml` and `native.yml` now put a push to `next` in one group for the branch with `cancel-in-progress`, so a newer push cancels the run of the commit it replaces, pending or running. `ci.yml` and the end-to-end run too: nothing reads a superseded commit's run, since the pull request into `main` reuses `next`'s run only when its head is `next`'s commit now, and a release starts from `next`'s commit and reuses only that commit's runs. A merge while a release waits on `next`'s run cancels that run, and the release then runs the checks itself; nothing should be merged while a release runs anyway, since it fast-forwards `next` at its end. Pull requests, pushes to `main` and releases keep their behaviour. `ci.yml`'s note on `concurrency` has the reasoning, which the other three point to.
  - **The release:** nothing in `release.yml` can jump the queue. GitHub has no priority among queued jobs, and `concurrency` only holds or cancels runs in the same group. Its header says so and relies on the cancellation above, which leaves at most three of `next`'s macOS jobs at a time.
  - **apt:** every apt step goes through `.github/scripts/apt.sh` (`update`, `install`): Azure's line off the mirror list when its name doesn't resolve, each download tried up to three times under `timeout` (3 minutes each; `update` 1), Azure dropped after a slow or failed try, and the download done with `--download-only` first, so a try can be stopped safely. No `Acquire::Retries` or `Acquire::http::Timeout` of its own: the runner image already sets them low on purpose, so apt falls through its mirror list quickly (`configure-apt.sh` in actions/runner-images), and a slow transfer trips neither. Each apt step has a `timeout-minutes`. The end-to-end run's `--with-deps` became the same apt steps and a separate browser download. `rustup` and the browser downloads have step limits.
  - **Job limits:** every job in `release.yml` and `catalog.yml` has a `timeout-minutes` from the last six releases; the other workflows had them already.
  - **Checked by:** `actionlint` and `shellcheck`, and `apt.sh` run in an `ubuntu:24.04` container set up like the runner's mirror list: a normal install, and every try forced too slow, which dropped Azure after the first try and failed after the third. **Not proven until the next merges:** watch that a second merge into `next` cancels the first one's Native, Desktop, CI and End to end runs (they show as cancelled), that the newest commit's runs finish, that a push to `main` and a release are never cancelled, and that apt steps still take about a minute and print a warning when they drop Azure.

- **The heavy workflows on a pull request into `next`, by what each is about, on 2026-11-19 (HT-111), approved by the owner on 2026-11-19:**
  - **Why:** End to end, Desktop and Native each had a path filter on `pull_request` that took in `packages/**` (and the server or the client), so nearly every pull request started all three. The owner asked for them only when a pull request touches what each is really about. Looking closer, those starts were already cheap: without `full-ci`, Desktop and Native skipped every job, and End to end ran only its 12-second `changes` job unless the HT-97 stack changed (checked on #101 to #111). The owner chose, on 2026-11-19, to have each one build on its own area without the label.
  - **What runs when, on a pull request into `next`:**

    | Workflow | Builds without `full-ci` when the pull request touches |
    | --- | --- |
    | `ci.yml` | `check` and its jobs: anything but the internal docs, as before. Its heavy jobs: only with `full-ci` |
    | End to end | the image's build (the Dockerfile, `.dockerignore`, `docker/**`, `scripts/image.ts`, `.nvmrc`, the root `package.json`, `bun.lock`), the run (`scripts/e2e/**`), the fixtures' catalog (`catalog/**`, `packages/catalog/**`, HT-97), `e2e.yml` |
    | Desktop | `apps/desktop/**`, `scripts/sweeps/desktop*`, the client's export settings the app embeds (`apps/client/app.config.ts`, `metro.config.js`, `package.json`, which hold `export:desktop`), `desktop.yml` |
    | Native | the client's native configuration (`apps/client/app.config.ts`, `package.json`, `react-native.config.js`, `metro.config.js`, `apps/client/ios/**`), the native module (`packages/native/ios/**`, `plugins/**`, `expo-module.config.json`, `package.json`), `bun.lock`, `scripts/bundles.ts`, `scripts/license-audit.ts`, `native.yml` |

    (Since 2026-12-02, HT-168, `bun.lock` and the root `package.json` are off End to end's list and `bun.lock` off Native's: see the entry below.) `packages/**`, `apps/server/**` and `apps/client/src/**` on their own build none of them. A pull request with the `full-ci` label builds all of them, whatever it touches: that is how to ask for the heavy checks on a pull request that needs them. A pull request into `main`, every push to `next` (once per merge, the gate the release relies on, with HT-107's desktop page check), and a release are unchanged.
  - **A break is found on `next`:** a change to the packages, the server or the client's screens that breaks the image or an app passes its pull request and shows on the push to `next` after the merge, by the owner's choice. `next` is then red until a fix lands, and the pull request into `main` holds the release (see [Risks](#risks)).
  - **How:** the `pull_request` trigger of the three workflows loses its `paths`. A path filter is matched against the pull request's changed files for every activity type, `labeled` included ([Workflow syntax › paths](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore)), so with narrow lists adding `full-ci` to a pull request outside them would start nothing. Instead each workflow has a `changes` job, as `ci.yml` and End to end already did: on a pull request into `next` it lists the files with `git diff --name-only` and says whether any is on its list, and the heavy jobs' `if:` adds that to the tier's condition, with `!cancelled()` so a skipped `changes` doesn't skip them on other events ([Expressions › Status check functions](https://docs.github.com/en/actions/reference/workflows-and-actions/expressions#status-check-functions)). So all three now start on every pull request, and a pull request outside their lists costs one short Linux job each.
  - **Required checks:** none. The `next` ruleset requires `check` and `main`'s requires `check`, `playback`, `leak` and both `image` checks, all in `ci.yml`, which is unchanged. A job skipped by its `if:` reports success anyway ([Troubleshooting required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#handling-skipped-but-required-checks)).
  - **Judgement calls:** `packages/catalog/**` stays on End to end's list (HT-97: the fixtures' catalog is built from it). Desktop takes the client's `app.config.ts`, `metro.config.js` and `package.json`, since Tauri's `beforeBuildCommand` runs the client's `export:desktop`. Native takes `packages/native`'s Swift module and config plugins (the app's plugins live there), Metro's config (the bundle check), autolinking's config, the lockfile (pods follow the installed native modules) and the two scripts it runs. `apps/client/ios/**` is listed as asked, though `expo prebuild` generates it and git ignores it today. Desktop leaves out the sweeps' shared helpers (`scripts/sweeps/lib.ts`, `ending.ts`).
  - **Checked by:** `actionlint` (with `shellcheck`) on every workflow, and the old and new rules replayed on merged pull requests into `next` (none carried the label): #111 (shows, server and packages, 72 files) and #104 build nothing before or after; #105 (HT-107, the desktop app) now builds Desktop, which it didn't before; #101 (the fixtures' catalog) and #103 (the Dockerfile) build End to end before and after. **Not proven until a pull request shows it:** a pull request touching one list runs only that workflow's builds, and adding `full-ci` to a pull request outside every list starts all three.

- **The lockfile alone no longer starts the heavy builds on a pull request into `next`, on 2026-12-02 (HT-168), asked for by the owner:**
  - **Why:** pull request #169 (HT-165, a prototype) waited 32 minutes on Native's `ios` job. It added `axe-core`, a test-only devDependency, to `packages/admin/package.json` (and `packages/mock`'s); that changed `bun.lock`, which was on Native's and End to end's lists, so a web test tool started the iOS and tvOS simulator builds and the image build. The owner, 2026-12-02: "we should not be having to wait 30+ minutes for every single new feature or change. development needs to be swift."
  - **What changed, in the `changes` jobs only:**

    | Workflow | Before | Now: a dependency change starts it only with |
    | --- | --- | --- |
    | Native | `bun.lock` on the list | `apps/client/package.json` or `packages/native/package.json` (both on the list already) |
    | Desktop | `bun.lock` was never on the list | `apps/client/package.json` or `apps/desktop/**` (`package.json`, `src-tauri/Cargo.toml` and `Cargo.lock` among them), unchanged; its comment now says so |
    | End to end | the root `package.json` and `bun.lock` on the list | nothing: a dependency change alone doesn't start it; the image's own files (the Dockerfile, `.dockerignore`, `docker/**`, `scripts/image.ts`, `.nvmrc`), the run and the fixtures' catalog still do |

    Everything else is as it was: every push to `next` runs everything, a pull request into `main` and a release are unchanged, `full-ci` still builds all three on any pull request, and `ci.yml` (its `check` and its rulesets' required checks) is untouched.
  - **Native's two manifests are enough:** the app's native modules come only from `apps/client/package.json`. `packages/ui` and `packages/native` take theirs (`react-native-svg`, `expo-image`, `expo-video` and the rest) as `peerDependencies`, with exact versions only in their `devDependencies` for their own tests, and a peer is installed by the app that depends on the package, so the pods follow the client's manifest. `packages/native/package.json` stays because the app's Swift module and config plugins live there.
  - **End to end, what its image really depends on:** the Dockerfile's `manifests` stage copies every workspace's `package.json`, `bun.lock` and `patches/`, and `build` runs `bun install --frozen-lockfile` over the whole workspace, so a lockfile change can break the image. But the fast tier already runs the same `bun install --frozen-lockfile` on every pull request (`ci.yml`'s `lint`), and Bun documents that it "exits with an error" when `package.json` disagrees with `bun.lock` ([bun install › Production mode](https://bun.com/docs/pm/cli/install#production-mode)), so a lockfile out of step with the manifests (the root's `workspaces`, `overrides` and `patchedDependencies` included) fails the pull request's `check` before the merge. No documented reason was found to keep either file on the list.
  - **What is now found only on `next`:** what the lockfile changes that only the heavy builds see. For Native, a lockfile change that moves a pod without either manifest (a transitive native dependency, or a regenerated lockfile); for End to end, a dependency that installs on the runner but not in the image (a native module that won't build under the image's Node or Debian, or a server dependency `scripts/image.ts` leaves out of the production install). By the owner's standing choice ([A break is found on `next`](#progress), HT-111) these show on the push to `next` after the merge, and `full-ci` runs them before when a dependency change looks risky.
  - **Checked by:** `actionlint` (with `shellcheck`) on the three workflows, clean; and each workflow's old and new lists replayed, as HT-111 did, on the files of all 158 merged pull requests into `next` (#8 to #170). #169 now builds none of the three (Native and End to end before). Native still builds for #158, #166 and #114 (`packages/native/package.json`, with or without the client's) and #66; Desktop still builds for #167 (`src-tauri/Cargo.toml`), #125 and #105. Across the 158, Native drops from 26 builds to 15 and End to end from 52 to 37, every dropped one a change of `bun.lock` or the root `package.json` without a listed file (#169, #147, #144, #141, #136, #80, #78, #71, #60, #50, #18, #17, #12 among them); #141 and #80 still build End to end on their other files; Desktop is unchanged at 18. Nothing starts a build it didn't before. **Not proven until a pull request shows it:** the next dependency-only pull request into `next` skipping Native and End to end, with their `changes` jobs green.
- **The heavy checks at the release, and a nightly run, not on each merge into `next`, on 2026-12-02 (HT-169), asked for by the owner:**
  - **Why:** in the owner's words, "the only time we should be waiting for all of the heaviest checks and jobs is when actually releasing", and "i would really prefer to not have to wait 30-60 minutes per new feature release while still in active development and testing". Measured on 2026-12-02: a pull request's `check` about 5 minutes; on each push to `next`, CI's heavy jobs and End to end about 12, Desktop 12, Native 32 to 35; the release 17 when it could stand on `next`'s runs through `reuse-release.sh`, 35 when it ran the checks first (run 46933360306).
  - **What runs when, now:**

    | Event | Runs |
    | --- | --- |
    | A pull request into `next` | unchanged: `check`, and End to end, Desktop or Native when it touches their own area (HT-111, HT-168) or carries `full-ci` |
    | A push to `next` | `ci.yml`'s fast tier alone (`check` and its jobs). End to end, Desktop and Native have no `push` trigger any more, and `ci.yml`'s `playback`, `leak` and `image` are skipped |
    | A release | `ci.yml` whole and End to end, beside the builds; Desktop's build is the release's own `desktop` job; Native not at all |
    | The nightly run (`nightly.yml`, 11:23 UTC) | `ci.yml` whole, End to end, Desktop and Native on `next`, each only when `next` has moved since its last passing run |
    | A pull request into `main`, a push to `main` | unchanged, but the heavy jobs on the pull request build themselves: nothing on `next` holds a result to reuse |

  - **The release, the one full gate.** It used to call `ci.yml` and `e2e.yml` first and start every build after them, unless next's push runs of both for the same commit had passed. Now `ci` and `e2e` need nothing and start with `prepare`, and the builds need `prepare` alone. What publishes still waits for them: `checks` (both passed) is one of the builds `publishable` needs, so `merge` (the image's tags) and `pages` (the catalog) run only after it; `github-release` (the tag, the release with the desktop feed and the package, `next` and `main` moved) reads it in its gate before anything (`scripts/release-gate.ts`); and the image, which builds beside the checks as an OCI layout, waits for `checks` in its own steps (`release-gate.ts wait checks`, the jobs API) before it signs in to GHCR and pushes its digest. So nothing is pushed, tagged, published or merged before every check passed. The keyed jobs (`image`, `catalog`, `desktop`, `github-release`) need `prepare` alone, so they reach the `release` environment at the same moment and one approval still covers them: naming `checks` in their `needs` would bring them there after the checks and ask a second time. `catalog`, `spk` and `desktop` only upload artifacts, which publish later through `pages` and `github-release`. `scripts/release-gate.test.ts` reads `release.yml` and holds it to this: `ci` and `e2e` need nothing, every keyed job needs `prepare` alone, the image's push and its GHCR sign-in come after its wait for `checks`, and every job after `prepare` runs on `!cancelled()` and names its needs' results.
  - **What it costs:** nothing, as long as the checks end before the desktop builds. In the releases of 2026-12-02 the checks took about 7 minutes inside the release (run 46933360306: 17:27:56 to 17:34:05) and the desktop builds 13 to 26, and the image's build (about 6) overlaps the checks, its push about 2 more after them.
  - **`reuse-release.sh` and `reuse-next.sh` are gone,** with their tests and `actions: read` on the heavy jobs. The first read `next`'s push runs of `ci.yml` and `e2e.yml`, which no longer run the heavy jobs: a `ci.yml` push run would now pass with them skipped, so reusing it would have released without them. The second reused `next`'s push result of each heavy job on the pull request into `main`, which can't happen any more either.
  - **`main`:** a release from `next` moves `main` itself, by a fast-forward push with the deploy key, which `main`'s ruleset lets bypass it (ADR 0050's 2026-11-17 section); that has been the path since 0.4.3, the last pull request into `main` being #49 for 0.4.2. So the ruleset's required checks (`check`, `playback`, `leak`, both `image`s) aren't asked of the release's push, and the release ran all of them itself just before. **No ruleset changes.** A pull request from `next` into `main`, should the owner open one, runs those jobs itself (about 12 minutes), once.
  - **Native** ships nothing until there's an Apple Developer Program account, so the release doesn't wait on it. It keeps its pull-request rule and runs every night `next` moved.
  - **The nightly run:** `nightly.yml`'s `schedule` runs on the default branch's file and commit (GitHub's [`schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)), and the default branch here is `main`. So it doesn't test anything itself: it starts `ci.yml`, `e2e.yml`, `desktop.yml` and `native.yml` on `next` with `gh workflow run --ref next`, each a `workflow_dispatch` run of `next`'s own commit and workflow file, which `GITHUB_TOKEN` may start ([GITHUB_TOKEN](https://docs.github.com/en/actions/concepts/security/github_token): `workflow_dispatch` and `repository_dispatch` always create runs). A workflow is skipped when its newest passing `workflow_dispatch` run on `next` is of `next`'s commit now ([List workflow runs](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow), `status=success`); a failure is tried again the next night. The four workflows gained `workflow_dispatch`, and their heavy condition lets every event but a pull request through. At 11:23 UTC (03:23 Pacific in winter), off the hour, since GitHub delays scheduled runs at busy times such as the start of an hour.
  - **Hotfixes:** nothing to build. A hotfix's pull request into `next` runs `check` (about 5 minutes), and once merged it's released like any other: Release on `next`, one approval, about 17 minutes. So about 22 minutes from its pull request's opening to released, waiting on nothing of the work merged before it.
  - **Minutes from merge to released,** for a release pressed at the merge: **before**, `next`'s CI and End to end runs (9 to 14 minutes on 2026-12-02) then the release standing on them (17 on 0.4.20), about 28 to 32, or 35 when the release ran the checks itself; **after**, the release alone, about 17 (its longest desktop build, 13 to 26, plus prepare and publishing, about 4). A hotfix: **before** about 5 for `check` and 28 to 32 after the merge, so 33 to 37; **after** about 5 and 17, so about 22.
  - **No longer checked before a release starts,** unless the nightly run or a pull request's own heavy jobs got there first: `ci.yml`'s `playback`, `leak` and both `image`s, the end-to-end run, Desktop's Rust format, lints and tests (`cargo fmt`, `clippy`, `cargo test`) and its builds on `macos-26`, and Native's iOS and tvOS builds. The release itself runs all of `ci.yml` and End to end and builds the desktop app on its three systems with the page check; it doesn't run Desktop's Rust lints and tests or Native, so those two are found by the nightly run or a pull request that touches them.
  - **Checked by:** `actionlint` with `shellcheck` on every workflow; `scripts/release-gate.test.ts` (27 tests) on the new graph; the job graph read back against GitHub's docs on `needs`, `if` and status functions; and the trigger and `if:` of each heavy workflow replayed from the files, before and after, on recent events: the push of `b67137c3` to `next`, PR #169 into `next`, a pull request touching an area, one with `full-ci`, PR #49 into `main`, a release and a nightly dispatch. **Not proven until it happens:** the first nightly run (it starts only after the next release brings `nightly.yml` and the new `workflow_dispatch` triggers to `main`), and the first release with the checks beside the builds. Watch in that release: one approval lets `image`, `catalog`, the three `desktop` builds and `github-release` go together; each `image` job's "Every check passed, before it's pushed" step waits and then passes; its "Push" step's time (from the builder's cache it's a minute or two; Docker's docs don't promise the cache after `no-cache`, so it may build again, about 6); and the run's length, about 17 minutes.

## The branch (A)

- **`next` is the work branch, renamed.** First `claude/determined-maxwell-xohgoy` is pushed, so GitHub's copy has D2 and D3. Then it's renamed `next` in GitHub's settings. Renaming a branch on GitHub retargets the open pull requests that have it as their base, and old links to it redirect, but closes any open pull request it is the head of, so none may be open from it ([Renaming a branch](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-branches-in-your-repository/renaming-a-branch)). This checkout then follows the new name: `git branch -m`, then `git fetch` and `git branch -u origin/next`.
- **Shepherdr branches from `next`:** `herdr-task config` sets the folder's `tasks.base` to `next`, so a task's worktree, its pull request and the merge after the owner's Accept all use `next`.
- **`main` stays the default branch,** so the repository's front page, the README and the release links keep pointing at what's released.

## CI by branch (A)

Each job falls in one of two tiers:

| Tier | Jobs | When it runs |
| --- | --- | --- |
| Fast | `ci.yml`'s `lint` (lint, types, licences, the dependency check), `tests` (Bun's in 4 shards, the first with the platform under Node, Jest's in 3), `exports` and `builds` side by side since 2026-11-17, and `check`, which needs them; `catalog.yml` when the catalog changes | every pull request that changes more than the internal docs (since 2026-11-17), and every push to `next` or `main` |
| Heavy | `ci.yml`'s `playback`, `leak` and `image`; `e2e.yml`; `desktop.yml`; `native.yml` | (since 2026-12-02, HT-169: a release, the nightly run on `next` and pull requests only; see [Progress](#progress)) every push to `next` (whatever it changed, since 2026-11-17), a pull request into `main` (each job reusing `next`'s result for the same commit when it passed there), a pull request with the `full-ci` label, and a release; since 2026-11-19 (HT-111) End to end, Desktop and Native also on a pull request into `next` that touches their own area (see [Progress](#progress)) |

- **How:**
  - Each heavy workflow keeps its own paths. (Since 2026-11-19, HT-111, a `changes` job in each instead: see [Progress](#progress).)
  - `pull_request` gains `branches: [main]` (for `pull_request`, the filter matches the base branch) and `types: [opened, synchronize, reopened, labeled]`.
  - `push` lists `[next, main]`.

  ([Workflow syntax › on.pull_request.branches](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpull_requestpull_request_targetbranchesbranches-ignore); [Events that trigger workflows › pull_request](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request).)
- **The label:**
  - A pull request into `next` reaches the heavy jobs only through the `full-ci` label. So the heavy workflows also take `pull_request` without the branch filter.
  - Their jobs carry one condition: run unless the event is a pull request into another branch without the label.
  - `ci.yml`'s heavy jobs get the same condition, and `check` has none.
  - The condition is written once, in a comment at the top of each workflow, with its reason.
- **Pushes to `next`:** the existing `cancel-in-progress` means that when the owner accepts three tasks in a row, only the last push's heavy run finishes. That's one full run for the round instead of three. (Since 2026-11-17 a push to `next` is never cancelled: the pull request into `main` reuses `next`'s run for its exact commit. Since 2026-11-19 it is again: only the newest commit's run is ever read, see [Progress](#progress).)
- **A pull request that changes only the internal docs** (`docs/**`, `.claude/**`, `README.md`, `CLAUDE.md`, the list `paths-ignore` gives pushes) skips `check`, since 2026-11-17. A first job, `changes`, lists the pull request's files with `git diff --name-only` from where it branched to its head, and `check`'s `if:` skips it when every file is on the list. A job skipped by its `if:` reports success, so the required check isn't left pending as a path filter would leave it ([Troubleshooting required status checks › Handling skipped but required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#handling-skipped-but-required-checks)). A job whose `needs` failed is skipped too, and would pass the same way, so `check` also runs when `changes` fails (`!cancelled()`, [Expressions › Status check functions](https://docs.github.com/en/actions/reference/workflows-and-actions/expressions#status-check-functions)). Any event but `pull_request` runs `check` as before.
- **A push to `main`** runs only `check` (answer 3): the pull request from `next` already ran everything on the same result, and a release runs it all again.
- **`release.yml`** keeps calling `ci.yml` and `e2e.yml` through `workflow_call`. The tier condition lets a called run through whole, since its event is `workflow_dispatch`, not `pull_request`.
- **Since 2026-11-17 (HT-40), the wait is cut** (ADR 0062's second section of that date):
  - **The fast tier runs side by side:** `check`'s old steps are `lint`, `tests`, `exports` and `builds`, which start together. `tests` is a matrix of Bun's `--shard=1/4` to `4/4`, balanced by `scripts/test-timings.json`, and Jest's `--shard=1/3` to `3/3`. `check` keeps its name, needs the four, and fails unless each passed and the shards between them ran every test file exactly once (`scripts/test-shards.ts`).
  - **cargo-audit** is RustSec's prebuilt binary through `taiki-e/install-action`, checked by its SHA-256, instead of `cargo install` on every run.
  - **The pull request from `next` into `main` reuses `next`'s results:** each heavy job first runs `.github/scripts/reuse-next.sh`, which passes the job without building when the same job passed in `next`'s push run for the same commit, the pull request's head is `next`'s commit, and merging it into `main` gives `next`'s tree; it waits for `next`'s run when that's still going, and builds in every other case. So a push to `next` runs every heavy workflow whatever it changed, and pull requests keep the path filters. A release never reuses anything.
  - **Concurrency:** a pull request's newer run cancels its older one; pushes to `next` and `main` and releases are each in a group of their own, so nothing cancels them, a pending run included. (Changed on 2026-11-19: a push to `next` cancels `next`'s older runs; see [Progress](#progress).)
  - **`playback`'s apt packages** (ffmpeg and the browsers' system packages) go through the tests' mirror check and kept `.deb`s, after the 0.4.2 release run hit the job's limit on Azure's slow mirror; the browsers download uncached, as Playwright's CI guide advises.
  - **iOS and tvOS:** the iPhone job no longer repeats the client's types and Jest tests, which the fast tier runs. No compiler cache: React Native's ccache wrapper ran plain clang under `xcodebuild` (0 calls in #48's run), so it was taken out again.
- **Checked by:** `actionlint` on the workflows. Then one pull request into `next` that runs only `check`, the same pull request with `full-ci` added that runs everything, and the first push to `next` that runs everything.

## Branch rules (A)

GitHub rulesets, which public repositories have on GitHub Free ([About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)):

- **`next`:** changes go through a pull request, `check` must pass, and no force pushes.
- **`main`:** changes go through a pull request, every heavy job and `check` must pass, and no force pushes. Since 2026-11-17, only merge commits: a squash would leave `main`'s commit out of `next`'s history (see [Progress](#progress)).
- **The organisation's admins can bypass both,** so the owner can still push a fix directly.

## The workflow around it (A)

- **`signoff`:** a part's commit is pushed to `next`. "Merge" means opening, or updating, the pull request from `next` into `main` and merging it once its checks pass. It still says that pushing to `main` deploys docs.highsea.tv, and that the docs now go out when `next` reaches `main`, not when a part is committed.
- **`checks`:** the full local run before a checkpoint report stays as it is. The skill says which checks CI runs at which tier.
- **`CLAUDE.md`'s git rule:** work lands on `next`, and `main` changes only through the owner's merge. Kept to one line.
- **`docs/architecture.md`'s commands:** the branches and the tiers.
- **The `work-through-shepherdr-tasks` memory:** the task pull requests target `next`.

## ADRs

- **New: 0062, the `next` branch and CI by branch.** It covers the two branches, the two tiers, the label, the rulesets, and why this was chosen over a merge queue.
- **Dated section: 0062,** "2026-11-17: a pull request of internal docs alone skips `check`" (HT-29).
- **Dated section: 0050,** "2026-11-06: work lands on `next`". Releases and the docs still come from `main`, which now changes only through a merge from `next`.

## Risks

- **A heavy failure is found later.** A change that breaks the image or the iOS build passes its pull request into `next` and fails on the push after it's merged. `next` is then red until a fix lands, and the pull request into `main` blocks the release. The `full-ci` label is for changes likely to break those jobs: packaging, the Dockerfile, the native and desktop builds, and the workflows. (Since 2026-11-19, HT-111, a pull request that touches an image's or an app's own build runs that workflow without it; a break from the packages or the screens alone still shows on `next`, by the owner's choice.)
- **Renaming the branch while pull requests are open.** GitHub retargets them, but each task's worktree still tracks the old name. Renaming between rounds, after the owner's Accepts, avoids it.
- **Required checks and path filters.** A required check whose workflow is skipped by its paths stays "pending" and blocks the merge, as GitHub's docs describe ([Troubleshooting required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks#handling-skipped-but-required-checks)). So `main`'s rules can require only jobs that always run on a pull request into `main`. Otherwise those jobs need a step that always passes when their paths didn't change. The build checks this with a pull request that changes only a guide.

## Open questions for the owner

1. **The branch's name.**
   **Recommended:** `next`, as the owner suggested. It's short, and it says what it holds: what goes out next.
   Or: `develop`, the Git Flow name, familiar to contributors but longer.
   Or: keep `claude/determined-maxwell-xohgoy`, with nothing renamed, but the name says nothing.
2. **What a pull request into `next` runs.**
   **Recommended:** only `check`, the fast tier, about 12 minutes. The tasks already run the sweeps and screenshots locally before they mark themselves ready.
   Or: `check` and the end-to-end run, which catches a broken image sooner, but adds about 11 minutes and a second job to every pull request.
3. **A push to `main`.**
   **Recommended:** only `check`. The pull request from `next` already ran everything on the same result, and a release runs it all again.
   Or: everything, as now. It's a record on `main` itself, at the cost of a second full run for every merge.
4. **The `full-ci` label.**
   **Recommended:** add it, so a change that's likely to break the heavy jobs can run them before it's merged.
   Or: no label, which is simpler, and a heavy failure always shows after the merge into `next`.
5. **Branch rules.**
   **Recommended:** rulesets on both branches as above, with the organisation's admins able to bypass them.
   Or: no rules, only the convention. Nothing to set up, but nothing stops a direct push to `main`.
6. **A merge queue instead of `next`.**
   **Recommended:** no. A merge queue runs the full suite for every merge, so a round of three pull requests costs three full runs. `next` costs one.
   Or: GitHub's merge queue on `main`, where the heavy jobs run only in the queue ([Managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)). That's one branch, but with more runs and organisation rulesets to set up.
7. **When.**
   **Recommended:** now, between rounds. Push the work branch, accept HT-1 to HT-3 into it, rename it `next` and change the workflows, then start HT-4.
   Or: after D3's sign-off, which leaves HT-4's round on today's CI.

## The owner's changes

## The owner's answers

On 2026-11-06 the owner took every recommendation for questions 1 to 7:

1. The branch is `next`, the work branch renamed.
2. A pull request into `next` runs only `check`.
3. A push to `main` runs only `check`.
4. The `full-ci` label runs the heavy jobs on a pull request into `next`.
5. Rulesets on `next` and `main`, which the organisation's admins can bypass.
6. `next`, not a merge queue.
7. Built now, between rounds: the work branch pushed, HT-1 to HT-3 and HT-5 accepted into it, renamed `next` and the workflows changed, then HT-4.
