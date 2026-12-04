# Media pages and people

- **Platforms:** Admin (`apps/server`), compact and regular windows. The clients' item detail (C4) reuses the metadata layer.
- **Screen:** `packages/admin/src/movie-detail.tsx`, `show-detail.tsx` and `person.tsx`, drawing their sections from `media-sections.tsx`; a movie at `apps/server/app/(admin)/movies/[id]/`, a person at `people/[id]/`.
- **Prototype:** `#/admin/movies/10000` (Sintel, in the library), `#/admin/movies/1003000` (Nanook of the North, not added), `#/admin/movies/11073` (Night of the Living Dead, a collection with parts missing), `#/admin/people/98979075` (Fritz Lang). Since D2 the prototype draws the admin over `@highsea-tv/mock`, whose ids are TMDB-like numbers, so the addresses are the server's shape.
- **Roadmap:** [Phase 2 › A4, A6](../roadmap.md#phase-2-design-prototypes-gate-user-sign-off), [Admin UI routes](../roadmap.md#admin-ui-routes-built-to-match-the-phase-2-prototypes). Decision: [ADR 0014](../adr/0014-universal-media-pages.md). Media model: [ADR 0012](../adr/0012-unified-media-item-model.md).

## Purpose

Every title has one page, whether it's in the library or not. Before adding, the page answers "is this the one, and do I want it?": what it is, who made it, trailers, the collection it belongs to, and what's like it. After adding, the same page also runs it: versions, files, history, interactive search and subtitles. People get pages too, so a director's other films are a click away and each one says whether it's here.

Movies are built in the prototype. Shows, music, books, podcasts and online video are specified below so they plug into the same anatomy; they aren't built in Phase 2.

## Entry points

- **Discover:** every poster opens its page. Library titles open their library page; the rest open the metadata page.
- **Library, dashboard widgets, Activity, ⌘K:** titles link to their page.
- **On a page:** cast and crew open people; collection parts and recommendations open their own pages.
- **People:** each filmography row opens its title's page.

## Addresses

| Page | Address | Notes |
| --- | --- | --- |
| Movie | `/movies/{id}` | |
| Show | `/shows/{id}` | Seasons are a section of the show's page; an episode opens in a sheet over it. |
| Artist, album | `/music/artists/{id}`, `/music/albums/{id}` | A track opens in a sheet over its album. |
| Book | `/books/{id}` | |
| Podcast, channel | `/podcasts/{id}`, `/channels/{id}` | |
| Person | `/people/{id}` | Cast, crew, authors and artists' members. One person, one page, across types. |
| Collection | `/collections/{id}` | The hero (backdrop, logo or name, "3 of 3 in the library", overview; HT-105), then the Collection row its parts show. Not in the prototype, which shows a collection only on its parts' pages (checkpoint 4). |

`{id}` is the title's **id at its metadata provider**, within its type: the TMDB id for movies, shows, collections and people (`/movies/969681` is TMDB's `movie/969681`), never a slug ([ADR 0014, amended 2026-10-20](../adr/0014-universal-media-pages.md#amendment-2026-10-20-addresses-use-the-providers-id)). Any title the provider knows opens at its address, whether the server has seen it before or not, in the library or not. Adding a title creates its library layer; the address stays the same, and the page gains that layer in place. Every way to a title (Discover, the library, the dashboard, people, collections, ⌘K) links to that one address, and two titles with the same name never compete for it.

## Layout

The anatomy every media page shares.

- **Page header:** the title; actions by state (see States).
- **Hero** (films, shows and collections; the owner's change of 2026-11-19, HT-105, in place of the summary card): the clients' treatment, the backdrop full bleed behind the page header and under it, fading into the page ([admin.md › Media pages' hero](../design-language/platforms/admin.md#media-pages-hero)). Over it, low on the left: the logo, or the name when there's no logo; a facts line (year, runtime, certification, genres, rating); the tagline; "Directed by …" (people as links; "Created by" for shows); status badges; the synopsis (65ch); then the library line (path, **Monitored**) once added. No poster, as on the clients. Without a backdrop the words sit on the page under the header.
- **Summary card** (a person's page, an album): the backdrop at 15% behind it; the poster (9rem column in a regular window, stacked in a compact one); a facts line; "By …"; status badges; the synopsis (65ch).
- **Tabs** (line variant):
  - **Overview:** always.
  - **Cast and crew:** always.
  - The type's own sections (Seasons for shows; Albums for artists; Tracks for albums; Editions for books).
  - **Files**, **History**, **Search**, **Subtitles:** once added.
- **Overview:** two columns in a regular window, a main column and a 20rem aside.
  - Main:
    - **In the queue** while it downloads;
    - **Cast**: the top-billed ten as a row of portraits, with **All cast and crew**;
    - **Trailers**: each video's own still, its YouTube thumbnail fetched and served by the server (the movie's backdrop when YouTube has none; HT-184), with their kind and date. TMDB gives no length, so there's none (checkpoint 4);
    - **Collection**: its name, how many parts are here, the parts as posters in release order with **Add {n} missing**;
    - **More like this**: recommendations as posters, each marked if it's in the library.
  - Aside:
    - **In the library** (once added): versions with their profiles, subtitle profile, minimum availability, root folder;
    - **About**: release status and date, original title (when it differs), original language, certification (for the server's region), runtime, budget and box office (when known), studios, and links to TMDB, IMDb and Wikidata.
- **Cast and crew tab:** cast as a grid of portraits (name, then character), in billing order; then crew grouped by TMDB's departments, in its order (Directing, Writing, Production, Sound, Camera, Editing, Art, Costume and make-up, Visual effects, Crew, Lighting; Acting is the cast), each person with their jobs. TMDB has 12 departments, where the prototype had 7 (checkpoint 4).
- **Trailer dialog** (`lg`): a 16:9 player; the video's name, kind and date under it.
- **Rows** are `CarouselRow`s with `flush`, so they line up with the column: one tab stop each, arrows move between items, and paging arrows show on hover. Titles in rows carry an **In library** overlay badge when they're here.

### Person page

- **Page header:** the name.
- **Summary card:** the portrait; known for (Acting, Directing, Writing…); born (date and place) and died (the date: TMDB has no place of death), when known; the biography (65ch), or "TMDB has no biography for {name} yet."
- **Known for:** their best-known titles, by TMDB vote count, as a poster row, once they have three or more (owner's decision, 2026-10-20). By vote count, not rating: a film with three 10/10 votes would otherwise lead.
- **Filmography:** a `TableFrame` with tabs (All, In the library, Not in the library) and a count, and a department filter over the departments they have credits in, of TMDB's 12 (checkpoint 4). One row per title, with every role they had in it. Columns: title (thumbnail and year), role (the character, or the jobs), and library state: **In library** (links to the page) or **Add**. Newest first.

## By media type

Each type keeps the anatomy above and adds its own sections. Only movies are built in Phase 2.

| Type | Metadata | Its own sections | Library layer |
| --- | --- | --- | --- |
| **Movie** | TMDB | Collection, More like this | Versions, files and streams, history, interactive search, subtitles |
| **Show** (and anime) | TVDB, TMDB, TVmaze; TheXEM for scene numbering | **Seasons**: a season picker (Specials last), then the season's episodes as a table: number, title, air date, runtime, status, monitored, file quality. An episode opens a sheet with its synopsis, guest cast, still, files and subtitles. Networks, the next airing, and the show's status (Continuing, Ended) in the summary. | Monitoring per season and per episode, season-pack search, files, history, subtitles |
| **Artist** | MusicBrainz | **Discography** grouped by release type (Albums, EPs, Singles, Live, Compilations), each with its library state; members and their instruments as people; similar artists | Monitored release types, files, history |
| **Album** | MusicBrainz, Cover Art Archive | **Tracks**: disc and number, title, length, credits (writers, producers, featured artists), quality (FLAC 24/96, MP3 320), status; the release group's editions; lyrics | Album monitoring, the chosen edition, files with tags and AcoustID matches, history |
| **Book, audiobook** | Open Library, Google Books, Audible | **Editions** (format, publisher, pages or narrated length, language); the series with its order; the author as a person; chapters for audiobooks | Wanted formats, files, history |
| **Podcast** | The feed | **Episodes**: date, title, length, played, file | Auto-download rules, retention |
| **Online video** | yt-dlp | **Videos**: upload date, title, length, file | Channel rules (keep the last N, a date range), files |

## States

- **Not in the library:**
  - Header: **Add movie**, which opens the add dialog; once added, the same page at the same address gains the library layer.
  - Summary: a "Not in the library" badge; the release date ("Released 1 June 1922" or "Releases 6 November 2026") in place of the library line.
  - Tabs: Overview and Cast and crew only.
- **In the library:** as [movies.md › Movie detail](movies.md#movie-detail-a6), plus the metadata layer: Search, Interactive search and More in the header; the status badge and quality tags; every tab.
- **Not released:** the release line says "Releases {date}"; Trailers usually has a teaser only.
- **Loading:** a poster and text skeleton for the summary; each row shows poster skeletons; the filmography shows row skeletons.
- **Empty sections are left out,** with two exceptions that say so: Cast and crew ("TMDB doesn't list a cast for this title") and the filmography filters ("Nothing here yet").
- **Error:** an unknown metadata id: "TMDB doesn't know that title" · It may have been merged or removed. · **Go to Discover**. An unknown library id: "That movie isn't in the library." · **Go to Movies**. A failed row shows "Couldn't load {section}" with **Try again**, without taking the page down.
- **Live:** adding from the page swaps it to the library state at once; a person's filmography and a collection's parts update their badges as titles are added.

## Interactions

- **Add movie** (header, filmography **Add**) opens the add dialog from Discover. From a title's own page, adding replaces the address with the library one and stays on the page.
- **Add {n} missing** (collection) opens the same dialog for all the missing parts: one set of options, then each part is added with them. The dialog lists the titles it will add.
- **Trailers** load nothing from YouTube until clicked. A click opens the dialog and plays the video from `youtube-nocookie.com` (in the prototype, a still and a note stand in for the player). Escape closes it and returns focus to the trailer.
- **All cast and crew** switches to the Cast and crew tab.
- **People** link from portraits, the "Directed by" line and the crew list.
- **Keyboard:** each row is one tab stop with arrow keys inside; tabs, the table and dialogs are the library's controls.
- **Sound:** none.

## Copy

| Where | Text |
| --- | --- |
| Not in the library badge | Not in the library |
| Collection | {Name} · {n} of {total} in the library |
| Collection action | Add {n} missing |
| Add missing dialog | Add {n} movies · They're added with the same options. You can change each one later. |
| Trailer card | {Kind} · {date}, with a play mark on the still |
| Trailer player (prototype) | In highsea this plays from youtube-nocookie.com, and only after you click. The prototype doesn't load YouTube. |
| No biography | TMDB has no biography for {name} yet. |
| No cast | TMDB doesn't list a cast for this title. |
| Unknown metadata id | TMDB doesn't know that title · It may have been merged or removed. |

## Data

Through `@highsea-tv/sdk` (the contract is `@highsea-tv/api-contract`'s `metadata` group). Every id is TMDB's; everyone signed in may read them, and nothing here adds to the library.

- `metadata.movie({ params: { id } })` → `GET /api/v1/movies/{id}/metadata`, for any movie on TMDB, from the cache or from TMDB: `MovieMetadata`, a `DiscoverMovie` (title, year, runtime, genres, synopsis, `rating` out of 5, `voteCount`, release date, `art`, `inLibrary`) with the original title and language, tagline, `certification`, budget, revenue, studios, `imdbId` and `wikidataId` (either may be null), `cast`, `crew`, `videos`, `collection` (`{ id, name }`), `gone` and `fetchedAt`.
  - **Certification by region:** the server's region (Settings › General › Metadata), from the theatrical release first, then digital, then any release there; null when there's none.
  - `Credit` is `personId`, `name`, `photo`, `department` (one of TMDB's 12), `character` (cast) or `job` (crew), and an `id` that's only a key within the list.
  - `Video` is `name`, `kind` (Trailer, Teaser, Clip, Featurette, Behind the Scenes, Bloopers, Opening Credits), `site` and `key`, `official`, `publishedAt`, and `still`, the video's YouTube thumbnail through highsea's image route (`/api/v1/images/movie/{id}/backdrop/{size}/yt_{key}.jpg`), the movie's backdrop standing in when YouTube has none; a video YouTube reports gone is left out (HT-184, ADR 0030's 2026-12-04 section). No length.
- `metadata.recommendations({ params: { id } })` → `GET /api/v1/movies/{id}/recommendations`: up to 20 `DiscoverMovie`s, each with `inLibrary`. TMDB's recommendations, or its "similar" list when those are empty.
- `metadata.collection({ params: { id } })` → `GET /api/v1/collections/{id}`: `Collection` (`name`, `overview`, `art`) with its `parts` as `DiscoverMovie`s, oldest first.
- `metadata.person({ params: { id } })` → `GET /api/v1/people/{id}`: `Person` (`name`, `photo`, `knownFor` as a department, `bio`, `born` as `{ date, place }` with either missing, `died` as `{ date }`, `imdbId`, `wikidataId`) with `credits`: a `DiscoverMovie` per title and department, with the `role` (the character, or the jobs) and the `department`, newest first.
- Collection and person routes have no `/metadata/` in their path: a collection and a person are media pages like a movie.
- Every `DiscoverMovie` carries its TMDB `id`, so links need nothing else.
- **Images** are cached by the server and served at `GET /api/v1/images/{owner}/{ownerId}/{kind}/{size}/{file}` (`movie`, `person` or `collection`; `poster`, `backdrop`, `profile`, `still` or `logo`), with long cache headers. Every art URL in a response points there; clients treat it as opaque, but may swap the size.
- **The cache:** the server keeps what TMDB said, with when it fetched it, so pages open fast and TMDB is asked sparingly. A library movie is refreshed in full every 30 days and when TMDB's daily change list names it; anything else is dropped once it's older than six months, unless something in the library refers to it, as TMDB's terms ask ([ADR 0030](../adr/0030-metadata-cache.md)).
- **When TMDB can't answer** and the cache doesn't have the title: 503 with `details.reason` `no-tmdb-key` or `tmdb-unreachable`, or 429 with `tmdb-rate-limited`. An id TMDB doesn't know is a 404.
- `movies.get(id)` and the rest of the library layer: [movies.md › Data](movies.md#data).
- Events: `movies.updated` and `item.updated` (library state changes), `metadata.updated` (after a refresh; ids `movie:{id}`, `person:{id}`, `collection:{id}`).

## Decisions

- **No member states** (owner's decision, 2026-10-20). Only the owner and admins open the admin ([ADR 0032](../adr/0032-administrative-and-normal-access.md)), and every one of them can add titles, so **Add** shows wherever a title isn't in the library.
- **One page, two layers** ([ADR 0014](../adr/0014-universal-media-pages.md)). Discover and the library open the same page; adding a title adds a layer instead of moving you somewhere else.
- **Addresses are the provider's ids, not slugs** (owner's decision, 2026-10-20, as Seerr does). A title has its address before it's added and keeps it after, so a link shared before adding still works with no redirect, any title on Discover opens with its information straight away, and two films called *The Stranger* never fight over `/movies/the-stranger`.
- **Trailers embed on click,** from `youtube-nocookie.com`. Nothing loads from Google until someone asks for a video: the trailers' pictures are YouTube's thumbnails, but fetched and served by the server (HT-184), so a page tells Google nothing.
- **Not added means no Files, History, Search or Subtitles tabs,** rather than empty ones. Interactive search before adding was considered and left out: adding is one dialog, and searching a title highsea isn't tracking would grab outside any profile.
- **Collections add their missing parts in one dialog,** with one set of options, since parts of a collection are usually wanted the same way.
- **Person pages are shared across types,** so an actor in movies and shows, or an author who also narrates, is one page.
- **Sections that would be empty are left out,** except Cast and crew, which says so: an empty tab is more confusing than a missing row.

- **Recommendations come from TMDB,** its recommendations first and its "similar" list when those are empty. highsea's own, from what people watch, can come once there's watch history (owner's decisions, 2026-10-20: [checkpoint 4 plan](../plans/phase-3-checkpoint-4.md#owners-decisions)).
- **Certification follows the server's region** (Settings › General), from the theatrical release first, then digital, then any. The prototype shows the US rating (owner's decisions, 2026-10-20: [checkpoint 4 plan](../plans/phase-3-checkpoint-4.md#owners-decisions)).
- **Images are cached by the server,** at the sizes the screens use, so clients never contact TMDB (owner's decisions, 2026-10-20: [checkpoint 4 plan](../plans/phase-3-checkpoint-4.md#owners-decisions)).

## Open questions

- **Person pages beyond credits.** Should a person be followable ("add new films by Fritz Lang"), as Radarr does with lists?
- **Shows: episode page or sheet?** The spec opens an episode in a sheet over the season; a full page would make episodes linkable on their own.
- **Images.** TMDB has many posters, backdrops and logos per title. Should the owner be able to pick, per title?
