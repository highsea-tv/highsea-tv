# Plan: indexers behind a challenge page

- **Status:** scoped on 2026-11-30 (HT-128); approved the same day with [the owner's answers of 2026-11-30](#the-owners-answers), every recommendation taken except question 8 (a "Browser check" badge, prototyped first). X0 is under way (HT-129); F3 of the upkeep plan follows it, then X1 to X3.
- **Asked for by the owner on 2026-11-30:** "adding one [a solver] to highsea seems like it would be a worthwhile investment as many public indexers are behind some kind of captcha. because i want the highsea server to be as self-contained as possible (simple, low-config install) i would lean towards creating our own solver."
- **Gate:** each part below is reviewed by the owner before the next starts. X0 is the smallest thing that proves the approach on one site; if it doesn't hold, the work stops there and the plan says what was learned.
- **Parent plans:** [indexer-catalog-upkeep.md](indexer-catalog-upkeep.md), whose part F4 this replaces ([below](#answered-before-review)), and [phase-5-real-use.md](phase-5-real-use.md), whose real use on the NAS is where it's felt. [phase-3-server.md](phase-3-server.md)'s standing rules apply.

## Read first

1. [indexer-catalog-upkeep.md](indexer-catalog-upkeep.md): the catalog's bar, the weekly check from the owner's connection, the order of growth (F1 to F4), and the owner's answers of 2026-11-19.
2. ADRs [0033](../adr/0033-indexer-definitions.md) (the definition format, engine 1.2), [0034](../adr/0034-catalog-service-and-signing.md) with its section of 2026-11-18 (`catalog:verify` and how it names a challenge), [0035](../adr/0035-indexer-health-and-search.md) (health, backoff, rate limits), [0069](../adr/0069-keeping-the-indexer-catalog-fresh.md) (catalog-only publishes), [0042](../adr/0042-vpn-connections.md) (indexers through the VPN), [0003](../adr/0003-server-runtime-custom-entry.md) (the image, its size reported and not gated) and [0057](../adr/0057-installing-without-configuration.md) (zero configuration, the Synology package's user).
3. The code: `packages/indexers/src/http.ts` (`send`, and `checkStatus`, which names the challenge today), `grab.ts`, `rate-limit.ts`, `health.ts`, `engine.ts`, `scripts/catalog-verify.ts` (`challengeOf`), the `Dockerfile`'s `runtime` stage and `docker/entrypoint.sh` (the PUID user and `setpriv-caps`).
4. [docs/product/indexers.md](../product/indexers.md): A9, locked. Nothing here changes its layout.
5. Cloudflare's own documentation, before anything else: [Challenge pages](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/), [Detect a Challenge Page response](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/), [Clearance](https://developers.cloudflare.com/cloudflare-challenges/concepts/clearance/), [How challenges work › Limitations](https://developers.cloudflare.com/cloudflare-challenges/concepts/how-challenges-work/), [Challenge Passage](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/challenge-passage/), [Supported browsers](https://developers.cloudflare.com/cloudflare-challenges/reference/supported-browsers/) and [Turnstile's widget types](https://developers.cloudflare.com/turnstile/concepts/widget/).

## Goal

A public site that answers highsea with Cloudflare's managed challenge works like any other indexer. The server passes the challenge itself with a browser it carries and runs only when a challenge needs passing, keeps the clearance for that site and reuses it until it lapses, and searches with it. Nothing is set up: no second container, no compose line, no setting. When a site asks for something highsea can't do (a person to solve a captcha), A9 says so in plain words. The catalog may then list challenged sites, each checked weekly from the owner's connection like the rest.

## Out of scope

- **A paid captcha-solving service.** Never ([the brief](#answered-before-review)).
- **A bridge to FlareSolverr, Byparr or any other solver.** highsea replaces them; the upkeep plan's F4 (a client of the owner's own solver) is withdrawn ([below](#answered-before-review)).
- **Interactive captchas** (hCaptcha, reCAPTCHA, a Turnstile or Cloudflare Interactive Challenge that waits for a person). Cloudflare's own words: Interactive Challenges "require a visitor to interact with the challenge to pass" ([Challenge pages](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/)). They're named in A9 and left there. Handing one to the owner to solve in their own browser is a possible later item, not planned (it can't carry the clearance across: [Clearance](#what-the-clearance-is-tied-to)).
- **DDoS-Guard's, Sucuri's and other services' own challenges.** Cloudflare's is the one the owner's sites use. The design leaves room (the markers are data, [below](#the-challenges-markers-as-catalog-data-x1-question-11)), but nothing is built for them until a site the owner uses needs one. Nyaa sits behind DDoS-Guard and answers highsea today.
- **Private trackers' sign-in.** The upkeep plan's part G.
- **The engine's HTML gaps** (a details-page step, pagination, dates in a site's own format). They're F3 of the upkeep plan; some challenged sites need them too ([Which indexers it unlocks](#which-indexers-it-would-unlock-and-what-it-wouldnt)), so F3 comes between X0 and X1 ([answer 12](#the-owners-answers)).
- **The desktop app.** It runs the client, not a server (ADR 0058), so nothing changes there.

## Answered before review

The owner's word of 2026-11-30, through the coordinator:

1. **Do it, and scope it now.** "Whether to do this at all" is answered: yes. The questions left are about how.
2. **Learn from the existing solvers.** FlareSolverr, its forks and alternatives (Byparr, nodriver, undetected-chromedriver, Camoufox, Playwright-based ones and others) may be read, source, issue trackers and release notes, as evidence for the approach and its upkeep, and compared in a table ([below](#what-the-existing-solvers-do)). highsea still builds its own inside the server (replace, not integrate; zero-config). Code is taken only where its licence is compatible with AGPL-3.0, and is then recorded; otherwise the approach is learned and written fresh.
3. **The sites' side is decided:** "given the nature of highsea and its purpose, automating the challenges is a necessity." The terms survey is dropped. What stays is practical: requests as light as a person's, under the catalog's rate limits, with a clearance reused until it lapses so the browser runs rarely ([Rate](#how-often-the-browser-runs-x1)).

This changes two earlier answers. The upkeep plan's question 9 ("your own solver, later", 2026-11-19) was written as F4, an optional client of a solver the owner runs; it now means a solver highsea carries itself. And the catalog's rule that a challenged site is left out ([SOURCES.md › Adding a definition](../../catalog/indexers/SOURCES.md#adding-a-definition), step 4) changes with X2: a site behind a challenge highsea passes may be listed, marked so ([The definition](#what-a-definition-declares-x2)).

## Where things stand

- **Detection is built.** `checkStatus` in `packages/indexers/src/http.ts` turns any answer with `cf-mitigated: challenge` into an `unavailable` failure, "The site showed a Cloudflare challenge page (HTTP 403), which highsea can't pass", so it backs off like any outage (ADR 0035). `scripts/catalog-verify.ts`'s `challengeOf` also notices Turnstile, hCaptcha and reCAPTCHA scripts, and reports Challenge.
- **Every request** goes through `send()` (search) or `grab.ts` (the `.torrent`), with `user-agent: highsea`, through the server's `fetch` or, with "Indexers through the VPN" on, a `fetch` bound to the tunnel's address (ADR 0042). Rate limits are per indexer, from the definition (`rate-limit.ts`).
- **The image** is `node:26.11.1-trixie-slim` with ffmpeg, unar, tini, gosu, WireGuard's tools and avahi-utils; `highsea:dev` measured 2,796 MB on arm64 at its last full check (2026-11-17). Its size is reported, not gated (ADR 0003, 2026-11-05). The entrypoint runs the server as the PUID user; the Synology package runs the whole container as the package's user (ADR 0057). The image already keeps one file-capability helper, `setpriv-caps`, for the VPN.
- **The catalog** has seven stable and four beta definitions, each checked weekly from the owner's Mac (ADR 0069). None is challenged.

### The sites, checked again on 2026-11-30

From this Mac (a home connection), with the engine's own `send()` and `challengeOf`, one request each:

| Site | Home page | Search page | `robots.txt` |
| --- | --- | --- | --- |
| 1337x.to | 403, challenge | 403, challenge | challenged |
| extratorrent.st | 403, challenge | (home already challenged) | challenged |
| kickass.torrentbay.st | 403, challenge | (home already challenged) | challenged |
| torrentkitty.cam | 403, challenge | (home already challenged) | challenged |
| btmulu.live | 403, challenge | (home already challenged) | answered, Cloudflare's content signals |
| bt.etree.org | 403, challenge | (home already challenged) | answered: `User-agent: *` `Disallow: /` |
| uindex.org | **200** | `/search.php?search=sintel`: 403, challenge | 404 |
| damag.net | **200** | `/search?q=sintel`: 403, challenge | answered: `Disallow: /api`, `Crawl-delay: 1` |

Every challenge carried `cf-mitigated: challenge` and `server: cloudflare`. So the brief's eight are still challenged where it matters, on their search. uindex.org and damag.net now let the home page through and challenge only the search, which is Cloudflare's rules applied per path.

Other public sites, the same way on the same day (search pages): **challenged** are tokyotosho.info, bt4gprx.com and EZTV's own site search (eztvx.to; its API, which the catalog uses, isn't); anirena.com answered 200 with a Turnstile on the page. **Not challenged**, though behind Cloudflare: LimeTorrents, Torlock, TorrentDownloads, TheRARBG, apibay, kickasstorrents.to, share.dmhy.org, Mikan, bangumi.moe; and acg.rip, rutor.info and Nyaa (DDoS-Guard) answered too. Each is one request from one address on one day; Cloudflare's rules change per site and per hour.

## The parts, and their size

| Part | What it gives | Rough size | Proof | Stop if |
| --- | --- | --- | --- | --- |
| **X0. The proof, on one site** | 1337x.to searched through the engine with a clearance a browser earned, on Linux, from the owner's connection; the numbers for everything below | 1 to 2 days | A search's results from 1337x through `send()`; a table of solves, times, memory, sizes and the sandbox, on Docker Desktop and then the NAS | Neither way of searching (the engine's `fetch` with the clearance, or the browser fetching) holds for a day of searches |
| **X1. The solver in the server** | The browser in the image, driven by highsea, behind its own proxy and user; clearances kept and reused; the engine passing challenges by itself | 3 to 4 days | Tests against a fake challenge server (offline); the image's end-to-end run; 1337x working from a local container | — |
| **X2. The admin, the definitions and the catalog** | First a prototype of A9's "Browser check" badge, approved by the owner at its own gate; then the badge and A9's words for a challenge; engine 1.6's `challenge` field; `catalog:verify` through the solver; the first challenged definitions on Beta | 2 to 3 days, plus each definition | The prototype's screenshots at its gate; then screenshots of A9's badge and lines; `catalog:verify` saying Working for each new definition; the guide | A definition needs F3's details-page step first ([question 12](#the-owners-answers): F3 comes before X1) |
| **X3. On the NAS** | A release, installed from Package Center; a week of real use with challenged indexers enabled | Half a day, then a week of use | Memory, solve times and failures on the DS1520+ from its logs and A9 | Memory or CPU hurts playback or downloads on the NAS |

About 7 to 10 days of work in all, plus the week of use and the badge's review. The order ([answer 12](#the-owners-answers)): X0, then the upkeep plan's F3 details-page step, then X1 to X3. X0 is small on purpose: it proves the one thing that decides everything else, that a clearance earned by a browser highsea starts can be used for searches from the same address.

## Progress

### 2026-11-30: X0, the proof on one site (HT-129)

**It holds.** A headed Chromium that highsea starts passed 1337x.to's managed challenge, and the engine's own `send()` then searched 1337x with that clearance from the same address and read its results, with the browser closed. Both ways of searching work on 1337x; the first (the engine's `fetch`) is enough. A whole day wasn't run: 4 hours of searches 20 minutes apart held on one solve, and the challenge that came back at 240 minutes was passed again in 8 s, so a day is about 6 solves. The stop rule isn't met.

Where it ran: Docker Desktop 29.8.2 on this Mac (arm64, a home connection), in a throwaway image of `node:26.11.1-trixie-slim` with Debian's `chromium` 156.0.8078.114-1~deb13u1 and `xvfb` 2:21.1.16-1.3+deb13u4. The proof was `scripts/challenge-proof/` (commit 440d7798; X1 removed it): a few DevTools commands over `--remote-debugging-pipe`, no dependency, no script run in the page, no Runtime or Console domain. Nothing is wired into the server, the image or the catalog; **X1 replaces it.**

| Run | Solve | Clicks | The engine's `send()` with the clearance | The browser fetching |
| --- | --- | --- | --- | --- |
| Headed under Xvfb, 1st | passed, 8.4 s | 1 | 3 of 3 searches 200, 8, 0 and 11 rows | 2 of 2 200, 4 and 9 rows, about 1 s each |
| Headed under Xvfb, 2nd | passed, 8.3 s | 1 | 3 of 3 searches 200, 8, 6 and 11 rows, 0.7 to 0.8 s each | 2 of 2 200, 4 and 9 rows |
| Headed, the watch's first solve | passed, 8.3 s | 1 | 11 of 12 checks 200 over 4 hours, one every 20 minutes, with the browser closed; the 12th challenged (below) | — |
| Headed, the watch's second solve, after that challenge | passed, 8.3 s | 1 | 1 of 1 search 200, 11 rows | — |
| Headed, Docker's 64 MB `/dev/shm` without `--disable-dev-shm-usage` | passed, 8.3 s | 1 | 1 of 1 search 200, 8 rows | 1 of 1 200, 4 rows |
| Headless (new headless, as it ships) | **failed**, 60 s | 7 | — | — |
| Headless, `HeadlessChrome` replaced, client hints kept | **failed**, 60 s | 8 | — | — |

- **Controls, each once after the browser closed:** the same search through `send()` without the cookie, and with the cookie but highsea's own user agent, both got the challenge (403, `cf-mitigated: challenge`, "Just a moment..."). With **only the cookie and the browser's user agent**, no other header, it got 200 and 8 rows. So on 1337x today the clearance is bound to the user agent, and neither Chrome's header order nor its client hints are checked; Node's `fetch` speaks HTTP/1.1 with its own TLS, against Chrome's HTTP/2, and passes. The first run's 0 rows for "big buck bunny" came from sending the challenge form's own headers (`content-type`, `origin`, `cache-control`) again with a GET; the second run leaves them out and got 6.
- **Headed or headless (answer 2):** headed passed 5 of 5 with one click each; headless failed 2 of 2, looping through the Turnstile until the 60-second limit, with or without the user agent fixed. **Headed under Xvfb it is**, as FlareSolverr does.
- **The clearance:** one cookie, `cf_clearance`, whose `Expires` is a year away; the real lifetime is the site's Challenge Passage, which the watch below measures.
- **Header order:** read offline (`proof.ts headers`) from a server on loopback, since the protocol's `Network.Headers` is an object Chromium sorts: Chromium sends `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform`, `upgrade-insecure-requests`, `user-agent`, `accept`, `sec-fetch-site`, `sec-fetch-mode`, `sec-fetch-user`, `sec-fetch-dest`, `accept-encoding`, `accept-language`. Node's `fetch` keeps the order it's given, except that `send()` puts `user-agent` first (its `new Headers({ 'user-agent': 'highsea', ... })`) and `accept-encoding` goes last. Not needed for 1337x; X1 keeps Chrome's order anyway, for sites that check it.
- **Times:** the browser answers on its pipe 110 to 160 ms after it's started (spawn to `Browser.getVersion`); a solve takes 8.3 to 8.4 s from the navigation, one click included; a search through `send()` 0.4 to 1.6 s; through the browser about 1 s.
- **Memory,** from the container's cgroup (`memory.current` and `memory.peak`; summed resident sets overstate, about 1.4 GB, since they count shared pages once per process): Node alone 41 to 44 MB; Node, Xvfb and the browser idle on `about:blank` 248 to 250 MB; the peak while solving 556 to 611 MB (headless, looping, 686 MB); after two search pages 317 to 323 MB. So **about 200 MB idle and 520 to 570 MB at a solve's peak** for the browser and Xvfb.
- **`/dev/shm`:** one headed solve with Docker's default 64 MB `/dev/shm` and without `--disable-dev-shm-usage` passed like the others, peaking at 556 MB. One small page doesn't fill 64 MB; Debian's own wrapper adds the flag whenever `/dev/shm` is under 3.8 GB (`/etc/chromium.d/dev-shm`), so X1 passes it too.
- **The sandbox, under Docker Desktop's defaults:** Chromium's namespace sandbox doesn't start ("No usable sandbox!") as `highsea-browser`, and Chromium refuses to run as root with it. With `--security-opt seccomp=unconfined`, run only to confirm the documented cause, the same launch starts with the namespace and seccomp-BPF sandboxes on (`chrome://sandbox`): it's Docker's default seccomp profile, as [Docker › Seccomp](https://docs.docker.com/engine/security/seccomp/) says. Debian's `chromium-sandbox` (the setuid helper) fails too. So under a default install the browser runs with `--no-sandbox`, and X1's containment (its own user, the proxy, a short life) is what stands in front of the owner's data, as answer 6 expects.
- **What the challenge tried:** WebRTC to `stun.cloudflare.com` and `stun1.l.google.com`, refused by `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` with no proxy set; the headed solves passed anyway. X1's proxy will refuse them the same way.
- **Running as its own user:** every launch ran Chromium as `highsea-browser` (Node's `spawn` with `uid` and `gid`, which drops supplementary groups) from a root process, with a fresh profile in `/tmp` removed after. The capability helper for a container that starts as a non-root user is X1's.
- **`navigator.webdriver`:** read offline in a page of the proof's own (a `data:` URL): over `--remote-debugging-pipe` it's `true`, and `false` with `--disable-blink-features=AutomationControlled`, the flag FlareSolverr's undetected-chromedriver passes. Every solve above had the flag; a solve without it wasn't tried, to keep the requests few.
- **How long the clearance lasts (the watch):** after one solve at 05:22 UTC, Chromium closed, the engine's `send()` searched every 20 minutes with that clearance. Checks at 20 to 220 minutes all got 200, not challenged; the check at 240 minutes got the challenge (403, "Just a moment..."), a new solve passed in 8.3 s with one click, and the search again got 200 with 11 rows. So **the clearance lasted between 220 and 240 minutes**, most likely a Challenge Passage of 4 hours, the period a site sets for how long a solve spares a visitor ([Cloudflare › Challenge Passage](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/challenge-passage/)); 20-minute checks can't say closer. The cookie's year-long `Expires` says nothing about it, so X1 re-solves on the challenge, not on a timer. Over 4 hours that's 2 solves; a day's searches would be about 6.
- **1337x's own error page:** 4 of the 11 good checks were 200 and not challenged, but the page was 1337x's "Error something went wrong." with no rows, each time for the same two searches ("elephants dream" and "cosmos laundromat", twice each), while the other three searches between them got their rows. So it's the site answering those searches that way, not the clearance; F3's parser should report that page as the site's error, not as no results.
- **Requests to 1337x, in all:** 7 solves (5 headed, 2 headless; each one navigation through the challenge page and its Turnstile) and 33 searches (12 in the solve runs, 8 controls, 13 in the watch), between 05:10 and 09:23 UTC on 1 December, searches never closer than 8 s apart, the watch one every 20 minutes. No page past the search page, no download.
- **Not done here: the NAS.** The brief allowed it only in a throwaway container touching nothing of the installed highsea and without any credential printed or copied; reaching Docker on the DS1520+ needs a sign-in this task doesn't hold, so it's left to X3, which measures memory, solve times and failures there anyway.

**Saved as a fixture:** nothing from 1337x. The proof's offline tests (`detect.test.ts`) use a page written for them in the shape of 1337x's.

**Disk:** the proof's image (`highsea-x0-proof`, 1.41 GB) is removed; no container is left. `node:26.11.1-trixie-slim` (733 MB) stays, since the server's own Dockerfile builds from it. Docker's build cache keeps the image's Chromium layer until a `bun run clean --docker`, about 1 GB at most; the worktree's `bun install` is 2.1 GB. The Mac had 111 GB free at the start and 105 GB at the end, with other tasks running alongside.

**For X1:** headed under Xvfb; the engine's `fetch` with the clearance's cookie and the browser's exact user agent (plus Chrome's headers in its order, harmless here); `--no-sandbox` expected under Docker's defaults; `--disable-dev-shm-usage` as Debian's wrapper does; about 450 MB in the image and about 570 MB at a solve's peak; a solve about 8 s with one click at the Turnstile's frame. F3's details-page step comes first (answer 12): 1337x's search rows carry no magnet.

### 2026-12-01: X1, the solver in the server (HT-135)

**Built, and at X1's gate.** The solver is in the server (`packages/indexers/src/challenge/`, [ADR 0071](../adr/0071-passing-browser-checks.md)) and the image, with nothing to set. Not yet used by any catalog definition: the switch, the badge, engine 1.6's `challenge` field and the challenged definitions are X2's.

- **The browser:** Debian's Chromium 156.0.8078.114-1~deb13u1 and Xvfb in the runtime stage, unpinned, so each build takes trixie's latest security update. Headed on Xvfb, highsea's own DevTools commands over `--remote-debugging-pipe`, no dependency, no script in the page. Started at a challenge, stopped after 5 idle minutes; one solve at a time, killed at 60 s; one solve per site every 10 minutes, counted as one request against the rate limit.
- **Containment:** `highsea-browser` through `as-browser`, highsea's own helper that runs only Chromium, Xvfb, kill, rm and true as that user with every capability cleared and no_new_privs (mode 0705, so the browser's own user can't run it). It replaced a copy of setpriv with the same capabilities after the coordinator's review found it gave the server's user a root shell; `/config` 0700 and its key and database 0600, checked and repaired at each start; the proxy inside the server (the indexer's and the markers' hosts only, 80 and 443, names resolved by highsea, local addresses refused, refusals logged by host), going out as indexer searches do; no UDP or QUIC; a fresh profile removed at stop. Chromium's sandbox is tried first and `--no-sandbox` used where it can't start, as under Docker's default seccomp.
- **Clearances** sealed in `indexer_clearances` (migration 0032) per origin and egress, dropped when the egress changes. The engine's request first; then the clearance with the browser's user agent in Chrome's order; where a site challenges that again, its GET searches go through the browser.
- **Failures:** a `challenge` kind (page, captcha or block); a captcha fails at once; `challengeOf` moved into the engine, with `catalog:verify` reading the same markers. The markers are the signed catalog's `challenges` kind, 2026.12.1, Cloudflare's.
- **The image:** the Chromium, Xvfb and procps layer is 481 MB on arm64 unpacked (estimate about 445 MB) and 196 MB to download; `docker image ls` shows 3,486 MB against `next`'s 2,808 MB because Docker's containerd store counts both (ADR 0003, 2026-12-01). Reported, not gated.
- **Checked:** 30 solver tests on loopback with a fake site and a fake browser process over the same pipe (detection, the proxy's refusals, the solve, clicks, the second way, a captcha, a block, the limit and the 10-minute gap, a changed egress, the VPN down, no browser, the sandbox fallback, a shared solve, the stop); the image's end-to-end run's new step 12, an indexer behind the fixtures' fake challenge added through the API, its test passing only once the image's Chromium solved it as `highsea-browser` (2.0 s).
- **The manual proof on 1337x.to,** from a container of the built image on this Mac, as the server's user, with the server's own solver and fetch: two searches 10 s apart. The first met the challenge; Chromium's sandbox didn't start ("No usable sandbox"), the solver went on without it, passed in 8.2 s with one click, and the engine's retry got 200 with 9 rows (9.4 s in all). The second went through the engine's own fetch with the clearance: 200, 7 rows, 0.6 s. The proxy refused Chromium's own calls to Google's hosts and Cloudflare's analytics. Requests to 1337x: 3 from the engine and one navigation through the challenge.
- **Not proven:** the NAS (X3); amd64's image size (CI's image job); a site that needs the second way for real (1337x didn't).

- **After the coordinator's review of #140:** the first helper, a copy of setpriv with `cap_setuid,cap_setgid+ep`, let the server's user run `--reuid=0 -- sh` and get a root shell with Docker's default capabilities (CapEff `a80425fb`) and write to `/config`, confirmed in the image. It is now `as-browser`, highsea's own C program (`docker/as-browser.c`): no user or option from its arguments, five fixed paths, every capability set cleared and `no_new_privs` before the exec. In the image, as the server's user, it refuses a shell, `--reuid=0`, another spelling of a listed path; the browser's processes show uid and gid 999/997 in every slot, no groups, all five capability sets 0 and NoNewPrivs 1; as `highsea-browser` it is "Permission denied". The same check found the stop's `kill -KILL -1` never ran (procps' kill wants `--` before `-1`), so Xvfb could outlive a stop; with `--`, a launch and stop in the image leaves no process and no profile (12 processes, then 0). The coordinator's second review found the helper failed where the server runs as root (PUID=0): setresuid from uid 0 clears the permitted and effective sets, so the bounding-set drop after it refused; it now drops the bounding set before the switch, and both cases, as the PUID user and as root, start Xvfb with every id 999/997, no groups, every capability set 0 and NoNewPrivs 1. ADR 0071 now says what the proxy doesn't do: a taken renderer can open its own sockets around it, to the LAN and to loopback; what limits that, and what would close it (the sandbox through a seccomp profile, or a network namespace) as the owner's decision at X2's switch. The API trusts nothing from loopback by default. The VPN's `setpriv-caps` is the same shape (a general setpriv, with CAP_NET_ADMIN and CAP_MKNOD) with a smaller reach; unchanged here, noted for the owner.

**For X2:** the Settings switch and its copy; A9's badge, prototyped first; engine 1.6's `challenge` field and the first challenged definitions (1337x, TorrentKitty, uindex) on Beta; `catalog:verify` through the solver in the image.

### 2026-12-01: X2, the admin, the definitions and the catalog (HT-137)

**Built, and at X2's gate.** The owner's decision first: the browser runs without Chromium's sandbox on a default install. A seccomp profile that allows the sandbox's namespaces, or a network namespace of the browser's own, would close what [ADR 0071](../adr/0071-passing-browser-checks.md) says the proxy doesn't; each costs the zero-config install a step (below, and in the PR). Neither is built.

- **The way the owner chose from HT-136:** the kinds as words on the detail and meta lines; a neutral Browser check badge by the name, beside Beta and Broken; each state in words under Health; "This site asks browsers to pass a check first. highsea does it for you." on cards and in Set up and Edit. HT-136's review page (`/admin/indexers-marks`, A9m), its variants, context, routes, tests and screenshots are gone. **A change to A9:** at a phone's width the badges take their own line under the name, above the detail line, so the name isn't cut short.
- **Served for real:** `browserCheck` on the catalog's entries (from the definition's `challenge`) and on an installed indexer (solving from the solver's work in flight; cleared from a clearance it holds for the current egress; refused or captcha from the stored failure until a search works, `indexer_status.challenge`, migration 0033; off from the switch). `openapi.json` regenerated; the mock keeps its answers, its off line now naming Settings › General.
- **Engine 1.6:** `challenge: cloudflare`, with `minEngineVersion: 1.6.0` asked for (ADR 0033, dated section).
- **Pass browser checks,** Settings › General › Indexer catalog, on by default, stored with the catalog's settings since there's no Settings › Indexers. Off, a request is sent without the browser and a challenge page fails at once, naming the setting. **A change to the locked General screen:** one switch, with its hint saying what it does and the sandbox limit.
- **`catalog:verify --image <name>`** runs the check in a container of the image through the server's own solver; without it a challenged definition is skipped. `catalog:check --image` does the same for the weekly check, and `schedule --image` puts it in the launchd job (ADRs 0034 and 0069, dated sections).
- **On Beta, catalog 2026.12.1.3:** 1337x (search rows, the magnet from each release's page) and UIndex, each Working through the solver in `highsea:ht137` built from this branch: 1337x test 8 and title 20, its page's magnet, 1 check passed in 8.3 s; UIndex test 1 and title 95, 1 check in 5.2 s. Adult categories dropped by a required match. **Left out:** TorrentKitty, which passed the check (5.2 s) but has no categories, so adult can't be kept out. Every page was read through the solver, never Prowlarr's or Jackett's definitions; the requests are in [SOURCES.md](../../catalog/indexers/SOURCES.md#adding-a-definition).
- **Checked:** 812 tests pass, 2 skip, across the touched packages, the admin's and prototype's screens and the catalog scripts (70 files); 3 new state tests over the fake site and browser, 2 more solver tests, the migration's, the switch's, verify's skip and solve; lint, typecheck and `one-place` clean; the page sweep clean on 182 admin pages at 1440 and 390; the guides' tests (13,992) and build.
- **Not proven:** the NAS (X3); the switch turned off on a real site (only the fake); `catalog:check --image` over the whole catalog (one definition through `verifyInImage`); amd64.

**For X3:** the NAS's own image with the switch on, a search on 1337x and UIndex from the NAS's address and through the VPN, the browser's memory and start time there, and the owner's choice on the sandbox.

### 2026-12-01: the second batch of sites (HT-139)

**None added.** The other five general sites from [Which indexers it would unlock](#which-indexers-it-would-unlock-and-what-it-wouldnt), extratorrent.st, kickass.torrentbay.st, damag.net, bt4gprx.com and btmulu.live, were each read through the solver in an image built from `next` (`highsea:ht139`), and each is left out for what its own pages show, with the reasons in [SOURCES.md](../../catalog/indexers/SOURCES.md):

- **Copies, not the sites:** extratorrent.st (ExtraTorrent closed and erased its data in 2017) and kickass.torrentbay.st (its about page is KAT's text from before the 2016 seizure), held to kickasstorrents.to's question.
- **DHT indexes with no way to keep adult out:** damag.net (rows of name, files and size), bt4gprx.com (categories by kind of file, adult video under Video) and btmulu.live, whose trending searches include terms for sexual material involving children.
- **The solver passed every check it met:** 6 solves, 8.7 to 10.1 s, no captcha and no refusal. bt4gprx.com didn't challenge its home page this time.
- **Requests:** 10 pages and 6 solves through the solver, 16 requests from the containers in all (a solve is the challenged request, then the retry with the clearance), and 5 plain requests for the `robots.txt` files. None of the five disallows highsea's pages; damag.net's `Crawl-delay: 1` would have been its `minGapMs`.
- **Not in this batch:** bt.etree.org's site (music's part; its `robots.txt` call is the owner's) and tokyotosho.info (anime's part). No engine change was needed.

**For the next batch:** what's left behind a browser check is bt.etree.org's and tokyotosho.info's, each waiting for its own part. A new candidate from `catalog:watch`'s names faces the same three questions first: the site or a copy, categories that keep adult out, and its `robots.txt`.

### 2026-12-01: X3, the first half-day on the NAS (HT-140)

**The browser check works on the DS1520+, and two defects showed up.** highsea 0.4.15 from Package Center, with 1337x and UIndex added from the Beta channel: each passed its check once, and the owner's next search and grab used those two clearances without another solve. The two defects: the 1337x add failed because the first solve on the NAS took longer than the add's 30-second test allows, and the browser's idle stop waited 16 minutes on its proxy, and every later solve is blocked while it waits. Both are described below for a follow-up task. Neither is fixed here (docs only). Everything comes from `docker logs`, `docker stats`, `docker inspect` and `ps` and `/proc` read in the container, over SSH, between 19:54 and 20:14 UTC. Nothing on the NAS was changed, and the owner's server wasn't signed in to.

**The install.** `ghcr.io/highsea-tv/highsea:0.4.15` (revision 64ca5358), created by Package Center's compose (`/var/packages/highsea/target/compose/docker-compose.admin.yaml`) at 19:43:16 UTC and started at 19:43:29. Migrations 0032 and 0033 ran at that boot, so this container is 0.4.15's first, and its log covers everything since the update. It runs as user `201309:201309` with `NET_ADMIN` and `NET_BIND_SERVICE` added, not privileged, no `SecurityOpt`, AppArmor `docker-default`, a 64 MB `/dev/shm` and no memory or CPU limit. The VPN is up as userspace WireGuard (`hswg0`). Docker 24.0.2, cgroup v1, on DSM's kernel 4.4.302+. Inside: Chromium 156.0.8078.114-1~deb13u1, Xvfb 2:21.1.16-1.3+deb13u4 and procps 2:4.0.4-9. The browser's processes run as uid and gid 999/997 in every slot, with no groups and every capability set 0. The server's Node has `CAP_NET_ADMIN` alone (0x1000) and `/config` is 0700. Celeron J4125 with 4 threads and 7.6 GB of memory. The host had 3.5 GB available and 1.6 GB of swap in use, with Emby, Jellyfin and seven other containers running.

| When (UTC) | What the log says | Time |
| --- | --- | --- |
| 19:50:57 | The Beta catalog installed (23 definitions); the owner then added 1337x | — |
| 19:51:16.9 | The first launch, with Chromium's sandbox: "the browser didn't answer", Chromium saying it has no usable sandbox | When the launch began isn't logged (below) |
| 19:51:19.4 | "the browser runs without Chromium's sandbox" | The second launch: about 2.5 s from the first's end to the browser answering |
| 19:51:46.2 | 1337x.to: passed, 2 clicks | **26.8 s** (X0 and X1 on the Mac: 8.2 to 8.4 s, 1 click) |
| 19:52:14.9 | uindex.org: passed, 1 click, in the browser already running | **7.9 s** |
| 19:53:38.7 to 19:53:40.4 | A film added and searched on 6 indexers, 1337x and UIndex among them, each with results; no solve | 1.7 s for the whole search |
| 19:53:41.1 | A release grabbed (1337x, the owner says); no solve | 0.7 s after the search, its release page read included |
| about 19:57:15 | The idle stop was due: 5 minutes after the last use | Processes and profile gone by 20:02:45, but **no "stopped the browser" line** (below) |
| 20:13:20.6 | "stopped the browser", idle, 9 hosts refused | **16 min late**, when the kernel gave up on the tunnels (below) |

- **1337x's first failed add: the add's 30-second limit on a slow CPU.** Adding an indexer tests it first (`service.ts`, `add` → `test` → `run`), and `run` races the whole search against `SEARCH_TIMEOUT_MS`, 30 s. On the NAS the challenged search's first time had to fit everything into those 30 s. That meant the first request, the check that the browser can start, a launch with the sandbox that failed, a second launch without it (about 2.5 s), and a solve that took 26.8 s with two clicks. The second launch and the solve alone come to 29.3 s, so the test ran out ("The indexer didn't answer within 30 seconds"). An add's test has no installed record, so nothing is logged when it fails. The solve went on behind the timeout and stored its clearance at 19:51:46. The second add then got the clearance on its first request and passed with no new solve. UIndex added at the first try because the browser was already up: 7.9 s. **This isn't a one-off.** It happens again on the first challenged add, test or search after each start of the server, and on any solve that runs long on this CPU. A search of an installed indexer meets the same 30 s limit: that indexer fails that one search as a timeout, and the next search works with the clearance. **What would fix it** (a follow-up, not built here): the solve shouldn't count against the search's 30 s, since the solver has its own 60 s limit. For example, `run` could stop its timer while the solver works (the engine knows when it calls `pass`), or the timer could restart after a solve. The add could also say "highsea is passing the site's browser check" rather than a timeout. Why the solve took 26.8 s and two clicks (X0 and X1 on the Mac: 8.2 to 8.4 s and one) isn't in the log. The likely cause is the Celeron rendering the challenge slowly, so the first click came before the widget was ready. The week of use should see whether that repeats.
- **The idle stop that finished 16 minutes late: a defect that blocks solves meanwhile.** The last use of the browser was the UIndex solve at 19:52:15, so the idle stop was due at about 19:57:15. By 20:02:45 Chromium, Xvfb and the profile were gone, which means the stop's sweep had run (`as-browser kill -KILL -- -1`, then `rm -rf` of the profile). But the log had no "stopped the browser" line. The socket table of the server's process (`/proc/7/net/tcp`) showed why. The proxy's port no longer listened, but it still held three accepted connections from the browser in `CLOSE_WAIT`, and three tunnels out to port 443 in `FIN_WAIT1`, the FIN sent 11 times and not acknowledged. Every CONNECT tunnel had half-closed: Chromium's end closed when it was killed, `client.pipe(upstream)` ended the upstream, and the far end never acknowledged it. The client socket stays open because Node's HTTP server creates its sockets with `allowHalfOpen` (its source, `lib/_http_server.js`), so the end Chromium sent doesn't close them. `server.closeAllConnections()` doesn't touch them, because Node documents that it "does not destroy sockets upgraded to a different protocol" ([Node › http › server.closeAllConnections](https://nodejs.org/api/http.html#servercloseallconnections)), and a CONNECT tunnel is one. `server.close()` calls back only when every connection has ended ([Node › net › server.close](https://nodejs.org/api/net.html#serverclosecallback)). So `stopBrowser` waits on `proxy.close()`. Because the idle stop runs inside the solver's one-at-a-time queue (`exclusive`), **every later solve and every search through the browser waits behind it.** A challenge in that window would hang its search until the 30 s limit, and A9 would show the site as being checked. Here it ended by itself: the kernel retries an unacknowledged FIN `tcp_retries2` times (15 on the NAS) before failing the socket ([Linux › ip-sysctl](https://docs.kernel.org/networking/ip-sysctl.html)), and the upstream's error made the proxy end the client's side. "stopped the browser" came at 20:13:20, about 16 minutes after it was due, with no tunnel left. So the window is about a quarter of an hour after each idle stop, not for good, but it depends on the far end, and a site that never answers would hold it as long as the kernel retries. **What would fix it** (a follow-up): the proxy keeps its tunnels' sockets and destroys them all in `close()`. A tunnel destroys the other side on `end` as well as on `close`. And `stopBrowser` doesn't wait on the proxy without a limit. Where in the code: `proxy.ts`, the `connect` handler and `close`; `solver.ts`, `stopBrowser` and `armIdle`.
- **The sandbox: it can't start on this NAS, whatever the compose says.** The log says it plainly. The first launch with the sandbox got Chromium's "No usable sandbox" ("please install the chromium-sandbox package…"), and the solver went on with `--no-sandbox`. On the DS1520+ that isn't only Docker's seccomp profile, which was the cause X0 found on Docker Desktop. DSM's kernel 4.4.302+ has no user namespaces: `/proc/self/ns` lists `ipc`, `mnt`, `net`, `pid` and `uts` but not `user`, which Linux has when it's built with `CONFIG_USER_NS` ([user_namespaces(7)](https://man7.org/linux/man-pages/man7/user_namespaces.7.html)). It has no seccomp filters either: `/proc/self/status` has no `Seccomp` line, which appears only when the kernel has `CONFIG_SECCOMP` ([proc_pid_status(5)](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html)), and `docker info` lists only AppArmor among its security options. So the plan's two ways to give Chromium its sandbox, a seccomp profile that allows its namespaces or `SYS_ADMIN`, can't work on this NAS. The setuid helper (`chromium-sandbox`) is the only other route, and `as-browser`'s `no_new_privs` rules it out by design. This bears on the owner's sandbox decision: on the DS1520+ it's `--no-sandbox` with the containment, or no browser.
- **Memory and CPU.** These were taken with the browser up and idle (19:55:39 to 19:56:26) and after it had gone (20:02:45). `docker stats` showed 1.09 GiB with the browser and 891 MiB after, about 200 MB for the browser and Xvfb at rest, as on the Mac (X0: about 200 MB). The cgroup's resident memory (`memory.stat` `total_rss`) was 614 MB and then 525 MB. In the meantime the server's own Node grew from 476 to 563 MB (a download had started). Per process, Chromium's ten processes summed 1.1 GB of RSS, which counts shared pages once per process (X0's caveat), and Xvfb was 24 MB. The peak during a solve wasn't caught: cgroup v1's `max_usage_in_bytes`, 2.18 GB, counts the page cache, so it says nothing about the browser. CPU was 8 to 20 % for the container with the browser idle, and 48 to 74 % after it had gone, with the grabbed download running, so the browser's own share during a solve isn't measured. Nothing in the log or the stats shows playback or a download hurt, so the stop condition isn't met.
- **The clearances were reused.** After the two solves, the search at 19:53:38 went to both sites, 1337x finding 7 and UIndex 7, with no new solve and no "a site's searches go through the browser" line. So it was the engine's own fetch with the stored clearance, the first way, as on the Mac. The grab 0.7 s later read the release's page on 1337x (engine 1.5's details step) the same way. One gap: the grab's log line doesn't name its indexer or time its page, so "from 1337x" is the owner's word, and 0.7 s is the most the page took.
- **The proxy's refusals,** each logged once per host as designed: `clients2.google.com`, `update.googleapis.com`, `accounts.google.com` and `content-autofill.googleapis.com` (Chromium's own), `ca1` and `ca2.cloudflarecaptcha.com` and `static.cloudflareinsights.com` (the challenge's), and `cdnjs.cloudflare.com` and `code.jquery.com` (UIndex's page). Both solves passed anyway.
- **Failures and warnings:** none from the challenge code, the proxy or the catalog since the update. The only line close to one is the sandbox launch's "didn't answer", which is expected. There's no "an indexer failed" either, since the failed add has no record to log against (above). Outside the challenge code, the torrent engine logged `uncaughtException: Error: Unrecognized extension: ut_pex` four times from 20:06:41, after the grab's download had started. That's a peer's extension message (BEP 11), not this plan's, and is left for its own task.
- **The VPN:** not shown. The log has no search through it, and the three tunnels left from the browser went out from the container's `eth0` address, not the VPN's `hswg0`. So the solves went out from the NAS's own address. Searching through the VPN is left for the owner (below).
- **Requests to the sites:** none from this task. Everything above was read from what the owner's add, search and grab left behind.

**The commands, all read-only,** run over SSH as the NAS's admin user with `sudo` (the password read from `.env.local` inside the command and never printed): `docker ps --format …`; `docker inspect highsea --format …` (the created and started times, image, user, capabilities, security options, `/dev/shm`, limits, network, labels, and the environment's names only); `docker version`, `docker info --format …`, `uname -m`, `uname -r`, `free -m`, `/proc/cpuinfo`'s model name; `docker logs -t highsea` (and `--since`); `docker stats --no-stream --format …` three times at each reading; `docker exec highsea ps -eo user,pid,ppid,rss,vsz,etime,pcpu,comm --sort=-rss`; `docker exec highsea` with `dpkg-query -W chromium xvfb procps`, `id`, `grep` of `/proc/<pid>/status` for ids and capabilities, `ls -ld /config`, `nproc`, `ls -d /tmp/highsea-browser-*`, `cat /proc/7/net/tcp`, `/proc/net/dev`'s names, `ip -4 route`, and `grep` of `/sys/fs/cgroup/memory/memory.stat`; on the host, `ls /proc/self/ns`, `grep Seccomp /proc/self/status` and `cat /proc/sys/net/ipv4/tcp_retries2`. Nothing in `/config` was opened, and nothing was written, restarted or changed.

- **Not proven:** a solve's memory peak and CPU on the NAS (the owner, below); a solve through the VPN; how long a clearance lasts on the NAS (X0 measured about 4 hours on 1337x from the Mac); whether the 26.8 s and two clicks repeat; a solve held back by a late stop (reasoned from the code and the socket table, not seen); playback during a solve.

**For the owner** (the week of use):
- Run a search with 1337x or UIndex while someone watches `docker stats highsea` (or ask for a task to watch). A solve happens only when the site challenges again, which on 1337x was about 4 hours after the last one (X0).
- Turn the VPN on for indexers, if it isn't already for searches, then search once on 1337x. The clearance is dropped and solved again from the VPN's address.
- Until the follow-up lands, a 1337x or UIndex search that needs a new solve may fail as a timeout in the quarter of an hour after the browser's idle stop. The next search after that works.

**For the week of use** to watch: solve times and clicks on 1337x and UIndex (the log's "a browser check" lines); whether a search fails as a timeout after a restart or once a clearance lapses; the "stopped the browser" lines and how long after the last use they come; memory with the browser up during playback or a transcode; any "an indexer failed" of kind `challenge` or `timeout` on the two sites.

**For the follow-up task** (two defects, neither built here): (1) the solve inside the search's 30 s, in `service.ts` (`run`'s timer, `add` → `test`) and the engine's call to the solver's `pass`; (2) the proxy's half-closed tunnels holding up the idle stop and the solver's queue, in `proxy.ts` (`connect`, `close`) and `solver.ts` (`stopBrowser`). Both can be tested offline: the first with the fake browser taking longer than the timer, the second with a fake upstream that never ends its side of a tunnel.

### 2026-12-01: X3's two faults, fixed (HT-142)

The two defects X3's first read of the NAS found (HT-140) are fixed for the next release, 0.4.16: the first challenged add or search after a start no longer times out (the search's own 30 seconds stop while it waits on the browser, with 3 minutes over the whole), a kernel with no user namespaces starts the browser without the sandbox in one launch, and the idle stop no longer waits on half-closed tunnels. ADR 0071's dated section of 2026-12-01 (HT-142) has why.

### 2026-12-02: X3, the second read of the NAS, on 0.4.16 (HT-145)

**Both browser-check faults are fixed on the DS1520+, and the torrent engine's is unproven.** The owner updated to highsea 0.4.16 from Package Center and ran two searches; this read is of what those left, between 23:59 UTC on 2026-12-01 and 00:12 UTC on 2026-12-02. The first challenged request after the start passed first try, and the browser stopped on its own 5 minutes after its last use. No download ran, so the PEX fix has nothing to show yet. Read only, as in HT-140: `docker logs`, `docker stats`, `docker inspect`, `docker exec` of `ps`, `ls` and `/proc` reads. Nothing on the NAS was changed, and the owner's server wasn't signed in to.

**The install.** `ghcr.io/highsea-tv/highsea:0.4.16`, container created 23:36:42 UTC and started at 23:36:56; the log's `booted` line says version 0.4.16, and Package Center's compose is the same as in HT-140 (no `SecurityOpt`, no memory limit). The Beta catalog (2026.12.1.5, 23 definitions) installed at 23:37:10, and the VPN tunnel came up at 23:37:17 (userspace WireGuard). The log covers everything since the update: 37 lines, 2 of them warnings.

| Fix | What the log shows (UTC) | Holds? |
| --- | --- | --- |
| **The first challenged request after a start passes** (#147) | A film added at 23:49:43.4 and searched on 6 indexers. The browser was up by 23:49:49.2 (Chromium's first refused host), UIndex's check passed at 23:50:00.9 in 11.3 s with 1 click, and the search finished at 23:50:01.5, 18.1 s after the add. No timeout, no `challenge.tooLong`, no "an indexer failed". | **Holds.** HT-140's first add failed at 30 s. |
| **One launch, without the sandbox, in one go** (#147) | One line, 23:49:49.6: "the browser runs without Chromium's sandbox, since this kernel has no user namespaces; its own user and proxy contain it". That is the kernel reason, decided before the launch. No "the browser didn't answer", and the one line is the only one in the log. | **Holds.** HT-140 launched twice (about 2.5 s lost) and logged the failed first launch. |
| **The solve doesn't count against the search's 30 s** (#147) | A second film added at 23:53:16.4. 1337x's check ran in the browser already up: started about 23:53:19, passed at 23:53:33.2 in 14.0 s with 2 clicks. The search went on to 23:53:47, 30.7 s after the add, and 1337x did not fail. The one failure was The Pirate Bay's own timeout (below), not a challenge. | **Holds.** 14 s of solve sat inside a 30 s search without costing 1337x its turn. |
| **The idle stop doesn't hang** (#147) | The last use was 1337x's check at 23:53:33.2. "stopped the browser", `why: idle`, `refused: 7`, came at 23:58:33.3: **5 min 0.1 s** after, not 16 minutes late. No "the browser's proxy didn't close in time". At 00:00:09 there was no `/tmp/highsea-browser-*` and the process table held only the server's Node, wireguard-go, avahi-publish and tini. | **Holds.** |
| **No `ut_pex` exception** (#146) | No `uncaughtException` and no `Unrecognized extension` in the log since 23:36:56. **But no download ran**: the log has no grab (`grabbed: 0` in each search and in the two reads of the newest releases). | **Not proven.** The fault needs a download's peers. |

**The numbers next to HT-140's:**

| | HT-140 (0.4.15) | This read (0.4.16) |
| --- | --- | --- |
| 1337x's check | 26.8 s, 2 clicks, with the second launch before it | **14.0 s, 2 clicks**, browser already up |
| UIndex's check | 7.9 s, 1 click | **11.3 s, 1 click**, first request after the start, browser launched inside the search |
| The first challenged add or search | Failed at 30 s | **Passed in 18.1 s** |
| Browser launches per start | 2 (the first without a usable sandbox) | **1** |
| The idle stop | 16 min late | **5 min 0.1 s** |
| Memory with the browser gone | 891 MiB (docker stats) | **895 MiB** at 00:00:09, server Node 408 MB RSS, cgroup `total_rss` 339 MB |
| Memory with the browser up | 1.09 GiB | **Not caught** (below) |

- **Both checks still need two clicks on 1337x,** as on 0.4.15 and unlike the Mac's one (X0, X1). That is now twice on this CPU, so the second click is the NAS's normal, not a slow first launch. UIndex's 11.3 s is a little over HT-140's 7.9 s because the Chromium start and the first plain request came just before it; the check's own number is the same order. Its `ms` starts after the launch: the sandbox line and the end of the solve are 11.304 s apart, matching `ms`. So the launch is the 5.8 s between the add and the browser's first refused host, with the first plain request included.
- **The clearances were used.** UIndex's second search (23:53:47, a different film) found 0 with no new solve, and 1337x found 0 both times, the second right after its solve. Whether 1337x's clearance returned results isn't shown: a film with nothing on a tracker finds 0 the same way, and HT-140's 7 results came from a film that had releases. Nothing says it failed, since no "a site's searches go through the browser" or challenge failure follows it.
- **The Pirate Bay timed out twice,** at 23:53:47.1 and 23:53:51.8, "The indexer didn't answer within 30 seconds", from two overlapping searches for the second film. The log's "an indexer failed" line carries the indexer's id, and the search summary names it. Nothing else says why. It isn't behind a browser check, so it isn't this plan's; but it is the one real failure of the owner's new indexers in this read. The other 12 answered in both searches (1337x, Bangumi Moe, BitSearch, Internet Archive, Knaben, LimeTorrents, TheRARBG, Torlock, Torrent Downloads, UIndex, YTS and nekoBT), and had results from BitSearch, LimeTorrents, Torlock, Torrent Downloads and TheRARBG, the last one only for other films).
- **The proxy's refusals,** once per host, as designed: `clients2.google.com`, `update.googleapis.com`, `accounts.google.com`, `cdnjs.cloudflare.com`, `code.jquery.com`, `static.cloudflareinsights.com` and `content-autofill.googleapis.com`. Seven in all, which is the `refused: 7` of the stop. Both checks passed with them refused.
- **Half-closed tunnels are still there, and no longer matter.** At 00:00:18, 1.7 minutes after the stop, the container's network namespace held 5 sockets in `FIN_WAIT1` to port 443 with one byte unread, the same shape as HT-140's, plus 39 in `TIME_WAIT`. The stop finished anyway, since #147's proxy closes its side without waiting for the far end. The kernel retries the unacknowledged FINs (`tcp_retries2`) and they left on their own: at 00:08:31 none was in `FIN_WAIT1`. Nothing held the solver's queue.
- **Everything else in the log** is information: the catalog and VPN providers installed, hardware found (VAAPI and QSV on Intel graphics), mDNS, the VPN server, the listening line, two reads of the indexers' newest releases (303 releases, 2 new; 283, 80 new), and one direct-stream playback at 23:39:04 whose first segment was served 469 ms after play. No error-level line and no `uncaughtException`.
- **The second look, at 00:08:31 (10 minutes on):** no new line but one more read of the newest releases (7 indexers, 533 releases, 155 new, 0 grabbed) at 00:06:57; no browser launch, no download, no error. The container held 905 MiB at 1.1 % CPU.
- **Memory.** Only the reading after the stop was caught: the owner's two searches had ended before this read started, so `docker stats` with the browser up (and the peak during a solve) is still unmeasured. That is for the owner (below).

**Not proven:** the PEX fix (no download ran); memory and CPU during a solve; a solve through the VPN as such (the tunnel was up, but nothing in the log says whose address a solve left from); a clearance's life on the NAS; whether 1337x returns results after its solve here.

**For the owner:**
- Grab a release (a download starts) and leave it running for ten minutes; the next read looks for `uncaughtException` and `Unrecognized extension` in the log. That is the whole PEX proof.
- Run a search that makes 1337x or UIndex challenge again (about 4 hours after the last solve, by X0's measure) while someone watches `docker stats highsea` for the browser's memory; or ask for a task to do the watching.
- Look at The Pirate Bay in Settings: if it times out on every search, it is that site or the NAS's way to it, and a `Test` on it would say. Nothing here suggests highsea's fault.

**For the week of use** to watch, in addition to HT-140's list: whether 1337x's clicks stay at 2; whether The Pirate Bay's timeouts repeat; whether `FIN_WAIT1` sockets keep piling up after each idle stop (they should leave in about a quarter of an hour).

**The commands, all read-only,** over SSH as the NAS's admin user, run under `sudo` with the password read from `.env.local` inside the helper and never printed (the SSH askpass way, since `sshpass` isn't on this Mac): `docker ps --format …`; `docker inspect highsea --format …` (created, started, image, security options, memory); `docker logs -t highsea` (all, then `--since 20m`); `docker stats --no-stream --format …`; `docker exec highsea ps -eo user,pid,rss,etime,pcpu,comm --sort=-rss`; `docker exec highsea ls -d /tmp/highsea-browser-*`; `docker exec highsea` with `awk` over `/proc/7/net/tcp` and `/proc/net/tcp` (states and ports only) and `grep` of `/sys/fs/cgroup/memory/memory.stat`; `date -u`. The log was read into this Mac's scratch folder and parsed there; nothing was written on the NAS.

## What "our own solver" can honestly be

### What the clearance is tied to

Cloudflare documents three kinds of challenge page: **Non-Interactive**, decided "based on the limited information attained from their browser signals via an injected JavaScript… typically takes less than five seconds"; **Managed**, where Cloudflare "dynamically chooses the appropriate type of challenge… if Cloudflare detects non-human attributes from the visitor's browser, they may be required to interact"; and **Interactive**, which "require a visitor to interact with the challenge to pass" ([Challenge pages](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/)). Every kind answers with `cf-mitigated: challenge` and `text/html` ([Detect a Challenge Page response](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)).

Passing one sets the `cf_clearance` cookie:

- **Tied to the visitor and device:** "The cookie is securely tied to the specific visitor and device it was issued to, preventing reuse across machines" ([Clearance](https://developers.cloudflare.com/cloudflare-challenges/concepts/clearance/)).
- **And to the address:** Cloudflare can't support "client software where the solve request of a Managed Challenge comes from a different IP than the original IP a Challenge request was issued to… the solve is not valid and you may encounter a Challenge loop" ([How challenges work › Limitations](https://developers.cloudflare.com/cloudflare-challenges/concepts/how-challenges-work/)). So the browser must leave from the same address as the engine's searches, the VPN's when indexers go through it ([Containment](#its-network)).
- **The user agent:** no Cloudflare page says the cookie is bound to it in so many words. Every solver says it is in practice: FlareSolverr's v2.0.0 notes, "make sure your client uses the same User-Agent header and Proxy that FlareSolverr uses. Those values together with the Cookie are checked", and it removed its `userAgent` parameter "since any modification is detected by CF" ([FlareSolverr's CHANGELOG](https://github.com/FlareSolverr/FlareSolverr/blob/master/CHANGELOG.md)). The same Limitations list excludes extensions "that modify the browser's `User-Agent` value". So highsea reads the user agent from the browser and sends exactly that with the cookie.
- **How long:** "By default, the `cf_clearance` cookie has a lifetime of 30 minutes. Cloudflare recommends a setting between 15 and 45 minutes" ([Challenge Passage](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/challenge-passage/)); the site's owner sets it. A clearance can be cut short: a visitor "may be re-challenged, even if the cookie has not expired" when Cloudflare finds the session suspicious ([Clearance](https://developers.cloudflare.com/cloudflare-challenges/concepts/clearance/)).
- **Levels:** Interactive > Managed > Non-Interactive; a clearance passes challenges at its level or below (the same page).

And plainly: "Automated browsers are not supported for solving production challenges… Browser automation frameworks, such as Selenium, Puppeteer, Playwright, and Cypress, are not supported" ([Supported browsers](https://developers.cloudflare.com/cloudflare-challenges/reference/supported-browsers/)). Cloudflare's detection uses JavaScript detections that identify "headless browsers and other malicious fingerprints", heuristics against "a growing database of malicious fingerprints", and a model that "retrains more frequently" ([Bot detection engines](https://developers.cloudflare.com/bots/concepts/bot-detection-engines/)), TLS fingerprints (JA3/JA4, [JA3/JA4 fingerprint](https://developers.cloudflare.com/bots/additional-configurations/ja3-ja4-fingerprint/)), and detection IDs such as a client that "sends headers in a different order than what its claimed [browser would]" ([Detection IDs](https://developers.cloudflare.com/bots/additional-configurations/detection-ids/)). Whatever highsea builds works until Cloudflare changes something, and then needs a fix. That is the upkeep, and it's [measured below](#how-often-they-break).

### The four ways, compared

| | Non-interactive and managed challenge | Turnstile | Interactive captcha | What breaks it | Upkeep |
| --- | --- | --- | --- | --- | --- |
| **(a) A real browser highsea runs** (Chromium driven over the DevTools protocol), handing the clearance and user agent to the engine | Yes, as a browser does, when Cloudflare doesn't judge the browser automated | A non-interactive or managed widget, often with a click on its checkbox (FlareSolverr since 3.5.0, Byparr, zendriver all click it); an interactive one, no | No | A detection change in Cloudflare's JavaScript; the browser looking automated (headless, `navigator.webdriver`, protocol leaks); a clearance that the engine's own `fetch` can't use (TLS or header-order fingerprint) | Chromium's updates with each image; the challenge's markers a few times a year ([below](#how-often-they-break)) |
| **(b) The challenge's JavaScript re-implemented without a browser** | Not any more. cloudscraper did this; its author's v3 handler parsed the new `window._cf_chl_opt` challenge and sites still blocked "due to transport-layer TLS fingerprint detection" ([cloudscraper #298](https://github.com/VeNoMouS/cloudscraper/issues/298)); its PyPI release is still 1.2.71 of 2023-04-25 | Only through a paid service (its README's example uses 2captcha) | No | Every change to the challenge's obfuscated script, which Cloudflare rotates | Highest: a reverse-engineering job each time |
| **(c) A browser-like TLS and HTTP/2 client only** (curl-impersonate, curl_cffi) | No: they don't run JavaScript. curl_cffi points elsewhere "for solving JavaScript challenges". It can help a site that blocks by TLS fingerprint without a challenge page, and could carry a clearance with a browser's fingerprint | No | No | Browser versions' fingerprints moving | A native library per architecture (lwthiker's last release 2024-03; lexiforest's fork is active) |
| **(d) As now: challenged sites left out** | No | No | No | Nothing | None |

**Decided: (a).** It's the only one that passes a managed challenge today without a paid service, and it's what every maintained solver does. (c) may come back in X0 as a remedy if the engine's `fetch` can't use the browser's clearance; the first fallback is the browser fetching the search itself ([answer 10](#the-owners-answers)). (d) stays what happens for any site (a) can't pass, and for an owner who turns it off ([answer 7](#the-owners-answers)).

### What the existing solvers do

Read on 2026-11-30 from each project's repository, source, issues and releases. "AGPL-compatible" means code could be copied into highsea with its notice kept and recorded; GPL-3.0 code may be combined with AGPL-3.0 under GPL-3.0's section 13.

| Project | Licence (AGPL-compatible?) | Browser and driver | How it finds and waits out a challenge | Returns | Cookie, user agent, sessions | Memory | Can't pass | Broken | Maintained |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) | MIT (yes) | Debian's `chromium` with a vendored undetected-chromedriver over Selenium, headed under Xvfb | Titles `Just a moment...` and `DDoS-Guard`, ten selectors (`#cf-challenge-running`, `#challenge-spinner`, `#turnstile-wrapper`…); waits until gone, then Tab and Space on the Turnstile, then waits for the old page to go stale; 60 s default | Cookies, user agent, final URL, HTML (status hard-coded 200) | The browser's own user agent with `HEADLESS` removed; a new browser per request, or a session with a TTL | "Web browsers consume a lot of memory… With each request a new browser is launched" | "none of the captcha solvers work" | 23 releases since 2024, about 4 fixing challenges; no release from 2024-06-26 to 2025-06-03 while #1253 "stopped to work" stayed open | Yes, 3.5.2 (2026-09-12) |
| [Byparr](https://github.com/ThePhaseless/Byparr) | GPL-3.0 (yes, §13) | A Firefox build (`invisible-playwright`) over Playwright; SeleniumBase and Camoufox before it | `script[src*="/cdn-cgi/challenge-platform/"]`, checked twice a poll apart; clicks the Turnstile's container; waits for the network to go idle | Cookies, the real request's user agent, headers, status, HTML | A fresh context per request; locale and timezone from the exit address | #447: processes building up to about 2.25 GiB; recommends `shm_size: 1gb` and a tmpfs `/tmp` | "does not guarantee"; ARM and NAS support "minimal" | Two engine rewrites in two years; #197 "failing on all sites" open 2025-06-11 to 2025-09-05; v3.0.4 "match a real browser's TLS and solve Cloudflare challenges again" | Yes, 3.1.1 (2026-11-05) |
| [nodriver](https://github.com/ultrafunkamsterdam/nodriver) | AGPL-3.0 (yes) | Installed Chrome over raw CDP | A library; `cf_verify()` clicks the checkbox by image matching, English only | — | Caller's | — | — | 50 PyPI releases since 2024 | Yes, 0.50.99 (2026-10-26) |
| [undetected-chromedriver](https://github.com/ultrafunkamsterdam/undetected-chromedriver) | GPL-3.0 (yes, §13) | Chrome, patched chromedriver | None | — | — | — | "headless is unsupported officially" | One release since 2024 | No: nodriver is its successor |
| [zendriver](https://github.com/cdpdriver/zendriver) | AGPL-3.0 (yes) | Chrome over raw CDP (a nodriver fork) | `verify_cf()`: finds the shadow root holding `challenges.cloudflare.com` and clicks it | — | A `user_agent` option; 0.18 keeps client hints when `HeadlessChrome` is removed, which "used to drop" them | — | — | 46 releases, 3 Cloudflare fixes | Yes, 0.18.0 (2026-11-21) |
| [Camoufox](https://github.com/daijro/camoufox) | MPL-2.0 browser (yes, file by file); its drivers' repository unverified | A patched Firefox over Juggler | None (a disguised browser only) | — | The user agent spoofed inside the browser so headers and `navigator` agree | Software rendering without a GPU, "Less stealthy" | "Firefox identities only" | No release 2025-03-15 to 2026-01-07 | Yes again, 159.0-beta.43 (2026-11-22) |
| [Patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright) | Apache-2.0 (yes) | Chrome over Playwright's CDP, patched to avoid `Runtime.enable` and `Console.enable` | None | — | "do NOT add custom browser headers or userAgent" | — | — | Follows Playwright's releases | Yes, 1.64.3 (2026-11-02) |
| [puppeteer-extra-plugin-stealth](https://github.com/berstend/puppeteer-extra) | MIT (yes) | Chromium with JavaScript overrides | None | — | A user-agent evasion | — | "It's probably impossible to prevent all ways to detect headless chromium" | — | No: last release 2023-03-01 |
| [SeleniumBase](https://github.com/seleniumbase/SeleniumBase) UC and CDP modes | MIT (yes) | Chrome, its own UC fork and CDP | Clicks with PyAutoGUI on Xvfb | — | — | — | "UC Mode may be detectable in headless mode" | Not counted | Yes |
| [cf-clearance-scraper](https://github.com/ZFC-Digital/cf-clearance-scraper) and [puppeteer-real-browser](https://github.com/ZFC-Digital/puppeteer-real-browser) (Node) | MIT (yes) | Installed Chrome, rebrowser-puppeteer-core, Xvfb | Waits for a 200 or 302 on the target; clicks the Turnstile's parent about 30 px from its left edge | Cookies and request headers | One browser, a context per request, 20 at most, 60 s | — | reCAPTCHA v3 | — | No: "This repo will no longer receive updates" |
| [CloudflareBypassForScraping](https://github.com/sarperavci/CloudflareBypassForScraping) | MIT (yes) | Brave over CDP (DrissionPage), a pool of three | Polls until the title isn't "just a moment" and no block markers remain, clicking through shadow roots every 3 s, 30 s cap | `cf_clearance` and "the exact user-agent that earned it — you must send both together" | A cookie cache with a 29-minute TTL; the browser recycled after 200 jobs | — | — | No releases | Yes |

Prowlarr's own wiki: "Flaresolverr and Byparr (and alternatives) are actively being fought by Cloudflare's Development Team. Prowlarr does not endorse specific replacements. Encourage your indexer to remove Cloudflare protection" ([Prowlarr › Troubleshooting](https://wiki.servarr.com/prowlarr/troubleshooting)). Jackett's: "Jackett cannot solve the challenges on its own… Most indexers do not require it" ([Jackett's README](https://github.com/Jackett/Jackett#configuring-flaresolverr)).

**What they converge on, which X0 tests and X1 follows:**

1. **A headed browser on a virtual display beats headless.** FlareSolverr's code: "headless mode is detected … we launch the browser in head-full mode with the window hidden", under Xvfb; SeleniumBase, puppeteer-real-browser and cf-clearance-scraper document the same, and Camoufox offers `headless="virtual"`. Chrome's own docs say new Headless "is the real Chrome browser, and is thus more authentic" than the old shell ([Chrome headless shell](https://developer.chrome.com/blog/chrome-headless-shell)), but it still names itself `HeadlessChrome` in its user agent (Chromium's `user_agent_utils_unittest.cc`), and removing it drops the client hints unless done carefully (zendriver 0.18). [Answer 2](#the-owners-answers): X0 decides, starting headed.
2. **The user agent is never invented.** It's read from the browser and handed over with the cookie, from the same address.
3. **Leaks are fixed at the protocol, not with injected scripts:** no `Runtime.enable` or `Console.enable` (Patchright), no page script run on the challenge ("running page scripts resets the challenge", Byparr). Stealth plugins that override JavaScript are abandoned.
4. **Detect broadly, finish narrowly:** a challenge is `cf-mitigated`, the title, the `/cdn-cgi/challenge-platform/` script or the `#challenge-*` elements (a title alone breaks on a translated page, Byparr v3.0.2); "Access denied" (error 1020) is a block, not a challenge; done means the markers stay gone over two polls and the cookie is there.
5. **The Turnstile checkbox gets a real mouse event** at its container, about 30 px in from the left and centred, with a few seconds between tries. A non-interactive challenge passes by itself.
6. **60 seconds for a solve,** then the browser is killed and the site backs off.
7. **One browser reused, a fresh context per solve, recycled;** clearances cached per site under 30 minutes; zombie processes reaped (`tini`, which the image has); a big `/dev/shm` or a tmpfs.
8. **It breaks, and is fixed in days or months.** Budget for it.

**Code highsea could take:** FlareSolverr (MIT) and CloudflareBypassForScraping (MIT) are the clearest on detection; their lists of titles and selectors are facts about Cloudflare's page more than code, and X1 writes its own list from the page as served, citing them as where to look. No Python is reused (highsea is TypeScript). If any expression is taken, it keeps its notice in a comment where it's used, naming the project and its licence.

### How often they break

The evidence for upkeep, from the projects' own trackers:

- **FlareSolverr:** challenge fixes in 2024-02 ("Fix looping challenges"), 2024-06 ("Update Cloudflare challenge and checkbox selectors"), 2025-06 ("Change from click to keys"), three checkbox-selector updates in 2023; issues #1036 "challenge loop" (open 2024-01-12 to 2025-06-03, 144 comments) and #1253 "stopped to work from today" (2024-07-08 to 2025-06-03); and "The cookies provided by FlareSolverr are not valid" (#1506, #1533, #1737, 2025-06 to 2026-08). #1741 (2026-07) cleared by itself a week later.
- **Byparr:** #197 "Challenge bypass failing on all sites" for three months in 2025, fixed by a rewrite; v3.0.0 (2026-08-07) broke and v3.0.4 fixed it eleven days later.
- **cloudscraper:** stopped working; its fixes never reached PyPI.

So: **a few breakages a year**, each needing a change to markers, clicks or the browser's disguise, and long outages where nobody is paid to watch. For highsea that means the weekly `catalog:verify` from the owner's Mac names a broken solver within a week (ADR 0069), and the fix must be able to reach servers without an app release: [the markers as catalog data](#the-challenges-markers-as-catalog-data-x1-question-11).

## The browser, and its cost on the NAS and in the image

### Which browser (X1, [answer 1](#the-owners-answers))

- **Decided: Debian trixie's `chromium`,** from the same apt as the rest of the runtime stage. It's what FlareSolverr ships, it's built for amd64 and arm64, and Debian's security team updates it, so each image rebuild takes the latest fixes. Version 156.0.8078.114-1~deb13u1 on 2026-11-30 ([packages.debian.org › chromium](https://packages.debian.org/trixie/chromium)).
- **Or: Chrome for Testing,** Google's build, closer to "real Chrome" that Patchright and nodriver prefer; `linux-arm64` "supported since v153.0.8001.0" ([chrome-for-testing](https://github.com/GoogleChromeLabs/chrome-for-testing#readme)). Its updates would be highsea's to fetch and pin, and it has no Debian security channel.
- **Or: Camoufox (Firefox).** Not in Debian; a ten-month gap in 2025; Firefox's identity is rarer, which a site may notice.

### Size

| | amd64 | arm64 |
| --- | --- | --- |
| `chromium` (installed) | 324 MB | 302 MB |
| `chromium-common` (installed) | 67 MB | 86 MB |
| `xvfb`, once `chromium` is in (measured in X0) | 3 MB | 4 MB |
| `chromium-headless-shell` instead (installed, with `chromium-common`) | about 297 MB | about 300 MB |

Installed sizes from [packages.debian.org](https://packages.debian.org/trixie/chromium) ([common](https://packages.debian.org/trixie/chromium-common), [headless-shell](https://packages.debian.org/trixie/chromium-headless-shell)); the last row is a sum, not a published figure. They suggested about 390 MB more on either architecture. **Measured in X0** (2026-11-30, `du` of a throwaway container holding the runtime stage's packages, before and after each install; amd64's non-free Intel drivers left out): `chromium` adds **444 MB on amd64 and 448 MB on arm64**, and `xvfb` 3 to 4 MB more, since Chromium already brings X's libraries. So about **450 MB** against today's 2,796 MB (arm64): about 16%. The headless shell barely saves space, because it still needs `chromium-common` and X's libraries, and it's the "old headless", the least authentic.

### Bundled, fetched or started on demand ([answer 4](#the-owners-answers), [answer 5](#the-owners-answers))

- **Decided: in the image, run only while a challenge needs passing.** The browser is installed with the image, so nothing is set up and it's updated with each release. It starts at the first challenge, stays for 5 minutes after its last solve so a search's several sites share one start, then is stopped. A server whose indexers never meet a challenge never starts it and pays only the disk.
- **Or: fetched on first use** (Chrome for Testing's zip into `/config`). Saves about 400 MB for owners who never need it, but the image still needs its libraries, the download is highsea's to verify and keep updated, and the Synology package's user can't use apt. Debian's package can't be fetched at runtime without root.
- **Or: a second image tag with the browser.** Two images to build and test, and an owner has to know which to pick, against zero-config.
- **The Synology package** runs the same image, so it gets the same browser. **The desktop app** runs no server: nothing.

### Memory and start time

No official figure exists for Chromium's memory per page or its start time (none in Chrome's, Puppeteer's or Playwright's docs). Third-party measurements put a browser process at about 140 MB and each renderer at 55 to 80 MB ([one measurement](https://stackoverflow.com/questions/78792139)). Playwright: "Using `--ipc=host` is recommended when using Chromium. Without it, Chromium can run out of memory and crash" ([Playwright › Docker](https://playwright.dev/docs/docker)); highsea can't ask for that (zero-config), so X0 checks Chromium's own `--disable-dev-shm-usage` against Docker's default 64 MB `/dev/shm`. Byparr's #447 shows what a leak costs (2.25 GiB). **X0 measures on the DS1520+** (Celeron J4125, 4 cores, 8 GB, its maximum, [datasheet](https://global.download.synology.com/download/Document/Hardware/DataSheet/DiskStation/20-year/DS1520+/enu/Synology_DS1520_Plus_Data_Sheet_enu.pdf)): the peak while solving, the idle five minutes, the start time, and a solve during a transcode. The rule X1 keeps: one browser at most, one tab at a time, stopped when idle, killed with its whole process group after 60 seconds.

## How it fits the engine

### Where a challenge is met (X1)

- `checkStatus` already sees `cf-mitigated: challenge`. It becomes its own failure kind, **`challenge`**, carrying what kind it is (Cloudflare's page, or a Turnstile, hCaptcha or reCAPTCHA in the page, `challengeOf` moved from the script into the engine).
- `send()` and `grab.ts` share one path: when an indexer's request meets a challenge and the solver is on, the request waits for a solve of that site (or joins one already running), then is sent again once with the clearance. A second challenge straight after a fresh solve is a failure, not a loop.
- Torznab, Newznab and RSS indexers take the same path; an owner's own Torznab behind Cloudflare is helped too.

### The clearance kept per site, reused until it lapses (X1, [answer 9](#the-owners-answers))

- **Kept per origin and egress:** the site's scheme and host, and which way out it was earned (direct, or the VPN's tunnel), since a clearance from one address is no good from another. With it: the cookies the solve set (`cf_clearance` and any others the site set), the browser's exact user agent and the `accept-language` it sent, when it was earned, and when it lapses (the cookie's own `Expires`).
- **Decided: in the database, sealed** with the server's key like indexer secrets (ADR 0035), in a small table made with `bun run generate`, so a restart doesn't solve again. A clearance is a credential for that site from this address, so it's never logged, never in the API, and dropped when the egress changes (the VPN going up or down).
- **Every later request to that origin** sends the cookies and the same user agent and language, in place of `user-agent: highsea`. X0 decides whether the engine's own `fetch` can do this or whether the browser must fetch the search itself ([Two ways to search](#two-ways-to-search-x0-question-10)).

### Two ways to search (X0, [answer 10](#the-owners-answers))

Cloudflare reads TLS fingerprints (JA3/JA4) and header order, and Node's `fetch` (undici) doesn't look like Chrome. FlareSolverr's whole model (hand the cookie to Prowlarr's .NET client) works for many sites and fails for some ("The cookies provided by FlareSolverr are not valid", "returns 200, but cloudflare blocks it anyway"). So X0 tries both, on 1337x:

1. **The engine's `fetch` with the cookie and user agent,** headers in Chrome's order. Light: the browser runs only to earn a clearance, about once per 30 minutes per site at most.
2. **The browser fetches the search page itself** while it's running (a navigation in its tab, the body read over the protocol), when 1 is challenged again. Heavier: the browser runs for every search of that site, so its 5-minute idle stop matters more.

Decided: 1 where it holds, 2 per site where it doesn't, recorded in the clearance so the engine knows which to use. A browser-like TLS client (curl-impersonate) is a third remedy only if X0 shows both fail and the owner wants to go further.

### How often the browser runs (X1)

As light as a person's, under the catalog's limits:

- **One browser for the server,** one solve at a time; a search that meets challenges on three sites solves them one after another.
- **At most one solve per site every 10 minutes.** A clearance lasts 30 minutes by default, so a working site needs a solve at most once per 30 minutes while it's being searched, and none while it isn't. RSS sync of a challenged site reuses the clearance from the last search, or solves when it's due, inside the same limit.
- **A solve counts as one request** against the definition's `rateLimit`, and waits its turn there.
- **A failed solve backs the indexer off** on ADR 0035's schedule (5 minutes, 15, 30, an hour…), so a site that has started asking for a person isn't tried every search.
- **damag.net's `Crawl-delay: 1`** and any site's own limit go into its definition's `minGapMs`, as now.

### The challenge's markers as catalog data (X1, [answer 11](#the-owners-answers))

What the solver looks for and clicks (the titles, the challenge script's path, the elements, the Turnstile's frame and where to click in it, the hosts a challenge page may load from, the block pages) changes when Cloudflare changes, a few times a year ([above](#how-often-they-break)). **Decided:** keep them as a small signed catalog kind, `challenges`, beside `vpn-providers` (ADR 0034, 0042), so a fix is a catalog-only publish that reaches servers within a day (ADR 0069), not an app release. The mechanism (the browser, the protocol, the proxy, the clicks) stays code; the facts are data, as with VPN providers. A change that needs code (a new kind of challenge, the browser's disguise) still needs a release.

### What a definition declares (X2)

- **Nothing is required.** Any indexer that meets a Cloudflare challenge gets the solver, a Local or Torznab one included.
- **A catalog definition behind a challenge says so:** an optional `challenge: cloudflare` (engine 1.6, so a server before it skips the definition by `minEngineVersion`, ADR 0007; 1.3 and 1.4 went to the anime sites, HT-131, and the audio group, HT-132, and 1.5 to the details-page step, HT-134). It lets A9's card say the site uses a browser check before it's installed, lets `catalog:verify` expect one, and lets an owner who turned the solver off see which indexers that leaves out, and draws A9's badge.
- **SOURCES.md's step 4 changes:** a challenge that highsea's solver passes is allowed, with the field set; one it doesn't pass (a captcha that needs a person) still keeps the site out.

### What the admin shows (X2, [answer 8](#the-owners-answers))

**Changed by the owner:** a **"Browser check" badge** on A9, beside Beta and Broken, as well as the words. A9 is locked, so the badge is **prototyped first** in `design/prototypes` and approved by the owner at its own gate inside X2, before it's built in `@highsea-tv/admin`. The prototype settles where it sits (the catalog card, Set up, the indexer's row), its tone beside Beta and Broken, and whether it changes with the solver's state; nothing else in A9's layout moves.

The words, in `@highsea-tv/i18n`, go in the places A9 already has:

- **While it's passing a check:** nothing new; a search is a few seconds slower.
- **Working with a clearance:** healthy as usual. The badge on a catalog card, in Set up and on the indexer's row (from the `challenge` field), and under the name, "This site asks browsers to pass a check first. highsea does it for you."
- **The check failed:** Backing off, with "The site's browser check didn't let highsea through. It will try again in 15m." Failing after 6 hours, as now.
- **It asks for a person:** "The site asks a person to solve a captcha, which highsea can't do." Failing at once, like a refused credential, since retrying won't help; Retry now still tries.
- **The solver is off** ([answer 7](#the-owners-answers)): today's line, "The site showed a Cloudflare challenge page, which highsea can't pass with browser checks turned off in Settings › Indexers."
- **The Test button** says which of these happened, and how long the solve took.

The badge's exact words, placement and states are the prototype's to settle; anything else beyond words (a count in the dashboard) is prototyped and approved first too.

### Zero-config

Nothing to set up. No compose line, no port, no capability or security option, no second container, no setting to find. The browser is in the image; it starts when needed. The only setting is the off switch, "Pass browser checks" in Settings › Indexers, on by default ([answer 7](#the-owners-answers)).

## Security

A browser in the server's container runs JavaScript from sites highsea doesn't trust. This is the part that most needs the owner's eyes.

### The sandbox

- Chromium's Linux sandbox uses "setuid(2) everywhere; namespaces where supported…; seccomp(2) BPF where supported" ([Chromium › sandbox/linux](https://chromium.googlesource.com/chromium/src/+/HEAD/sandbox/linux/README.md)). Its namespace sandbox needs to create user namespaces.
- **Docker's default seccomp profile blocks that:** `clone` "Deny cloning new namespaces", `unshare` "Deny cloning new namespaces for processes", `setns` denied ([Docker › Seccomp](https://docs.docker.com/engine/security/seccomp/)). Playwright's answer is its own profile, "a default Docker seccomp profile with extra user namespace cloning permissions", and a separate user ([Playwright › Docker](https://playwright.dev/docs/docker)); Puppeteer's is `--cap-add=SYS_ADMIN` ([Puppeteer › Troubleshooting](https://pptr.dev/troubleshooting)). Either is a compose change, against zero-config, and Synology's Container Manager writes the package's compose itself (ADR 0057). Synology documents nothing about seccomp or user namespaces in Container Manager.
- So under a default install **Chromium will most likely run without its sandbox** (`--no-sandbox`), which Puppeteer calls "strongly discouraged" unless "you absolutely trust the content you open", and Playwright says its image "is not recommended to… visit untrusted websites". X0 checks what's true on Docker Desktop and on the DS1520+ rather than assuming; if the namespace sandbox works on a host, highsea uses it.

Without the sandbox, a flaw in Chromium's renderer would run code as the user Chromium runs as, in the server's container. So the containment below is what stands between a hostile page and the owner's data, and it's layered.

### The user it runs as ([answer 6](#the-owners-answers))

- **Decided: its own user, `highsea-browser`,** with no access to `/config` (the database, the server's key, sealed secrets) or `/data`. The image already keeps a file-capability helper for the VPN (`setpriv-caps`, ADR 0042); a second copy with `cap_setuid` and `cap_setgid` in its permitted set starts Chromium as that user. Docker's default capabilities include `SETUID` and `SETGID` ([Docker › Runtime privilege and Linux capabilities](https://docs.docker.com/engine/containers/run/#runtime-privilege-and-linux-capabilities)), so it works both where the entrypoint drops to the PUID user and where the Synology package starts the container as its own user, with no compose change. X0 confirms it on the NAS. `/config` and the database files are made `0700`/`0600` for the server's user, which X1 checks at start and repairs.
- The browser's profile is a fresh folder in a tmpfs or `/tmp`, owned by `highsea-browser`, removed when the browser stops. No extensions, no downloads (`Browser.setDownloadBehavior` deny), no saved passwords, no service workers kept.
- Where the helper can't switch user (a host that drops `SETUID`), the browser doesn't start and A9 says why; it never falls back to running as the server's user ([answer 6](#the-owners-answers)).

### Its network

- **Every connection the browser makes goes through a proxy inside the server** (`--proxy-server`, [Chromium › Proxy support](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)), with `<-loopback>` in the bypass list, because Chromium otherwise sends `localhost`, `127.0.0.1/8`, `169.254/16` and `[::1]` around any proxy (the same page).
- **The proxy allows only** the indexer's own host and the hosts the challenge loads from (from the markers' list), on ports 443 and 80. It resolves names itself and refuses any address that's loopback, private (RFC 1918), link-local, CGNAT, unique-local or the server's own, so a page can't reach the owner's router, NAS or other devices, and a name that resolves to a LAN address is refused too. Everything refused is logged by host.
- **It goes out the same way as the engine's searches:** through the tunnel's address when indexers go through the VPN (ADR 0042), so the clearance is earned from the address that uses it, and the browser never leaks the owner's home address when the VPN is meant to hide it. While the VPN is down it refuses, as the engine does.
- **UDP is closed:** `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, so WebRTC can't go around the proxy or reveal local addresses. QUIC is off for the same reason.
- Chrome 142's Local Network Access asks permission before a public page reaches the local network ([chromestatus](https://chromestatus.com/feature/5152728072060928)), but nothing documents how it behaves under automation, so highsea doesn't rely on it; the proxy denies.
- The DevTools protocol runs over a pipe (`--remote-debugging-pipe`, [content_switches.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/content/public/common/content_switches.cc)), never a port, so nothing else in the container or on the network can drive the browser.

### Its lifetime and what it's given

- It starts only for a challenge on an indexer the owner enabled, opens only that indexer's address, and stops after 5 idle minutes; killed with its process group after 60 seconds on any solve, and reaped by `tini`.
- Only the solve's page runs; highsea reads cookies (`Storage.getCookies`) and the user agent (`Browser.getVersion`) and runs no script of its own in the page.
- **Kept current:** Chromium is the image's most exposed package, so each release takes Debian's latest `chromium`, and the release notes say which version shipped. A stale browser is the real risk between releases, so a release is cut when Debian ships a Chromium security update ([answer 6](#the-owners-answers)).

## Which indexers it would unlock, and what it wouldn't

From the brief's eight and the [re-check](#the-sites-checked-again-on-2026-11-30). Whether each passes is X0's and X2's to find; the managed challenge is what they showed on 2026-11-30.

| Site | Focus | Challenged on | Also needs | Note |
| --- | --- | --- | --- | --- |
| 1337x.to | General | Everything | F3's details-page step: its search lists no magnet, each release's page has it | X0's site. Knaben's API already reaches much of 1337x's listing ([Knaben API](https://knaben.org/api/v2)) |
| extratorrent.st | General | Everything | Likely F3 | Left out (HT-139): a copy of a site closed in 2017 |
| kickass.torrentbay.st | General | Everything | Likely F3 | Left out (HT-139): a copy of a site closed in 2016 |
| torrentkitty.cam | General (DHT) | Everything | To read | |
| btmulu.live | General (DHT) | Everything | To read | Left out (HT-139): no categories; its trending searches include sexual material involving children |
| uindex.org | General | Search | To read | |
| damag.net | General | Search | To read | `Crawl-delay: 1`. Left out (HT-139): a DHT index with no categories |
| bt.etree.org | Live concert recordings | Everything | To read | Music, for D; its `robots.txt` disallows every robot |
| tokyotosho.info | Anime | Search | — | Waits for anime's part like Nyaa |
| bt4gprx.com | General (DHT) | Search | To read | Left out (HT-139): its categories are kinds of file, so adult video is filed as Video |

**From the wider lists:** `bun run catalog:watch --dry --all` on 2026-11-30 found 583 names in Prowlarr's list, 588 in Jackett's and 8 in qBittorrent's plugins; highsea lacks 590, many of them private trackers. The lists give names only, not which sites are public or challenged, so they can't say how many this unlocks without a request to each. The 23 public sites probed on 2026-11-30 split about evenly: **challenged** (the eight, tokyotosho, bt4g, EZTV's site search) and **not challenged** (LimeTorrents, Torlock, TorrentDownloads, TheRARBG, apibay, kickasstorrents.to, dmhy, Mikan, bangumi.moe, acg.rip, rutor, Nyaa). The second group needs no solver at all, only F3's HTML gaps for most of them, which is why F3 comes between X0 and X1 ([answer 12](#the-owners-answers)).

**What it won't unlock:**

- A site whose challenge Cloudflare makes interactive for highsea's browser, or that puts hCaptcha, reCAPTCHA or an interactive Turnstile in front of its search (anirena.com showed a Turnstile on 2026-11-30, its mode unknown).
- A block (error 1020, "Access denied"): that's a refusal, not a challenge.
- A site that needs a sign-in (part G).
- DDoS-Guard's or another service's own challenge, until it's needed.
- Any site, for as long as Cloudflare's detection is ahead of the solver's last fix.

## Checking it

- **No network in tests.** X1's tests run against a fake challenge server inside the test: a page that answers 403 with `cf-mitigated: challenge` and a small script that sets a cookie and reloads, a Turnstile-like frame to click, a block page, a loop. They prove the detection, the wait, the clearance's storage and reuse, the limits, the proxy's refusals (a page that tries `192.168.1.1`, `127.0.0.1` and a name that resolves to a LAN address) and the user switch. Tests that need Chromium skip without it and say so, as the ffmpeg tests do; CI's Linux runners install it.
- **The image's end-to-end run** gains a step: a search against the fixtures service's fake challenge, solved inside the image.
- **The real sites** only by hand from the owner's connection: X0's script, then `catalog:verify` with the solver for each challenged definition, weekly from the Mac. On the Mac the check runs the solver in the image (`docker run`), since the Mac's own browser isn't the one servers use.

## ADRs

- **New: 0071, passing browser challenges** (X1): a browser highsea runs itself (Debian's Chromium, the DevTools protocol over a pipe, headed under Xvfb or headless as X0 found); the clearance per origin and egress, sealed; the two ways to search; the limits; the containment (its own user, the proxy, no UDP, no port); the markers as data; and why not (b), (c) or a bridge, with the solvers' evidence.
- **0033, a dated section** (X2): engine 1.6's `challenge` field, and the catalog's rule changed from "left out" to "listed when highsea passes it".
- **0034, a dated section** (X1, X2): the `challenges` kind in the signed catalog; `catalog:verify` through the solver, run in the image.
- **0035, a dated section** (X1): the `challenge` failure kind, a captcha failing at once, a failed solve backing off, a solve counted against the rate limit.
- **0003, a dated section** (X1): Chromium and Xvfb in the runtime stage, their size on each architecture, `/dev/shm`.
- **0042, a dated section** (X1): the browser leaves through the same way as indexer searches, the VPN's when they go through it.
- **0069, a dated section** (X2): the weekly check covers challenged definitions, and a markers fix is a catalog-only publish.
- **0057**, nothing new: X1 keeps zero-config, which 0071 says.

## Risks

- **Cloudflare wins for a while.** Its detection retrains often and calls automated browsers unsupported. A site can work for months and then not, for every highsea at once. The weekly check sees it within a week, the markers fix travels in a day, but a disguise fix needs a release and sometimes there won't be one quickly. A9's words stay honest meanwhile.
- **The clearance doesn't carry to the engine's `fetch`.** Then every search of that site runs in the browser: slower, and the browser runs more on the NAS. X0 finds out first.
- **No sandbox.** The containment is a separate user, a proxy and a short life, not Chromium's own sandbox. A Chromium flaw between Debian's fix and highsea's next release is the exposure. The owner weighed it and took this containment ([answer 6](#the-owners-answers)).
- **Memory on the NAS.** A solve during a transcode on a Celeron with 8 GB may be felt. X0 and X3 measure; the browser stops when idle.
- **Image size.** About 400 MB more for every owner, needed or not. Reported, not gated (ADR 0003).
- **Upkeep.** Chromium's updates, the markers, the disguise: a few fixes a year by the projects' record, more than any other indexer work. The owner's rule is features over upkeep; this is a feature that brings upkeep with it.

## Open questions for the owner

1. **Which browser?**
   - **Recommended:** Debian trixie's `chromium` from the image's own apt: both architectures, Debian's security updates with each image, what FlareSolverr ships.
   - Or: Chrome for Testing, Google's build, closer to real Chrome (which Patchright and nodriver prefer), arm64 since 153; highsea fetches, pins and updates it itself.
   - Or: Camoufox (Firefox, MPL-2.0); a rarer identity, not in Debian, a ten-month gap in 2025.
2. **Headed on a virtual display, or headless?**
   - **Recommended:** decide in X0 on 1337x, starting with headed under Xvfb as FlareSolverr does (its code says headless is detected), and keep headless only if it passes as often; Xvfb's size is measured there.
   - Or: headless only (new headless, `HeadlessChrome` removed from the user agent with its client hints kept), lighter and without Xvfb, more often detected by the projects' record.
3. **What drives the browser?**
   - **Recommended:** highsea's own few commands over the DevTools protocol through a pipe: launch, open the page, watch for the markers, click, read cookies and the user agent. No dependency, and none of the `Runtime.enable` leaks Patchright patches out of Playwright.
   - Or: Patchright for Node (Apache-2.0), a maintained patched Playwright; a large dependency that tracks Playwright's releases.
   - Or: port FlareSolverr's loop (MIT) closely; its detection is proven, but it's Python over Selenium, so little carries over beyond its lists.
4. **Bundled, or fetched on first use?**
   - **Recommended:** in the image for every install: zero-config and updated with each release, about 400 MB more.
   - Or: fetched into `/config` at the first challenge (Chrome for Testing's zip): smaller for owners who never need it, but highsea verifies and updates the download, and the image still carries its libraries.
   - Or: a second image tag with the browser: two images, and an owner must choose.
5. **When does it run?**
   - **Recommended:** started at a challenge, kept 5 minutes after its last solve, then stopped.
   - Or: kept running while any challenged indexer is enabled: faster searches, a few hundred MB held all the time on the NAS.
   - Or: started and stopped for each solve: lightest, but a search that meets three challenged sites starts it three times.
6. **How is it contained?**
   - **Recommended:** its own user with no access to `/config` or `/data` (through a capability helper like the VPN's), the proxy that allows only the indexer and the challenge's hosts and refuses every local address, no UDP, the protocol over a pipe, a fresh profile, a 5-minute life; Chromium's sandbox used where the host allows it and not required, since requiring it means a compose change. If the user switch isn't possible on a host, the browser doesn't start. A new release when Debian ships a Chromium security fix.
   - Or: require the sandbox (Playwright's seccomp profile in the compose file and the package): stronger, but it breaks zero-config and depends on Container Manager accepting it.
   - Or: the same containment without the separate user: simpler, but a renderer flaw would reach the database and the server's key.
7. **Can the owner turn it off?**
   - **Recommended:** on by default, with one switch in Settings › Indexers ("Pass browser checks", with a line saying what it does), for an owner who'd rather not run a browser on a small NAS. Turned off, challenged indexers say so in A9 (needs the settings page's approval as a small change to a locked screen).
   - Or: no switch; it's simply part of how indexers work.
   - Or: off by default; against "it just works".
8. **What does A9 show?**
   - **Recommended:** words only, in the health line and the catalog card's line, as [written above](#what-the-admin-shows-x2-question-8): a check that failed backs off, a captcha that needs a person fails at once, the card says the site uses a browser check. No layout change.
   - Or: a "Browser check" badge beside Beta and Broken, prototyped and approved first.
9. **Where are clearances kept?**
   - **Recommended:** in the database, sealed, per site and way out, so a restart doesn't solve again.
   - Or: in memory only: nothing on disk, but every restart and update solves again for each challenged site.
10. **How does the engine use a clearance?**
    - **Recommended:** the engine's own `fetch` with the cookie, the browser's user agent and Chrome's header order; where a site challenges that again, the browser fetches that site's searches itself, decided per site and kept with the clearance. X0 shows which holds for 1337x.
    - Or: always the browser: one path, surest to pass, but the browser runs for every search of a challenged site.
    - Or: a browser-like TLS client (curl-impersonate) for the engine: closer to Chrome without the browser, but a native library per architecture and a project with a thin maintenance record.
11. **Where do the challenge's markers live?**
    - **Recommended:** a signed `challenges` kind in the catalog, so a Cloudflare change is fixed with a catalog-only publish within a day.
    - Or: in code: simpler, but every fix needs an app release and the owner's word for it.
12. **In what order?**
    - **Recommended:** X0 now, since it's small and decides whether the rest holds; then the upkeep plan's F3 details-page step (1337x and most challenged sites need it, and it also opens the non-challenged HTML sites, LimeTorrents, Torlock, TorrentDownloads, TheRARBG); then X1 to X3.
    - Or: F3's HTML sites first and this after: more indexers sooner with no browser, the solver later.
    - Or: X0 to X3 straight through, with only sites that need no details page in X2's first batch.
13. **Which sites first, after X0?**
    - **Recommended:** 1337x, TorrentKitty and uindex on Beta in X2's first batch, then the rest of the eight in later batches of two to four, each verified weekly; bt.etree.org with music (D); tokyotosho with anime's part.
    - Or: all eight at once on Beta: more sooner, more for the weekly check to watch.

## The owner's changes

## The owner's answers

On 2026-11-30 the owner took every recommendation for questions 1 to 13 except question 8.

1. **Browser:** Debian's `chromium` from the image's own apt.
2. **Headed or headless:** decided in X0 on 1337x, starting headed under Xvfb as FlareSolverr does; headless kept only if it passes as often.
3. **Driver:** highsea's own few commands over the DevTools protocol through a pipe; no dependency.
4. **Bundled** in the image for every install.
5. **When it runs:** started at a challenge, kept 5 minutes after its last solve, then stopped.
6. **Containment:** its own user with no access to `/config` or `/data`, the proxy that allows only the indexer and the challenge's hosts and refuses every local address, no UDP, the protocol over a pipe, a fresh profile, a 5-minute life; Chromium's sandbox used where the host allows it and not required. If the user switch isn't possible on a host, the browser doesn't start; a release is cut when Debian ships a Chromium security fix.
7. **Off switch:** on by default, with one switch in Settings › Indexers ("Pass browser checks"). This answer approves that small change to the locked settings screen.
8. **Changed by the owner:** a "Browser check" badge beside Beta and Broken in A9, not words only. It's prototyped and approved by the owner first, so X2 gains a prototype step and its own gate before the badge is built ([What the admin shows](#what-the-admin-shows-x2-answer-8)).
9. **Clearances:** in the database, sealed, per site and way out.
10. **Using a clearance:** the engine's own `fetch` with the cookie, the browser's user agent and Chrome's header order; where a site challenges that again, the browser fetches that site's searches, decided per site.
11. **Markers:** a signed `challenges` kind in the catalog.
12. **Order:** X0 now, then the upkeep plan's F3 details-page step, then X1 to X3.
13. **First sites:** 1337x, TorrentKitty and uindex first on Beta, then the rest in batches of two to four.
