# Browser check markers

What highsea's browser check solver looks for and clicks ([indexer-challenges.md](../../docs/plans/indexer-challenges.md), ADR 0071), in the format `@highsea-tv/schemas/challenges` defines, signed and released like the indexers (ADR 0034).

- `definitions/`: one YAML entry per service, shipped on both channels.
- `beta/`: entries shipped on the beta channel only. A file here replaces the stable one with the same id.
- `CHANGES.md`: one heading per catalog version, newest first.

Facts are data and mechanisms are code. An entry names the header, titles, script paths and element ids that mark the service's challenge, the widget frame a managed challenge may wait on and where to click it, the clearance cookie, the hosts the challenge page loads from (the only ones the browser's proxy allows beside the site's own), the captchas that wait for a person, and the refusal pages. Every pattern is a plain substring, matched without regard to case. When Cloudflare changes its page, a fix here is a catalog-only publish (ADR 0069); a change that needs a new mechanism (another kind of check, the browser's disguise) needs a server release.

`bun run catalog:build` validates and signs this kind beside the indexers, into `dist/catalog/challenges/`; `--seed` refreshes `packages/catalog/seed/challenges/`.
