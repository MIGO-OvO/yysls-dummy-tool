import { useEffect, useState } from 'react'
import { Download, Gamepad2, Keyboard, Mouse, Plus, RefreshCw, Settings2, Swords, Upload } from 'lucide-react'
import { call, download, pick, type Guard } from './ipc'
import { chordLabel, common, keyCode, keyboardCode, keyLabel, keymapPresets, recordingDefaults } from './keys'
import { fromSeconds, toSeconds, id, seconds, us } from './timing'
import type { Controls, Keymap, KeymapConfig, Project, RecordingPreview, RecordSummary, Target } from './types'
import { Button, Empty, Field, IconButton, NumberField, PromptDialog, stamp } from './ui'
import { useSavedState } from './workspace'

export function WindowField({ targets, target, onChange, refresh }: {
  targets: Target[]; target: Target | undefined; onChange: (target: Target | undefined) => void; refresh: () => void
}) {
  return <div className="window-field"><Field label="目标窗口"><select aria-label="目标窗口" value={target?.hwnd ?? ''}
    onChange={e => onChange(targets.find(t => t.hwnd === Number(e.target.value)))}>
    <option value="">自动匹配游戏窗口</option>
    {targets.map(w => <option value={w.hwnd} key={w.hwnd}>{w.title} · {w.pid}</option>)}
  </select></Field><IconButton label="刷新窗口" onClick={refresh}><RefreshCw size={15} /></IconButton></div>
}

export function Configuration({ project, commit, setKeymap, controls, saveControls, controlsPending, controlError, busy, guard }: {
  project: Project; commit: (p: Project) => void; controls: Controls; saveControls: (c: Controls) => void; guard: Guard
  setKeymap: (config: KeymapConfig) => void
  controlsPending: boolean; controlError: string; busy: boolean
}) {
  const schemes = project.keymap_profiles ?? { active: '', inactive: {} }
  const activePreset = schemes.active || keymapPresets.find(preset => preset.name === project.keymap.name)?.name
  const [input, setInput] = useState<string | null>(null)
  const [chord, setChord] = useState<string[]>([])
  const [deriveOpen, setDeriveOpen] = useState(false)
  const [slot, setSlot] = useSavedState(`action-id:${project.id}`, '')
  const [extra, setExtra] = useState(project.keymap.extra.map(keyLabel).join(', '))
  const bindings = { ...recordingDefaults, ...project.keymap.bindings }
  const actions = [...new Set([...Object.keys(common).filter(action => action in bindings), ...Object.keys(bindings)])]
  useEffect(() => { setExtra(project.keymap.extra.map(keyLabel).join(', ')) }, [project.keymap.extra])
  const updateKeymap = (keymap: Keymap) => setKeymap({ keymap, keymap_profiles: project.keymap_profiles })
  const bind = (action: string, values: string[]) => updateKeymap({ ...project.keymap, bindings: { ...project.keymap.bindings, [action]: values } })
  const usePreset = (preset: Keymap) => {
    if (activePreset === preset.name) { updateKeymap(project.keymap);return }
    const keymap = schemes.inactive[preset.name] ?? {
      name: preset.name, bindings: { ...project.keymap.bindings, ...preset.bindings },
      extra: [...new Set([...preset.extra, ...project.keymap.extra])],
    }
    const inactive = { ...schemes.inactive }
    if (activePreset) inactive[activePreset] = project.keymap
    delete inactive[preset.name]
    setKeymap({ keymap, keymap_profiles: { active: preset.name, inactive } })
  }
  const updateBuild = (fn: (b: Project['build']) => Project['build']) => commit({ ...project, build: fn(project.build) })
  const label = (weapon: number, action: string, value: string) => updateBuild(b => {
    const labels = [...b.labels] as typeof b.labels
    labels[weapon] = { ...labels[weapon], [action]: value }
    return { ...b, labels }
  })
  const transfer = (kind: 'keymap' | 'build', read: boolean) => guard(async () => {
    if (read) {
      const path = await pick(['json'], '配置 JSON')
      if (!path) return
      const file = await call<{ schema_version: number; kind: string; value: Project[typeof kind]; template_version?: string }>('read_json', { path })
      if (file.schema_version !== 1 || file.kind !== kind) throw Error('请选择对应类型的配置文件')
      const next = { ...project, [kind]: file.value, template_version: kind === 'build' ? (file.template_version ?? 'custom-1') : project.template_version }
      await call('validate_project', { project: next })
      if (kind === 'keymap') setKeymap({ keymap: next.keymap, keymap_profiles: { ...schemes, active: '' } })
      else commit(next)
    } else {
      await download(`${project.name}-${kind}.json`, JSON.stringify({ schema_version: 1, kind, game_version: project.game_version,
        template_version: project.template_version, created_at: project.created_at, updated_at: new Date().toISOString(), value: project[kind] }, null, 2))
    }
  })
  return <div className="split-page">
    <section className="panel content-panel">
      <div className="panel-title"><Keyboard size={17} /><h2>动作键位</h2><span className="spacer" />
        <Button icon={<Upload size={14} />} onClick={() => transfer('keymap', true)}>导入</Button><Button icon={<Download size={14} />} onClick={() => transfer('keymap', false)}>导出</Button></div>
      <div className="content">
        <div className="preset-picker" role="group" aria-label="内置键位">
          {keymapPresets.map((preset, index) => {
            const Icon = index ? Mouse : Keyboard
            return <button key={preset.name} type="button" aria-pressed={activePreset === preset.name}
              onClick={() => usePreset(preset)}><Icon size={17}/><b>{preset.name}</b></button>
          })}
        </div>
        <Field label="键位方案名称"><input value={project.keymap.name} onChange={e => updateKeymap({ ...project.keymap, name: e.target.value })} /></Field>
        <div className="bindings">
          {actions.map(action => <div className="binding-row" key={action}>
            <b>{common[action] ?? action}</b><Binding label={common[action] ?? action} value={bindings[action]} onChange={v => bind(action, v)} guard={guard} />
            <Button onClick={() => { setInput(action); setChord([]) }}>采键</Button>
          </div>)}
        </div>
        <div className="row"><input aria-label="自定义动作 ID" placeholder="自定义动作 ID" value={slot} onChange={e => setSlot(e.target.value)} />
          <Button icon={<Plus size={14} />} onClick={() => guard(() => {
            if (!/^[A-Za-z][A-Za-z\d_-]*$/.test(slot) || slot in bindings) throw Error('动作 ID 需以字母开头，且在方案中唯一')
            bind(slot, ['K69']);setSlot('')
          })}>添加动作</Button></div>
        <Field label="额外录制键位"><input value={extra} onChange={e => setExtra(e.target.value)} onBlur={() => guard(() => {
          const next = extra.split(',').map(s => s.trim()).filter(Boolean).map(keyCode)
          if (next.join(',') !== project.keymap.extra.join(',')) updateKeymap({ ...project.keymap, extra: [...new Set(next)] })
        })} /></Field>
      </div>
    </section>
    <div className="stack">
      <section className="panel content-panel">
        <div className="panel-title"><Gamepad2 size={17} /><h2>流派与双武学</h2><span className="spacer" />
          <Button onClick={() => transfer('build', true)}>导入模板</Button><Button onClick={() => transfer('build', false)}>导出模板</Button></div>
        <div className="content">
          <div className="form-grid"><Field label="流派"><input value={project.build.name} onChange={e => updateBuild(b => ({ ...b, name: e.target.value }))} /></Field>
            <Field label="起始武器"><select aria-label="起始武器" value={project.rotation.starting_weapon} onChange={e => commit({ ...project, rotation: { ...project.rotation, starting_weapon: +e.target.value } })}>
              {project.build.weapons.map((w, i) => <option key={i} value={i}>{w}</option>)}</select></Field>
            <Field label="游戏客户端版本"><input value={project.game_version} onChange={e => commit({ ...project, game_version: e.target.value })} /></Field>
            <Field label="模板版本"><input value={project.template_version} onChange={e => commit({ ...project, template_version: e.target.value })} /></Field>
            <Field label="校准状态"><select value={project.rotation.calibration} onChange={e => commit({ ...project, rotation: { ...project.rotation, calibration: e.target.value } })}>
              {[...new Set([project.rotation.calibration, '待实机标定', '已实机标定'])].map(s => <option key={s}>{s}</option>)}</select></Field>
            <Field label="轴来源"><input value={project.rotation.source} onChange={e => commit({ ...project, rotation: { ...project.rotation, source: e.target.value } })} /></Field></div>
          <div className="form-grid weapons-config">{project.build.weapons.map((weapon, i) => <div key={i}>
            <Field label={`武学 ${i + 1}`}><input value={weapon} onChange={e => {
              const text = e.target.value
              updateBuild(b => { const weapons = [...b.weapons] as typeof b.weapons; weapons[i] = text;return { ...b, weapons } })
            }} /></Field>
            <details><summary>编辑动作标签</summary>{Object.keys(project.keymap.bindings).map(action => <Field key={action} label={common[action] ?? action}>
              <input value={project.build.labels[i][action] ?? ''} onChange={e => label(i, action, e.target.value)} /></Field>)}</details>
          </div>)}</div>
          <Button onClick={() => setDeriveOpen(true)}>派生为自定义组合</Button>
        </div>
      </section>
      <section className="panel content-panel"><div className="panel-title"><Settings2 size={16} /><h2>全局控制键</h2></div>
        <div className="content"><div className="form-grid">
          <NumberField label="录制开关 F 键" value={controls.record} min={1} max={24} onValue={n => saveControls({ ...controls, record: n })} />
          <NumberField label="停止录制 F 键" value={controls.stop} min={1} max={24} onValue={n => saveControls({ ...controls, stop: n })} />
          <NumberField label="启动打桩 F 键" value={controls.test_start} min={1} max={24} onValue={n => saveControls({ ...controls, test_start: n })} />
          <NumberField label="停止打桩 F 键" value={controls.test_stop} min={1} max={24} onValue={n => saveControls({ ...controls, test_stop: n })} />
        </div>{controlsPending && controlError ? <p className="inline-error" role="alert">快捷键待应用。{controlError}</p>
          : controlsPending && busy && <p className="muted">本轮结束后应用快捷键</p>}</div>
      </section>
    </div>
    {deriveOpen && <PromptDialog
      title="派生为自定义组合"
      label="自定义流派名称"
      initialValue={project.build.name + ' · 自定义'}
      onCancel={() => setDeriveOpen(false)}
      onConfirm={name => guard(() => {
        commit({ ...project, id: id(), name, template_version: 'custom-1',
          build: { ...project.build, id: id(), name }, rotation: { ...project.rotation, name, source: '自定义组合', calibration: '待实机标定' } })
        setDeriveOpen(false)
      })}
    />}
    {input && <div className="overlay"><div className="dialog">
      <div className="panel-title"><Mouse size={16} /><h2>采集键位</h2></div>
      <div className="content">
        <div className="key-capture" ref={el => el?.focus()} tabIndex={0}
          onKeyDown={e => { e.preventDefault(); if (!e.repeat) { const k = keyboardCode(e.nativeEvent);setChord(old => old.includes(k) ? old : [...old, k]) } }}
          onPointerDown={e => { e.preventDefault();const k = ['M1','M3','M2','M4','M5'][e.button];if (k) setChord(old => old.includes(k) ? old : [...old, k]) }}
          onContextMenu={e => e.preventDefault()}
          onWheel={e => { const k = Math.abs(e.deltaX)>Math.abs(e.deltaY) ? e.deltaX > 0 ? 'WheelRight' : 'WheelLeft' : e.deltaY < 0 ? 'WheelUp' : 'WheelDown'; setChord(old => old.includes(k) ? old : [...old, k]) }}>
          {chord.length ? chordLabel(chord) : '按下键盘或鼠标键'}
        </div>
        <div className="row end"><Button onClick={() => setChord([])}>清空</Button><Button onClick={() => setInput(null)}>取消</Button>
          <Button primary disabled={!chord.length} onClick={() => { bind(input, chord);setInput(null) }}>应用</Button></div>
      </div>
    </div></div>}
  </div>
}

function Binding({ label, value, onChange, guard }: { label: string; value: string[]; onChange: (chord: string[]) => void; guard: Guard }) {
  const base = chordLabel(value)
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null)
  const text = draft?.base === base ? draft.text : base
  return <input aria-label={label} title="组合键用 + 连接，例如 Ctrl + E" value={text}
    onChange={e => setDraft({ base, text: e.target.value })} onBlur={() => guard(() => {
    setDraft(null)
    if (text === base) return
    const codes = text.split('+').map(keyCode)
    if (new Set(codes).size !== codes.length || codes.length > 8 || codes.slice(0, -1).some(code => code.startsWith('Wheel'))) {
      throw Error('组合键最多八个键，滚轮放在最后且不能重复')
    }
    onChange(codes)
  })} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

export function Records({ records, chosen, choose, preview, delay, setDelay, motion, setMotion, start, arm,
  stop, armedWeapon, running, active, controls, convert, rename, importRaw, guard, project, startingWeapon, setStartingWeapon }: {
  records: RecordSummary[]; chosen: string; choose: (id: string) => void; preview: RecordingPreview | null
  delay: number; setDelay: (n: number) => void; motion: boolean; setMotion: (b: boolean) => void
  start: () => void; arm: () => void; stop: () => void; armedWeapon: string | null; running: boolean; active: boolean; controls: Controls
  convert: (id: string, from: number, to: number) => void; rename: (id: string, name: string) => void
  importRaw: () => void; guard: Guard
  project: Project; startingWeapon: number; setStartingWeapon: (slot: number) => void
}) {
  const current = records.find(r => r.id === chosen)
  const [from, setFrom] = useSavedState(`trim-from:${chosen}`, 0)
  const [to, setTo] = useSavedState(`trim-to:${chosen}`, current?.duration_us ?? 0)
  const [renaming, setRenaming] = useState(false)
  const [rawFilter, setRawFilter] = useState<'nomove' | 'all' | 'keys' | 'switch'>('nomove')
  const session = preview?.recording
  const totalUs = Math.max(1, current?.duration_us ?? 1)
  const moveCount = session ? session.raw.filter(a => a.op === 'move').length : 0
  const effectiveFilter = rawFilter === 'nomove' && moveCount === 0 ? 'all' : rawFilter
  const filteredRows = session ? session.raw.map((a, i) => ({ a, info: preview?.trace[i] })).filter(({ a, info }) => {
    if (effectiveFilter === 'nomove') return a.op !== 'move'
    if (effectiveFilter === 'keys') return a.op === 'down' || a.op === 'wheel'
    if (effectiveFilter === 'switch') return Boolean(info?.switches)
    return true
  }) : []
  const keyTicks = session ? session.raw.filter(a => a.op === 'down' || a.op === 'wheel').slice(0, 80) : []
  const clampedFrom = Math.max(0, Math.min(from, totalUs))
  const clampedTo = Math.max(clampedFrom, Math.min(to, totalUs))
  return <div className="records">
      <section className="panel content-panel operation-primary"><div className="panel-title" title={`F${controls.record} 开始或停止录制 · F${controls.stop} 停止`}><Mouse size={17} /><h2>手打录制</h2><span className="spacer"/><kbd>F{controls.record} / F{controls.stop}</kbd></div>
        <div className="content">
          <div className="form-grid"><Field label="本次起手武学"><select aria-label="本次起手武学" disabled={running}
            value={startingWeapon} onChange={e => setStartingWeapon(Number(e.target.value))}>
            {project.build.weapons.map((w, i) => <option key={i} value={i}>{w}</option>)}
          </select></Field>
          <NumberField label="倒计时" unit="s" min={0} max={60} value={delay / 1000} onValue={n => setDelay(us(n))} /></div>
          <label className="check"><input type="checkbox" checked={motion} onChange={e => setMotion(e.target.checked)} />同时录制鼠标视角</label>
          <div className="row"><Button disabled={active} onClick={arm}>{armedWeapon ? '更新热键录制设置' : `准备 F${controls.record} 录制`}</Button>
            <Button primary disabled={active && !running} onClick={running ? stop : start}>{running ? '停止录制' : '倒计时录制'}</Button></div>
          {armedWeapon && <div className="armed-state"><Swords size={14}/><span>热键已准备 · {armedWeapon} 起手</span><kbd>F{controls.record}</kbd></div>}
        </div>
      </section>
      <details className="record-details"><summary>录制库与裁剪{records.length > 0 && <span className="summary-meta">{records.length} 条记录</span>}</summary>
      <section className="panel content-panel"><div className="panel-title"><Keyboard size={16} /><h2>原始录制</h2><span className="spacer" /><Button onClick={importRaw}>导入 JSON</Button></div>
        <div className="content list">{!records.length && <Empty>暂无录制</Empty>}
          {records.map(r => <button type="button" key={r.id} className={r.id === chosen ? 'on' : ''} onClick={() => choose(r.id)}><b>{r.name}</b><small>{r.build} · {seconds(r.duration_us)} s · {r.count} 事件</small></button>)}</div>
      </section>
    <section className="panel content-panel"><div className="panel-title"><Gamepad2 size={17} /><h2>录制预览</h2></div>
      {current && preview && session ? <div className="content">
        <div className="between"><div><h3>{current.name}</h3><p className="muted">{stamp(current.created_at)} · {current.reason} · {seconds(current.duration_us)} s</p></div><div className="row">
          <Button onClick={() => setRenaming(true)}>重命名</Button>
          <Button onClick={() => guard(async () => download(current.name + '.json', JSON.stringify({ ...session, name: current.name }, null, 2)))}>导出录制</Button></div></div>
        <p className="armed-state"><Swords size={14}/>{session.project.build.weapons[session.project.rotation.starting_weapon]} 起手 · {session.project.keymap.name}</p>
        {current.truncated.length > 0 && <span className="muted">截断键 {current.truncated.map(keyLabel).join('、')}</span>}
        <div className="trim-box">
          <div className="between"><span className="muted">可视化裁剪区间</span><code className="trim-span">{seconds(clampedFrom)} s — {seconds(clampedTo)} s（有效 {seconds(Math.max(0, clampedTo - clampedFrom))} s）</code></div>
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
        </div>
        <div className="form-grid"><NumberField label="裁剪起点" unit="s" value={toSeconds(from)} min={0} onValue={n => setFrom(fromSeconds(n))} />
          <NumberField label="裁剪终点" unit="s" value={toSeconds(to)} min={0} onValue={n => setTo(fromSeconds(n))} /></div>
        <div className="between">
          <Button primary onClick={() => convert(current.id, from, to)}>生成可编辑轴</Button>
          <div className="filter-pills" role="group" aria-label="事件表筛选">
            <button type="button" className={effectiveFilter === 'all' ? 'on' : ''} onClick={() => setRawFilter('all')}>全部 ({session.raw.length})</button>
            {moveCount > 0 && <button type="button" className={effectiveFilter === 'nomove' ? 'on' : ''} onClick={() => setRawFilter('nomove')}>隐藏视角 ({moveCount})</button>}
            <button type="button" className={effectiveFilter === 'keys' ? 'on' : ''} onClick={() => setRawFilter('keys')}>仅看按键</button>
            <button type="button" className={effectiveFilter === 'switch' ? 'on' : ''} onClick={() => setRawFilter('switch')}>仅看换武</button>
          </div>
        </div>
        <div className="table-scroll raw"><table><thead><tr><th>时刻 s</th><th>输入</th><th>键位</th><th>当前武学</th><th>备注</th></tr></thead>
          <tbody>{filteredRows.slice(0, 300).map(({ a, info }) => <tr key={a.order}>
            <td title={`顺位 ${a.order}`}>{seconds(a.at_us)}</td>
            <td>{{ down:'按下',up:'松开',move:'视角移动',wheel:'滚轮' }[a.op]}</td>
            <td>{a.op === 'move' ? '鼠标' : keyLabel(a.code)}</td>
            <td className={info?.switches ? 'weapon-change' : ''}>{info && session.project.build.weapons[info.after]}</td>
            <td>{a.repeat ? '系统重复' : info?.switches ? `换武 ×${info.switches}` : a.op === 'move' ? `${a.dx}, ${a.dy}` : a.op === 'wheel' ? a.value : ''}</td>
          </tr>)}</tbody></table></div>
        {filteredRows.length > 300 && <small className="muted">显示 300 / {filteredRows.length} 个匹配事件</small>}
      </div> : <Empty>请选择录制</Empty>}
    </section>
    </details>
    {renaming && current && <PromptDialog
      title="重命名录制"
      label="录制名称"
      initialValue={current.name}
      onCancel={() => setRenaming(false)}
      onConfirm={name => { rename(current.id, name); setRenaming(false) }}
    />}
  </div>
}
