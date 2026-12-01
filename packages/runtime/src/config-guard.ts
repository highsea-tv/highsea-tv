// SPDX-License-Identifier: AGPL-3.0-only
// `/config` for the server's user only (docs/plans/indexer-challenges.md › Security, ADR 0071): the
// folder 0700, and the database and the secret key 0600, so the browser check solver's own user,
// `highsea-browser`, can read none of it. Checked at each start and repaired when wider, since a
// folder made by Docker or copied by hand comes with the umask's 0755 and 0644. Nothing else in
// `/config` is changed: the folder's 0700 already closes everything below it to other users
// (path_resolution(7): search permission is needed on every directory of a path).
import { chmodSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '@highsea-tv/core'

/** The files closed to the owner alone; the database's WAL and shared-memory files with it. */
const PRIVATE_FILES = ['secret.key', 'highsea.db', 'highsea.db-wal', 'highsea.db-shm']

/** Closes `/config` to other users, and says what it changed. Never throws: a start goes on. */
export function guardConfigDir(dir: string, logger: Logger): string[] {
  const repaired: string[] = []
  const tighten = (path: string, mode: number, name: string) => {
    try {
      if (!existsSync(path)) return
      // only group and other bits are taken away; the owner's stay as they are
      const current = statSync(path).mode & 0o777
      if ((current & 0o077) === 0) return
      chmodSync(path, current & ~0o077 & mode)
      repaired.push(name)
    } catch (e) {
      logger.warn('couldn’t close a file in the config folder to other users', {
        file: name,
        error: (e as NodeJS.ErrnoException).code ?? 'unknown',
      })
    }
  }
  tighten(dir, 0o700, '.')
  for (const f of PRIVATE_FILES) tighten(join(dir, f), 0o600, f)
  if (repaired.length)
    logger.info('closed the config folder to other users', { files: repaired })
  return repaired
}
