import type { ReactNode } from 'react'
import { Activity, Camera, CircleDot, Crosshair, Flag, Keyboard, Monitor, Radio, Square, XCircle } from 'lucide-react'
import { seconds } from './timing'
import type { HudAnchor, HudConfig, Telemetry } from './types'
import { Button } from './ui'

interface Props {
  telemetry: Telemetry
  countdownSec: number
  targetUI: ReactNode
  hud: HudConfig
  hotkeyPlayEnabled: boolean
  onToggleHud: (next: HudConfig) => void
  onStop: () => void
  onMark: () => void
  onDisarmRecord: () => void
  onDisarmPlay: () => void
  onEnablePlay: () => void
}

const anchorLabels: Record<HudAnchor, string> = {
  'top-right': '右上角',
  'top-left': '左上角',
  'top-center': '正上方',
  'bottom-right': '右下角',
}

export function TelemetryBar({
  telemetry,
  countdownSec,
  targetUI,
  hud,
  hotkeyPlayEnabled,
  onToggleHud,
  onStop,
  onMark,
  onDisarmRecord,
  onDisarmPlay,
  onEnablePlay,
}: Props) {
  const { state, elapsed_us, total_us, count, current_label, step_index, total_steps, mark_count, armed_weapon, armed_project, target_title, controls } = telemetry
  const isArmed = state === 'armed_record' || state === 'armed_play'
  const isBusy = state === 'record_countdown' || state === 'recording' || state === 'play_countdown' || state === 'playing' || state === 'capturing'
  const progress = state === 'playing' && total_us > 0 ? Math.min(100, Math.max(0, 100 * elapsed_us / total_us)) : 0

  let title = '工作台空闲就绪'
  let detail = target_title ? `目标：${target_title}` : '请选择游戏窗口以准备录制或打桩'
  let Icon = Radio

  if (state === 'armed_record') {
    title = `F${controls.record} 录制待命`
    detail = `${armed_weapon ?? '武学'} 起手 · 切到「${target_title ?? '游戏窗口'}」按 F${controls.record}`
    Icon = CircleDot
  } else if (state === 'record_countdown') {
    title = '录制倒计时'
    detail = `${countdownSec.toFixed(1)} s 后采集 · 请切入目标窗口`
    Icon = CircleDot
  } else if (state === 'recording') {
    title = '正在手打录制'
    detail = `${seconds(elapsed_us)} s · ${count} 事件 · F${controls.stop} 结束`
    Icon = CircleDot
  } else if (state === 'armed_play') {
    title = `F${controls.test_start} 打桩待命`
    detail = `${armed_project ?? '当前轴'} · 切到「${target_title ?? '游戏窗口'}」按 F${controls.test_start}`
    Icon = Crosshair
  } else if (state === 'play_countdown') {
    title = '打桩倒计时'
    detail = `${countdownSec.toFixed(1)} s 后回放 · 请切入目标窗口`
    Icon = Activity
  } else if (state === 'playing') {
    title = current_label ? `正在打桩 · ${current_label}` : '正在执行打桩'
    detail = `${step_index}/${total_steps || 1} 步 · ${seconds(elapsed_us)} / ${seconds(total_us)} s · ${count} 事件${mark_count > 0 ? ` · ${mark_count} 问题` : ''}`
    Icon = Activity
  } else if (state === 'capturing') {
    title = '正在自动截取结算'
    detail = `${countdownSec.toFixed(1)} s 后截取窗口并识别伤害`
    Icon = Camera
  }

  return <section className={`telemetry-bar telemetry-lcd-capsule state-${state}`} aria-label="运行状态遥测舱" role="status">
    <div className="telemetry-main">
      <span className="telemetry-lamp" aria-hidden="true" />
      <Icon size={14} className="telemetry-icon" />
      <div className="telemetry-copy">
        <strong>{title}</strong>
        <span title={detail}>{detail}</span>
      </div>
      {state === 'playing' && <div className="telemetry-meter" aria-hidden="true">
        <i style={{ width: `${progress}%` }} />
      </div>}
      {isArmed && <Button icon={<XCircle size={12} />} onClick={state === 'armed_record' ? onDisarmRecord : onDisarmPlay}>
        {state === 'armed_record' ? '取消待命' : '暂停监听'}
      </Button>}
      {state === 'idle' && !hotkeyPlayEnabled && <Button icon={<Keyboard size={12} />} onClick={onEnablePlay}>
        开启 F{controls.test_start} 监听
      </Button>}
      {state === 'playing' && <Button accent icon={<Flag size={12} />} onClick={onMark}>
        标问题 · F{controls.test_mark}{mark_count > 0 ? ` (${mark_count})` : ''}
      </Button>}
      {isBusy && <Button danger icon={<Square size={12} />} onClick={onStop}>
        停止 · F{state === 'play_countdown' || state === 'playing' || state === 'capturing' ? controls.test_stop : controls.stop}
      </Button>}
    </div>
    <span className="lcd-divider" aria-hidden="true" />
    <div className="telemetry-controls">
      <div className="telemetry-target">{targetUI}</div>
      <div className="hud-toggle-group">
        <button
          type="button"
          className={`hud-switch ${hud.enabled ? 'on' : ''}`}
          aria-pressed={hud.enabled}
          title="在游戏画面上置顶显示迷你穿透状态条（不抢焦点、不被截图捕获）"
          onClick={() => onToggleHud({ ...hud, enabled: !hud.enabled })}
        >
          <Monitor size={13} />
          <span>游戏悬浮窗 {hud.enabled ? '已开' : '关闭'}</span>
        </button>
        {hud.enabled && <select
          aria-label="悬浮窗位置"
          className="hud-anchor-select"
          value={hud.anchor}
          onChange={e => onToggleHud({ ...hud, anchor: e.target.value as HudAnchor })}
        >
          {(Object.keys(anchorLabels) as HudAnchor[]).map(k => <option key={k} value={k}>{anchorLabels[k]}</option>)}
        </select>}
      </div>
    </div>
  </section>
}
