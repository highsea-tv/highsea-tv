// SPDX-License-Identifier: AGPL-3.0-only
// .github/scripts/already-tested.sh, which lets ci.yml skip next's tests after a merge (ADR 0062's
// 2026-12-25 section), against real git repositories in a temporary folder and a fake `gh` on the
// PATH, so nothing reaches the network. It may only say `true` when the pull request's CI ran the
// tests on exactly the files next has; every other case says `false`, and the tests run.
import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, '..', '.github', 'scripts', 'already-tested.sh')
const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

// Answers each request from a file, applying the script's own --jq with the real jq; a request with
// no file fails, as GitHub's error would
const GH = `#!/usr/bin/env bash
case "$2" in
  */pulls) f=pulls ;;
  */workflows/ci.yml/runs*) f=runs ;;
  */jobs*) f=jobs ;;
esac
echo "$2" >> "$FAKE/asked"
[ -f "$FAKE/$f" ] || { echo 'HTTP 502' >&2; exit 1; }
jq -r "$4" "$FAKE/$f"
`

interface Case {
  /** next moved on after the pull request's branch last took it in. */
  behind?: boolean
  /** The merge has a file its branch doesn't. */
  changedInMerge?: boolean
  /** The `check` job's conclusion in the pull request's run; null when no run passed. */
  check?: string | null
  /** The commit was pushed without a pull request. */
  direct?: boolean
  /** The request GitHub fails. */
  fails?: 'pulls' | 'runs' | 'jobs'
}

function alreadyTested(c: Case = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'highsea-tested-'))
  made.push(dir)
  const [origin, repo, fake] = ['origin', 'repo', 'fake'].map((n) => join(dir, n)) as [
    string,
    string,
    string,
  ]
  for (const d of [origin, fake]) mkdirSync(d)
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  }
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: origin, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  const commit = (file: string) => {
    writeFileSync(join(origin, file), file)
    git('add', '.')
    git('commit', '-qm', file)
  }
  git('init', '-q', '-b', 'next')
  commit('start')
  git('switch', '-qc', 'work')
  commit('fix')
  const head = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/pull/7/head', head)
  git('switch', '-q', 'next')
  if (c.behind) commit('other')
  git('merge', '-q', '--squash', 'work')
  if (c.changedInMerge) {
    writeFileSync(join(origin, 'extra'), 'extra')
    git('add', '.')
  }
  git('commit', '-qm', 'The fix (#7)')
  git('branch', '-qD', 'work')
  const sha = git('rev-parse', 'HEAD')
  // as ci.yml checks it out: next alone, so the pull request's head has to be fetched
  execFileSync('git', ['clone', '-q', '--single-branch', '--branch', 'next', origin, repo], { env })

  const pull = {
    number: 7,
    merged_at: 'now',
    merge_commit_sha: sha,
    base: { ref: 'next' },
    head: { sha: head },
  }
  const answers = {
    pulls: c.direct ? [] : [pull],
    runs: { workflow_runs: c.check === null ? [] : [{ id: 41 }] },
    jobs: {
      jobs: [
        { name: 'lint', conclusion: 'success' },
        { name: 'check', conclusion: c.check ?? 'success' },
      ],
    },
  }
  for (const [name, body] of Object.entries(answers))
    if (c.fails !== name) writeFileSync(join(fake, name), JSON.stringify(body))
  writeFileSync(join(fake, 'gh'), GH)
  chmodSync(join(fake, 'gh'), 0o755)

  const run = spawnSync('bash', [SCRIPT], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...env,
      PATH: `${fake}:${process.env.PATH}`,
      FAKE: fake,
      SHA: sha,
      REPO: 'highsea-tv/highsea-tv',
      GH_TOKEN: 'none',
      RETRY_SECONDS: '0',
    },
  })
  expect(run.status, run.stderr).toBe(0)
  return { answer: run.stdout.trim(), why: run.stderr }
}

describe('whether a merge’s files were already tested', () => {
  test('an up-to-date pull request whose tests passed: yes', () => {
    expect(alreadyTested()).toEqual({
      answer: 'true',
      why: expect.stringContaining("#7's CI tested these files: run 41"),
    })
  })

  const no: [string, Case, string][] = [
    ['next moved on after its branch did', { behind: true }, "wasn't up to date"],
    ['the merge has other files', { changedInMerge: true }, "doesn't have its head's files"],
    ['its CI hadn’t passed', { check: null }, "CI didn't pass"],
    [
      'only internal docs, so its tests were skipped',
      { check: 'skipped' },
      'without running the tests',
    ],
    ['a push without a pull request', { direct: true }, "isn't a pull request's merge"],
    ['GitHub fails to say which pull request', { fails: 'pulls' }, "didn't say"],
    ['GitHub fails to list its runs', { fails: 'runs' }, "didn't list"],
    ['GitHub fails to list the run’s jobs', { fails: 'jobs' }, "didn't list"],
  ]
  test.each(no)('%s: no', (_, c, why) => {
    const { answer, why: said } = alreadyTested(c)
    expect(answer).toBe('false')
    expect(said).toContain(why)
  })
})
