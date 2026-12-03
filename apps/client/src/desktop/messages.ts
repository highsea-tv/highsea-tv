// SPDX-License-Identifier: AGPL-3.0-only
// The desktop app's own words (desktop-app.md, client-settings.md › Offline; ADR 0021): the
// window's chrome, Back and Forward, the app's update and What's new, and Kept in. From the prototype's
// web/window.tsx, web/shell.tsx and web/kept-in.tsx, and apps/web's desktopWindow and updates.
import { defineMessages } from '@highsea-tv/i18n'

export const desktopWindowMessages = defineMessages({
  minimise: 'Minimise',
  maximise: 'Maximise',
  close: 'Close',
  back: 'Back',
  forward: 'Forward',
})

export const updateMessages = defineMessages({
  // the update's dialog, a step at a time
  availableTitle: 'highsea {version} is available',
  availableBody:
    'You have {current}. Nothing is downloaded until you choose Update now, and highsea restarts only when you say.',
  firstChange: 'Among the changes: {change}',
  later: 'Later',
  updateNow: 'Update now',
  updatingTitle: 'Updating to highsea {version}',
  downloaded: 'Downloaded',
  downloading: 'Downloading, {percent}%',
  downloadingSize: 'Downloading, {size} so far',
  installing: 'Installing. This takes a moment.',
  hide: 'Hide',
  readyTitle: 'highsea {version} is installed',
  readyTitleWindows: 'highsea {version} is downloaded',
  readyBody: 'Restart highsea to finish. It opens again where you are.',
  readyBodyWindows: 'Restart highsea to install it. It opens again where you are.',
  restart: 'Restart to finish',
  failedTitle: 'Couldn’t update to highsea {version}',
  failedDownload: 'The download stopped: {message}',
  failedInstall: 'The update couldn’t be installed: {message}',
  failedRestart: 'The installer didn’t start: {message}',
  failedCheck: 'Couldn’t check for updates: {message}',
  close: 'Close',
  tryAgain: 'Try again',
  restarting: 'Restarting into highsea {version}',
  restartFailed: 'Couldn’t restart into the update. Try again from Settings, under About.',
  // the profile button and its menu
  profileUpdate: 'An update is available.',
  menuUpdate: 'Update to highsea {version}',
  menuDetail: 'You have {current}.',
  menuUpdating: 'Updating to highsea {version}',
  menuReady: 'highsea {version} is installed.',
  menuFailed: 'The update didn’t finish.',
  // Settings › About
  upToDate: 'Up to date. Last checked {when}.',
  notChecked: 'Not checked yet.',
  checking: 'Checking for updates',
  check: 'Check for updates',
  noChecks: 'This copy of highsea doesn’t check for updates itself.',
  aboutAvailable: 'highsea {version} is available.',
  aboutReady: 'highsea {version} is installed. Restart to finish.',
  aboutReadyWindows: 'highsea {version} is downloaded. Restart to install it.',
  showProgress: 'Show progress',
  whatsNewSwitch: 'Show what’s new after an update',
  whatsNewHint: 'The first start on a new version lists what changed.',
  // What's new, after the restart
  whatsNewTitle: 'What’s new in highsea {version}',
  whatsNewWhere: 'You can turn this off in Settings, under About.',
})

export const keptInMessages = defineMessages({
  label: 'Kept in',
  hint: 'New downloads go here. Changing it moves what’s already downloaded.',
  change: 'Change',
  moving: 'Moving downloads',
  movingBody:
    'Moving {count, plural, one {# movie} other {# movies}} to {to} · {done} of {total}. They play from where they are until they’ve moved.',
  moved: 'Downloads moved',
  newHere: 'New downloads go here',
  askTitle: 'Move your downloads?',
  askBody:
    'Your {count, plural, one {# downloaded movie} other {# downloaded movies}} ({total}) move to {to}. Make sure it has room. They keep playing while they move.',
  cancel: 'Cancel',
  move: 'Move downloads',
  failed: 'Couldn’t move your downloads. They’re still in {from}.',
})
