import type { Atom, AxisIssue, GroupColor, Keymap, Kind, Point, Project, RapidTap, Step, StepGroup } from './types'
import { keyLabel, normalizeDirection } from './keys'

export const DEFAULT_PRESS_US = 50_000
export const DEFAULT_GAP_US = 800_000
export const GROUP_COLORS: GroupColor[] = ['azure', 'matcha', 'iris', 'amber', 'coral', 'teal']
export const maximumUs = 3_600_000_000
export const MIN_RAPID_HOLD_US = 1_000
export const MIN_RAPID_INTERVAL_US = 5_000
export const MAX_RAPID_INTERVAL_US = 1_000_000
export const DEFAULT_RAPID_TAP: RapidTap = { interval_us: 40_000, hold_us: 20_000 }
export const RAPID_TAP_PRESETS: readonly { id: string; name: string; interval_us: number; hold_us: number }[] = [
  { id: 'steady', name: '稳健', interval_us: 60_000, hold_us: 25_000 },
  { id: 'standard', name: '标准', interval_us: 40_000, hold_us: 20_000 },
  { id: 'fast', name: '高频', interval_us: 25_000, hold_us: 12_000 },
]

export function isValidRapidTap(cfg?: RapidTap | null): cfg is RapidTap {
  return Boolean(
    cfg
    && Number.isSafeInteger(cfg.interval_us)
    && Number.isSafeInteger(cfg.hold_us)
    && cfg.hold_us >= MIN_RAPID_HOLD_US
    && cfg.interval_us >= MIN_RAPID_INTERVAL_US
    && cfg.interval_us <= MAX_RAPID_INTERVAL_US
    && cfg.hold_us <= cfg.interval_us - MIN_RAPID_HOLD_US,
  )
}

export function supportsRapidTap(node: Pick<Step, 'kind' | 'action' | 'literal_input' | 'atoms' | 'recorded_chord'>, keymap?: Keymap): boolean {
  if (node.kind === 'action') {
    const trigger = node.action ? keymap?.bindings[node.action]?.at(-1) : undefined
    return !trigger?.startsWith('Wheel')
  }
  if (node.kind === 'combo') {
    if (node.literal_input) return false
    const atoms = node.atoms ?? []
    if (atoms.length !== 2 || atoms[0].op !== 'down' || atoms[1].op !== 'up' || atoms[0].code !== atoms[1].code) {
      return false
    }
    const trigger = node.recorded_chord?.length && node.action ? keymap?.bindings[node.action]?.at(-1) : undefined
    return !trigger?.startsWith('Wheel')
  }
  return false
}

export function rapidTapCount(durationUs: number, cfg: RapidTap): number {
  if (!isValidRapidTap(cfg)) return 0
  if (durationUs <= cfg.hold_us) return 1
  const minTail = Math.max(Math.floor(cfg.hold_us / 2), MIN_RAPID_HOLD_US)
  const k = Math.floor((durationUs - 1) / cfg.interval_us)
  return k > 0 && durationUs - k * cfg.interval_us < minTail ? k : k + 1
}

export function rapidTapSchedule(startUs: number, durationUs: number, cfg: RapidTap): [number, number][] {
  if (!isValidRapidTap(cfg)) return []
  const end = startUs + durationUs
  if (durationUs <= cfg.hold_us) return [[startUs, end]]
  const minTail = Math.max(Math.floor(cfg.hold_us / 2), MIN_RAPID_HOLD_US)
  const taps: [number, number][] = []
  let cursor = startUs
  while (cursor < end) {
    if (taps.length > 0 && end - cursor < minTail) break
    taps.push([cursor, Math.min(cursor + cfg.hold_us, end)])
    cursor += cfg.interval_us
  }
  return taps
}

export function rapidTapRateHz(cfg: RapidTap): number {
  return Math.round(1_000_000 / Math.max(1, cfg.interval_us))
}

export function estimateMashRapidTap(burst: { start_us: number; duration_us: number }[]): RapidTap {
  if (burst.length < 2) return { ...DEFAULT_RAPID_TAP }
  const gaps: number[] = []
  for (let i = 1; i < burst.length; i++) {
    const gap = burst[i].start_us - burst[i - 1].start_us
    if (gap > 0) gaps.push(gap)
  }
  const sortedGaps = [...gaps].sort((a, b) => a - b)
  const sortedDurs = burst.map(t => t.duration_us).filter(d => d > 0).sort((a, b) => a - b)
  const rawInterval = sortedGaps.length ? sortedGaps[Math.floor(sortedGaps.length / 2)] : DEFAULT_RAPID_TAP.interval_us
  const interval_us = Math.min(MAX_RAPID_INTERVAL_US, Math.max(MIN_RAPID_INTERVAL_US, Math.round(rawInterval / 1000) * 1000))
  const rawHold = sortedDurs.length ? sortedDurs[Math.floor(sortedDurs.length / 2)] : Math.round(interval_us / 2)
  const hold_us = Math.min(interval_us - MIN_RAPID_HOLD_US, Math.max(MIN_RAPID_HOLD_US, Math.round(rawHold / 1000) * 1000))
  return { interval_us, hold_us }
}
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
    action: undefined, recorded_chord: undefined, literal_input: true, rapid_tap: undefined,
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
    rapid_tap: n.rapid_tap ? { ...n.rapid_tap } : undefined,
  })))
}
export function insert(nodes: Step[], selected: string | undefined, fragment: Step[]): Step[] {
  if (!fragment.length) return nodes
  const i = Math.min(Math.max(0, nodes.findIndex(n => n.id === selected)), nodes.length - 2)
  const start = Math.max(nodes[i].start_us, endAt(nodes[i])) + (i === 0 ? 0 : DEFAULT_GAP_US)
  const origin = fragment[0].start_us
  const sharedGroup = i > 0 && i < nodes.length - 2 && nodes[i].group_id && nodes[i].group_id === nodes[i + 1].group_id
    ? nodes[i].group_id
    : undefined
  const added = link(fragment.map(n => ({
    ...n,
    start_us: start + n.start_us - origin,
    group_id: n.group_id ?? sharedGroup,
  })))
  added.at(-1)!.next = nodes[i].next
  const addedMaxEnd = Math.max(...added.map(endAt))
  const pad = i === nodes.length - 2 ? 0 : DEFAULT_GAP_US
  const shift = Math.max(0, addedMaxEnd + pad - nodes[i + 1].start_us)
  const tail = nodes.slice(i + 1).map(n => ({ ...n, start_us: n.start_us + shift }))
  if (nodes.length === 2 && tail[0]?.kind === 'end') {
    tail[0] = { ...tail[0], start_us: addedMaxEnd }
  }
  return valid([...nodes.slice(0, i), { ...nodes[i], next: added[0].id }, ...added, ...tail])
}
export function removeNodes(nodes: Step[], ids: string[]) {
  const picked = new Set(ids)
  const absent = new Set(nodes.filter(n => picked.has(n.id) && n.kind !== 'start' && n.kind !== 'end').map(n => n.id))
  if (!absent.size) return nodes
  const byId = new Map(nodes.map(n => [n.id, n]))
  const keptIndexed = nodes
    .map((n, origIdx) => ({ node: n, origIdx }))
    .filter(({ node }) => !absent.has(node.id))
  const relinked = keptIndexed.map(({ node, origIdx }) => {
    let next = node.next
    while (next && absent.has(next)) next = byId.get(next)?.next
    return { node: next === node.next ? node : { ...node, next: next ?? null }, origIdx }
  })
  const editable = relinked.slice(1, -1)
  const startNode = relinked[0].node
  const endOrig = relinked[relinked.length - 1].node
  if (!editable.length) {
    return [startNode, { ...endOrig, start_us: 0, next: null }]
  }
  const leadGap = Math.max(0, nodes[1].start_us)
  const tailGap = Math.max(0, rowGapAfter(nodes, nodes.length - 2))
  let cursor = leadGap
  let prevStart = 0
  const rebuilt: Step[] = []
  for (let k = 0; k < editable.length; k++) {
    const { node, origIdx } = editable[k]
    const start_us = Math.max(prevStart, cursor)
    rebuilt.push({ ...node, start_us })
    prevStart = start_us
    if (k < editable.length - 1) {
      const rawGap = rowGapAfter(nodes, origIdx)
      const adjacent = editable[k + 1].origIdx === origIdx + 1
      const effectiveGap = adjacent ? rawGap : Math.max(0, rawGap)
      cursor = start_us + node.duration_us + effectiveGap
    }
  }
  const maxEnd = rebuilt.reduce((max, n) => Math.max(max, endAt(n)), 0)
  const lastEnd = endAt(rebuilt[rebuilt.length - 1])
  const endNode: Step = {
    ...endOrig,
    start_us: Math.max(prevStart, lastEnd + tailGap, maxEnd),
  }
  return valid([startNode, ...rebuilt, endNode])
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
  const rotation = { ...project.rotation, source: '', calibration: '', groups: [] }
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
  const start = i === 0 ? 0 : Math.max(nodes[i].start_us, endAt(nodes[i])) + DEFAULT_GAP_US
  const origin = fragment[0].start_us
  const sharedGroup = i > 0 && i < nodes.length - 2 && nodes[i].group_id && nodes[i].group_id === nodes[i + 1].group_id
    ? nodes[i].group_id
    : undefined
  const added = fragment.map(n => ({
    ...n,
    start_us: start + n.start_us - origin,
    group_id: n.group_id ?? sharedGroup,
  }))
  const addedMaxEnd = Math.max(...added.map(endAt))
  const pad = i === nodes.length - 2 ? 0 : DEFAULT_GAP_US
  const shift = Math.max(0, addedMaxEnd + pad - nodes[i + 1].start_us)
  const tail = nodes.slice(i + 1).map(n => ({ ...n, start_us: n.start_us + shift }))
  if (nodes.length === 2 && tail[0]?.kind === 'end') {
    tail[0] = { ...tail[0], start_us: addedMaxEnd }
  }
  return valid(link([
    ...nodes.slice(0, i + 1),
    ...added,
    ...tail,
  ]))
}

export interface RowBatchPatch {
  duration?: { op: 'set' | 'delta'; us: number }
  animation?: { op: 'set' | 'delta'; us: number }
  direction?: string[]
  dirLeadUs?: number
  rapidTap?: RapidTap | null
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

    if (patch.rapidTap !== undefined) {
      if (patch.rapidTap !== null && !isValidRapidTap(patch.rapidTap)) {
        throw Error('速点周期需在 5–1000 ms，单次按住需 ≥ 1 ms 且保留 ≥ 1 ms 抬起间隔')
      }
      if (patch.rapidTap === null ? next[i].rapid_tap != null || supportsRapidTap(next[i], keymap) : supportsRapidTap(next[i], keymap)) {
        next = next.map((n, idx) => idx === i ? { ...n, rapid_tap: patch.rapidTap ? { ...patch.rapidTap } : undefined } : n)
        edited = true
      }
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
        const label = keyLabel(code)
        issues.push({
          id: `key-conflict-${code}-${prev.step.id}-${curr.step.id}`,
          severity: 'error',
          title: `同键按住冲突 (${label})`,
          detail: `「${prev.step.label}」尚未松开 ${label}，此时「${curr.step.label}」再次按下会编译失败。`,
          stepId: curr.step.id,
        })
      }
    }
  }

  const checkRapidTap = (stepList: Step[], parentId?: string) => {
    for (const n of stepList) {
      if (n.kind === 'loop' && n.body?.length) {
        checkRapidTap(n.body, n.id)
      }
      if (!n.rapid_tap) continue
      const targetStepId = parentId ?? n.id
      if (!isValidRapidTap(n.rapid_tap)) {
        issues.push({
          id: `rapid-invalid-${n.id}`,
          severity: 'error',
          title: `速点参数无效 (${n.label})`,
          detail: `「${n.label}」的速点周期需在 5–1000 ms，单次按下需 ≥ 1 ms 且比周期至少短 1 ms。`,
          stepId: targetStepId,
        })
        continue
      }
      const trigger = n.action ? bindings[n.action]?.at(-1) : undefined
      if (trigger?.startsWith('Wheel')) {
        issues.push({
          id: `rapid-wheel-${n.id}`,
          severity: 'error',
          title: `滚轮绑定不支持速点 (${n.label})`,
          detail: `「${n.label}」绑定在滚轮上，无法展开为按下/抬起速点序列，请关闭速点或更换键位。`,
          stepId: targetStepId,
        })
        continue
      }
      if (!supportsRapidTap(n, project.keymap)) {
        issues.push({
          id: `rapid-unsupported-${n.id}`,
          severity: 'error',
          title: `节点类型不支持速点 (${n.label})`,
          detail: `「${n.label}」为自定义或不可拆分的节点，请关闭速点。`,
          stepId: targetStepId,
        })
        continue
      }
      if (n.action === 'charge' || n.action === 'charge_light') {
        issues.push({
          id: `rapid-charge-${n.id}`,
          severity: 'warn',
          title: `蓄力动作开启了速点 (${n.label})`,
          detail: `「${n.label}」通常需要连续长按触发蓄力，开启速点会被拆成多次短按。`,
          stepId: targetStepId,
        })
      }
      const count = rapidTapCount(n.duration_us, n.rapid_tap)
      if (count <= 1) {
        issues.push({
          id: `rapid-single-${n.id}`,
          severity: 'warn',
          title: `速点窗口仅触发 1 次 (${n.label})`,
          detail: `「${n.label}」窗口时长仅够触发 1 次，建议拉长按下时长以发挥速点容错效果。`,
          stepId: targetStepId,
        })
      }
    }
  }
  checkRapidTap(nodes)

  return issues
}

export function cleanupGroups(nodes: Step[], groups?: StepGroup[]): { nodes: Step[]; groups: StepGroup[] } {
  const existing = groups ?? []
  const used = new Set<string>()
  for (const n of nodes) {
    if (n.kind !== 'start' && n.kind !== 'end' && n.group_id) used.add(n.group_id)
  }
  const keptGroups = existing.filter(g => used.has(g.id))
  const validIds = new Set(keptGroups.map(g => g.id))
  const cleanedNodes = nodes.map(n => {
    if ((n.kind === 'start' || n.kind === 'end') && n.group_id !== undefined) {
      return { ...n, group_id: undefined }
    }
    if (n.group_id && !validIds.has(n.group_id)) {
      return { ...n, group_id: undefined }
    }
    return n
  })
  return { nodes: cleanedNodes, groups: keptGroups }
}

export function withRotation(
  project: Project,
  nodes: Step[],
  groups?: StepGroup[],
  resetLayout = false,
  aspect?: number,
): Project {
  const cleaned = cleanupGroups(nodes, groups ?? project.rotation.groups)
  const next = withNodes(project, cleaned.nodes, resetLayout, aspect)
  return {
    ...next,
    rotation: {
      ...next.rotation,
      groups: cleaned.groups.length ? cleaned.groups : undefined,
    },
  }
}

export function getGroupSpan(nodes: Step[], groupId: string): { startIdx: number; endIdx: number; steps: Step[] } | null {
  let startIdx = -1
  let endIdx = -1
  const steps: Step[] = []
  for (let i = 1; i < nodes.length - 1; i++) {
    if (nodes[i].group_id === groupId) {
      if (startIdx === -1) startIdx = i
      endIdx = i
      steps.push(nodes[i])
    }
  }
  return steps.length ? { startIdx, endIdx, steps } : null
}

export function reorderSequenceMulti(
  nodes: Step[],
  movingIds: string[],
  insertBeforeEditableIdx: number,
  groups?: StepGroup[],
): { nodes: Step[]; groups: StepGroup[] } {
  const editable = nodes.slice(1, -1)
  if (!editable.length) return cleanupGroups(nodes, groups)
  const editableIdSet = new Set(editable.map(n => n.id))
  const movingSet = new Set(movingIds.filter(id => editableIdSet.has(id)))
  if (!movingSet.size) return cleanupGroups(nodes, groups)

  let targetIdx = Math.max(0, Math.min(editable.length, insertBeforeEditableIdx))
  const movingItems = editable.filter(n => movingSet.has(n.id))
  if (targetIdx > 0 && targetIdx < editable.length) {
    const leftG = editable[targetIdx - 1].group_id
    const rightG = editable[targetIdx].group_id
    if (leftG && leftG === rightG && !movingItems.every(n => n.group_id === leftG)) {
      const gStart = editable.findIndex(n => n.group_id === leftG)
      let gEnd = gStart
      for (let k = gStart; k < editable.length; k++) {
        if (editable[k].group_id === leftG) gEnd = k
      }
      targetIdx = targetIdx - gStart <= (gEnd + 1) - targetIdx ? gStart : gEnd + 1
    }
  }

  const items = editable.map((node, idx) => ({ node, gap: rowGapAfter(nodes, idx + 1) }))
  const remaining = items.filter(it => !movingSet.has(it.node.id))
  const moving = items.filter(it => movingSet.has(it.node.id))
  const removedBefore = items.slice(0, targetIdx).filter(it => movingSet.has(it.node.id)).length
  const insertAt = targetIdx - removedBefore
  const reordered = [...remaining.slice(0, insertAt), ...moving, ...remaining.slice(insertAt)]

  const unmovedGroups = new Set(remaining.map(it => it.node.group_id).filter((g): g is string => Boolean(g)))
  const detachGroups = new Set<string>()
  for (const g of unmovedGroups) {
    const first = reordered.findIndex(it => it.node.group_id === g)
    const last = reordered.findLastIndex(it => it.node.group_id === g)
    for (let k = first; k <= last; k++) {
      if (reordered[k].node.group_id !== g) {
        detachGroups.add(g)
        break
      }
    }
  }

  const leadGap = Math.max(0, nodes[1].start_us)
  let cursor = leadGap
  let prevStart = 0
  const rebuilt: Step[] = []
  for (const item of reordered) {
    const g = item.node.group_id
    const nextNode = g && detachGroups.has(g) && movingSet.has(item.node.id)
      ? { ...item.node, group_id: undefined }
      : item.node
    const start_us = Math.max(prevStart, cursor)
    rebuilt.push({ ...nextNode, start_us })
    prevStart = start_us
    cursor = start_us + item.node.duration_us + item.gap
  }
  const maxEnd = rebuilt.reduce((max, n) => Math.max(max, endAt(n)), 0)
  const endNode: Step = {
    ...nodes[nodes.length - 1],
    start_us: Math.max(prevStart, cursor, maxEnd),
  }
  return cleanupGroups(valid(link([nodes[0], ...rebuilt, endNode])), groups)
}

export function createGroup(
  nodes: Step[],
  groups: StepGroup[] | undefined,
  ids: string[],
  name?: string,
  color?: GroupColor,
): { nodes: Step[]; groups: StepGroup[]; group: StepGroup } {
  const editable = nodes.slice(1, -1)
  const pickedSet = new Set(ids)
  const orderedIds = editable.filter(n => pickedSet.has(n.id)).map(n => n.id)
  if (!orderedIds.length) throw Error('请先选择至少一个操作步骤')

  const existing = groups ?? []
  const usedNames = new Set(existing.map(g => g.name))
  let resolvedName = name?.trim()
  if (!resolvedName) {
    let idx = existing.length + 1
    while (usedNames.has(`连招组 ${idx}`)) idx++
    resolvedName = `连招组 ${idx}`
  }
  const group: StepGroup = {
    id: id(),
    name: resolvedName,
    color: color ?? GROUP_COLORS[existing.length % GROUP_COLORS.length],
    collapsed: false,
  }

  const firstIdx = editable.findIndex(n => n.id === orderedIds[0])
  const lastIdx = editable.findLastIndex(n => pickedSet.has(n.id))
  const contiguous = lastIdx - firstIdx + 1 === orderedIds.length
  const gathered = contiguous
    ? { nodes, groups: existing }
    : reorderSequenceMulti(nodes, orderedIds, firstIdx, existing)

  const gatheredSet = new Set(orderedIds)
  const nextNodes = gathered.nodes.map(n => gatheredSet.has(n.id) ? { ...n, group_id: group.id } : n)
  const cleaned = cleanupGroups(nextNodes, [...gathered.groups, group])
  return { ...cleaned, group }
}

export function ungroupSteps(
  nodes: Step[],
  groups: StepGroup[] | undefined,
  groupIds: string[],
): { nodes: Step[]; groups: StepGroup[] } {
  const drop = new Set(groupIds)
  if (!drop.size) return cleanupGroups(nodes, groups)
  const nextNodes = nodes.map(n => n.group_id && drop.has(n.group_id) ? { ...n, group_id: undefined } : n)
  const nextGroups = (groups ?? []).filter(g => !drop.has(g.id))
  return cleanupGroups(nextNodes, nextGroups)
}

export function updateGroup(
  groups: StepGroup[] | undefined,
  groupId: string,
  patch: Partial<Pick<StepGroup, 'name' | 'color' | 'collapsed'>>,
): StepGroup[] {
  return (groups ?? []).map(g => g.id === groupId ? { ...g, ...patch } : g)
}

export function duplicateGroup(
  nodes: Step[],
  groups: StepGroup[] | undefined,
  groupId: string,
): { nodes: Step[]; groups: StepGroup[]; newGroup: StepGroup; newStepIds: string[] } {
  const span = getGroupSpan(nodes, groupId)
  if (!span) throw Error('找不到连招组')
  const existing = groups ?? []
  const orig = existing.find(g => g.id === groupId)
  const newGroup: StepGroup = {
    id: id(),
    name: `${orig?.name ?? '连招组'} · 副本`,
    color: orig?.color ?? GROUP_COLORS[existing.length % GROUP_COLORS.length],
    collapsed: false,
  }
  const cloned = duplicate(span.steps).map(n => ({ ...n, group_id: newGroup.id }))
  const nextNodes = insertAtGap(nodes, span.endIdx, cloned)
  const cleaned = cleanupGroups(nextNodes, [...existing, newGroup])
  return { ...cleaned, newGroup, newStepIds: cloned.map(s => s.id) }
}

export function duplicateWithGroups(
  fragment: Step[],
  allNodes: Step[],
  groups?: StepGroup[],
): { steps: Step[]; groups: StepGroup[] } {
  const fullGroupIds = new Set<string>()
  const counts = new Map<string, number>()
  for (const n of fragment) {
    if (n.group_id) counts.set(n.group_id, (counts.get(n.group_id) ?? 0) + 1)
  }
  for (const [gid, count] of counts) {
    const span = getGroupSpan(allNodes, gid)
    if (span && span.steps.length === count) fullGroupIds.add(gid)
  }
  const newGroupMap = new Map<string, StepGroup>()
  for (const gid of fullGroupIds) {
    const orig = groups?.find(g => g.id === gid)
    newGroupMap.set(gid, {
      id: id(),
      name: `${orig?.name ?? '连招组'} · 副本`,
      color: orig?.color,
      collapsed: false,
    })
  }
  const cloned = duplicate(fragment).map(n => ({
    ...n,
    group_id: n.group_id && newGroupMap.has(n.group_id) ? newGroupMap.get(n.group_id)!.id : undefined,
  }))
  return { steps: cloned, groups: [...newGroupMap.values()] }
}

export function moveGroup(
  nodes: Step[],
  groups: StepGroup[] | undefined,
  groupId: string,
  direction: 'up' | 'down',
): { nodes: Step[]; groups: StepGroup[] } {
  const editable = nodes.slice(1, -1)
  const start = editable.findIndex(n => n.group_id === groupId)
  if (start === -1) return cleanupGroups(nodes, groups)
  let end = start
  while (end + 1 < editable.length && editable[end + 1].group_id === groupId) end++
  const movingIds = editable.slice(start, end + 1).map(n => n.id)
  if (direction === 'up') {
    if (start === 0) return cleanupGroups(nodes, groups)
    const prevG = editable[start - 1].group_id
    let target = start - 1
    if (prevG) {
      while (target > 0 && editable[target - 1].group_id === prevG) target--
    }
    return reorderSequenceMulti(nodes, movingIds, target, groups)
  }
  if (end >= editable.length - 1) return cleanupGroups(nodes, groups)
  const nextG = editable[end + 1].group_id
  let target = end + 2
  if (nextG) {
    while (target < editable.length && editable[target].group_id === nextG) target++
  }
  return reorderSequenceMulti(nodes, movingIds, target, groups)
}

export function moveSelection(
  nodes: Step[],
  groups: StepGroup[] | undefined,
  ids: string[],
  direction: 'up' | 'down',
): { nodes: Step[]; groups: StepGroup[] } {
  const editable = nodes.slice(1, -1)
  const pickedSet = new Set(ids)
  const indices = editable.map((n, i) => pickedSet.has(n.id) ? i : -1).filter(i => i >= 0)
  if (!indices.length) return cleanupGroups(nodes, groups)
  const movingIds = indices.map(i => editable[i].id)
  if (direction === 'up') {
    const first = indices[0]
    if (first === 0) return cleanupGroups(nodes, groups)
    let target = first - 1
    const prevG = editable[target].group_id
    if (prevG && !movingIds.every(id => editable.find(n => n.id === id)?.group_id === prevG)) {
      while (target > 0 && editable[target - 1].group_id === prevG) target--
    }
    return reorderSequenceMulti(nodes, movingIds, target, groups)
  }
  const last = indices[indices.length - 1]
  if (last >= editable.length - 1) return cleanupGroups(nodes, groups)
  let target = last + 2
  const nextG = editable[last + 1].group_id
  if (nextG && !movingIds.every(id => editable.find(n => n.id === id)?.group_id === nextG)) {
    while (target < editable.length && editable[target].group_id === nextG) target++
  }
  return reorderSequenceMulti(nodes, movingIds, target, groups)
}
