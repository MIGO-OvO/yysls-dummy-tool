import { Fragment, useEffect, useState } from 'react'
import {
  ChevronDown, ChevronRight, CircleDot, Download, Gamepad2, Keyboard, Mouse, MousePointerClick, RotateCcw, Save,
  Split, Square, Swords, Trash2, Upload, Wand2, XCircle,
} from 'lucide-react'
import { call, download, type Guard } from './ipc'
import { common, keyLabel } from './keys'
import { estimateMashRapidTap, fromSeconds, seconds, supportsRapidTap, toSeconds, us } from './timing'
import type {
  Controls, MashKeep, MovementMode, Project, RecordedOp, RecordingAnalyzeOptions,
  RecordingPreview, RecordSummary,
} from './types'
import { Button, ConfirmDialog, Empty, Field, FieldGroup, IconButton, NumberField, PromptDialog, stamp } from './ui'
import { DirectionPad } from './DirectionPad'
import { RapidTapPad } from './RapidTapPad'
import { useSavedState } from './workspace'

interface Props {
  records: RecordSummary[]
  chosen: string
  choose: (id: string) => void
  preview: RecordingPreview | null
  delay: number
  setDelay: (n: number) => void
  motion: boolean
  setMotion: (b: boolean) => void
  movementMode: MovementMode
  setMovementMode: (m: MovementMode) => void
  start: () => void
  arm: () => void
  disarm: () => void
  stop: () => void
  armedWeapon: string | null
  running: boolean
  active: boolean
  controls: Controls
  convert: (id: string, from: number, to: number, ops?: RecordedOp[]) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  importRaw: () => void
  guard: Guard
  project: Project
  startingWeapon: number
  setStartingWeapon: (slot: number) => void
  notify: (msg: string, error?: boolean) => void
}

const moveModeLabels: Record<MovementMode, string> = {
  off: '不录移动',
  attach: '吸附方向',
  full: '独立移动行',
}

export function RecordingStudio({
  records, chosen, choose, preview, delay, setDelay, motion, setMotion, movementMode, setMovementMode,
  start, arm, disarm, stop, armedWeapon, running, active, controls, convert, rename, remove,
  importRaw, guard, project, startingWeapon, setStartingWeapon, notify,
}: Props) {
  const current = records.find(r => r.id === chosen)
  const [from, setFrom] = useSavedState(`trim-from:${chosen}`, 0)
  const [to, setTo] = useSavedState(`trim-to:${chosen}`, current?.duration_us ?? 0)
  const [renaming, setRenaming] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [subTab, setSubTab] = useSavedState<'ops' | 'raw'>('recording-subtab', 'ops')
  const [rawFilter, setRawFilter] = useSavedState<'nomove' | 'all' | 'keys' | 'switch'>('recording-raw-filter', 'nomove')
  const [expandedBurst, setExpandedBurst] = useState<string | null>(null)
  const [ops, setOps] = useState<RecordedOp[]>([])
  const [options, setOptions] = useState<RecordingAnalyzeOptions>({
    mash_window_us: 220_000,
    mash_keep: 'last',
    merge_light: false,
    charge_threshold_us: 200_000,
    movement_mode: 'attach',
  })
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!dirty || !current) return
    const recordingId = current.id
    const timer = window.setTimeout(() => {
      void call('save_recording_edits', { id: recordingId, edits: { options, ops } })
        .then(() => setDirty(false))
        .catch(() => {})
    }, 800)
    return () => clearTimeout(timer)
  }, [dirty, current, options, ops])

  useEffect(() => {
    if (!preview) { setOps([]); setDirty(false); return }
    if (preview.edits) {
      setOptions(preview.edits.options)
      setOps(preview.edits.ops)
      setDirty(false)
    } else if (preview.default_ops && preview.default_options) {
      setOptions(preview.default_options)
      setOps(preview.default_ops)
      setDirty(false)
    }
    setExpandedBurst(null)
  }, [preview])

  const session = preview?.recording
  const totalUs = Math.max(1, current?.duration_us ?? 1)
  const clampedFrom = Math.max(0, Math.min(from, totalUs))
  const clampedTo = Math.max(clampedFrom, Math.min(to || totalUs, totalUs))
  const moveCount = session ? session.raw.filter(a => a.op === 'move').length : 0
  const effectiveFilter = rawFilter === 'nomove' && moveCount === 0 ? 'all' : rawFilter
  const filteredRows = session ? session.raw.map((a, i) => ({ a, info: preview?.trace[i] })).filter(({ a, info }) => {
    if (effectiveFilter === 'nomove') return a.op !== 'move'
    if (effectiveFilter === 'keys') return a.op === 'down' || a.op === 'wheel'
    if (effectiveFilter === 'switch') return Boolean(info?.switches)
    return true
  }) : []
  const keyTicks = session ? session.raw.filter(a => a.op === 'down' || a.op === 'wheel').slice(0, 80) : []

  const reanalyze = (nextOpts: RecordingAnalyzeOptions) => {
    setOptions(nextOpts)
    if (!current) return
    guard(async () => {
      const nextOps = await call<RecordedOp[]>('analyze_recording_ops', { id: current.id, options: nextOpts })
      setOps(nextOps)
      setDirty(true)
    })
  }

  const saveEdits = () => {
    if (!current) return
    guard(async () => {
      await call('save_recording_edits', { id: current.id, edits: { options, ops } })
      setDirty(false)
      notify('录制精修已保存')
    })
  }

  const resetEdits = () => {
    if (!current) return
    guard(async () => {
      const res = await call<{ options: RecordingAnalyzeOptions; ops: RecordedOp[] }>('reset_recording_edits', { id: current.id })
      setOptions(res.options)
      setOps(res.ops)
      setDirty(false)
      notify('已重置为智能识别结果')
    })
  }

  const updateOp = (opId: string, updater: (op: RecordedOp) => RecordedOp) => {
    setOps(old => old.map(o => o.id === opId ? updater(o) : o))
    setDirty(true)
  }

  const splitBurst = (opId: string) => {
    setOps(old => {
      const idx = old.findIndex(o => o.id === opId)
      if (idx === -1) return old
      const target = old[idx]
      if (!target.mash_burst || target.mash_burst.length <= 1) return old
      const expanded: RecordedOp[] = target.mash_burst.map((tap, i) => ({
        ...target,
        id: `${target.id}-tap-${i}`,
        start_us: tap.start_us,
        duration_us: tap.duration_us,
        down_order: tap.down_order,
        up_order: tap.up_order,
        repaired: Boolean(tap.repaired),
        direction: tap.direction ?? target.direction,
        rapid_tap: undefined,
        mash_burst: [],
        selected_tap: 0,
      }))
      return [...old.slice(0, idx), ...expanded, ...old.slice(idx + 1)]
    })
    setExpandedBurst(null)
    setDirty(true)
  }

  const deletingTarget = records.find(r => r.id === deletingId)

  return <div className="recording-studio">
    <section className="panel content-panel record-launch">
      <div className="panel-title">
        <CircleDot size={16} /><h2>手打录制发射台</h2>
        <span className="spacer" />
        <kbd>F{controls.record} 启停 · F{controls.stop} 停止</kbd>
      </div>
      <div className="launch-grid">
        <Field label="本次起手武学">
          <select aria-label="本次起手武学" disabled={running} value={startingWeapon} onChange={e => setStartingWeapon(Number(e.target.value))}>
            {project.build.weapons.map((w, i) => <option key={i} value={i}>{w}</option>)}
          </select>
        </Field>
        <NumberField label="倒计时" unit="s" min={0} max={60} value={delay / 1000} onValue={n => setDelay(us(n))} />
        <FieldGroup label="WASD 移动录制开关">
          <div className="segment" role="group" aria-label="移动录制模式">
            {(['off', 'attach', 'full'] as MovementMode[]).map(m => (
              <button
                key={m}
                type="button"
                className={movementMode === m ? 'on' : ''}
                title={m === 'off' ? '不采集 WASD，避免走位污染输出轴' : m === 'attach' ? '不生成独立移动行，但按住 WASD 放招时自动吸附为该招式的同时方向' : '完整录为独立移动行'}
                onClick={() => setMovementMode(m)}
              >
                {moveModeLabels[m]}
              </button>
            ))}
          </div>
        </FieldGroup>
        <label className="check launch-check">
          <input type="checkbox" checked={motion} onChange={e => setMotion(e.target.checked)} />
          同时录制鼠标视角
        </label>
        <div className="row launch-actions">
          <Button disabled={active} onClick={arm}>{armedWeapon ? '更新热键录制' : `准备 F${controls.record} 录制`}</Button>
          {armedWeapon && !running && <Button icon={<XCircle size={14} />} onClick={disarm}>取消待命</Button>}
          <Button primary disabled={active && !running} onClick={running ? stop : start}>
            {running ? '停止录制' : '倒计时录制'}
          </Button>
        </div>
      </div>
    </section>

    <div className="record-split">
      <aside className="panel content-panel record-lib">
        <div className="panel-title">
          <Keyboard size={15} /><h2>录制库</h2><span className="sub-count">{records.length}</span>
          <span className="spacer" />
          <Button icon={<Upload size={13} />} onClick={importRaw}>导入</Button>
        </div>
        <div className="content list record-list">
          {!records.length && <Empty>暂无录制记录</Empty>}
          {records.map(r => (
            <div key={r.id} className={`lib-item ${r.id === chosen ? 'on' : ''}`}>
              <button type="button" className="lib-select" onClick={() => choose(r.id)}>
                <b>{r.name}</b>
                <small>{r.build} · {seconds(r.duration_us)} s · {r.count} 事件</small>
              </button>
              <IconButton label={`删除录制 ${r.name}`} onClick={() => setDeletingId(r.id)}>
                <Trash2 size={13} />
              </IconButton>
            </div>
          ))}
        </div>
      </aside>

      <section className="panel content-panel record-refine">
        <div className="panel-title">
          <Gamepad2 size={16} /><h2>智能识别与单步精修</h2>
          <span className="spacer" />
          {current && preview && session && <>
            <Button onClick={() => setRenaming(true)}>重命名</Button>
            <Button icon={<Download size={13} />} onClick={() => guard(async () => download(current.name + '.json', JSON.stringify({ ...session, name: current.name }, null, 2)))}>导出</Button>
            <Button primary onClick={() => convert(current.id, clampedFrom, clampedTo, ops)}>生成可编辑轴</Button>
          </>}
        </div>

        {current && preview && session ? <div className="content refine-body">
          <div className="refine-meta">
            <div>
              <h3>{current.name}</h3>
              <p className="muted">{stamp(current.created_at)} · {current.reason} · {seconds(current.duration_us)} s · {session.project.build.weapons[session.project.rotation.starting_weapon]} 起手</p>
            </div>
            {current.truncated.length > 0 && <span className="warn-pill">截断键：{current.truncated.map(keyLabel).join('、')}</span>}
          </div>

          <div className="trim-box">
            <div className="between">
              <span className="muted">可视化裁剪区间</span>
              <code className="trim-span">{seconds(clampedFrom)} s — {seconds(clampedTo)} s（有效 {seconds(Math.max(0, clampedTo - clampedFrom))} s）</code>
            </div>
            <div className="trim-track" aria-hidden="true">
              <div className="trim-window" style={{ left: `${100 * clampedFrom / totalUs}%`, width: `${Math.max(0.5, 100 * (clampedTo - clampedFrom) / totalUs)}%` }} />
              {keyTicks.map(t => <i key={t.order} className="trim-tick" style={{ left: `${100 * t.at_us / totalUs}%` }} />)}
            </div>
            <div className="trim-sliders">
              <input type="range" aria-label="拖动裁剪起点" min={0} max={totalUs} step={10_000} value={clampedFrom}
                onChange={e => setFrom(Math.min(Number(e.target.value), clampedTo))} />
              <input type="range" aria-label="拖动裁剪终点" min={0} max={totalUs} step={10_000} value={clampedTo}
                onChange={e => setTo(Math.max(Number(e.target.value), clampedFrom))} />
            </div>
            <div className="form-grid">
              <NumberField label="裁剪起点" unit="s" value={toSeconds(clampedFrom)} min={0} onValue={n => setFrom(fromSeconds(n))} />
              <NumberField label="裁剪终点" unit="s" value={toSeconds(clampedTo)} min={0} onValue={n => setTo(fromSeconds(n))} />
            </div>
          </div>

          <div className="recognize-bar">
            <div className="recognize-fields">
              <Field label="移动识别">
                <select aria-label="识别移动方式" value={options.movement_mode} onChange={e => reanalyze({ ...options, movement_mode: e.target.value as MovementMode })}>
                  <option value="off">剔除移动</option>
                  <option value="attach">吸附为招式方向</option>
                  <option value="full">保留独立移动行</option>
                </select>
              </Field>
              <NumberField label="连点合并窗口" unit="s" min={0} max={1} step={0.01}
                value={toSeconds(options.mash_window_us)}
                onValue={v => reanalyze({ ...options, mash_window_us: fromSeconds(v) })} />
              <Field label="连点保留基准">
                <select aria-label="连点保留基准" value={options.mash_keep} onChange={e => reanalyze({ ...options, mash_keep: e.target.value as MashKeep })}>
                  <option value="last">末次触发（推荐）</option>
                  <option value="first">首次触发</option>
                </select>
              </Field>
              <NumberField label="蓄力识别阈值" unit="s" min={0.05} max={2} step={0.01}
                value={toSeconds(options.charge_threshold_us)}
                onValue={v => reanalyze({ ...options, charge_threshold_us: fromSeconds(v) })} />
            </div>
            <div className="between">
              <label className="check">
                <input type="checkbox" checked={options.merge_light} onChange={e => reanalyze({ ...options, merge_light: e.target.checked })} />
                折叠普攻连点（默认不吞并轻击连段）
              </label>
              <div className="row">
                <Button icon={<Wand2 size={13} />} onClick={() => reanalyze(options)}>重新识别</Button>
                <Button icon={<RotateCcw size={13} />} onClick={resetEdits}>重置修改</Button>
                <Button accent icon={<Save size={13} />} disabled={!dirty} onClick={saveEdits}>
                  {dirty ? '保存精修*' : '已保存'}
                </Button>
              </div>
            </div>
          </div>

          <div className="between">
            <div className="segment sub-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={subTab === 'ops'} className={subTab === 'ops' ? 'on' : ''} onClick={() => setSubTab('ops')}>
                语义操作列表 ({ops.filter(o => o.enabled).length}/{ops.length})
              </button>
              <button type="button" role="tab" aria-selected={subTab === 'raw'} className={subTab === 'raw' ? 'on' : ''} onClick={() => setSubTab('raw')}>
                原始原子事件 ({session.raw.length})
              </button>
            </div>
            {subTab === 'raw' && (
              <div className="filter-pills" role="group" aria-label="事件表筛选">
                <button type="button" className={effectiveFilter === 'all' ? 'on' : ''} onClick={() => setRawFilter('all')}>全部 ({session.raw.length})</button>
                {moveCount > 0 && <button type="button" className={effectiveFilter === 'nomove' ? 'on' : ''} onClick={() => setRawFilter('nomove')}>隐藏视角 ({moveCount})</button>}
                <button type="button" className={effectiveFilter === 'keys' ? 'on' : ''} onClick={() => setRawFilter('keys')}>仅看按键</button>
                <button type="button" className={effectiveFilter === 'switch' ? 'on' : ''} onClick={() => setRawFilter('switch')}>仅看换武</button>
              </div>
            )}
          </div>

          {subTab === 'ops' ? (
            <div className="table-scroll ops-table">
              <table>
                <thead>
                  <tr>
                    <th>启用</th>
                    <th>时刻 (s)</th>
                    <th>操作招式</th>
                    <th>时长 (s)</th>
                    <th>同时方向</th>
                    <th>连点 / 状态</th>
                  </tr>
                </thead>
                <tbody>
                  {ops.map(op => {
                    const burstCount = op.mash_burst?.length ?? 0
                    const isExpanded = expandedBurst === op.id
                    const wSlot = op.weapon ?? session.project.rotation.starting_weapon
                    const wLabels = session.project.build.labels[wSlot] ?? {}
                    const inTrim = op.start_us >= clampedFrom && op.start_us <= clampedTo
                    return <Fragment key={op.id}>
                      <tr className={`${!op.enabled ? 'op-disabled' : ''} ${!inTrim ? 'op-outside' : ''}`}>
                        <td>
                          <input type="checkbox" aria-label={`启用 ${op.label}`} checked={op.enabled}
                            onChange={e => updateOp(op.id, o => ({ ...o, enabled: e.target.checked }))} />
                        </td>
                        <td>
                          <NumberField compact ariaLabel={`${op.label} 触发时刻`} unit="s" min={0} value={toSeconds(op.start_us)}
                            onValue={v => updateOp(op.id, o => ({ ...o, start_us: fromSeconds(v) }))} />
                        </td>
                        <td>
                          <select
                            aria-label={`${op.label} 识别招式`}
                            value={op.action}
                            onChange={e => {
                              const act = e.target.value
                              const nextLabel = wLabels[act] || common[act] || (act || op.label)
                              const trigger = session.project.keymap.bindings[act]?.at(-1)
                              updateOp(op.id, o => ({
                                ...o,
                                action: act,
                                label: nextLabel,
                                kind: act ? 'action' : 'combo',
                                rapid_tap: trigger?.startsWith('Wheel') ? undefined : o.rapid_tap,
                              }))
                            }}
                          >
                            {!op.action && <option value="">{op.label}（原始事件）</option>}
                            {Object.keys(session.project.keymap.bindings).map(k => (
                              <option key={k} value={k}>{wLabels[k] ? `${wLabels[k]} (${common[k] ?? k})` : (common[k] ?? k)}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <NumberField compact ariaLabel={`${op.label} 按住时长`} unit="s" min={0} value={toSeconds(op.duration_us)}
                            onValue={v => updateOp(op.id, o => ({ ...o, duration_us: fromSeconds(v) }))} />
                        </td>
                        <td>
                          <DirectionPad
                            compact
                            keymap={session.project.keymap}
                            direction={op.direction}
                            dirLeadUs={op.dir_lead_us}
                            label={`${op.label} 方向`}
                            onChange={(direction, dir_lead_us) => updateOp(op.id, o => ({ ...o, direction, dir_lead_us }))}
                          />
                        </td>
                        <td>
                          <div className="op-meta-cell">
                            {supportsRapidTap(op, session.project.keymap) && (
                              <RapidTapPad
                                compact
                                rapidTap={op.rapid_tap}
                                durationUs={op.duration_us}
                                label={`${op.label} 速点`}
                                onChange={rapid_tap => updateOp(op.id, o => ({ ...o, rapid_tap }))}
                                onExpandDuration={dur => updateOp(op.id, o => ({
                                  ...o,
                                  duration_us: dur,
                                  atoms: o.atoms.map((a, idx, all) => idx === all.length - 1 && a.op === 'up' ? { ...a, at_us: dur } : a),
                                }))}
                              />
                            )}
                            {burstCount > 1 && (
                              <button
                                type="button"
                                className={`mash-pill ${isExpanded ? 'on' : ''}`}
                                onClick={() => setExpandedBurst(isExpanded ? null : op.id)}
                              >
                                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                连点 ×{burstCount} · 第 {op.selected_tap + 1} 下
                              </button>
                            )}
                            {op.repaired && <span className="tag-repaired">补松开</span>}
                            {!inTrim && <span className="tag-muted">裁剪外</span>}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && op.mash_burst && (
                        <tr className="mash-drawer-row">
                          <td colSpan={6}>
                            <div className="mash-drawer">
                              <div className="between">
                                <span>点选要采用的触发时刻（本次连点共 {burstCount} 次敲击）：</span>
                                <div className="row">
                                  <Button
                                    accent
                                    icon={<MousePointerClick size={12} />}
                                    onClick={() => {
                                      const burst = op.mash_burst ?? []
                                      if (burst.length < 2) return
                                      const first = burst[0]
                                      const last = burst[burst.length - 1]
                                      const windowDur = Math.max(first.duration_us, (last.start_us + last.duration_us) - first.start_us)
                                      const rapid_tap = estimateMashRapidTap(burst)
                                      updateOp(op.id, o => ({
                                        ...o,
                                        start_us: first.start_us,
                                        duration_us: windowDur,
                                        down_order: first.down_order,
                                        up_order: last.up_order,
                                        repaired: Boolean(first.repaired || last.repaired),
                                        rapid_tap,
                                        atoms: o.atoms.map((a, idx, all) =>
                                          idx === all.length - 1 && a.op === 'up'
                                            ? { ...a, at_us: windowDur, repaired: Boolean(last.repaired) }
                                            : a,
                                        ),
                                        mash_burst: [],
                                        selected_tap: 0,
                                      }))
                                      setExpandedBurst(null)
                                    }}
                                  >
                                    转为速点窗口
                                  </Button>
                                  <Button icon={<Split size={12} />} onClick={() => splitBurst(op.id)}>拆分为独立操作</Button>
                                </div>
                              </div>
                              <div className="mash-taps">
                                {op.mash_burst.map((tap, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    className={`mash-tap ${op.selected_tap === idx ? 'on' : ''}`}
                                    onClick={() => updateOp(op.id, o => ({
                                      ...o,
                                      selected_tap: idx,
                                      start_us: tap.start_us,
                                      duration_us: tap.duration_us,
                                      down_order: tap.down_order,
                                      up_order: tap.up_order,
                                      repaired: Boolean(tap.repaired),
                                      direction: tap.direction ?? o.direction,
                                    }))}
                                  >
                                    <b>第 {idx + 1} 下</b>
                                    <code>@{seconds(tap.start_us)}s · {seconds(tap.duration_us)}s</code>
                                  </button>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  })}
                </tbody>
              </table>
              {!ops.length && <Empty>当前识别条件下没有操作，可调整移动模式或查看原始原子事件。</Empty>}
            </div>
          ) : (
            <div className="table-scroll raw">
              <table>
                <thead><tr><th>时刻 s</th><th>输入</th><th>键位</th><th>当前武学</th><th>备注</th></tr></thead>
                <tbody>
                  {filteredRows.slice(0, 300).map(({ a, info }) => (
                    <tr key={a.order}>
                      <td title={`顺位 ${a.order}`}>{seconds(a.at_us)}</td>
                      <td>{{ down: '按下', up: '松开', move: '视角移动', wheel: '滚轮' }[a.op]}</td>
                      <td>{a.op === 'move' ? '鼠标' : keyLabel(a.code)}</td>
                      <td className={info?.switches ? 'weapon-change' : ''}>{info && session.project.build.weapons[info.after]}</td>
                      <td>{a.repeat ? '系统重复' : info?.switches ? `换武 ×${info.switches}` : a.op === 'move' ? `${a.dx}, ${a.dy}` : a.op === 'wheel' ? a.value : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div> : <Empty>在左侧选择一条录制记录以预览与精修</Empty>}
      </section>
    </div>

    {renaming && current && <PromptDialog
      title="重命名录制"
      label="录制名称"
      initialValue={current.name}
      onCancel={() => setRenaming(false)}
      onConfirm={name => { rename(current.id, name); setRenaming(false) }}
    />}
    {deletingTarget && <ConfirmDialog
      title="删除录制记录"
      message={`确定永久删除「${deletingTarget.name}」及其精修记录吗？此操作不可撤销。`}
      onCancel={() => setDeletingId(null)}
      onConfirm={() => { remove(deletingTarget.id); setDeletingId(null) }}
    />}
  </div>
}
