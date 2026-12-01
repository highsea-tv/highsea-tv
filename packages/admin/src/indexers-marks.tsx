'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// A9 with its drafted marks, for the owner's review (HT-136): a page only the prototype routes to
// (`#/admin/indexers-marks`), never the server. It draws Indexers itself, over the mock's real
// cases, with a control for each choice: what each indexer finds as words, badges or icons, and the
// Browser check badge by the name or in Health, steady or following the state. The address can open
// it at a choice (`?categories=badges&place=health&tone=state`); the controls then hold it.

import { useT } from '@highsea-tv/i18n/react'
import { SegmentedControl, Text, tokens } from '@highsea-tv/ui/native'
import { type ReactNode, useState } from 'react'
import { View } from 'react-native'
import {
  CATEGORY_MARKS,
  CHECK_PLACES,
  CHECK_TONES,
  Indexers,
  type IndexersTab,
} from './indexers.tsx'
import { indexersMarks as messages } from './indexers-marks-messages.ts'
import { useSearchParams } from './navigation.tsx'

const s = tokens.space

const pick = <T extends string>(all: readonly T[], value: string | null): T =>
  all.includes(value as T) ? (value as T) : (all[0] as T)

function Control({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['2'] }}>
      <Text variant="caption" color="text-2">
        {label}
      </Text>
      {children}
    </View>
  )
}

export function IndexersMarks({ tab }: { tab?: IndexersTab }) {
  const t = useT(messages)
  const query = useSearchParams()
  const [categories, setCategories] = useState(() => pick(CATEGORY_MARKS, query.get('categories')))
  const [place, setPlace] = useState(() => pick(CHECK_PLACES, query.get('place')))
  const [tone, setTone] = useState(() => pick(CHECK_TONES, query.get('tone')))
  const review = (
    <View style={{ gap: s['2'], paddingBottom: s['4'] }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['4'] }}>
        <Control label={t('categories.label')}>
          <SegmentedControl
            aria-label={t('categories.label')}
            size="sm"
            value={categories}
            onValueChange={(v) => setCategories(pick(CATEGORY_MARKS, v))}
            options={CATEGORY_MARKS.map((v) => ({ value: v, label: t(`categories.${v}`) }))}
          />
        </Control>
        <Control label={t('place.label')}>
          <SegmentedControl
            aria-label={t('place.label')}
            size="sm"
            value={place}
            onValueChange={(v) => setPlace(pick(CHECK_PLACES, v))}
            options={CHECK_PLACES.map((v) => ({ value: v, label: t(`place.${v}`) }))}
          />
        </Control>
        <Control label={t('tone.label')}>
          <SegmentedControl
            aria-label={t('tone.label')}
            size="sm"
            value={tone}
            onValueChange={(v) => setTone(pick(CHECK_TONES, v))}
            options={CHECK_TONES.map((v) => ({ value: v, label: t(`tone.${v}`) }))}
          />
        </Control>
      </View>
      <Text variant="caption" color="text-3">
        {t('note')}
      </Text>
    </View>
  )
  return (
    <Indexers
      tab={tab}
      base="/indexers-marks"
      marks={{ categories, place, tone }}
      review={review}
    />
  )
}
