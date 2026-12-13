use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

pub type Result<T> = std::result::Result<T, String>;
pub const MAX_US: i64 = 3_600_000_000;
pub const MAX_EVENTS: usize = 200_000;
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Keymap {
    pub name: String,
    pub bindings: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub extra: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KeymapProfiles {
    pub active: String,
    pub inactive: BTreeMap<String, Keymap>,
}

pub fn keymap_presets() -> &'static [Keymap; 2] {
    static PRESETS: std::sync::OnceLock<[Keymap; 2]> = std::sync::OnceLock::new();
    PRESETS.get_or_init(|| {
        serde_json::from_str(include_str!("../../templates/keymaps.json")).expect("内置键位格式")
    })
}

impl Keymap {
    pub fn fill_recording_bindings(&mut self) {
        let defaults = &keymap_presets()[0].bindings;
        for action in [
            "move_forward",
            "move_back",
            "move_left",
            "move_right",
            "switch_scroll",
            "art5",
            "art6",
            "art7",
            "art8",
        ] {
            if let Some(chord) = defaults.get(action) {
                self.bindings
                    .entry(action.into())
                    .or_insert_with(|| chord.clone());
            }
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BuildPreset {
    pub id: String,
    pub name: String,
    pub weapons: [String; 2],
    pub labels: [BTreeMap<String, String>; 2],
    pub sources: Vec<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Op {
    Down,
    Up,
    Wheel,
    Move,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Atom {
    pub at_us: i64,
    pub order: u64,
    pub op: Op,
    pub code: String,
    #[serde(default)]
    pub value: i32,
    #[serde(default)]
    pub dx: i32,
    #[serde(default)]
    pub dy: i32,
    #[serde(default)]
    pub repaired: bool,
}
impl Atom {
    pub fn key(at_us: i64, order: u64, op: Op, code: &str) -> Self {
        Self {
            at_us,
            order,
            op,
            code: code.into(),
            value: 0,
            dx: 0,
            dy: 0,
            repaired: false,
        }
    }
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Start,
    Action,
    Wait,
    Combo,
    Loop,
    End,
}
pub const MIN_RAPID_HOLD_US: i64 = 1_000;
pub const MIN_RAPID_INTERVAL_US: i64 = 5_000;
pub const MAX_RAPID_INTERVAL_US: i64 = 1_000_000;
pub const DEFAULT_RAPID_INTERVAL_US: i64 = 40_000;
pub const DEFAULT_RAPID_HOLD_US: i64 = 20_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RapidTap {
    pub interval_us: i64,
    pub hold_us: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Step {
    pub id: String,
    pub kind: Kind,
    pub label: String,
    pub start_us: i64,
    pub duration_us: i64,
    #[serde(default)]
    pub next: Option<String>,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub atoms: Vec<Atom>,
    #[serde(default)]
    pub body: Vec<Step>,
    #[serde(default)]
    pub count: u32,
    #[serde(default)]
    pub gap_us: i64,
    #[serde(default)]
    pub animation_us: i64,
    #[serde(default)]
    pub down_order: u64,
    #[serde(default)]
    pub up_order: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recorded_chord: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub literal_input: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub direction: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dir_lead_us: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rapid_tap: Option<RapidTap>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
}
impl Step {
    pub fn new(kind: Kind, label: impl Into<String>, start_us: i64, duration_us: i64) -> Self {
        Self {
            id: id(),
            kind,
            label: label.into(),
            start_us,
            duration_us,
            next: None,
            action: String::new(),
            atoms: vec![],
            body: vec![],
            count: 0,
            gap_us: 0,
            animation_us: 0,
            down_order: 0,
            up_order: 0,
            weapon: None,
            recorded_chord: vec![],
            literal_input: false,
            direction: vec![],
            dir_lead_us: None,
            rapid_tap: None,
            group_id: None,
        }
    }

    pub(crate) fn recorded_trigger(&self) -> Option<(&Atom, &Atom)> {
        match self.atoms.as_slice() {
            [a] if a.op == Op::Wheel => Some((a, a)),
            [down, up] if down.op == Op::Down && up.op == Op::Up && down.code == up.code => {
                Some((down, up))
            }
            _ => None,
        }
    }
}
pub fn link(steps: &mut [Step]) {
    for i in 0..steps.len() {
        steps[i].next = steps.get(i + 1).map(|n| n.id.clone());
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Layout {
    pub positions: BTreeMap<String, Point>,
    pub viewport: Option<View>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepGroup {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub collapsed: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Rotation {
    pub name: String,
    pub starting_weapon: usize,
    #[serde(default)]
    pub calibration: String,
    #[serde(default)]
    pub source: String,
    pub nodes: Vec<Step>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<StepGroup>,
    pub layout: Layout,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub recorded_chords: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Project {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub template_version: String,
    #[serde(default)]
    pub game_version: String,
    pub created_at: String,
    pub updated_at: String,
    pub build: BuildPreset,
    pub keymap: Keymap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keymap_profiles: Option<KeymapProfiles>,
    pub rotation: Rotation,
}
impl Project {
    pub fn fill_default_bindings(&mut self) {
        self.keymap.fill_recording_bindings();
        if let Some(profiles) = &mut self.keymap_profiles {
            for km in profiles.inactive.values_mut() {
                km.fill_recording_bindings();
            }
        }
    }
}
pub fn wheel(c: &str) -> bool {
    matches!(c, "WheelUp" | "WheelDown" | "WheelLeft" | "WheelRight")
}
pub fn valid_direction(dir: &[String]) -> bool {
    if dir.len() > 2 {
        return false;
    }
    let unique: HashSet<_> = dir.iter().collect();
    if unique.len() != dir.len() {
        return false;
    }
    if dir.iter().any(|d| {
        !matches!(
            d.as_str(),
            "move_forward" | "move_back" | "move_left" | "move_right"
        )
    }) {
        return false;
    }
    !(unique.contains(&"move_forward".to_string()) && unique.contains(&"move_back".to_string()))
        && !(unique.contains(&"move_left".to_string())
            && unique.contains(&"move_right".to_string()))
}
pub fn valid_rapid_tap(cfg: &RapidTap) -> bool {
    cfg.hold_us >= MIN_RAPID_HOLD_US
        && (MIN_RAPID_INTERVAL_US..=MAX_RAPID_INTERVAL_US).contains(&cfg.interval_us)
        && cfg.hold_us <= cfg.interval_us - MIN_RAPID_HOLD_US
}
pub fn rapid_tap_count(duration_us: i64, cfg: &RapidTap) -> usize {
    if duration_us <= cfg.hold_us {
        return 1;
    }
    let min_tail = (cfg.hold_us / 2).max(MIN_RAPID_HOLD_US);
    let k = (duration_us - 1) / cfg.interval_us;
    if k > 0 && duration_us - k * cfg.interval_us < min_tail {
        k as usize
    } else {
        (k + 1) as usize
    }
}
pub fn rapid_tap_schedule(start_us: i64, duration_us: i64, cfg: &RapidTap) -> Vec<(i64, i64)> {
    let end = start_us + duration_us;
    if duration_us <= cfg.hold_us {
        return vec![(start_us, end)];
    }
    let min_tail = (cfg.hold_us / 2).max(MIN_RAPID_HOLD_US);
    let mut taps = Vec::with_capacity(rapid_tap_count(duration_us, cfg));
    let mut cursor = start_us;
    while cursor < end {
        if !taps.is_empty() && end - cursor < min_tail {
            break;
        }
        taps.push((cursor, (cursor + cfg.hold_us).min(end)));
        cursor += cfg.interval_us;
    }
    taps
}
pub fn vk(c: &str) -> Option<u16> {
    c.strip_prefix('K')?
        .parse::<u16>()
        .ok()
        .filter(|v| (8..=254).contains(v) && c == format!("K{v}"))
}
pub fn button(c: &str) -> bool {
    vk(c).is_some() || matches!(c, "M1" | "M2" | "M3" | "M4" | "M5")
}
pub fn check_atom(a: &Atom) -> Result<()> {
    let valid = match a.op {
        Op::Down | Op::Up => button(&a.code),
        Op::Move => a.code == "Move",
        Op::Wheel => {
            wheel(&a.code)
                && a.value != 0
                && (a.value > 0) == matches!(a.code.as_str(), "WheelUp" | "WheelRight")
        }
    };
    if !valid || !(0..=MAX_US).contains(&a.at_us) {
        return Err(format!("无效的原子输入 {:?} {}", a.op, a.code));
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Plan {
    pub events: Vec<Atom>,
    pub duration_us: i64,
}
pub fn compile(p: &Project) -> Result<Plan> {
    compile_axis(p, true)
}
pub fn compile_draft(p: &Project) -> Result<Plan> {
    compile_axis(p, false)
}
pub fn validate_editable(p: &Project) -> Result<()> {
    if p.schema_version != 1
        || p.id.is_empty()
        || p.name.trim().is_empty()
        || p.rotation.starting_weapon > 1
    {
        return Err("方案版本、名称或起始武器无效".into());
    }
    for (action, chord) in &p.keymap.bindings {
        let unique: HashSet<_> = chord.iter().collect();
        if action.is_empty()
            || chord.is_empty()
            || chord.len() > 8
            || unique.len() != chord.len()
            || chord.iter().any(|k| !button(k) && !wheel(k))
            || chord[..chord.len() - 1].iter().any(|k| wheel(k))
        {
            return Err(format!("动作 {action} 的键位无效"));
        }
    }
    if p.keymap.extra.iter().any(|k| !button(k) && !wheel(k)) {
        return Err("额外录制键码无效".into());
    }
    let nodes = &p.rotation.nodes;
    if nodes.first().map(|s| (s.kind, s.start_us)) != Some((Kind::Start, 0))
        || nodes.last().map(|s| s.kind) != Some(Kind::End)
    {
        return Err("主轴须从 0 开始，并连接到结束节点".into());
    }
    if let Some(v) = &p.rotation.layout.viewport {
        if !(0.1..=4.).contains(&v.zoom) {
            return Err("画布缩放越界".into());
        }
    }
    for (i, node) in nodes.iter().enumerate() {
        if node.next.is_some()
            && node.next.as_deref() != nodes.get(i + 1).map(|step| step.id.as_str())
        {
            return Err("主轴连线与节点顺序不一致".into());
        }
        validate_step_direction(node)?;
    }
    let mut group_ids = HashSet::new();
    for g in &p.rotation.groups {
        if g.id.is_empty() || !group_ids.insert(g.id.as_str()) {
            return Err("连招组 ID 不能为空或重复".into());
        }
    }
    Ok(())
}
fn validate_step_direction(node: &Step) -> Result<()> {
    if !valid_direction(&node.direction) {
        return Err(format!("节点「{}」的同时方向设置无效", node.label));
    }
    if node.dir_lead_us.is_some_and(|v| !(0..=200_000).contains(&v)) {
        return Err(format!(
            "节点「{}」的方向预按提前量须在 0–200 毫秒内",
            node.label
        ));
    }
    validate_step_rapid_tap(node)?;
    for child in &node.body {
        validate_step_direction(child)?;
    }
    Ok(())
}
fn validate_step_rapid_tap(node: &Step) -> Result<()> {
    let Some(cfg) = &node.rapid_tap else {
        return Ok(());
    };
    if !valid_rapid_tap(cfg) {
        return Err(format!(
            "节点「{}」的速点参数无效（周期需 5–1000 ms，单次按下需 1 ms 以上且至少留 1 ms 抬起间隔）",
            node.label
        ));
    }
    if matches!(node.kind, Kind::Start | Kind::End | Kind::Wait | Kind::Loop)
        || (node.kind == Kind::Combo && node.literal_input)
    {
        return Err(format!("节点「{}」的类型不支持速点", node.label));
    }
    Ok(())
}
fn compile_axis(p: &Project, require_connected: bool) -> Result<Plan> {
    validate_editable(p)?;
    if p.build.weapons.iter().any(|s| s.trim().is_empty()) {
        return Err("请填写两套武学名称".into());
    }
    let nodes = &p.rotation.nodes;
    if require_connected {
        if let Some(node) = nodes[..nodes.len() - 1]
            .iter()
            .find(|node| node.next.is_none())
        {
            return Err(format!(
                "「{}」之后的连线已断开。接好主轴再执行。",
                node.label
            ));
        }
    }
    let mut events = vec![];
    let mut ids = HashSet::new();
    let duration_us = expand(nodes, 0, false, &p.keymap, &mut ids, &mut events)?;
    if nodes.last().unwrap().start_us != duration_us {
        return Err("结束节点早于最后一次松开".into());
    }
    events.sort_by_key(|a| (a.at_us, a.order));
    let mut held = HashSet::new();
    for a in &events {
        match a.op {
            Op::Down if !held.insert(a.code.as_str()) => {
                return Err(format!(
                    "{} µs 重复按下 {}，请检查按键重叠",
                    a.at_us, a.code
                ))
            }
            Op::Up if !held.remove(a.code.as_str()) => {
                return Err(format!("{} µs 松开了未按住的 {}", a.at_us, a.code))
            }
            _ => (),
        }
    }
    if !held.is_empty() {
        return Err(format!("轴结束时仍有按键未松开 {held:?}"));
    }
    Ok(Plan {
        events,
        duration_us,
    })
}
fn expand(
    nodes: &[Step],
    base: i64,
    nested: bool,
    map: &Keymap,
    ids: &mut HashSet<String>,
    out: &mut Vec<Atom>,
) -> Result<i64> {
    let mut max_end = 0;
    let mut previous = 0;
    let unused_prefixes = unused_recorded_prefixes(nodes, map);
    let mut partial_scroll = HashMap::new();
    let track_keys = nodes.iter().any(|n| {
        (n.kind == Kind::Action || n.kind == Kind::Combo && !n.recorded_chord.is_empty())
            && map
                .bindings
                .get(&n.action)
                .is_some_and(|keys| keys.len() > 1)
    });
    let mut key_events: HashMap<String, BTreeMap<_, Op>> = HashMap::new();
    let mut dir_requests: HashMap<String, Vec<(i64, i64)>> = HashMap::new();
    let defaults = &keymap_presets()[0].bindings;
    for (i, n) in nodes.iter().enumerate() {
        if !ids.insert(n.id.clone())
            || n.id.is_empty()
            || ids.len() > MAX_EVENTS
            || (nested && n.next.as_deref() != nodes.get(i + 1).map(|v| v.id.as_str()))
        {
            return Err("节点重复、数量超限或连线与顺序不一致".into());
        }
        if n.start_us < previous
            || !(0..=MAX_US).contains(&n.duration_us)
            || !(0..=MAX_US).contains(&n.animation_us)
            || n.start_us > MAX_US
            || base + n.start_us + n.duration_us > MAX_US
        {
            return Err(format!("节点「{}」的时间超出范围或顺序有误", n.label));
        }
        if n.weapon.is_some_and(|slot| slot > 1) {
            return Err(format!("节点「{}」的武学槽位无效", n.label));
        }
        if !valid_direction(&n.direction) {
            return Err(format!("节点「{}」的同时方向设置无效", n.label));
        }
        if n.dir_lead_us.is_some_and(|v| !(0..=200_000).contains(&v)) {
            return Err(format!(
                "节点「{}」的方向预按提前量须在 0–200 毫秒内",
                n.label
            ));
        }
        previous = n.start_us;
        let t = base + n.start_us;
        let before = out.len();
        let held = |code: &str, at, order| {
            key_events
                .get(code)
                .and_then(|events| events.range(..=(at, order, usize::MAX)).next_back())
                .is_some_and(|(_, op)| *op == Op::Down)
        };
        if !n.direction.is_empty()
            && (n.kind == Kind::Action || (n.kind == Kind::Combo && !n.literal_input))
        {
            let lead = n.dir_lead_us.unwrap_or(20_000).clamp(0, 200_000);
            let dir_down = (t - lead).max(base);
            let dir_up = t + n.duration_us;
            for dir_action in &n.direction {
                let Some(keys) = map
                    .bindings
                    .get(dir_action)
                    .or_else(|| defaults.get(dir_action))
                else {
                    continue;
                };
                for code in keys.iter().filter(|k| !wheel(k)) {
                    dir_requests
                        .entry(code.clone())
                        .or_default()
                        .push((dir_down, dir_up));
                }
            }
        }
        match n.kind {
            Kind::Start | Kind::End => {
                if nested
                    || n.duration_us != 0
                    || (n.kind == Kind::Start && i != 0)
                    || (n.kind == Kind::End && i + 1 != nodes.len())
                {
                    return Err("开始或结束节点位置有误".into());
                }
            }
            Kind::Wait => (),
            Kind::Action => {
                let keys = map
                    .bindings
                    .get(&n.action)
                    .ok_or_else(|| format!("「{}」缺少键位 {}", n.label, n.action))?;
                if let Some(cfg) = &n.rapid_tap {
                    let (trigger, prefix) = keys
                        .split_last()
                        .ok_or_else(|| format!("「{}」缺少键位 {}", n.label, n.action))?;
                    let press_prefix: Vec<&String> = prefix
                        .iter()
                        .filter(|k| !held(k, t, n.down_order))
                        .collect();
                    emit_rapid_tap_atoms(
                        n,
                        cfg,
                        t,
                        n.down_order,
                        n.up_order,
                        trigger,
                        &press_prefix,
                        out,
                    )?;
                } else {
                    let press = |k: &&String| keys.last() == Some(*k) || !held(k, t, n.down_order);
                    for k in keys.iter().filter(press) {
                        let mut a = Atom::key(t, n.down_order, Op::Down, k);
                        if wheel(k) {
                            a.op = Op::Wheel;
                            a.value = if matches!(k.as_str(), "WheelUp" | "WheelRight") {
                                120
                            } else {
                                -120
                            };
                        }
                        out.push(a);
                    }
                    for k in keys.iter().rev().filter(press).filter(|k| !wheel(k)) {
                        out.push(Atom::key(t + n.duration_us, n.up_order, Op::Up, k));
                    }
                }
            }
            Kind::Combo => {
                if n.atoms.is_empty()
                    || n.atoms.iter().map(|a| a.at_us).min() != Some(0)
                    || n.atoms.iter().map(|a| a.at_us).max() != Some(n.duration_us)
                {
                    return Err(format!("「{}」原子事件须覆盖节点的起止时间", n.label));
                }
                for a in &n.atoms {
                    check_atom(a)?;
                }
                if !unused_prefixes.contains(&i) {
                    if let Some(cfg) = &n.rapid_tap {
                        if n.literal_input {
                            return Err(format!("节点「{}」的类型不支持速点", n.label));
                        }
                        let Some((first, last)) =
                            n.recorded_trigger().filter(|(a, _)| a.op == Op::Down)
                        else {
                            return Err(format!(
                                "节点「{}」为自定义或滚轮组合输入，不支持速点",
                                n.label
                            ));
                        };
                        let (trigger_code, press_prefix): (&str, Vec<&String>) =
                            if n.recorded_chord.is_empty() {
                                (first.code.as_str(), vec![])
                            } else {
                                let keys = map
                                    .bindings
                                    .get(&n.action)
                                    .ok_or_else(|| format!("「{}」缺少键位 {}", n.label, n.action))?;
                                let (key, prefix) = keys
                                    .split_last()
                                    .ok_or_else(|| format!("「{}」缺少键位 {}", n.label, n.action))?;
                                let press = prefix
                                    .iter()
                                    .filter(|code| !held(code, t + first.at_us, first.order))
                                    .collect();
                                (key.as_str(), press)
                            };
                        emit_rapid_tap_atoms(
                            n,
                            cfg,
                            t,
                            first.order,
                            last.order,
                            trigger_code,
                            &press_prefix,
                            out,
                        )?;
                    } else {
                        let mapped = if n.recorded_chord.is_empty() {
                            None
                        } else {
                            let keys = map
                                .bindings
                                .get(&n.action)
                                .ok_or_else(|| format!("「{}」缺少键位 {}", n.label, n.action))?;
                            remap_recorded_combo(n, keys, &mut partial_scroll, |code, trigger| {
                                held(code, t + trigger.at_us, trigger.order)
                            })?
                        };
                        for a in mapped.as_deref().unwrap_or(&n.atoms) {
                            let mut a = a.clone();
                            a.at_us += t;
                            out.push(a);
                        }
                    }
                }
            }
            Kind::Loop => {
                if nested
                    || !(1..=256).contains(&n.count)
                    || !(0..=MAX_US).contains(&n.gap_us)
                    || n.body.is_empty()
                {
                    return Err("循环需要片段、1–256 次与非负间隔".into());
                }
                let mut fragment = vec![];
                let span = expand(&n.body, 0, true, map, ids, &mut fragment)?;
                let end = span * i64::from(n.count) + n.gap_us * i64::from(n.count - 1);
                if n.duration_us != end
                    || t + end > MAX_US
                    || fragment.len().saturating_mul(n.count as usize)
                        > MAX_EVENTS.saturating_sub(out.len())
                {
                    return Err("循环长度不匹配或事件数量超限".into());
                }
                fragment.sort_by_key(|a| (a.at_us, a.order));
                for j in 0..n.count {
                    for (offset, a) in fragment.iter().enumerate() {
                        let mut a = a.clone();
                        a.at_us += t + i64::from(j) * (span + n.gap_us);
                        a.order = (j as usize * fragment.len() + offset) as u64;
                        out.push(a);
                    }
                }
            }
        }
        if out.len() > MAX_EVENTS {
            return Err("展开后超过 20 万个事件".into());
        }
        if track_keys {
            for (offset, a) in out[before..].iter().enumerate() {
                if matches!(a.op, Op::Down | Op::Up) {
                    key_events
                        .entry(a.code.clone())
                        .or_default()
                        .insert((a.at_us, a.order, before + offset), a.op);
                }
            }
        }
        max_end = max_end.max(n.start_us + n.duration_us);
    }
    if !dir_requests.is_empty() {
        merge_direction_holds(out, dir_requests);
    }
    Ok(max_end)
}

#[allow(clippy::too_many_arguments)]
fn emit_rapid_tap_atoms(
    node: &Step,
    cfg: &RapidTap,
    t: i64,
    down_order: u64,
    up_order: u64,
    trigger: &str,
    press_prefix: &[&String],
    out: &mut Vec<Atom>,
) -> Result<()> {
    if !valid_rapid_tap(cfg) {
        return Err(format!(
            "节点「{}」的速点参数无效（周期需 5–1000 ms，单次按下需 1 ms 以上且至少留 1 ms 抬起间隔）",
            node.label
        ));
    }
    if wheel(trigger) {
        return Err(format!("节点「{}」绑定为滚轮，不支持速点", node.label));
    }
    let count = rapid_tap_count(node.duration_us, cfg);
    if count
        .saturating_mul(2)
        .saturating_add(press_prefix.len().saturating_mul(2))
        > MAX_EVENTS.saturating_sub(out.len())
    {
        return Err("展开后超过 20 万个事件".into());
    }
    let taps = rapid_tap_schedule(t, node.duration_us, cfg);
    let last_up = taps.last().map_or(t + node.duration_us, |(_, u)| *u);
    let resolved_up_order = up_order.max(down_order);
    for k in press_prefix {
        out.push(Atom::key(t, down_order, Op::Down, k));
    }
    for (d, u) in taps {
        out.push(Atom::key(d, down_order, Op::Down, trigger));
        out.push(Atom::key(u, resolved_up_order, Op::Up, trigger));
    }
    for k in press_prefix.iter().rev() {
        out.push(Atom::key(last_up, resolved_up_order, Op::Up, k));
    }
    Ok(())
}

fn merge_direction_holds(out: &mut Vec<Atom>, dir_requests: HashMap<String, Vec<(i64, i64)>>) {
    let mut prepend: Vec<Atom> = vec![];
    let mut append: Vec<Atom> = vec![];
    let mut remove_codes: HashSet<String> = HashSet::new();
    let mut extra_pairs: Vec<(String, i64, i64, u64, u64)> = vec![];

    for (code, mut dirs) in dir_requests {
        dirs.sort_unstable();
        let mut merged_dirs: Vec<(i64, i64)> = vec![];
        for (s, e) in dirs {
            if let Some(last) = merged_dirs.last_mut().filter(|last| s <= last.1) {
                last.1 = last.1.max(e);
            } else {
                merged_dirs.push((s, e));
            }
        }
        let mut existing: Vec<(usize, &Atom)> = out
            .iter()
            .enumerate()
            .filter(|(_, a)| a.code == code && matches!(a.op, Op::Down | Op::Up))
            .collect();
        existing.sort_by_key(|(idx, a)| (a.at_us, a.order, *idx));

        let mut explicit_ok = existing.len() % 2 == 0;
        let mut explicit_pairs: Vec<(i64, i64, u64, u64)> = vec![];
        if explicit_ok {
            for pair in existing.chunks_exact(2) {
                let ((_, down), (_, up)) = (pair[0], pair[1]);
                if down.op != Op::Down || up.op != Op::Up {
                    explicit_ok = false;
                    break;
                }
                if let Some(&(_, prev_up, _, prev_up_ord)) = explicit_pairs.last() {
                    if prev_up > down.at_us || (prev_up == down.at_us && prev_up_ord > down.order) {
                        explicit_ok = false;
                        break;
                    }
                }
                explicit_pairs.push((down.at_us, up.at_us, down.order, up.order));
            }
        }

        if !explicit_ok {
            for (s, e) in merged_dirs {
                prepend.push(Atom::key(s, 0, Op::Down, &code));
                append.push(Atom::key(e, 0, Op::Up, &code));
            }
            continue;
        }

        remove_codes.insert(code.clone());
        // (start, end, down_order, up_order, is_dir)
        let mut combined: Vec<(i64, i64, u64, u64, bool)> = explicit_pairs
            .into_iter()
            .map(|(s, e, d_ord, u_ord)| (s, e, d_ord, u_ord, false))
            .chain(merged_dirs.into_iter().map(|(s, e)| (s, e, 0, 0, true)))
            .collect();
        combined.sort_by_key(|item| (item.0, !item.4, item.1));

        let mut resolved: Vec<(i64, i64, u64, u64, bool)> = vec![];
        for curr in combined {
            if let Some(prev) = resolved
                .last_mut()
                .filter(|prev| curr.0 <= prev.1 && (prev.4 || curr.4))
            {
                if curr.1 > prev.1 {
                    prev.1 = curr.1;
                    prev.3 = curr.3;
                } else if curr.1 == prev.1 && curr.4 {
                    prev.3 = prev.3.max(curr.3);
                }
                prev.4 = prev.4 || curr.4;
            } else {
                resolved.push(curr);
            }
        }
        for (s, e, d_ord, u_ord, _) in resolved {
            extra_pairs.push((code.clone(), s, e, d_ord, u_ord));
        }
    }

    if !remove_codes.is_empty() {
        out.retain(|a| !(remove_codes.contains(&a.code) && matches!(a.op, Op::Down | Op::Up)));
    }
    for (code, s, e, d_ord, u_ord) in extra_pairs {
        prepend.push(Atom::key(s, d_ord, Op::Down, &code));
        append.push(Atom::key(e, u_ord, Op::Up, &code));
    }
    if !prepend.is_empty() {
        prepend.append(out);
        *out = prepend;
    }
    out.extend(append);
}

fn unused_recorded_prefixes(nodes: &[Step], map: &Keymap) -> HashSet<usize> {
    let mut holds: HashMap<&str, Vec<_>> = HashMap::new();
    for (i, n) in nodes.iter().enumerate() {
        if n.kind == Kind::Combo && !n.literal_input && n.recorded_chord.is_empty() {
            let label = n.label.strip_suffix("（补松开）").unwrap_or(&n.label);
            if let Some((down, up)) = n.recorded_trigger().filter(|(a, _)| {
                a.op == Op::Down && label.strip_prefix("输入 ") == Some(a.code.as_str())
            }) {
                holds.entry(&down.code).or_default().push((
                    (n.start_us.saturating_add(down.at_us), down.order),
                    (n.start_us.saturating_add(up.at_us), up.order),
                    i,
                ));
            }
        }
    }
    for holds in holds.values_mut() {
        holds.sort_unstable();
    }
    let mut used = HashSet::new();
    let mut kept = HashSet::new();
    for n in nodes
        .iter()
        .filter(|n| n.kind == Kind::Combo && n.recorded_chord.len() > 1)
    {
        let Some((trigger, _)) = n.recorded_trigger() else {
            continue;
        };
        let Some((_, target_prefix)) = map
            .bindings
            .get(&n.action)
            .and_then(|keys| keys.split_last())
        else {
            continue;
        };
        let at = (n.start_us.saturating_add(trigger.at_us), trigger.order);
        for code in &n.recorded_chord[..n.recorded_chord.len() - 1] {
            let Some(holds) = holds.get(code.as_str()) else {
                continue;
            };
            let index = holds.partition_point(|(down, _, _)| *down <= at);
            if let Some((_, up, i)) = index.checked_sub(1).map(|index| holds[index]) {
                if up >= at {
                    used.insert(i);
                    if target_prefix.contains(code) {
                        kept.insert(i);
                    }
                }
            }
        }
    }
    used.retain(|i| !kept.contains(i));
    used
}

fn remap_recorded_combo<'a>(
    n: &'a Step,
    keys: &[String],
    partial_scroll: &mut HashMap<&'a str, u32>,
    held: impl Fn(&str, &Atom) -> bool,
) -> Result<Option<Vec<Atom>>> {
    let (first, last) = n.recorded_trigger().ok_or("录制组合的触发事件无效")?;
    if n.recorded_chord.last() != Some(&first.code) {
        return Err("录制组合的键位与原子事件不一致".into());
    }
    let (key, prefix) = keys.split_last().ok_or("录制动作缺少键位")?;
    let press: Vec<_> = prefix.iter().filter(|code| !held(code, first)).collect();
    if keys == n.recorded_chord && press.is_empty() {
        return Ok(None);
    }
    let target_is_wheel = wheel(key);
    let mut count = 1;
    if first.op == Op::Wheel && !target_is_wheel {
        let partial = partial_scroll.entry(&n.action).or_default();
        let amount = first.value.unsigned_abs() + *partial;
        count = amount / 120;
        *partial = amount % 120;
        if count == 0 {
            return Ok(Some(vec![]));
        }
        if count as usize > MAX_EVENTS / 2 {
            return Err("滚轮映射后超过 20 万个事件".into());
        }
    }
    let remap = |anchor: &Atom, op, code: &str, value| Atom {
        op,
        code: code.into(),
        value,
        ..anchor.clone()
    };
    let mut atoms: Vec<_> = press
        .iter()
        .map(|code| remap(first, Op::Down, code, 0))
        .collect();
    if target_is_wheel {
        let amount = if first.op == Op::Wheel {
            first.value
        } else {
            120
        };
        let positive = matches!(key.as_str(), "WheelUp" | "WheelRight");
        let value = if (amount > 0) == positive {
            amount
        } else {
            amount.saturating_neg()
        };
        atoms.push(remap(first, Op::Wheel, key, value));
    } else {
        for _ in 0..count {
            atoms.push(remap(first, Op::Down, key, 0));
            atoms.push(remap(last, Op::Up, key, 0));
        }
    }
    atoms.extend(press.iter().rev().map(|code| remap(last, Op::Up, code, 0)));
    Ok(Some(atoms))
}
