# Movies: discover, library and detail

- **Platforms:** Admin (`apps/server`), compact and regular windows.
- **Screen:** `packages/admin/src/discover.tsx`, `library.tsx` and `movie-detail.tsx`, with the Add dialog in `add-dialog.tsx`; at `apps/server/app/(admin)/discover/` and `movies/`.
- **Prototype:** `#/admin/discover` (A4), `#/admin/movies` (A5), `#/admin/movies/10000` (A6, Sintel). The movie page is a media page: its shared anatomy, the not-added state, people and other media types are in [media-pages.md](media-pages.md).
- **Roadmap:** [Phase 2 › A4–A6](../roadmap.md#phase-2-design-prototypes-gate-user-sign-off), [Movie pipeline](../roadmap.md#movie-pipeline), [Admin UI routes](../roadmap.md#admin-ui-routes-built-to-match-the-phase-2-prototypes) (`/discover`, `/movies`, `/movies/[id]`). Media model: [ADR 0012](../adr/0012-unified-media-item-model.md).

## Purpose

The front of the pipeline. **Discover** finds a movie and adds it with everything the pipeline needs, so one dialog is the only setup. The **library** shows what's here and what's still wanted, and edits many movies at once. The **movie page** is the same page whether the movie is here or not ([ADR 0014](../adr/0014-universal-media-pages.md)). Before adding, it shows what the movie is: cast, crew, trailers, its collection and what's like it. Once added, it's also where the movie is fixed: its versions and streams, what happened to it, every release the indexers offer with the reason each one was taken or refused, and its subtitles.

## Entry points

- Sidebar: **Discover**, **Movies** (with the library count).
- ⌘K: **Add a movie** (to Discover), and every title (to its page).
- The dashboard's Upcoming, Recently added and Queue widgets, and Activity, link titles to their pages.
- The library's **Add movie** and its empty state's **Discover movies**.
- The add toast's **Open**.
- A person's filmography, a collection and More like this, on any media page.

## Layout

### Discover (A4)

- `PageHeader`: "Discover", a one-line description.
- One row: the **Movies / Shows** choice (when the server serves shows), a search field (max 36rem), **Sort** and the Filters button. Sort and the filters replaced the tabs on 2026-12-02 (HT-150's prototype, built in HT-153; [discover-filters.md](../plans/discover-filters.md)). An old `?list=` address is rewritten in place to the same titles: `popular` to `?sort=popular`, `now-playing` to `?release=cinemas`, `upcoming` to `?release=upcoming`, `available` to `?release=home`, `trending` to nothing.
- **Sort** only orders: **Trending** (this week, the default), **Popular** (TMDB's popularity), **Top rated** (at least 200 votes), **Newest** (out by today, unless Coming soon is picked), **Oldest**, **Title**. TMDB's trending list takes no filters, so while a filter is on the order is Popular, Trending can't be chosen, and a quiet line under the chips says so: "Sorted by Popular while filters are on, since Trending can't be filtered. Clear the filters to see Trending again." The address keeps the person's own choice, so clearing the filters brings Trending back.
- **The Filters panel** only narrows. In a regular window it's a column on the right of the grid (`admin.discoverFilters.panel`), a line between them, held in view as the page scrolls; **Hide filters** folds it away and is remembered in this browser. In a compact window **Filters** (with the count, "Filters · 3") opens it in a sheet from the right, whose button reads **Show 20 titles**. Its heading counts the filters on, with **Clear all**. Its sections, each folding:
  - **Availability:** **In your library** (Not added, Missing, Downloading, In library; any of them) and **Release**, one window: Any time, **In cinemas** (a theatrical release in the region in the last 45 days), **Coming soon** (a first release in the region from tomorrow) or **At home** (out digitally or physically in the region by today). TMDB can't exclude a release type, so a film out at home within 45 days of its cinema date is in both In cinemas and At home.
  - **Release year:** From and To, with This year, the 2020s to the 1990s and Before 1950.
  - **Rating:** Any, 3+, 3.5+, 4+ or 4.5+ out of 5, each with at least 50 votes.
  - **Genre:** TMDB's genres in the metadata language, any of those picked.
  - **Cast and crew:** a search of TMDB's people from two letters; each match shows the department and up to three titles they're known for ("Directing · Spirited Away, Princess Mononoke"). Several people means titles with all of them, and says so.
  - **More** (folded): **Runtime**, one choice (Any, Under 40 min, 40 min to 2 hours, Over 2 hours), and **Original language** (a select).
- The filters in force stand over the grid as chips, each removing its own, then **Clear all**. Each filter is in the address beside `q` (`?have=not-added&genre=35&people=1`), genres, people and the network by TMDB's ids, so Back and a shared link return to them.
- Typing a search sets Sort and the filters aside: the results come in TMDB's order under **Results for "…"**, Sort is disabled, and the panel says "Sort and filters wait while you search. Clear the search to use them again.", counting the filters kept.
- **Keep looking.** The library's state is ours, so a Not added filter reads TMDB's pages on our side, up to 5 an answer. An answer that adds nothing reads on by itself up to 4 answers in a row (20 of TMDB's pages), then says "Looked through 400 titles, none matched yet" with **Keep looking**, under the grid or in place of it. Only added states (Missing, Downloading, In library) answer from the server's own rows, every match at once.
- A poster grid (`auto-fill, minmax(8.5rem, 1fr)`): poster, title (two lines), year and rating, then **Add** or an **In library** badge that links to the movie. The poster and title are one link to the movie's page, `/movies/{id}` by TMDB id: the same address the library and everything else use, in the library or not.
- **Add dialog** (`md`), shared by Discover, the movie page, person pages and collections: the synopsis (or, for several movies, their titles), then Folder (full width), Quality profile and Subtitle languages (two columns in a regular window), Minimum availability, **Monitored** (switch) and **Search now** (checkbox, on). The primary button reads **Add and search** or **Add movie** to match.

### Library (A5)

- `PageHeader`: "Movies", a **Grid / Table** segmented control (remembered per browser), **Add movie**.
- One `TableFrame` holds both views. Its toolbar: status tabs with counts (All, Available, Wanted, Downloading, Not released), a title filter, and Sort (Title, Date added, Year, Rating).
- **Grid:** posters with quality tags on the art (top left), the status on the art (bottom left, an overlay badge: glass with a tinted dot) unless the movie is simply available, then the title and year. The caption is always one line, so cards don't change height with the status or its length.
- **Table:** a select column, title with a poster thumbnail (28px wide, 2:3) before it and its path under it, year, versions (a quality tag per version: "1080p", "4K HDR"), status, monitored, date added.
- **Work in hand** (HT-106): a film a job is working on has a spinner over its poster (top right) or its row's thumbnail, the words on hover or focus ([admin-shell.md › Work in hand](admin-shell.md#work-in-hand-on-an-item-ht-106-2026-11-19)).
- **Bulk bar:** appears under the toolbar once a row is selected, tinted `accent-soft`: "3 movies selected", **Search**, **Edit** (Monitor, Stop monitoring, then each quality profile), **Remove**, **Clear**.
- *As built (8c), not in the prototype:* once a tag exists, the toolbar gains a tag filter ("Any tag" or one tag, kept in the address as `tag`) before Sort, and bulk Edit gains **Add a tag** and **Remove a tag** sections, one item per tag (`POST /movies/bulk`, `setTags`, which also takes `replace`).
- **The whole library** (the owner's change of 2026-11-18, HT-57, replacing **Show more**): the page reads every movie for its filters, 200 a request by the cursor, as the clients' libraries do, and the grid and the table draw only what's near the screen (the library's `VirtualGrid` and the table's virtual body). The header's select-all ticks every movie that matches, drawn or not.
- **A–Z index** (HT-57): sorted by Title, the clients' index (`LetterIndex`, its pointer form; touch's on a touch screen) stands inside the frame, along its left edge within its padding, beside the grid or table under the toolbar, and stays under the page's top as it scrolls (the owner's placement of 2026-11-18: not a rail between the sidebar and the page, which set the list apart from its index). Titles file under their sort title's first letter, digits and symbols under **#**; letters with no titles are dimmed and disabled. A letter scrolls its first title's row to the top, drawn or not. A compact width has no index, as the clients' web library has none. Title sorts A to Z only, so there's no descending order to follow.

### Movie detail (A6)

The anatomy, the Overview's rows (cast, trailers, collection, More like this, About), the Cast and crew tab and the not-added state are in [media-pages.md](media-pages.md#layout). What the library layer adds:

- `PageHeader`: the title; **Search**, **Interactive search**, and a More menu: **Edit**, **Change artwork**, **Refresh metadata**, **Remove from library** (a show's page has the same items in the same order, HT-105). Before them, while a job works on the film, a spinner and its words ("Refreshing metadata, 40%"); Search and Refresh metadata are off while their own job runs (HT-106).
- **Hero:** the media page's (HT-105, in place of the summary card), plus status and a quality tag per version, the path and the **Monitored** switch.
- **Tabs** (line variant), each with its own address (`/movies/{id}` for Overview, then `/movies/{id}/cast`, `files`, `history`, `search` and `subtitles`; one the film doesn't have draws not found): Overview and Cast and crew, then:
  - **Overview** gains **In the queue** while it's downloading (live progress), and **In the library** in the aside: versions with their profiles, subtitle profile, minimum availability, root folder. *As built (8c):* a **Tags** row after the subtitle profile ("None" without), and the Edit dialog's **Tags** picker, set together on save. Tags scope indexers and connections to the movies sharing one ([settings.md › Media management](settings.md)). The add dialog starts on its folder's default subtitle languages, when the folder has one, and follows a change of folder.
    - *As built (checkpoint 6a, 2026-10-20):* a card for each of the movie's downloads, where the prototype shows its first, since a movie with two versions can have two. Each moves live over `queue.updated`, with the state, progress, rate and ETA, and a stalled or blocked download's reason.
  - **Files:** one card per version: its size, path, each stream on one line (video: codec, resolution, HDR, bitrate; audio: codec, channels, language, default; subtitles: codec, language, forced, SDH), and the release name. A version without a file says "No file yet" or "Downloading".
    - *As built:* the streams come from ffprobe at import (`MediaFile.streams`); a file without a scene name leaves out the Release line.
  - **History:** this movie's events, newest first.
    - *As built:* 50 at a time, with **Show more**; grabs, imports, failed downloads and imports, renames and blocklistings.
  - **Search:** interactive search. See Interactions.
  - **Subtitles:** a tracks table (external, then embedded), then **Search for subtitles**. As built in 7a: the columns are Language, Source, Score, Sync and Actions; a track the release carried reads "From the release", one picked with **Use** "Added by hand", and an embedded stream "Stream {index} in {file}" (its language named by `Intl.DisplayNames`, `und` as "Unknown language"). An embedded stream's forced and SDH flags follow its language, as a sidecar's do. Sync reads "Matches the video" for a release's own sidecar and for embedded streams (the prototype's "Embedded" fit only the streams). Since 7b the Offset column sits between Sync and Actions: − and + around the offset, and, under it, "Framerate corrected (25 → 23.976)" or "2 sections moved" when the sync's correction isn't one offset. A track the release carried as pictures (PGS, VobSub) has no text to move, so its offset reads "—" and it has no **Re-sync**; embedded streams read "—" too. The buttons wait while the track is Waiting to sync or Syncing. The search panel shows only when the movie has a file, and "Subtitles provided by OpenSubtitles.com" sits under its results.
- **Responsive:** tables scroll sideways inside their frame below their natural width; the page never does. Header actions wrap below the title on compact.

## States

- **Loading:** Discover and the library grid show poster skeletons; tables show row skeletons; the movie page shows a poster and text skeleton. Interactive search says "Searching 5 indexers…" above row skeletons.
- **Empty:**
  - Discover, no results: "Nothing matches "…"" · Try the original title, or just the year.
  - Discover, nothing passes the filters: "No titles match these filters" · Remove a filter above, or clear them all. · **Clear all filters**.
  - Discover, nothing matched yet with more to read: "Looked through 400 titles, none matched yet" · TMDB has more to look through. Keep looking, or change the filters. · **Keep looking**.
  - Library: "No movies yet" · Add a movie and highsea finds a release, downloads it and files it here. · **Discover movies**.
  - A filter with no matches: "No movies match. Try another filter."
  - History: "Nothing has happened yet".
  - Subtitles, no file: "No file to find subtitles for yet".
  - Interactive search, nothing back: "No indexer returned a release. Check Indexers, or try again later."
  - Interactive search, answers only for other films (HT-85): "The indexers answered, but with nothing for this film. Try again later.", and under the table, per indexer, "{indexer} answered with {count} releases, none for this film. The site may have ignored the search: try again later." When some were for the film: "{indexer} answered with {found} releases; {count} were for other films and left out."
- **Error:** each section shows "Couldn't load {section}" with the server's message and **Try again**. An id TMDB doesn't know shows "TMDB has no movie with that id." with **Go to Discover**.
- **No indexers yet:** the add dialog's Search now is disabled and off, with the hint "Add an indexer to search for releases.", and the button reads **Add movie**. The Search tab shows the same sentence with a link to **Indexers**.
- **No TMDB key:** Discover and Add say "Add a TMDB key to find movies." with a link to Settings › General › Metadata. The library and its pages still work from the cache.
- **Live:** the In the queue card, the status badge and the library update in place as the clock runs: a movie added with Search now goes Downloading → Available, and its Subtitles tab fills in.
- **No reduced states.** Only the owner and admins open the admin ([ADR 0032](../adr/0032-administrative-and-normal-access.md); owner's decision, 2026-10-20), and every admin can add, edit and remove movies. The members' states (Add disabled, no bulk bar, a read-only Monitored line) are gone.

## Interactions

- **Open:** a poster opens the movie's page. Its **Add movie** opens the same add dialog; once added, the page turns into the library page in place.
- **Add:** Add opens the dialog; **Add and search** adds the movie, closes, and toasts "{Title} added · Searching your indexers now. Follow it in Activity." with **Open**. The result's card switches to **In library** at once.
- **Select:** row checkboxes, and a header checkbox for every row shown. Selection survives filtering; the bar counts selected movies that still exist.
- **Bulk:** Search searches each selected movie that's missing or wanted; Edit applies to all; Remove asks first ("Their files stay on disk.").
- **Monitor:** the switch saves immediately.
- **Interactive search:**
  - the toolbar counts releases and how many the profile accepts, with **Show rejected** (on) and **Search again**;
  - each row: indexer with the release name under it, quality and up to two custom formats as tags, format score, size, seeders/leechers, age, the decision, and a grab button;
  - the decision badge ("Accepted", or "Rejected (2)") is a button that expands a row of reasons, each marked ✓ accepted, ! warning or × rejected;
  - **Grab** (primary) on accepted releases; **Grab anyway** (ghost, with a tooltip "overrides your profile") on rejected ones. A grabbed row shows a **Grabbed** badge, and the toast points to Activity.
  - **Grab** sends the release's indexer and fills the movie's first version; **Grab anyway** sends `force`, which also takes a blocklisted release. A refusal (already downloading, on the blocklist, the results expired) is the server's message in a toast, "Couldn't grab it". (Built in checkpoint 6a; until then Grab was disabled with "Grabbing comes with downloads.", checkpoint 5's answer 6.)
  - releases are judged by the movie's **first version's** profile, since the tab has no version picker;
  - the tab opens on the last search's results while they're fresh (30 minutes), and searches when there are none; indexers that didn't answer are listed under the table.
- **Subtitle tracks:** − and + move a track 50 ms earlier or later and save at once; the offset reads "+250 ms" / "−120 ms". The offset shown is the sync's correction at the first cue plus the owner's nudge. **Re-sync** queues the sync in the background and toasts "Syncing English to the audio"; the badge follows, and while the tab is open a second toast gives the result: "Synced English to the audio · Offset −350 ms, 98% confidence.", "Kept the original English timing · The sync was 52% sure, under the minimum confidence." or "Couldn’t sync English". Re-sync puts the nudge back to zero (checkpoint 7b). Delete removes an external track and toasts "Subtitles deleted".
- **Subtitle search:** pick a language (the movie's profile's first, else English), **Search providers**, then **Use** on a result: it downloads and joins the tracks (and, unless Sync to the audio is off, syncs in the background). No provider on reads "Turn on a subtitle provider in Subtitles to search."; none answering reads "No subtitle provider answered. Try again in a few minutes."; nothing found reads "No provider has subtitles in that language."
- **Subtitle languages (bulk):** the library's bulk bar sets a profile on every selected movie and toasts "Subtitle languages set to {profile} for 3 movies".
- **Keyboard:** every control is the library's button, link, switch or menu, in reading order; the reasons toggle has `aria-expanded`. No custom shortcuts.
- **Sound:** none; admin sound is off by default.

## Copy

| Where | Text |
| --- | --- |
| Discover description | Find a movie and add it. highsea searches your indexers and takes it from there. |
| Add dialog | Add {Title} ({Year}) · You can change all of this later on the movie's page. |
| Minimum availability hint | Don't grab before this. Released avoids cam copies. |
| Monitored hint | Grab it when a release turns up, and upgrade it until the profile's cutoff. |
| Search now hint | Otherwise the next RSS sync picks it up. |
| Add toast, searching | {Title} added · Searching your indexers now. Follow it in Activity. |
| Add toast, not searching | {Title} added · It's monitored. highsea grabs it when a release turns up. |
| Remove (bulk) | Remove 3 movies? · They leave the library and stop being monitored. Their files stay on disk. |
| Remove (one) | Remove {Title}? · It leaves the library and stops being monitored. ☐ Also delete its files from disk |
| Grab toast | Grabbed · {release} is downloading. Follow it in Activity. |
| Subtitle download toast | Subtitles downloaded · Syncing to the audio in the background. With Sync to the audio off: Subtitles downloaded. (The prototype's "Synced to the audio and ready on every client." was true only after the sync.) |
| Subtitle delete toast | Subtitles deleted |

## Data

Through `@highsea-tv/sdk` (the contract is `@highsea-tv/api-contract`'s `movies`, `rootFolders` and `quality` groups). A movie's `id` is its TMDB id, in the library or not; versions and root folders have the server's own ids. Everything here is staff's unless it says otherwise ([ADR 0032](../adr/0032-administrative-and-normal-access.md)).

- **Discover:** `movies.discover({ query: { query?, sort?, have?, release?, from?, to?, rating?, genre?, people?, runtime?, lang?, page? } })` → `GET /api/v1/discover/movies`. Staff. A `DiscoverPage` (`items`, `page`, `totalPages`, `totalResults`, `nextPage`, `more`, `sortInForce`): the grid reads the next as it draws its last row, asking for `nextPage`. Each `DiscoverMovie` carries `libraryState`. The parameters, their TMDB mapping and the paging are [ADR 0072](../adr/0072-discover-sort-and-filters.md)'s and the plan's ([discover-filters.md › The query](../plans/discover-filters.md#the-query-f1)).
  - With a query: TMDB's movie search (`/3/search/movie`, adult titles left out), every other parameter set aside.
  - Without one: TMDB's trending this week while nothing narrows, else TMDB's Discover in Sort's order (`sortInForce` is `popular` in Trending's place).
  - The panel's lists: `movies.discoverOptions()` → `GET /api/v1/discover/movies/options` (TMDB's genres and languages, read weekly) and `movies.discoverPeople({ query })` → `GET /api/v1/discover/people` (TMDB's person search, 20, each with `department` and `knownFor`).
- **Adding:** `movies.add({ body })` → `POST /api/v1/movies`. Staff. `AddMovieInput` is `tmdbId`, `rootFolder` (a root folder's path), `monitored`, `minimumAvailability`, `languageProfileId`, `versions` (the dialog sends one: the quality profile, labelled with its name) and `searchNow`. 201 with the `Movie`; a movie already in the library comes back unchanged with 200. `searchNow` answers 409 (`no-indexers`) while no indexer is enabled; with one, the movie is added and a search is queued.
- **The add dialog's values** are remembered per person: after each add it saves the preference `admin.addMovie.defaults` (folder, quality profile, subtitle languages, minimum availability, Search now) on the person's layer ([ADR 0027](../adr/0027-preferences-in-layers.md)) through `preferences.save`. Until the first add the dialog starts from the first folder and profiles and Released. Search now is remembered, but stays off while no indexer is enabled.
- **The library:** `movies.list({ query })` → `GET /api/v1/movies`. Staff: the apps read the library through `/items` ([client-search.md](client-search.md#data)). Filters `status`, `title` (anywhere in the title or original title, ignoring case and accents), `qualityProfileId` (the first version's), `monitored`; `sort` is `title` (the default), `added`, `year` or `rating`, with `dir`. A `MoviePage`, paged by cursor: `items` (60 by default, `limit` up to 200), `next` (pass it back as `cursor`; null on the last page), `total`, and `counts` for the status tabs (every filter but `status`). The admin keeps sort and filters in the address, so Back keeps them.
- `Movie` is the TMDB facts the lists need (title, original and sort title, year, runtime, genres, synopsis, `rating` out of 5, `voteCount`, release date, `art`), and the library's own: `status` (`available`, `wanted`, `downloading`, `not-released`, `unmonitored`), `monitored`, `minimumAvailability`, `languageProfileId`, `qualityProfileId` (the first version's), `rootFolder`, `path`, `addedAt`, `versions` and `gone` (TMDB removed or merged the id).
- **One movie:** `movies.get({ params: { id } })` → `GET /api/v1/movies/{id}`, staff; 404 when it isn't in the library, and its page shows the metadata alone. `movies.update({ params, body })` → `PATCH`: monitored, minimum availability, subtitle languages, root folder. `movies.delete({ params, query: { deleteFiles? } })` → `DELETE`; its metadata stays cached.
- **Versions** ([ADR 0012](../adr/0012-unified-media-item-model.md)): `movies.addVersion` → `POST /api/v1/movies/{id}/versions`, `movies.updateVersion` → `PATCH …/versions/{versionId}` (rename, or change the profile), `movies.removeVersion` → `DELETE …/versions/{versionId}`. Staff. Each answers with the whole `Movie`. A movie keeps at least one version: removing the last answers 409 (`last-version`).
- **Refresh:** `movies.refresh({ params: { id } })` → `POST /api/v1/movies/{id}/refresh`. Staff. 202: it queues the refresh job, and `metadata.updated` follows when it's done.
- **Bulk:** `movies.bulk({ body })` → `POST /api/v1/movies/bulk`, with an `action`: `monitor`, `unmonitor`, `setQualityProfile` (the **first** version's; extra versions keep their own), `search` (queues a search per movie; 409 `no-indexers` while no indexer is enabled), `refresh` or `delete` (with `deleteFiles`). Staff. `BulkResult` lists the `ids` it applied to and those `missing` from the library.
- **The dashboard's movie sources:** `movies.upcoming({ query: { days? } })` → `GET /api/v1/movies/upcoming`: monitored movies released in the next 14 days (or `days`, up to 366), soonest first, by the region's release dates, for Upcoming and Calendar. `movies.recent({ query: { limit? } })` → `GET /api/v1/movies/recent`: the 8 (or `limit`, up to 50) added last, for Recently added. Everyone signed in: the apps' home shows Recently added too.
- **Root folders:** `rootFolders.list()` → `GET /api/v1/rootfolders`: `RootFolder` with `path`, `free`, `total` and `device` (null when unreadable), `accessible` and the count of `movies` filed under it. `rootFolders.add({ body: { path } })` → `POST` and `rootFolders.remove` → `DELETE /api/v1/rootfolders/{id}`, staff. Adding checks the path is absolute, exists and is writable (400 `not-absolute`, `not-found` or `not-writable`; 409 inside or around another); removing one in use answers 409 (`in-use`, with `details.counts` of the titles filed under it by type, such as `{ movie: 2 }`). Root folders, profiles, formats and sizes are `@highsea-tv/media/shared`'s, one set for every media type (ADR 0036). Managed in Settings › Media management.
- **Profiles:** `quality.profiles()` → `GET /api/v1/qualityprofiles[/{id}]` and `quality.languageProfiles()` → `GET /api/v1/languageprofiles`; seeded and read-only until checkpoint 8.
- **Without a TMDB key,** Discover and adding answer 503 with `details.reason` `no-tmdb-key`; `tmdb-unreachable` (503) and `tmdb-rate-limited` (429) when TMDB doesn't answer. The library and its pages read the cache.
- **Release search** (checkpoint 5), staff:
  - `movies.interactiveSearch(id)` → `POST /api/v1/movies/{id}/search` (a `POST`, because it costs every indexer a query): `{ releases, searched, failed }`. Each `Release` has `approved`, `reasons: { kind: 'accepted' | 'rejected' | 'warning'; message }[]`, `protocol`, nullable `size`, `seeders`, `leechers`, `ageHours` and `publishedAt`, and indexer `flags`. 409 `no-indexers` while no indexer is enabled;
  - `movies.releases(id)` → `GET /api/v1/movies/{id}/releases`: the last search's `Release[]` from the last 30 minutes, best first.
- **Search now and bulk Search** queue a background search once an indexer is enabled, and since checkpoint 6a the search grabs the best approved release. With no enabled indexer they still answer 409 `no-indexers`.
- **Downloads** (checkpoint 6a), staff:
  - `movies.grabRelease({ params: { id, guid }, body })` → `POST /api/v1/movies/{id}/releases/{guid}/grab`, a release from the last search. `GrabReleaseInput` is `indexerId`, `versionId` (the first version by default) and `force` (Grab anyway). 409 when it's rejected or blocklisted without `force`, already downloading, or already in Downloads;
  - `movies.queue({ params: { id } })` → `GET /api/v1/movies/{id}/queue`: the movie's own `QueueItem[]`, seeding ones included, newest first, for the In the queue card (2026-12-23; the card read the whole queue before);
  - `movies.files({ params: { id } })` → `GET /api/v1/movies/{id}/files`: `MediaFile[]` with ffprobe `streams`, the version, quality, release group, scene name, edition and how it arrived (`hardlink`, `copy` or `move`);
  - `movies.history({ params: { id }, query: { cursor? } })` → `GET /api/v1/movies/{id}/history`: a `HistoryPage` of 50.
- Subtitles (checkpoints 7a and 7b), staff:
  - `subtitles.forItem({ params: { id } })` → `GET /api/v1/movies/{id}/subtitles`: the tracks, external then embedded.
  - `subtitles.search({ params: { id }, body: { language, fileId? } })` → `POST /api/v1/movies/{id}/subtitles/search`: every ready provider at once; the results are kept 30 minutes. 409 `no-providers` when none is on, 503 `providers-failed` when none answers.
  - `subtitles.download({ params: { id }, body: { resultId } })` → `POST /api/v1/movies/{id}/subtitles`: **Use**; it sends a result's id, never a link.
  - `subtitles.delete({ params: { id } })` → `DELETE /api/v1/subtitles/{id}`: an external track and its sidecar.
  - `subtitles.sync({ params: { id } })` → `POST /api/v1/subtitles/{id}/sync`: **Re-sync**; answers at once with the track Waiting to sync.
  - `subtitles.setOffset({ params: { id }, body: { ms } })` → `PUT /api/v1/subtitles/{id}/offset`: − and +; `ms` is the offset A6 shows.
- Events: `movies.updated` (the library changed; ids are TMDB ids), `item.updated` (one title's library layer; ids `movie:{id}`), `metadata.updated` (after a refresh; ids `movie:{id}`, `person:{id}`, `collection:{id}`). Since checkpoint 6a: `queue.updated` (the In the queue card), `history.updated`, `torrents.updated`; an import announces `item.updated`. Since checkpoint 7a: `subtitles.updated`.

## Decisions

- **Discover shows the library too,** marked In library and linked, instead of hiding it. Searching for a movie you already have should say so, not come back empty.
- **Details on the movie's page, not in a dialog** (replaces checkpoint 2's details dialog). Cast, crew, trailers, collections and recommendations need the room, and one page for every state means one place to learn a title ([ADR 0014](../adr/0014-universal-media-pages.md)). Discover keeps its search in the history entry (`/discover?q=nanook` in the product), so Back returns to the same results.
- **Status on the art, not under it.** A status chip in the caption wrapped or overflowed depending on the title and label lengths, and appeared and disappeared live, so cards jumped. On the art it takes no layout space; the quality tags already set that pattern.
- **Every media table leads with a thumbnail.** `TitleCell` takes `art`, so series, music and books tables get the same row shape. The thumbnail is decorative (empty alt): the title beside it names the row.
- **One dialog, defaults filled.** The prototype starts from the first folder, HD 1080p and English; the product remembers the last-used folder, profiles, availability and Search now per person, as the preference `admin.addMovie.defaults` (checkpoint 4). Search now is on, because the usual intent of adding is "get it".
- **Grid and table share one frame,** filters and sort, so switching views keeps your place. Selection and bulk edit live in the table only: posters are for browsing.
- **Bulk quality profile changes the first version.** A 4K version added beside a 1080p one is a deliberate second profile; a bulk edit shouldn't flatten it.
- **Two versions are one item** with a tag per version, never two rows (ADR 0012).
- **Rejected releases are shown by default,** with the reasons one click away. The point of interactive search is usually "why didn't it grab this?".
- **Grab anyway exists,** but is a ghost button with a warning tooltip, never the primary.
- **Grab fills the first version** in 6a, since the Search tab has no version picker; the API takes `versionId` (see Per-version actions below).
- **The offset nudge is 50 ms,** matching the player's nudge (C5), and saves on each step rather than through a form.
- **Embedded subtitle streams appear in the tracks table** as read-only rows, so the tab answers "what can people watch with" in one place.

- **Discover is Sort and a Filters panel, not tabs** (the owner, 2026-12-02: [discover-filters.md](../plans/discover-filters.md#the-owners-answers)). The tabs (Trending, Popular, Now playing and Upcoming from 2026-10-20, Available from 2026-12-01) are each a sort or a release window now. Films' release window and runtime are one choice each, since TMDB takes one window's dates and one runtime range; there's no Age rating.
- **Before indexers exist, search is shown but disabled,** with the reason and a link, rather than hidden: the owner learns where it will be (owner's decisions, 2026-10-20: [checkpoint 4 plan](../plans/phase-3-checkpoint-4.md#owners-decisions)).

## Open questions

- **Import lists in Discover.** The owner's import lists as Discover sources are still open; genres are a filter since HT-153.
- **Library columns.** Should the table's columns be choosable (size, quality profile, path, rating), as in Radarr?
- **Per-version actions.** Searching or upgrading one version (just the 4K) needs a version picker on Search; the prototype searches the movie.
- **Release details.** Should a release row open the indexer's page, and show its file list before grabbing?
