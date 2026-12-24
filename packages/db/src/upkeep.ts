// SPDX-License-Identifier: AGPL-3.0-only
// The database's slow disk work, on a thread of its own (ADR 0019).
//
// SQLite writes to a log beside the database and copies it back now and then, a checkpoint. By
// default that runs in whichever COMMIT takes the log past 1,000 pages, on that COMMIT's thread:
// here the one that answers every request. SQLite's page on the log gives the remedy: "the
// application can disable automatic checkpointing and run the periodic checkpoints in a separate
// thread or separate process", and with `synchronous=NORMAL` the checkpoint is what waits for the
// disk to finish (https://www.sqlite.org/wal.html#performance_considerations).
//
// - The thread looks twice a second and checkpoints once 1,000 pages (4 MB) wait. PASSIVE never
//   waits for, or stops, a reader or a writer (https://www.sqlite.org/pragma.html#pragma_wal_checkpoint).
// - The server's own connection keeps a far limit of its own, so a log the thread can't keep up
//   with, or a long read that holds it back, still can't grow without end. If the thread fails,
//   SQLite's default comes back.
// - A backup's `VACUUM INTO` reads and writes the whole database, so it runs here too.
import { Worker } from 'node:worker_threads'
import type { RawDatabase } from './raw.ts'

export type UpkeepRequest = { id: number; copy: string } | { id: number } | { close: true }
export type UpkeepReply =
  | { ready: true }
  | { checkpointed: number; of: number; ms: number }
  | { failed: string }
  | { id: number; error?: string }

/** SQLite's own default for `wal_autocheckpoint`, in pages. */
const DEFAULT_PAGES = 1_000
/** The server's connection checkpoints only past this: 64 MB of 4 KB pages. */
export const FAR_PAGES = 16_384

const HOST = new URL('./upkeep-worker.ts', import.meta.url)

export type Upkeep = {
  /** Writes a whole, consistent copy of the database to `path`, which mustn't exist. */
  copyTo(path: string): Promise<void>
  /** Checkpoints whatever waits, now. */
  checkpoint(): Promise<void>
  /** Stops the thread and closes its connection; before the server's own is closed. */
  close(): Promise<void>
}

export type UpkeepOptions = {
  everyMs?: number
  /** Pages waiting before a checkpoint. */
  pages?: number
  onCheckpoint?: (result: { checkpointed: number; of: number; ms: number }) => void
  /** The thread stopped, or a checkpoint failed. */
  onError?: (error: Error) => void
}

export function createUpkeep(
  database: { raw: RawDatabase; path: string },
  options: UpkeepOptions = {},
): Upkeep {
  const { raw, path } = database
  // a database in memory has no log, and no other connection can see it
  if (path === ':memory:')
    return {
      copyTo: async (to) => raw.run('VACUUM INTO ?', to),
      checkpoint: async () => {},
      close: async () => {},
    }

  const waiting = new Map<number, { resolve: () => void; reject: (e: Error) => void }>()
  let ids = 0
  let closing = false
  let gone = false
  const worker = new Worker(HOST, {
    workerData: {
      path,
      everyMs: options.everyMs ?? 500,
      pages: options.pages ?? DEFAULT_PAGES,
    },
  })
  // the server's own work keeps the process running, not this, unless someone waits for an answer
  worker.unref()

  const exited = new Promise<void>((resolve) => {
    const stopped = (error: Error | null) => {
      if (!gone) {
        gone = true
        for (const w of waiting.values())
          w.reject(error ?? new Error('The database’s thread stopped.'))
        waiting.clear()
        if (!closing) {
          raw.exec(`PRAGMA wal_autocheckpoint = ${DEFAULT_PAGES}`)
          options.onError?.(error ?? new Error('The database’s thread stopped.'))
        }
      }
      resolve()
    }
    worker.once('error', stopped)
    worker.once('exit', () => stopped(null))
  })

  worker.on('message', (m: UpkeepReply) => {
    if ('ready' in m) {
      if (!closing) raw.exec(`PRAGMA wal_autocheckpoint = ${FAR_PAGES}`)
    } else if ('checkpointed' in m) options.onCheckpoint?.(m)
    else if ('failed' in m) options.onError?.(new Error(m.failed))
    else {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (!waiting.size && !closing) worker.unref()
      if (m.error) w?.reject(new Error(m.error))
      else w?.resolve()
    }
  })

  const ask = (request: { copy?: string }) =>
    new Promise<void>((resolve, reject) => {
      if (closing || gone) return reject(new Error('The database’s thread has stopped.'))
      const id = ++ids
      waiting.set(id, { resolve, reject })
      worker.ref()
      worker.postMessage({ id, ...request })
    })

  return {
    copyTo: (to) => ask({ copy: to }),
    checkpoint: () => ask({}),
    async close() {
      if (!closing && !gone) {
        closing = true
        worker.ref()
        // after what it's doing: stopping a thread mid-write isn't SQLite's to recover from
        worker.postMessage({ close: true })
      }
      await exited
    },
  }
}
