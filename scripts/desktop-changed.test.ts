// SPDX-License-Identifier: AGPL-3.0-only
// scripts/desktop-changed.ts: whether a release builds the desktop app (release-without-desktop.md,
// the owner's answers of 2026-12-02), and the pull request mode that keeps HT-111's list. No
// network: the feeds, sums and asset lists are fixtures, and the workspace graph is this checkout's.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  autoDecision,
  type Baseline,
  baselineOf,
  type Change,
  closure,
  DOWNLOADS,
  decide,
  diskTree,
  isTestOrNote,
  lockTouchesApp,
  type Manifest,
  type Match,
  PR_PATTERNS,
  prTouches,
  reachableNames,
  releaseMatches,
  summary,
  workspacesOf,
} from './desktop-changed.ts'
import { REPOSITORY } from './release.ts'
import { VERSIONED } from './release-versions.ts'

const ROOT = join(import.meta.dir, '..')
const tree = diskTree(ROOT)
const DIRS = closure(workspacesOf(tree))
const LOCK = readFileSync(join(ROOT, 'bun.lock'), 'utf8')
const PATCHED = reachableNames(Bun.JSONC.parse(LOCK) as never, DIRS)
const matches = (changes: Change[]) => releaseMatches(changes, DIRS, PATCHED)
const files = (...names: string[]) => matches(names.map((file) => ({ file })))

describe('what the desktop app embeds, from the workspace graph', () => {
  // Pinned, so a change to the graph is seen in review: a package the client starts to depend on
  // joins this list by itself, and this test says so
  test('the closure today', () => {
    expect(DIRS).toEqual([
      'apps/client',
      'apps/desktop',
      'packages/api-contract',
      'packages/auth',
      'packages/brand',
      'packages/client',
      'packages/core',
      'packages/db',
      'packages/fixtures',
      'packages/i18n',
      'packages/jobs',
      'packages/media',
      'packages/metadata',
      'packages/mock',
      'packages/native',
      'packages/parser',
      'packages/personalization',
      'packages/quality',
      'packages/schemas',
      'packages/sdk',
      'packages/subtitles',
      'packages/tokens',
      'packages/ui',
      'packages/vpn',
    ])
  })

  test('the server, the admin and what only the server runs are outside it', () => {
    for (const dir of [
      'apps/server',
      'apps/docs',
      'apps/packages',
      'packages/admin',
      'packages/runtime',
      'packages/catalog',
      'packages/indexers',
      'packages/downloads',
      'packages/importers',
      'packages/torrent',
      'packages/stream',
      'packages/config',
      'design/prototypes',
    ])
      expect(DIRS, dir).not.toContain(dir)
  })

  test('a package the client starts to depend on joins it, through any package', () => {
    const ws = new Map<string, Manifest>([
      ['apps/client', { name: 'app', dependencies: { ui: 'workspace:*' } }],
      ['apps/desktop', { name: 'desktop' }],
      ['packages/ui', { name: 'ui', peerDependencies: { tokens: 'workspace:*' } }],
      ['packages/tokens', { name: 'tokens', devDependencies: { tooling: 'workspace:*' } }],
      ['packages/tooling', { name: 'tooling' }],
      ['packages/server-only', { name: 'server-only' }],
    ])
    expect(closure(ws)).toEqual(['apps/client', 'apps/desktop', 'packages/tokens', 'packages/ui'])
    ws.set('packages/ui', { name: 'ui', dependencies: { 'server-only': 'workspace:*' } })
    expect(closure(ws)).toContain('packages/server-only')
  })
})

describe('the release mode', () => {
  test('a server-only change: nothing reaches the app', () => {
    expect(
      files(
        'apps/server/src/api/artwork.ts',
        'packages/admin/src/pages/indexers.tsx',
        'packages/indexers/src/engine.ts',
        'packages/runtime/src/operations.ts',
        'catalog/indexers/1337x.yml',
        'apps/docs/content/watch/desktop-app.mdx',
        'docs/plans/release-without-desktop.md',
        'Dockerfile',
        'templates/synology/README.md',
        '.github/workflows/ci.yml',
        '.github/workflows/desktop.yml',
        'scripts/spk.ts',
      ),
    ).toEqual([])
  })

  test('a client change builds', () => {
    expect(files('apps/client/src/app/(tabs)/index.tsx')).toEqual([
      { file: 'apps/client/src/app/(tabs)/index.tsx', why: 'apps/client' },
    ])
    expect(files('packages/ui/src/native/button.tsx')[0]?.why).toBe(
      'packages/ui, which the app bundles',
    )
    expect(files('apps/desktop/src-tauri/src/updates.rs').length).toBe(1)
  })

  test('a contract change builds: the client bundles the contract and the SDK', () => {
    expect(files('packages/api-contract/src/indexers.ts').length).toBe(1)
    expect(files('packages/sdk/src/client.ts').length).toBe(1)
  })

  test('tests and notes in those workspaces don’t', () => {
    expect(
      files(
        'apps/client/test/home.test.tsx',
        'apps/client/uitest/Layout.swift',
        'apps/client/.maestro/flow.yaml',
        'apps/client/README.md',
        'apps/client/jest.config.js',
        'packages/ui/src/native/button.test.tsx',
        'packages/media/test/search.test.ts',
        'apps/desktop/keys/README.md',
      ),
    ).toEqual([])
    expect(isTestOrNote('src/test-utils.ts')).toBe(false)
    expect(isTestOrNote('src/latest.ts')).toBe(false)
  })

  test('what the release’s desktop job runs builds', () => {
    expect(files('.nvmrc', '.github/scripts/apt.sh', 'scripts/sweeps/desktop.ts').length).toBe(3)
  })

  test('a version-only commit: the release commit’s own edits are read past', () => {
    const changes = Object.entries(VERSIONED).map(([file, write]) => {
      const now = readFileSync(join(ROOT, file), 'utf8')
      return { file, before: write(now, '0.4.18'), after: write(now, '0.4.21') }
    })
    // every file prepare bumps changes, and none of them reaches the app
    for (const c of changes) expect(c.before, c.file).not.toBe(c.after)
    expect(matches(changes)).toEqual([])
  })

  test('a version file with more than its version changed builds', () => {
    const file = 'apps/client/package.json'
    const now = readFileSync(join(ROOT, file), 'utf8')
    const write = VERSIONED[file] as (text: string, version: string) => string
    const before = write(now, '0.4.18')
    const after = write(now, '0.4.21').replace('"expo": "58.0.11"', '"expo": "58.0.12"')
    expect(matches([{ file, before, after }])).toEqual([
      { file, why: 'more than its version changed' },
    ])
  })

  test('bun.lock: only what the app resolves counts', () => {
    const entry = (name: string, version: string, deps: Record<string, string> = {}) =>
      `"${name}": ["${name}@${version}", "", { "dependencies": ${JSON.stringify(deps)} }, "sha512-x"],`
    const lock = (expo: string, ws: string, hono: string) => `{
  "lockfileVersion": 1,
  "workspaces": {
    "apps/client": { "name": "app", "version": "0.4.18", "dependencies": { "expo": "58" }, },
    "apps/server": { "name": "server", "version": "0.4.18", "dependencies": { "hono": "4" }, },
  },
  "packages": {
    ${entry('expo', expo, { ws: '8' })}
    ${entry('hono', hono)}
    ${entry('ws', ws)}
    ${entry('expo/ws', ws)}
  },
}`
    const dirs = ['apps/client']
    const before = lock('58.0.11', '8.22.0', '4.1.0')
    // the server's dependency alone: no
    expect(lockTouchesApp(before, lock('58.0.11', '8.22.0', '4.2.0'), dirs)).toBe(false)
    // the client's, or one it reaches, nested or hoisted: yes
    expect(lockTouchesApp(before, lock('58.0.12', '8.22.0', '4.1.0'), dirs)).toBe(true)
    expect(lockTouchesApp(before, lock('58.0.11', '8.23.0', '4.1.0'), dirs)).toBe(true)
    // the workspaces' versions alone: no
    expect(lockTouchesApp(before, before.replaceAll('0.4.18', '0.4.21'), dirs)).toBe(false)
  })

  test('bun.lock with a dependency the client resolves moved: builds (as PR #144 did with ws)', () => {
    const after = LOCK.replace(
      /"react-native-web": \["react-native-web@([^"]+)"/,
      '"react-native-web": ["react-native-web@0.0.1"',
    )
    expect(after).not.toBe(LOCK)
    expect(matches([{ file: 'bun.lock', before: LOCK, after }])).toEqual([
      { file: 'bun.lock', why: 'bun.lock: what the app resolves changed' },
    ])
  })

  test('the root package.json: its overrides and patches count, its scripts and tools don’t', () => {
    const now = readFileSync(join(ROOT, 'package.json'), 'utf8')
    const json = JSON.parse(now)
    const scripts = JSON.stringify({ ...json, scripts: { ...json.scripts, new: 'x' } })
    const tools = JSON.stringify({ ...json, devDependencies: { ...json.devDependencies, x: '1' } })
    const overrides = JSON.stringify({ ...json, overrides: { ...json.overrides, x: '1' } })
    expect(matches([{ file: 'package.json', before: now, after: scripts }])).toEqual([])
    expect(matches([{ file: 'package.json', before: now, after: tools }])).toEqual([])
    expect(matches([{ file: 'package.json', before: now, after: overrides }])[0]?.why).toBe(
      "the root package.json's overrides",
    )
  })

  test('a patch counts when the app resolves the package it patches', () => {
    expect(files('patches/react-native-screens@4.30.0.patch').length).toBe(1)
    expect(files('patches/some-server-only-thing@1.0.0.patch')).toEqual([])
  })

  test('release.yml counts only when its desktop job changed', () => {
    const now = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')
    const file = '.github/workflows/release.yml'
    const elsewhere = now.replace(
      'timeout-minutes: 15\n    permissions:',
      'timeout-minutes: 16\n    permissions:',
    )
    expect(elsewhere).not.toBe(now)
    expect(matches([{ file, before: now, after: elsewhere }])).toEqual([])
    const desktop = now.replace('bun run tauri build --ci', 'bun run tauri build --ci --verbose')
    expect(desktop).not.toBe(now)
    expect(matches([{ file, before: now, after: desktop }]).length).toBe(1)
    expect(matches([{ file, before: now, after: 'not: [yaml' }]).length).toBe(1)
    // whether and how long it runs isn't what it builds
    const condition = now.replace(
      "needs.prepare.outputs.desktop == 'true' }}",
      "needs.prepare.outputs.desktop == 'true' && true }}",
    )
    expect(condition).not.toBe(now)
    expect(matches([{ file, before: now, after: condition }])).toEqual([])
  })
})

const feed = (version: string, files = ['highsea.app.tar.gz', 'highsea_0.4.18_x64-setup.exe']) =>
  JSON.stringify({
    version,
    notes: '',
    pub_date: '2026-12-02T00:00:00Z',
    platforms: Object.fromEntries(
      files.map((f, i) => [`p${i}`, { signature: 's', url: `${DOWNLOADS}v${version}/${f}` }]),
    ),
  })
const SUMS = [
  'highsea-0.4.18-1.x86_64.rpm',
  'highsea.app.tar.gz',
  'highsea_0.4.18_universal.dmg',
  'highsea_0.4.18_x64-setup.exe',
  'latest.json',
]
  .map((name, i) => `${String(i).repeat(64)}  ${name}`)
  .join('\n')
const ASSETS = [...SUMS.split('\n').map((l) => l.slice(66)), 'SHA256SUMS', 'highsea-spk.json']
const TAGS = ['v0.4.17', 'v0.4.18', 'v0.4.20']
const good = { feed: feed('0.4.18'), sums: SUMS, assets: ASSETS, tags: TAGS }

describe('the baseline', () => {
  test('the Latest release’s feed, with its installers on its own release', () => {
    expect(baselineOf(good)).toEqual({ version: '0.4.18' })
    expect(DOWNLOADS).toBe(`${REPOSITORY}/releases/download/`)
  })

  test('no feed, or one that can’t be read: a problem, so it builds', () => {
    for (const f of [null, '', 'not json', '{}', feed('0.5.0-beta.1')])
      expect('problem' in baselineOf({ ...good, feed: f }), String(f)).toBe(true)
  })

  test('no tag, installers elsewhere or missing, or sums that disagree: a problem', () => {
    const problems = [
      { ...good, tags: ['v0.4.20'] },
      { ...good, feed: feed('0.4.18').replaceAll('v0.4.18/', 'v0.4.17/') },
      { ...good, sums: null },
      { ...good, sums: 'not sums' },
      { ...good, sums: SUMS.replace('latest.json', 'other.json') },
      { ...good, sums: SUMS.replace('highsea.app.tar.gz', 'other.tar.gz') },
      { ...good, assets: null },
      { ...good, assets: ASSETS.filter((a) => a !== 'highsea_0.4.18_universal.dmg') },
      { ...good, feed: JSON.stringify({ version: '0.4.18', platforms: {} }) },
    ]
    for (const p of problems) expect(baselineOf(p)).toHaveProperty('problem')
  })
})

describe('the decision', () => {
  const base: Baseline = { version: '0.4.18' }
  const none: Match[] = []
  const some: Match[] = [
    { file: 'packages/ui/src/x.tsx', why: 'packages/ui, which the app bundles' },
  ]
  const run = (o: Partial<Parameters<typeof decide>[0]>) =>
    decide({
      input: 'auto',
      version: '0.4.21',
      prerelease: false,
      baseline: base,
      matches: none,
      ...o,
    })

  test('auto: nothing changed skips and carries the baseline; a change builds', () => {
    expect(run({})).toMatchObject({ build: false, baseline: '0.4.18' })
    expect(run({ matches: some }).build).toBe(true)
    expect(run({ matches: some }).baseline).toBeUndefined()
  })

  test('auto: a minor or major release always builds', () => {
    expect(run({ version: '0.5.0' }).build).toBe(true)
    expect(run({ version: '1.0.0' }).build).toBe(true)
    expect(run({ version: '0.5.0' }).why).toContain('minor or major')
  })

  test('auto: no feed, or a diff it couldn’t read, builds', () => {
    expect(run({ baseline: { problem: 'no latest.json' }, matches: null }).build).toBe(true)
    expect(run({ matches: { problem: 'git failed' } }).build).toBe(true)
    expect(run({ matches: null }).build).toBe(true)
  })

  test('always builds, and says what auto would have done', () => {
    const d = run({ input: 'always' })
    expect(d.build).toBe(true)
    expect(d.auto).toEqual(autoDecision('0.4.21', base, none))
    expect(summary(d, 'always')).toContain('auto would have skipped it')
  })

  test('never skips, carries the baseline, and says what auto would have done', () => {
    const d = run({ input: 'never', matches: some })
    expect(d).toMatchObject({ build: false, baseline: '0.4.18' })
    expect(d.error).toBeUndefined()
    expect(summary(d, 'never')).toContain('auto would have built it')
  })

  test('never with nothing to carry stops the release rather than leave the updater a 404', () => {
    const d = run({ input: 'never', baseline: { problem: 'no latest.json' }, matches: null })
    expect(d.error).toContain('no desktop app to carry')
  })

  test('a prerelease: no app, whatever the input, and nothing to carry', () => {
    for (const input of ['auto', 'always', 'never'] as const) {
      const d = run({ input, version: '0.5.0-beta.1', prerelease: true })
      expect(d.build).toBe(false)
      expect(d.baseline).toBeUndefined()
      expect(d.error).toBeUndefined()
    }
  })

  test('the summary names the decision, the input and the paths that matched', () => {
    const text = summary(run({ matches: some }), 'auto')
    expect(text).toContain('**Built**')
    expect(text).toContain('(input: auto)')
    expect(text).toContain('`packages/ui/src/x.tsx`: packages/ui, which the app bundles')
    expect(summary(run({}), 'auto')).toContain(
      "The release carries 0.4.18's latest.json, installers and SHA256SUMS, unchanged.",
    )
  })
})

describe('the pull request mode keeps HT-111’s list exactly', () => {
  test('the list, as desktop.yml had it after HT-168', () => {
    expect([...PR_PATTERNS]).toEqual([
      'apps/desktop/*',
      'scripts/sweeps/desktop*',
      '.github/workflows/desktop.yml',
      'apps/client/app.config.ts',
      'apps/client/metro.config.js',
      'apps/client/package.json',
    ])
  })

  test('matched as bash’s case matches it, `*` across folders', () => {
    for (const f of [
      'apps/desktop/src-tauri/src/updates.rs',
      'apps/desktop/package.json',
      'scripts/sweeps/desktop.ts',
      'scripts/sweeps/desktop-helpers/x.ts',
      '.github/workflows/desktop.yml',
      'apps/client/app.config.ts',
      'apps/client/metro.config.js',
      'apps/client/package.json',
    ])
      expect(prTouches(f), f).toBe(true)
    // the release counts these, the pull request mode doesn't
    for (const f of [
      'apps/client/src/app/index.tsx',
      'packages/ui/src/native/button.tsx',
      'bun.lock',
      'package.json',
      '.github/workflows/release.yml',
      'apps/desktopx/a',
      'xapps/desktop/a',
    ])
      expect(prTouches(f), f).toBe(false)
  })

  test('desktop.yml’s changes job runs the script’s pull request mode', () => {
    const yml = readFileSync(join(ROOT, '.github/workflows/desktop.yml'), 'utf8')
    expect(yml).toContain('bun scripts/desktop-changed.ts pr "$BASE" "$HEAD"')
  })

  test('release.yml’s prepare runs its release mode', () => {
    const yml = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')
    expect(yml).toContain('bun scripts/desktop-changed.ts release')
  })
})
