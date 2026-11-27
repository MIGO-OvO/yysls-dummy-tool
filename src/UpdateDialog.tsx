import { useEffect, useRef, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { call } from './ipc'
import { Button, Field } from './ui'

export function UpdateDialog({ close, active, flushInput }: {
  close: () => void; active: boolean; flushInput: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [current, setCurrent] = useState('')
  const [token, setToken] = useState('')
  const [latest, setLatest] = useState<string | null>()
  const [busy, setBusy] = useState<'check' | 'install' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    dialog.current?.showModal()
    void getVersion().then(setCurrent).catch(() => {})
  }, [])

  async function check() {
    setBusy('check')
    setError('')
    setLatest(undefined)
    try {
      setLatest(await call<string | null>('check_update', { token: token.trim() }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  async function install() {
    setBusy('install')
    setError('')
    try {
      await flushInput()
      await call('install_update', { token: token.trim(), version: latest })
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
      <Field label="GitHub 只读令牌"><input type="password" autoFocus autoComplete="off" value={token} disabled={!!busy}
        onChange={e => { setToken(e.target.value); setLatest(undefined); setError('') }}
        onKeyDown={e => { if (e.key === 'Enter' && !busy && token.trim()) void check() }}/></Field>
      <p className="muted">令牌需有此仓库的 Contents 读取权限，关闭窗口后清除。</p>
      <div role="status">
        {busy === 'check' ? '正在检查 GitHub Release…' : busy === 'install' ? '正在下载并验证更新…'
          : latest === null ? '已是最新版本' : latest ? `发现 v${latest}。安装后将重新打开程序。` : null}
        {latest && active && !busy && <p>当前任务结束后即可安装。</p>}
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="row end">
        <Button disabled={!!busy} onClick={close}>关闭</Button>
        <Button primary={!latest} disabled={!!busy || !token.trim()} onClick={check}>检查更新</Button>
        {latest && <Button primary disabled={!!busy || active} onClick={install}>下载并安装</Button>}
      </div>
    </div>
  </dialog>
}
