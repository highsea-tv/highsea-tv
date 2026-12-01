// SPDX-License-Identifier: AGPL-3.0-only
// What the launcher reads of the kernel before trying Chromium's sandbox (HT-142), from a made-up
// /proc in a temporary folder.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { userNamespacesMissing } from '../../src/challenge/browser.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function proc(files: Record<string, string>, userNs = true): string {
  const root = mkdtempSync(join(tmpdir(), 'highsea-proc-'))
  made.push(root)
  mkdirSync(join(root, 'self/ns'), { recursive: true })
  if (userNs) writeFileSync(join(root, 'self/ns/user'), '')
  for (const [file, value] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), `${value}\n`)
  }
  return root
}

describe('the kernel’s user namespaces', () => {
  test('a kernel built without them says so', () => {
    expect(userNamespacesMissing(proc({}, false))).toBe('this kernel has no user namespaces')
  })

  test('turned off, or for root only, says so', () => {
    expect(userNamespacesMissing(proc({ 'sys/user/max_user_namespaces': '0' }))).toBe(
      'this kernel has user namespaces turned off',
    )
    expect(userNamespacesMissing(proc({ 'sys/kernel/unprivileged_userns_clone': '0' }))).toBe(
      'this kernel lets only root make user namespaces',
    )
  })

  test('anything else is left to the launch: the sandbox is still tried', () => {
    expect(userNamespacesMissing(proc({}))).toBeNull()
    expect(
      userNamespacesMissing(
        proc({
          'sys/user/max_user_namespaces': '63432',
          'sys/kernel/unprivileged_userns_clone': '1',
        }),
      ),
    ).toBeNull()
  })
})
