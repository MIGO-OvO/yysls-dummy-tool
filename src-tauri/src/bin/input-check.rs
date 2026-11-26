use std::{
    fs,
    mem::zeroed,
    ptr::{null, null_mut},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{Foundation::*, UI::WindowsAndMessaging::*};
use yysls_dummy_tool::{
    engine::{execute, Input},
    model::{Atom, Op, Plan},
    native::{module, Native, Target},
};

const LEAVE_TARGET: u32 = WM_APP + 1;
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
thread_local! {static RECEIVED:std::cell::RefCell<Vec<String>>=const {std::cell::RefCell::new(Vec::new())};}
unsafe extern "system" fn window(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let name = match msg {
        WM_KEYDOWN | WM_SYSKEYDOWN => "down",
        WM_KEYUP | WM_SYSKEYUP => "up",
        WM_LBUTTONDOWN => "left-down",
        WM_LBUTTONUP => "left-up",
        WM_RBUTTONDOWN => "right-down",
        WM_RBUTTONUP => "right-up",
        WM_MBUTTONDOWN => "middle-down",
        WM_MBUTTONUP => "middle-up",
        WM_XBUTTONDOWN => "side-down",
        WM_XBUTTONUP => "side-up",
        WM_MOUSEWHEEL => "wheel",
        WM_MOUSEHWHEEL => "horizontal-wheel",
        WM_MOUSEMOVE => "move",
        LEAVE_TARGET => {
            ShowWindow(hwnd, SW_MINIMIZE);
            return 0;
        }
        WM_CLOSE => {
            DestroyWindow(hwnd);
            return 0;
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            return 0;
        }
        _ => "",
    };
    if !name.is_empty() {
        RECEIVED.with_borrow_mut(|v| {
            if v.len() < 250_000 {
                v.push(format!("{name} {w}"));
            }
        });
    }
    DefWindowProcW(hwnd, msg, w, l)
}
struct Scenario {
    native: Native,
    mode: String,
    stop: &'static AtomicBool,
}
impl Input for Scenario {
    fn foreground(&self) -> bool {
        self.native.foreground()
    }
    fn send(&mut self, a: &Atom) -> Result<(), String> {
        if self.mode == "failure" && a.op == Op::Down && a.code == "K69" {
            return Err("测试注入的发送失败".into());
        }
        self.native.send(a)?;
        if self.mode == "focus" && a.op == Op::Down && a.code == "K69" {
            let handle = self.native.0.hwnd;
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(130));
                unsafe {
                    PostMessageW(handle as HWND, LEAVE_TARGET, 0, 0);
                }
            });
        }
        if self.mode == "stop" && a.op == Op::Down && a.code == "K69" {
            self.stop.store(true, Ordering::Release);
        }
        Ok(())
    }
}
static STOP: AtomicBool = AtomicBool::new(false);
fn main() -> Result<(), Box<dyn std::error::Error>> {
    unsafe {
        let mut args = std::env::args().skip(1);
        let mode = args.next().unwrap_or_else(|| "short".into());
        let output = args.next().unwrap_or_else(|| "input-check.json".into());
        let sec = args
            .next()
            .map(|s| s.parse::<i64>())
            .transpose()?
            .unwrap_or(3);
        if !matches!(
            mode.as_str(),
            "short" | "long" | "stop" | "focus" | "failure" | "receiver"
        ) || !(2..=3600).contains(&sec)
        {
            return Err("无效的验收模式或时长".into());
        }
        let mut class: WNDCLASSW = zeroed();
        let name = wide("DummyInputCheck");
        class.lpszClassName = name.as_ptr();
        class.hInstance = module();
        class.lpfnWndProc = Some(window);
        RegisterClassW(&class);
        let title = wide("砺衡 · 本地输入接收器");
        let hwnd = CreateWindowExW(
            0,
            name.as_ptr(),
            title.as_ptr(),
            WS_OVERLAPPEDWINDOW | WS_VISIBLE,
            200,
            180,
            640,
            390,
            null_mut(),
            null_mut(),
            module(),
            null(),
        );
        if hwnd.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        println!("请在 20 秒内点击验收窗口，鼠标保留在窗口内");
        let handle = hwnd as isize;
        let mode_copy = mode.clone();
        if mode == "receiver" {
            println!("HWND {handle}");
            let mut msg: MSG = zeroed();
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            return Ok(());
        }
        let worker = thread::spawn(move || {
            let target = Target {
                hwnd: handle,
                pid: std::process::id(),
                title: "本地输入接收器".into(),
            };
            let until = Instant::now() + Duration::from_secs(20);
            while !target.focused() && Instant::now() < until {
                thread::sleep(Duration::from_millis(20));
            }
            let mut backend = Scenario {
                native: Native(target),
                mode: mode_copy,
                stop: &STOP,
            };
            let mut events = vec![];
            let mut add = |t, op, c: &str| events.push(Atom::key(t, 0, op, c));
            add(100_000, Op::Down, "K162");
            add(200_000, Op::Down, "K69");
            add(850_000, Op::Up, "K69");
            add(900_000, Op::Up, "K162");
            add(960_000, Op::Down, "K49");
            add(980_000, Op::Up, "K49");
            for (i, k) in ["M1", "M2", "M3", "M4", "M5"].into_iter().enumerate() {
                add(1_000_000 + i as i64 * 40_000, Op::Down, k);
                add(1_016_000 + i as i64 * 40_000, Op::Up, k);
            }
            for t in (2..=sec).map(|s| s * 1_000_000 - 45_000) {
                add(t, Op::Down, "K74");
                add(t + 15_000, Op::Up, "K74");
            }
            let mut wheel = Atom::key(1_230_000, 0, Op::Wheel, "WheelUp");
            wheel.value = 120;
            events.push(wheel);
            events.sort_by_key(|a| a.at_us);
            let report = execute(
                &Plan {
                    events,
                    duration_us: sec * 1_000_000,
                },
                &mut backend,
                &STOP,
                |_, _| (),
            );
            PostMessageW(handle as HWND, WM_CLOSE, 0, 0);
            report
        });
        let mut msg: MSG = zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let report = worker.join().unwrap();
        let received = RECEIVED.with_borrow(|v| v.clone());
        fs::write(
            output,
            serde_json::to_string_pretty(
                &serde_json::json!({"mode":mode,"planned_seconds":sec,"report":report,"received":received}),
            )?,
        )?;
        println!(
            "{}: {} events, P95 {} us, max {} us, drift {} us, cleanup {:?}",
            report.reason,
            report.events.len(),
            report.metrics.p95_us,
            report.metrics.max_us,
            report.metrics.drift_us,
            report.cleanup
        );
        let valid = match mode.as_str() {
            "focus" => {
                report.reason == "目标窗口失焦" && report.cleanup.iter().any(|x| x.contains("K162"))
            }
            "stop" => {
                report.reason == "手动停止"
                    && report.cleanup.len() == 2
                    && received.iter().any(|x| x == "up 69")
            }
            "failure" => {
                report.reason.contains("发送 K69 失败")
                    && report.cleanup.len() == 1
                    && received.iter().any(|x| x == "up 17")
            }
            _ => {
                report.reason == "完成"
                    && report.metrics.p95_us <= 10_000
                    && ["down 69", "up 69", "down 49", "up 49"]
                        .iter()
                        .all(|x| received.iter().any(|r| r == x))
                    && [
                        "left-down",
                        "right-down",
                        "middle-down",
                        "side-down",
                        "wheel",
                    ]
                    .iter()
                    .all(|x| received.iter().any(|r| r.starts_with(x)))
            }
        };
        if !valid {
            return Err("本地接收验收未通过，请检查 JSON".into());
        }
        Ok(())
    }
}
