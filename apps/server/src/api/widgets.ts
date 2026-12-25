// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard's newer widgets (HT-60): the network's whole activity, and the weather with its
// place search. Thin handlers over the runtime's `networkActivity` and `weather`; the contract
// keeps them staff only. The weather is asked only with a place the widget's settings give.
// HT-173's widgets read the runtime's `dashboard`; Watched lately names people to the owner only
// (the owner's answer of 2026-12-02), decided here from who's asking, not by the admin.
import { routes } from '@highsea-tv/api-contract'
import type { Runtime } from '@highsea-tv/runtime'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { Env } from './guard.ts'

export function registerWidgets(app: OpenAPIHono<Env>) {
  app.openapi(routes.widgets.network, (c) =>
    c.json(c.get('runtime').networkActivity.read(c.req.valid('query').minutes ?? 10), 200),
  )

  app.openapi(routes.widgets.weather, async (c) => {
    const { latitude, longitude } = c.req.valid('query')
    return c.json(await c.get('runtime').weather.read(latitude, longitude), 200)
  })

  app.openapi(routes.widgets.places, async (c) => {
    const { name, language } = c.req.valid('query')
    return c.json(await c.get('runtime').weather.places(name, language), 200)
  })

  const figures = (c: { get: (k: 'runtime') => Runtime }) => c.get('runtime').dashboard

  app.openapi(routes.widgets.attention, (c) => c.json(figures(c).attention(), 200))

  app.openapi(routes.widgets.downloads, (c) =>
    c.json(figures(c).downloads(c.req.valid('query').days ?? 7), 200),
  )

  app.openapi(routes.widgets.pick, (c) => {
    const { day, turn } = c.req.valid('query')
    return c.json({ film: c.get('runtime').movies.pick(day, turn) }, 200)
  })

  app.openapi(routes.widgets.library, (c) => c.json(figures(c).library(), 200))

  app.openapi(routes.widgets.watching, (c) =>
    c.json(figures(c).watching(c.get('principal')?.user.role === 'owner'), 200),
  )

  app.openapi(routes.widgets.storage, (c) => c.json(figures(c).storage(), 200))

  app.openapi(routes.widgets.health, (c) => c.json(figures(c).health(), 200))

  app.openapi(routes.widgets.indexers, (c) => c.json(figures(c).indexers(), 200))

  app.openapi(routes.widgets.subtitles, (c) => c.json(figures(c).subtitles(), 200))
}
