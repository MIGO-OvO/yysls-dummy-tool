import { useCallback, useEffect, useRef, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { call } from './ipc'
import { Button } from './ui'

export function UpdateDialog({ close, active, flushInput, initialLatest, onChecked }: {
  close: () => void; active: boolean; flushInput: () => Promise<void>
  initialLatest?: string | null; onChecked?: (version: string | null) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [current, setCurrent] = useState('')
  const [latest, setLatest] = useState<string | null | undefined>(initialLatest)
  const [busy, setBusy] = useState<'check' | 'install' | null>(null)
  const [error, setError] = useState('')
  const onCheckedRef = useRef(onChecked)
  onCheckedRef.current = onChecked

  const check = useCallback(async () => {
    setBusy('check')
    setError('')
    try {
      const next = await call<string | null>('check_update')
      setLatest(next)
      onCheckedRef.current?.(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }, [])

  useEffect(() => {
    dialog.current?.showModal()
    void getVersion().then(setCurrent).catch(() => {})
    void check()
  }, [check])

  async function install() {
    if (!latest) return
    setBusy('install')
    setError('')
    try {
      await flushInput()
      await call('install_update', { version: latest })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return <dialog ref={dialog} className="dialog update-dialog" aria-labelledby="update-title"
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <div className="panel-title"><h2 id="update-title">软件更新</h2></div>
    <div className="content">
      {current && <p>当前版本 v{current}</p>}
      <p className="muted">自动检查间隔：每 10 分钟一次，下载前会校验发行版签名。</p>
      <div role="status">
        {busy === 'check' ? '正在检查 GitHub Release…' : busy === 'install' ? '正在下载并验证更新…'
          : latest === null ? '已是最新版本' : latest ? `发现 v${latest}。安装后将重新打开程序。` : null}
        {latest && active && !busy && <p>当前任务结束后即可安装。</p>}
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="row end">
        <Button disabled={!!busy} onClick={close}>关闭</Button>
        <Button primary={!latest} disabled={!!busy} onClick={check}>检查更新</Button>
        {latest && <Button primary disabled={!!busy || active} onClick={install}>下载并安装</Button>}
      </div>
    </div>
  </dialog>
}
