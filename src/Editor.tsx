import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, BackgroundVariant, BaseEdge, Controls, Handle, MiniMap, Position, ReactFlow, getBezierPath, useUpdateNodeInternals,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnEdgesChange, type OnNodesChange, type ReactFlowInstance, type Viewport } from '@xyflow/react'
import { ArrowDown, ArrowRight, ArrowUp, ChevronsRight, Clipboard, Clock3, Copy, Crosshair, Hourglass, Keyboard, LayoutGrid,
  MousePointer2, Play, Plus, Repeat2, RotateCcw, RotateCw, Scissors, Swords, Trash2, Unlink2, Zap } from 'lucide-react'
import type { Atom, Kind, Phase, Project, Step } from './types'
import { arrange, canBatch, connectNodes, disconnect, duplicate, editBatch, editTime, endAt, gapAfter, insert, moveFragment, ms,
  removeNodes, reorder, seconds, setAtoms, setLoop, step, us, withNodes, type Mode, type TimingBatch } from './timing'
import { chordLabel, common, keyCode } from './keys'
import { Button, Empty, Field, IconButton, NumberField, fmt } from './ui'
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
    <div className="node-foot"><code>{fmt(ms(n.start_us))} <small>ms</small></code>{detail && <span title={detail}>{detail}</span>}</div>
    {n.kind !== 'end' && <Handle type="source" position={exit} />}
  </div>
}
function AxisEdge(props: EdgeProps) {
  const path = getBezierPath(props)[0]
  return <BaseEdge id={props.id} path={path} interactionWidth={20}
    style={{ stroke: props.selected ? 'var(--green)' : 'var(--path)', strokeWidth: props.selected ? 2.8 : 1.45 }}
    markerEnd={props.selected ? 'url(#selected-arrow)' : 'url(#flow-arrow)'} />
}
const nodeTypes = { step: CanvasNode }
const edgeTypes = { axis: AxisEdge }
const minimumZoom = 0.1
interface Props {
  project: Project; commit: (project: Project) => void; layout: (project: Project) => void; guard: Guard
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; phase: Phase | null
}
export function Editor({ project, commit, layout, guard, undo, redo, canUndo, canRedo, phase }: Props) {
  const { nodes, layout: view } = project.rotation
  const [selected, setSelected] = useState<string[]>(() => nodes.some(n => n.id === 'charge') ? ['charge'] : [])
  const [selectedEdges, setSelectedEdges] = useState<string[]>([])
  const [mode, setMode] = useSavedState<Mode>('timing-mode', 'push')
  const [weapon, setWeapon] = useSavedState(`library-weapon:${project.id}`, project.rotation.starting_weapon)
  const [filter, setFilter] = useSavedState(`library-filter:${project.id}`, '')
  const [drag, setDrag] = useState<Record<string, { x: number; y: number }>>({})
  const [zoom, setZoom] = useState(view.viewport?.zoom ?? 1)
  const [offset, setOffset] = useSavedState(`offset:${project.id}`, 0)
  const flow = useRef<ReactFlowInstance<FlowStep, Edge> | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const initialFit = useRef(!view.viewport)
  const clipboard = useRef<Step[]>([])
  const current = nodes.find(n => n.id === selected.at(-1))
  const nodeChord = (n: Step) => n.kind === 'action' || n.recorded_chord?.length
    ? chordLabel(project.keymap.bindings[n.action ?? '']) : undefined
  const index = nodes.findIndex(n => n === current)
  const positions = useMemo(() => ({ ...arrange(nodes), ...view.positions, ...drag }), [nodes, view.positions, drag])
  const duration = nodes.at(-1)?.start_us ?? 0
  const moveCamera = () => { void flow.current?.fitView({ padding: 0.19, maxZoom: 1.18, duration: 240 }) }
  const update = (list: Step[]) => commit(withNodes(project, list))
  const edges: Edge[] = nodes.filter(n => n.next).map(n => {
    const id = n.id + '/' + n.next
    return { id, source: n.id, target: n.next!, type: 'axis', selected: selectedEdges.includes(id) }
  })
  const gaps = nodes.length - 1 - edges.length
  const picked = nodes.filter(node => selected.includes(node.id))
  function autoLayout() {
    const box = area.current?.getBoundingClientRect()
    commit(withNodes(project, nodes, true, box?.height ? box.width / box.height : undefined))
    requestAnimationFrame(moveCamera)
  }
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
      if ((e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable],dialog,.overlay')) return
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
        || (n.kind === 'loop' ? `×${n.count}` : n.duration_us ? `${fmt(ms(n.duration_us))} ms` : ''),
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
      if (c.type === 'position' && c.position) setDrag(old => ({ ...old, [c.id]: c.position! }))
      if (c.type === 'select') setSelected(old => c.selected ? [...old.filter(id => id !== c.id), c.id] : old.filter(id => id !== c.id))
    }
  }, [])
  function commitDrag(_: unknown, _node: FlowStep, moved: FlowStep[]) {
    const next = { ...view.positions, ...drag, ...Object.fromEntries(moved.map(n => [n.id, n.position])) }
    commit({ ...project, rotation: { ...project.rotation, layout: { ...view, positions: next } } })
    setDrag({})
  }
  function viewport(_: unknown, v: Viewport) {
    setZoom(v.zoom)
    const skip = initialFit.current && !_
    initialFit.current = false
    if (skip) return
    layout({ ...project, rotation: { ...project.rotation, layout: { ...view, viewport: v } } })
  }
  const labels = project.build.labels[weapon]
  const catalog = ['special', 'skill', 'charge', 'charge_light', 'light', 'heavy', 'follow', 'alt_follow', 'heavy_follow',
    'switch', 'switch_scroll', 'move_forward', 'move_left', 'move_back', 'move_right', 'dodge', 'jump', 'crouch', 'stroll',
    'parry', 'guard', 'lock_target', 'bow', 'art1', 'art2', 'art3', 'art4', ...Object.keys(labels).filter(k => !(k in common))]
  const aCatalog = catalog.filter(k => k in project.keymap.bindings && (labels[k] || !['charge_light', 'alt_follow', 'heavy_follow'].includes(k)) &&
    `${labels[k] ?? ''} ${common[k] ?? k}`.includes(filter.trim()))
  const setNode = (fn: (n: Step) => Step) => {
    if (current) update(nodes.map(n => n.id === current.id ? fn(n) : n))
  }
  const editMode = <><div className="rule-label">时间编辑方式</div>
    <div className="segment"><button className={mode === 'push' ? 'on' : ''} onClick={() => setMode('push')}>推动后续节点</button>
      <button className={mode === 'lock' ? 'on' : ''} onClick={() => setMode('lock')}>锁定后续时刻</button></div></>
  const timelineTicks = Array.from({ length: 7 }, (_, i) => i / 6)
  return <>
    <div className="editor">
      <aside className="panel library">
        <div className="panel-title"><Swords size={16} /><h2>技能与片段</h2><span className="spacer" /><kbd>{project.build.name}</kbd></div>
        <div className="weapons">{project.build.weapons.map((name, i) => <button type="button" key={i} onClick={() => setWeapon(i)} className={weapon === i ? 'on' : ''}>{name}</button>)}</div>
        <div className="library-filter"><input aria-label="筛选技能" placeholder="筛选技能" value={filter} onChange={e => setFilter(e.target.value)} /></div>
        <div className="skill-list">
          {aCatalog.map(k => <button type="button" key={k} onClick={() => guard(() => append([action(k, labels[k] ?? common[k] ?? k)]))}>
            <span className={'skill-icon ' + (k.startsWith('switch') || k.startsWith('move_') ? 'green' : '')}>
              {k.startsWith('switch') ? <ChevronsRight size={15} /> : k.startsWith('move_') ? <ArrowRight size={14} /> : k.startsWith('charge') ? <Clock3 size={14} /> : <Zap size={14} />}</span>
            <span className="skill-name"><b>{labels[k] ?? common[k] ?? k}</b><small>{labels[k] ? (common[k] ?? k) : chordLabel(project.keymap.bindings[k])}</small></span>
            {labels[k] && <kbd>{chordLabel(project.keymap.bindings[k])}</kbd>}<Plus className="add-skill" size={14} />
          </button>)}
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
          {gaps > 0 && <span className="wiring-state">{gaps} 处待连接</span>}<span className="spacer" />
          <IconButton label="撤销" disabled={!canUndo} onClick={undo}><RotateCcw size={15} /></IconButton>
          <IconButton label="重做" disabled={!canRedo} onClick={redo}><RotateCw size={15} /></IconButton>
          <i className="v-divider" /><IconButton label="复制所选节点" onClick={copy} disabled={!selected.length}><Copy size={15} /></IconButton>
          <IconButton label="粘贴节点" onClick={() => guard(paste)}><Clipboard size={15} /></IconButton>
          <IconButton label="删除所选连线" onClick={removeConnections} disabled={!edges.some(edge => edge.selected)}><Unlink2 size={15} /></IconButton>
          <Button icon={<LayoutGrid size={14} />} onClick={autoLayout}>自动排版</Button>
        </div>
        <div className="flow-area" ref={area}>
          <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><defs>
            {[['flow-arrow','var(--path)'],['selected-arrow','var(--green)']].map(([id, stroke]) =>
              <marker key={id} id={id} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M 0 1 L 8 5 L 0 9" fill="none" stroke={stroke} strokeWidth="1.4" /></marker>)}
          </defs></svg>
          <ReactFlow<FlowStep, Edge> nodes={flowData} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            minZoom={minimumZoom} maxZoom={4} selectionOnDrag panOnDrag={[1, 2]} multiSelectionKeyCode={['Shift','Control']}
            defaultViewport={view.viewport ?? undefined} fitView={!view.viewport} fitViewOptions={{ padding: 0.19, maxZoom: 1.2 }}
            onInit={i => { flow.current = i; setZoom(i.getZoom()) }} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onNodeDragStop={commitDrag}
            onMoveEnd={viewport} onPaneClick={() => { setSelected([]); setSelectedEdges([]) }} deleteKeyCode={null} colorMode="light"
            reconnectRadius={12} onConnect={c => guard(() => update(connectNodes(nodes, c.source, c.target)))}
            onReconnect={(edge, c) => guard(() => {
              update(connectNodes(nodes, c.source, c.target, edge.target === c.target ? 'target' : 'source'))
              setSelectedEdges([c.source + '/' + c.target])
            })} proOptions={{ hideAttribution: true }}>
            <Background gap={21} size={1.2} color="var(--grid)" variant={BackgroundVariant.Dots} />
            <Controls position="bottom-left" showInteractive={false} />
            <MiniMap position="bottom-right" pannable zoomable style={{ width: 100, height: 59 }}
              nodeColor={n => n.selected ? '#2b6548' : '#b3a27e'} maskColor="rgba(234, 225, 207, .75)" />
          </ReactFlow>
        </div>
        <div className="canvas-foot"><span className="spacer" />{selected.length > 1 && <><input aria-label="片段平移毫秒" type="number" value={offset} onChange={e => setOffset(e.target.valueAsNumber || 0)} /><Button onClick={() => guard(() => update(moveFragment(nodes, selected, us(offset))))}>平移 ms</Button></>}<button className="text-button" onClick={moveCamera}>{Math.round(zoom * 100)}% · 适应画布</button></div>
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
            <Field label="节点名称"><input value={current.label} onChange={e => setNode(n => ({ ...n, label: e.target.value }))} /></Field>
            {current.kind === 'action' && <Field label="绑定动作"><select value={current.action} onChange={e => setNode(n => ({ ...n, action: e.target.value }))}>{Object.keys(project.keymap.bindings).map(key => <option key={key} value={key}>{common[key] ?? key} · {chordLabel(project.keymap.bindings[key])}</option>)}</select></Field>}
            {editMode}
            <div className="number-grid">
              <NumberField label="开始时刻" unit="ms" value={ms(current.start_us)} min={0} disabled={current.kind === 'start'}
                onValue={n => guard(() => update(editTime(nodes, index, 'start', us(n), mode)))} />
              {['action', 'combo', 'wait'].includes(current.kind) && <NumberField label={current.kind === 'wait' ? '等待时长' : '按住时长'} unit="ms" value={ms(current.duration_us)} min={0}
                onValue={n => guard(() => update(editTime(nodes, index, 'duration', us(n), mode)))} />}
              {['action', 'combo'].includes(current.kind) && <NumberField label="松开时刻" unit="ms" value={ms(endAt(current))} min={0}
                onValue={n => guard(() => update(editTime(nodes, index, 'release', us(n), mode)))} />}
              {current.kind !== 'end' && current.kind !== 'start' && <NumberField label={gapAfter(nodes, index) < 0 ? '动作间隔 · 重叠' : '动作间隔'} unit="ms" value={ms(gapAfter(nodes, index))}
                disabled={current.kind === 'loop' && mode === 'lock'} onValue={n => guard(() => update(editTime(nodes, index, 'gap', us(n), mode)))} />}
              {['action', 'combo'].includes(current.kind) && <NumberField label="动画占用" unit="ms" value={ms(current.animation_us ?? 0)} min={0}
                onValue={n => guard(() => update(editTime(nodes, index, 'animation', us(n), mode)))} />}
            </div>
            {current.kind === 'combo' && <Atoms key={current.id} draftKey={`atoms:${project.id}:${current.id}`} atoms={current.atoms ?? []}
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
      <div className="panel-title"><Clock3 size={16} /><h2>时间概览</h2><span className="spacer" />
        {phase?.kind === 'play' && phase.state === 'active' && <span className="live-badge">{seconds(phase.elapsed_us)} s · {phase.count} 个事件</span>}
        <span className="timeline-total">总时长 <b>{seconds(duration)}</b> <small>s</small></span>
      </div>
      <div className="timeline-inner">
        <div className="ruler">{timelineTicks.map(t => <code key={t} style={{ left: (100 * t) + '%' }}>{(duration / 1e6 * t).toFixed(2)} s</code>)}</div>
        <div className="tracks">
          {timelineTicks.map(t => <i key={t} style={{ left: (100 * t) + '%' }} />)}
          {nodes.filter(n => n.kind !== 'start' && n.kind !== 'end').map((n, i) => <button key={n.id}
            className={`timeline-block ${nodeTone(n)} ${selected.includes(n.id) ? 'active' : ''}`}
            onClick={() => setSelected([n.id])} title={n.label + ' · ' + fmt(ms(n.start_us)) + ' ms'}
            style={{ left: `${100 * n.start_us / (duration || 1)}%`, width: `${100 * n.duration_us / (duration || 1)}%`, top: (i % 2) * 23 + 5 }}>{n.label}</button>)}
          {phase?.kind === 'play' && phase.state === 'active' && <strong className="playhead" style={{ left: Math.min(100, 100 * phase.elapsed_us / (duration || 1)) + '%' }} />}
        </div>
      </div>
    </section>
  </>
}

function BatchTiming({ projectId, nodes, keymap, mode, onApply }: {
  projectId: string; nodes: Step[]; keymap: Project['keymap']; mode: Mode; onApply: (changes: TimingBatch) => void
}) {
  const [values, setValues] = useSavedState(`batch:${projectId}`, { duration: '', gap: '', animation: '' })
  const fields = [['duration', '按住 / 等待时长'], ['gap', '动作间隔'], ['animation', '动画占用']] as const
  return <div className="batch-timing">
    {fields.map(([field, label]) => {
      const count = nodes.filter(n => canBatch(n, field, mode, keymap)).length
      return <Field label={`${label} · ${count} 项`} key={field}>
        <div className="number-wrap"><input type="number" step="any" aria-label={'批量' + label}
          disabled={!count} placeholder="留空不改" value={values[field]}
          onChange={e => setValues({ ...values, [field]: e.target.value })}/><span>ms</span></div>
      </Field>
    })}
    <Button primary disabled={!Object.values(values).some(Boolean)} onClick={() => onApply(Object.fromEntries(
      fields.filter(([field]) => values[field].trim()).map(([field]) => [field, us(values[field])]),
    ))}>应用到所选节点</Button>
  </div>
}

function Atoms({ draftKey, atoms, chord, onApply }: { draftKey: string; atoms: Atom[]; chord?: string; onApply: (atoms: Atom[]) => void }) {
  const [error, setError] = useState('')
  const base = atoms.map(a => [
    ms(a.at_us), a.order, a.op, a.code, a.op === 'wheel' ? a.value : a.op === 'move' ? `${a.dx} ${a.dy}` : '', a.repaired ? 'repaired' : '',
  ].filter(x => x !== '').join(' ')).join('\n')
  const [draft, setDraft] = useSavedState<{ base: string; text: string } | null>(draftKey, null)
  const text = draft?.base === base ? draft.text : base
  return <div className="atom-editor">
    {chord && <div className="between"><span>当前回放键位</span><kbd>{chord}</kbd></div>}
    <Field label={chord ? '录制原子事件' : '原子事件'}><textarea rows={5} value={text} onChange={e => setDraft({ base, text: e.target.value })} spellCheck={false} /></Field>
    <small>每行填写 毫秒、顺位、事件、键码。滚轮附滚动量，Move 附 dx dy。repaired 标记补齐事件。</small>
    {chord && <small>应用原子事件后，此节点按填写的键码回放。</small>}
    {error && <div className="inline-error">{error}</div>}
    <Button onClick={() => {
      try {
        const next = text.trim().split(/\r?\n/).filter(s => s.trim()).map(line => {
          const [at, order, op, code, x, y, z] = line.trim().split(/\s+/)
          if (!['down', 'up', 'wheel', 'move'].includes(op) || !code || !Number.isSafeInteger(us(at)) || !/^\d+$/.test(order))
            throw Error('事件格式有误')
          const repaired = [x, y, z].includes('repaired')
          if (op === 'move' && (!/^[-+]?\d+$/.test(x) || !/^[-+]?\d+$/.test(y))) throw Error('位移需要整数 dx 与 dy')
          if (op === 'wheel' && !/^[-+]?\d+$/.test(x)) throw Error('滚轮需要整数滚动量')
          return { at_us:us(at), order:Number(order), op:op as Atom['op'], code:op === 'move' ? 'Move' : keyCode(code),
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
      <NumberField label="循环间隔" unit="ms" min={0} value={ms(node.gap_us ?? 0)} onValue={n => onApply(body, node.count ?? 1, us(n))} /></div>
    <h3>循环内节点</h3>
    {body.map((n, i) => <div key={n.id} className="loop-row">
      <div className="between"><b>{n.label}</b><IconButton label="移除片段节点" disabled={body.length < 2} onClick={() => apply(body.filter(s => s.id !== n.id))}><Trash2 size={13} /></IconButton></div>
      {n.kind === 'action' && <select aria-label="片段动作" value={n.action} onChange={e => change(i, { ...n, action: e.target.value, label: common[e.target.value] ?? e.target.value })}>
        {Object.keys(keys).map(k => <option key={k} value={k}>{common[k] ?? k}</option>)}</select>}
      <div className="number-grid"><NumberField label="片段起点" unit="ms" min={0} value={ms(n.start_us)} onValue={v => change(i, { ...n, start_us: us(v) })} />
        {n.kind !== 'combo' && <NumberField label="片段时长" unit="ms" min={0} value={ms(n.duration_us)} onValue={v => change(i, { ...n, duration_us: us(v) })} />}</div>
      {n.kind === 'combo' && <Atoms draftKey={`atoms:${projectId}:${n.id}`} atoms={n.atoms ?? []}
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
