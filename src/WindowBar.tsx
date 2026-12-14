import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { CloudDownload, Copy, Minus, PanelLeft, Square, X } from 'lucide-react'
import brandLogo from './assets/logo.png'
import type { Guard } from './ipc'

export function WindowBar({
  guard,
  onUpdate,
  updateVersion,
  sidebarCollapsed,
  onToggleSidebar,
  telemetry,
  children,
}: {
  guard: Guard
  onUpdate?: () => void
  updateVersion?: string | null
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
  telemetry?: ReactNode
  children?: ReactNode
}) {
  const current = useMemo(() => isTauri() ? getCurrentWindow() : null, [])
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    if (!current) return
    let mounted = true
    const refresh = () => guard(async () => {
      const state = await current.isMaximized()
      if (mounted) setMaximized(state)
    })
    refresh()
    window.addEventListener('resize', refresh)
    return () => { mounted = false; window.removeEventListener('resize', refresh) }
  }, [current, guard])

  const toggle = maximized ? '还原窗口' : '最大化'
  const onTitlebarMouseDown = (e: ReactMouseEvent<HTMLElement>) => {
    if (!current || e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (!target || target === e.currentTarget) return
    if (target.closest('button, input, select, textarea, a, option, [role="button"]')) return
    e.preventDefault()
    if (e.detail === 2) {
      guard(async () => {
        await current.toggleMaximize()
        setMaximized(await current.isMaximized())
      })
    } else {
      guard(() => current.startDragging())
    }
  }
  return <header className="window-titlebar" data-tauri-drag-region onMouseDown={onTitlebarMouseDown}>
    <div className="window-brand">
      {onToggleSidebar && (
        <button
          type="button"
          className={`sidebar-toggle-btn ${sidebarCollapsed ? '' : 'on'}`}
          aria-label="切换侧边栏"
          aria-pressed={!sidebarCollapsed}
          title="切换侧边栏 (Ctrl+\)"
          onClick={onToggleSidebar}
        >
          <PanelLeft size={16} strokeWidth={1.8} />
        </button>
      )}
      <span className="brand-logo" aria-hidden="true"><img src={brandLogo} alt="" /></span>
      <strong>砺衡</strong>
      <span className="brand-seal" aria-hidden="true">衡</span>
    </div>
    {children && <div className="window-nav">{children}</div>}
    {telemetry && <div className="window-telemetry">{telemetry}</div>}
    <div className="window-buttons">
      {current && onUpdate && <button type="button" className={`window-update ${updateVersion ? 'has-update' : ''}`}
        title={updateVersion ? `发现新版本 v${updateVersion}` : '软件更新'} aria-label="软件更新" onClick={onUpdate}>
        <CloudDownload size={16} />{updateVersion && <span className="update-dot" aria-hidden="true" />}
      </button>}
      <button type="button" title="最小化" aria-label="最小化" disabled={!current} onClick={() => guard(() => current?.minimize())}><Minus size={15} /></button>
      <button type="button" title={toggle} aria-label={toggle} disabled={!current} onClick={() => guard(async () => {
        if (!current) return
        await current.toggleMaximize()
        setMaximized(await current.isMaximized())
      })}>{maximized ? <Copy size={13} /> : <Square size={13} />}</button>
      <button type="button" className="window-close" title="关闭窗口" aria-label="关闭窗口" disabled={!current}
        onClick={() => guard(() => current?.close())}><X size={17} /></button>
    </div>
  </header>
}
