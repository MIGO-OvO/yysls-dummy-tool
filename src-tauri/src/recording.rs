use crate::{model::*, native::Target};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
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
    p.rotation.layout = Layout::default();
    p.rotation.recorded_chords = true;
    p.rotation.source = format!("录制 {}，范围 {}–{} µs", s.id, from, to);
    p.rotation.calibration = "手打录制，技能效果待核对".into();
    compile(&p)?;
    Ok(p)
}
