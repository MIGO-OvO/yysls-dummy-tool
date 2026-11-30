import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClipboardCheck, FlaskConical, Keyboard, Play, Square, Target as TargetIcon, Trash2 } from 'lucide-react'
import type { ArmedTest, Controls, Gear, PlayRequest, Project, Protocol, RunSummary, Target, Task, TestRun } from './types'
import { call, pick, type Guard } from './ipc'
import { id, seconds, us } from './timing'
import { Button, ConfirmDialog, Field, IconButton, NumberField } from './ui'
import { useSavedState } from './workspace'

const gear = (name: string): Gear => ({ name, stats: '', arts: '', graduation: null })
const initialProtocol = (p: Project): Protocol => ({
  duration_us: p.rotation.nodes.at(-1)?.start_us || 1_000_000,
  tolerance_us: 500_000, dummy: '木桩练习', resources: '满资源，技能冷却完毕', buffs: '按装备与心法配置，无外部增益',
  origin: '倒计时归零开始执行', preparation: '倒计时内完成，轴内操作计时', tails: '统计窗口内计入',
})

interface TestDraft {
  protocol: Protocol
  a: Gear
  b: Gear
  bProject: string
  mode: 'one' | 'multi' | 'ab'
  rounds: number
  interval: number
  delay: number
  captureDelay: number
  name: string
  taskId: string
}

export function TestLab({
  project, projects, target, tasks, runs, active, guard, refresh, play,
  controls, armedTest, playing, stop, deleteTask,
}: {
  project: Project; projects: Project[]; target?: Target; tasks: Task[]; runs: RunSummary[]
  active: boolean; guard: Guard; refresh: () => Promise<unknown>; play: (request: PlayRequest, armed: boolean) => Promise<void>
  controls: Controls; armedTest: ArmedTest | null; playing: boolean; stop: () => void; deleteTask: (id: string) => void
}) {
  const [defaults] = useState<TestDraft>(() => ({
    protocol: initialProtocol(project), a: gear('装备 A'), b: gear('装备 B'),
    bProject: '', mode: 'one', rounds: 5, interval: 5000, delay: 3000, captureDelay: 1200, name: '木桩标准测试', taskId: '',
  }))
  const [draft, setDraft] = useSavedState(`test:${project.id}`, defaults)
  const { protocol, a, b, bProject, mode, rounds, interval, delay, captureDelay = 1200, name, taskId } = draft
  const update = <K extends keyof TestDraft>(key: K, value: TestDraft[K]) => setDraft(old => ({ ...old, [key]: value }))
  const [ready, setReady] = useState(false)
  const [confirmDeleteTask, setConfirmDeleteTask] = useState(false)

  const task = tasks.find(t => t.id === taskId)
  const currentRound = runs.filter(r => r.task_id === taskId).length
  const total = task ? task.rounds * (task.b ? 2 : 1) : 0
  const next = task ? (task.b && currentRound % 2 ? task.b : task.a) : null
  const variant = { project, gear: a, baseline: null }
  const other = projects.find(p => p.id === bProject) ?? project
  const currentLength = Math.max(project.rotation.nodes.at(-1)?.start_us ?? 0, mode === 'ab' ? other.rotation.nodes.at(-1)?.start_us ?? 0 : 0)
  const previousLength = useRef(currentLength)

  useEffect(() => {
    const previous = previousLength.current
    previousLength.current = currentLength
    if (previous === currentLength) return
    setDraft(old => old.protocol.duration_us === previous
      ? { ...old, protocol: { ...old.protocol, duration_us: Math.max(1000, currentLength) } } : old)
  }, [currentLength, setDraft])

  const applyProtocol = <K extends keyof Protocol>(key: K, value: Protocol[K]) =>
    setDraft(old => ({ ...old, protocol: { ...old.protocol, [key]: value } }))

  const makeTask = () => guard(async () => {
    const gearB = other.build.id === project.build.id ? { ...b, arts: a.arts } : b
    const taskDraft: Task = {
      id: id(), name, a: variant, b: mode === 'ab' ? { project: other, gear: gearB, baseline: null } : null,
      protocol, rounds, interval_ms: interval, schema_version: 1, created_at: '', updated_at: '',
    }
    await call('save_task', { task: taskDraft })
    await refresh()
    update('taskId', taskDraft.id)
    setReady(false)
  })

  const start = (withTask: boolean, armed: boolean) => guard(async () => {
    if (!ready || !target) throw Error('请选择目标窗口并确认本轮已就绪')
    const request = { variant, protocol, target, delay_ms: delay, capture_delay_ms: captureDelay, task_id: withTask ? taskId : undefined }
    await play(request, armed)
    setReady(false)
  })

  const playButtons = (withTask: boolean) => {
    const disabled = active || !target || !ready
    return <div className="row">
      <Button primary icon={<Play size={14} />} disabled={disabled} onClick={() => start(withTask, false)}>
        {withTask ? '开始下一轮' : '执行一轮'}
      </Button>
      <Button icon={<Keyboard size={14} />} disabled={disabled} onClick={() => start(withTask, true)}>准备 F{controls.test_start} 启动</Button>
    </div>
  }

  useEffect(() => { setReady(false) }, [taskId, currentRound, a, b, mode, project.rotation, target?.hwnd])
  const modeLabel = mode === 'one' ? '单轮' : mode === 'multi' ? `多轮 ×${rounds}` : `A/B ×${rounds}`

  return <div className="split-page test-lab-page">
    <div className="stack">
      <section className="panel content-panel">
        <div className="panel-title" title={`F${controls.test_start} 启动 · F${controls.test_stop} 停止`}>
          <TargetIcon size={16} /><h2>打桩执行台</h2>
          <span className="spacer" />
          <span className="mode-pill">{modeLabel}</span>
          <kbd>F{controls.test_start} / F{controls.test_stop}</kbd>
        </div>
        <div className="content">
          <div className="segment">
            <button type="button" className={mode === 'one' ? 'on' : ''} onClick={() => update('mode', 'one')}>单轮</button>
            <button type="button" className={mode === 'multi' ? 'on' : ''} onClick={() => update('mode', 'multi')}>多轮重复</button>
            <button type="button" className={mode === 'ab' ? 'on' : ''} onClick={() => update('mode', 'ab')}>A/B 交替</button>
          </div>
          <div className="task-pick-row">
            <Field label="继续已保存任务">
              <select aria-label="继续已保存任务" value={taskId} onChange={e => update('taskId', e.target.value)}>
                <option value="">新建或单轮执行</option>
                {tasks.map(t => <option key={t.id} value={t.id}>{t.name} · {t.a.project.build.name}</option>)}
              </select>
            </Field>
            {task && <IconButton label="删除当前任务" onClick={() => setConfirmDeleteTask(true)}><Trash2 size={14} /></IconButton>}
          </div>

          <NumberField label="执行倒计时" unit="s" min={0} max={60} value={delay / 1000} onValue={n => update('delay', us(n))} />
          {protocol.duration_us < currentLength && (
            <p className="inline-error">请在右侧测试设置中将统计时长延长至 {seconds(currentLength)} s。</p>
          )}
          {mode !== 'one' && <Button disabled={active} onClick={makeTask}>保存任务快照</Button>}

          {mode === 'one' && !task && <>
            <label className={`check ready-check ${ready ? 'on' : ''}`}>
              <input type="checkbox" checked={ready} onChange={e => setReady(e.target.checked)} />
              已确认装备、心法、起始武器和木桩状态
            </label>
            {playButtons(false)}
          </>}

          {task && next && <div className="task-ready">
            <div className="between"><b>{task.name}</b><code>{currentRound} / {total}</code></div>
            <div className="progress-bar" aria-hidden="true"><i style={{ width: `${total ? Math.min(100, 100 * currentRound / total) : 0}%` }} /></div>
            {currentRound < total ? <>
              <p>下一轮 {task.b ? currentRound % 2 ? 'B' : 'A' : 'A'} · {next.gear.name} · {next.project.build.name}</p>
              <label className={`check ready-check ${ready ? 'on' : ''}`}>
                <input type="checkbox" checked={ready} onChange={e => setReady(e.target.checked)} />
                装备与准备状态已就绪
              </label>
              {playButtons(true)}
            </> : <p>任务轮次已完成，可在「伤害与统计」查看汇总。</p>}
          </div>}

          {playing && <Button danger icon={<Square size={14} />} onClick={stop}>停止打桩 · F{controls.test_stop}</Button>}
          {armedTest && !playing && <div className="task-ready">
            <div className="between">
              <div className="row armed-state"><Keyboard size={14} />已准备 · {armedTest.target}<kbd>F{controls.test_start}</kbd></div>
              <Button onClick={() => guard(async () => { await call('disarm_play'); await refresh() })}>取消准备</Button>
            </div>
          </div>}
        </div>
      </section>

      <section className="panel content-panel">
        <div className="panel-title"><FlaskConical size={16} /><h2>测试协议与轮次设置</h2></div>
        <div className="content">
          <div className="form-grid">
            <NumberField label="计划统计时长" unit="s" min={0.001} value={protocol.duration_us / 1e6} onValue={n => applyProtocol('duration_us', Math.round(n * 1e6))} />
            <NumberField label="结算截图延时" unit="s" min={0} max={60} value={captureDelay / 1000} onValue={n => update('captureDelay', us(n))} />
          </div>
          {mode !== 'one' && <div className="form-grid">
            <Field label="任务名称"><input value={name} onChange={e => update('name', e.target.value)} /></Field>
            <NumberField label={mode === 'ab' ? '每组轮数' : '轮数'} min={1} max={40} value={rounds} onValue={n => update('rounds', n)} />
            <NumberField label="轮间等待" unit="s" min={0} value={interval / 1000} onValue={n => update('interval', us(n))} />
          </div>}
          <details>
            <summary><span>测试条件</span><span className="summary-meta">{protocol.dummy}</span></summary>
            <div className="form-grid" style={{ marginTop: 8 }}>
              {(['dummy', 'resources', 'buffs', 'origin', 'preparation', 'tails'] as const).map((key, i) => (
                <Field key={key} label={['木桩条件', '起始资源与冷却', '增益规则', '计时起点', '准备动作规则', '持续伤害规则'][i]}>
                  <input value={protocol[key]} onChange={e => applyProtocol(key, e.target.value)} />
                </Field>
              ))}
            </div>
          </details>
        </div>
      </section>
    </div>

    <div className="stack">
      <GearPanel group="A" project={project} value={a} onChange={g => update('a', g)} guard={guard} />
      {mode === 'ab' && <GearPanel group="B" project={other} value={b} onChange={g => update('b', g)} guard={guard}
        sharedArts={other.build.id === project.build.id ? a.arts : undefined}>
        <Field label="B 组输出轴">
          <select value={bProject} onChange={e => {
            const sel = e.target.value
            const picked = projects.find(p => p.id === sel) ?? project
            setDraft(old => ({ ...old, bProject: sel, b: picked.build.id === project.build.id ? { ...old.b, arts: old.a.arts } : old.b }))
          }}>
            <option value="">沿用当前方案</option>
            {projects.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </GearPanel>}
    </div>

    {confirmDeleteTask && task && <ConfirmDialog
      title="删除测试任务"
      message={`确定删除任务「${task.name}」吗？已有打桩轮次记录仍将保留在统计页中。`}
      onCancel={() => setConfirmDeleteTask(false)}
      onConfirm={() => { deleteTask(task.id); update('taskId', ''); setConfirmDeleteTask(false) }}
    />}
  </div>
}

function GearPanel({ group, project, value, onChange, children, sharedArts, guard }: {
  group: string; project: Project; value: Gear; onChange: (gear: Gear) => void
  children?: ReactNode; sharedArts?: string; guard: Guard
}) {
  return <section className="panel content-panel">
    <div className="panel-title">
      <ClipboardCheck size={16} /><h2>{group} 组装备</h2><span className="spacer" /><kbd>{project.build.name}</kbd>
      <Button onClick={() => guard(async () => {
        const path = await pick(['json'], '装备配置')
        if (!path) return
        const data = await call<Gear | TestRun>('read_json', { path })
        const g = 'snapshot' in data ? data.snapshot.gear : data
        if (!g || [g.name, g.stats, g.arts].some(v => typeof v !== 'string') || !g.name.trim() ||
          (g.graduation != null && (!Number.isFinite(g.graduation.percent) || g.graduation.percent < 0 ||
            !g.graduation.method?.trim() || !g.graduation.version?.trim()))) throw Error('装备配置或毕业率字段无效')
        onChange({ ...g, graduation: g.graduation ?? null })
      })}>导入装备</Button>
    </div>
    <div className="content">{children}
      <Field label="装备名称"><input value={value.name} onChange={e => onChange({ ...value, name: e.target.value })} /></Field>
      <Field label="装备与词条"><textarea aria-label="装备与词条" value={value.stats} rows={3} onChange={e => onChange({ ...value, stats: e.target.value })} /></Field>
      <Field label={sharedArts === undefined ? '武学与心法配置' : '沿用 A 组心法'}>
        <textarea aria-label={sharedArts === undefined ? '武学与心法配置' : '沿用 A 组心法'} value={sharedArts ?? value.arts}
          readOnly={sharedArts !== undefined} rows={2} onChange={e => onChange({ ...value, arts: e.target.value })} />
      </Field>
    </div>
  </section>
}
