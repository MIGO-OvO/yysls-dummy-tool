import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Compass, X } from 'lucide-react'
import { DIRECTION_CELLS, directionBadge, directionKey } from './keys'
import type { Keymap } from './types'
import { NumberField } from './ui'

interface Props {
  direction?: string[]
  dirLeadUs?: number
  keymap?: Keymap
  disabled?: boolean
  compact?: boolean
  label?: string
  onChange: (direction: string[], dirLeadUs?: number) => void
}

export function DirectionPad({ direction, dirLeadUs, keymap, disabled, compact, label = '同时方向', onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const badge = directionBadge(direction, keymap)
  const currentKey = directionKey(direction)
  const leadMs = Math.round((dirLeadUs ?? 20_000) / 1000)

  useEffect(() => {
    if (!open) return
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = 236
      const height = 278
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
  }, [open])

  return <>
    <button
      ref={triggerRef}
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-expanded={open}
      className={`dir-trigger ${badge ? 'has-dir' : ''} ${compact ? 'compact' : ''}`}
      title={badge ? `同时方向：${badge.label}（提前 ${leadMs} ms）` : '设置同时方向输入（如 W+A 斜放）'}
      onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
    >
      <Compass size={12} />
      <span>{badge ? badge.label : compact ? '方向' : '未设同时方向'}</span>
    </button>
    {open && createPortal(<div ref={popRef} className="dir-popover" role="dialog" aria-label="8向同时方向盘"
      style={{ left: pos.left, top: pos.top }} onClick={e => e.stopPropagation()}>
      <div className="dir-pop-head">
        <span>同时方向（支持斜向）</span>
        <button type="button" className="dir-close" aria-label="关闭方向盘" onClick={() => setOpen(false)}><X size={13} /></button>
      </div>
      <div className="dir-grid">
        {DIRECTION_CELLS.map(cell => {
          const cellKey = directionKey(cell.actions)
          const active = currentKey === cellKey
          const cellBadge = directionBadge(cell.actions, keymap)
          return <button
            key={cell.id}
            type="button"
            className={`dir-cell ${active ? 'on' : ''} ${cell.actions.length === 0 ? 'clear' : ''}`}
            aria-label={cell.actions.length ? `方向 ${cellBadge?.keys ?? cell.label}` : '清除方向'}
            onClick={() => {
              onChange(cell.actions, cell.actions.length ? (dirLeadUs ?? 20_000) : undefined)
              if (cell.actions.length === 0) setOpen(false)
            }}
          >
            <strong>{cell.arrow}</strong>
            <small>{cellBadge ? cellBadge.keys : '无'}</small>
          </button>
        })}
      </div>
      <div className="dir-lead">
        <NumberField
          label="方向预按提前量"
          unit="ms"
          min={0}
          max={200}
          step={5}
          value={leadMs}
          onValue={ms => onChange(direction ?? [], Math.round(ms * 1000))}
        />
        <small className="muted">回放时先于技能按下方向键，防止斜放失败。</small>
      </div>
    </div>, document.body)}
  </>
}
