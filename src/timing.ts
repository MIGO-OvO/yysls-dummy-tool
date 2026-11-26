import type { Atom, Kind, Point, Project, Step } from './types'

export const maximumUs = 3_600_000_000
export const ms = (value: number) => value / 1000
export const us = (value: string | number) => Math.round(Number(value) * 1000)
export const seconds = (value: number) => (value / 1_000_000).toFixed(3)
export const endAt = (step: Step) => step.start_us + step.duration_us
export const id = () => crypto.randomUUID()
export type Mode = 'push' | 'lock'
type Field = 'start' | 'duration' | 'release' | 'gap' | 'animation'

export function link(nodes: Step[]): Step[] {
  return nodes.map((node, i) => ({ ...node, next: nodes[i + 1]?.id ?? null }))
}
export function step(kind: Kind, label: string, at = 0, duration = 0): Step {
  return { id: id(), kind, label, start_us: at, duration_us: duration }
}
function loopSpan(node: Step) {
  const span = Math.max(0, ...(node.body ?? []).map(endAt))
  const count = node.count ?? 1
  return span * count + (node.gap_us ?? 0) * (count - 1)
}
function limits(node: Step): [number, number] | null {
  if (node.kind === 'loop') {
    const bounds = (node.body ?? []).map(limits).filter(value => value !== null)
    if (!bounds.length) return null
    const span = Math.max(0, ...(node.body ?? []).map(endAt))
    const length = ((node.count ?? 1) - 1) * (span + (node.gap_us ?? 0))
    return [node.start_us + bounds[0][0], node.start_us + length + Math.max(...bounds.map(b => b[1]))]
  }
  return node.kind === 'action' || node.kind === 'combo' ? [node.start_us, endAt(node)] : null
}
export function gapAfter(nodes: Step[], i: number) {
  const next = nodes.slice(i + 1).map(limits).find(value => value !== null)
  return (next?.[0] ?? nodes.at(-1)?.start_us ?? 0) - (limits(nodes[i])?.[1] ?? endAt(nodes[i]))
}
function resize(node: Step, duration: number): Step {
  if (node.kind === 'loop' || node.kind === 'start' || node.kind === 'end') throw Error('请修改循环参数或节点时刻')
  const atoms = node.atoms?.map((atom, i, all) => ({
    ...atom,
    at_us: node.duration_us > 0 ? Math.round(atom.at_us * duration / node.duration_us)
      : (i === all.length - 1 && atom.op === 'up' ? duration : 0),
  }))
  if (node.kind === 'combo' && duration > 0 && !atoms?.some(atom => atom.at_us === duration)) {
    throw Error('只有一个瞬时事件，请在原子事件中添加新输入')
  }
  return { ...node, duration_us: duration, atoms }
}
function valid(nodes: Step[]) {
  if (nodes.some((n, i) => !Number.isSafeInteger(n.start_us) || !Number.isSafeInteger(n.duration_us)
    || n.start_us < 0 || n.duration_us < 0 || endAt(n) > maximumUs || (i > 0 && n.start_us < nodes[i - 1].start_us))) {
    throw Error('时间须按节点顺序排列，并在 0–3600 秒内')
  }
  if (nodes.some(n => endAt(n) > nodes.at(-1)!.start_us)) throw Error('请先延长结束时刻')
  return link(nodes)
}
export function replaceStep(nodes: Step[], i: number, next: Step, mode: Mode) {
  const original = nodes[i]
  const delta = endAt(next) - endAt(original)
  return valid(nodes.map((n, index) => index === i ? next : (mode === 'push' && index > i ? { ...n, start_us: n.start_us + delta } : n)))
}
export function editTime(nodes: Step[], i: number, field: Field, amount: number, mode: Mode) {
  const node = nodes[i]
  if ((node.kind === 'start' && field !== 'gap') || !Number.isSafeInteger(amount) || Math.abs(amount) > maximumUs) {
    throw Error('请输入有效的毫秒数')
  }
  if (field === 'gap') {
    const delta = amount - gapAfter(nodes, i)
    if (mode === 'lock') return replaceStep(nodes, i, resize(node, node.duration_us - delta), mode)
    return valid(nodes.map((n, index) => index > i ? { ...n, start_us: n.start_us + delta } : n))
  }
  const updated = field === 'start' ? { ...node, start_us: amount }
    : field === 'animation' ? { ...node, animation_us: Math.max(0, amount) }
    : resize(node, field === 'release' ? amount - node.start_us : amount)
  return replaceStep(nodes, i, updated, mode)
}
export function setAtoms(nodes: Step[], i: number, atoms: Atom[], mode: Mode) {
  if (!atoms.length) throw Error('组合输入至少需要一个事件')
  const min = Math.min(...atoms.map(a => a.at_us))
  const max = Math.max(...atoms.map(a => a.at_us))
  if (min < 0) throw Error('原子事件的偏移须为非负数')
  const node = nodes[i]
  return replaceStep(nodes, i, {
    ...node, kind: 'combo', start_us: node.start_us + min, duration_us: max - min,
    atoms: atoms.map(a => ({ ...a, at_us: a.at_us - min })),
  }, mode)
}
export function setLoop(nodes: Step[], i: number, body: Step[], count: number, gap: number, mode: Mode) {
  if (!body.length || !Number.isInteger(count) || count < 1 || count > 256 || !Number.isSafeInteger(gap) || gap < 0) {
    throw Error('循环需要片段、1–256 次与非负间隔')
  }
  const n = { ...nodes[i], body: link(body), count, gap_us: gap }
  n.duration_us = loopSpan(n)
  return replaceStep(nodes, i, n, mode)
}
export function duplicate(nodes: Step[]): Step[] {
  return link(nodes.map(n => ({
    ...n, id: id(), body: n.body ? duplicate(n.body) : undefined,
    atoms: n.atoms?.map(a => ({ ...a })),
  })))
}
export function insert(nodes: Step[], selected: string | undefined, fragment: Step[]): Step[] {
  if (!fragment.length) return nodes
  const i = Math.min(Math.max(0, nodes.findIndex(n => n.id === selected)), nodes.length - 2)
  const start = Math.max(nodes[i].start_us, endAt(nodes[i])) + (i === 0 ? 0 : 100_000)
  const origin = fragment[0].start_us
  const added = fragment.map(n => ({ ...n, start_us: start + n.start_us - origin }))
  const shift = Math.max(0, ...added.map(endAt).map(t => t + 100_000 - nodes[i + 1].start_us))
  return valid([...nodes.slice(0, i + 1), ...added, ...nodes.slice(i + 1).map(n => ({ ...n, start_us: n.start_us + shift }))])
}
export function reorder(nodes: Step[], source: string, target: string) {
  const a = nodes.findIndex(n => n.id === source)
  const b = nodes.findIndex(n => n.id === target)
  if (a < 1 || b < 1 || a >= nodes.length - 1 || b >= nodes.length - 1 || a === b) return nodes
  const list = [...nodes]
  list.splice(b, 0, list.splice(a, 1)[0])
  const shifted = list.map((n, i) => ({ ...n, start_us: nodes[i].start_us }))
  shifted.at(-1)!.start_us = Math.max(...shifted.map(endAt))
  return valid(shifted)
}
export function moveFragment(nodes: Step[], ids: string[], delta: number) {
  return valid(nodes.map(n => ids.includes(n.id) && n.kind !== 'start' && n.kind !== 'end' ? { ...n, start_us: n.start_us + delta } : n))
}
export function arrange(nodes: Step[]): Record<string, Point> {
  const width = nodes.length > 8 ? 5 : Math.ceil(nodes.length / 2)
  return Object.fromEntries(nodes.map((n, i) => {
    const row = Math.floor(i / width)
    const col = i % width
    return [n.id, { x: 6 + (row % 2 === 0 ? col : width - 1 - col) * 194, y: 28 + row * 156 }]
  }))
}
export function withNodes(project: Project, nodes: Step[], resetLayout = false): Project {
  const positions = arrange(nodes)
  if (!resetLayout) for (const n of nodes) {
    if (project.rotation.layout.positions[n.id]) positions[n.id] = project.rotation.layout.positions[n.id]
    else {
      const used = Object.values(project.rotation.layout.positions)
      if (used.some(p => Math.abs(p.x - positions[n.id].x) < 140 && Math.abs(p.y - positions[n.id].y) < 75)) {
        positions[n.id].y = Math.max(...used.map(p => p.y)) + 132
      }
    }
  }
  return { ...project, rotation: { ...project.rotation, nodes, layout: { positions, viewport: resetLayout ? null : project.rotation.layout.viewport } } }
}
export function blank(project: Project): Project {
  const rotation = { ...project.rotation, source: '手动排轴', calibration: '待实机标定' }
  return withNodes({ ...project, rotation }, link([step('start', '开始'), step('end', '结束', 1_000_000)]), true)
}
