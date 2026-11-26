import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { listen } from '@tauri-apps/api/event'
import { Activity, ArrowDownToLine, BarChart3, CircleDot, Clock3, Crosshair, FilePlus2, FlaskConical,
  GitBranch, Keyboard, Play, Save, Square, Swords, Upload, X } from 'lucide-react'
import { Editor } from './Editor'
import { Configuration, Records, WindowField, previewImage } from './Configuration'
import { Results, TestLab } from './TestLab'
import { call, download, pick, type Guard } from './ipc'
import type { Boot, Completion, Evidence, Phase, PlayRequest, Project, Recording, RecordingPreview, Settlement, Target, TestRun } from './types'
import { blank, id, seconds } from './timing'
import { Button, Field, IconButton } from './ui'
import { WindowBar } from './WindowBar'
import './style.css'

type Page = 'editor' | 'keys' | 'record' | 'test' | 'results'
type History = { back: Project[]; current: Project | null; forward: Project[] }
const tabs = [
  ['editor', '节点排轴', GitBranch], ['keys', '键位与流派', Keyboard], ['record', '手打录制', CircleDot],
  ['test', '打桩测试', FlaskConical], ['results', '结果对比', BarChart3],
] as const
const headings = {
  editor: ['排轴工作台', '技能、走位与武器切换'],
  keys: ['键位与流派', '选择内置方案，按游戏设置调整键位'],
  record: ['手打录制', '选好起手武学，录下技能和走位'],
  test: ['打桩测试', '固定测试条件，确认装备后执行'],
  results: ['结果对比', '录入结算，核对调度表现与装备差异'],
}
const phaseLabels = { play: '回放', record: '录制', image: '截图' }

function App() {
  const [page, setPage] = useState<Page>('editor')
  const [boot, setBoot] = useState<Boot | null>(null)
  const [history, setHistory] = useState<History>({ back: [], current: null, forward: [] })
  const [serialized, setSerialized] = useState('')
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [windows, setWindows] = useState<Target[]>([])
  const [target, setTarget] = useState<Target>()
  const [delay, setDelay] = useState(3000)
  const [motion, setMotion] = useState(false)
  const [recordStarter, setRecordStarter] = useState<{ projectId: string; weapon: number }>()
  const [phase, setPhase] = useState<Phase | null>(null)
  const [countdownEnd, setCountdownEnd] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const [recordId, setRecordId] = useState('')
  const [preview, setPreview] = useState<RecordingPreview | null>(null)
  const [runId, setRunId] = useState('')
  const [run, setRun] = useState<TestRun | null>(null)
  const [evidence, setEvidence] = useState<Evidence | null>(null)
  const [modal, setModal] = useState<'new' | 'rename' | 'copy' | null>(null)
  const [draftName, setDraftName] = useState('')
  const [repeat, setRepeat] = useState<TestRun | null>(null)
  const [repeatConfirmed, setRepeatConfirmed] = useState(false)
  const runRef = useRef('')
  const pendingImage = useRef('')
  const saving = useRef(false)
  const project = history.current
  const dirty = !!project && JSON.stringify(project) !== serialized
  const active = phase?.kind ?? boot?.active
  const notify = useCallback((text: string, error = false) => setMessage({ text, error }), [])
  const guard: Guard = useCallback(action => {
    void Promise.resolve().then(action).catch(e => notify(e instanceof Error ? e.message : String(e), true))
  }, [notify])
  const selectProject = useCallback((p: Project, saved = true) => {
    setHistory({ back: [], current: p, forward: [] });setSerialized(saved ? JSON.stringify(p) : '')
  }, [])
  const commit = (p: Project) => setHistory(h => ({ back: [...h.back.slice(-59), h.current!], current: p, forward: [] }))
  const updateLayout = (p: Project) => setHistory(h => h.current?.id === p.id ? {
    ...h, current: { ...h.current, rotation: { ...h.current.rotation, layout: { ...h.current.rotation.layout, viewport: p.rotation.layout.viewport } } },
  } : h)
  const undo = () => setHistory(h => h.back.length ? { back: h.back.slice(0, -1), current: h.back.at(-1)!, forward: [h.current!, ...h.forward] } : h)
  const redo = () => setHistory(h => h.forward.length ? { back: [...h.back,h.current!], current:h.forward[0], forward:h.forward.slice(1) } : h)
  const refresh = useCallback(async () => { setBoot(await call<Boot>('bootstrap')) }, [])
  const refreshWindows = useCallback(() => guard(async () => {
    const next = await call<Target[]>('list_windows')
    setWindows(next)
    setTarget(old => next.find(w => w.hwnd === old?.hwnd && w.pid === old?.pid))
  }), [guard])
  const showRun = useCallback((key: string) => {
    setPage('results')
    runRef.current = key
    setRunId(key);setRun(null);setEvidence(null)
    guard(async () => {
      const row = await call<TestRun>('run_detail', { id: key })
      if (runRef.current !== key) return
      setRun(row)
      if (row.settlement?.image_id) {
        const image = await previewImage(row.settlement.image_id)
        if (runRef.current === key) setEvidence(image)
      }
    })
  }, [guard])
  useEffect(() => {
    guard(async () => {
      const data = await call<Boot>('bootstrap')
      setBoot(data)
      selectProject(data.projects[0] ?? data.presets[0])
      refreshWindows()
    })
    let disposed = false
    const listeners = [
      listen<Phase>('phase', ({ payload }) => {
        if (disposed) return
        setPhase(payload)
        if (payload.state === 'countdown') { setClock(Date.now());setCountdownEnd(Date.now() + payload.elapsed_us / 1000) }
      }),
      listen<Completion>('operation', ({ payload }) => {
        if (disposed) return
        setPhase(null)
        guard(async () => {
          await refresh()
          if (payload.error) { notify(payload.error, true);return }
          if (payload.kind === 'record' && payload.id) { setRecordId(payload.id);setPage('record');notify('原始录制已保存') }
          if (payload.kind === 'play' && payload.id) { showRun(payload.id);notify('回放已结束，输入日志已保存') }
          if (payload.kind === 'image' && payload.id && pendingImage.current === runRef.current) {
            setEvidence(await previewImage(payload.id));notify('原图已保存')
          }
        })
      }),
    ]
    return () => { disposed = true;for (const stop of listeners) void stop.then(clean => clean()) }
  }, [guard, notify, refresh, refreshWindows, selectProject, showRun])
  useEffect(() => {
    if (phase?.state !== 'countdown') return
    const timer = window.setInterval(() => setClock(Date.now()), 100)
    return () => clearInterval(timer)
  }, [phase?.state])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.error ? 9000 : 3500)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    let cancelled = false
    setPreview(null)
    if (recordId) guard(async () => {
      const item = await call<RecordingPreview>('recording_detail', { id:recordId })
      if (!cancelled) setPreview(item)
    })
    return () => { cancelled = true }
  }, [recordId, guard])

  async function saveProject(p: Project) {
    if (saving.current) return
    saving.current = true
    try {
      const saved = await call<Project>('save_project', { project: p })
      setHistory(h => {
        if (h.current?.id === p.id && h.current !== p) return h
        return h.current?.id === saved.id ? { ...h, current:saved } : { back:[],current:saved,forward:[] }
      })
      setSerialized(JSON.stringify(saved));await refresh();notify('方案已保存')
    } finally { saving.current = false }
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && project) { e.preventDefault();guard(() => saveProject(project)) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  if (!boot || !project) return <div className="app"><WindowBar guard={guard}/><div className="boot-screen">
    <p>{message?.error ? message.text : '正在打开本地工作台…'}</p></div></div>
  const chooseProject = (p: Project) => {
    if (dirty && !window.confirm('当前方案有未保存的更改，切换方案？')) return
    selectProject(p)
  }
  const openModal = (mode: NonNullable<typeof modal>) => {setDraftName(mode === 'copy' ? project.name + ' · 副本' : mode === 'new' ? project.build.name + ' · 新轴' : project.name);setModal(mode)}
  const submitModal = () => guard(async () => {
    const name = draftName.trim()
    if (!name) throw Error('请输入方案名称')
    const copy = { ...project, id:modal === 'rename' ? project.id : id(), name, rotation: { ...project.rotation, name } }
    if (modal === 'new') selectProject(blank(copy), false)
    else if (modal === 'copy') await saveProject(copy)
    else commit(copy)
    setModal(null)
  })
  const targetUI = <WindowField targets={windows} target={target} onChange={setTarget} refresh={refreshWindows} />
  const startingWeapon = recordStarter?.projectId === project.id ? recordStarter.weapon : project.rotation.starting_weapon
  const recordRequest = () => {
    if (!target) throw Error('请先选择目标窗口')
    return { project: { ...project, rotation: { ...project.rotation, starting_weapon: startingWeapon } }, target, motion, delay_ms:delay }
  }
  const stop = () => guard(() => call<void>('stop'))
  const play = async (request: PlayRequest) => { await call('start_play', { request });await refresh() }
  const saveSettlement = async (id: string, data: Settlement) => {
    const updated = await call<TestRun>('save_settlement', { id, settlement:data })
    if (id === runRef.current) setRun(updated)
    await refresh();notify('结算已入库')
  }
  return <div className="app">
    <WindowBar guard={guard}/>
    <header className="topbar">
      <nav aria-label="工作台导航">{tabs.map(([key,label,Icon]) => <button key={key} type="button" className={page === key ? 'on' : ''}
        aria-current={page === key ? 'page' : undefined} onClick={() => setPage(key)}><Icon size={16}/>{label}</button>)}</nav>
      <span className="spacer" />
      <div className="header-actions">
        <IconButton label="导入轴方案" onClick={() => guard(async () => {
          const path = await pick(['json'],'轴方案 JSON')
          if (!path) return
          const data = await call<Project>('read_json', { path })
          const imported = { ...data, id:id() }
          await call('validate_project', { project:imported });await saveProject(imported);setPage('editor')
        })}><Upload size={16}/></IconButton>
        <IconButton label="导出轴方案" onClick={() => guard(async () => {
          await call('validate_project', { project });await download(project.name + '.json', JSON.stringify(project,null,2))
        })}><ArrowDownToLine size={16}/></IconButton>
        <Button primary icon={<Save size={15}/>} onClick={() => guard(() => saveProject(project))}>保存方案</Button>
      </div>
    </header>
    <main className={`workbench page-${page}`}>
      <div className="page-heading">
        <div><h1>{headings[page][0]}</h1><p>{headings[page][1]}</p></div>
        <div className="heading-status">
          <div className="status-indicator"><i className={active ? 'amber' : ''}/>{active ? phaseLabels[active] + '中' : '本地工作区'}</div>
          {active ? <Button primary icon={<Square size={15}/>} onClick={stop}>停止 · F{active === 'play' ? boot.controls.test_stop : boot.controls.stop}</Button>
            : page === 'editor' && <Button primary icon={<Play size={15}/>} onClick={() => setPage('test')}>前往打桩</Button>}
        </div>
      </div>
      <div className="projectbar">
        <Swords size={16}/><select aria-label="选择流派模板" value={boot.presets.some(p => p.build.id === project.build.id) ? project.build.id : ''} onChange={e => {
          const p = boot.presets.find(p => p.build.id === e.target.value)
          if (p) chooseProject(p)
        }}><option value="" disabled>自定义流派</option>{boot.presets.map(p => <option key={p.id} value={p.build.id}>{p.build.name}</option>)}</select>
        <span className="slash">/</span>
        <select aria-label="打开方案" value={project.id} onChange={e => {
          const p=[...boot.projects,...boot.presets].find(p => p.id === e.target.value)
          if (p) chooseProject(p)
        }}>{![...boot.projects,...boot.presets].some(p => p.id===project.id) && <option value={project.id}>{project.name}</option>}
          <optgroup label="已保存方案">{boot.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
          <optgroup label="内置示例">{boot.presets.filter(p => !boot.projects.some(s => s.id === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
        </select>
        <span className="edited">{dirty ? '未保存' : boot.projects.some(p => p.id === project.id) ? '已保存' : '内置示例'}</span>
        <span className="spacer"/><Button icon={<FilePlus2 size={14}/>} onClick={() => openModal('new')}>新建空轴</Button>
        <Button onClick={() => openModal('rename')}>重命名</Button><Button onClick={() => openModal('copy')}>另存为</Button>
      </div>
      {boot.warning && <div className="inline-error shortcut-warning">{boot.warning}</div>}
      {phase && <div className="phase-strip" role="status"><Activity size={15}/>
        <strong>{phaseLabels[phase.kind]} · {phase.state === 'countdown' ? '倒计时' : '进行中'}</strong>
        <code>{phase.state === 'countdown' ? Math.max(0, (countdownEnd-clock)/1000).toFixed(1) : seconds(phase.elapsed_us)} s</code>
        {phase.state === 'active' && <span>{phase.count} 个输入事件</span>}<span className="spacer"/>
        {phase.state === 'countdown' && <span>请切到所选目标窗口</span>}</div>}
      {page === 'editor' && <Editor key={project.id} project={project} commit={commit} layout={updateLayout} guard={guard}
        undo={undo} redo={redo} canUndo={!!history.back.length} canRedo={!!history.forward.length} phase={phase}/>}
      {page === 'keys' && <Configuration project={project} controls={boot.controls} commit={commit} guard={guard}
        saveControls={controls => guard(async () => { await call('set_controls', { controls, project });await refresh();notify('全局控制键已更新') })} />}
      {page === 'record' && <Records records={boot.recordings} chosen={recordId} choose={setRecordId} preview={preview} delay={delay} setDelay={setDelay}
        targetUI={targetUI} motion={motion} setMotion={setMotion} running={active === 'record'} armedWeapon={boot.armed_weapon} controls={boot.controls} stop={stop} guard={guard}
        project={project} startingWeapon={startingWeapon} setStartingWeapon={weapon => setRecordStarter({ projectId: project.id, weapon })}
        start={() => guard(async () => { await call('start_record', { request:recordRequest() });await refresh() })}
        arm={() => guard(async () => { await call('arm_record', { request:recordRequest() });await refresh();notify(`录制已就绪。切到目标窗口后按 F${boot.controls.record}`) })}
        convert={(key,from,to) => guard(async () => {
          const next = await call<Project>('convert_recording', { id:key, fromUs:from, toUs:to })
          selectProject(next,false);setPage('editor');notify('已生成编辑副本')
        })}
        rename={(key,name) => guard(async () => { await call('rename_recording', { id:key,name });await refresh() })}
        importRaw={() => guard(async () => {
          const path = await pick(['json'],'录制 JSON')
          if (!path) return
          const data = await call<Recording>('read_json', { path })
          const key = await call<string>('import_recording', { recording:data })
          await refresh();setRecordId(key);notify('已导入原始录制')
        })} />}
      <div className="lab-holder" hidden={page !== 'test'}><TestLab key={project.id} project={project} projects={boot.projects} tasks={boot.tasks} runs={boot.runs}
        target={target} targetUI={targetUI} guard={guard} active={!!active} refresh={refresh} play={play} showRun={showRun}
        controls={boot.controls} armedTest={boot.armed_test} playing={active === 'play'} stop={stop}/></div>
      {page === 'results' && <Results tasks={boot.tasks} runs={boot.runs} selected={runId} select={showRun} record={run} guard={guard}
        settle={saveSettlement} evidence={evidence} setEvidence={setEvidence} active={!!active}
        repeat={r => {setRepeat(r);setRepeatConfirmed(false)}}
        capture={() => guard(async () => {
          if (!target) throw Error('请在录制或打桩测试页选择目标窗口')
          pendingImage.current=runRef.current
          await call('capture_image', { target,delayMs:3000 });await refresh()
        })} />}
    </main>
    <footer><span><i/> SQLite 本地存储</span><span><Crosshair size={12}/>{project.build.weapons[project.rotation.starting_weapon]} 起手</span>
      <span><Clock3 size={12}/>{project.rotation.calibration}</span><span className="spacer"/>
      <span>录制 F{boot.controls.record} / F{boot.controls.stop} · 打桩 F{boot.controls.test_start} / F{boot.controls.test_stop}</span></footer>
    {message && <div className={`toast ${message.error ? 'bad' : ''}`} role={message.error ? 'alert' : 'status'}>{message.text}
      <IconButton label="关闭通知" onClick={() => setMessage(null)}><X size={15}/></IconButton></div>}
    {modal && <div className="overlay"><div className="dialog" role="dialog" aria-modal aria-label="管理方案"><div className="panel-title"><h2>{{ new:'新建空轴',rename:'重命名方案',copy:'另存为方案' }[modal]}</h2></div>
      <div className="content"><Field label="方案名称"><input autoFocus value={draftName} onChange={e => setDraftName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') submitModal();if (e.key === 'Escape') setModal(null) }} /></Field>
        <div className="row end"><Button onClick={() => setModal(null)}>取消</Button><Button primary onClick={submitModal}>确定</Button></div></div></div></div>}
    {repeat && <div className="overlay"><div className="dialog" role="dialog" aria-modal aria-label="按快照重测">
      <div className="panel-title"><h2>按历史快照重测</h2></div><div className="content">{targetUI}
        <p>{repeat.snapshot.gear.name} · {repeat.snapshot.project.name}</p>
        <label className="check"><input type="checkbox" checked={repeatConfirmed} onChange={e => setRepeatConfirmed(e.target.checked)} />装备、心法和木桩状态已就绪</label>
        <div className="row end"><Button onClick={() => setRepeat(null)}>取消</Button><Button primary disabled={!target || !repeatConfirmed}
          onClick={() => guard(async () => {
            if (!target) return
            await play({ variant:repeat.snapshot,protocol:repeat.protocol,target,delay_ms:3000,repeat_run:repeat.id });setRepeat(null)
          })}>倒计时执行</Button></div></div></div></div>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
