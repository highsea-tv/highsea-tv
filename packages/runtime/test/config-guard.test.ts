// SPDX-License-Identifier: AGPL-3.0-only
// /config closed to everyone but the server's user at start (ADR 0071): the folder 0700, the key
// and the database 0600, what it closed logged, and a file it can't change only warned about.
import { describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFakeClock, createLogger, memorySink } from '@highsea-tv/core'
import { guardConfigDir } from '../src/config-guard.ts'

const mode = (p: string) => statSync(p).mode & 0o777

describe('guardConfigDir', () => {
  test('closes the folder, the key and the database to group and others', () => {
    const dir = mkdtempSync(join(tmpdir(), 'highsea-guard-'))
    try {
      chmodSync(dir, 0o755)
      for (const f of ['secret.key', 'highsea.db', 'highsea.db-wal']) {
        writeFileSync(join(dir, f), 'x')
        chmodSync(join(dir, f), 0o644)
      }
      writeFileSync(join(dir, 'other.txt'), 'x')
      chmodSync(join(dir, 'other.txt'), 0o644)
      const logs = memorySink()
      guardConfigDir(
        dir,
        createLogger({ sinks: [logs], level: 'debug', clock: createFakeClock(0) }),
      )
      expect(mode(dir)).toBe(0o700)
      expect(mode(join(dir, 'secret.key'))).toBe(0o600)
      expect(mode(join(dir, 'highsea.db'))).toBe(0o600)
      expect(mode(join(dir, 'highsea.db-wal'))).toBe(0o600)
      // only what it guards
      expect(mode(join(dir, 'other.txt'))).toBe(0o644)
      expect(logs.entries().length).toBeGreaterThan(0)

      // a second start finds nothing to close and says nothing
      const quiet = memorySink()
      guardConfigDir(
        dir,
        createLogger({ sinks: [quiet], level: 'debug', clock: createFakeClock(0) }),
      )
      expect(quiet.entries()).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a folder that isn’t there is no error', () => {
    const logs = memorySink()
    expect(() =>
      guardConfigDir(
        join(tmpdir(), 'highsea-guard-missing-7f3a'),
        createLogger({ sinks: [logs], level: 'debug', clock: createFakeClock(0) }),
      ),
    ).not.toThrow()
  })
})
