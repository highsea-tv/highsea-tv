# TMDB recordings

One JSON file per request to TMDB, in the format `bun run record:tmdb` writes ([ADR 0029](../../../../../docs/adr/0029-external-services.md)):

- `request`: the method, the URL with its query sorted and the credential stripped, and whether the credential was one TMDB accepts (`valid`) or refuses (`invalid`);
- `response`: the status, the content type and the body.

The replaying `fetch` (`@highsea-tv/metadata/replay`) serves them, answers image requests with a tiny placeholder, and fails on any request it has no recording for.

## These are hand-built

**These files weren't recorded from TMDB's API.** There was no TMDB key on the machine that built checkpoint 4, so they were written by hand in exactly the recorded format, following TMDB's documented response schemas ([API reference](https://developer.themoviedb.org/reference)). They stay hand-built until the owner runs, in `packages/metadata`:

```sh
bun run record:tmdb    # reads HIGHSEA_TMDB_READ_TOKEN from the repository's .env.local, or the shell
```

`TMDB_READ_TOKEN` or `TMDB_API_KEY` work too, and a value set in the shell wins over `.env.local`.

That asks TMDB again for every request here and rewrites each file with TMDB's real answer.

What they hold is real, read from TMDB's public web pages (no key needed) on 2026-10-20: ids, titles, dates, overviews, taglines, runtimes, genres, ratings and vote counts, budgets and revenue, poster and backdrop file names, cast (with TMDB's credit ids) and crew, release dates and certifications by country, videos (with TMDB's video ids and YouTube keys), recommendations, collections, people with their filmographies, search results and Discover's four lists. IMDb and Wikidata ids are Wikidata's, matched by its TMDB id properties (P4947, P4985). Where the web pages don't show what the API returns, the files say less or approximate:

- **Crew credit ids** are made up (24 hex characters, like TMDB's); cast and filmography credit ids are TMDB's own.
- **`popularity`** is a stable stand-in; **`gender`** of cast and crew is 0 (not set).
- **Production companies** are Wikidata's, matched to TMDB company ids by TMDB's company search.
- **Long lists are cut short:** *Spider-Man: Brand New Day* keeps 60 cast, 40 crew and 12 videos; *The Cat in the Hat* 12 videos; recommendations keep 8; search results and Discover's lists keep the first page as the web shows it (20 or fewer).
- ***Caminandes: Llamigos*** (406956) has its recommendations emptied, so the "similar" fallback (owner's decision 6) has a case; its `similar` list is chosen by hand from the Blender films here.
- **The change lists** (`/3/movie/changes`, `/3/person/changes`) for 2026-10-16 to 2026-10-17 are made up for the changes job's test.
- **Import lists' recordings (checkpoint 8a)** are put together from the movies above: *Top rated* holds the silent films here, ranked by their recorded ratings; the public list **8512345** (*Blender open films*) is made up, with the Blender films and one TV show, so the TV-skipping has a case; and the two IMDb lookups (`/3/find/tt1727587`, Sintel, and `tt0000000`, nothing) follow TMDB's documented [Find by ID](https://developer.themoviedb.org/reference/find-by-id) answer.
- **Keywords and production countries (checkpoint 8d):** the movie requests gained `keywords` in `append_to_response` for smart collections' keyword rules, so the movie files were renamed for their new URL and given the two fields by hand. `keywords` is empty everywhere, since TMDB's keyword ids aren't shown on its web pages; `production_countries` follows the production companies above (Germany for the silent German films, France for *A Trip to the Moon*, the United States for *Nanook of the North* and the two Sony titles, the Netherlands for the Blender Institute's films) and is empty for the three *Caminandes* shorts. `bun run record:tmdb` replaces both with TMDB's answer.
- **Certifications (checkpoint 8d):** `/3/certification/movie/list` keeps three countries, the United States, the United Kingdom and Germany, in TMDB's documented shape ([Movie certifications](https://developer.themoviedb.org/reference/certification-movie-list)). The ratings and their order are each board's published scale (MPA, BBFC, FSK); the `meaning` texts are short paraphrases. `bun run record:tmdb` replaces them with TMDB's full list.
- **Artwork (HT-66):** the movie requests gained `images` in `append_to_response`, with `include_image_language=en,null` ([Image languages](https://developer.themoviedb.org/docs/image-languages)), for the automatic logo, so the movie files were renamed for their new URL again and given an `images` field by hand in TMDB's documented shape ([Movie images](https://developer.themoviedb.org/reference/movie-images)): the movie's own poster and backdrop, and no logos, except *Metropolis* (19) and *Sintel* (45745), which have one made-up logo each. The picker's requests (`/3/movie/{id}/images` for 19 and 45745, `/3/collection/{id}/images` for 11140 and 531241, [Collection images](https://developer.themoviedb.org/reference/collection-images)) are made up around each title's real poster and backdrop: the other file names start `hs` and aren't TMDB's, and the sizes, languages and votes are chosen so the picker has languages, an unvoted image and an SVG logo (which highsea leaves out) to show. `bun run record:tmdb` replaces them with TMDB's answer.
- **Show artwork (HT-105):** the picker's `/3/tv/{id}/images` for *Chernobyl* (87108) and *The Office* (2996) are each show's own `images`, as its recorded `/3/tv/{id}` request appended them (English and no language only), in TMDB's documented shape ([TV series images](https://developer.themoviedb.org/reference/tv-series-images)). `bun run record:tmdb` replaces them with TMDB's whole answer.
- **Trending shows (HT-115):** `/3/trending/tv/week` is put together from the shows recorded here, in TMDB's documented shape ([Trending TV](https://developer.themoviedb.org/reference/trending-tv)): *The Office* (2996), from its `/3/tv/2996`, then the *Chernobyl* search's 18 results as `/3/search/tv` answered them, each with `media_type: "tv"`, one page. `bun run record:tmdb` replaces it with TMDB's answer.
- **Available (HT-148):** `/3/discover/movie` and `/3/discover/tv`, Discover's Available tab, are put together from the titles recorded here, in TMDB's documented shape ([Discover movie](https://developer.themoviedb.org/reference/discover-movie), [Discover TV](https://developer.themoviedb.org/reference/discover-tv)), one page: the films are every movie here whose recorded US release dates include a digital (4) or physical (5) one by 2026-12-01, each as a list item from its own movie file; the shows are the trending shows' list with a first air date by then, without `media_type`. Both are by `popularity`, highest first. Their `release_date.lte` and `first_air_date.lte` are 2026-12-01, but the replay answers them on any day: a dated parameter's value isn't part of a recording's key (`keyUrl` in `src/recording.ts`), and `bun run record:tmdb` asks again with the day it runs. It replaces them with TMDB's answer.
- **Discover's Sort and Filters (HT-152), 31 files, hand-built on 2026-12-02** while no TMDB key could be used: each put together from the titles recorded here, filtered and sorted by TMDB's documented rules, in TMDB's documented shapes, one day (`recordedOn: 2026-12-01`, the tests' clock), region US:
  - `/3/discover/movie` ([Discover movie](https://developer.themoviedb.org/reference/discover-movie)) by popularity (pages 1 to 3), Top rated (at least 200 votes), Newest (by today), Oldest and Title, and by popularity with genres `878|28`, people `8635,10530` (Buster and Joe Keaton), 4 stars (`vote_average.gte=8`, 50 votes), 1920 to 1929, under 40 minutes, German, In cinemas (US theatrical `3|2` from 45 days back to today), Coming soon (popularity and newest): the 37 films recorded in full here, each as a list item from its own file; a release window reads its US `release_dates`, the years its `release_date`, people its `credits`. A real answer holds all of TMDB's films; these hold only ours, so their totals are small.
  - `/3/discover/tv` ([Discover TV](https://developer.themoviedb.org/reference/discover-tv)) by popularity (pages 1 and 2), Returning (`with_status=0|1|2`), Ended (`3|4`), HBO (`with_networks=49`), Not aired yet, documentaries in English, Top rated, Title (`name.asc`), Newest, and aired by 2010: the 19 shows of the Available recording. **Status and network are known only for the two shows recorded in full** (*Chernobyl* 87108, Ended, HBO; *The Office* 2996, Ended, NBC), so Ended holds those two and Returning nothing; the other shows are left out of those two filters, where TMDB would place them by their own status and networks.
  - `/3/genre/movie/list` and `/3/genre/tv/list` ([Movie genres](https://developer.themoviedb.org/reference/genre-movie-list), [TV genres](https://developer.themoviedb.org/reference/genre-tv-list)): TMDB's English genre names and ids, as highsea's fallback tables have them.
  - `/3/configuration/languages` ([Languages](https://developer.themoviedb.org/reference/configuration-languages)): **cut short** to 13 languages (TMDB lists about 190), with their English and native names.
  - `/3/search/person?query=keaton` ([Search person](https://developer.themoviedb.org/reference/search-person)): the three Keatons in the recorded films' credits (Buster, Joe and Louise), each known for the films here they're in; their `popularity` is the credits', not the search's.

  None of them was checked against live TMDB: the totals, the order among equal values, which films TMDB's regional release dates put in each window and the status codes' names are what `bun run record:tmdb` would confirm or replace.
- **The 404** (`/3/movie/999999999`) and the bad-key **401** use TMDB's documented error bodies ([Errors](https://developer.themoviedb.org/docs/errors)).

## Recorded from TMDB

Twenty films and one collection were recorded from TMDB's API with the owner's key on 2026-10-30 (`bun run record:tmdb --only <request …>`, which asks for those requests alone and leaves the hand-built files as they are). They give the apps' Home rows enough films to scroll (`seed`'s `shelves` in `scripts/sweeps/seeded.ts`): The Kid (10098), Night of the Living Dead (10331) and its Living Dead Collection (261590), Key Largo (11016), Citizen Kane (15), Safety Last! (22596), Steamboat Bill, Jr. (25768), Casablanca (289), It Happened One Night (3078), Modern Times (3082), His Girl Friday (3085), Charade (4808), Titanic (597), Sunrise: A Song of Two Humans (631), Battleship Potemkin (643), The Passion of Joan of Arc (780), City Lights (901), The Great Dictator (914), The General (961), The Gold Rush (962) and Sherlock Jr. (992). Their lists are TMDB's, uncut.

## The catalogue

| Kind | What |
| --- | --- |
| Movies, in full | Sintel (45745), Big Buck Bunny (10378), Tears of Steel (133701), Elephants Dream (9761), Cosmos Laundromat (358332), the three Caminandes shorts (253777, 253774, 406956), Metropolis (19), Nosferatu (653), The Cabinet of Dr. Caligari (234), M (832), Nanook of the North (669), Dr. Mabuse, the Gambler (5998), A Trip to the Moon (775), Spider-Man: Brand New Day (969681), The Cat in the Hat (1117898, not released yet), and the twenty recorded from TMDB above |
| Images | Sintel (45745), Metropolis (19), Dr. Mabuse Collection (11140), Spider-Man (MCU) Collection (531241) |
| Collections | Caminandes Collection (339473), Dr. Mabuse Collection (11140), Spider-Man (MCU) Collection (531241), Living Dead Collection (261590) |
| People | Fritz Lang (68), Max Schreck (9839), Robert Flaherty (10092), Colin Levy (133631) |
| Search | `sintel`, `metropolis`, `nanook`, `caminandes`, `nosferatu` |
| Lists | Trending (week), Popular, Now playing, Upcoming and Top rated, page 1, region US; the public list 8512345 |
| Discover | Available films (region US) and shows, page 1; HT-152's sorts and filters, the genre lists, the languages and the person search `keaton` (hand-built) |
| Find | `tt1727587` (Sintel), `tt0000000` (no match) |
| Certifications | Movies, for US, GB and DE |

A test fails if any file here holds something shaped like a key or a token, or isn't named for its request.
