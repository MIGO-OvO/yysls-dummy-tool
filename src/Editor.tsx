import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowRight, ArrowUp, CheckCircle2, ChevronDown, ChevronRight,
  ChevronsRight, Clipboard, Clock3, Copy, Crosshair, Flag, GripVertical, Hourglass, Keyboard,
  Layers, Play, Plus, Repeat2, RotateCcw, RotateCw, Scissors, Search, ShieldAlert, Swords,
  Trash2, Ungroup, X, Zap,
} from 'lucide-react'
import type { Atom, AxisIssue, GroupColor, IssueMarker, Kind, Phase, Project, RunSummary, Step, StepGroup, Telemetry } from './types'
import { formatMarkerOffset, resolveMarkerTarget } from './markers'
import {
  batchEditGaps, batchEditRows, canBatch, createGroup, DEFAULT_GAP_US, DEFAULT_PRESS_US,
  diagnoseAxis, duplicate, duplicateGroup, duplicateWithGroups, editTime, endAt, GROUP_COLORS,
  fromSeconds, insert, insertAtGap, link, moveGroup, moveSelection, rapidTapCount, removeNodes,
  reorderSequenceMulti, rowGapAfter, seconds, setAtoms, setLoop, step, supportsRapidTap, toSeconds,
  ungroupSteps, updateGroup, withRotation, type Mode,
} from './timing'
import { chordLabel, common, keyCode, recordingDefaults } from './keys'
import { Button, Empty, Field, FieldGroup, IconButton, NumberField } from './ui'
import { DirectionPad } from './DirectionPad'
import { RapidTapPad } from './RapidTapPad'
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
const GROUP_COLOR_LABELS: Record<GroupColor, string> = {
  azure: '天蓝', matcha: '抹茶', iris: '紫罗兰', amber: '琥珀', coral: '珊瑚', teal: '青碧',
}

interface DragState {
  movingIds: string[]
  movingSet: Set<string>
  originGroupId?: string
  isWholeGroup: boolean
  label: string
  dropEditableIdx: number
  pointerX: number
  pointerY: number
  hoverBlockKey?: string
  hoverPosition?: 'before' | 'after'
}

type SequenceBlock =
  | { kind: 'step'; key: string; node: Step; nodeIdx: number; editableIdx: number }
  | { kind: 'group'; key: string; group: StepGroup; items: { node: Step; nodeIdx: number; editableIdx: number }[]; startNodeIdx: number; endNodeIdx: number; startEditableIdx: number; endEditableIdx: number }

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
  const groups = project.rotation.groups ?? []
  const [selected, setSelected] = useState<string[]>(() => nodes.some(n => n.id === 'charge') ? ['charge'] : [])
  const [selectedGaps, setSelectedGaps] = useState<number[]>([])
  const [insertTargetGap, setInsertTargetGap] = useState<number | null>(null)
  const [editingGap, setEditingGap] = useState<number | null>(null)
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [mode, setMode] = useSavedState<Mode>('timing-mode', 'push')
  const [batchOp, setBatchOp] = useSavedState<'set' | 'delta'>('batch-op', 'set')
  const [batchDuration, setBatchDuration] = useState('')
  const [batchGap, setBatchGap] = useState('')
  const [batchAnim, setBatchAnim] = useState('')
  const [weapon, setWeapon] = useSavedState(`library-weapon:${project.id}`, project.rotation.starting_weapon)
  const [filter, setFilter] = useSavedState(`library-filter:${project.id}`, '')
  const [timelineZoom, setTimelineZoom] = useSavedState<1 | 2 | 4>('timeline-zoom', 1)
  const [timelineOpen, setTimelineOpen] = useSavedState('timeline-open', true)
  const [showLib, setShowLib] = useSavedState('editor-show-lib', true)
  const [showInspector, setShowInspector] = useSavedState('editor-show-inspector', true)
  const [dragState, setDragState] = useState<DragState | null>(null)

  const listRef = useRef<HTMLDivElement>(null)
  const lastRowRef = useRef<string | null>(null)
  const lastGapRef = useRef<number | null>(null)
  const clipboard = useRef<{ steps: Step[]; groups: StepGroup[] }>({ steps: [], groups: [] })
  const dragRef = useRef<DragState | null>(null)
  dragRef.current = dragState

  // Ensure selection stays valid when nodes change
  useEffect(() => {
    setSelected(old => old.filter(id => nodes.some(n => n.id === id && n.kind !== 'start' && n.kind !== 'end')))
    setSelectedGaps(old => old.filter(idx => idx >= 0 && idx < nodes.length - 1))
  }, [nodes])

  const selectedSet = useMemo(() => new Set(selected), [selected])
  const selectedGapSet = useMemo(() => new Set(selectedGaps), [selectedGaps])
  const current = nodes.find(n => n.id === selected.at(-1))
  const currentIndex = nodes.findIndex(n => n === current)
  const picked = useMemo(() => nodes.filter(node => selectedSet.has(node.id)), [nodes, selectedSet])
  const duration = nodes.at(-1)?.start_us ?? 0
  const issues = useMemo(() => diagnoseAxis(project), [project])
  const issuesByStep = useMemo(() => {
    const map = new Map<string, AxisIssue[]>()
    for (const iss of issues) {
      if (!iss.stepId) continue
      const list = map.get(iss.stepId) ?? []
      list.push(iss)
      map.set(iss.stepId, list)
    }
    return map
  }, [issues])
  const groupsMap = useMemo(() => new Map(groups.map(g => [g.id, g])), [groups])
  const sequenceBlocks = useMemo<SequenceBlock[]>(() => {
    const blocks: SequenceBlock[] = []
    let i = 1
    while (i < nodes.length - 1) {
      const node = nodes[i]
      const group = node.group_id ? groupsMap.get(node.group_id) : undefined
      if (group) {
        const items: { node: Step; nodeIdx: number; editableIdx: number }[] = []
        const startNodeIdx = i
        while (i < nodes.length - 1 && nodes[i].group_id === group.id) {
          items.push({ node: nodes[i], nodeIdx: i, editableIdx: i - 1 })
          i++
        }
        blocks.push({
          kind: 'group',
          key: `group-${group.id}`,
          group,
          items,
          startNodeIdx,
          endNodeIdx: i - 1,
          startEditableIdx: startNodeIdx - 1,
          endEditableIdx: i - 2,
        })
      } else {
        blocks.push({ kind: 'step', key: `step-${node.id}`, node, nodeIdx: i, editableIdx: i - 1 })
        i++
      }
    }
    return blocks
  }, [nodes, groupsMap])
  const activeGroup = useMemo(() => {
    if (!picked.length) return undefined
    const gid = picked[0].group_id
    if (!gid || !picked.every(n => n.group_id === gid)) return undefined
    const totalInGroup = nodes.filter(n => n.kind !== 'start' && n.kind !== 'end' && n.group_id === gid).length
    return totalInGroup === picked.length ? groupsMap.get(gid) : undefined
  }, [picked, nodes, groupsMap])
  const hasGroupedSelected = useMemo(() => picked.some(n => Boolean(n.group_id)), [picked])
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
  const update = (list: Step[], nextGroups?: StepGroup[]) => commit(withRotation(project, link(list), nextGroups))
  const nodeChord = (n: Step) => n.kind === 'action' || n.recorded_chord?.length
    ? chordLabel(bindings[n.action ?? '']) : undefined

  const append = (fragment: Step[], extraGroups?: StepGroup[]) => {
    const missing = fragment.filter(n => n.kind === 'action' && n.action && !(n.action in project.keymap.bindings) && n.action in bindings)
    const baseProject = missing.length
      ? { ...project, keymap: { ...project.keymap, bindings: { ...bindings, ...project.keymap.bindings } } }
      : project
    const nextGroups = extraGroups?.length ? [...groups, ...extraGroups] : groups
    if (insertTargetGap !== null) {
      commit(withRotation(baseProject, link(insertAtGap(nodes, insertTargetGap, fragment)), nextGroups))
      setInsertTargetGap(null)
    } else {
      const anchorId = selected.length ? selected.at(-1) : nodes[nodes.length - 2]?.id
      commit(withRotation(baseProject, link(insert(nodes, anchorId, fragment)), nextGroups))
    }
    setSelected(fragment.map(n => n.id))
    setSelectedGaps([])
  }

  const actionStep = (key: string, label: string) => {
    const chord = bindings[key]
    const dur = chord?.length === 1 && chord[0].startsWith('Wheel') ? 0
      : key.startsWith('charge') || key.startsWith('move_') ? 500_000 : DEFAULT_PRESS_US
    const n = step('action', label, 0, dur)
    n.action = key
    return n
  }

  const add = (kind: Kind) => {
    if (kind === 'wait') append([step(kind, '等待', 0, 500_000)])
    if (kind === 'combo') {
      const n = step(kind, '组合输入', 0, DEFAULT_PRESS_US)
      n.literal_input = true
      n.atoms = [
        { at_us: 0, order: 0, op: 'down', code: 'K162' },
        { at_us: 0, order: 1, op: 'down', code: 'K69' },
        { at_us: DEFAULT_PRESS_US, order: 2, op: 'up', code: 'K69' },
        { at_us: DEFAULT_PRESS_US, order: 3, op: 'up', code: 'K162' },
      ]
      append([n])
    }
    if (kind === 'loop') {
      const picks = nodes.filter(n => selectedSet.has(n.id) && ['wait', 'action', 'combo'].includes(n.kind))
      const body = duplicate(picks.length ? picks : [actionStep('light', '轻击')])
        .map(n => ({ ...n, start_us: n.start_us - (picks[0]?.start_us ?? 0), group_id: undefined }))
      const span = Math.max(...body.map(endAt))
      const n = { ...step(kind, '循环片段', 0, span * 2 + DEFAULT_GAP_US), body, count: 2, gap_us: DEFAULT_GAP_US }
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

  function groupSelected() {
    const res = createGroup(nodes, groups, selected)
    update(res.nodes, res.groups)
    setSelected(res.nodes.filter(n => n.group_id === res.group.id).map(n => n.id))
  }

  function ungroupSelected() {
    const gids = [...new Set(picked.map(n => n.group_id).filter((g): g is string => Boolean(g)))]
    if (!gids.length) return
    const res = ungroupSteps(nodes, groups, gids)
    update(res.nodes, res.groups)
  }

  function copySelected() {
    const items = nodes.filter(n => selectedSet.has(n.id) && !['start', 'end'].includes(n.kind))
    clipboard.current = duplicateWithGroups(items, nodes, groups)
  }

  function pasteClipboard() {
    if (!clipboard.current.steps.length) return
    const fresh = duplicateWithGroups(clipboard.current.steps, clipboard.current.steps, clipboard.current.groups)
    append(fresh.steps, fresh.groups)
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable],dialog,.overlay,.dir-popover,.rapid-popover')) return
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 'z': e.preventDefault(); if (e.shiftKey) redo(); else undo(); break
          case 'y': e.preventDefault(); redo(); break
          case 'c': copySelected(); break
          case 'v': e.preventDefault(); guard(pasteClipboard); break
          case 'g':
            if (selected.length) {
              e.preventDefault()
              if (e.shiftKey) guard(ungroupSelected)
              else guard(groupSelected)
            }
            break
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
        setEditingGroupId(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  // Pointer-based single/multi-step & group drag-and-drop reorder
  useEffect(() => {
    if (!dragState) return
    const onMove = (e: PointerEvent) => {
      const container = listRef.current
      if (!container) return
      const targets = [...container.querySelectorAll<HTMLElement>('[data-drop-target]')]
      if (!targets.length) return
      let bestEl = targets[0]
      let bestDist = Infinity
      for (const el of targets) {
        const rect = el.getBoundingClientRect()
        const dist = e.clientY < rect.top ? rect.top - e.clientY : e.clientY > rect.bottom ? e.clientY - rect.bottom : 0
        if (dist < bestDist) {
          bestDist = dist
          bestEl = el
        }
      }
      const rect = bestEl.getBoundingClientRect()
      const pos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      const startEdit = Number(bestEl.dataset.startEdit)
      const endEdit = Number(bestEl.dataset.endEdit)
      const dropEditableIdx = pos === 'before' ? startEdit : endEdit + 1
      const hoverBlockKey = bestEl.dataset.dropTarget
      setDragState(prev => prev ? {
        ...prev,
        pointerX: e.clientX,
        pointerY: e.clientY,
        dropEditableIdx,
        hoverBlockKey,
        hoverPosition: pos,
      } : null)
    }
    const onUp = () => {
      const cur = dragRef.current
      if (cur) {
        guard(() => {
          const res = reorderSequenceMulti(nodes, cur.movingIds, cur.dropEditableIdx, groups)
          const beforeSig = nodes.map(n => `${n.id}:${n.group_id ?? ''}`).join('|')
          const afterSig = res.nodes.map(n => `${n.id}:${n.group_id ?? ''}`).join('|')
          if (beforeSig !== afterSig) update(res.nodes, res.groups)
          setSelected(cur.movingIds)
        })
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

  useEffect(() => {
    if (!dragState) return
    let raf = 0
    const tick = () => {
      const container = listRef.current
      const cur = dragRef.current
      if (container && cur) {
        const rect = container.getBoundingClientRect()
        const margin = 44
        if (cur.pointerY < rect.top + margin) {
          container.scrollTop -= Math.max(4, Math.round((rect.top + margin - cur.pointerY) * 0.35))
        } else if (cur.pointerY > rect.bottom - margin) {
          container.scrollTop += Math.max(4, Math.round((cur.pointerY - (rect.bottom - margin)) * 0.35))
        }
      }
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [Boolean(dragState)])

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
  const allCollapsed = groups.length > 0 && groups.every(g => g.collapsed)
  const eligiblePicked = picked.filter(n => supportsRapidTap(n, project.keymap))
  const batchRapidTap = eligiblePicked.length > 0 && eligiblePicked.every(n => Boolean(n.rapid_tap))
    ? eligiblePicked[0].rapid_tap
    : undefined

  const toggleAllGroups = () => {
    const nextCollapsed = !allCollapsed
    commit({
      ...project,
      rotation: { ...project.rotation, groups: groups.map(g => ({ ...g, collapsed: nextCollapsed })) },
    })
  }

  const renderGap = (gapIdx: number) => {
    const gapUs = rowGapAfter(nodes, gapIdx)
    const gapSelected = selectedGapSet.has(gapIdx)
    const gapOverlap = gapIdx > 0 && gapIdx < nodes.length - 2 && gapUs < 0
    return (
      <div
        key={`gap-${gapIdx}`}
        className={`gap-connector ${gapSelected ? 'selected' : ''} ${gapOverlap ? 'overlap' : ''} ${insertTargetGap === gapIdx ? 'inserting' : ''}`}
        data-gap-index={gapIdx}
        onClick={e => selectGap(gapIdx, e)}
        onDoubleClick={e => { e.stopPropagation(); setEditingGap(gapIdx) }}
      >
        <span className="spine-line" aria-hidden="true" />
        {editingGap === gapIdx ? (
          <div className="gap-inline-edit" onClick={e => e.stopPropagation()}>
            <NumberField
              compact
              ariaLabel={`编辑第 ${gapIdx + 1} 处间隔`}
              unit="s"
              value={toSeconds(gapUs)}
              onValue={v => {
                guard(() => update(batchEditGaps(nodes, [gapIdx], 'set', fromSeconds(v), mode)))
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
          onClick={e => { e.stopPropagation(); setInsertTargetGap(cur => cur === gapIdx ? null : gapIdx) }}
        >
          <Plus size={11} />插入
        </button>
      </div>
    )
  }

  const renderStepRow = (nextStep: Step, nodeIdx: number, editableIdx: number, dropKey?: string) => {
    const isRowSelected = selectedSet.has(nextStep.id)
    const isPlayingRow = (telemetry.state === 'playing' && telemetry.step_index === nodeIdx)
      || (phase?.kind === 'play' && phase.state === 'active' && phase.elapsed_us >= nextStep.start_us && phase.elapsed_us <= endAt(nextStep))
    const stepIssues = issuesByStep.get(nextStep.id) ?? []
    const stepMarkers = markersByStep.get(nextStep.id) ?? []
    const StepIcon = symbols[nextStep.kind]
    const isDraggingRow = Boolean(dragState?.movingSet.has(nextStep.id))
    const dropPos = dropKey && dragState?.hoverBlockKey === dropKey ? dragState.hoverPosition : undefined

    return (
      <div
        key={nextStep.id}
        data-seq-row={nodeIdx}
        data-step-id={nextStep.id}
        {...(dropKey ? { 'data-drop-target': dropKey, 'data-start-edit': editableIdx, 'data-end-edit': editableIdx } : {})}
        className={`seq-row ${rowTone(nextStep)} ${isRowSelected ? 'selected' : ''} ${isPlayingRow ? 'playing' : ''} ${stepMarkers.length > 0 ? 'marked' : ''} ${isDraggingRow ? 'dragging' : ''} ${dropPos === 'before' ? 'drop-before' : dropPos === 'after' ? 'drop-after' : ''}`}
        onClick={e => selectRow(nextStep.id, e)}
      >
        <div className="seq-left">
          <button
            type="button"
            className="drag-handle"
            aria-label={`拖动排序 ${nextStep.label}`}
            title={isRowSelected && selected.length > 1 ? `按住拖动已选 ${selected.length} 个步骤` : '按住上下拖动调整顺序，将携带时长与间隔重算时刻'}
            onPointerDown={e => {
              e.preventDefault()
              e.stopPropagation()
              const dragMultiple = isRowSelected && selected.length > 1
              const movingIds = dragMultiple ? editableSteps.filter(n => selectedSet.has(n.id)).map(n => n.id) : [nextStep.id]
              if (!dragMultiple) {
                setSelected([nextStep.id])
                lastRowRef.current = nextStep.id
              }
              setDragState({
                movingIds,
                movingSet: new Set(movingIds),
                originGroupId: dragMultiple ? undefined : nextStep.group_id,
                isWholeGroup: false,
                label: dragMultiple ? `已选 ${movingIds.length} 个步骤` : nextStep.label,
                dropEditableIdx: editableIdx,
                pointerX: e.clientX,
                pointerY: e.clientY,
              })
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
          <code className="seq-num">{String(nodeIdx).padStart(2, '0')}</code>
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
              {supportsRapidTap(nextStep, project.keymap) && (
                <RapidTapPad
                  compact
                  rapidTap={nextStep.rapid_tap}
                  durationUs={nextStep.duration_us}
                  label={`设置 ${nextStep.label} 的速点`}
                  onChange={rapid_tap => guard(() => update(
                    nodes.map(n => n.id === nextStep.id ? { ...n, rapid_tap } : n),
                  ))}
                  onExpandDuration={dur => guard(() => update(editTime(nodes, nodeIdx, 'duration', dur, mode)))}
                />
              )}
              {stepIssues.some(iss => iss.severity === 'error') && (
                <span className="row-flag err" title={stepIssues.map(x => x.title).join('；')}><ShieldAlert size={12} /></span>
              )}
              {!stepIssues.some(iss => iss.severity === 'error') && stepIssues.length > 0 && (
                <span className="row-flag warn" title={stepIssues.map(x => x.title).join('；')}><AlertTriangle size={12} /></span>
              )}
              {stepMarkers.length > 0 && (
                <span className="row-flag mark" title={stepMarkers.map(x => `问题点 #${x.order} @ ${seconds(x.marker.at_us)} s${x.marker.note ? `：${x.marker.note}` : ''}`).join('；')}>
                  <Flag size={11} />
                  {stepMarkers.length > 1 ? `×${stepMarkers.length}` : `${seconds(stepMarkers[0].marker.at_us)}s`}
                </span>
              )}
            </div>
            <small>
              {isMovement(nextStep) ? '移动' : kinds[nextStep.kind]}
              {nextStep.weapon != null ? ` · ${project.build.weapons[nextStep.weapon]}` : ''}
              {nextStep.rapid_tap ? ` · 速点 ${rapidTapCount(nextStep.duration_us, nextStep.rapid_tap)} 次 (${Math.round(nextStep.rapid_tap.interval_us / 1000)}ms)` : ''}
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
              onValue={val => guard(() => update(editTime(nodes, nodeIdx, 'duration', fromSeconds(val), mode)))}
            />
          ) : (
            <code className="seq-loop-dur">{seconds(nextStep.duration_us)} s</code>
          )}
        </div>

        <div className="seq-actions" onClick={e => e.stopPropagation()}>
          <IconButton label={`上移 ${nextStep.label}`} disabled={nodeIdx <= 1}
            onClick={() => guard(() => {
              const res = moveSelection(nodes, groups, [nextStep.id], 'up')
              update(res.nodes, res.groups)
            })}><ArrowUp size={13} /></IconButton>
          <IconButton label={`下移 ${nextStep.label}`} disabled={nodeIdx >= nodes.length - 2}
            onClick={() => guard(() => {
              const res = moveSelection(nodes, groups, [nextStep.id], 'down')
              update(res.nodes, res.groups)
            })}><ArrowDown size={13} /></IconButton>
          <IconButton label={`删除 ${nextStep.label}`}
            onClick={() => guard(() => update(removeNodes(nodes, [nextStep.id])))}><Trash2 size={13} /></IconButton>
        </div>
      </div>
    )
  }

  return <>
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
            <div className="tracks" style={{ height: timelineLayout.lanes * 26 + (groups.length ? 28 : 10) }}>
              {timelineTicks.map(t => <i key={t} style={{ left: (100 * t) + '%' }} />)}
              {sequenceBlocks.map(block => {
                if (block.kind !== 'group') return null
                const gStart = block.items[0].node.start_us
                const gEnd = Math.max(...block.items.map(it => endAt(it.node)))
                const leftPct = 100 * gStart / (duration || 1)
                const widthPct = Math.max(0.8, 100 * (gEnd - gStart) / (duration || 1))
                return (
                  <button
                    key={block.key}
                    type="button"
                    className={`timeline-group-band group-color-${block.group.color ?? 'azure'}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${block.group.name} (${block.items.length} 步)`}
                    onClick={() => {
                      setSelected(block.items.map(it => it.node.id))
                      setSelectedGaps([])
                      listRef.current?.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(block.group.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                    }}
                  >
                    <span>{block.group.name}</span>
                  </button>
                )
              })}
              {timelineLayout.placed.map(({ node: n, lane }) => {
                const laneTop = lane * 26 + (groups.length ? 24 : 5)
                const leftPct = 100 * n.start_us / (duration || 1)
                const widthPct = 100 * n.duration_us / (duration || 1)
                const animPct = (n.animation_us ?? 0) > n.duration_us ? 100 * (n.animation_us ?? 0) / (duration || 1) : 0
                return <div key={n.id}>
                  {animPct > 0 && <span className={`timeline-anim ${rowTone(n)}`} style={{ left: `${leftPct}%`, width: `${animPct}%`, top: laneTop }} />}
                  <button
                    type="button"
                    className={`timeline-block ${rowTone(n)} ${n.rapid_tap ? 'rapid-block' : ''} ${selectedSet.has(n.id) ? 'active' : ''}`}
                    onClick={e => selectRow(n.id, e)}
                    title={`${n.label} · ${seconds(n.start_us)} s · 时长 ${seconds(n.duration_us)} s${n.rapid_tap ? ` · 速点 ×${rapidTapCount(n.duration_us, n.rapid_tap)} (${Math.round(n.rapid_tap.interval_us / 1000)}ms)` : ''}${n.animation_us ? ` · 动画 ${seconds(n.animation_us)} s` : ''}`}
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

    <div className={`editor ${showLib ? '' : 'hide-lib'} ${showInspector ? '' : 'hide-insp'}`}>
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
          {groups.length > 0 && <Button onClick={toggleAllGroups}>{allCollapsed ? '全部展开' : '全部折叠'}</Button>}
          {(selected.length > 0 || selectedGaps.length > 0) && <Button onClick={() => { setSelected([]); setSelectedGaps([]) }}>清空</Button>}
          <i className="v-divider" />
          <IconButton label="设为连招组 (Ctrl+G)" onClick={() => guard(groupSelected)} disabled={!selected.length}><Layers size={15} /></IconButton>
          <IconButton label="取消组合 (Ctrl+Shift+G)" onClick={() => guard(ungroupSelected)} disabled={!hasGroupedSelected}><Ungroup size={15} /></IconButton>
          <i className="v-divider" />
          <IconButton label="撤销" disabled={!canUndo} onClick={undo}><RotateCcw size={15} /></IconButton>
          <IconButton label="重做" disabled={!canRedo} onClick={redo}><RotateCw size={15} /></IconButton>
          <IconButton label="复制所选行" onClick={copySelected} disabled={!selected.length}><Copy size={15} /></IconButton>
          <IconButton label="粘贴" onClick={() => guard(pasteClipboard)}><Clipboard size={15} /></IconButton>
          <IconButton label="删除所选行" onClick={() => guard(removeSelected)} disabled={!selected.length}><Trash2 size={15} /></IconButton>
          <i className="v-divider" />
          <Button accent={showLib} onClick={() => setShowLib(v => !v)}>招式库</Button>
          <Button accent={showInspector} onClick={() => setShowInspector(v => !v)}>检查器</Button>
        </div>

        <div className="sequence-header" aria-hidden="true">
          <span>排序 / 选</span>
          <span>操作与同时方向</span>
          <span className="col-right">触发时刻</span>
          <span className="col-right">按下时长</span>
          <span className="col-right">调整</span>
        </div>

        <div className="sequence-scroll" ref={listRef} data-testid="sequence-table">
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
                    <RapidTapPad
                      compact
                      rapidTap={batchRapidTap}
                      label="批量设置速点"
                      onChange={rapidTap => guard(() => {
                        update(batchEditRows(nodes, selected, { rapidTap: rapidTap ?? null }, mode, project.keymap))
                      })}
                    />
                    <Button icon={<Layers size={13} />} onClick={() => guard(groupSelected)}>设为连招组</Button>
                    {hasGroupedSelected && (
                      <Button icon={<Ungroup size={13} />} onClick={() => guard(ungroupSelected)}>取消组合</Button>
                    )}
                    <IconButton label="上移所选步骤" onClick={() => guard(() => {
                      const res = moveSelection(nodes, groups, selected, 'up')
                      update(res.nodes, res.groups)
                    })}><ArrowUp size={14} /></IconButton>
                    <IconButton label="下移所选步骤" onClick={() => guard(() => {
                      const res = moveSelection(nodes, groups, selected, 'down')
                      update(res.nodes, res.groups)
                    })}><ArrowDown size={14} /></IconButton>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="seq-anchor">
            <span className="seq-anchor-dot start"><Play size={11} /></span>
            <b>起手 · {project.build.weapons[project.rotation.starting_weapon]}</b>
            <span className="spacer" />
            <code>0.000 s</code>
          </div>

          {sequenceBlocks.map((block, bIdx) => {
            const beforeGapIdx = block.kind === 'step' ? block.nodeIdx - 1 : block.startNodeIdx - 1
            if (block.kind === 'step') {
              return <div key={block.key}>
                {renderGap(beforeGapIdx)}
                {renderStepRow(block.node, block.nodeIdx, block.editableIdx, block.key)}
              </div>
            }
            const { group, items } = block
            const color = group.color ?? 'azure'
            const groupStartUs = items[0].node.start_us
            const groupEndUs = Math.max(...items.map(it => endAt(it.node)))
            const groupSpanUs = Math.max(0, groupEndUs - groupStartUs)
            const isGroupSelected = items.every(it => selectedSet.has(it.node.id)) && picked.length === items.length
            const isGroupDragging = Boolean(dragState && items.every(it => dragState.movingSet.has(it.node.id)))
            const canDropOnWrapper = Boolean(dragState && (dragState.isWholeGroup || dragState.movingIds.length > 1 || dragState.originGroupId !== group.id || group.collapsed))
            const dropPos = canDropOnWrapper && dragState?.hoverBlockKey === block.key ? dragState.hoverPosition : undefined
            const groupErrors = items.reduce((n, it) => n + (issuesByStep.get(it.node.id)?.filter(x => x.severity === 'error').length ?? 0), 0)
            const groupWarns = items.reduce((n, it) => n + (issuesByStep.get(it.node.id)?.filter(x => x.severity === 'warn').length ?? 0), 0)
            const groupMarkers = items.reduce((n, it) => n + (markersByStep.get(it.node.id)?.length ?? 0), 0)
            const isPlayingGroup = items.some((it) => (
              (telemetry.state === 'playing' && telemetry.step_index === it.nodeIdx)
              || (phase?.kind === 'play' && phase.state === 'active' && phase.elapsed_us >= it.node.start_us && phase.elapsed_us <= endAt(it.node))
            ))

            return <div key={block.key}>
              {renderGap(beforeGapIdx)}
              <div
                data-group-id={group.id}
                {...(canDropOnWrapper ? { 'data-drop-target': block.key, 'data-start-edit': block.startEditableIdx, 'data-end-edit': block.endEditableIdx } : {})}
                className={`seq-group group-color-${color} ${group.collapsed ? 'collapsed' : ''} ${isGroupSelected ? 'selected' : ''} ${isPlayingGroup ? 'playing' : ''} ${isGroupDragging ? 'dragging' : ''} ${dropPos === 'before' ? 'drop-before' : dropPos === 'after' ? 'drop-after' : ''}`}
              >
                <div
                  className="seq-group-head"
                  onClick={() => {
                    setSelectedGaps([])
                    setInsertTargetGap(null)
                    setSelected(items.map(it => it.node.id))
                    lastRowRef.current = items.at(-1)?.node.id ?? null
                  }}
                >
                  <button
                    type="button"
                    className="drag-handle"
                    aria-label={`拖动连招组 ${group.name}`}
                    title="按住拖动整组调整顺序"
                    onPointerDown={e => {
                      e.preventDefault()
                      e.stopPropagation()
                      const movingIds = items.map(it => it.node.id)
                      setSelected(movingIds)
                      setDragState({
                        movingIds,
                        movingSet: new Set(movingIds),
                        originGroupId: group.id,
                        isWholeGroup: true,
                        label: `连招组「${group.name}」· ${items.length} 步`,
                        dropEditableIdx: block.startEditableIdx,
                        pointerX: e.clientX,
                        pointerY: e.clientY,
                      })
                    }}
                    onClick={e => e.stopPropagation()}
                  >
                    <GripVertical size={14} />
                  </button>
                  <button
                    type="button"
                    className="group-collapse-btn"
                    aria-label={group.collapsed ? `展开 ${group.name}` : `折叠 ${group.name}`}
                    onClick={e => {
                      e.stopPropagation()
                      commit({ ...project, rotation: { ...project.rotation, groups: updateGroup(groups, group.id, { collapsed: !group.collapsed }) } })
                    }}
                  >
                    {group.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <span className="group-badge"><Layers size={12} /></span>
                  {editingGroupId === group.id ? (
                    <input
                      className="group-name-input"
                      autoFocus
                      defaultValue={group.name}
                      onClick={e => e.stopPropagation()}
                      onBlur={e => {
                        const v = e.target.value.trim()
                        if (v && v !== group.name) {
                          commit({ ...project, rotation: { ...project.rotation, groups: updateGroup(groups, group.id, { name: v }) } })
                        }
                        setEditingGroupId(null)
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') { e.stopPropagation(); setEditingGroupId(null) }
                      }}
                    />
                  ) : (
                    <strong className="group-name" title="双击重命名连招组" onDoubleClick={e => { e.stopPropagation(); setEditingGroupId(group.id) }}>
                      {group.name}
                    </strong>
                  )}
                  <code className="group-meta">{items.length} 步 · {seconds(groupStartUs)}–{seconds(groupEndUs)} s · 净长 {seconds(groupSpanUs)} s</code>
                  {group.collapsed && groupErrors > 0 && <span className="row-flag err" title={`${groupErrors} 项冲突`}><ShieldAlert size={12} /></span>}
                  {group.collapsed && !groupErrors && groupWarns > 0 && <span className="row-flag warn" title={`${groupWarns} 项提示`}><AlertTriangle size={12} /></span>}
                  {group.collapsed && groupMarkers > 0 && <span className="row-flag mark"><Flag size={11} />×{groupMarkers}</span>}
                  <span className="spacer" />
                  <div className="group-actions" onClick={e => e.stopPropagation()}>
                    <IconButton label={`上移连招组 ${group.name}`} disabled={bIdx === 0} onClick={() => guard(() => {
                      const res = moveGroup(nodes, groups, group.id, 'up')
                      update(res.nodes, res.groups)
                    })}><ArrowUp size={13} /></IconButton>
                    <IconButton label={`下移连招组 ${group.name}`} disabled={bIdx === sequenceBlocks.length - 1} onClick={() => guard(() => {
                      const res = moveGroup(nodes, groups, group.id, 'down')
                      update(res.nodes, res.groups)
                    })}><ArrowDown size={13} /></IconButton>
                    <IconButton label={`复制连招组 ${group.name}`} onClick={() => guard(() => {
                      const res = duplicateGroup(nodes, groups, group.id)
                      update(res.nodes, res.groups)
                      setSelected(res.newStepIds)
                    })}><Copy size={13} /></IconButton>
                    <IconButton label={`取消组合 ${group.name}`} onClick={() => guard(() => {
                      const res = ungroupSteps(nodes, groups, [group.id])
                      update(res.nodes, res.groups)
                    })}><Ungroup size={13} /></IconButton>
                    <IconButton label={`删除连招组 ${group.name}`} onClick={() => guard(() => {
                      update(removeNodes(nodes, items.map(it => it.node.id)))
                      setSelected([])
                    })}><Trash2 size={13} /></IconButton>
                  </div>
                </div>
                {group.collapsed ? (
                  <div className="seq-group-preview">
                    {items.slice(0, 6).map(it => (
                      <span key={it.node.id} className={`seq-group-chip ${rowTone(it.node)}`}>{it.node.label}</span>
                    ))}
                    {items.length > 6 && <span className="seq-group-chip more">+{items.length - 6}</span>}
                  </div>
                ) : (
                  <div className="seq-group-body">
                    {items.map((it, idx) => <div key={it.node.id}>
                      {idx > 0 && renderGap(it.nodeIdx - 1)}
                      {renderStepRow(it.node, it.nodeIdx, it.editableIdx, !canDropOnWrapper ? `step-${it.node.id}` : undefined)}
                    </div>)}
                  </div>
                )}
              </div>
            </div>
          })}

          {renderGap(nodes.length - 2)}

          <div className="seq-anchor end">
            <span className="seq-anchor-dot end"><Crosshair size={11} /></span>
            <b>轴结束</b>
            <span className="spacer" />
            <code>{seconds(duration)} s</code>
          </div>
        </div>

        {dragState && (
          <div className="drag-ghost-pill" style={{ left: dragState.pointerX + 14, top: dragState.pointerY + 12 }}>
            <GripVertical size={13} />
            <span>{dragState.label}</span>
          </div>
        )}
      </section>

      <aside className="panel inspector">
        <div className="panel-title">
          <Scissors size={15} />
          <h2>{selectedGaps.length > 0 ? '间隔详情' : activeGroup ? '连招组参数' : picked.length > 1 ? '批量参数' : current ? '操作参数' : '健康诊断'}</h2>
          <span className="spacer" />
          {current && !activeGroup && picked.length <= 1 && <span className="sub-count">{currentIndex} / {editableSteps.length}</span>}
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
        ) : activeGroup ? (
          <div className="inspector-scroll">
            <div className="inspector-section">
              <Field label="连招组名称">
                <input
                  value={activeGroup.name}
                  onChange={e => commit({
                    ...project,
                    rotation: { ...project.rotation, groups: updateGroup(groups, activeGroup.id, { name: e.target.value }) },
                  })}
                />
              </Field>
              <FieldGroup label="阶段标识色">
                <div className="group-color-swatches">
                  {GROUP_COLORS.map(c => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`颜色 ${GROUP_COLOR_LABELS[c]}`}
                      className={`group-swatch group-color-${c} ${(activeGroup.color ?? 'azure') === c ? 'on' : ''}`}
                      onClick={() => commit({
                        ...project,
                        rotation: { ...project.rotation, groups: updateGroup(groups, activeGroup.id, { color: c }) },
                      })}
                    />
                  ))}
                </div>
              </FieldGroup>
              <p className="muted" style={{ marginBottom: 8 }}>
                共 {picked.length} 步 · {seconds(picked[0].start_us)}–{seconds(Math.max(...picked.map(endAt)))} s
              </p>
              <div className="row">
                <Button onClick={() => commit({
                  ...project,
                  rotation: { ...project.rotation, groups: updateGroup(groups, activeGroup.id, { collapsed: !activeGroup.collapsed }) },
                })}>{activeGroup.collapsed ? '展开分组' : '折叠分组'}</Button>
                <Button icon={<Copy size={13} />} onClick={() => guard(() => {
                  const res = duplicateGroup(nodes, groups, activeGroup.id)
                  update(res.nodes, res.groups)
                  setSelected(res.newStepIds)
                })}>复制整组</Button>
                <Button icon={<Ungroup size={13} />} onClick={() => guard(() => {
                  const res = ungroupSteps(nodes, groups, [activeGroup.id])
                  update(res.nodes, res.groups)
                })}>取消组合</Button>
                <Button danger icon={<Trash2 size={13} />} onClick={() => guard(() => {
                  update(removeNodes(nodes, picked.map(n => n.id)))
                  setSelected([])
                })}>删除整组</Button>
              </div>
            </div>
            {editModeSelector}
            <BatchInspector nodes={picked} keymap={project.keymap} mode={mode} batchRapidTap={batchRapidTap}
              onApply={(patch) => guard(() => update(batchEditRows(nodes, selected, patch, mode, project.keymap)))} />
          </div>
        ) : picked.length > 1 ? (
          <div className="inspector-scroll">
            <div className="between" style={{ marginBottom: 8 }}>
              <h3>已选择 {picked.length} 个操作行</h3>
              <Button accent icon={<Layers size={13} />} onClick={() => guard(groupSelected)}>设为连招组</Button>
            </div>
            {editModeSelector}
            <BatchInspector nodes={picked} keymap={project.keymap} mode={mode} batchRapidTap={batchRapidTap}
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
                    <select
                      value={current.action}
                      onChange={e => {
                        const act = e.target.value
                        const trigger = project.keymap.bindings[act]?.at(-1)
                        setNode(n => ({ ...n, action: act, rapid_tap: trigger?.startsWith('Wheel') ? undefined : n.rapid_tap }))
                      }}
                    >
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
                {supportsRapidTap(current, project.keymap) && (
                  <FieldGroup label="按下方式（长按 / 速点容错）">
                    <RapidTapPad
                      key={current.id}
                      inline
                      rapidTap={current.rapid_tap}
                      durationUs={current.duration_us}
                      onChange={rapid_tap => setNode(n => ({ ...n, rapid_tap }))}
                      onExpandDuration={dur => guard(() => update(editTime(nodes, currentIndex, 'duration', dur, mode)))}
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
                    <NumberField label={current.kind === 'wait' ? '等待时长' : current.rapid_tap ? '速点窗口时长' : '按住时长'} unit="s" value={toSeconds(current.duration_us)} min={0}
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
              <IconButton label="前移操作" disabled={currentIndex < 2} onClick={() => guard(() => {
                const res = moveSelection(nodes, groups, [current.id], 'up')
                update(res.nodes, res.groups)
              })}><ArrowUp size={16} /></IconButton>
              <IconButton label="后移操作" disabled={currentIndex >= nodes.length - 2} onClick={() => guard(() => {
                const res = moveSelection(nodes, groups, [current.id], 'down')
                update(res.nodes, res.groups)
              })}><ArrowDown size={16} /></IconButton>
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
  </>
}

function BatchInspector({ nodes, keymap, mode, batchRapidTap, onApply }: {
  nodes: Step[]; keymap: Project['keymap']; mode: Mode; batchRapidTap?: Step['rapid_tap']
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
    <FieldGroup label="批量速点容错">
      <RapidTapPad rapidTap={batchRapidTap} label="批量设置速点" onChange={rapidTap => onApply({ rapidTap: rapidTap ?? null })} />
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
      <div className="between">
        <b>{n.label}</b>
        {supportsRapidTap(n, { name: '', bindings: keys, extra: [] }) && (
          <RapidTapPad
            compact
            rapidTap={n.rapid_tap}
            durationUs={n.duration_us}
            label={`设置循环内 ${n.label} 的速点`}
            onChange={rapid_tap => change(i, { ...n, rapid_tap })}
          />
        )}
        <IconButton label="移除片段节点" disabled={body.length < 2} onClick={() => apply(body.filter(s => s.id !== n.id))}><Trash2 size={13} /></IconButton>
      </div>
      {n.kind === 'action' && <select aria-label="片段动作" value={n.action} onChange={e => {
        const act = e.target.value
        const trigger = keys[act]?.at(-1)
        change(i, { ...n, action: act, label: common[act] ?? act, rapid_tap: trigger?.startsWith('Wheel') ? undefined : n.rapid_tap })
      }}>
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
            ...n, action: undefined, recorded_chord: undefined, literal_input: true, rapid_tap: undefined,
            start_us: n.start_us + min, duration_us: max - min, atoms: atoms.map(a => ({ ...a, at_us: a.at_us - min })),
          })
        }} />}
    </div>)}
    <div className="row">
      <Button icon={<Plus size={14} />} onClick={() => apply([...body, { ...step('action', '轻击', Math.max(0, ...body.map(endAt)) + DEFAULT_GAP_US, DEFAULT_PRESS_US), action: 'light' }])}>动作</Button>
      <Button icon={<Plus size={14} />} onClick={() => apply([...body, step('wait', '等待', Math.max(0, ...body.map(endAt)), 300_000)])}>等待</Button>
    </div>
  </div>
}
