import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

export function Button({ icon, primary, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; primary?: boolean }) {
  return <button type="button" className={`button ${primary ? 'primary' : ''} ${className}`} {...rest}>{icon}{children}</button>
}
export function IconButton({ label, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <Button aria-label={label} title={label} className="icon-button" {...rest}>{children}</Button>
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}
export function NumberField({ label, value, onValue, min, max, step = 1, unit, disabled }: {
  label: string; value: number; onValue: (n: number) => void; min?: number; max?: number; step?: number; unit?: string; disabled?: boolean
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const exactMs = unit === 'ms' && step === 1
  const nudge = (direction: number) => {
    const next = Math.round((Number(draft || value) + direction) * 1000) / 1000
    if ((min == null || next >= min) && (max == null || next <= max)) onValue(next)
  }
  return <Field label={label}><div className={`number-wrap ${exactMs ? 'exact-ms' : ''}`}><input aria-label={label} type="number" min={min} max={max} step={exactMs ? 'any' : step}
    value={draft} disabled={disabled} onChange={e => setDraft(e.currentTarget.value)} onBlur={() => {
      if (draft !== '' && Number.isFinite(Number(draft)) && Number(draft) !== value) onValue(Number(draft))
      setDraft(String(value))
    }} onKeyDown={e => {
      if (e.key === 'Enter') e.currentTarget.blur()
      if (e.key === 'Escape') { e.stopPropagation(); setDraft(String(value)) }
      if (exactMs && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); nudge(e.key === 'ArrowUp' ? 1 : -1) }
    }} />
    {unit && <span>{unit}</span>}</div></Field>
}
export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div> }
export const fmt = (n: number | null | undefined) => n == null ? '—' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 }).format(n)
export const stamp = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
