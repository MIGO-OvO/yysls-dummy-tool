use std::{
    collections::HashSet,
    fs,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use yysls_dummy_tool::{
    engine::{execute, Input, Report},
    model::*,
    native::{chord_pacing_delay, is_modifier_code, Target},
    recording::{convert, RecordingSession},
    results::*,
    screenshot::{self, ImageReading, Region},
    store::Store,
};
fn presets() -> Vec<Project> {
    serde_json::from_str(include_str!("../../templates/presets.json")).unwrap()
}
fn target() -> Target {
    Target {
        hwnd: 0,
        pid: 0,
        title: "独立回归夹具".into(),
    }
}
fn setup() -> (PathBuf, Store) {
    let file = std::env::temp_dir().join(format!("dummy-{}.sqlite", id()));
    let db = Store::open(&file).unwrap();
    (file, db)
}

#[test]
fn each_template_compiles_and_record_conversion_is_reusable() {
    let s: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    for p in presets() {
        assert!(!compile(&p).unwrap().events.is_empty(), "{}", p.build.name);
        let mut fixture = s.clone();
        fixture.project.build = p.build;
        let generated = convert(&fixture, 0, s.duration_us).unwrap();
        assert_eq!(compile(&generated).unwrap().events.len(), 16);
    }
}

#[test]
fn built_in_keymaps_apply_to_every_example_and_legacy_movement_keeps_custom_keys() {
    let [keyboard, side_buttons] = keymap_presets();
    assert_eq!(keyboard.name, "惯用键鼠");
    assert_eq!(side_buttons.name, "惯用侧键");
    assert_eq!(keyboard.bindings["heavy"], ["K82"]);
    assert_eq!(keyboard.bindings["special"], ["K192"]);
    assert_eq!(side_buttons.bindings["parry"], ["M2"]);
    assert_eq!(side_buttons.bindings["special"], ["K69"]);
    assert_eq!(side_buttons.bindings["heavy"], ["M5"]);
    assert_eq!(side_buttons.bindings["guard"], ["M4"]);
    for mut project in presets() {
        assert_eq!(project.keymap.bindings, keyboard.bindings);
        for keymap in keymap_presets() {
            project.keymap = keymap.clone();
            assert!(!compile(&project).unwrap().events.is_empty());
            assert_eq!(keymap.bindings["switch"], ["K9"]);
            assert_eq!(keymap.bindings["switch_scroll"], ["WheelDown"]);
        }
    }
    let old: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    let mut keymap = old.project.keymap;
    keymap
        .bindings
        .insert("move_forward".into(), vec!["K38".into()]);
    keymap.fill_recording_bindings();
    assert_eq!(keymap.bindings["move_forward"], ["K38"]);
    assert_eq!(keymap.bindings["move_left"], ["K65"]);
    assert_eq!(keymap.bindings["move_back"], ["K83"]);
    assert_eq!(keymap.bindings["move_right"], ["K68"]);
    assert_eq!(keymap.bindings["switch_scroll"], ["WheelDown"]);
    assert_eq!(keymap.bindings["special"], ["K69"]);
}

#[test]
fn walks_and_camera_motion_keep_exact_events_while_only_switch_inputs_change_weapon() {
    use yysls_dummy_tool::recording::{mark_raw, weapon_trace};
    let mut session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    session.project.keymap = keymap_presets()[0].clone();
    session.project.rotation.starting_weapon = 1;
    let mut events = vec![
        Atom::key(100_000, 1, Op::Down, "K87"),
        Atom::key(110_000, 2, Op::Down, "K68"),
        Atom::key(120_000, 3, Op::Down, "K87"),
        Atom::key(140_000, 4, Op::Down, "K81"),
        Atom::key(156_000, 5, Op::Up, "K81"),
        Atom::key(165_000, 6, Op::Wheel, "WheelUp"),
        Atom::key(175_000, 7, Op::Move, "Move"),
        Atom::key(178_000, 8, Op::Move, "Move"),
        Atom::key(200_000, 9, Op::Wheel, "WheelDown"),
        Atom::key(201_000, 10, Op::Wheel, "WheelDown"),
        Atom::key(230_000, 11, Op::Down, "K81"),
        Atom::key(240_000, 12, Op::Up, "K81"),
        Atom::key(260_000, 13, Op::Down, "K9"),
        Atom::key(270_000, 14, Op::Down, "K9"),
        Atom::key(280_000, 15, Op::Up, "K9"),
        Atom::key(290_000, 16, Op::Up, "K68"),
        Atom::key(320_000, 17, Op::Up, "K87"),
    ];
    events[5].value = 120;
    events[6].dx = 7;
    events[7].dy = -3;
    events[8].value = -60;
    events[9].value = -60;
    (session.raw, session.truncated) = mark_raw(events);
    let trace = weapon_trace(&session, session.raw.len());
    assert_eq!(trace.iter().filter(|w| w.switches > 0).count(), 2);
    assert_eq!(trace[5].after, 1);
    assert_eq!(trace[9].after, 0);
    assert_eq!(trace[12].after, 1);
    assert_eq!(trace[13].after, 1);
    let axis = convert(&session, 0, 350_000).unwrap();
    let nodes = &axis.rotation.nodes;
    assert!(nodes
        .iter()
        .any(|n| n.action == "move_forward" && n.duration_us == 220_000));
    assert!(nodes
        .iter()
        .any(|n| n.action == "move_right" && n.duration_us == 180_000));
    assert!(nodes
        .iter()
        .any(|n| n.label == "燃此魂" && n.weapon == Some(1)));
    assert!(nodes
        .iter()
        .any(|n| n.label == "白刃杀将" && n.weapon == Some(0)));
    assert!(nodes.iter().any(|n| n.label == "滚轮切换 → 斩雪刀法"));
    assert!(nodes.iter().any(|n| n.label == "易武技 → 十方破阵"));
    assert!(nodes
        .iter()
        .any(|n| n.label == "鼠标位移" && n.atoms.len() == 2 && n.duration_us == 3_000));
    let expected: Vec<_> = session
        .raw
        .iter()
        .filter(|r| !r.repeat)
        .map(|r| r.input.clone())
        .collect();
    assert_eq!(compile(&axis).unwrap().events, expected);
    let cropped = convert(&session, 220_000, 350_000).unwrap();
    assert_eq!(cropped.rotation.starting_weapon, 0);
    let cropped_after_swap = convert(&session, 275_000, 350_000).unwrap();
    assert_eq!(cropped_after_swap.rotation.starting_weapon, 1);
    assert!(compile(&cropped_after_swap)
        .unwrap()
        .events
        .iter()
        .all(|event| event.code != "K9"));
}

#[test]
fn legacy_recorded_axis_replays_with_the_current_keys() {
    use yysls_dummy_tool::recording::{mark_raw, upgrade_axis};
    let mut session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    session.project.keymap = keymap_presets()[0].clone();
    session
        .project
        .keymap
        .bindings
        .insert("art1".into(), vec!["K162".into(), "K69".into()]);
    session
        .project
        .keymap
        .bindings
        .insert("art2".into(), vec!["K160".into(), "K50".into()]);
    let mut raw: Vec<_> = [
        (10, Op::Down, "K81"),
        (15, Op::Up, "K81"),
        (20, Op::Down, "K162"),
        (30, Op::Down, "K69"),
        (40, Op::Up, "K69"),
        (50, Op::Up, "K162"),
        (60, Op::Wheel, "WheelDown"),
        (65, Op::Wheel, "WheelDown"),
        (68, Op::Wheel, "WheelDown"),
        (70, Op::Down, "K87"),
        (75, Op::Move, "Move"),
        (80, Op::Up, "K87"),
        (90, Op::Down, "M4"),
        (91, Op::Down, "K160"),
        (92, Op::Down, "K50"),
        (94, Op::Up, "K50"),
        (96, Op::Up, "K160"),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (at, op, code))| Atom::key(at * 1000, i as u64, op, code))
    .collect();
    raw[6].value = -60;
    raw[7].value = -60;
    raw[8].value = -240;
    raw[10].dx = 4;
    (session.raw, session.truncated) = mark_raw(raw.clone());
    let mut legacy = convert(&session, 0, 100_000).unwrap();
    let original = compile(&legacy).unwrap().events;
    assert_eq!(&original[..raw.len()], raw);
    assert!(original.last().unwrap().repaired);
    legacy.rotation.recorded_chords = false;
    for node in &mut legacy.rotation.nodes {
        if node.kind == Kind::Combo {
            node.action.clear();
            node.recorded_chord.clear();
        }
    }
    let mut exported = legacy.clone();
    upgrade_axis(&mut exported, None);
    assert_eq!(compile(&exported).unwrap().events, original);
    assert!(exported
        .rotation
        .nodes
        .iter()
        .any(|n| n.action == "art1" && !n.recorded_chord.is_empty()));
    let layout = serde_json::to_value(&legacy.rotation.layout).unwrap();
    let node_times: Vec<_> = legacy
        .rotation
        .nodes
        .iter()
        .map(|n| (n.id.clone(), n.start_us, n.duration_us))
        .collect();
    // The edited scheme may already have stopped matching the original raw trigger.
    for (action, keys) in [
        ("skill", vec!["M5"]),
        ("art1", vec!["K164", "K70"]),
        ("switch_scroll", vec!["WheelUp"]),
        ("move_forward", vec!["K38"]),
        ("dodge", vec!["K165"]),
    ] {
        legacy
            .keymap
            .bindings
            .insert(action.into(), keys.into_iter().map(str::to_owned).collect());
    }
    upgrade_axis(&mut legacy, Some(&session));
    let plan = compile(&legacy).unwrap();
    assert_eq!(plan.duration_us, 100_000);
    assert_eq!(
        serde_json::to_value(&legacy.rotation.layout).unwrap(),
        layout
    );
    assert_eq!(
        legacy
            .rotation
            .nodes
            .iter()
            .map(|n| (n.id.clone(), n.start_us, n.duration_us))
            .collect::<Vec<_>>(),
        node_times
    );
    let strokes: Vec<_> = plan
        .events
        .iter()
        .map(|a| (a.at_us / 1000, a.op, a.code.as_str(), a.value))
        .collect();
    assert_eq!(
        strokes,
        [
            (10, Op::Down, "M5", 0),
            (15, Op::Up, "M5", 0),
            (30, Op::Down, "K164", 0),
            (30, Op::Down, "K70", 0),
            (40, Op::Up, "K70", 0),
            (40, Op::Up, "K164", 0),
            (60, Op::Wheel, "WheelUp", 60),
            (65, Op::Wheel, "WheelUp", 60),
            (68, Op::Wheel, "WheelUp", 240),
            (70, Op::Down, "K38", 0),
            (75, Op::Move, "Move", 0),
            (80, Op::Up, "K38", 0),
            (90, Op::Down, "M4", 0),
            (91, Op::Down, "K165", 0),
            (92, Op::Down, "K160", 0),
            (92, Op::Down, "K50", 0),
            (94, Op::Up, "K50", 0),
            (94, Op::Up, "K160", 0),
            (96, Op::Up, "K165", 0),
            (100, Op::Up, "M4", 0),
        ]
    );
    assert_eq!(plan.events[10].dx, 4);
    let mut reopened: Project =
        serde_json::from_value(serde_json::to_value(&legacy).unwrap()).unwrap();
    reopened
        .keymap
        .bindings
        .insert("switch_scroll".into(), vec!["K84".into()]);
    let presses: Vec<_> = compile(&reopened)
        .unwrap()
        .events
        .into_iter()
        .filter(|a| a.code == "K84" && a.op == Op::Down)
        .map(|a| a.at_us)
        .collect();
    assert_eq!(presses, [65_000, 68_000, 68_000]);
    reopened.keymap = session.project.keymap.clone();
    assert_eq!(compile(&reopened).unwrap().events, original);
}

#[test]
fn recording_roundtrip_through_sqlite_preserves_input_and_order() {
    let session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    let generated = convert(&session, 0, session.duration_us).unwrap();
    let expected: Vec<_> = session
        .raw
        .iter()
        .filter(|r| !r.repeat)
        .map(|r| r.input.clone())
        .collect();
    let (file, db) = setup();
    db.insert("recording", &session.id, &session).unwrap();
    db.project(generated.clone()).unwrap();
    drop(db);
    let db = Store::open(&file).unwrap();
    let reopened: Project = db.get("project", &generated.id).unwrap().unwrap();
    let events = compile(&reopened).unwrap().events;
    assert_eq!(&events[..events.len() - 1], expected);
    let up = events.last().unwrap();
    assert!(up.repaired && up.op == Op::Up && up.code == "M5" && up.at_us == 5_200_000);
    assert_eq!(db.recording(&session.id).unwrap().raw.len(), 16);
    assert_eq!(db.recording(&session.id).unwrap().raw[1].repeat, true);
    let cropped = convert(&session, 400_000, 1_000_000).unwrap();
    let clipped = compile(&cropped).unwrap();
    assert_eq!(clipped.events[0].at_us, 0);
    assert!(clipped.events[0].repaired && clipped.events.last().unwrap().repaired);
    drop(db);
    fs::remove_file(file).unwrap();
}
#[test]
fn loops_preserve_release_before_next_press_and_layout_is_inert() {
    let mut p = presets().remove(0);
    let original = compile(&p).unwrap();
    p.rotation.layout.positions.get_mut("charge").unwrap().x += 456.;
    assert_eq!(compile(&p).unwrap().events, original.events);
    let node = p
        .rotation
        .nodes
        .iter_mut()
        .find(|n| n.kind == Kind::Loop)
        .unwrap();
    node.body[0].down_order = 1;
    node.body[0].up_order = 2;
    node.gap_us = 0;
    node.duration_us = node.body[0].duration_us * i64::from(node.count);
    let plan = compile(&p).unwrap();
    let pair: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.at_us == 3_000_000)
        .map(|a| a.op)
        .collect();
    assert_eq!(pair, [Op::Up, Op::Down]);
    p.rotation.nodes[0].next = None;
    assert!(compile(&p).unwrap_err().contains("连线"));
}

#[test]
fn workspace_and_editable_settings_survive_reopen() {
    let mut project = presets().remove(0);
    assert!(project.keymap_profiles.is_none());
    let (file, db) = setup();
    let original = db.project(project.clone()).unwrap();
    project.keymap_profiles = Some(KeymapProfiles {
        active: "惯用侧键".into(),
        inactive: [(project.keymap.name.clone(), project.keymap.clone())].into(),
    });
    project.keymap = keymap_presets()[1].clone();
    project
        .keymap
        .bindings
        .insert("heavy".into(), vec!["K71".into()]);
    project.rotation.starting_weapon = 1;
    project.rotation.layout.viewport = Some(View {
        x: 18.,
        y: -25.,
        zoom: 1.4,
    });
    project.build.weapons[1].clear();
    db.project(project.clone()).unwrap();
    let draft = serde_json::json!({"mode":"ab", "delay":2500, "a":{"stats":"会心"}});
    let draft_key = format!("test:{}", project.id);
    db.put("workspace_v1", &draft_key, &draft).unwrap();
    db.put("workspace_v1", "project", &project.id).unwrap();
    drop(db);

    let db = Store::open(&file).unwrap();
    let mut reopened: Project = db.get("project", &project.id).unwrap().unwrap();
    assert_eq!(reopened.created_at, original.created_at);
    assert_eq!(reopened.keymap.bindings["heavy"], ["K71"]);
    assert_eq!(
        reopened.keymap_profiles.as_ref().unwrap().inactive["惯用键鼠"].bindings["heavy"],
        ["K82"]
    );
    assert_eq!(reopened.rotation.starting_weapon, 1);
    assert_eq!(
        reopened.rotation.layout.viewport.as_ref().unwrap().zoom,
        1.4
    );
    assert!(reopened.build.weapons[1].is_empty());
    assert!(compile(&reopened).unwrap_err().contains("武学名称"));
    reopened.build.weapons[1] = original.build.weapons[1].clone();
    compile(&reopened).unwrap();
    let workspace = db.workspace().unwrap();
    assert_eq!(workspace["project"], project.id);
    assert_eq!(workspace[&draft_key], draft);
    drop(db);
    fs::remove_file(file).unwrap();
}

#[test]
fn disconnected_axes_can_be_saved_but_must_be_reconnected_to_execute() {
    let mut project = presets().remove(0);
    let expected = compile(&project).unwrap();
    project.rotation.nodes[2].next = None;
    assert!(compile(&project).unwrap_err().contains("连线已断开"));
    let (file, db) = setup();
    db.project(project.clone()).unwrap();
    drop(db);
    let db = Store::open(&file).unwrap();
    let mut reopened: Project = db.get("project", &project.id).unwrap().unwrap();
    assert_eq!(reopened.rotation.nodes[2].next, None);
    link(&mut reopened.rotation.nodes);
    assert_eq!(compile(&reopened).unwrap().events, expected.events);
    drop(db);
    fs::remove_file(file).unwrap();
}
struct Receiver<'a> {
    held: HashSet<String>,
    cause: &'a str,
    cancel: &'a AtomicBool,
}
impl Input for Receiver<'_> {
    fn foreground(&self) -> bool {
        self.cause != "focus" || self.held.is_empty()
    }
    fn send(&mut self, a: &Atom) -> Result<()> {
        if self.cause == "failure" && a.op == Op::Down && a.code == "K69" {
            return Err("注入测试失败".into());
        }
        match a.op {
            Op::Down => {
                assert!(self.held.insert(a.code.clone()));
                if self.cause == "stop" {
                    self.cancel.store(true, Ordering::Release);
                }
            }
            Op::Up => {
                assert!(self.held.remove(&a.code));
            }
            _ => (),
        }
        Ok(())
    }
}
#[test]
fn keys_released_after_stop_focus_failure_and_completion() {
    let plan = Plan {
        duration_us: 20_000,
        events: vec![
            Atom::key(0, 1, Op::Down, "K162"),
            Atom::key(1_500, 2, Op::Down, "K69"),
            Atom::key(9_000, 3, Op::Up, "K69"),
            Atom::key(14_000, 4, Op::Up, "K162"),
        ],
    };
    for (cause, status) in [
        ("stop", "手动停止"),
        ("focus", "目标窗口失焦"),
        ("failure", "发送 K69 失败"),
        ("normal", "完成"),
    ] {
        let cancel = AtomicBool::new(false);
        let mut receiver = Receiver {
            held: HashSet::new(),
            cause,
            cancel: &cancel,
        };
        let r = execute(&plan, &mut receiver, &cancel, |_, _| ());
        assert!(r.reason.starts_with(status), "{}", r.reason);
        assert!(receiver.held.is_empty(), "{cause}");
        assert_eq!(r.cleanup.len(), usize::from(cause != "normal"));
    }
}
fn protocol() -> Protocol {
    Protocol {
        duration_us: 4_000_000,
        tolerance_us: 20_000,
        dummy: "普通木桩".into(),
        resources: "满资源".into(),
        buffs: "装备增益".into(),
        origin: "倒计时归零".into(),
        preparation: "倒计时外".into(),
        tails: "窗口内".into(),
    }
}
fn settled(dps: f64) -> Settlement {
    Settlement {
        damage: Some(dps * 4.),
        dps: Some(dps),
        duration_us: Some(4_000_000),
        image_id: None,
        ocr: None,
        observation: String::new(),
        exclusion: String::new(),
        timing_note: String::new(),
        include_outside_tolerance: false,
    }
}
fn test_run(p: Project, dps: f64, round: u32) -> TestRun {
    TestRun {
        id: id(),
        schema_version: 1,
        created_at: now(),
        updated_at: now(),
        target: target(),
        task_id: Some("ab".into()),
        round,
        group: (if round % 2 == 0 { "A" } else { "B" }).into(),
        snapshot: Variant {
            project: p.clone(),
            gear: Gear {
                name: "套装".into(),
                stats: "会心，说明 \"快照\"".into(),
                arts: "同配置".into(),
                graduation: None,
            },
            baseline: Some(Benchmark {
                dps: 100.,
                source: "测试协议夹具".into(),
            }),
        },
        protocol: protocol(),
        plan: compile(&p).unwrap(),
        report: Report {
            reason: "完成".into(),
            elapsed_us: 4_000_000,
            events: vec![],
            cleanup: vec![],
            metrics: Default::default(),
        },
        settlement: Some(settled(dps)),
        markers: vec![],
    }
}
#[test]
fn ab_statistics_snapshot_and_csv_survive_project_changes() {
    let p = presets().remove(0);
    let mut runs: Vec<_> = [100., 120., 110., 140., 500., 130.]
        .into_iter()
        .enumerate()
        .map(|(i, d)| test_run(p.clone(), d, i as u32))
        .collect();
    runs[4].settlement.as_mut().unwrap().duration_us = Some(8_000_000);
    let (file, db) = setup();
    for r in &runs {
        db.insert("run", &r.id, r).unwrap();
    }
    let mut revised = p.clone();
    revised.build.name = "已修改".into();
    db.project(revised).unwrap();
    let restored: Vec<TestRun> = db.list("run").unwrap();
    assert!(restored
        .iter()
        .all(|r| r.snapshot.project.build.name == "裂石·钧"));
    let a = statistics(&restored, "A", runs[0].snapshot.baseline.as_ref());
    let b = statistics(&restored, "B", None);
    assert_eq!(
        (a.n, a.mean, a.median, a.target_percent),
        (2, Some(105.), Some(105.), Some(105.))
    );
    assert_eq!(
        (b.n, b.mean, b.min, b.max),
        (3, Some(130.), Some(120.), Some(140.))
    );
    let table = csv(&restored);
    assert!(
        table.starts_with('\u{feff}')
            && table.contains("会心，说明 \"\"快照\"\"")
            && table.contains("结算时长超出协议容差")
    );
    let task = Task {
        id: "ab".into(),
        name: "轮次".into(),
        created_at: now(),
        updated_at: now(),
        schema_version: 1,
        a: runs[0].snapshot.clone(),
        b: Some(runs[1].snapshot.clone()),
        protocol: protocol(),
        rounds: 5,
        interval_ms: 1000,
    };
    task.validate().unwrap();
    assert_eq!(task.total(), 10);
    let groups: String = (0..task.total()).map(|i| task.variant(i).0).collect();
    assert_eq!(groups, "ABABABABAB");
    drop(db);
    fs::remove_file(file).unwrap();
}
#[test]
fn ocr_parser_handles_chinese_units_and_clock() {
    let raw = "總傷害 １.２５億\nDPS 9.4萬\n統計時長 02：05.750";
    assert_eq!(
        screenshot::parse(raw),
        (Some(125_000_000.), Some(94_000.), Some(125_750_000))
    );
    assert_eq!(
        screenshot::parse("伤害总计：1,234,567\n平均秒伤 12.3万"),
        (Some(1_234_567.), Some(123_000.), None)
    );
}
#[test]
fn windows_ocr_fixture_preserves_raw_and_correction() {
    let bytes = include_bytes!("../../examples/ocr-settlement.png");
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/ocr-settlement.png");
    let (info, _) = screenshot::import(&path, 96).unwrap();
    let region = Region {
        x: 72,
        y: 38,
        width: 705,
        height: 250,
        dpi: 96,
        scale: 2,
        language: String::new(),
    };
    let read = screenshot::recognize(bytes, region).unwrap();
    println!("OCR {}: {:?}", read.engine_language, read.text);
    assert_eq!(
        (read.damage, read.dps, read.duration_us),
        (Some(1_234_567.), Some(10_288.), Some(120_000_000))
    );
    let (file, db) = setup();
    db.add_image(&info, bytes).unwrap();
    db.put(
        "image_ocr",
        &info.id,
        &ImageReading {
            ocr: Some(read.clone()),
            error: None,
        },
    )
    .unwrap();
    let run = test_run(presets().remove(0), 600., 0);
    db.insert("run", &run.id, &run).unwrap();
    let mut result = settled(10_289.);
    result.image_id = Some(info.id.clone());
    result.ocr = Some(read);
    db.update_result(&run.id, result).unwrap();
    drop(db);
    let db = Store::open(&file).unwrap();
    let stored: TestRun = db.get("run", &run.id).unwrap().unwrap();
    let s = stored.settlement.unwrap();
    assert_eq!(s.dps, Some(10_289.));
    assert_eq!(s.ocr.unwrap().dps, Some(10_288.));
    assert_eq!(db.image(&info.id).unwrap().1, bytes);
    let gallery = db.images().unwrap();
    assert_eq!(gallery[0].info.id, info.id);
    assert_eq!(gallery[0].bytes, bytes.len() as u64);
    let recognized = gallery[0].reading.ocr.as_ref().unwrap();
    assert_eq!(
        (recognized.damage, recognized.dps),
        (Some(1_234_567.), Some(10_288.))
    );
    drop(db);
    fs::remove_file(file).unwrap();
}
#[test]
#[ignore = "120 秒调度单独运行"]
fn benchmark_120_seconds() {
    let flag = AtomicBool::new(false);
    let mut backend = Receiver {
        held: HashSet::new(),
        cause: "normal",
        cancel: &flag,
    };
    let mut events = vec![];
    for i in 0..120 {
        let start = 900_000 + i * 1_000_000;
        events.push(Atom::key(start, 0, Op::Down, "K69"));
        events.push(Atom::key(start + 25_000, 0, Op::Up, "K69"));
    }
    let report = execute(
        &Plan {
            events,
            duration_us: 120_000_000,
        },
        &mut backend,
        &flag,
        |_, _| (),
    );
    println!(
        "120s: elapsed={}us count={} p50={}us p95={}us max={}us drift={}us",
        report.elapsed_us,
        report.events.len(),
        report.metrics.p50_us,
        report.metrics.p95_us,
        report.metrics.max_us,
        report.metrics.drift_us
    );
    if let Some(path) = std::env::var_os("YYSLSTEST_BENCHMARK_OUT") {
        fs::write(path, serde_json::to_string_pretty(&report).unwrap()).unwrap();
    }
    assert_eq!(report.reason, "完成");
    assert_eq!(report.events.len(), 240);
    assert!(backend.held.is_empty());
    assert!(report.metrics.p95_us <= 10_000);
}

#[test]
fn simultaneous_eight_way_direction_prepress_and_coalescing() {
    let mut p = presets().remove(0);
    let mut s1 = Step::new(Kind::Action, "飞鸿踏雪", 15_000, 60_000);
    s1.action = "special".into();
    s1.direction = vec!["move_forward".into(), "move_left".into()];
    s1.dir_lead_us = Some(20_000); // 15_000 - 20_000 clamps to 0

    let mut s2 = Step::new(Kind::Action, "白刃杀将", 90_000, 65_000);
    s2.action = "skill".into();
    s2.direction = vec!["move_forward".into()];
    s2.dir_lead_us = Some(25_000); // 90_000 - 25_000 = 65_000 <= 75_000, coalesces W!

    let mut nodes = vec![
        Step::new(Kind::Start, "开始", 0, 0),
        s1,
        s2,
        Step::new(Kind::End, "结束", 200_000, 0),
    ];
    link(&mut nodes);
    p.rotation.nodes = nodes;
    let plan = compile(&p).unwrap();

    // K87 (W) should be pressed once at 0 and released once at 155_000
    let w_events: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.code == "K87")
        .map(|a| (a.at_us, a.op))
        .collect();
    assert_eq!(w_events, [(0, Op::Down), (155_000, Op::Up)]);

    // K65 (A) should be pressed at 0 and released at 75_000
    let a_events: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.code == "K65")
        .map(|a| (a.at_us, a.op))
        .collect();
    assert_eq!(a_events, [(0, Op::Down), (75_000, Op::Up)]);

    // Opposite directions must fail validation
    p.rotation.nodes[1].direction = vec!["move_forward".into(), "move_back".into()];
    assert!(compile(&p).is_err());
}

#[test]
fn recording_analysis_supports_movement_modes_charge_and_mash_collapse() {
    use yysls_dummy_tool::recording::{
        analyze_recording, convert_with_ops, mark_raw, MashKeep, MovementMode,
        RecordingAnalyzeOptions,
    };
    let mut session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    session.project.keymap = keymap_presets()[0].clone();
    session.duration_us = 2_000_000;

    // W+A held across special (~ = K192); then 3 rapid mash taps of skill (Q = K81); then 2 light taps (M1); then long heavy (R = K82 >= 200ms -> charge)
    let raw_atoms = vec![
        Atom::key(100_000, 1, Op::Down, "K87"),
        Atom::key(110_000, 2, Op::Down, "K65"),
        Atom::key(140_000, 3, Op::Down, "K192"),
        Atom::key(200_000, 4, Op::Up, "K192"),
        Atom::key(220_000, 5, Op::Up, "K65"),
        Atom::key(225_000, 6, Op::Up, "K87"),
        // 3 rapid Q taps with gaps < 220ms
        Atom::key(400_000, 7, Op::Down, "K81"),
        Atom::key(430_000, 8, Op::Up, "K81"),
        Atom::key(500_000, 9, Op::Down, "K81"),
        Atom::key(530_000, 10, Op::Up, "K81"),
        Atom::key(620_000, 11, Op::Down, "K81"),
        Atom::key(650_000, 12, Op::Up, "K81"),
        // 2 rapid light taps (not collapsed when merge_light = false)
        Atom::key(900_000, 13, Op::Down, "M1"),
        Atom::key(930_000, 14, Op::Up, "M1"),
        Atom::key(980_000, 15, Op::Down, "M1"),
        Atom::key(1_010_000, 16, Op::Up, "M1"),
        // Heavy hold >= 200ms -> upgraded to charge
        Atom::key(1_200_000, 17, Op::Down, "K82"),
        Atom::key(1_600_000, 18, Op::Up, "K82"),
    ];
    (session.raw, session.truncated) = mark_raw(raw_atoms);

    // 1. Attach mode: W+A attaches to special; Qx3 collapses to Last tap (620ms); M1x2 stays separate; R upgrades to charge
    let attach_opts = RecordingAnalyzeOptions {
        movement_mode: MovementMode::Attach,
        ..Default::default()
    };
    let ops = analyze_recording(&session, &attach_opts);
    assert_eq!(ops.len(), 5);
    assert_eq!(ops[0].action, "special");
    assert_eq!(ops[0].direction, vec!["move_forward", "move_left"]);
    assert_eq!(ops[1].action, "skill");
    assert_eq!(ops[1].mash_burst.len(), 3);
    assert_eq!(ops[1].selected_tap, 2);
    assert_eq!(ops[1].start_us, 620_000);
    assert_eq!(ops[2].action, "light");
    assert_eq!(ops[3].action, "light");
    assert_eq!(ops[4].action, "charge");

    // 2. First-tap keep mode + merge_light
    let first_opts = RecordingAnalyzeOptions {
        mash_keep: MashKeep::First,
        merge_light: true,
        movement_mode: MovementMode::Off,
        ..Default::default()
    };
    let first_ops = analyze_recording(&session, &first_opts);
    assert_eq!(first_ops.len(), 4);
    assert!(first_ops[0].direction.is_empty());
    assert_eq!(first_ops[1].selected_tap, 0);
    assert_eq!(first_ops[1].start_us, 400_000);
    assert_eq!(first_ops[2].mash_burst.len(), 2);

    // 3. Full mode produces independent movement ops
    let full_opts = RecordingAnalyzeOptions {
        movement_mode: MovementMode::Full,
        ..Default::default()
    };
    let full_ops = analyze_recording(&session, &full_opts);
    assert!(full_ops.iter().any(|o| o.action == "move_forward"));
    assert!(full_ops.iter().any(|o| o.action == "move_left"));

    // 4. Non-destructive editing & convert_with_ops
    let mut edited = ops.clone();
    edited[2].enabled = false; // remove one light tap
    edited[1].direction = vec!["move_forward".into(), "move_right".into()];
    let converted = convert_with_ops(&session, &edited, 0, session.duration_us).unwrap();
    let plan = compile(&converted).unwrap();
    assert!(plan.events.iter().any(|a| a.code == "K68"));
    assert_eq!(
        converted
            .rotation
            .nodes
            .iter()
            .filter(|n| n.action == "light")
            .count(),
        1
    );
}

#[test]
fn store_delete_lifecycle_removes_entries_and_images() {
    let (file, db) = setup();
    let p = presets().remove(0);
    db.project(p.clone()).unwrap();
    assert_eq!(db.list::<Project>("project").unwrap().len(), 1);
    db.remove("project", &p.id).unwrap();
    assert!(db.list::<Project>("project").unwrap().is_empty());

    let bytes = include_bytes!("../../examples/ocr-settlement.png");
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/ocr-settlement.png");
    let (info, _) = screenshot::import(&path, 96).unwrap();
    db.add_image(&info, bytes).unwrap();
    db.put(
        "image_ocr",
        &info.id,
        &ImageReading {
            ocr: None,
            error: Some("测试".into()),
        },
    )
    .unwrap();
    assert_eq!(db.images().unwrap().len(), 1);
    db.remove_image(&info.id).unwrap();
    assert!(db.images().unwrap().is_empty());
    assert!(db
        .get::<ImageReading>("image_ocr", &info.id)
        .unwrap()
        .is_none());

    drop(db);
    fs::remove_file(file).unwrap();
}

#[test]
fn side_buttons_and_recording_support_arts_5_to_8_without_version_requirement() {
    use yysls_dummy_tool::recording::{
        analyze_recording, convert_with_ops, mark_raw, RecordingAnalyzeOptions,
    };
    let [keyboard, side_buttons] = keymap_presets();
    for map in [keyboard, side_buttons] {
        assert_eq!(map.bindings["art5"], ["K162", "K49"]);
        assert_eq!(map.bindings["art6"], ["K162", "K50"]);
        assert_eq!(map.bindings["art7"], ["K162", "K51"]);
        assert_eq!(map.bindings["art8"], ["K162", "K52"]);
    }

    // Compiling with empty game_version / template_version / calibration succeeds and expands Ctrl+1..4
    let mut p = presets().remove(0);
    p.game_version.clear();
    p.template_version.clear();
    p.rotation.calibration.clear();
    p.keymap = side_buttons.clone();
    let mut s5 = Step::new(Kind::Action, "奇术 5", 100_000, 60_000);
    s5.action = "art5".into();
    let mut s8 = Step::new(Kind::Action, "奇术 8", 250_000, 60_000);
    s8.action = "art8".into();
    let mut nodes = vec![
        Step::new(Kind::Start, "开始", 0, 0),
        s5,
        s8,
        Step::new(Kind::End, "结束", 400_000, 0),
    ];
    link(&mut nodes);
    p.rotation.nodes = nodes;
    let plan = compile(&p).unwrap();
    let strokes: Vec<_> = plan
        .events
        .iter()
        .map(|a| (a.at_us, a.op, a.code.as_str()))
        .collect();
    assert_eq!(
        strokes,
        [
            (100_000, Op::Down, "K162"),
            (100_000, Op::Down, "K49"),
            (160_000, Op::Up, "K49"),
            (160_000, Op::Up, "K162"),
            (250_000, Op::Down, "K162"),
            (250_000, Op::Down, "K52"),
            (310_000, Op::Up, "K52"),
            (310_000, Op::Up, "K162"),
        ]
    );

    // Recording analysis absorbs Ctrl prefix hold and emits clean Action ops for art5 & art6
    let mut session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    session.project.keymap = side_buttons.clone();
    session.duration_us = 1_000_000;
    let raw_atoms = vec![
        Atom::key(100_000, 1, Op::Down, "K162"),
        Atom::key(120_000, 2, Op::Down, "K49"),
        Atom::key(170_000, 3, Op::Up, "K49"),
        Atom::key(210_000, 4, Op::Down, "K50"),
        Atom::key(260_000, 5, Op::Up, "K50"),
        Atom::key(290_000, 6, Op::Up, "K162"),
    ];
    (session.raw, session.truncated) = mark_raw(raw_atoms);
    let ops = analyze_recording(&session, &RecordingAnalyzeOptions::default());
    assert_eq!(ops.len(), 2);
    assert_eq!(ops[0].kind, Kind::Action);
    assert_eq!(ops[0].action, "art5");
    assert_eq!(ops[0].label, "奇术 5");
    assert_eq!(ops[1].kind, Kind::Action);
    assert_eq!(ops[1].action, "art6");
    assert_eq!(ops[1].label, "奇术 6");
    let converted = convert_with_ops(&session, &ops, 0, session.duration_us).unwrap();
    let rec_plan = compile(&converted).unwrap();
    assert_eq!(
        rec_plan
            .events
            .iter()
            .filter(|a| a.op == Op::Down)
            .map(|a| a.code.as_str())
            .collect::<Vec<_>>(),
        ["K162", "K49", "K162", "K50"]
    );
}

#[test]
fn issue_markers_persist_update_and_export_in_csv() {
    let (file, db) = setup();
    let mut run = test_run(presets().remove(0), 12_000., 0);
    run.markers = vec![IssueMarker {
        id: "mk-1".into(),
        at_us: 1_250_000,
        step_id: Some("charge".into()),
        step_index: 4,
        step_label: "焚此心".into(),
        step_start_us: Some(1_100_000),
        step_end_us: Some(2_050_000),
        next_step_id: Some("slash".into()),
        next_step_label: Some("斩雪".into()),
        note: "切武太早".into(),
    }];
    db.insert("run", &run.id, &run).unwrap();

    // Legacy JSON without `markers` deserializes to empty Vec
    let mut legacy_val = serde_json::to_value(&run).unwrap();
    legacy_val.as_object_mut().unwrap().remove("markers");
    let legacy_run: TestRun = serde_json::from_value(legacy_val).unwrap();
    assert!(legacy_run.markers.is_empty());

    let updated = db
        .update_run_markers(
            &run.id,
            vec![IssueMarker {
                note: "确认间隔不足".into(),
                ..run.markers[0].clone()
            }],
        )
        .unwrap();
    assert_eq!(updated.markers[0].note, "确认间隔不足");

    let table = csv(&[updated]);
    assert!(table.contains("问题点标记"));
    assert!(table.contains("1.250s #04焚此心 (确认间隔不足)"));

    drop(db);
    fs::remove_file(file).unwrap();
}

#[test]
fn step_groups_roundtrip_and_do_not_alter_compiled_events() {
    let mut p = presets().remove(0);
    let baseline = compile(&p).unwrap();

    // Legacy JSON without `groups` or `group_id` deserializes cleanly
    let mut raw_val = serde_json::to_value(&p).unwrap();
    raw_val["rotation"].as_object_mut().unwrap().remove("groups");
    let legacy: Project = serde_json::from_value(raw_val).unwrap();
    assert!(legacy.rotation.groups.is_empty());

    let gid = "grp-burst-1".to_string();
    p.rotation.groups.push(StepGroup {
        id: gid.clone(),
        name: "起手爆发".into(),
        color: Some("matcha".into()),
        collapsed: true,
    });
    p.rotation.nodes[1].group_id = Some(gid.clone());
    p.rotation.nodes[2].group_id = Some(gid.clone());

    let grouped_plan = compile(&p).unwrap();
    assert_eq!(grouped_plan.events, baseline.events);

    let (file, db) = setup();
    db.project(p.clone()).unwrap();
    drop(db);

    let db = Store::open(&file).unwrap();
    let reopened: Project = db.get("project", &p.id).unwrap().unwrap();
    assert_eq!(reopened.rotation.groups.len(), 1);
    assert_eq!(reopened.rotation.groups[0].name, "起手爆发");
    assert_eq!(reopened.rotation.groups[0].collapsed, true);
    assert_eq!(reopened.rotation.nodes[1].group_id.as_deref(), Some("grp-burst-1"));
    assert_eq!(compile(&reopened).unwrap().events, baseline.events);

    drop(db);
    fs::remove_file(file).unwrap();
}

#[test]
fn chord_pacing_adds_lead_and_trail_delays_for_modifiers() {
    assert!(is_modifier_code("K160"));
    assert!(is_modifier_code("K162"));
    assert!(is_modifier_code("K164"));
    assert!(!is_modifier_code("K69"));

    // Non-modifier Down right after modifier Down gets padded to 10ms
    assert_eq!(
        chord_pacing_delay(false, Op::Down, Some(Duration::from_millis(2)), None),
        Duration::from_millis(8)
    );
    assert_eq!(
        chord_pacing_delay(false, Op::Down, Some(Duration::from_millis(12)), None),
        Duration::ZERO
    );

    // Modifier Up right after non-modifier Up gets padded to 6ms
    assert_eq!(
        chord_pacing_delay(true, Op::Up, None, Some(Duration::from_millis(1))),
        Duration::from_millis(5)
    );
    assert_eq!(
        chord_pacing_delay(true, Op::Up, None, Some(Duration::from_millis(8))),
        Duration::ZERO
    );

    // Unrelated events do not delay
    assert_eq!(
        chord_pacing_delay(false, Op::Up, Some(Duration::from_millis(1)), Some(Duration::from_millis(1))),
        Duration::ZERO
    );
}

#[test]
fn rapid_tap_expands_within_window_with_chords_directions_loops_and_validation() {
    use yysls_dummy_tool::recording::{convert_with_ops, mark_raw, RecordedOp};

    let mut p = presets().remove(0);

    // 1. Standard action rapid tap: 200ms window with 40ms interval / 20ms hold -> 5 taps
    let mut s1 = Step::new(Kind::Action, "飞鸿踏雪", 10_000, 200_000);
    s1.action = "special".into();
    s1.rapid_tap = Some(RapidTap {
        interval_us: 40_000,
        hold_us: 20_000,
    });
    s1.direction = vec!["move_forward".into(), "move_left".into()];
    s1.dir_lead_us = Some(10_000);

    // 2. Chord action rapid tap: prefix K162 held once, trigger K81 rapid-tapped in 135ms -> 4 taps (tail 15ms >= 10ms)
    p.keymap
        .bindings
        .insert("skill".into(), vec!["K162".into(), "K81".into()]);
    let mut s2 = Step::new(Kind::Action, "组合速点", 250_000, 135_000);
    s2.action = "skill".into();
    s2.rapid_tap = Some(RapidTap {
        interval_us: 40_000,
        hold_us: 20_000,
    });

    // 3. Recorded combo rapid tap + short window clamping (122ms -> 3 taps since 2ms < 10ms, 15ms -> 1 tap, 0ms -> 1 tap)
    assert_eq!(
        rapid_tap_schedule(
            0,
            122_000,
            &RapidTap {
                interval_us: 40_000,
                hold_us: 20_000
            }
        ),
        vec![(0, 20_000), (40_000, 60_000), (80_000, 100_000)]
    );
    assert_eq!(
        rapid_tap_schedule(
            1_000,
            15_000,
            &RapidTap {
                interval_us: 40_000,
                hold_us: 20_000
            }
        ),
        vec![(1_000, 16_000)]
    );
    assert_eq!(
        rapid_tap_schedule(
            5_000,
            0,
            &RapidTap {
                interval_us: 40_000,
                hold_us: 20_000
            }
        ),
        vec![(5_000, 5_000)]
    );

    let mut s3 = Step::new(Kind::Combo, "录制速点", 420_000, 80_000);
    s3.action = "light".into();
    s3.recorded_chord = vec!["M1".into()];
    s3.atoms = vec![
        Atom::key(0, 1, Op::Down, "M1"),
        Atom::key(80_000, 2, Op::Up, "M1"),
    ];
    s3.rapid_tap = Some(RapidTap {
        interval_us: 40_000,
        hold_us: 20_000,
    });

    // 4. Loop body containing a rapid-tap Action
    let mut loop_body = Step::new(Kind::Action, "循环轻击", 0, 80_000);
    loop_body.action = "light".into();
    loop_body.rapid_tap = Some(RapidTap {
        interval_us: 40_000,
        hold_us: 20_000,
    });
    let mut s4 = Step::new(Kind::Loop, "循环", 520_000, 180_000);
    s4.count = 2;
    s4.gap_us = 20_000;
    s4.body = vec![loop_body];

    let mut nodes = vec![
        Step::new(Kind::Start, "开始", 0, 0),
        s1,
        s2,
        s3,
        s4,
        Step::new(Kind::End, "结束", 720_000, 0),
    ];
    link(&mut nodes);
    p.rotation.nodes = nodes;

    let plan = compile(&p).unwrap();

    // s1 trigger K192 has 5 taps in [10_000, 210_000]
    let k192: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.code == "K192")
        .map(|a| (a.at_us, a.op))
        .collect();
    assert_eq!(
        k192,
        [
            (10_000, Op::Down),
            (30_000, Op::Up),
            (50_000, Op::Down),
            (70_000, Op::Up),
            (90_000, Op::Down),
            (110_000, Op::Up),
            (130_000, Op::Down),
            (150_000, Op::Up),
            (170_000, Op::Down),
            (190_000, Op::Up),
        ]
    );

    // Direction W (K87) stays smoothly held across s1
    let w_events: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.code == "K87")
        .map(|a| (a.at_us, a.op))
        .collect();
    assert_eq!(w_events, [(0, Op::Down), (210_000, Op::Up)]);

    // s2 chord: K162 held once [250_000, 385_000], K81 rapid-tapped 4 times
    let k162: Vec<_> = plan
        .events
        .iter()
        .filter(|a| a.code == "K162")
        .map(|a| (a.at_us, a.op))
        .collect();
    assert_eq!(k162, [(250_000, Op::Down), (385_000, Op::Up)]);
    let k81_downs = plan
        .events
        .iter()
        .filter(|a| a.code == "K81" && a.op == Op::Down)
        .count();
    assert_eq!(k81_downs, 4);

    // s3 (2 taps) + s4 (2 iterations * 2 taps) = 6 M1 downs
    let m1_downs = plan
        .events
        .iter()
        .filter(|a| a.code == "M1" && a.op == Op::Down)
        .count();
    assert_eq!(m1_downs, 6);

    // Execute through engine::execute to verify balanced key state
    let cancel = AtomicBool::new(false);
    let mut backend = Receiver {
        held: HashSet::new(),
        cause: "ok",
        cancel: &cancel,
    };
    let mut fast_plan = plan.clone();
    for ev in &mut fast_plan.events {
        ev.at_us /= 50;
    }
    fast_plan.duration_us /= 50;
    let report = execute(&fast_plan, &mut backend, &cancel, |_, _| {});
    assert_eq!(report.reason, "完成");
    assert!(backend.held.is_empty());

    // Validation error checks
    let mut bad_hold = p.clone();
    bad_hold.rotation.nodes[1].rapid_tap = Some(RapidTap {
        interval_us: 20_000,
        hold_us: 20_000,
    });
    assert!(compile(&bad_hold).is_err());

    let mut bad_wheel = p.clone();
    bad_wheel.rotation.nodes[1].action = "switch_scroll".into();
    assert!(compile(&bad_wheel).is_err());

    let mut bad_wait = p.clone();
    let mut wait = Step::new(Kind::Wait, "等待", 10_000, 100_000);
    wait.rapid_tap = Some(RapidTap {
        interval_us: 40_000,
        hold_us: 20_000,
    });
    bad_wait.rotation.nodes = vec![
        Step::new(Kind::Start, "开始", 0, 0),
        wait,
        Step::new(Kind::End, "结束", 200_000, 0),
    ];
    link(&mut bad_wait.rotation.nodes);
    assert!(compile(&bad_wait).is_err());

    // MAX_EVENTS overflow guard
    let mut huge = presets().remove(0);
    let mut mega = Step::new(Kind::Action, "超长速点", 0, 600_000_000);
    mega.action = "special".into();
    mega.rapid_tap = Some(RapidTap {
        interval_us: 5_000,
        hold_us: 2_000,
    });
    huge.rotation.nodes = vec![
        Step::new(Kind::Start, "开始", 0, 0),
        mega,
        Step::new(Kind::End, "结束", 600_000_000, 0),
    ];
    link(&mut huge.rotation.nodes);
    assert!(compile(&huge).is_err());

    // Recording conversion preserves rapid_tap
    let mut session: RecordingSession =
        serde_json::from_str(include_str!("../../examples/recording-sample.json")).unwrap();
    session.project.keymap = keymap_presets()[0].clone();
    session.duration_us = 1_000_000;
    (session.raw, session.truncated) = mark_raw(vec![
        Atom::key(100_000, 1, Op::Down, "K192"),
        Atom::key(300_000, 2, Op::Up, "K192"),
    ]);
    let ops = vec![RecordedOp {
        id: "rec-rapid".into(),
        enabled: true,
        kind: Kind::Action,
        action: "special".into(),
        label: "飞鸿踏雪".into(),
        weapon: Some(0),
        start_us: 100_000,
        duration_us: 200_000,
        direction: vec![],
        dir_lead_us: None,
        rapid_tap: Some(RapidTap {
            interval_us: 40_000,
            hold_us: 20_000,
        }),
        atoms: vec![
            Atom::key(0, 1, Op::Down, "K192"),
            Atom::key(200_000, 2, Op::Up, "K192"),
        ],
        recorded_chord: vec!["K192".into()],
        down_order: 1,
        up_order: 2,
        repaired: false,
        mash_burst: vec![],
        selected_tap: 0,
    }];
    let converted = convert_with_ops(&session, &ops, 0, session.duration_us).unwrap();
    assert_eq!(
        converted.rotation.nodes[1].rapid_tap,
        Some(RapidTap {
            interval_us: 40_000,
            hold_us: 20_000
        })
    );
    assert_eq!(compile(&converted).unwrap().events.len(), 10);

    // Legacy JSON without rapid_tap deserializes cleanly
    let legacy: Step = serde_json::from_str(
        r#"{"id":"legacy","kind":"action","label":"轻击","start_us":0,"duration_us":50000,"action":"light"}"#,
    )
    .unwrap();
    assert_eq!(legacy.rapid_tap, None);
}
