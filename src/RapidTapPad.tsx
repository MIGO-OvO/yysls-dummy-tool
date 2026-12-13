import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MousePointerClick, X } from 'lucide-react'
import {
  DEFAULT_RAPID_TAP,
  MAX_RAPID_INTERVAL_US,
  MIN_RAPID_HOLD_US,
  MIN_RAPID_INTERVAL_US,
  RAPID_TAP_PRESETS,
  rapidTapCount,
  rapidTapRateHz,
  rapidTapSchedule,
  seconds,
} from './timing'
import type { RapidTap } from './types'
import { NumberField } from './ui'

interface Props {
  rapidTap?: RapidTap | null
  durationUs?: number
  disabled?: boolean
  compact?: boolean
  inline?: boolean
  label?: string
  onChange: (rapidTap: RapidTap | undefined) => void
  onExpandDuration?: (durationUs: number) => void
}

function RapidTapControls({
  rapidTap,
  durationUs,
  onChange,
  onExpandDuration,
}: Pick<Props, 'rapidTap' | 'durationUs' | 'onChange' | 'onExpandDuration'>) {
  const active = rapidTap ?? null
  const intervalMs = active ? Math.round(active.interval_us / 1000) : Math.round(DEFAULT_RAPID_TAP.interval_us / 1000)
  const holdMs = active ? Math.round(active.hold_us / 1000) : Math.round(DEFAULT_RAPID_TAP.hold_us / 1000)
  const previewWindowUs = durationUs !== undefined ? Math.max(durationUs, 1) : 200_000
  const taps = active ? rapidTapSchedule(0, durationUs !== undefined ? durationUs : 200_000, active) : []
  const totalCount = active ? (durationUs !== undefined ? rapidTapCount(durationUs, active) : taps.length) : 0
  const shownTaps = taps.slice(0, 24)
  const trackSpanUs = taps.length > 24 ? taps[23][1] : previewWindowUs
  const expandTargetUs = active ? Math.max(200_000, active.interval_us * 3) : 200_000

  return (
    <div className="rapid-controls">
      <div className="segment" role="group" aria-label="按键模式">
        <button
          type="button"
          className={!active ? 'on' : ''}
          onClick={() => onChange(undefined)}
        >
          单次按住
        </button>
        <button
          type="button"
          className={active ? 'on' : ''}
          onClick={() => onChange(active ?? { ...DEFAULT_RAPID_TAP })}
        >
          窗口速点
        </button>
      </div>

      {active ? (
        <>
          <div className="rapid-preview" aria-label="速点节拍预览">
            <div className="rapid-pulse-track" aria-hidden="true">
              {shownTaps.map(([start, end], i) => {
                const leftPct = (100 * start) / Math.max(1, trackSpanUs)
                const widthPct = Math.max(2, (100 * Math.max(1, end - start)) / Math.max(1, trackSpanUs))
                return (
                  <i
                    key={i}
                    className="rapid-pulse-bar"
                    style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                  />
                )
              })}
            </div>
            <div className="rapid-meta">
              {durationUs !== undefined ? (
                <>
                  <span>{seconds(durationUs)}s · <b>{totalCount}</b> 次</span>
                  <span>{rapidTapRateHz(active)} Hz · 抬 {Math.round((active.interval_us - active.hold_us) / 1000)}ms</span>
                </>
              ) : (
                <>
                  <span>周期 {intervalMs}ms</span>
                  <span>{rapidTapRateHz(active)} Hz · 抬 {Math.round((active.interval_us - active.hold_us) / 1000)}ms</span>
                </>
              )}
            </div>
          </div>

          <div className="rapid-presets" role="group" aria-label="速点节拍预设">
            {RAPID_TAP_PRESETS.map(preset => {
              const isSelected = active.interval_us === preset.interval_us && active.hold_us === preset.hold_us
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`rapid-preset ${isSelected ? 'on' : ''}`}
                  onClick={() => onChange({ interval_us: preset.interval_us, hold_us: preset.hold_us })}
                >
                  <strong>{preset.name}</strong>
                  <small>{Math.round(preset.interval_us / 1000)}ms</small>
                </button>
              )
            })}
          </div>

          <div className="number-grid">
            <NumberField
              label="连点周期"
              unit="ms"
              min={5}
              max={1000}
              step={5}
              value={intervalMs}
              onValue={ms => {
                const nextInterval = Math.min(MAX_RAPID_INTERVAL_US, Math.max(MIN_RAPID_INTERVAL_US, Math.round(ms * 1000)))
                const maxHold = nextInterval - MIN_RAPID_HOLD_US
                const nextHold = active.hold_us <= maxHold
                  ? active.hold_us
                  : Math.max(MIN_RAPID_HOLD_US, Math.min(maxHold, Math.floor(nextInterval / 2)))
                onChange({ interval_us: nextInterval, hold_us: nextHold })
              }}
            />
            <NumberField
              label="单次按住"
              unit="ms"
              min={1}
              max={Math.max(1, intervalMs - 1)}
              step={1}
              value={holdMs}
              onValue={ms => {
                const maxHold = active.interval_us - MIN_RAPID_HOLD_US
                const nextHold = Math.min(maxHold, Math.max(MIN_RAPID_HOLD_US, Math.round(ms * 1000)))
                onChange({ interval_us: active.interval_us, hold_us: nextHold })
              }}
            />
          </div>

          {durationUs !== undefined && onExpandDuration && totalCount <= 2 && (
            <button
              type="button"
              className="rapid-expand-btn"
              onClick={() => onExpandDuration(expandTargetUs)}
            >
              拉长窗口至 {seconds(expandTargetUs)} s（{rapidTapCount(expandTargetUs, active)} 次）
            </button>
          )}
        </>
      ) : (
        <small className="muted">开启后将在当前操作窗口内按固定节拍高频点按，提升技能与连招判定容错。</small>
      )}
    </div>
  )
}

export function RapidTapPad({
  rapidTap,
  durationUs,
  disabled,
  compact,
  inline,
  label = '速点容错',
  onChange,
  onExpandDuration,
}: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || inline) return
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = 288
      const height = 316
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left))
      const top = rect.bottom + height + 8 > window.innerHeight
        ? Math.max(8, rect.top - height - 6)
        : rect.bottom + 6
      setPos({ left, top })
    }
    updatePos()
    const onPointerDown = (e: PointerEvent) => {
      if (popRef.current?.contains(e.target as Node) || triggerRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', updatePos)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', updatePos)
    }
  }, [open, inline])

  if (inline) {
    return (
      <div className="rapid-inline">
        <RapidTapControls
          rapidTap={rapidTap}
          durationUs={durationUs}
          onChange={onChange}
          onExpandDuration={onExpandDuration}
        />
      </div>
    )
  }

  const count = rapidTap && durationUs !== undefined ? rapidTapCount(durationUs, rapidTap) : null
  const intervalMs = rapidTap ? Math.round(rapidTap.interval_us / 1000) : null
  const holdMs = rapidTap ? Math.round(rapidTap.hold_us / 1000) : null
  const badgeText = rapidTap
    ? (count !== null ? `速点 ×${count} · ${intervalMs}ms` : `速点 · ${intervalMs}ms`)
    : (compact ? '速点' : '单次按住（点击设速点）')
  const titleText = rapidTap
    ? (durationUs !== undefined
      ? `窗口速点：${seconds(durationUs)} s 内 ${count} 次（周期 ${intervalMs} ms / 按住 ${holdMs} ms）`
      : `窗口速点：每 ${intervalMs} ms 点一次（按住 ${holdMs} ms）`)
    : '设置窗口速点容错（按住时间内高频连点）'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
        className={`rapid-trigger ${rapidTap ? 'has-rapid' : ''} ${compact ? 'compact' : ''}`}
        title={titleText}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
      >
        <MousePointerClick size={12} />
        <span>{badgeText}</span>
      </button>
      {open && createPortal(
        <div
          ref={popRef}
          className="rapid-popover"
          role="dialog"
          aria-label="速点容错设置"
          style={{ left: pos.left, top: pos.top }}
          onClick={e => e.stopPropagation()}
        >
          <div className="dir-pop-head">
            <span>窗口速点容错</span>
            <button type="button" className="dir-close" aria-label="关闭速点设置" onClick={() => setOpen(false)}>
              <X size={13} />
            </button>
          </div>
          <RapidTapControls
            rapidTap={rapidTap}
            durationUs={durationUs}
            onChange={onChange}
            onExpandDuration={onExpandDuration}
          />
        </div>,
        document.body,
      )}
    </>
  )
}
