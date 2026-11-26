use crate::{model::*, native::Target};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
fn infer<'a>(
    map: &'a Keymap,
    code: &str,
    active: &HashMap<String, usize>,
) -> Option<(&'a str, usize)> {
    let mut candidate = None;
    let mut length = 0;
    for (action, chord) in &map.bindings {
        let Some((last, prefix)) = chord.split_last() else {
            continue;
        };
        if last != code || !prefix.iter().all(|k| active.contains_key(k)) {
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
        "heavy" => "重击",
        "charge" => "重击蓄力",
        "charge_light" => "轻击蓄力",
        "switch" => "切换武器",
        "skill" => "武学技",
        "special" => "特殊技",
        "dodge" => "闪避",
        "parry" => "卸势",
        "jump" => "跳跃",
        "art1" => "奇术 1",
        "art2" => "奇术 2",
        "art3" => "奇术 3",
        "art4" => "奇术 4",
        _ => action,
    }
}
pub fn convert(s: &RecordingSession, from: i64, to: i64) -> Result<Project> {
    if from < 0 || to < from || to > s.duration_us || to > MAX_US {
        return Err("裁剪范围超出录制时长".into());
    }
    let mut nodes = vec![];
    let mut active: HashMap<String, usize> = HashMap::new();
    let mut weapon = s.project.rotation.starting_weapon;
    let mut last_order = 0;
    for r in &s.raw {
        let a = &r.input;
        if a.at_us > to {
            break;
        }
        if r.repeat {
            continue;
        }
        last_order = last_order.max(a.order);
        let time = (a.at_us - from).max(0);
        let candidate = if matches!(a.op, Op::Down | Op::Wheel) {
            infer(&s.project.keymap, &a.code, &active)
        } else {
            None
        };
        let semantic = candidate
            .filter(|(action, _)| !matches!(*action, "follow" | "alt_follow" | "heavy_follow"));
        let label = semantic.map(|(action, _)| {
            s.project.build.labels[weapon]
                .get(action)
                .filter(|name| !name.is_empty())
                .cloned()
                .unwrap_or_else(|| role(action).into())
        });
        if candidate.is_some_and(|(action, _)| action == "switch") {
            weapon = 1 - weapon;
        }
        match a.op {
            Op::Down => {
                let mut node = Step::new(
                    Kind::Combo,
                    label.unwrap_or_else(|| format!("输入 {}", a.code)),
                    time,
                    0,
                );
                if let Some((action, 1)) = semantic {
                    node.kind = Kind::Action;
                    node.action = action.into();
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
                let mut atom = a.clone();
                atom.at_us = 0;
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
        n.action.clear();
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
            n.action.clear();
        }
        if n.kind == Kind::Action {
            n.atoms.clear();
        }
    }
    nodes.insert(0, Step::new(Kind::Start, "开始", 0, 0));
    nodes.push(Step::new(Kind::End, "结束", to - from, 0));
    link(&mut nodes);
    let mut p = s.project.clone();
    p.id = id();
    p.name = format!("{} · 录制轴", s.name);
    p.created_at = now();
    p.updated_at = p.created_at.clone();
    p.rotation.name = p.name.clone();
    p.rotation.nodes = nodes;
    p.rotation.layout = Layout::default();
    p.rotation.source = format!("录制 {}，范围 {}–{} µs", s.id, from, to);
    p.rotation.calibration = "手打录制，技能效果待核对".into();
    compile(&p)?;
    Ok(p)
}
