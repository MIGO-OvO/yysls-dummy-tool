use crate::{
    engine, hooks,
    model::*,
    native::{self, Target},
    recording::{self, RecordingSession},
    results::*,
    screenshot::{self, ImageInfo, ImageReading, OcrArea, Region},
    store::{err, Store},
    update,
};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Controls {
    pub record: u32,
    pub stop: u32,
    pub test_start: u32,
    pub test_stop: u32,
    pub test_mark: u32,
}
impl Default for Controls {
    fn default() -> Self {
        Self {
            record: 8,
            stop: 9,
            test_start: 10,
            test_stop: 11,
            test_mark: 7,
        }
    }
}
impl Controls {
    fn from_storage(value: Value) -> Result<Self> {
        let missing_start = value.get("test_start").is_none();
        let missing_stop = value.get("test_stop").is_none();
        let missing_mark = value.get("test_mark").is_none();
        let mut controls: Self = serde_json::from_value(value).map_err(err)?;
        let mut used = vec![controls.record, controls.stop];
        if !missing_start {
            used.push(controls.test_start);
        }
        if !missing_stop {
            used.push(controls.test_stop);
        }
        if !missing_mark {
            used.push(controls.test_mark);
        }
        let mut choose = |preferred| {
            let key = [preferred, 10, 11, 7, 6, 5, 13, 14]
                .into_iter()
                .find(|key| !used.contains(key))
                .unwrap();
            used.push(key);
            key
        };
        if missing_start {
            controls.test_start = choose(10);
        }
        if missing_stop {
            controls.test_stop = choose(11);
        }
        if missing_mark {
            controls.test_mark = choose(7);
        }
        controls.shortcuts()?;
        Ok(controls)
    }

    fn numbers(&self) -> [u32; 5] {
        [
            self.record,
            self.stop,
            self.test_start,
            self.test_stop,
            self.test_mark,
        ]
    }
    fn codes(&self) -> [u32; 5] {
        self.numbers().map(|n| 111 + n)
    }
    fn shortcuts(&self) -> Result<[Shortcut; 5]> {
        let keys = self.numbers();
        if keys.into_iter().any(|n| !(1..=24).contains(&n))
            || keys
                .into_iter()
                .collect::<std::collections::HashSet<_>>()
                .len()
                != keys.len()
        {
            return Err("录制和打桩的五个快捷键须使用不同的 F1–F24 键".into());
        }
        let [record, stop, test_start, test_stop, test_mark] =
            keys.map(|n| format!("F{n}").parse().map_err(err));
        Ok([record?, stop?, test_start?, test_stop?, test_mark?])
    }
    fn validate(&self, p: &Project) -> Result<()> {
        fn contains_key(step: &Step, code: &str) -> bool {
            (step.recorded_chord.is_empty() && step.atoms.iter().any(|a| a.code == code))
                || step.body.iter().any(|child| contains_key(child, code))
        }
        for n in self.codes() {
            let c = format!("K{n}");
            if p.keymap
                .bindings
                .values()
                .flatten()
                .chain(&p.keymap.extra)
                .any(|b| b == &c)
                || p.rotation.nodes.iter().any(|step| contains_key(step, &c))
            {
                return Err(format!("F{} 与当前键位或轴事件冲突", n - 111));
            }
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct HudConfig {
    pub enabled: bool,
    pub anchor: String,
}
impl Default for HudConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            anchor: "top-right".into(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Telemetry {
    pub state: &'static str,
    pub active_kind: Option<&'static str>,
    pub phase_state: Option<&'static str>,
    pub elapsed_us: i64,
    pub total_us: i64,
    pub count: usize,
    pub current_label: Option<String>,
    pub step_index: usize,
    pub total_steps: usize,
    pub mark_count: usize,
    pub last_mark: Option<IssueMarker>,
    pub armed_weapon: Option<String>,
    pub armed_project: Option<String>,
    pub target_title: Option<String>,
    pub controls: Controls,
}

#[derive(Clone, Debug)]
struct ActiveStep {
    id: String,
    start_us: i64,
    end_us: i64,
    label: String,
}

fn build_issue_marker(at_us: i64, steps: &[ActiveStep]) -> IssueMarker {
    let idx = steps
        .iter()
        .rposition(|s| at_us >= s.start_us && at_us <= s.end_us)
        .or_else(|| steps.iter().rposition(|s| at_us >= s.start_us));
    match idx {
        Some(i) => {
            let s = &steps[i];
            let next = steps.get(i + 1);
            IssueMarker {
                id: id(),
                at_us,
                step_id: Some(s.id.clone()),
                step_index: i + 1,
                step_label: s.label.clone(),
                step_start_us: Some(s.start_us),
                step_end_us: Some(s.end_us),
                next_step_id: next.map(|n| n.id.clone()),
                next_step_label: next.map(|n| n.label.clone()),
                note: String::new(),
            }
        }
        None => {
            let first = steps.first();
            IssueMarker {
                id: id(),
                at_us,
                step_id: None,
                step_index: 0,
                step_label: "起手前".into(),
                step_start_us: None,
                step_end_us: None,
                next_step_id: first.map(|n| n.id.clone()),
                next_step_label: first.map(|n| n.label.clone()),
                note: String::new(),
            }
        }
    }
}

#[derive(Clone, Deserialize)]
pub struct RecordRequest {
    pub project: Project,
    pub target: Target,
    pub motion: bool,
    #[serde(default)]
    pub movement_mode: recording::MovementMode,
    pub delay_ms: u64,
}
#[derive(Deserialize)]
pub struct PlayRequest {
    pub variant: Variant,
    pub protocol: Protocol,
    pub target: Target,
    pub delay_ms: u64,
    #[serde(default = "capture_delay")]
    pub capture_delay_ms: u64,
    pub task_id: Option<String>,
}
fn capture_delay() -> u64 {
    1_200
}
struct PreparedPlay {
    variant: Variant,
    protocol: Protocol,
    target: Target,
    delay_ms: u64,
    capture_delay_ms: u64,
    task_id: Option<String>,
    round: u32,
    group: String,
    plan: Plan,
}
#[derive(Default)]
struct Runtime {
    active: Option<(&'static str, Arc<AtomicBool>)>,
    active_phase: Option<(&'static str, &'static str)>,
    active_elapsed_us: i64,
    active_total_us: i64,
    active_count: usize,
    active_target: Option<Target>,
    active_steps: Vec<ActiveStep>,
    active_play_origin: Option<std::time::Instant>,
    active_markers: Vec<IssueMarker>,
    updating: bool,
    armed: Option<RecordRequest>,
    armed_play: Option<PreparedPlay>,
    controls: Controls,
    hud: HudConfig,
    warning: String,
}
impl Runtime {
    fn telemetry(&self) -> Telemetry {
        let state = if let Some((kind, pstate)) = self.active_phase {
            match (kind, pstate) {
                ("record", "countdown") => "record_countdown",
                ("record", _) => "recording",
                ("play", "countdown") => "play_countdown",
                ("play", "capture") => "capturing",
                ("play", _) => "playing",
                ("image", _) => "capturing",
                _ => "idle",
            }
        } else if let Some((kind, _)) = self.active {
            match kind {
                "record" => "recording",
                "play" => "playing",
                "image" => "capturing",
                _ => "idle",
            }
        } else if self.armed.is_some() {
            "armed_record"
        } else if self.armed_play.is_some() {
            "armed_play"
        } else {
            "idle"
        };
        let total_steps = self.active_steps.len();
        let (current_label, step_index) = if state == "playing" && total_steps > 0 {
            let idx = self
                .active_steps
                .iter()
                .position(|s| self.active_elapsed_us >= s.start_us && self.active_elapsed_us <= s.end_us)
                .or_else(|| {
                    self.active_steps
                        .iter()
                        .rposition(|s| self.active_elapsed_us >= s.start_us)
                });
            match idx {
                Some(i) => (Some(self.active_steps[i].label.clone()), i + 1),
                None => (Some(self.active_steps[0].label.clone()), 0),
            }
        } else {
            (None, 0)
        };
        Telemetry {
            state,
            active_kind: self.active.as_ref().map(|v| v.0),
            phase_state: self.active_phase.map(|v| v.1),
            elapsed_us: self.active_elapsed_us,
            total_us: self.active_total_us,
            count: self.active_count,
            current_label,
            step_index,
            total_steps,
            mark_count: self.active_markers.len(),
            last_mark: self.active_markers.last().cloned(),
            armed_weapon: self
                .armed
                .as_ref()
                .map(|r| r.project.build.weapons[r.project.rotation.starting_weapon].clone()),
            armed_project: self
                .armed_play
                .as_ref()
                .map(|r| r.variant.project.name.clone()),
            target_title: self
                .active_target
                .as_ref()
                .map(|t| t.title.clone())
                .or_else(|| self.armed_play.as_ref().map(|r| r.target.title.clone()))
                .or_else(|| self.armed.as_ref().map(|r| r.target.title.clone())),
            controls: self.controls.clone(),
        }
    }
}
pub struct AppState {
    db: Mutex<Store>,
    runtime: Mutex<Runtime>,
}
fn sync_hud(app: &AppHandle, rt: &Runtime, override_target: Option<&Target>) {
    if let Some(hud_win) = app.get_webview_window("hud") {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = hud_win.hwnd() {
            let target = override_target
                .or(rt.active_target.as_ref())
                .or_else(|| rt.armed_play.as_ref().map(|r| &r.target))
                .or_else(|| rt.armed.as_ref().map(|r| &r.target));
            native::configure_hud(hwnd.0 as isize, rt.hud.enabled, &rt.hud.anchor, target);
        }
    }
}
fn emit_telemetry(app: &AppHandle) {
    let payload = {
        let state = app.state::<AppState>();
        let Ok(rt) = state.runtime.lock() else {
            return;
        };
        rt.telemetry()
    };
    let _ = app.emit("telemetry", payload);
}
fn phase(app: &AppHandle, kind: &'static str, state_name: &'static str, elapsed_us: i64, count: usize) {
    {
        let state = app.state::<AppState>();
        if let Ok(mut rt) = state.runtime.lock() {
            rt.active_phase = Some((kind, state_name));
            rt.active_elapsed_us = elapsed_us;
            rt.active_count = count;
        };
    }
    let _ = app.emit(
        "phase",
        json!({"kind":kind,"state":state_name,"elapsed_us":elapsed_us,"count":count}),
    );
    emit_telemetry(app);
}
fn done(
    app: &AppHandle,
    kind: &str,
    result: Result<String>,
    capture: Option<Result<String>>,
    marker_count: Option<usize>,
) {
    {
        let state = app.state::<AppState>();
        let mut rt = state.runtime.lock().unwrap();
        rt.active = None;
        rt.active_phase = None;
        rt.active_elapsed_us = 0;
        rt.active_total_us = 0;
        rt.active_count = 0;
        rt.active_target = None;
        rt.active_steps.clear();
        rt.active_play_origin = None;
        rt.active_markers.clear();
        sync_hud(app, &rt, None);
    }
    emit_telemetry(app);
    let (image_id, capture_error) = match capture {
        Some(Ok(id)) => (Some(id), None),
        Some(Err(error)) => (None, Some(error)),
        None => (None, None),
    };
    let payload = match result {
        Ok(id) => {
            json!({"kind":kind,"id":id,"image_id":image_id,"capture_error":capture_error,"marker_count":marker_count})
        }
        Err(error) => json!({"kind":kind,"error":error}),
    };
    let _ = app.emit("operation", payload);
}
fn begin(rt: &mut Runtime, kind: &'static str) -> Result<Arc<AtomicBool>> {
    if rt.updating {
        return Err("正在安装更新".into());
    }
    if rt.active.is_some() {
        return Err("请先完成当前录制、回放或截图".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    rt.active = Some((kind, cancel.clone()));
    Ok(cancel)
}
fn check_target(target: &Target, delay: u64) -> Result<()> {
    if !target.valid() || target.pid == std::process::id() {
        return Err("目标窗口无效，请刷新窗口列表".into());
    }
    if delay > 60_000 {
        return Err("倒计时最长 60 秒".into());
    }
    Ok(())
}
fn presets() -> Vec<Project> {
    serde_json::from_str(include_str!("../../templates/presets.json")).expect("内置模板格式")
}
#[tauri::command]
fn bootstrap(state: State<AppState>) -> Result<Value> {
    let (controls, warning, active, armed_weapon, armed_test, hud, telemetry) = {
        let rt = state.runtime.lock().map_err(err)?;
        (
            rt.controls.clone(),
            rt.warning.clone(),
            rt.active.as_ref().map(|v| v.0),
            rt.armed
                .as_ref()
                .map(|r| r.project.build.weapons[r.project.rotation.starting_weapon].clone()),
            rt.armed_play
                .as_ref()
                .map(|r| json!({"project":r.variant.project.name,"target":r.target.title})),
            rt.hud.clone(),
            rt.telemetry(),
        )
    };
    let db = state.db.lock().map_err(err)?;
    let sessions = db.list::<RecordingSession>("recording")?;
    let records=sessions.iter().map(|s|{
        let name=db.get::<String>("recording_name",&s.id)?.as_deref().unwrap_or(&s.name).to_owned();
        Ok(json!({"id":s.id,"name":name,"created_at":s.created_at,"duration_us":s.duration_us,"reason":s.reason,
            "count":s.raw.len(),"truncated":s.truncated,"motion":s.motion,"movement_mode":s.movement_mode,"build":s.project.build.name}))
    }).collect::<Result<Vec<_>>>()?;
    let sessions: std::collections::HashMap<_, _> =
        sessions.iter().map(|s| (s.id.as_str(), s)).collect();
    let mut projects = db.list::<Project>("project")?;
    for project in &mut projects {
        let session = recording::source_recording(project).and_then(|id| sessions.get(id).copied());
        recording::upgrade_axis(project, session);
        project.fill_default_bindings();
    }
    let runs = db.list::<TestRun>("run")?;
    let mut images = db.images()?;
    for image in &mut images {
        if image.reading.ocr.is_none() && image.reading.error.is_none() {
            image.reading.ocr = runs
                .iter()
                .filter_map(|run| run.settlement.as_ref())
                .find(|s| s.image_id.as_ref() == Some(&image.info.id))
                .and_then(|s| s.ocr.clone());
        }
    }
    let runs: Vec<_> = runs
        .iter()
        .map(|r| {
            json!({
                "id": r.id,
                "task_id": r.task_id,
                "round": r.round,
                "group": r.group,
                "created_at": r.created_at,
                "project_id": r.snapshot.project.id,
                "project_name": r.snapshot.project.name,
                "build_name": r.snapshot.project.build.name,
                "gear_name": r.snapshot.gear.name,
                "reason": r.report.reason,
                "elapsed_us": r.report.elapsed_us,
                "metrics": r.report.metrics,
                "settlement": r.settlement,
                "exclusion": r.exclusion(),
                "markers": r.markers,
            })
        })
        .collect();
    Ok(
        json!({"presets":presets(),"projects":projects,"recordings":records,
        "tasks":db.list::<Task>("task")?,"runs":runs,"controls":controls,"warning":warning,
        "active":active,"armed_weapon":armed_weapon,"armed_test":armed_test,"images":images,
        "hud":hud,"telemetry":telemetry,"workspace":db.workspace()?}),
    )
}
#[tauri::command]
fn list_windows() -> Vec<Target> {
    native::targets()
}
#[tauri::command]
fn validate_project(project: Project) -> Result<Value> {
    let plan = compile_draft(&project)?;
    Ok(json!({"duration_us":plan.duration_us,"count":plan.events.len()}))
}
#[tauri::command]
fn prepare_axis(state: State<AppState>, mut project: Project) -> Result<Project> {
    if let Some(id) =
        recording::source_recording(&project).filter(|_| !project.rotation.recorded_chords)
    {
        let session = state
            .db
            .lock()
            .map_err(err)?
            .get::<RecordingSession>("recording", id)?;
        recording::upgrade_axis(&mut project, session.as_ref());
    }
    project.fill_default_bindings();
    compile_draft(&project)?;
    Ok(project)
}
#[tauri::command]
fn save_project(state: State<AppState>, project: Project) -> Result<Project> {
    state.db.lock().map_err(err)?.project(project)
}
#[tauri::command]
fn save_workspace(state: State<AppState>, key: String, value: Value) -> Result<()> {
    state
        .db
        .lock()
        .map_err(err)?
        .put("workspace_v1", &key, &value)
}
#[tauri::command]
fn finish_close(app: AppHandle, window: WebviewWindow, state: State<AppState>) -> Result<()> {
    let mut rt = state.runtime.lock().map_err(err)?;
    if rt.updating {
        return Err("正在安装更新".into());
    }
    if let Some((_, flag)) = &rt.active {
        flag.store(true, Ordering::Release);
        return Err("正在停止本轮操作，结束后即可关闭".into());
    }
    rt.armed = None;
    rt.armed_play = None;
    drop(rt);
    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.destroy();
    }
    window.destroy().map_err(err)
}
#[tauri::command]
fn get_telemetry(state: State<AppState>) -> Result<Telemetry> {
    Ok(state.runtime.lock().map_err(err)?.telemetry())
}
#[tauri::command]
fn set_hud_config(
    app: AppHandle,
    state: State<AppState>,
    config: HudConfig,
    target: Option<Target>,
) -> Result<HudConfig> {
    let mut rt = state.runtime.lock().map_err(err)?;
    rt.hud = config.clone();
    state
        .db
        .lock()
        .map_err(err)?
        .put("settings", "hud", &config)?;
    sync_hud(&app, &rt, target.as_ref());
    Ok(config)
}
#[tauri::command]
async fn install_update(app: AppHandle, version: String) -> Result<()> {
    let update = update::latest(&app)
        .await?
        .filter(|update| update.version == version)
        .ok_or("GitHub Release 已变更，请重新检查更新")?;
    let state = app.state::<AppState>();
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        if rt.active.is_some() {
            return Err("请先完成当前录制、回放或截图".into());
        }
        if rt.updating {
            return Err("正在安装更新".into());
        }
        rt.updating = true;
    }
    let result = update.download_and_install(|_, _| {}, || {}).await;
    state.runtime.lock().map_err(err)?.updating = false;
    result.map_err(|_| "下载、验签或启动安装失败，请重试".into())
}
#[tauri::command]
fn set_controls(
    app: AppHandle,
    state: State<AppState>,
    controls: Controls,
    project: Project,
) -> Result<String> {
    let shortcuts = controls.shortcuts()?;
    validate_editable(&project)?;
    controls.validate(&project)?;
    let mut rt = state.runtime.lock().map_err(err)?;
    if rt.active.is_some() {
        return Err("请在空闲时修改快捷键".into());
    }
    let old = rt.controls.shortcuts()?;
    let mut registered: Vec<Shortcut> = vec![];
    let mgr = app.global_shortcut();
    for s in shortcuts {
        if !mgr.is_registered(s) {
            if let Err(e) = mgr.register(s) {
                for new in registered {
                    let _ = mgr.unregister(new);
                }
                return Err(format!("快捷键注册失败，{e}"));
            }
            registered.push(s);
        }
    }
    let stored = state
        .db
        .lock()
        .map_err(err)
        .and_then(|db| db.put("settings", "controls", &controls));
    if let Err(error) = stored {
        for new in registered {
            let _ = mgr.unregister(new);
        }
        return Err(error);
    }
    rt.controls = controls;
    rt.armed = None;
    rt.armed_play = None;
    rt.warning.clear();
    for s in old {
        if !shortcuts.contains(&s) && mgr.is_registered(s) {
            if let Err(e) = mgr.unregister(s) {
                rt.warning = format!("旧快捷键释放失败，{e}");
            }
        }
    }
    let warning = rt.warning.clone();
    sync_hud(&app, &rt, None);
    drop(rt);
    emit_telemetry(&app);
    Ok(warning)
}
#[tauri::command]
fn arm_record(app: AppHandle, state: State<AppState>, request: RecordRequest) -> Result<()> {
    let mut request = request;
    request.project.keymap.fill_recording_bindings();
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        if rt.active.is_some() {
            return Err("请在空闲时设置录制".into());
        }
        check_target(&request.target, request.delay_ms)?;
        compile_draft(&request.project)?;
        rt.controls.validate(&request.project)?;
        rt.armed = Some(request);
        sync_hud(&app, &rt, None);
    }
    emit_telemetry(&app);
    Ok(())
}
#[tauri::command]
fn disarm_record(app: AppHandle, state: State<AppState>) -> Result<()> {
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        rt.armed = None;
        sync_hud(&app, &rt, None);
    }
    emit_telemetry(&app);
    Ok(())
}
fn capture_keymap_for_mode(base: &Keymap, mode: recording::MovementMode) -> Keymap {
    let mut map = base.clone();
    map.fill_recording_bindings();
    if mode == recording::MovementMode::Off {
        for dir in ["move_forward", "move_back", "move_left", "move_right"] {
            map.bindings.remove(dir);
        }
    }
    map
}
fn begin_record(app: &AppHandle, request: Option<RecordRequest>) -> Result<()> {
    let state = app.state::<AppState>();
    let mut rt = state.runtime.lock().map_err(err)?;
    if rt.active.is_some() {
        return Err("请先完成当前录制、回放或截图".into());
    }
    let mut request = request
        .or_else(|| rt.armed.clone())
        .ok_or("请先在录制页准备录制")?;
    let capture_map = capture_keymap_for_mode(&request.project.keymap, request.movement_mode);
    request.project.keymap.fill_recording_bindings();
    check_target(&request.target, request.delay_ms)?;
    compile_draft(&request.project)?;
    rt.controls.validate(&request.project)?;
    let codes = rt.controls.codes();
    let cancel = begin(&mut rt, "record")?;
    rt.active_target = Some(request.target.clone());
    rt.active_total_us = request.delay_ms as i64 * 1000;
    rt.armed = Some(request.clone());
    sync_hud(app, &rt, None);
    drop(rt);
    emit_telemetry(app);
    let app = app.clone();
    thread::spawn(move || {
        phase(
            &app,
            "record",
            "countdown",
            request.delay_ms as i64 * 1000,
            0,
        );
        let result = (|| -> Result<String> {
            let env = native::environment(&request.target)?;
            let (atoms, duration_us, reason) = hooks::capture(
                &request.target,
                &capture_map,
                &codes,
                request.motion,
                request.delay_ms,
                &cancel,
                |t, n| phase(&app, "record", "active", t, n),
            )?;
            let (raw, truncated) = recording::mark_raw(atoms);
            let record = RecordingSession {
                id: id(),
                name: format!(
                    "{} · 手打 {}",
                    request.project.build.name,
                    chrono::Local::now().format("%m-%d %H:%M:%S")
                ),
                created_at: now(),
                schema_version: 1,
                project: request.project,
                target: request.target,
                environment: env,
                motion: request.motion,
                movement_mode: request.movement_mode,
                reason,
                duration_us,
                raw,
                truncated,
            };
            app.state::<AppState>().db.lock().map_err(err)?.insert(
                "recording",
                &record.id,
                &record,
            )?;
            Ok(record.id)
        })();
        done(&app, "record", result, None, None);
    });
    Ok(())
}
#[tauri::command]
fn start_record(app: AppHandle, request: RecordRequest) -> Result<()> {
    begin_record(&app, Some(request))
}
#[tauri::command]
fn stop(state: State<AppState>) -> Result<()> {
    if let Some((_, flag)) = &state.runtime.lock().map_err(err)?.active {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}
#[tauri::command]
fn recording_detail(state: State<AppState>, id: String) -> Result<Value> {
    let db = state.db.lock().map_err(err)?;
    let recording = db.recording(&id)?;
    let trace = recording::weapon_trace(&recording, recording.raw.len());
    let edits = db.get::<recording::SavedRecordingEdits>("recording_edits", &id)?;
    let default_opts = recording::RecordingAnalyzeOptions {
        movement_mode: recording.movement_mode,
        ..Default::default()
    };
    let default_ops = recording::analyze_recording(&recording, &default_opts);
    Ok(json!({
        "recording": recording,
        "trace": trace,
        "edits": edits,
        "default_ops": default_ops,
        "default_options": default_opts
    }))
}
#[tauri::command]
fn analyze_recording_ops(
    state: State<AppState>,
    id: String,
    options: recording::RecordingAnalyzeOptions,
) -> Result<Vec<recording::RecordedOp>> {
    let db = state.db.lock().map_err(err)?;
    let recording = db.recording(&id)?;
    Ok(recording::analyze_recording(&recording, &options))
}
#[tauri::command]
fn save_recording_edits(
    state: State<AppState>,
    id: String,
    edits: recording::SavedRecordingEdits,
) -> Result<()> {
    let db = state.db.lock().map_err(err)?;
    db.recording(&id)?;
    db.put("recording_edits", &id, &edits)
}
#[tauri::command]
fn reset_recording_edits(state: State<AppState>, id: String) -> Result<Value> {
    let db = state.db.lock().map_err(err)?;
    let recording = db.recording(&id)?;
    db.remove("recording_edits", &id)?;
    let default_opts = recording::RecordingAnalyzeOptions {
        movement_mode: recording.movement_mode,
        ..Default::default()
    };
    let ops = recording::analyze_recording(&recording, &default_opts);
    Ok(json!({"options": default_opts, "ops": ops}))
}
#[tauri::command]
fn import_recording(state: State<AppState>, mut recording: RecordingSession) -> Result<String> {
    if recording.schema_version != 1
        || recording.name.trim().is_empty()
        || !(0..=MAX_US).contains(&recording.duration_us)
        || recording.raw.len() > MAX_EVENTS
        || recording
            .raw
            .windows(2)
            .any(|w| w[0].input.at_us > w[1].input.at_us || w[0].input.order >= w[1].input.order)
    {
        return Err("录制版本、时长或事件顺序无效".into());
    }
    for raw in &recording.raw {
        check_atom(&raw.input)?;
        if raw.input.at_us > recording.duration_us
            || raw.input.repaired
            || (raw.input.op == Op::Move && !recording.motion)
        {
            return Err("原始录制包含超出范围或修补过的事件".into());
        }
    }
    let (expected, truncated) =
        recording::mark_raw(recording.raw.iter().map(|r| r.input.clone()).collect());
    if truncated != recording.truncated
        || expected
            .iter()
            .zip(&recording.raw)
            .any(|(a, b)| a.repeat != b.repeat || a.device != b.device)
    {
        return Err("录制的设备、重复或截断标记有误".into());
    }
    compile_draft(&recording.project)?;
    recording.id = id();
    state
        .db
        .lock()
        .map_err(err)?
        .insert("recording", &recording.id, &recording)?;
    Ok(recording.id)
}
#[tauri::command]
fn rename_recording(state: State<AppState>, id: String, name: String) -> Result<()> {
    if name.trim().is_empty() {
        return Err("录制名称不能为空".into());
    }
    let db = state.db.lock().map_err(err)?;
    db.recording(&id)?;
    db.put("recording_name", &id, &name)
}
#[tauri::command]
fn convert_recording(
    state: State<AppState>,
    id: String,
    from_us: i64,
    to_us: i64,
    ops: Option<Vec<recording::RecordedOp>>,
) -> Result<Project> {
    let db = state.db.lock().map_err(err)?;
    let mut record = db.recording(&id)?;
    if let Some(name) = db.get("recording_name", &id)? {
        record.name = name;
    }
    if let Some(ops) = ops {
        return recording::convert_with_ops(&record, &ops, from_us, to_us);
    }
    if let Some(edits) = db.get::<recording::SavedRecordingEdits>("recording_edits", &id)? {
        return recording::convert_with_ops(&record, &edits.ops, from_us, to_us);
    }
    recording::convert(&record, from_us, to_us)
}
#[tauri::command]
fn delete_project(state: State<AppState>, id: String) -> Result<()> {
    state.db.lock().map_err(err)?.remove("project", &id)
}
#[tauri::command]
fn delete_recording(state: State<AppState>, id: String) -> Result<()> {
    let db = state.db.lock().map_err(err)?;
    db.remove("recording", &id)?;
    db.remove("recording_name", &id)?;
    db.remove("recording_edits", &id)?;
    Ok(())
}
#[tauri::command]
fn delete_task(state: State<AppState>, id: String) -> Result<()> {
    state.db.lock().map_err(err)?.remove("task", &id)
}
#[tauri::command]
fn delete_run(state: State<AppState>, id: String) -> Result<()> {
    state.db.lock().map_err(err)?.remove("run", &id)
}
#[tauri::command]
fn delete_image(state: State<AppState>, id: String) -> Result<()> {
    state.db.lock().map_err(err)?.remove_image(&id)
}
#[tauri::command]
fn update_run_settlement(
    state: State<AppState>,
    id: String,
    settlement: Settlement,
) -> Result<TestRun> {
    state.db.lock().map_err(err)?.update_result(&id, settlement)
}
#[tauri::command]
fn export_runs_csv(state: State<AppState>, task_id: Option<String>) -> Result<String> {
    let mut runs = state.db.lock().map_err(err)?.list::<TestRun>("run")?;
    if let Some(tid) = task_id.filter(|s| !s.is_empty()) {
        runs.retain(|r| r.task_id.as_deref() == Some(&tid));
    }
    runs.sort_by_key(|r| (r.created_at.clone(), r.round));
    Ok(csv(&runs))
}
fn prepare_play(state: &AppState, rt: &Runtime, request: PlayRequest) -> Result<PreparedPlay> {
    if rt.active.is_some() {
        return Err("请先完成当前录制、回放或截图".into());
    }
    check_target(&request.target, request.delay_ms)?;
    if request.capture_delay_ms > 60_000 {
        return Err("结算截图延时最长 60 秒".into());
    }
    let (variant, protocol, task_id, round, group) = {
        let db = state.db.lock().map_err(err)?;
        if let Some(id) = request.task_id {
            let task: Task = db.get("task", &id)?.ok_or("找不到测试任务")?;
            let mut runs: Vec<_> = db
                .list::<TestRun>("run")?
                .into_iter()
                .filter(|r| r.task_id.as_deref() == Some(&id))
                .collect();
            runs.sort_by_key(|r| r.round);
            let round = runs.last().map_or(0, |r| r.round + 1);
            if round >= task.total() {
                return Err("本任务轮次已完成".into());
            }
            if let Some(last) = runs.last() {
                let since = chrono::DateTime::parse_from_rfc3339(&last.updated_at)
                    .map_err(err)?
                    .with_timezone(&chrono::Utc);
                let next = since + chrono::TimeDelta::milliseconds(task.interval_ms as i64);
                if next > chrono::Utc::now() {
                    return Err(format!(
                        "轮间等待还剩 {} 秒",
                        (next - chrono::Utc::now())
                            .num_milliseconds()
                            .max(0)
                            .div_euclid(1000)
                            + 1
                    ));
                }
            }
            let (group, v) = task.variant(round);
            (v.clone(), task.protocol, Some(id), round, group.to_string())
        } else {
            (request.variant, request.protocol, None, 0, "A".into())
        }
    };
    variant.validate()?;
    protocol.validate()?;
    let mut plan = compile(&variant.project)?;
    if plan.events.is_empty() {
        return Err("轴内没有可执行输入".into());
    }
    rt.controls.validate(&variant.project)?;
    if plan.duration_us > protocol.duration_us {
        return Err("测试时长短于轴的结束时刻".into());
    }
    plan.duration_us = protocol.duration_us;
    Ok(PreparedPlay {
        variant,
        protocol,
        target: request.target,
        delay_ms: request.delay_ms,
        capture_delay_ms: request.capture_delay_ms,
        task_id,
        round,
        group,
        plan,
    })
}
#[tauri::command]
fn arm_play(app: AppHandle, state: State<AppState>, request: PlayRequest) -> Result<()> {
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        rt.armed_play = Some(prepare_play(&state, &rt, request)?);
        sync_hud(&app, &rt, None);
    }
    emit_telemetry(&app);
    Ok(())
}
#[tauri::command]
fn disarm_play(app: AppHandle, state: State<AppState>) -> Result<()> {
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        rt.armed_play = None;
        sync_hud(&app, &rt, None);
    }
    emit_telemetry(&app);
    Ok(())
}
#[tauri::command]
fn start_play(app: AppHandle, state: State<AppState>, request: PlayRequest) -> Result<()> {
    let mut rt = state.runtime.lock().map_err(err)?;
    let play = prepare_play(&state, &rt, request)?;
    launch_play(app, &mut rt, play)
}
fn record_play_marker_locked(rt: &mut Runtime) -> Result<Option<IssueMarker>> {
    if rt.active.as_ref().map(|v| v.0) != Some("play")
        || rt.active_phase != Some(("play", "active"))
    {
        return Err("仅在打桩执行过程中可标记问题点".into());
    }
    let at_us = rt
        .active_play_origin
        .map(|o| o.elapsed().as_micros() as i64)
        .unwrap_or(rt.active_elapsed_us)
        .clamp(0, rt.active_total_us);
    if rt
        .active_markers
        .last()
        .is_some_and(|m| (at_us - m.at_us).abs() < 250_000)
    {
        return Ok(None);
    }
    if rt.active_markers.len() >= 200 {
        return Err("单轮最多标记 200 处问题点".into());
    }
    let marker = build_issue_marker(at_us, &rt.active_steps);
    rt.active_markers.push(marker.clone());
    Ok(Some(marker))
}
#[tauri::command]
fn mark_play_issue(app: AppHandle, state: State<AppState>) -> Result<Option<IssueMarker>> {
    let marker = {
        let mut rt = state.runtime.lock().map_err(err)?;
        record_play_marker_locked(&mut rt)?
    };
    if let Some(m) = &marker {
        let _ = app.emit("marker", m);
        emit_telemetry(&app);
    }
    Ok(marker)
}
#[tauri::command]
fn update_run_markers(
    state: State<AppState>,
    id: String,
    markers: Vec<IssueMarker>,
) -> Result<TestRun> {
    state
        .db
        .lock()
        .map_err(err)?
        .update_run_markers(&id, markers)
}
fn launch_play(app: AppHandle, rt: &mut Runtime, play: PreparedPlay) -> Result<()> {
    let cancel = begin(rt, "play")?;
    rt.armed_play = None;
    rt.active_target = Some(play.target.clone());
    rt.active_total_us = play.plan.duration_us;
    rt.active_play_origin = None;
    rt.active_markers.clear();
    rt.active_steps = play
        .variant
        .project
        .rotation
        .nodes
        .iter()
        .filter(|n| !matches!(n.kind, Kind::Start | Kind::End))
        .map(|n| ActiveStep {
            id: n.id.clone(),
            start_us: n.start_us,
            end_us: n.start_us + n.duration_us,
            label: n.label.clone(),
        })
        .collect();
    sync_hud(&app, rt, None);
    let test_start_vk = 111 + rt.controls.test_start;
    let PreparedPlay {
        variant,
        protocol,
        target,
        delay_ms,
        capture_delay_ms,
        task_id,
        round,
        group,
        plan,
    } = play;
    let app_for_emit = app.clone();
    thread::spawn(move || {
        let _timer = engine::Timer::start();
        emit_telemetry(&app_for_emit);
        phase(&app, "play", "countdown", delay_ms as i64 * 1000, 0);
        let run_id = id();
        let mut image = None;
        let mut marker_count = None;
        let result = (|| -> Result<String> {
            engine::countdown(delay_ms, &cancel)?;
            native::wait_key_released(test_start_vk, 250, &cancel);
            if cancel.load(Ordering::Acquire) {
                return Err("手动停止".into());
            }
            if !target.focused() {
                return Err("倒计时结束时目标窗口未在前台".into());
            }
            let mut prepared = native::PreparedNative::new(target.clone(), &plan)?;
            let created_at = now();
            if let Ok(mut rt) = app.state::<AppState>().runtime.lock() {
                rt.active_play_origin = Some(std::time::Instant::now());
            }
            struct PlayProgress {
                elapsed_us: AtomicI64,
                count: AtomicUsize,
                active: AtomicBool,
            }
            let prog = Arc::new(PlayProgress {
                elapsed_us: AtomicI64::new(0),
                count: AtomicUsize::new(0),
                active: AtomicBool::new(true),
            });
            let prog_rep = Arc::clone(&prog);
            let app_rep = app.clone();
            let reporter = thread::spawn(move || {
                phase(&app_rep, "play", "active", 0, 0);
                while prog_rep.active.load(Ordering::Acquire) {
                    thread::sleep(std::time::Duration::from_millis(120));
                    if !prog_rep.active.load(Ordering::Acquire) {
                        break;
                    }
                    let t = prog_rep.elapsed_us.load(Ordering::Relaxed);
                    let n = prog_rep.count.load(Ordering::Relaxed);
                    phase(&app_rep, "play", "active", t, n);
                }
            });
            let report = engine::execute(&plan, &mut prepared, &cancel, |t, n| {
                prog.elapsed_us.store(t, Ordering::Relaxed);
                prog.count.store(n, Ordering::Relaxed);
            });
            prog.active.store(false, Ordering::Release);
            let _ = reporter.join();
            let markers = {
                let state = app.state::<AppState>();
                let mut rt = state.runtime.lock().map_err(err)?;
                rt.active_play_origin = None;
                std::mem::take(&mut rt.active_markers)
            };
            marker_count = Some(markers.len());
            let run = TestRun {
                id: run_id.clone(),
                created_at,
                updated_at: now(),
                schema_version: 1,
                task_id,
                round,
                group,
                target,
                snapshot: variant,
                protocol,
                plan,
                report,
                settlement: None,
                markers,
            };
            app.state::<AppState>()
                .db
                .lock()
                .map_err(err)?
                .insert("run", &run.id, &run)?;
            if run.report.reason == "完成" {
                phase(&app, "play", "capture", capture_delay_ms as i64 * 1000, 0);
                image = Some(engine::countdown(capture_delay_ms, &cancel).and_then(|_| {
                    let (mut info, png) = screenshot::capture(&run.target)?;
                    info.run_id = Some(run_id.clone());
                    store_image(&app, &info, &png)?;
                    Ok(info.id)
                }));
            }
            Ok(run_id)
        })();
        done(&app, "play", result, image, marker_count);
    });
    Ok(())
}
#[tauri::command]
fn save_task(state: State<AppState>, mut task: Task) -> Result<Task> {
    task.validate()?;
    task.created_at = now();
    task.updated_at = task.created_at.clone();
    state
        .db
        .lock()
        .map_err(err)?
        .insert("task", &task.id, &task)?;
    Ok(task)
}
#[tauri::command]
fn capture_image(
    app: AppHandle,
    state: State<AppState>,
    target: Target,
    delay_ms: u64,
) -> Result<()> {
    check_target(&target, delay_ms)?;
    {
        let mut rt = state.runtime.lock().map_err(err)?;
        let cancel = begin(&mut rt, "image")?;
        rt.active_target = Some(target.clone());
        rt.active_total_us = delay_ms as i64 * 1000;
        let app_clone = app.clone();
        thread::spawn(move || {
            phase(&app_clone, "image", "countdown", delay_ms as i64 * 1000, 0);
            let result = (|| -> Result<String> {
                engine::countdown(delay_ms, &cancel)?;
                let (info, png) = screenshot::capture(&target)?;
                store_image(&app_clone, &info, &png)?;
                Ok(info.id)
            })();
            done(&app_clone, "image", result, None, None);
        });
    }
    emit_telemetry(&app);
    Ok(())
}
fn inferred_dummy_duration(proto_us: i64) -> i64 {
    const WINDOWS: [i64; 6] = [
        300_000_000,
        180_000_000,
        120_000_000,
        90_000_000,
        60_000_000,
        30_000_000,
    ];
    for &w in &WINDOWS {
        if proto_us >= w - 2_000_000 && proto_us - w <= 45_000_000 {
            return w;
        }
    }
    proto_us
}

fn sync_run_settlement(db: &Store, info: &ImageInfo, ocr: &OcrRead) -> Result<()> {
    let Some(run_id) = info.run_id.as_deref() else {
        return Ok(());
    };
    if ocr.damage.is_none() && ocr.dps.is_none() {
        return Ok(());
    }
    let Some(run) = db.get::<TestRun>("run", run_id)? else {
        return Ok(());
    };
    let prev = run.settlement.as_ref();
    let prev_auto_timing = prev.is_some_and(|s| {
        let t = s.timing_note.trim();
        t.is_empty()
            || t.contains("折算")
            || t.contains("沿用协议")
            || t.contains("标准窗口")
    });
    let inferred_dur = inferred_dummy_duration(run.protocol.duration_us);
    let duration_us = ocr
        .duration_us
        .or_else(|| {
            if prev_auto_timing {
                Some(inferred_dur)
            } else {
                prev.and_then(|s| s.duration_us)
            }
        })
        .or(Some(inferred_dur));
    let mut damage = ocr.damage.or_else(|| prev.and_then(|s| s.damage));
    let mut dps = ocr.dps.or_else(|| {
        if ocr.duration_us.is_none() && prev_auto_timing {
            None
        } else {
            prev.and_then(|s| s.dps)
        }
    });
    let mut derived_note = String::new();
    if let Some(dur) = duration_us.filter(|d| *d > 0) {
        let secs = dur as f64 / 1_000_000.0;
        if damage.is_some() && dps.is_none() {
            dps = Some((damage.unwrap() / secs).round());
            derived_note = "由总伤与统计时长折算秒伤".into();
        } else if dps.is_some() && damage.is_none() {
            damage = Some((dps.unwrap() * secs).round());
            derived_note = "由秒伤与统计时长折算总伤".into();
        }
    }
    if damage.is_none() || dps.is_none() || duration_us.is_none() {
        return Ok(());
    }
    let timing_note = if let Some(s) = prev.filter(|_| !prev_auto_timing) {
        s.timing_note.clone()
    } else if !derived_note.is_empty() {
        derived_note
    } else if ocr.duration_us.is_none() {
        if inferred_dur != run.protocol.duration_us {
            "按木桩标准窗口统计".into()
        } else {
            "沿用协议统计时长".into()
        }
    } else {
        String::new()
    };
    let settlement = Settlement {
        damage,
        dps,
        duration_us,
        timing_note,
        image_id: Some(info.id.clone()),
        ocr: Some(ocr.clone()),
        observation: prev.map(|s| s.observation.clone()).unwrap_or_default(),
        exclusion: prev.map(|s| s.exclusion.clone()).unwrap_or_default(),
        include_outside_tolerance: prev.is_some_and(|s| s.include_outside_tolerance),
    };
    if settlement.validate().is_ok() {
        let _ = db.update_result(run_id, settlement);
    }
    Ok(())
}
fn store_image(app: &AppHandle, info: &ImageInfo, png: &[u8]) -> Result<()> {
    let state = app.state::<AppState>();
    let area: Option<OcrArea> = {
        let db = state.db.lock().map_err(err)?;
        db.add_image(info, png)?;
        db.get("settings", "ocr_area")?
    };
    let reading = match screenshot::recognize(png, Region::for_image(info, None)) {
        Ok(ocr) if ocr.damage.is_some() || ocr.dps.is_some() => ImageReading {
            ocr: Some(ocr),
            error: None,
        },
        full_attempt => {
            if let Some(saved_area) = area {
                match screenshot::recognize(png, Region::for_image(info, Some(saved_area))) {
                    Ok(ocr) if ocr.damage.is_some() || ocr.dps.is_some() => ImageReading {
                        ocr: Some(ocr),
                        error: None,
                    },
                    _ => match full_attempt {
                        Ok(ocr) => ImageReading { ocr: Some(ocr), error: None },
                        Err(error) => ImageReading { ocr: None, error: Some(error) },
                    },
                }
            } else {
                match full_attempt {
                    Ok(ocr) => ImageReading { ocr: Some(ocr), error: None },
                    Err(error) => ImageReading { ocr: None, error: Some(error) },
                }
            }
        }
    };
    let db = state.db.lock().map_err(err)?;
    db.put("image_ocr", &info.id, &reading)?;
    if let Some(ocr) = &reading.ocr {
        sync_run_settlement(&db, info, ocr)?;
    }
    Ok(())
}
#[tauri::command]
async fn import_image(app: AppHandle, path: PathBuf, dpi: u32) -> Result<ImageInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let (info, png) = screenshot::import(&path, dpi)?;
        store_image(&app, &info, &png)?;
        Ok(info)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
fn load_image(state: State<AppState>, id: String) -> Result<Value> {
    let (info, bytes) = state.db.lock().map_err(err)?.image(&id)?;
    Ok(
        json!({"info":info,"url":format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes))}),
    )
}
#[tauri::command]
async fn recognize_image(app: AppHandle, id: String, region: Option<Region>) -> Result<OcrRead> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (info, png) = state.db.lock().map_err(err)?.image(&id)?;
        let selected = region.is_some();
        let ocr = screenshot::recognize(
            &png,
            region.unwrap_or_else(|| Region::for_image(&info, None)),
        )?;
        let db = state.db.lock().map_err(err)?;
        db.put(
            "image_ocr",
            &id,
            &ImageReading {
                ocr: Some(ocr.clone()),
                error: None,
            },
        )?;
        if selected {
            db.put(
                "settings",
                "ocr_area",
                &OcrArea {
                    width: info.width,
                    height: info.height,
                    region: ocr.region.clone(),
                },
            )?;
        } else {
            let _ = db.remove("settings", "ocr_area");
        }
        sync_run_settlement(&db, &info, &ocr)?;
        Ok(ocr)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
async fn recognize_all_images(app: AppHandle, only_missing: bool) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let summaries = {
            let db = state.db.lock().map_err(err)?;
            let _ = db.remove("settings", "ocr_area");
            db.images()?
        };
        let mut processed = 0usize;
        let mut recognized = 0usize;
        for item in summaries {
            let complete = item
                .reading
                .ocr
                .as_ref()
                .is_some_and(|o| o.damage.is_some() && o.dps.is_some() && !o.skills.is_empty());
            if only_missing && complete {
                continue;
            }
            let (info, png) = state.db.lock().map_err(err)?.image(&item.info.id)?;
            processed += 1;
            let reading = match screenshot::recognize(&png, Region::for_image(&info, None)) {
                Ok(ocr) => {
                    if ocr.damage.is_some() || ocr.dps.is_some() {
                        recognized += 1;
                    }
                    ImageReading {
                        ocr: Some(ocr),
                        error: None,
                    }
                }
                Err(error) => ImageReading {
                    ocr: None,
                    error: Some(error),
                },
            };
            let db = state.db.lock().map_err(err)?;
            db.put("image_ocr", &info.id, &reading)?;
            if let Some(ocr) = &reading.ocr {
                sync_run_settlement(&db, &info, ocr)?;
            }
        }
        Ok(json!({ "processed": processed, "recognized": recognized }))
    })
    .await
    .map_err(err)?
}
fn extension(path: &Path, allowed: &[&str]) -> Result<()> {
    if !path
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| allowed.iter().any(|a| e.eq_ignore_ascii_case(a)))
    {
        return Err("所选文件扩展名无效".into());
    }
    Ok(())
}
#[tauri::command]
fn read_json(path: PathBuf) -> Result<Value> {
    extension(&path, &["json"])?;
    if fs::metadata(&path).map_err(err)?.len() > 48 * 1024 * 1024 {
        return Err("JSON 超过 48 MB".into());
    }
    let value = fs::read_to_string(path).map_err(err)?;
    serde_json::from_str(value.trim_start_matches('\u{feff}')).map_err(err)
}
#[tauri::command]
fn write_file(path: PathBuf, text: String) -> Result<()> {
    extension(&path, &["json", "csv"])?;
    fs::write(path, text).map_err(err)
}
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let state = app.state::<AppState>();
                    let Ok(mut rt) = state.runtime.try_lock() else {
                        return;
                    };
                    if rt.updating {
                        return;
                    }
                    let Ok([record, stop, test_start, test_stop, test_mark]) =
                        rt.controls.shortcuts()
                    else {
                        return;
                    };
                    if let Some((mode, flag)) = &rt.active {
                        if *mode == "play" && *shortcut == test_mark {
                            if let Ok(Some(marker)) = record_play_marker_locked(&mut rt) {
                                drop(rt);
                                let _ = app.emit("marker", &marker);
                                emit_telemetry(app);
                            }
                            return;
                        }
                        let stop_requested = match *mode {
                            "play" => *shortcut == test_stop,
                            "record" => *shortcut == stop || *shortcut == record,
                            _ => *shortcut == stop,
                        };
                        if stop_requested {
                            flag.store(true, Ordering::Release);
                        }
                    } else if *shortcut == test_start
                        && rt
                            .armed_play
                            .as_ref()
                            .is_some_and(|round| round.target.focused())
                    {
                        let play = rt.armed_play.take().unwrap();
                        if let Err(e) = launch_play(app.clone(), &mut rt, play) {
                            let _ = app.emit("operation", json!({"kind":"play","error":e}));
                        } else {
                            drop(rt);
                            emit_telemetry(app);
                        }
                    } else if *shortcut == record
                        && rt.armed.as_ref().is_some_and(|r| r.target.focused())
                    {
                        drop(rt);
                        if let Err(e) = begin_record(app, None) {
                            let _ = app.emit("operation", json!({"kind":"record","error":e}));
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            let data = if cfg!(debug_assertions)
                || std::env::args().any(|s| s == "--local-verification")
            {
                std::env::var_os("YYSLSTEST_DATA_DIR")
                    .map(PathBuf::from)
                    .unwrap_or(app.path().app_local_data_dir()?)
            } else {
                app.path().app_local_data_dir()?
            };
            fs::create_dir_all(&data)?;
            let db = Store::open(&data.join("workbench.sqlite"))?;
            let controls = db
                .get("settings", "controls")?
                .map(Controls::from_storage)
                .transpose()?
                .unwrap_or_default();
            let hud = db
                .get::<HudConfig>("settings", "hud")?
                .unwrap_or_default();
            let mut runtime = Runtime {
                controls,
                hud,
                ..Default::default()
            };
            for s in runtime.controls.shortcuts()? {
                if let Err(e) = app.global_shortcut().register(s) {
                    runtime.warning = format!("部分全局快捷键不可用，{e}");
                }
            }
            sync_hud(app.handle(), &runtime, None);
            app.manage(AppState {
                db: Mutex::new(db),
                runtime: Mutex::new(runtime),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Ok(rt) = window.state::<AppState>().runtime.lock() {
                    if let Some((_, flag)) = &rt.active {
                        flag.store(true, Ordering::Release);
                        api.prevent_close();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            list_windows,
            validate_project,
            prepare_axis,
            save_project,
            save_workspace,
            finish_close,
            get_telemetry,
            set_hud_config,
            update::check_update,
            install_update,
            set_controls,
            arm_record,
            disarm_record,
            start_record,
            stop,
            recording_detail,
            analyze_recording_ops,
            save_recording_edits,
            reset_recording_edits,
            import_recording,
            rename_recording,
            convert_recording,
            delete_project,
            delete_recording,
            delete_task,
            delete_run,
            delete_image,
            update_run_settlement,
            update_run_markers,
            export_runs_csv,
            arm_play,
            disarm_play,
            start_play,
            mark_play_issue,
            save_task,
            capture_image,
            import_image,
            load_image,
            recognize_image,
            recognize_all_images,
            read_json,
            write_file
        ])
        .run(tauri::generate_context!())
        .expect("启动工作台失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_record_shortcuts_keep_their_keys_when_test_shortcuts_are_added() {
        let usual = Controls::from_storage(json!({"record":8,"stop":9})).unwrap();
        assert_eq!(usual.numbers(), [8, 9, 10, 11, 7]);
        let four_keys =
            Controls::from_storage(json!({"record":8,"stop":9,"test_start":10,"test_stop":11}))
                .unwrap();
        assert_eq!(four_keys.numbers(), [8, 9, 10, 11, 7]);
        let customized = Controls::from_storage(json!({"record":10,"stop":11})).unwrap();
        assert_eq!(customized.numbers(), [10, 11, 7, 6, 5]);
        assert!(
            Controls::from_storage(json!({"record":8,"stop":9,"test_start":8,"test_stop":11}))
                .is_err()
        );
        assert!(Controls::from_storage(
            json!({"record":8,"stop":9,"test_start":10,"test_stop":11,"test_mark":10})
        )
        .is_err());
    }

    #[test]
    fn issue_marker_resolves_active_gap_and_prestart_steps() {
        let steps = vec![
            ActiveStep {
                id: "s1".into(),
                start_us: 100_000,
                end_us: 180_000,
                label: "飞鸿踏雪".into(),
            },
            ActiveStep {
                id: "s2".into(),
                start_us: 400_000,
                end_us: 1_200_000,
                label: "焚此心".into(),
            },
        ];
        let pre = build_issue_marker(50_000, &steps);
        assert_eq!(pre.step_id, None);
        assert_eq!(pre.step_index, 0);
        assert_eq!(pre.step_label, "起手前");
        assert_eq!(pre.next_step_id.as_deref(), Some("s1"));

        let inside = build_issue_marker(150_000, &steps);
        assert_eq!(inside.step_id.as_deref(), Some("s1"));
        assert_eq!(inside.step_index, 1);
        assert_eq!(inside.next_step_label.as_deref(), Some("焚此心"));

        let gap = build_issue_marker(280_000, &steps);
        assert_eq!(gap.step_id.as_deref(), Some("s1"));
        assert_eq!(gap.step_end_us, Some(180_000));
        assert_eq!(gap.next_step_id.as_deref(), Some("s2"));
    }
}
