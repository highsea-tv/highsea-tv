# Now playing

- **Platforms:** Admin, compact and regular windows; a widget on the dashboard.
- **Screen:** `packages/admin/src/now-playing.tsx`, at `apps/server/app/(admin)/now-playing/`.
- **Prototype:** `design/prototypes/src/admin/now-playing/` (`#/admin/now-playing`), with its mock in `packages/mock/src/sessions.ts`, and the **Now playing** widget in `src/admin/dashboard/widgets.tsx`. Prototyped at Phase 4's checkpoint 4.0b, 2026-10-23, and waiting for the owner's approval. In the prototype, four sessions move with the mock's clock; **Prototype only · Slow a transcode** plays one that can't keep up; Stop plays a stopped session; and the empty server has nobody watching.
- **Built:** at 4.3 (sessions), on [ADR 0051](../adr/0051-playback-engine.md) and [ADR 0052](../adr/0052-device-profiles.md).
- **Plan:** [phase-4-checkpoint-0.md › Now playing](../plans/phase-4-checkpoint-0.md#now-playing-admin-and-its-widget).

## Purpose

Who's watching what, on which device, and how each stream is sent, with the reason in words when it isn't sent as it is. It answers the owner's two usual questions, "why is it buffering?" and "who's using my upload?", and lets them stop a stream with a message.

## Who sees it

The owner and admins, like the rest of the admin ([answer 5](../plans/phase-4-checkpoint-0.md#the-owners-answers)).

## Entry points

- Its own entry in the sidebar, after Activity, with a count while anyone is watching.
- The dashboard's **Now playing** widget, and its "{n} more in Now playing".
- The command palette ("sessions", "streams", "watching", "transcodes", "stop").

## Layout

Two tabs: **Now** (with the count) and **Last 30 days**, at `/now-playing` and `/now-playing/history`.

### Now

- **The totals:** streams, Mbps sent in all, Mbps away from home, and transcodes.
- **A row per session:** the poster and title (to the movie's page), the person and device with the device's kind as an icon, then the state (Playing, Paused, Waiting, Downloading, Can't keep up, Stopped) and how it's sent (Direct play, Direct stream, Transcode), and **Stop** (**Cancel** for a download).
  - **Progress:** the position as "6:52 of 15:00", or a download's "52% made" and when it started.
  - **Sent as:** what goes out ("1080p · H.264 · AAC stereo · 7.6 Mbps"), **From:** the version it's made from, **Network:** At home or Away from home with the address, and for a transcode **Transcoded by:** "VAAPI, 2.4× real time".
  - **Why:** a line per reason when it isn't direct play, in words: "Ruth is away from home, and the 4K file is more than the 8 Mbps allowed there, so it's sent as 1080p.", "Chrome can't play DTS audio, so the audio is converted to AAC. The picture is sent as it is."
    Since the streaming-quality plan's part 1a (HT-154): "On mobile data, so it’s sent as 720p at 4 Mbps", "Sent at 4 Mbps, so the sound is mixed down to stereo" and, for a film with another version sent away from home, "Away from home, so the 1080p version plays: it’s quicker to transcode" (or "…: it’s sent without a transcode"). The lines are the decision's own, drawn in the row's existing Why; nothing on the screen changed. Since part 1b (HT-158), a transcode a quality chosen in the player holds down says "Chosen in the player", and an original sent past the ceiling away because every transcode was in use says so.
  - **Can't keep up:** a transcode below real time turns its bar and line red, and says what to do: turn on hardware acceleration in Settings › Playback, or lower what's sent away from home.
  - **Waiting** (added in 4.3a, from the plan's answer 7): a transcode waiting for a slot, because Transcodes at once is reached. A warning badge, and a line saying every slot is in use, with a link to Settings › Playback. Its Transcoded by line is left out until it runs, and a speed not yet measured shows as "starting".
- **Downloads made for a device** (Downloads, C8) are sessions of their own kind, so the owner sees the transcode they cost.

### Last 30 days

A table: movie, who, device, how it was sent (with "away" when remote), how much was watched ("All" when finished), and when. A filter by person. As built in 4.3a: starting the same film again on the same device within 2 minutes, to change the sound or subtitles, adds to the row before it rather than making another, and a session that played nothing isn't listed. No addresses are kept.

### Stop

A dialog: "Stop Ruth's stream?", "Their player stops and shows your message. They can start it again.", a **Message** field ("Optional. Shown in their player, with your name."), **Keep playing** and **Stop stream**. For a download: "Cancel Ines's download?", "The copy on their device is deleted. They can download it again." The row stays a few seconds as "Stopped by {name}: "{message}"", then goes. The player's side is in [player.md](player.md#the-streams-states-checkpoint-40b).

### The widget

Registry kind `now-playing`: 1 to 4 columns, 2 to 5 rows, default 2 × 3; owner and admin. A row per session (poster, title, how it's sent or Can't keep up, person and device, progress), the total Mbps in the header, and "Nobody is watching" when nobody is. In the prototype it leads the owner's and admins' first arrangement, since it's the one widget about this minute; saved layouts keep their own order. At 4.3a's review (2026-10-28) the owner had it lead the built first arrangement too, placed 2 × 4 there so the widgets beside and below it leave no gap.

## States

| State | What shows |
| --- | --- |
| Nobody watching | "Nobody is watching", "Streams show here as they start, with who's watching, on what, and how it's sent." |
| One, several | The totals and the rows |
| A transcode that can't keep up | Can't keep up, the red bar, and what to do |
| A transcode waiting for a slot | Waiting, and a line linking to Settings › Playback (4.3a) |
| Stopped | The row dimmed, who stopped it and their message, for 10 s |
| No history | "Nothing watched yet", "Every stream is recorded here for 30 days: who, what, on which device and how it was sent." |

## Data

- `sessions.list()` → `GET /api/v1/sessions`: the sessions with the person and title by name, and the totals. Staff only.
- `sessions.history({ userId? })` → `GET /api/v1/sessions/history`: the last 30 days.
- `sessions.stop(id, message)` → `POST /api/v1/sessions/{id}/stop`.
- Events: `sessions.updated` as sessions start, move, change and end.

## Decisions

- **Reasons in words, from the device profile** (ADR 0052): the decision that picks direct play, direct stream or transcode writes its reasons as it goes, so the page shows what the server decided rather than guessing.
- **A download is a session,** since its transcode costs the same as a stream's.
- **30 days of history** ([Phase 4 answer 10](../plans/phase-4-clients.md#the-owners-answers)): long enough for "who watched what last weekend", short enough not to be a record of people's viewing.
- **Stop takes a message, not a reason list:** the owner knows their household; a free line says more than a menu.

## Episodes and songs (prototype-gaps stage 6, 2026-11-01)

- **What's playing** is named by its kind, in the session row, the history and the widget alike:
  - a film: its title (to its page) and year;
  - an episode: "Saltmarsh · S2, E4 · Strangers", the show linked to `/admin/shows/{id}` (the number as the apps write it, not the admin tables' S02E04);
  - a song: "Wild Rooms · Aurora Fields · Low Tide Hours", unlinked (music has no admin page yet), its cover square.
- A song's progress is "Played so far"; when it ends, the session moves to the album's next song.
- **History's** column is Title, and the count reads "{n} titles played".
- **Seeded:** an episode on the Bedroom Fire TV and a song on Theo's iPhone (FLAC), with history for two episodes and a song.

## Open questions

- **Bandwidth over time:** a graph of what was sent, as Tautulli has? Left for after 1.0.
