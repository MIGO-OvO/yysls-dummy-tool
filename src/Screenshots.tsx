import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Camera, Crop, Images, ScanLine, Upload } from 'lucide-react'
import type { Evidence, ImageInfo, ImageSummary, Region } from './types'
import { call, pick, type Guard } from './ipc'
import { Button, Empty, NumberField, fmt, stamp } from './ui'
import { useSavedState } from './workspace'

type Refresh = () => Promise<unknown>

export function Screenshots({ images, selected, select, targetUI, hasTarget, active, capture, refresh, guard }: {
  images: ImageSummary[]; selected: string; select: (id: string) => void; targetUI: ReactNode
  hasTarget: boolean; active: boolean; capture: (delayMs: number) => void; refresh: Refresh; guard: Guard
}) {
  const item = images.find(image => image.info.id === selected) ?? images[0]
  const [delay, setDelay] = useSavedState('screenshot-delay', 3000)
  const [importing, setImporting] = useState(false)
  function addImage() {
    guard(async () => {
      const path = await pick(['png','jpg','jpeg'], '结算截图')
      if (!path) return
      setImporting(true)
      try {
        const info = await call<ImageInfo>('import_image', { path, dpi: 96 })
        await refresh()
        select(info.id)
      } finally { setImporting(false) }
    })
  }
  return <div className="shot-gallery">
    <aside className="panel content-panel shot-library">
      <div className="panel-title"><Images size={16}/><h2>历史</h2><span className="spacer"/>{images.length}</div>
      <div className="content">
        {targetUI}
        <div className="shot-actions">
          <NumberField label="截图倒计时" unit="s" min={0} max={60} step={0.5} value={delay / 1000} onValue={n => setDelay(Math.round(n * 1000))} />
          <Button primary icon={<Camera size={15}/>} disabled={!hasTarget || active || importing} onClick={() => capture(delay)}>截取窗口</Button>
          <Button icon={<Upload size={15}/>} disabled={active || importing} onClick={addImage}>{importing ? '导入中…' : '导入图片'}</Button>
        </div>
      </div>
      <div className="content list shot-list">
        {images.map(image => <button type="button" key={image.info.id} className={image === item ? 'on' : ''}
          onClick={() => select(image.info.id)}>
          <b>{stamp(image.info.created_at)}</b><small>{image.info.source || '截图'}</small>
        </button>)}
        {!images.length && <Empty>暂无截图</Empty>}
      </div>
    </aside>
    <section className="panel content-panel">
      {item ? <ScreenshotPreview key={item.info.id} item={item} guard={guard} refresh={refresh} active={active} />
        : <div className="shot-empty"><Camera size={32} /><Empty>截取窗口或导入图片</Empty></div>}
    </section>
  </div>
}

function ScreenshotPreview({ item, guard, refresh, active }: { item: ImageSummary; guard: Guard; refresh: Refresh; active: boolean }) {
  const { info, bytes, reading } = item
  const { id, width, height } = info
  const ocr = reading.ocr
  const [image, setImage] = useState<Evidence | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [loading, setLoading] = useState(false)
  const [region, setRegion] = useSavedState<Region | null>(`screenshot-area:${id}`, ocr?.region ?? null)
  const [drag, setDrag] = useState<Region | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const box = drag ?? (region && (region.width < width || region.height < height) ? region : null)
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
    const area = { x: Math.min(x,p.x), y: Math.min(y,p.y), width: Math.abs(x-p.x), height: Math.abs(y-p.y),
      dpi: info.dpi || 96, scale: 2, language: region?.language ?? '' }
    if (!finished) { setDrag(area);return }
    start.current = null
    setDrag(null)
    if (area.width < 12 || area.height < 12) return
    setSelecting(false)
    setRegion(area)
    recognize(area)
  }
  return <>
    <div className="panel-title shot-toolbar"><Camera size={16}/><h2>{info.source || '截图'}</h2><span className="spacer"/>
      <span>{width} × {height} · {fmt(bytes / (1024 * 1024))} MB</span>
      <Button icon={<Crop size={14}/>} aria-pressed={selecting} disabled={!image || loading || active}
        onClick={() => setSelecting(!selecting)}>框选识别</Button>
      <Button icon={<ScanLine size={14}/>} disabled={loading || active} onClick={() => recognize(null)}>
        {loading ? '识别中…' : '整图识别'}
      </Button>
    </div>
    <div className="content shot-preview">
      <div className="shot-values">
        <div className="metric"><span>总伤</span><strong>{fmt(ocr?.damage)}</strong></div>
        <div className="metric"><span>秒伤</span><strong>{fmt(ocr?.dps)}</strong></div>
      </div>
      {(reading.error || (ocr && ocr.damage == null && ocr.dps == null)) && <div className="inline-error" role="status">
        {reading.error ?? '未识别到总伤和秒伤'}
      </div>}
      {image && <div className={`screenshot ${selecting ? 'choosing' : ''}`} style={{ maxWidth: `${65 * width / height}vh` }}
        onPointerDown={e => {
          if (!selecting || loading || active || e.button !== 0) return
          start.current = point(e)
          e.currentTarget.setPointerCapture(e.pointerId)
        }} onPointerMove={e => move(e)} onPointerUp={e => move(e, true)}
        onPointerCancel={() => { start.current = null;setDrag(null) }}>
        <img src={image.url} alt="结算截图原图" draggable={false} />
        {box && <div className="region" style={{ left:100*box.x/width+'%',top:100*box.y/height+'%',
          width:100*box.width/width+'%',height:100*box.height/height+'%' }} />}
      </div>}
      {ocr?.text && <details><summary>识别原文</summary><pre>{ocr.text}</pre></details>}
    </div>
  </>
}
