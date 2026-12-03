'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// Choosing the file to keep (library-in-bulk.md › C, HT-167's prototype round), drawn while the
// server lists the round:
// - `FileCompareTable`: a title's files side by side when it has more than one, a column each and
//   a row a fact (resolution, codec, HDR, audio, subtitles, size, bitrate, release group and name,
//   when it arrived, quality, format score), the profile's preferred file marked, and under each
//   file Keep this one and a destructive button that names the file and says where it goes. A
//   stray is Not in the library, with Add as a version; a file highsea only reads is never deleted.
// - `DuplicatesView`: Movies' and Shows' More than one file list, with each row's reason, Compare
//   and Keep the preferred; titles keeping a 4K beside a 1080p on purpose are counted, not listed.
import {
  BULK_TOPICS,
  type DuplicateRow,
  type FileCompare,
  type LibraryFile,
  MEDIA_TOPICS,
} from '@highsea-tv/api-contract'
import { bytes, shortDate } from '@highsea-tv/core/format'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery } from '@highsea-tv/sdk/react'
import { admin } from '@highsea-tv/tokens'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  type TableColumn,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  TitleCell,
  TitleLink,
  toast,
  tokens,
} from '@highsea-tv/ui/native'
import { useState } from 'react'
import { View } from 'react-native'
import { bulk as messages } from './library-bulk-messages.ts'
import { Loadable } from './loadable.tsx'
import { RowMenu } from './table-parts.tsx'

const s = tokens.space
const form = tokens.adminText.form
const TOPICS = [BULK_TOPICS.files, MEDIA_TOPICS.movies]

type Fact = keyof Pick<
  LibraryFile,
  | 'resolution'
  | 'videoCodec'
  | 'hdr'
  | 'audio'
  | 'subtitles'
  | 'size'
  | 'bitrate'
  | 'releaseGroup'
  | 'sceneName'
  | 'addedAt'
  | 'quality'
  | 'formatScore'
>
const FACTS: Fact[] = [
  'resolution',
  'videoCodec',
  'hdr',
  'audio',
  'subtitles',
  'size',
  'bitrate',
  'releaseGroup',
  'sceneName',
  'addedAt',
  'quality',
  'formatScore',
]
/** Facts drawn in figures: tabular, so the columns' numbers line up. */
const NUMERIC = new Set<Fact>(['size', 'bitrate', 'formatScore', 'addedAt'])

/** The compare's first column, the facts' names: as wide as "Release group" at the admin's 13. */
const FACT_COLUMN = 132

const mbps = (n: number) => `${(n / 1e6).toFixed(1)} Mb/s`

/** A title's files side by side, with Keep this one and the named destructive button. */
export function FileCompareTable({ kind, id }: { kind: 'movie' | 'episode'; id: string }) {
  const t = useT(messages)
  const query = useQuery(
    `files-compare:${kind}:${id}`,
    (c) => c.files.compare({ params: { kind, id } }),
    TOPICS,
  )
  return (
    <Loadable query={query} what={t('compare.label', { title: '' }).trim()}>
      {(data) => <Compare data={data} />}
    </Loadable>
  )
}

type Ask = { what: 'keep' | 'remove'; file: LibraryFile } | null

function Compare({ data }: { data: FileCompare }) {
  const t = useT(messages)
  const locale = useLocale()
  const [ask, setAsk] = useState<Ask>(null)
  const params = { kind: data.kind, id: data.id }
  const keep = useAction((c, fileId: string) => c.files.keep({ params, body: { fileId } }))
  const remove = useAction((c, fileId: string) => c.files.remove({ params, body: { fileId } }))
  const add = useAction((c, fileId: string) => c.files.addStray({ params, body: { fileId } }))
  const binned = data.bin.enabled
  const kept = data.files.filter((f) => !f.stray)
  const others = (f: LibraryFile) => data.files.filter((x) => x.id !== f.id && !x.readOnly)
  const value = (f: LibraryFile, fact: Fact): string => {
    const v = f[fact]
    if (fact === 'size') return bytes(f.size)
    if (fact === 'bitrate') return mbps(f.bitrate)
    if (fact === 'addedAt') return shortDate(f.addedAt, locale)
    if (fact === 'subtitles') return f.subtitles.length ? f.subtitles.join(', ') : t('none')
    if (v === null || v === '') return t('none')
    return String(v)
  }
  const columns: TableColumn[] = [{ width: FACT_COLUMN }, ...data.files.map(() => 'fill' as const)]
  const destructive = (f: LibraryFile) =>
    binned ? t('toBin.label', { name: f.name }) : t('delete.label', { name: f.name })
  return (
    <View style={{ gap: s['3'] }}>
      {data.reason ? (
        <Text size={form.size} leading={form.leading} color="text-2">
          {t(`compare.reason.${data.reason}`, {
            tier: data.files.find((f) => f.preferred)?.resolution ?? '',
          })}
        </Text>
      ) : null}
      <TableFrame>
        <Table label={t('compare.label', { title: data.title })} columns={columns}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('compare.fact')}</TableHead>
              {data.files.map((f) => (
                <TableHead key={f.id}>
                  <View style={{ gap: s['1'], minWidth: 0 }}>
                    <Text
                      size={tokens.adminText.release.size}
                      leading={tokens.adminText.release.leading}
                      mono
                      numberOfLines={1}
                    >
                      {f.part ? `${t('part', { part: f.part })} · ${f.name}` : f.name}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: s['1'] }}>
                      {f.preferred ? <Badge tone="success">{t('preferred')}</Badge> : null}
                      {f.replaced ? <Badge tone="warning">{t('replaced')}</Badge> : null}
                      {f.stray ? <Badge tone="info">{t('notInLibrary')}</Badge> : null}
                      {f.seeding ? <Badge tone="neutral">{t('seeding')}</Badge> : null}
                      {f.readOnly ? <Badge tone="neutral">{t('readOnly')}</Badge> : null}
                    </View>
                  </View>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data.files.some((f) => f.version) ? (['version' as const] as const) : []).map((k) => (
              <TableRow key={k}>
                <TableCell>{t('fact.version')}</TableCell>
                {data.files.map((f) => (
                  <TableCell key={f.id}>{f.version ?? t('none')}</TableCell>
                ))}
              </TableRow>
            ))}
            {FACTS.map((fact) => (
              <TableRow key={fact}>
                <TableCell>{t(`fact.${fact}`)}</TableCell>
                {data.files.map((f) => (
                  <TableCell
                    key={f.id}
                    numeric={NUMERIC.has(fact)}
                    truncate={fact === 'sceneName' ? true : undefined}
                  >
                    {value(f, fact)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            <TableRow>
              <TableCell>{''}</TableCell>
              {data.files.map((f) => (
                <TableCell key={f.id}>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: s['2'] }}>
                    {f.stray ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={add.pending}
                        onPress={() =>
                          add
                            .run(f.id)
                            .then(() => toast.success(t('added.toast', { name: f.name })))
                        }
                      >
                        {t('addVersion')}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant={f.preferred ? 'primary' : 'secondary'}
                        accessibilityLabel={t('keepThis.label', { name: f.name })}
                        onPress={() => setAsk({ what: 'keep', file: f })}
                      >
                        {t('keepThis')}
                      </Button>
                    )}
                    {f.readOnly || (!f.stray && kept.length < 2) ? null : (
                      <Button
                        size="sm"
                        variant="danger-ghost"
                        accessibilityLabel={destructive(f)}
                        onPress={() => setAsk({ what: 'remove', file: f })}
                      >
                        {binned ? t('toBin') : t('delete')}
                      </Button>
                    )}
                  </View>
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      </TableFrame>
      <Text variant="caption" color="text-3">
        {[
          t('preferred.hint'),
          data.reason === 'same-tier' ? t('compare.keepBoth') : null,
          binned ? null : t('compare.noBin'),
        ]
          .filter(Boolean)
          .join(' ')}
      </Text>
      <ConfirmDialog
        open={ask?.what === 'keep'}
        onClose={() => setAsk(null)}
        title={ask ? t('confirmKeep.title', { name: ask.file.name }) : ''}
        description={
          ask
            ? binned
              ? t('confirmKeep.body', {
                  count: others(ask.file).length,
                  size: bytes(others(ask.file).reduce((n, f) => n + f.size, 0)),
                  seeding: others(ask.file).some((f) => f.seeding) ? 'yes' : 'no',
                })
              : t('confirmKeep.bodyNoBin', {
                  count: others(ask.file).length,
                  size: bytes(others(ask.file).reduce((n, f) => n + f.size, 0)),
                })
            : undefined
        }
        confirmLabel={ask ? t('keepThis.label', { name: ask.file.name }) : ''}
        cancelLabel={t('cancel')}
        destructive
        onConfirm={() => {
          const f = ask?.file
          if (f) keep.run(f.id).then(() => toast.success(t('kept.toast', { name: f.name })))
        }}
      />
      <ConfirmDialog
        open={ask?.what === 'remove'}
        onClose={() => setAsk(null)}
        title={binned ? t('confirmBin.title') : t('confirmDelete.title')}
        description={
          ask
            ? t(binned ? 'confirmBin.body' : 'confirmDelete.body', {
                name: ask.file.name,
                size: bytes(ask.file.size),
                days: data.bin.days,
              })
            : undefined
        }
        confirmLabel={ask ? destructive(ask.file) : ''}
        cancelLabel={t('cancel')}
        destructive
        onConfirm={() => {
          const f = ask?.file
          if (f)
            remove
              .run(f.id)
              .then(() =>
                toast.success(t(binned ? 'binned.toast' : 'deleted.toast', { name: f.name })),
              )
        }}
      />
    </View>
  )
}

// ---------------------------------------------------------------- More than one file

/** One row menu's button. */
const ACTIONS_COLUMN = 56

const LIST_COLUMNS: readonly TableColumn[] = [
  'fill',
  { width: 220, hide: 2 },
  // "Keeping one frees" is wider than a time
  { width: admin.table.column.state, hide: 3 },
  { width: admin.table.column.state, hide: 1 },
  ACTIONS_COLUMN,
]

/** Movies' and Shows' More than one file view. */
export function DuplicatesView({
  kind,
  onCompare,
}: {
  kind: 'movies' | 'shows'
  /** Opens the title's Files tab (or the compare in place). */
  onCompare: (row: DuplicateRow) => void
}) {
  const t = useT(messages)
  const query = useQuery(
    `duplicates:${kind}`,
    (c) => c.files.duplicates({ query: { kind } }),
    TOPICS,
  )
  const keepPlan = useAction((c, row: DuplicateRow) =>
    c.files.keepPlan({ body: { kind: 'movie', ids: [row.id] } }).then((p) => {
      const keep = p.titles[0]?.keep
      return keep ? c.files.compare({ params: { kind: 'movie', id: row.id } }) : null
    }),
  )
  const keepFile = useAction((c, row: DuplicateRow, fileId: string) =>
    c.files.keep({ params: { kind: row.kind, id: row.id }, body: { fileId } }),
  )
  const dismiss = useAction((c, row: DuplicateRow) =>
    c.files.dismiss({ body: { kind: row.kind, id: row.id } }),
  )
  const preferred = async (row: DuplicateRow) => {
    const cmp = await keepPlan.run(row)
    const f = cmp?.files.find((x) => x.preferred)
    if (!f) return
    await keepFile.run(row, f.id)
    toast.success(t('kept.toast', { name: f.name }))
  }
  return (
    <Loadable query={query} what={t('duplicates.label')}>
      {(list) => (
        <View style={{ gap: s['3'] }}>
          {list.deliberate ? (
            <Text size={form.size} leading={form.leading} color="text-2">
              {t('duplicates.deliberate', { count: list.deliberate })}
            </Text>
          ) : null}
          {!list.items.length ? (
            <EmptyState icon="check" title={t('duplicates.empty')} />
          ) : (
            <TableFrame>
              <Table label={t('duplicates.label')} columns={LIST_COLUMNS}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('duplicates.col.title')}</TableHead>
                    <TableHead>{t('duplicates.col.why')}</TableHead>
                    <TableHead numeric>{t('duplicates.col.files')}</TableHead>
                    <TableHead numeric>{t('duplicates.col.freed')}</TableHead>
                    <TableHead>{''}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.items.map((row) => (
                    <TableRow key={`${row.kind}:${row.id}`}>
                      <TableCell tall truncate>
                        <TitleCell
                          title={<TitleLink href={row.href}>{row.title}</TitleLink>}
                          detail={[row.code, row.year].filter(Boolean).join(' · ')}
                          art={row.poster ?? undefined}
                        />
                      </TableCell>
                      <TableCell tall>
                        {t(`reason.${row.reason}`, { tier: row.tier ?? '' })}
                      </TableCell>
                      <TableCell tall numeric>
                        {/* the count, and their size under it: one line is wider than its column */}
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text size={form.size} leading={form.leading} numeric>
                            {t('duplicates.files', { count: row.files })}
                          </Text>
                          <Text variant="caption" color="text-2" numeric>
                            {bytes(row.bytes)}
                          </Text>
                        </View>
                      </TableCell>
                      <TableCell tall numeric>
                        {row.freed ? bytes(row.freed) : '—'}
                      </TableCell>
                      <TableCell tall>
                        <RowMenu
                          label={t('actions.for', { title: row.title })}
                          items={[
                            { label: t('compare'), onSelect: () => onCompare(row) },
                            ...(row.reason === 'halves'
                              ? []
                              : [{ label: t('keepPreferred'), onSelect: () => preferred(row) }]),
                            {
                              label: t('dismiss'),
                              onSelect: () =>
                                dismiss
                                  .run(row)
                                  .then(() =>
                                    toast.success(t('dismissed.toast', { title: row.title })),
                                  ),
                            },
                          ]}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableFrame>
          )}
        </View>
      )}
    </Loadable>
  )
}
