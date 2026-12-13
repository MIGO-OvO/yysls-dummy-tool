export type Op = 'down' | 'up' | 'move' | 'wheel'
export type Kind = 'start' | 'action' | 'wait' | 'combo' | 'loop' | 'end'
export type GroupColor = 'azure' | 'matcha' | 'iris' | 'amber' | 'coral' | 'teal'
export interface StepGroup {
  id: string
  name: string
  color?: GroupColor
  collapsed?: boolean
}
export interface Atom {
  at_us: number
  order: number
  op: Op
  code: string
  value?: number
  dx?: number
  dy?: number
  repaired?: boolean
}
export interface RapidTap {
  interval_us: number
  hold_us: number
}
export interface Step {
  id: string
  kind: Kind
  label: string
  start_us: number
  duration_us: number
  next?: string | null
  action?: string
  atoms?: Atom[]
  body?: Step[]
  count?: number
  gap_us?: number
  animation_us?: number
  down_order?: number
  up_order?: number
  weapon?: number
  recorded_chord?: string[]
  literal_input?: boolean
  direction?: string[]
  dir_lead_us?: number
  rapid_tap?: RapidTap | null
  group_id?: string
}
export interface Point { x: number; y: number }
export interface Layout { positions: Record<string, Point>; viewport?: { x: number; y: number; zoom: number } | null }
export interface Rotation {
  name: string
  starting_weapon: number
  calibration?: string
  source?: string
  nodes: Step[]
  groups?: StepGroup[]
  layout: Layout
}
export interface BuildPreset { id: string; name: string; weapons: [string, string]; labels: [Record<string, string>, Record<string, string>]; sources: string[] }
export interface Keymap { name: string; bindings: Record<string, string[]>; extra: string[] }
export type KeymapConfig = Pick<Project, 'keymap' | 'keymap_profiles'>
export interface Project {
  schema_version: number
  id: string
  name: string
  template_version?: string
  game_version?: string
  created_at: string
  updated_at: string
  build: BuildPreset
  keymap: Keymap
  keymap_profiles?: { active: string; inactive: Record<string, Keymap> }
  rotation: Rotation
}
export interface Target { hwnd: number; pid: number; title: string }
export interface Controls { record: number; stop: number; test_start: number; test_stop: number; test_mark: number }
export interface IssueMarker {
  id: string
  at_us: number
  step_id?: string | null
  step_index: number
  step_label: string
  step_start_us?: number | null
  step_end_us?: number | null
  next_step_id?: string | null
  next_step_label?: string | null
  note: string
}
export interface ArmedTest { project: string; target: string }
export type MovementMode = 'off' | 'attach' | 'full'
export type MashKeep = 'last' | 'first'
export interface MashCandidate {
  start_us: number
  duration_us: number
  down_order: number
  up_order: number
  repaired?: boolean
  direction?: string[]
}
export interface RecordedOp {
  id: string
  enabled: boolean
  kind: Kind
  action: string
  label: string
  weapon?: number
  start_us: number
  duration_us: number
  direction?: string[]
  dir_lead_us?: number
  rapid_tap?: RapidTap | null
  atoms: Atom[]
  recorded_chord?: string[]
  down_order: number
  up_order: number
  repaired: boolean
  mash_burst?: MashCandidate[]
  selected_tap: number
}
export interface RecordingAnalyzeOptions {
  mash_window_us: number
  mash_keep: MashKeep
  merge_light: boolean
  charge_threshold_us: number
  movement_mode: MovementMode
}
export interface SavedRecordingEdits {
  options: RecordingAnalyzeOptions
  ops: RecordedOp[]
}
export interface RecordSummary {
  id: string
  name: string
  count: number
  reason: string
  created_at: string
  duration_us: number
  build: string
  truncated: string[]
  motion: boolean
  movement_mode?: MovementMode
}
export interface Recording {
  raw: (Atom & { device: string; repeat: boolean })[]
  environment: Record<string, unknown>
  project: Project
  movement_mode?: MovementMode
}
export interface RecordingPreview {
  recording: Recording
  trace: { before: number; after: number; switches: number }[]
  edits?: SavedRecordingEdits | null
  default_ops?: RecordedOp[]
  default_options?: RecordingAnalyzeOptions
}
export interface Protocol { duration_us: number; tolerance_us: number; dummy: string; resources: string; buffs: string; origin: string; preparation: string; tails: string }
export interface Graduation { percent: number; version: string; method: string }
export interface Gear { name: string; stats: string; arts: string; graduation: Graduation | null }
export interface Benchmark { dps: number; source: string }
export interface Variant { project: Project; gear: Gear; baseline: Benchmark | null }
export interface Task {
  id: string; schema_version: number; name: string; created_at: string; updated_at: string
  a: Variant; b: Variant | null; protocol: Protocol; rounds: number; interval_ms: number
}
export interface PlayRequest { variant: Variant; protocol: Protocol; target: Target; delay_ms: number; capture_delay_ms: number; task_id?: string }
export interface Metrics { p50_us: number; p95_us: number; max_us: number; drift_us: number }
export interface Sent { planned_us: number; actual_us: number; error_us: number; op: Op; code: string }
export interface Report { reason: string; elapsed_us: number; events: Sent[]; cleanup: string[]; metrics: Metrics }
export interface Region { x: number; y: number; width: number; height: number; dpi: number; scale: number; language: string }
export interface SkillBreakdown {
  name: string
  count?: number | null
  damage: number
  share_pct?: number | null
}
export interface HitComposition {
  crit_pct?: number | null
  affinity_pct?: number | null
  normal_pct?: number | null
  abrasion_pct?: number | null
}
export interface OcrRead {
  text: string
  engine_language: string
  region: Region
  damage: number | null
  dps: number | null
  duration_us: number | null
  skills?: SkillBreakdown[]
  composition?: HitComposition | null
}
export interface ImageInfo { id: string; width: number; height: number; dpi: number; source: string; created_at: string; run_id?: string }
export interface Evidence { info: ImageInfo; url: string }
export interface ImageSummary { info: ImageInfo; bytes: number; reading: { ocr: OcrRead | null; error: string | null } }
export interface Settlement {
  damage: number | null; dps: number | null; duration_us: number | null; timing_note: string; image_id: string | null; ocr: OcrRead | null
  observation: string; exclusion: string; include_outside_tolerance: boolean
}
export interface TestRun {
  id: string; schema_version: number; created_at: string; updated_at: string; task_id: string | null; round: number; group: string
  target: Target; snapshot: Variant; protocol: Protocol; plan: { duration_us: number; events: Atom[] }; report: Report; settlement: Settlement | null
  markers?: IssueMarker[]
}
export type HudAnchor = 'top-right' | 'top-left' | 'top-center' | 'bottom-right'
export interface HudConfig { enabled: boolean; anchor: HudAnchor }
export type TelemetryState =
  | 'idle'
  | 'armed_record'
  | 'record_countdown'
  | 'recording'
  | 'armed_play'
  | 'play_countdown'
  | 'playing'
  | 'capturing'
export interface Telemetry {
  state: TelemetryState
  active_kind: Phase['kind'] | null
  phase_state: Phase['state'] | null
  elapsed_us: number
  total_us: number
  count: number
  current_label: string | null
  step_index: number
  total_steps: number
  mark_count: number
  last_mark: IssueMarker | null
  armed_weapon: string | null
  armed_project: string | null
  target_title: string | null
  controls: Controls
}
export interface RunSummary {
  id?: string
  task_id: string | null
  round: number
  group?: string
  created_at?: string
  project_id?: string
  project_name?: string
  build_name?: string
  gear_name?: string
  reason?: string
  elapsed_us?: number
  metrics?: Metrics
  settlement?: Settlement | null
  exclusion?: string
  markers?: IssueMarker[]
}
export interface AxisIssue {
  id: string
  severity: 'error' | 'warn'
  title: string
  detail: string
  stepId?: string
  gapIndex?: number
}
export interface Boot {
  presets: Project[]; projects: Project[]; recordings: RecordSummary[]; tasks: Task[]; runs: RunSummary[]
  images: ImageSummary[]
  controls: Controls; warning: string; active: Phase['kind'] | null; armed_weapon: string | null; armed_test: ArmedTest | null
  hud?: HudConfig; telemetry?: Telemetry
  workspace: Record<string, unknown>
}
export interface Phase { kind: 'record' | 'play' | 'image'; state: 'countdown' | 'active' | 'capture'; elapsed_us: number; count: number }
export interface Completion { kind: Phase['kind']; id?: string; error?: string; image_id?: string | null; capture_error?: string | null; marker_count?: number }
