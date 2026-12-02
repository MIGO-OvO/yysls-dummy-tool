import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { BarChart3, Camera, Check, Copy, Crop, Download, Edit3, Flag, Images, RefreshCw, ScanLine, Trash2, Upload } from 'lucide-react'
import type { Evidence, ImageInfo, ImageSummary, IssueMarker, Region, RunSummary, Settlement, Task } from './types'
import { buildAnalyzedRuns, computeGroupStats } from './analytics'
import { DistributionAndCritPanel, SkillAnalyticsPanel, TrendLineChart } from './StatsCharts'
import { formatMarkerOffset } from './markers'
import { call, download, pick, type Guard } from './ipc'
import { Button, ConfirmDialog, Empty, Field, IconButton, NumberField, fmt, stamp } from './ui'
import { fromSeconds, seconds, toSeconds } from './timing'
import { useSavedState } from './workspace'

type Refresh = () => Promise<unknown>

function compactWan(v: number | null | undefined): string {
  if (v == null) return '—'
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}亿`
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)}万`
  return fmt(v)
}

export function Screenshots({
  images, selected, select, targetUI, hasTarget, active, capture, refresh, guard,
  runs, tasks, deleteImage, deleteRun, onUpdateRunMarkers, onJumpToMarker,
}: {
  images: ImageSummary[]; selected: string; select: (id: string) => void; targetUI: ReactNode
  hasTarget: boolean; active: boolean; capture: (delayMs: number) => void; refresh: Refresh; guard: Guard
  runs: RunSummary[]; tasks: Task[]; deleteImage: (id: string) => void; deleteRun: (id: string) => void
  onUpdateRunMarkers: (runId: string, markers: IssueMarker[]) => Promise<void>
  onJumpToMarker: (projectId: string | undefined, runId: string, stepId?: string | null) => void
}) {
  const [subView, setSubView] = useSavedState<'shots' | 'stats'>('results-subview', 'shots')
  const [taskFilter, setTaskFilter] = useSavedState('results-task-filter', '')
  const [projectFilter, setProjectFilter] = useSavedState('results-project-filter', '')
  const [selectedRunKey, setSelectedRunKey] = useState<string | null>(null)
  const [reRecognizing, setReRecognizing] = useState(false)
  const [deletingShot, setDeletingShot] = useState<ImageSummary | null>(null)
  const [deletingRun, setDeletingRun] = useState<RunSummary | null>(null)
  const [editingRun, setEditingRun] = useState<RunSummary | null>(null)
  const [inspectMarkersRunId, setInspectMarkersRunId] = useState<string | null>(null)

  const item = images.find(image => image.info.id === selected) ?? images[0]
  const [delay, setDelay] = useSavedState('screenshot-delay', 3000)
  const [importing, setImporting] = useState(false)

  function addImage() {
    guard(async () => {
      const path = await pick(['png', 'jpg', 'jpeg'], '结算截图')
      if (!path) return
      setImporting(true)
      try {
        const info = await call<ImageInfo>('import_image', { path, dpi: 96 })
        await refresh()
        select(info.id)
      } finally { setImporting(false) }
    })
  }

  function recognizeAll(onlyMissing: boolean) {
    guard(async () => {
      setReRecognizing(true)
      try {
        await call('recognize_all_images', { onlyMissing })
        await refresh()
      } finally { setReRecognizing(false) }
    })
  }

  const projectOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const r of runs) {
      if (r.project_id && r.project_name && !seen.has(r.project_id)) {
        seen.set(r.project_id, `${r.project_name}${r.build_name ? ` · ${r.build_name}` : ''}`)
      }
    }
    return [...seen.entries()]
  }, [runs])

  const visibleRuns = useMemo(() => {
    return runs.filter(r =>
      (!taskFilter || r.task_id === taskFilter) &&
      (!projectFilter || r.project_id === projectFilter),
    )
  }, [runs, taskFilter, projectFilter])

  const analyzed = useMemo(() => buildAnalyzedRuns(visibleRuns, images), [visibleRuns, images])
  const statsA = useMemo(() => computeGroupStats(analyzed, 'A'), [analyzed])
  const statsB = useMemo(() => computeGroupStats(analyzed, 'B'), [analyzed])
  const selectedRun = useMemo(() => analyzed.find(r => r.key === selectedRunKey) ?? null, [analyzed, selectedRunKey])

  return <div className="results-shell">
    <div className="results-subnav">
      <div className="segment sub-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={subView === 'shots'} className={subView === 'shots' ? 'on' : ''} onClick={() => setSubView('shots')}>
          <Images size={14} />结算截图与 OCR ({images.length})
        </button>
        <button type="button" role="tab" aria-selected={subView === 'stats'} className={subView === 'stats' ? 'on' : ''} onClick={() => setSubView('stats')}>
          <BarChart3 size={14} />打桩轮次与统计对比 ({runs.length})
        </button>
      </div>
      <span className="spacer" />
      {subView === 'shots' && images.length > 0 && (
        <div className="row">
          <Button icon={<RefreshCw size={14} />} disabled={active || reRecognizing} onClick={() => recognizeAll(true)}>
            {reRecognizing ? '批量识别中…' : '补全待识截图'}
          </Button>
          <Button icon={<ScanLine size={14} />} disabled={active || reRecognizing} onClick={() => recognizeAll(false)}>
            全部重识
          </Button>
        </div>
      )}
      {subView === 'stats' && (
        <div className="row">
          <select aria-label="按排轴方案筛选" value={projectFilter} onChange={e => setProjectFilter(e.target.value)}>
            <option value="">全部方案</option>
            {projectOptions.map(([pid, label]) => <option key={pid} value={pid}>{label}</option>)}
          </select>
          <select aria-label="按测试任务筛选" value={taskFilter} onChange={e => setTaskFilter(e.target.value)}>
            <option value="">全部打桩轮次</option>
            {tasks.map(t => <option key={t.id} value={t.id}>{t.name} · {t.a.project.build.name}</option>)}
          </select>
          <Button icon={<Download size={14} />} disabled={!visibleRuns.length} onClick={() => guard(async () => {
            const csvText = await call<string>('export_runs_csv', { taskId: taskFilter || null })
            await download(`yysls-runs-${new Date().toISOString().slice(0, 10)}.csv`, csvText)
          })}>导出 CSV 报表</Button>
        </div>
      )}
    </div>

    {subView === 'shots' ? (
      <div className="shot-gallery">
        <aside className="panel content-panel shot-library">
          <div className="panel-title"><Images size={16} /><h2>截图历史</h2><span className="spacer" />{images.length}</div>
          <div className="content">
            {targetUI}
            <div className="shot-actions">
              <NumberField label="截图倒计时" unit="s" min={0} max={60} value={delay / 1000} onValue={n => setDelay(Math.round(n * 1000))} />
              <Button primary icon={<Camera size={15} />} disabled={!hasTarget || active || importing} onClick={() => capture(delay)}>截取窗口</Button>
              <Button icon={<Upload size={15} />} disabled={active || importing} onClick={addImage}>{importing ? '导入中…' : '导入图片'}</Button>
            </div>
          </div>
          <div className="content list shot-list">
            {images.map(image => {
              const ocr = image.reading.ocr
              const hasReading = ocr && (ocr.damage != null || ocr.dps != null)
              const hasErr = Boolean(image.reading.error || (ocr && !hasReading))
              return <div key={image.info.id} className={`lib-item ${image === item ? 'on' : ''}`}>
                <button type="button" className="lib-select" onClick={() => select(image.info.id)}>
                  <div className="shot-item-head">
                    <b>{stamp(image.info.created_at)}</b>
                    <span className={`shot-badge ${hasReading ? 'ok' : hasErr ? 'bad' : ''}`}>
                      {hasReading ? '已读' : hasErr ? '待框选' : '未识'}
                    </span>
                  </div>
                  <small>{image.info.source || '截图'}</small>
                  {hasReading && <small className="shot-item-nums">{fmt(ocr?.damage)} · {fmt(ocr?.dps)}/s</small>}
                </button>
                <IconButton label={`删除截图 ${stamp(image.info.created_at)}`} onClick={() => setDeletingShot(image)}>
                  <Trash2 size={13} />
                </IconButton>
              </div>
            })}
            {!images.length && <Empty>暂无截图</Empty>}
          </div>
        </aside>
        <section className="panel content-panel">
          {item ? <ScreenshotPreview key={item.info.id} item={item} guard={guard} refresh={refresh} active={active} />
            : <div className="shot-empty"><Camera size={32} /><Empty>截取窗口或导入图片</Empty></div>}
        </section>
      </div>
    ) : (
      <div className="stats-view">
        {(statsA || statsB) && (
          <div className="stats-cards">
            {statsA && <div className="panel content-panel stat-card">
              <div className="panel-title">
                <h2>A 组统计</h2><span className="spacer" />
                <span className="shot-badge">CV {statsA.cvPct.toFixed(2)}%</span>
                <span className="mode-pill">有效 {statsA.n} 轮</span>
              </div>
              <div className="content stat-grid">
                <div><span>平均秒伤</span><strong>{fmt(Math.round(statsA.mean))}</strong></div>
                <div><span>中位秒伤</span><strong>{fmt(Math.round(statsA.median))}</strong></div>
                <div>
                  <span>区间 (最小 / 最大)</span>
                  <code>{fmt(Math.round(statsA.min))} — {fmt(Math.round(statsA.max))}</code>
                  {(statsA.meanDamage != null || statsA.meanCritPct != null) && (
                    <small className="stat-sub">
                      {statsA.meanDamage != null ? `均总伤 ${compactWan(statsA.meanDamage)}` : ''}
                      {statsA.meanDamage != null && statsA.meanCritPct != null ? ' · ' : ''}
                      {statsA.meanCritPct != null ? `均会心 ${statsA.meanCritPct.toFixed(1)}%` : ''}
                    </small>
                  )}
                </div>
              </div>
            </div>}
            {statsB && <div className="panel content-panel stat-card">
              <div className="panel-title">
                <h2>B 组统计</h2><span className="spacer" />
                {statsA && <span className={`diff-pill ${statsB.mean >= statsA.mean ? 'up' : 'down'}`}>
                  较 A {statsB.mean >= statsA.mean ? '+' : ''}{((statsB.mean - statsA.mean) / (statsA.mean || 1) * 100).toFixed(2)}%
                </span>}
                <span className="shot-badge">CV {statsB.cvPct.toFixed(2)}%</span>
                <span className="mode-pill">有效 {statsB.n} 轮</span>
              </div>
              <div className="content stat-grid">
                <div><span>平均秒伤</span><strong>{fmt(Math.round(statsB.mean))}</strong></div>
                <div><span>中位秒伤</span><strong>{fmt(Math.round(statsB.median))}</strong></div>
                <div>
                  <span>区间 (最小 / 最大)</span>
                  <code>{fmt(Math.round(statsB.min))} — {fmt(Math.round(statsB.max))}</code>
                  {(statsB.meanDamage != null || statsB.meanCritPct != null) && (
                    <small className="stat-sub">
                      {statsB.meanDamage != null ? `均总伤 ${compactWan(statsB.meanDamage)}` : ''}
                      {statsB.meanDamage != null && statsB.meanCritPct != null ? ' · ' : ''}
                      {statsB.meanCritPct != null ? `均会心 ${statsB.meanCritPct.toFixed(1)}%` : ''}
                    </small>
                  )}
                </div>
              </div>
            </div>}
          </div>
        )}

        <TrendLineChart
          analyzed={analyzed}
          statsA={statsA}
          statsB={statsB}
          selectedKey={selectedRunKey}
          onSelectRun={setSelectedRunKey}
        />

        {(statsA || statsB) && (
          <div className="stats-charts-grid">
            <SkillAnalyticsPanel analyzed={analyzed} selectedRun={selectedRun} hasGroupB={Boolean(statsB)} />
            <DistributionAndCritPanel analyzed={analyzed} statsA={statsA} statsB={statsB} />
          </div>
        )}

        <section className="panel content-panel">
          <div className="panel-title"><BarChart3 size={16} /><h2>打桩历史与调度误差</h2><span className="spacer" /><span className="sub-count">{visibleRuns.length} 条记录</span></div>
          <div className="content">
            {!visibleRuns.length ? <Empty>暂无打桩执行记录，前往「打桩测试」运行一轮后自动记录。</Empty> : (
              <div className="table-scroll runs-table">
                <table>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>组别 / 轮次</th>
                      <th>方案与装备</th>
                      <th>总伤</th>
                      <th>秒伤</th>
                      <th>核心技能 / 会心</th>
                      <th>调度误差 (P50 / P95 / Max / Drift)</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analyzed.slice().reverse().map((ar, idx) => {
                      const r = ar.run
                      const isPinned = selectedRunKey === ar.key
                      const topSk = ar.skills[0]
                      return <tr
                        key={r.id ?? `${r.task_id}-${r.round}-${idx}`}
                        className={isPinned ? 'run-row-pinned' : ''}
                        onClick={() => ar.included && setSelectedRunKey(isPinned ? null : ar.key)}
                      >
                        <td>{r.created_at ? stamp(r.created_at) : '—'}</td>
                        <td><span className="mode-pill">{r.group ?? 'A'} · #{r.round + 1}</span></td>
                        <td><b>{r.project_name ?? '—'}</b><br /><small className="muted">{r.build_name} · {r.gear_name}</small></td>
                        <td className="mono-cell">{fmt(ar.damage)}</td>
                        <td><strong className="dps-cell">{fmt(ar.dps)}</strong></td>
                        <td>
                          {topSk ? (
                            <span className="run-skill-summary">
                              <b>{topSk.name}</b>
                              {topSk.count != null ? ` ×${topSk.count}` : ''}
                              {topSk.share_pct != null ? ` (${topSk.share_pct.toFixed(1)}%)` : ''}
                              {ar.composition?.crit_pct != null && <small className="muted"> · 会心 {ar.composition.crit_pct.toFixed(0)}%</small>}
                            </span>
                          ) : '—'}
                        </td>
                        <td>{r.metrics ? `${r.metrics.p50_us} / ${r.metrics.p95_us} / ${r.metrics.max_us} / ${r.metrics.drift_us} µs` : '—'}</td>
                        <td>
                          <div className="row">
                            <span className={`shot-badge ${!r.exclusion ? 'ok' : 'bad'}`}>
                              {r.exclusion ? r.exclusion : '已纳入'}
                            </span>
                            {(r.markers?.length ?? 0) > 0 && r.id && (
                              <button type="button" className="marker-pill compact" onClick={e => { e.stopPropagation(); setInspectMarkersRunId(r.id!) }}>
                                <Flag size={11} />{r.markers!.length} 处
                              </button>
                            )}
                          </div>
                        </td>
                        <td onClick={e => e.stopPropagation()}>
                          <div className="row">
                            {r.id && <IconButton label="录入或修改结算" onClick={() => setEditingRun(r)}><Edit3 size={13} /></IconButton>}
                            {(r.markers?.length ?? 0) > 0 && r.id && (
                              <IconButton label="查看问题点" onClick={() => setInspectMarkersRunId(r.id!)}><Flag size={13} /></IconButton>
                            )}
                            {(r.settlement?.image_id || images.some(img => img.info.run_id === r.id)) && (
                              <IconButton label="查看结算截图" onClick={() => {
                                const imgId = r.settlement?.image_id ?? images.find(img => img.info.run_id === r.id)?.info.id
                                if (imgId) { select(imgId); setSubView('shots') }
                              }}>
                                <Camera size={13} />
                              </IconButton>
                            )}
                            {r.id && <IconButton label="删除本轮记录" onClick={() => setDeletingRun(r)}><Trash2 size={13} /></IconButton>}
                          </div>
                        </td>
                      </tr>
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    )}

    {deletingShot && <ConfirmDialog
      title="删除截图"
      message={`确定删除截图「${stamp(deletingShot.info.created_at)}」及其 OCR 识别数据吗？`}
      onCancel={() => setDeletingShot(null)}
      onConfirm={() => { deleteImage(deletingShot.info.id); setDeletingShot(null) }}
    />}
    {deletingRun && deletingRun.id && <ConfirmDialog
      title="删除打桩轮次"
      message={`确定删除「${deletingRun.project_name ?? '该轮'} (#${deletingRun.round + 1})」的测试记录吗？`}
      onCancel={() => setDeletingRun(null)}
      onConfirm={() => { deleteRun(deletingRun.id!); setDeletingRun(null) }}
    />}
    {editingRun && editingRun.id && (
      <SettlementDialog
        run={editingRun}
        onCancel={() => setEditingRun(null)}
        onSave={settlement => guard(async () => {
          await call('update_run_settlement', { id: editingRun.id, settlement })
          await refresh()
          setEditingRun(null)
        })}
      />
    )}
    {(() => {
      const inspectRun = inspectMarkersRunId ? runs.find(r => r.id === inspectMarkersRunId) : undefined
      return inspectRun && inspectRun.id ? (
        <MarkersDialog
          run={inspectRun}
          onCancel={() => setInspectMarkersRunId(null)}
          onUpdate={markers => guard(async () => {
            await onUpdateRunMarkers(inspectRun.id!, markers)
            if (markers.length === 0) setInspectMarkersRunId(null)
          })}
          onJump={stepId => {
            setInspectMarkersRunId(null)
            onJumpToMarker(inspectRun.project_id, inspectRun.id!, stepId)
          }}
        />
      ) : null
    })()}
  </div>
}

function MarkersDialog({ run, onCancel, onUpdate, onJump }: {
  run: RunSummary; onCancel: () => void; onUpdate: (markers: IssueMarker[]) => void; onJump: (stepId?: string | null) => void
}) {
  const markers = run.markers ?? []
  return <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onCancel() }}>
    <div className="dialog markers-dialog" role="dialog" aria-modal aria-label="打桩问题点记录">
      <div className="panel-title">
        <Flag size={16} />
        <h2>问题点记录 · {run.group ?? 'A'} #{run.round + 1}</h2>
        <span className="spacer" />
        <Button onClick={() => onJump(null)}>定位到排轴</Button>
      </div>
      <div className="content">
        <div className="marker-dialog-list">
          {markers.map((marker, idx) => (
            <div key={marker.id} className="marker-card">
              <div className="marker-card-head">
                <span className="marker-num">#{idx + 1}</span>
                <code>{seconds(marker.at_us)} s</code>
                <small>{formatMarkerOffset(marker)}</small>
                <span className="spacer" />
                {marker.step_id && <Button onClick={() => onJump(marker.step_id)}>定位此步</Button>}
                <Button onClick={() => onUpdate(markers.filter(m => m.id !== marker.id))}>已解决</Button>
              </div>
              <div className="marker-card-step">
                <b>{marker.step_index > 0 ? `#${String(marker.step_index).padStart(2, '0')} ${marker.step_label}` : marker.step_label}</b>
                {marker.next_step_label && <small>→ {marker.next_step_label}</small>}
              </div>
              <input
                key={`${marker.id}:${marker.note}`}
                aria-label={`问题点 #${idx + 1} 备注`}
                placeholder="填写排查备注，回车保存"
                defaultValue={marker.note}
                onBlur={e => {
                  if (e.target.value !== marker.note) {
                    onUpdate(markers.map(m => m.id === marker.id ? { ...m, note: e.target.value } : m))
                  }
                }}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
              />
            </div>
          ))}
        </div>
        <div className="row end">
          {markers.length > 0 && <Button danger onClick={() => onUpdate([])}>清空全部</Button>}
          <Button primary onClick={onCancel}>关闭</Button>
        </div>
      </div>
    </div>
  </div>
}

function SettlementDialog({ run, onCancel, onSave }: {
  run: RunSummary; onCancel: () => void; onSave: (s: Settlement) => void
}) {
  const s = run.settlement
  const [damage, setDamage] = useState(s?.damage ?? 0)
  const [dps, setDps] = useState(s?.dps ?? 0)
  const [durationSec, setDurationSec] = useState(toSeconds(s?.duration_us ?? run.elapsed_us ?? 4_000_000))
  const [observation, setObservation] = useState(s?.observation ?? '')
  const [exclusion, setExclusion] = useState(s?.exclusion ?? '')
  const [timingNote, setTimingNote] = useState(s?.timing_note ?? '')
  const [includeOutside, setIncludeOutside] = useState(s?.include_outside_tolerance ?? false)

  return <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onCancel() }}>
    <div className="dialog" role="dialog" aria-modal aria-label="修正结算读数">
      <div className="panel-title"><h2>修正结算读数 · {run.group ?? 'A'} #{run.round + 1}</h2></div>
      <div className="content">
        <div className="form-grid">
          <NumberField label="总伤害" min={0} step={1} value={damage} onValue={setDamage} />
          <NumberField label="秒伤 (DPS)" min={0} step={1} value={dps} onValue={setDps} />
        </div>
        <NumberField label="结算统计时长" unit="s" min={0.001} value={durationSec} onValue={setDurationSec} />
        <Field label="实机观察备注"><input value={observation} onChange={e => setObservation(e.target.value)} /></Field>
        <Field label="手动排除原因（留空则纳入统计）"><input value={exclusion} onChange={e => setExclusion(e.target.value)} /></Field>
        <label className="check">
          <input type="checkbox" checked={includeOutside} onChange={e => setIncludeOutside(e.target.checked)} />
          超出时长容差仍复核纳入
        </label>
        {includeOutside && <Field label="复核纳入说明"><input value={timingNote} onChange={e => setTimingNote(e.target.value)} /></Field>}
        <div className="row end">
          <Button onClick={onCancel}>取消</Button>
          <Button primary onClick={() => onSave({
            damage, dps, duration_us: fromSeconds(durationSec),
            image_id: s?.image_id ?? null, ocr: s?.ocr ?? null,
            observation, exclusion, timing_note: timingNote, include_outside_tolerance: includeOutside,
          })}>保存结算</Button>
        </div>
      </div>
    </div>
  </div>
}

function ScreenshotPreview({ item, guard, refresh, active }: { item: ImageSummary; guard: Guard; refresh: Refresh; active: boolean }) {
  const { info, bytes, reading } = item
  const { id, width, height } = info
  const ocr = reading.ocr
  const [image, setImage] = useState<Evidence | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [region, setRegion] = useSavedState<Region | null>(`screenshot-area:${id}`, ocr?.region ?? null)
  const [drag, setDrag] = useState<Region | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const box = drag ?? (region && (region.width < width || region.height < height) ? region : null)
  useEffect(() => {
    if (!selecting) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { start.current = null; setDrag(null); setSelecting(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    let disposed = false
    guard(async () => {
      const evidence = await call<Evidence>('load_image', { id })
      if (!disposed) setImage(evidence)
    })
    return () => { disposed = true }
  }, [id, guard])
  function recognize(area: Region | null) {
    guard(async () => {
      setLoading(true)
      try {
        await call('recognize_image', { id, region: area })
        setRegion(area)
        await refresh()
      } finally { setLoading(false) }
    })
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.round(Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)) * width),
      y: Math.round(Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height)) * height),
    }
  }
  function move(e: PointerEvent<HTMLDivElement>, finished = false) {
    if (!start.current) return
    const p = point(e)
    const { x, y } = start.current
    const area = {
      x: Math.min(x, p.x), y: Math.min(y, p.y), width: Math.abs(x - p.x), height: Math.abs(y - p.y),
      dpi: info.dpi || 96, scale: 2, language: region?.language ?? '',
    }
    if (!finished) { setDrag(area); return }
    start.current = null
    setDrag(null)
    if (area.width < 12 || area.height < 12) return
    setSelecting(false)
    setRegion(area)
    recognize(area)
  }
  return <>
    <div className="panel-title shot-toolbar"><Camera size={16} /><h2>{info.source || '截图'}</h2><span className="spacer" />
      <span>{width} × {height} · {fmt(bytes / (1024 * 1024))} MB</span>
      <Button icon={<Crop size={14} />} aria-pressed={selecting} disabled={!image || loading || active}
        onClick={() => setSelecting(!selecting)}>框选识别</Button>
      <Button icon={<ScanLine size={14} />} disabled={loading || active} onClick={() => recognize(null)}>
        {loading ? '识别中…' : '整图识别'}
      </Button>
    </div>
    <div className="content shot-preview">
      <div className="shot-values">
        <div className="metric metric-damage">
          <div className="shot-metric-head"><span>总伤</span>
            {(ocr?.damage != null || ocr?.dps != null) && <button type="button" className="copy-pill" onClick={() => {
              const skillPart = ocr?.skills?.length
                ? ' | ' + ocr.skills.slice(0, 5).map(s => `${s.name}${s.count != null ? `×${s.count}` : ''} ${compactWan(s.damage)}${s.share_pct != null ? `(${s.share_pct.toFixed(1)}%)` : ''}`).join('、')
                : ''
              const text = `总伤 ${fmt(ocr?.damage)} · 秒伤 ${fmt(ocr?.dps)}${skillPart}`
              void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {})
            }}>{copied ? <><Check size={12} />已复制</> : <><Copy size={12} />复制</>}</button>}
          </div>
          <strong>{fmt(ocr?.damage)}</strong>
          {ocr?.duration_us != null && <small className="shot-meta-line">统计用时 {(ocr.duration_us / 1_000_000).toFixed(0)} s</small>}
        </div>
        <div className="metric metric-dps">
          <span>秒伤</span>
          <strong>{fmt(ocr?.dps)}</strong>
          {ocr?.composition && (
            <small className="shot-meta-line">
              会心 {ocr.composition.crit_pct?.toFixed(0) ?? '—'}% · 会意 {ocr.composition.affinity_pct?.toFixed(0) ?? '—'}% · 普通 {ocr.composition.normal_pct?.toFixed(0) ?? '—'}%
            </small>
          )}
        </div>
      </div>
      {(ocr?.skills?.length ?? 0) > 0 && (
        <div className="shot-skills-strip">
          <div className="shot-skills-head">
            <b>技能伤害明细</b>
            <small className="muted">共识别 {ocr!.skills!.length} 项</small>
          </div>
          <div className="shot-skills-list">
            {ocr!.skills!.map(sk => (
              <div key={sk.name} className="shot-skill-chip">
                <div className="between">
                  <b>{sk.name}</b>
                  <span className="mono-cell">{sk.share_pct != null ? `${sk.share_pct.toFixed(1)}%` : ''}</span>
                </div>
                <div className="between">
                  <small className="muted">{sk.count != null ? `${sk.count} 次 · 均 ${compactWan(sk.damage / sk.count)}` : 'HUD 精确统计'}</small>
                  <code className="dps-cell">{fmt(sk.damage)}</code>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {(reading.error || (ocr && ocr.damage == null && ocr.dps == null)) && <div className="shot-error-bar" role="status">
        <span className="inline-error">{reading.error ?? '未识别到总伤和秒伤'}</span>
        {image && !selecting && <Button icon={<Crop size={13} />} disabled={loading || active} onClick={() => setSelecting(true)}>框选数字区重试</Button>}
      </div>}
      {selecting && <div className="shot-crop-guide" role="status">
        <span>框选模式：在下方截图上拖动覆盖「总伤 / 秒伤」区域 · 按 <kbd>Esc</kbd> 退出</span>
        {drag && <code>{drag.width} × {drag.height} px</code>}
      </div>}
      {image && <div className={`screenshot ${selecting ? 'choosing' : ''}`} style={{ maxWidth: `${65 * width / height}vh` }}
        onPointerDown={e => {
          if (!selecting || loading || active || e.button !== 0) return
          start.current = point(e)
          e.currentTarget.setPointerCapture(e.pointerId)
        }} onPointerMove={e => move(e)} onPointerUp={e => move(e, true)}
        onPointerCancel={() => { start.current = null; setDrag(null) }}>
        <img src={image.url} alt="结算截图原图" draggable={false} />
        {box && <div className="region" style={{
          left: 100 * box.x / width + '%', top: 100 * box.y / height + '%',
          width: 100 * box.width / width + '%', height: 100 * box.height / height + '%',
        }} />}
      </div>}
      {ocr?.text && <details><summary>识别原文</summary><pre>{ocr.text}</pre></details>}
    </div>
  </>
}
