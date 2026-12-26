# Downloads (A7 and A8, once Activity and Downloads)

- **Platforms:** Admin (`apps/server`), compact and regular windows.
- **Screen:** `packages/admin/src/downloads.tsx` (the list and a torrent's details), `downloads-log.tsx` (History and Blocklist), `list-tools.tsx` and `download-parts.tsx`, routed by `apps/server/app/(admin)/downloads/`.
- **Prototype:** `#/admin/downloads`, `/history` and `/blocklist`.
- **One page since 2026-12-26:** [One Downloads page](#one-downloads-page-2026-12-26) is the current layout. The sections after it are the two pages as first built; where they differ, that section wins.
- **Built:** checkpoint 6a, 2026-10-20: `/activity` and `/downloads` in `apps/server` (`src/admin/activity.tsx`, `downloads.tsx`), on `@highsea-tv/downloads` and `@highsea-tv/torrent` ([ADR 0037](../adr/0037-the-torrent-engine-as-built.md), [ADR 0038](../adr/0038-downloads.md)). What real data changed from the prototype is marked *As built* below. Checkpoint 6b added the categories, the watch folder ([settings.md](settings.md)) and the sheet's **Import into the library**.
- **Roadmap:** [Phase 2 › A7, A8](../roadmap.md#phase-2-design-prototypes-gate-user-sign-off), [Built-in torrent engine](../roadmap.md#built-in-torrent-engine-highseatorrent), [Movie pipeline](../roadmap.md#movie-pipeline), [Admin UI routes](../roadmap.md#admin-ui-routes-built-to-match-the-phase-2-prototypes) (`/activity`, `/downloads`). Engine: [ADR 0005](../adr/0005-in-process-torrent-engine.md).

## One Downloads page (2026-12-26)

The owner's ask of 2026-12-26: Activity and Downloads listed the same downloads, neither could be searched or sorted, and neither gave enough control over one item. Approved as a prototype, then built.

- **One page, three tabs:** Downloads, History and Blocklist, at `/downloads`, `/downloads/history` and `/downloads/blocklist`. Activity left the sidebar and ⌘K; `/activity` and its tabs redirect permanently. Manual import keeps `/activity/import`, so links to it hold, and opens from the page's header.
- **The list** (`GET /api/v1/downloads`): state tabs with counts (All, Downloading, Waiting, Seeding, Paused, Needs attention), a search over the title and the release, media, quality and indexer, and nine sorts from the menu or a heading. **Queue order** is running, then needs attention, then waiting in the order the engine will start them, each with its place ("Next", "2 in line"), then the rest. The search, filters, sort and paging run on the server, in `packages/api-contract/src/download-lists.ts`, which the mock shares.
- **An item's menu:** Download next, Move to the end; Details, Open the movie or show; Contact trackers, Recheck files; Import anyway (blocked), Import into the library (added by hand), Blocklist and search again, Remove. A row in need of a person has its fix as a button: Replace, Find another or Resume.
- **Several at once** (`POST /api/v1/downloads/act`): pause, resume, move, set category, blocklist and search again, remove. What an action can't apply to is skipped and counted.
- **Details** gain **Peers**. **Pause all** turns to **Resume all** once nothing but seeding is left; seeding torrents aren't paused by it.
- **History** (`GET /api/v1/history/search`): tabs by kind of event, media, indexer and time, and **Only this title's history**. **Blocklist** (`GET /api/v1/blocklist/search`): by reason, media and indexer; unblock one or several, or unblock and search again. An entry records its cause (`blocklist.cause`, migration 0042).
- **The VPN** is an item of the status bar on every admin page (**VPN on**, **VPN connecting**, **VPN down**, **No VPN**), with the provider, exit address and port on hover; for an Owner it opens the VPN settings. The line at the top of Downloads shows only while the VPN is off, down or failed.
- **Compact and upright tablet windows** stack each row and put the filters and the sort behind **Filter**.
- **Remove** has **Also delete the downloaded data** ticked to begin with, where the old Downloads page had it clear.

## Purpose

Two views of the same downloads, for two jobs. **Activity** is the library's view: which movie is coming, what went wrong and how to fix it, what happened, and what highsea won't grab again. **Downloads** is the torrent client: every torrent, including ones added by hand, with files, trackers, seeding rules, speed limits and the VPN binding.

## Entry points

- Sidebar: **Activity** (with the queue count, for everyone) and **Downloads** (staff).
- The dashboard's Queue widget ("N more in Activity").
- The add and grab toasts ("Follow it in Activity").
- ⌘K: Activity and Downloads under pages; **Pause all downloads** and **Resume all downloads** under actions (staff).
- A movie's In the queue card and history.

## Layout

### Activity (A7)

- `PageHeader`: "Activity", one line of description.
- Tabs (line): **Queue** (count), **History**, **Blocklist** (count), each with its own address (`/activity`, `/activity/history`, `/activity/blocklist`; [admin-shell.md](admin-shell.md#interactions)).
- **Queue:** a `TableFrame`. Toolbar: filter tabs with counts (All, Downloading, Importing and seeding, Needs attention) and the total download rate. Columns: movie (title and year, release name under it), quality, size, progress, ↓, ETA, status, actions (staff). A row that needs attention (stalled, import blocked, error) shows its reason in plain words under the badge, and its fix as a button in the row.
- **History:** every event across the library: event (icon and label), movie, what happened (the release name under it), source (indexer or provider), when.
  - *As built:* history comes 50 events at a time, with **Show more** under the table; a failed download is an event of its own; each row carries the movie's title and year from the server. The prototype's **Clear** button is left out (the route exists, `DELETE /api/v1/history`).
- **Blocklist:** movie (release name under it), indexer, reason, when, **Unblock** (staff).
  - *As built:* an entry whose movie has left the library shows the release alone.

### Downloads (A8)

- `PageHeader`: "Downloads"; **Limits**, **Pause all**, **Resume all**, **Add torrent**.
- **VPN line**, always first: a shield and "Bound to wg0", the exit address, and the current limits. When the tunnel is down it turns to a warning: "wg0 is down · Torrents are stopped until the tunnel is back."
  - *As built* (from `vpn.status()`, [vpn.md](vpn.md)): "Through {provider} · {ip} ({country}) · Port {port}" when connected, "Exit address not checked yet" until the first check; "Connecting to {provider}…"; "{provider} is down" or "The VPN couldn't connect", with "Torrents are stopped until the tunnel is back. Nothing leaks onto your own connection."; and with the VPN off, "No VPN · Torrents use your own connection. Anyone in the swarm can see your address." and **Set up a VPN**. The limits sit at the line's end.
- A `TableFrame`. Toolbar: state tabs with counts (All, Active, Seeding, Paused, Needs attention), a category select, and total ↓ and ↑. Columns: name (category and source under it), size, progress, ↓, ↑, seeds/peers, ratio, status.
  - *As built* (HT-100, the owner's ask of 2026-11-19): the seeds/peers column is **Source**, how the data arrives now: "Peers {seeds}/{peers}"; "Web seed · {host}" when BEP 19 web seeds alone send (the Internet Archive's torrents, whose trackers know no seeders); "Peers {seeds}/{peers} + {host}" when both do; "Waiting for peers" while downloading or stalled with nothing sending; a dash when paused, queued or finished. A second host reads "{host} +1". The server gives each download and torrent `webSeeds` (sending, listed, hosts, their share of the speed). The Queue widget's column and the movie page's queue card say the same.
  - *As built* (6b, answer 5): the category select lists **Every category** and the categories the torrents use, as the prototype's does. Library grabs are `movies`; torrents added by hand go in `manual` or one of the owner's categories.
- **Torrent sheet** (right, 40rem): the name and state; Pause or Resume, **Open the movie** (library torrents), **Remove**; the state reason if any; tabs:
  - **General:** progress, speed, time left, seeds, peers, uploaded and ratio, added, save path, info hash (mono, wraps);
  - **Files:** each file with size, a priority select (High, Normal, Don't download) and its own progress;
  - **Trackers:** URL, status (Working, Updating, Not responding), peers, message;
  - **Seeding:** the rule in a sentence ("Seeds until it reaches a ratio of 2 or has seeded for 7d, whichever comes first").
  - *As built:* a torrent added by hand has a **More** menu beside Remove, with **Import into the library**: it opens A17 on the torrent's folder (or its one file) and looks inside. Until the torrent finishes, the item reads "Import into the library when it finishes" and is disabled. Library grabs have no More menu, since the pipeline imports them (6b, answer 7).
  - *As built* (HT-100): General adds **Source** after Speed, with "{rate} from peers · {rate} from web seeds" under it when both send, and **Web seeds** ("{n} of {total} sending") for a torrent that has them; Trackers lists each web seed with its URL, "Web seed · {host}", "Sending {rate}" while it sends, its message and its state.
  - *As built:* General adds a **Swarm** row (Public, or "Private: trackers only, no DHT or peer exchange"); a tracker can be **Not contacted yet**; the seeding sentence carries a private tracker's minimum seed time; Files waits for the torrent's details from the swarm and says so.
- **Add torrent** dialog: magnet or .torrent URL (mono), category, **Start right away**.
  - *As built:* a link, or a `.torrent` file picked or dropped (sent as base64). The category select offers `manual` (the default) and the owner's categories, not `movies`, which is the library's; its hint says "Sets the folder it saves to. Add categories in Settings › Download client." (6b). Since stage 5 of prototype-gaps.md the prototype does the same, its categories in sentence case (Manual, Books), in the dialog and the list's filter alike.
- **Limits** dialog (`sm`): download and upload in MB/s; 0 is no limit.

## States

- **Loading:** row skeletons in each tab; the sheet opens from loaded data only.
- **Empty:**
  - Queue: "The queue is empty" · Movies show here while they download and import, then move to History.
  - History: "No history yet" · Every grab, import, rename and subtitle download is recorded here.
  - Blocklist: "Nothing is blocklisted" · Releases that fail, stall or carry something unsafe land here, so they're never grabbed again.
  - Downloads: "No torrents" · Releases highsea grabs for the library show here, with anything you add yourself. · **Add torrent**
  - A filter with no rows: "Nothing here right now." / "No torrents match."
- **Error:** "Couldn't load {the queue | the history | the blocklist | the torrent client}" with the server's message and **Try again**.
- **Live:** progress, rates, ETAs, seeds and peers tick in place; a torrent moves Queued → Downloading → Importing → Seeding; at most three download at once.
  - *As built:* a download's steps arrive over `queue.updated`, and a torrent's state and progress over `torrents.updated`, at most once a second per torrent (since 2026-12-24 progress no longer comes as `queue.updated` too); A8's rates refresh every 2 seconds, since no event carries them. A torrent waiting for the VPN's binding (or the engine started offline) reads as **Queued**. At most three download at once by default (Settings › Download client).
- **Needs attention:**
  - **Stalled:** "No seeds for 2 hours. highsea will search for another release at 3 hours." · **Replace** now. At 3 hours highsea blocklists it and grabs the best other approved release on its own.
  - **Import blocked:** "The release contains an executable file (Nosferatu.exe). It wasn't downloaded, and it has been blocklisted." · **Find another**; the row menu also offers **Import anyway** ("Import without the blocked file" until 2026-12-24: most refusals have no blocked file). *As built:* the engine checks a release's file list before anything downloads ([ADR 0038](../adr/0038-downloads.md)), so the copy says "wasn't downloaded"; the import checks again.
- **No reduced states.** Only the owner and admins open the admin ([ADR 0032](../adr/0032-administrative-and-normal-access.md)); users get the refusal page.

## Interactions

- **Row actions (Activity):** Pause or Resume show on hover and focus (`RowActions`); the More menu always holds every action: Import anyway (when blocked), Blocklist and search again, Remove from queue (asks first).
- **Find another / Replace** blocklists the release and grabs the best remaining one in one step, then toasts.
- **Unblock** removes the entry; the toast says highsea may grab it again.
- **Open a torrent:** its name is a button that opens the sheet. Escape closes it and returns focus to the name.
- **File priority** saves on change. **Don't download** leaves the file at 0%.
- **Add torrent** validates on Add: a magnet (`magnet:?xt=urn:btih:`) or an `http(s)` URL ending in `.torrent`.
- **Pause all** pauses downloads; seeding continues. **Resume all** queues them again.
- **Keyboard:** tabs, rows and menus are the library's controls, with their roles from React Native's accessibility props; the sheet traps focus.
- **Sound:** none.

## Copy

| Where | Text |
| --- | --- |
| Activity description | What's downloading for the library, what happened, and the releases highsea won't grab again. |
| Find another toast | Blocklisted. Searching for another release · {Title} |
| Replace toast | Searching for a release with seeds · {release} is blocklisted. |
| Force import toast | Importing it now · {Title} |
| Remove from queue | Remove {Title}? · The download stops and its data is deleted. The movie stays in the library, still monitored. |
| Unblock toast | Removed from the blocklist · highsea may grab that release again. |
| VPN up | Through {provider} · {ip} ({country}) · Port {port} |
| VPN not checked yet | Through {provider} · Exit address not checked yet |
| VPN connecting | Connecting to {provider}… · Torrents wait until the tunnel is up. |
| VPN down | {provider} is down · Torrents are stopped until the tunnel is back. Nothing leaks onto your own connection. |
| VPN failed | The VPN couldn't connect · Torrents are stopped until the tunnel is back. Nothing leaks onto your own connection. |
| VPN off | No VPN · Torrents use your own connection. Anyone in the swarm can see your address. · Set up a VPN |
| Add dialog | Add a torrent · Manual torrents aren't imported into the library. Use Discover for movies. |
| Add error | That isn't a magnet link or a .torrent URL. (*As built:* any `http(s)` address passes the dialog, since an indexer's download link rarely ends in `.torrent`; the server has the last word.) |
| Limits dialog | Speed limits · For every torrent together. 0 means no limit. |
| Remove torrent | Remove this torrent? · It stops seeding. A movie already imported stays in the library. ☐ Also delete the downloaded data |
| Seeding tab | Seeds until it reaches a ratio of {r} or has seeded for {t}, whichever comes first. Then it stops; the library's copy stays. |

## Data

As built in 6a and 6b (`packages/api-contract/src/downloads.ts`). Every route is staff except saving and removing a category; the admin calls them through `@highsea-tv/sdk`.

| Call | Route | What |
| --- | --- | --- |
| `queue.list()` | `GET /api/v1/queue` | `QueueItem[]`, newest first: a download seen from its movie, with `stateReason` in plain words |
| `queue.pause\|resume\|forceImport(id)` | `POST /api/v1/queue/{id}/{action}` | `id` is the queue row's (a download), which outlives its torrent |
| `queue.searchAlternative(id, { reason? })` | `POST /api/v1/queue/{id}/searchAlternative` | Blocklist the release and grab the best other approved one; history says so when there's none |
| `queue.remove(id, { deleteData, blocklist })` | `DELETE /api/v1/queue/{id}` | Remove a download, optionally with its data and onto the blocklist |
| `history.list({ cursor? })` | `GET /api/v1/history` | `HistoryPage`: 50 events with the movie's `title` and `year`, and `next` |
| `history.clear()` | `DELETE /api/v1/history` | Not offered in the admin yet |
| `blocklist.list()`, `blocklist.remove(id)` | `GET /api/v1/blocklist`, `DELETE /api/v1/blocklist/{id}` | `BlocklistEntry`, with the movie's `title` (null once it's left the library) and `year` |
| `downloads.list()`, `downloads.get(id)` | `GET /api/v1/torrents[/{id}]` | `Torrent` with `files`, `trackers`, `seedingRule` (`ratio`, `minutes`, `minMinutes`), `private` and `manual` (6b: added by hand or from the watch folder) |
| `downloads.add(AddTorrentInput)` | `POST /api/v1/torrents` | `urlOrMagnet` or `torrent` (base64), `paused`, and `category` (6b): `manual` when left out, never `movies`; saved to the category's folder |
| `downloads.categories()` | `GET /api/v1/torrents/categories` | `TorrentCategory[]` (6b): `name`, `folder`, `fixed` and how many `torrents` use it; `movies` and `manual` first |
| `downloads.saveCategory({ name, folder? })`, `removeCategory(name)` | `POST /api/v1/torrents/categories`, `DELETE /api/v1/torrents/categories/{name}` | **Owner only**, from Settings › Download client. Removing is refused while a torrent or the watch folder uses it |
| `downloads.delete(id, { deleteData })` | `DELETE /api/v1/torrents/{id}` | |
| `downloads.pause\|resume(id)`, `pauseAll()`, `resumeAll()` | `POST /api/v1/torrents[/{id}]/{action}` | Pause all pauses downloads; seeding continues |
| `downloads.setFilePriority(id, { path, priority })` | `PATCH /api/v1/torrents/{id}/files` | `skip`, `normal` or `high` |
| `downloads.limits()`, `downloads.setLimits(patch)` | `GET\|PATCH /api/v1/torrents/limits` | `TorrentLimits`, bytes per second, 0 for none. The VPN line reads `vpn.status()` instead of fields here |
| `system.speeds()` | `GET /api/v1/system/speeds` | The last 10 minutes of rates, a sample a second (the Network widget) |

- **Events:** `queue.updated` (queue ids), `torrents.updated` (torrent ids), `history.updated` (history and the blocklist), `vpn.updated`; an import announces `item.updated`. `queue.updated`, not the prototype's `queue.changed`, like every other topic.

## Decisions

- **Two pages, one engine.** Activity speaks in movies and fixes; Downloads speaks in torrents.
- **The fix sits in the row.** A stalled or blocked row says why and offers the one action that resolves it; everything else stays in the menu.
- **Find another is one step:** blocklist and search together. Blocklisting without searching would leave the movie stuck.
- **The VPN line is always visible** on Downloads, not buried in settings, because a leak is the failure that matters most here. When the tunnel drops, the engine stops rather than falling back.
- **Seeding rules are read-only here.** They come from the indexer's settings (private trackers ask for more); editing them per torrent is left out.
- **The torrent detail is a sheet,** so the list stays in view and live.
- **Answered by the owner on 2026-10-20** ([checkpoint 6 › questions](../plans/phase-3-checkpoint-6.md#checkpoint-questions)):
  - **Categories:** `movies` is fixed for library grabs (later `shows`, `music`); the owner adds their own for manual torrents, each with a folder. Built in 6b: the owner manages them in Settings › Download client (answer 5).
  - **Limits:** global only in milestone 1; per-torrent limits and a scheduled alternative speed later (answer 6).
  - **Import into the library:** a finished manual torrent offers it in the sheet's More menu, opening A17 on its folder (answer 7). Built in 6b.
- **Download client settings are the owner's** (the checkpoint's judgement call 13); A7 and A8 stay staff.

## Episodes (prototype-gaps stage 6, 2026-11-01)

- **Queue:** the column is Title; an episode's download reads "Night Shift at Hollow Creek · S03E06", linked to the show, the release name below. Empty: the copy names movies and episodes.
- **History** names an episode the same way, linked to the show.
- **Downloads:** an episode's torrent has **Open the show** where a film's has Open the movie.
- **Seeded:** Night.Shift.at.Hollow.Creek.S03E06 at 64% in the queue (category tv). With it, three downloads are active from the start, so the last film waits in the queue.
- **Data:** `QueueItem.episode` (`{ show, code, title }`).

## Open questions

- **Peers tab.** The roadmap lists peers in the torrent detail; the mock has counts only. Is a peer list (address, client, flags, rates) worth showing?
