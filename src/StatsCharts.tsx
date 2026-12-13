import { useMemo, useState } from 'react'
import { Activity, Layers, Pin, Sparkles, TrendingUp, X } from 'lucide-react'
import type { AnalyzedRun, ExtendedGroupStats, SkillAggregate } from './analytics'
import { aggregateSkills, buildDpsDistribution } from './analytics'
import { Button, fmt, stamp } from './ui'

const SERIES_COLORS = [
  { stroke: 'var(--accent)', text: 'var(--accent-text)', tint: 'var(--accent-tint)' },
  { stroke: 'var(--green-fill)', text: 'var(--green-text)', tint: 'var(--green-tint)' },
  { stroke: 'var(--indigo)', text: 'var(--indigo-text)', tint: 'var(--indigo-tint)' },
  { stroke: 'var(--teal)', text: 'var(--teal-text)', tint: 'var(--teal-tint)' },
  { stroke: 'var(--label-2)', text: 'var(--label)', tint: 'var(--bg-grouped)' },
]

function compactNum(v: number): string {
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}亿`
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)}万`
  return fmt(Math.round(v))
}

function niceBounds(values: number[]): { min: number; max: number; ticks: number[] } {
  const valid = values.filter(Number.isFinite)
  if (!valid.length) return { min: 0, max: 100, ticks: [0, 50, 100] }
  let lo = Math.min(...valid)
  let hi = Math.max(...valid)
  if (hi - lo < 1e-6) {
    const pad = Math.max(1, Math.abs(hi) * 0.08)
    lo -= pad
    hi += pad
  } else {
    const pad = (hi - lo) * 0.14
    lo = Math.max(0, lo - pad)
    hi += pad
  }
  const ticks = [lo, lo + (hi - lo) * 0.5, hi]
  return { min: lo, max: hi, ticks }
}

export function TrendLineChart({
  analyzed,
  statsA,
  statsB,
  selectedKey,
  onSelectRun,
}: {
  analyzed: AnalyzedRun[]
  statsA: ExtendedGroupStats | null
  statsB: ExtendedGroupStats | null
  selectedKey: string | null
  onSelectRun: (key: string | null) => void
}) {
  const [mode, setMode] = useState<'dps' | 'damage' | 'overlay'>('dps')
  const [overlayMetric, setOverlayMetric] = useState<string>('crit')
  const [hoverKey, setHoverKey] = useState<string | null>(null)

  const included = useMemo(() => analyzed.filter(r => r.included && r.dps != null), [analyzed])
  const skillOptions = useMemo(() => aggregateSkills(analyzed).slice(0, 6).map(s => s.name), [analyzed])
  const hasCrit = useMemo(() => included.some(r => r.composition?.crit_pct != null), [included])

  const effectiveOverlay = useMemo(() => {
    if (overlayMetric === 'crit' && !hasCrit && skillOptions.length > 0) return `skill_cnt:${skillOptions[0]}`
    return overlayMetric
  }, [hasCrit, overlayMetric, skillOptions])

  const activeKey = hoverKey ?? selectedKey
  const activeRun = useMemo(() => included.find(r => r.key === activeKey) ?? null, [included, activeKey])

  if (!included.length) return null

  const getPrimary = (r: AnalyzedRun): number => (mode === 'damage' ? (r.damage ?? 0) : (r.dps ?? 0))
  const getSecondary = (r: AnalyzedRun): number | null => {
    if (mode !== 'overlay') return null
    if (effectiveOverlay === 'crit') return r.composition?.crit_pct ?? null
    if (effectiveOverlay === 'affinity') return r.composition?.affinity_pct ?? null
    if (effectiveOverlay.startsWith('skill_cnt:')) {
      const name = effectiveOverlay.slice(10)
      return r.skills.find(s => s.name === name)?.count ?? null
    }
    if (effectiveOverlay.startsWith('skill_dmg:')) {
      const name = effectiveOverlay.slice(10)
      return r.skills.find(s => s.name === name)?.damage ?? null
    }
    return null
  }

  const W = 820
  const H = 196
  const padL = 68
  const padR = mode === 'overlay' ? 62 : 24
  const padT = 20
  const padB = 34
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const primaryBounds = niceBounds(included.map(getPrimary))
  const secVals = included.map(getSecondary).filter((v): v is number => v != null)
  const secBounds = niceBounds(secVals.length ? secVals : [0, 100])

  const xAt = (idx: number) =>
    included.length === 1 ? padL + plotW / 2 : padL + (idx / (included.length - 1)) * plotW
  const yPrimary = (v: number) =>
    padT + plotH - ((v - primaryBounds.min) / Math.max(1e-6, primaryBounds.max - primaryBounds.min)) * plotH
  const ySecondary = (v: number) =>
    padT + plotH - ((v - secBounds.min) / Math.max(1e-6, secBounds.max - secBounds.min)) * plotH

  const runsA = included.map((r, i) => ({ r, i })).filter(x => x.r.group === 'A')
  const runsB = included.map((r, i) => ({ r, i })).filter(x => x.r.group === 'B')
  const linePath = (pts: { x: number; y: number }[]) =>
    pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const areaPath = (pts: { x: number; y: number }[]) => {
    if (pts.length < 2) return ''
    const base = padT + plotH
    return `${linePath(pts)} L${pts[pts.length - 1].x.toFixed(1)},${base} L${pts[0].x.toFixed(1)},${base} Z`
  }

  const ptsA = runsA.map(({ r, i }) => ({ x: xAt(i), y: yPrimary(getPrimary(r)), r }))
  const ptsB = runsB.map(({ r, i }) => ({ x: xAt(i), y: yPrimary(getPrimary(r)), r }))
  const ptsSec = mode === 'overlay'
    ? included
      .map((r, i) => ({ r, i, v: getSecondary(r) }))
      .filter((x): x is { r: AnalyzedRun; i: number; v: number } => x.v != null)
      .map(x => ({ x: xAt(x.i), y: ySecondary(x.v), r: x.r, v: x.v }))
    : []

  const meanA = mode === 'damage' ? statsA?.meanDamage : statsA?.mean
  const meanB = mode === 'damage' ? statsB?.meanDamage : statsB?.mean
  const secLabel = effectiveOverlay === 'crit' ? '会心率 (%)'
    : effectiveOverlay === 'affinity' ? '会意率 (%)'
      : effectiveOverlay.startsWith('skill_cnt:') ? `${effectiveOverlay.slice(10)} 次数`
        : effectiveOverlay.startsWith('skill_dmg:') ? `${effectiveOverlay.slice(10)} 总伤` : ''

  return <section className="panel content-panel chart-card">
    <div className="panel-title chart-header">
      <TrendingUp size={16} />
      <h2>多维伤害演进折线图</h2>
      <div className="segment compact-seg" role="tablist" aria-label="折线维度切换">
        <button type="button" className={mode === 'dps' ? 'on' : ''} onClick={() => setMode('dps')}>秒伤演进</button>
        <button type="button" className={mode === 'damage' ? 'on' : ''} onClick={() => setMode('damage')}>总伤演进</button>
        <button type="button" className={mode === 'overlay' ? 'on' : ''} onClick={() => setMode('overlay')}>技能/会心双轴</button>
      </div>
      {mode === 'overlay' && (
        <select aria-label="副轴叠加维度" className="chart-select" value={effectiveOverlay} onChange={e => setOverlayMetric(e.target.value)}>
          <option value="crit">会心率 %</option>
          <option value="affinity">会意率 %</option>
          {skillOptions.map(name => <option key={`cnt:${name}`} value={`skill_cnt:${name}`}>{name} · 释放次数</option>)}
          {skillOptions.map(name => <option key={`dmg:${name}`} value={`skill_dmg:${name}`}>{name} · 技能总伤</option>)}
        </select>
      )}
      <span className="spacer" />
      {selectedKey && (
        <Button icon={<X size={12} />} onClick={() => onSelectRun(null)}>取消锁定</Button>
      )}
      <span className="chart-legend">
        {runsA.length > 0 && <span><i style={{ background: 'var(--accent)' }} />A 组</span>}
        {runsB.length > 0 && <span><i style={{ background: 'var(--green-fill)' }} />B 组</span>}
        {mode === 'overlay' && secVals.length > 0 && <span><i style={{ background: 'var(--indigo)' }} />{secLabel}</span>}
      </span>
    </div>
    <div className="content chart-body">
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="打桩轮次多维伤害折线图">
        <defs>
          <linearGradient id="grad-a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="grad-b" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--green-fill)" stopOpacity="0.15" />
            <stop offset="100%" stopColor="var(--green-fill)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {primaryBounds.ticks.map((tk, idx) => {
          const y = yPrimary(tk)
          return <g key={idx}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--hairline)" strokeWidth="1" />
            <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="12" fill="var(--label-2)" className="svg-mono">{compactNum(tk)}</text>
          </g>
        })}
        {mode === 'overlay' && secVals.length > 0 && secBounds.ticks.map((tk, idx) => {
          const y = ySecondary(tk)
          const label = effectiveOverlay === 'crit' || effectiveOverlay === 'affinity'
            ? `${tk.toFixed(0)}%`
            : effectiveOverlay.startsWith('skill_cnt:') ? `${Math.round(tk)}` : compactNum(tk)
          return <text key={`sec-${idx}`} x={W - padR + 8} y={y + 4} textAnchor="start" fontSize="12" fill="var(--indigo-text)" className="svg-mono">{label}</text>
        })}
        {mode === 'dps' && statsA && statsA.n >= 3 && (
          <rect
            x={padL}
            y={yPrimary(statsA.p75)}
            width={plotW}
            height={Math.max(1, yPrimary(statsA.p25) - yPrimary(statsA.p75))}
            fill="var(--accent)"
            opacity="0.08"
          />
        )}
        {meanA != null && (
          <line x1={padL} y1={yPrimary(meanA)} x2={W - padR} y2={yPrimary(meanA)} stroke="var(--accent)" strokeOpacity="0.45" strokeDasharray="4 4" />
        )}
        {meanB != null && (
          <line x1={padL} y1={yPrimary(meanB)} x2={W - padR} y2={yPrimary(meanB)} stroke="var(--green-fill)" strokeOpacity="0.55" strokeDasharray="4 4" />
        )}
        {ptsA.length >= 2 && <path d={areaPath(ptsA)} fill="url(#grad-a)" />}
        {ptsB.length >= 2 && <path d={areaPath(ptsB)} fill="url(#grad-b)" />}
        {ptsA.length >= 2 && <path d={linePath(ptsA)} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
        {ptsB.length >= 2 && <path d={linePath(ptsB)} fill="none" stroke="var(--green-fill)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
        {ptsSec.length >= 2 && <path d={linePath(ptsSec)} fill="none" stroke="var(--indigo)" strokeWidth="1.9" strokeDasharray="5 3" strokeLinejoin="round" />}
        {included.map((r, i) => {
          const x = xAt(i)
          const showTick = included.length <= 14 || i === 0 || i === included.length - 1 || i % Math.ceil(included.length / 8) === 0
          return showTick ? (
            <text key={`x-${r.key}`} x={x} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--label-2)" className="svg-mono">#{i + 1}</text>
          ) : null
        })}
        {ptsSec.map(pt => (
          <circle key={`sc-${pt.r.key}`} cx={pt.x} cy={pt.y} r="3.2" fill="var(--bg-elevated)" stroke="var(--indigo)" strokeWidth="2" />
        ))}
        {included.map((r, i) => {
          const x = xAt(i)
          const y = yPrimary(getPrimary(r))
          const isSelected = selectedKey === r.key
          const isHover = activeKey === r.key
          const col = r.group === 'B' ? 'var(--green-fill)' : 'var(--accent)'
          return <g
            key={r.key}
            className="chart-hit"
            onMouseEnter={() => setHoverKey(r.key)}
            onMouseLeave={() => setHoverKey(null)}
            onClick={() => onSelectRun(isSelected ? null : r.key)}
          >
            <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={isHover ? col : 'transparent'} strokeOpacity="0.22" strokeWidth="1.5" />
            <rect x={x - 10} y={padT} width="20" height={plotH} fill="transparent" />
            <circle cx={x} cy={y} r={isSelected ? 6 : isHover ? 5.2 : 3.8} fill={isSelected ? col : 'var(--bg-elevated)'} stroke={col} strokeWidth="2.4" />
          </g>
        })}
      </svg>
      <div className="chart-inspector">
        {activeRun ? (
          <>
            <span className="mode-pill">
              {selectedKey === activeRun.key && <Pin size={11} />}
              {activeRun.roundLabel} · {activeRun.run.project_name ?? '单轮'}
            </span>
            <span>总伤 <b>{fmt(activeRun.damage)}</b></span>
            <span>秒伤 <b className="dps-cell">{fmt(activeRun.dps)}</b></span>
            {activeRun.composition?.crit_pct != null && <span>会心 <b>{activeRun.composition.crit_pct.toFixed(0)}%</b></span>}
            {activeRun.skills.slice(0, 3).map(sk => (
              <span key={sk.name} className="chart-skill-tag">
                {sk.name}{sk.count != null ? ` ×${sk.count}` : ''} {compactNum(sk.damage)}
              </span>
            ))}
            <span className="spacer" />
            <small className="muted">{activeRun.run.created_at ? stamp(activeRun.run.created_at) : ''} · 点击数据点可锁定对比</small>
          </>
        ) : (
          <small className="muted">悬停或点击折线数据点，可查看当轮总伤、秒伤与前序核心技能明细（共 {included.length} 轮有效样本）</small>
        )}
      </div>
    </div>
  </section>
}

export function SkillAnalyticsPanel({
  analyzed,
  selectedRun,
  hasGroupB,
}: {
  analyzed: AnalyzedRun[]
  selectedRun: AnalyzedRun | null
  hasGroupB: boolean
}) {
  const [tab, setTab] = useState<'breakdown' | 'trend' | 'ab'>('breakdown')
  const [trendMetric, setTrendMetric] = useState<'share' | 'damage' | 'count'>('share')

  const skillsAll = useMemo(() => aggregateSkills(analyzed), [analyzed])
  const skillsA = useMemo(() => aggregateSkills(analyzed, 'A'), [analyzed])
  const skillsB = useMemo(() => aggregateSkills(analyzed, 'B'), [analyzed])
  const runsWithSkills = useMemo(() => analyzed.filter(r => r.skills.length > 0 && !r.run.exclusion), [analyzed])

  if (!skillsAll.length) {
    return <section className="panel content-panel">
      <div className="panel-title"><Layers size={16} /><h2>技能伤害统计与占比</h2></div>
      <div className="content">
        <p className="muted">暂无关联的技能明细数据。请在「结算截图与 OCR」中使用「批量重识」或完成带游戏面板的打桩截图后查看。</p>
      </div>
    </section>
  }

  const effectiveTab = tab === 'ab' && !hasGroupB ? 'breakdown' : tab
  const topSkills = skillsAll.slice(0, 8)
  const stackedTop = topSkills.slice(0, 4)
  const topSumShare = stackedTop.reduce((s, sk) => s + (sk.meanSharePct ?? 0), 0)

  return <section className="panel content-panel">
    <div className="panel-title chart-header">
      <Layers size={16} />
      <h2>{selectedRun && effectiveTab === 'breakdown' ? `技能构成 · ${selectedRun.roundLabel} vs 均值` : '技能伤害构成与次数统计'}</h2>
      <div className="segment compact-seg" role="tablist" aria-label="技能视角切换">
        <button type="button" className={effectiveTab === 'breakdown' ? 'on' : ''} onClick={() => setTab('breakdown')}>技能均值明细</button>
        <button type="button" className={effectiveTab === 'trend' ? 'on' : ''} onClick={() => setTab('trend')}>技能趋势折线</button>
        {hasGroupB && <button type="button" className={effectiveTab === 'ab' ? 'on' : ''} onClick={() => setTab('ab')}>A/B 技能对比</button>}
      </div>
      {effectiveTab === 'trend' && (
        <select aria-label="技能折线指标" className="chart-select" value={trendMetric} onChange={e => setTrendMetric(e.target.value as 'share' | 'damage' | 'count')}>
          <option value="share">伤害占比 %</option>
          <option value="damage">技能总伤</option>
          <option value="count">释放次数</option>
        </select>
      )}
      <span className="spacer" />
      <span className="sub-count">{runsWithSkills.length} 轮含技能明细</span>
    </div>
    <div className="content skill-panel-body">
      {effectiveTab === 'breakdown' && (
        <>
          {topSumShare > 0 && (
            <div className="stacked-bar-wrap">
              <div className="stacked-bar" aria-label="核心技能平均伤害占比条">
                {stackedTop.map((sk, idx) => (
                  <div
                    key={sk.name}
                    className="stacked-seg"
                    style={{ width: `${Math.max(2, sk.meanSharePct ?? 0)}%`, background: SERIES_COLORS[idx % SERIES_COLORS.length].stroke }}
                    title={`${sk.name}: ${(sk.meanSharePct ?? 0).toFixed(1)}%`}
                  />
                ))}
                {topSumShare < 99.5 && (
                  <div className="stacked-seg" style={{ width: `${Math.max(1, 100 - topSumShare)}%`, background: 'var(--fill-2)' }} title={`其他技能: ${(100 - topSumShare).toFixed(1)}%`} />
                )}
              </div>
              <div className="stacked-legend">
                {stackedTop.map((sk, idx) => (
                  <span key={sk.name}>
                    <i style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length].stroke }} />
                    {sk.name} <code>{sk.meanSharePct != null ? `${sk.meanSharePct.toFixed(1)}%` : '—'}</code>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="table-scroll skill-table">
            <table>
              <thead>
                <tr>
                  <th>技能名称</th>
                  <th>平均次数</th>
                  <th>平均总伤</th>
                  <th>单次均伤</th>
                  <th>占比</th>
                  {selectedRun && <th>{selectedRun.roundLabel} 对比</th>}
                </tr>
              </thead>
              <tbody>
                {topSkills.map((sk, idx) => {
                  const pinSk = selectedRun?.skills.find(s => s.name === sk.name)
                  const dmgDelta = pinSk && sk.meanDamage > 0 ? ((pinSk.damage - sk.meanDamage) / sk.meanDamage) * 100 : null
                  const col = SERIES_COLORS[idx % SERIES_COLORS.length]
                  return <tr key={sk.name}>
                    <td>
                      <span className="skill-name-cell">
                        <i className="skill-dot" style={{ background: col.stroke }} />
                        <b>{sk.name}</b>
                        <small className="muted">({sk.rounds}轮)</small>
                      </span>
                    </td>
                    <td className="mono-cell">
                      {sk.meanCount != null ? (
                        <>
                          {sk.meanCount.toFixed(1)}
                          {sk.minCount !== sk.maxCount && <small className="muted"> ({sk.minCount}–{sk.maxCount})</small>}
                        </>
                      ) : '—'}
                    </td>
                    <td className="mono-cell"><b>{compactNum(sk.meanDamage)}</b></td>
                    <td className="mono-cell">{sk.meanPerCast != null ? compactNum(sk.meanPerCast) : '—'}</td>
                    <td>
                      <div className="share-cell">
                        <div className="share-track">
                          <div className="share-fill" style={{ width: `${Math.min(100, sk.meanSharePct ?? 0)}%`, background: col.stroke }} />
                        </div>
                        <span className="mono-cell">{sk.meanSharePct != null ? `${sk.meanSharePct.toFixed(1)}%` : '—'}</span>
                      </div>
                    </td>
                    {selectedRun && (
                      <td className="mono-cell">
                        {pinSk ? (
                          <span className={`diff-pill ${dmgDelta != null && dmgDelta >= 0 ? 'up' : 'down'}`}>
                            {pinSk.count != null ? `${pinSk.count}次 · ` : ''}
                            {dmgDelta != null ? `${dmgDelta >= 0 ? '+' : ''}${dmgDelta.toFixed(1)}%` : compactNum(pinSk.damage)}
                          </span>
                        ) : '—'}
                      </td>
                    )}
                  </tr>
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {effectiveTab === 'trend' && (
        <MultiSkillTrendSvg runs={runsWithSkills} skills={skillsAll.slice(0, 4)} metric={trendMetric} />
      )}

      {effectiveTab === 'ab' && hasGroupB && (
        <div className="table-scroll skill-table">
          <table>
            <thead>
              <tr><th>技能</th><th>A 组均伤 / 次数</th><th>B 组均伤 / 次数</th><th>B 较 A 差异</th></tr>
            </thead>
            <tbody>
              {skillsAll.slice(0, 8).map(sk => {
                const a = skillsA.find(x => x.name === sk.name)
                const b = skillsB.find(x => x.name === sk.name)
                const pct = a && b && a.meanDamage > 0 ? ((b.meanDamage - a.meanDamage) / a.meanDamage) * 100 : null
                return <tr key={sk.name}>
                  <td><b>{sk.name}</b></td>
                  <td className="mono-cell">{a ? `${compactNum(a.meanDamage)}${a.meanCount != null ? ` (${a.meanCount.toFixed(1)}次)` : ''}` : '—'}</td>
                  <td className="mono-cell">{b ? `${compactNum(b.meanDamage)}${b.meanCount != null ? ` (${b.meanCount.toFixed(1)}次)` : ''}` : '—'}</td>
                  <td>{pct != null ? <span className={`diff-pill ${pct >= 0 ? 'up' : 'down'}`}>{pct >= 0 ? '+' : ''}{pct.toFixed(1)}%</span> : '—'}</td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  </section>
}

function MultiSkillTrendSvg({
  runs,
  skills,
  metric,
}: {
  runs: AnalyzedRun[]
  skills: SkillAggregate[]
  metric: 'share' | 'damage' | 'count'
}) {
  const W = 540
  const H = 216
  const padL = 56
  const padR = 16
  const padT = 16
  const padB = 30
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const getVal = (r: AnalyzedRun, skillName: string): number | null => {
    const sk = r.skills.find(s => s.name === skillName)
    if (!sk) return null
    if (metric === 'count') return sk.count ?? null
    if (metric === 'damage') return sk.damage
    return sk.share_pct ?? (r.damage && r.damage > 0 ? (sk.damage / r.damage) * 100 : null)
  }

  const allVals = runs.flatMap(r => skills.map(s => getVal(r, s.name))).filter((v): v is number => v != null)
  const bounds = niceBounds(allVals.length ? allVals : [0, 50])
  const xAt = (idx: number) => (runs.length === 1 ? padL + plotW / 2 : padL + (idx / (runs.length - 1)) * plotW)
  const yAt = (v: number) => padT + plotH - ((v - bounds.min) / Math.max(1e-6, bounds.max - bounds.min)) * plotH

  return <div className="skill-trend-wrap">
    <div className="chart-legend">
      {skills.map((s, idx) => (
        <span key={s.name}><i style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length].stroke }} />{s.name}</span>
      ))}
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="核心技能轮次折线图">
      {bounds.ticks.map((tk, idx) => {
        const y = yAt(tk)
        const txt = metric === 'share' ? `${tk.toFixed(0)}%` : metric === 'count' ? `${Math.round(tk)}` : compactNum(tk)
        return <g key={idx}>
          <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--hairline)" strokeWidth="1" />
          <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="12" fill="var(--label-2)" className="svg-mono">{txt}</text>
        </g>
      })}
      {runs.map((r, i) => {
        const showTick = runs.length <= 10 || i === 0 || i === runs.length - 1 || i % Math.ceil(runs.length / 6) === 0
        return showTick ? (
          <text key={r.key} x={xAt(i)} y={H - 6} textAnchor="middle" fontSize="12" fill="var(--label-2)" className="svg-mono">#{i + 1}</text>
        ) : null
      })}
      {skills.map((sk, sIdx) => {
        const col = SERIES_COLORS[sIdx % SERIES_COLORS.length].stroke
        const pts = runs
          .map((r, i) => ({ x: xAt(i), v: getVal(r, sk.name) }))
          .filter((p): p is { x: number; v: number } => p.v != null)
          .map(p => ({ x: p.x, y: yAt(p.v) }))
        if (!pts.length) return null
        const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
        return <g key={sk.name}>
          {pts.length >= 2 && <path d={d} fill="none" stroke={col} strokeWidth="2.1" strokeLinejoin="round" />}
          {pts.map((p, idx) => <circle key={idx} cx={p.x} cy={p.y} r="3.2" fill="var(--bg-elevated)" stroke={col} strokeWidth="2" />)}
        </g>
      })}
    </svg>
  </div>
}

export function DistributionAndCritPanel({
  analyzed,
  statsA,
  statsB,
}: {
  analyzed: AnalyzedRun[]
  statsA: ExtendedGroupStats | null
  statsB: ExtendedGroupStats | null
}) {
  const includedA = useMemo(() => (statsA?.includedRuns ?? []).map(r => r.dps!), [statsA])
  const includedB = useMemo(() => (statsB?.includedRuns ?? []).map(r => r.dps!), [statsB])
  const distA = useMemo(() => buildDpsDistribution(includedA), [includedA])
  const distB = useMemo(() => buildDpsDistribution(includedB), [includedB])

  const compRuns = useMemo(() => analyzed.filter(r => r.included && r.composition != null), [analyzed])
  const avgComp = useMemo(() => {
    if (!compRuns.length) return null
    const avg = (pick: (r: AnalyzedRun) => number | null | undefined) => {
      const vals = compRuns.map(pick).filter((v): v is number => v != null)
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
    }
    return {
      crit: avg(r => r.composition?.crit_pct),
      affinity: avg(r => r.composition?.affinity_pct),
      normal: avg(r => r.composition?.normal_pct),
      abrasion: avg(r => r.composition?.abrasion_pct),
    }
  }, [compRuns])

  if (!distA && !distB) return null

  const renderRangeBar = (label: string, dist: NonNullable<ReturnType<typeof buildDpsDistribution>>, color: string, tint: string) => {
    const span = Math.max(1, dist.max - dist.min)
    const pct = (v: number) => Math.max(0, Math.min(100, ((v - dist.min) / span) * 100))
    const maxBin = Math.max(1, ...dist.bins.map(b => b.count))
    return <div className="dist-block">
      <div className="between">
        <b>{label}</b>
        <span className="shot-badge">{`波动率 CV ${dist.cvPct.toFixed(2)}%`}</span>
      </div>
      <div className="quantile-track" title={`Min ${fmt(dist.min)} / P25 ${fmt(dist.p25)} / 中位 ${fmt(dist.median)} / P75 ${fmt(dist.p75)} / Max ${fmt(dist.max)}`}>
        <div className="quantile-iqr" style={{ left: `${pct(dist.p25)}%`, width: `${Math.max(4, pct(dist.p75) - pct(dist.p25))}%`, background: tint, borderColor: color }} />
        <div className="quantile-median" style={{ left: `${pct(dist.median)}%`, background: color }} />
      </div>
      <div className="quantile-labels">
        <span>最小 {fmt(Math.round(dist.min))}</span>
        <span>P25–P75 {fmt(Math.round(dist.p25))}–{fmt(Math.round(dist.p75))}</span>
        <span>最大 {fmt(Math.round(dist.max))}</span>
      </div>
      {dist.bins.length > 0 && includedA.length + includedB.length >= 4 && (
        <div className="mini-hist" aria-label={`${label} 秒伤频数分布`}>
          {dist.bins.map((b, i) => (
            <div key={i} className="mini-hist-col" title={`${fmt(Math.round(b.from))} – ${fmt(Math.round(b.to))}: ${b.count} 轮`}>
              <div className="mini-hist-bar" style={{ height: `${Math.max(8, (b.count / maxBin) * 100)}%`, background: color, opacity: b.count ? 0.85 : 0.16 }} />
              <span>{b.count || ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  }

  return <section className="panel content-panel">
    <div className="panel-title">
      <Activity size={16} />
      <h2>秒伤波动分布与伤害构成</h2>
      <span className="spacer" />
      <Sparkles size={14} className="muted" />
    </div>
    <div className="content dist-panel-body">
      {distA && renderRangeBar('A 组秒伤区间', distA, 'var(--accent)', 'var(--accent-tint)')}
      {distB && renderRangeBar('B 组秒伤区间', distB, 'var(--green-fill)', 'var(--green-tint)')}

      {avgComp ? (
        <div className="crit-summary">
          <div className="between">
            <b>平均伤害构成（{compRuns.length} 轮）</b>
            <small className="muted">会心率波动观察</small>
          </div>
          <div className="stacked-bar">
            <div className="stacked-seg" style={{ width: `${avgComp.crit}%`, background: 'var(--accent)' }} title={`会心 ${avgComp.crit.toFixed(1)}%`} />
            <div className="stacked-seg" style={{ width: `${avgComp.affinity}%`, background: 'var(--indigo)' }} title={`会意 ${avgComp.affinity.toFixed(1)}%`} />
            <div className="stacked-seg" style={{ width: `${avgComp.normal}%`, background: 'var(--green-fill)' }} title={`普通 ${avgComp.normal.toFixed(1)}%`} />
            <div className="stacked-seg" style={{ width: `${avgComp.abrasion}%`, background: 'var(--label-3)' }} title={`擦伤 ${avgComp.abrasion.toFixed(1)}%`} />
          </div>
          <div className="stacked-legend">
            <span><i style={{ background: 'var(--accent)' }} />会心 <code>{avgComp.crit.toFixed(1)}%</code></span>
            <span><i style={{ background: 'var(--indigo)' }} />会意 <code>{avgComp.affinity.toFixed(1)}%</code></span>
            <span><i style={{ background: 'var(--green-fill)' }} />普通 <code>{avgComp.normal.toFixed(1)}%</code></span>
            <span><i style={{ background: 'var(--label-3)' }} />擦伤 <code>{avgComp.abrasion.toFixed(1)}%</code></span>
          </div>
        </div>
      ) : (
        <div className="crit-summary">
          <b>调度与时长稳定性</b>
          <p className="muted">截图包含「伤害构成」面板时将自动汇总平均会心 / 会意占比，用于区分面板暴击运气与手法差异。</p>
        </div>
      )}
    </div>
  </section>
}
