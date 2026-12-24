// SPDX-License-Identifier: AGPL-3.0-only
// Runs inside upkeep.ts's worker thread, on a connection of its own.
import { parentPort, workerData } from 'node:worker_threads'
import { openRaw } from './raw.ts'
import type { UpkeepReply, UpkeepRequest } from './upkeep.ts'

const { path, everyMs, pages } = workerData as { path: string; everyMs: number; pages: number }

const raw = openRaw(path)
const reply = (message: UpkeepReply) => parentPort?.postMessage(message)

/**
 * The log's length in pages, and how many are in the database file already. NOOP only looks; an
 * SQLite from before it (Bun's, in development) takes it as PASSIVE, which costs nothing but time
 * on this thread.
 */
const sizes = (mode: 'NOOP' | 'PASSIVE') => {
  const row = raw.all(`PRAGMA wal_checkpoint(${mode})`)[0] ?? {}
  return { log: Number(row.log ?? 0), done: Number(row.checkpointed ?? 0) }
}

/** Checkpoints straight after a first, each with less to copy than the last. */
const CATCH_UPS = 5

/** Copies the log into the database file once enough of it waits; PASSIVE waits for nobody. */
function checkpoint(least: number) {
  const { log, done } = sizes('NOOP')
  if (log - done < least) return
  const started = performance.now()
  let after = sizes('PASSIVE')
  // what was written meanwhile, too: the log starts over only once all of it is in the file, and
  // until then it grows towards the server's own limit
  for (let i = 0; i < CATCH_UPS && after.done < after.log; i++) after = sizes('PASSIVE')
  reply({ checkpointed: after.done, of: after.log, ms: Math.round(performance.now() - started) })
}

const timer = setInterval(() => {
  try {
    checkpoint(pages)
  } catch (e) {
    reply({ failed: (e as Error).message })
  }
}, everyMs)

parentPort?.on('message', (message: UpkeepRequest) => {
  if ('close' in message) {
    clearInterval(timer)
    raw.close()
    parentPort?.close()
    return
  }
  try {
    if ('copy' in message) raw.run('VACUUM INTO ?', message.copy)
    else checkpoint(1)
    reply({ id: message.id })
  } catch (e) {
    reply({ id: message.id, error: (e as Error).message })
  }
})

reply({ ready: true })
