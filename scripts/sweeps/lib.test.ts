// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test'
import { prototypeRoutes, routeUrl, viewportFor, withoutComments } from './lib.ts'

// a route's platform is read before its query, so the TV's Home with `?launch=done` is the
// client's, as `/tv` is (design/prototypes/src/chrome/client.ts holds `/`)
test('a route with a query opens where the same route without one does', () => {
  expect(new URL(routeUrl('/tv?launch=done')).pathname).toBe(new URL(routeUrl('/tv')).pathname)
  expect(new URL(routeUrl('/tv?launch=done')).pathname).toBe('/web/')
  expect(viewportFor('/tv?launch=done', 1600)).toEqual(viewportFor('/tv', 1600))
})

// a comment in the routes' list may hold a quote ("isn't"), which once paired with the next route's
// and hid every admin route after it from the sweeps (found in HT-161)
test('every route in the list is read, the ones after a comment included', () => {
  const { admin } = prototypeRoutes()
  expect(admin).toContain('/admin/downloads/history')
  expect(admin).toContain('/admin/system/tasks')
  expect(admin.every((r) => r.startsWith('/admin'))).toBe(true)
})

test('comments go, whole-line or trailing, and a // inside a string stays', () => {
  expect(withoutComments("  // isn't a route\n  '/a', // isn't either\n  'http://x/b',")).toBe(
    "  \n  '/a', \n  'http://x/b',",
  )
})
