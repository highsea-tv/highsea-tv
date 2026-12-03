// SPDX-License-Identifier: AGPL-3.0-only
// The desktop app's own update (desktop-app.md › Updates, HT-181). The app checks by itself and
// asks before taking anything: a version found opens the update's dialog (Later or Update now),
// which then shows the download's progress, installing, and Restart to finish, or what failed with
// Try again. Later keeps it closed for the rest of this run; the profile button's dot, its menu and
// Settings › About still offer it, and the next start asks again. The first start on a version the
// app installed shows What's new, that version's notes from the feed, once, unless About's switch
// turned it off. Outside the desktop app there's none of it.
//
// One shape for each state: the library's Dialog for the asking, the progress and What's new
// (WAI-ARIA's modal dialog, focus held inside it: https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/),
// its ProgressBar with the percentage beside it, the words under it a polite live region
// (https://www.w3.org/TR/wai-aria-1.2/#aria-live) told at each tenth so a screen reader isn't
// flooded, and Settings' Switch.
import { bytes, relative } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import {
  Button,
  Dialog,
  type MenuOption,
  ProgressBar,
  Switch,
  Text,
  tokens,
  useTheme,
} from '@highsea-tv/ui'
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { useSay } from '../kit.tsx'
import { useAcknowledging } from '../shell/announcements.tsx'
import { type AppUpdate, type UpdateStep, useDesktopHost, type WhatsNew } from './host.ts'
import { updateMessages } from './messages.ts'

const { space } = tokens
const nothing = () => () => {}
const none = () => null

/** The app's update in the desktop app, as it changes; null outside it. */
export function useAppUpdate(): AppUpdate | null {
  const host = useDesktopHost()
  const updates = host?.updates
  return useSyncExternalStore(
    updates ? updates.subscribe : nothing,
    updates ? updates.get : none,
    updates ? updates.get : none,
  )
}

// ---------------------------------------------------------------- the dialog's own state

/** Whether the dialog is up, and whether Later closed it for this run (the page's life). */
type Prompt = { open: boolean; later: boolean }
let prompt: Prompt = { open: false, later: false }
const promptListeners = new Set<() => void>()
const setPrompt = (next: Partial<Prompt>) => {
  prompt = { ...prompt, ...next }
  for (const l of promptListeners) l()
}
const subscribePrompt = (l: () => void) => {
  promptListeners.add(l)
  return () => {
    promptListeners.delete(l)
  }
}
const usePrompt = () =>
  useSyncExternalStore(
    subscribePrompt,
    () => prompt,
    () => prompt,
  )

/** Opens the update's dialog: from the profile menu and Settings › About. */
export const openUpdateDialog = () => setPrompt({ open: true })

/** What's new's notes, once taken, and whether its dialog is up. */
type Shown = { notes: WhatsNew | null; open: boolean }
let whatsNew: Shown = { notes: null, open: false }
const whatsNewListeners = new Set<() => void>()
const setWhatsNew = (next: Partial<Shown>) => {
  whatsNew = { ...whatsNew, ...next }
  for (const l of whatsNewListeners) l()
}
const subscribeWhatsNew = (l: () => void) => {
  whatsNewListeners.add(l)
  return () => {
    whatsNewListeners.delete(l)
  }
}
/** The hosts already asked for What's new: the Rust side hands the notes over once. */
let askedWhatsNew = new WeakSet<object>()

/** For the tests: the dialogs closed, Later and What's new forgotten, as at a new start. */
export const resetUpdatePrompt = () => {
  setPrompt({ open: false, later: false })
  setWhatsNew({ notes: null, open: false })
  askedWhatsNew = new WeakSet<object>()
}

// ---------------------------------------------------------------- the notes

/** A part of a version's notes: its heading (Changed, Fixed) and its lines. */
export type NoteBlock = { heading: string | null; items: string[] }

/**
 * A change's words as plain text: the release workflow's notes are markdown lists with each pull
 * request's link (`([#168](…))`) and the task's code (`HT-164 `, `(HT-171)`), which say nothing to
 * someone reading what's new, so they go; a link keeps its words, and emphasis its text.
 */
function plain(line: string): string {
  return line
    .replace(/\s*\(\[#\d+\]\([^)]*\)\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s*\(HT-\d+\)/g, '')
    .replace(/^HT-\d+\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .trim()
}

/**
 * The feed's notes (its `notes`, the release's changelog section) as headings and lines, drawn
 * with the library's Text: a `#` line starts a part, a `-` or `*` line is a change, and any other
 * line is a change of its own.
 */
export function readNotes(notes: string): NoteBlock[] {
  const blocks: NoteBlock[] = []
  let block: NoteBlock | null = null
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      block = { heading: plain(heading[1] ?? ''), items: [] }
      blocks.push(block)
      continue
    }
    const item = plain(line.replace(/^[-*+]\s+/, ''))
    if (!item) continue
    if (!block) {
      block = { heading: null, items: [] }
      blocks.push(block)
    }
    block.items.push(item)
  }
  return blocks.filter((b) => b.items.length > 0)
}

/** The prompt's line of what a version is: its first change. */
export const firstChange = (notes: string | null): string | null =>
  notes ? (readNotes(notes)[0]?.items[0] ?? null) : null

// ---------------------------------------------------------------- the steps

const versionOf = (s: UpdateStep): string | null => ('version' in s ? s.version : null)

/** Whether the person has something to do or see: the dot, the menu's option. */
const pending = (s: UpdateStep) =>
  s.step !== 'upToDate' && !(s.step === 'failed' && s.during === 'check')

const percentOf = (s: UpdateStep): number | null =>
  s.step === 'downloading' && s.total ? Math.min(100, Math.floor((s.done / s.total) * 100)) : null

/** Restart to finish: opens the app again on the update, where it was, saying so if it can't. */
export function useRestartToFinish(): (() => void) | null {
  const host = useDesktopHost()
  const update = useAppUpdate()
  const say = useSay()
  const t = useT(updateMessages)
  const step = update?.step
  const version = step ? versionOf(step) : null
  const can =
    step?.step === 'ready' || (step?.step === 'failed' && step.during === 'restart' && !!version)
  const restart = useCallback(() => {
    if (!host || !version) return
    say({ title: t('restarting', { version }) })
    host.updates.restart().catch(() => say({ title: t('restartFailed') }))
  }, [host, version, say, t])
  return can ? restart : null
}

/** Update now and Try again: takes the version found, the dialog showing how it goes. */
function useApply(): () => void {
  const host = useDesktopHost()
  return useCallback(() => {
    if (!host) return
    setPrompt({ open: true })
    void host.updates.apply().catch(() => {})
  }, [host])
}

/** The words under the bar, told to a screen reader at each tenth. */
function useProgressWords(step: UpdateStep): string {
  const t = useT(updateMessages)
  const percent = percentOf(step)
  if (step.step === 'installing') return t('installing')
  if (step.step !== 'downloading') return ''
  if (percent !== null) return t('downloading', { percent: Math.floor(percent / 10) * 10 })
  return t('downloadingSize', { size: bytes(step.done) })
}

/**
 * The update's dialog, one step at a time. It opens by itself when a version is found (unless
 * Later closed it in this run) and stays through the download, the install and Restart to finish;
 * Later and Hide close it without stopping anything. Mount it once, inside the desktop app's shell.
 */
export function UpdateDialog() {
  const t = useT(updateMessages)
  const host = useDesktopHost()
  const update = useAppUpdate()
  const { open, later } = usePrompt()
  // an announcement that must be acknowledged goes first: the update waits for its Got it
  const acknowledging = useAcknowledging()
  const apply = useApply()
  const restart = useRestartToFinish()
  const step = update?.step ?? { step: 'upToDate' }
  const kind = step.step
  const words = useProgressWords(step)
  // a version found asks, once a run
  useEffect(() => {
    if (kind === 'available' && !later) setPrompt({ open: true })
  }, [kind, later])
  if (!host || !update) return null
  const windows = host.os === 'windows'
  const version = versionOf(step) ?? ''
  const close = () => setPrompt({ open: false })
  const putOff = () => setPrompt({ open: false, later: true })
  // a failed check is About's to say, beside its button
  const shown =
    open && !acknowledging && kind !== 'upToDate' && !(kind === 'failed' && step.during === 'check')
  let title = ''
  let body: ReactNode = null
  let footer: ReactNode = null
  if (kind === 'available') {
    const change = firstChange(update.notes)
    title = t('availableTitle', { version })
    body = (
      <>
        <Text numeric variant="body" color="text-2">
          {t('availableBody', { current: update.current })}
        </Text>
        {change ? (
          <Text variant="body" color="text-2">
            {t('firstChange', { change })}
          </Text>
        ) : null}
      </>
    )
    footer = (
      <>
        <Button variant="secondary" onPress={putOff}>
          {t('later')}
        </Button>
        <Button variant="primary" icon="download" onPress={apply}>
          {t('updateNow')}
        </Button>
      </>
    )
  } else if (kind === 'downloading' || kind === 'installing') {
    const percent = kind === 'installing' ? 100 : (percentOf(step) ?? 0)
    title = t('updatingTitle', { version })
    body = (
      <View style={{ gap: space['3'] }}>
        <ProgressBar
          value={percent}
          label={t('downloaded')}
          showValue
          look="panel"
          tone={kind === 'installing' ? 'neutral' : 'accent'}
        />
        <Text numeric variant="body" color="text-2" accessibilityLiveRegion="polite">
          {words}
        </Text>
      </View>
    )
    footer = (
      <Button variant="secondary" onPress={close}>
        {t('hide')}
      </Button>
    )
  } else if (kind === 'ready') {
    title = t(windows ? 'readyTitleWindows' : 'readyTitle', { version })
    body = (
      <Text variant="body" color="text-2">
        {t(windows ? 'readyBodyWindows' : 'readyBody')}
      </Text>
    )
    footer = (
      <>
        <Button variant="secondary" onPress={putOff}>
          {t('later')}
        </Button>
        {restart ? (
          <Button variant="primary" icon="refresh" onPress={restart}>
            {t('restart')}
          </Button>
        ) : null}
      </>
    )
  } else if (kind === 'failed') {
    const during = step.during
    title = t('failedTitle', { version })
    body = (
      <Text variant="body" color="text-2" accessibilityLiveRegion="polite">
        {t(
          during === 'download'
            ? 'failedDownload'
            : during === 'install'
              ? 'failedInstall'
              : 'failedRestart',
          { message: step.message },
        )}
      </Text>
    )
    footer = (
      <>
        <Button variant="secondary" onPress={putOff}>
          {t('close')}
        </Button>
        <Button
          variant="primary"
          icon="refresh"
          onPress={during === 'restart' && restart ? restart : apply}
        >
          {t('tryAgain')}
        </Button>
      </>
    )
  }
  return (
    <Dialog open={shown} onClose={putOff} title={title} size="sm" footer={footer}>
      {body}
    </Dialog>
  )
}

/**
 * What's new: on the first start on a version the app installed, that version's notes, once (the
 * Rust side hands them over once and only while About's switch is on). Mount it once, beside
 * UpdateDialog.
 */
export function WhatsNewDialog() {
  const t = useT(updateMessages)
  const host = useDesktopHost()
  const theme = useTheme()
  const { notes, open } = useSyncExternalStore(
    subscribeWhatsNew,
    () => whatsNew,
    () => whatsNew,
  )
  // after an announcement's Got it, as the update's dialog
  const acknowledging = useAcknowledging()
  // asked once a host (a page's life): the shell is drawn again between Choose a server, the
  // sign-in and the signed-in screens, and the notes stay up across it
  useEffect(() => {
    if (!host || askedWhatsNew.has(host)) return
    askedWhatsNew.add(host)
    host.updates.whatsNew().then(
      (n) => {
        if (n) setWhatsNew({ notes: n, open: true })
      },
      () => {},
    )
  }, [host])
  if (!notes) return null
  const blocks = readNotes(notes.notes)
  const close = () => setWhatsNew({ open: false })
  return (
    <Dialog
      open={open && !acknowledging}
      onClose={close}
      title={t('whatsNewTitle', { version: notes.version })}
      size="md"
      footer={
        <Button variant="primary" onPress={close}>
          {t('close')}
        </Button>
      }
    >
      {blocks.map((b) => (
        <View key={b.heading ?? b.items[0]} style={{ gap: space['2'] }}>
          {b.heading ? (
            <Text variant="label" color="text-2" accessibilityRole="header" aria-level={3}>
              {b.heading}
            </Text>
          ) : null}
          <View accessibilityRole="list" style={{ gap: space['2'] }}>
            {b.items.map((item) => (
              <View
                key={item}
                accessibilityRole="listitem"
                style={{ flexDirection: 'row', gap: space['2'] }}
              >
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    width: space['1'] + space['0.5'],
                    height: space['1'] + space['0.5'],
                    marginTop: space['2'],
                    borderRadius: tokens.radius.pill,
                    backgroundColor: theme.colors['text-3'],
                  }}
                />
                <Text variant="body" style={{ flex: 1 }}>
                  {item}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ))}
      <Text variant="caption" color="text-3">
        {t('whatsNewWhere')}
      </Text>
    </Dialog>
  )
}

// ---------------------------------------------------------------- the profile button and menu

/**
 * The profile button's dot while an update asks for something (available, on its way, ready or
 * failed): the prototype's, on the avatar's top end corner (`-end-0.5 -top-0.5 size-2.5 border-2
 * border-bg bg-accent`). Put it inside the avatar's box, which must be `position: relative`.
 */
export function UpdateDot() {
  const theme = useTheme()
  const update = useAppUpdate()
  if (!update || !pending(update.step)) return null
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        top: -space['0.5'],
        end: -space['0.5'],
        width: space['2'] + space['0.5'],
        height: space['2'] + space['0.5'],
        borderRadius: tokens.radius.pill,
        borderWidth: space['0.5'],
        borderColor: theme.colors.bg,
        backgroundColor: theme.colors.accent,
      }}
    />
  )
}

/** The words the profile button's label adds while the dot shows, or nothing. */
export function useUpdateLabel(): string | null {
  const t = useT(updateMessages)
  const update = useAppUpdate()
  return update && pending(update.step) ? t('profileUpdate') : null
}

/**
 * The profile menu's last option while the dot shows: Update to highsea {version} (opens the
 * dialog), Updating (opens it, to see how far), Restart to finish, or The update didn't finish.
 * Null otherwise, so the menu leaves it out.
 */
export function useUpdateMenuOption(): MenuOption | null {
  const t = useT(updateMessages)
  const update = useAppUpdate()
  const restart = useRestartToFinish()
  if (!update || !pending(update.step)) return null
  const step = update.step
  const version = versionOf(step) ?? ''
  if (step.step === 'ready' && restart)
    return {
      label: t('restart'),
      detail: t('menuReady', { version }),
      icon: 'refresh',
      onSelect: restart,
    }
  if (step.step === 'available')
    return {
      label: t('menuUpdate', { version }),
      detail: t('menuDetail', { current: update.current }),
      icon: 'download',
      onSelect: openUpdateDialog,
    }
  if (step.step === 'downloading' || step.step === 'installing')
    return {
      label: t('menuUpdating', { version }),
      detail: step.step === 'installing' ? t('installing') : `${percentOf(step) ?? 0}%`,
      icon: 'download',
      onSelect: openUpdateDialog,
    }
  return {
    label: t('menuUpdate', { version }),
    detail: t('menuFailed'),
    icon: 'warning',
    onSelect: openUpdateDialog,
  }
}

// ---------------------------------------------------------------- Settings › About

/**
 * Settings › About in the desktop app: where the update stands with the one thing to do about it
 * (Check for updates, Update now, Show progress, Restart to finish, Try again), and the switch for
 * What's new, kept by the app beside its servers (updates.json).
 */
export function AboutUpdate() {
  const t = useT(updateMessages)
  const locale = useLocale()
  const host = useDesktopHost()
  const update = useAppUpdate()
  const apply = useApply()
  const restart = useRestartToFinish()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  if (!host || !update) return null
  const windows = host.os === 'windows'
  const step = update.step
  const version = versionOf(step) ?? ''
  const check = () => void host.updates.check(true).catch(() => {})
  let line: string
  let action: { label: string; icon: 'refresh' | 'download' | 'view'; run: () => void } | null =
    null
  if (!update.checks) {
    line = t('noChecks')
  } else if (step.step === 'available') {
    line = t('aboutAvailable', { version })
    action = { label: t('updateNow'), icon: 'download', run: apply }
  } else if (step.step === 'downloading' || step.step === 'installing') {
    line = t('updatingTitle', { version })
    action = { label: t('showProgress'), icon: 'view', run: openUpdateDialog }
  } else if (step.step === 'ready') {
    line = t(windows ? 'aboutReadyWindows' : 'aboutReady', { version })
    action = restart ? { label: t('restart'), icon: 'refresh', run: restart } : null
  } else if (step.step === 'failed' && step.during !== 'check') {
    line = t('menuFailed')
    action = {
      label: t('tryAgain'),
      icon: 'refresh',
      run: step.during === 'restart' && restart ? restart : apply,
    }
  } else {
    line =
      step.step === 'failed'
        ? t('failedCheck', { message: step.message })
        : update.checkedAt === null
          ? t('notChecked')
          : t('upToDate', {
              when: relative(new Date(Math.min(update.checkedAt, now)).toISOString(), now, locale),
            })
    action = { label: t('check'), icon: 'refresh', run: check }
  }
  return (
    <View style={{ gap: space['4'] }}>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space['3'] }}
      >
        <View style={{ flex: 1, minWidth: space['16'] * 3 }}>
          <Text numeric variant="body" color="text-2" accessibilityLiveRegion="polite">
            {update.checking ? t('checking') : line}
          </Text>
        </View>
        {action ? (
          <Button
            size="sm"
            icon={action.icon}
            loading={update.checking}
            hasPopup={action.run === openUpdateDialog ? 'dialog' : undefined}
            onPress={action.run}
          >
            {action.label}
          </Button>
        ) : null}
      </View>
      <Switch
        label={t('whatsNewSwitch')}
        hint={t('whatsNewHint')}
        checked={update.whatsNew}
        onCheckedChange={(on) => void host.updates.setWhatsNew(on).catch(() => {})}
      />
    </View>
  )
}
