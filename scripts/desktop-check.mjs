import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const presets = JSON.parse(await readFile('templates/presets.json', 'utf8'))
const recording = JSON.parse(await readFile('examples/recording-sample.json', 'utf8'))
const png = await readFile('examples/ocr-settlement.png')
const screenshot = {
  url: 'data:image/png;base64,' + png.toString('base64'),
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
}
const port = 41873
const output = process.env.YYSLSTEST_SCREENSHOTS || '.work/screenshots'
await mkdir(output, { recursive: true })

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
)
server.stderr.on('data', data => process.stderr.write(data))

let browser
try {
  for (let attempt = 0; attempt < 50; attempt++) {
    try { if ((await fetch('http://127.0.0.1:' + port)).ok) break } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  await page.addInitScript(({ presets, recording, screenshot }) => {
    const read = (name, fallback) => JSON.parse(sessionStorage.getItem('qa-' + name) ?? JSON.stringify(fallback))
    const mock = {
      presets,
      projects: read('projects', []),
      tasks: read('tasks', []),
      runs: read('runs', []),
      images: read('images', []),
      workspace: read('workspace', {}),
      controls: read('controls', { record: 8, stop: 9, test_start: 10, test_stop: 11, test_mark: 7 }),
      hud: read('hud', { enabled: false, anchor: 'top-right' }),
      recordingEdits: read('recordingEdits', {}),
      warning: '',
      active: null,
      armed_weapon: null,
      armed_test: null,
      recordings: read('recordings', [{
        id: recording.id,
        name: recording.name,
        build: recording.project.build.name,
        created_at: recording.created_at,
        duration_us: recording.duration_us,
        reason: recording.reason,
        truncated: recording.truncated,
        count: recording.raw.length,
        motion: true,
        movement_mode: 'attach',
      }]),
    }
    const persist = name => sessionStorage.setItem('qa-' + name, JSON.stringify(mock[name]))
    const cloned = value => structuredClone(value)
    const listeners = new Map()
    const callbacks = new Map()
    let uid = 0
    let maximized = false

    const makeTelemetry = () => ({
      state: mock.active === 'record' ? 'recording'
        : mock.active === 'play' ? 'playing'
        : mock.active === 'image' ? 'capturing'
        : mock.armed_weapon ? 'armed_record'
        : mock.armed_test ? 'armed_play' : 'idle',
      active_kind: mock.active,
      phase_state: mock.active ? 'active' : null,
      elapsed_us: 0,
      total_us: 4_000_000,
      count: 0,
      current_label: null,
      step_index: 0,
      total_steps: 6,
      mark_count: 0,
      last_mark: null,
      armed_weapon: mock.armed_weapon,
      armed_project: mock.armed_test?.project ?? null,
      target_title: mock.armed_test?.target ?? null,
      controls: mock.controls,
    })

    const buildSampleOps = (opts = { mash_window_us: 220_000, mash_keep: 'last', merge_light: false, charge_threshold_us: 200_000, movement_mode: 'attach' }) => {
      const mashBurst = [
        { start_us: 520_000, duration_us: 50_000, down_order: 3, up_order: 5, direction: ['move_forward', 'move_left'] },
        { start_us: 640_000, duration_us: 45_000, down_order: 6, up_order: 7, direction: ['move_forward', 'move_left'] },
        { start_us: 760_000, duration_us: 48_000, down_order: 8, up_order: 9, direction: ['move_forward', 'move_left'] },
      ]
      const selIdx = opts.mash_keep === 'first' ? 0 : 2
      const chosenTap = mashBurst[selIdx]
      const ops = [
        {
          id: 'op-charge',
          enabled: true,
          kind: 'action',
          action: 'charge',
          label: '焚此心',
          weapon: 1,
          start_us: 300_000,
          duration_us: 850_000,
          direction: [],
          atoms: [{ at_us: 0, order: 1, op: 'down', code: 'M2' }, { at_us: 850_000, order: 9, op: 'up', code: 'M2' }],
          recorded_chord: ['M2'],
          down_order: 1,
          up_order: 9,
          repaired: false,
          mash_burst: [],
          selected_tap: 0,
        },
        {
          id: 'op-special-mash',
          enabled: true,
          kind: 'action',
          action: 'special',
          label: '飞鸿踏雪',
          weapon: 0,
          start_us: chosenTap.start_us,
          duration_us: chosenTap.duration_us,
          direction: opts.movement_mode === 'attach' ? chosenTap.direction : [],
          atoms: [{ at_us: 0, order: chosenTap.down_order, op: 'down', code: 'K69' }, { at_us: chosenTap.duration_us, order: chosenTap.up_order, op: 'up', code: 'K69' }],
          recorded_chord: ['K69'],
          down_order: chosenTap.down_order,
          up_order: chosenTap.up_order,
          repaired: false,
          mash_burst: mashBurst,
          selected_tap: selIdx,
        },
        {
          id: 'op-light-1',
          enabled: true,
          kind: 'action',
          action: 'light',
          label: '轻击',
          weapon: 0,
          start_us: 1_190_000,
          duration_us: 12_000,
          direction: [],
          atoms: [{ at_us: 0, order: 10, op: 'down', code: 'M1' }, { at_us: 12_000, order: 11, op: 'up', code: 'M1' }],
          recorded_chord: ['M1'],
          down_order: 10,
          up_order: 11,
          repaired: false,
          mash_burst: [],
          selected_tap: 0,
        },
        {
          id: 'op-switch-scroll',
          enabled: true,
          kind: 'combo',
          action: 'switch_scroll',
          label: '滚轮切换 → 十方破阵',
          start_us: 1_400_000,
          duration_us: 0,
          direction: [],
          atoms: [{ at_us: 0, order: 14, op: 'wheel', code: 'WheelDown', value: -120 }],
          recorded_chord: ['WheelDown'],
          down_order: 14,
          up_order: 14,
          repaired: false,
          mash_burst: [],
          selected_tap: 0,
        },
      ]
      if (opts.movement_mode === 'full') {
        ops.unshift({
          id: 'op-move-w',
          enabled: true,
          kind: 'action',
          action: 'move_forward',
          label: '向前移动',
          start_us: 450_000,
          duration_us: 350_000,
          direction: [],
          atoms: [{ at_us: 0, order: 2, op: 'down', code: 'K87' }, { at_us: 350_000, order: 10, op: 'up', code: 'K87' }],
          recorded_chord: ['K87'],
          down_order: 2,
          up_order: 10,
          repaired: false,
          mash_burst: [],
          selected_tap: 0,
        })
      }
      return ops
    }

    const imageRead = region => ({
      text: 'Total Damage 1234567\nDPS 10288',
      engine_language: 'zh-Hans',
      region,
      damage: 1234567,
      dps: 10288,
      duration_us: 5200000,
      skills: [
        { name: '拨雪寻春', count: 23, damage: 501234, share_pct: 40.6 },
        { name: '横刀安西军', count: 101, damage: 198765, share_pct: 16.1 },
        { name: '冢上霜', count: 53, damage: 135802, share_pct: 11.0 },
      ],
      composition: { crit_pct: 94, affinity_pct: 5, normal_pct: 1, abrasion_pct: 0 },
    })
    const whole = { x: 0, y: 0, width: screenshot.width, height: screenshot.height, dpi: 96, language: '', scale: 2 }
    const addShot = (source, run_id) => {
      const index = mock.images.length + 1
      const info = {
        id: 'shot-' + index, width: screenshot.width, height: screenshot.height, dpi: 96,
        created_at: new Date(Date.UTC(2026, 10, 27, 0, 0, index)).toISOString(), source, run_id,
      }
      mock.images.unshift({ info, bytes: 23012, reading: { ocr: imageRead(whole), error: null } })
      persist('images')
      return info
    }
    const emit = (name, payload) => {
      for (const callback of listeners.get(name) ?? []) callbacks.get(callback)?.({ event: name, id: callback, payload })
    }

    window.__wbqa = mock
    window.isTauri = true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(fn) { callbacks.set(++uid, fn); return uid },
      async invoke(cmd, args = {}) {
        if (cmd === 'plugin:app|version') return '0.1.14'
        if (cmd === 'check_update') {
          mock.updateChecks = (mock.updateChecks ?? 0) + 1
          const mode = mock.updateMode ?? 'current'
          if (mode === 'error') throw Error('无法连接 GitHub，请检查网络后重试')
          return mode === 'newer' ? '0.1.15' : null
        }
        if (cmd === 'install_update') { mock.installVersion = args.version; return null }
        if (cmd === 'plugin:window|is_maximized') return maximized
        if (cmd === 'plugin:window|toggle_maximize') { maximized = !maximized; return null }
        if (cmd === 'plugin:window|start_dragging') { mock.dragStarts = (mock.dragStarts ?? 0) + 1; return null }
        if (cmd === 'plugin:window|minimize') { mock.lastWindowCommand = cmd; return null }
        if (cmd === 'plugin:window|close') {
          mock.lastWindowCommand = cmd
          emit('tauri://close-requested', null)
          return null
        }
        if (cmd === 'finish_close') { mock.closed = (mock.closed ?? 0) + 1; return null }
        if (cmd === 'get_telemetry') return makeTelemetry()
        if (cmd === 'set_hud_config') {
          mock.hud = cloned(args.config)
          persist('hud')
          return cloned(mock.hud)
        }
        if (cmd === 'plugin:dialog|open') return 'fixture.png'
        if (cmd === 'plugin:dialog|save') return 'export.csv'
        if (cmd === 'write_file') { mock.lastWrittenFile = cloned(args); return null }
        if (cmd === 'import_image') return addShot('fixture.png')
        if (cmd === 'load_image') return { info: mock.images.find(item => item.info.id === args.id).info, url: screenshot.url }
        if (cmd === 'recognize_image') {
          mock.lastArea = cloned(args.region)
          const ocr = imageRead(args.region ?? whole)
          mock.images.find(item => item.info.id === args.id).reading = { ocr, error: null }
          persist('images')
          return ocr
        }
        if (cmd === 'recognize_all_images') {
          return { processed: mock.images.length, recognized: mock.images.length }
        }
        if (cmd === 'capture_image') {
          mock.lastCapture = cloned(args)
          mock.active = 'image'
          emit('telemetry', makeTelemetry())
          const image = addShot(args.target.title)
          setTimeout(() => { mock.active = null; emit('telemetry', makeTelemetry()); emit('operation', { kind: 'image', id: image.id }) }, 150)
          return null
        }
        if (cmd === 'delete_image') {
          mock.images = mock.images.filter(i => i.info.id !== args.id)
          persist('images')
          return null
        }
        if (cmd === 'plugin:event|listen') {
          listeners.set(args.event, [...(listeners.get(args.event) ?? []), args.handler])
          return args.handler
        }
        if (cmd === 'plugin:event|unlisten') return null
        if (cmd === 'bootstrap') return { ...cloned(mock), telemetry: makeTelemetry() }
        if (cmd === 'list_windows') return [
          { hwnd: 100, pid: 201, title: '燕云十六声 - Microsoft Edge' },
          { hwnd: read('new-window', false) ? 103 : 101, pid: 202, title: '本地接收器 · 界面测试' },
          { hwnd: 102, pid: 203, title: '燕云十六声' },
        ]
        if (cmd === 'validate_project') return { count: 4, duration_us: 4_000_000 }
        if (cmd === 'prepare_axis') return cloned(args.project)
        if (cmd === 'save_project') {
          mock.projects = [cloned(args.project), ...mock.projects.filter(p => p.id !== args.project.id)]
          persist('projects')
          return cloned(args.project)
        }
        if (cmd === 'delete_project') {
          mock.projects = mock.projects.filter(p => p.id !== args.id)
          persist('projects')
          return null
        }
        if (cmd === 'save_workspace') {
          mock.workspace[args.key] = cloned(args.value)
          persist('workspace')
          return null
        }
        if (cmd === 'set_controls') {
          const keys = Object.values(args.controls)
          if (new Set(keys).size !== keys.length) throw Error('四个快捷键须使用不同的键')
          mock.controls = cloned(args.controls)
          persist('controls')
          emit('telemetry', makeTelemetry())
          return ''
        }
        if (cmd === 'arm_record' || cmd === 'start_record') {
          mock.lastRecordRequest = cloned(args.request)
          mock.armed_weapon = args.request.project.build.weapons[args.request.project.rotation.starting_weapon]
          emit('telemetry', makeTelemetry())
          return null
        }
        if (cmd === 'disarm_record') {
          mock.armed_weapon = null
          emit('telemetry', makeTelemetry())
          return null
        }
        if (cmd === 'recording_detail') {
          const trace = recording.raw.map((_, i) => ({ before: i > 6 ? 1 : 0, after: i >= 6 ? 1 : 0, switches: i === 6 ? 1 : 0 }))
          const default_options = { mash_window_us: 220_000, mash_keep: 'last', merge_light: false, charge_threshold_us: 200_000, movement_mode: 'attach' }
          return {
            recording: cloned(recording),
            trace,
            edits: mock.recordingEdits[args.id] ?? null,
            default_ops: buildSampleOps(default_options),
            default_options,
          }
        }
        if (cmd === 'analyze_recording_ops') {
          return buildSampleOps(args.options)
        }
        if (cmd === 'save_recording_edits') {
          mock.recordingEdits[args.id] = cloned(args.edits)
          persist('recordingEdits')
          return null
        }
        if (cmd === 'reset_recording_edits') {
          delete mock.recordingEdits[args.id]
          persist('recordingEdits')
          const options = { mash_window_us: 220_000, mash_keep: 'last', merge_light: false, charge_threshold_us: 200_000, movement_mode: 'attach' }
          return { options, ops: buildSampleOps(options) }
        }
        if (cmd === 'delete_recording') {
          mock.recordings = mock.recordings.filter(r => r.id !== args.id)
          delete mock.recordingEdits[args.id]
          persist('recordings')
          persist('recordingEdits')
          return null
        }
        if (cmd === 'convert_recording') {
          const draft = cloned(recording.project)
          draft.id = 'converted-sample'
          draft.name = '录制副本 · 界面测试'
          const ops = (args.ops ?? buildSampleOps()).filter(op => op.enabled)
          const convertedNodes = ops.map((op, i) => ({
            id: op.id === 'op-switch-scroll' ? 'recorded-wheel' : op.id,
            kind: op.kind,
            label: op.label,
            start_us: Math.max(0, op.start_us - args.fromUs),
            duration_us: op.duration_us,
            action: op.action || undefined,
            direction: op.direction?.length ? op.direction : undefined,
            dir_lead_us: op.dir_lead_us,
            rapid_tap: op.rapid_tap ?? undefined,
            atoms: op.kind === 'combo' ? op.atoms : undefined,
            recorded_chord: op.kind === 'combo' ? op.recorded_chord : undefined,
            next: null,
          }))
          const endUs = Math.max(args.toUs - args.fromUs, ...convertedNodes.map(n => n.start_us + n.duration_us))
          const fullNodes = [
            { id: 'start', kind: 'start', label: '开始', start_us: 0, duration_us: 0, next: null },
            ...convertedNodes,
            { id: 'end', kind: 'end', label: '结束', start_us: endUs, duration_us: 0, next: null },
          ]
          fullNodes.forEach((n, i) => { n.next = fullNodes[i + 1]?.id ?? null })
          draft.rotation.nodes = fullNodes
          return draft
        }
        if (cmd === 'save_task') { mock.tasks.unshift(cloned(args.task)); persist('tasks'); return cloned(args.task) }
        if (cmd === 'delete_task') { mock.tasks = mock.tasks.filter(t => t.id !== args.id); persist('tasks'); return null }
        if (cmd === 'arm_play') {
          mock.armed_test = { project: args.request.variant.project.name, target: args.request.target.title }
          mock.armedPlayRequest = cloned(args.request)
          emit('telemetry', makeTelemetry())
          return null
        }
        if (cmd === 'disarm_play') {
          mock.armed_test = null
          emit('telemetry', makeTelemetry())
          return null
        }
        if (cmd === 'start_play') {
          mock.armed_test = null
          mock.lastPlayRequest = cloned(args.request)
          const task = mock.tasks.find(t => t.id === args.request.task_id)
          const runId = 'test-run-' + (mock.runs.length + 1)
          const image = addShot(args.request.target.title, runId)
          const chargeNode = args.request.variant.project.rotation.nodes.find(n => n.id === 'charge')
            ?? args.request.variant.project.rotation.nodes[1]
          const sampleMarker = chargeNode ? [{
            id: 'mk-1',
            at_us: chargeNode.start_us + 50_000,
            step_id: chargeNode.id,
            step_index: 1,
            step_label: chargeNode.label,
            step_start_us: chargeNode.start_us,
            step_end_us: chargeNode.start_us + chargeNode.duration_us,
            next_step_id: null,
            next_step_label: null,
            note: '',
          }] : []
          const runSummary = {
            id: runId,
            task_id: task?.id ?? null,
            round: mock.runs.filter(r => r.task_id === (task?.id ?? null)).length,
            group: task?.b && mock.runs.length % 2 === 1 ? 'B' : 'A',
            created_at: new Date().toISOString(),
            project_id: args.request.variant.project.id,
            project_name: args.request.variant.project.name,
            build_name: args.request.variant.project.build.name,
            gear_name: args.request.variant.gear.name,
            reason: '完成',
            elapsed_us: args.request.protocol.duration_us,
            metrics: { p50_us: 24, p95_us: 83, max_us: 121, drift_us: 12 },
            settlement: {
              damage: 1234567, dps: 10288, duration_us: args.request.protocol.duration_us,
              timing_note: '', image_id: image.id, ocr: imageRead(whole), observation: '', exclusion: '', include_outside_tolerance: false,
            },
            exclusion: '',
            markers: sampleMarker,
          }
          mock.runs.unshift(runSummary)
          persist('runs')
          setTimeout(() => { emit('telemetry', makeTelemetry()); emit('operation', { kind: 'play', id: runId, image_id: image.id, marker_count: sampleMarker.length }) }, 150)
          return null
        }
        if (cmd === 'mark_play_issue') {
          return null
        }
        if (cmd === 'update_run_markers') {
          const r = mock.runs.find(item => item.id === args.id)
          if (r) {
            r.markers = cloned(args.markers)
            persist('runs')
          }
          return r
        }
        if (cmd === 'delete_run') {
          mock.runs = mock.runs.filter(r => r.id !== args.id)
          persist('runs')
          return null
        }
        if (cmd === 'update_run_settlement') {
          const r = mock.runs.find(item => item.id === args.id)
          if (r) {
            r.settlement = cloned(args.settlement)
            r.exclusion = args.settlement.exclusion ?? ''
            persist('runs')
          }
          return r
        }
        if (cmd === 'export_runs_csv') {
          return '\uFEFF轮次,组别,总伤害,DPS\r\n1,A,1234567,10288\r\n'
        }
        throw Error('未实现的界面测试 IPC ' + cmd)
      },
    }
  }, { presets, recording, screenshot })

  await page.goto('http://127.0.0.1:' + port)
  await page.locator('.axis-editor').waitFor()
  assert.equal(await page.locator('[data-tauri-drag-region]').count(), 1)
  const dragBox = await page.locator('[data-tauri-drag-region]').boundingBox()
  assert.ok(dragBox && dragBox.width >= 1400)
  const emptyAreaHitsDrag = await page.evaluate(() => {
    const titlebar = document.querySelector('[data-tauri-drag-region]')
    const brand = document.querySelector('.window-brand')?.getBoundingClientRect()
    const capsule = document.querySelector('.telemetry-lcd-capsule')?.getBoundingClientRect()
    const buttons = document.querySelector('.window-buttons')?.getBoundingClientRect()
    if (!titlebar || !brand || !capsule || !buttons) return false
    const leftX = (brand.right + capsule.left) / 2
    const rightX = (capsule.right + buttons.left) / 2
    const midY = brand.top + brand.height / 2
    return document.elementFromPoint(leftX, midY) === titlebar
      && document.elementFromPoint(rightX, midY) === titlebar
  })
  assert.equal(emptyAreaHitsDrag, true)
  const telemetryLabelBox = await page.locator('.telemetry-copy strong').boundingBox()
  assert.ok(telemetryLabelBox)
  await page.mouse.move(telemetryLabelBox.x + telemetryLabelBox.width / 2, telemetryLabelBox.y + telemetryLabelBox.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForFunction(() => window.__wbqa.dragStarts === 1)
  await page.getByRole('button', { name: '切换侧边栏', exact: true }).click()
  await page.locator('.app-sidebar.collapsed').waitFor()
  await page.getByRole('button', { name: '切换侧边栏', exact: true }).click()
  await page.locator('.app-sidebar:not(.collapsed)').waitFor()
  assert.equal(await page.evaluate(() => window.__wbqa.dragStarts), 1)
  assert.equal(await page.locator('.side-rail button').count(), 5)
  // Auto-armed immediately on startup once target window is detected
  await page.locator('.telemetry-bar').getByText('F10 打桩待命').waitFor()
  await page.waitForFunction(() => window.__wbqa.armedPlayRequest?.target?.title === '燕云十六声')

  // Window buttons check
  await page.getByRole('button', { name: '最大化', exact: true }).click()
  await page.getByRole('button', { name: '还原窗口', exact: true }).click()
  await page.getByRole('button', { name: '最小化', exact: true }).click()
  await page.waitForFunction(() => window.__wbqa.lastWindowCommand === 'plugin:window|minimize')
  await page.getByRole('button', { name: '关闭窗口', exact: true }).click()
  await page.waitForFunction(() => window.__wbqa.closed === 1)

  // Verify single-column sequence table & interval connectors
  await page.locator('[data-testid="sequence-table"]').waitFor()
  assert.equal(await page.locator('.react-flow__node').count(), 0)
  await page.locator('[data-step-id="charge"]').click()
  await page.getByLabel('按住时长', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('按住时长', { exact: true }).inputValue(), '0.95')

  // 8-way direction pad test on 飞鸿踏雪 (fly)
  const flyRow = page.locator('[data-step-id="fly"]')
  await flyRow.getByRole('button', { name: '设置 飞鸿踏雪 的同时方向' }).click()
  await page.getByRole('dialog', { name: '8向同时方向盘' }).waitFor()
  await page.getByRole('button', { name: '方向 W+A' }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'fly')?.direction?.join('+') === 'move_forward+move_left')
  await page.keyboard.press('Escape')

  // Rapid-tap tolerance popover & inspector test on 飞鸿踏雪 (fly)
  await flyRow.getByRole('button', { name: '设置 飞鸿踏雪 的速点' }).click()
  const rapidDialog = page.getByRole('dialog', { name: '速点容错设置' })
  await rapidDialog.waitFor()
  await rapidDialog.getByRole('button', { name: '窗口速点' }).click()
  await rapidDialog.getByRole('button', { name: /稳健/ }).click()
  await rapidDialog.getByRole('button', { name: /拉长窗口至/ }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'fly')?.duration_us === 200_000)
  await rapidDialog.getByRole('button', { name: /高频/ }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'fly')?.rapid_tap?.interval_us === 25_000)
  await page.screenshot({ path: output + '/editor-rapid-tap.png' })
  await page.keyboard.press('Escape')
  await flyRow.click()
  await page.getByLabel('速点窗口时长', { exact: true }).waitFor()

  await page.screenshot({ path: output + '/editor.png' })

  // 1040x680 narrow viewport & update dialog
  await page.setViewportSize({ width: 1040, height: 680 })
  await page.getByRole('button', { name: '关闭窗口', exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.screenshot({ path: output + '/workspace-1040.png' })

  const updateButton = page.getByRole('button', { name: '软件更新', exact: true })
  const updateDialog = page.getByRole('dialog', { name: '软件更新' })
  const checkUpdate = updateDialog.getByRole('button', { name: '检查更新' })
  await page.waitForFunction(() => window.__wbqa.updateChecks >= 1)
  await updateButton.click()
  await updateDialog.getByText('当前版本 v0.1.14').waitFor()
  await page.evaluate(() => { window.__wbqa.updateMode = 'newer' })
  await checkUpdate.click()
  await updateDialog.getByText('发现 v0.1.15。安装后将重新打开程序。').waitFor()
  await page.screenshot({ path: output + '/update-1040.png' })
  await page.keyboard.press('Escape')
  await updateDialog.waitFor({ state: 'hidden' })

  await page.setViewportSize({ width: 1440, height: 860 })

  // Test inline duration precision & ArrowUp
  await page.locator('[data-step-id="charge"]').click()
  const setNum = async (label, value) => {
    const field = page.getByLabel(label, { exact: true })
    await field.fill(value)
    await field.press('Enter')
  }
  await setNum('按住时长', '0.951')
  await page.getByLabel('按住时长', { exact: true }).press('ArrowUp')
  assert.equal(await page.getByLabel('按住时长', { exact: true }).inputValue(), '0.952')
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'charge')?.duration_us === 952_000)
  // Auto-armed F10 play snapshot automatically syncs to the latest edited axis without visiting TestLab
  await page.waitForFunction(() => window.__wbqa.armedPlayRequest?.variant?.project?.rotation?.nodes?.find(n => n.id === 'charge')?.duration_us === 952_000)

  // Test mouse drag-and-drop row reordering (drag fly over slash)
  const flyHandle = page.getByRole('button', { name: '拖动排序 飞鸿踏雪' })
  const slashBox = await page.locator('[data-step-id="slash"]').boundingBox()
  const handleBox = await flyHandle.boundingBox()
  assert.ok(handleBox && slashBox)
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(slashBox.x + 120, slashBox.y + slashBox.height * 0.8, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes[2]?.id === 'fly')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes[1]?.id === 'fly')

  // Test multi-select rows & batch delta edit
  await page.locator('[data-step-id="fly"]').click()
  await page.locator('[data-step-id="slash"]').click({ modifiers: ['Control'] })
  await page.locator('.batch-float-bar').getByText('已选 2 个操作').waitFor()
  await page.locator('.batch-float-bar').getByRole('button', { name: '统一增减 (±)' }).click()
  await page.getByLabel('批量时长秒', { exact: true }).fill('0.02')
  await page.locator('.batch-float-bar').getByRole('button', { name: '改时长' }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'fly')?.duration_us === 220_000)
  await page.locator('.batch-float-bar').getByRole('button', { name: '批量设置速点' }).click()
  const batchRapidDialog = page.getByRole('dialog', { name: '速点容错设置' })
  await batchRapidDialog.waitFor()
  await batchRapidDialog.getByRole('button', { name: '窗口速点' }).click()
  await batchRapidDialog.getByRole('button', { name: /稳健/ }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes.find(n => n.id === 'slash')?.rapid_tap?.interval_us === 60_000)
  await page.keyboard.press('Escape')

  // Test multi-select interval gaps & batch set
  await page.locator('[data-gap-index="0"]').click()
  await page.locator('[data-gap-index="1"]').click({ modifiers: ['Control'] })
  await page.locator('.batch-float-bar').getByText('已选 2 处间隔').waitFor()
  await page.locator('.batch-float-bar').getByRole('button', { name: '统一设为 (=)' }).click()
  await page.getByLabel('批量间隔秒', { exact: true }).fill('0.15')
  await page.locator('.batch-float-bar').getByRole('button', { name: '应用到所选间隔' }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.rotation.nodes[1]?.start_us === 150_000)
  await page.screenshot({ path: output + '/editor-batch.png' })

  // Test HUD toggle + HUD window rendering
  await page.getByRole('button', { name: /游戏悬浮窗/ }).click()
  await page.waitForFunction(() => window.__wbqa.hud?.enabled === true)
  const hudPage = await browser.newPage({ viewport: { width: 400, height: 56 } })
  await hudPage.addInitScript(() => {
    window.isTauri = true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'hud' } },
      transformCallback() { return 1 },
      async invoke(cmd) {
        if (cmd === 'get_telemetry') {
          return {
            state: 'playing', active_kind: 'play', phase_state: 'active',
            elapsed_us: 1_700_000, total_us: 4_000_000, count: 12,
            current_label: '焚此心', step_index: 5, total_steps: 6,
            mark_count: 1,
            last_mark: {
              id: 'mk-hud', at_us: 1_650_000, step_id: 'charge', step_index: 5, step_label: '焚此心', note: '',
            },
            armed_weapon: null, armed_project: null, target_title: '燕云十六声',
            controls: { record: 8, stop: 9, test_start: 10, test_stop: 11, test_mark: 7 },
          }
        }
        return null
      },
    }
  })
  await hudPage.goto(`http://127.0.0.1:${port}/?hud=1`)
  await hudPage.getByText('已标记问题点 #1').waitFor()
  await hudPage.getByText('F7标 / F11停').waitFor()
  await hudPage.screenshot({ path: output + '/hud.png' })
  await hudPage.close()

  // Test 键位流派 page
  const rail = page.locator('.side-rail')
  await rail.getByRole('button', { name: '键位流派' }).click()
  assert.equal(await page.getByLabel('标记问题点 F 键', { exact: true }).inputValue(), '7')
  await page.getByRole('button', { name: '惯用侧键', exact: true }).click()
  assert.equal(await page.getByRole('textbox', { name: '重击', exact: true }).inputValue(), 'Mouse5')
  assert.equal(await page.getByRole('textbox', { name: '奇术 5', exact: true }).inputValue(), 'Ctrl + 1')
  assert.equal(await page.getByRole('textbox', { name: '奇术 6', exact: true }).inputValue(), 'Ctrl + 2')
  assert.equal(await page.getByRole('textbox', { name: '奇术 7', exact: true }).inputValue(), 'Ctrl + 3')
  assert.equal(await page.getByRole('textbox', { name: '奇术 8', exact: true }).inputValue(), 'Ctrl + 4')
  assert.equal(await page.getByLabel('游戏客户端版本').count(), 0)
  assert.equal(await page.getByLabel('模板版本').count(), 0)
  assert.equal(await page.getByLabel('校准状态').count(), 0)
  assert.equal(await page.getByLabel('轴来源').count(), 0)
  await page.getByRole('button', { name: '惯用键鼠', exact: true }).click()
  await page.waitForFunction(() => window.__wbqa.projects[0]?.keymap?.name === '惯用键鼠')

  // Test 手打录制 page: 3-档移动模式 + F8 待命 + 连点簇展开与保存 + 生成可编辑轴
  await rail.getByRole('button', { name: '手打录制' }).click()
  const recPage = page.locator('.recording-studio')
  assert.ok(await recPage.getByRole('button', { name: '不录移动' }).evaluate(b => b.classList.contains('on')))
  await recPage.getByRole('button', { name: '吸附方向' }).click()
  await recPage.getByRole('button', { name: /准备 F8/ }).click()
  await page.locator('.telemetry-bar').getByText('F8 录制待命').waitFor()
  await page.locator('.telemetry-bar').getByRole('button', { name: '取消待命' }).click()
  await page.locator('.telemetry-bar').getByText('F10 打桩待命').waitFor()

  await recPage.locator('.lib-select').filter({ hasText: /蓄力与快速连点样例/ }).click()
  await recPage.getByText('连点 ×3 · 第 3 下').waitFor()
  await recPage.getByRole('button', { name: '连点 ×3 · 第 3 下' }).click()
  await recPage.getByRole('button', { name: /第 1 下/ }).click()
  await recPage.getByRole('button', { name: '保存精修*' }).click()
  await page.getByText('录制精修已保存').waitFor()
  await page.screenshot({ path: output + '/recording.png' })

  await recPage.getByRole('button', { name: '转为速点窗口' }).click()
  await recPage.getByRole('button', { name: '生成可编辑轴' }).click()
  await page.locator('[data-testid="sequence-table"]').waitFor()
  await page.locator('[data-step-id="recorded-wheel"]').waitFor()
  await page.locator('[data-step-id="op-special-mash"]').getByText(/速点 ×/).waitFor()

  // Test 打桩测试 page: no mandatory ready checkboxes, always auto-armed F10, pause/resume persists
  await rail.getByRole('button', { name: '打桩测试' }).click()
  await page.getByLabel('目标窗口', { exact: true }).selectOption('101')
  await page.getByRole('button', { name: 'A/B 交替' }).click()
  await page.getByLabel('任务名称', { exact: true }).fill('墨刃对比任务')
  await page.getByRole('button', { name: '保存任务快照' }).click()
  assert.equal(await page.getByLabel('装备与准备状态已就绪').count(), 0)
  await page.locator('.telemetry-bar').getByText('F10 打桩待命').waitFor()
  await page.waitForFunction(() => window.__wbqa.armedPlayRequest?.target?.hwnd === 101)
  await page.screenshot({ path: output + '/test.png' })
  await page.getByRole('button', { name: '暂停 F10 监听', exact: true }).click()
  await page.locator('.telemetry-bar').getByText('工作台空闲就绪').waitFor()
  await page.waitForFunction(() => window.__wbqa.workspace['hotkey-play-enabled'] === false)
  await page.locator('.telemetry-bar').getByRole('button', { name: '开启 F10 监听', exact: true }).click()
  await page.locator('.telemetry-bar').getByText('F10 打桩待命').waitFor()
  await page.waitForFunction(() => window.__wbqa.workspace['hotkey-play-enabled'] === true)
  await page.getByRole('button', { name: '开始下一轮', exact: true }).click()

  // Auto-routed to 伤害统计 -> 截图 OCR & 统计对比
  await page.locator('.shot-values').getByText('1,234,567', { exact: true }).waitFor()
  await page.waitForTimeout(200)
  await page.screenshot({ path: output + '/screenshots.png' })
  await page.getByRole('tab', { name: /打桩轮次与统计对比/ }).click()
  await page.getByRole('heading', { name: 'A 组统计' }).waitFor()
  await page.getByRole('heading', { name: '多维伤害演进折线图' }).waitFor()
  await page.getByRole('heading', { name: '技能伤害构成与次数统计' }).waitFor()
  await page.getByRole('button', { name: '导出 CSV 报表' }).click()
  await page.waitForFunction(() => window.__wbqa.lastWrittenFile?.text?.includes('1234567'))
  await page.waitForTimeout(200)
  await page.screenshot({ path: output + '/stats.png' })

  // Inspect recorded issue marker from stats -> edit note -> jump to Editor
  await page.getByRole('button', { name: '1 处' }).click()
  const markerDialog = page.getByRole('dialog', { name: '打桩问题点记录' })
  await markerDialog.waitFor()
  const markerNote = markerDialog.getByLabel('问题点 #1 备注', { exact: true })
  await markerNote.fill('此处衔接偏慢')
  await markerNote.press('Enter')
  await page.waitForFunction(() => window.__wbqa.runs[0]?.markers?.[0]?.note === '此处衔接偏慢')
  await markerDialog.getByRole('button', { name: '定位到排轴' }).click()
  await page.locator('[data-testid="sequence-table"]').waitFor()
  await page.locator('.marker-pill', { hasText: '1 处问题点' }).waitFor()
  await page.locator('.timeline-marker').waitFor()
  await page.locator('.marker-panel').getByText('打桩问题点排查').waitFor()

  // Long axis test (40+ rows)
  await page.evaluate(() => {
    const projects = JSON.parse(sessionStorage.getItem('qa-projects'))
    const workspace = JSON.parse(sessionStorage.getItem('qa-workspace'))
    const project = projects.find(p => p.id === workspace.project)
    const nodes = project.rotation.nodes
    const end = nodes.pop()
    const start = end.start_us
    for (let i = 0; i < 40; i++) nodes.push({ id: 'long-' + i, kind: 'wait', label: '等待 ' + i, start_us: start + i * 1000, duration_us: 1000 })
    end.start_us = start + 40000
    nodes.push(end)
    nodes.forEach((node, i) => { node.next = nodes[i + 1]?.id ?? null })
    sessionStorage.setItem('qa-projects', JSON.stringify(projects))
    workspace.page = 'editor'
    sessionStorage.setItem('qa-workspace', JSON.stringify(workspace))
  })
  await page.reload()
  await page.locator('[data-step-id="long-39"]').waitFor()
  await page.locator('[data-step-id="long-39"]').scrollIntoViewIfNeeded()
  await page.locator('[data-step-id="long-39"]').click()
  assert.equal(await page.getByLabel('等待时长', { exact: true }).inputValue(), '0.001')
  assert.ok(await page.locator('.sequence-scroll').evaluate(el => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/workspace-long-axis.png' })

  assert.deepEqual(errors, [])
  console.log('Headless Edge UI passed: Apple Design Liquid Glass 5-view shell, single-column spine table + rapid-tap tolerance + combo groups + F7 issue markers + multi-dimensional stats + 1440x860 & 1040x680 layout.')
} finally {
  await browser?.close()
  server.kill()
}
