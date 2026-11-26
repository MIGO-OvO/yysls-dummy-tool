import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'

export const call = invoke
export async function pick(ext: string[], name: string) {
  const path = await open({ directory: false, multiple: false, filters: [{ name, extensions: ext }] })
  return typeof path === 'string' ? path : undefined
}
export async function download(name: string, text: string) {
  const ext = name.split('.').at(-1) ?? 'json'
  const path = await save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
  if (path) await invoke('write_file', { path, text })
}
export type Guard = (action: () => Promise<void> | void) => void
