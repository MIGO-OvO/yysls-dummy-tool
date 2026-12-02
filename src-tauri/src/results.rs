use crate::{engine::Report, model::*, native::Target};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Protocol {
    pub duration_us: i64,
    pub tolerance_us: i64,
    pub dummy: String,
    pub resources: String,
    pub buffs: String,
    pub origin: String,
    pub preparation: String,
    pub tails: String,
}
impl Protocol {
    pub fn validate(&self) -> Result<()> {
        if !(1_000..=MAX_US).contains(&self.duration_us)
            || !(0..=MAX_US).contains(&self.tolerance_us)
            || [
                &self.dummy,
                &self.resources,
                &self.buffs,
                &self.origin,
                &self.preparation,
                &self.tails,
            ]
            .iter()
            .any(|v| v.trim().is_empty())
        {
            return Err("请填写完整的测试口径与时间".into());
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Graduation {
    pub percent: f64,
    pub method: String,
    pub version: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Gear {
    pub name: String,
    pub stats: String,
    pub arts: String,
    pub graduation: Option<Graduation>,
}
impl Gear {
    pub fn validate(&self) -> Result<()> {
        if self.name.trim().is_empty() {
            return Err("请填写装备方案名称".into());
        }
        if let Some(g) = &self.graduation {
            if !g.percent.is_finite()
                || g.percent < 0.
                || g.method.trim().is_empty()
                || g.version.trim().is_empty()
            {
                return Err("毕业率需要百分比、口径和版本".into());
            }
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Benchmark {
    pub dps: f64,
    pub source: String,
}
impl Benchmark {
    pub fn validate(&self) -> Result<()> {
        if !self.dps.is_finite() || self.dps <= 0. || self.source.trim().is_empty() {
            return Err("基准 DPS 与来源均为必填".into());
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Variant {
    pub project: Project,
    pub gear: Gear,
    pub baseline: Option<Benchmark>,
}
impl Variant {
    pub fn validate(&self) -> Result<()> {
        self.gear.validate()?;
        if let Some(b) = &self.baseline {
            b.validate()?;
        }
        compile(&self.project)?;
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub name: String,
    pub schema_version: u32,
    pub created_at: String,
    pub updated_at: String,
    pub a: Variant,
    pub b: Option<Variant>,
    pub protocol: Protocol,
    pub rounds: u32,
    pub interval_ms: u64,
}
impl Task {
    pub fn validate(&self) -> Result<()> {
        if self.schema_version != 1
            || self.id.is_empty()
            || self.name.trim().is_empty()
            || !(1..=40).contains(&self.rounds)
            || self.interval_ms > 1_800_000
        {
            return Err("任务名称、轮数或轮间等待无效".into());
        }
        self.protocol.validate()?;
        self.a.validate()?;
        if let Some(b) = &self.b {
            b.validate()?;
            if self.a.project.build.id == b.project.build.id {
                let fixed = |v: &Variant| {
                    serde_json::json!({
                        "plan":compile(&v.project).ok(),"weapons":v.project.build.weapons,"labels":v.project.build.labels,
                        "keymap":v.project.keymap.bindings,"starting_weapon":v.project.rotation.starting_weapon,"arts":v.gear.arts
                    })
                };
                if fixed(&self.a) != fixed(b) {
                    return Err("同流派装备 A/B 需使用相同武学、心法、键位与执行轴".into());
                }
            }
        }
        for v in std::iter::once(&self.a).chain(self.b.as_ref()) {
            if compile(&v.project)?.duration_us > self.protocol.duration_us {
                return Err("测试时长短于轴的结束时刻".into());
            }
        }
        Ok(())
    }
    pub fn total(&self) -> u32 {
        self.rounds * if self.b.is_some() { 2 } else { 1 }
    }
    pub fn variant(&self, i: u32) -> (&'static str, &Variant) {
        match &self.b {
            Some(b) if i % 2 == 1 => ("B", b),
            _ => ("A", &self.a),
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SkillBreakdown {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
    pub damage: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share_pct: Option<f64>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct HitComposition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crit_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub affinity_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abrasion_pct: Option<f64>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OcrRead {
    pub text: String,
    pub engine_language: String,
    pub region: crate::screenshot::Region,
    pub damage: Option<f64>,
    pub dps: Option<f64>,
    pub duration_us: Option<i64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skills: Vec<SkillBreakdown>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composition: Option<HitComposition>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Settlement {
    pub damage: Option<f64>,
    pub dps: Option<f64>,
    pub duration_us: Option<i64>,
    pub timing_note: String,
    pub image_id: Option<String>,
    pub ocr: Option<OcrRead>,
    pub observation: String,
    pub exclusion: String,
    pub include_outside_tolerance: bool,
}
impl Settlement {
    pub fn validate(&self) -> Result<()> {
        if [self.damage, self.dps]
            .into_iter()
            .flatten()
            .any(|n| !n.is_finite() || n < 0.)
            || self.duration_us.is_some_and(|t| !(1..=MAX_US).contains(&t))
            || (self.exclusion.trim().is_empty()
                && (self.damage.is_none() || self.dps.is_none() || self.duration_us.is_none()))
        {
            return Err("伤害、DPS 和结算时长无效".into());
        }
        if self.include_outside_tolerance && self.timing_note.trim().is_empty() {
            return Err("请说明复核后的纳入原因".into());
        }
        if self.ocr.is_some() && self.image_id.is_none() {
            return Err("OCR 记录需要对应原图".into());
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueMarker {
    pub id: String,
    pub at_us: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_id: Option<String>,
    #[serde(default)]
    pub step_index: usize,
    #[serde(default)]
    pub step_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_start_us: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_end_us: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_step_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_step_label: Option<String>,
    #[serde(default)]
    pub note: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TestRun {
    pub id: String,
    pub schema_version: u32,
    pub created_at: String,
    pub updated_at: String,
    pub task_id: Option<String>,
    pub round: u32,
    pub group: String,
    pub target: Target,
    pub snapshot: Variant,
    pub protocol: Protocol,
    pub plan: Plan,
    pub report: Report,
    pub settlement: Option<Settlement>,
    #[serde(default)]
    pub markers: Vec<IssueMarker>,
}
fn is_standard_dummy_window(settlement_us: i64, protocol_us: i64, tolerance_us: i64) -> bool {
    const STANDARD_WINDOWS_US: [i64; 6] = [
        30_000_000,
        60_000_000,
        90_000_000,
        120_000_000,
        180_000_000,
        300_000_000,
    ];
    STANDARD_WINDOWS_US.iter().any(|&w| {
        (settlement_us - w).abs() <= 2_000_000
            && protocol_us >= w - tolerance_us
            && protocol_us - w <= 45_000_000
    })
}

fn is_outside_tolerance(settlement_us: i64, protocol_us: i64, tolerance_us: i64) -> bool {
    (settlement_us - protocol_us).abs() > tolerance_us
        && !is_standard_dummy_window(settlement_us, protocol_us, tolerance_us)
}

impl TestRun {
    pub fn exclusion(&self) -> String {
        let Some(s) = &self.settlement else {
            return "待录入结算".into();
        };
        if !s.exclusion.trim().is_empty() {
            return s.exclusion.clone();
        }
        if self.report.reason != "完成" {
            return self.report.reason.clone();
        }
        if s.duration_us.is_some_and(|d| {
            is_outside_tolerance(d, self.protocol.duration_us, self.protocol.tolerance_us)
        }) && !s.include_outside_tolerance
        {
            return "结算时长超出协议容差".into();
        }
        String::new()
    }
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Stats {
    pub n: usize,
    pub mean: Option<f64>,
    pub median: Option<f64>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub target_percent: Option<f64>,
}
pub fn statistics(runs: &[TestRun], group: &str, baseline: Option<&Benchmark>) -> Stats {
    let mut dps: Vec<_> = runs
        .iter()
        .filter(|r| r.group == group && r.exclusion().is_empty())
        .filter_map(|r| r.settlement.as_ref().and_then(|s| s.dps))
        .collect();
    if dps.is_empty() {
        return Stats::default();
    }
    dps.sort_by(f64::total_cmp);
    let n = dps.len();
    let mean = dps.iter().sum::<f64>() / n as f64;
    Stats {
        n,
        mean: Some(mean),
        median: Some((dps[(n - 1) / 2] + dps[n / 2]) / 2.),
        min: Some(dps[0]),
        max: Some(dps[n - 1]),
        target_percent: baseline.map(|b| mean / b.dps * 100.),
    }
}
fn cell(s: impl ToString) -> String {
    let text = s.to_string();
    let formula =
        text.trim_start().starts_with(['=', '+', '-', '@']) && text.parse::<f64>().is_err();
    format!(
        "\"{}{}\"",
        if formula { "'" } else { "" },
        text.replace('"', "\"\"")
    )
}
pub fn format_markers_csv(markers: &[IssueMarker]) -> String {
    markers
        .iter()
        .map(|m| {
            let step = if m.step_index > 0 {
                format!("#{:02}{}", m.step_index, m.step_label)
            } else {
                m.step_label.clone()
            };
            let note = m.note.trim();
            if note.is_empty() {
                format!("{:.3}s {}", m.at_us as f64 / 1_000_000., step)
            } else {
                format!("{:.3}s {} ({note})", m.at_us as f64 / 1_000_000., step)
            }
        })
        .collect::<Vec<_>>()
        .join("; ")
}
pub fn format_skills_csv(skills: &[SkillBreakdown]) -> String {
    skills
        .iter()
        .map(|sk| {
            let count = sk.count.map(|c| format!("×{c}")).unwrap_or_default();
            let share = sk
                .share_pct
                .map(|p| format!("({p:.1}%)"))
                .unwrap_or_default();
            format!("{}{count}:{:.0}{share}", sk.name, sk.damage)
        })
        .collect::<Vec<_>>()
        .join("; ")
}
pub fn csv(runs: &[TestRun]) -> String {
    let mut rows=vec!["\u{feff}轮次,组别,时间,流派,方案,装备,词条,心法,毕业率,毕业率口径,毕业率版本,计划时长毫秒,结算时长毫秒,总伤害,DPS,调度P50微秒,调度P95微秒,最大偏差微秒,长轴漂移微秒,木桩,资源与冷却,增益,计时起点,准备动作,持续伤害,基准DPS,基准来源,结算备注,实机观察,OCR原文,截图ID,排除原因,问题点标记,会心率,会意率,普通率,擦伤率,技能伤害明细".to_string()];
    for r in runs {
        let s = r.settlement.as_ref();
        let ocr = s.and_then(|x| x.ocr.as_ref());
        let comp = ocr.and_then(|x| x.composition.as_ref());
        let gear = &r.snapshot.gear;
        let g = gear.graduation.as_ref();
        let p = &r.snapshot.project;
        let m = &r.report.metrics;
        let base = r.snapshot.baseline.as_ref();
        let pct = |v: Option<f64>| v.map(|x| format!("{x:.1}%")).unwrap_or_default();
        rows.push(
            [
                cell(r.round + 1),
                cell(&r.group),
                cell(&r.created_at),
                cell(&p.build.name),
                cell(&p.name),
                cell(&gear.name),
                cell(&gear.stats),
                cell(&gear.arts),
                cell(g.map(|x| x.percent.to_string()).unwrap_or_default()),
                cell(g.map(|x| x.method.as_str()).unwrap_or("")),
                cell(g.map(|x| x.version.as_str()).unwrap_or("")),
                cell(r.protocol.duration_us as f64 / 1000.),
                cell(
                    s.and_then(|x| x.duration_us)
                        .map(|x| (x as f64 / 1000.).to_string())
                        .unwrap_or_default(),
                ),
                cell(
                    s.and_then(|x| x.damage)
                        .map(|x| x.to_string())
                        .unwrap_or_default(),
                ),
                cell(
                    s.and_then(|x| x.dps)
                        .map(|x| x.to_string())
                        .unwrap_or_default(),
                ),
                cell(m.p50_us),
                cell(m.p95_us),
                cell(m.max_us),
                cell(m.drift_us),
                cell(&r.protocol.dummy),
                cell(&r.protocol.resources),
                cell(&r.protocol.buffs),
                cell(&r.protocol.origin),
                cell(&r.protocol.preparation),
                cell(&r.protocol.tails),
                cell(base.map(|b| b.dps.to_string()).unwrap_or_default()),
                cell(base.map(|b| b.source.as_str()).unwrap_or("")),
                cell(s.map(|x| x.timing_note.as_str()).unwrap_or("")),
                cell(s.map(|x| x.observation.as_str()).unwrap_or("")),
                cell(ocr.map(|x| x.text.as_str()).unwrap_or("")),
                cell(s.and_then(|x| x.image_id.as_deref()).unwrap_or("")),
                cell(r.exclusion()),
                cell(format_markers_csv(&r.markers)),
                cell(pct(comp.and_then(|c| c.crit_pct))),
                cell(pct(comp.and_then(|c| c.affinity_pct))),
                cell(pct(comp.and_then(|c| c.normal_pct))),
                cell(pct(comp.and_then(|c| c.abrasion_pct))),
                cell(ocr.map(|x| format_skills_csv(&x.skills)).unwrap_or_default()),
            ]
            .join(","),
        );
    }
    rows.join("\r\n") + "\r\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_60s_dummy_window_under_longer_rotation() {
        assert!(!is_outside_tolerance(60_000_000, 70_950_000, 500_000));
        assert!(!is_outside_tolerance(60_000_000, 66_700_000, 500_000));
    }

    #[test]
    fn rejects_early_stop_or_mismatched_short_axis() {
        assert!(is_outside_tolerance(22_000_000, 60_000_000, 500_000));
        assert!(is_outside_tolerance(8_000_000, 4_000_000, 20_000));
    }
}
