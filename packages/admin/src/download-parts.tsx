'use client'
import type { Torrent, TorrentFile, TorrentLimits } from '@highsea-tv/api-contract'
import { bytes, duration, percent, rate } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
// SPDX-License-Identifier: AGPL-3.0-only
// What the Downloads page (downloads.tsx) opens and holds: adding a torrent by magnet, address or
// file, the global limits, the VPN's banner while it needs a person, and the details' tabs.
// - Add takes a .torrent file too, picked or dropped, sent as base64; any http(s) address passes,
//   since an indexer's download link rarely ends in .torrent, and the server has the last word;
// - its categories are manual and the owner's, not movies, which is the library's (answer 5);
// - trackers can be not contacted yet, private torrents say so in General, and the seeding rule
//   carries its minimum time.
import { admin, line } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  Checkbox,
  Details,
  Dialog,
  Field,
  Figure,
  Icon,
  Input,
  ProgressBar,
  Select,
  Text,
  TextLink,
  toast,
  tokens,
  useTheme,
} from '@highsea-tv/ui/native'
import { useState } from 'react'
import { View } from 'react-native'
import { toBase64 } from './base64.ts'
import { downloadSource, useDownloadSource } from './download-source.ts'
import { downloads as messages } from './downloads-messages.ts'
import { pickFile, useFileDrop } from './pick-file.ts'
import { Release, ToolbarFigure } from './table-parts.tsx'
import { useRelative } from './time.ts'
import { useVpnStatus, VPN_SETTINGS, vpnLine } from './vpn-line.ts'

const sp = tokens.space
const ui = tokens.adminText.ui
const MBps = 1_000_000
export const LIVE = ['torrents.updated', 'queue.updated']
/** Rates change every second and no event says so: the list refetches quietly this often. */
export const RATES_EVERY = 2_000
/** The category filter (the web's w-44), the progress column (w-40) and a file's priority (w-40). */
const _CATEGORY_WIDTH = admin.downloads.categoryWidth
const _PROGRESS_WIDTH = admin.progressWidth
const _col = admin.table.column
const PRIORITY_WIDTH = admin.downloads.priorityWidth
/** The detail sheet's widest (the web's min(40rem, 100vw - 2rem); the sheet keeps the margin). */
const _SHEET_WIDTH = admin.downloads.sheetWidth

export const failed = (t: ReturnType<typeof useT<typeof messages>>) => (e: Error) =>
  toast.error(t('failed'), { description: e.message })

export function VpnBanner({ limits: l }: { limits?: TorrentLimits }) {
  const t = useT(messages)
  const theme = useTheme()
  const v = useVpnStatus().data
  if (!v) return null
  if (!l && (v.state === 'connected' || v.state === 'connecting')) return null
  const [icon, tone, title, detail] = vpnLine(v, t)
  const down = l?.downloadRate
    ? t('rate.down', { rate: rate(l.downloadRate) })
    : t('rate.downUnlimited')
  const up = l?.uploadRate ? t('rate.up', { rate: rate(l.uploadRate) }) : t('rate.upUnlimited')
  return (
    <View
      role="status"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: sp['3'],
        rowGap: sp['1'],
        paddingHorizontal: sp['3'] + sp['0.5'],
        paddingVertical: sp['2'] + sp['0.5'],
        borderWidth: line.thin,
        borderColor: theme.colors.line,
        borderRadius: tokens.radius.md,
        backgroundColor: theme.colors.s1,
        minWidth: 0,
      }}
    >
      <Icon name={icon} size={tokens.icon.size.sm} color={tone} />
      <Text size={ui.size} leading={ui.leading} weight={500}>
        {title}
      </Text>
      <Text numeric size={ui.size} leading={ui.leading} color="text-2">
        {detail}
      </Text>
      {v.state === 'off' && (
        <TextLink href={VPN_SETTINGS} look="ui">
          {t('vpn.setUp')}
        </TextLink>
      )}
      {l ? <ToolbarFigure>{`${down} · ${up}`}</ToolbarFigure> : null}
    </View>
  )
}

export function LimitsDialog({
  open,
  onClose,
  limits,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  limits: TorrentLimits
  onSaved: () => void
}) {
  const t = useT(messages)
  const [down, setDown] = useState(String(limits.downloadRate / MBps))
  const [up, setUp] = useState(String(limits.uploadRate / MBps))
  const save = useAction((c, body: TorrentLimits) => c.downloads.setLimits({ body }))
  const valid = (v: string) => v.trim() !== '' && Number(v) >= 0 && !Number.isNaN(Number(v))
  return (
    <Dialog
      open={open}
      onClose={onClose}
      closable
      size="sm"
      title={t('limits.title')}
      description={t('limits.description')}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!valid(down) || !valid(up)}
            loading={save.pending}
            onPress={() =>
              save
                .run({
                  downloadRate: Math.round(Number(down) * MBps),
                  uploadRate: Math.round(Number(up) * MBps),
                })
                .then(() => {
                  onSaved()
                  onClose()
                  toast.success(t('limits.saved'))
                }, failed(t))
            }
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <View style={{ gap: sp['4'] }}>
        <Field label={t('limits.download')} error={valid(down) ? undefined : t('limits.invalid')}>
          <Input end={t('limits.unit')} inputMode="decimal" value={down} onChangeText={setDown} />
        </Field>
        <Field label={t('limits.upload')} error={valid(up) ? undefined : t('limits.invalid')}>
          <Input end={t('limits.unit')} inputMode="decimal" value={up} onChangeText={setUp} />
        </Field>
      </View>
    </Dialog>
  )
}

// ---------------------------------------------------------------- add

const LINK = /^(magnet:\?xt=urn:btih:|https?:\/\/.+)/i
/** A category's name as a label: its own name, in sentence case (prototype-gaps.md, stage 5). */
export const sentence = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)
const TORRENT_FILES = '.torrent,application/x-bittorrent'

/** Torrents added without a category go here (judgement call 25). */
const MANUAL = 'manual'

export function AddTorrentDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
}) {
  const t = useT(messages)
  const [link, setLink] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [start, setStart] = useState(true)
  const [category, setCategory] = useState(MANUAL)
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const categories = useQuery('torrents:categories', (c) => c.downloads.categories(), [
    'torrents.updated',
  ])
  const add = useAction(
    async (
      c,
      input: { urlOrMagnet?: string; torrent?: string; paused: boolean; category: string },
    ) => c.downloads.add({ body: input }),
  )
  const trimmed = link.trim()
  const linkError = file
    ? undefined
    : !trimmed
      ? t('add.needOne')
      : LINK.test(trimmed)
        ? undefined
        : t('add.linkInvalid')

  const reset = () => {
    setLink('')
    setFile(null)
    setTouched(false)
    setError(null)
  }
  const close = () => {
    reset()
    onClose()
  }
  const choose = (f: File) => {
    setFile(f)
    setError(null)
  }
  // the whole form takes a dropped file; Choose a .torrent file is the way in from a keyboard
  const dropTarget = useFileDrop(choose)
  const submit = async () => {
    setTouched(true)
    if (linkError) return
    try {
      const added = await add.run(
        file
          ? { torrent: await toBase64(file), paused: !start, category }
          : { urlOrMagnet: trimmed, paused: !start, category },
      )
      onAdded()
      close()
      toast.success(t('add.added'), { description: added.name })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      closable
      title={t('add.title')}
      description={t('add.description')}
      footer={
        <>
          <Button variant="ghost" onPress={close}>
            {t('cancel')}
          </Button>
          <Button variant="primary" icon="add" loading={add.pending} onPress={submit}>
            {t('add.submit')}
          </Button>
        </>
      }
    >
      <View
        ref={dropTarget}
        role="group"
        aria-label={t('add.title')}
        style={{ gap: sp['4'], minWidth: 0 }}
      >
        <Field
          label={t('add.link')}
          hint={t('add.linkHint')}
          error={touched && linkError ? linkError : undefined}
          disabled={!!file}
        >
          <Input
            mono
            value={link}
            onChangeText={setLink}
            placeholder="magnet:?xt=urn:btih:…"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </Field>
        <Field label={t('add.file')} hint={t('add.fileHint')}>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: sp['2'] }}
          >
            <Button icon="import" onPress={() => pickFile(TORRENT_FILES, choose)}>
              {t('add.fileChoose')}
            </Button>
            {file && (
              <>
                <Figure color="text-3">
                  {t('add.fileChosen', { name: file.name, size: bytes(file.size) })}
                </Figure>
                <Button size="sm" variant="ghost" onPress={() => setFile(null)}>
                  {t('add.fileClear')}
                </Button>
              </>
            )}
          </View>
        </Field>
        <Field label={t('add.category')} hint={t('add.categoryHint')}>
          <Select
            value={category}
            onValueChange={setCategory}
            options={(categories.data ?? [{ name: MANUAL }])
              .filter((c) => c.name !== 'movies')
              .map((c) => ({ value: c.name, label: sentence(c.name) }))}
          />
        </Field>
        <Checkbox label={t('add.start')} checked={start} onCheckedChange={setStart} />
        {error && (
          <Text role="alert" variant="caption" color="badge-danger">
            {`${t('add.failed')}: ${error}`}
          </Text>
        )}
      </View>
    </Dialog>
  )
}

// ---------------------------------------------------------------- detail

const PRIORITIES: TorrentFile['priority'][] = ['high', 'normal', 'skip']

const fileName = (path: string) => path.split('/').pop() ?? path

/** A17 on the torrent's content: its folder, or its one file (the scan takes either). */
export const importPath = (x: Pick<Torrent, 'savePath' | 'name'>) =>
  `/activity/import?path=${encodeURIComponent(`${x.savePath.replace(/\/+$/, '')}/${x.name}`)}`

export function General({ torrent: x }: { torrent: Torrent }) {
  const t = useT(messages)
  const tSource = useT(downloadSource)
  const source = useDownloadSource()
  const locale = useLocale()
  const { relative } = useRelative()
  const web = x.webSeeds
  const swarm = x.seeds.connected + x.peers.connected > 0
  const rows: [string, string][] = [
    [
      t('general.progress'),
      t('general.progressValue', { percent: percent(x.progress), size: bytes(x.size) }),
    ],
    [t('general.speed'), t('totals', { down: rate(x.downRate), up: rate(x.upRate) })],
    // where the data comes from, and how the speed splits when peers and web seeds both send
    [
      tSource('title'),
      [
        source(x) ?? '—',
        web.connected > 0 && swarm && x.downRate > 0
          ? tSource('split', {
              peers: rate(Math.max(0, x.downRate - web.downRate)),
              web: rate(web.downRate),
            })
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    ],
    [t('general.eta'), x.eta ? duration(x.eta, locale) : '—'],
    [
      t('general.seeds'),
      t('general.count', { connected: x.seeds.connected, total: x.seeds.total }),
    ],
    [
      t('general.peers'),
      t('general.count', { connected: x.peers.connected, total: x.peers.total }),
    ],
    ...(web.total > 0
      ? [
          [
            t('general.webSeeds'),
            t('general.webSeedsValue', { connected: web.connected, total: web.total }),
          ] as [string, string],
        ]
      : []),
    [
      t('general.uploaded'),
      t('general.uploadedValue', { size: bytes(x.uploaded), ratio: x.ratio.toFixed(2) }),
    ],
    [t('general.added'), relative(x.addedAt)],
    [t('general.swarm'), x.private ? t('swarm.private') : t('swarm.public')],
    [t('general.savedTo'), x.savePath],
    [t('general.hash'), x.infoHash],
  ]
  return (
    <Details
      terms="ui"
      gap={sp['2']}
      rows={rows.map(([term, value]) => ({ term, value: <Value>{value}</Value> }))}
    />
  )
}

/** A value in General: mono `figure` in text-2, broken anywhere so a hash or a path wraps. */
function Value({ children }: { children: string }) {
  const figure = tokens.adminText.figure
  return (
    <Text
      size={figure.size}
      leading={figure.leading}
      mono
      color="text-2"
      style={{ minWidth: 0, flexShrink: 1, wordBreak: 'break-all' } as object}
    >
      {children}
    </Text>
  )
}

export function Files({ torrent: x, onChanged }: { torrent: Torrent; onChanged: () => void }) {
  const t = useT(messages)
  const priority = useAction((c, id: string, path: string, p: TorrentFile['priority']) =>
    c.downloads.setFilePriority({ params: { id }, body: { path, priority: p } }),
  )
  if (x.files.length === 0)
    return (
      <Text variant="caption" color="text-3">
        {t('noFiles')}
      </Text>
    )
  return (
    <View role="list" style={{ gap: sp['3'] }}>
      {x.files.map((f) => (
        <View key={f.path} role="listitem" style={{ gap: sp['1'] + sp['0.5'], minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['3'] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Release>{f.path.split('/').slice(1).join('/') || f.path}</Release>
            </View>
            <Figure color="text-3">{bytes(f.size)}</Figure>
            <View style={{ width: PRIORITY_WIDTH }}>
              <Select
                size="sm"
                value={f.priority}
                onValueChange={(p) =>
                  priority
                    .run(x.id, f.path, p as TorrentFile['priority'])
                    .then(onChanged, failed(t))
                }
                aria-label={t('priorityFor', { name: fileName(f.path) })}
                options={PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))}
              />
            </View>
          </View>
          <ProgressBar
            look="panel"
            value={f.priority === 'skip' ? 0 : f.progress * 100}
            label={t('progressOf', { name: fileName(f.path) })}
          />
        </View>
      ))}
    </View>
  )
}

/** A web seed's host (`archive.org`), as the server names it in a download's source. */
const webSeedHost = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

const trackerTone = (status: Torrent['trackers'][number]['status']) =>
  status === 'working'
    ? 'success'
    : status === 'error'
      ? 'danger'
      : status === 'not-contacted'
        ? 'neutral'
        : 'info'

export function Trackers({ torrent: x }: { torrent: Torrent }) {
  const t = useT(messages)
  const theme = useTheme()
  if (x.trackers.length === 0)
    return (
      <Text variant="caption" color="text-3">
        {t('noTrackers')}
      </Text>
    )
  return (
    <View role="list" style={{ gap: sp['2'] }}>
      {x.trackers.map((tr) => (
        <View
          key={tr.url}
          role="listitem"
          style={{
            gap: sp['0.5'],
            padding: sp['3'],
            borderWidth: line.thin,
            borderColor: theme.colors.line,
            borderRadius: tokens.radius.md,
            minWidth: 0,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['2'] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Release>{tr.url}</Release>
            </View>
            <Badge tone={trackerTone(tr.status)}>{t(`tracker.${tr.status}`)}</Badge>
          </View>
          <Text numeric variant="caption" color="text-3">
            {[
              tr.kind === 'web-seed'
                ? t('tracker.webSeed', { host: webSeedHost(tr.url) })
                : t('tracker.peers', { count: tr.peers }),
              tr.kind === 'web-seed' && tr.downRate > 0
                ? t('tracker.sending', { rate: rate(tr.downRate) })
                : null,
              tr.message,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      ))}
    </View>
  )
}

/** The rule's sentence with its two values in bold, wherever the catalog puts them. */
export function SeedingRule({ torrent: x }: { torrent: Torrent }) {
  const t = useT(messages)
  const locale = useLocale()
  const rule = x.seedingRule
  const values: Record<string, string> = {
    '': rule.ratio === null ? '∞' : String(rule.ratio),
    '': rule.minutes ? duration(rule.minutes * 60, locale) : t('seeding.ever'),
  }
  const parts = t('seeding.rule', { ratio: '', time: '' }).split(/([])/)
  return (
    <View style={{ gap: sp['3'] }}>
      <Text numeric size={ui.size} leading={ui.leading} color="text-2">
        {parts.map((p, i) =>
          values[p] ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the sentence's parts never reorder
            <Text key={i} size={ui.size} leading={ui.leading} weight={600} color="text">
              {values[p]}
            </Text>
          ) : (
            p
          ),
        )}
      </Text>
      {rule.minMinutes ? (
        <Text numeric size={ui.size} leading={ui.leading} color="text-2">
          {t('seeding.minimum', { time: duration(rule.minMinutes * 60, locale) })}
        </Text>
      ) : null}
      <Text variant="caption" color="text-3">
        {t('seeding.note')}
      </Text>
    </View>
  )
}
