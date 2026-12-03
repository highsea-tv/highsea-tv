# 0033. Indexer definitions: highsea's own declarative format, written by us

- **Status:** Accepted
- **Date:** 2026-10-20
- **Amended:** 2026-10-20, the package is `@highsea/schemas/indexers`, first written as `@highsea/indexer-schema` ([ADR 0036](0036-domain-packages-with-subpath-exports.md))

## Context
Checkpoint 5 brings indexers ([phase-3-checkpoint-5.md](../plans/phase-3-checkpoint-5.md)). ADR 0007 already decided that definitions are declarative data in a signed catalog, released apart from the server. Two things were still open: what the format is, and where the definitions come from.

The roadmap assumed highsea would reuse Prowlarr's or Jackett's Cardigann definitions. Checked on 2026-10-20:
- [Prowlarr/Indexers](https://github.com/Prowlarr/Indexers) has no licence file, so its definitions can't be copied;
- [Jackett](https://github.com/Jackett/Jackett) is GPL-2.0, which the roadmap already rules out of an AGPL-3.0 project, and many of Prowlarr's definitions began as Jackett's.

The owner chose to write our own (checkpoint 5, answer 1).

## Decision
- **highsea's own format** (`@highsea/schemas/indexers`). It is shaped by the same needs as Cardigann's but written from our own specification, with no schema or definition copied. One definition is one YAML or JSON document. A zod schema gives its shape and `validateDefinition` adds the checks a shape can't express. A JSON Schema is generated for editors (`z.toJSONSchema`, [zod.dev/json-schema](https://zod.dev/json-schema)).
- **Five kinds:**
  - **`torznab`** and **`newznab`**, the standard APIs, read through `t=caps`, `t=movie` and `t=search` as the [Torznab 1.3 specification](https://torznab.github.io/spec-1.3-draft/torznab/Specification-v1.3.html) and the [Newznab API](https://torznab.github.io/spec-1.3-draft/external/newznab/api.html) describe;
  - **`json`**, an HTTP API with request templates and a field path for each release field;
  - **`html`**, pages read with CSS selectors through cheerio's htmlparser2 build ([cheerio 1.0](https://cheerio.js.org/blog/cheerio-1.0/));
  - **`rss`**, a feed with an optional enclosure and `torznab:attr` fields.

  XML is parsed with fast-xml-parser after its validator, with every value kept as text.
- **What every definition carries:**
  - its identity: id, version, `minEngineVersion`, name, description, privacy, language and categories mapped to the standard Newznab categories;
  - its settings fields, each with "where to find this" help text, plus which ones are secret;
  - the login: none, an API key, a cookie, or a form login with a "signed in" selector;
  - request templates and field mappings;
  - rate-limit hints and a test query;
  - `source` (author and the documentation it was written from) and `license` (an SPDX id).
- **A closed template language** for URLs, query values, headers and composed fields. A template:
  - reads named roots (`.Config`, `.Query`, `.Result`);
  - tests them with `if`/`else`;
  - passes them through a fixed list of filters.

  There are no loops and no function calls, and nothing outside those roots can be named. A definition from a remote catalog can't make the engine do anything it doesn't already do. Requests stay on the definition's own origin (`joinUrl` refuses others) and use the http(s) schemes only.
- **The engine version** is a semver number (`ENGINE_VERSION`, 1.0.0). A definition whose `minEngineVersion` major is higher than the engine's is skipped. Within a major the engine stays backward compatible (ADR 0007).
- **Validation** runs in three places: the catalog pipeline, the server when it loads a definition, and a test over every definition in the repository.
- **Licences:**
  - our definitions are CC0-1.0, and contributions may be MIT;
  - `bun run licenses` refuses any other licence, and any definition without `source` and `license`.
- **What ships first** (answer 1): a generic Torznab definition, which also lets an owner point at an existing Prowlarr or Jackett, a generic RSS feed, and the Internet Archive's documented scrape API.
- **Newznab** is built but has no definitions in the catalog, and search leaves Usenet out until Usenet arrives (answer 2).

## Consequences
- No third-party definition text is in highsea, so the catalog's licence is clear.
- The catalog starts small and grows by contribution. Owners with Prowlarr or Jackett can use all of their indexers at once through the generic Torznab definition.
- A definition can't do more than the engine allows. Supporting a site the format can't describe means adding to the engine and raising its minor version, never a script in a definition.
- An HTML site that changes its layout returns no results, and the engine can't tell that apart from a search that found nothing. A JSON API that changes its shape fails as a parse error.

## 2026-11-19: engine 1.2, sites that take only an id or nothing, a feed's own elements, and anime kept out of automatic grabs (HT-110)

Phase 5's C1 brings the TV and anime sites (part F2 of `docs/plans/indexer-catalog-upkeep.md`). Their own pages describe interfaces the 1.1 format couldn't:

- **EZTV's API** looks a show up by its IMDb id and nothing else: no words, season or episode ([EZTV API](https://eztvx.to/api/)).
- **SubsPlease's and showRSS's feeds** take no search at all; they list the newest releases ([SubsPlease RSS](https://subsplease.org/rss-feeds/), [showRSS](https://showrss.info/browse/all)).
- **Nyaa's and showRSS's feeds** keep seeders, size, info hash and the release's own name in their own namespaced elements (`nyaa:seeders`, `tv:raw_title`), not in Torznab's `torznab:attr` ([RSS 2.0](https://www.rssboard.org/rss-specification), "Extending RSS": a feed may add elements in a namespace).

What the engine does from 1.2.0 (`ENGINE_VERSION`, `packages/schemas/src/indexers/version.ts`):

- **`search.supports` may be empty**, for a site that can't be searched. Validation then requires `latest`, since a site that can neither be searched nor listed has nothing to offer. Searches pass such a site by (`searchable`, `packages/indexers/src/search.ts`); its test and the newest-releases read still use it.
- **Keywords go only to a site whose `supports` lists `q`.** A tier with words is skipped for any other, so EZTV is never sent a title it would ignore and answer with every show.
- **An id alone, for a site that takes an id and no season.** A show's search otherwise sends ids only with `season` (Torznab's tv-search); EZTV gets the IMDb id by itself and the parser picks the episodes out of the show's releases.
- **`search.elements`** (RSS kind) names the item's own element for a release field, read before RSS's element for it: `title`, `guid`, `download`, `magnet`, `infohash`, `details`, `size`, `seeders`, `leechers`, `grabs`, `published`, `imdbId`, `tvdbId` and `category` (mapped through the definition's categories). An enclosure of `length="0"` is read as an unknown size, as a magnet has no file to measure.
- **A film's search and its RSS sync pass by a site with no film category** (`servesFilms`), and a bare test or newest-releases read on such a site keeps every kind, so Nyaa's anime isn't filtered out as not a film.
- **The automatic show search passes by a site that lists only anime** (`onlyAnime`: TV/Anime, 5070, and no other TV or film category; `automatic` on the show search, set by the runtime for Search and its retries). Anime's releases count episodes from the show's start (`- 13`) or by cour, which highsea can't place until anime's own part (absolute numbering and its mapping to TMDB's seasons); the parser reads only those that name their season (`S2 - 07`, `2nd Season - 07`). Interactive search still asks such a site and shows each release with its reasons.

A server on engine 1.1 doesn't load these definitions: the new fields don't validate there, which it logs, and the catalog's notes say they need 1.2.

## 2026-11-30: engine 1.3, anime sites that list films too (HT-131)

Two of the second batch of anime sites list anime films beside their episodes: nekoBT's caps name TV/Anime (5070) and Movies (2000) ([nekoBT Torznab](https://wiki.nekobt.to/technical-details/torznab/)), and Bangumi Moe files each torrent under one of its own tags, of which Movie is one. Under 1.2, a film category made such a site count as a general one: the automatic show search asked it for shows it can't number yet, and its test and newest-releases read kept only film kinds, so they found nothing on a site whose releases are mostly episodes.

What the engine does from 1.3.0:

- **`onlyAnime` ignores film categories.** A site whose one TV category is TV/Anime counts as anime-only whatever films it lists, so the automatic show search passes it by as it does Nyaa. Its films are still searched like any film's (`servesFilms`). A Torznab or Newznab feed is never counted, as its caps, not its definition, say what it serves.
- **A bare test or newest-releases read on an anime-only site keeps every kind**, as it already did on a site with no film category.

The engine reads the definition as before; nothing in the format changed. The two definitions say `minEngineVersion: 1.3.0`, so a 1.2 server leaves them out rather than putting them in the automatic show search.

nekoBT is read as an `rss` definition, not through `generic-torznab`: its server turns down Torznab's `t=movie` (HTTP 400, "unsupported torznab function"; its wiki names the function `movie-search`), which the Torznab kind sends for a film, and answers `t=search` with `q` or `tmdbid`, which the RSS kind's request can send.

## 2026-11-30: engine 1.4, the audio group (HT-132)

The third batch from the owner's list is music, and highsea's standard categories had no audio group: a definition could map only films and TV, and `validateDefinition` turned down any other standard id. The [Newznab API](https://torznab.github.io/spec-1.3-draft/external/newznab/api.html), which the [Torznab 1.3 specification](https://torznab.github.io/spec-1.3-draft/torznab/Specification-v1.3.html) takes its categories from, gives the range 3000–3999 to Audio and lists 3000 Audio, 3010 Audio/MP3, 3020 Audio/Video, 3030 Audio/Audiobook and 3040 Audio/Lossless.

What the engine does from 1.4.0:

- **The audio group is standard:** 3000, 3010, 3020 and 3040 (`AUDIO_CATEGORIES`, `isAudioCategory`). Audio/Audiobook is left out, as books stay unmapped, so a definition can't map one.
- **A site that lists only music** (every category it maps is audio, `onlyMusic`) is passed by in a show's search, as a film's search and RSS sync already pass by a site with no film category (`servesFilms`). Nothing searches for music yet; without this, a music site that takes words would be asked about every episode and answer only music, which the TV filter then drops. A Torznab or Newznab feed is never counted.
- **A film's or show's search is unchanged:** it asks a site for its film or TV ids and keeps only film or TV rows, so a general site's music never reaches a film or a show.

Music search itself isn't decided here: downloading music is a phase of its own after Phase 5 ([phase-5-real-use.md](../plans/phase-5-real-use.md)), and it will choose how an album is searched (Newznab's `t=music` with `artist` and `album`, or words) and judged. The group only lets the catalog say which releases are music, so its definitions are ready for it. Nothing in the database, the API's shape or the admin changed: the catalog's list of an indexer's categories (`GET /api/v1/indexers/catalog`) names them in English from the same table, and no admin screen draws it.

A definition that maps the group says `minEngineVersion: 1.4.0`. An older server doesn't validate it (the standard id is unknown there), logs that, and leaves it out: PandaCD and BT.etree are new, and The Pirate Bay and LimeTorrents (1.1.0) leave a 1.3 server's Beta channel until it updates. Engine 1.3 and 1.4 being taken, the challenge field planned for X2 ([indexer-challenges.md](../plans/indexer-challenges.md)) becomes 1.5; with the details page taking 1.5 (below), it's 1.6.

## 2026-12-01: engine 1.5, a release's own page (HT-134)

Some public sites list releases without a magnet or a `.torrent` link: each release's own page has it. The upkeep plan's F3 ([indexer-catalog-upkeep.md](../plans/indexer-catalog-upkeep.md)) and the challenges plan both wait on reading that page. Torrent Downloads is the first such site in the catalog; kickasstorrents.to and 1337x have the same shape.

What the engine does from 1.5.0:

- **An HTML definition may name the page:** `search.details.fields`, fields read by selector (or by template) over the release's whole page, from the row's `details` link. It may give the ways to fetch a release (`download`, `magnet`, `infohash`) and what judging reads (`size`, `seeders`, `leechers`, `peers`, `grabs`, `files`, `published`, `imdbId`, `tmdbId`), with `_` helpers. The name, guid, category and the page's own address stay the row's. Its templates see the row's `title` and `details` and the page's fields before them. Validation asks for a `details` field on every row (not `optional`), takes a magnet, `.torrent` or hash from the row or the page as enough, and asks for `minEngineVersion: 1.5.0`. Only the html kind has it: a JSON API that needs a second request per release hasn't been met.
- **The page is read at a grab, never during a search.** A search's rows become releases with only the page's link (`toRelease` accepts one when the definition has the step, the link as its guid), and the links a search caches for a grab keep it (`details` beside `download`, `magnet` and `infohash`, in the same JSON column, so no migration; a release cached before 1.5 has none and grabs as before). `fetchGrab` reads the page only when the row has no other way to fetch the release, inside the same `try` as the `.torrent` fetch, so a failure counts against the indexer's health and backs off like one. A search of 50 rows costs one request, as before; reading each row's page would cost 51, against the sites' rate limits. A site whose rows are useless without the page (no name, no size) would need that, and isn't taken.
- **The page's request follows a search's rules** (`readDetails`): the definition's rate limit (`beforeRequest`), the engine's client and headers, its size and time limits (`send`), the cookie or form sign-in a search sends (with the same signed-out check and one retry), the definition's HTML `errors` rules, and a Cloudflare challenge named as one (`checkStatus`, ADR 0035). It stays on the site's own hosts, those of `links` and the address in use: a link, or a redirect, to any other host, or a scheme other than http(s), is refused before anything is sent, so a row can't send highsea or a sign-in cookie elsewhere. Redirects are followed by hand for that (`redirect: "manual"`, the [Fetch standard's redirect mode](https://fetch.spec.whatwg.org/#concept-request-redirect-mode)), at most five. A page that answers but lacks a required field means its layout changed, reported as a parse failure.
- **The page fills gaps:** a value the row read stays; the page's fills only what the row left empty (`withPage`). A row's seeders are fresher than the page's cache, and the row's values were the ones judged.

`catalog:verify` reads the first release's page, as a grab would, and its report says the page gave the magnet or torrent. A definition that names the page says `minEngineVersion: 1.5.0`; an older server's strict schema doesn't know `search.details`, so it doesn't validate the definition, logs that and leaves only it out (ADR 0034). The challenge field planned for X2 moves to 1.6.

Pagination and dates in a site's own format, F3's other two, aren't built: Torrent Downloads lists up to 50 results on one page and gives no date. They wait for a site that needs them.

## 2026-12-01: engine 1.6, a site behind a browser check, and the catalog's rule (HT-137, indexer challenges X2)

From 1.6.0 a definition may say its site asks browsers to pass a check first: `challenge: cloudflare`, the only service for now (`CHALLENGE_SERVICES`, one per file in the catalog's `challenges` kind, ADR 0034). Validation asks for `minEngineVersion: 1.6.0` beside it, so an older server, whose strict schema doesn't know the field, says why it skips the definition rather than failing at its first search.

- **What it changes in the engine: nothing at a search.** The solver ([ADR 0071](0071-passing-browser-checks.md)) meets a challenge on any definition's request, said or not, since a site can put one up at any time. The field is what the admin and the catalog read: the catalog's entry says `browserCheck: true`, and A9 draws the Browser check badge and its line before the first search. An installed indexer's `browserCheck` (solving, cleared, refused, captcha, off) comes from the field or a stored failure, the solver's state for the site's origin and egress, and Settings' **Pass browser checks** (`browserChecks` in the catalog's settings, on by default). The kind of a challenge failure is kept in `indexer_status.challenge` (migration 0033) until a search works again.
- **With the switch off** a request is sent without the browser; a challenge page fails it at once as a `challenge` failure whose words name Settings › General, and a captcha or block page as before. Nothing is launched.
- **The catalog's rule changes.** Until now a site that showed a challenge was left out ([SOURCES.md](../../catalog/indexers/SOURCES.md), step 4). From 1.6 a site behind a Cloudflare challenge page highsea passes is listed, marked with `challenge`, once `catalog:verify --image` says Working through the server's own solver (ADR 0034). A captcha that waits for a person, or a site that refuses highsea outright, still keeps a definition out. 1337x and UIndex are the first, on Beta.

## 2026-12-02: a definition's next address, when one can't be reached (HT-156, the upkeep plan's D)

Public sites move often: on 2026-11-19 `yts.mx` no longer resolved and YTS answered at `yts.pw` ([indexer-catalog-upkeep.md](../plans/indexer-catalog-upkeep.md), "Domain moves and mirrors"). `links` has always held up to ten of a site's addresses, "first is the default", but the engine only used the first (`baseUrlOf`), so a definition whose first address stopped resolving failed outright though it listed others. Nothing in the format changes, so the engine's version doesn't either: every server that takes this definition format reads `links` already.

- **When the next address is tried: only when one can't be reached at all.** The failure's code says so (`unreachableOf`, `packages/indexers/src/http.ts`). Node's fetch rejects with a `TypeError` whose `cause` carries the code ([undici's Errors](https://github.com/nodejs/undici/blob/main/docs/docs/api/Errors.md): "from `error.code` or (for wrapped fetch errors) from `error.cause?.code`"), and node:http, which the VPN's bound fetch speaks, puts it on the error itself. The codes: any failed lookup (its `syscall` is `getaddrinfo`, for `dns.lookup`, or `query*`, for the `dns.Resolver` the VPN's bound fetch asks; and getaddrinfo's `ENOTFOUND` and `EAI_AGAIN`); a refused connection or no route (`ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`; [Node's common system errors](https://nodejs.org/api/errors.html#common-system-errors)), an `AggregateError` with the code included when every address family refuses; a TLS failure (the [X509 certificate codes](https://nodejs.org/api/tls.html#x509-certificate-error-codes), Node's `ERR_TLS_*` and OpenSSL's `ERR_SSL_*`); and a connection that couldn't be made in time, undici's `UND_ERR_CONNECT_TIMEOUT` ("A connection could not be established before the connection timeout elapsed", its `connect.timeout`, 10 seconds unless set).
- **This server's failures, told apart from the site's.** A lookup that answers that the name has no address is the site's: `ENOTFOUND` ("Domain name not found") and `ENODATA` ("DNS server returned an answer with no data"), [Node's dns error codes](https://nodejs.org/api/dns.html#error-codes). Every other failed lookup is the resolver's, so this server's: `ECONNREFUSED` from a lookup is c-ares's "Could not contact DNS servers", and `ETIMEOUT`, `EREFUSED`, `ESERVFAIL` and getaddrinfo's temporary `EAI_AGAIN` say the resolver couldn't or wouldn't answer. A dead resolver was checked to give `ECONNREFUSED` with syscall `queryA` under Node 26.11.1. `EHOSTUNREACH` and `ENETUNREACH` count as this server's too, since it can't tell its own missing route from the site's. These still move on to the next address, which may have another name or route. But when every address failed this server's way, the words say so (`addresses.noneReachedHere`: "This server couldn't look the site up or has no route to it, so check its network, DNS or VPN; the site itself may be fine") and don't say the site may have moved. Node warns that `ENOTFOUND` from `dns.lookup` can also mean the lookup failed in other ways; it's still read as the name's, the likeliest reading.
- **Never on an answer.** An HTTP status of any kind, a Cloudflare challenge, a page that doesn't parse, a reset after connecting (`ECONNRESET`), `ETIMEDOUT` (which Node documents as "a connect or send request" failing, so not only the connection), undici's headers and body timeouts and highsea's own timeout all fail the search as before: a site that's up but failing isn't hidden behind another address, and a slow one isn't asked twice. Nor when anything on the address answered during the try: a later request failing is the site's failure, not a move.
- **The whole search moves.** `runSearch` runs the search at one address, its sign-in and every tier included, and only when that address couldn't be reached starts it again at the next (`overAddresses`, `packages/indexers/src/addresses.ts`). A release's own page (`readDetails`) and its `.torrent` (`fetchGrab` through `fetchRelease`) do the same with the link the search kept, using the same path on each other address in turn (`onEachAddress`). On the link's own address, the link is used exactly as the site gave it, never rebuilt. Each other address gets the parsed link's path below its own address, plus its query and fragment, on that address's origin. So a link lands only on the definition's addresses or its own host, whatever its spelling: a default port written out, a user and password in it, an IDN host, a space. A link on another host has no other address and is fetched as before. A form sign-in for a grab happens at the address being asked, both the first sign-in and the one after a session ran out, so it moves with the download.
- **Credentials follow the address, by design.** On failover, a session cookie, a cookie setting or an API key issued for the first address is sent to the next. That next address is always one of the definition's own `links`, which list only addresses the site itself names (the upkeep plan's rule for mirrors).
- **Which addresses.** A public definition's `links`, in order, repeats dropped (`addressesOf`). A definition with a `baseUrl` (a generic one, whose address the owner typed) has that address alone, whatever its `links` say, and so does a Local one (`/config/definitions`), whose addresses the owner wrote. A definition with one address fails exactly as before: its own error, not the new one.
- **Remembered until the next restart.** The indexers service keeps, in memory, the address each indexer last answered at, and the next search or grab starts there, then the others in the definition's order (`ordered`). No database change: after a restart the site's default is tried first again, so a site that comes back to its first address is used there.
- **What the owner sees.** The log says each address skipped, by host, with its code (`an indexer’s address couldn’t be reached`), and the one that answered (`an indexer answered at another of its addresses`); only hosts are logged, since an address can carry a key. When every address fails, the error, and so the indexer's health reason in A9 (ADR 0035), is `addresses.noneReached` in the indexers' messages: "None of the indexer's 2 addresses could be reached: yts.mx (ENOTFOUND), yts.pw (ECONNREFUSED). The site may be down, or it may have moved." It's an `unavailable` failure, so it backs off on the schedule as before.
- **The wait stays bounded.** An interactive search's existing limit covers every address together: the indexer's 30 seconds (`SEARCH_TIMEOUT_MS`, with HT-142's allowance only while a browser check is passed) race the whole of `runSearch`, so a second address uses what the first left. A name that doesn't resolve or a refused connection fails in milliseconds, and undici's connection timeout gives up on one address after 10 seconds. A grab has no such race. Instead, one clock started at the grab covers its steps, the release's page and then its `.torrent` (`RunContext.since`). `overAddresses` stops moving on once the indexer's 30 seconds have passed on it, and says so (`addresses.outOfTime`). Rate-limit waits count on that clock. After those 30 seconds no other address is tried. A request already under way, or the `.torrent` step's first try at its own link, ends under each request's own limits (undici's 10 s to connect, `timeoutMs` per request), as every grab's requests did before. Unreachable addresses therefore add about 40 seconds at most to a grab: the 30, plus a last connection attempt of up to 10 begun just before they ran out. Without the one clock, each step could add that again.

The Edit dialog's choice of address was built on 2026-12-02 (below). `catalog:verify` passes no addresses, so it checks a definition's first address alone, as before.

## 2026-12-02: the owner's choice of address (HT-174, the upkeep plan's D)

The engine moves past an address it can't reach (above). The owner may now also keep an indexer to one of its definition's addresses, in A9's Edit dialog, as prototyped in HT-164 and approved with the owner's answers of 2026-12-02 ([indexer-catalog-upkeep.md](../plans/indexer-catalog-upkeep.md#part-ds-prototype-the-owners-answers)). The definition format doesn't change, so neither does the engine's version: the choice is the server's, not the definition's.

- **Stored on the indexer.** `indexers.address` (migration `0035_indexer_address`, a nullable text column, so every indexer installed before it is on Automatic). Null is **Automatic**: the first address, then the next when one can't be reached, starting where it last answered, exactly as above. Otherwise it's one of the definition's addresses, used alone.
- **Which definitions offer it** (`choiceOf`, `packages/indexers/src/service.ts`): one from a catalog whose `links` hold more than one address once repeats are dropped (`addressesOf`), with no `baseUrl`. A generic definition's address is a setting the owner typed, and a Local one's addresses are the owner's own, kept to its first; neither has a choice, and neither carries the fields. The catalog sends the list as `CatalogIndexer.addresses`, an installed indexer its `address` and `answeredAt`.
- **Set only in Edit.** `indexers.update` takes `address` (one of the list, or null), refuses another (`invalid`, field `address`), and, when it changes, starts the indexer over as new settings do: health and backoff reset, capabilities dropped, where it answered forgotten. Leaving the field out keeps the choice, which is why the admin sends it only when it changed. A new indexer starts on Automatic; adding takes no address.
- **Used alone, everywhere.** A search, a saved indexer's test and a grab (its page and its `.torrent`) are given the chosen address as their only address, so `overAddresses` never moves on, as for a definition with one address. When it can't be reached at all, the error, and so the health reason, says the fallback is off: `addresses.chosenUnreached` in the indexers' messages, "gannet.example couldn't be reached (ENOTFOUND). It's set to use only this address, so highsea doesn't try its other address. The site may be down, or it may have moved." It doesn't name the Edit dialog (the owner's answer 4). When the failure was this server's own (above), `addresses.chosenUnreachedHere` says to check its network, DNS or VPN instead. An answer of any kind is reported as before.
- **Kept to what the catalog lists.** `reconcile`, which runs at start and on every catalog change, puts an indexer back on Automatic when its definition no longer lists the address it was kept to, resets its health, and logs it by host (`an indexer’s chosen address is gone from its definition, so it’s on Automatic`). A definition gone from the catalog keeps the choice, for when it comes back.
- **Where it answered.** The service's memory of where each indexer last answered (above) is sent as `answeredAt`, so A9 can say "Answering at …" for an indexer on Automatic that answers at another than its first. An add's test answers under the definition's key, so the new indexer takes that address with it.

