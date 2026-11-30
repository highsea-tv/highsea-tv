// SPDX-License-Identifier: AGPL-3.0-only
// Signing out of the admin empties the shared cache of answers (HT-119) before the fresh load of
// the sign-in page, so nothing of the session that's ending is drawn again.
import './dom.ts'
import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { navigation } from './router.tsx'

mock.module('../src/navigation.tsx', () => navigation)

const { act, cleanup, render } = await import('@testing-library/react')
const { createClient } = await import('@highsea-tv/sdk')
const { cacheFor } = await import('../../sdk/src/cache.ts')
const { ClientProvider, useQuery } = await import('@highsea-tv/sdk/react')
const { ThemeProvider } = await import('@highsea-tv/ui/native')
const { useSignOut } = await import('../src/shell.tsx')

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

afterEach(cleanup)

test('signing out empties the cache, then loads the sign-in page', async () => {
  const signedOut: string[] = []
  const client = createClient({
    fetch: (async (url: string) => {
      const path = new URL(url, 'http://localhost').pathname
      if (path === '/api/v1/auth/sign-out') {
        signedOut.push(path)
        return new Response(null, { status: 204 })
      }
      return json({ id: 'srv_1', name: 'Harbor', version: '0', localAddresses: [] })
    }) as never,
  })
  const cache = cacheFor(client)
  const assign = spyOn(window.location, 'assign').mockImplementation(() => {})
  let signOut = () => Promise.resolve() as Promise<unknown>
  function Page() {
    const info = useQuery('public-info', (c) => c.system.publicInfo())
    signOut = useSignOut()
    return <p>{info.data?.name}</p>
  }
  await act(async () => {
    render(
      <ClientProvider client={client} cache>
        <ThemeProvider>
          <Page />
        </ThemeProvider>
      </ClientProvider>,
    )
  })
  await act(() => new Promise((r) => setTimeout(r, 0)))
  expect(cache.data('public-info')).toBeDefined()

  // the page stops showing it, as the sign-in page's load does; what's kept is forgotten
  cleanup()
  expect(cache.data('public-info')).toBeDefined()
  await act(async () => {
    await signOut()
  })
  expect(signedOut).toEqual(['/api/v1/auth/sign-out'])
  expect([...cache.answers()]).toEqual([])
  expect(assign).toHaveBeenCalledWith('/login')
  assign.mockRestore()
})
