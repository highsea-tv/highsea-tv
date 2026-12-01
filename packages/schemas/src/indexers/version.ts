// SPDX-License-Identifier: AGPL-3.0-only
// The engine's version. A definition names the oldest engine it needs (`minEngineVersion`); the
// engine skips one whose major is higher than its own, and stays backward compatible within a
// major (ADR 0007). Raise the minor when the format gains something a definition may use; raise
// the major only when an old definition would no longer mean the same thing.
// 1.1.0 (2026-11-19): rows inside rows (`rows.each`), a list that's left out when empty
// (`rows.optional`), and `latest: false` for a site that can't list its newest releases.
// 1.2.0 (2026-11-19): `search.supports` may be empty, for a feed that only lists its newest
// releases, and a feed's own item elements by name (`search.elements`, such as `nyaa:seeders`).
// 1.3.0 (2026-11-30): a site whose one TV category is TV/Anime counts as anime-only though it
// lists films too (`onlyAnime`), and its test and newest read keep every kind: an older engine
// would put nekoBT and Bangumi Moe in the automatic show search and find nothing in their test.
// 1.4.0 (2026-11-30): the audio group (3000 Audio, 3010 MP3, 3020 Video, 3040 Lossless) is standard,
// so a definition may map its music, and a site that lists only music is passed by in a show's
// search (`onlyMusic`). An older engine doesn't validate a definition that maps it, and skips it.
// 1.5.0 (2026-12-01): a release's own page (`search.details`), read when it's grabbed, for a site
// whose search rows carry no magnet or torrent link. An older engine doesn't validate it.
// 1.6.0 (2026-12-01): `challenge: cloudflare`, a site behind a browser check highsea passes with
// its own browser (ADR 0071). An older engine doesn't validate it, and skips the definition.
export const ENGINE_VERSION = '1.6.0'

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function isSemver(value: string): boolean {
  return SEMVER.test(value)
}

function parts(version: string): [number, number, number] {
  const m = SEMVER.exec(version)
  if (!m) throw new Error(`"${version}" isn’t a version like 1.2.3.`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** Negative when `a` is older than `b`, positive when newer, 0 when the same. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) {
    const d = (x[i] as number) - (y[i] as number)
    if (d) return d
  }
  return 0
}

/**
 * Whether an engine at `engine` can run a definition that needs `required`: the same major, and
 * no newer than the engine. A different major means the format changed meaning, either way.
 */
export function engineSupports(required: string, engine: string = ENGINE_VERSION): boolean {
  if (parts(required)[0] !== parts(engine)[0]) return false
  return compareVersions(required, engine) <= 0
}
