# 0072. Discover's Sort and Filters: asked of TMDB's Discover, the library's state ours, networks from TMDB's export

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Discover's tabs mixed an order (Trending, Popular) with filters (Now playing, Upcoming, Available are release windows). HT-150's prototype, approved by the owner, split them: Sort only orders and a Filters panel only narrows (availability, release year, rating, genre, cast and crew, runtime, language; shows' status and network). The prototype filtered on the client, reading 25 pages of the trending list with fields drafted on the results (`DISCOVER_FACETS`, `people`, `certification`) that only the mock served. Built for real ([the plan](../plans/discover-filters.md), the owner's answers of 2026-12-02), the filters have to reach all of TMDB, not one week's trending list.

TMDB's Discover takes almost every filter as a parameter ([Discover movie](https://developer.themoviedb.org/reference/discover-movie), [Discover TV](https://developer.themoviedb.org/reference/discover-tv)): a comma joins values with AND and a pipe with OR; `with_release_type` with `region` filters on that region's release dates ([advanced filtering](https://developer.themoviedb.org/reference/discover-movie#advanced-filtering)). Trending takes no filters ([Trending movies](https://developer.themoviedb.org/reference/trending-movies)), search takes neither filters nor a sort ([Search movie](https://developer.themoviedb.org/reference/search-movie)). TMDB knows nothing of the library's state, and has no API that lists or searches TV networks ([Network details](https://developer.themoviedb.org/reference/network-details) answers one id).

## Decision

**The routes take Sort and the filters by name, and the metadata service maps them to TMDB** (`packages/metadata/src/tmdb/discover.ts`, `browse.ts`). `GET /api/v1/discover/movies` and `/discover/shows` take `sort` (`trending`, `popular`, `rating`, `newest`, `oldest`, `title`), `have`, `release`, `from`, `to`, `rating`, `genre`, `lang`, and films `people` and `runtime`, shows `status` and `network`. A list is comma-joined. The routes' `list` and the drafted facets are withdrawn.

- **Trending** is TMDB's trending list while nothing narrows; with a filter on (the library's state included) the answer is Discover by popularity, and says so in `sortInForce` (the owner's answer 3). A search sets every other parameter aside.
- **Sorts:** `popularity.desc`, `vote_average.desc` with at least 200 votes, `primary_release_date.desc` bounded by today unless Coming soon is picked (answer 8), `.asc`, `title.asc` (`first_air_date` and `name.asc` for shows).
- **Release windows** on the server's region and local day: In cinemas is a theatrical release (`3|2`) in the last 45 days; Coming soon any first release from tomorrow; At home digital or physical (`4|5`) by today, HT-148's Available. Shows: Aired is a first episode by today, Not aired yet from tomorrow with undated shows counted in (`include_null_first_air_dates`); both windows is no filter.
- **Joins:** genres any (`|`), people all (`,`, answer 2); one release window and one runtime for films (under 40 minutes, 40 to 120, over 120), as the panel draws them in F2; stars × 2 as `vote_average.gte` with at least 50 votes (answer 7).
- **Status** is `with_status=0|1|2` (Returning) and `3|4` (Ended). TMDB's reference lists 0 to 5 unnamed; the names come from TMDB's forum ([TMDB talk, 2022](https://www.themoviedb.org/talk/6385ca96fb8346007c4880eb)), which the owner kept (answer 5). A recording holding two shows known to have ended pins it in `packages/metadata`'s tests.
- **A filter the kind hasn't** (films' `status` and `network`, shows' `people` and `runtime`) answers 400 `invalid`, so a parameter never narrows unseen.

**The library's state is ours** (answer 1, `packages/media/src/shared/discover.ts`). With Not added among the picks, each of TMDB's pages is filtered on our side and the answer reads on, up to 5 pages, until 20 titles; it carries `nextPage` and `more`, and may hold fewer than 20, or none with more to read. With only added states picked, the library's own titles answer from their cached TMDB facts (ADR 0030), filtered and sorted the same way, every match in one answer, with no TMDB call.

**The panel's lists:** TMDB's genres in the metadata language and its languages, read weekly with the changes job ([Movie genres](https://developer.themoviedb.org/reference/genre-movie-list), [TV genres](https://developer.themoviedb.org/reference/genre-tv-list), [Languages](https://developer.themoviedb.org/reference/configuration-languages)), else highsea's English genre names; Cast and crew is TMDB's person search ([Search person](https://developer.themoviedb.org/reference/search-person)), from two characters, each with their department and up to three known titles. New staff routes: `/discover/movies/options`, `/discover/shows/options`, `/discover/people`, `/discover/networks`.

**Networks come from TMDB's daily export, kept in our database** (the owner's change 2, `packages/metadata/src/networks.ts`). [Daily ID exports](https://developer.themoviedb.org/docs/daily-id-exports): `tv_network_ids_MM_DD_YYYY.json.gz`, one JSON object per line, ready by 08:00 UTC, kept 3 months, no key. One file read on 2026-12-02 had `{"id","name"}` on all 5,816 lines and nothing else (answer 12), so there's no country column. `metadata.networks` runs weekly (and a few minutes after a boot with an empty table): today's file past 08:00 UTC, else yesterday's, stepping back a day on a missing one (files.tmdb.org answers 403, S3's way, or 404) for at most a week; gunzipped and read a line at a time with `node:zlib` and `node:readline`; malformed lines skipped and counted; written in one transaction into `tmdb_networks` (id, name, folded name; migration 0034), upserted by id with those gone removed, so a second run leaves the same rows (ADR 0022). The search ranks a name starting with the query at a word first, the library's shows' networks first within each, then by name, 20 at most; `?id=` names one. Before the first download it answers from the networks the cached shows name, with `source: library`, and the panel says more will come (answer 13).

**No Age rating** in Discover (the owner's change 1): no parameter, no options, no panel section. The weekly certification list stays for smart collections.

**The mock answers the same way** (`packages/mock/src/admin/discover.ts`): HT-150's client-side `passes` and `sorted` moved there, over the mock's own titles, 20 a page with `nextPage`; the toolbar's Networks switch shows the picker before the first download.

## Consequences

- Every filter reaches all of TMDB, not one week's list; the server's answer is the order the grid draws.
- An answer the library's state filtered can be thin or empty with more to read; F2 draws Keep looking for it. Reading on costs at most 5 requests an answer, inside TMDB's limits ([Rate limiting](https://developer.themoviedb.org/docs/rate-limiting)), and list pages are cached 10 minutes (ADR 0030, 2026-12-02).
- `totalResults` counts TMDB's titles before the library's state; the added-only answer counts the library's.
- Status rests on a forum post: TMDB could change the codes unannounced, and the wrong shows would show with nothing to say so. The recording test catches it only when the recordings are made again.
- Networks are as fresh as the last week's export; a network TMDB adds midweek is found the next week. If TMDB puts the exports behind a key, the job fails, logs, and the table keeps what it has.
- The added-only path reads facts as old as the cache's (up to six months, ADR 0030): a rating or a release date may lag TMDB's.
- The live screens keep their tabs, each sending its equivalent sort and filters, until F2 redraws them.
