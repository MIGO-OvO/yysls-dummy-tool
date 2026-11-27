use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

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
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Rotation {
    pub name: String,
    pub starting_weapon: usize,
    pub calibration: String,
    pub source: String,
    pub nodes: Vec<Step>,
    pub layout: Layout,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Project {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub template_version: String,
    pub game_version: String,
    pub created_at: String,
    pub updated_at: String,
    pub build: BuildPreset,
    pub keymap: Keymap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keymap_profiles: Option<KeymapProfiles>,
    pub rotation: Rotation,
}
pub fn wheel(c: &str) -> bool {
    matches!(c, "WheelUp" | "WheelDown" | "WheelLeft" | "WheelRight")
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
    }
    Ok(())
}
fn compile_axis(p: &Project, require_connected: bool) -> Result<Plan> {
    validate_editable(p)?;
    if p.build.weapons.iter().any(|s| s.trim().is_empty()) || p.game_version.trim().is_empty() {
        return Err("请填写两套武学名称和游戏客户端版本".into());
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
        previous = n.start_us;
        let t = base + n.start_us;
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
                for k in keys {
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
                for k in keys.iter().rev().filter(|k| !wheel(k)) {
                    out.push(Atom::key(t + n.duration_us, n.up_order, Op::Up, k));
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
                    let mut a = a.clone();
                    a.at_us += t;
                    out.push(a);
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
        max_end = max_end.max(n.start_us + n.duration_us);
    }
    Ok(max_end)
}
