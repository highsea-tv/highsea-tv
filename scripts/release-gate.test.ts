// SPDX-License-Identifier: AGPL-3.0-only
// scripts/release-gate.ts, the rule for whether a release may publish, and release.yml's job
// conditions, which run 44267473765 showed can skip every build when `ci` and `e2e` are skipped,
// and run 44371744243 showed can publish before every build has passed; and, since 2026-12-02
// (HT-169), that the checks run beside the builds and still come before anything is published;
// and, since HT-171, that a desktop app skipped on purpose passes only when prepare said skip.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BUILDS,
  fromJobs,
  fromNeeds,
  gate,
  JOBS,
  type Release,
  type Result,
  releaseOf,
} from './release-gate.ts'

const STABLE: Release = { prerelease: false, dryRun: false, desktop: true }
const PRERELEASE: Release = { prerelease: true, dryRun: false, desktop: false }
const DRY_RUN: Release = { prerelease: false, dryRun: true, desktop: true }
/** A stable release that carries the desktop app instead of building it. */
const CARRIED: Release = { prerelease: false, dryRun: false, desktop: false }

/** Every job passed, and the desktop app's carrying was skipped, as a release that built it has it. */
const allPassed = (): Record<string, Result> => ({
  ...Object.fromEntries(JOBS.map((job) => [job, 'success'])),
  'desktop-carry': 'skipped',
})

describe('whether a release may publish', () => {
  test('every job passed: go', () => {
    expect(gate(allPassed(), STABLE).go).toBe('yes')
  })

  test('the checks failed, or never ran: no, on a dry run too', () => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(gate({ ...allPassed(), checks: result }, STABLE).go).toBe('no')
      expect(gate({ ...allPassed(), checks: result }, DRY_RUN, BUILDS).go).toBe('no')
    }
  })

  test('the image’s push waits for checks alone', () => {
    expect(gate({ checks: 'pending' }, STABLE, ['checks']).go).toBe('wait')
    expect(gate({ checks: 'success', image: 'pending' }, STABLE, ['checks']).go).toBe('yes')
    expect(gate({ checks: 'failure' }, STABLE, ['checks']).go).toBe('no')
  })

  test('a prerelease: spk and the desktop app skipped on purpose', () => {
    const results = {
      ...allPassed(),
      spk: 'skipped',
      desktop: 'skipped',
      'desktop-feed': 'skipped',
      'desktop-carry': 'skipped',
    }
    expect(gate(results, PRERELEASE).go).toBe('yes')
    // and on a stable release those skips stop it
    expect(gate(results, STABLE).go).toBe('no')
  })

  test('a dry run: merge, pages and github-release skipped on purpose', () => {
    const results = {
      ...allPassed(),
      merge: 'skipped',
      pages: 'skipped',
      'github-release': 'skipped',
    }
    expect(gate(results, DRY_RUN).go).toBe('yes')
    expect(gate(results, STABLE).go).toBe('no')
  })

  test('a dry run still needs every build to pass', () => {
    const results = {
      ...allPassed(),
      merge: 'skipped',
      pages: 'skipped',
      'github-release': 'skipped',
    }
    expect(gate({ ...results, image: 'skipped' }, DRY_RUN).go).toBe('no')
    expect(gate({ ...results, 'desktop-feed': 'failure' }, DRY_RUN).go).toBe('no')
  })

  test('one publishing job failed or was cancelled: no', () => {
    for (const job of ['image', 'catalog', 'spk', 'desktop', 'desktop-feed', 'merge', 'pages'])
      for (const result of ['failure', 'cancelled', 'timed_out']) {
        const verdict = gate({ ...allPassed(), [job]: result }, STABLE)
        expect(verdict.go).toBe('no')
        expect(verdict.lines).toContain(`${job}: ${result}, and the release needs it success`)
      }
  })

  test('one skipped unexpectedly: no', () => {
    for (const job of ['image', 'catalog', 'spk', 'desktop', 'desktop-feed', 'merge', 'pages'])
      expect(gate({ ...allPassed(), [job]: 'skipped' }, STABLE).go).toBe('no')
  })

  test('run 44267473765, as it ended: no', () => {
    const run = {
      prepare: 'success',
      reuse: 'success',
      spk: 'success',
      e2e: 'skipped',
      ci: 'skipped',
      checks: 'success',
      catalog: 'skipped',
      desktop: 'skipped',
      image: 'skipped',
      merge: 'skipped',
      'desktop-feed': 'skipped',
      pages: 'skipped',
    }
    const verdict = gate(run, STABLE, JOBS.slice(0, -1))
    expect(verdict.go).toBe('no')
    expect(verdict.lines).toContain('image: skipped, and the release needs it success')
  })

  test('publishable reads the builds, and only them', () => {
    expect(BUILDS).toEqual([
      'checks',
      'image',
      'catalog',
      'spk',
      'desktop',
      'desktop-feed',
      'desktop-carry',
    ])
    const builds = {
      ...Object.fromEntries(BUILDS.map((job) => [job, 'success'])),
      'desktop-carry': 'skipped',
    }
    expect(gate(builds, STABLE, BUILDS).go).toBe('yes')
    expect(
      gate(
        { ...builds, spk: 'skipped', desktop: 'skipped', 'desktop-feed': 'skipped' },
        PRERELEASE,
        BUILDS,
      ).go,
    ).toBe('yes')
    expect(gate({ ...builds, 'desktop-feed': 'skipped' }, STABLE, BUILDS).go).toBe('no')
    expect(gate(builds, DRY_RUN, BUILDS).go).toBe('yes')
  })

  test('publishable failed, so merge and pages were skipped: github-release stops', () => {
    const results = {
      ...allPassed(),
      publishable: 'failure',
      merge: 'skipped',
      pages: 'skipped',
    }
    expect(gate(results, STABLE, JOBS.slice(0, -1)).go).toBe('no')
  })

  test('a job still going: wait, unless another already said no', () => {
    expect(gate({ ...allPassed(), pages: 'pending' }, STABLE).go).toBe('wait')
    expect(gate({ ...allPassed(), merge: undefined as never }, STABLE).go).toBe('wait')
    expect(gate({ ...allPassed(), pages: 'pending', image: 'failure' }, STABLE).go).toBe('no')
  })
})

describe('a release that carries the desktop app instead of building it (HT-171)', () => {
  const carried = (): Record<string, Result> => ({
    ...allPassed(),
    desktop: 'skipped',
    'desktop-feed': 'skipped',
    'desktop-carry': 'success',
  })

  test('the build and its feed skipped on purpose, the carrying passed: go', () => {
    expect(gate(carried(), CARRIED).go).toBe('yes')
    expect(gate(carried(), CARRIED, BUILDS).go).toBe('yes')
  })

  test('the same skips when prepare said build: no', () => {
    const verdict = gate(carried(), STABLE)
    expect(verdict.go).toBe('no')
    expect(verdict.lines).toContain('desktop: skipped, and the release needs it success')
  })

  test('the carrying failed, was cancelled or never ran: no', () => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const verdict = gate({ ...carried(), 'desktop-carry': result }, CARRIED)
      expect(verdict.go, result).toBe('no')
      expect(verdict.lines).toContain(`desktop-carry: ${result}, and the release needs it success`)
    }
  })

  test('a desktop build that was wanted and failed still stops the release', () => {
    for (const result of ['failure', 'cancelled'])
      expect(gate({ ...allPassed(), desktop: result, 'desktop-feed': 'skipped' }, STABLE).go).toBe(
        'no',
      )
  })

  test('the dry run with desktop: never, as it should end: go', () => {
    const dry = { ...carried(), merge: 'skipped', pages: 'skipped', 'github-release': 'skipped' }
    expect(gate(dry, { ...CARRIED, dryRun: true }).go).toBe('yes')
  })

  test('DESKTOP must say false for a skip to pass: missing or anything else wants the build', () => {
    expect(releaseOf({ DESKTOP: 'false' }).desktop).toBe(false)
    for (const value of ['true', '', undefined, 'no'])
      expect(releaseOf({ DESKTOP: value }).desktop, String(value)).toBe(true)
    expect(releaseOf({ PRERELEASE: 'true', DRY_RUN: 'true', DESKTOP: 'false' })).toEqual({
      prerelease: true,
      dryRun: true,
      desktop: false,
    })
  })
})

describe('the results it reads', () => {
  test('toJSON(needs)', () => {
    expect(fromNeeds({ image: { result: 'success', outputs: {} } as never, merge: {} })).toEqual({
      image: 'success',
      merge: 'pending',
    })
  })

  test('the jobs API: a matrix job passes only when each entry did', () => {
    const entry = (name: string, status: string, conclusion: string | null) => ({
      name,
      status,
      conclusion,
    })
    expect(
      fromJobs([
        entry('image (linux/amd64, ubuntu-24.04, amd64)', 'completed', 'success'),
        entry('image (linux/arm64, ubuntu-24.04-arm, arm64)', 'completed', 'success'),
        entry('desktop (macos-15, universal-apple-darwin)', 'completed', 'success'),
        entry('desktop (windows-2025, x86_64-pc-windows-msvc)', 'in_progress', null),
        entry('catalog', 'completed', 'success'),
        entry('merge', 'completed', 'skipped'),
        entry('pages', 'queued', null),
        entry('spk (a, b)', 'completed', 'success'),
        entry('spk (c, d)', 'completed', 'failure'),
      ]),
    ).toEqual({
      image: 'success',
      desktop: 'pending',
      catalog: 'success',
      merge: 'skipped',
      pages: 'pending',
      spk: 'failure',
    })
  })
})

describe('a re-run of failed jobs', () => {
  const entry = (name: string, status: string, conclusion: string | null) => ({
    name,
    status,
    conclusion,
  })
  // run 44371744243's attempt 2 as the jobs API listed it while the macOS build ran again: the
  // jobs carried over from attempt 1 are there with their results, and the ones still to come
  // (`desktop-feed` and after) aren't listed yet
  const attempt2 = [
    entry('reuse', 'completed', 'success'),
    entry('github-release', 'in_progress', null),
    entry('e2e', 'completed', 'skipped'),
    entry('ci', 'completed', 'skipped'),
    entry('prepare', 'completed', 'success'),
    entry('desktop (macos-15, universal-apple-darwin)', 'in_progress', null),
    entry('checks', 'completed', 'success'),
    entry('image (linux/amd64, ubuntu-24.04, amd64)', 'completed', 'success'),
    entry('catalog', 'completed', 'success'),
    entry('desktop (ubuntu-24.04, x86_64-unknown-linux-gnu)', 'completed', 'success'),
    entry('desktop (windows-2025, x86_64-pc-windows-msvc)', 'completed', 'success'),
    entry('image (linux/arm64, ubuntu-24.04-arm, arm64)', 'completed', 'success'),
    entry('spk', 'completed', 'success'),
  ]
  const waitJobs = JOBS.filter((job) => job !== 'github-release')

  test('the carried-over jobs count with their results, and the rest are waited for', () => {
    const results = fromJobs(attempt2)
    expect(results).toMatchObject({ image: 'success', catalog: 'success', spk: 'success' })
    expect(results.desktop).toBe('pending')
    const verdict = gate(results, STABLE, waitJobs)
    expect(verdict.go).toBe('wait')
    expect(verdict.lines).toContain('desktop-feed: still going (wanted: success)')
  })

  test('once the macOS build and everything after it passed: go', () => {
    const done = [
      ...attempt2.filter(
        (e) => !e.name.startsWith('desktop (macos') && e.name !== 'github-release',
      ),
      entry('desktop (macos-15, universal-apple-darwin)', 'completed', 'success'),
      entry('desktop-feed', 'completed', 'success'),
      // a job its `if:` skipped is listed as completed and skipped (since HT-171 the run has one)
      entry('desktop-carry', 'completed', 'skipped'),
      entry('publishable', 'completed', 'success'),
      entry('merge', 'completed', 'success'),
      entry('pages', 'completed', 'success'),
    ]
    expect(gate(fromJobs(done), STABLE, waitJobs).go).toBe('yes')
  })

  test('the macOS build cancelled again: no', () => {
    const again = [
      ...attempt2.filter((e) => !e.name.startsWith('desktop (macos')),
      entry('desktop (macos-15, universal-apple-darwin)', 'completed', 'cancelled'),
    ]
    expect(gate(fromJobs(again), STABLE, waitJobs).go).toBe('no')
  })
})

// The class of mistake behind run 44267473765: a job after prepare whose `if:` has no status
// function inherits a skip from anywhere in its chain (`checks`, `spk`, `desktop`). Each must
// run on `!cancelled()` and name the result of every job it needs. (`spk` needs prepare alone,
// which is never skipped on purpose, so its plain condition can't inherit a skip.)
describe('release.yml’s conditions', () => {
  type Step = {
    name?: string
    if?: string
    run?: string
    uses?: string
    with?: Record<string, unknown>
  }
  type Job = {
    needs?: string | string[]
    if?: string
    uses?: string
    with?: Record<string, unknown>
    environment?: unknown
    steps?: Step[]
  }
  const workflow = Bun.YAML.parse(
    readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'release.yml'), 'utf8'),
  ) as { jobs: Record<string, Job> }
  const needsOf = (job: Job) => (typeof job.needs === 'string' ? [job.needs] : (job.needs ?? []))
  const after = (name: string, seen = new Set<string>()): boolean =>
    needsOf(workflow.jobs[name] as Job).some(
      (n) => n === 'prepare' || (!seen.has(n) && after(n, seen.add(n))),
    )
  const downstream = Object.keys(workflow.jobs).filter((name) => name !== 'spk' && after(name))

  test('the jobs after prepare are the ones the rule reads but checks and spk, and outcome', () => {
    expect(downstream.sort()).toEqual(
      [...JOBS.filter((j) => j !== 'checks' && j !== 'spk'), 'outcome'].sort(),
    )
  })

  test('each runs on !cancelled() and names the result of every job it needs', () => {
    for (const name of downstream) {
      const job = workflow.jobs[name] as Job
      const condition = job.if ?? ''
      expect(condition, name).toContain('!cancelled()')
      expect(condition, name).not.toContain('always()')
      // outcome and publishable read every result themselves, through the rule
      if (name === 'outcome' || name === 'publishable') continue
      for (const need of needsOf(job))
        expect(condition, `${name} on ${need}`).toContain(`needs.${need}.result == 'success'`)
    }
  })

  test('outcome reads every job the rule names', () => {
    const needs = needsOf(workflow.jobs.outcome as Job)
    for (const job of JOBS) expect(needs).toContain(job)
  })

  // the checks beside the builds (HT-169): they start at once, and every keyed job needs prepare
  // alone, so they all reach the `release` environment together and one approval covers them
  test('ci and e2e need nothing, and checks needs only them', () => {
    for (const name of ['ci', 'e2e']) {
      expect(needsOf(workflow.jobs[name] as Job), name).toEqual([])
      expect((workflow.jobs[name] as Job).if, name).toBeUndefined()
    }
    expect(needsOf(workflow.jobs.checks as Job).sort()).toEqual(['ci', 'e2e'])
    expect(workflow.jobs.reuse).toBeUndefined()
  })

  test('every job in the release environment needs prepare alone', () => {
    const keyed = Object.keys(workflow.jobs).filter((name) => {
      const env = (workflow.jobs[name] as Job).environment
      return env === 'release' || (env as { name?: string } | undefined)?.name === 'release'
    })
    expect(keyed.sort()).toEqual(['catalog', 'desktop', 'github-release', 'image'])
    for (const name of keyed) expect(needsOf(workflow.jobs[name] as Job), name).toEqual(['prepare'])
  })

  test('the image is pushed only after its wait for checks', () => {
    const steps = (workflow.jobs.image as Job).steps ?? []
    const wait = steps.findIndex((s) => s.run === 'bun scripts/release-gate.ts wait checks')
    expect(wait).toBeGreaterThan(-1)
    expect(steps[wait]?.if).toContain('!inputs.dry-run')
    const pushes = steps
      .map((s, i) => ({ s, i }))
      .filter(
        ({ s }) =>
          String(s.with?.outputs ?? '').includes('push=true') || /docker login/.test(s.run ?? ''),
      )
    expect(pushes.length).toBe(2)
    for (const { s, i } of pushes) {
      expect(i, s.name).toBeGreaterThan(wait)
      expect(s.if, s.name).toContain('!inputs.dry-run')
    }
    // and the build beside the checks writes only the local layout
    for (const s of steps.slice(0, wait))
      expect(String(s.with?.outputs ?? ''), s.name).not.toContain('push')
  })

  // since 2026-12-25 CI's own `image` is skipped in a release, so its checks must run here instead
  test('the image that ships is loaded and checked before it’s pushed', () => {
    expect((workflow.jobs.ci as Job).with).toEqual({ 'image-elsewhere': true })
    const steps = (workflow.jobs.image as Job).steps ?? []
    const wait = steps.findIndex((s) => s.run === 'bun scripts/release-gate.ts wait checks')
    const check = steps.findIndex((s) => s.uses === './.github/actions/image-checks')
    const load = steps.findIndex((s) => s.with?.load === true)
    expect(load).toBeGreaterThan(-1)
    expect(check).toBeGreaterThan(load)
    expect(wait).toBeGreaterThan(check)
    // on a dry run too
    expect(steps[load]?.if).toBeUndefined()
    expect(steps[check]?.if).toBeUndefined()
    expect(steps[check]?.with?.image).toBe(steps[load]?.with?.tags)
    // the same build as the one checked before it and the one pushed after it
    const builds = steps.filter((s) => s.uses?.startsWith('docker/build-push-action@'))
    expect(builds.length).toBe(3)
    for (const key of ['context', 'platforms', 'build-args', 'labels', 'secrets'])
      for (const b of builds) expect(b.with?.[key], key).toEqual(builds[0]?.with?.[key])
  })

  test('CI’s own image job runs the same checks, and only a caller can skip it', () => {
    const ci = Bun.YAML.parse(
      readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'), 'utf8'),
    ) as { on: { workflow_call: { inputs: Record<string, unknown> } }; jobs: Record<string, Job> }
    expect(ci.on.workflow_call.inputs['image-elsewhere']).toMatchObject({ default: false })
    const image = ci.jobs.image as Job
    expect(image.steps?.some((s) => s.uses === './.github/actions/image-checks')).toBe(true)
    // the heavy tier's condition, which an alias can't add to, still said the same
    const flat = (condition = '') => condition.replace(/\s+/g, '')
    expect(flat(image.if)).toBe(`!inputs.image-elsewhere&&(${flat((ci.jobs.playback as Job).if)})`)
  })

  // Whether a job after prepare runs, from its `if:`: every term is `!cancelled()`,
  // `!inputs.dry-run`, `needs.<job>.result == 'success'` or `needs.prepare.outputs.<x> == '<y>'`
  // (prepare's outputs as `release` gives them), joined by `&&`
  const runs = (name: string, results: Record<string, string>, release: Release): boolean => {
    const condition = (workflow.jobs[name] as Job).if ?? ''
    const outputs: Record<string, string> = {
      prerelease: String(release.prerelease),
      desktop: String(release.desktop && !release.prerelease),
    }
    const terms = condition
      .trim()
      .replace(/^\$\{\{|\}\}$/g, '')
      .split('&&')
      .map((t) => t.trim())
    return terms.every((term) => {
      if (term === '!cancelled()') return true
      if (term === '!inputs.dry-run') return !release.dryRun
      const need = term.match(/^needs\.([\w-]+)\.result == 'success'$/)
      if (need) return results[need[1] as string] === 'success'
      const output = term.match(/^needs\.prepare\.outputs\.([\w-]+) == '(\w+)'$/)
      if (output) return outputs[output[1] as string] === output[2]
      throw new Error(`${name}: a term the test can't read: ${term}`)
    })
  }

  test('prepare’s one decision: desktop runs when it says build, desktop-carry when it says skip', () => {
    const prepared = { prepare: 'success' }
    expect(runs('desktop', prepared, STABLE)).toBe(true)
    expect(runs('desktop-carry', prepared, STABLE)).toBe(false)
    expect(runs('desktop', prepared, CARRIED)).toBe(false)
    expect(runs('desktop-carry', prepared, CARRIED)).toBe(true)
    // a prerelease runs neither, and a failed prepare neither
    for (const release of [PRERELEASE, { ...PRERELEASE, desktop: true }]) {
      expect(runs('desktop', prepared, release)).toBe(false)
      expect(runs('desktop-carry', prepared, release)).toBe(false)
    }
    expect(runs('desktop', { prepare: 'failure' }, STABLE)).toBe(false)
    expect(runs('desktop-carry', { prepare: 'failure' }, CARRIED)).toBe(false)
    // desktop-feed follows the build
    expect(runs('desktop-feed', { ...prepared, desktop: 'skipped' }, CARRIED)).toBe(false)
  })

  test('desktop-feed and desktop-carry both make the one `desktop` artifact github-release attaches', () => {
    const uploads = (name: string) =>
      ((workflow.jobs[name] as Job).steps ?? [])
        .filter((s) => s.uses?.startsWith('actions/upload-artifact@'))
        .map((s) => s.with?.name)
    expect(uploads('desktop-feed')).toEqual(['desktop'])
    expect(uploads('desktop-carry')).toEqual(['desktop'])
    const download = ((workflow.jobs['github-release'] as Job).steps ?? []).find(
      (s) => s.uses?.startsWith('actions/download-artifact@') && s.with?.name === 'desktop',
    )
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, as release.yml has it
    expect(download?.if).toBe("${{ needs.prepare.outputs.prerelease == 'false' }}")
  })

  test('the jobs that read the rule are told the decision', () => {
    for (const name of ['publishable', 'outcome', 'github-release']) {
      const gateStep = ((workflow.jobs[name] as Job).steps ?? []).find((s) =>
        s.run?.startsWith('bun scripts/release-gate.ts'),
      ) as Step & { env?: Record<string, string> }
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, as release.yml has it
      expect(gateStep?.env?.DESKTOP, name).toBe('${{ needs.prepare.outputs.desktop }}')
    }
  })

  test('merge and pages need publishable, and only run when it passed', () => {
    for (const name of ['merge', 'pages']) {
      expect(needsOf(workflow.jobs[name] as Job), name).toContain('publishable')
      expect((workflow.jobs[name] as Job).if, name).toContain(
        "needs.publishable.result == 'success'",
      )
    }
    // publishable reads every build, so nothing publishes before each has ended
    expect(needsOf(workflow.jobs.publishable as Job).sort()).toEqual(['prepare', ...BUILDS].sort())
    // and nothing else publishes without it: every job that needs publishable is a publishing one
    const publishing = Object.keys(workflow.jobs).filter((name) =>
      needsOf(workflow.jobs[name] as Job).includes('publishable'),
    )
    expect(publishing.sort()).toEqual(['merge', 'outcome', 'pages'])
  })

  test('run 44371744243, as attempt 1 ended (macOS cancelled): merge and pages don’t run', () => {
    const builds: Record<string, string> = {
      prepare: 'success',
      reuse: 'success',
      ci: 'skipped',
      e2e: 'skipped',
      spk: 'success',
      checks: 'success',
      image: 'success',
      catalog: 'success',
      desktop: 'cancelled',
      'desktop-feed': 'skipped',
    }
    // desktop-feed is skipped, as it was
    expect(runs('desktop-feed', builds, STABLE)).toBe(false)
    // publishable runs, and its rule says no
    expect(runs('publishable', builds, STABLE)).toBe(true)
    const verdict = gate(builds, STABLE, BUILDS)
    expect(verdict.go).toBe('no')
    expect(verdict.lines).toContain('desktop: cancelled, and the release needs it success')
    // so it fails, and nothing publishes
    const after = { ...builds, publishable: 'failure' }
    expect(runs('merge', after, STABLE)).toBe(false)
    expect(runs('pages', { ...after, merge: 'skipped' }, STABLE)).toBe(false)
    // where before this change merge needed only image and catalog, and ran
    expect(runs('merge', { ...builds, publishable: 'success' }, STABLE)).toBe(true)
  })

  test('every build passed: merge, then pages, run; a dry run runs neither', () => {
    const passed = Object.fromEntries(
      ['prepare', ...BUILDS, 'publishable'].map((j) => [j, 'success']),
    )
    expect(runs('merge', passed, STABLE)).toBe(true)
    expect(runs('pages', { ...passed, merge: 'success' }, STABLE)).toBe(true)
    expect(runs('pages', { ...passed, merge: 'failure' }, STABLE)).toBe(false)
    expect(runs('merge', passed, DRY_RUN)).toBe(false)
    // a prerelease: spk and the desktop app skipped on purpose, and publishable passed
    expect(
      gate(
        { ...passed, spk: 'skipped', desktop: 'skipped', 'desktop-feed': 'skipped' },
        PRERELEASE,
        BUILDS,
      ).go,
    ).toBe('yes')
  })

  test('github-release waits on publishable, merge and pages before the tag', () => {
    const source = readFileSync(join(import.meta.dir, 'release-gate.ts'), 'utf8')
    expect(source).toContain("JOBS.filter((job) => job !== 'github-release')")
    for (const job of ['publishable', 'merge', 'pages'] as const) expect(JOBS).toContain(job)
  })
})
