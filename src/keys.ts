import definitions from '../templates/keymaps.json'
import type { Keymap } from './types'

const keys: Record<string, string> = {
  Tab: 'K9', Enter: 'K13', Esc: 'K27', Space: 'K32', Left: 'K37', Up: 'K38', Right: 'K39', Down: 'K40',
  Shift: 'K160', RShift: 'K161', Ctrl: 'K162', RCtrl: 'K163', Alt: 'K164', RAlt: 'K165',
  LMB: 'M1', RMB: 'M2', MMB: 'M3', Mouse4: 'M4', Mouse5: 'M5',
  '~': 'K192', '`': 'K192',
  WheelUp: 'WheelUp', WheelDown: 'WheelDown', WheelLeft: 'WheelLeft', WheelRight: 'WheelRight',
}
export const keyLabel = (key: string) => {
  const alias = Object.keys(keys).find(s => keys[s] === key)
  if (alias) return alias
  const v = Number(key.slice(1))
  if (key.startsWith('K') && ((v >= 65 && v <= 90) || (v >= 48 && v <= 57))) return String.fromCharCode(v)
  if (v >= 112 && v <= 135) return 'F' + (v - 111)
  return key
}
export function keyCode(value: string): string {
  const s = value.trim()
  const alias = Object.keys(keys).find(k => k.toUpperCase() === s.toUpperCase())
  if (alias) return keys[alias]
  if (/^[A-Z0-9]$/i.test(s)) return 'K' + s.toUpperCase().charCodeAt(0)
  if (/^F([1-9]|1\d|2[0-4])$/i.test(s)) return 'K' + (111 + Number(s.slice(1)))
  if (/^K\d{1,3}$/i.test(s) && Number(s.slice(1)) >= 8 && Number(s.slice(1)) <= 254) return 'K' + Number(s.slice(1))
  if (/^M[1-5]$/i.test(s)) return s.toUpperCase()
  throw Error('无法识别键位 ' + s)
}
export function keyboardCode(e: Pick<KeyboardEvent, 'code' | 'keyCode'>) {
  const physical: Record<string, number> = { ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163, AltLeft: 164, AltRight: 165 }
  return 'K' + (physical[e.code] ?? e.keyCode)
}
export const chordLabel = (chord: string[] | undefined) => chord?.map(keyLabel).join(' + ') ?? '未设置'
export const common: Record<string, string> = {
  light: '轻击', heavy: '重击', charge: '重击蓄力', charge_light: '轻击蓄力', skill: '武学技', special: '特殊技',
  follow: '武学派生', alt_follow: '轻击派生', heavy_follow: '重击派生',
  switch: '易武技', switch_scroll: '滚轮切换武器', bow: '切换弓箭',
  parry: '卸势', guard: '防御', lock_target: '锁敌',
  move_forward: '向前移动', move_back: '向后移动', move_left: '向左移动', move_right: '向右移动',
  dodge: '闪避 / 疾跑', jump: '跳跃', crouch: '下蹲', stroll: '漫步 / 收武器',
  art1: '奇术 1', art2: '奇术 2', art3: '奇术 3', art4: '奇术 4',
  art5: '奇术 5', art6: '奇术 6', art7: '奇术 7', art8: '奇术 8',
}
export const keymapPresets: Keymap[] = definitions
export const movementActions = ['move_forward', 'move_left', 'move_back', 'move_right'] as const
export const recordingDefaults = Object.fromEntries(
  [...movementActions, 'switch_scroll', 'art5', 'art6', 'art7', 'art8'].map(action => [action, keymapPresets[0].bindings[action]]),
)

export interface DirectionPreset {
  id: string
  label: string
  arrow: string
  actions: string[]
}

export const DIRECTION_CELLS: DirectionPreset[] = [
  { id: 'fl', label: '前左', arrow: '↖', actions: ['move_forward', 'move_left'] },
  { id: 'f', label: '向前', arrow: '↑', actions: ['move_forward'] },
  { id: 'fr', label: '前右', arrow: '↗', actions: ['move_forward', 'move_right'] },
  { id: 'l', label: '向左', arrow: '←', actions: ['move_left'] },
  { id: 'none', label: '无方向', arrow: '·', actions: [] },
  { id: 'r', label: '向右', arrow: '→', actions: ['move_right'] },
  { id: 'bl', label: '后左', arrow: '↙', actions: ['move_back', 'move_left'] },
  { id: 'b', label: '向后', arrow: '↓', actions: ['move_back'] },
  { id: 'br', label: '后右', arrow: '↘', actions: ['move_back', 'move_right'] },
]

export function normalizeDirection(dir?: string[]): string[] {
  if (!dir?.length) return []
  const set = new Set(dir.filter(d => (movementActions as readonly string[]).includes(d)))
  if (set.has('move_forward') && set.has('move_back')) {
    set.delete('move_forward')
    set.delete('move_back')
  }
  if (set.has('move_left') && set.has('move_right')) {
    set.delete('move_left')
    set.delete('move_right')
  }
  return movementActions.filter(d => set.has(d))
}

export function directionKey(dir?: string[]): string {
  return normalizeDirection(dir).join('+')
}

export function directionBadge(dir?: string[], keymap?: Keymap): { arrow: string; keys: string; label: string } | null {
  const norm = normalizeDirection(dir)
  if (!norm.length) return null
  const cell = DIRECTION_CELLS.find(c => directionKey(c.actions) === directionKey(norm))
  const keys = norm
    .map(action => chordLabel(keymap?.bindings[action] ?? keymapPresets[0].bindings[action]))
    .join('+')
  return {
    arrow: cell?.arrow ?? '↗',
    keys,
    label: `${cell?.arrow ?? ''} ${keys}`.trim(),
  }
}
