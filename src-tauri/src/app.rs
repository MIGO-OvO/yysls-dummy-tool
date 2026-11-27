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
        atomic::{AtomicBool, Ordering},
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
}
impl Default for Controls {
    fn default() -> Self {
        Self {
            record: 8,
            stop: 9,
            test_start: 10,
            test_stop: 11,
        }
    }
}
impl Controls {
    fn from_storage(value: Value) -> Result<Self> {
        let missing_start = value.get("test_start").is_none();
        let missing_stop = value.get("test_stop").is_none();
        let mut controls: Self = serde_json::from_value(value).map_err(err)?;
        let mut used = vec![controls.record, controls.stop];
        if !missing_start {
            used.push(controls.test_start);
        }
        if !missing_stop {
            used.push(controls.test_stop);
        }
        let mut choose = |preferred| {
            let key = [preferred, 10, 11, 7, 6, 13]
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
        controls.shortcuts()?;
        Ok(controls)
    }

    fn numbers(&self) -> [u32; 4] {
        [self.record, self.stop, self.test_start, self.test_stop]
    }
    fn codes(&self) -> [u32; 4] {
        self.numbers().map(|n| 111 + n)
    }
    fn shortcuts(&self) -> Result<[Shortcut; 4]> {
        let keys = self.numbers();
        if keys.into_iter().any(|n| !(1..=24).contains(&n))
            || keys
                .into_iter()
                .collect::<std::collections::HashSet<_>>()
                .len()
                != keys.len()
        {
            return Err("录制和打桩的四个快捷键须使用不同的 F1–F24 键".into());
        }
        let [record, stop, test_start, test_stop] =
            keys.map(|n| format!("F{n}").parse().map_err(err));
        Ok([record?, stop?, test_start?, test_stop?])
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
#[derive(Clone, Deserialize)]
pub struct RecordRequest {
    pub project: Project,
    pub target: Target,
    pub motion: bool,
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
    updating: bool,
    armed: Option<RecordRequest>,
    armed_play: Option<PreparedPlay>,
    controls: Controls,
    warning: String,
}
pub struct AppState {
    db: Mutex<Store>,
    runtime: Mutex<Runtime>,
}
fn phase(app: &AppHandle, kind: &str, state: &str, elapsed_us: i64, count: usize) {
    let _ = app.emit(
        "phase",
        json!({"kind":kind,"state":state,"elapsed_us":elapsed_us,"count":count}),
    );
}
fn done(app: &AppHandle, kind: &str, result: Result<String>, capture: Option<Result<String>>) {
    app.state::<AppState>().runtime.lock().unwrap().active = None;
    let (image_id, capture_error) = match capture {
        Some(Ok(id)) => (Some(id), None),
        Some(Err(error)) => (None, Some(error)),
        None => (None, None),
    };
    let payload = match result {
        Ok(id) => json!({"kind":kind,"id":id,"image_id":image_id,"capture_error":capture_error}),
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
    let (controls, warning, active, armed_weapon, armed_test) = {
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
        )
    };
    let db = state.db.lock().map_err(err)?;
    let sessions = db.list::<RecordingSession>("recording")?;
    let records=sessions.iter().map(|s|{
        let name=db.get::<String>("recording_name",&s.id)?.as_deref().unwrap_or(&s.name).to_owned();
        Ok(json!({"id":s.id,"name":name,"created_at":s.created_at,"duration_us":s.duration_us,"reason":s.reason,
            "count":s.raw.len(),"truncated":s.truncated,"motion":s.motion,"build":s.project.build.name}))
    }).collect::<Result<Vec<_>>>()?;
    let sessions: std::collections::HashMap<_, _> =
        sessions.iter().map(|s| (s.id.as_str(), s)).collect();
    let mut projects = db.list::<Project>("project")?;
    for project in &mut projects {
        let session = recording::source_recording(project).and_then(|id| sessions.get(id).copied());
        recording::upgrade_axis(project, session);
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
        .map(|r| json!({"task_id":r.task_id,"round":r.round}))
        .collect();
    Ok(
        json!({"presets":presets(),"projects":projects,"recordings":records,
        "tasks":db.list::<Task>("task")?,"runs":runs,"controls":controls,"warning":warning,
        "active":active,"armed_weapon":armed_weapon,"armed_test":armed_test,"images":images,
        "workspace":db.workspace()?}),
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
fn finish_close(window: WebviewWindow, state: State<AppState>) -> Result<()> {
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
    window.destroy().map_err(err)
}
#[tauri::command]
async fn install_update(app: AppHandle, token: String, version: String) -> Result<()> {
    let update = update::latest(&app, &token)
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
    Ok(rt.warning.clone())
}
#[tauri::command]
fn arm_record(state: State<AppState>, request: RecordRequest) -> Result<()> {
    let mut request = request;
    request.project.keymap.fill_recording_bindings();
    let mut rt = state.runtime.lock().map_err(err)?;
    if rt.active.is_some() {
        return Err("请在空闲时设置录制".into());
    }
    check_target(&request.target, request.delay_ms)?;
    compile_draft(&request.project)?;
    rt.controls.validate(&request.project)?;
    rt.armed = Some(request);
    Ok(())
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
    request.project.keymap.fill_recording_bindings();
    check_target(&request.target, request.delay_ms)?;
    compile_draft(&request.project)?;
    rt.controls.validate(&request.project)?;
    let codes = rt.controls.codes();
    let cancel = begin(&mut rt, "record")?;
    rt.armed = Some(request.clone());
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
                &request.project.keymap,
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
        done(&app, "record", result, None);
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
    let recording = state.db.lock().map_err(err)?.recording(&id)?;
    let trace = recording::weapon_trace(&recording, 300);
    Ok(json!({"recording":recording,"trace":trace}))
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
) -> Result<Project> {
    let db = state.db.lock().map_err(err)?;
    let mut record = db.recording(&id)?;
    if let Some(name) = db.get("recording_name", &id)? {
        record.name = name;
    }
    recording::convert(&record, from_us, to_us)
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
fn arm_play(state: State<AppState>, request: PlayRequest) -> Result<()> {
    let mut rt = state.runtime.lock().map_err(err)?;
    rt.armed_play = Some(prepare_play(&state, &rt, request)?);
    Ok(())
}
#[tauri::command]
fn disarm_play(state: State<AppState>) -> Result<()> {
    state.runtime.lock().map_err(err)?.armed_play = None;
    Ok(())
}
#[tauri::command]
fn start_play(app: AppHandle, state: State<AppState>, request: PlayRequest) -> Result<()> {
    let mut rt = state.runtime.lock().map_err(err)?;
    let play = prepare_play(&state, &rt, request)?;
    launch_play(app, &mut rt, play)
}
fn launch_play(app: AppHandle, rt: &mut Runtime, play: PreparedPlay) -> Result<()> {
    let cancel = begin(rt, "play")?;
    rt.armed_play = None;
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
    thread::spawn(move || {
        phase(&app, "play", "countdown", delay_ms as i64 * 1000, 0);
        let run_id = id();
        let mut image = None;
        let result = (|| -> Result<String> {
            engine::countdown(delay_ms, &cancel)?;
            if !target.focused() {
                return Err("倒计时结束时目标窗口未在前台".into());
            }
            let created_at = now();
            phase(&app, "play", "active", 0, 0);
            let report = engine::execute(
                &plan,
                &mut native::Native(target.clone()),
                &cancel,
                |t, n| phase(&app, "play", "active", t, n),
            );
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
        done(&app, "play", result, image);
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
    let cancel = begin(&mut *state.runtime.lock().map_err(err)?, "image")?;
    thread::spawn(move || {
        phase(&app, "image", "countdown", delay_ms as i64 * 1000, 0);
        let result = (|| -> Result<String> {
            engine::countdown(delay_ms, &cancel)?;
            let (info, png) = screenshot::capture(&target)?;
            store_image(&app, &info, &png)?;
            Ok(info.id)
        })();
        done(&app, "image", result, None);
    });
    Ok(())
}
fn store_image(app: &AppHandle, info: &ImageInfo, png: &[u8]) -> Result<()> {
    let state = app.state::<AppState>();
    let area = {
        let db = state.db.lock().map_err(err)?;
        db.add_image(info, png)?;
        db.get("settings", "ocr_area")?
    };
    let reading = match screenshot::recognize(png, Region::for_image(info, area)) {
        Ok(ocr) => ImageReading {
            ocr: Some(ocr),
            error: None,
        },
        Err(error) => ImageReading {
            ocr: None,
            error: Some(error),
        },
    };
    let db = state.db.lock().map_err(err)?;
    db.put("image_ocr", &info.id, &reading)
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
        }
        Ok(ocr)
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
                    let Ok([record, stop, test_start, test_stop]) = rt.controls.shortcuts() else {
                        return;
                    };
                    if let Some((mode, flag)) = &rt.active {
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
            let mut runtime = Runtime {
                controls,
                ..Default::default()
            };
            for s in runtime.controls.shortcuts()? {
                if let Err(e) = app.global_shortcut().register(s) {
                    runtime.warning = format!("部分全局快捷键不可用，{e}");
                }
            }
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
            update::check_update,
            install_update,
            set_controls,
            arm_record,
            start_record,
            stop,
            recording_detail,
            import_recording,
            rename_recording,
            convert_recording,
            arm_play,
            disarm_play,
            start_play,
            save_task,
            capture_image,
            import_image,
            load_image,
            recognize_image,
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
        assert_eq!(usual.numbers(), [8, 9, 10, 11]);
        let customized = Controls::from_storage(json!({"record":10,"stop":11})).unwrap();
        assert_eq!(customized.numbers(), [10, 11, 7, 6]);
        assert!(
            Controls::from_storage(json!({"record":8,"stop":9,"test_start":8,"test_stop":11}))
                .is_err()
        );
    }
}
