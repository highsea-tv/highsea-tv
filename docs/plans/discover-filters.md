# Plan: Discover's Sort and Filters, built for real

- **Status:** scoped on 2026-12-02 (HT-151), waiting for the owner's answers. Nothing is built.
- **Asked for by the owner on 2026-12-02:** the real build of the prototype they approved in HT-150 ([PR #154](https://github.com/highsea-tv/highsea-tv/pull/154), commit 419a12fe), for films and shows.
- **Gate:** two parts, F1 and F2 ([below](#the-parts-and-their-size)); the owner reviews each before the next starts.
- **Parent plan:** [phase-5-real-use.md](phase-5-real-use.md); [phase-3-server.md](phase-3-server.md)'s standing rules apply.

## Read first

1. PR #154's body: the prototype's judgement calls, its table of what TMDB can answer, and the owner's answers of 2026-12-01.
2. The prototype: `packages/admin/src/discover-filters.tsx` (the page, the filter model in `passes` and `sorted`, `sortInForce`), `packages/ui/src/native/filters.tsx` (the library's `FilterPanel`, `FilterSection`, `FilterGroup`, `RangeField`, `PeoplePicker`, `ActiveFilters`), `design/prototypes/test/discover-filters.test.tsx`. Open it with `bun run prototypes`, flow **A4f**.
3. The live Discover: `packages/admin/src/discover.tsx`, `discover-shows.tsx`, `discover-grid.tsx`, `discover-pages.ts`; the server's `apps/server/src/api/metadata.ts` (films), `apps/server/src/api/shows.ts` and `packages/media/src/shows/admin.ts` (`discover`), `apps/server/src/api/media-views.ts` (the library's state joined).
4. `packages/metadata/src/tmdb/discover.ts` (HT-148's named query: every filter a field, the sort always sent), `tmdb/api.ts`, `tmdb/client.ts` (concurrency 4, retries on 429), `service.ts` (`discover`, and the weekly `/3/certification/movie/list`), `recording.ts` (`DATED_PARAMS`, `keyUrl`).
5. The contract: `packages/api-contract/src/metadata.ts` (`DISCOVER_LISTS`, `DISCOVER_FACETS`, `DiscoverMovie`, `DiscoverPerson`, `DiscoverPage`), `movies.ts` and `series.ts` (the two `discover` routes, `DiscoverSeries`).
6. Specs: [movies.md › Discover (A4)](../product/movies.md#discover-a4), [shows.md](../product/shows.md) (its Discover line), [admin-shell.md](../product/admin-shell.md) (tabs in the address, the palette's On TMDB). ADRs [0014](../adr/0014-universal-media-pages.md) (one page per title), [0029](../adr/0029-external-services.md) (external services, recordings), [0030](../adr/0030-metadata-cache.md) (the metadata cache).
7. TMDB's documentation, cited throughout: [Discover › Movie](https://developer.themoviedb.org/reference/discover-movie), [Discover › TV](https://developer.themoviedb.org/reference/discover-tv), [Trending movies](https://developer.themoviedb.org/reference/trending-movies), [Search › Person](https://developer.themoviedb.org/reference/search-person), [Popularity & Trending](https://developer.themoviedb.org/docs/popularity-and-trending), [Rate limiting](https://developer.themoviedb.org/docs/rate-limiting), [Daily ID exports](https://developer.themoviedb.org/docs/daily-id-exports), [Movie release dates](https://developer.themoviedb.org/reference/movie-release-dates).

## Goal

Discover in the admin is the prototype, served for real. Films and shows each have one **Sort** (Trending, Popular, Top rated, Newest, Oldest, Title) and a **Filters** panel on the right; the server asks TMDB's Discover with the sort and the filters as parameters, a page at a time as the grid scrolls today, and joins the library's state on our side. Trending is TMDB's trending list while no filter is on. The people picker searches TMDB's people. The tabs and the prototype-only routes are gone, and an old `?list=` address still lands on the same titles. Nothing in the contract is served by the mock alone.

## Out of scope

- **Filters on a search.** Decided (the owner's answer 1 of 2026-12-01): while a query is typed, Sort and the filters step back.
- **Cast and crew for shows.** Decided (answer 4): films only.
- **The phone, TV and web clients.** Discover is the admin's; the clients' Search keeps its `discover` section ([client-search.md](../product/client-search.md)) unchanged.
- **Import lists.** `packages/lists` reads `metadata.discover.list('popular' | 'top-rated' | 'upcoming' | 'now-playing')`; those service calls stay as they are. Only the HTTP route's `list` parameter changes.
- **Watch providers, keywords, companies.** TMDB's Discover can do them (`with_watch_providers`, `with_keywords`, `with_companies`), but the prototype doesn't show them. A later follow-up if the owner wants them.
- **Anime's own filters.** Anime gets its own part later (the owner's direction); nothing here is shaped for it.

## Where things stand

- **The live Discover** (`discover.tsx`, `discover-shows.tsx`) shows tabs: films Trending, Popular, Now playing, Upcoming and Available; shows Trending and Available. The tab is `?list=`, the query `?q=`, both through `useAddressParam`. The grid is the libraries' windowed one, reading TMDB's next page as it draws its last row (`useDiscoverPages`, HT-115).
- **The server** answers `GET /api/v1/discover/movies?list=&query=&page=` and `GET /api/v1/discover/shows?…` with `DiscoverPage` / `DiscoverSeriesPage`: one TMDB page per answer, `page` passed straight to TMDB (1–500), the library's state joined per result (`libraryState`, HT-146).
- **The metadata service** already speaks TMDB's Discover (HT-148): `MovieDiscover` and `ShowDiscover` in `tmdb/discover.ts` name the sort and three filters (`with_release_type`, `release_date.lte` with `region`; `first_air_date.lte`), so a filter is a field and its parameter, not a new query. The weekly certification list is stored in settings. Discover's pages aren't cached; each answer is TMDB's.
- **The prototype** (HT-150) reads up to 25 pages of the trending list and filters and sorts on the client, from fields drafted on the results and served only by the mock: `originalLanguage`, `people` (`DiscoverPerson`), `certification` on `DiscoverMovie`; `originalLanguage`, `voteCount`, `status` on `DiscoverSeries`. `openapi.json` carries them; the server neither sends nor reads them.
- **The library parts** in `packages/ui/src/native/filters.tsx` are built and used only by the prototype. `admin.discoverFilters.panel` (288) is the one measure added.

## The parts, and their size

The work is medium: one new query shape in the metadata service, two routes changed, three small new routes, the mock's answers, then two screens redrawn from parts that exist. Two gated parts:

- **F1, the server and the contract.** The new query parameters on both Discover routes, the mapping to TMDB, the library-state filter, the option lists and the people search, the cache, the mock, the replays, the SDK and the tests. The drafted facets go. The live screens keep working on the new parameters (the tabs send their equivalent sort and filters), so F1 ships alone.
- **F2, the live screens.** `discover.tsx` and `discover-shows.tsx` redrawn as the prototype on the real routes; the prototype's page becomes the live one, the prototype-only routes folded into `/discover`; old addresses rewritten; the spec, the guide and its screenshots; the sweeps.

Each part's checks are in [Checking it](#checking-it).

## Progress

Nothing yet.

## The query (F1)

Both routes take the same names the prototype keeps in its address, so the admin passes its address through unchanged.

| Parameter | Values | Films | Shows |
|---|---|---|---|
| `query` | text | TMDB's search, everything else ignored (decided) | the same |
| `sort` | `trending` (default), `popular`, `rating`, `newest`, `oldest`, `title` | see [Sort](#sort-f1) | the same |
| `have` | `not-added`, `missing`, `downloading`, `in-library`, several | [ours](#the-librarys-state-f1-question-1) | ours |
| `release` | films `cinemas`, `upcoming`, `home`; shows `aired`, `unaired` | [one value](#release-windows-f1-question-2) | either or both |
| `from`, `to` | years | `primary_release_date.gte/lte` | `first_air_date.gte/lte` |
| `rating` | `3`, `3.5`, `4`, `4.5` (stars) | `vote_average.gte` ×2 | the same |
| `genre` | TMDB genre ids, several | `with_genres`, joined with `\|` | the same |
| `people` | TMDB person ids, several | `with_people`, joined with `,` (all of them, decided) | refused |
| `runtime` | `short`, `feature`, `long` | [one range](#runtime-f1-question-3) | refused |
| `lang` | ISO 639-1, one | `with_original_language` | the same |
| `age` | a certification of the server's region | [`certification.lte`](#age-rating-f1-question-4) | refused |
| `status` | `returning`, `ended` | refused | [`with_status`](#status-and-network-f1-questions-5-and-6) |
| `network` | a TMDB network id, one | refused | `with_networks` |
| `page` | the next page to read | see [Paging](#paging-f1) | the same |

"Refused" means the route answers 400 `invalid` when a kind's parameter is sent for a kind that hasn't it, so the admin's rule (a filter the kind hasn't narrows nothing and shows no chip, judgement call 11 of HT-150) is kept by the client, and the server never narrows unseen.

The service gains the fields on `MovieDiscover` and `ShowDiscover` (`tmdb/discover.ts`), one per parameter as HT-148 set out, and `movieDiscoverQuery` / `showDiscoverQuery` write them. The contract's parameters are parsed into those types in `apps/server` (films) and `packages/media/src/shows/admin.ts` (shows); nothing else learns TMDB's names.

**Within a section, any value matches; across sections, all must** (HT-150's judgement call 4), and TMDB says how: "Comma's are treated like an `AND` query while pipe's are treated like an `OR`" ([Discover › Movie, AND/OR logic](https://developer.themoviedb.org/reference/discover-movie#andor-logic)). So genres are joined with `|`; people with `,` (the owner's answer 2). Where TMDB documents no comma or pipe, the parameter takes one value:

| Section | What TMDB takes | So |
|---|---|---|
| Genre | `with_genres`: "can be a comma (`AND`) or pipe (`OR`) separated query" | several, any |
| Cast and crew | `with_people`: the same | several, all (decided) |
| Original language | `with_original_language`: a string, no comma or pipe documented | one, as the prototype's select already is |
| Network | `with_networks`: `int32`, no comma or pipe documented ([Discover › TV](https://developer.themoviedb.org/reference/discover-tv)) | one, as the prototype's select already is |
| Status | `with_status`: "possible values are: [0, 1, 2, 3, 4, 5], can be a comma (`AND`) or pipe (`OR`) separated query" | several, any |
| Release type | `with_release_type`: comma or pipe | used inside one window, never across windows ([below](#release-windows-f1-question-2)) |
| Age rating | `certification`, `certification.gte`, `certification.lte`, "use in conjunction with `region`"; no comma or pipe documented | one bound ([below](#age-rating-f1-question-4)) |
| Runtime | `with_runtime.gte`, `with_runtime.lte`: one range | one range ([below](#runtime-f1-question-3)) |

### Sort (F1)

| Sort | Films (`/discover/movie` `sort_by`) | Shows (`/discover/tv` `sort_by`) |
|---|---|---|
| Trending, no filter on | `/3/trending/movie/week` (today's list; "no filters and no sort") | `/3/trending/tv/week` |
| Trending, a filter on | Popular, said under the chips (decided, answer 3) | the same |
| Popular | `popularity.desc` | `popularity.desc` |
| Top rated | `vote_average.desc` with `vote_count.gte` ([question 7](#open-questions-for-the-owner)) | the same |
| Newest | `primary_release_date.desc`, bounded by today ([question 8](#open-questions-for-the-owner)) | `first_air_date.desc`, the same |
| Oldest | `primary_release_date.asc` | `first_air_date.asc` |
| Title | `title.asc` | `name.asc` |

- **Popular is TMDB's popularity**, not the vote count the prototype used (its judgement call 6, made because the mock's results carried no popularity). TMDB calls popularity "a 'lifetime' popularity score" built from the day's votes, views, favourites and watchlist adds, the release date (films) or next and last episode (shows), total votes and the previous day's score, "calculated quite differently than trending", whose windows "are much shorter (daily, weekly)" ([Popularity & Trending](https://developer.themoviedb.org/docs/popularity-and-trending)). This is a change real data forces, listed for F2's report, not a question.
- **The Trending-to-Popular switch is the server's as well as the client's.** The route answers `sort=trending` with any filter by Popular and says so in the answer (`sortInForce: 'popular'`), so the note under the chips reads the server's word rather than guessing. The address still keeps only the person's own choice (decided).
- **"Any filter" includes the library's state.** The owner's answer 3 says a filter turns Trending to Popular; In your library is a filter in the panel, so it does too, though it alone could be applied to the trending list. Noted, not reopened.

### Rating (F1)

Our results carry a rating out of 5 (`stars`, TMDB's `vote_average` halved). The chips stay out of 5 and the server doubles them: 3+ is `vote_average.gte=6`, 3.5+ is 7, 4+ is 8, 4.5+ is 9. A rating filter alone lets a film with one 10-star vote through, so the filter sends a minimum vote count too ([question 7](#open-questions-for-the-owner)). TMDB documents `vote_count.gte` on both endpoints but recommends no figure.

### Release windows (F1, question 2)

The prototype's windows are the mock's stand-ins: In cinemas is "released within 45 days", At home "after that", Coming soon "not released yet", all from the primary date (HT-150's judgement call 5). TMDB can do better with the region's own dates: "If you specify the region parameter, the regional release date will be used instead of the primary release date. The date returned will be the first date based on your query (ie. if a `with_release_type` is specified)" ([Discover › Movie, Advanced filtering](https://developer.themoviedb.org/reference/discover-movie#advanced-filtering)). The release types are those of [Movie release dates](https://developer.themoviedb.org/reference/movie-release-dates): 1 Premiere, 2 Theatrical (limited), 3 Theatrical, 4 Digital, 5 Physical, 6 TV.

| Window | Parameters, with `region` the server's | What differs from the prototype |
|---|---|---|
| **At home** | `with_release_type=4\|5`, `release_date.lte=today` | HT-148's Available exactly: the region's digital or physical date, not 45 days after the primary date |
| **In cinemas** | `with_release_type=3\|2`, `release_date.gte=today−45 days`, `release_date.lte=today` | the region's theatrical date in the last 45 days. TMDB can't say "not yet at home" (there's no `without_release_type`), so a film out digitally within 45 days of its cinema date is in both windows. Order `3\|2` so the wide release's date counts, as the docs' note on `2\|3` against `3\|2` says |
| **Coming soon** | `with_release_type=3\|2\|4\|5`, `release_date.gte=tomorrow` | any first release in the region after today, not just an unreleased primary date |
| **Aired** (shows) | `first_air_date.lte=today` | the first episode's date, not "first aired by this year" |
| **Not aired yet** (shows) | `first_air_date.gte=tomorrow`, with `include_null_first_air_dates=true` | shows TMDB has no date for count as not aired yet |

**One window at a time for films.** Each window is its own query (its own types and date bounds), and TMDB's pipe works within a parameter, never across them, so "In cinemas or At home" can't be one request. Merging two of TMDB's paged lists in one sort order on our side is possible but costly and gives pages that don't line up. The recommendation is that Release takes one value for films, like the language select; shows keep both checkboxes, since both together is simply no filter ([question 2](#open-questions-for-the-owner)).

Shows' Aired and a To year both write `first_air_date.lte`: the server sends the earlier of the two. The same for Not aired yet and a From year with `.gte`.

### Runtime (F1, question 3)

TMDB takes one range (`with_runtime.gte`, `with_runtime.lte`). The prototype's chips are several at once: Short (under 40 minutes), Feature (40 to 120) and Long (over 120). Picks that touch make one range (Short and Feature is up to 120); Short and Long don't touch and can't be asked. The recommendation is that Runtime takes one value ([question 3](#open-questions-for-the-owner)).

### Age rating (F1, question 4)

TMDB's `certification`, `certification.gte` and `certification.lte` are "use[d] in conjunction with `region`", and `certification_country` "in conjunction with the `certification`, `certification.gte` and `certification.lte` filters" ([Discover › Movie](https://developer.themoviedb.org/reference/discover-movie)). No comma or pipe is documented for them, so several ratings at once (the prototype's chips) can't be asked. What can is "up to": `certification.lte` with `certification_country` set to the server's region, the ratings listed in order from the weekly `/3/certification/movie/list` the service already keeps (its `order`). Smart collections' certification rule already has `atMost` ([collections.ts](../../packages/api-contract/src/collections.ts)), so the idea isn't new to the owner. The prototype's US-only `AGE_ORDER` goes; the region's own list replaces it ([question 4](#open-questions-for-the-owner)).

Shows have no age rating in TMDB's Discover; the prototype already leaves it out for shows.

### Status and network (F1, questions 5 and 6)

- **Status.** The reference lists `with_status` values 0 to 5 without naming them. Their names (0 Returning Series, 1 Planned, 2 In Production, 3 Ended, 4 Cancelled, 5 Pilot) appear only in TMDB's forum, in a user's request to put them in the docs ([TMDB talk, 2022](https://www.themoviedb.org/talk/6385ca96fb8346007c4880eb)), and another thread doubts one of them ([TMDB talk, 2024](https://www.themoviedb.org/talk/6685c10585e1cbe90c4a5fe0)). The owner's rule is documentation first, so this is [question 5](#open-questions-for-the-owner): Returning would be `0|1|2` and Ended `3|4`, held by a recording that shows a known show of each kind, or the filter goes.
- **Network.** TMDB has no API that lists networks: there's `/network/{id}` for one, and the daily export `tv_network_ids_MM_DD_YYYY.json.gz` with every id and name, "available for 3 months" and published daily ([Daily ID exports](https://developer.themoviedb.org/docs/daily-id-exports)). It's thousands of networks, too many for the prototype's select. [Question 6](#open-questions-for-the-owner) asks where the list comes from.

## The library's state (F1, question 1)

TMDB knows nothing of our library, so Not added, Missing, Downloading and In library are ours. Two ways to answer them, and what each does to paging:

- **Filter each TMDB page on our side and read on.** The server asks TMDB's page, joins the library's state as it does now, keeps the matches, and reads TMDB's next page until it has a page's worth (20) or has read 5 pages in this answer, then answers with what it has and where to read on. Right for **Not added**: most of TMDB's titles aren't in a library, so pages stay nearly full. Wrong for **In library**, **Missing** and **Downloading** alone: a library of 1,360 films is a sliver of the 760,000 films in the reference's example answer for `/discover/movie`, so most reads find nothing, and the grid scrolls through many empty reads before reaching an older film the owner has.
- **Answer added titles from our own database.** Every added title is a row of ours with its TMDB id, and the cache holds its TMDB facts (genres, rating, votes, dates, language, runtime, certification, credits; ADR 0030). With only added states picked, the server lists those rows, applies the other filters to the cached facts and sorts by the same Sort (popularity as last fetched), complete and in one read, with no TMDB call.

**The recommendation is both:** read on with TMDB whenever Not added is among the picks, and answer from our own database when only added states are picked. Mixed picks (Not added and Missing) go the TMDB way, so a missing film shows where TMDB's order puts it. The cached facts may be a day or a week old (the cache's refresh); that's stated in a code comment and nowhere in the UI.

What thin pages mean for the grid: an answer may carry fewer than 20, or none with more to read. `DiscoverGrid` asks for more only when its last row draws, which an empty answer never does. So the answer carries `more` (there's further to read), and when an answer adds nothing and `more` is true, `useDiscoverPages` asks again at once, up to a bound (4 answers, so 20 TMDB pages), then shows "Looked through {n} titles, none matched yet" with **Keep looking**. That line is new copy for the owner's review in F2.

## Paging (F1)

Today `page` is TMDB's page, and the answer's `page`, `totalPages` and `totalResults` are TMDB's. With reading on, one answer can span several of TMDB's pages, so:

- the request's `page` is still TMDB's page to read first (1–500, as the contract takes it);
- the answer gains `nextPage` (TMDB's next page to read, or null at the end) and `more` (whether `nextPage` is null), and `useDiscoverPages` asks for `nextPage` rather than `page + 1`;
- `totalResults` stays TMDB's figure for TMDB's answers; with the library-state filter on, it's left out of what the page shows (it counts titles before our filter). From our own database it's exact.

The answer's `items` are de-duplicated against the pages before, as now (TMDB's lists move while they're read).

## The option lists and the people search (F1)

| List | Where it comes from | Kept |
|---|---|---|
| Genres | `/3/genre/movie/list` and `/3/genre/tv/list`, in the metadata language. The service maps genre ids to names today from fixed tables (`GENRES` in `map.ts`, `TV_GENRES` in `map-shows.ts`); the lists come from TMDB so new genres and translated names appear | weekly in settings, as the certification list is |
| Languages | `/3/configuration/languages` (ISO 639-1 with English names); the admin names them in its own language with `Intl.DisplayNames`, as the prototype's `names` does | weekly in settings |
| Age ratings | `/3/certification/movie/list`, the server's region, in TMDB's `order` | already weekly (`service.ts`) |
| Networks | [question 6](#open-questions-for-the-owner) | |
| People | `/3/search/person` as you type in Cast and crew | not kept |

Three small routes, each `staff` like Discover's own: `GET /api/v1/discover/movies/options` and `/discover/shows/options` (the genres, languages, and age ratings or networks for that kind, in one answer, so the panel draws from one read) and `GET /api/v1/discover/people?query=` (TMDB's person search, first page, 20 people).

**The people picker's line under a name changes.** The prototype says how many of the loaded titles a person is in. TMDB's person search answers each person's `known_for_department` and `known_for`, up to three titles ([Search › Person](https://developer.themoviedb.org/reference/search-person)), and no count of titles. The recommendation is "Acting · Forrest Gump, Toy Story" ([question 9](#open-questions-for-the-owner)). `include_adult=false` is sent, as everywhere.

Genre ids, not names, go in the address and to the route (`genre=878,28`), so a link survives a change of metadata language. The prototype matched names without case because the mock had two spellings (its judgement call 7); that goes.

## Caching and rate limits (F1)

TMDB's limits "sit somewhere in the 40 requests per second range" and it asks clients to "respect the `429`" ([Rate limiting](https://developer.themoviedb.org/docs/rate-limiting)). The adapter already keeps 4 requests in flight and retries a 429 after `Retry-After` or with backoff (`tmdb/client.ts`, ADR 0029). What the new calls add:

- **Reading on** asks up to 5 of TMDB's pages per answer, one after another, so at most 5 requests as the grid reaches its end, and 20 before Keep looking. Well inside the limit, and the adapter's queue keeps them in order.
- **A short cache of Discover's answers.** Today a page is TMDB's every time, and the live topics (`movies.updated`) re-read the pages shown, so a library change re-asks TMDB for every page on screen. The service keeps TMDB's raw Discover, trending and search pages in memory for 10 minutes, keyed by the request's canonical URL (the recordings' `canonicalUrl`), at most 200 pages. The library's state is joined after the cache, so In library still flips at once. Nothing is written to the database: ADR 0030's cache is keyed by TMDB id and holds titles, not lists. A dated section to ADR 0030 says so.
- **The people search** is asked from the deferred input (React's `useDeferredValue`, as Discover's own search) and only from two characters, so typing a name costs a few requests.
- **The option lists** are read weekly, three or four requests a week.

## The contract and the SDK (F1)

- **The two `discover` routes** take the parameters [above](#the-query-f1) in place of `list`, and answer `DiscoverPage` / `DiscoverSeriesPage` with `nextPage`, `more` and `sortInForce` added. Their descriptions say what each filter does and which kind refuses it.
- **`list` goes,** and with it `DISCOVER_LISTS` and `DISCOVER_SHOW_LISTS` from the contract (`packages/metadata`'s own `DiscoverList` stays for import lists). The owner is the only user and the admin is the only caller, so the route doesn't keep `list` for a release; F1's admin sends the new parameters for its tabs, and F2 rewrites old addresses in the browser ([below](#old-addresses-f2)). `apps/server/scripts/smoke.ts` asks `?list=popular` today and moves to `?sort=popular` ([question 10](#open-questions-for-the-owner)).
- **The drafted facets all go:** `DISCOVER_FACETS` (`originalLanguage`), `people` and `certification` on `DiscoverMovie`, `originalLanguage`, `voteCount` and `status` on `DiscoverSeries`. Each was there so the prototype could filter on the client; TMDB filters now. `DiscoverPerson` stays, reshaped as the people search's result (`id`, `name`, `photo`, `department`, `knownFor: string[]`). `DiscoverMovie.voteCount` isn't drafted and stays.
- **New:** `DiscoverOptions` (genres as `{ id, name }`, languages, age ratings or networks) and `DiscoverPeople`.
- `bun run openapi` in `apps/server`; the SDK's `movies.discover`, `series.discover` and the new calls follow from the contract.

## The mock (F1)

The mock answers the new parameters itself, so the prototypes and the admin's tests run on the real routes' shape. HT-150's client-side filter (`passes`, `sorted`) moves into `packages/mock` as the mock's way of answering, reading the mock's own data: the languages, people, age ratings and statuses it already holds become the mock's internal fields, not the contract's. The mock pages its answers 20 at a time, with `nextPage` and `more`, so thin pages and Keep looking can be shown in the prototypes. It answers the options and the people search from the same data.

## The replays and tests (F1)

- **Recordings** (`HIGHSEA_TMDB_REPLAY=1`, ADR 0029): new ones for each filter's TMDB request, the genre and language lists, and a person search, made with `record:tmdb`. `DATED_PARAMS` gains `release_date.gte` and `first_air_date.gte`; `keyUrl` stands a dated value as `today` only when it **is** a day relative to now (today, tomorrow, 45 days back), so a year's bound (`first_air_date.lte=2010-12-31`) keeps its own key. This collision is new: Aired and a year both write `first_air_date.lte`.
- **`packages/metadata`:** each filter and sort to its exact TMDB parameters (`discover.test.ts`); the release windows with their dates on a fixed clock; the pipe and comma joins; the read-on bound; the 10-minute cache (a second read within it asks TMDB nothing, after it asks again).
- **`apps/server` and `packages/media`:** the routes over the replays, the library's state joined, the added-only path from the database, a kind's refused parameter answering 400, Trending turning to Popular with `sortInForce`, `nextPage` and `more`.
- **`packages/mock`:** the mock's answers for each filter (the prototype's 14 tests' cases, moved).
- No network in any test, as always.

## The live screens (F2)

- **`discover.tsx` and `discover-shows.tsx` become the prototype's page,** drawing from the real routes. `discover-filters.tsx`'s page component is the one both draw (`MovieResult`, `ShowResult` and `FindKind`'s `base` are already shared); its client-side filtering, `PAGES_READ` and the 45-day constant go, since the server answers. What stays on the client: the address (`useAddressParam` for every filter, as built), the chips and the count, the Trending note (from `sortInForce`), the panel's remembered state, the sheet on a compact window.
- **The panel's controls follow the answers:** Release (films) and Runtime as one choice if questions 2 and 3 go as recommended, Age rating as "up to", the people picker's new line, the options from the new routes.
- **The routes:** `/discover` and `/discover/shows` are the page; the prototype-only `/discover-filters` and `/discover-filters/shows` go from `design/prototypes` (`shared.tsx`, `flows.ts`, `routes.tsx`), and flow A4f folds into A4. `DISCOVER_FILTERS` goes.
- **Tests:** `design/prototypes/test/discover-filters.test.tsx` becomes the live page's test over the mock (the panel, the chips, Clear all, the empty state, the search stepping back, the note, the remembered panel, axe), plus thin pages and Keep looking, and an old address rewritten.

### Old addresses (F2)

An address with `?list=` is rewritten in place (history replaced, so Back doesn't loop) to the same titles:

| Old | New |
|---|---|
| `/discover` (no list), `?list=trending` | `/discover` |
| `?list=popular` | `?sort=popular` |
| `?list=now-playing` | `?release=cinemas` |
| `?list=upcoming` | `?release=upcoming` |
| `?list=available` | `?release=home` |
| `/discover/shows?list=available` | `/discover/shows?release=aired` |

`?q=` is kept as it is. Links into Discover elsewhere (the palette's Add a movie, the dashboard) use no `list` today; F2 checks again.

## The spec, the guide and the ADRs (F2, with F1's ADR)

- **The spec:** [movies.md › Discover (A4)](../product/movies.md#discover-a4) and [shows.md](../product/shows.md) (its Discover line) describe Sort, the panel and its sections, the chips, the narrow sheet, the Trending note and Keep looking, in place of the tabs. The tab line in [admin-shell.md](../product/admin-shell.md) about Discover's Shows stays (Shows is still a segment).
- **The guide:** `apps/docs/content/movies/discover.mdx` describes the tabs and a Show more that HT-115 removed; F2 rewrites it with the `guide` skill (Sort, the Filters panel, Keep looking) and retakes its screenshots. `movies/index.mdx` names Discover only in passing; it's read and left unless it names the tabs.
- **ADRs:** a new ADR, 0072, in F1: Discover's sort and filters asked of TMDB's Discover, the library's state ours (read on, or our own database), the one-value sections, the release windows on the region's dates, and the facets withdrawn. Dated sections to 0029 (the recordings' relative-day keys) and 0030 (a short in-memory cache of list pages, never written).

## Checking it

**F1:** `bun run test` scoped to `packages/metadata`, `packages/media`, `packages/mock`, `packages/api-contract`, `apps/server`; `bun run typecheck`; Biome on the touched files; `bun run openapi` and its diff; `bun run one-place`; `bun run smoke` (it asks Discover). One read of the NAS's Discover after release is the real check of reading on with the owner's library, noted in the plan's Progress.

**F2:** the admin's tests and the prototypes' (`bun run test` scoped to `packages/admin`, `design/prototypes`); typecheck; Biome; `bun run one-place`; the web sweep of the admin's Discover pages (`scripts/sweeps`, pages.ts), films and shows, wide and compact; screenshots for the PR and the guide's; axe through the tests.

## Risks

- **Status codes rest on a forum post.** If the owner keeps Status, a wrong mapping shows the wrong shows with nothing to say so. The recording test pins it, but TMDB could change it unannounced.
- **In cinemas overlaps At home.** TMDB can't exclude a release type, so a film out digitally within 45 days of its cinema date shows in both. Stated in the spec.
- **Reading on costs requests on thin filters.** A Not added filter over a list the owner has mostly added (say, a director's films) reads on to Keep looking. The bounds (5 pages an answer, 4 answers) keep it to 20 requests before a person decides.
- **Our database's answer for added titles is as fresh as the cache.** Popularity, ratings and votes from the last refresh. Fine for sorting one's own library; noted in the code.
- **Coming soon includes everything TMDB has dated.** Announced films with far-off dates sort first under Oldest's reverse; Newest bounded by today ([question 8](#open-questions-for-the-owner)) keeps them out of the default reading.

## Open questions for the owner

1. **In your library: how does it page?**
   - **Recommended:** Not added (alone or with others) reads TMDB's pages and filters each on our side, reading on up to 5 pages an answer; only added states (Missing, Downloading, In library) answer from our own database, complete and in one read.
   - Or: always TMDB's pages, filtered and read on: one way, but In library alone scrolls through many empty reads before reaching an older film.
   - Or: drop the added states from Discover and keep only Not added: simplest; the libraries already filter by state.
2. **Release for films: one window at a time?**
   - **Recommended:** one value (any, In cinemas, Coming soon, At home), since each is its own TMDB query; shows keep Aired and Not aired yet as two checkboxes.
   - Or: several, by asking TMDB once per window and merging in Sort's order on our side: as prototyped, at two or three times the requests and with uneven pages.
3. **Runtime: one choice?**
   - **Recommended:** one value (any, Short, Feature, Long), since TMDB takes one range.
   - Or: keep several, sending the span from the shortest to the longest picked: Short and Long would then include Feature, which reads wrong.
   - Or: From and To in minutes, like the years: exact, and one more pair of fields.
4. **Age rating: "up to" rather than several?**
   - **Recommended:** one rating, "up to" (`certification.lte`), from the server's region's list in its order.
   - Or: one exact rating (`certification`): closer to a chip, less useful ("PG-13" alone hides PG).
   - Or: drop it.
5. **Status for shows: keep it on codes from TMDB's forum?**
   - **Recommended:** keep it, Returning as `0|1|2` and Ended as `3|4`, the source cited in the ADR and pinned by a recording of one show of each kind.
   - Or: drop Status until TMDB's reference names the codes.
6. **Network for shows: where does the list come from?**
   - **Recommended:** the networks the server already knows, from the library's shows and the shows in the metadata cache, most shows first; no new download. A network none of them has can't be picked.
   - Or: TMDB's daily network export, read weekly into the database, with the select turned into a search like Cast and crew: every network, a weekly download and a changed control.
   - Or: drop Network.
7. **The fewest votes for Top rated and a rating filter?**
   - **Recommended:** 200 votes when sorting by Top rated, 50 when a rating filter is on; a title with fewer isn't shown under either.
   - Or: one figure for both (100): simpler, and either too strict for the rating filter on older films or too loose for Top rated.
   - Or: none: TMDB's raw order, led by titles with a handful of 10-star votes.
8. **Newest: only what's out?**
   - **Recommended:** Newest lists titles released (or first aired) by today, unless Coming soon or Not aired yet is picked; said in the spec, not on the page.
   - Or: everything, so Newest opens on films announced for years ahead.
9. **The people picker's line under a name?**
   - **Recommended:** the department and up to three known titles ("Acting · Forrest Gump, Toy Story"), TMDB's `known_for`.
   - Or: the department alone.
   - Or: the count of titles, by asking each match's credits: one more request per person shown, about eight per keystroke.
10. **Today's `list` parameter?**
    - **Recommended:** removed from the API in F1, the admin sending sort and filters, and old `?list=` addresses rewritten in the browser in F2.
    - Or: kept on the API for one release as an alias of the new parameters: kinder to a script that calls it, though none but the smoke test does.
11. **Two parts, or one?**
    - **Recommended:** F1 (the server and contract) then F2 (the screens), each reviewed.
    - Or: one part: one review, a larger one, and the server's answers first seen through the screens.

## The owner's changes

## The owner's answers
