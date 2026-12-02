# The indexer catalog

Declarative indexer definitions (ADR 0007, ADR 0033), released on their own schedule and signed (ADR 0034).

- `definitions/`: YAML definitions, one per file, shipped on both channels.
- `beta/`: definitions shipped on the beta channel only. A file here replaces the stable one with the same id.
- `logos/`: SVG or PNG logos named by the definitions.
- `CHANGES.md`: one heading per catalog version, newest first. The newest heading is the version being built.
- `SOURCES.md`: where each definition comes from, and its licence.
- `verified.json`: when each definition was last checked against its real site, and whether it worked. `bun run catalog:verify` writes it; don't edit it by hand.
- `stages.json`: each definition's status (working, broken or retired, with a note for owners) and the counts the weekly rules read, and `starters`, the only definitions setup may check by default. `bun run catalog:check` keeps it; a note may be edited, and a status set to broken by hand when the NAS and a report agree.
- `watch.json`: the file names in other projects' indexer lists, from `bun run catalog:watch`, names only.
- `candidates.yml`: every site considered for the catalog, in it or not, kept by hand (below).

`bun run catalog:build` validates every definition, then writes both channels to `dist/catalog/`, signed with the development key. `bun run catalog:build --seed` also refreshes the seed snapshot the server ships with (`packages/catalog/seed/`). Publishing to a static host is written but switched off until the owner says to publish.

`bun run catalog:verify [id…]` checks each public definition against its real site, from your own machine (ADR 0034, 2026-11-18). For each one it runs the engine's search with the definition's `test` query, the latest releases when the test asks for something else and the site can list them (not one with `latest: false`), and a title search for a word from the first result, then fetches the first release's `.torrent` and parses it, or parses its magnet. A definition whose rows carry neither has the first release's own page read first, as a grab would (engine 1.5's `search.details`), and the report says the page gave it. Nothing is downloaded. It prints a table (working, failing with the reason, a challenge page, skipped) and records the date in `verified.json`; `--dry` leaves the file alone. A definition that needs an account or settings is skipped, and so is one whose site shows a browser check (`challenge`, engine 1.6) unless the run has the server's solver: `--image <name>` runs the check in a container of that image, through the solver and the image's Chromium, and is how such a definition is checked. It exits with 1 when any definition fails or meets a challenge, so you notice. It isn't a test and CI doesn't run it: it needs the network, and many public sites turn away datacentre addresses.

## Upkeep (ADR 0069)

- **Weekly:** `bun run catalog:check` runs `catalog:verify` on every definition, then applies the rules: a `beta/` definition moves to `definitions/` after a week and two passing checks with no open report; two failing checks in a row mark one broken, with a note; one pass recovers it; 30 days broken is reported as due for retirement. Each change of status gets a new `CHANGES.md` version, and the seed is refreshed. It prints what changed and commits nothing. `--image <name>` checks the definitions behind a browser check through the solver in that image (as `catalog:verify --image`); without it they're skipped and keep their stage. `--github` also reads open reports and keeps the "Catalog check" issue up to date with your own `gh`. `bun run catalog:check schedule [--image <name>]` installs it as a launchd job on your Mac (Mondays at 09:00, run on wake if the Mac was asleep), `unschedule` removes it. Its log is `~/Library/Logs/highsea-catalog-check.log`.
- **Retiring:** `bun run catalog:check retire <id> --note "The site closed."` removes the definition's files and keeps its note in the catalog for 6 months.
- **Publishing a fix:** add a newer heading to `CHANGES.md`, merge to `next`, then run **Catalog release** (`catalog-release.yml`) from `next` and approve the `release` environment. Tick dry run to build and sign without publishing.
- **Monthly:** `bun run catalog:watch` lists the names other projects' lists carry, new and gone since last month, and which of highsea's they carry. A new name is a hint, never a definition: write one only from the site's own documentation or pages.

## The candidates file

`candidates.yml` is the one list of every site considered, with where it stands and why (the upkeep plan's part B). It's a record for the maintainer: the build never reads it, so it never reaches a bundle. Each entry has an `id` (the definition's, when there is one), a `name` and a `status`, and only the other fields the records give: `links` (where it answered, newest first), `rung` (`api`, `rss`, `html` or `none`), `documentation`, `focus`, `protection` (what sits in front of it), `terms` (what it asks of clients), `checked` (when the entry was last looked at), `reason`, `waitsOn` and `notes`.

| Status | Means |
| --- | --- |
| `in-catalog` | its definition is in `definitions/` |
| `beta` | its definition is in `beta/` only |
| `candidate` | seen answering, not yet examined |
| `held` | waits on someone's word or a later part: needs `reason` and `waitsOn` |
| `rejected` | left out: needs `reason` |
| `gone` | closed, parked or not answering: needs `reason`, that day's result |

When a definition is added, moved to stable or retired, change its entry in the same pull request: `bun run test` fails while a definition has no entry on its own channel, an `in-catalog` or `beta` entry has no definition, or an entry's first address isn't its definition's. The schema is `candidateSchema` in `packages/catalog/src/candidates.ts`. `bun run catalog:watch` reads it and lists the names it already has apart from the ones highsea lacks. Write only what the site's own pages, the checks or the records show; never copy from another project's definitions or lists beyond a site's name.

## Issue forms

The repository's issue forms are in `.github/ISSUE_TEMPLATE/`: **An indexer isn't working** (`indexer-broken.yml`), **Suggest an indexer** (`indexer-suggest.yml`) and **A site moved or shut down** (`indexer-moved.yml`), beside a general bug report and feature idea. The admin's **Report a problem** link (plan part C) opens the first one filled in through URL query parameters ([GitHub: creating an issue from a URL query](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query)), one per field id. The ids are stable; change one only together with the link.

| Id | Field | Value to send |
| --- | --- | --- |
| `indexer` | Which indexer | the catalog id, such as `yts` |
| `indexer-version` | Indexer version | the definition's version |
| `catalog-version` | Catalog version | such as `2026.11.19.2` |
| `kind` | What happens (dropdown) | exactly one of `No results`, `An error`, `A challenge page`, `Wrong sizes or dates`, `Grabs fail`, `Something else` |
| `details` | Details | the failure's text, such as `Timed out` |
| `since` | Since when | a date |
| `highsea-version` | highsea version | the server's version |
| `channel` | Catalog channel (dropdown) | `Stable` or `Beta` |
| `vpn`, `vpn-country`, `test-result` | VPN, its exit country, what Test says | leave for the owner to fill in |

Example (template, template name, then the parameters; values are URL-encoded):

```
https://github.com/<owner>/<repository>/issues/new?template=indexer-broken.yml&indexer=yts&indexer-version=3&catalog-version=2026.11.19.2&kind=No%20results&details=Timed%20out&highsea-version=0.4.5&channel=Stable
```

Send no address, setting or search term. Checkboxes can't be filled this way. The labels the forms apply are `catalog`, `indexer`, `broken-indexer`, `indexer-suggestion`, `indexer-moved`, `bug` and `enhancement`.
