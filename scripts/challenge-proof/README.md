# X0: the proof on one site

The proof for part X0 of [the plan](../../docs/plans/indexer-challenges.md): a browser highsea starts passes 1337x.to's Cloudflare challenge, and the clearance it earns carries searches through the engine's own `send()` from the same address. The results are in the plan's Progress.

It's kept apart from the shipped server: nothing here is imported by `apps/server` or any package, built into the image or listed in the catalog. **X1 replaces it** with the solver in the server (the plan's [X1](../../docs/plans/indexer-challenges.md#the-parts-and-their-size)).

- `cdp.ts`: a few commands of the DevTools protocol over a pipe, no dependency (answer 3).
- `detect.ts`: the pure parts (is it a challenge, is it passed, the search page's rows, the headers sent again), tested offline in `detect.test.ts`.
- `proof.ts`: the runs, below.
- `Dockerfile`: a throwaway image, `node:26.11.1-trixie-slim` with Debian's `chromium` and `xvfb`. Chromium is only ever installed in this image, never on the Mac.

## Running it

From the repository's root, with Docker Desktop running:

```sh
docker build -t highsea-x0-proof scripts/challenge-proof
# offline: Chromium's sandbox under Docker's defaults; its header order against send()'s, and
# navigator.webdriver with and without --disable-blink-features=AutomationControlled
docker run --rm -v "$PWD":/repo:ro highsea-x0-proof sandbox
docker run --rm -v "$PWD":/repo:ro highsea-x0-proof headers
# one solve on 1337x, then 2 searches in the browser and 3 through send(), 8 s apart, and 3 controls
docker run --rm -v "$PWD":/repo:ro highsea-x0-proof solve --mode headed
# headless, as it ships, or with HeadlessChrome replaced and the headed run's client hints
docker run --rm -v "$PWD":/repo:ro highsea-x0-proof solve --mode headless
docker run --rm -v "$PWD":/repo:ro highsea-x0-proof solve --mode headless-ua --brands '"Not:A-Brand";v="8", "Chromium";v="156"'
# spaced checks over hours: a search through send() every 20 minutes, a new solve only when challenged
docker run -d --name x0-watch -v "$PWD":/repo:ro highsea-x0-proof watch --hours 6 --every 20
docker logs x0-watch; docker rm -f x0-watch
# afterwards
docker rmi highsea-x0-proof
```

Every line it prints is JSON with no cookie value, clearance or address. Keep to a person's pace: a few solves, searches seconds apart.
