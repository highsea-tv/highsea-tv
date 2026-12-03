'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// What every page's bulk bar shares (library-in-bulk.md › B1, HT-167's prototype round), drawn only
// while the server lists the round (`useDraft`):
// - `useBulkReport`: the toast after an action, counting what was done and what was skipped, with
//   Details opening the list of skipped rows and why ("12 changed, 2 skipped"), or Undo when the
//   action can be turned back and nothing was skipped (one action fits a toast);
// - `RemoveDialog`: the mass remove's confirmation: the count and the first titles, library only or
//   with files, where the files go and how much space (the recycle bin and its days, or for good),
//   what a read-only folder keeps, and past 50 titles the number typed (the owner's answer 8);
// - `KeepOneDialog`: Keep one file's dry run, title by title, before anything goes;
// - `useJob`: a bulk action's file work under the bar, a title at a time.
import {
  BULK_TOPICS,
  type BulkOutcome,
  type BulkSkip,
  type KeepOnePlan,
  type RecycleBin,
} from '@highsea-tv/api-contract'
import { bytes } from '@highsea-tv/core/format'
import { useT } from '@highsea-tv/i18n/react'
import { useQuery } from '@highsea-tv/sdk/react'
import { line } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  Dialog,
  Field,
  Input,
  Radio,
  Text,
  toast,
  tokens,
  useTheme,
} from '@highsea-tv/ui/native'
import { type ReactNode, useState } from 'react'
import { View } from 'react-native'
import { bulk as messages } from './library-bulk-messages.ts'
import { Loadable } from './loadable.tsx'

const s = tokens.space
const form = tokens.adminText.form

/** Past this many titles a remove asks for the number to be typed (the owner's answer 8). */
export const TYPE_PAST = 50

// ---------------------------------------------------------------- the result

export type Report = {
  outcome: BulkOutcome
  /** The toast's title when nothing was skipped: "Stopped monitoring 3 movies". */
  done: string
  /** Turns it back: the same call with the other action. */
  undo?: () => void
}

/** The toast after a bulk action, and the Details dialog it opens. */
export function useBulkReport(): [(r: Report) => void, ReactNode] {
  const t = useT(messages)
  const [skipped, setSkipped] = useState<BulkSkip[] | null>(null)
  const report = ({ outcome, done, undo }: Report) => {
    const n = outcome.skipped.length
    if (!n) {
      toast.success(done, undo ? { action: { label: t('undo'), onClick: undo } } : {})
      return
    }
    const first = outcome.skipped[0] as BulkSkip
    const alike = outcome.skipped.filter((x) => x.reason === first.reason).length
    toast({
      title: t('result.some', { done: outcome.ids.length, skipped: n }),
      tone: outcome.ids.length ? 'warning' : 'danger',
      description: t('result.why', { count: alike, reason: t(`skip.${first.reason}`) }),
      action: { label: t('details'), onClick: () => setSkipped(outcome.skipped) },
    })
  }
  const dialog = (
    <Dialog
      open={skipped !== null}
      onClose={() => setSkipped(null)}
      title={t('skipped.title', { count: skipped?.length ?? 0 })}
      description={t('skipped.body')}
      size="sm"
      footer={<Button onPress={() => setSkipped(null)}>{t('cancel')}</Button>}
    >
      <View role="list" style={{ gap: s['2'] }}>
        {(skipped ?? []).map((x) => (
          <View
            key={x.id}
            role="listitem"
            style={{ flexDirection: 'row', gap: s['2'], alignItems: 'baseline' }}
          >
            <Text size={form.size} leading={form.leading} weight={500} numberOfLines={1}>
              {x.title}
            </Text>
            <Text size={form.size} leading={form.leading} color="text-2" style={{ flex: 1 }}>
              {t(`skip.${x.reason}`)}
            </Text>
          </View>
        ))}
      </View>
    </Dialog>
  )
  return [report, dialog]
}

/** A bulk action's file work, a title at a time, as a line under the bar. */
export function useJob(id: string | null) {
  const t = useT(messages)
  // followed while it runs: the mock moves a title a step
  const job = useQuery(
    `bulk-job:${id ?? ''}`,
    (c) => (id ? c.bulk.job({ params: { id } }) : Promise.resolve(null)),
    [BULK_TOPICS.files],
    { interval: id ? 800 : undefined },
  )
  const j = job.data
  if (!id || !j) return null
  return j.state === 'done' ? t('job.done', { total: j.total }) : t(`job.${j.what}`, j)
}

// ---------------------------------------------------------------- remove

export type RemoveTarget = {
  id: string
  title: string
  files: number
  bytes: number
  readOnly: boolean
}

/** How a bin sends files: "to the recycle bin, deleted after 7 days", or for good. */
function whereFilesGo(
  t: ReturnType<typeof useT<typeof messages>>,
  bin: RecycleBin | undefined,
  files: number,
  size: number,
) {
  const words = { files, size: bytes(size), days: bin?.days ?? 0 }
  if (!bin?.enabled) return t('remove.noBin', words)
  return bin.days ? t('remove.binHint', words) : t('remove.binForever', words)
}

/** The mass remove: library only or with files, where they go, and the number typed past 50. */
export function RemoveDialog({
  open,
  onClose,
  what,
  targets,
  bin,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  /** "53 movies". */
  what: string
  targets: RemoveTarget[]
  bin: RecycleBin | undefined
  onConfirm: (withFiles: boolean) => void
}) {
  const t = useT(messages)
  const theme = useTheme()
  const [withFiles, setWithFiles] = useState(false)
  const [typed, setTyped] = useState('')
  const count = targets.length
  const close = () => {
    setWithFiles(false)
    setTyped('')
    onClose()
  }
  const writable = targets.filter((x) => !x.readOnly)
  const readOnly = count - writable.length
  const files = writable.reduce((n, x) => n + x.files, 0)
  const size = writable.reduce((n, x) => n + x.bytes, 0)
  const mustType = count > TYPE_PAST
  const ready = !mustType || typed.trim() === String(count)
  const first = targets.slice(0, 3).map((x) => x.title)
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('remove.title', { what })}
      size="md"
      footer={
        <>
          <Button variant="secondary" onPress={close}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!ready}
            onPress={() => {
              const files = withFiles
              close()
              onConfirm(files)
            }}
          >
            {withFiles ? t('remove.confirmFiles') : t('remove.confirm', { count })}
          </Button>
        </>
      }
    >
      <View style={{ gap: s['4'] }}>
        <Text size={form.size} leading={form.leading} color="text-2">
          {t('remove.first', { titles: first.join(', '), more: Math.max(0, count - first.length) })}
        </Text>
        <View role="radiogroup" style={{ gap: s['2'] }}>
          <Radio
            label={t('remove.libraryOnly')}
            hint={t('remove.libraryOnlyHint')}
            checked={!withFiles}
            onCheckedChange={() => setWithFiles(false)}
          />
          <Radio
            label={t('remove.withFiles')}
            hint={whereFilesGo(t, bin, files, size)}
            checked={withFiles}
            onCheckedChange={() => setWithFiles(true)}
          />
        </View>
        {withFiles && readOnly > 0 ? (
          <Text size={form.size} leading={form.leading} color="text-2">
            {t('remove.readOnly', { count: readOnly })}
          </Text>
        ) : null}
        {mustType ? (
          <View
            style={{
              gap: s['2'],
              paddingTop: s['3'],
              borderTopWidth: line.thin,
              borderTopColor: theme.colors.line,
            }}
          >
            <Field label={t('remove.type', { count })}>
              <Input
                value={typed}
                onChangeText={setTyped}
                inputMode="numeric"
                mono
                accessibilityLabel={t('remove.typeLabel')}
              />
            </Field>
          </View>
        ) : null}
      </View>
    </Dialog>
  )
}

// ---------------------------------------------------------------- keep one file

/** Keep one file's dry run: what each title keeps and what goes, then the action. */
export function KeepOneDialog({
  open,
  onClose,
  kind,
  ids,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  kind: 'movie' | 'show'
  ids: string[]
  onConfirm: (plan: KeepOnePlan) => void
}) {
  const t = useT(messages)
  const theme = useTheme()
  const plan = useQuery(`keep-plan:${kind}:${open ? ids.join(',') : ''}`, (c) =>
    open && ids.length
      ? c.files.keepPlan({ body: { kind, ids } })
      : Promise.resolve(null as KeepOnePlan | null),
  )
  const p = plan.data
  const titles = p?.titles.length ?? 0
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('keep.title', { count: titles || ids.length })}
      size="md"
      footer={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!p || !titles}
            onPress={() => {
              onClose()
              if (p) onConfirm(p)
            }}
          >
            {t('keep.confirm', { count: titles })}
          </Button>
        </>
      }
    >
      <Loadable query={plan} what={t('keep.loading')}>
        {(p) =>
          !p ? null : (
            <View style={{ gap: s['4'] }}>
              <Text size={form.size} leading={form.leading} color="text-2">
                {!p.titles.length
                  ? t('keep.none')
                  : t(p.bin.enabled ? 'keep.summary' : 'keep.summaryNoBin', {
                      files: p.files,
                      size: bytes(p.bytes),
                    })}
              </Text>
              <View role="list" style={{ gap: s['3'] }}>
                {p.titles.map((x) => (
                  <View
                    key={x.id}
                    role="listitem"
                    aria-label={x.title}
                    style={{
                      gap: s['1'],
                      paddingBottom: s['3'],
                      borderBottomWidth: line.thin,
                      borderBottomColor: theme.colors.line,
                    }}
                  >
                    <Text size={form.size} leading={form.leading} weight={500}>
                      {x.title}
                    </Text>
                    <Line label={t('keep.keeps')} tone="success" name={x.keep} />
                    {x.remove.map((f) => (
                      <Line
                        key={f.name}
                        label={t('keep.goes')}
                        tone="danger"
                        name={`${f.name} · ${bytes(f.size)}`}
                        note={f.seeding ? t('keep.seeding') : undefined}
                      />
                    ))}
                  </View>
                ))}
              </View>
              {p.skipped.length ? (
                <Text variant="caption" color="text-3">
                  {`${t('keep.skipped', { count: p.skipped.length })}: ${p.skipped
                    .map((x) => `${x.title} (${t(`skip.${x.reason}`)})`)
                    .join(', ')}`}
                </Text>
              ) : null}
            </View>
          )
        }
      </Loadable>
    </Dialog>
  )
}

function Line({
  label,
  tone,
  name,
  note,
}: {
  label: string
  tone: 'success' | 'danger'
  name: string
  note?: string
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'], minWidth: 0 }}>
      <Badge tone={tone}>{label}</Badge>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          size={tokens.adminText.release.size}
          leading={tokens.adminText.release.leading}
          mono
          color="text-2"
          numberOfLines={1}
        >
          {name}
        </Text>
        {note ? (
          <Text variant="caption" color="text-3">
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  )
}
