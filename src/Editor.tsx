import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowRight, ArrowUp, CheckCircle2, ChevronsRight, Clipboard, Clock3,
  Copy, Crosshair, Flag, GripVertical, Hourglass, Keyboard, Play, Plus, Repeat2, RotateCcw, RotateCw,
  Scissors, Search, ShieldAlert, Swords, Trash2, X, Zap,
} from 'lucide-react'
import type { Atom, AxisIssue, IssueMarker, Kind, Phase, Project, RunSummary, Step, Telemetry } from './types'
import { formatMarkerOffset, resolveMarkerTarget } from './markers'
import {
  batchEditGaps, batchEditRows, canBatch, diagnoseAxis, duplicate, editTime, endAt, fromSeconds,
  gapAfter, insert, insertAtGap, link, removeNodes, reorderSequence, rowGapAfter, seconds,
  setAtoms, setLoop, step, toSeconds, withNodes, type Mode,
} from './timing'
import { chordLabel, common, keyCode, recordingDefaults } from './keys'
import { Button, Empty, Field, FieldGroup, IconButton, NumberField } from './ui'
import { DirectionPad } from './DirectionPad'
import type { Guard } from './ipc'
import { useSavedState } from './workspace'

const symbols: Record<Kind, typeof Play> = {
  start: Play, action: Zap, wait: Hourglass, combo: Keyboard, loop: Repeat2, end: Crosshair,
}
const kinds: Record<Kind, string> = {
  start: '开始', action: '动作', wait: '等待', combo: '组合输入', loop: '有限循环', end: '结束',
}
const isMovement = (n: Step) => n.action?.startsWith('move_') || n.atoms?.[0]?.op === 'move'
const rowTone = (n: Step) => isMovement(n) ? 'tone-movement' : `tone-${n.kind}`

interface Props {
  project: Project
  commit: (project: Project) => void
  guard: Guard
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  phase: Phase | null
  telemetry: Telemetry
  markedRuns: RunSummary[]
  liveMarkers: IssueMarker[]
  markerFocus: { runId?: string; stepId?: string | null; nonce: number } | null
  onUpdateRunMarkers: (runId: string, markers: IssueMarker[]) => Promise<void>
}

export function Editor({
  project, commit, guard, undo, redo, canUndo, canRedo, phase, telemetry,
  markedRuns, liveMarkers, markerFocus, onUpdateRunMarkers,
}: Props) {
  const { nodes } = project.rotation
  const [selected, setSelected] = useState<string[]>(() => nodes.some(n => n.id === 'charge') ? ['charge'] : [])
  const [selectedGaps, setSelectedGaps] = useState<number[]>([])
  const [insertTargetGap, setInsertTargetGap] = useState<number | null>(null)
  const [editingGap, setEditingGap] = useState<number | null>(null)
  const [mode, setMode] = useSavedState<Mode>('timing-mode', 'push')
  const [batchOp, setBatchOp] = useSavedState<'set' | 'delta'>('batch-op', 'set')
  const [batchDuration, setBatchDuration] = useState('')
  const [batchGap, setBatchGap] = useState('')
  const [batchAnim, setBatchAnim] = useState('')
  const [weapon, setWeapon] = useSavedState(`library-weapon:${project.id}`, project.rotation.starting_weapon)
  const [filter, setFilter] = useSavedState(`library-filter:${project.id}`, '')
  const [timelineZoom, setTimelineZoom] = useSavedState<1 | 2 | 4>('timeline-zoom', 1)
  const [timelineOpen, setTimelineOpen] = useSavedState('timeline-open', true)
  const [dragState, setDragState] = useState<{ fromIndex: number; overIndex: number } | null>(null)

  const listRef = useRef<HTMLDivElement>(null)
  const lastRowRef = useRef<string | null>(null)
  const lastGapRef = useRef<number | null>(null)
  const clipboard = useRef<Step[]>([])

  // Ensure selection stays valid when nodes change
  useEffect(() => {
    setSelected(old => old.filter(id => nodes.some(n => n.id === id && n.kind !== 'start' && n.kind !== 'end')))
    setSelectedGaps(old => old.filter(idx => idx >= 0 && idx < nodes.length - 1))
  }, [nodes])

  const current = nodes.find(n => n.id === selected.at(-1))
  const currentIndex = nodes.findIndex(n => n === current)
  const picked = nodes.filter(node => selected.includes(node.id))
  const duration = nodes.at(-1)?.start_us ?? 0
  const issues = useMemo(() => diagnoseAxis(project), [project])
  const errorCount = issues.filter(i => i.severity === 'error').length
  const warnCount = issues.filter(i => i.severity === 'warn').length

  const [selectedMarkerRunId, setSelectedMarkerRunId] = useState('')
  const activeMarkerRun = useMemo(
    () => markedRuns.find(r => r.id === selectedMarkerRunId) ?? markedRuns[0],
    [markedRuns, selectedMarkerRunId],
  )
  const showingLiveMarkers = telemetry.state === 'playing' && liveMarkers.length > 0
  const activeMarkers = showingLiveMarkers ? liveMarkers : (activeMarkerRun?.markers ?? [])
  const resolvedMarkers = useMemo(
    () => activeMarkers.map((marker, idx) => ({
      marker,
      order: idx + 1,
      resolved: resolveMarkerTarget(marker, nodes),
    })),
    [activeMarkers, nodes],
  )
  const markersByStep = useMemo(() => {
    const map = new Map<string, typeof resolvedMarkers>()
    for (const item of resolvedMarkers) {
      const id = item.resolved.step?.id
      if (!id) continue
      const list = map.get(id) ?? []
      list.push(item)
      map.set(id, list)
    }
    return map
  }, [resolvedMarkers])

  const focusStep = (stepId: string) => {
    setSelected([stepId])
    setSelectedGaps([])
    setInsertTargetGap(null)
    window.requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-step-id="${CSS.escape(stepId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }
  const canEditMarkers = Boolean(!showingLiveMarkers && activeMarkerRun?.id)
  const updateRunMarkerList = (next: IssueMarker[]) => {
    if (!canEditMarkers || !activeMarkerRun?.id) return
    guard(() => onUpdateRunMarkers(activeMarkerRun.id!, next))
  }
  const updateMarkerNote = (markerId: string, note: string) =>
    updateRunMarkerList(activeMarkers.map(m => m.id === markerId ? { ...m, note } : m))
  const removeMarker = (markerId: string) =>
    updateRunMarkerList(activeMarkers.filter(m => m.id !== markerId))

  useEffect(() => {
    if (!markerFocus) return
    if (markerFocus.runId) setSelectedMarkerRunId(markerFocus.runId)
    if (markerFocus.stepId) {
      focusStep(markerFocus.stepId)
    } else {
      setSelected([])
      setSelectedGaps([])
    }
  }, [markerFocus])

  const bindings = useMemo(() => ({ ...recordingDefaults, ...project.keymap.bindings }), [project.keymap.bindings])
  const update = (list: Step[]) => commit(withNodes(project, link(list)))
  const nodeChord = (n: Step) => n.kind === 'action' || n.recorded_chord?.length
    ? chordLabel(bindings[n.action ?? '']) : undefined

  const append = (fragment: Step[]) => {
    const missing = fragment.filter(n => n.kind === 'action' && n.action && !(n.action in project.keymap.bindings) && n.action in bindings)
    const baseProject = missing.length
      ? { ...project, keymap: { ...project.keymap, bindings: { ...bindings, ...project.keymap.bindings } } }
      : project
    if (insertTargetGap !== null) {
      commit(withNodes(baseProject, link(insertAtGap(nodes, insertTargetGap, fragment))))
      setInsertTargetGap(null)
    } else {
      commit(withNodes(baseProject, link(insert(nodes, selected.at(-1), fragment))))
    }
    setSelected([fragment[0].id])
    setSelectedGaps([])
  }

  const actionStep = (key: string, label: string) => {
    const chord = bindings[key]
    const dur = chord?.length === 1 && chord[0].startsWith('Wheel') ? 0
      : key.startsWith('charge') || key.startsWith('move_') ? 500_000 : 60_000
    const n = step('action', label, 0, dur)
    n.action = key
    return n
  }

  const add = (kind: Kind) => {
    if (kind === 'wait') append([step(kind, '等待', 0, 500_000)])
    if (kind === 'combo') {
      const n = step(kind, '组合输入', 0, 60_000)
      n.literal_input = true
      n.atoms = [
        { at_us: 0, order: 0, op: 'down', code: 'K162' },
        { at_us: 0, order: 1, op: 'down', code: 'K69' },
        { at_us: 60_000, order: 2, op: 'up', code: 'K69' },
        { at_us: 60_000, order: 3, op: 'up', code: 'K162' },
      ]
      append([n])
    }
    if (kind === 'loop') {
      const picks = nodes.filter(n => selected.includes(n.id) && ['wait', 'action', 'combo'].includes(n.kind))
      const body = duplicate(picks.length ? picks : [actionStep('light', '轻击')])
        .map(n => ({ ...n, start_us: n.start_us - (picks[0]?.start_us ?? 0) }))
      const span = Math.max(...body.map(endAt))
      const n = { ...step(kind, '循环片段', 0, span * 2 + 200_000), body, count: 2, gap_us: 200_000 }
      append([n])
    }
  }

  function removeSelected() {
    const kept = removeNodes(nodes, selected)
    if (kept.length !== nodes.length) {
      update(kept)
      setSelected([])
    }
  }

  function copySelected() {
    clipboard.current = nodes.filter(n => selected.includes(n.id) && !['start', 'end'].includes(n.kind))
  }

  function pasteClipboard() {
    if (clipboard.current.length) append(duplicate(clipboard.current))
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable],dialog,.overlay,.dir-popover')) return
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 'z': e.preventDefault(); if (e.shiftKey) redo(); else undo(); break
          case 'y': e.preventDefault(); redo(); break
          case 'c': copySelected(); break
          case 'v': e.preventDefault(); guard(pasteClipboard); break
          case 'a':
            e.preventDefault()
            setSelected(nodes.slice(1, -1).map(n => n.id))
            setSelectedGaps([])
            break
        }
      }
      if (e.key === 'Delete' && selected.length) {
        e.preventDefault()
        guard(removeSelected)
      }
      if (e.key === 'Escape') {
        setInsertTargetGap(null)
        setEditingGap(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  // Pointer-based row drag-and-drop reorder
  useEffect(() => {
    if (!dragState) return
    const onMove = (e: PointerEvent) => {
      const container = listRef.current
      if (!container) return
      const rows = [...container.querySelectorAll<HTMLElement>('[data-seq-row]')]
      if (!rows.length) return
      let targetIdx = dragState.fromIndex
      let bestDist = Infinity
      for (const el of rows) {
        const idx = Number(el.dataset.seqRow)
        const rect = el.getBoundingClientRect()
        const mid = rect.top + rect.height / 2
        const dist = Math.abs(e.clientY - mid)
        if (dist < bestDist) {
          bestDist = dist
          targetIdx = idx
        }
      }
      if (targetIdx !== dragState.overIndex) {
        setDragState(prev => prev ? { ...prev, overIndex: targetIdx } : null)
      }
    }
    const onUp = () => {
      if (dragState.overIndex !== dragState.fromIndex) {
        guard(() => update(reorderSequence(nodes, dragState.fromIndex, dragState.overIndex)))
      }
      setDragState(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  })

  const selectRow = (stepId: string, e?: MouseEvent) => {
    setSelectedGaps([])
    setInsertTargetGap(null)
    const editableIds = nodes.slice(1, -1).map(n => n.id)
    if (e?.shiftKey && lastRowRef.current && editableIds.includes(lastRowRef.current)) {
      const a = editableIds.indexOf(lastRowRef.current)
      const b = editableIds.indexOf(stepId)
      const [lo, hi] = a <= b ? [a, b] : [b, a]
      setSelected(editableIds.slice(lo, hi + 1))
    } else if (e?.ctrlKey || e?.metaKey) {
      setSelected(old => old.includes(stepId) ? old.filter(id => id !== stepId) : [...old, stepId])
      lastRowRef.current = stepId
    } else {
      setSelected([stepId])
      lastRowRef.current = stepId
    }
  }

  const selectGap = (gapIndex: number, e?: MouseEvent) => {
    setSelected([])
    if (e?.shiftKey && lastGapRef.current !== null) {
      const [lo, hi] = lastGapRef.current <= gapIndex ? [lastGapRef.current, gapIndex] : [gapIndex, lastGapRef.current]
      setSelectedGaps(Array.from({ length: hi - lo + 1 }, (_, k) => lo + k))
    } else if (e?.ctrlKey || e?.metaKey) {
      setSelectedGaps(old => old.includes(gapIndex) ? old.filter(g => g !== gapIndex) : [...old, gapIndex].sort((a, b) => a - b))
      lastGapRef.current = gapIndex
    } else {
      setSelectedGaps([gapIndex])
      lastGapRef.current = gapIndex
    }
  }

  const labels = project.build.labels[weapon]
  const catalog = ['special', 'skill', 'charge', 'charge_light', 'light', 'heavy', 'follow', 'alt_follow', 'heavy_follow',
    'switch', 'switch_scroll', 'move_forward', 'move_left', 'move_back', 'move_right', 'dodge', 'jump', 'crouch', 'stroll',
    'parry', 'guard', 'lock_target', 'bow', 'art1', 'art2', 'art3', 'art4', 'art5', 'art6', 'art7', 'art8', ...Object.keys(labels).filter(k => !(k in common))]
  const aCatalog = catalog.filter(k => k in bindings && (labels[k] || !['charge_light', 'alt_follow', 'heavy_follow'].includes(k)) &&
    `${labels[k] ?? ''} ${common[k] ?? k} ${chordLabel(bindings[k])}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const skillGroups = useMemo(() => {
    const coreKeys = new Set(['special', 'skill', 'charge', 'charge_light', 'light', 'heavy', 'follow', 'alt_follow', 'heavy_follow'])
    const moveKeys = new Set(['switch', 'switch_scroll', 'move_forward', 'move_left', 'move_back', 'move_right', 'dodge', 'jump', 'crouch', 'stroll', 'parry', 'guard'])
    if (filter.trim()) return [{ name: '匹配结果', items: aCatalog }]
    return [
      { name: '核心攻击与武学', items: aCatalog.filter(k => coreKeys.has(k)) },
      { name: '切武与身法', items: aCatalog.filter(k => moveKeys.has(k)) },
      { name: '奇术与通用', items: aCatalog.filter(k => !coreKeys.has(k) && !moveKeys.has(k)) },
    ].filter(g => g.items.length > 0)
  }, [aCatalog, filter])

  const setNode = (fn: (n: Step) => Step) => {
    if (current) update(nodes.map(n => n.id === current.id ? fn(n) : n))
  }

  const editModeSelector = <>
    <div className="rule-label">时间联动方式</div>
    <div className="segment">
      <button type="button" className={mode === 'push' ? 'on' : ''} onClick={() => setMode('push')}>推动后续节点</button>
      <button type="button" className={mode === 'lock' ? 'on' : ''} onClick={() => setMode('lock')}>锁定后续时刻</button>
    </div>
    <div className="mode-hint">{mode === 'push' ? '[A]─[B] → [A──]─[B] 顺移后续时刻' : '[A]─[B] → [A──][B] 保持后续时刻不变'}</div>
  </>

  const tickCount = timelineZoom === 1 ? 6 : timelineZoom === 2 ? 12 : 24
  const timelineTicks = Array.from({ length: tickCount + 1 }, (_, i) => i / tickCount)
  const timelineLayout = useMemo(() => {
    const items = nodes.filter(n => n.kind !== 'start' && n.kind !== 'end')
    const laneEnds: number[] = []
    const placed = items.map(n => {
      const spanEnd = Math.max(endAt(n), n.start_us + (n.animation_us ?? 0), n.start_us + 40_000)
      let lane = laneEnds.findIndex(end => end <= n.start_us)
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(spanEnd) }
      else laneEnds[lane] = spanEnd
      return { node: n, lane }
    })
    return { placed, lanes: Math.max(2, laneEnds.length) }
  }, [nodes])

  const editableSteps = nodes.slice(1, -1)
  const showBatchBar = selected.length > 1 || selectedGaps.length > 0

  return <>
    <div className="editor">
      <aside className="panel library">
        <div className="panel-title">
          <Swords size={15} /><h2>技能与片段</h2><span className="spacer" /><kbd>{project.build.name}</kbd>
        </div>
        {insertTargetGap !== null && <div className="insert-banner">
          <span>将插入至第 {insertTargetGap} 与 {insertTargetGap + 1} 步之间</span>
          <button type="button" aria-label="取消指定插入位置" onClick={() => setInsertTargetGap(null)}><X size={12} /></button>
        </div>}
        <div className="weapons">
          {project.build.weapons.map((name, i) => <button type="button" key={i} onClick={() => setWeapon(i)} className={weapon === i ? 'on' : ''}>{name}</button>)}
        </div>
        <div className="library-filter">
          <Search size={13} className="filter-icon" />
          <input aria-label="筛选技能" placeholder="筛选技能或键位" value={filter} onChange={e => setFilter(e.target.value)} />
          {filter && <button type="button" className="filter-clear" aria-label="清空筛选" onClick={() => setFilter('')}><X size={12} /></button>}
        </div>
        <div className="skill-list">
          {skillGroups.map(group => <div key={group.name} className="skill-group">
            <div className="skill-group-title">{group.name}</div>
            {group.items.map(k => <button type="button" key={k} onClick={() => guard(() => append([actionStep(k, labels[k] ?? common[k] ?? k)]))}>
              <span className={'skill-icon ' + (k.startsWith('switch') || k.startsWith('move_') ? 'green' : '')}>
                {k.startsWith('switch') ? <ChevronsRight size={14} /> : k.startsWith('move_') ? <ArrowRight size={13} /> : k.startsWith('charge') ? <Clock3 size={13} /> : <Zap size={13} />}
              </span>
              <span className="skill-name"><b>{labels[k] ?? common[k] ?? k}</b><small>{labels[k] ? (common[k] ?? k) : chordLabel(bindings[k])}</small></span>
              {labels[k] && <kbd>{chordLabel(bindings[k])}</kbd>}<Plus className="add-skill" size={13} />
            </button>)}
          </div>)}
          {!aCatalog.length && <Empty>没有匹配的技能</Empty>}
        </div>
        <div className="fragments"><h3>结构片段</h3>
          <Button icon={<Hourglass size={14} />} onClick={() => guard(() => add('wait'))}>等待</Button>
          <Button icon={<Keyboard size={14} />} onClick={() => guard(() => add('combo'))}>组合输入</Button>
          <Button icon={<Repeat2 size={14} />} onClick={() => guard(() => add('loop'))}>有限循环</Button>
        </div>
      </aside>

      <section className="panel sequence-panel">
        <div className="panel-title sequence-tools">
          <Clock3 size={15} /><h2>序列排轴表</h2>
          <span className="sub-count">{editableSteps.length} 步 · {seconds(duration)} s</span>
          <button
            type="button"
            className={`health-pill ${errorCount ? 'err' : warnCount ? 'warn' : 'ok'}`}
            title="查看实时健康诊断"
            onClick={() => { setSelected([]); setSelectedGaps([]) }}
          >
            {errorCount ? <><ShieldAlert size={12} />{errorCount} 冲突{warnCount ? ` · ${warnCount} 提示` : ''}</>
              : warnCount ? <><AlertTriangle size={12} />{warnCount} 项提示</>
              : <><CheckCircle2 size={12} />轴健康</>}
          </button>
          {activeMarkers.length > 0 && (
            <button
              type="button"
              className="marker-pill"
              title="查看打桩快捷键标记的问题点"
              onClick={() => { setSelected([]); setSelectedGaps([]) }}
            >
              <Flag size={12} />
              <span>{activeMarkers.length} 处问题点</span>
            </button>
          )}
          <span className="spacer" />
          <Button onClick={() => { setSelected(editableSteps.map(n => n.id)); setSelectedGaps([]) }} disabled={!editableSteps.length}>全选操作</Button>
          <Button onClick={() => { setSelected([]); setSelectedGaps(Array.from({ length: Math.max(0, nodes.length - 1) }, (_, i) => i)) }} disabled={nodes.length < 2}>全选间隔</Button>
          {(selected.length > 0 || selectedGaps.length > 0) && <Button onClick={() => { setSelected([]); setSelectedGaps([]) }}>清空</Button>}
          <i className="v-divider" />
          <IconButton label="撤销" disabled={!canUndo} onClick={undo}><RotateCcw size={15} /></IconButton>
          <IconButton label="重做" disabled={!canRedo} onClick={redo}><RotateCw size={15} /></IconButton>
          <IconButton label="复制所选行" onClick={copySelected} disabled={!selected.length}><Copy size={15} /></IconButton>
          <IconButton label="粘贴" onClick={() => guard(pasteClipboard)}><Clipboard size={15} /></IconButton>
          <IconButton label="删除所选行" onClick={() => guard(removeSelected)} disabled={!selected.length}><Trash2 size={15} /></IconButton>
        </div>

        <div className="sequence-header" aria-hidden="true">
          <span>排序 / 选</span>
          <span>操作与同时方向</span>
          <span className="col-right">触发时刻</span>
          <span className="col-right">按下时长</span>
          <span className="col-right">调整</span>
        </div>

        <div className="sequence-scroll" ref={listRef} data-testid="sequence-table">
          <div className="seq-anchor">
            <span className="seq-anchor-dot start"><Play size={11} /></span>
            <b>起手 · {project.build.weapons[project.rotation.starting_weapon]}</b>
            <span className="spacer" />
            <code>0.000 s</code>
          </div>

          {nodes.slice(0, -1).map((node, i) => {
            const gapUs = rowGapAfter(nodes, i)
            const gapSelected = selectedGaps.includes(i)
            const gapOverlap = i > 0 && i < nodes.length - 2 && gapUs < 0
            const nextStep = nodes[i + 1]
            const isNextEditable = i + 1 < nodes.length - 1
            const isRowSelected = isNextEditable && selected.includes(nextStep.id)
            const isPlayingRow = isNextEditable && (
              (telemetry.state === 'playing' && telemetry.step_index === i + 1)
              || (phase?.kind === 'play' && phase.state === 'active' && phase.elapsed_us >= nextStep.start_us && phase.elapsed_us <= endAt(nextStep))
            )
            const stepIssues = isNextEditable ? issues.filter(iss => iss.stepId === nextStep.id) : []
            const stepMarkers = isNextEditable ? (markersByStep.get(nextStep.id) ?? []) : []
            const stepIcon = isNextEditable ? symbols[nextStep.kind] : Crosshair
            const StepIcon = stepIcon
            const dropTargetHere = dragState && dragState.overIndex === i + 1 && dragState.fromIndex !== i + 1

            return <div key={node.id + '-seg'}>
              <div
                className={`gap-connector ${gapSelected ? 'selected' : ''} ${gapOverlap ? 'overlap' : ''} ${insertTargetGap === i ? 'inserting' : ''}`}
                data-gap-index={i}
                onClick={e => selectGap(i, e)}
                onDoubleClick={e => { e.stopPropagation(); setEditingGap(i) }}
              >
                <span className="spine-line" aria-hidden="true" />
                {editingGap === i ? (
                  <div className="gap-inline-edit" onClick={e => e.stopPropagation()}>
                    <NumberField
                      compact
                      ariaLabel={`编辑第 ${i + 1} 处间隔`}
                      unit="s"
                      value={toSeconds(gapUs)}
                      onValue={v => {
                        guard(() => update(batchEditGaps(nodes, [i], 'set', fromSeconds(v), mode)))
                        setEditingGap(null)
                      }}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`gap-pill ${gapSelected ? 'selected' : ''} ${gapOverlap ? 'overlap' : ''}`}
                    title="点击选中连接间隔，双击就地改时间；Ctrl/Shift 多选"
                  >
                    <span className="gap-arrow" aria-hidden="true">│</span>
                    <span>{gapUs < 0 ? `重叠 ${seconds(gapUs)} s` : gapUs === 0 ? '紧接 0.000 s' : `间隔 +${seconds(gapUs)} s`}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="gap-insert-btn"
                  title="在此连接线位置插入招式"
                  onClick={e => { e.stopPropagation(); setInsertTargetGap(cur => cur === i ? null : i) }}
                >
                  <Plus size={11} />插入
                </button>
              </div>

              {isNextEditable && (
                <div
                  data-seq-row={i + 1}
                  data-step-id={nextStep.id}
                  className={`seq-row ${rowTone(nextStep)} ${isRowSelected ? 'selected' : ''} ${isPlayingRow ? 'playing' : ''} ${stepMarkers.length > 0 ? 'marked' : ''} ${dragState?.fromIndex === i + 1 ? 'dragging' : ''} ${dropTargetHere ? (dragState.fromIndex < i + 1 ? 'drop-after' : 'drop-before') : ''}`}
                  onClick={e => selectRow(nextStep.id, e)}
                >
                  <div className="seq-left">
                    <button
                      type="button"
                      className="drag-handle"
                      aria-label={`拖动排序 ${nextStep.label}`}
                      title="按住上下拖动调整顺序，将携带时长与间隔重算时刻"
                      onPointerDown={e => {
                        e.preventDefault()
                        e.stopPropagation()
                        setDragState({ fromIndex: i + 1, overIndex: i + 1 })
                      }}
                      onClick={e => e.stopPropagation()}
                    >
                      <GripVertical size={14} />
                    </button>
                    <input
                      type="checkbox"
                      aria-label={`选择 ${nextStep.label}`}
                      checked={isRowSelected}
                      onChange={() => {}}
                      onClick={e => { e.stopPropagation(); selectRow(nextStep.id, { ...e, ctrlKey: true } as unknown as MouseEvent) }}
                    />
                    <code className="seq-num">{String(i + 1).padStart(2, '0')}</code>
                  </div>

                  <div className="seq-op">
                    <span className={`seq-badge ${rowTone(nextStep)}`}><StepIcon size={13} /></span>
                    <div className="seq-op-text">
                      <div className="seq-op-top">
                        <strong title={nextStep.label}>{nextStep.label}</strong>
                        {nodeChord(nextStep) && <kbd>{nodeChord(nextStep)}</kbd>}
                        {nextStep.kind === 'loop' && <kbd>×{nextStep.count}</kbd>}
                        {(nextStep.kind === 'action' || (nextStep.kind === 'combo' && !nextStep.literal_input)) && (
                          <DirectionPad
                            compact
                            keymap={project.keymap}
                            direction={nextStep.direction}
                            dirLeadUs={nextStep.dir_lead_us}
                            label={`设置 ${nextStep.label} 的同时方向`}
                            onChange={(direction, dir_lead_us) => guard(() => update(
                              nodes.map(n => n.id === nextStep.id ? { ...n, direction, dir_lead_us } : n),
                            ))}
                          />
                        )}
                        {stepIssues.some(iss => iss.severity === 'error') && (
                          <span className="row-flag err" title={stepIssues.map(x => x.title).join('；')}><ShieldAlert size={12} /></span>
                        )}
                        {!stepIssues.some(iss => iss.severity === 'error') && stepIssues.length > 0 && (
                          <span className="row-flag warn" title={stepIssues.map(x => x.title).join('；')}><AlertTriangle size={12} /></span>
                        )}
                        {stepMarkers.length > 0 && (
                          <span
                            className="row-flag mark"
                            title={stepMarkers.map(x => `问题点 #${x.order} @ ${seconds(x.marker.at_us)} s${x.marker.note ? `：${x.marker.note}` : ''}`).join('；')}
                          >
                            <Flag size={11} />
                            {stepMarkers.length > 1 ? `×${stepMarkers.length}` : `${seconds(stepMarkers[0].marker.at_us)}s`}
                          </span>
                        )}
                      </div>
                      <small>
                        {isMovement(nextStep) ? '移动' : kinds[nextStep.kind]}
                        {nextStep.weapon != null ? ` · ${project.build.weapons[nextStep.weapon]}` : ''}
                        {(nextStep.animation_us ?? 0) > nextStep.duration_us ? ` · 后摇占用 ${seconds(nextStep.animation_us ?? 0)}s` : ''}
                      </small>
                    </div>
                  </div>

                  <div className="seq-time">
                    <code>{seconds(nextStep.start_us)} <small>s</small></code>
                  </div>

                  <div className="seq-dur" onClick={e => e.stopPropagation()}>
                    {['action', 'combo', 'wait'].includes(nextStep.kind) ? (
                      <NumberField
                        compact
                        ariaLabel={`${nextStep.label} 按下时长`}
                        unit="s"
                        min={0}
                        value={toSeconds(nextStep.duration_us)}
                        onValue={val => guard(() => update(editTime(nodes, i + 1, 'duration', fromSeconds(val), mode)))}
                      />
                    ) : (
                      <code className="seq-loop-dur">{seconds(nextStep.duration_us)} s</code>
                    )}
                  </div>

                  <div className="seq-actions" onClick={e => e.stopPropagation()}>
                    <IconButton label={`上移 ${nextStep.label}`} disabled={i + 1 <= 1}
                      onClick={() => guard(() => update(reorderSequence(nodes, i + 1, i)))}><ArrowUp size={13} /></IconButton>
                    <IconButton label={`下移 ${nextStep.label}`} disabled={i + 1 >= nodes.length - 2}
                      onClick={() => guard(() => update(reorderSequence(nodes, i + 1, i + 2)))}><ArrowDown size={13} /></IconButton>
                    <IconButton label={`删除 ${nextStep.label}`}
                      onClick={() => guard(() => update(removeNodes(nodes, [nextStep.id])))}><Trash2 size={13} /></IconButton>
                  </div>
                </div>
              )}
            </div>
          })}

          <div className="seq-anchor end">
            <span className="seq-anchor-dot end"><Crosshair size={11} /></span>
            <b>轴结束</b>
            <span className="spacer" />
            <code>{seconds(duration)} s</code>
          </div>
        </div>

        {showBatchBar && (
          <div className="batch-float-bar" role="region" aria-label="多选批量修改时间栏">
            <div className="batch-summary">
              <strong>{selectedGaps.length > 0 ? `已选 ${selectedGaps.length} 处间隔` : `已选 ${selected.length} 个操作`}</strong>
              <div className="mini-seg">
                <button type="button" className={mode === 'push' ? 'on' : ''} onClick={() => setMode('push')}>推动后续</button>
                <button type="button" className={mode === 'lock' ? 'on' : ''} onClick={() => setMode('lock')}>锁定后续</button>
              </div>
              <div className="mini-seg">
                <button type="button" className={batchOp === 'set' ? 'on' : ''} onClick={() => setBatchOp('set')}>统一设为 (=)</button>
                <button type="button" className={batchOp === 'delta' ? 'on' : ''} onClick={() => setBatchOp('delta')}>统一增减 (±)</button>
              </div>
            </div>
            <div className="batch-controls">
              {selectedGaps.length > 0 ? (
                <>
                  <div className="number-wrap compact">
                    <input type="number" step="0.001" aria-label="批量间隔秒" placeholder={batchOp === 'set' ? '目标秒数' : '增减秒数'}
                      value={batchGap} onChange={e => setBatchGap(e.target.value)} />
                    <span>s</span>
                  </div>
                  <Button primary disabled={!batchGap.trim()} onClick={() => guard(() => {
                    update(batchEditGaps(nodes, selectedGaps, batchOp, fromSeconds(batchGap), mode))
                  })}>应用到所选间隔</Button>
                </>
              ) : (
                <>
                  <div className="number-wrap compact">
                    <input type="number" step="0.001" aria-label="批量时长秒" placeholder={batchOp === 'set' ? '统一时长' : '时长 ±s'}
                      value={batchDuration} onChange={e => setBatchDuration(e.target.value)} />
                    <span>s</span>
                  </div>
                  <Button primary disabled={!batchDuration.trim()} onClick={() => guard(() => {
                    update(batchEditRows(nodes, selected, { duration: { op: batchOp, us: fromSeconds(batchDuration) } }, mode, project.keymap))
                  })}>改时长</Button>
                  <div className="number-wrap compact">
                    <input type="number" step="0.001" aria-label="批量后摇秒" placeholder={batchOp === 'set' ? '动画占用' : '占用 ±s'}
                      value={batchAnim} onChange={e => setBatchAnim(e.target.value)} />
                    <span>s</span>
                  </div>
                  <Button disabled={!batchAnim.trim()} onClick={() => guard(() => {
                    update(batchEditRows(nodes, selected, { animation: { op: batchOp, us: fromSeconds(batchAnim) } }, mode, project.keymap))
                  })}>改占用</Button>
                  <DirectionPad
                    compact
                    keymap={project.keymap}
                    label="批量设置同时方向"
                    onChange={(direction, dirLeadUs) => guard(() => {
                      update(batchEditRows(nodes, selected, { direction, dirLeadUs }, mode, project.keymap))
                    })}
                  />
                </>
              )}
            </div>
          </div>
        )}
      </section>

      <aside className="panel inspector">
        <div className="panel-title">
          <Scissors size={15} />
          <h2>{selectedGaps.length > 0 ? '间隔详情' : picked.length > 1 ? '批量参数' : current ? '操作参数' : '健康诊断'}</h2>
          <span className="spacer" />
          {current && <span className="sub-count">{currentIndex} / {editableSteps.length}</span>}
        </div>

        {selectedGaps.length > 0 ? (
          <div className="inspector-scroll">
            <h3>{selectedGaps.length === 1 ? `连接间隔 #${selectedGaps[0] + 1}` : `批量调整 · ${selectedGaps.length} 处间隔`}</h3>
            <p className="muted" style={{ marginBottom: 8 }}>
              {selectedGaps.length === 1
                ? `${nodes[selectedGaps[0]].label} → ${nodes[selectedGaps[0] + 1].label}`
                : '使用下方输入可统一设定固定间隔或整体增减微秒偏移。'}
            </p>
            {editModeSelector}
            <div className="inspector-section">
              <NumberField
                label={selectedGaps.length === 1 ? '当前间隔时长' : '统一设为固定间隔'}
                unit="s"
                value={toSeconds(rowGapAfter(nodes, selectedGaps[0]))}
                onValue={v => guard(() => update(batchEditGaps(nodes, selectedGaps, 'set', fromSeconds(v), mode)))}
              />
            </div>
          </div>
        ) : picked.length > 1 ? (
          <div className="inspector-scroll">
            <h3>已选择 {picked.length} 个操作行</h3>
            {editModeSelector}
            <BatchInspector nodes={picked} keymap={project.keymap} mode={mode}
              onApply={(patch) => guard(() => update(batchEditRows(nodes, selected, patch, mode, project.keymap)))} />
          </div>
        ) : current ? (
          <>
            <div className="inspector-scroll">
              <div className="inspector-heading">
                <span className={`skill-icon ${isMovement(current) ? 'green' : ''}`}>
                  {(() => { const Icon = symbols[current.kind]; return <Icon size={18} /> })()}
                </span>
                <div>
                  <b>{current.label}</b>
                  <small>{isMovement(current) ? '移动' : kinds[current.kind]}{current.weapon != null && ` · ${project.build.weapons[current.weapon]}`}</small>
                </div>
              </div>
              {(markersByStep.get(current.id)?.length ?? 0) > 0 && (
                <div className="step-marker-card">
                  <div className="step-marker-head">
                    <Flag size={13} />
                    <strong>关联问题点</strong>
                    <span className="spacer" />
                    <button type="button" className="link-btn" onClick={() => { setSelected([]); setSelectedGaps([]) }}>查看全部</button>
                  </div>
                  {(markersByStep.get(current.id) ?? []).map(({ marker, order }) => (
                    <div key={marker.id} className="step-marker-item">
                      <div className="between">
                        <code>#{order} · {seconds(marker.at_us)} s</code>
                        <small>{formatMarkerOffset(marker)}</small>
                      </div>
                      {canEditMarkers && (
                        <div className="row">
                          <input
                            key={`${marker.id}:${marker.note}`}
                            aria-label={`问题点 ${order} 备注`}
                            placeholder="记录原因，例如：太早/少一段/前摇卡住"
                            defaultValue={marker.note}
                            onBlur={e => {
                              if (e.target.value !== marker.note) updateMarkerNote(marker.id, e.target.value)
                            }}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                          />
                          <Button onClick={() => removeMarker(marker.id)}>已解决</Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="inspector-section">
                <Field label="操作名称"><input value={current.label} onChange={e => setNode(n => ({ ...n, label: e.target.value }))} /></Field>
                {current.kind === 'action' && (
                  <Field label="绑定动作">
                    <select value={current.action} onChange={e => setNode(n => ({ ...n, action: e.target.value }))}>
                      {Object.keys(project.keymap.bindings).map(key => (
                        <option key={key} value={key}>{common[key] ?? key} · {chordLabel(project.keymap.bindings[key])}</option>
                      ))}
                    </select>
                  </Field>
                )}
                {(current.kind === 'action' || (current.kind === 'combo' && !current.literal_input)) && (
                  <FieldGroup label="同时方向输入（如 W+A 斜放）">
                    <DirectionPad
                      keymap={project.keymap}
                      direction={current.direction}
                      dirLeadUs={current.dir_lead_us}
                      onChange={(direction, dir_lead_us) => setNode(n => ({ ...n, direction, dir_lead_us }))}
                    />
                  </FieldGroup>
                )}
              </div>
              <div className="inspector-section">
                {editModeSelector}
                <div className="number-grid">
                  <NumberField label="开始时刻" unit="s" value={toSeconds(current.start_us)} min={0}
                    onValue={n => guard(() => update(editTime(nodes, currentIndex, 'start', fromSeconds(n), mode)))} />
                  {['action', 'combo', 'wait'].includes(current.kind) && (
                    <NumberField label={current.kind === 'wait' ? '等待时长' : '按住时长'} unit="s" value={toSeconds(current.duration_us)} min={0}
                      onValue={n => guard(() => update(editTime(nodes, currentIndex, 'duration', fromSeconds(n), mode)))} />
                  )}
                  {['action', 'combo'].includes(current.kind) && (
                    <NumberField label="松开时刻" unit="s" value={toSeconds(endAt(current))} min={0}
                      onValue={n => guard(() => update(editTime(nodes, currentIndex, 'release', fromSeconds(n), mode)))} />
                  )}
                  <NumberField label={rowGapAfter(nodes, currentIndex) < 0 ? '后置间隔 · 重叠' : '后置间隔'} unit="s"
                    value={toSeconds(rowGapAfter(nodes, currentIndex))}
                    disabled={current.kind === 'loop' && mode === 'lock'}
                    onValue={n => guard(() => update(batchEditGaps(nodes, [currentIndex], 'set', fromSeconds(n), mode)))} />
                  {['action', 'combo'].includes(current.kind) && (
                    <NumberField label="动画占用" unit="s" value={toSeconds(current.animation_us ?? 0)} min={0}
                      onValue={n => guard(() => update(editTime(nodes, currentIndex, 'animation', fromSeconds(n), mode)))} />
                  )}
                </div>
              </div>
              {current.kind === 'combo' && (
                <Atoms key={current.id} draftKey={`atoms-seconds:${project.id}:${current.id}`} atoms={current.atoms ?? []}
                  chord={nodeChord(current)} onApply={atoms => guard(() => update(setAtoms(nodes, currentIndex, atoms, mode)))} />
              )}
              {current.kind === 'loop' && (
                <Loop projectId={project.id} node={current} keys={project.keymap.bindings}
                  onApply={(body, count, gap) => guard(() => update(setLoop(nodes, currentIndex, body, count, gap, mode)))} />
              )}
            </div>
            <div className="inspector-foot">
              <IconButton label="前移操作" disabled={currentIndex < 2} onClick={() => guard(() => update(reorderSequence(nodes, currentIndex, currentIndex - 1)))}><ArrowUp size={16} /></IconButton>
              <IconButton label="后移操作" disabled={currentIndex >= nodes.length - 2} onClick={() => guard(() => update(reorderSequence(nodes, currentIndex, currentIndex + 1)))}><ArrowDown size={16} /></IconButton>
              <span className="spacer" />
              <IconButton label="删除操作" onClick={() => guard(removeSelected)}><Trash2 size={15} /></IconButton>
            </div>
          </>
        ) : (
          <div className="inspector-scroll">
            {activeMarkers.length > 0 && (
              <div className="marker-panel">
                <div className="diag-header">
                  <strong><Flag size={13} /> 打桩问题点排查</strong>
                  {canEditMarkers && <button type="button" className="link-btn" onClick={() => updateRunMarkerList([])}>清空</button>}
                </div>
                {!showingLiveMarkers && markedRuns.length > 1 && (
                  <Field label="排查轮次">
                    <select aria-label="选择标记轮次" value={activeMarkerRun?.id ?? ''} onChange={e => setSelectedMarkerRunId(e.target.value)}>
                      {markedRuns.map(r => (
                        <option key={r.id} value={r.id}>
                          {r.group ?? 'A'} #{r.round + 1} · {r.markers?.length ?? 0} 处 · {r.created_at?.slice(11, 19) ?? ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <p className="muted marker-tip">打桩运行时按 <kbd>F{telemetry.controls.test_mark}</kbd> 标记；考虑反应延迟，可点击「前一步」对比排查。</p>
                <div className="marker-list">
                  {resolvedMarkers.map(({ marker, order, resolved }) => (
                    <div key={marker.id} className="marker-card">
                      <div className="marker-card-head">
                        <span className="marker-num">#{order}</span>
                        <code>{seconds(marker.at_us)} s</code>
                        <small>{formatMarkerOffset(marker)}</small>
                      </div>
                      <div className="marker-card-step">
                        <b>{resolved.step ? `#${String(resolved.stepIndex).padStart(2, '0')} ${resolved.step.label}` : marker.step_label}</b>
                        {marker.next_step_label && <small>→ {marker.next_step_label}</small>}
                      </div>
                      {canEditMarkers && (
                        <input
                          key={`${marker.id}:${marker.note}`}
                          aria-label={`问题点 #${order} 备注`}
                          placeholder="备注问题现象，回车保存"
                          defaultValue={marker.note}
                          onBlur={e => {
                            if (e.target.value !== marker.note) updateMarkerNote(marker.id, e.target.value)
                          }}
                          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        />
                      )}
                      <div className="row">
                        {resolved.step && <Button onClick={() => focusStep(resolved.step!.id)}>定位此步</Button>}
                        {resolved.prevStep && <Button onClick={() => focusStep(resolved.prevStep!.id)}>前一步</Button>}
                        {resolved.gapIndex !== undefined && (
                          <Button onClick={() => { setSelected([]); setSelectedGaps([resolved.gapIndex!]) }}>看间隔</Button>
                        )}
                        {canEditMarkers && <Button onClick={() => removeMarker(marker.id)}>已解决</Button>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="diag-header">
              <strong>实时排轴检查</strong>
              <span className="muted">{issues.length ? `发现 ${issues.length} 项` : '全部通过'}</span>
            </div>
            {issues.length === 0 ? (
              <div className="diag-ok">
                <CheckCircle2 size={20} />
                <b>未发现按键冲突或时间异常</b>
                <small>点击左侧表格任意操作行或间隔连接线即可精细编辑参数与 8 向同时方向。</small>
              </div>
            ) : (
              <div className="diag-list">
                {issues.map(issue => (
                  <button
                    type="button"
                    key={issue.id}
                    className={`diag-item ${issue.severity}`}
                    onClick={() => {
                      if (issue.stepId) { setSelected([issue.stepId]); setSelectedGaps([]) }
                      else if (issue.gapIndex !== undefined) { setSelected([]); setSelectedGaps([issue.gapIndex]) }
                    }}
                  >
                    <div className="diag-item-head">
                      {issue.severity === 'error' ? <ShieldAlert size={14} /> : <AlertTriangle size={14} />}
                      <b>{issue.title}</b>
                    </div>
                    <small>{issue.detail}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>

    <section className="panel timeline">
      <div className="panel-title">
        <Clock3 size={15} /><h2>时间概览</h2>
        <div className="timeline-zoom" role="group" aria-label="时间轴缩放">
          {([1, 2, 4] as const).map(z => <button key={z} type="button" className={timelineZoom === z ? 'on' : ''} onClick={() => setTimelineZoom(z)}>{z}×</button>)}
        </div>
        <button type="button" className="timeline-collapse" onClick={() => setTimelineOpen(o => !o)}>
          {timelineOpen ? '收起' : '展开'}
        </button>
        <span className="spacer" />
        {phase?.kind === 'play' && phase.state === 'active' && <span className="live-badge">{seconds(phase.elapsed_us)} s · {phase.count} 个事件</span>}
        <span className="timeline-total">总时长 <b>{seconds(duration)}</b> <small>s</small></span>
      </div>
      {timelineOpen && (
        <div className="timeline-scroll">
          <div className="timeline-inner" style={{ width: `${timelineZoom * 100}%` }}>
            <div className="ruler">{timelineTicks.map(t => <code key={t} style={{ left: (100 * t) + '%' }}>{(duration / 1e6 * t).toFixed(2)} s</code>)}</div>
            <div className="tracks" style={{ height: timelineLayout.lanes * 26 + 10 }}>
              {timelineTicks.map(t => <i key={t} style={{ left: (100 * t) + '%' }} />)}
              {timelineLayout.placed.map(({ node: n, lane }) => {
                const laneTop = lane * 26 + 5
                const leftPct = 100 * n.start_us / (duration || 1)
                const widthPct = 100 * n.duration_us / (duration || 1)
                const animPct = (n.animation_us ?? 0) > n.duration_us ? 100 * (n.animation_us ?? 0) / (duration || 1) : 0
                return <div key={n.id}>
                  {animPct > 0 && <span className={`timeline-anim ${rowTone(n)}`} style={{ left: `${leftPct}%`, width: `${animPct}%`, top: laneTop }} />}
                  <button
                    type="button"
                    className={`timeline-block ${rowTone(n)} ${selected.includes(n.id) ? 'active' : ''}`}
                    onClick={() => selectRow(n.id)}
                    title={`${n.label} · ${seconds(n.start_us)} s · 时长 ${seconds(n.duration_us)} s${n.animation_us ? ` · 动画 ${seconds(n.animation_us)} s` : ''}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%`, top: laneTop }}
                  >{n.label}</button>
                </div>
              })}
              {resolvedMarkers.map(({ marker, order, resolved }) => (
                <button
                  key={marker.id}
                  type="button"
                  className="timeline-marker"
                  style={{ left: `${Math.min(100, Math.max(0, 100 * marker.at_us / (duration || 1)))}%` }}
                  title={`问题点 #${order} · ${seconds(marker.at_us)} s · ${resolved.step?.label ?? marker.step_label}${marker.note ? ` (${marker.note})` : ''}`}
                  onClick={() => {
                    if (resolved.step) focusStep(resolved.step.id)
                    else if (resolved.gapIndex !== undefined) { setSelected([]); setSelectedGaps([resolved.gapIndex]) }
                  }}
                >
                  <span>#{order}</span>
                </button>
              ))}
              {phase?.kind === 'play' && phase.state === 'active' && <strong className="playhead" style={{ left: Math.min(100, 100 * phase.elapsed_us / (duration || 1)) + '%' }} />}
            </div>
          </div>
        </div>
      )}
    </section>
  </>
}

function BatchInspector({ nodes, keymap, mode, onApply }: {
  nodes: Step[]; keymap: Project['keymap']; mode: Mode
  onApply: (patch: Parameters<typeof batchEditRows>[2]) => void
}) {
  const [op, setOp] = useState<'set' | 'delta'>('set')
  const [dur, setDur] = useState('')
  const [anim, setAnim] = useState('')
  const durCount = nodes.filter(n => canBatch(n, 'duration', mode, keymap)).length
  const animCount = nodes.filter(n => canBatch(n, 'animation', mode, keymap)).length
  return <div className="batch-timing">
    <div className="segment">
      <button type="button" className={op === 'set' ? 'on' : ''} onClick={() => setOp('set')}>统一设值 (=)</button>
      <button type="button" className={op === 'delta' ? 'on' : ''} onClick={() => setOp('delta')}>统一偏移 (±)</button>
    </div>
    <Field label={`按住 / 等待时长 · ${durCount} 项`}>
      <div className="number-wrap">
        <input type="number" step="0.001" disabled={!durCount} placeholder="留空不改" value={dur} onChange={e => setDur(e.target.value)} />
        <span>s</span>
      </div>
    </Field>
    <Field label={`动画占用 · ${animCount} 项`}>
      <div className="number-wrap">
        <input type="number" step="0.001" disabled={!animCount} placeholder="留空不改" value={anim} onChange={e => setAnim(e.target.value)} />
        <span>s</span>
      </div>
    </Field>
    <FieldGroup label="批量同时方向">
      <DirectionPad keymap={keymap} label="批量设置同时方向" onChange={(direction, dirLeadUs) => onApply({ direction, dirLeadUs })} />
    </FieldGroup>
    <Button primary disabled={!dur.trim() && !anim.trim()} onClick={() => onApply({
      duration: dur.trim() ? { op, us: fromSeconds(dur) } : undefined,
      animation: anim.trim() ? { op, us: fromSeconds(anim) } : undefined,
    })}>应用到所选行</Button>
  </div>
}

function Atoms({ draftKey, atoms, chord, onApply }: { draftKey: string; atoms: Atom[]; chord?: string; onApply: (atoms: Atom[]) => void }) {
  const [error, setError] = useState('')
  const base = atoms.map(a => [
    toSeconds(a.at_us), a.order, a.op, a.code, a.op === 'wheel' ? a.value : a.op === 'move' ? `${a.dx} ${a.dy}` : '', a.repaired ? 'repaired' : '',
  ].filter(x => x !== '').join(' ')).join('\n')
  const [draft, setDraft] = useSavedState<{ base: string; text: string } | null>(draftKey, null)
  const text = draft?.base === base ? draft.text : base
  return <div className="atom-editor">
    {chord && <div className="between"><span>当前回放键位</span><kbd>{chord}</kbd></div>}
    <Field label={chord ? '录制原子事件' : '原子事件'}><textarea rows={5} value={text} onChange={e => setDraft({ base, text: e.target.value })} spellCheck={false} /></Field>
    <small>每行填写 秒、顺位、事件、键码。滚轮附滚动量，Move 附 dx dy。repaired 标记补齐事件。</small>
    {error && <div className="inline-error">{error}</div>}
    <Button onClick={() => {
      try {
        const next = text.trim().split(/\r?\n/).filter(s => s.trim()).map(line => {
          const [at, order, op, code, x, y, z] = line.trim().split(/\s+/)
          if (!['down', 'up', 'wheel', 'move'].includes(op) || !code || !Number.isSafeInteger(fromSeconds(at)) || !/^\d+$/.test(order))
            throw Error('事件格式有误')
          const repaired = [x, y, z].includes('repaired')
          if (op === 'move' && (!/^[-+]?\d+$/.test(x) || !/^[-+]?\d+$/.test(y))) throw Error('位移需要整数 dx 与 dy')
          if (op === 'wheel' && !/^[-+]?\d+$/.test(x)) throw Error('滚轮需要整数滚动量')
          return {
            at_us: fromSeconds(at), order: Number(order), op: op as Atom['op'], code: op === 'move' ? 'Move' : keyCode(code),
            repaired, value: op === 'wheel' ? Number(x) : 0, dx: op === 'move' ? Number(x) : 0, dy: op === 'move' ? Number(y) : 0,
          }
        })
        setError(''); onApply(next)
      } catch (e) { setError((e as Error).message) }
    }}>应用原子事件</Button>
  </div>
}

function Loop({ projectId, node, keys, onApply }: {
  projectId: string; node: Step; keys: Record<string, string[]>; onApply: (body: Step[], count: number, gap: number) => void
}) {
  const body = node.body ?? []
  const apply = (next: Step[]) => onApply(next, node.count ?? 1, node.gap_us ?? 0)
  const change = (i: number, n: Step) => apply(body.map((old, j) => j === i ? n : old))
  return <div className="loop-editor">
    <div className="number-grid">
      <NumberField label="循环次数" min={1} max={256} value={node.count ?? 1} onValue={n => onApply(body, n, node.gap_us ?? 0)} />
      <NumberField label="循环间隔" unit="s" min={0} value={toSeconds(node.gap_us ?? 0)} onValue={n => onApply(body, node.count ?? 1, fromSeconds(n))} />
    </div>
    <h3>循环内节点</h3>
    {body.map((n, i) => <div key={n.id} className="loop-row">
      <div className="between"><b>{n.label}</b><IconButton label="移除片段节点" disabled={body.length < 2} onClick={() => apply(body.filter(s => s.id !== n.id))}><Trash2 size={13} /></IconButton></div>
      {n.kind === 'action' && <select aria-label="片段动作" value={n.action} onChange={e => change(i, { ...n, action: e.target.value, label: common[e.target.value] ?? e.target.value })}>
        {Object.keys(keys).map(k => <option key={k} value={k}>{common[k] ?? k}</option>)}</select>}
      <div className="number-grid">
        <NumberField label="片段起点" unit="s" min={0} value={toSeconds(n.start_us)} onValue={v => change(i, { ...n, start_us: fromSeconds(v) })} />
        {n.kind !== 'combo' && <NumberField label="片段时长" unit="s" min={0} value={toSeconds(n.duration_us)} onValue={v => change(i, { ...n, duration_us: fromSeconds(v) })} />}
      </div>
      {n.kind === 'combo' && <Atoms draftKey={`atoms-seconds:${projectId}:${n.id}`} atoms={n.atoms ?? []}
        chord={n.recorded_chord?.length ? chordLabel(keys[n.action ?? '']) : undefined} onApply={atoms => {
          const min = Math.min(...atoms.map(a => a.at_us))
          const max = Math.max(...atoms.map(a => a.at_us))
          if (atoms.length && min >= 0) change(i, {
            ...n, action: undefined, recorded_chord: undefined, literal_input: true,
            start_us: n.start_us + min, duration_us: max - min, atoms: atoms.map(a => ({ ...a, at_us: a.at_us - min })),
          })
        }} />}
    </div>)}
    <div className="row">
      <Button icon={<Plus size={14} />} onClick={() => apply([...body, { ...step('action', '轻击', Math.max(0, ...body.map(endAt)) + 100_000, 60_000), action: 'light' }])}>动作</Button>
      <Button icon={<Plus size={14} />} onClick={() => apply([...body, step('wait', '等待', Math.max(0, ...body.map(endAt)), 300_000)])}>等待</Button>
    </div>
  </div>
}
