# TMDB's network export, a few lines of it

`tv_network_ids.jsonl` holds 29 lines of TMDB's daily network export
(`https://files.tmdb.org/p/exports/tv_network_ids_12_02_2026.json.gz`, downloaded on 2026-12-02 for
HT-152's question 12), unchanged, and one malformed line of our own at the end, which the job
skips and counts. Every line of that day's file (5,816) was `{"id":…,"name":…}` and nothing more.

The replay (`src/replay.ts`) gzips it and serves it for any day's
`tv_network_ids_MM_DD_YYYY.json.gz`, so the dev server on `HIGHSEA_TMDB_REPLAY=1` and the tests
read it as the job reads TMDB's. The lines kept are the networks the recorded shows name (HBO 49,
BBC Two 332), both of TMDB's networks named HBO (49 and 1590), and some large ones.
