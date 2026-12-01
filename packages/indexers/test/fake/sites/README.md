# Saved answers from the public indexers' APIs

Small answers in each API's documented shape, trimmed by hand from neutral queries (Sintel, the Blender Foundation's open film) made on 2026-11-19, for `test/public-sites.test.ts`. They keep only the fields the definitions read, except `archive-query-ignored.json` below. The titles name open films; the other info hashes, sizes and counts are made up.

| File | API | Its documentation |
| --- | --- | --- |
| `yts-imdb.json`, `yts-latest.json`, `yts-none.json` | YTS `list_movies.json` | https://yts.pw/api |
| `knaben-search.json`, `knaben-browse.json` | Knaben `/v2/search`, `/v2/browse` | https://knaben.org/api/v2 |
| `bitsearch-search.json` | BitSearch `/api/v1/search` | https://bitsearch.eu/api |
| `torrents-csv-search.json` | Torrents-CSV `/service/search` | https://codeberg.org/heretic/torrents-csv-server |
| `eztv-show.json`, `eztv-none.json` | EZTV `/api/get-torrents` | https://eztvx.to/api/ |
| `nyaa-search.xml` | Nyaa's search feed, `/?page=rss` | https://nyaa.si/help |
| `subsplease-rss.xml` | SubsPlease's feed, `/rss/` | https://subsplease.org/rss-feeds/ |
| `showrss-all.xml` | showRSS's feed for all shows, `/other/all.rss` | https://showrss.info/help |
| `thepiratebay-imdb.json`, `thepiratebay-none.json`, `thepiratebay-video.json` | The Pirate Bay's `q.php` at apibay.org | https://thepiratebay.org/static/main.js |
| `limetorrents-movies.html`, `limetorrents-tv.html` | LimeTorrents' search pages, `/search/movies/…/`, `/search/tv/…/` | https://www.limetorrents.fun/search/movies/sintel/ |
| `nekobt-search.xml`, `nekobt-film.xml` | nekoBT's Torznab API, `/api/torznab/api?t=search` | https://wiki.nekobt.to/technical-details/torznab/ |
| `bangumi-moe-tag.json`, `bangumi-moe-search.json`, `bangumi-moe-none.json` | Bangumi Moe's `/api/torrent/search` (a tag's page) and `/api/v2/torrent/search` (a title search) | https://static.bangumi.moe/scripts/rin.pr.min.js |
| `shanaproject-search.html` | Shana Project's search page, `/search/?title=` | https://www.shanaproject.com/search/?title=frieren |
| `pandacd-feed.xml` | PandaCD's feed of new uploads, `/index.php?p=feeds&type=torrents_all` | https://pandacd.io/index.php?p=feeds&type=torrents_all |
| `etree-feed.rdf` | bt.etree.org's feed, `/rss/bt_etree_org.rdf` | https://bt.etree.org/rss/bt_etree_org.rdf |
| `torrentdownload-search.html`, `torrentdownload-tv.html` | TorrentDownload's search page, `/search?q=` | https://www.torrentdownload.info/search?q=sintel |
| `torrentdownloads-search.html`, `torrentdownloads-details.html` | Torrent Downloads' search page, `/search/?search=`, and a release's own page, `/torrent/<id>/<name>` | https://www.torrentdownloads.pro/search/?search=sintel |

The general film and show sites' answers (HT-127) were written by hand in the shape each site served on 2026-11-30, trimmed to a few rows: Sintel, the made-up show Harbour Lights, and one row of each kind a definition must drop (a clip, an adult film with a neutral made-up name, a music video, a row filed under Other, a sponsored row). Every hash, id, size and count is made up.

The anime sites' answers (HT-131) were written by hand in the shape each site served on 2026-11-30, for the made-up anime Kumo no Michi and the made-up anime film Hoshi no Kaze, with one row of each kind a definition must drop (a soundtrack under Bangumi Moe's Music tag); every hash, id, size and count is made up.

Torrent Downloads' pages (HT-134) were written by hand in the shape the site served on 2026-12-01: a search for Sintel with one row of each kind the definition must drop (a sponsored row to another site, a row filed under Other with a neutral made-up adult name, a game, the /td/ rows), a made-up episode of Harbour Lights, and one release's own page with its infohash and magnet. Every id, hash, size and count is made up.

TorrentDownload's pages (HT-144) were written by hand in the shape torrentdownload.info served on 2026-12-01: a search for Sintel with its sponsored Fast Links row and one row of each kind the definition must drop or map (a row under Other with a neutral made-up adult name, another under Other, a game, Sintel's soundtrack under Audio Music, a film under Movies > Movies 4K), and a made-up episode of Harbour Lights. Every hash, size and count is made up.

The music feeds' answers (HT-132) were written by hand in the shape each feed served on 2026-11-30, trimmed to two items of a made-up band, Harbour Lights Ensemble on PandaCD and Harbour Lights Band on BT.etree; every id and date is made up.

The TV and anime sites' answers (HT-110) were written by hand in the shape each site served on 2026-11-19, for a made-up show (Harbour Lights) and a made-up anime (Kumo no Michi); every hash, id, size and count is made up.

`archive-query-ignored.json` is a real answer from the Internet Archive's scrape API (https://archive.org/help/aboutsearch.htm), trimmed to its first five items: on 2026-11-19 it answered the catalog definition's search for His Girl Friday (1940), `title:(His Girl Friday) AND year:1940`, with the newest of all 29,484 torrent-shared feature films, as if the title and year weren't there (HT-85). The fake serves it for the `ignores-query` misbehaviour.
