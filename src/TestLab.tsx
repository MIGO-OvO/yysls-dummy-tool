import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Activity, BarChart3, Camera, ClipboardCheck, Download, FlaskConical, Keyboard, Play, ScanLine, Square, Target as TargetIcon, Upload } from 'lucide-react'
import type { ArmedTest, Benchmark, Comparison, Controls, Evidence, Gear, ImageInfo, OcrRead, PlayRequest, Project, Protocol, Region, RunSummary, Settlement, Stats, Target, Task, TestRun } from './types'
import { call, download, pick, type Guard } from './ipc'
import { id, ms, seconds, us } from './timing'
import { Button, Empty, Field, NumberField, fmt, stamp } from './ui'
import { keyLabel } from './keys'

const gear = (name: string): Gear => ({ name, stats: '', arts: '', graduation: null })
const initialProtocol = (p: Project): Protocol => ({
  duration_us: p.rotation.nodes.at(-1)?.start_us || 1_000_000,
  tolerance_us: 500_000, dummy: '木桩练习', resources: '满资源，技能冷却完毕', buffs: '按装备与心法配置，无外部增益',
  origin: '倒计时归零开始执行', preparation: '倒计时内完成，轴内操作计时', tails: '统计窗口内计入',
})

export function TestLab({ project, projects, target, targetUI, tasks, runs, active, guard, refresh, play, showRun,
  controls, armedTest, playing, stop }: {
  project: Project; projects: Project[]; target?: Target; targetUI: ReactNode; tasks: Task[]; runs: RunSummary[]
  active: boolean; guard: Guard; refresh: () => Promise<void>; play: (request: PlayRequest) => Promise<void>; showRun: (id: string) => void
  controls: Controls; armedTest: ArmedTest | null; playing: boolean; stop: () => void
}) {
  const [protocol, setProtocol] = useState(() => initialProtocol(project))
  const [a, setA] = useState(() => gear('装备 A'))
  const [b, setB] = useState(() => gear('装备 B'))
  const [baseA, setBaseA] = useState<Benchmark | null>(null)
  const [baseB, setBaseB] = useState<Benchmark | null>(null)
  const [bProject, setBProject] = useState('')
  const [mode, setMode] = useState<'one' | 'multi' | 'ab'>('one')
  const [rounds, setRounds] = useState(5)
  const [interval, setInterval] = useState(5000)
  const [delay, setDelay] = useState(3000)
  const [name, setName] = useState('木桩标准测试')
  const [taskId, setTaskId] = useState('')
  const [ready, setReady] = useState(false)
  const task = tasks.find(t => t.id === taskId)
  const taskRuns = runs.filter(r => r.run.task_id === taskId)
  const currentRound = taskRuns.length
  const total = task ? task.rounds * (task.b ? 2 : 1) : 0
  const next = task ? (task.b && currentRound % 2 ? task.b : task.a) : null
  const previous = [...taskRuns].sort((a, b) => b.run.round - a.run.round)[0]?.run
  const variant = { project, gear: a, baseline: baseA }
  const other = projects.find(p => p.id === bProject) ?? project
  const currentLength = Math.max(project.rotation.nodes.at(-1)?.start_us ?? 0, mode === 'ab' ? other.rotation.nodes.at(-1)?.start_us ?? 0 : 0)
  const applyProtocol = (key: keyof Protocol, value: string | number) => setProtocol(p => ({ ...p, [key]: value }))
  const makeTask = () => guard(async () => {
    const gearB = other.build.id === project.build.id ? { ...b, arts: a.arts } : b
    const draft: Task = { id: id(), name, a: variant, b: mode === 'ab' ? { project: other, gear: gearB, baseline: baseB } : null,
      protocol, rounds, interval_ms: interval, schema_version: 1, created_at: '', updated_at: '' }
    await call('save_task', { task: draft })
    await refresh();setTaskId(draft.id);setReady(false)
  })
  const start = (withTask: boolean, armed: boolean) => guard(async () => {
    if (!ready || !target) throw Error('请选择目标窗口并确认本轮已就绪')
    const request = { variant, protocol, target, delay_ms: delay, task_id: withTask ? taskId : undefined }
    if (armed) {
      await call('arm_play', { request })
      await refresh()
    } else await play(request)
    setReady(false)
  })
  const playButtons = (withTask: boolean) => {
    const disabled = active || !target || !ready ||
      !!(withTask && previous && !previous.settlement && previous.report.reason === '完成')
    return <div className="row">
      <Button primary icon={<Play size={14}/>} disabled={disabled} onClick={() => start(withTask, false)}>
        {withTask ? '开始下一轮' : '执行一轮'}
      </Button>
      <Button icon={<Keyboard size={14}/>} disabled={disabled} onClick={() => start(withTask, true)}>准备 F{controls.test_start} 启动</Button>
    </div>
  }
  useEffect(() => { setReady(false) }, [taskId, currentRound, a, b, baseA, baseB, mode, project.id, target?.hwnd])
  return <div className="split-page lab">
    <div className="stack">
      <section className="panel content-panel">
        <div className="panel-title"><FlaskConical size={17}/><h2>测试协议</h2><span className="spacer"/><kbd>{project.build.name}</kbd></div>
        <div className="content">
          <div className="segment test-segment">
            <button className={mode === 'one' ? 'on' : ''} onClick={() => setMode('one')}>单轮</button>
            <button className={mode === 'multi' ? 'on' : ''} onClick={() => setMode('multi')}>多轮重复</button>
            <button className={mode === 'ab' ? 'on' : ''} onClick={() => setMode('ab')}>A/B 交替</button>
          </div>
          <div className="form-grid">
            <NumberField label="计划统计时长" unit="s" min={0.001} value={protocol.duration_us / 1e6} onValue={n => applyProtocol('duration_us', Math.round(n * 1e6))} step={0.1} />
            <NumberField label="结算时长容差" unit="ms" min={0} value={ms(protocol.tolerance_us)} onValue={n => applyProtocol('tolerance_us', us(n))} />
            {(['dummy','resources','buffs','origin','preparation','tails'] as const).map((key, i) => <Field key={key}
              label={['木桩条件','起始资源与冷却','增益规则','计时起点','准备动作规则','持续伤害规则'][i]}>
              <input value={protocol[key]} onChange={e => applyProtocol(key, e.target.value)} /></Field>)}
          </div>
          {protocol.duration_us < currentLength && <p className="inline-error">测试时长需达到轴结束时刻（{seconds(currentLength)} s）。</p>}
          {mode !== 'one' && <div className="form-grid">
            <Field label="任务名称"><input value={name} onChange={e => setName(e.target.value)} /></Field>
            <NumberField label={mode === 'ab' ? '每组轮数' : '轮数'} min={1} max={40} value={rounds} onValue={setRounds} />
            <NumberField label="轮间等待" unit="s" min={0} value={interval / 1000} onValue={n => setInterval(us(n))} />
          </div>}
          {mode === 'ab' && <p className="muted">同流派共用一份轴、键位和心法。跨流派可为 B 组选择已保存的轴。开始每轮前手动更换装备并确认。</p>}
        </div>
      </section>
      <section className="panel content-panel"><div className="panel-title"><TargetIcon size={16}/><h2>就绪与执行</h2><span className="spacer"/>
        <kbd>F{controls.test_start} 启动</kbd><kbd>F{controls.test_stop} 停止</kbd></div>
        <div className="content">{targetUI}
          <NumberField label="执行倒计时" unit="s" min={0} max={60} step={0.5} value={delay / 1000} onValue={n => setDelay(us(n))} />
          {mode !== 'one' && <Button disabled={active} onClick={makeTask}>保存任务快照</Button>}
          {mode === 'one' && !task && <><label className="check"><input type="checkbox" checked={ready} onChange={e => setReady(e.target.checked)} />已确认装备、心法、起始武器和木桩状态</label>
            {playButtons(false)}</>}
          <Field label="继续已保存任务"><select value={taskId} onChange={e => setTaskId(e.target.value)}><option value="">选择任务</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.name} · {t.a.project.build.name}</option>)}</select></Field>
          {task && next && <div className="task-ready">
            <div className="between"><b>{task.name}</b><code>{currentRound} / {total}</code></div>
            {currentRound < total ? <>
              <p>下一轮 {task.b ? currentRound % 2 ? 'B' : 'A' : 'A'} · {next.gear.name} · {next.project.build.name}</p>
              <label className="check"><input type="checkbox" checked={ready} onChange={e => setReady(e.target.checked)} />装备与准备状态已就绪</label>
              {previous && !previous.settlement && previous.report.reason === '完成' && <Button onClick={() => showRun(previous.id)}>确认上一轮结算</Button>}
              {playButtons(true)}
            </> : <p>任务轮次已完成。</p>}
          </div>}
          {playing && <Button icon={<Square size={14}/>} onClick={stop}>停止打桩 · F{controls.test_stop}</Button>}
          {armedTest && !playing && <div className="task-ready">
            <p className="armed-state"><Keyboard size={14}/> 已准备 · {armedTest.project}</p>
            <p className="muted">切到「{armedTest.target}」后按 F{controls.test_start} 开始。</p>
            <Button onClick={() => guard(async () => { await call('disarm_play'); await refresh() })}>取消准备</Button>
          </div>}
        </div>
      </section>
    </div>
    <div className="stack">
      <GearPanel group="A" project={project} value={a} onChange={setA} baseline={baseA} onBaseline={setBaseA} guard={guard} />
      {mode === 'ab' && <GearPanel group="B" project={other} value={b} onChange={setB} baseline={baseB} onBaseline={setBaseB} guard={guard}
        sharedArts={other.build.id === project.build.id ? a.arts : undefined}>
        <Field label="B 组输出轴"><select value={bProject} onChange={e => {
          setBProject(e.target.value)
          const picked = projects.find(p => p.id === e.target.value) ?? project
          if (picked.build.id === project.build.id) setB(prev => ({ ...prev, arts: a.arts }))
        }}><option value="">沿用当前方案</option>{projects.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></Field>
      </GearPanel>}
    </div>
  </div>
}

function GearPanel({ group, project, value, onChange, baseline, onBaseline, children, sharedArts, guard }: {
  group: string; project: Project; value: Gear; onChange: (gear: Gear) => void; baseline: Benchmark | null
  onBaseline: (b: Benchmark | null) => void; children?: ReactNode; sharedArts?: string; guard: Guard
}) {
  return <section className="panel content-panel">
    <div className="panel-title"><ClipboardCheck size={16}/><h2>{group} 组装备快照</h2><span className="spacer"/><kbd>{project.build.name}</kbd>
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
      <Field label="装备与词条"><textarea value={value.stats} rows={3} placeholder="套装、武器、属性和需要比较的词条" onChange={e => onChange({ ...value, stats: e.target.value })} /></Field>
      <Field label={sharedArts === undefined ? '武学与心法配置' : '沿用 A 组心法'}><textarea value={sharedArts ?? value.arts}
        readOnly={sharedArts !== undefined} rows={2} placeholder="心法名称、层数和其他影响输出的设置" onChange={e => onChange({ ...value, arts: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={!!value.graduation} onChange={e => onChange({ ...value, graduation: e.target.checked ? { percent: 0, method: '', version: '' } : null })} />记录装备毕业率</label>
      {value.graduation && <div className="form-grid">
        <NumberField label="毕业率" unit="%" step={0.01} value={value.graduation.percent} onValue={percent => onChange({ ...value, graduation: { ...value.graduation!, percent } })} />
        <Field label="毕业率口径版本"><input value={value.graduation.version} onChange={e => onChange({ ...value, graduation: { ...value.graduation!, version: e.target.value } })} /></Field>
        <Field label="毕业率计算口径"><input value={value.graduation.method} onChange={e => onChange({ ...value, graduation: { ...value.graduation!, method: e.target.value } })} /></Field></div>}
      <label className="check"><input type="checkbox" checked={!!baseline} onChange={e => onBaseline(e.target.checked ? { dps: 0, source: '' } : null)} />设置同流派同协议基准</label>
      {baseline && <div className="form-grid"><NumberField label="基准 DPS" min={0} step={0.01} value={baseline.dps} onValue={dps => onBaseline({ ...baseline, dps })} />
        <Field label="基准来源"><input value={baseline.source} onChange={e => onBaseline({ ...baseline, source: e.target.value })} /></Field></div>}
    </div>
  </section>
}

function Metric({ title, value, unit }: { title: string; value: number | null; unit?: string }) {
  return <div className="metric"><small>{title}</small><strong>{fmt(value)} {value != null && unit && <small>{unit}</small>}</strong></div>
}
function StatsPanel({ name, stats }: { name: string; stats: Stats }) {
  return <div className="group-stats"><h3>{name}</h3><div className="metric-grid"><Metric title="有效样本" value={stats.n}/><Metric title="平均 DPS" value={stats.mean}/>
    <Metric title="中位 DPS" value={stats.median}/><Metric title="输出达标率" value={stats.target_percent} unit="%"/></div>
    <div className="muted">DPS 范围 {fmt(stats.min)} – {fmt(stats.max)}</div></div>
}

export function Results({ runs, tasks, record, selected, select, settle, repeat, guard, evidence, capture, setEvidence, active }: {
  runs: RunSummary[]; tasks: Task[]; record: TestRun | null; selected: string; select: (id: string) => void
  settle: (id: string, data: Settlement) => Promise<void>; repeat: (r: TestRun) => void; guard: Guard; evidence: Evidence | null
  capture: () => void; setEvidence: (data: Evidence | null) => void; active: boolean
}) {
  const [scope, setScope] = useState('')
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const scopeRef = useRef('')
  const task = tasks.find(t => t.id === scope)
  const shown = runs.filter(r => !scope || r.run.task_id === scope)
  useEffect(() => {
    if (record?.task_id && scopeRef.current !== record.id) setScope(record.task_id)
    if (record) scopeRef.current=record.id
  }, [record?.id, record?.task_id])
  useEffect(() => {
    let cancelled=false
    if (!scope && !selected) { setComparison(null); return }
    void call<Comparison>('compare', { taskId: scope || null, runId: selected || null }).then(value => {
      if (!cancelled) setComparison(value)
    }).catch(e => { if (!cancelled) guard(() => { throw e }) })
    return () => { cancelled=true }
  }, [scope, selected, runs])
  return <div className="results">
    <section className="panel content-panel">
      <div className="panel-title"><BarChart3 size={17}/><h2>伤害对比</h2><span className="spacer"/>
        <select aria-label="统计任务" value={scope} onChange={e => setScope(e.target.value)}><option value="">全部轮次 · 查看所选记录</option>
          {tasks.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <Button icon={<Download size={14}/>} disabled={!comparison || !shown.length} onClick={() => guard(async () => download((task?.name || '打桩测试') + '.csv', comparison!.csv))}>导出 CSV</Button>
      </div>
      {comparison && (scope || selected) ? <div className="content compare">
        <StatsPanel name={task ? 'A · ' + task.a.gear.name : '所选轮次'} stats={comparison.a}/>
        {task?.b && <><StatsPanel name={'B · ' + task.b.gear.name} stats={comparison.b}/>
          <div className="lift"><small>B 相对 A</small><strong>{comparison.change == null ? '—' : (comparison.change > 0 ? '+' : '') + fmt(comparison.change) + '%'}</strong></div></>}
      </div> : <Empty>完成一轮测试并录入结算，即可比较 DPS。</Empty>}
    </section>
    <div className="split-page result-detail">
      <section className="panel content-panel"><div className="panel-title"><Activity size={16}/><h2>测试记录</h2><span className="spacer"/><span className="sub-count">{shown.length} 轮</span></div>
        <div className="content list">
          {!shown.length && <Empty>当前没有测试记录。</Empty>}
          {shown.map(({ run, exclusion }) => <button type="button" className={selected === run.id ? 'on' : ''} key={run.id} onClick={() => select(run.id)}>
            <b>{run.task_id ? `第 ${run.round + 1} 轮 · ${run.group} · ` : ''}{run.snapshot.gear.name} <code>{run.settlement?.dps != null ? fmt(run.settlement.dps) + ' DPS' : '—'}</code></b>
            <small>{stamp(run.created_at)} · {run.snapshot.project.build.name} · {exclusion || '有效样本'}</small>
          </button>)}
        </div>
      </section>
      <section className="panel content-panel"><div className="panel-title"><ClipboardCheck size={16}/><h2>轮次结算</h2><span className="spacer"/>{record && <Button onClick={() => repeat(record)} disabled={active}>按快照重测</Button>}</div>
        {record ? <Score key={record.id} record={record} guard={guard} settle={settle} evidence={evidence} capture={capture} setEvidence={setEvidence} active={active}/>
          : <Empty>选择一轮测试查看调度与结算。</Empty>}
      </section>
    </div>
  </div>
}
function Score({ record, guard, settle, evidence, capture, setEvidence, active }: {
  record: TestRun; guard: Guard; settle: (id: string, data: Settlement) => Promise<void>; evidence: Evidence | null
  capture: () => void; setEvidence: (data: Evidence | null) => void; active: boolean
}) {
  const [raw, setRaw] = useState<OcrRead | null>(record.settlement?.ocr ?? null)
  const [damage, setDamage] = useState(record.settlement?.damage?.toString() ?? '')
  const [dps, setDps] = useState(record.settlement?.dps?.toString() ?? '')
  const [duration, setDuration] = useState(record.settlement?.duration_us != null ? String(ms(record.settlement.duration_us)) : '')
  const [note, setNote] = useState(record.settlement?.timing_note ?? '')
  const [observed, setObserved] = useState(record.settlement?.observation ?? '')
  const [exclusion, setExclusion] = useState(record.settlement?.exclusion ?? '')
  const [override, setOverride] = useState(record.settlement?.include_outside_tolerance ?? false)
  const [region, setRegion] = useState<Region>(() => record.settlement?.ocr?.region ?? { x:0,y:0,width:0,height:0,dpi:96,scale:2,language:'' })
  const [loading, setLoading] = useState(false)
  const [logLimit, setLogLimit] = useState(60)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const img = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!evidence) return
    if (record.settlement?.image_id !== evidence.info.id) {
      setRaw(null);setRegion(r => ({ ...r, x:0, y:0, width:evidence.info.width,height:evidence.info.height,dpi:evidence.info.dpi }))
    } else if (!record.settlement?.ocr) {
      setRegion(r => ({ ...r, x:0, y:0, width:evidence.info.width,height:evidence.info.height,dpi:evidence.info.dpi }))
    }
  }, [evidence?.info.id])
  const metrics = record.report.metrics
  const pixel = (e: PointerEvent) => {
    const r = img.current!.getBoundingClientRect()
    return { x:Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * evidence!.info.width),
      y:Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * evidence!.info.height) }
  }
  function selectRegion(e: PointerEvent) {
    if (!startRef.current) return
    const start = startRef.current
    const p = pixel(e)
    setRegion(r => ({ ...r, x:Math.min(start.x,p.x), y:Math.min(start.y,p.y), width:Math.abs(p.x-start.x), height:Math.abs(p.y-start.y) }))
  }
  const recognize = () => guard(async () => {
    if (!evidence) throw Error('请先选择结算截图')
    setLoading(true)
    try {
      const read = await call<OcrRead>('recognize_image', { id: evidence.info.id, region })
      setRaw(read)
      if (read.damage != null) setDamage(String(read.damage))
      if (read.dps != null) setDps(String(read.dps))
      if (read.duration_us != null) setDuration(String(ms(read.duration_us)))
    } finally { setLoading(false) }
  })
  return <div className="content score">
    <div className="between"><b>{record.snapshot.project.name} · {record.report.reason}</b><small className="muted">实测执行 {seconds(record.report.elapsed_us)} s</small></div>
    <div className="metric-grid">
      <Metric title="P50" value={ms(metrics.p50_us)} unit="ms"/><Metric title="P95" value={ms(metrics.p95_us)} unit="ms"/>
      <Metric title="最大偏差" value={ms(metrics.max_us)} unit="ms"/><Metric title="长轴漂移" value={ms(metrics.drift_us)} unit="ms"/>
    </div>
    <details><summary>本轮快照与输入日志 · {record.report.events.length} 事件</summary>
      <p className="muted">{record.target.title} · {record.snapshot.project.game_version} · {record.snapshot.project.template_version} · {record.snapshot.gear.arts || '心法未填写'}</p>
      <div className="row"><Button onClick={() => guard(async () => download(record.id + '.json', JSON.stringify(record,null,2)))}>导出完整快照</Button></div>
      {record.report.cleanup.length > 0 && <p className="muted">{record.report.cleanup.join('、')}</p>}
      <div className="table-scroll log"><table><thead><tr><th>输入</th><th>计划 ms</th><th>发送 ms</th><th>偏差 ms</th></tr></thead>
        <tbody>{record.report.events.slice(0,logLimit).map((e,i) => <tr key={i}><td>{keyLabel(e.code)} {e.op}</td><td>{fmt(ms(e.planned_us))}</td><td>{fmt(ms(e.actual_us))}</td><td>{fmt(ms(e.error_us))}</td></tr>)}</tbody></table></div>
      {record.report.events.length > logLimit && <Button onClick={() => setLogLimit(l => l+100)}>显示更多事件</Button>}
    </details>
    <div className="form-grid three">
      <Field label="总伤害"><input type="number" step="any" min={0} value={damage} onChange={e => setDamage(e.target.value)} /></Field>
      <Field label="DPS"><input type="number" step="any" min={0} value={dps} onChange={e => setDps(e.target.value)} /></Field>
      <Field label="实际结算时长 ms"><input type="number" step="0.001" min={0} value={duration} onChange={e => setDuration(e.target.value)} /></Field>
    </div>
    <div className="row"><Button icon={<Camera size={15}/>} disabled={active || loading} onClick={capture}>3 秒后截取目标窗口</Button>
      <Button icon={<Upload size={15}/>} disabled={loading} onClick={() => guard(async () => {
        const path=await pick(['png','jpeg','jpg'], '结算截图')
        if (!path) return
        const info=await call<ImageInfo>('import_image', { path, dpi:region.dpi })
        setEvidence(await call<Evidence>('load_image', { id:info.id }))
      })}>载入原图</Button></div>
    {evidence && <div className="evidence">
      <p className="muted">{evidence.info.width} × {evidence.info.height} px · {evidence.info.dpi} DPI · 拖动框选结算区</p>
      <div className="screenshot" onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId); startRef.current=pixel(e);selectRegion(e)
      }} onPointerMove={selectRegion} onPointerUp={e => {selectRegion(e);startRef.current=null}} onPointerCancel={() => {startRef.current=null}}>
        <img ref={img} src={evidence.url} alt="未裁剪的结算原图" draggable={false} />
        <div className="region" style={{ left:100*region.x/evidence.info.width+'%',top:100*region.y/evidence.info.height+'%',
          width:100*region.width/evidence.info.width+'%',height:100*region.height/evidence.info.height+'%' }} />
      </div>
      <details><summary>OCR 像素区域与 DPI</summary><div className="form-grid three">
        {(['x','y','width','height','dpi','scale'] as const).map((key,i) => <NumberField key={key} label={['左上 X','左上 Y','宽','高','DPI','放大倍数'][i]}
          min={key==='scale' ? 1 : 0} value={region[key]} onValue={n => setRegion(r => ({ ...r, [key]:n }))} />)}
        <Field label="OCR 语言"><select value={region.language} onChange={e => setRegion(r => ({ ...r, language:e.target.value }))}>
          <option value="">跟随 Windows</option><option value="zh-Hans">简体中文</option><option value="zh-Hant">繁體中文</option><option value="en-US">English</option>
        </select></Field>
      </div></details>
      <Button icon={<ScanLine size={15}/>} onClick={recognize} disabled={loading}>{loading ? '识别中…' : '识别结算区域'}</Button>
      {raw && <div className="ocr"><small>OCR 原文 · {raw.engine_language}</small><pre>{raw.text}</pre></div>}
    </div>}
    <Field label="技能实际释放或录像核对"><textarea rows={2} value={observed} onChange={e => setObserved(e.target.value)} placeholder="记录观察结果或录像位置" /></Field>
    <div className="form-grid"><Field label="计时备注"><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      <Field label="排除原因"><input value={exclusion} onChange={e => setExclusion(e.target.value)} placeholder="填写后排除本轮" /></Field></div>
    <label className="check"><input type="checkbox" checked={override} onChange={e => setOverride(e.target.checked)} />复核后纳入超出时长容差的记录</label>
    <Button primary onClick={() => guard(async () => {
      if ((!damage || !dps || !duration) && !exclusion.trim()) throw Error('请填写总伤害、DPS 和实际时长，或注明排除原因')
      await settle(record.id, { damage:damage ? Number(damage) : null,dps:dps ? Number(dps) : null,duration_us:duration ? us(duration) : null,
        timing_note:note,image_id:evidence?.info.id ?? null,ocr:raw,observation:observed,exclusion,include_outside_tolerance:override })
    })}>确认结算并保存</Button>
  </div>
}
