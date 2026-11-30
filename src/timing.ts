import type { Atom, AxisIssue, Keymap, Kind, Point, Project, Step } from './types'
import { normalizeDirection } from './keys'

export const maximumUs = 3_600_000_000
export const ms = (value: number) => value / 1000
export const us = (value: string | number) => Math.round(Number(value) * 1000)
export const fromSeconds = (value: string | number) => Math.round(Number(value) * 1_000_000)
export const toSeconds = (value: number) => value / 1_000_000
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
  return nodes
}
function replace(nodes: Step[], i: number, next: Step, mode: Mode) {
  const original = nodes[i]
  const delta = endAt(next) - endAt(original)
  return nodes.map((n, index) => index === i ? next : (mode === 'push' && index > i ? { ...n, start_us: n.start_us + delta } : n))
}
export function replaceStep(nodes: Step[], i: number, next: Step, mode: Mode) {
  return valid(replace(nodes, i, next, mode))
}
function adjustTime(nodes: Step[], i: number, field: Field, amount: number, mode: Mode) {
  const node = nodes[i]
  if ((node.kind === 'start' && field !== 'gap') || !Number.isSafeInteger(amount) || Math.abs(amount) > maximumUs) {
    throw Error('请输入有效的秒数')
  }
  if (field === 'gap') {
    const delta = amount - gapAfter(nodes, i)
    if (mode === 'lock') return replace(nodes, i, resize(node, node.duration_us - delta), mode)
    return nodes.map((n, index) => index > i ? { ...n, start_us: n.start_us + delta } : n)
  }
  const updated = field === 'start' ? { ...node, start_us: amount }
    : field === 'animation' ? { ...node, animation_us: Math.max(0, amount) }
    : resize(node, field === 'release' ? amount - node.start_us : amount)
  return replace(nodes, i, updated, mode)
}
export function editTime(nodes: Step[], i: number, field: Field, amount: number, mode: Mode) {
  return valid(adjustTime(nodes, i, field, amount, mode))
}
export type TimingBatch = Partial<Record<'duration' | 'gap' | 'animation', number>>
export function canBatch(n: Step, field: keyof TimingBatch, mode: Mode, keymap: Keymap) {
  const held = n.kind === 'action'
    ? keymap.bindings[n.action ?? '']?.some(key => !key.startsWith('Wheel'))
    : n.kind === 'combo' && n.atoms?.some(atom => atom.op === 'up')
  if (field === 'animation') return n.kind === 'action' || n.kind === 'combo'
  if (field === 'gap' && mode === 'push') return n.kind !== 'start' && n.kind !== 'end'
  return n.kind === 'wait' || Boolean(held)
}
export function editBatch(nodes: Step[], ids: string[], changes: TimingBatch, mode: Mode, keymap: Keymap) {
  if (mode === 'lock' && changes.duration != null && changes.gap != null) {
    throw Error('锁定后续时刻时，间隔会反推时长。请分开设置。')
  }
  const selected = new Set(ids)
  const fields = (['duration', 'gap', 'animation'] as const).filter(field => changes[field] != null)
  let next = nodes
  let edited = false
  for (const [i, node] of nodes.entries()) {
    if (!selected.has(node.id)) continue
    for (const field of fields) {
      if (!canBatch(node, field, mode, keymap)) continue
      next = adjustTime(next, i, field, changes[field]!, mode)
      edited = true
    }
  }
  if (!edited) throw Error('请选择可编辑的节点并输入时间')
  return valid(next)
}
export function setAtoms(nodes: Step[], i: number, atoms: Atom[], mode: Mode) {
  if (!atoms.length) throw Error('组合输入至少需要一个事件')
  const min = Math.min(...atoms.map(a => a.at_us))
  const max = Math.max(...atoms.map(a => a.at_us))
  if (min < 0) throw Error('原子事件的偏移须为非负数')
  const node = nodes[i]
  return replaceStep(nodes, i, {
    ...node, kind: 'combo', start_us: node.start_us + min, duration_us: max - min,
    action: undefined, recorded_chord: undefined, literal_input: true,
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
  const added = link(fragment.map(n => ({ ...n, start_us: start + n.start_us - origin })))
  added.at(-1)!.next = nodes[i].next
  const shift = Math.max(0, ...added.map(endAt).map(t => t + 100_000 - nodes[i + 1].start_us))
  return valid([...nodes.slice(0, i), { ...nodes[i], next: added[0].id }, ...added,
    ...nodes.slice(i + 1).map(n => ({ ...n, start_us: n.start_us + shift }))])
}
export function removeNodes(nodes: Step[], ids: string[]) {
  const picked = new Set(ids)
  const absent = new Set(nodes.filter(n => picked.has(n.id) && n.kind !== 'start' && n.kind !== 'end').map(n => n.id))
  const kept = nodes.filter(n => !absent.has(n.id))
  const byId = new Map(nodes.map(n => [n.id, n]))
  return kept.map(n => {
    let next = n.next
    while (next && absent.has(next)) next = byId.get(next)?.next
    return next === n.next ? n : { ...n, next: next ?? null }
  })
}
export function disconnect(nodes: Step[], sources: string[]) {
  const selected = new Set(sources)
  return nodes.map(n => selected.has(n.id) ? { ...n, next: null } : n)
}
export function reorder(nodes: Step[], source: string, target: string) {
  const a = nodes.findIndex(n => n.id === source)
  const b = nodes.findIndex(n => n.id === target)
  if (a < 1 || b < 1 || a >= nodes.length - 1 || b >= nodes.length - 1 || a === b) return nodes
  const list = [...nodes]
  list.splice(b, 0, list.splice(a, 1)[0])
  const shifted = list.map((n, i) => ({ ...n, start_us: nodes[i].start_us }))
  shifted.at(-1)!.start_us = Math.max(...shifted.map(endAt))
  return valid(shifted.map((n, i) => ({ ...n, next: n.next ? shifted[i + 1]?.id ?? null : null })))
}
export function connectNodes(nodes: Step[], source: string, target: string, fixed: 'source' | 'target' = 'source') {
  const a = nodes.findIndex(n => n.id === source)
  const b = nodes.findIndex(n => n.id === target)
  if (a < 0 || b <= 0 || a === b || a === nodes.length - 1) throw Error('请选择有效的连线起点和终点')
  let ordered = nodes
  if (b !== a + 1) {
    if (a > 0 && (fixed === 'target' || b === nodes.length - 1)) {
      ordered = reorder(nodes, source, nodes[a < b ? b - 1 : b].id)
    } else {
      ordered = reorder(nodes, target, nodes[a < b ? a + 1 : a].id)
    }
  }
  if (ordered[ordered.findIndex(n => n.id === source) + 1]?.id !== target) {
    throw Error('开始和结束是主轴的两端，请先连接中间节点')
  }
  return ordered.map(n => n.id === source ? { ...n, next: target } : n)
}
export function moveFragment(nodes: Step[], ids: string[], delta: number) {
  return valid(nodes.map(n => ids.includes(n.id) && n.kind !== 'start' && n.kind !== 'end' ? { ...n, start_us: n.start_us + delta } : n))
}
export function arrange(nodes: Step[], aspect?: number): Record<string, Point> {
  const width = Math.max(1, Math.min(nodes.length, aspect
    ? Math.ceil(Math.sqrt(nodes.length * aspect * 156 / 194))
    : nodes.length > 8 ? 5 : Math.ceil(nodes.length / 2)))
  return Object.fromEntries(nodes.map((n, i) => {
    const row = Math.floor(i / width)
    const col = i % width
    return [n.id, { x: 6 + (row % 2 === 0 ? col : width - 1 - col) * 194, y: 28 + row * 156 }]
  }))
}
export function withNodes(project: Project, nodes: Step[], resetLayout = false, aspect?: number): Project {
  const positions = arrange(nodes, aspect)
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

export function rowGapAfter(nodes: Step[], index: number): number {
  if (index < 0 || index >= nodes.length - 1) return 0
  return nodes[index + 1].start_us - endAt(nodes[index])
}

export function reorderSequence(nodes: Step[], fromIndex: number, toIndex: number): Step[] {
  if (
    fromIndex < 1 ||
    toIndex < 1 ||
    fromIndex >= nodes.length - 1 ||
    toIndex >= nodes.length - 1 ||
    fromIndex === toIndex
  ) {
    return nodes
  }
  const leadGap = Math.max(0, nodes[1].start_us)
  const items = nodes.slice(1, -1).map((node, idx) => ({
    node,
    gap: rowGapAfter(nodes, idx + 1),
  }))
  const [moved] = items.splice(fromIndex - 1, 1)
  items.splice(toIndex - 1, 0, moved)

  let cursor = leadGap
  let prevStart = 0
  const rebuilt: Step[] = []
  for (const item of items) {
    const start_us = Math.max(prevStart, cursor)
    rebuilt.push({ ...item.node, start_us })
    prevStart = start_us
    cursor = start_us + item.node.duration_us + item.gap
  }
  const maxEnd = rebuilt.reduce((max, n) => Math.max(max, endAt(n)), 0)
  const endNode: Step = {
    ...nodes[nodes.length - 1],
    start_us: Math.max(prevStart, cursor, maxEnd),
  }
  return valid(link([nodes[0], ...rebuilt, endNode]))
}

export function insertAtGap(nodes: Step[], afterIndex: number, fragment: Step[]): Step[] {
  if (!fragment.length) return nodes
  const i = Math.min(Math.max(0, afterIndex), nodes.length - 2)
  const start = i === 0 ? 0 : Math.max(nodes[i].start_us, endAt(nodes[i])) + 100_000
  const origin = fragment[0].start_us
  const added = fragment.map(n => ({ ...n, start_us: start + n.start_us - origin }))
  const addedMaxEnd = Math.max(...added.map(endAt))
  const pad = i === nodes.length - 2 ? 0 : 100_000
  const shift = Math.max(0, addedMaxEnd + pad - nodes[i + 1].start_us)
  return valid(link([
    ...nodes.slice(0, i + 1),
    ...added,
    ...nodes.slice(i + 1).map(n => ({ ...n, start_us: n.start_us + shift })),
  ]))
}

export interface RowBatchPatch {
  duration?: { op: 'set' | 'delta'; us: number }
  animation?: { op: 'set' | 'delta'; us: number }
  direction?: string[]
  dirLeadUs?: number
}

export function batchEditRows(
  nodes: Step[],
  ids: string[],
  patch: RowBatchPatch,
  mode: Mode,
  keymap: Keymap,
): Step[] {
  const selected = new Set(ids)
  let next = nodes
  let edited = false

  for (let i = 1; i < next.length - 1; i++) {
    const node = next[i]
    if (!selected.has(node.id)) continue

    if (patch.duration && canBatch(node, 'duration', mode, keymap)) {
      const target = patch.duration.op === 'set'
        ? patch.duration.us
        : Math.max(0, node.duration_us + patch.duration.us)
      next = adjustTime(next, i, 'duration', target, mode)
      edited = true
    }

    if (patch.animation && canBatch(next[i], 'animation', mode, keymap)) {
      const currAnim = next[i].animation_us ?? 0
      const target = patch.animation.op === 'set'
        ? Math.max(0, patch.animation.us)
        : Math.max(0, currAnim + patch.animation.us)
      next = adjustTime(next, i, 'animation', target, mode)
      edited = true
    }

    if (patch.direction !== undefined && (next[i].kind === 'action' || (next[i].kind === 'combo' && !next[i].literal_input))) {
      const dir = normalizeDirection(patch.direction)
      next = next.map((n, idx) => idx === i ? { ...n, direction: dir } : n)
      edited = true
    }

    if (patch.dirLeadUs !== undefined && (next[i].kind === 'action' || (next[i].kind === 'combo' && !next[i].literal_input))) {
      if (!Number.isSafeInteger(patch.dirLeadUs) || patch.dirLeadUs < 0 || patch.dirLeadUs > 200_000) {
        throw Error('方向预按提前量须在 0–0.200 秒内')
      }
      next = next.map((n, idx) => idx === i ? { ...n, dir_lead_us: patch.dirLeadUs } : n)
      edited = true
    }
  }

  if (!edited) throw Error('请选择可编辑的操作行并填写修改项')
  return valid(next)
}

export function batchEditGaps(
  nodes: Step[],
  gapIndices: number[],
  op: 'set' | 'delta',
  amountUs: number,
  mode: Mode,
): Step[] {
  if (!Number.isSafeInteger(amountUs) || Math.abs(amountUs) > maximumUs) {
    throw Error('请输入有效的秒数')
  }
  const indices = [...new Set(gapIndices)].filter(i => i >= 0 && i < nodes.length - 1).sort((a, b) => a - b)
  if (!indices.length) throw Error('请选择至少一个连接间隔')

  let next = nodes
  let edited = false
  for (const i of indices) {
    const curGap = rowGapAfter(next, i)
    const targetGap = op === 'set' ? amountUs : curGap + amountUs
    const delta = targetGap - curGap
    if (mode === 'lock') {
      if (i === 0 || next[i].kind === 'loop' || next[i].kind === 'start' || next[i].kind === 'end') {
        continue
      }
      const nextDuration = next[i].duration_us - delta
      if (nextDuration < 0) throw Error(`「${next[i].label}」锁定后续时刻时按住时长不能为负`)
      next = replace(next, i, resize(next[i], nextDuration), 'lock')
      edited = true
    } else {
      next = next.map((n, idx) => idx > i ? { ...n, start_us: n.start_us + delta } : n)
      edited = true
    }
  }
  if (!edited) throw Error('当前所选间隔在锁定模式下不可反推时长，请切换为「推动后续节点」')
  return valid(next)
}

export function diagnoseAxis(project: Project): AxisIssue[] {
  const issues: AxisIssue[] = []
  const { nodes } = project.rotation
  const bindings = project.keymap.bindings

  if (!project.game_version.trim() || project.game_version === '待填写') {
    issues.push({
      id: 'missing-version',
      severity: 'warn',
      title: '尚未填写游戏客户端版本',
      detail: '建议在「键位与流派」中标明客户端版本，便于日后核对轴时效性。',
    })
  }

  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i]
    const b = nodes[i + 1]
    if (i > 0 && b.kind !== 'end') {
      const gap = rowGapAfter(nodes, i)
      if (gap < 0) {
        issues.push({
          id: `overlap-${a.id}-${b.id}`,
          severity: 'warn',
          title: `动作重叠 (${(gap / 1_000_000).toFixed(3)} s)`,
          detail: `「${a.label}」松开前已触发「${b.label}」，请确认游戏内不冲突。`,
          gapIndex: i,
          stepId: b.id,
        })
      }
      const anim = a.animation_us ?? 0
      if (anim > a.duration_us && b.kind !== 'wait' && a.start_us + anim > b.start_us) {
        const cut = ((a.start_us + anim - b.start_us) / 1_000_000).toFixed(3)
        issues.push({
          id: `anim-${a.id}-${b.id}`,
          severity: 'warn',
          title: `动画后摇未结束 (+${cut} s)`,
          detail: `「${a.label}」动画占用尚未走完即衔接「${b.label}」，可能被后摇吞招。`,
          stepId: a.id,
          gapIndex: i,
        })
      }
    }
  }

  // Check same-key overlap across primary action bindings / literal atoms
  const intervals: { code: string; start: number; end: number; step: Step }[] = []
  for (const n of nodes) {
    if (n.kind === 'action' && n.action) {
      const chord = bindings[n.action] ?? []
      for (const code of chord) {
        if (!code.startsWith('Wheel')) {
          intervals.push({ code, start: n.start_us, end: endAt(n), step: n })
        }
      }
    } else if (n.kind === 'combo' && n.atoms?.length) {
      const held = new Map<string, number>()
      for (const atom of n.atoms) {
        if (atom.op === 'down') held.set(atom.code, n.start_us + atom.at_us)
        else if (atom.op === 'up') {
          const s = held.get(atom.code)
          if (s !== undefined) {
            intervals.push({ code: atom.code, start: s, end: n.start_us + atom.at_us, step: n })
            held.delete(atom.code)
          }
        }
      }
    }
  }
  const byCode = new Map<string, typeof intervals>()
  for (const item of intervals) {
    const list = byCode.get(item.code) ?? []
    list.push(item)
    byCode.set(item.code, list)
  }
  for (const [code, list] of byCode) {
    list.sort((a, b) => a.start - b.start || a.end - b.end)
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]
      const curr = list[i]
      if (curr.start < prev.end) {
        issues.push({
          id: `key-conflict-${code}-${prev.step.id}-${curr.step.id}`,
          severity: 'error',
          title: `同键按住冲突 (${code})`,
          detail: `「${prev.step.label}」尚未松开 ${code}，此时「${curr.step.label}」再次按下会编译失败。`,
          stepId: curr.step.id,
        })
      }
    }
  }

  return issues
}
