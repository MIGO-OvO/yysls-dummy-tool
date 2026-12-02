import type { HitComposition, ImageSummary, Metrics, RunSummary, SkillBreakdown } from './types'

export interface AnalyzedRun {
  key: string
  run: RunSummary
  index: number
  group: 'A' | 'B'
  roundLabel: string
  damage: number | null
  dps: number | null
  durationSec: number | null
  included: boolean
  skills: SkillBreakdown[]
  composition: HitComposition | null
  metrics?: Metrics
}

export interface ExtendedGroupStats {
  n: number
  mean: number
  median: number
  min: number
  max: number
  stdDev: number
  cvPct: number
  p25: number
  p75: number
  meanDamage: number | null
  meanCritPct: number | null
  meanAffinityPct: number | null
  includedRuns: AnalyzedRun[]
}

export interface SkillSeriesPoint {
  key: string
  roundLabel: string
  index: number
  damage: number
  count: number | null
  sharePct: number | null
}

export interface SkillAggregate {
  name: string
  rounds: number
  meanDamage: number
  minDamage: number
  maxDamage: number
  meanCount: number | null
  minCount: number | null
  maxCount: number | null
  meanPerCast: number | null
  meanSharePct: number | null
  series: SkillSeriesPoint[]
}

export interface DpsBin {
  from: number
  to: number
  count: number
  label: string
}

export interface DpsDistribution {
  min: number
  p25: number
  median: number
  p75: number
  max: number
  mean: number
  stdDev: number
  cvPct: number
  bins: DpsBin[]
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function buildAnalyzedRuns(runs: RunSummary[], images: ImageSummary[]): AnalyzedRun[] {
  const imageById = new Map<string, ImageSummary>()
  const imageByRunId = new Map<string, ImageSummary>()
  for (const img of images) {
    imageById.set(img.info.id, img)
    if (img.info.run_id && !imageByRunId.has(img.info.run_id)) {
      imageByRunId.set(img.info.run_id, img)
    }
  }

  const ordered = [...runs].sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0
    const tb = b.created_at ? Date.parse(b.created_at) : 0
    if (ta !== tb) return ta - tb
    return (a.round ?? 0) - (b.round ?? 0)
  })

  return ordered.map((run, idx) => {
    const linkedImg =
      (run.settlement?.image_id ? imageById.get(run.settlement.image_id) : undefined) ??
      (run.id ? imageByRunId.get(run.id) : undefined)
    const ocr = run.settlement?.ocr ?? linkedImg?.reading.ocr ?? null
    const group: 'A' | 'B' = run.group === 'B' ? 'B' : 'A'
    const durationUs = run.settlement?.duration_us ?? ocr?.duration_us ?? run.elapsed_us ?? null
    const durationSec = durationUs != null && durationUs > 0 ? durationUs / 1_000_000 : null
    const damage = run.settlement?.damage ?? ocr?.damage ?? null
    const dps =
      run.settlement?.dps ??
      ocr?.dps ??
      (damage != null && durationSec != null && durationSec > 0 ? Math.round(damage / durationSec) : null)

    return {
      key: run.id ?? `${run.task_id ?? 'single'}-${run.round}-${idx}`,
      run,
      index: idx,
      group,
      roundLabel: `${group}#${(run.round ?? idx) + 1}`,
      damage,
      dps,
      durationSec,
      included: !run.exclusion && dps != null,
      skills: ocr?.skills ?? [],
      composition: ocr?.composition ?? null,
      metrics: run.metrics,
    }
  })
}

export function computeGroupStats(analyzed: AnalyzedRun[], group?: 'A' | 'B'): ExtendedGroupStats | null {
  const includedRuns = analyzed.filter(
    r => r.included && r.dps != null && (group == null || r.group === group),
  )
  if (!includedRuns.length) return null
  const sorted = includedRuns.map(r => r.dps!).sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((acc, v) => acc + v, 0) / n
  const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n
  const stdDev = Math.sqrt(variance)
  const cvPct = mean > 0 ? (stdDev / mean) * 100 : 0

  const dmgs = includedRuns.map(r => r.damage).filter((v): v is number => v != null)
  const crits = includedRuns.map(r => r.composition?.crit_pct).filter((v): v is number => v != null)
  const affs = includedRuns.map(r => r.composition?.affinity_pct).filter((v): v is number => v != null)

  return {
    n,
    mean,
    median: quantile(sorted, 0.5),
    min: sorted[0],
    max: sorted[n - 1],
    stdDev,
    cvPct,
    p25: quantile(sorted, 0.25),
    p75: quantile(sorted, 0.75),
    meanDamage: dmgs.length ? dmgs.reduce((a, b) => a + b, 0) / dmgs.length : null,
    meanCritPct: crits.length ? crits.reduce((a, b) => a + b, 0) / crits.length : null,
    meanAffinityPct: affs.length ? affs.reduce((a, b) => a + b, 0) / affs.length : null,
    includedRuns,
  }
}

export function aggregateSkills(analyzed: AnalyzedRun[], group?: 'A' | 'B'): SkillAggregate[] {
  const filtered = analyzed.filter(
    r => r.skills.length > 0 && !r.run.exclusion && (group == null || r.group === group),
  )
  const byName = new Map<string, SkillSeriesPoint[]>()
  for (const r of filtered) {
    for (const sk of r.skills) {
      if (!sk.name || !Number.isFinite(sk.damage) || sk.damage <= 0) continue
      const sharePct =
        sk.share_pct ??
        (r.damage != null && r.damage > 0 ? Math.round((sk.damage / r.damage) * 1000) / 10 : null)
      const list = byName.get(sk.name) ?? []
      list.push({
        key: r.key,
        roundLabel: r.roundLabel,
        index: r.index,
        damage: sk.damage,
        count: sk.count ?? null,
        sharePct,
      })
      byName.set(sk.name, list)
    }
  }

  const out: SkillAggregate[] = []
  for (const [name, series] of byName.entries()) {
    const dmgs = series.map(s => s.damage)
    const meanDamage = dmgs.reduce((a, b) => a + b, 0) / dmgs.length
    const counts = series.map(s => s.count).filter((c): c is number => c != null && c > 0)
    const shares = series.map(s => s.sharePct).filter((p): p is number => p != null)
    const perCastVals = series
      .filter(s => s.count != null && s.count > 0)
      .map(s => s.damage / s.count!)

    out.push({
      name,
      rounds: series.length,
      meanDamage,
      minDamage: Math.min(...dmgs),
      maxDamage: Math.max(...dmgs),
      meanCount: counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : null,
      minCount: counts.length ? Math.min(...counts) : null,
      maxCount: counts.length ? Math.max(...counts) : null,
      meanPerCast: perCastVals.length ? perCastVals.reduce((a, b) => a + b, 0) / perCastVals.length : null,
      meanSharePct: shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : null,
      series,
    })
  }
  return out.sort((a, b) => b.meanDamage - a.meanDamage)
}

export function buildDpsDistribution(values: number[]): DpsDistribution | null {
  const valid = values.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (!valid.length) return null
  const n = valid.length
  const min = valid[0]
  const max = valid[n - 1]
  const mean = valid.reduce((a, b) => a + b, 0) / n
  const stdDev = Math.sqrt(valid.reduce((a, b) => a + (b - mean) ** 2, 0) / n)
  const cvPct = mean > 0 ? (stdDev / mean) * 100 : 0

  const binCount = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(n))))
  const span = Math.max(1, max - min)
  const step = span / binCount
  const bins: DpsBin[] = Array.from({ length: binCount }, (_, i) => {
    const from = min + i * step
    const to = i === binCount - 1 ? max : min + (i + 1) * step
    return {
      from,
      to,
      count: 0,
      label: from >= 10000 ? `${(from / 10000).toFixed(1)}w` : `${Math.round(from)}`,
    }
  })
  for (const v of valid) {
    const idx = span <= 1 ? 0 : Math.min(binCount - 1, Math.floor(((v - min) / span) * binCount))
    bins[idx].count += 1
  }

  return {
    min,
    p25: quantile(valid, 0.25),
    median: quantile(valid, 0.5),
    p75: quantile(valid, 0.75),
    max,
    mean,
    stdDev,
    cvPct,
    bins,
  }
}
