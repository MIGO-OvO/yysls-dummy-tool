import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

export function Button({ icon, primary, accent, danger, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: ReactNode; primary?: boolean; accent?: boolean; danger?: boolean
}) {
  const tone = primary ? 'primary' : accent ? 'accent' : danger ? 'danger' : ''
  return <button type="button" className={`button ${tone} ${className}`} {...rest}>{icon}{children}</button>
}
export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <Button aria-label={label} title={label} className={`icon-button ${className}`} {...rest}>{children}</Button>
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}
export function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><span>{label}</span>{children}</div>
}
export function NumberField({ label, value, onValue, min, max, step, unit, disabled, compact, ariaLabel }: {
  label?: string; value: number; onValue: (n: number) => void; min?: number; max?: number; step?: number; unit?: string
  disabled?: boolean; compact?: boolean; ariaLabel?: string
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const increment = step ?? (unit === 's' ? 0.001 : 1)
  const nudge = (direction: number) => {
    const next = Math.round((Number(draft || value) + direction * increment) * 1e6) / 1e6
    if ((min == null || next >= min) && (max == null || next <= max)) {
      setDraft(String(next)); onValue(next)
    }
  }
  const input = <div className={`number-wrap ${compact ? 'compact' : ''}`}>
    <input aria-label={ariaLabel ?? label} type="number" min={min} max={max} step={increment}
      value={draft} disabled={disabled} onChange={e => setDraft(e.currentTarget.value)} onBlur={() => {
        if (draft !== '' && Number.isFinite(Number(draft)) && Number(draft) !== value) onValue(Number(draft))
        setDraft(String(value))
      }} onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') { e.stopPropagation(); setDraft(String(value)) }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); nudge(e.key === 'ArrowUp' ? 1 : -1) }
      }} />
    {unit && <span>{unit}</span>}
  </div>
  return label ? <Field label={label}>{input}</Field> : input
}
export function PromptDialog({ title, label, initialValue, confirmText = '确定', onCancel, onConfirm }: {
  title: string; label: string; initialValue: string; confirmText?: string
  onCancel: () => void; onConfirm: (value: string) => void
}) {
  const [value, setValue] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.select() }, [])
  const submit = () => {
    const trimmed = value.trim()
    if (trimmed) onConfirm(trimmed)
  }
  return <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onCancel() }}>
    <div className="dialog" role="dialog" aria-modal aria-label={title}>
      <div className="panel-title"><h2>{title}</h2></div>
      <div className="content">
        <Field label={label}>
          <input ref={inputRef} autoFocus value={value} onChange={e => setValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onCancel() }} />
        </Field>
        <div className="row end">
          <Button onClick={onCancel}>取消</Button>
          <Button primary disabled={!value.trim()} onClick={submit}>{confirmText}</Button>
        </div>
      </div>
    </div>
  </div>
}
export function ConfirmDialog({ title, message, confirmText = '确认删除', onCancel, onConfirm }: {
  title: string; message: string; confirmText?: string; onCancel: () => void; onConfirm: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onCancel() }}>
    <div className="dialog" role="dialog" aria-modal aria-label={title}>
      <div className="panel-title"><h2>{title}</h2></div>
      <div className="content">
        <p className="dialog-copy">{message}</p>
        <div className="row end">
          <Button onClick={onCancel}>取消</Button>
          <Button danger onClick={onConfirm}>{confirmText}</Button>
        </div>
      </div>
    </div>
  </div>
}
export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div> }
export const fmt = (n: number | null | undefined) => n == null ? '—' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 }).format(n)
export const stamp = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
