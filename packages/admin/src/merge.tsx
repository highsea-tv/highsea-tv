'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Merging folders (library-in-bulk.md › D, HT-167's prototype round), drawn while the server lists
// the round:
// - `MergeDialog`, from Settings › Media management's root folders: choose the main folder and the
//   ones to merge into it; then the dry run, with its totals, every move and how it's made (a
//   rename, or a copy across volumes, which stops a seeding torrent sharing the file), and every
//   conflict with a choice (the profile's preferred file by default); a folder highsea only reads
//   is refused with how to switch it to managed; then the run, with Stop and Run again, and what
//   it did;
// - `PlanReview` and `RunProgress`, which Edit's folder change draws for one title too.
import {
  BULK_TOPICS,
  type MergeConflict,
  type MergePlan,
  type MergeRun,
  type RootFolder,
} from '@highsea-tv/api-contract'
import { bytes } from '@highsea-tv/core/format'
import { useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
import { line } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Field,
  ProgressBar,
  Select,
  Table,
  TableBody,
  TableCell,
  type TableColumn,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  toast,
  tokens,
  useTheme,
} from '@highsea-tv/ui/native'
import { useState } from 'react'
import { View } from 'react-native'
import { bulk as messages } from './library-bulk-messages.ts'

const s = tokens.space
const form = tokens.adminText.form
/** The moves shown before "And n more in the list". */
const SHOWN_MOVES = 8

type Choices = Record<string, NonNullable<MergeConflict['choice']>>

// ---------------------------------------------------------------- the dialog

export function MergeDialog({
  open,
  onClose,
  folders,
}: {
  open: boolean
  onClose: () => void
  /** The movies folders, as Root folders lists them. */
  folders: RootFolder[]
}) {
  const t = useT(messages)
  const writable = folders.filter((f) => !f.readOnly && f.accessible)
  const [main, setMain] = useState(writable[0]?.path ?? '')
  const [sources, setSources] = useState<string[]>([])
  const [plan, setPlan] = useState<MergePlan | null>(null)
  const [choices, setChoices] = useState<Choices>({})
  const [runId, setRunId] = useState<string | null>(null)
  const planning = useAction((c, body: { main: string; sources: string[] }) =>
    c.merge.plan({ body: { kind: 'movies', ...body } }),
  )
  const start = useAction((c, id: string, chosen: Choices) =>
    c.merge.start({ params: { id }, body: { choices: chosen } }),
  )
  const close = () => {
    setPlan(null)
    setRunId(null)
    setSources([])
    setChoices({})
    onClose()
  }
  const toPlan = () =>
    planning.run({ main, sources }).then(
      (p) => {
        setPlan(p)
        setChoices(
          Object.fromEntries(p.conflicts.flatMap((c) => (c.choice ? [[c.id, c.choice]] : []))),
        )
      },
      (e: Error) => toast.error(t('merge.planning'), { description: e.message }),
    )
  const blocked = plan?.conflicts.some((c) => c.kind === 'space') ?? false
  // the moves, and each title in both folders not left where it is
  const moving = plan
    ? plan.moves.length +
      plan.conflicts.filter((c) => c.kind === 'exists' && (choices[c.id] ?? c.choice) !== 'skip')
        .length
    : 0
  const step = runId ? 'run' : plan ? 'plan' : 'choose'
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('merge.title')}
      description={step === 'choose' ? t('merge.planHint') : undefined}
      size="lg"
      footer={
        step === 'choose' ? (
          <>
            <Button variant="secondary" onPress={close}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!main || sources.length === 0}
              loading={planning.pending}
              onPress={toPlan}
            >
              {t('merge.plan')}
            </Button>
          </>
        ) : step === 'plan' && plan ? (
          <>
            <Button variant="secondary" onPress={() => setPlan(null)}>
              {t('merge.back')}
            </Button>
            <Button
              variant="primary"
              disabled={blocked || moving <= 0}
              loading={start.pending}
              onPress={() =>
                start.run(plan.id, choices).then(
                  (r) => setRunId(r.id),
                  (e: Error) => toast.error(t('merge.title'), { description: e.message }),
                )
              }
            >
              {t('merge.start', { count: Math.max(0, moving) })}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onPress={close}>
            {t('merge.close')}
          </Button>
        )
      }
    >
      {step === 'choose' ? (
        <View style={{ gap: s['5'] }}>
          <Field label={t('merge.main')} hint={t('merge.mainHint')}>
            <Select
              value={main}
              onValueChange={(v) => {
                setMain(v)
                setSources(sources.filter((x) => x !== v))
              }}
              aria-label={t('merge.main')}
              options={writable.map((f) => ({ value: f.path, label: f.path }))}
            />
          </Field>
          <View style={{ gap: s['2'] }}>
            <Text size={form.size} leading={form.leading} weight={500}>
              {t('merge.sources')}
            </Text>
            <Text variant="caption" color="text-3">
              {t('merge.sourcesHint')}
            </Text>
            {folders
              .filter((f) => f.path !== main)
              .map((f) => (
                <Checkbox
                  key={f.id}
                  label={f.path}
                  hint={[
                    t('merge.source.titles', { count: f.movies }),
                    f.readOnly ? t('merge.source.readOnly') : null,
                    f.accessible ? null : t('merge.source.unreadable'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  checked={sources.includes(f.path)}
                  onCheckedChange={(on) =>
                    setSources(on ? [...sources, f.path] : sources.filter((x) => x !== f.path))
                  }
                />
              ))}
          </View>
        </View>
      ) : step === 'plan' && plan ? (
        <PlanReview
          plan={plan}
          choices={choices}
          onChoose={(id, c) => setChoices({ ...choices, [id]: c })}
        />
      ) : runId ? (
        <RunProgress id={runId} />
      ) : null}
    </Dialog>
  )
}

// ---------------------------------------------------------------- the dry run

const MOVE_COLUMNS: readonly TableColumn[] = ['fill', { width: 96, hide: 1 }, { width: 200 }]

/** A plan's totals, its conflicts with a choice each, then its moves. */
export function PlanReview({
  plan,
  choices,
  onChoose,
}: {
  plan: MergePlan
  choices: Choices
  onChoose: (id: string, choice: NonNullable<MergeConflict['choice']>) => void
}) {
  const t = useT(messages)
  const theme = useTheme()
  const shown = plan.moves.slice(0, SHOWN_MOVES)
  return (
    <View style={{ gap: s['5'] }}>
      <View style={{ gap: s['1'] }}>
        <Text size={form.size} leading={form.leading} weight={500} numeric>
          {t('merge.totals', {
            titles: plan.totals.titles,
            size: bytes(plan.totals.bytes),
            conflicts: plan.conflicts.length,
          })}
        </Text>
        <Text variant="caption" color="text-2" numeric>
          {[
            plan.totals.copied
              ? t('merge.copies', { size: bytes(plan.totals.copied) })
              : t('merge.renames'),
            plan.free.bytes === null
              ? null
              : t('merge.free', { free: bytes(plan.free.bytes), needed: bytes(plan.free.needed) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      {plan.conflicts.length ? (
        <View style={{ gap: s['3'] }}>
          <Text size={form.size} leading={form.leading} weight={600} role="heading" aria-level={3}>
            {t('merge.conflicts')}
          </Text>
          <View role="list" aria-label={t('merge.conflicts')} style={{ gap: s['3'] }}>
            {plan.conflicts.map((c) => (
              <View
                key={c.id}
                role="listitem"
                style={{
                  gap: s['2'],
                  padding: s['3'],
                  borderWidth: line.thin,
                  borderColor: theme.colors.line,
                  borderRadius: tokens.radius.md,
                  backgroundColor: theme.colors.s2,
                }}
              >
                <Text size={form.size} leading={form.leading} weight={500}>
                  {t(`conflict.${c.kind}`, {
                    title: c.title ?? '',
                    other: c.other ?? '',
                    source: c.source ?? '',
                  })}
                </Text>
                <Text variant="caption" color="text-2" numeric>
                  {t(`conflict.${c.kind}Hint`, {
                    size: bytes(c.bytes ?? 0),
                    minutes: c.minutes ?? 0,
                  })}
                </Text>
                {c.files?.map((f) => (
                  <View
                    key={f.where}
                    style={{ flexDirection: 'row', gap: s['2'], alignItems: 'center' }}
                  >
                    {f.preferred ? <Badge tone="success">{t('conflict.preferred')}</Badge> : null}
                    <Text
                      size={tokens.adminText.release.size}
                      leading={tokens.adminText.release.leading}
                      mono
                      color="text-2"
                      numberOfLines={1}
                      style={{ flex: 1 }}
                    >
                      {`${f.name} · ${f.quality} · ${bytes(f.size)}`}
                    </Text>
                  </View>
                ))}
                {c.choices.length > 1 ? (
                  <View>
                    <Select
                      size="sm"
                      value={choices[c.id] ?? c.choices[0] ?? 'skip'}
                      onValueChange={(v) =>
                        onChoose(c.id, v as NonNullable<MergeConflict['choice']>)
                      }
                      aria-label={t('conflict.choice', { title: c.title ?? '' })}
                      options={c.choices.map((x) => ({ value: x, label: t(`choice.${x}`) }))}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {plan.moves.length ? (
        <View style={{ gap: s['2'] }}>
          <Text size={form.size} leading={form.leading} weight={600} role="heading" aria-level={3}>
            {t('merge.moves')}
          </Text>
          <TableFrame>
            <Table label={t('merge.moves')} columns={MOVE_COLUMNS}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('merge.col.title')}</TableHead>
                  <TableHead numeric>{t('merge.col.size')}</TableHead>
                  <TableHead>{t('merge.col.how')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell tall truncate>
                      <View style={{ minWidth: 0 }}>
                        <Text size={tokens.adminText.ui.size} numberOfLines={1}>
                          {m.year ? `${m.title} (${m.year})` : m.title}
                        </Text>
                        <Text variant="caption" color="text-3" mono numberOfLines={1}>
                          {`${m.from} → ${m.to}`}
                        </Text>
                      </View>
                    </TableCell>
                    <TableCell tall numeric>
                      {bytes(m.bytes)}
                    </TableCell>
                    <TableCell tall>{t(`method.${m.method}`)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
          {plan.moves.length > SHOWN_MOVES ? (
            <Text variant="caption" color="text-3" numeric>
              {t('merge.more', { count: plan.moves.length - SHOWN_MOVES })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

// ---------------------------------------------------------------- the run

/** A run as it goes: the title moving, how far, Stop; stopped, Run again; done, what it did. */
export function RunProgress({ id }: { id: string }) {
  const t = useT(messages)
  const run = useQuery(
    `merge-run:${id}`,
    (c) => c.merge.run({ params: { id } }),
    [BULK_TOPICS.merge],
    {
      interval: 800,
    },
  )
  const stop = useAction((c) => c.merge.stop({ params: { id } }))
  const again = useAction((c) => c.merge.again({ params: { id } }))
  const r: MergeRun | undefined = run.data
  if (!r) return null
  const value = r.total ? r.done / r.total : 0
  return (
    <View style={{ gap: s['4'] }}>
      {r.state === 'done' ? (
        <View style={{ gap: s['2'] }}>
          <Text size={form.size} leading={form.leading} weight={500} numeric>
            {t('merge.done', { total: r.done, size: bytes(r.bytesDone) })}
          </Text>
          {r.removed.length ? (
            <Text variant="caption" color="text-2">
              {t('merge.removed', { folders: r.removed.join(', ') })}
            </Text>
          ) : null}
          {r.skipped ? (
            <Text variant="caption" color="text-2">
              {t('merge.kept', { count: r.skipped })}
            </Text>
          ) : null}
        </View>
      ) : (
        <>
          <Text size={form.size} leading={form.leading} weight={500} numberOfLines={1}>
            {r.state === 'stopped'
              ? t('merge.stopped', { done: r.done, total: r.total })
              : t('merge.moving', { title: r.current ?? '' })}
          </Text>
          <ProgressBar value={value} label={t('merge.progressLabel')} />
          <Text variant="caption" color="text-2" numeric>
            {t('merge.progress', {
              done: r.done,
              total: r.total,
              bytesDone: bytes(r.bytesDone),
              bytesTotal: bytes(r.bytesTotal),
            })}
          </Text>
          <Text variant="caption" color="text-3">
            {r.state === 'stopped' ? t('merge.stoppedHint') : t('merge.stopHint')}
          </Text>
          <View style={{ flexDirection: 'row', gap: s['2'] }}>
            {r.state === 'stopped' ? (
              <Button variant="primary" loading={again.pending} onPress={() => again.run()}>
                {t('merge.again')}
              </Button>
            ) : (
              <Button
                variant="secondary"
                loading={stop.pending || r.state === 'stopping'}
                onPress={() => stop.run()}
              >
                {t('merge.stop')}
              </Button>
            )}
          </View>
        </>
      )}
    </View>
  )
}
