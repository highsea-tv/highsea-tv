// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUpkeep, FAR_PAGES, openDatabase } from '../src/index.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const open = () => {
  const dir = mkdtempSync(join(tmpdir(), 'highsea-db-'))
  dirs.push(dir)
  const database = openDatabase(join(dir, 'highsea.db'))
  database.raw.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  return { ...database, dir }
}
type Raw = ReturnType<typeof open>['raw']

/** About `mb` MB of changes, each row a commit of its own, as the server writes. */
const write = (raw: Raw, mb: number) => {
  for (let i = 0; i < mb * 10; i++) raw.run('INSERT INTO notes (body) VALUES (?)', 'x'.repeat(1e5))
}
/** Why it failed, or null. (Bun's `.rejects` holds the loop the thread's answer comes on.) */
const refusal = (p: Promise<void>) =>
  p.then(
    () => null,
    (e: Error) => e.message,
  )
const limit = (raw: Raw) => Number(raw.all('PRAGMA wal_autocheckpoint')[0]?.wal_autocheckpoint)
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await Bun.sleep(10)
  expect(ok()).toBe(true)
}

describe('the database’s upkeep thread', () => {
  test('checkpoints instead of the server’s own connection', async () => {
    const t = open()
    expect(limit(t.raw)).toBe(1_000)
    const upkeep = createUpkeep(t, { everyMs: 100 })
    await until(() => limit(t.raw) === FAR_PAGES)
    // past SQLite's own 1,000 pages in one turn, so the thread can't have looked yet: nothing has
    // reached the database file, where this connection would have copied it back by default
    const size = () => statSync(join(t.dir, 'highsea.db')).size
    const before = size()
    write(t.raw, 7)
    expect(size()).toBe(before)
    await until(() => size() > 6e6)
    await upkeep.close()
    expect(t.raw.all('SELECT count(*) AS n FROM notes')[0]?.n).toBe(70)
    t.raw.close()
  })

  test('copies the whole database, and says why when it can’t', async () => {
    const t = open()
    const upkeep = createUpkeep(t)
    write(t.raw, 1)
    const to = join(t.dir, 'copy.db')
    await upkeep.copyTo(to)
    const copy = openDatabase(to)
    expect(copy.raw.all('SELECT count(*) AS n FROM notes')[0]?.n).toBe(10)
    copy.raw.close()
    // VACUUM INTO needs a file that isn't there
    expect(await refusal(upkeep.copyTo(to))).not.toBeNull()
    await upkeep.close()
    expect(await refusal(upkeep.copyTo(join(t.dir, 'late.db')))).toContain('has stopped')
    t.raw.close()
  })

  test('SQLite’s own checkpoints come back when the thread fails', async () => {
    const t = open()
    const errors: string[] = []
    const upkeep = createUpkeep(
      { raw: t.raw, path: join(t.dir, 'missing', 'highsea.db') },
      { onError: (e) => errors.push(e.message) },
    )
    await until(() => errors.length === 1)
    expect(limit(t.raw)).toBe(1_000)
    expect(await refusal(upkeep.copyTo(join(t.dir, 'copy.db')))).not.toBeNull()
    await upkeep.close()
    t.raw.close()
  })
})
