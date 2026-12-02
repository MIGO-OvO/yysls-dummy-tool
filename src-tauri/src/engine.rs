use crate::model::*;
use serde::{Deserialize, Serialize};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Media::{timeBeginPeriod, timeEndPeriod},
    System::Threading::{GetCurrentThread, GetThreadPriority, SetThreadPriority, THREAD_PRIORITY_HIGHEST},
};

pub trait Input {
    fn foreground(&self) -> bool;
    fn send(&mut self, a: &Atom) -> Result<()>;
    fn release(&mut self, a: &Atom) -> Result<()> {
        self.send(a)
    }
}
pub struct Timer;
impl Timer {
    pub fn start() -> Self {
        unsafe { timeBeginPeriod(1) };
        Self
    }
}
impl Drop for Timer {
    fn drop(&mut self) {
        unsafe { timeEndPeriod(1) };
    }
}
struct PriorityGuard {
    previous: i32,
}
impl PriorityGuard {
    fn highest() -> Self {
        unsafe {
            let thread = GetCurrentThread();
            let previous = GetThreadPriority(thread);
            SetThreadPriority(thread, THREAD_PRIORITY_HIGHEST);
            Self { previous }
        }
    }
}
impl Drop for PriorityGuard {
    fn drop(&mut self) {
        unsafe {
            SetThreadPriority(GetCurrentThread(), self.previous);
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Sent {
    pub planned_us: i64,
    pub actual_us: i64,
    pub error_us: i64,
    pub code: String,
    pub op: Op,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Metrics {
    pub p50_us: i64,
    pub p95_us: i64,
    pub max_us: i64,
    pub drift_us: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Report {
    pub reason: String,
    pub elapsed_us: i64,
    pub events: Vec<Sent>,
    pub cleanup: Vec<String>,
    pub metrics: Metrics,
}
pub fn metrics(events: &[Sent]) -> Metrics {
    if events.is_empty() {
        return Metrics::default();
    }
    let mut values: Vec<_> = events.iter().map(|e| e.error_us.abs()).collect();
    values.sort_unstable();
    let percentile = |q: usize| values[(values.len() * q).div_ceil(100) - 1];
    Metrics {
        p50_us: percentile(50),
        p95_us: percentile(95),
        max_us: *values.last().unwrap(),
        drift_us: events.last().unwrap().error_us - events[0].error_us,
    }
}
pub fn countdown(ms: u64, stop: &AtomicBool) -> Result<()> {
    let _timer = Timer::start();
    let until = Instant::now() + Duration::from_millis(ms);
    loop {
        if stop.load(Ordering::Acquire) {
            return Err("手动停止".into());
        }
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Ok(());
        }
        if left > Duration::from_millis(2) {
            thread::sleep((left - Duration::from_millis(1)).min(Duration::from_millis(4)));
        } else {
            std::hint::spin_loop();
        }
    }
}
pub fn execute(
    plan: &Plan,
    backend: &mut impl Input,
    stop: &AtomicBool,
    mut progress: impl FnMut(i64, usize),
) -> Report {
    let _timer = Timer::start();
    let _priority = PriorityGuard::highest();
    let origin = Instant::now();
    let mut held: Vec<String> = vec![];
    let mut events = Vec::with_capacity(plan.events.len());
    let mut cleanup = vec![];
    let mut last_update = 0;
    let mut reason = (|| -> Result<()> {
        for (i, event) in plan
            .events
            .iter()
            .map(Some)
            .chain(std::iter::once(None))
            .enumerate()
        {
            let target = event.map_or(plan.duration_us, |a| a.at_us);
            if !backend.foreground() {
                return Err("目标窗口失焦".into());
            }
            loop {
                if stop.load(Ordering::Relaxed) {
                    return Err("手动停止".into());
                }
                let elapsed = origin.elapsed().as_micros() as i64;
                let left = target - elapsed;
                if left < -100_000 {
                    return Err(format!("调度超时 {} µs", -left));
                }
                if elapsed - last_update >= 100_000 && left > 4_000 {
                    progress(elapsed, i);
                    last_update = elapsed;
                }
                if left <= 0 {
                    break;
                }
                if left > 1_400 {
                    thread::sleep(Duration::from_micros((left - 900).min(3_000) as u64));
                    if !backend.foreground() {
                        return Err("目标窗口失焦".into());
                    }
                } else {
                    std::hint::spin_loop();
                }
            }
            let Some(a) = event else { break };
            if !backend.foreground() {
                return Err("目标窗口失焦".into());
            }
            backend
                .send(a)
                .map_err(|e| format!("发送 {} 失败，{e}", a.code))?;
            let actual = origin.elapsed().as_micros() as i64;
            match a.op {
                Op::Down => held.push(a.code.clone()),
                Op::Up => held.retain(|k| k != &a.code),
                _ => (),
            }
            events.push(Sent {
                planned_us: target,
                actual_us: actual,
                error_us: actual - target,
                code: a.code.clone(),
                op: a.op,
            });
            if actual - target > 100_000 {
                return Err(format!("发送超时 {} µs", actual - target));
            }
        }
        Ok(())
    })()
    .err()
    .unwrap_or_else(|| "完成".into());
    let elapsed_us = origin.elapsed().as_micros() as i64;
    for key in held.into_iter().rev() {
        let up = Atom::key(0, 0, Op::Up, &key);
        let mut result = backend.release(&up);
        for _ in 0..2 {
            if result.is_ok() {
                break;
            }
            result = backend.release(&up);
        }
        match result {
            Ok(()) => cleanup.push(format!("已释放 {key}")),
            Err(e) => {
                reason = format!("{reason}；释放 {key} 失败，{e}");
                cleanup.push(reason.clone());
            }
        }
    }
    Report {
        reason,
        elapsed_us,
        metrics: metrics(&events),
        events,
        cleanup,
    }
}
