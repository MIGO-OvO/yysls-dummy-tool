import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { Activity, Camera, CircleDot, Crosshair, Flag, Radio } from 'lucide-react'
import { call } from './ipc'
import { seconds } from './timing'
import type { Telemetry } from './types'

const defaultTelemetry: Telemetry = {
  state: 'idle',
  active_kind: null,
  phase_state: null,
  elapsed_us: 0,
  total_us: 0,
  count: 0,
  current_label: null,
  step_index: 0,
  total_steps: 0,
  mark_count: 0,
  last_mark: null,
  armed_weapon: null,
  armed_project: null,
  target_title: null,
  controls: { record: 8, stop: 9, test_start: 10, test_stop: 11, test_mark: 7 },
}

export function HudApp() {
  const [telemetry, setTelemetry] = useState<Telemetry>(defaultTelemetry)
  const [countdownEnd, setCountdownEnd] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const [markFlashId, setMarkFlashId] = useState<string | null>(null)

  useEffect(() => {
    let disposed = false
    const sync = (payload: Telemetry) => {
      setTelemetry(payload)
      if (payload.state === 'record_countdown' || payload.state === 'play_countdown' || payload.state === 'capturing') {
        setClock(Date.now())
        setCountdownEnd(Date.now() + payload.elapsed_us / 1000)
      }
    }
    void call<Telemetry>('get_telemetry').then(t => { if (!disposed && t) sync(t) }).catch(() => {})
    const unlisten = listen<Telemetry>('telemetry', ({ payload }) => {
      if (!disposed) sync(payload)
    })
    return () => { disposed = true; void unlisten.then(stop => stop()) }
  }, [])

  const lastMarkId = telemetry.last_mark?.id
  useEffect(() => {
    if (telemetry.state !== 'playing' || !lastMarkId) {
      setMarkFlashId(null)
      return
    }
    setMarkFlashId(lastMarkId)
    const timer = window.setTimeout(() => setMarkFlashId(cur => cur === lastMarkId ? null : cur), 1800)
    return () => clearTimeout(timer)
  }, [telemetry.state, lastMarkId])

  const isCounting = telemetry.state === 'record_countdown' || telemetry.state === 'play_countdown' || telemetry.state === 'capturing'
  useEffect(() => {
    if (!isCounting) return
    const timer = window.setInterval(() => setClock(Date.now()), 100)
    return () => clearInterval(timer)
  }, [isCounting])

  const { state, elapsed_us, total_us, count, current_label, step_index, total_steps, mark_count, last_mark, armed_weapon, armed_project, controls } = telemetry
  const remainingSec = Math.max(0, (countdownEnd - clock) / 1000).toFixed(1)
  const progress = state === 'playing' && total_us > 0 ? Math.min(100, Math.max(0, 100 * elapsed_us / total_us)) : 0
  const markedFlash = state === 'playing' && Boolean(markFlashId && last_mark)

  let badgeText = '待命空闲'
  let detailText = `录制 F${controls.record} · 打桩 F${controls.test_start}`
  let hotkeyHint = `F${controls.record}/F${controls.test_start}`
  let Icon = Radio

  if (state === 'armed_record') {
    badgeText = `F${controls.record} 录制待命`
    detailText = `${armed_weapon ?? '当前武学'} 起手 · 切入游戏按 F${controls.record}`
    hotkeyHint = `F${controls.record}`
    Icon = CircleDot
  } else if (state === 'record_countdown') {
    badgeText = '录制倒计时'
    detailText = `${remainingSec} s 后开始采集`
    hotkeyHint = `F${controls.stop} 停止`
    Icon = CircleDot
  } else if (state === 'recording') {
    badgeText = '正在录制'
    detailText = `${seconds(elapsed_us)} s · ${count} 事件`
    hotkeyHint = `F${controls.stop} 停止`
    Icon = CircleDot
  } else if (state === 'armed_play') {
    badgeText = `F${controls.test_start} 打桩待命`
    detailText = `${armed_project ?? '当前轴'} · 按 F${controls.test_start} 启动`
    hotkeyHint = `F${controls.test_start}`
    Icon = Crosshair
  } else if (state === 'play_countdown') {
    badgeText = '打桩倒计时'
    detailText = `${remainingSec} s 后执行`
    hotkeyHint = `F${controls.test_stop} 中断`
    Icon = Activity
  } else if (state === 'playing') {
    if (markedFlash && last_mark) {
      badgeText = `已标记问题点 #${mark_count}`
      detailText = `${seconds(last_mark.at_us)} s · ${last_mark.step_label}`
      hotkeyHint = `F${controls.test_mark}标 / F${controls.test_stop}停`
      Icon = Flag
    } else {
      badgeText = current_label ? `打桩 · ${current_label}` : '正在打桩'
      detailText = `步骤 ${step_index}/${total_steps || 1} · ${seconds(elapsed_us)} s${mark_count > 0 ? ` · 问题点 ${mark_count}` : ''}`
      hotkeyHint = `F${controls.test_mark}标 / F${controls.test_stop}停`
      Icon = Activity
    }
  } else if (state === 'capturing') {
    badgeText = '结算截图中'
    detailText = `${remainingSec} s 后截取游戏结算…`
    hotkeyHint = `F${controls.test_stop}`
    Icon = Camera
  }

  return <div className={`hud-shell hud-${state}${markedFlash ? ' hud-marked' : ''}`}>
    <div className="hud-dot" aria-hidden="true" />
    <Icon size={15} className="hud-icon" />
    <div className="hud-copy">
      <strong>{badgeText}</strong>
      <small>{detailText}</small>
    </div>
    <kbd className="hud-kbd">{hotkeyHint}</kbd>
    {state === 'playing' && <div className="hud-progress" aria-hidden="true"><i style={{ width: `${progress}%` }} /></div>}
  </div>
}
