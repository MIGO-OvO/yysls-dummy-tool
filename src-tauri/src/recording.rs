use crate::{model::*, native::Target};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MovementMode {
    Off,
    Attach,
    #[default]
    Full,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MashKeep {
    #[default]
    Last,
    First,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MashCandidate {
    pub start_us: i64,
    pub duration_us: i64,
    pub down_order: u64,
    pub up_order: u64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repaired: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub direction: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecordedOp {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub kind: Kind,
    #[serde(default)]
    pub action: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon: Option<usize>,
    pub start_us: i64,
    pub duration_us: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub direction: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dir_lead_us: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rapid_tap: Option<RapidTap>,
    #[serde(default)]
    pub atoms: Vec<Atom>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recorded_chord: Vec<String>,
    #[serde(default)]
    pub down_order: u64,
    #[serde(default)]
    pub up_order: u64,
    #[serde(default)]
    pub repaired: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mash_burst: Vec<MashCandidate>,
    #[serde(default)]
    pub selected_tap: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct RecordingAnalyzeOptions {
    pub mash_window_us: i64,
    pub mash_keep: MashKeep,
    pub merge_light: bool,
    pub charge_threshold_us: i64,
    pub movement_mode: MovementMode,
}

impl Default for RecordingAnalyzeOptions {
    fn default() -> Self {
        Self {
            mash_window_us: 220_000,
            mash_keep: MashKeep::Last,
            merge_light: false,
            charge_threshold_us: 200_000,
            movement_mode: MovementMode::Attach,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SavedRecordingEdits {
    pub options: RecordingAnalyzeOptions,
    pub ops: Vec<RecordedOp>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Raw {
    #[serde(flatten)]
    pub input: Atom,
    pub device: String,
    pub repeat: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecordingSession {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub schema_version: u32,
    pub project: Project,
    pub target: Target,
    pub environment: serde_json::Value,
    pub motion: bool,
    #[serde(default)]
    pub movement_mode: MovementMode,
    pub reason: String,
    pub duration_us: i64,
    pub raw: Vec<Raw>,
    pub truncated: Vec<String>,
}
pub fn mark_raw(atoms: Vec<Atom>) -> (Vec<Raw>, Vec<String>) {
    let mut held = std::collections::BTreeSet::new();
    let raw = atoms
        .into_iter()
        .map(|a| {
            let repeat = match a.op {
                Op::Down => !held.insert(a.code.clone()),
                Op::Up => {
                    held.remove(&a.code);
                    false
                }
                _ => false,
            };
            Raw {
                device: if vk(&a.code).is_some() {
                    "keyboard"
                } else {
                    "mouse"
                }
                .into(),
                repeat,
                input: a,
            }
        })
        .collect();
    (raw, held.into_iter().collect())
}
fn infer<'a>(map: &'a Keymap, code: &str, held: &HashSet<&str>) -> Option<(&'a str, usize)> {
    let mut candidate = None;
    let mut length = 0;
    for (action, chord) in &map.bindings {
        let Some((last, prefix)) = chord.split_last() else {
            continue;
        };
        let base = match action.as_str() {
            "charge" | "heavy_follow" => "heavy",
            "charge_light" | "alt_follow" => "light",
            "follow" => "skill",
            "switch_scroll" => "switch",
            _ => "",
        };
        if last != code
            || !prefix.iter().all(|k| held.contains(k.as_str()))
            || map.bindings.get(base) == Some(chord)
        {
            continue;
        }
        if chord.len() > length {
            length = chord.len();
            candidate = Some((action.as_str(), length));
        } else if chord.len() == length {
            candidate = None;
        }
    }
    candidate
}
fn role(action: &str) -> &str {
    match action {
        "light" => "轻击",
        "heavy" => "重击 / 蓄力",
        "charge" => "重击蓄力",
        "charge_light" => "轻击蓄力",
        "switch" => "易武技",
        "switch_scroll" => "滚轮切换",
        "bow" => "切换弓箭",
        "skill" => "武学技",
        "special" => "特殊技",
        "dodge" => "闪避 / 疾跑",
        "parry" | "parry_chord" => "卸势",
        "guard" => "防御",
        "move_forward" => "向前移动",
        "move_back" => "向后移动",
        "move_left" => "向左移动",
        "move_right" => "向右移动",
        "crouch" => "下蹲",
        "stroll" => "漫步 / 收起武器",
        "lock_target" => "锁敌",
        "jump" => "跳跃",
        "art1" => "奇术 1",
        "art2" => "奇术 2",
        "art3" => "奇术 3",
        "art4" => "奇术 4",
        "art5" => "奇术 5",
        "art6" => "奇术 6",
        "art7" => "奇术 7",
        "art8" => "奇术 8",
        _ => action,
    }
}

fn semantic(binding: Option<(&str, usize)>) -> Option<(&str, usize)> {
    binding.filter(|(action, _)| !matches!(*action, "follow" | "alt_follow" | "heavy_follow"))
}
#[derive(Clone, Copy, Serialize)]
pub struct WeaponTrace {
    pub before: usize,
    pub after: usize,
    pub switches: u64,
}
struct Context<'a> {
    weapon: WeaponTrace,
    binding: Option<(&'a str, usize)>,
}
fn contexts<'a>(s: &'a RecordingSession, keymap: &'a Keymap) -> impl Iterator<Item = Context<'a>> {
    let mut weapon = s.project.rotation.starting_weapon;
    let mut held = HashSet::new();
    let mut partial_scroll = 0;
    s.raw.iter().map(move |raw| {
        let input = &raw.input;
        let before = weapon;
        let binding = if !raw.repeat && matches!(input.op, Op::Down | Op::Wheel) {
            infer(keymap, &input.code, &held)
        } else {
            None
        };
        let mut switches = 0;
        if binding.is_some_and(|(action, _)| matches!(action, "switch" | "switch_scroll")) {
            if input.op == Op::Wheel {
                let scroll = partial_scroll + u64::from(input.value.unsigned_abs());
                switches = scroll / 120;
                partial_scroll = scroll % 120;
            } else {
                switches = 1;
            }
            weapon ^= (switches % 2) as usize;
        }
        match input.op {
            Op::Down => {
                held.insert(input.code.as_str());
            }
            Op::Up => {
                held.remove(input.code.as_str());
            }
            _ => (),
        }
        Context {
            weapon: WeaponTrace {
                before,
                after: weapon,
                switches,
            },
            binding,
        }
    })
}

pub fn weapon_trace(s: &RecordingSession, limit: usize) -> Vec<WeaponTrace> {
    let mut keymap = s.project.keymap.clone();
    keymap.fill_recording_bindings();
    contexts(s, &keymap)
        .take(limit)
        .map(|context| context.weapon)
        .collect()
}

pub fn source_recording(p: &Project) -> Option<&str> {
    let (id, _) = p
        .rotation
        .source
        .strip_prefix("录制 ")?
        .split_once("，范围 ")?;
    Some(id)
}

pub fn upgrade_axis(p: &mut Project, session: Option<&RecordingSession>) {
    if p.rotation.recorded_chords || source_recording(p).is_none() {
        return;
    }
    let mut map = session.map_or_else(|| p.keymap.clone(), |s| s.project.keymap.clone());
    map.fill_recording_bindings();
    let captured: HashMap<_, _> = session
        .into_iter()
        .flat_map(|s| {
            s.raw
                .iter()
                .zip(contexts(s, &map))
                .filter_map(|(raw, context)| {
                    let (action, _) = semantic(context.binding)?;
                    Some((raw.input.order, (action, &raw.input)))
                })
        })
        .collect();
    fn bind(
        nodes: &mut [Step],
        map: &Keymap,
        build: &BuildPreset,
        captured: &HashMap<u64, (&str, &Atom)>,
        current: &mut Keymap,
    ) {
        for n in nodes {
            bind(&mut n.body, map, build, captured, current);
            if n.kind != Kind::Combo || n.literal_input || !n.recorded_chord.is_empty() {
                continue;
            }
            let Some((first, _)) = n.recorded_trigger() else {
                continue;
            };
            let label = n.label.strip_suffix("（补松开）").unwrap_or(&n.label);
            let matching = |action: &str| {
                label == role(action)
                    || build
                        .labels
                        .iter()
                        .any(|labels| labels.get(action).is_some_and(|name| name == label))
                    || (matches!(action, "switch" | "switch_scroll")
                        && label
                            .strip_prefix(role(action))
                            .is_some_and(|tail| tail.starts_with(" → ")))
            };
            let action = captured
                .get(&first.order)
                .filter(|(_, raw)| {
                    raw.op == first.op && raw.code == first.code && raw.value == first.value
                })
                .map(|(action, _)| *action)
                .or_else(|| {
                    // Exchanged axes may not include the original recording.
                    let mut candidates = map.bindings.iter().filter(|(action, chord)| {
                        semantic(Some((action, chord.len()))).is_some()
                            && chord.last() == Some(&first.code)
                            && matching(action)
                    });
                    let (action, _) = candidates.next()?;
                    candidates.next().is_none().then_some(action.as_str())
                });
            if let Some(action) = action {
                n.action = action.into();
                n.recorded_chord = map.bindings[action].clone();
                current
                    .bindings
                    .entry(action.into())
                    .or_insert_with(|| n.recorded_chord.clone());
            }
        }
    }
    bind(
        &mut p.rotation.nodes,
        &map,
        &p.build,
        &captured,
        &mut p.keymap,
    );
    p.keymap.fill_recording_bindings();
    p.rotation.recorded_chords = true;
}

pub fn convert(s: &RecordingSession, from: i64, to: i64) -> Result<Project> {
    if from < 0 || to < from || to > s.duration_us || to > MAX_US {
        return Err("裁剪范围超出录制时长".into());
    }
    let mut nodes = vec![];
    let mut active: HashMap<String, usize> = HashMap::new();
    let mut starting_weapon = s.project.rotation.starting_weapon;
    let mut last_order = 0;
    let mut keymap = s.project.keymap.clone();
    keymap.fill_recording_bindings();
    for (r, context) in s.raw.iter().zip(contexts(s, &keymap)) {
        let a = &r.input;
        if a.at_us > to {
            break;
        }
        let weapon = context.weapon;
        if a.at_us < from {
            starting_weapon = weapon.after;
        }
        if r.repeat {
            continue;
        }
        last_order = last_order.max(a.order);
        let time = (a.at_us - from).max(0);
        let semantic = semantic(context.binding);
        let label = semantic.map(|(action, _)| {
            if weapon.switches > 0 {
                let name = if a.op == Op::Wheel {
                    "滚轮切换"
                } else {
                    role(action)
                };
                return format!("{} → {}", name, s.project.build.weapons[weapon.after]);
            }
            s.project.build.labels[weapon.before]
                .get(action)
                .filter(|name| !name.is_empty())
                .cloned()
                .unwrap_or_else(|| role(action).into())
        });
        match a.op {
            Op::Down => {
                if a.at_us < from && weapon.switches > 0 {
                    continue;
                }
                let mut node = Step::new(
                    Kind::Combo,
                    label.unwrap_or_else(|| format!("输入 {}", a.code)),
                    time,
                    0,
                );
                if let Some((action, length)) = semantic {
                    if length == 1 {
                        node.kind = Kind::Action;
                    }
                    node.action = action.into();
                }
                if semantic.is_some_and(|(action, _)| {
                    matches!(
                        action,
                        "light" | "heavy" | "charge" | "charge_light" | "skill" | "special"
                    )
                }) {
                    node.weapon = Some(weapon.before);
                }
                node.down_order = a.order;
                let mut first = a.clone();
                first.at_us = 0;
                first.repaired = a.at_us < from;
                node.atoms.push(first);
                active.insert(a.code.clone(), nodes.len());
                nodes.push(node);
            }
            Op::Up => {
                if let Some(index) = active.remove(&a.code) {
                    let n = &mut nodes[index];
                    if a.at_us < from {
                        n.label.clear();
                        continue;
                    }
                    n.duration_us = time - n.start_us;
                    n.up_order = a.order;
                    let mut up = a.clone();
                    up.at_us = n.duration_us;
                    n.atoms.push(up);
                }
            }
            Op::Wheel | Op::Move => {
                if a.at_us < from {
                    continue;
                }
                let mut atom = a.clone();
                atom.at_us = 0;
                if a.op == Op::Move {
                    if let Some(last) = nodes.last_mut().filter(|last| {
                        last.atoms.first().is_some_and(|first| first.op == Op::Move)
                            && last.atoms.len() < 128
                            && time - last.start_us - last.duration_us <= 80_000
                    }) {
                        last.duration_us = time - last.start_us;
                        atom.at_us = last.duration_us;
                        last.atoms.push(atom);
                        continue;
                    }
                }
                let mut n = Step::new(
                    Kind::Combo,
                    label.unwrap_or_else(|| {
                        if a.op == Op::Wheel {
                            "滚轮"
                        } else {
                            "鼠标位移"
                        }
                        .into()
                    }),
                    time,
                    0,
                );
                if let Some((action, _)) = semantic {
                    n.action = action.into();
                }
                n.atoms.push(atom);
                nodes.push(n);
            }
        }
    }
    let mut unfinished: Vec<_> = active.into_iter().collect();
    unfinished.sort_by_key(|(_, idx)| *idx);
    for (key, index) in unfinished.into_iter().rev() {
        let n = &mut nodes[index];
        n.kind = Kind::Combo;
        n.duration_us = to - from - n.start_us;
        last_order += 1;
        let mut up = Atom::key(n.duration_us, last_order, Op::Up, &key);
        up.repaired = true;
        n.atoms.push(up);
        n.label.push_str("（补松开）");
    }
    nodes.retain(|n| !n.label.is_empty());
    for n in &mut nodes {
        if n.kind == Kind::Action && n.atoms.iter().any(|a| a.repaired) {
            n.kind = Kind::Combo;
        }
        if n.kind == Kind::Action {
            n.atoms.clear();
        } else if let Some(chord) = keymap.bindings.get(&n.action) {
            n.recorded_chord = chord.clone();
        }
    }
    nodes.insert(0, Step::new(Kind::Start, "开始", 0, 0));
    nodes.push(Step::new(Kind::End, "结束", to - from, 0));
    link(&mut nodes);
    let mut p = s.project.clone();
    p.keymap = keymap;
    p.id = id();
    p.name = format!("{} · 录制轴", s.name);
    p.created_at = now();
    p.updated_at = p.created_at.clone();
    p.rotation.name = p.name.clone();
    p.rotation.starting_weapon = starting_weapon;
    p.rotation.nodes = nodes;
    p.rotation.groups.clear();
    p.rotation.layout = Layout::default();
    p.rotation.recorded_chords = true;
    p.rotation.source = format!("录制 {}，范围 {}–{} µs", s.id, from, to);
    p.rotation.calibration.clear();
    compile(&p)?;
    Ok(p)
}

fn is_move_action(action: &str) -> bool {
    matches!(
        action,
        "move_forward" | "move_back" | "move_left" | "move_right"
    )
}

fn resolve_direction(held_dirs: &[String]) -> Vec<String> {
    let pick_axis = |pos: &str, neg: &str| -> Option<String> {
        let p = held_dirs.iter().rposition(|d| d == pos);
        let n = held_dirs.iter().rposition(|d| d == neg);
        match (p, n) {
            (Some(pi), Some(ni)) => Some(if pi > ni { pos } else { neg }.to_string()),
            (Some(_), None) => Some(pos.to_string()),
            (None, Some(_)) => Some(neg.to_string()),
            (None, None) => None,
        }
    };
    let mut out = Vec::with_capacity(2);
    if let Some(v) = pick_axis("move_forward", "move_back") {
        out.push(v);
    }
    if let Some(h) = pick_axis("move_left", "move_right") {
        out.push(h);
    }
    out
}

fn action_label(
    project: &Project,
    action: &str,
    weapon_before: usize,
    weapon_after: usize,
    switches: u64,
    is_wheel: bool,
) -> String {
    if switches > 0 {
        let name = if is_wheel {
            "滚轮切换"
        } else {
            role(action)
        };
        return format!("{} → {}", name, project.build.weapons[weapon_after]);
    }
    project.build.labels[weapon_before]
        .get(action)
        .filter(|name| !name.is_empty())
        .cloned()
        .unwrap_or_else(|| role(action).into())
}

pub fn analyze_recording(
    s: &RecordingSession,
    opts: &RecordingAnalyzeOptions,
) -> Vec<RecordedOp> {
    let mut keymap = s.project.keymap.clone();
    keymap.fill_recording_bindings();

    let move_actions = ["move_forward", "move_back", "move_left", "move_right"];
    let mut held_dirs: Vec<String> = vec![];
    let mut ops: Vec<RecordedOp> = vec![];
    let mut active: HashMap<String, usize> = HashMap::new();
    let mut op_weapons: Vec<(usize, u64)> = vec![];

    for (r, context) in s.raw.iter().zip(contexts(s, &keymap)) {
        let a = &r.input;
        if r.repeat {
            continue;
        }
        // Track held directional actions for Attach mode
        match a.op {
            Op::Down => {
                for dir in move_actions {
                    if keymap
                        .bindings
                        .get(dir)
                        .is_some_and(|chord| chord.last() == Some(&a.code))
                        && !held_dirs.iter().any(|d| d == dir)
                    {
                        held_dirs.push(dir.to_string());
                    }
                }
            }
            Op::Up => {
                held_dirs.retain(|dir| {
                    !keymap
                        .bindings
                        .get(dir)
                        .is_some_and(|chord| chord.contains(&a.code))
                });
            }
            _ => (),
        }

        let weapon = context.weapon;
        let sem = semantic(context.binding);
        if sem.is_some_and(|(action, _)| is_move_action(action))
            && opts.movement_mode != MovementMode::Full
        {
            continue;
        }

        match a.op {
            Op::Down => {
                let (kind, action, label) = if let Some((act, length)) = sem {
                    let lbl = action_label(
                        &s.project,
                        act,
                        weapon.before,
                        weapon.after,
                        weapon.switches,
                        false,
                    );
                    (
                        if length == 1 {
                            Kind::Action
                        } else {
                            Kind::Combo
                        },
                        act.to_string(),
                        lbl,
                    )
                } else {
                    (Kind::Combo, String::new(), format!("输入 {}", a.code))
                };
                let op_weapon = sem
                    .is_some_and(|(action, _)| {
                        matches!(
                            action,
                            "light" | "heavy" | "charge" | "charge_light" | "skill" | "special"
                        )
                    })
                    .then_some(weapon.before);
                let direction = if opts.movement_mode == MovementMode::Attach
                    && !is_move_action(&action)
                    && !action.is_empty()
                {
                    resolve_direction(&held_dirs)
                } else {
                    vec![]
                };
                let mut first = a.clone();
                first.at_us = 0;
                let recorded_chord = keymap.bindings.get(&action).cloned().unwrap_or_default();
                let op = RecordedOp {
                    id: id(),
                    enabled: true,
                    kind,
                    action,
                    label,
                    weapon: op_weapon,
                    start_us: a.at_us,
                    duration_us: 0,
                    direction,
                    dir_lead_us: None,
                    rapid_tap: None,
                    atoms: vec![first],
                    recorded_chord,
                    down_order: a.order,
                    up_order: 0,
                    repaired: false,
                    mash_burst: vec![],
                    selected_tap: 0,
                };
                active.insert(a.code.clone(), ops.len());
                op_weapons.push((weapon.before, weapon.switches));
                ops.push(op);
            }
            Op::Up => {
                if let Some(idx) = active.remove(&a.code) {
                    let op = &mut ops[idx];
                    op.duration_us = (a.at_us - op.start_us).max(0);
                    op.up_order = a.order;
                    let mut up = a.clone();
                    up.at_us = op.duration_us;
                    op.atoms.push(up);
                }
            }
            Op::Wheel | Op::Move => {
                let mut atom = a.clone();
                atom.at_us = 0;
                if a.op == Op::Move {
                    if let Some(last) = ops.last_mut().filter(|last| {
                        last.atoms.first().is_some_and(|first| first.op == Op::Move)
                            && last.atoms.len() < 128
                            && a.at_us - last.start_us - last.duration_us <= 80_000
                    }) {
                        last.duration_us = (a.at_us - last.start_us).max(0);
                        atom.at_us = last.duration_us;
                        last.atoms.push(atom);
                        continue;
                    }
                }
                let (action, label) = if let Some((act, _)) = sem {
                    (
                        act.to_string(),
                        action_label(
                            &s.project,
                            act,
                            weapon.before,
                            weapon.after,
                            weapon.switches,
                            a.op == Op::Wheel,
                        ),
                    )
                } else {
                    (
                        String::new(),
                        if a.op == Op::Wheel {
                            "滚轮"
                        } else {
                            "鼠标位移"
                        }
                        .to_string(),
                    )
                };
                let recorded_chord = keymap.bindings.get(&action).cloned().unwrap_or_default();
                op_weapons.push((weapon.before, weapon.switches));
                ops.push(RecordedOp {
                    id: id(),
                    enabled: true,
                    kind: Kind::Combo,
                    action,
                    label,
                    weapon: None,
                    start_us: a.at_us,
                    duration_us: 0,
                    direction: vec![],
                    dir_lead_us: None,
                    rapid_tap: None,
                    atoms: vec![atom],
                    recorded_chord,
                    down_order: a.order,
                    up_order: a.order,
                    repaired: false,
                    mash_burst: vec![],
                    selected_tap: 0,
                });
            }
        }
    }

    // Complete truncated holds at recording end
    let mut unfinished: Vec<_> = active.into_iter().collect();
    unfinished.sort_by_key(|(_, idx)| *idx);
    let mut last_order = s.raw.iter().map(|r| r.input.order).max().unwrap_or(0);
    for (key, idx) in unfinished {
        let op = &mut ops[idx];
        op.duration_us = (s.duration_us - op.start_us).max(0);
        last_order += 1;
        op.up_order = last_order;
        let mut up = Atom::key(op.duration_us, last_order, Op::Up, &key);
        up.repaired = true;
        op.atoms.push(up);
        op.repaired = true;
    }

    // Charge recognition upgrade (when heavy/charge or light/charge_light share a binding)
    for (idx, op) in ops.iter_mut().enumerate() {
        let (w_before, switches) = op_weapons[idx];
        if switches > 0 || op.duration_us < opts.charge_threshold_us {
            continue;
        }
        let upgrade = match op.action.as_str() {
            "heavy"
                if keymap.bindings.get("charge").is_some()
                    && keymap.bindings.get("charge") == keymap.bindings.get("heavy") =>
            {
                Some("charge")
            }
            "light"
                if keymap.bindings.get("charge_light").is_some()
                    && keymap.bindings.get("charge_light") == keymap.bindings.get("light") =>
            {
                Some("charge_light")
            }
            _ => None,
        };
        if let Some(target_action) = upgrade {
            op.action = target_action.to_string();
            op.label = action_label(&s.project, target_action, w_before, w_before, 0, false);
            op.recorded_chord = keymap
                .bindings
                .get(target_action)
                .cloned()
                .unwrap_or_default();
        }
    }

    // Absorb standalone modifier holds that only served as chord prefixes (e.g. Ctrl held for Ctrl+1..4)
    let chord_ops: Vec<(Vec<String>, i64, u64)> = ops
        .iter()
        .filter(|op| !op.action.is_empty() && op.recorded_chord.len() > 1)
        .map(|op| {
            (
                op.recorded_chord[..op.recorded_chord.len() - 1].to_vec(),
                op.start_us,
                op.down_order,
            )
        })
        .collect();
    if !chord_ops.is_empty() {
        let mut prefix_indices = HashSet::new();
        for (idx, op) in ops.iter().enumerate() {
            if !op.action.is_empty() {
                continue;
            }
            let Some(first) = op.atoms.first().filter(|a| a.op == Op::Down) else {
                continue;
            };
            let p_start = (op.start_us, op.down_order);
            let p_end = (op.start_us + op.duration_us, op.up_order);
            let used_as_prefix = chord_ops.iter().any(|(prefixes, c_start, c_ord)| {
                prefixes.iter().any(|code| code == &first.code)
                    && p_start <= (*c_start, *c_ord)
                    && (*c_start, *c_ord) <= p_end
            });
            if used_as_prefix {
                prefix_indices.insert(idx);
            }
        }
        if !prefix_indices.is_empty() {
            let mut idx = 0usize;
            ops.retain(|_| {
                let keep = !prefix_indices.contains(&idx);
                idx += 1;
                keep
            });
            for op in &mut ops {
                if !op.action.is_empty()
                    && op.recorded_chord.len() > 1
                    && !op.repaired
                    && op.atoms.first().is_some_and(|a| a.op == Op::Down)
                    && keymap.bindings.get(&op.action) == Some(&op.recorded_chord)
                {
                    op.kind = Kind::Action;
                }
            }
        }
    }

    // Second pass: collapse rapid mash taps of the same skill within mash_window_us
    let mut collapsed: Vec<RecordedOp> = Vec::with_capacity(ops.len());
    for op in ops {
        let can_collapse = opts.mash_window_us > 0
            && !op.action.is_empty()
            && !is_move_action(&op.action)
            && !matches!(
                op.action.as_str(),
                "switch" | "switch_scroll" | "charge" | "charge_light"
            )
            && (op.action != "light" || opts.merge_light)
            && op.duration_us < opts.charge_threshold_us
            && op.atoms.first().is_some_and(|a| a.op == Op::Down);

        let merged = if can_collapse {
            collapsed.last_mut().filter(|prev| {
                if prev.action != op.action || prev.weapon != op.weapon {
                    return false;
                }
                if !prev.atoms.first().is_some_and(|a| a.op == Op::Down) {
                    return false;
                }
                let prev_end = prev
                    .mash_burst
                    .last()
                    .map_or(prev.start_us + prev.duration_us, |c| {
                        c.start_us + c.duration_us
                    });
                let prev_dur = prev
                    .mash_burst
                    .last()
                    .map_or(prev.duration_us, |c| c.duration_us);
                prev_dur < opts.charge_threshold_us
                    && op.start_us >= prev_end
                    && op.start_us - prev_end <= opts.mash_window_us
            })
        } else {
            None
        };

        if let Some(prev) = merged {
            if prev.mash_burst.is_empty() {
                prev.mash_burst.push(MashCandidate {
                    start_us: prev.start_us,
                    duration_us: prev.duration_us,
                    down_order: prev.down_order,
                    up_order: prev.up_order,
                    repaired: prev.repaired,
                    direction: prev.direction.clone(),
                });
            }
            prev.mash_burst.push(MashCandidate {
                start_us: op.start_us,
                duration_us: op.duration_us,
                down_order: op.down_order,
                up_order: op.up_order,
                repaired: op.repaired,
                direction: op.direction.clone(),
            });
            prev.selected_tap = match opts.mash_keep {
                MashKeep::First => 0,
                MashKeep::Last => prev.mash_burst.len() - 1,
            };
            let chosen = &prev.mash_burst[prev.selected_tap];
            prev.start_us = chosen.start_us;
            prev.duration_us = chosen.duration_us;
            prev.down_order = chosen.down_order;
            prev.up_order = chosen.up_order;
            prev.repaired = chosen.repaired;
            prev.direction = chosen.direction.clone();
            if let Some(up) = prev.atoms.last_mut().filter(|a| a.op == Op::Up) {
                up.at_us = chosen.duration_us;
                up.repaired = chosen.repaired;
            }
        } else {
            collapsed.push(op);
        }
    }

    collapsed
}

pub fn convert_with_ops(
    s: &RecordingSession,
    ops: &[RecordedOp],
    from: i64,
    to: i64,
) -> Result<Project> {
    if from < 0 || to < from || to > s.duration_us || to > MAX_US {
        return Err("裁剪范围超出录制时长".into());
    }
    let mut keymap = s.project.keymap.clone();
    keymap.fill_recording_bindings();

    let traces = weapon_trace(s, s.raw.len());
    let mut starting_weapon = s.project.rotation.starting_weapon;
    for (r, tr) in s.raw.iter().zip(&traces) {
        if r.input.at_us < from {
            starting_weapon = tr.after;
        } else {
            break;
        }
    }

    let mut selected: Vec<RecordedOp> = ops
        .iter()
        .filter(|op| op.enabled)
        .filter(|op| {
            let op_end = op.start_us + op.duration_us;
            op.start_us <= to && op_end >= from
        })
        .cloned()
        .collect();
    selected.sort_by_key(|op| (op.start_us, op.down_order));

    let span = to - from;
    let mut nodes: Vec<Step> = vec![];
    for op in selected {
        let clipped_start = op.start_us.max(from);
        let clipped_end = (op.start_us + op.duration_us).min(to);
        let rel_start = clipped_start - from;
        let rel_dur = (clipped_end - clipped_start).max(0);
        let was_clipped_head = op.start_us < from;
        let was_clipped_tail = op.start_us + op.duration_us > to;
        let repaired = op.repaired || was_clipped_head || was_clipped_tail;

        let mut step = Step::new(op.kind, op.label.clone(), rel_start, rel_dur);
        step.action = op.action.clone();
        step.weapon = op.weapon;
        step.direction = if valid_direction(&op.direction) {
            op.direction.clone()
        } else {
            vec![]
        };
        step.dir_lead_us = op.dir_lead_us;
        step.rapid_tap = op.rapid_tap.filter(valid_rapid_tap);
        step.down_order = 0;
        step.up_order = 0;

        if step.kind == Kind::Action && !step.action.is_empty() && keymap.bindings.contains_key(&step.action)
        {
            if keymap
                .bindings
                .get(&step.action)
                .and_then(|chord| chord.last())
                .is_some_and(|code| wheel(code))
            {
                step.rapid_tap = None;
            }
            // Keep editable Action node
            if repaired && !step.label.ends_with("（补松开）") && was_clipped_tail {
                step.label.push_str("（补松开）");
            }
        } else {
            step.kind = Kind::Combo;
            if !step.action.is_empty() {
                step.recorded_chord = if !op.recorded_chord.is_empty() {
                    op.recorded_chord.clone()
                } else {
                    keymap.bindings.get(&step.action).cloned().unwrap_or_default()
                };
            }
            if op.atoms.is_empty() {
                let chord = keymap
                    .bindings
                    .get(&step.action)
                    .cloned()
                    .unwrap_or_else(|| vec!["K69".into()]);
                let code = chord.last().cloned().unwrap_or_else(|| "K69".into());
                if wheel(&code) {
                    let mut w = Atom::key(0, 0, Op::Wheel, &code);
                    w.value = if matches!(code.as_str(), "WheelUp" | "WheelRight") {
                        120
                    } else {
                        -120
                    };
                    step.duration_us = 0;
                    step.atoms = vec![w];
                } else {
                    let mut d = Atom::key(0, 0, Op::Down, &code);
                    d.repaired = was_clipped_head;
                    let mut u = Atom::key(rel_dur, 1, Op::Up, &code);
                    u.repaired = repaired;
                    step.atoms = vec![d, u];
                }
            } else {
                let shift = clipped_start - op.start_us;
                let mut atoms: Vec<Atom> = op
                    .atoms
                    .iter()
                    .filter_map(|a| {
                        let new_at = a.at_us - shift;
                        if new_at < 0 || new_at > rel_dur {
                            return None;
                        }
                        let mut c = a.clone();
                        c.at_us = new_at;
                        Some(c)
                    })
                    .collect();
                if atoms.is_empty() {
                    if let Some(first) = op.atoms.first() {
                        if first.op == Op::Down {
                            let mut d = first.clone();
                            d.at_us = 0;
                            d.repaired = true;
                            let mut u = Atom::key(rel_dur, d.order + 1, Op::Up, &first.code);
                            u.repaired = true;
                            atoms = vec![d, u];
                        }
                    }
                } else {
                    if atoms.iter().map(|a| a.at_us).min() != Some(0) {
                        if let Some(first) = atoms.first_mut() {
                            first.at_us = 0;
                            first.repaired = true;
                        }
                    }
                    if atoms.iter().map(|a| a.at_us).max() != Some(rel_dur) {
                        if let Some(last) = atoms.last_mut() {
                            if last.op == Op::Up {
                                last.at_us = rel_dur;
                                last.repaired = true;
                            } else {
                                step.duration_us = atoms.iter().map(|a| a.at_us).max().unwrap_or(0);
                            }
                        }
                    }
                }
                step.atoms = atoms;
            }
            if step.literal_input
                || step
                    .recorded_trigger()
                    .is_none_or(|(a, _)| a.op != Op::Down)
                || (!step.action.is_empty()
                    && keymap
                        .bindings
                        .get(&step.action)
                        .and_then(|chord| chord.last())
                        .is_some_and(|code| wheel(code)))
            {
                step.rapid_tap = None;
            }
        }
        nodes.push(step);
    }

    // Prevent same-key overlap from manual edits by clamping earlier hold duration
    let step_keys = |step: &Step| -> Vec<String> {
        if step.kind == Kind::Action {
            keymap.bindings.get(&step.action).cloned().unwrap_or_default()
        } else if !step.recorded_chord.is_empty() {
            keymap
                .bindings
                .get(&step.action)
                .cloned()
                .unwrap_or_else(|| step.recorded_chord.clone())
        } else {
            step.atoms
                .iter()
                .filter(|a| matches!(a.op, Op::Down | Op::Up))
                .map(|a| a.code.clone())
                .collect()
        }
    };
    for i in 0..nodes.len() {
        let keys_i = step_keys(&nodes[i]);
        if keys_i.is_empty() {
            continue;
        }
        let end_i = nodes[i].start_us + nodes[i].duration_us;
        for j in (i + 1)..nodes.len() {
            if nodes[j].start_us >= end_i {
                break;
            }
            let keys_j = step_keys(&nodes[j]);
            if keys_i.iter().any(|k| keys_j.contains(k)) {
                let clamped = (nodes[j].start_us - nodes[i].start_us).max(0);
                nodes[i].duration_us = clamped;
                if nodes[i].kind == Kind::Combo {
                    for a in &mut nodes[i].atoms {
                        if a.at_us > clamped {
                            a.at_us = clamped;
                            a.repaired = true;
                        }
                    }
                    nodes[i].duration_us = nodes[i]
                        .atoms
                        .iter()
                        .map(|a| a.at_us)
                        .max()
                        .unwrap_or(clamped);
                }
                break;
            }
        }
    }

    let mut seq_order: u64 = 1;
    for n in &mut nodes {
        if n.kind == Kind::Action {
            n.down_order = seq_order;
            seq_order += 1;
            n.up_order = seq_order;
            seq_order += 1;
        } else if n.kind == Kind::Combo {
            n.atoms.sort_by_key(|a| (a.at_us, a.order));
            for a in &mut n.atoms {
                a.order = seq_order;
                seq_order += 1;
            }
        }
    }

    let max_end = nodes
        .iter()
        .map(|n| n.start_us + n.duration_us)
        .max()
        .unwrap_or(0)
        .max(span);
    nodes.insert(0, Step::new(Kind::Start, "开始", 0, 0));
    nodes.push(Step::new(Kind::End, "结束", max_end, 0));
    link(&mut nodes);

    let mut p = s.project.clone();
    p.keymap = keymap;
    p.id = id();
    p.name = format!("{} · 精修轴", s.name);
    p.created_at = now();
    p.updated_at = p.created_at.clone();
    p.rotation.name = p.name.clone();
    p.rotation.starting_weapon = starting_weapon;
    p.rotation.nodes = nodes;
    p.rotation.groups.clear();
    p.rotation.layout = Layout::default();
    p.rotation.recorded_chords = true;
    p.rotation.source = format!("录制 {}，范围 {}–{} µs", s.id, from, to);
    p.rotation.calibration.clear();
    compile(&p)?;
    Ok(p)
}
