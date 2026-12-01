// SPDX-License-Identifier: AGPL-3.0-only
// .github/scripts/apt.sh against a temporary mirror list and fake `apt-get`, `sudo`, `timeout` and
// `getent` on the PATH, so nothing needs root or reaches the network: after a slow or failed try
// the mirror apt tried first (the lowest priority, apt-transport-mirror(1)) is moved last, whatever
// its name, the list never loses a line, and a mirror whose host doesn't resolve goes last first.
import { describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, '..', '.github', 'scripts', 'apt.sh')

// The list as the runners wrote it on 2026-12-01 (152 bytes, run 46712532663).
const RUNNER_LIST = [
  'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1',
  'https://archive.ubuntu.com/ubuntu/\tpriority:2',
  'https://security.ubuntu.com/ubuntu/\tpriority:3',
  '',
].join('\n')

const FAKES: Record<string, string> = {
  sudo: 'exec "$@"',
  // `timeout [--kill-after=N] <seconds> <command…>`: runs the command with no limit.
  timeout: `while [ "\${1#-}" != "$1" ]; do shift; done\nshift\nexec "$@"`,
  getent: `for h in \${FAKE_UNRESOLVED:-}; do [ "$h" = "$2" ] && exit 2; done\necho "192.0.2.1 $2"`,
  // Records each call and the list it saw; exits with the next code in $FAKE_DIR/codes (124 is
  // what `timeout` returns when the time runs out), 0 once they run out.
  'apt-get': `{ echo "call: $*"; cat "$APT_MIRRORS_FILE" 2>/dev/null; echo "--"; } >> "$FAKE_DIR/log"
n=$(cat "$FAKE_DIR/n" 2>/dev/null || echo 0)
echo $((n + 1)) > "$FAKE_DIR/n"
code=$(sed -n "$((n + 1))p" "$FAKE_DIR/codes")
exit "\${code:-0}"`,
}

function apt(
  args: string[],
  options: { list?: string | null; codes?: number[]; unresolved?: string[] },
) {
  const dir = mkdtempSync(join(tmpdir(), 'highsea-apt-'))
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  writeFileSync(join(dir, 'codes'), (options.codes ?? []).join('\n'))
  writeFileSync(join(dir, 'log'), '')
  const list = join(dir, 'apt-mirrors.txt')
  if (options.list !== null) writeFileSync(list, options.list ?? RUNNER_LIST)
  const result = Bun.spawnSync(['bash', SCRIPT, ...args], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_DIR: dir,
      FAKE_UNRESOLVED: (options.unresolved ?? []).join(' '),
      APT_MIRRORS_FILE: list,
    },
  })
  const calls = readFileSync(join(dir, 'log'), 'utf8')
    .split('--\n')
    .filter(Boolean)
    .map((block) => {
      const [call, ...mirrors] = block.trimEnd().split('\n')
      return { call: call?.replace(/^call: /, '') ?? '', mirrors }
    })
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    calls,
    list: options.list === null ? null : readFileSync(list, 'utf8'),
  }
}

// The URI apt would try first in a list: the lowest priority number.
function first(mirrors: string[]) {
  return mirrors
    .map((line) => ({
      uri: line.split('\t')[0],
      p: Number(/priority:(\d+)/.exec(line)?.[1] ?? Infinity),
    }))
    .sort((a, b) => a.p - b.p)[0]?.uri
}

describe('apt.sh', () => {
  test('a good first try leaves the list alone and warns of nothing', () => {
    const r = apt(['update'], {})
    expect(r.code).toBe(0)
    expect(r.calls.map((c) => c.call)).toEqual(['update'])
    expect(r.list).toBe(RUNNER_LIST)
    expect(r.stdout).not.toContain('::warning::')
  })

  test('a slow first mirror, whatever its name, costs one try: the next goes to another', () => {
    const r = apt(['install', 'libwebkit2gtk-4.1-dev'], { codes: [124] })
    expect(r.code).toBe(0)
    const downloads = r.calls.filter((c) => c.call.includes('--download-only'))
    expect(downloads.map((c) => first(c.mirrors))).toEqual([
      'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/',
      'https://archive.ubuntu.com/ubuntu/',
    ])
    expect(r.stdout).toContain(
      '::warning::apt-get install was slow or failed on try 1; apt now tries http://us-west-2.ec2.archive.ubuntu.com/ubuntu/ last',
    )
    expect(r.list).toBe(
      [
        'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:4',
        'https://archive.ubuntu.com/ubuntu/\tpriority:2',
        'https://security.ubuntu.com/ubuntu/\tpriority:3',
        '',
      ].join('\n'),
    )
    // Then the install itself, from what was downloaded.
    expect(r.calls.at(-1)?.call).toBe('install -y --no-install-recommends libwebkit2gtk-4.1-dev')
  })

  test('each slow try moves the next mirror last; no line is lost and the last try changes nothing', () => {
    const r = apt(['update'], { codes: [124, 100, 124] })
    expect(r.code).toBe(1)
    expect(r.calls.map((c) => first(c.mirrors))).toEqual([
      'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/',
      'https://archive.ubuntu.com/ubuntu/',
      'https://security.ubuntu.com/ubuntu/',
    ])
    expect(r.stdout.match(/::warning::/g)).toHaveLength(2)
    expect(r.stderr).toContain('apt-get update failed 3 times')
    expect(r.list?.trimEnd().split('\n')).toEqual([
      'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:4',
      'https://archive.ubuntu.com/ubuntu/\tpriority:5',
      'https://security.ubuntu.com/ubuntu/\tpriority:3',
    ])
  })

  test("Azure's list, as before, still falls back from Azure", () => {
    const list =
      'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\n'
    const r = apt(['update'], { list, codes: [124] })
    expect(r.code).toBe(0)
    expect(r.calls.map((c) => first(c.mirrors))).toEqual([
      'http://azure.archive.ubuntu.com/ubuntu/',
      'https://archive.ubuntu.com/ubuntu/',
    ])
  })

  test('a mirror whose host does not resolve goes last before the first try', () => {
    const r = apt(['update'], { unresolved: ['us-west-2.ec2.archive.ubuntu.com'] })
    expect(r.code).toBe(0)
    expect(first(r.calls[0]?.mirrors ?? [])).toBe('https://archive.ubuntu.com/ubuntu/')
    expect(r.stdout).toContain("::warning::us-west-2.ec2.archive.ubuntu.com doesn't resolve")
  })

  test('the order of lines does not matter, only the priority; other metadata is kept', () => {
    const list =
      'https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttp://mirror.example/ubuntu/\tpriority:1 type:deb\n'
    const r = apt(['update'], { list, codes: [124] })
    expect(r.code).toBe(0)
    expect(r.list).toBe(
      'https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttp://mirror.example/ubuntu/\tpriority:3 type:deb\n',
    )
  })

  test('a list of one mirror is never emptied or changed', () => {
    const list = 'http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n'
    const r = apt(['update'], { list, codes: [124, 124, 124] })
    expect(r.code).toBe(1)
    expect(r.calls).toHaveLength(3)
    expect(r.list).toBe(list)
    expect(r.stdout).not.toContain('::warning::')
  })

  test('with no mirror list (arm64 runners) the tries still apply', () => {
    const r = apt(['update'], { list: null, codes: [124] })
    expect(r.code).toBe(0)
    expect(r.calls).toHaveLength(2)
    expect(r.stdout).toContain('apt-get update: try 1 of 3 failed or took over 60 s')
  })

  test('install with no packages is a usage error', () => {
    const r = apt(['install'], {})
    expect(r.code).toBe(2)
    expect(r.calls).toHaveLength(0)
  })
})
