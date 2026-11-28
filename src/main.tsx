import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Activity, ArrowDownToLine, Camera, FilePlus2,
  GitBranch, Keyboard, Save, Square, Swords, Upload, X } from 'lucide-react'
import { Editor } from './Editor'
import { Configuration, Records, WindowField } from './Configuration'
import { TestLab } from './TestLab'
import { Screenshots } from './Screenshots'
import { call, download, pick, type Guard } from './ipc'
import type { Boot, Completion, Controls, KeymapConfig, Phase, PlayRequest, Project, Recording, RecordingPreview, Target } from './types'
import { blank, id, seconds } from './timing'
import { Button, IconButton, PromptDialog } from './ui'
import { WindowBar } from './WindowBar'
import { UpdateDialog } from './UpdateDialog'
import { chooseTarget, saveQueue, useSavedState, WorkspaceProvider, type SaveStatus, type Workspace } from './workspace'
import './style.css'

type Page = 'editor' | 'keys' | 'record' | 'test' | 'results'
type History = { back: Project[]; forward: Project[] }
const tabs = [
  ['editor', '排轴与打桩', GitBranch], ['keys', '键位与流派', Keyboard], ['results', '截图与伤害', Camera],
] as const
const headings = {
  editor: '排轴工作台', keys: '键位与流派', record: '手打录制', test: '打桩测试', results: '截图与伤害',
}
const phaseLabels = { play: '回放', record: '录制', image: '截图' }
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000
const keymapKey = (project: Project) => `keymap:${project.build.id}`
function withKeymap(project: Project, config?: KeymapConfig): Project {
  if (!config) return project
  return { ...project, keymap_profiles: config.keymap_profiles,
    keymap: { ...config.keymap, bindings: { ...project.keymap.bindings, ...config.keymap.bindings } } }
}

function App() {
  const [boot, setBoot] = useState<Boot | null>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [status, reportSave] = useState<SaveStatus>({ saving: false, error: '' })
  const [saves] = useState(() => saveQueue(reportSave))
  const workspaceRef = useRef<Workspace>({})
  const [values, setValues] = useState(workspaceRef.current)
  const edit = useCallback((key: string, update: (previous: unknown) => unknown) => {
    const previous = workspaceRef.current[key]
    const value = update(previous)
    if (Object.is(previous, value)) return
    const next = { ...workspaceRef.current, [key]: value }
    workspaceRef.current = next
    setValues(next)
    saves.schedule(`workspace:${key}`, () => call('save_workspace', { key, value }))
  }, [saves])
  const workspace = { values, edit }
  const [savedPage, setPage] = useSavedState<Page>('page', 'editor', workspace)
  const page = savedPage === 'record' || savedPage === 'test' ? 'editor' : savedPage
  const [projectId, setProjectId] = useSavedState('project', '', workspace)
  const [recordId, setRecordId] = useSavedState('record', '', workspace)
  const [imageId, setImageId] = useSavedState('screenshot', '', workspace)
  const [preferredTarget, setTarget] = useSavedState<Target | null>('target', null, workspace)
  const [delay, setDelay] = useSavedState('record-delay', 3000, workspace)
  const [motion, setMotion] = useSavedState('record-motion', false, workspace)
  const [controls, setControls] = useSavedState<Controls | undefined>('controls', boot?.controls, workspace)
  const [controlError, setControlError] = useState('')
  const [history, setHistory] = useState<History>({ back: [], forward: [] })
  const edited = useRef(new Map<string, Project>())
  const [edits, setEdits] = useState(edited.current)
  const [windows, setWindows] = useState<Target[]>([])
  const [phase, setPhase] = useState<Phase | null>(null)
  const [countdownEnd, setCountdownEnd] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const [preview, setPreview] = useState<RecordingPreview | null>(null)
  const [modal, setModal] = useState<'new' | 'rename' | 'copy' | null>(null)
  const [showUpdate, setShowUpdate] = useState(false)
  const [availableUpdate, setAvailableUpdate] = useState<string | null | undefined>(undefined)
  const notifiedUpdate = useRef<string | null>(null)
  const activeRef = useRef(false)
  const projects = [...edits.values(), ...(boot?.projects.filter(p => !edits.has(p.id)) ?? [])]
  const catalog = [...projects, ...(boot?.presets.filter(p => !projects.some(saved => saved.id === p.id)) ?? [])]
  const selected = catalog.find(p => p.id === projectId) ?? catalog[0]
  const keymap = selected ? values[keymapKey(selected)] as KeymapConfig | undefined : undefined
  const project = useMemo(() => withKeymap(selected, keymap), [selected, keymap])
  const [startingWeapon, setStartingWeapon] = useSavedState(`record-weapon:${project?.id}`, project?.rotation.starting_weapon ?? 0, workspace)
  const target = chooseTarget(windows, preferredTarget)
  const active = phase?.kind ?? boot?.active
  activeRef.current = !!active
  const notify = useCallback((text: string, error = false) => setMessage({ text, error }), [])
  useEffect(() => {
    if (!isTauri() || !boot) return
    let disposed = false
    const checkSilently = async () => {
      if (activeRef.current) return
      try {
        const latest = await call<string | null>('check_update')
        if (disposed) return
        setAvailableUpdate(latest)
        if (latest && notifiedUpdate.current !== latest) {
          notifiedUpdate.current = latest
          notify(`发现新版本 v${latest}，点击标题栏云下载图标即可更新`)
        }
      } catch {}
    }
    void checkSilently()
    const timer = window.setInterval(() => void checkSilently(), UPDATE_CHECK_INTERVAL_MS)
    return () => { disposed = true; clearInterval(timer) }
  }, [!!boot, notify])
  const guard: Guard = useCallback(action => {
    void Promise.resolve().then(action).catch(e => notify(e instanceof Error ? e.message : String(e), true))
  }, [notify])
  const writeProject = useCallback((p: Project) => {
    function display(candidate: Project) {
      edited.current = new Map(edited.current).set(candidate.id, candidate)
      setEdits(edited.current)
    }
    display(p)
    saves.schedule(`project:${p.id}`, async () => {
      const saved = await call<Project>('save_project', { project: p })
      if (edited.current.get(p.id) === p) display({ ...p, created_at: saved.created_at, updated_at: saved.updated_at })
    })
  }, [saves])
  const chooseProject = (p: Project) => {
    if (project && project.build.id !== p.build.id) edit(`last-build:${project.build.id}`, () => project.id)
    setProjectId(p.id)
    edit(`last-build:${p.build.id}`, () => p.id)
    setHistory({ back: [], forward: [] })
  }
  const commit = (p: Project) => {
    const before = edited.current.get(project.id) ?? project
    writeProject(p)
    if (p.id === before.id) setHistory(h => ({ back: [...h.back.slice(-59), before], forward: [] }))
    else chooseProject(p)
  }
  const configureKeys = (config: KeymapConfig) => {
    edit(keymapKey(project), () => config)
    if (boot?.armed_test && config.keymap.bindings !== project.keymap.bindings) guard(async () => {
      await call('disarm_play')
      setBoot(old => old && { ...old, armed_test: null })
    })
  }
  const undo = () => {
    const previous = history.back.at(-1)
    if (!previous) return
    writeProject(previous)
    setHistory({ back: history.back.slice(0, -1), forward: [project, ...history.forward] })
  }
  const redo = () => {
    const [next, ...forward] = history.forward
    if (!next) return
    writeProject(next)
    setHistory({ back: [...history.back, project], forward })
  }
  const refresh = useCallback(async () => {
    const data = await call<Boot>('bootstrap')
    setBoot(data)
    return data
  }, [])
  const refreshWindows = useCallback(() => guard(async () => {
    setWindows(await call<Target[]>('list_windows'))
  }), [guard])
  const showShot = useCallback((key: string) => {
    edit('page', () => 'results')
    edit('screenshot', () => key)
  }, [edit])
  useEffect(() => {
    guard(async () => {
      const data = await call<Boot>('bootstrap')
      workspaceRef.current = data.workspace
      setValues(data.workspace)
      setBoot(data)
      refreshWindows()
    })
    let disposed = false
    const listeners = [
      listen<Phase>('phase', ({ payload }) => {
        if (disposed) return
        setPhase(payload)
        if (payload.state !== 'active') { setClock(Date.now());setCountdownEnd(Date.now() + payload.elapsed_us / 1000) }
      }),
      listen<Completion>('operation', ({ payload }) => {
        if (disposed) return
        setPhase(null)
        guard(async () => {
          await refresh()
          if (payload.error) { notify(payload.error, true);return }
          if (payload.kind === 'record' && payload.id) {
            edit('record', () => payload.id)
            edit('page', () => 'editor')
            notify('原始录制已保存')
          }
          const shot = payload.kind === 'image' ? payload.id : payload.image_id
          if (shot) showShot(shot)
          if (payload.capture_error) notify('结算截图失败。' + payload.capture_error, true)
          else if (payload.kind === 'play' && !shot) notify('本轮回放已结束')
        })
      }),
    ]
    return () => { disposed = true;for (const stop of listeners) void stop.then(clean => clean()) }
  }, [edit, guard, notify, refresh, refreshWindows, showShot])
  useEffect(() => {
    if (!boot || active || page === 'keys') return
    const timer = window.setInterval(refreshWindows, 3500)
    return () => clearInterval(timer)
  }, [!!boot, active, page, refreshWindows])
  useEffect(() => {
    if (!phase || phase.state === 'active') return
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
  const pendingControls = !!(boot && controls && (Object.keys(controls) as (keyof Controls)[]).some(key => controls[key] !== boot.controls[key]))
  useEffect(() => {
    if (!pendingControls) { setControlError('');return }
    if (active || !project || !controls) return
    saves.schedule('controls', async () => {
      if (workspaceRef.current.controls !== controls) return
      try {
        const candidate = edited.current.get(project.id) ?? project
        const warning = await call<string>('set_controls', { controls, project: withKeymap(candidate, workspaceRef.current[keymapKey(candidate)] as KeymapConfig | undefined) })
        setBoot(old => old && { ...old, controls, warning, armed_weapon: null, armed_test: null })
        setControlError('')
      } catch (error) { setControlError(String(error)) }
    })
  }, [active, controls, pendingControls, project, saves])
  const flushInput = useCallback(async () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    await Promise.resolve()
    await saves.flush(true)
  }, [saves])
  useEffect(() => {
    if (!isTauri()) return
    const unlisten = getCurrentWindow().onCloseRequested(event => {
      event.preventDefault()
      guard(async () => { await flushInput();await call('finish_close') })
    })
    return () => { void unlisten.then(stop => stop()) }
  }, [flushInput, guard])
  async function saveProject() {
    if (!projects.some(p => p.id === project.id)) writeProject(project)
    await flushInput()
    notify('方案已保存')
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && project) { e.preventDefault();guard(saveProject) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  if (!boot || !project) return <div className="app"><WindowBar guard={guard}/><div className="boot-screen">
    <p>{message?.error ? message.text : '正在打开本地工作台…'}</p></div></div>
  const modalInitial = modal === 'copy' ? project.name + ' · 副本' : modal === 'new' ? project.build.name + ' · 新轴' : project.name
  const submitModal = (rawName: string) => guard(async () => {
    const name = rawName.trim()
    if (!name) throw Error('请输入方案名称')
    const copy = { ...project, id: modal === 'rename' ? project.id : id(), name, rotation: { ...project.rotation, name } }
    commit(modal === 'new' ? blank(copy) : copy)
    setModal(null)
  })
  const targetUI = <WindowField targets={windows} target={target} onChange={window => setTarget(window ?? null)} refresh={refreshWindows} />
  const recordRequest = () => {
    if (!target) throw Error('请先选择目标窗口')
    return { project: { ...project, rotation: { ...project.rotation, starting_weapon: startingWeapon } }, target, motion, delay_ms:delay }
  }
  const stop = () => guard(() => call<void>('stop'))
  const play = async (request: PlayRequest, armed = false) => {
    await saves.flush()
    await call(armed ? 'arm_play' : 'start_play', { request })
    await refresh()
  }
  const savedLabel = status.saving ? '正在自动保存…' : status.error ? '保存失败' : keymap || projects.some(p => p.id === project.id) ? '已自动保存' : '内置示例'
  return <WorkspaceProvider value={workspace}><div className="app">
    <WindowBar guard={guard} onUpdate={() => setShowUpdate(true)} updateVersion={availableUpdate}>
      <nav aria-label="工作台导航">{tabs.map(([key,label,Icon]) => <button key={key} type="button" className={page === key ? 'on' : ''}
        aria-current={page === key ? 'page' : undefined} onClick={() => setPage(key)}><Icon size={15}/>{label}</button>)}</nav>
    </WindowBar>
    <main className={`workbench page-${page}`}>
      {page !== 'editor' && <div className="page-heading"><h1>{headings[page]}</h1></div>}
      <div className="projectbar">
        <div className="project-selector">
          <Swords size={15}/><select aria-label="选择流派模板" value={boot.presets.some(p => p.build.id === project.build.id) ? project.build.id : ''} onChange={e => {
            const template = boot.presets.find(p => p.build.id === e.target.value)
            if (!template) return
            const last = catalog.find(p => p.id === values[`last-build:${template.build.id}`] && p.build.id === template.build.id)
            chooseProject(last ?? catalog.find(p => p.id === template.id) ?? template)
          }}><option value="" disabled>自定义流派</option>{boot.presets.map(p => <option key={p.id} value={p.build.id}>{p.build.name}</option>)}</select>
          <span className="slash">/</span>
          <select aria-label="打开方案" title={`${project.build.weapons[project.rotation.starting_weapon]} 起手 · ${project.rotation.calibration}`} value={project.id} onChange={e => {
            const p = catalog.find(p => p.id === e.target.value)
            if (p) chooseProject(p)
          }}>
            <optgroup label="我的方案">{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
            <optgroup label="内置示例">{boot.presets.filter(p => !projects.some(s => s.id === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
          </select>
          <span className={`edited ${status.error ? 'bad' : ''}`} role="status">{savedLabel}</span>
        </div>
        <span className="spacer"/>
        <div className="project-actions">
          {page === 'editor' && <div className="operation-target">{targetUI}</div>}
          <Button icon={<FilePlus2 size={13}/>} onClick={() => setModal('new')}>新建空轴</Button>
          <Button onClick={() => setModal('rename')}>重命名</Button>
          <Button onClick={() => setModal('copy')}>另存为</Button>
          <i className="v-divider"/>
          <IconButton label="导入轴方案" onClick={() => guard(async () => {
            const path = await pick(['json'],'轴方案 JSON')
            if (!path) return
            const data = await call<Project>('read_json', { path })
            const imported = await call<Project>('prepare_axis', { project: { ...data, id:id() } })
            writeProject(imported);chooseProject(imported);setPage('editor')
          })}><Upload size={15}/></IconButton>
          <IconButton label="导出轴方案" onClick={() => guard(async () => {
            await call('validate_project', { project });await download(project.name + '.json', JSON.stringify(project,null,2))
          })}><ArrowDownToLine size={15}/></IconButton>
          <Button accent icon={<Save size={14}/>} onClick={() => guard(saveProject)}>保存方案</Button>
          {active && <Button primary icon={<Square size={14}/>} onClick={stop}>停止 · F{active === 'play' ? boot.controls.test_stop : boot.controls.stop}</Button>}
        </div>
      </div>
      {status.error && <div className="inline-error shortcut-warning" role="alert">自动保存失败：{status.error}。点击「保存方案」重试。</div>}
      {boot.warning && <div className="inline-error shortcut-warning">{boot.warning}</div>}
      {phase && <div className="phase-strip" role="status"><span className="phase-dot" aria-hidden="true"/><Activity size={15}/>
        <strong>{phase.state === 'capture' ? '结算截图' : phaseLabels[phase.kind] + (phase.state === 'countdown' ? '倒计时' : '中')}</strong>
        <code>{phase.state !== 'active' ? Math.max(0, (countdownEnd-clock)/1000).toFixed(1) : seconds(phase.elapsed_us)} s</code>
        {phase.state === 'active' && <span>{phase.count} 个输入事件</span>}<span className="spacer"/>
        {phase.state === 'countdown' && <span>请切到所选目标窗口</span>}
        {active && <Button primary icon={<Square size={13}/>} onClick={stop}>停止 · F{active === 'play' ? boot.controls.test_stop : boot.controls.stop}</Button>}</div>}
      {page === 'keys' && <Configuration key={project.id} project={project} controls={controls ?? boot.controls} commit={commit} setKeymap={configureKeys} guard={guard}
        saveControls={setControls} controlsPending={pendingControls} controlError={controlError} busy={!!active} />}
      {page === 'editor' && <div className="axis-workspace">
      <section className="operation-bar" aria-label="录制与打桩">
      <Records records={boot.recordings} chosen={recordId} choose={setRecordId} preview={preview} delay={delay} setDelay={setDelay}
        motion={motion} setMotion={setMotion} active={!!active} running={active === 'record'} armedWeapon={boot.armed_weapon} controls={boot.controls} stop={stop} guard={guard}
        project={project} startingWeapon={startingWeapon} setStartingWeapon={setStartingWeapon}
        start={() => guard(async () => { await saves.flush();await call('start_record', { request:recordRequest() });await refresh() })}
        arm={() => guard(async () => {
          await saves.flush();await call('arm_record', { request:recordRequest() })
          const data = await refresh();notify(`录制已就绪。切到目标窗口后按 F${data.controls.record}`)
        })}
        convert={(key,from,to) => guard(async () => {
          const recorded = await call<Project>('convert_recording', { id:key, fromUs:from, toUs:to })
          const current = workspaceRef.current[keymapKey(recorded)] as KeymapConfig | undefined
          const next = withKeymap(recorded, current ?? (project.build.id === recorded.build.id ? { keymap: project.keymap, keymap_profiles: project.keymap_profiles } : undefined))
          writeProject(next);chooseProject(next);setPage('editor');notify('已生成编辑副本')
        })}
        rename={(key,name) => guard(async () => { await call('rename_recording', { id:key,name });await refresh() })}
        importRaw={() => guard(async () => {
          const path = await pick(['json'],'录制 JSON')
          if (!path) return
          const data = await call<Recording>('read_json', { path })
          const key = await call<string>('import_recording', { recording:data })
          await refresh();setRecordId(key);notify('已导入原始录制')
        })} />
      <TestLab key={project.id} project={project} projects={projects.map(p => withKeymap(p, values[keymapKey(p)] as KeymapConfig | undefined))} tasks={boot.tasks} runs={boot.runs}
        target={target} guard={guard} active={!!active} refresh={refresh} play={play}
        controls={boot.controls} armedTest={boot.armed_test} playing={active === 'play'} stop={stop}/>
      </section>
      <div className="axis-editor"><Editor key={project.id} project={project} commit={commit} guard={guard}
        undo={undo} redo={redo} canUndo={!!history.back.length} canRedo={!!history.forward.length} phase={phase}/>
      </div>
      </div>}
      {page === 'results' && <Screenshots images={boot.images} selected={imageId} select={setImageId} guard={guard}
        targetUI={targetUI} hasTarget={!!target} active={!!active} refresh={refresh}
        capture={delayMs => guard(async () => {
          if (!target) throw Error('请选择目标窗口')
          await saves.flush();await call('capture_image', { target, delayMs });await refresh()
        })} />}
    </main>
    {showUpdate && <UpdateDialog close={() => setShowUpdate(false)} active={!!active} flushInput={flushInput}
      initialLatest={availableUpdate} onChecked={setAvailableUpdate}/>}
    {message && <div className={`toast ${message.error ? 'bad' : ''}`} role={message.error ? 'alert' : 'status'}>{message.text}
      <IconButton label="关闭通知" onClick={() => setMessage(null)}><X size={15}/></IconButton></div>}
    {modal && <PromptDialog
      title={{ new: '新建空轴', rename: '重命名方案', copy: '另存为方案' }[modal]}
      label="方案名称"
      initialValue={modalInitial}
      onCancel={() => setModal(null)}
      onConfirm={submitModal}
    />}
  </div></WorkspaceProvider>
}

createRoot(document.getElementById('root')!).render(<App />)
