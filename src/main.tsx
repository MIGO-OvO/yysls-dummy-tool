import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ArrowDownToLine, BarChart3, CircleDot, FilePlus2, Keyboard, ListOrdered,
  Save, Swords, Target as TargetIcon, Trash2, Upload, X,
} from 'lucide-react'
import { Editor } from './Editor'
import { Configuration, WindowField } from './Configuration'
import { RecordingStudio } from './RecordingStudio'
import { buildPlayRequest, resolveTestDraft, TestLab } from './TestLab'
import { Screenshots } from './Screenshots'
import { TelemetryBar } from './TelemetryBar'
import { HudApp } from './Hud'
import { call, download, pick, type Guard } from './ipc'
import type {
  Boot, Completion, Controls, HudConfig, IssueMarker, KeymapConfig, MovementMode, Phase, PlayRequest,
  Project, RecordedOp, Recording, RecordingPreview, Target, Telemetry,
} from './types'
import { normalizeControls } from './markers'
import { blank, id } from './timing'
import { Button, ConfirmDialog, IconButton, PromptDialog } from './ui'
import { WindowBar } from './WindowBar'
import { UpdateDialog } from './UpdateDialog'
import { chooseTarget, saveQueue, useSavedState, WorkspaceProvider, type SaveStatus, type Workspace } from './workspace'
import './style.css'

type Page = 'editor' | 'record' | 'test' | 'results' | 'keys'
type History = { back: Project[]; forward: Project[] }

const navTabs = [
  ['editor', '序列排轴', ListOrdered],
  ['record', '手打录制', CircleDot],
  ['test', '打桩测试', TargetIcon],
  ['results', '伤害统计', BarChart3],
  ['keys', '键位流派', Keyboard],
] as const

const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000
const keymapKey = (project: Project) => `keymap:${project.build.id}`

function withKeymap(project: Project, config?: KeymapConfig): Project {
  if (!config) return project
  return {
    ...project,
    keymap_profiles: config.keymap_profiles,
    keymap: { ...config.keymap, bindings: { ...project.keymap.bindings, ...config.keymap.bindings } },
  }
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

  const [sidebarCollapsed, setSidebarCollapsed] = useSavedState('sidebar-collapsed', false, workspace)
  const [presetsExpanded, setPresetsExpanded] = useSavedState('sidebar-presets-open', true, workspace)
  const [savedPage, setPage] = useSavedState<Page>('page', 'editor', workspace)
  const page: Page = (['editor', 'record', 'test', 'results', 'keys'] as const).includes(savedPage) ? savedPage : 'editor'
  const [projectId, setProjectId] = useSavedState('project', '', workspace)
  const [recordId, setRecordId] = useSavedState('record', '', workspace)
  const [imageId, setImageId] = useSavedState('screenshot', '', workspace)
  const [preferredTarget, setTarget] = useSavedState<Target | null>('target', null, workspace)
  const [delay, setDelay] = useSavedState('record-delay', 3000, workspace)
  const [motion, setMotion] = useSavedState('record-motion', false, workspace)
  const [movementMode, setMovementMode] = useSavedState<MovementMode>('record-movement-mode', 'off', workspace)
  const [hotkeyPlayEnabled, setHotkeyPlayEnabled] = useSavedState<boolean>('hotkey-play-enabled', true, workspace)
  const [savedControls, setControls] = useSavedState<Partial<Controls> | undefined>('controls', boot?.controls, workspace)
  const controls = boot ? normalizeControls(savedControls, boot.controls) : undefined
  const [controlError, setControlError] = useState('')
  const [armPlayReason, setArmPlayReason] = useState('')
  const [armRetryNonce, setArmRetryNonce] = useState(0)
  const lastArmedSigRef = useRef('')
  const [history, setHistory] = useState<History>({ back: [], forward: [] })
  const edited = useRef(new Map<string, Project>())
  const [edits, setEdits] = useState(edited.current)
  const [windows, setWindows] = useState<Target[]>([])
  const [phase, setPhase] = useState<Phase | null>(null)
  const [liveTelemetry, setLiveTelemetry] = useState<Telemetry | null>(null)
  const [liveMarkers, setLiveMarkers] = useState<IssueMarker[]>([])
  const [markerFocus, setMarkerFocus] = useState<{ runId?: string; stepId?: string | null; nonce: number } | null>(null)
  const [hud, setHud] = useState<HudConfig>({ enabled: false, anchor: 'top-right' })
  const [countdownEnd, setCountdownEnd] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const [preview, setPreview] = useState<RecordingPreview | null>(null)
  const [modal, setModal] = useState<'new' | 'rename' | 'copy' | null>(null)
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false)
  const [showUpdate, setShowUpdate] = useState(false)
  const [availableUpdate, setAvailableUpdate] = useState<string | null | undefined>(undefined)
  const notifiedUpdate = useRef<string | null>(null)
  const activeRef = useRef(false)

  const projects = [...edits.values(), ...(boot?.projects.filter(p => !edits.has(p.id)) ?? [])]
  const catalog = [...projects, ...(boot?.presets.filter(p => !projects.some(saved => saved.id === p.id)) ?? [])]
  const selected = catalog.find(p => p.id === projectId) ?? catalog[0]
  const keymap = selected ? values[keymapKey(selected)] as KeymapConfig | undefined : undefined
  const project = useMemo(() => selected ? withKeymap(selected, keymap) : undefined, [selected, keymap])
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
    if (!project) return
    const before = edited.current.get(project.id) ?? project
    writeProject(p)
    if (p.id === before.id) setHistory(h => ({ back: [...h.back.slice(-59), before], forward: [] }))
    else chooseProject(p)
  }

  const configureKeys = (config: KeymapConfig) => {
    if (!project) return
    edit(keymapKey(project), () => config)
    writeProject(withKeymap(project, config))
  }

  const undo = () => {
    if (!project) return
    const previous = history.back.at(-1)
    if (!previous) return
    writeProject(previous)
    setHistory({ back: history.back.slice(0, -1), forward: [project, ...history.forward] })
  }

  const redo = () => {
    if (!project) return
    const [next, ...forward] = history.forward
    if (!next) return
    writeProject(next)
    setHistory({ back: [...history.back, project], forward })
  }

  const refresh = useCallback(async () => {
    const data = await call<Boot>('bootstrap')
    setBoot(data)
    if (data.hud) setHud(data.hud)
    if (data.telemetry) setLiveTelemetry(data.telemetry)
    return data
  }, [])

  const refreshWindows = useCallback(() => guard(async () => {
    const next = await call<Target[]>('list_windows')
    setWindows(prev => {
      if (prev.length === next.length && prev.every((w, i) => w.hwnd === next[i].hwnd && w.pid === next[i].pid && w.title === next[i].title)) {
        return prev
      }
      return next
    })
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
      if (data.hud) setHud(data.hud)
      if (data.telemetry) setLiveTelemetry(data.telemetry)
      refreshWindows()
    })
    let disposed = false
    const listeners = [
      listen<Phase>('phase', ({ payload }) => {
        if (disposed) return
        setPhase(payload)
        if (payload.kind === 'play' && payload.state === 'countdown') {
          setLiveMarkers([])
        }
        if (payload.state !== 'active') {
          setClock(Date.now())
          setCountdownEnd(Date.now() + payload.elapsed_us / 1000)
        }
      }),
      listen<Telemetry>('telemetry', ({ payload }) => {
        if (disposed) return
        setLiveTelemetry(payload)
        if (payload.state === 'record_countdown' || payload.state === 'play_countdown' || payload.state === 'capturing') {
          setClock(Date.now())
          setCountdownEnd(Date.now() + payload.elapsed_us / 1000)
        }
      }),
      listen<IssueMarker>('marker', ({ payload }) => {
        if (disposed) return
        setLiveMarkers(old => {
          const next = old.some(m => m.id === payload.id) ? old : [...old, payload]
          notify(`已标记问题点 #${next.length} · ${(payload.at_us / 1_000_000).toFixed(3)} s · ${payload.step_label}`)
          return next
        })
      }),
      listen<Completion>('operation', ({ payload }) => {
        if (disposed) return
        setPhase(null)
        if (payload.kind === 'play') setLiveMarkers([])
        guard(async () => {
          await refresh()
          if (payload.error) { notify(payload.error, true); return }
          if (payload.kind === 'record' && payload.id) {
            edit('record', () => payload.id)
            edit('page', () => 'record')
            notify('原始录制已保存，已进入精修视图')
          }
          const shot = payload.kind === 'image' ? payload.id : payload.image_id
          if (shot) showShot(shot)
          if (payload.capture_error) notify('结算截图失败。' + payload.capture_error, true)
          else if (payload.kind === 'play') {
            if ((payload.marker_count ?? 0) > 0 && payload.id) {
              setMarkerFocus({ runId: payload.id, stepId: null, nonce: Date.now() })
              if (!shot) {
                edit('page', () => 'editor')
                notify(`本轮回放已结束，记录了 ${payload.marker_count} 处问题点，已定位到排轴排查`)
              } else {
                notify(`本轮回放已结束，记录了 ${payload.marker_count} 处问题点，可在「序列排轴」或「伤害统计」排查`)
              }
            } else if (!shot) {
              notify('本轮回放已结束')
            }
          }
        })
      }),
    ]
    return () => { disposed = true; for (const stop of listeners) void stop.then(clean => clean()) }
  }, [edit, guard, notify, refresh, refreshWindows, showShot])

  useEffect(() => {
    if (!boot || active) return
    const timer = window.setInterval(refreshWindows, 3500)
    return () => clearInterval(timer)
  }, [!!boot, active, refreshWindows])

  const autoPlay = useMemo(() => {
    if (!boot || !project) return { request: null as PlayRequest | null, reason: '' }
    const draft = resolveTestDraft(values, project)
    return buildPlayRequest({ project, tasks: boot.tasks, runs: boot.runs, target, draft })
  }, [boot, project, values, target])
  const autoPlaySig = useMemo(
    () => autoPlay.request ? JSON.stringify({ request: autoPlay.request, controls: boot?.controls }) : '',
    [autoPlay.request, boot?.controls],
  )

  useEffect(() => {
    if (!boot || !project) return
    if (active) {
      lastArmedSigRef.current = ''
      return
    }
    if (!hotkeyPlayEnabled || !autoPlay.request) {
      setArmPlayReason(hotkeyPlayEnabled ? (autoPlay.reason ?? '') : '')
      if (lastArmedSigRef.current || boot.armed_test) {
        lastArmedSigRef.current = ''
        void call('disarm_play')
          .then(() => setBoot(old => old ? { ...old, armed_test: null } : old))
          .catch(() => {})
      }
      return
    }
    if (lastArmedSigRef.current === autoPlaySig && boot.armed_test) {
      setArmPlayReason('')
      return
    }
    let cancelled = false
    let retryTimer: number | undefined
    const req = autoPlay.request
    const waitMs = lastArmedSigRef.current ? 250 : 0
    const timer = window.setTimeout(() => {
      void call('arm_play', { request: req })
        .then(() => {
          if (cancelled) return
          lastArmedSigRef.current = autoPlaySig
          setArmPlayReason('')
          setBoot(old => old ? { ...old, armed_test: { project: req.variant.project.name, target: req.target.title } } : old)
        })
        .catch(error => {
          if (cancelled) return
          const msg = error instanceof Error ? error.message : String(error)
          setArmPlayReason(msg)
          if (lastArmedSigRef.current || boot.armed_test) {
            lastArmedSigRef.current = ''
            void call('disarm_play')
              .then(() => setBoot(old => old ? { ...old, armed_test: null } : old))
              .catch(() => {})
          }
          const match = msg.match(/轮间等待还剩\s*(\d+)\s*秒/)
          if (match) {
            retryTimer = window.setTimeout(() => setArmRetryNonce(n => n + 1), (Number(match[1]) + 0.25) * 1000)
          }
        })
    }, waitMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (retryTimer !== undefined) clearTimeout(retryTimer)
    }
  }, [active, armRetryNonce, autoPlay.reason, autoPlay.request, autoPlaySig, boot, hotkeyPlayEnabled, project])

  const counting = Boolean((phase && phase.state !== 'active') || (liveTelemetry && ['record_countdown', 'play_countdown', 'capturing'].includes(liveTelemetry.state)))
  useEffect(() => {
    if (!counting) return
    const timer = window.setInterval(() => setClock(Date.now()), 100)
    return () => clearInterval(timer)
  }, [counting])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.error ? 9000 : 3500)
    return () => clearTimeout(timer)
  }, [message])

  useEffect(() => {
    let cancelled = false
    setPreview(null)
    if (recordId) guard(async () => {
      const item = await call<RecordingPreview>('recording_detail', { id: recordId })
      if (!cancelled) setPreview(item)
    })
    return () => { cancelled = true }
  }, [recordId, guard])

  const pendingControls = !!(boot && controls && (Object.keys(controls) as (keyof Controls)[]).some(key => controls[key] !== boot.controls[key]))
  useEffect(() => {
    if (!pendingControls) { setControlError(''); return }
    if (active || !project || !controls || !boot) return
    saves.schedule('controls', async () => {
      const latest = normalizeControls(workspaceRef.current.controls as Partial<Controls> | undefined, boot.controls)
      if ((Object.keys(controls) as (keyof Controls)[]).some(key => latest[key] !== controls[key])) return
      try {
        const candidate = edited.current.get(project.id) ?? project
        const warning = await call<string>('set_controls', {
          controls,
          project: withKeymap(candidate, workspaceRef.current[keymapKey(candidate)] as KeymapConfig | undefined),
        })
        lastArmedSigRef.current = ''
        setBoot(old => old && { ...old, controls, warning, armed_weapon: null, armed_test: null })
        setControlError('')
      } catch (error) { setControlError(String(error)) }
    })
  }, [active, boot, controls, pendingControls, project, saves])

  const flushInput = useCallback(async () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    await new Promise(resolve => setTimeout(resolve, 20))
    await saves.flush(true)
  }, [saves])

  useEffect(() => {
    if (!isTauri()) return
    const unlisten = getCurrentWindow().onCloseRequested(event => {
      event.preventDefault()
      guard(async () => { await flushInput(); await call('finish_close') })
    })
    return () => { void unlisten.then(stop => stop()) }
  }, [flushInput, guard])

  async function saveProject() {
    if (!project) return
    if (!projects.some(p => p.id === project.id)) writeProject(project)
    await flushInput()
    notify('方案已保存')
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && project) { e.preventDefault(); guard(saveProject) }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); setSidebarCollapsed(c => !c) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  if (!boot || !project) {
    return <div className="app"><WindowBar guard={guard} /><div className="boot-screen">
      <p>{message?.error ? message.text : '正在打开本地工作台…'}</p></div></div>
  }

  const telemetry: Telemetry = liveTelemetry ?? {
    state: phase ? (phase.kind === 'record' ? (phase.state === 'countdown' ? 'record_countdown' : 'recording')
      : phase.kind === 'play' ? (phase.state === 'countdown' ? 'play_countdown' : phase.state === 'capture' ? 'capturing' : 'playing') : 'capturing')
      : boot.armed_weapon ? 'armed_record' : boot.armed_test ? 'armed_play' : 'idle',
    active_kind: active ?? null,
    phase_state: phase?.state ?? null,
    elapsed_us: phase?.elapsed_us ?? 0,
    total_us: project.rotation.nodes.at(-1)?.start_us ?? 0,
    count: phase?.count ?? 0,
    current_label: null,
    step_index: 0,
    total_steps: project.rotation.nodes.length - 2,
    mark_count: liveMarkers.length,
    last_mark: liveMarkers.at(-1) ?? null,
    armed_weapon: boot.armed_weapon,
    armed_project: boot.armed_test?.project ?? null,
    target_title: boot.armed_test?.target ?? target?.title ?? null,
    controls: controls ?? boot.controls,
  }

  const isSavedUserProject = projects.some(p => p.id === project.id)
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
    return {
      project: { ...project, rotation: { ...project.rotation, starting_weapon: startingWeapon } },
      target, motion, movement_mode: movementMode, delay_ms: delay,
    }
  }
  const stop = () => guard(() => call<void>('stop'))
  const markPlayIssue = () => guard(async () => {
    const marker = await call<IssueMarker | null>('mark_play_issue')
    if (marker) {
      setLiveMarkers(old => old.some(m => m.id === marker.id) ? old : [...old, marker])
    }
  })
  const updateRunMarkers = async (runId: string, markers: IssueMarker[]) => {
    await call('update_run_markers', { id: runId, markers })
    await refresh()
  }
  const jumpToMarker = (runProjectId: string | undefined, runId: string, stepId?: string | null) => {
    const targetProject = runProjectId ? catalog.find(p => p.id === runProjectId) : undefined
    if (targetProject && targetProject.id !== project.id) {
      chooseProject(targetProject)
    }
    setMarkerFocus({ runId, stepId: stepId ?? null, nonce: Date.now() })
    setPage('editor')
  }
  const markedRuns = boot.runs.filter(r => (r.markers?.length ?? 0) > 0 && (!r.project_id || r.project_id === project.id))
  const play = async (request: PlayRequest, armed = false) => {
    await saves.flush()
    await call(armed ? 'arm_play' : 'start_play', { request })
    await refresh()
  }
  const savedLabel = status.saving ? '自动保存中…' : status.error ? '保存失败' : keymap || isSavedUserProject ? '已自动保存' : '内置示例'

  return <WorkspaceProvider value={workspace}><div className="app">
    <WindowBar
      guard={guard}
      onUpdate={() => setShowUpdate(true)}
      updateVersion={availableUpdate}
      sidebarCollapsed={sidebarCollapsed}
      onToggleSidebar={() => setSidebarCollapsed(c => !c)}
      telemetry={
        <TelemetryBar
          telemetry={telemetry}
          countdownSec={Math.max(0, (countdownEnd - clock) / 1000)}
          targetUI={targetUI}
          hud={hud}
          hotkeyPlayEnabled={hotkeyPlayEnabled}
          onToggleHud={next => guard(async () => {
            const applied = await call<HudConfig>('set_hud_config', { config: next, target: target ?? null })
            setHud(applied)
          })}
          onStop={stop}
          onMark={markPlayIssue}
          onDisarmRecord={() => guard(async () => { await call('disarm_record'); await refresh() })}
          onDisarmPlay={() => setHotkeyPlayEnabled(false)}
          onEnablePlay={() => setHotkeyPlayEnabled(true)}
        />
      }
    />

    <div className={`shell-body ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className={`app-sidebar ${sidebarCollapsed ? 'collapsed' : ''}`} aria-label="工作台侧边栏">
        <div className="sidebar-section">
          <div className="sidebar-section-title">工作台</div>
          <nav className="side-rail" aria-label="工作台导航">
            {navTabs.map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                className={page === key ? 'on' : ''}
                aria-current={page === key ? 'page' : undefined}
                onClick={() => setPage(key)}
              >
                <span className="rail-icon"><Icon size={17} strokeWidth={1.85} /></span>
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-section sidebar-presets-wrap">
          <button
            type="button"
            className="sidebar-section-btn"
            aria-expanded={presetsExpanded}
            onClick={() => setPresetsExpanded(v => !v)}
          >
            <span>流派方案库</span>
            <span aria-hidden="true">{presetsExpanded ? '▾' : '▸'}</span>
          </button>
          {presetsExpanded && (
            <div className="sidebar-presets" role="list" aria-label="快捷切换流派方案">
              {catalog.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`sidebar-preset-item ${item.id === project.id ? 'active' : ''}`}
                  onClick={() => chooseProject(item)}
                >
                  <div className="preset-row-top">
                    <b>{item.build.name}</b>
                    <span>{Math.max(0, item.rotation.nodes.length - 2)}步</span>
                  </div>
                  <small>{item.build.weapons.join(' / ')}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      <main className={`workbench page-${page}`}>
        <div className="projectbar">
          <div className="project-selector">
            <Swords size={15} />
            <select aria-label="选择流派模板" value={boot.presets.some(p => p.build.id === project.build.id) ? project.build.id : ''} onChange={e => {
              const template = boot.presets.find(p => p.build.id === e.target.value)
              if (!template) return
              const last = catalog.find(p => p.id === values[`last-build:${template.build.id}`] && p.build.id === template.build.id)
              chooseProject(last ?? catalog.find(p => p.id === template.id) ?? template)
            }}>
              <option value="" disabled>自定义流派</option>
              {boot.presets.map(p => <option key={p.id} value={p.build.id}>{p.build.name}</option>)}
            </select>
            <span className="slash">/</span>
            <select aria-label="打开方案" title={`${project.build.weapons[project.rotation.starting_weapon]} 起手`} value={project.id} onChange={e => {
              const p = catalog.find(p => p.id === e.target.value)
              if (p) chooseProject(p)
            }}>
              <optgroup label="我的方案">{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
              <optgroup label="内置示例">{boot.presets.filter(p => !projects.some(s => s.id === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
            </select>
            <span className={`edited ${status.error ? 'bad' : ''}`} role="status">{savedLabel}</span>
          </div>
          <span className="spacer" />
          <div className="project-actions">
            <Button icon={<FilePlus2 size={13} />} onClick={() => setModal('new')}>新建空轴</Button>
            <Button onClick={() => setModal('rename')}>重命名</Button>
            <Button onClick={() => setModal('copy')}>另存为</Button>
            <IconButton label="删除当前方案" disabled={!isSavedUserProject} onClick={() => setConfirmDeleteProject(true)}><Trash2 size={14} /></IconButton>
            <i className="v-divider" />
            <IconButton label="导入轴方案" onClick={() => guard(async () => {
              const path = await pick(['json'], '轴方案 JSON')
              if (!path) return
              const data = await call<Project>('read_json', { path })
              const imported = await call<Project>('prepare_axis', { project: { ...data, id: id() } })
              writeProject(imported); chooseProject(imported); setPage('editor')
            })}><Upload size={15} /></IconButton>
            <IconButton label="导出轴方案" onClick={() => guard(async () => {
              await call('validate_project', { project }); await download(project.name + '.json', JSON.stringify(project, null, 2))
            })}><ArrowDownToLine size={15} /></IconButton>
            <Button primary icon={<Save size={14} />} onClick={() => guard(saveProject)}>保存方案</Button>
          </div>
        </div>

        {status.error && <div className="inline-error shortcut-warning" role="alert">自动保存失败：{status.error}。点击「保存方案」重试。</div>}
        {boot.warning && <div className="inline-error shortcut-warning">{boot.warning}</div>}

        {page === 'editor' && (
          <div className="axis-editor">
            <Editor key={project.id} project={project} commit={commit} guard={guard}
              undo={undo} redo={redo} canUndo={!!history.back.length} canRedo={!!history.forward.length} phase={phase} telemetry={telemetry}
              markedRuns={markedRuns} liveMarkers={liveMarkers} markerFocus={markerFocus} onUpdateRunMarkers={updateRunMarkers} />
          </div>
        )}

        {page === 'record' && (
          <RecordingStudio
            records={boot.recordings} chosen={recordId} choose={setRecordId} preview={preview}
            delay={delay} setDelay={setDelay} motion={motion} setMotion={setMotion}
            movementMode={movementMode} setMovementMode={setMovementMode}
            active={!!active} running={active === 'record'} armedWeapon={boot.armed_weapon} controls={controls ?? boot.controls}
            stop={stop} guard={guard} notify={notify}
            project={project} startingWeapon={startingWeapon} setStartingWeapon={setStartingWeapon}
            start={() => guard(async () => { await saves.flush(); await call('start_record', { request: recordRequest() }); await refresh() })}
            arm={() => guard(async () => {
              await saves.flush(); await call('arm_record', { request: recordRequest() })
              const data = await refresh(); notify(`录制已就绪。切到目标窗口后按 F${data.controls.record}`)
            })}
            disarm={() => guard(async () => { await call('disarm_record'); await refresh() })}
            convert={(key, from, to, ops) => guard(async () => {
              const recorded = await call<Project>('convert_recording', { id: key, fromUs: from, toUs: to, ops: ops ?? null })
              const current = workspaceRef.current[keymapKey(recorded)] as KeymapConfig | undefined
              const next = withKeymap(recorded, current ?? (project.build.id === recorded.build.id ? { keymap: project.keymap, keymap_profiles: project.keymap_profiles } : undefined))
              writeProject(next); chooseProject(next); setPage('editor'); notify('已生成可编辑排轴')
            })}
            rename={(key, name) => guard(async () => { await call('rename_recording', { id: key, name }); await refresh() })}
            remove={key => guard(async () => {
              await call('delete_recording', { id: key })
              if (recordId === key) setRecordId('')
              await refresh()
              notify('已删除录制记录')
            })}
            importRaw={() => guard(async () => {
              const path = await pick(['json'], '录制 JSON')
              if (!path) return
              const data = await call<Recording>('read_json', { path })
              const key = await call<string>('import_recording', { recording: data })
              await refresh(); setRecordId(key); notify('已导入原始录制')
            })}
          />
        )}

        {page === 'test' && (
          <TestLab
            key={project.id} project={project}
            projects={projects.map(p => withKeymap(p, values[keymapKey(p)] as KeymapConfig | undefined))}
            tasks={boot.tasks} runs={boot.runs}
            target={target} guard={guard} active={!!active} refresh={refresh} play={play}
            controls={controls ?? boot.controls} armedTest={boot.armed_test} playing={active === 'play'} stop={stop}
            hotkeyPlayEnabled={hotkeyPlayEnabled} onToggleHotkeyPlay={setHotkeyPlayEnabled} armPlayReason={armPlayReason}
            onMark={markPlayIssue} markCount={liveMarkers.length} latestMarkedRun={markedRuns[0]}
            onInspectRunMarkers={runId => jumpToMarker(project.id, runId, null)}
            deleteTask={tid => guard(async () => { await call('delete_task', { id: tid }); await refresh(); notify('已删除测试任务') })}
          />
        )}

        {page === 'results' && (
          <Screenshots
            images={boot.images} selected={imageId} select={setImageId} guard={guard}
            targetUI={targetUI} hasTarget={!!target} active={!!active} refresh={refresh}
            runs={boot.runs} tasks={boot.tasks}
            onUpdateRunMarkers={updateRunMarkers}
            onJumpToMarker={jumpToMarker}
            deleteImage={id => guard(async () => { await call('delete_image', { id }); await refresh(); notify('已删除截图') })}
            deleteRun={id => guard(async () => { await call('delete_run', { id }); await refresh(); notify('已删除打桩轮次') })}
            capture={delayMs => guard(async () => {
              if (!target) throw Error('请选择目标窗口')
              await saves.flush(); await call('capture_image', { target, delayMs }); await refresh()
            })}
          />
        )}

        {page === 'keys' && (
          <Configuration
            key={project.id} project={project} controls={controls ?? boot.controls} commit={commit} setKeymap={configureKeys}
            guard={guard} saveControls={setControls} controlsPending={pendingControls} controlError={controlError} busy={!!active}
          />
        )}
      </main>
    </div>

    {showUpdate && <UpdateDialog close={() => setShowUpdate(false)} active={!!active} flushInput={flushInput}
      initialLatest={availableUpdate} onChecked={setAvailableUpdate} />}
    {message && <div className={`toast ${message.error ? 'bad' : ''}`} role={message.error ? 'alert' : 'status'}>{message.text}
      <IconButton label="关闭通知" onClick={() => setMessage(null)}><X size={15} /></IconButton></div>}
    {modal && <PromptDialog
      title={{ new: '新建空轴', rename: '重命名方案', copy: '另存为方案' }[modal]}
      label="方案名称"
      initialValue={modalInitial}
      onCancel={() => setModal(null)}
      onConfirm={submitModal}
    />}
    {confirmDeleteProject && <ConfirmDialog
      title="删除当前方案"
      message={`确定永久删除方案「${project.name}」吗？`}
      onCancel={() => setConfirmDeleteProject(false)}
      onConfirm={() => guard(async () => {
        const deletedId = project.id
        edited.current.delete(deletedId)
        setEdits(new Map(edited.current))
        await call('delete_project', { id: deletedId })
        setConfirmDeleteProject(false)
        const nextBoot = await refresh()
        const remaining = [...nextBoot.projects, ...nextBoot.presets]
        if (remaining[0]) setProjectId(remaining[0].id)
        notify('已删除方案')
      })}
    />}
  </div></WorkspaceProvider>
}

const isHudWindow = new URLSearchParams(window.location.search).get('hud') === '1'
createRoot(document.getElementById('root')!).render(isHudWindow ? <HudApp /> : <App />)
