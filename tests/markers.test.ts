import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatMarkerOffset, normalizeControls, resolveMarkerTarget } from '../src/markers'
import type { IssueMarker, Step } from '../src/types'

const sampleNodes: Step[] = [
  { id: 'start', kind: 'start', label: '开始', start_us: 0, duration_us: 0 },
  { id: 's1', kind: 'action', label: '飞鸿踏雪', start_us: 100_000, duration_us: 80_000, action: 'special' },
  { id: 's2', kind: 'action', label: '焚此心', start_us: 400_000, duration_us: 900_000, action: 'charge' },
  { id: 'end', kind: 'end', label: '结束', start_us: 1_500_000, duration_us: 0 },
]

test('normalizeControls merges legacy 4-key workspace controls with boot test_mark', () => {
  const boot = { record: 8, stop: 9, test_start: 10, test_stop: 11, test_mark: 7 }
  assert.deepEqual(normalizeControls({ record: 8, stop: 9, test_start: 10, test_stop: 11 }, boot), boot)
  assert.deepEqual(normalizeControls({ record: 6, test_mark: 12 }, boot), {
    record: 6,
    stop: 9,
    test_start: 10,
    test_stop: 11,
    test_mark: 12,
  })
  assert.deepEqual(normalizeControls(undefined, boot), boot)
})

test('resolveMarkerTarget resolves inside-step, post-step gap, fallback timestamp, and pre-start', () => {
  const inside: IssueMarker = {
    id: 'm1',
    at_us: 150_000,
    step_id: 's1',
    step_index: 1,
    step_label: '飞鸿踏雪',
    step_start_us: 100_000,
    step_end_us: 180_000,
    next_step_id: 's2',
    next_step_label: '焚此心',
    note: '',
  }
  const r1 = resolveMarkerTarget(inside, sampleNodes)
  assert.equal(r1.step?.id, 's1')
  assert.equal(r1.stepIndex, 1)
  assert.equal(r1.inGap, false)
  assert.equal(r1.prevStep, undefined)
  assert.equal(formatMarkerOffset(inside), '步骤内 +0.050 s')

  const gap: IssueMarker = {
    ...inside,
    id: 'm2',
    at_us: 260_000,
  }
  const r2 = resolveMarkerTarget(gap, sampleNodes)
  assert.equal(r2.step?.id, 's1')
  assert.equal(r2.inGap, true)
  assert.equal(r2.gapIndex, 1)
  assert.equal(formatMarkerOffset(gap), '结束后 +0.080 s')

  // Fallback by timestamp when original step_id no longer exists
  const replaced: IssueMarker = {
    ...inside,
    id: 'm3',
    step_id: 'deleted-id',
    at_us: 650_000,
    step_index: 2,
  }
  const r3 = resolveMarkerTarget(replaced, sampleNodes)
  assert.equal(r3.step?.id, 's2')
  assert.equal(r3.stepIndex, 2)
  assert.equal(r3.prevStep?.id, 's1')

  const preStart: IssueMarker = {
    id: 'm4',
    at_us: 20_000,
    step_id: null,
    step_index: 0,
    step_label: '起手前',
    step_start_us: null,
    step_end_us: null,
    next_step_id: 's1',
    next_step_label: '飞鸿踏雪',
    note: '',
  }
  const r4 = resolveMarkerTarget(preStart, sampleNodes)
  assert.equal(r4.step, undefined)
  assert.equal(r4.stepIndex, 0)
  assert.equal(r4.gapIndex, 0)
  assert.equal(formatMarkerOffset(preStart), '起手前')
})
