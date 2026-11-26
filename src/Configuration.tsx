import { useEffect, useState } from 'react'
import { Download, Gamepad2, Keyboard, Mouse, Plus, Settings2, Swords, Upload } from 'lucide-react'
import { call, download, pick, type Guard } from './ipc'
import { chordLabel, common, keyCode, keyboardCode, keyLabel, keymapPresets, movementActions, recordingDefaults } from './keys'
import { id, ms, seconds, us } from './timing'
import type { Controls, Evidence, Project, RecordingPreview, RecordSummary, Target } from './types'
import { Button, Empty, Field, NumberField, fmt, stamp } from './ui'

export function WindowField({ targets, target, onChange, refresh }: {
  targets: Target[]; target: Target | undefined; onChange: (target: Target | undefined) => void; refresh: () => void
}) {
  return <div className="window-field"><Field label="目标窗口"><select aria-label="目标窗口" value={target?.hwnd ?? ''}
    onChange={e => onChange(targets.find(t => t.hwnd === Number(e.target.value)))}>
    <option value="">选择游戏或本地接收窗口</option>
    {targets.map(w => <option value={w.hwnd} key={w.hwnd}>{w.title} · {w.pid}</option>)}
  </select></Field><Button onClick={refresh}>刷新窗口</Button></div>
}

export function Configuration({ project, commit, controls, saveControls, guard }: {
  project: Project; commit: (p: Project) => void; controls: Controls; saveControls: (c: Controls) => void; guard: Guard
}) {
  const [keys, setKeys] = useState(controls)
  const [input, setInput] = useState<string | null>(null)
  const [chord, setChord] = useState<string[]>([])
  const [slot, setSlot] = useState('')
  const [extra, setExtra] = useState(project.keymap.extra.map(keyLabel).join(', '))
  const bindings = { ...recordingDefaults, ...project.keymap.bindings }
  const actions = [...new Set([...Object.keys(common).filter(action => action in bindings), ...Object.keys(bindings)])]
  useEffect(() => { setExtra(project.keymap.extra.map(keyLabel).join(', ')) }, [project.keymap.extra])
  useEffect(() => { setKeys(controls) }, [controls.record, controls.stop, controls.test_start, controls.test_stop])
  const bind = (action: string, values: string[]) => commit({ ...project, keymap: { ...project.keymap, bindings: { ...project.keymap.bindings, [action]: values } } })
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
      await call('validate_project', { project: next });commit(next)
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
            const pressed = project.keymap.name === preset.name &&
              Object.entries(preset.bindings).every(([k,v]) => chordLabel(bindings[k]) === chordLabel(v))
            const Icon = index ? Mouse : Keyboard
            return <button key={preset.name} type="button" aria-pressed={pressed} onClick={() => commit({
              ...project,
              keymap: { name: preset.name, bindings: { ...project.keymap.bindings, ...preset.bindings },
                extra: [...new Set([...preset.extra, ...project.keymap.extra])] },
            })}><Icon size={17}/><b>{preset.name}</b></button>
          })}
        </div>
        <p className="muted">对应游戏动作模式的「标准键鼠」和「惯用侧键」。选择后可继续改键。</p>
        <Field label="键位方案名称"><input value={project.keymap.name} onChange={e => commit({ ...project, keymap: { ...project.keymap, name: e.target.value } })} /></Field>
        <p className="muted">按实际游戏设置填写。组合键以 + 连接，例如 Ctrl + E。鼠标支持 LMB、RMB、MMB、Mouse4、Mouse5 和滚轮。</p>
        <div className="bindings">
          {actions.map(action => <div className="binding-row" key={action}>
            <b>{common[action] ?? action}</b><Binding label={common[action] ?? action} value={bindings[action]} onChange={v => guard(() => bind(action, v))} guard={guard} />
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
          if (next.join(',') !== project.keymap.extra.join(',')) commit({ ...project, keymap: { ...project.keymap, extra: [...new Set(next)] } })
        })} /></Field>
      </div>
    </section>
    <div className="stack">
      <section className="panel content-panel">
        <div className="panel-title"><Gamepad2 size={17} /><h2>流派与双武学</h2><span className="spacer" />
          <Button onClick={() => transfer('build', true)}>导入模板</Button><Button onClick={() => transfer('build', false)}>导出模板</Button></div>
        <div className="content">
          <div className="form-grid"><Field label="流派"><input value={project.build.name} onChange={e => updateBuild(b => ({ ...b, name: e.target.value }))} /></Field>
            <Field label="起始武器"><select value={project.rotation.starting_weapon} onChange={e => commit({ ...project, rotation: { ...project.rotation, starting_weapon: +e.target.value } })}>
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
          <Button onClick={() => guard(() => {
            const name = window.prompt('自定义流派名称', project.build.name + ' · 自定义')?.trim()
            if (name) commit({ ...project, id: id(), name, template_version: 'custom-1',
              build: { ...project.build, id: id(), name }, rotation: { ...project.rotation, name, source: '自定义组合', calibration: '待实机标定' } })
          })}>派生为自定义组合</Button>
        </div>
      </section>
      <section className="panel content-panel"><div className="panel-title"><Settings2 size={16} /><h2>全局控制键</h2></div>
        <div className="content"><div className="form-grid">
          <NumberField label="录制开关 F 键" value={keys.record} min={1} max={24} onValue={n => setKeys({ ...keys, record: n })} />
          <NumberField label="停止录制 F 键" value={keys.stop} min={1} max={24} onValue={n => setKeys({ ...keys, stop: n })} />
          <NumberField label="启动打桩 F 键" value={keys.test_start} min={1} max={24} onValue={n => setKeys({ ...keys, test_start: n })} />
          <NumberField label="停止打桩 F 键" value={keys.test_stop} min={1} max={24} onValue={n => setKeys({ ...keys, test_stop: n })} />
        </div><Button onClick={() => saveControls(keys)}>应用控制键</Button></div>
      </section>
    </div>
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
  const [text, setText] = useState(chordLabel(value))
  useEffect(() => { setText(chordLabel(value)) }, [value])
  return <input aria-label={label} value={text} onChange={e => setText(e.target.value)} onBlur={() => guard(() => {
    if (text === chordLabel(value)) return
    const codes = text.split('+').map(keyCode)
    if (new Set(codes).size !== codes.length || codes.length > 8 || codes.slice(0, -1).some(code => code.startsWith('Wheel'))) {
      setText(chordLabel(value));throw Error('组合键最多八个键，滚轮放在最后且不能重复')
    }
    onChange(codes)
  })} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

export function Records({ records, chosen, choose, preview, delay, setDelay, targetUI, motion, setMotion, start, arm,
  stop, armedWeapon, running, controls, convert, rename, importRaw, guard, project, startingWeapon, setStartingWeapon }: {
  records: RecordSummary[]; chosen: string; choose: (id: string) => void; preview: RecordingPreview | null
  delay: number; setDelay: (n: number) => void; targetUI: React.ReactNode; motion: boolean; setMotion: (b: boolean) => void
  start: () => void; arm: () => void; stop: () => void; armedWeapon: string | null; running: boolean; controls: Controls
  convert: (id: string, from: number, to: number) => void; rename: (id: string, name: string) => void
  importRaw: () => void; guard: Guard
  project: Project; startingWeapon: number; setStartingWeapon: (slot: number) => void
}) {
  const current = records.find(r => r.id === chosen)
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(0)
  const session = preview?.recording
  const moveKeys = movementActions.map(action => project.keymap.bindings[action] ?? recordingDefaults[action])
  useEffect(() => { setFrom(0);setTo(current?.duration_us ?? 0) }, [current?.id, current?.duration_us])
  return <div className="split-page records">
    <div className="stack">
      <section className="panel content-panel"><div className="panel-title"><Mouse size={17} /><h2>录制设置</h2><span className="spacer"/><kbd>{project.keymap.name}</kbd></div>
        <div className="content">{targetUI}
          <div className="form-grid"><Field label="本次起手武学"><select aria-label="本次起手武学" disabled={running}
            value={startingWeapon} onChange={e => setStartingWeapon(Number(e.target.value))}>
            {project.build.weapons.map((w, i) => <option key={i} value={i}>{w}</option>)}
          </select></Field>
          <NumberField label="倒计时" unit="s" min={0} max={60} step={0.5} value={delay / 1000} onValue={n => setDelay(us(n))} /></div>
          <div className="capture-options"><div className="row"><span>角色移动</span>{moveKeys.map((chord, i) => <kbd key={i}>{chordLabel(chord)}</kbd>)}</div>
            <label className="check"><input type="checkbox" checked={motion} onChange={e => setMotion(e.target.checked)} />同时录制鼠标视角</label></div>
          <div className="row"><Button disabled={running} onClick={arm}>{armedWeapon ? '更新热键录制设置' : `准备 F${controls.record} 录制`}</Button>
            <Button primary onClick={running ? stop : start}>{running ? '停止录制' : '倒计时录制'}</Button></div>
          {armedWeapon && <p className="armed-state"><Swords size={14}/>热键已准备 · {armedWeapon} 起手</p>}
          <p className="muted">准备后切到目标窗口，按 F{controls.record} 开始或停止。F{controls.stop} 可立即停止。</p>
        </div>
      </section>
      <section className="panel content-panel"><div className="panel-title"><Keyboard size={16} /><h2>原始录制</h2><span className="spacer" /><Button onClick={importRaw}>导入 JSON</Button></div>
        <div className="content list">{!records.length && <Empty>还没有录制。开始手打，或导入项目中的录制样例。</Empty>}
          {records.map(r => <button type="button" key={r.id} className={r.id === chosen ? 'on' : ''} onClick={() => choose(r.id)}><b>{r.name}</b><small>{r.build} · {seconds(r.duration_us)} s · {r.count} 事件</small></button>)}</div>
      </section>
    </div>
    <section className="panel content-panel"><div className="panel-title"><Gamepad2 size={17} /><h2>录制预览</h2></div>
      {current && preview && session ? <div className="content">
        <div className="between"><div><h3>{current.name}</h3><p className="muted">{stamp(current.created_at)} · {current.reason} · {seconds(current.duration_us)} s</p></div><div className="row">
          <Button onClick={() => { const name = window.prompt('录制名称', current.name)?.trim();if (name) rename(current.id, name) }}>重命名</Button>
          <Button onClick={() => guard(async () => download(current.name + '.json', JSON.stringify({ ...session, name: current.name }, null, 2)))}>导出录制</Button></div></div>
        <p className="armed-state"><Swords size={14}/>{session.project.build.weapons[session.project.rotation.starting_weapon]} 起手 · {session.project.keymap.name}</p>
        {current.truncated.length > 0 && <p className="muted">结束时仍按住 {current.truncated.map(keyLabel).join('、')}。生成轴会补齐松开事件。</p>}
        <div className="form-grid"><NumberField label="裁剪起点" unit="ms" value={ms(from)} min={0} onValue={n => setFrom(us(n))} />
          <NumberField label="裁剪终点" unit="ms" value={ms(to)} min={0} onValue={n => setTo(us(n))} /></div>
        <Button primary onClick={() => convert(current.id, from, to)}>生成可编辑轴</Button>
        <p className="muted">{fmt(current.count)} 个事件 · {current.motion ? '含鼠标视角' : '键盘、鼠标键与滚轮'} · {String(session.environment.width ?? '—')} × {String(session.environment.height ?? '—')}，{String(session.environment.dpi ?? '—')} DPI</p>
        <div className="table-scroll raw"><table><thead><tr><th>时刻 ms</th><th>输入</th><th>键位</th><th>当前武学</th><th>备注</th></tr></thead>
          <tbody>{session.raw.slice(0, 300).map((a, i) => {
            const info = preview.trace[i]
            return <tr key={a.order}><td title={`顺位 ${a.order}`}>{fmt(ms(a.at_us))}</td><td>{{ down:'按下',up:'松开',move:'视角移动',wheel:'滚轮' }[a.op]}</td>
              <td>{a.op === 'move' ? '鼠标' : keyLabel(a.code)}</td>
              <td className={info?.switches ? 'weapon-change' : ''}>{info && session.project.build.weapons[info.after]}</td>
              <td>{a.repeat ? '系统重复' : info?.switches ? `换武 ×${info.switches}` : a.op === 'move' ? `${a.dx}, ${a.dy}` : a.op === 'wheel' ? a.value : ''}</td></tr>
          })}</tbody></table></div>
        {session.raw.length > 300 && <small className="muted">显示前 300 个事件。导出 JSON 可查看完整录制。</small>}
      </div> : <Empty>选择一段录制查看输入时序。</Empty>}
    </section>
  </div>
}

export async function previewImage(id: string) { return call<Evidence>('load_image', { id }) }
