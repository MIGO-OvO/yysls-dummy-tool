import assert from 'node:assert/strict'
import test from 'node:test'
import {
  arrange, batchEditGaps, batchEditRows, cleanupGroups, connectNodes, createGroup,
  DEFAULT_GAP_US, DEFAULT_PRESS_US, diagnoseAxis, disconnect, duplicate, duplicateGroup, editBatch,
  editTime, endAt, estimateMashRapidTap, fromSeconds, gapAfter, insert, insertAtGap, isValidRapidTap, link, moveGroup,
  rapidTapCount, rapidTapSchedule, removeNodes, reorderSequence, reorderSequenceMulti, rowGapAfter, setAtoms, setLoop,
  step, supportsRapidTap, toSeconds, ungroupSteps, withNodes,
} from '../src/timing'
import presets from '../templates/presets.json'
import type { Project } from '../src/types'

const steps = () => link([step('start','开始'), step('action','A',1_000_000,650_000), step('action','B',1_770_000,60_000), step('end','结束',2_000_000)])

test('second inputs keep millisecond steps and existing microsecond precision', () => {
  for (const value of [1, 1000, 952_250, -30_125, 3_600_000_000]) {
    assert.equal(fromSeconds(toSeconds(value)), value)
  }
  const edited = editTime(steps(), 1, 'duration', fromSeconds('0.001'), 'push')
  assert.equal(edited[1].duration_us, 1000)
  assert.equal(gapAfter(edited, 1), 120_000)
})
test('650 / 700 / 120 ms with both editing modes', () => {
  const base = steps()
  assert.equal(gapAfter(base,1),120_000)
  const push = editTime(base,1,'duration',700_000,'push')
  assert.deepEqual([endAt(push[1]),push[2].start_us,gapAfter(push,1)],[1_700_000,1_820_000,120_000])
  const locked = editTime(base,1,'duration',700_000,'lock')
  assert.deepEqual([endAt(locked[1]),locked[2].start_us,gapAfter(locked,1)],[1_700_000,1_770_000,70_000])
  const overlap = editTime(locked,1,'release',1_800_125,'lock')
  assert.equal(gapAfter(overlap,1),-30_125)
})
test('gap ignores wait nodes and allows intentional overlap', () => {
  const base = steps()
  const nodes = link([...base.slice(0,2),step('wait','等待',1_660_000,1_000),...base.slice(2)])
  assert.equal(gapAfter(nodes,1),120_000)
  const edited = editTime(nodes,1,'gap',20_000,'lock')
  assert.equal(edited[1].duration_us,750_000)
  assert.equal(edited[3].start_us,1_770_000)
})
test('layout coordinates do not affect stored times, actions, or links', () => {
  const p: Project = JSON.parse(JSON.stringify(presets[0]))
  const original = structuredClone(p.rotation.nodes)
  p.rotation.layout = { positions: arrange(original),viewport:{ x:240,y:-90,zoom:0.73 } }
  assert.deepEqual(withNodes(p,p.rotation.nodes,true).rotation.nodes,original)
})
test('combination offsets and loop span remain in integral microseconds', () => {
  let nodes = steps()
  nodes = setAtoms(nodes,1,[{ at_us:1000,order:6,op:'down',code:'K162' },
    { at_us:651000,order:8,op:'up',code:'K162' }],'push')
  assert.equal(nodes[1].start_us,1_001_000)
  assert.deepEqual(nodes[1].atoms?.map(e => e.at_us),[0,650000])
  const body = [step('wait','节拍',0,80_000)]
  const loop = { ...step('loop','循环',0,240_000),count:3,gap_us:0,body }
  nodes = insert(nodes,nodes[2].id,[loop])
  nodes = setLoop(nodes,3,body,3,25_000,'push')
  assert.equal(nodes[3].duration_us,290_000)
  assert.throws(() => setLoop(nodes,3,body,257,0,'push'))
})

test('batch length and gap ripple together and preserve disconnected edges', () => {
  const nodes = link([
    step('start','开始'), { ...step('action','A',1_000_000,650_000), action:'charge' },
    { ...step('action','B',1_770_000,60_000), action:'light' },
    { ...step('action','C',2_000_000,100_000), action:'special' }, step('end','结束',3_000_000),
  ])
  const keymap: Project['keymap'] = JSON.parse(JSON.stringify(presets[0].keymap))
  const broken = disconnect(nodes,[nodes[1].id])
  const ids = [nodes[2].id,nodes[1].id]
  const pushed = editBatch(broken,ids,{ duration:700_000,gap:120_000,animation:750_000 },'push',keymap)
  assert.deepEqual(pushed.map(n=>n.start_us),[0,1_000_000,1_820_000,2_640_000,3_640_000])
  assert.deepEqual([gapAfter(pushed,1),gapAfter(pushed,2)],[120_000,120_000])
  assert.equal(pushed[1].next,null)
  assert.equal(pushed[1].animation_us,750_000)
  assert.equal(pushed[3].animation_us,undefined)
  const locked = editBatch(nodes,ids,{ duration:700_000 },'lock',keymap)
  assert.deepEqual(locked.map(n=>n.start_us),nodes.map(n=>n.start_us))
  assert.deepEqual([gapAfter(locked,1),gapAfter(locked,2)],[70_000,-470_000])
  assert.throws(()=>editBatch(nodes,ids,{duration:700_000,gap:120_000},'lock',keymap),/分开设置/)
})

test('reconnecting either endpoint changes adjacency, while layout and deletion retain other data', () => {
  const base = steps()
  const c = step('wait','C',1_900_000,20_000)
  const nodes = link([...base.slice(0,3),c,base[3]])
  const [start,a,b,,end] = nodes
  const draft=disconnect(nodes,[a.id])
  assert.deepEqual(draft.map(n=>n.start_us),nodes.map(n=>n.start_us))
  assert.deepEqual(connectNodes(draft,a.id,b.id),nodes)
  const moved = connectNodes(nodes,a.id,c.id)
  assert.deepEqual(moved.map(n=>n.id),[start.id,a.id,c.id,b.id,end.id])
  assert.equal(moved[1].next,c.id)
  const anchored = connectNodes(nodes,c.id,b.id,'target')
  assert.deepEqual(anchored.map(n=>n.id),[start.id,a.id,c.id,b.id,end.id])
  assert.equal(anchored[2].next,b.id)
  const removed = removeNodes(draft,[b.id])
  assert.equal(removed[1].next,null)
  const p: Project = JSON.parse(JSON.stringify(presets[0]))
  assert.deepEqual(withNodes(p,draft,true,1.61).rotation.nodes,draft)
})

test('sequence table reorder carries duration and trailing gap and recalculates start times', () => {
  // start@0, A@240ms(dur 60ms, gap 450ms), B@750ms(dur 100ms, gap 150ms), C@1000ms(dur 80ms, gap 120ms), end@1200ms
  const nodes = link([
    step('start', '开始'),
    { ...step('action', 'A', 240_000, 60_000), action: 'special' },
    { ...step('action', 'B', 750_000, 100_000), action: 'skill' },
    { ...step('action', 'C', 1_000_000, 80_000), action: 'light' },
    step('end', '结束', 1_200_000),
  ])
  // Move A (index 1) after C (index 3) -> order: B, C, A
  const reordered = reorderSequence(nodes, 1, 3)
  assert.deepEqual(reordered.map(n => n.label), ['开始', 'B', 'C', 'A', '结束'])
  // B starts at 240ms (dur 100, gap 150) -> C starts at 490ms (dur 80, gap 120) -> A starts at 690ms (dur 60, gap 450) -> End@1200ms
  assert.deepEqual(reordered.map(n => n.start_us), [0, 240_000, 490_000, 690_000, 1_200_000])
  assert.deepEqual([rowGapAfter(reordered, 1), rowGapAfter(reordered, 2), rowGapAfter(reordered, 3)], [150_000, 120_000, 450_000])
})

test('batchEditRows and batchEditGaps support set and delta in push/lock modes and insertAtGap', () => {
  const keymap: Project['keymap'] = JSON.parse(JSON.stringify(presets[0].keymap))
  const nodes = link([
    step('start', '开始'),
    { ...step('action', 'A', 100_000, 60_000), action: 'special' },
    { ...step('action', 'B', 300_000, 80_000), action: 'skill' },
    step('end', '结束', 500_000),
  ])
  const deltaRows = batchEditRows(
    nodes,
    [nodes[1].id, nodes[2].id],
    { duration: { op: 'delta', us: 20_000 }, direction: ['move_forward', 'move_left'], dirLeadUs: 15_000 },
    'push',
    keymap,
  )
  assert.deepEqual(deltaRows.slice(1, 3).map(n => n.duration_us), [80_000, 100_000])
  assert.deepEqual(deltaRows[1].direction, ['move_forward', 'move_left'])
  assert.equal(deltaRows[1].dir_lead_us, 15_000)
  assert.equal(deltaRows[2].start_us, 320_000)

  const setGaps = batchEditGaps(nodes, [0, 1], 'set', 50_000, 'push')
  assert.deepEqual(setGaps.map(n => n.start_us), [0, 50_000, 160_000, 360_000])

  const inserted = insertAtGap(nodes, 0, [{ ...step('action', '新', 0, 40_000), action: 'light' }])
  assert.equal(inserted[1].label, '新')
  assert.equal(inserted[2].start_us, 840_000)
})

test('diagnoseAxis detects key conflicts, negative gaps, and animation overrun without version warnings', () => {
  const p: Project = JSON.parse(JSON.stringify(presets[0]))
  p.game_version = ''
  p.rotation.nodes = link([
    step('start', '开始'),
    { ...step('action', 'A', 100_000, 200_000), action: 'skill', animation_us: 350_000 },
    { ...step('action', 'B', 250_000, 60_000), action: 'skill' },
    step('end', '结束', 500_000),
  ])
  const issues = diagnoseAxis(p)
  assert.ok(!issues.some(i => i.id === 'missing-version'))
  assert.ok(issues.some(i => i.severity === 'error' && i.title.includes('同键按住冲突')))
  assert.ok(issues.some(i => i.title.includes('动作重叠')))
  assert.ok(issues.some(i => i.title.includes('动画后摇未结束')))
})

test('defaults are 50ms press / 800ms gap and insert uses 800ms gap without trailing dead tail', () => {
  assert.equal(DEFAULT_PRESS_US, 50_000)
  assert.equal(DEFAULT_GAP_US, 800_000)
  let nodes = link([step('start', '开始'), step('end', '结束', 1_000_000)])
  nodes = insert(nodes, undefined, [{ ...step('action', 'A', 0, DEFAULT_PRESS_US), action: 'light' }])
  assert.deepEqual(nodes.map(n => n.start_us), [0, 0, 50_000])
  nodes = insert(nodes, nodes[1].id, [{ ...step('action', 'B', 0, DEFAULT_PRESS_US), action: 'skill' }])
  assert.deepEqual(nodes.map(n => n.start_us), [0, 0, 850_000, 900_000])
  assert.equal(rowGapAfter(nodes, 1), 800_000)
  const mid = insertAtGap(nodes, 1, [{ ...step('action', 'M', 0, DEFAULT_PRESS_US), action: 'special' }])
  assert.deepEqual(mid.map(n => n.label), ['开始', 'A', 'M', 'B', '结束'])
  assert.deepEqual([rowGapAfter(mid, 1), rowGapAfter(mid, 2)], [800_000, 800_000])
})

test('removeNodes auto-snaps remaining steps without inflating gaps', () => {
  const nodes = link([
    step('start', '开始'),
    { ...step('action', 'A', 100_000, 50_000), action: 'special' },
    { ...step('action', 'B', 950_000, 50_000), action: 'skill' },
    { ...step('action', 'C', 1_300_000, 60_000), action: 'light' },
    { ...step('action', 'D', 1_860_000, 40_000), action: 'heavy' },
    step('end', '结束', 2_000_000),
  ])
  // Deleting B: A(end 150ms) had 800ms gap -> C snaps to 950ms (gap 800ms), D keeps 500ms gap after C
  const delMid = removeNodes(nodes, [nodes[2].id])
  assert.deepEqual(delMid.map(n => n.label), ['开始', 'A', 'C', 'D', '结束'])
  assert.deepEqual(delMid.map(n => n.start_us), [0, 100_000, 950_000, 1_510_000, 1_650_000])
  assert.equal(rowGapAfter(delMid, 1), 800_000)

  // Deleting first step A: B snaps to leadGap (100ms)
  const delFirst = removeNodes(nodes, [nodes[1].id])
  assert.equal(delFirst[1].start_us, 100_000)

  // Deleting last step D: End snaps to endAt(C) + tailGap (100ms)
  const delLast = removeNodes(nodes, [nodes[4].id])
  assert.equal(delLast.at(-1)!.start_us, endAt(delLast[3]) + 100_000)

  // Deleting non-contiguous A and C: B snaps to 100ms, D keeps B's trailing gap (300ms)
  const delTwo = removeNodes(nodes, [nodes[1].id, nodes[3].id])
  assert.deepEqual(delTwo.map(n => n.label), ['开始', 'B', 'D', '结束'])
  assert.deepEqual(delTwo.map(n => n.start_us), [0, 100_000, 450_000, 590_000])

  // Deleting a negatively overlapped step clamps newly adjacent gap to >= 0
  const overlapped = link([
    step('start', '开始'),
    { ...step('action', 'X', 0, 200_000), action: 'special' },
    { ...step('action', 'Y', 100_000, 50_000), action: 'skill' },
    { ...step('action', 'Z', 400_000, 50_000), action: 'light' },
    step('end', '结束', 500_000),
  ])
  const delOverlap = removeNodes(overlapped, [overlapped[2].id])
  assert.equal(rowGapAfter(delOverlap, 1), 0)
  assert.equal(delOverlap[2].start_us, 200_000)

  // Deleting all editable steps resets end to 0
  const empty = removeNodes(nodes, nodes.slice(1, -1).map(n => n.id))
  assert.deepEqual(empty.map(n => n.start_us), [0, 0])
})

test('reorderSequenceMulti and combo groups preserve contiguity, duplicate, and cleanup', () => {
  const base = link([
    step('start', '开始'),
    { ...step('action', 'A', 0, 50_000), action: 'special' },
    { ...step('action', 'B', 150_000, 50_000), action: 'skill' },
    { ...step('action', 'C', 300_000, 50_000), action: 'light' },
    { ...step('action', 'D', 500_000, 50_000), action: 'heavy' },
    step('end', '结束', 600_000),
  ])
  // Multi-drag non-contiguous [A, C] to after D (editable idx 4)
  const multi = reorderSequenceMulti(base, [base[1].id, base[3].id], 4)
  assert.deepEqual(multi.nodes.slice(1, -1).map(n => n.label), ['B', 'D', 'A', 'C'])

  // Create group from non-contiguous [A, C]: gathers A and C contiguously at A's slot
  const g1 = createGroup(base, [], [base[1].id, base[3].id], '起手爆发', 'matcha')
  assert.deepEqual(g1.nodes.slice(1, -1).map(n => n.label), ['A', 'C', 'B', 'D'])
  assert.equal(g1.nodes[1].group_id, g1.group.id)
  assert.equal(g1.nodes[2].group_id, g1.group.id)
  assert.equal(g1.nodes[3].group_id, undefined)

  // Inserting into gap between A and C keeps new step inside the group
  const inside = insertAtGap(g1.nodes, 1, [{ ...step('action', 'M', 0, 50_000), action: 'follow' }])
  assert.equal(inside[2].group_id, g1.group.id)

  // Dragging external D strictly inside [A, M, C] (index 1) snaps outside so group isn't split
  const snapped = reorderSequenceMulti(inside, [inside[5].id], 1, g1.groups)
  const groupIndices = snapped.nodes.slice(1, -1).map((n, i) => n.group_id === g1.group.id ? i : -1).filter(i => i >= 0)
  assert.equal(groupIndices[groupIndices.length - 1] - groupIndices[0] + 1, groupIndices.length)

  // Move whole group down past B
  const moved = moveGroup(g1.nodes, g1.groups, g1.group.id, 'down')
  assert.deepEqual(moved.nodes.slice(1, -1).map(n => n.label), ['B', 'A', 'C', 'D'])

  // Duplicate group creates fresh step IDs + new group after original with 800ms gap
  const dup = duplicateGroup(moved.nodes, moved.groups, g1.group.id)
  assert.equal(dup.groups.length, 2)
  assert.deepEqual(dup.nodes.slice(1, -1).map(n => n.label), ['B', 'A', 'C', 'A', 'C', 'D'])

  // Deleting all members of original group removes it via cleanupGroups
  const origIds = dup.nodes.filter(n => n.group_id === g1.group.id).map(n => n.id)
  const afterDel = cleanupGroups(removeNodes(dup.nodes, origIds), dup.groups)
  assert.equal(afterDel.groups.length, 1)
  assert.equal(afterDel.groups[0].id, dup.newGroup.id)

  // Ungroup clears group_id and removes group entry
  const ungrouped = ungroupSteps(afterDel.nodes, afterDel.groups, [dup.newGroup.id])
  assert.equal(ungrouped.groups.length, 0)
  assert.ok(ungrouped.nodes.every(n => n.group_id === undefined))
})

test('rapidTap math, presets, batch edit, clone/setAtoms, and diagnostics behave accurately', () => {
  const cfg = { interval_us: 40_000, hold_us: 20_000 }
  assert.equal(isValidRapidTap(cfg), true)
  assert.equal(isValidRapidTap({ interval_us: 20_000, hold_us: 20_000 }), false)
  assert.equal(isValidRapidTap({ interval_us: 4_000, hold_us: 1_000 }), false)

  assert.equal(rapidTapCount(200_000, cfg), 5)
  assert.equal(rapidTapCount(122_000, cfg), 3)
  assert.equal(rapidTapCount(135_000, cfg), 4)
  assert.equal(rapidTapCount(0, cfg), 1)
  assert.deepEqual(rapidTapSchedule(10_000, 122_000, cfg), [
    [10_000, 30_000],
    [50_000, 70_000],
    [90_000, 110_000],
  ])

  const estimated = estimateMashRapidTap([
    { start_us: 520_000, duration_us: 50_000 },
    { start_us: 640_000, duration_us: 45_000 },
    { start_us: 760_000, duration_us: 48_000 },
  ])
  assert.equal(estimated.interval_us, 120_000)
  assert.equal(estimated.hold_us, 48_000)

  const keymap: Project['keymap'] = JSON.parse(JSON.stringify(presets[0].keymap))
  assert.equal(supportsRapidTap({ kind: 'action', action: 'special' }, keymap), true)
  assert.equal(supportsRapidTap({ kind: 'action', action: 'switch_scroll' }, keymap), false)
  assert.equal(supportsRapidTap({ kind: 'wait' }, keymap), false)
  assert.equal(supportsRapidTap({ kind: 'combo', literal_input: true, atoms: [{ at_us: 0, order: 0, op: 'down', code: 'K69' }, { at_us: 10_000, order: 1, op: 'up', code: 'K69' }] }, keymap), false)

  const nodes = link([
    step('start', '开始'),
    { ...step('action', 'A', 100_000, 200_000), action: 'special' },
    { ...step('action', 'B', 350_000, 30_000), action: 'charge' },
    { ...step('action', 'C', 400_000, 0), action: 'switch_scroll' },
    step('end', '结束', 500_000),
  ])
  const enabled = batchEditRows(nodes, [nodes[1].id, nodes[2].id, nodes[3].id], { rapidTap: cfg }, 'push', keymap)
  assert.deepEqual(enabled[1].rapid_tap, cfg)
  assert.deepEqual(enabled[2].rapid_tap, cfg)
  assert.equal(enabled[3].rapid_tap, undefined)

  const cloned = duplicate(enabled)
  assert.deepEqual(cloned[1].rapid_tap, cfg)
  cloned[1].rapid_tap!.interval_us = 60_000
  assert.equal(enabled[1].rapid_tap?.interval_us, 40_000)

  const cleared = batchEditRows(enabled, [nodes[1].id, nodes[2].id], { rapidTap: null }, 'push', keymap)
  assert.equal(cleared[1].rapid_tap, undefined)
  assert.equal(cleared[2].rapid_tap, undefined)

  const asLiteral = setAtoms(enabled, 1, [{ at_us: 0, order: 1, op: 'down', code: 'K69' }, { at_us: 50_000, order: 2, op: 'up', code: 'K69' }], 'push')
  assert.equal(asLiteral[1].rapid_tap, undefined)

  const p: Project = JSON.parse(JSON.stringify(presets[0]))
  p.rotation.nodes = link([
    step('start', '开始'),
    { ...step('action', '蓄力', 100_000, 40_000), action: 'charge', rapid_tap: cfg },
    { ...step('action', '滚轮', 200_000, 0), action: 'switch_scroll', rapid_tap: cfg },
    step('end', '结束', 300_000),
  ])
  const rapidIssues = diagnoseAxis(p)
  assert.ok(rapidIssues.some(i => i.severity === 'warn' && i.title.includes('蓄力动作开启了速点')))
  assert.ok(rapidIssues.some(i => i.severity === 'warn' && i.title.includes('速点窗口仅触发 1 次')))
  assert.ok(rapidIssues.some(i => i.severity === 'error' && i.title.includes('滚轮绑定不支持速点')))
})
