// SPDX-License-Identifier: AGPL-3.0-only
// The shell's links move Next's router rather than loading the page afresh (HT-119), the design
// system's Press-drawn links included: react-native-web's Pressable stops a click's propagation, so
// the shell listens before it does, in the capture phase.
import './dom.ts'
import { afterEach, expect, mock, test } from 'bun:test'
import { navigation, router } from './router.tsx'

mock.module('../src/navigation.tsx', () => navigation)

const { cleanup, render, screen } = await import('@testing-library/react')
const { default: userEvent } = await import('@testing-library/user-event')
const { TextLink, ThemeProvider } = await import('@highsea-tv/ui/native')
const { useClientLinks } = await import('../src/shell.tsx')

afterEach(cleanup)

function Page() {
  useClientLinks()
  return (
    <>
      <TextLink href="/movies/45745">Sintel</TextLink>
      <TextLink href="/web/">Watch on highsea</TextLink>
    </>
  )
}

test('a Press-drawn link goes through the router, and its click reaches no handler above it', async () => {
  router.history = []
  const bubbled: boolean[] = []
  const heard = (e: MouseEvent) => {
    bubbled.push(true)
    // the browser would load the address; the test's document stays put
    e.preventDefault()
  }
  document.addEventListener('click', heard)
  render(
    <ThemeProvider>
      <Page />
    </ThemeProvider>,
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('link', { name: 'Sintel' }))
  expect(router.history).toEqual(['/movies/45745'])
  // why the shell listens in the capture phase: Pressable stops the click on its way up
  expect(bubbled).toEqual([])

  // a modified click is the browser's (a new tab), and the web app isn't one of Next's routes
  await user.keyboard('{Meta>}')
  await user.click(screen.getByRole('link', { name: 'Sintel' }))
  await user.keyboard('{/Meta}')
  await user.click(screen.getByRole('link', { name: 'Watch on highsea' }))
  expect(router.history).toEqual(['/movies/45745'])
  document.removeEventListener('click', heard)
})
