import { createContext, useContext, type SetStateAction } from 'react'
import type { Target } from './types'

export type Workspace = Record<string, unknown>
export type WorkspaceAccess = {
  values: Workspace
  edit: (key: string, update: (previous: unknown) => unknown) => void
}

const WorkspaceContext = createContext<WorkspaceAccess | null>(null)
export const WorkspaceProvider = WorkspaceContext.Provider

export function chooseTarget(windows: Target[], preferred: Target | null) {
  if (preferred) {
    const sameTitle = windows.filter(w => w.title === preferred.title)
    const sameHandle = sameTitle.find(w => w.hwnd === preferred.hwnd && w.pid === preferred.pid)
    if (sameHandle || sameTitle.length === 1) return sameHandle ?? sameTitle[0]
  }
  const aliases = /^(?:燕[云雲]十六[声聲]|(?:where\s*winds\s*meet|yysls|wwm)(?=$|[\s([（_.:：-]))/i
  const browser = /[-–—|]\s*(?:google chrome|microsoft edge|mozilla firefox|brave|opera)(?:\s.*)?$/i
  return windows.find(w => aliases.test(w.title.trim()) && !browser.test(w.title) && !/启动器|啟動器|launcher/i.test(w.title))
}

export function useSavedState<T>(key: string, fallback: T, root?: WorkspaceAccess) {
  const context = useContext(WorkspaceContext)
  const { values, edit } = (root ?? context)!
  const value = (key in values ? values[key] : fallback) as T
  const setValue = (update: SetStateAction<T>) => edit(key, old => {
    const previous = (old === undefined ? fallback : old) as T
    return typeof update === 'function' ? (update as (value: T) => T)(previous) : update
  })
  return [value, setValue] as const
}

export type SaveStatus = { saving: boolean; error: string }
type Write = () => Promise<unknown>

export function saveQueue(onStatus: (status: SaveStatus) => void) {
  const waiting = new Map<string, Write>()
  const failed = new Map<string, { write: Write; error: string }>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined

  function report() {
    onStatus({ saving: !!running || waiting.size > 0, error: failed.values().next().value?.error ?? '' })
  }

  async function drain() {
    while (waiting.size) {
      const [key, write] = waiting.entries().next().value!
      waiting.delete(key)
      try {
        await write()
      } catch (error) {
        if (!waiting.has(key)) failed.set(key, { write, error: String(error) })
      }
    }
  }

  async function flush(retry = false) {
    if (retry) {
      for (const [key, item] of failed) waiting.set(key, item.write)
      failed.clear()
    }
    do {
      clearTimeout(timer)
      running ??= drain().finally(() => { running = undefined;report() })
      report()
      await running
    } while (waiting.size)
    const error = failed.values().next().value?.error
    if (error) throw new Error('自动保存失败：' + error)
  }

  return {
    schedule(key: string, write: Write) {
      waiting.set(key, write)
      failed.delete(key)
      if (!running) {
        clearTimeout(timer)
        timer = setTimeout(() => { void flush().catch(() => {}) }, 180)
      }
      report()
    },
    flush,
  }
}
