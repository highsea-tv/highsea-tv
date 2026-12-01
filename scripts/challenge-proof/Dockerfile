# SPDX-License-Identifier: AGPL-3.0-only
# X0's proof only (docs/plans/indexer-challenges.md): a throwaway image, never published, never the
# server's. The same base as the server's runtime stage, with Debian trixie's chromium (answer 1)
# and Xvfb for the headed runs (answer 2). The repository is mounted read-only at /repo when it
# runs, so the proof calls the engine's own send() from packages/indexers.
FROM node:26.11.1-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium xvfb ca-certificates procps \
  && rm -rf /var/lib/apt/lists/*
# The browser's own user, with no access to anything of the server's (answer 6)
RUN useradd --system --create-home --shell /usr/sbin/nologin highsea-browser
# packages/indexers imports @highsea-tv/core by name; Node finds it here once /repo is mounted
# (its realpath is outside node_modules, so Node strips its types)
RUN mkdir -p /node_modules/@highsea-tv \
  && ln -s /repo/packages/core /node_modules/@highsea-tv/core
WORKDIR /repo
ENTRYPOINT ["node", "scripts/challenge-proof/proof.ts"]
