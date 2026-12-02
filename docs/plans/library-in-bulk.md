# Plan: managing the library in bulk

- **Status:** scoped on 2026-12-02 (HT-166), waiting for the owner's answers. Nothing is built, prototyped or changed in the contract.
- **Asked for by the owner on 2026-12-02,** in their words: "something that we should consider adding to the admin is the following: 1. the ability to easily merge library folders, choosing the main folder to merge the others into. 2. the ability to easily choose which video file to keep, especially in terms of monitored media that has been upgraded to a higher quality profile. 3. the ability to mass-manage things like: library items, downloads, wanted, etc. 4. the wanted page should allow easy change to unwanted on items."
- **Gate:** five parts, A to E ([below](#the-parts-and-their-size)); the owner reviews each before the next starts. Every part that draws a page starts from a prototype the owner approves.
- **Parent plan:** [phase-5-real-use.md](phase-5-real-use.md) (the owner's real library is what raised it); [phase-3-server.md](phase-3-server.md)'s standing rules apply.

## Read first

1. This plan's [Where things stand](#where-things-stand): it says what highsea does today for each of the four, with `file:line`. Several things the owner may assume exist don't (a file can't be deleted from the admin; a movie's folder can be changed without its files following). Read those first.
2. [movies.md](../product/movies.md) (Library A5, bulk bar, Remove), [shows.md](../product/shows.md), [wanted.md](../product/wanted.md), [activity-downloads.md](../product/activity-downloads.md), [manual-import.md](../product/manual-import.md), [settings.md](../product/settings.md) (Media management).
3. ADRs [0012](../adr/0012-unified-media-item-model.md) (items and versions), [0031](../adr/0031-quality-and-the-decision-engine.md) (profiles, cutoff, upgrades), [0039](../adr/0039-importing.md) (the import pipeline, the recycle bin, hardlinks), [0045](../adr/0045-automation.md) (Wanted's search), [0063](../adr/0063-libraries-highsea-only-reads.md) (read-only folders, `assertWritable`), [0064](../adr/0064-shows-on-the-server.md) (episodes, multi-episode files), [0022](../adr/0022-job-queue.md) (jobs are safe to repeat).
4. The code named below, above all `packages/media/src/shared/transfer.ts`, `housekeeping.ts`, `root-folders.ts`, `packages/media/src/movies/scan.ts` and `import.ts`, and `packages/admin/src/library.tsx` (the one page that has a full bulk bar).
5. [streaming-quality.md](streaming-quality.md): a title may keep several versions on purpose, and playing picks between them.

## Goal

The owner can run a library of thousands of titles from the admin without opening each one. Four things are true when this is done:

1. **Wanted** says "stop wanting this" on a row, or on many, and says how to undo it.
2. **Every table that lists things to act on** selects the same way (a checkbox, a range with shift, all that match the filter) and shows the same bar with the count and the actions that fit that page.
3. **A title with more than one file** shows them side by side, says which the profile prefers, and lets the owner keep one and send the rest to the recycle bin. A list of every such title finds them, and leaves alone the ones kept on purpose (a 4K and a 1080p version). Upgrades can keep the old file until the owner chooses.
4. **Several library folders become one.** The owner picks the main folder; highsea shows what would move, then moves each title's folder into it with the import's own naming, safely and repeatably, and removes the others from the library.

## Out of scope

- **Anything a bridge to another app would be.** highsea replaces the *ARR suite; Radarr's and Sonarr's documented behaviour is background for what owners expect, and nothing here reads or writes their data ([no compatibility APIs](../adr/0011-no-compatibility-apis.md)).
- **Music.** Music's folders are read where they are and grouped by tags ([ADR 0065](../adr/0065-music-on-the-server.md)); there is no per-title folder to merge. Music's library gets the selection pattern when the owner asks, as a follow-up.
- **Deduplicating by content** (the same film under two TMDB ids, a hash of the bytes). Out; the plan finds duplicates by title and version only.
- **Changing what a quality profile means** or the decision engine's rules. Only what happens to the file an upgrade replaces changes, behind a setting.
- **A show's folder moving between roots with the show's own naming changes** beyond what an import does (renaming a whole existing library to a new format stays Library import's `rename`).
- **The clients** (phone, TV, web). Bulk management is the admin's.
- **Torrent-level priority and queue order** in Downloads. The engine has none today (only per-file priority, `packages/api-contract/src/downloads.ts:44,206`); a queue order is a feature of the engine, not of bulk selection. See question 9.

## Where things stand

### 1. Folders

- **A root folder is a path of one kind** (`movies`, `shows`, `music`), marked read-only when highsea only reads it (`packages/db/src/schema/media.ts:564-577`, ADR 0063). `rootFolders.assertWritable` is the one check before every write (`packages/media/src/shared/root-folders.ts:251`), and `readOnlyAt` answers which root a path is under (`:212`). A film's row keeps its `rootFolder` and `path` (its folder); its files are `media_files` rows with their own absolute `path` (`media.ts:583-608`).
- **One item per film:** `media_items` is unique on `(type, tmdbId)` (`media.ts:369`). So a film that sits in two folders on disk is one item and one stray copy. Library import says so: a show "is already in the library, in {path}" (`packages/media/src/shows/library-import.ts:304,324`), and a batch refuses two folders matched to one movie (`packages/media/src/movies/library-import.ts:557`). The stray copy is not a second version; highsea doesn't track it.
- **The owner's setup:** one managed movies folder and a read-only one beside it, among several (Phase 5's log: a second writable Movies folder, `/data/media/movies-highsea`, was added on the owner's word, [phase-5-real-use.md:245](phase-5-real-use.md); the library is about 1,360 film folders, 273 shows, [:41-55](phase-5-real-use.md)).
- **Changing a film's folder moves nothing.** `MovieUpdate.rootFolder` is "Another root folder, by path. Nothing moves on disk until there are files" (`packages/api-contract/src/movies.ts:139`), and `update` sets `rootFolder` and `path = join(rootFolder, basename(row.path))` on the row only (`packages/media/src/movies/library.ts:661-667`). For a film that has files, its folder row now names a folder that doesn't exist, while `media_files.path` still points at the old files. Nothing breaks at once (playback reads the file's path), but the library says one thing and the disk another. This is a finding this plan fixes in part D, and the owner may want to know it today.
- **A show's folder can't change:** `update` refuses with `root-folder-move`, "highsea would have to move its files" (`packages/media/src/shows/admin.ts:299-304`).
- **What moves files today:** the import's `transfer` (`packages/media/src/shared/transfer.ts:1-13`): hardlink (falls back to a copy on `EXDEV`, `EPERM`, `ENOTSUP`, `:49`), copy with `COPYFILE_FICLONE`, or move (`rename(2)`, and across filesystems a copy then the source unlinked). Each writes a `.partial` beside the destination and renames it into place, so a crash never leaves half a file under the library's name and a repeat finds the finished file. Library import's optional rename moves a whole folder with `fsp.rename(folder, dest)` inside one root (`library-import.ts:623`). The names come from `folderFormat` and `fileFormat` (`buildFolderName`, `targetName`, Settings › Media management).
- **What watches for change:** the library scan (every 12 hours, and after a change seen by the watcher) records a file that appears against a version without a file, probes a changed one, and **removes a file that is gone, and with Stop monitoring deleted files on (the default), unmonitors the movie** (`packages/media/src/movies/scan.ts:1-20,209`; `packages/media/src/shared/settings.ts:56`). A merge that moves files must not look like that to the scan; see [Risks](#risks).
- **Hardlinks and seeding:** a download is hardlinked into the library, so the torrent keeps seeding the same bytes; once its rule is met, the torrent goes with its data "only if the import made its own copy" (ADR 0038). A hardlink is two names for one inode. `rename(2)` of one name leaves the other, so moving a library file leaves the seeding torrent intact, but a copy-then-unlink across volumes would break the pair and leave seeded data as the only copy of the old bytes.

### 2. Files and versions

- **A film has versions, each with its own profile and at most one file** (`versions.fileId`, `media.ts:403-422`; `media_files.versionId`, `:583-608`). A multi-episode file is one `media_files` row that each episode's version points at (ADR 0064). Streaming quality picks between versions when playing, and prefers the one that needs the least work away from home ([streaming-quality.md](streaming-quality.md) § A lighter version away). So "several files for one title" is, in the data, "several versions with a file each", and the owner adds versions on purpose (`movies.addVersion`, `removeVersion`, `packages/api-contract/src/movies.ts:485-520`).
- **An upgrade replaces, and by default deletes.** When an import approves a better release for a version that has a file, `existing` is `recycle`d and its row deleted in the same transaction (`packages/media/src/movies/import.ts:536-556,593-597`; shows, the same per episode, `packages/media/src/shows/import.ts:15-18,308-356`). `recycle` moves the file into `{bin}/{folder}/` or, **when no recycle bin is set, deletes it** (`packages/media/src/shared/housekeeping.ts:17-60`), and the default is no bin (`recycleBin: ''`, `recycleBinDays: 7`, `shared/settings.ts:59-61`; the Settings field says "the bin" only when filled in). A recycled file stays for `recycleBinDays`, then a job removes it (`emptyRecycleBin`, `:63-95`). So an upgraded file is gone, usually at once, and the owner never chose.
- **The decision:** `upgrade` and `cutoff` specifications in `@highsea-tv/quality`: a profile has a cutoff and `upgradeAllowed`, and a release is approved as an upgrade only above the file's quality, revision and format score ([ADR 0031](../adr/0031-quality-and-the-decision-engine.md), `packages/quality/src/decision.ts`). "Cutoff unmet" is a stored column kept by the import and by profile changes (`cutoffUnmet`, `movies/library.ts:640-654`).
- **Nothing in the admin deletes a library file.**
  - `recycle` has two callers, both imports (`movies/import.ts:542,554`, `shows/import.ts:310,354`).
  - Movie Remove's **Also delete its files from disk** reaches `remove(tmdbId, { deleteFiles })`, which removes the rows and **logs `deleteFiles` and does nothing else** (`movies/library.ts:692-701`; its own comment says "checkpoint 6 fills this in", and none did). The bulk `delete` says the same (`:801`). The contract and the dialog promise the deletion ("Files stay on disk unless `deleteFiles` is true", `movies.ts:464`).
  - A show's Remove with files is refused with 409, "highsea doesn't delete a show's files yet" (`shows/admin.ts:361-378`), because Shows' folders were read-only in Part B of Phase 5.
- **What the pages show of a file:** the film's **Files** tab lists each version with its size and streams and no action (`packages/admin/src/movie-detail.tsx:1195-1249`); the show's Files tab lists every file once (`show-detail.tsx:1008`). The file carries `quality`, `releaseGroup`, `sceneName`, `edition`, `mediaInfo` (the probe), `transfer`, `resolution`, `hdr`, `videoCodec`, `addedAt` (`media.ts:583-608`), so every comparison this plan wants is already stored.
- **Two files for one episode** is the owner's open decision, recorded in [phase-5-real-use.md:319](phase-5-real-use.md) and again under "Left" (`:321`): `Invader Zim S01E02B` and its kind are the A and B halves of one TMDB episode; "one episode holds one file, so the B half can only be ignored; two files for one episode wait for a decision." Nothing since has decided it. This plan takes it in as [question 6](#open-questions-for-the-owner).
- **Not today:** a way to see every title with more than one file; a way to choose a file; a setting that keeps the old file on upgrade.

### 3. Mass actions, page by page

Selection and a bar are written out twice, in `library.tsx` and `shows-library.tsx`, not as a library part. `packages/ui/src/native/table.tsx` draws the rows (`TableRow` takes `selected`, `:351-396`) and `Checkbox` is the library's (`packages/ui/src/native`), but the selection state, the header's select-all, the bar's tint and its buttons are each page's own. No page selects a range with shift. (`bun run one-place` exists to catch the same thing defined twice.)

| Page | One row today | Many today |
|---|---|---|
| **Movies** (`library.tsx`) | the title's page: Edit (monitored, availability, language profile, folder, tags), versions, Search, Interactive search, Refresh, Change artwork, Remove (with an unwritten delete-files) | checkbox per row; the header's box ticks **every movie that matches**, drawn or not (HT-57; `library.tsx:314,502`). One route, `POST /movies/bulk`: monitor, unmonitor, `setQualityProfile` (first version only), `setLanguageProfile`, search, refresh, `setTags` (add, remove, replace), delete with `deleteFiles` and `exclude` (`movies.ts:150-195`, `:390-402`). Search leaves out films in read-only folders. Not there: change folder, add a version |
| **Shows** (`shows-library.tsx`) | the show's page: Edit (monitored, profile, language, seasonFolders; folder refused), season and episode monitor switches, Search, Releases, Remove | checkbox and the same bar, but **no bulk route**: the page calls the single route for each id in turn (`shows-library.tsx:207-217`). Monitor, unmonitor, profile, search, remove (remove with files is refused). Shows have no tags in the bar today |
| **Wanted** (`wanted.tsx`) | **Search** per row (`:348`); the title opens its page | none to select. **Search all {n}** for the list shown (`:302`); `POST /wanted/search` takes `{ ids }` or `{ all }` and movies, or episodes as `{ show, season, episode }` (`wanted.ts:184`). **No way to stop wanting a row** except opening the title |
| **Activity › Queue** (`activity.tsx`) | Pause or Resume on hover; More: Import without the blocked file, Blocklist and search again, Remove from queue (asks) | none. Pause all and Resume all are in Downloads, not here |
| **Activity › History, Blocklist** | Blocklist: **Unblock** per row; history has none | none (the route to clear history exists and the page leaves it out, activity-downloads.md) |
| **Downloads** (`downloads.tsx`) | the torrent's sheet: Pause or Resume, Open the movie, Remove (with or without data), per-file priority | **Pause all, Resume all** for everything (`:130-160`); no selection. No limit or priority for one torrent |
| **Manual import** (`import.tsx`, A17) and **Library import** (`library-import.tsx`) | a version select per row | checkbox per row and **Import n**; selects the sure matches for you (`library-import.tsx:148`). A batch, not a bar of actions |
| **Discover** | **Add** opens the add dialog for one title | none: adding many is one at a time |
| **Shows › Unmatched** | Match or Dismiss per row | none |

The routes that do take many are `POST /movies/bulk` and `POST /wanted/search`; everything else is one id. The contract's habit for many is one POST with a discriminated `action` and an `ids` array of 1 to 10,000 (`BulkInput`, `movies.ts:150-195`), answering `{ ids, missing }`, and the bar then toasts the count (`library.tsx:197-205`).

### 4. Wanted, and what "unwanted" is

- **What Wanted is in the data.** Missing: a monitored movie past its minimum availability with a version that has no file; Cutoff unmet: a monitored movie whose file is under the cutoff of a profile that allows upgrades, from the stored `cutoffUnmet` column. Episodes are the same with the show, season and episode monitored and aired. Episodes of a show in a read-only folder are left off both lists and out of Search all (wanted.md; `movies/wanted.ts`, `shows/wanted.ts`; `GET /wanted/missing|cutoff` and `…/episodes`, `wanted.ts:140-171`).
- **So a row leaves Wanted when it is unmonitored,** not when it's deleted or hidden: every list requires `monitored`. The status is then `unmonitored` (`LIBRARY_STATUSES`, `media.ts:34-40`), the library keeps the row and its file, the title keeps playing.
- **The pieces exist and aren't reachable from Wanted:** `movies.update({ monitored })`, the bulk `unmonitor`, a season's `PUT /series/{id}/seasons/{season}/monitored` and an episode's `PUT /series/{id}/episodes/{episodeId}/monitored` (`series.ts:602-627`), and the show's `monitored`. The library's tabs have no Unmonitored tab (movies.md: All, Available, Wanted, Downloading, Not released), so an unmonitored film is found by sorting and the Monitored column.
- **Three things are not "unwanted":** removing a title from the library (its rows go; the files stay), blocklisting one release (the queue's **Blocklist and search again**, which keeps the title wanted and bars one release), and the import list's `exclude` (keeps a list from adding it again). The plan keeps the words apart: the row action says **Stop monitoring**.

## Background: what owners expect from Radarr and Sonarr

Cited for expectations, not copied (ADR 0031's clean-room rule stands).

- **Mass editing is a mode of the library.** Radarr's Library has a "Movie Editor / Movie Index - Toggle between Mass Editor mode and Movie Index (Library) mode" and "Search All / Search Filtered / Search Selected" ([Radarr Library](https://wiki.servarr.com/radarr/library)); its collections page applies Monitor, Quality Profile, Minimum Availability and Root Folder to selected collections from a footer. highsea's bar over the library already matches that shape; what it lacks is the same bar elsewhere.
- **Deleted files and upgrades:** "Recycling Bin - Movie files will go here when deleted instead of being permanently deleted", with a cleanup age; "Unmonitor Deleted Movies - Movies deleted from disk are automatically unmonitored in Radarr"; "Delete Empty Folders - Delete empty movie folders during disk scan and when movie files are deleted"; and a Minimum Free Space toggle that stops an import that would leave too little room ([Radarr Settings › Media Management](https://wiki.servarr.com/radarr/settings)). highsea has the first two and the free-space check's idea; the merge reuses the third as a rule and the fourth as a check.
- **Radarr's wiki says little about moving a library between root folders** in what was readable for this plan; the plan doesn't rely on what the app does there. Where highsea differs, it's the documentation of the tools (below) that decides.
- **Wanted's "unwanted" in Radarr and Sonarr is the monitor toggle** (a title's, a season's, an episode's): the same meaning this plan gives it.

## The parts, and their size

The work is medium to large. Part A is tiny, B is the widest, C fixes a gap, D moves files and comes last.

| Part | What | Size | Needs a prototype | Checks |
|---|---|---|---|---|
| **A. Unwant from Wanted** | Stop monitoring per row and in bulk, with Undo; the same for a season and a show from an episode's row | about 1 day | yes (one round, below) | contract and server tests for the three levels and undo; the page's DOM test; the Wanted web sweep |
| **B. The bulk pattern, then the pages** | **B1:** one `useSelection` and one `BulkBar` in the library, shift-click ranges, all-that-match; Movies and Shows on them, a real `POST /series/bulk`. **B2:** Wanted, Activity's queue, Downloads and the lists that earn it | 3 to 5 days | yes | one-place check; selection unit tests (range, filter, all matching); bulk routes' tests with partial failure; the web sweeps of Movies, Shows, Wanted, Activity, Downloads |
| **C. Choose the file to keep** | the delete-a-file service (recycle bin, rows, announce), then the Files tab compare and Keep, "More than one file" list, **Keep the old file on upgrade** setting, and the episode halves decision | 4 to 6 days | yes | service tests against a temp folder (recycle, no bin, a hardlinked file, a multi-episode file); a mock of every refusal; the sweep; the NAS check on a copy |
| **D. Merge folders** | the plan job (dry run), the move job, progress, stop and run again, Edit's folder change on the same job; films first, shows second | 5 to 8 days | yes | the job against temp folders with the filesystem injected to force `EXDEV` and a crash at each step; a re-run test; the scan-while-moving test; then the NAS, read-only first |
| **E. The close** | specs, guides, screenshots, ADR sections, changelog | 1 day | no | `bun run lint`, the docs build, the guide's screenshots |

**One prototype round covers A, B, C and D's screens** ([question 1](#open-questions-for-the-owner)): the selection bar on Movies, Shows, Wanted, Activity and Downloads (A4-style flows in `design/prototypes`), Wanted's row action and undo, the Files tab's compare and the duplicates list, and the merge dialog with its dry run and progress. The owner reviews once; the builds each gate on their own. The merge screen's copy waits on the answers to questions 2, 3 and 5, so if the owner prefers, D's prototype is a second round after those.

## Part A: unwant from Wanted

**Behaviour.** Each row gets **Stop monitoring** on hover and in its More menu. On an episode's row the menu also offers **Stop monitoring this season** and **Stop monitoring {show}**. On the Cutoff unmet tab the same action reads **Stop upgrading**, since the file stays and the title simply stops looking for better ([question 7](#open-questions-for-the-owner)). The toast names what happened and has **Undo** ("{Title} isn't monitored anymore. Undo").

**What it does.**
- A film: `monitored = false` (the existing bulk `unmonitor`, `movies.ts:150-195`). Status becomes `unmonitored`; if it has a file, the title keeps playing and the library still lists it; `cutoffUnmet` is recomputed as Wanted needs monitored.
- An episode: the episode's monitored switch off (`series.monitorEpisode`). A season: `monitorSeason` (every episode in it). A show: `update({ monitored: false })`.
- Nothing is deleted, blocklisted, or removed from the library, and no file moves.
- **Database:** `media_items.monitored`, `status`, `cutoffUnmet` and the next-search fields of the rows touched (the same update `unmonitor` already makes); `wanted.updated` and `movies.updated` / `shows.updated` are announced so the open tables follow.

**Undo:** the toast's Undo calls the same route with `monitor`; after the toast, the film's page, the library's Monitored column and the new **Unmonitored** tab ([question 7](#open-questions-for-the-owner)) put it back. It is not a destructive action, so there is no confirmation for a row; the bulk form confirms past 50 rows.

**What can go wrong.** A season or show unmonitor from an episode's row touches many episodes: its label says how many ("Stop monitoring season 2 · 8 episodes"). A read-only folder's titles aren't on the list, so a row never asks for a write the folder forbids (it's a database change, so ADR 0063 allows it anyway). Racing a search that has just grabbed the film: the grab stands, and the title is then simply not monitored.

**Routes.** None new for films. Shows gain the bulk route in B1; until then A uses the single routes, a loop of at most one season. Wanted's bulk form in B2 sends the bulk action.

## Part B: the bulk pattern

### The pattern (B1)

One library part, `useSelection` and `BulkBar` in `packages/ui/src/native` (beside `table.tsx`, the one place), used by every page; `library.tsx` and `shows-library.tsx` stop defining their own.

- **Selecting.** A checkbox per row. **Shift-click** ticks the range from the last ticked row to this one, in the order shown; on a keyboard, Shift+Space does the same on the focused row. The header's box ticks the rows **on the page** when pressed once; the bar then offers **Select all {n} that match** (the whole filter, the way the library's header box already does, HT-57), and Clear. The selection is of ids, survives filtering and sorting (as Movies' does today), and clears after an action succeeds. The rows keep their `aria-selected`, the bar its own live region ("3 selected").
- **The bar.** Appears under the toolbar once a row is ticked, tinted `accent-soft` as today: "{n} selected", the page's actions, Clear. A few primary buttons and one **Edit** menu, as Movies' has. Disabled actions say why (a read-only folder, no indexer) in a tooltip.
- **Confirmation.** Only for what's hard to undo: remove from the library, anything that deletes files, remove from the queue with data. The dialog says the count, what happens to the files, and for file-deleting actions names the recycle bin ("Moves 12 files to the recycle bin; they're deleted after 7 days" or "Deletes 12 files for good: no recycle bin is set"). Past 50 titles it also asks for the number to be typed ([question 8](#open-questions-for-the-owner)); a file-deleting action adds the total size.
- **Progress and partial failure.** A bulk route answers at once for what it can do in the database, and queues the rest as jobs (search, refresh, file deletions). The toast counts what was done and what was skipped, with a **Details** link opening the list ("12 changed, 2 skipped: 2 are in a folder highsea only reads"). A failure for one row never stops the rest; the answer carries `skipped: [{ id, reason }]` beside `ids` and `missing`. For file work the bar shows a progress line from the job's events (the page's work in hand, HT-106, draws the spinner on each row).
- **The API.** One bulk route per resource, in the shape the contract already uses: `POST /movies/bulk` (exists), `POST /series/bulk` (new, B1; the page today loops over the single route), `POST /wanted/bulk` (B2: `unmonitor`, `search`), `POST /queue/bulk` and `POST /torrents/bulk` (B2: `pause`, `resume`, `remove` with `deleteData` and `blocklist`). Each is a discriminated union on `action` with `ids` 1 to 10,000, staff only, and answers `{ ids, missing, skipped }`. One call against many single calls: one transaction where it's the database, one announce for the whole set (the movies' bulk does this, `announce(events, ids, { many })`), and the events don't flood the clients.

### Which actions each page gets

| Page | Actions in the bar | Exists | New |
|---|---|---|---|
| **Movies** | Search, Edit: Monitor, Stop monitoring, Quality profile (first version; a choice of which version is question 10), Subtitle languages, Add or Remove a tag, **Move to folder** (part D), **Keep one file** (part C, for the selected films with more than one file); Refresh, Remove (library only, or with files) | monitor, unmonitor, profile, language, tags, search, refresh, delete | shift-click, select all that match as a bar line, Move to folder, delete **with files made real** (C), Keep one file |
| **Shows** | the same as Movies, with Stop monitoring on the show (a season or episode is done on the show's page) | each by a loop | `POST /series/bulk`, tags, Move to folder (D), delete with files (C) |
| **Wanted** | Search, **Stop monitoring**; on Cutoff unmet **Stop upgrading** | Search all, Search per row | selection, `POST /wanted/bulk` |
| **Activity › Queue** | Pause, Resume, **Remove from queue** (with the delete data choice), **Blocklist and search again** | each per row | selection, `POST /queue/bulk` |
| **Activity › Blocklist** | **Unblock** | per row | selection |
| **Downloads** | Pause, Resume, Remove (with or without data), **Set category**; change priority only if the engine gains it (question 9) | per torrent, pause all, resume all | selection, `POST /torrents/bulk`, set category |
| **Manual and Library import** | unchanged: their own batch buttons stay; they adopt `useSelection` for shift-click | checkboxes and Import n | shift-click only |
| **Discover** | **Add n** with one folder, profile and monitoring for all | one at a time | the bar on a grid of cards (a prototype question; see 11) |
| **More than one file** (C) | Keep the preferred, Open, Dismiss | none | the new list |

What each action does to disk and database is the page's single action done n times (monitor flags, a profile id on a version, a tag join row), except the three that touch files, which are jobs: delete with files, keep one file, move to folder.

**What can go wrong.** A bulk route half-done when the server stops: file work is a job per title ([ADR 0022](../adr/0022-job-queue.md)), so a restart resumes what's queued and never repeats a finished one. A wrong selection (select all that match then Remove): the confirmation names the count and the first few titles and, for files, the size. A page that selects a row the server then can't act on (read-only folder, an episode of a non-monitored show): the route skips it with a reason, never fails the whole call.

## Part C: choosing the file to keep

### What a "title with more than one file" is

Because one version holds one file, the cases are:

1. **More than one version with a file.** Deliberate by default: the owner added a 4K and a 1080p version ([streaming-quality.md](streaming-quality.md)), and playing picks between them. **Never flagged** as a duplicate when their files sit in different resolution tiers (2160 against 1080, and so on). Flagged only when two versions of one title sit in the **same tier** (two 1080p files with different profiles, or the same profile twice), which a person adds by mistake or by a profile change.
2. **A better file arrived and the old one was kept.** Possible only with the new setting below.
3. **A stray video in the title's folder** that highsea hasn't recorded (the scan records a new file only against a version without a file, `movies/scan.ts:1-20`). This is "the same film twice on disk". It has no version row, so the tab shows it as **Not in the library** with Add as a version, Open the folder and Delete.
4. **The same film in another root folder** (the merge case, part D): its folder is the stray, and merge decides.
5. **The halves of one episode** (`S01E02A`/`B`): [question 6](#open-questions-for-the-owner).

Told apart by two stored facts: a version row (so deliberate) against none, and the resolution tier of the file (`media_files.resolution`, `:583-608`), so "a 4K and a 1080p" stay quiet and "two 1080p" speak up.

### Where it shows

- **The film's and the episode's Files tab becomes a compare** when there is more than one file: a column per file, and a row for each of the facts the file already carries: resolution, video codec, HDR, audio (the probe's best track and channels), subtitles, size, bitrate (size over runtime), release group and release name (`sceneName`), when it arrived (`addedAt`), the quality and format score highsea gave it, and **the one the profile prefers** marked (the decision engine's ranking: quality, revision, then format score, `ranking.ts`). Each has **Keep this one**; the others get **Move to recycle bin** (or **Delete**, if no bin is set; see question 4). **Keep both** stays as a version.
- **A list of every title with more than one file:** a **More than one file** view in Movies and Shows (a filter chip beside the status tabs: it counts, and opens with the compare inline), and a **Library health** line on the dashboard. It lists what's flagged by the rules above; each row says why ("two 1080p versions").
- **The bar's Keep one file** applies "keep the one the profile prefers" to every selected title, after a dry run listing what will go.

### What happens to the ones not kept

Through one new service, the only way highsea deletes a library file on the owner's word (it replaces the stub in `remove` and the refusal in a show's Remove):

1. `assertWritable(path)` (ADR 0063): a file in a read-only folder is never touched, and the action says so.
2. `recycle(path, bin, now)` (`housekeeping.ts:17`): into the bin where one is set, else deleted (and the dialog says which beforehand).
3. In one transaction: the `media_files` row is deleted (its `subtitle_files` rows go by cascade, `subtitles.ts:77`), the version's `fileId` cleared, `cutoffUnmet` recomputed; sidecar subtitles beside the file go to the bin with it; announced.
4. If it was the version's only file, the version stays and the title goes back to Wanted if monitored, unless **Unmonitor deleted** is on, which only applies to a file the *scan* found gone, not one the owner sent away (a new rule, noted in the ADR).
5. A hardlink: if the library file is hardlinked to a seeding torrent's data, removing the library name leaves the torrent's. The recycled file's time stays unchanged while it has other links (ADR 0039's rule).

`deleteFiles` on Remove and the bulk delete call this service, so those stop promising what they don't do. This is the first thing C builds, and it is a fix to a documented behaviour, not new scope.

### What an upgrade does from now on

A setting in Media management › Importing: **When a better file arrives:** *Replace the old file* (today) or *Keep both until I choose*. Recommended default for new installs: **Replace, into the recycle bin** (so keep today's behaviour, but offer a bin by default). "Keep both" makes the new file the version's file and leaves the old one as a second `media_files` row on the **same version**, flagged `replaced` (nothing else changes: it stays on disk where it was, not served, not counted against the profile). The title then appears in More than one file with the old and new side by side, and the compare offers **Keep the new** (default) and **Keep the old**. This needs `media_files` to carry more than one row per version (the schema allows it: `versionId` isn't unique; `fs.find` in the Files tab takes the first today) and a flag column on it: a migration through `bun run generate`. Disk use grows until the owner chooses, so Storage says how much is waiting ("14 old files · 63 GB").

### What can go wrong

- **Deleting the wrong file.** The compare marks the preferred one, preselects nothing for deletion, and the destructive button names the file it removes ("Move `Sintel.2010.Bluray-1080p.mkv` to the recycle bin"). A film whose only file this is cannot reach Delete from the compare (Keep must name one that stays).
- **No recycle bin set** (the default today). The first time the owner meets a delete, the dialog says plainly that it is permanent, and offers to set a bin. [Question 4](#open-questions-for-the-owner) asks whether the default changes.
- **A file with other names:** a hardlinked or still-seeding file. Safe as above; the dialog says "also seeding".
- **A multi-episode file** held by several episodes: Keep one acts on the file, so it leaves all its episodes (`importing`'s rule that a file still holding another episode stays, `shows/import.ts:344-356`, is kept: the compare lists the episodes it holds).

## Part D: merging folders

### What it means

The owner picks a **main** root folder of a kind, and other root folders of the same kind to **merge into it**. After it:
- every title whose folder is in another listed root has its folder moved into the main root, its files moved with it, with the same naming rules as an import (`folderFormat`, `fileFormat`, `targetName`);
- the `media_items.rootFolder` and `path`, and each `media_files.path` (and its subtitle sidecars' paths, which are stored against the file), are rewritten;
- the other root folders are removed from the library (the existing `DELETE /rootfolders/{id}` already refuses while titles are filed under it, `movies.ts:603-615`, so it passes only when the moves are done);
- nothing is ever overwritten, and nothing in a read-only folder is touched.

It is **per kind** (films into a movies root, shows into a shows root) and refuses mixing kinds.

### Two stages: a plan, then the moves

1. **The plan (dry run).** `POST /rootfolders/{id}/merge/plan` with the sources, writing nothing, answers a list of **every move**: title, from, to, size, method (rename, hardlink-preserving copy, or copy), and **every conflict**:
   - a title whose target folder already exists in the main root (the same film in both: the stray copy of case 4 above);
   - two titles that would take the same name;
   - a title in a read-only source (cannot move; a **copy** may be offered, which leaves the source, so it is the owner's choice and a separate action: [questions 2 and 3](#open-questions-for-the-owner));
   - a source and a main on different volumes (the move is a copy, and says how long and how much space);
   - not enough free space on the main's volume (see below);
   - unreadable sources (a disk not mounted: the whole source is refused, as the scan skips an unreadable root so "a missing disk never reads as every file deleted", `scan.ts:1-20`).
   The plan page shows totals ("214 titles, 1.8 TB, 12 conflicts, will copy across volumes") and downloads as a list. Nothing runs until the owner presses **Move {n} titles**, and the plan is kept: the move job runs the plan that was approved, and refuses if the library changed under it (a title removed or moved since).
2. **The moves.** One job per title ([ADR 0022](../adr/0022-job-queue.md)), a queue, not one giant task. For a title:
   1. `assertWritable` on source and main; free-space check on the main's volume with a margin.
   2. Create the target folder; for **each file**, `transfer` in `move` mode: on one filesystem a `rename(2)`; across filesystems a copy to `.partial` beside the destination, rename into place, **verify the size (and the modification time kept), then unlink the source**, as `transfer.ts` already does (`:1-13,97,124`).
   3. In **one transaction**, rewrite the item's `rootFolder` and `path`, each file's path and sidecars'. Only then remove the (now empty) source title folder, never recursively and never when anything remains in it.
   4. Announce, and write a history entry per title ("Moved from `…` to `…`").
   A title already moved is found moved and skipped, so the job is safe to repeat and **stopping it is safe at any time**: the title in flight is finished or untouched, never half. **Stop** and **Run again** are buttons; a server restart resumes.

### Cited, not experimented

- `rename(2)`: "EXDEV: oldpath and newpath are not on the same mounted filesystem" ([rename(2)](https://man7.org/linux/man-pages/man2/rename.2.html)); Node's `fs.rename` is that call ([Node.js fs](https://nodejs.org/docs/latest-v24.x/api/fs.html#fsrenameoldpath-newpath-callback)), so across volumes the code must copy and unlink, as ADR 0039 and `transfer.ts` already say. Within one filesystem a rename is atomic: "If newpath already exists, it will be atomically replaced" (the same page), which is why the job never renames over an existing path; it checks first and, if anything is there, it's a conflict.
- Hardlinks: `link(2)` fails with `EXDEV` across filesystems ([link(2)](https://man7.org/linux/man-pages/man2/link.2.html)). A moved file keeps its inode on one filesystem, so a seeding torrent's other link survives; across filesystems the copy breaks the pair, and the plan says "this title's torrent will stop sharing a file with the library" before anything is copied.
- Copy-on-write: `COPYFILE_FICLONE` attempts a copy-on-write reflink and falls back to a plain copy where the platform has none ([Node.js fs.copyFile](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscopyfilesrc-dest-mode-callback)), and the clone ioctl works only between files on one filesystem ([ioctl_ficlone(2)](https://man7.org/linux/man-pages/man2/ioctl_ficlone.2.html)).
- Synology: "File fast clone is supported by SMB, AFP, and File Station on the Btrfs file system" ([Synology DSM Help, File Services › Advanced](https://kb.synology.com/en-global/DSM/help/DSM/AdminCenter/file_service_advanced_introduction?version=7)). That is a File Station and SMB feature of DSM; whether a copy made by highsea inside a container on a volume's shared folder is a reflink depends on the mount and isn't documented by Synology, so the plan **doesn't assume instant copies** and shows the copy's real size. The plan compares the two folders' `stat().dev` to say "same filesystem" or "copy" in the dry run, and the job still handles `EXDEV` when `rename` fails, as `transfer.ts` does.

### The safety rules

- **A dry run first, always.** There is no button that moves before a plan the owner has seen.
- **Nothing overwritten:** the target must not exist; a conflict is listed, never resolved by replacing.
- **Move, verify, then delete the source** across volumes; the source stays until the destination's size matches.
- **Free space:** needs at least the moved bytes plus a margin on the main's volume (as Radarr's Minimum Free Space idea, above), checked for the whole plan and again before each title.
- **Read-only sources can't be moved from.** They may only be merged by copy, and only on the owner's separate say, and the source is untouched.
- **The scan and the watcher mustn't read a move as a deletion.** The title is marked in work (the library's work in hand, HT-106) and its scope skipped by `library.scan` while its job runs; its database rows are rewritten in the same transaction as the end of its moves (so the scan sees all-or-nothing).
- **Seeding torrents** keep working on one filesystem (the link survives a rename); across filesystems highsea says so in the plan before it copies.
- **Subtitles, artwork and NFO beside the files** move with the folder (the folder moves as a whole when it's on one filesystem; across filesystems, file by file in the same job). Anything highsea didn't write and doesn't recognise is moved too, and listed; nothing is left behind by silent filtering.

### A title that exists in both

Case 4 above: the main already holds a folder for the same film (the same TMDB id). The plan's choice per conflict, default **Keep the one the profile prefers** (the compare from part C, run on the two files): *Add as a second version* (the stray becomes a version with a file in the main folder, if it's a different tier), *Keep the better and send the other to the recycle bin*, or *Skip* (leave it, and the source root can't be removed yet). [Question 5](#open-questions-for-the-owner) asks for the default.

### Edit's folder change

Today's Edit › Root folder changes the row only (`library.ts:661-667`), and for a show it's refused. After D both go through the same job for one title: choosing another folder in Edit shows the same plan ("Move 1 film, 4.2 GB, in the same volume: instant") and then moves. For a title with no files it stays as today.

### What can go wrong

- **The scan unmonitors a film mid-move** (`unmonitorDeleted`): handled by the scope skip and the single transaction above, and a test runs the scan between every step.
- **A crash between the copy and the unlink** leaves a copy in the main and the source intact: the next run finds the destination complete (same size and modification time), updates the row and unlinks. Idempotent by ADR 0022.
- **The disk fills.** Checked per title; the job stops with the title untouched, says why, and can run again.
- **A network share that doesn't support hardlinks or renames** (SMB, NFS): the fallback is the copy path; the plan says so.
- **A name that collides after the format** (two films naming the same folder): a conflict, listed.
- **The owner points the main at the wrong root.** The dry run is the guard: the totals and the first titles are shown, and nothing runs until Move is pressed.
- **A partial `.partial` file left by a crash:** removed at the start of the next run, only those named `.partial` by highsea.

## ADRs

- **0073, Bulk management and the files highsea deletes** (new): the one selection and bar part and its rules (shift range, all that match, confirmations, partial failure, one bulk route per resource), "Stop monitoring" as what unwanted means, and **the one service that deletes a library file on the owner's word** (assertWritable, recycle, rows, announce). Also: an owner's delete never triggers Unmonitor deleted.
- **0074, Merging library folders** (new): the plan then moves, per-title idempotent jobs, the safety rules above, what a conflict does, what it never touches (read-only roots), and Edit's folder change moving files.
- **0039, a dated section:** the setting for what an upgrade does with the old file (replace into the bin, or keep both until chosen), the recycle bin's default, and a version's file that may now have a flagged second row.
- **0012, a dated section:** a version may hold an older flagged file besides its current one.
- **0063, a dated section:** a merge reads from a read-only root only as a copy the owner asks for; never moves from it.
- **0064, a dated section:** a show's Remove with files and a show's folder change are no longer refused, once part C and D land; the halves of an episode, as decided in question 6.
- **0045, a dated section:** Wanted's bulk actions and Stop monitoring.

## Risks

- **Data loss is the one that matters, and the plan is built around it:** no delete without the one service; recycle bin offered before any permanent delete; a dry run before any move; never overwrite; verify before unlinking a source across volumes; read-only folders untouched; destructive buttons name the file; bulk confirmations name the count, the size and the bin.
- **The stub that says it deletes and doesn't.** Today's Remove › Also delete its files tells the owner files were deleted and they weren't (`library.ts:692-701`). Part C makes it true; until then it should stay honest. If the owner wants it sooner, a copy fix to the dialog is a one-line change outside this plan.
- **The scan reads a move as a deletion** (above). The same applies to the watcher; both are tested between every step of the job.
- **A mass action on the wrong rows.** Select all that match plus a destructive action is the worst case: the confirmation names the filter, the count, and the first titles.
- **Upgrade "keep both" fills the disk** quietly. Storage shows what waits, and Health warns past a size the owner sets.
- **Hardlinks and seeds on a cross-volume move.** The plan says so before it copies; the owner chooses.
- **Locked screens.** Every change to a page is a prototype first. Where real data forces a change from an approved prototype, it's listed in the checkpoint report.
- **Size.** The selection part touches five pages; B1 lands the part and two pages, B2 the rest, so a regression is one page.

## Checking it

Docs checks per part, then what CI can't: A, B and C the page sweeps for the pages touched (`scripts/sweeps/README.md`), D the NAS (read-only first, then a copy of one title in a scratch root with the owner's go-ahead, never against the live library without it) and the plan page of the merge on the real folder list. Each part's report lists what was proven on temp folders and what only the NAS can show.

## Open questions for the owner

1. **One prototype round, or two.**
   - **Recommended:** one round covering A to D's screens (the bar on five pages, Wanted's row action and undo, the compare and the list, the merge's plan and progress). You review once; the builds still gate separately.
   - Or: two rounds, D's screens after the answers to 3 to 5. Less to throw away if those answers change the merge; one more review for you.
   - Or: prototype only B and C's screens now and design D's after C ships. The merge screen is drawn with the knowledge of how Files works; D starts later.
2. **What "merge" does with titles in a folder highsea only reads.**
   - **Recommended:** refuse to move from a read-only folder, and say how to switch it to managed first (ADR 0063's switch). The safest: nothing about a read-only library is ever written.
   - Or: offer a copy from a read-only source (the source stays; the title then exists twice until you remove the old). Safe for the source, doubles the space, and the old folder can't be removed from the library until it's empty of titles.
3. **Merging from a read-only folder by copying.** Only if you chose the second option above: should it be in the first version of the merge? **Recommended:** no, leave it for after the first real merge; your first merges are between your writable folders. Or: yes, in D. Or: never.
4. **The recycle bin's default.**
   - **Recommended:** on by default, in the data folder (`recycle/`), 7 days, so an upgrade's old file and a file you delete from the admin are recoverable. Costs the space of the old files for a week.
   - Or: keep today's default (no bin, a delete is permanent) and only warn in the dialog. Nothing new on disk; one slip is gone for good.
   - Or: on, with no expiry. Never loses a file; the bin grows until you empty it.
5. **A title that is in both folders.**
   - **Recommended:** keep the better file by the profile and send the other to the recycle bin, listed in the plan so you can change any line. Matches "choosing which video file to keep".
   - Or: add the second as another version when it's a different resolution tier, else the first. Keeps both 4K and 1080p; adds versions you may not want.
   - Or: always skip and list. Nothing decided for you; you resolve each by hand.
6. **Two files for one episode** (Invader Zim's A and B halves, your open decision from 2026-11-19).
   - **Recommended:** keep one file per episode and ignore the B half, as today, but list it under More than one file so it's visible; revisit if you want to watch the halves.
   - Or: let an episode hold two files, played one after the other (a schema change: an episode's version holds many files in order). Faithful to the broadcast; the most work, and every client's player must learn it.
   - Or: map the halves to two episodes by hand (Match each half to its own TMDB number). Works with what exists; needs TMDB to have two entries, which it doesn't for these.
7. **Stop monitoring on Cutoff unmet, and where to find what you stopped.**
   - **Recommended:** the same action with its own words, **Stop upgrading**, plus an **Unmonitored** tab in Movies and Shows so it can be found and put back.
   - Or: only a toast with Undo. No new tab; the unmonitored list is the sort and the Monitored column.
   - Or: a separate **Stop upgrading** that keeps the title monitored for new episodes but not for a better file (a new field). Precise, and a new concept to explain.
8. **How careful a mass delete is.**
   - **Recommended:** a confirmation that names the count, the size and where the files go; past 50 titles also type the number. Hard to do by slip.
   - Or: the confirmation alone. Faster; a mis-click on a large selection is possible.
9. **Priority and order in Downloads.**
   - **Recommended:** no torrent-level priority now; bulk pause, resume, remove and set category only. The engine has no queue order to set; adding one is its own feature.
   - Or: add queue order to the engine in B2. Lets you push a film up; a larger change and more to test.
10. **Quality profile in bulk for a film with two versions.**
    - **Recommended:** the bulk profile keeps changing the first version only (as today), and the bar names it; a choice of version is on the film's page.
    - Or: ask which version in the bar. Precise; one more step for the common case.
11. **Adding several titles at once from Discover.**
    - **Recommended:** include it as a prototype question in B2 (select cards, one folder and profile for all) but build it last or leave it for after; it's the only page where selection is of cards on someone else's list.
    - Or: leave Discover out. Nothing to prototype.
12. **Where Keep both lives for upgrades.**
    - **Recommended:** a global setting in Media management, **When a better file arrives**, default Replace into the recycle bin. Simple, matches Radarr's one recycle setting.
    - Or: per quality profile. A 4K profile can keep both while the rest replace; more to set and to explain.
    - Or: no setting; upgrades always keep both until chosen. Never loses a file; the library fills with old files unless you keep up.

## The owner's changes

None yet.

## The owner's answers

None yet.
