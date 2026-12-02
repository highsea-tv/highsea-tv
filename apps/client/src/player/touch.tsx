// SPDX-License-Identifier: AGPL-3.0-only
// The player on touch (player.md › Phone; the prototype's mobile/player.tsx): touch's composition,
// since a tap rather than a pointer shows the controls. It turns with the phone (../orientation.ts),
// its sheet with it, and keeps clear of the notch or Dynamic Island and the home indicator by the
// safe area's insets on every side. A tap shows or hides the controls; Back, the title, AirPlay,
// picture in picture and Audio and subtitles sit at the top, Back 10, Play and Forward 10 in the middle, the
// times and the scrubber at the bottom. AirPlay is iOS's own picker (./picture.tsx); while the film
// plays on another screen, the controls stay up over the dimmed picture and say so. Audio and
// subtitles is a sheet, and so is the Quality menu's prototype (HT-155) from its own button.
import { SEEK_S, titleLines } from '@highsea-tv/client/player'
import { useT } from '@highsea-tv/i18n/react'
import { useMedia } from '@highsea-tv/native/media'
import type { Playback } from '@highsea-tv/native/playback'
import { adminText, art, mobileText, player } from '@highsea-tv/tokens'
import { alpha, family, Icon, Press, Sheet, scrimOf, Text, tokens, useTheme } from '@highsea-tv/ui'
import { Image } from 'expo-image'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { playerScreenMessages as messages } from './messages.ts'
import {
  CueLine,
  clock,
  NextUpCard,
  type PlayerModel,
  QualityList,
  Round,
  Scrubber,
  ShuffleStep,
  SkipButton,
  StreamMessage,
  TrackLists,
  Waiting,
} from './parts.tsx'
import { airPlayButton, DRAWS_CUES, HAS_AIRPLAY, useExternal, usePicture } from './picture'
import type { QualityMenu } from './quality.ts'

const { space } = tokens

/** The scrim under the controls, the prototype's black at 0.45, on `art.alpha.50`. */
const SCRIM = scrimOf(50)

export function TouchPlayer({
  id,
  p,
  m,
  panel,
  setPanel,
  q = null,
}: {
  id: number
  p: Playback
  m: PlayerModel
  panel: boolean
  setPanel: (open: boolean) => void
  /** The Quality menu's prototype (HT-155), in mock mode. */
  q?: QualityMenu | null
}) {
  const t = useT(messages)
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const media = useMedia()
  const { state } = p
  const external = useExternal(p)
  const { picture, controls } = usePicture(p, { dim: external, raised: m.shown })
  const pip = controls.pip.on
  const d = p.detail.data
  // a message over the frame has the screen to itself; on another screen the controls stay up
  const chrome = !m.message && !pip && (external || m.shown)
  const top = Math.max(insets.top, space['3'])
  const side = Math.max(insets.left, insets.right, space['4'])
  // the times' quieter text: `text` at 0.8
  const soft = alpha(theme.colors.text, art.alpha[80])
  const { wake, hide } = m

  return (
    <View style={{ flex: 1, backgroundColor: art.black }}>
      {picture}
      {external && d?.item.art.backdrop ? (
        <Image
          source={media(d.item.art.backdrop)}
          style={{ position: 'absolute', inset: 0, opacity: 0.35 }}
          contentFit="cover"
          blurRadius={2}
        />
      ) : null}
      <Press
        accessibilityRole="button"
        accessibilityLabel={chrome ? t('hideControls') : t('showControls')}
        onPress={() => (chrome && state.playing && !external ? hide() : wake())}
        ring={false}
        style={{ position: 'absolute', inset: 0 }}
      >
        {null}
      </Press>
      {external ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: '19%',
            alignItems: 'center',
            gap: space['1'],
            zIndex: 1,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
            <Icon name="airplay" size={tokens.icon.size.md} />
            <Text variant="body" size={mobileText.headline.size} weight={600}>
              {t('external')}
            </Text>
          </View>
          <Text variant="caption" size={adminText.ui.size} color="text-2">
            {t('externalBody')}
          </Text>
        </View>
      ) : DRAWS_CUES ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: chrome ? player.touch.subtitleLift : Math.max(insets.bottom, space['6']),
          }}
        >
          <CueLine p={p} />
        </View>
      ) : null}

      {chrome ? (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', inset: 0, backgroundColor: SCRIM }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space['1'],
              paddingTop: top,
              paddingHorizontal: side,
            }}
          >
            <Round
              icon="chevron-down"
              label={t('backToDetails')}
              iconSize={tokens.icon.size.lg}
              onPress={m.leave}
            />
            <Text
              variant="body"
              size={mobileText.headline.size}
              weight={600}
              numberOfLines={1}
              style={{ flex: 1 }}
              accessibilityRole="header"
            >
              {titleLines(d).title}
            </Text>
            {HAS_AIRPLAY
              ? airPlayButton({
                  label: external ? t('airplayOn') : t('airplay'),
                  tint: theme.colors.text,
                  activeTint: theme.colors['accent-text'],
                  onOpen: wake,
                })
              : null}
            {controls.pip.available ? (
              <Round icon="picture-in-picture" label={t('pip')} onPress={controls.pip.toggle} />
            ) : null}
            {q?.entry === 'button' ? (
              <Round
                icon="settings"
                label={q.words.t('quality')}
                expanded={q.open}
                onPress={() => {
                  q.setOpen(true)
                  wake()
                }}
              />
            ) : null}
            <Round
              icon="subtitles"
              label={t('tracks')}
              expanded={panel}
              onPress={() => {
                setPanel(true)
                wake()
              }}
            />
          </View>
          <View
            pointerEvents="box-none"
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              // a shuffle's Previous and Next go either side, closer, to fit a phone held upright
              gap: m.shuffle ? space['6'] : space['12'],
            }}
          >
            {m.shuffle ? <ShuffleStep m={m} step="previous" onPress={wake} /> : null}
            <Round
              icon="replay"
              label={t('backBy', { seconds: SEEK_S })}
              size={player.round.md}
              iconSize={player.icon.lg}
              onPress={() => {
                p.seekBy(-SEEK_S)
                wake()
              }}
            />
            <Round
              icon={state.playing ? 'pause' : 'play'}
              label={state.playing ? t('pause') : t('play')}
              size={player.round.lg}
              iconSize={player.icon['2xl']}
              filled
              onPress={() => {
                p.toggle()
                wake()
              }}
            />
            <Round
              icon="forward"
              label={t('forwardBy', { seconds: SEEK_S })}
              size={player.round.md}
              iconSize={player.icon.lg}
              onPress={() => {
                p.seekBy(SEEK_S)
                wake()
              }}
            />
            {m.shuffle ? <ShuffleStep m={m} step="next" onPress={wake} /> : null}
          </View>
          <View
            style={{
              gap: space['1'],
              paddingHorizontal: side + space['4'],
              paddingBottom: Math.max(insets.bottom, space['4']),
            }}
          >
            {/* the scrubber speaks the position, "4:10 of 1:52:00"; these only show it */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ flexDirection: 'row', justifyContent: 'space-between' }}
            >
              <Text
                size={mobileText.caption.size}
                style={{ color: soft, fontFamily: family(400, 'mono') }}
              >
                {clock(state.position)}
              </Text>
              <Text
                size={mobileText.caption.size}
                style={{ color: soft, fontFamily: family(400, 'mono') }}
              >
                {`−${clock(Math.max(0, state.duration - state.position))}`}
              </Text>
            </View>
            <Scrubber p={p} id={id} manifest={m.manifest} onDrag={wake} />
          </View>
        </View>
      ) : null}

      {m.waiting && !m.message ? <Waiting preparing={m.stream === 'preparing'} /> : null}
      {m.message ? <StreamMessage p={p} onBack={m.leave} q={q} /> : null}
      {!pip ? (
        <>
          <NextUpCard
            m={m}
            place={{
              right: Math.max(insets.right, 16) + 32,
              bottom: Math.max(insets.bottom, 16) + 56,
              part: 300,
              choices: 420,
            }}
          />
          <SkipButton
            m={m}
            place={{
              right: Math.max(insets.right, 16) + 32,
              bottom: Math.max(insets.bottom, 16) + 56,
            }}
          />
        </>
      ) : null}
      <Sheet open={panel} onClose={() => setPanel(false)} title={t('tracks')} turns>
        <TrackLists p={p} quality={q} />
      </Sheet>
      {q ? (
        <Sheet open={q.open} onClose={() => q.setOpen(false)} title={q.words.t('quality')} turns>
          <QualityList q={q} own />
        </Sheet>
      ) : null}
    </View>
  )
}
