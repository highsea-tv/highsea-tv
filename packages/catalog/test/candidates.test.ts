// SPDX-License-Identifier: AGPL-3.0-only
// The candidates file (docs/plans/indexer-catalog-upkeep.md, part B): its schema, its agreement with
// the definitions, and that it never reaches a bundle. Reads only the repository; no network.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { buildCatalog } from '../src/build.ts'
import {
  type Candidate,
  type CatalogDefinitionRef,
  candidateProblems,
  candidateSchema,
  readCandidates,
} from '../src/candidates.ts'
import { loadDefinitionFiles } from '../src/load.ts'
import { keyPair } from './helpers.ts'

const ROOT = join(import.meta.dir, '../../..')
const CATALOG = join(ROOT, 'catalog/indexers')
const FILE = join(CATALOG, 'candidates.yml')
const SEED = join(import.meta.dir, '../seed')

function repoDefinitions(): CatalogDefinitionRef[] {
  const refs: CatalogDefinitionRef[] = []
  for (const [dir, from] of [
    ['definitions', 'stable'],
    ['beta', 'beta'],
  ] as const) {
    const { loaded, broken } = loadDefinitionFiles(join(CATALOG, dir))
    expect(broken).toEqual([])
    for (const l of loaded) refs.push({ id: l.definition.id, from, links: l.definition.links })
  }
  return refs
}

/** Read inside each test, so a file that doesn't parse fails the tests by name. */
let cached: Candidate[] | undefined
const repoCandidates = () => {
  cached ??= readCandidates(FILE)
  return cached
}

const entry = (patch: Partial<Candidate> & Pick<Candidate, 'id'>): Candidate => ({
  name: patch.id,
  status: 'candidate',
  ...patch,
})

describe('the repository’s candidates.yml', () => {
  test('parses against the schema', () => {
    expect(repoCandidates().length).toBeGreaterThan(0)
  })

  test('agrees with the definitions: each on its own channel, each entry with a definition', () => {
    expect(candidateProblems(repoCandidates(), repoDefinitions())).toEqual([])
  })

  test('ids are unique', () => {
    const ids = repoCandidates().map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('held and rejected entries carry a reason, and held ones what they wait on', () => {
    for (const c of repoCandidates().filter(
      (c) => c.status === 'held' || c.status === 'rejected',
    )) {
      expect(c.reason, c.id).toBeTruthy()
      if (c.status === 'held') expect(c.waitsOn, c.id).toBeTruthy()
    }
  })
})

describe('the schema', () => {
  test('refuses a held, rejected or gone entry without a reason, and a held one without its wait', () => {
    for (const status of ['held', 'rejected', 'gone'] as const)
      expect(candidateSchema.safeParse({ id: 'x', name: 'X', status }).success).toBe(false)
    expect(
      candidateSchema.safeParse({ id: 'x', name: 'X', status: 'held', reason: 'Why.' }).success,
    ).toBe(false)
    expect(
      candidateSchema.safeParse({
        id: 'x',
        name: 'X',
        status: 'held',
        reason: 'Why.',
        waitsOn: 'The owner.',
      }).success,
    ).toBe(true)
  })

  test('refuses an unknown field, status or value, and an address that isn’t http', () => {
    const ok = { id: 'x', name: 'X', status: 'candidate' }
    expect(candidateSchema.safeParse(ok).success).toBe(true)
    expect(candidateSchema.safeParse({ ...ok, seeders: 3 }).success).toBe(false)
    expect(candidateSchema.safeParse({ ...ok, status: 'maybe' }).success).toBe(false)
    expect(candidateSchema.safeParse({ ...ok, rung: 'scrape' }).success).toBe(false)
    expect(candidateSchema.safeParse({ ...ok, links: ['ftp://x.test/'] }).success).toBe(false)
    expect(candidateSchema.safeParse({ ...ok, checked: '19 Nov 2026' }).success).toBe(false)
  })
})

describe('candidateProblems', () => {
  const defs: CatalogDefinitionRef[] = [
    { id: 'alpha', from: 'stable', links: ['https://alpha.test/'] },
    { id: 'bravo', from: 'beta', links: ['https://bravo.test/'] },
  ]

  test('names a definition with no entry, a wrong channel, a stray entry and a repeated id', () => {
    expect(
      candidateProblems(
        [
          entry({ id: 'alpha', status: 'beta', links: ['https://alpha.test/'] }),
          entry({ id: 'charlie', status: 'in-catalog' }),
          entry({ id: 'charlie', status: 'rejected', reason: 'A copy.' }),
        ],
        defs,
      ),
    ).toEqual([
      'charlie: listed more than once.',
      'alpha: marked beta, but its definition is in-catalog.',
      'bravo: a definition with no entry.',
      'charlie: marked in-catalog, but there’s no definition with that id.',
    ])
  })

  test('names an entry whose first address isn’t its definition’s', () => {
    expect(
      candidateProblems(
        [
          entry({ id: 'alpha', status: 'in-catalog', links: ['https://old.alpha.test/'] }),
          entry({ id: 'bravo', status: 'beta', links: ['https://bravo.test/'] }),
        ],
        defs,
      ),
    ).toEqual(['alpha: its first address isn’t its definition’s (https://alpha.test/).'])
  })

  test('a generic definition’s entry gives no address, as its definition has none', () => {
    expect(
      candidateProblems(
        [entry({ id: 'generic', status: 'in-catalog', links: ['https://feed.test/'] })],
        [{ id: 'generic', from: 'stable' }],
      ),
    ).toEqual(['generic: its definition has no address, so its entry gives none.'])
  })

  test('a stable definition replaced on Beta is still in-catalog', () => {
    expect(
      candidateProblems(
        [entry({ id: 'alpha', status: 'in-catalog', links: ['https://alpha.test/'] })],
        [defs[0] as CatalogDefinitionRef, { id: 'alpha', from: 'beta' }],
      ),
    ).toEqual([])
  })
})

describe('it never reaches a bundle', () => {
  // the prose written only in this file (reasons, notes, terms): finding any of it would mean the
  // file was carried
  const canaries = () =>
    repoCandidates().flatMap((c) => [c.reason, c.notes, c.terms].filter((t) => t !== undefined))

  /**
   * Every string a JSON text holds, decoded, so escaping (`\u2019`, `\"`) can't hide a match. A
   * string that is itself JSON (the envelope's signed manifest) is opened too.
   */
  function stringsIn(text: string): string[] {
    const out: string[] = []
    const walk = (v: unknown): void => {
      if (typeof v === 'string') {
        out.push(v)
        if (/^\s*[{[]/.test(v))
          try {
            walk(JSON.parse(v))
          } catch {}
      } else if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          out.push(k)
          walk(x)
        }
    }
    walk(JSON.parse(text))
    return out
  }

  function expectNoneOf(text: string, where: string) {
    const strings = stringsIn(text)
    expect(strings.length, where).toBeGreaterThan(0)
    for (const s of [text, ...strings]) {
      expect(s, where).not.toContain('candidates.yml')
      for (const canary of canaries()) expect(s, where).not.toContain(canary)
    }
  }

  test('the build of the repository’s catalog carries none of it', () => {
    expect(canaries().length).toBeGreaterThan(40)
    for (const channel of buildCatalog({ root: CATALOG }, keyPair())) {
      expectNoneOf(channel.bundle, `${channel.channel} bundle`)
      expectNoneOf(channel.envelope, `${channel.channel} manifest`)
    }
  })

  test('nor does the seed the server ships', () => {
    const files = readdirSync(SEED, { recursive: true, encoding: 'utf8' }).filter((f) =>
      statSync(join(SEED, f)).isFile(),
    )
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) expectNoneOf(readFileSync(join(SEED, file), 'utf8'), file)
  })

  test('the check would see a carried note, even escaped', () => {
    const note = repoCandidates().find((c) => c.notes)?.notes as string
    // JSON may write any character as \uXXXX; escape the first and the text no longer matches
    const escaped = `\\u${(note.codePointAt(0) as number).toString(16).padStart(4, '0')}`
    const carried = `{"text":"${escaped}${JSON.stringify(note.slice(1)).slice(1)}}`
    expect(carried).not.toContain(note)
    expect(stringsIn(carried)).toContain(note)
  })
})
