import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BaseEdge, Handle, Position, ReactFlow, getBezierPath, useUpdateNodeInternals,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnEdgesChange, type OnNodesChange } from '@xyflow/react'
import { ArrowDown, ArrowRight, ArrowUp, ChevronsRight, Clipboard, Clock3, Copy, Crosshair, Hourglass, Keyboard,
  MousePointer2, Play, Plus, Repeat2, RotateCcw, RotateCw, Scissors, Search, Swords, Trash2, Unlink2, X, Zap } from 'lucide-react'
import type { Atom, Kind, Phase, Project, Step } from './types'
import { canBatch, connectNodes, disconnect, duplicate, editBatch, editTime, endAt, gapAfter, insert, moveFragment, fromSeconds, toSeconds,
  removeNodes, reorder, seconds, setAtoms, setLoop, step, withNodes, type Mode, type TimingBatch } from './timing'
import { chordLabel, common, keyCode } from './keys'
import { Button, Empty, Field, IconButton, NumberField } from './ui'
import type { Guard } from './ipc'
import { useSavedState } from './workspace'

type CanvasData = { step: Step; index: number; detail: string; enter: Position; exit: Position; glowing: boolean }
type FlowStep = Node<CanvasData, 'step'>
const symbols = { start: Play, action: Zap, wait: Hourglass, combo: Keyboard, loop: Repeat2, end: Crosshair }
const kinds: Record<Kind, string> = { start: '开始', action: '动作', wait: '等待', combo: '组合输入', loop: '有限循环', end: '结束' }
const isMovement = (n: Step) => n.action?.startsWith('move_') || n.atoms?.[0]?.op === 'move'
const nodeTone = (n: Step) => isMovement(n) ? 'node-movement' : 'node-' + n.kind

function CanvasNode({ id, data, selected }: NodeProps<FlowStep>) {
  const { step: n, index, detail, enter, exit, glowing } = data
  const Icon = symbols[n.kind]
  const update = useUpdateNodeInternals()
  useEffect(() => { update(id) }, [id, enter, exit, update])
  return <div className={`canvas-node ${nodeTone(n)} ${selected ? 'selected' : ''} ${glowing ? 'glowing' : ''}`}>
    {n.kind !== 'start' && <Handle type="target" position={enter} />}
    <div className="node-meta"><span><Icon size={13} />{isMovement(n) ? '移动' : kinds[n.kind]}</span><code>{String(index + 1).padStart(2, '0')}</code></div>
    <div className="node-title" title={n.label}>{n.label}</div>
    <div className="node-foot">
      <code>{seconds(n.start_us)} <small>s</small></code>
      <div className="node-tags">
        {n.kind === 'action' && n.duration_us > 0 && <span className="node-dur">{seconds(n.duration_us)}s</span>}
        {(n.animation_us ?? 0) > n.duration_us && <span className="node-anim" title={`动画占用 ${seconds(n.animation_us ?? 0)} s`}>占{seconds(n.animation_us ?? 0)}s</span>}
        {detail && <span className="node-detail" title={detail}>{detail}</span>}
      </div>
    </div>
    {n.kind !== 'end' && <Handle type="source" position={exit} />}
  </div>
}
function AxisEdge(props: EdgeProps) {
  const path = getBezierPath(props)[0]
  const overlap = Boolean((props.data as { overlap?: boolean } | undefined)?.overlap)
  const stroke = props.selected ? 'var(--green)' : overlap ? 'var(--danger)' : 'var(--path)'
  const marker = props.selected ? 'url(#selected-arrow)' : overlap ? 'url(#overlap-arrow)' : 'url(#flow-arrow)'
  return <BaseEdge id={props.id} path={path} interactionWidth={20}
    style={{ stroke, strokeWidth: props.selected ? 2.8 : overlap ? 1.85 : 1.45, strokeDasharray: overlap && !props.selected ? '5 3' : undefined }}
    markerEnd={marker} />
}
const nodeTypes = { step: CanvasNode }
const edgeTypes = { axis: AxisEdge }
interface Props {
  project: Project; commit: (project: Project) => void; guard: Guard
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; phase: Phase | null
}
export function Editor({ project, commit, guard, undo, redo, canUndo, canRedo, phase }: Props) {
  const { nodes } = project.rotation
  const [selected, setSelected] = useState<string[]>(() => nodes.some(n => n.id === 'charge') ? ['charge'] : [])
  const [selectedEdges, setSelectedEdges] = useState<string[]>([])
  const [mode, setMode] = useSavedState<Mode>('timing-mode', 'push')
  const [weapon, setWeapon] = useSavedState(`library-weapon:${project.id}`, project.rotation.starting_weapon)
  const [filter, setFilter] = useSavedState(`library-filter:${project.id}`, '')
  const [canvasWidth, setCanvasWidth] = useState(600)
  const [offset, setOffset] = useSavedState(`offset-seconds:${project.id}`, 0)
  const [timelineZoom, setTimelineZoom] = useState<1 | 2 | 4>(1)
  const area = useRef<HTMLDivElement>(null)
  const clipboard = useRef<Step[]>([])
  const current = nodes.find(n => n.id === selected.at(-1))
  const nodeChord = (n: Step) => n.kind === 'action' || n.recorded_chord?.length
    ? chordLabel(project.keymap.bindings[n.action ?? '']) : undefined
  const index = nodes.findIndex(n => n === current)
  const positions = useMemo(() => {
    const columns = Math.max(1, Math.floor((canvasWidth - 32) / 194))
    return Object.fromEntries(nodes.map((n, i) => {
      const row = Math.floor(i / columns)
      const column = row % 2 ? columns - 1 - i % columns : i % columns
      return [n.id, { x: 24 + column * 194, y: 24 + row * 130 }]
    }))
  }, [nodes, canvasWidth])
  const canvasHeight = Math.max(280, ...Object.values(positions).map(p => p.y + 110))
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCanvasWidth(entry.contentRect.width))
    if (area.current) observer.observe(area.current)
    return () => observer.disconnect()
  }, [])
  const duration = nodes.at(-1)?.start_us ?? 0
  const update = (list: Step[]) => commit(withNodes(project, list))
  const nodeById = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])
  const edges: Edge[] = nodes.filter(n => n.next).map(n => {
    const id = n.id + '/' + n.next
    const targetNode = nodeById.get(n.next!)
    const overlap = !!(targetNode && n.kind !== 'start' && targetNode.kind !== 'end' && targetNode.start_us < endAt(n))
    return { id, source: n.id, target: n.next!, type: 'axis', selected: selectedEdges.includes(id), data: { overlap } }
  })
  const overlapCount = edges.filter(e => (e.data as { overlap?: boolean } | undefined)?.overlap).length
  const gaps = nodes.length - 1 - edges.length
  const picked = nodes.filter(node => selected.includes(node.id))
  const append = (fragment: Step[]) => {
    update(insert(nodes, selected.at(-1), fragment))
    setSelected([fragment[0].id])
  }
  const action = (key: string, label: string) => {
    const chord = project.keymap.bindings[key]
    const duration = chord?.length === 1 && chord[0].startsWith('Wheel') ? 0
      : key.startsWith('charge') || key.startsWith('move_') ? 500_000 : 60_000
    const n = step('action', label, 0, duration)
    n.action = key
    return n
  }
  const add = (kind: Kind) => {
    if (kind === 'wait') append([step(kind, '等待', 0, 500_000)])
    if (kind === 'combo') {
      const n = step(kind, '组合输入', 0, 60_000)
      n.literal_input = true
      n.atoms = [{ at_us: 0, order: 0, op: 'down', code: 'K162' }, { at_us: 0, order: 1, op: 'down', code: 'K69' },
        { at_us: 60_000, order: 2, op: 'up', code: 'K69' }, { at_us: 60_000, order: 3, op: 'up', code: 'K162' }]
      append([n])
    }
    if (kind === 'loop') {
      const picks = nodes.filter(n => selected.includes(n.id) && ['wait', 'action', 'combo'].includes(n.kind))
      const body = duplicate(picks.length ? picks : [action('light', '轻击')])
        .map(n => ({ ...n, start_us: n.start_us - (picks[0]?.start_us ?? 0) }))
      const span = Math.max(...body.map(endAt))
      const n = { ...step(kind, '循环片段', 0, span * 2 + 200_000), body, count: 2, gap_us: 200_000 }
      append([n])
    }
  }
  function remove() {
    const kept = removeNodes(nodes, selected)
    if (kept.length !== nodes.length) { update(kept); setSelected([]) }
  }
  function removeConnections() {
    const sources = edges.filter(edge => edge.selected).map(edge => edge.source)
    if (sources.length) update(disconnect(nodes, sources))
    setSelectedEdges([])
  }
  function copy() { clipboard.current = nodes.filter(n => selected.includes(n.id) && !['start', 'end'].includes(n.kind)) }
  function paste() { if (clipboard.current.length) append(duplicate(clipboard.current)) }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable],dialog,.overlay,.operation-bar')) return
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 'z': e.preventDefault(); if (e.shiftKey) redo(); else undo(); break
          case 'y': e.preventDefault(); redo(); break
          case 'c': copy(); break
          case 'v': e.preventDefault(); guard(paste); break
        }
      }
      if (e.key === 'Delete') {
        e.preventDefault()
        guard(edges.some(edge => edge.selected) ? removeConnections : remove)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  const flowData: FlowStep[] = nodes.map((n, i) => {
    const p = positions[n.id]
    const before = positions[nodes[i - 1]?.id]
    const after = positions[nodes[i + 1]?.id]
    const port = (q: typeof p | undefined, defaults: Position) => {
      if (!q) return defaults
      return Math.abs(q.x - p.x) > 50 ? (q.x > p.x ? Position.Right : Position.Left)
        : (q.y > p.y ? Position.Bottom : Position.Top)
    }
    return { id: n.id, type: 'step', position: p, selected: selected.includes(n.id), data: {
      step: n, index: i, enter: port(before, Position.Left), exit: port(after, Position.Right),
      detail: [nodeChord(n), n.weapon != null ? project.build.weapons[n.weapon] : undefined].filter(Boolean).join(' · ')
        || (n.kind === 'loop' ? `×${n.count}` : n.duration_us ? `${seconds(n.duration_us)} s` : ''),
      glowing: phase?.kind === 'play' && phase.state === 'active' && phase.elapsed_us >= n.start_us && phase.elapsed_us <= endAt(n),
    } }
  })
  const onEdgesChange: OnEdgesChange<Edge> = useCallback(changes => {
    const selections = changes.filter(change => change.type === 'select')
    if (selections.length) setSelectedEdges(old => {
      const ids = new Set(old)
      for (const change of selections) {
        if (change.selected) ids.add(change.id)
        else ids.delete(change.id)
      }
      return [...ids]
    })
  }, [])
  const onNodesChange: OnNodesChange<FlowStep> = useCallback(changes => {
    for (const c of changes) {
      if (c.type === 'select') setSelected(old => c.selected ? [...old.filter(id => id !== c.id), c.id] : old.filter(id => id !== c.id))
    }
  }, [])
  const labels = project.build.labels[weapon]
  const catalog = ['special', 'skill', 'charge', 'charge_light', 'light', 'heavy', 'follow', 'alt_follow', 'heavy_follow',
    'switch', 'switch_scroll', 'move_forward', 'move_left', 'move_back', 'move_right', 'dodge', 'jump', 'crouch', 'stroll',
    'parry', 'guard', 'lock_target', 'bow', 'art1', 'art2', 'art3', 'art4', ...Object.keys(labels).filter(k => !(k in common))]
  const aCatalog = catalog.filter(k => k in project.keymap.bindings && (labels[k] || !['charge_light', 'alt_follow', 'heavy_follow'].includes(k)) &&
    `${labels[k] ?? ''} ${common[k] ?? k}`.toLowerCase().includes(filter.trim().toLowerCase()))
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
  const editMode = <><div className="rule-label">时间编辑方式</div>
    <div className="segment"><button type="button" className={mode === 'push' ? 'on' : ''} onClick={() => setMode('push')}>推动后续节点</button>
      <button type="button" className={mode === 'lock' ? 'on' : ''} onClick={() => setMode('lock')}>锁定后续时刻</button></div>
    <div className="mode-hint">{mode === 'push' ? '[A]─[B] → [A──]─[B] 整体顺移后续时刻' : '[A]─[B] → [A──][B] 保持后续时刻不变'}</div></>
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
  return <>
    <div className="editor">
      <aside className="panel library">
        <div className="panel-title"><Swords size={15} /><h2>技能与片段</h2><span className="spacer" /><kbd>{project.build.name}</kbd></div>
        <div className="weapons">{project.build.weapons.map((name, i) => <button type="button" key={i} onClick={() => setWeapon(i)} className={weapon === i ? 'on' : ''}>{name}</button>)}</div>
        <div className="library-filter">
          <Search size={13} className="filter-icon" />
          <input aria-label="筛选技能" placeholder="筛选技能" value={filter} onChange={e => setFilter(e.target.value)} />
          {filter && <button type="button" className="filter-clear" aria-label="清空筛选" onClick={() => setFilter('')}><X size={12} /></button>}
        </div>
        <div className="skill-list">
          {skillGroups.map(group => <div key={group.name} className="skill-group">
            <div className="skill-group-title">{group.name}</div>
            {group.items.map(k => <button type="button" key={k} onClick={() => guard(() => append([action(k, labels[k] ?? common[k] ?? k)]))}>
              <span className={'skill-icon ' + (k.startsWith('switch') || k.startsWith('move_') ? 'green' : '')}>
                {k.startsWith('switch') ? <ChevronsRight size={14} /> : k.startsWith('move_') ? <ArrowRight size={13} /> : k.startsWith('charge') ? <Clock3 size={13} /> : <Zap size={13} />}</span>
              <span className="skill-name"><b>{labels[k] ?? common[k] ?? k}</b><small>{labels[k] ? (common[k] ?? k) : chordLabel(project.keymap.bindings[k])}</small></span>
              {labels[k] && <kbd>{chordLabel(project.keymap.bindings[k])}</kbd>}<Plus className="add-skill" size={13} />
            </button>)}
          </div>)}
          {!aCatalog.length && <Empty>没有匹配的技能</Empty>}
        </div>
        <div className="fragments"><h3>片段</h3>
          <Button icon={<Hourglass size={14} />} onClick={() => guard(() => add('wait'))}>等待</Button>
          <Button icon={<Keyboard size={14} />} onClick={() => guard(() => add('combo'))}>组合输入</Button>
          <Button icon={<Repeat2 size={14} />} onClick={() => guard(() => add('loop'))}>有限循环</Button>
        </div>
      </aside>
      <section className="panel canvas-panel">
        <div className="panel-title canvas-tools"><MousePointer2 size={15} /><h2>节点画布</h2><span className="sub-count">{nodes.length} 个节点</span>
          {gaps > 0 && <span className="wiring-state">{gaps} 处待连接</span>}
          {overlapCount > 0 && <span className="overlap-state">{overlapCount} 处重叠</span>}<span className="spacer" />
          <IconButton label="撤销" disabled={!canUndo} onClick={undo}><RotateCcw size={15} /></IconButton>
          <IconButton label="重做" disabled={!canRedo} onClick={redo}><RotateCw size={15} /></IconButton>
          <i className="v-divider" /><IconButton label="复制所选节点" onClick={copy} disabled={!selected.length}><Copy size={15} /></IconButton>
          <IconButton label="粘贴节点" onClick={() => guard(paste)}><Clipboard size={15} /></IconButton>
          <IconButton label="删除所选连线" onClick={removeConnections} disabled={!edges.some(edge => edge.selected)}><Unlink2 size={15} /></IconButton>
        </div>
        <div className="flow-area" ref={area}>
          <div className="fixed-flow" style={{ height: canvasHeight }}>
          <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><defs>
            {[['flow-arrow','var(--path)'],['selected-arrow','var(--green)'],['overlap-arrow','var(--danger)']].map(([id, stroke]) =>
              <marker key={id} id={id} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M 0 1 L 8 5 L 0 9" fill="none" stroke={stroke} strokeWidth="1.4" /></marker>)}
          </defs></svg>
          <ReactFlow<FlowStep, Edge> nodes={flowData} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            viewport={{ x: 0, y: 0, zoom: 1 }} minZoom={1} maxZoom={1}
            nodesDraggable={false} panOnDrag={false} panOnScroll={false} zoomOnScroll={false}
            zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling={false} autoPanOnNodeFocus={false}
            selectionOnDrag multiSelectionKeyCode={['Shift','Control']}
            onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onPaneClick={() => { setSelected([]); setSelectedEdges([]) }} deleteKeyCode={null} colorMode="light"
            reconnectRadius={12} onConnect={c => guard(() => update(connectNodes(nodes, c.source, c.target)))}
            onReconnect={(edge, c) => guard(() => {
              update(connectNodes(nodes, c.source, c.target, edge.target === c.target ? 'target' : 'source'))
              setSelectedEdges([c.source + '/' + c.target])
            })} proOptions={{ hideAttribution: true }}>
          </ReactFlow>
          </div>
        </div>
        {selected.length > 1 && <div className="canvas-foot"><span className="spacer" />
          <input aria-label="片段平移秒" type="number" step="0.001" value={offset} onChange={e => setOffset(e.target.valueAsNumber || 0)} />
          <Button onClick={() => guard(() => update(moveFragment(nodes, selected, fromSeconds(offset))))}>平移 s</Button>
        </div>}
      </section>
      <aside className="panel inspector">
        <div className="panel-title"><Scissors size={15} /><h2>节点参数</h2><span className="spacer" />{current && <span className="sub-count">{index + 1} / {nodes.length}</span>}</div>
        {picked.length > 1 ? <div className="inspector-scroll">
          <h3>批量设置 · {picked.length} 个节点</h3>
          {editMode}
          <BatchTiming projectId={project.id} nodes={picked} keymap={project.keymap} mode={mode}
            onApply={values => guard(() => update(editBatch(nodes, selected, values, mode, project.keymap)))}/>
        </div> : current ? <>
          <div className="inspector-scroll">
            <div className="inspector-heading"><span className={`skill-icon ${nodeTone(current)}`}>{(() => { const Icon = symbols[current.kind]; return <Icon size={18} /> })()}</span>
              <div><b>{current.label}</b><small>{isMovement(current) ? '移动' : kinds[current.kind]}{current.weapon != null && ` · ${project.build.weapons[current.weapon]}`}</small></div></div>
            <div className="inspector-section">
              <Field label="节点名称"><input value={current.label} onChange={e => setNode(n => ({ ...n, label: e.target.value }))} /></Field>
              {current.kind === 'action' && <Field label="绑定动作"><select value={current.action} onChange={e => setNode(n => ({ ...n, action: e.target.value }))}>{Object.keys(project.keymap.bindings).map(key => <option key={key} value={key}>{common[key] ?? key} · {chordLabel(project.keymap.bindings[key])}</option>)}</select></Field>}
            </div>
            <div className="inspector-section">
              {editMode}
              <div className="number-grid">
                <NumberField label="开始时刻" unit="s" value={toSeconds(current.start_us)} min={0} disabled={current.kind === 'start'}
                  onValue={n => guard(() => update(editTime(nodes, index, 'start', fromSeconds(n), mode)))} />
                {['action', 'combo', 'wait'].includes(current.kind) && <NumberField label={current.kind === 'wait' ? '等待时长' : '按住时长'} unit="s" value={toSeconds(current.duration_us)} min={0}
                  onValue={n => guard(() => update(editTime(nodes, index, 'duration', fromSeconds(n), mode)))} />}
                {['action', 'combo'].includes(current.kind) && <NumberField label="松开时刻" unit="s" value={toSeconds(endAt(current))} min={0}
                  onValue={n => guard(() => update(editTime(nodes, index, 'release', fromSeconds(n), mode)))} />}
                {current.kind !== 'end' && current.kind !== 'start' && <NumberField label={gapAfter(nodes, index) < 0 ? '动作间隔 · 重叠' : '动作间隔'} unit="s" value={toSeconds(gapAfter(nodes, index))}
                  disabled={current.kind === 'loop' && mode === 'lock'} onValue={n => guard(() => update(editTime(nodes, index, 'gap', fromSeconds(n), mode)))} />}
                {['action', 'combo'].includes(current.kind) && <NumberField label="动画占用" unit="s" value={toSeconds(current.animation_us ?? 0)} min={0}
                  onValue={n => guard(() => update(editTime(nodes, index, 'animation', fromSeconds(n), mode)))} />}
              </div>
            </div>
            {current.kind === 'combo' && <Atoms key={current.id} draftKey={`atoms-seconds:${project.id}:${current.id}`} atoms={current.atoms ?? []}
              chord={nodeChord(current)} onApply={atoms => update(setAtoms(nodes, index, atoms, mode))} />}
            {current.kind === 'loop' && <Loop projectId={project.id} node={current} keys={project.keymap.bindings}
              onApply={(body, count, gap) => guard(() => update(setLoop(nodes, index, body, count, gap, mode)))} />}
          </div>
          <div className="inspector-foot">
            <IconButton label="前移节点" disabled={index < 2 || index >= nodes.length - 1} onClick={() => guard(() => update(reorder(nodes, current.id, nodes[index - 1].id)))}><ArrowUp size={16} /></IconButton>
            <IconButton label="后移节点" disabled={index < 1 || index >= nodes.length - 2} onClick={() => guard(() => update(reorder(nodes, current.id, nodes[index + 1].id)))}><ArrowDown size={16} /></IconButton>
            <span className="spacer" /><IconButton label="删除节点" onClick={() => guard(remove)} disabled={index < 1 || index >= nodes.length - 1}><Trash2 size={15} /></IconButton>
          </div>
        </> : <div className="inspector-empty"><div className="inspector-placeholder"><MousePointer2 size={22} /></div><b>选择要编辑的节点</b><span>在画布或时间概览中选择节点，设置开始时刻、按住时长与动作间隔。</span></div>}
      </aside>
    </div>
    <section className="panel timeline">
      <div className="panel-title"><Clock3 size={15} /><h2>时间概览</h2>
        <div className="timeline-zoom" role="group" aria-label="时间轴缩放">
          {([1, 2, 4] as const).map(z => <button key={z} type="button" className={timelineZoom === z ? 'on' : ''} onClick={() => setTimelineZoom(z)}>{z}×</button>)}
        </div>
        <span className="spacer" />
        {phase?.kind === 'play' && phase.state === 'active' && <span className="live-badge">{seconds(phase.elapsed_us)} s · {phase.count} 个事件</span>}
        <span className="timeline-total">总时长 <b>{seconds(duration)}</b> <small>s</small></span>
      </div>
      <div className="timeline-scroll">
        <div className="timeline-inner" style={{ width: `${timelineZoom * 100}%` }}>
          <div className="ruler">{timelineTicks.map(t => <code key={t} style={{ left: (100 * t) + '%' }}>{(duration / 1e6 * t).toFixed(2)} s</code>)}</div>
          <div className="tracks" style={{ height: timelineLayout.lanes * 22 + 10 }}>
            {timelineTicks.map(t => <i key={t} style={{ left: (100 * t) + '%' }} />)}
            {timelineLayout.placed.map(({ node: n, lane }) => {
              const laneTop = lane * 22 + 5
              const leftPct = 100 * n.start_us / (duration || 1)
              const widthPct = 100 * n.duration_us / (duration || 1)
              const animPct = (n.animation_us ?? 0) > n.duration_us ? 100 * (n.animation_us ?? 0) / (duration || 1) : 0
              return <div key={n.id}>
                {animPct > 0 && <span className={`timeline-anim ${nodeTone(n)}`} style={{ left: `${leftPct}%`, width: `${animPct}%`, top: laneTop }} />}
                <button type="button"
                  className={`timeline-block ${nodeTone(n)} ${selected.includes(n.id) ? 'active' : ''}`}
                  onClick={() => setSelected([n.id])} title={`${n.label} · ${seconds(n.start_us)} s · 时长 ${seconds(n.duration_us)} s${n.animation_us ? ` · 动画 ${seconds(n.animation_us)} s` : ''}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%`, top: laneTop }}>{n.label}</button>
              </div>
            })}
            {phase?.kind === 'play' && phase.state === 'active' && <strong className="playhead" style={{ left: Math.min(100, 100 * phase.elapsed_us / (duration || 1)) + '%' }} />}
          </div>
        </div>
      </div>
    </section>
  </>
}

function BatchTiming({ projectId, nodes, keymap, mode, onApply }: {
  projectId: string; nodes: Step[]; keymap: Project['keymap']; mode: Mode; onApply: (changes: TimingBatch) => void
}) {
  const [values, setValues] = useSavedState(`batch-seconds:${projectId}`, { duration: '', gap: '', animation: '' })
  const fields = [['duration', '按住 / 等待时长'], ['gap', '动作间隔'], ['animation', '动画占用']] as const
  return <div className="batch-timing">
    {fields.map(([field, label]) => {
      const count = nodes.filter(n => canBatch(n, field, mode, keymap)).length
      return <Field label={`${label} · ${count} 项`} key={field}>
        <div className="number-wrap"><input type="number" step="0.001" aria-label={'批量' + label}
          disabled={!count} placeholder="留空不改" value={values[field]}
          onChange={e => setValues({ ...values, [field]: e.target.value })}/><span>s</span></div>
      </Field>
    })}
    <Button primary disabled={!Object.values(values).some(Boolean)} onClick={() => onApply(Object.fromEntries(
      fields.filter(([field]) => values[field].trim()).map(([field]) => [field, fromSeconds(values[field])]),
    ))}>应用到所选节点</Button>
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
    {chord && <small>应用原子事件后，此节点按填写的键码回放。</small>}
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
          return { at_us:fromSeconds(at), order:Number(order), op:op as Atom['op'], code:op === 'move' ? 'Move' : keyCode(code),
            repaired, value:op === 'wheel' ? Number(x) : 0, dx:op === 'move' ? Number(x) : 0, dy:op === 'move' ? Number(y) : 0 }
        })
        setError(''); onApply(next)
      } catch (e) { setError((e as Error).message) }
    }}>应用原子事件</Button>
  </div>
}

function Loop({ projectId, node, keys, onApply }: { projectId: string; node: Step; keys: Record<string, string[]>; onApply: (body: Step[], count: number, gap: number) => void }) {
  const body = node.body ?? []
  const apply = (next: Step[]) => onApply(next, node.count ?? 1, node.gap_us ?? 0)
  const change = (i: number, n: Step) => apply(body.map((old, j) => j === i ? n : old))
  return <div className="loop-editor">
    <div className="number-grid"><NumberField label="循环次数" min={1} max={256} value={node.count ?? 1} onValue={n => onApply(body, n, node.gap_us ?? 0)} />
      <NumberField label="循环间隔" unit="s" min={0} value={toSeconds(node.gap_us ?? 0)} onValue={n => onApply(body, node.count ?? 1, fromSeconds(n))} /></div>
    <h3>循环内节点</h3>
    {body.map((n, i) => <div key={n.id} className="loop-row">
      <div className="between"><b>{n.label}</b><IconButton label="移除片段节点" disabled={body.length < 2} onClick={() => apply(body.filter(s => s.id !== n.id))}><Trash2 size={13} /></IconButton></div>
      {n.kind === 'action' && <select aria-label="片段动作" value={n.action} onChange={e => change(i, { ...n, action: e.target.value, label: common[e.target.value] ?? e.target.value })}>
        {Object.keys(keys).map(k => <option key={k} value={k}>{common[k] ?? k}</option>)}</select>}
      <div className="number-grid"><NumberField label="片段起点" unit="s" min={0} value={toSeconds(n.start_us)} onValue={v => change(i, { ...n, start_us: fromSeconds(v) })} />
        {n.kind !== 'combo' && <NumberField label="片段时长" unit="s" min={0} value={toSeconds(n.duration_us)} onValue={v => change(i, { ...n, duration_us: fromSeconds(v) })} />}</div>
      {n.kind === 'combo' && <Atoms draftKey={`atoms-seconds:${projectId}:${n.id}`} atoms={n.atoms ?? []}
        chord={n.recorded_chord?.length ? chordLabel(keys[n.action ?? '']) : undefined} onApply={atoms => {
        const min = Math.min(...atoms.map(a => a.at_us))
        const max = Math.max(...atoms.map(a => a.at_us))
        if (atoms.length && min >= 0) change(i, { ...n, action: undefined, recorded_chord: undefined, literal_input: true,
          start_us: n.start_us + min, duration_us: max - min, atoms: atoms.map(a => ({ ...a, at_us: a.at_us - min })) })
      }} />}
    </div>)}
    <div className="row"><Button icon={<Plus size={14} />} onClick={() => apply([...body, { ...step('action', '轻击', Math.max(0, ...body.map(endAt)) + 100_000, 60_000), action: 'light' }])}>动作</Button>
      <Button icon={<Plus size={14} />} onClick={() => apply([...body, step('wait', '等待', Math.max(0, ...body.map(endAt)), 300_000)])}>等待</Button></div>
  </div>
}
