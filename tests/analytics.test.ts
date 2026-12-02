import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aggregateSkills, buildAnalyzedRuns, buildDpsDistribution, computeGroupStats } from '../src/analytics'
import type { ImageSummary, RunSummary } from '../src/types'

function makeRun(idx: number, dps: number, damage: number, skills: { name: string; count?: number; damage: number; share_pct?: number }[], group: 'A' | 'B' = 'A', crit?: number): RunSummary {
  return {
    id: `run-${group}-${idx}`,
    task_id: 'task-1',
    round: idx,
    group,
    created_at: new Date(Date.UTC(2026, 11, 3, 0, idx, 0)).toISOString(),
    project_id: 'p1',
    project_name: '纯唐',
    build_name: '裂石·钧',
    gear_name: group === 'A' ? '装备 A' : '装备 B',
    elapsed_us: 60_000_000,
    exclusion: '',
    settlement: {
      damage,
      dps,
      duration_us: 60_000_000,
      timing_note: '',
      image_id: `img-${group}-${idx}`,
      observation: '',
      exclusion: '',
      include_outside_tolerance: false,
      ocr: {
        text: '',
        engine_language: 'zh-Hans-CN',
        region: { x: 0, y: 0, width: 3840, height: 2160, dpi: 144, scale: 2, language: '' },
        damage,
        dps,
        duration_us: 60_000_000,
        skills,
        composition: crit != null ? { crit_pct: crit, affinity_pct: 5, normal_pct: 100 - crit - 5, abrasion_pct: 0 } : null,
      },
    },
  }
}

test('buildAnalyzedRuns, computeGroupStats, and aggregateSkills compute multi-dimensional stats', () => {
  const runs: RunSummary[] = [
    makeRun(0, 140_000, 8_400_000, [
      { name: '拨雪寻春', count: 22, damage: 3_400_000, share_pct: 40.5 },
      { name: '横刀安西军', count: 100, damage: 1_360_000, share_pct: 16.2 },
    ], 'A', 93),
    makeRun(1, 142_000, 8_520_000, [
      { name: '拨雪寻春', count: 23, damage: 3_500_000, share_pct: 41.1 },
      { name: '横刀安西军', count: 101, damage: 1_380_000, share_pct: 16.2 },
    ], 'A', 95),
    makeRun(2, 138_000, 8_280_000, [
      { name: '拨雪寻春', count: 21, damage: 3_300_000, share_pct: 39.9 },
    ], 'A', 91),
    {
      ...makeRun(3, 199_999, 12_000_000, [{ name: '拨雪寻春', count: 30, damage: 5_000_000 }], 'A', 99),
      exclusion: '手动排除',
    },
  ]

  const analyzed = buildAnalyzedRuns(runs, [])
  assert.equal(analyzed.length, 4)
  assert.equal(analyzed[3].included, false)

  const statsA = computeGroupStats(analyzed, 'A')!
  assert.equal(statsA.n, 3)
  assert.equal(Math.round(statsA.mean), 140_000)
  assert.equal(statsA.median, 140_000)
  assert.equal(statsA.min, 138_000)
  assert.equal(statsA.max, 142_000)
  assert.equal(Math.round(statsA.meanCritPct!), 93)

  const skills = aggregateSkills(analyzed, 'A')
  assert.equal(skills[0].name, '拨雪寻春')
  assert.equal(skills[0].rounds, 3)
  assert.equal(Math.round(skills[0].meanDamage), 3_400_000)
  assert.equal(skills[0].minCount, 21)
  assert.equal(skills[0].maxCount, 23)
  assert.equal(skills[0].series.length, 3)
  assert.ok(skills[0].meanPerCast! > 150_000)

  const dist = buildDpsDistribution([138_000, 140_000, 142_000])!
  assert.equal(dist.min, 138_000)
  assert.equal(dist.max, 142_000)
  assert.equal(dist.bins.reduce((s, b) => s + b.count, 0), 3)
})

test('buildAnalyzedRuns falls back to linked image OCR when settlement lacks OCR', () => {
  const run: RunSummary = {
    id: 'run-linked',
    task_id: null,
    round: 0,
    group: 'A',
    elapsed_us: 60_000_000,
    exclusion: '',
    settlement: null,
  }
  const images: ImageSummary[] = [{
    info: { id: 'shot-1', width: 3840, height: 2160, dpi: 144, source: '燕云十六声', created_at: '2026-12-03T00:00:00Z', run_id: 'run-linked' },
    bytes: 1024,
    reading: {
      error: null,
      ocr: {
        text: '',
        engine_language: 'zh-Hans-CN',
        region: { x: 0, y: 0, width: 3840, height: 2160, dpi: 144, scale: 2, language: '' },
        damage: 8_547_000,
        dps: null,
        duration_us: null,
        skills: [{ name: '拨雪寻春', count: 23, damage: 3_472_736, share_pct: 40.6 }],
        composition: null,
      },
    },
  }]
  const [item] = buildAnalyzedRuns([run], images)
  assert.equal(item.damage, 8_547_000)
  assert.equal(item.dps, Math.round(8_547_000 / 60))
  assert.equal(item.skills.length, 1)
})
