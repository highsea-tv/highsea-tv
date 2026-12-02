# Shows: the library, a show's page and Add a show

- **Platforms:** Admin (`apps/server`), compact and regular windows.
- **Screen:** `packages/admin/src/shows-library.tsx`, `shows-unmatched.tsx`, `show-detail.tsx`, `discover-shows.tsx` and `add-show-dialog.tsx`. They're drawn only when public info's `sources` lists shows (`serves.tsx`), on the `series` contract group (`/api/v1/series`, ADR 0061's D3 section). Since Phase 5 B (HT-83, HT-92) `apps/server` serves the group, all but `series.search`, which stays a draft for C1, and the prototype's mock answers it too.
- **Prototype:** `#/admin/shows`, `#/admin/shows/unmatched`, `#/admin/shows/the-lantern-keepers` (and `/files`), `#/admin/discover/shows`. Drawn in stage 6 of [prototype-gaps.md](../plans/prototype-gaps.md#stage-6-shows-in-the-admin) for the TV series phase, which builds it.
- **Reference:** [movies.md](movies.md), which these pages are laid out as, and Sonarr's series index, series page and Add New Series.

## Purpose

The admin's side of shows. The **library** shows every show here, which are still airing, and how many of the episodes highsea watches for are on disk. A **show's page** is where its seasons and episodes are monitored, searched for and checked: each episode's state and file. **Add a show** adds one with everything the pipeline needs, including which episodes to watch for, so one dialog is the only setup.

## Entry points

- Sidebar: **Shows**, after Movies, with the library count.
- Discover's **Movies / Shows** choice (`/discover/shows`), and the Shows page's **Add show** and empty state's **Discover shows**, which open it.
- A person's page, in its **Shows** table and **Known for**.
- The add toast's **Open**.

## Layout

### Library (`/shows`)

- `PageHeader`: "Shows", a **Grid / Table** segmented control (remembered per browser), **Add show**.
- One `TableFrame` holds both views. Its toolbar: tabs with counts (All, Missing episodes, Airing, Ended, Not monitored), a title filter (title, network or year), and Sort (Title, Date added, Next airing, Year, Size).
- **Grid:** posters with an overlay badge only when the show needs a look ("Not monitored", or "3 missing"), the title, then the year and the episode count ("24 of 25"), with a bar under the card: green when every episode is here, amber while some are missing, neutral when the show isn't monitored.
- **Table:** a select column, the title with a poster thumbnail and its path under it, network, status (Airing or Ended), seasons, episodes (the count over its bar), next airing (date, with the episode's code under it), size, monitored.
- **Work in hand** (HT-106): a show a job is working on, or one of its episodes, has a spinner over its poster or its row's thumbnail, the words on hover or focus ([admin-shell.md › Work in hand](admin-shell.md#work-in-hand-on-an-item-ht-106-2026-11-19)).
- **Episode count** is Sonarr's: aired episodes that are monitored or have a file, and how many of them have a file. Episodes still to air don't count. Missing counts what's downloading too, as Sonarr does.
- **Bulk bar:** as Movies': "3 shows selected", **Search**, **Edit** (Monitor, Stop monitoring, then each quality profile), **Remove**, **Clear**.
- **The whole library and the A–Z index** (HT-57): as Movies' ([movies.md › Library](movies.md#library-a5)): the grid and the table draw only what's near the screen, and sorted by Title the clients' A–Z index stands inside the frame along its left edge.

### Unmatched (`/shows/unmatched`, Phase 5 B)

What Library import and the scan found in a Shows folder but couldn't place surely. Laid out as Music's Unmatched ([music.md](music.md), the approved layout), with no drawing of its own before HT-92.

- **Section tabs** (line variant) above the library: **Shows** and **Unmatched** with its count. They're drawn only while something is unmatched (or on `/shows/unmatched` itself), so a library with nothing waiting looks as signed off.
- **The list:** a line saying what it is, then a table: the path (mono), size, why (a badge for the reason with the import's message under it) and when it was found, with **Match** and **Ignore** on each row. The reasons: No match, More than one match, Show already here, No episode number, Unknown season, Unknown episode, Episode has a file, Couldn’t open.
- **Match a show folder:** a dialog (`sm`) that searches TMDB by the folder's name, which the owner can change, and offers the results in a Select; a show already in the library is listed but can't be picked. **Match** imports the folder as Library import does, with the root folder's profiles.
- **Match an episode file:** the same dialog asks for **Season** and **Episodes** (`3`, `3-4` or `3, 4` for a multi-episode file, up to 20) of the show whose folder holds it. **Match** files it as the import files an episode, without renaming or moving it.
- **Ignore** asks first ("Ignore this?" · It stays on disk, and later scans pass it by.) and sets the row aside (`dismissed_at`); nothing on disk changes.
- **Empty:** "Everything is matched" · Every folder in your Shows folders is a show, and every file an episode.

### Show page (`/shows/{id}`)

- `PageHeader`: the title; **Search** (primary: every monitored episode that's missing or below its cutoff) and a More menu: **Edit**, **Change artwork**, **Refresh metadata**, **Remove from library**, a film's items in a film's order (HT-105; Edit was a button of its own before). Search is disabled when the show isn't monitored or nothing is wanted. Before them, while a job works on the show or its episodes, a spinner and its words ("Refreshing metadata", "Searching for subtitles, for an episode", "2 tasks running"); Refresh metadata is off while the show's refresh runs (HT-106).
- **Change artwork** (More) opens the artwork dialog a film's page has: the poster, backdrop and logo, from TMDB first and fanart.tv second (by the show's TheTVDB id), or uploaded. A choice is kept on the server through every refresh until it's reset, and every app shows it. Seasons keep TMDB's art for now (HT-105).
- **Hero:** the media page's (backdrop, logo or name, year, runtime per episode, genres, rating, synopsis), with Airing or Ended and the quality profile as badges, then a line of facts (the years for an ended show, network, seasons, "24 of 25 episodes", size), the next episode to air ("Next: S03E05 “Fresh Start”, 12 Nov 2026"), and the path with the **Monitored** switch.
- **Tabs** (line variant), each with its own address: **Seasons** at `/shows/{id}`, **Files** at `/shows/{id}/files`; one the show doesn't have draws not found.
  - **Seasons:** one frame per season, specials first, then newest first. Its header: a disclosure button with the season's name (the latest season starts open, the rest closed), "8 of 10 · 9.3 GB", the season's **Monitored** switch and **Search**. Open, a table of its episodes: a monitor switch, number, title, air date, status (Available, Missing, Downloading with its progress bar, Upgrade wanted, Not aired), the file (quality tag, size, release group, the file's name with its path on hover, and "One file for S01E01–E02" for a double episode) and a search button. An episode not monitored is drawn in `text-3`. Search is enabled only for a monitored episode that's missing or below the cutoff.
  - **Files:** "85 files · 66.9 GB", then every file once: the episodes it holds (`S01E01–E02` for a double episode), its name with its folder under it, quality, release group and size.
- **Edit dialog** (`md`): **Monitored** (switch), **Quality profile**, **Root folder** (with "Its files move to …" once changed) and **Season folders** (switch). Seasons and episodes are monitored on the Seasons tab, as the dialog's description says.
- **Remove** asks first, with "Also delete its files from disk", as a movie's does.
- **Refresh metadata** (More) asks the server to fetch the show, its seasons and episodes from TMDB again, then toasts "Refreshing from TMDB".

### Subtitles (Phase 5 B)

An episode's file gets subtitles as a film's does, from the same service and settings, with the show's subtitle language profile (a new show takes its root folder's):

- **Found in place:** embedded tracks, and sidecars named after the episode's file, beside it or in the season folder's `Subs` (as `Subs/<episode file's name>/…` or `Subs/<episode file's name>.en.srt`). A season folder holds many episodes, so a film's rule (every subtitle in `Subs`) isn't used.
- **Fetched:** OpenSubtitles.com, Subdl and SubSource are asked by the show's ids with the season and episode, scored on Bazarr's episode weights (out of 360). A result for another episode, or a season pack, is skipped. Synced and kept as a film's.
- **Served:** to the apps with the episode's play decision, as a film's are.
- **Not drawn:** the admin has no subtitle tab for an episode, and the Subtitles page's Wanted list stays films only (its design has no episode line); episodes' wanted rows are searched all the same.

### Add a show

- **Discover** gains a **Movies / Shows** segmented control before the search field. Shows is its own address, `/discover/shows`, so Back returns to it. With no search it's the films' page ([movies.md › Discover](movies.md#discover-a4)): **Sort** and the **Filters** panel (HT-153, in place of the Trending and Available tabs; `?list=available` is rewritten to `?release=aired`). The shows' panel: **Availability** (In your library, and Release's **Aired** and **Not aired yet**, either or both: by the first episode's date, a show TMDB has no date for counting as not aired), **Release year**, **Rating**, **Genre**, then **More** (folded): **Status** (Returning, Ended), **Network** and **Original language**. No Cast and crew: TMDB's Discover for shows can't ask for people. **Network** is a search of every network TMDB lists, one picked at a time (a pick replaces the one before), shown as a chip; before the server has fetched TMDB's network list it searches the networks of the shows it already knows, with a quiet line: "More networks appear once highsea has fetched TMDB's list." Its grid is Movies': poster, title, year and rating, then **Add** or a library badge that links to the show's page; every show opens its page, in the library or not (HT-147).
- **Add dialog** (`md`), shared by Discover and person pages: the synopsis, then Folder (full width), Quality profile and Subtitle languages (two columns in a regular window), **Monitor** (All episodes, Future episodes, Missing episodes, First season, None, with a hint for the one chosen), **Season folders** (switch, on) and **Start searching for missing episodes** (checkbox, on; off and disabled with Monitor set to None). The primary button reads **Add and search** or **Add show**.

### Person page

A person's page ([media-pages.md](media-pages.md#person-page)) lists their shows after the filmography: a **Shows** table with the title (and its years), their role, and **In library** or **Add**. **Known for** mixes films and shows by rating, and the summary's count is both. A person who's only in shows has no Filmography table.

## States

- **Loading:** the grid shows poster skeletons, the show page a poster and text skeleton.
- **Empty:**
  - Library: "No shows yet" · Add a show and highsea finds each episode, downloads it and files it here. · **Discover shows**.
  - A filter with no matches: "No shows match. Try another filter."
  - A show with no seasons: "No seasons yet" · TMDB hasn’t listed any episodes for this show yet.
  - Files: "No files yet" · Episodes show here as they’re imported into {path}.
  - Discover, no results: "Nothing matches "…"" · Try the original title, or a genre.
- **Error:** an id that isn't a show here shows "That show isn’t in the library." with **Go to Shows**.
- **Live:** every page follows `shows.updated`: Search turns missing episodes to Downloading, and a monitor switch updates the counts.

## Interactions

- **Monitor:** the show's, a season's and an episode's switches save at once. A season's switch sets every episode in it; an episode's sets its season on while any episode in it is monitored.
- **Search:** the header, a season's and an episode's buttons look for what's monitored and missing or below its cutoff, then toast "Searching for {what}" · "{n} episodes to find. Follow it in Activity.", or "Nothing to search for in {what}" when every monitored, aired episode has a file at its cutoff.
- **Add:** **Add and search** adds the show, closes, and toasts "{Title} added" with **Open**, which goes to its page.

## Data

- `shows.list()`: the library's rows (`AdminShow`), with `episodes: { monitored, have, total }`, `size` and `nextAiring`.
- `shows.get(id)`: a show with its seasons and episodes (`AdminShowDetail`).
- `shows.rootFolders()`: the folders shows are kept in. Settings › Media management's list per kind replaces it once it lands.
- `series.discover({ query })` (films' parameters less `people` and `runtime`, plus `status` and `network`; [movies.md › Data](movies.md#data)), `series.discoverOptions()`, `series.discoverNetworks({ query: { query?, id? } })` (`source`: `tmdb`, or `library` before TMDB's list), `shows.add(input)` (`AddShowInput`: the folder, profiles, `monitor`, `seasonFolders`, `search`).
- `shows.edit(id, patch)`, `shows.monitorSeason(id, season, on)`, `shows.monitorEpisode(id, episodeId, on)`, `shows.search(id, { season?, episode? })` (returns `{ searched, found }`), `shows.remove(id)`.
- `movies.qualityProfiles()` and `movies.languageProfiles()`, shared with movies until profiles are per kind.
- `metadata.person(id)` gains `shows`: each show they're in, marked `inLibrary`, with their role.
- `series.unmatched()`, `series.matchUnmatched({ path, show? , episodes? })`, `series.dismissUnmatched({ path })`, `series.refresh(id)`.
- Topic: `shows.updated`.

## Not drawn yet

- A show's page before it's added (movies have one, ADR 0014), its cast and crew, and its history. The TV series phase scopes them.
- Interactive search for an episode or season, and the delete-files choice on Remove reaching the mock.
- Deleting one episode's file (C: B's Shows folders are read-only), and an episode's subtitles in the admin.
