# 0071. Passing browser checks: a browser highsea runs itself, contained, used only at a challenge

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Many public torrent sites put Cloudflare's managed challenge in front of their search ([the plan](../plans/indexer-challenges.md) › The sites). Until now the engine reported it ("The site showed a Cloudflare challenge page", ADR 0035, 2026-11-19) and backed off, so those sites couldn't be used at all. Prowlarr and Jackett answer with FlareSolverr, a separate app; highsea replaces apps rather than bridging to them, so the owner chose a solver of highsea's own (the plan's answers of 2026-11-30, 1 to 13).

X0 (HT-129, the plan's Progress) proved it on 1337x.to from Docker Desktop: a headed Chromium under Xvfb that highsea starts passed the managed challenge in about 8 s with one click at the Turnstile's frame; headless failed every time. The clearance, the `cf_clearance` cookie, is bound to the address and the user agent, and lasted about 4 hours (the site's Challenge Passage, [Cloudflare › Challenge Passage](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/challenge-passage/)). With only that cookie and the browser's user agent, the engine's own `fetch` searched the site. Chromium's namespace sandbox doesn't start under Docker's default seccomp profile.

## Decision

**The browser.** Debian's `chromium` and `xvfb` from the image's own apt, in the runtime stage only (ADR 0003, 2026-12-01). Not pinned: each image build takes trixie's current Chromium, which Debian's security team updates ([Debian security](https://www.debian.org/security/)), and a Chromium security fix is a reason to cut a release (answer 6). It runs headed on Xvfb's virtual display (`-displayfd`, no TCP or Unix listener), as FlareSolverr does, because headless failed in X0.

**The driver.** highsea's own handful of DevTools commands (`Target`, `Page`, `Network`, `DOM`, `Input`, `Storage`, `Browser`) over `--remote-debugging-pipe`, NUL-framed JSON on fds 3 and 4 ([content_switches.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/content/public/common/content_switches.cc)), never a port, so nothing else in the container can drive it. No dependency, and no `Runtime` domain: highsea runs no script in the page. `packages/indexers/src/challenge/` holds it: `cdp.ts`, `browser.ts` (the launcher), `solve.ts`, `proxy.ts`, `solver.ts`, `fetch.ts` and `detect.ts`.

**When it runs.** Only when a search or grab meets a challenge on an indexer the owner enabled. One browser for the server, started on demand and stopped after 5 idle minutes; one solve at a time, killed after 60 seconds. At most one solve per site every 10 minutes, so a site that has started asking for a person isn't tried every search; a solve counts as one request against the indexer's rate limit (ADR 0035). Two searches that meet the same site's challenge at once share one solve.

**What it detects.** The markers come from the signed catalog's `challenges` kind (ADR 0034, 2026-12-01), never from code, so a fix to them reaches servers as a catalog-only publish (ADR 0069). `challengeOf` (`detect.ts`, moved from `scripts/catalog-verify.ts` into the engine) tells three things apart, in this order: a block (Cloudflare's error 1020, a refusal, never solved), a captcha (hCaptcha, reCAPTCHA or an interactive Turnstile, which waits for a person, never solved), and a challenge page (by `cf-mitigated: challenge`, [Detect a Challenge Page response](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/), or by its title together with its script or element). A solve passes when the clearance cookie is set and the page is no longer the challenge, twice in a row.

**Two ways to search** (answer 10). The engine's own request goes first, always: highsea never starts the browser for a site that shows no challenge. Once a solve has passed, the engine sends the clearance's cookie with the browser's user agent and the browser's other navigation headers in Chrome's order (the engine's own values kept where it set them). If the site challenges that again straight after a solve, that site's GET searches go through the browser itself from then on (the second way), until its clearance is dropped. A POST never goes through the browser; it fails.

**The clearance.** Kept in the database (`indexer_clearances`), sealed with the server's key like indexer secrets, per origin and egress, so a restart doesn't solve again. It's a credential for that site from this address: never logged, never in the API, and dropped when the egress changes. The solver re-solves on a challenge, never on a timer: the cookie's year-long `Expires` says nothing.

**The containment** (answer 6), because the browser runs pages highsea doesn't trust:

- **Its own user, `highsea-browser`,** with no home, no shell and no groups, started through `setpriv-browser`, a copy of setpriv with `cap_setuid,cap_setgid+ep` that clears the inheritable and ambient sets, so nothing the server holds reaches the browser. Its mode (0705, root and `highsea-browser`'s group) keeps the browser's own user from running it. Docker's default capabilities include SETUID and SETGID ([Docker › Runtime privilege](https://docs.docker.com/engine/containers/run/#runtime-privilege-and-linux-capabilities)), so it works where the entrypoint drops to PUID and where the Synology package starts the container as its own user. Where the helper can't switch user, the browser doesn't start and highsea says why; it never falls back to the server's user.
- **`/config` is the server's alone:** at each start the server makes `/config` 0700 and the key and database files 0600 (`packages/runtime/src/config-guard.ts`), logging what it closed. `/data` can't be closed to `highsea-browser` without changing the owner's media permissions, which highsea doesn't own (ADR 0063); the proxy and the short life stand in front of it.
- **Chromium's sandbox where the host allows it, `--no-sandbox` where it doesn't.** The solver tries the sandbox first and remembers what started. Under Docker's default seccomp profile the namespace sandbox can't start (`clone`, `unshare` and `setns` denied, [Docker › Seccomp](https://docs.docker.com/engine/security/seccomp/)); Playwright's and Puppeteer's answers (a seccomp profile of their own, `SYS_ADMIN`) are compose changes, against zero-config (ADR 0057).
- **A proxy inside the server** for every connection (`--proxy-server`, with `<-loopback>` in the bypass list, [Chromium › Proxy support](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)). It allows only the indexer's own host and the markers' hosts, on 80 and 443; it resolves names itself and refuses loopback, RFC 1918, link-local, CGNAT, unique-local, multicast and the server's own addresses (and IPv4 embedded in IPv6), refusing a name if any of its answers is local, then connects to the address it checked. Refusals are logged once per host, never with a path.
- **The same way out as indexer searches** (ADR 0042, 2026-12-01): through the tunnel's address and resolvers when indexers go through the VPN, so a clearance is earned from the address that uses it. While that VPN is down, the browser waits as the searches do.
- **No UDP or QUIC:** `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` and `--disable-quic`.
- **A fresh profile** in `/tmp`, owned by `highsea-browser`, removed when the browser stops; downloads denied (`Browser.setDownloadBehavior`). Stopping kills every process of `highsea-browser` through the helper (`kill -KILL -1` as that user), and `tini` reaps them.
- Also `--disable-blink-features=AutomationControlled` (FlareSolverr's), `--disable-dev-shm-usage` (as Debian's own wrapper passes under 3.8 GB of `/dev/shm`), and the image's language.

**Failures** (ADR 0035, 2026-12-01): a new kind, `challenge`, with `IndexerError.challenge` saying which (`page`, `captcha` or `block`). A captcha fails at once, as a refused credential does; a block and a page the solver couldn't pass back off on the usual schedule.

**Not here (X2 and X3):** the Settings switch ("Pass browser checks", answer 7), A9's badge (answer 8), engine 1.6's `challenge` field and the challenged definitions, and the NAS.

## Why not the others

- **A bridge to FlareSolverr or Byparr:** another app to install and keep running, which highsea exists to replace ([replace, not integrate](../plans/indexer-challenges.md#what-our-own-solver-can-honestly-be)).
- **Playwright or Puppeteer:** a large dependency and its own browser download for a dozen commands; the pipe and the protocol are documented and small.
- **Headless:** failed on 1337x in X0, twice.
- **Solving in TLS and HTTP alone, without a browser:** the challenge runs Cloudflare's scripts; nothing short of a browser passes it for long.
- **Running the browser as the server's user:** a renderer flaw would reach the database and the server's key.

## Consequences

- Sites behind a managed challenge become usable once X2 lists them, at the cost of about 8 s per solve (the browser answers its pipe within 0.2 s of starting), a few solves a day per site, and about 570 MB of memory at a solve's peak, 200 MB while it idles for 5 minutes (X0's measures).
- The image grows by Chromium, Xvfb and their libraries for every owner (ADR 0003, 2026-12-01, with the size measured).
- Without Chromium's sandbox, a renderer flaw between Debian's fix and highsea's next release would run as `highsea-browser`, behind the proxy, for at most a few minutes. That's the exposure the owner weighed (answer 6).
- Upkeep: Cloudflare changes a few times a year. The markers travel in the catalog; a change to the clicks' mechanism or the browser's disguise needs a release.
- Tests use a fake site and a fake browser process speaking the same protocol over the same pipe (`packages/indexers/test/fake/challenge/`); no network and no Chromium. The image's end-to-end run solves the fixtures' fake challenge with the real Chromium inside the image.
