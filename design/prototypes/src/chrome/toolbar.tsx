// SPDX-License-Identifier: AGPL-3.0-only
// The prototype toolbar. Deliberately not product UI: a thin bar, mono labels, native selects.
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { flowFor, flows } from '../flows.ts'
import {
  airplays,
  appUpdates,
  connections,
  dataStates,
  desktopOses,
  localNetworks,
  musicStates,
  networkLists,
  type Platform,
  type ProtoState,
  phoneDownloads,
  platforms,
  qualityEntries,
  qualityPlaces,
  roles,
  streamStates,
  themes,
  timeModes,
  type Width,
  webApps,
  widths,
} from '../proto/state.ts'
import { tClient } from './client.ts'

type ToolbarProps = {
  state: ProtoState
  set: (next: (prev: ProtoState) => ProtoState) => void
  path: string
  platform: Platform | null
  /** The mock server's simulated time, reported by the screen. */
  now: number | null
  onNavigate: (path: string) => void
  onPlatform: (platform: Platform) => void
  /** Whether the frame holds apps/client now (a route it holds, or one it went to from there). */
  holding?: boolean
}

const control =
  'h-7 cursor-pointer rounded-[6px] border border-line bg-s2 px-2 font-mono text-[11px] text-text transition-tint hover:bg-s3 disabled:cursor-not-allowed disabled:opacity-40'

function Group({
  label,
  ignored = false,
  children,
}: {
  label: string
  /** A state the client in the frame doesn't follow yet: drawn dimmed, still usable. */
  ignored?: boolean
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className={`flex items-center gap-1.5 ${ignored ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className="font-mono text-[10px] text-text-3 uppercase tracking-label">
        {label}
      </label>
      {children(id)}
    </div>
  )
}

function Toggle({
  label,
  pressed,
  onChange,
  describedBy,
}: {
  label: string
  pressed: boolean
  onChange: (pressed: boolean) => void
  describedBy?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-describedby={describedBy}
      onClick={() => onChange(!pressed)}
      className={`${control} aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text`}
    >
      {label}
    </button>
  )
}

const clockFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export function Toolbar({
  state,
  set,
  path,
  platform,
  now,
  onNavigate,
  onPlatform,
  holding = false,
}: ToolbarProps) {
  const update = <K extends keyof ProtoState>(key: K, value: ProtoState[K]) =>
    set((s) => ({ ...s, [key]: value }))
  const flow = flowFor(path)
  const sized = platform === 'admin' || platform === 'web'
  // the states apps/client doesn't follow yet (the frame channel's FrameState) are dimmed
  const ignored = holding
  const [hintsOpen, setHintsOpen] = useState(false)
  const hints = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hintsOpen) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !hints.current?.contains(e.target as Node)
      )
        setHintsOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [hintsOpen])

  return (
    <section
      aria-label="Prototype toolbar"
      className="relative z-10 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-line border-b bg-s1 px-3 py-1.5"
    >
      <a
        href="#/"
        className="font-mono text-[11px] text-text-2 uppercase tracking-label hover:text-text"
      >
        highsea · prototypes
      </a>

      <Group label="Flow">
        {(id) => (
          <select
            id={id}
            className={control}
            value={flow?.id ?? ''}
            onChange={(e) => {
              if (!e.target.value) return onNavigate('/')
              const next = flows.find((f) => f.id === e.target.value)
              const route =
                next && ((platform && next.routes[platform]) ?? Object.values(next.routes)[0])
              if (route) onNavigate(route)
            }}
          >
            <option value="">All flows</option>
            {flows
              .filter((f) => f.ready)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.id} {f.title}
                </option>
              ))}
          </select>
        )}
      </Group>

      <fieldset className="flex items-center gap-1.5">
        <legend className="float-left me-1.5 font-mono text-[10px] text-text-3 uppercase tracking-label">
          Platform
        </legend>
        {platforms.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={platform === p.id}
            onClick={() => onPlatform(p.id)}
            className={`${control} aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text`}
          >
            {p.label}
          </button>
        ))}
      </fieldset>

      {holding && (
        <span className="font-mono text-[10px] text-text-3">{tClient('client.holding')}</span>
      )}

      <Group label="Width">
        {(id) => (
          <select
            id={id}
            className={control}
            disabled={!sized}
            value={String(state.width)}
            onChange={(e) =>
              update(
                'width',
                (e.target.value === 'fluid' ? 'fluid' : Number(e.target.value)) as Width,
              )
            }
          >
            {widths.map((w) => (
              <option key={w} value={String(w)}>
                {w === 'fluid' ? 'Fluid' : `${w}px`}
              </option>
            ))}
          </select>
        )}
      </Group>

      <Group label="Theme">
        {(id) => (
          <select
            id={id}
            className={control}
            value={state.theme}
            onChange={(e) => update('theme', e.target.value as ProtoState['theme'])}
          >
            {themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Group>

      <Group label="Data">
        {(id) => (
          <select
            id={id}
            className={control}
            value={state.data}
            onChange={(e) => update('data', e.target.value as ProtoState['data'])}
          >
            {dataStates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        )}
      </Group>

      <Group label="Server">
        {(id) => (
          <select
            id={id}
            className={control}
            value={state.role}
            onChange={(e) => update('role', e.target.value as ProtoState['role'])}
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </Group>

      {platform !== 'admin' && (
        <Group label="Connection">
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.connection}
              onChange={(e) => update('connection', e.target.value as ProtoState['connection'])}
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform === 'web' && (
        <Group label="App" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.app}
              onChange={(e) => update('app', e.target.value as ProtoState['app'])}
            >
              {webApps.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform === 'web' && state.app === 'desktop' && (
        <>
          <Group label="OS" ignored={ignored}>
            {(id) => (
              <select
                id={id}
                className={control}
                value={state.os}
                onChange={(e) => update('os', e.target.value as ProtoState['os'])}
              >
                {desktopOses.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            )}
          </Group>
          <Group label="Update" ignored={ignored}>
            {(id) => (
              <select
                id={id}
                className={control}
                value={state.update}
                onChange={(e) => update('update', e.target.value as ProtoState['update'])}
              >
                {appUpdates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            )}
          </Group>
          {state.os === 'mac' && /\/connect/.test(path) && (
            <Group label="Local network">
              {(id) => (
                <select
                  id={id}
                  className={control}
                  value={state.lan}
                  onChange={(e) => update('lan', e.target.value as ProtoState['lan'])}
                >
                  {localNetworks.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
              )}
            </Group>
          )}
        </>
      )}

      {platform === 'mobile' && /\/connect/.test(path) && (
        <Group label="Local network">
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.lan}
              onChange={(e) => update('lan', e.target.value as ProtoState['lan'])}
            >
              {localNetworks.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform !== 'admin' && !/\/play\//.test(path) && (
        <Group label="Music" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.music}
              onChange={(e) => update('music', e.target.value as ProtoState['music'])}
            >
              {musicStates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform === 'mobile' && /\/play\//.test(path) && (
        <Group label="AirPlay" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.airplay}
              onChange={(e) => update('airplay', e.target.value as ProtoState['airplay'])}
            >
              {airplays.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform === 'admin' && /\/discover-filters\/shows/.test(path) && (
        <Group label="Networks" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.networks}
              onChange={(e) => update('networks', e.target.value as ProtoState['networks'])}
            >
              {networkLists.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform === 'mobile' && /\/offline/.test(path) && (
        <Group label="Downloads" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.downloads}
              onChange={(e) => update('downloads', e.target.value as ProtoState['downloads'])}
            >
              {phoneDownloads.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform !== 'admin' && /\/play\//.test(path) && (
        <Group label="Stream" ignored={ignored}>
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.stream}
              onChange={(e) => update('stream', e.target.value as ProtoState['stream'])}
            >
              {streamStates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform !== 'admin' && /\/play\//.test(path) && (
        <Group label="Quality">
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.quality}
              onChange={(e) => update('quality', e.target.value as ProtoState['quality'])}
            >
              {qualityPlaces.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      {platform !== 'admin' && /\/play\//.test(path) && (
        <Group label="Quality menu">
          {(id) => (
            <select
              id={id}
              className={control}
              value={state.qualityEntry}
              onChange={(e) => update('qualityEntry', e.target.value as ProtoState['qualityEntry'])}
            >
              {qualityEntries.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          )}
        </Group>
      )}

      <div className="flex items-center gap-1.5">
        <Toggle
          label="Reduced motion"
          pressed={state.reducedMotion}
          onChange={(v) => update('reducedMotion', v)}
        />
        <Toggle
          label="Text 200%"
          pressed={state.largeText}
          onChange={(v) => update('largeText', v)}
        />
        <Toggle
          label="Sound"
          pressed={platform ? state.sound[platform] : false}
          onChange={(v) => platform && update('sound', { ...state.sound, [platform]: v })}
        />
      </div>

      <fieldset className="flex items-center gap-1.5">
        <legend className="float-left me-1.5 font-mono text-[10px] text-text-3 uppercase tracking-label">
          Time
        </legend>
        {timeModes.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={state.time === t.id}
            onClick={() => update('time', t.id)}
            className={`${control} aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text`}
          >
            {t.label}
          </button>
        ))}
        <output
          className="min-w-[13ch] font-mono text-[11px] text-text-2"
          aria-label="Simulated time"
        >
          {now ? clockFormat.format(now) : '—'}
        </output>
      </fieldset>

      {flow?.hints && (
        <div ref={hints} className="relative ms-auto">
          <button
            type="button"
            aria-expanded={hintsOpen}
            onClick={() => setHintsOpen((o) => !o)}
            className={control}
          >
            {flow.id} hints
          </button>
          {hintsOpen && (
            <div className="absolute end-0 top-full mt-1.5 w-[340px] rounded-sm border border-line-strong bg-s2 p-3 shadow-3">
              <p className="mb-2 font-mono text-[10px] text-text-3 uppercase tracking-label">
                {flow.id} {flow.title}
              </p>
              <ul className="grid list-disc gap-1.5 ps-4 text-caption text-text-2">
                {flow.hints.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
