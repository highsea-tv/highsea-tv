// SPDX-License-Identifier: AGPL-3.0-only
// Downloading and importing over HTTP (checkpoint 6a): the queue, Downloads with its
// history and blocklist, manual import and the folder browser, a movie's grab, files and history, Settings ›
// Media management, › Download client and › VPN, and System's rates. Thin handlers over
// @highsea-tv/downloads, @highsea-tv/media and @highsea-tv/vpn; what changes things goes in the audit log.
// `/torrents/limits`, `/categories`, `/pauseAll` and `/resumeAll` are registered before
// `/torrents/{id}`. Categories (6b) are listed for staff and managed by the owner.
import {
  arrangeBlocklist,
  arrangeDownloads,
  HISTORY_SINCE,
  HISTORY_TYPES,
  type HistoryFilter,
  historyFilters,
  matchingDownloads,
  QUEUE_SUMMARY_ROWS,
  queueFilters,
  routes,
} from '@highsea-tv/api-contract'
import { AppError } from '@highsea-tv/core'
import type { ImportResult } from '@highsea-tv/media/movies'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { Context } from 'hono'
import { actor, type Env, me } from './guard.ts'
import { withPoster, withPosters } from './posters.ts'

/** Media's `itemId` is the movie's TMDB id; the API calls it `movieId`, beside downloads'. */
const withMovieId = <T extends { itemId: number }>({ itemId, ...rest }: T) => ({
  ...rest,
  movieId: itemId,
})

const outcome = (path: string, r: ImportResult) =>
  r.status === 'imported'
    ? { path, ok: true, message: `${r.path} · ${r.message}` }
    : { path, ok: false, message: r.reason }

export function registerDownloads(app: OpenAPIHono<Env>) {
  const runtime = (c: Context<Env>) => c.get('runtime')
  const audit = (c: Context<Env>, action: string, target?: { type: string; id: string }) =>
    runtime(c).auth.ctx.audit({
      action,
      actor: actor(me(c)),
      address: c.get('meta').address,
      ...(target ? { targetType: target.type, targetId: target.id } : {}),
    })
  const download = (id: string) => ({ type: 'download', id })
  const torrent = (id: string) => ({ type: 'torrent', id })

  // ---------------------------------------------------------------- the queue

  app.openapi(routes.queue.list, (c) =>
    c.json(withPosters(runtime(c), runtime(c).downloads.queue()), 200),
  )

  app.openapi(routes.queue.summary, (c) => {
    const rt = runtime(c)
    const summary = rt.downloads.queueSummary(queueFilters, QUEUE_SUMMARY_ROWS)
    return c.json({ ...summary, items: withPosters(rt, summary.items) }, 200)
  })

  app.openapi(routes.queue.pause, (c) =>
    c.json(withPoster(runtime(c), runtime(c).downloads.pause(c.req.valid('param').id)), 200),
  )

  app.openapi(routes.queue.resume, (c) =>
    c.json(withPoster(runtime(c), runtime(c).downloads.resume(c.req.valid('param').id)), 200),
  )

  app.openapi(routes.queue.forceImport, (c) => {
    const { id } = c.req.valid('param')
    const item = runtime(c).downloads.forceImport(id)
    audit(c, 'download.force-imported', download(id))
    return c.json(withPoster(runtime(c), item), 200)
  })

  app.openapi(routes.queue.searchAlternative, async (c) => {
    const { id } = c.req.valid('param')
    await runtime(c).downloads.searchAlternative(id, c.req.valid('json').reason)
    audit(c, 'download.replaced', download(id))
    return c.body(null, 204)
  })

  app.openapi(routes.queue.remove, async (c) => {
    const { id } = c.req.valid('param')
    const { deleteData, blocklist } = c.req.valid('json')
    await runtime(c).downloads.remove(id, { deleteData, blocklist })
    audit(c, 'download.removed', download(id))
    return c.body(null, 204)
  })

  // ---------------------------------------------------------------- the Downloads page's lists

  app.openapi(routes.downloadLists.downloads, (c) => {
    const rt = runtime(c)
    const { ids, places, ...page } = arrangeDownloads(rt.downloads.outlines(), c.req.valid('query'))
    const items = withPosters(rt, rt.downloads.views(ids)).map((d) => ({
      ...d,
      place: places.get(d.id) ?? null,
    }))
    return c.json({ ...page, items }, 200)
  })

  app.openapi(routes.downloadLists.act, async (c) => {
    const { action, matching, except, deleteData, category, ...input } = c.req.valid('json')
    const { downloads } = runtime(c)
    const ids = matching ? matchingDownloads(downloads.outlines(), matching, except) : input.ids
    if (!ids) throw new AppError('invalid', 'Choose some downloads.', { field: 'ids' })
    if (action === 'setCategory' && !category)
      throw new AppError('invalid', 'Choose a category.', { field: 'category' })
    const done = await downloads.act(action, ids, { deleteData, category })
    const name = {
      importAnyway: 'download.force-imported',
      replace: 'download.replaced',
      remove: 'download.removed',
      setCategory: 'download.category-set',
      recheck: 'download.rechecked',
    }[action as string]
    // pausing, moving and asking trackers again change nothing that needs a record
    if (name) for (const id of done.ids) audit(c, name, download(id))
    return c.json({ ...done, job: null }, 200)
  })

  app.openapi(routes.downloadLists.peers, (c) =>
    c.json(runtime(c).downloads.peers(c.req.valid('param').id), 200),
  )

  app.openapi(routes.downloadLists.history, (c) => {
    const { filter, q, kind, indexer, since, sort, way, limit } = c.req.valid('query')
    const rt = runtime(c)
    const typesOf = (f: HistoryFilter) => HISTORY_TYPES.filter((t) => historyFilters[f](t))
    const { items, byType, all, indexers } = rt.media.history.search({
      types: filter === 'all' ? null : typesOf(filter),
      words: q?.split(/\s+/).filter(Boolean) ?? [],
      kind,
      indexer,
      since: since && rt.clock.now() - HISTORY_SINCE[since] * 86_400_000,
      sort,
      down: way === 'down',
      limit,
    })
    const of = (f: HistoryFilter) => typesOf(f).reduce((n, t) => n + (byType.get(t) ?? 0), 0)
    const counts = {
      all: of('all'),
      grabbed: of('grabbed'),
      imported: of('imported'),
      failed: of('failed'),
      subtitles: of('subtitles'),
      other: of('other'),
    }
    return c.json(
      {
        items: withPosters(rt, items.map(withMovieId)),
        total: counts[filter],
        all,
        counts,
        indexers,
      },
      200,
    )
  })

  app.openapi(routes.downloadLists.blockEvent, async (c) => {
    const rt = runtime(c)
    const id = rt.media.history.downloadOf(c.req.valid('param').id)
    if (!id)
      throw new AppError(
        'conflict',
        'That entry isn’t about a download, so there’s nothing to blocklist.',
        {
          reason: 'no-download',
        },
      )
    await rt.downloads.replaceDownload(id)
    audit(c, 'download.replaced', download(id))
    return c.body(null, 204)
  })

  app.openapi(routes.downloadLists.blocklist, (c) => {
    const rt = runtime(c)
    const page = arrangeBlocklist(rt.downloads.blocklist(), c.req.valid('query'))
    return c.json({ ...page, items: withPosters(rt, page.items) }, 200)
  })

  app.openapi(routes.downloadLists.blocklistAct, async (c) => {
    const { action, ids } = c.req.valid('json')
    const done = await runtime(c).downloads.unblockMany(ids, action === 'search')
    for (const id of done.ids) audit(c, 'blocklist.removed', { type: 'blocklist', id })
    return c.json({ ...done, job: null }, 200)
  })

  // ---------------------------------------------------------------- history and the blocklist

  app.openapi(routes.history.list, (c) => {
    const page = runtime(c).media.history.list(c.req.valid('query').cursor)
    return c.json(
      { items: withPosters(runtime(c), page.items.map(withMovieId)), next: page.next },
      200,
    )
  })

  app.openapi(routes.history.clear, (c) => {
    const { media, events } = runtime(c)
    media.history.clear()
    events.emit({ topic: 'history.updated' })
    audit(c, 'history.cleared')
    return c.body(null, 204)
  })

  app.openapi(routes.blocklist.list, (c) =>
    c.json(withPosters(runtime(c), runtime(c).downloads.blocklist()), 200),
  )

  app.openapi(routes.blocklist.remove, (c) => {
    const { id } = c.req.valid('param')
    runtime(c).downloads.unblock(id)
    audit(c, 'blocklist.removed', { type: 'blocklist', id })
    return c.body(null, 204)
  })

  // ---------------------------------------------------------------- Downloads

  app.openapi(routes.downloads.list, (c) =>
    c.json(withPosters(runtime(c), runtime(c).downloads.torrents()), 200),
  )

  app.openapi(routes.downloads.limits, (c) => c.json(runtime(c).downloads.limits(), 200))

  app.openapi(routes.downloads.setLimits, (c) => {
    const limits = runtime(c).downloads.setLimits(c.req.valid('json'))
    audit(c, 'downloads.limits-changed')
    return c.json(limits, 200)
  })

  app.openapi(routes.downloads.pauseAll, (c) => {
    runtime(c).downloads.pauseAll()
    return c.body(null, 204)
  })

  app.openapi(routes.downloads.resumeAll, (c) => {
    runtime(c).downloads.resumeAll()
    return c.body(null, 204)
  })

  app.openapi(routes.downloads.categories, (c) => c.json(runtime(c).downloads.categories(), 200))

  app.openapi(routes.downloads.saveCategory, (c) => {
    const saved = runtime(c).downloads.saveCategory(c.req.valid('json'))
    audit(c, 'downloads.category-saved', { type: 'category', id: saved.name })
    return c.json(saved, 200)
  })

  app.openapi(routes.downloads.removeCategory, (c) => {
    const { name } = c.req.valid('param')
    runtime(c).downloads.removeCategory(name)
    audit(c, 'downloads.category-removed', { type: 'category', id: name })
    return c.body(null, 204)
  })

  app.openapi(routes.downloads.get, (c) =>
    c.json(withPoster(runtime(c), runtime(c).downloads.torrent(c.req.valid('param').id)), 200),
  )

  app.openapi(routes.downloads.add, async (c) => {
    const { urlOrMagnet, torrent: file, paused, category } = c.req.valid('json')
    const link = urlOrMagnet?.trim() ?? ''
    const source = file
      ? { torrent: new Uint8Array(Buffer.from(file, 'base64')) }
      : link.startsWith('magnet:')
        ? { magnet: link }
        : /^https?:\/\//i.test(link)
          ? { url: link }
          : null
    if (!source)
      throw new AppError('invalid', 'That isn’t a magnet link or an address.', {
        field: 'urlOrMagnet',
      })
    const rt = runtime(c)
    const added = await rt.downloads.add({ source, paused, category })
    audit(c, 'torrent.added', torrent(added.id))
    return c.json(withPoster(rt, added), 201)
  })

  app.openapi(routes.downloads.delete, async (c) => {
    const { id } = c.req.valid('param')
    await runtime(c).downloads.deleteTorrent(id, c.req.valid('json').deleteData)
    audit(c, 'torrent.removed', torrent(id))
    return c.body(null, 204)
  })

  app.openapi(routes.downloads.pause, (c) => {
    const { id } = c.req.valid('param')
    const { downloads } = runtime(c)
    downloads.pauseTorrent(id)
    return c.json(withPoster(runtime(c), downloads.torrent(id)), 200)
  })

  app.openapi(routes.downloads.resume, (c) => {
    const { id } = c.req.valid('param')
    const { downloads } = runtime(c)
    downloads.resumeTorrent(id)
    return c.json(withPoster(runtime(c), downloads.torrent(id)), 200)
  })

  app.openapi(routes.downloads.setFilePriority, (c) => {
    const { id } = c.req.valid('param')
    const { path, priority } = c.req.valid('json')
    return c.json(
      withPoster(runtime(c), runtime(c).downloads.setFilePriority(id, path, priority)),
      200,
    )
  })

  // ---------------------------------------------------------------- manual import

  app.openapi(routes.fs.list, (c) => c.json(runtime(c).browse(c.req.valid('query').path), 200))

  app.openapi(routes.fs.folders, (c) =>
    c.json(runtime(c).browseFolders(c.req.valid('query').path), 200),
  )

  app.openapi(routes.manualImport.scan, async (c) => {
    const found = await runtime(c).movies.manualImport.scan(c.req.valid('json').path)
    return c.json(
      found.map(({ itemId, ...rest }) => ({ ...rest, movieId: itemId })),
      200,
    )
  })

  app.openapi(routes.manualImport.run, async (c) => {
    const { files, mode } = c.req.valid('json')
    const done = await runtime(c).movies.manualImport.run(
      files.map((f) => ({ path: f.path, itemId: f.movieId, versionId: f.versionId })),
      mode,
    )
    audit(c, 'import.manual', { type: 'files', id: String(files.length) })
    return c.json({ results: done.map((d) => outcome(d.path, d.result)) }, 200)
  })

  // ---------------------------------------------------------------- a movie's downloads side

  app.openapi(routes.movies.grabRelease, async (c) => {
    const { id, guid } = c.req.valid('param')
    const { indexerId, versionId, force } = c.req.valid('json')
    const rt = runtime(c)
    const item = await rt.downloads.grab({
      itemId: rt.itemId(id),
      versionId: versionId ?? null,
      indexerId,
      guid,
      force,
    })
    audit(c, force ? 'release.grabbed-anyway' : 'release.grabbed', {
      type: 'movie',
      id: String(id),
    })
    return c.json(withPoster(runtime(c), item), 200)
  })

  app.openapi(routes.movies.queue, (c) => {
    const rt = runtime(c)
    return c.json(withPosters(rt, rt.downloads.queueFor(rt.itemId(c.req.valid('param').id))), 200)
  })

  app.openapi(routes.movies.files, (c) =>
    c.json(runtime(c).movies.files(c.req.valid('param').id).map(withMovieId), 200),
  )

  app.openapi(routes.movies.history, (c) => {
    const page = runtime(c).movies.history(c.req.valid('param').id, c.req.valid('query').cursor)
    return c.json(
      { items: withPosters(runtime(c), page.items.map(withMovieId)), next: page.next },
      200,
    )
  })

  // ---------------------------------------------------------------- settings

  app.openapi(routes.settings.mediaManagement, (c) =>
    c.json(runtime(c).media.mediaManagement.get(), 200),
  )

  app.openapi(routes.settings.saveMediaManagement, (c) => {
    const { media, events } = runtime(c)
    const saved = media.mediaManagement.save(c.req.valid('json'))
    events.emit({ topic: 'settings.updated' })
    audit(c, 'settings.media-management-changed')
    return c.json(saved, 200)
  })

  app.openapi(routes.settings.downloadClient, (c) => c.json(runtime(c).downloads.settings(), 200))

  app.openapi(routes.settings.saveDownloadClient, async (c) => {
    const saved = await runtime(c).downloads.saveSettings(c.req.valid('json'))
    audit(c, 'settings.download-client-changed')
    return c.json(saved, 200)
  })

  // ---------------------------------------------------------------- VPN

  app.openapi(routes.vpn.status, (c) => c.json(runtime(c).vpn.status(), 200))

  app.openapi(routes.vpn.check, async (c) => c.json(await runtime(c).vpn.check(), 200))

  app.openapi(routes.vpn.reconnect, async (c) => {
    const status = await runtime(c).vpn.reconnect()
    audit(c, 'vpn.reconnected')
    return c.json(status, 200)
  })

  app.openapi(routes.vpn.providers, (c) => c.json(runtime(c).vpn.providers(), 200))

  app.openapi(routes.vpn.interfaces, (c) => c.json(runtime(c).vpn.interfaces(), 200))

  app.openapi(routes.vpn.compose, (c) => {
    const input = c.req.valid('json')
    if (!runtime(c).vpn.provider(input.provider))
      throw new AppError('invalid', 'That provider isn’t one highsea knows.', { field: 'provider' })
    return c.json({ yaml: runtime(c).vpn.compose(input) }, 200)
  })

  app.openapi(routes.vpn.settings, (c) => c.json(runtime(c).vpn.settings(), 200))

  app.openapi(routes.vpn.save, async (c) => {
    const saved = await runtime(c).vpn.save(c.req.valid('json'))
    audit(c, 'settings.vpn-changed')
    return c.json(saved, 200)
  })

  // Test brings the built-in VPN's tunnel up for a moment, so it's audited like a reconnect
  app.openapi(routes.vpn.test, async (c) => {
    const result = await runtime(c).vpn.test(c.req.valid('json'))
    audit(c, 'vpn.tested')
    return c.json(result, 200)
  })

  // ---------------------------------------------------------------- System

  app.openapi(routes.system.speeds, (c) => c.json(runtime(c).downloads.speeds(), 200))
}
