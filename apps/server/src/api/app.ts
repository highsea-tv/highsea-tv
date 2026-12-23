// SPDX-License-Identifier: AGPL-3.0-only
// The public API (ADR 0006): a Hono app implementing @highsea-tv/api-contract's routes over the
// runtime's services. Handlers stay thin; the logic lives in the domain packages.
import { API_PREFIX, type ErrorBody, routes } from '@highsea-tv/api-contract'
import { answering, isAppError } from '@highsea-tv/core'
import type { Runtime } from '@highsea-tv/runtime'
import { OpenAPIHono } from '@hono/zod-openapi'
import { Scalar } from '@scalar/hono-api-reference'
import { registerAccounts } from './accounts.ts'
import { registerArtwork } from './artwork.ts'
import { registerCollections } from './collections.ts'
import { registerConnections } from './connections.ts'
import { registerCuration } from './curation.ts'
import { registerDownloads } from './downloads.ts'
import { registerDrafts } from './drafts.ts'
import { events } from './events.ts'
import { type Env, guard, routeFor } from './guard.ts'
import { registerImporters } from './importers.ts'
import { registerIndexers } from './indexers.ts'
import { registerLibrary } from './library.ts'
import { registerLibraryImport } from './library-import.ts'
import { registerLists } from './lists.ts'
import { registerMetadata } from './metadata.ts'
import { registerMovies } from './movies.ts'
import { registerMusic } from './music.ts'
import { registerOperations } from './operations.ts'
import { registerPersonalization } from './personalization.ts'
import { registerPlayback } from './playback.ts'
import { registerProfiles } from './profiles.ts'
import { registerQuality } from './quality.ts'
import { registerSessions } from './sessions.ts'
import { registerShows } from './shows.ts'
import { registerSubtitles } from './subtitles.ts'
import { registerSystem } from './system.ts'
import { registerTags } from './tags.ts'
import { registerWanted } from './wanted.ts'
import { registerWidgets } from './widgets.ts'

export type { Env }

const body = (code: ErrorBody['error']['code'], message: string, details?: unknown): ErrorBody => ({
  error: details === undefined ? { code, message } : { code, message, details },
})

export function createApi(runtime: Runtime) {
  const app = new OpenAPIHono<Env>({
    // a request that doesn't match the contract gets the shared error body, with zod's issues
    defaultHook: (result, c) => {
      if (!result.success)
        return c.json(body('invalid', 'That request isn’t valid.', result.error.issues), 400)
    },
  })

  // /metrics' HTTP families (ADR 0047): every request, by the contract's route, timed to its end;
  // an error has been answered by onError by then, so its status counts too. The same route names
  // the request in the log when the event loop is held (@highsea-tv/core's loop.ts)
  app.use(async (c, next) => {
    const started = performance.now()
    const route = routeFor(c.req.method, c.req.path)
    await answering(`${c.req.method} ${route}`, next)
    runtime.operations.metrics.observe({
      method: c.req.method,
      route,
      status: c.res.status,
      seconds: (performance.now() - started) / 1000,
    })
  })

  app.use(guard(runtime))

  app.openAPIRegistry.registerComponent('securitySchemes', 'session', {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-highsea_session',
    description: 'The admin’s session. Over plain HTTP on a LAN the cookie is `highsea_session`.',
  })
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
    description: 'An app’s device token (`hst_…`) or a scoped API key (`hs_…`).',
  })

  app.openapi(routes.system.health, (c) => {
    const health = runtime.health()
    return health.status === 'ok'
      ? c.json(health, 200)
      : c.json(body('unavailable', 'The server isn’t healthy.', health), 503)
  })

  // with TMDB's notice for each app's About (checkpoint 4 › Attribution)
  app.openapi(routes.system.publicInfo, (c) =>
    c.json(runtime.publicInfo(c.get('meta').origin), 200),
  )

  // a stream, not JSON: served directly, and listed in the document from the contract
  app.get(routes.system.events.path, events(runtime))
  app.openAPIRegistry.registerPath(routes.system.events)

  // what the contract still drafts (a show's episode search): answered 501 (one-client-platform-b.md)
  registerDrafts(app)
  registerSystem(app)
  registerOperations(app)
  registerAccounts(app)
  registerPersonalization(app)
  registerWidgets(app)
  registerProfiles(app)
  // Discover's static path and the movie pages' metadata come before `/movies/{id}`
  registerMetadata(app)
  registerArtwork(app)
  registerMovies(app)
  registerShows(app)
  registerMusic(app)
  registerQuality(app)
  registerLibrary(app)
  registerPlayback(app)
  registerSessions(app)
  registerIndexers(app)
  registerDownloads(app)
  registerLibraryImport(app)
  registerImporters(app)
  registerSubtitles(app)
  registerWanted(app)
  registerLists(app)
  registerConnections(app)
  registerCuration(app)
  registerCollections(app)
  registerTags(app)

  app.doc31(`${API_PREFIX}/openapi.json`, {
    openapi: '3.1.0',
    info: {
      title: 'highsea',
      version: runtime.version,
      description: 'The highsea server API. Every admin capability is here, with admin scope.',
      license: { name: 'AGPL-3.0-only' },
    },
  })
  app.get('/api/docs', Scalar({ url: `${API_PREFIX}/openapi.json`, pageTitle: 'highsea API' }))

  app.notFound((c) => c.json(body('not-found', 'There’s no API route at that address.'), 404))

  app.onError((err, c) => {
    if (isAppError(err)) return c.json(body(err.code, err.message, err.details), err.status as 400)
    // the replay mode (HIGHSEA_TMDB_REPLAY) has no recording for this request: TMDB's answer is
    // unknown, which is what `tmdb-unreachable` says (@highsea-tv/metadata/replay's ReplayMissError)
    if (err.name === 'ReplayMissError') {
      runtime.logger
        .child('api')
        .warn('no TMDB recording', { path: c.req.path, error: err.message })
      return c.json(
        body('unavailable', 'TMDB isn’t answering. Try again in a moment.', {
          reason: 'tmdb-unreachable',
        }),
        503,
      )
    }
    runtime.logger.child('api').error('unhandled error', { path: c.req.path, error: err })
    // with General › Diagnostics' switch on, a crash report the owner can attach to an issue
    runtime.operations.crashes.record(err, 'api')
    return c.json(body('internal', 'Something went wrong on the server. It’s in the logs.'), 500)
  })

  return app
}

export type Api = ReturnType<typeof createApi>
