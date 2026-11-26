use crate::{
    engine::Timer,
    model::*,
    native::{module, Target, MARK},
};
use std::{
    cell::RefCell,
    collections::HashSet,
    mem::{size_of, zeroed},
    ptr::{null, null_mut},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::*,
    UI::{Accessibility::*, Input::*, WindowsAndMessaging::*},
};

struct Capture {
    target: Target,
    origin: Instant,
    allowed: HashSet<u32>,
    data: Vec<(i64, u32, Op, i32, i32)>,
    lost: bool,
}
thread_local! {static CAPTURE:RefCell<Option<Capture>>=const {RefCell::new(None)};}
fn packet(code: u32, op: Op, x: i32, y: i32, hwnd: Option<isize>) {
    CAPTURE.with_borrow_mut(|slot| {
        if let Some(c) = slot {
            if Instant::now() < c.origin {
                return;
            }
            if hwnd.map_or_else(|| !c.target.focused(), |v| v != c.target.hwnd) {
                c.lost = true;
            }
            if !c.lost
                && code != 0
                && (code == 300 || c.allowed.contains(&code))
                && c.data.len() < MAX_EVENTS
            {
                c.data
                    .push((c.origin.elapsed().as_micros() as i64, code, op, x, y));
            }
        }
    });
}
unsafe extern "system" fn foreground(
    _: HWINEVENTHOOK,
    _: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    packet(0, Op::Move, 0, 0, Some(hwnd as isize));
}
unsafe extern "system" fn keyboard(n: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if n >= 0 {
        let k = &*(l as *const KBDLLHOOKSTRUCT);
        if k.flags & LLKHF_INJECTED == 0 && k.dwExtraInfo != MARK {
            packet(
                k.vkCode,
                if k.flags & LLKHF_UP == 0 {
                    Op::Down
                } else {
                    Op::Up
                },
                0,
                0,
                None,
            );
        }
    }
    CallNextHookEx(null_mut(), n, w, l)
}
unsafe extern "system" fn mouse(n: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if n >= 0 {
        let m = &*(l as *const MSLLHOOKSTRUCT);
        if m.flags & LLMHF_INJECTED == 0 && m.dwExtraInfo != MARK {
            let data = (m.mouseData >> 16) as i16 as i32;
            let event = match w as u32 {
                WM_LBUTTONDOWN => (256, Op::Down),
                WM_LBUTTONUP => (256, Op::Up),
                WM_RBUTTONDOWN => (257, Op::Down),
                WM_RBUTTONUP => (257, Op::Up),
                WM_MBUTTONDOWN => (258, Op::Down),
                WM_MBUTTONUP => (258, Op::Up),
                WM_XBUTTONDOWN => (258 + data as u32, Op::Down),
                WM_XBUTTONUP => (258 + data as u32, Op::Up),
                WM_MOUSEWHEEL => (if data > 0 { 261 } else { 262 }, Op::Wheel),
                WM_MOUSEHWHEEL => (if data > 0 { 264 } else { 263 }, Op::Wheel),
                _ => (0, Op::Move),
            };
            if event.0 != 0 {
                packet(
                    event.0,
                    event.1,
                    if event.1 == Op::Wheel { data } else { 0 },
                    0,
                    None,
                );
            }
        }
    }
    CallNextHookEx(null_mut(), n, w, l)
}
fn key_num(code: &str) -> Option<u32> {
    if let Some(k) = vk(code) {
        return Some(u32::from(k));
    }
    [
        "M1",
        "M2",
        "M3",
        "M4",
        "M5",
        "WheelUp",
        "WheelDown",
        "WheelLeft",
        "WheelRight",
    ]
    .iter()
    .position(|k| *k == code)
    .map(|i| 256 + i as u32)
}
fn key_name(code: u32) -> String {
    if code < 256 {
        return format!("K{code}");
    }
    if code == 300 {
        return "Move".into();
    }
    [
        "M1",
        "M2",
        "M3",
        "M4",
        "M5",
        "WheelUp",
        "WheelDown",
        "WheelLeft",
        "WheelRight",
    ][(code - 256) as usize]
        .into()
}
struct Hooks {
    key: HHOOK,
    mouse: HHOOK,
    focus: HWINEVENTHOOK,
    raw: HWND,
}
impl Drop for Hooks {
    fn drop(&mut self) {
        unsafe {
            if !self.key.is_null() {
                UnhookWindowsHookEx(self.key);
            }
            if !self.mouse.is_null() {
                UnhookWindowsHookEx(self.mouse);
            }
            if !self.focus.is_null() {
                UnhookWinEvent(self.focus);
            }
            if !self.raw.is_null() {
                let device = RAWINPUTDEVICE {
                    usUsagePage: 1,
                    usUsage: 2,
                    dwFlags: RIDEV_REMOVE,
                    hwndTarget: null_mut(),
                };
                RegisterRawInputDevices(&device, 1, size_of::<RAWINPUTDEVICE>() as u32);
                DestroyWindow(self.raw);
            }
        }
    }
}
impl Hooks {
    fn install(motion: bool) -> Result<Self> {
        unsafe {
            let mut hook = Self {
                key: null_mut(),
                mouse: null_mut(),
                focus: null_mut(),
                raw: null_mut(),
            };
            hook.key = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), module(), 0);
            hook.mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), module(), 0);
            hook.focus = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                null_mut(),
                Some(foreground),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            if hook.key.is_null() || hook.mouse.is_null() || hook.focus.is_null() {
                return Err(format!(
                    "启动键鼠或焦点采集失败，{}",
                    std::io::Error::last_os_error()
                ));
            }
            if motion {
                let class: Vec<_> = "STATIC".encode_utf16().chain(Some(0)).collect();
                hook.raw = CreateWindowExW(
                    0,
                    class.as_ptr(),
                    null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    null_mut(),
                    module(),
                    null(),
                );
                let device = RAWINPUTDEVICE {
                    usUsagePage: 1,
                    usUsage: 2,
                    dwFlags: RIDEV_INPUTSINK,
                    hwndTarget: hook.raw,
                };
                if hook.raw.is_null()
                    || RegisterRawInputDevices(&device, 1, size_of::<RAWINPUTDEVICE>() as u32) == 0
                {
                    return Err(format!(
                        "开启鼠标相对位移采集失败，{}",
                        std::io::Error::last_os_error()
                    ));
                }
            }
            Ok(hook)
        }
    }
}
unsafe fn raw_motion(l: LPARAM) {
    let mut data: RAWINPUT = zeroed();
    let mut size = size_of::<RAWINPUT>() as u32;
    let n = GetRawInputData(
        l as HRAWINPUT,
        RID_INPUT,
        &mut data as *mut _ as _,
        &mut size,
        size_of::<RAWINPUTHEADER>() as u32,
    );
    if n == u32::MAX || data.header.dwType != RIM_TYPEMOUSE || data.header.hDevice.is_null() {
        return;
    }
    let m = data.data.mouse;
    if m.usFlags & MOUSE_MOVE_ABSOLUTE == 0
        && m.ulExtraInformation != MARK as u32
        && (m.lLastX != 0 || m.lLastY != 0)
    {
        packet(300, Op::Move, m.lLastX, m.lLastY, None);
    }
}
pub fn capture(
    target: &Target,
    map: &Keymap,
    exclude: &[u32],
    motion: bool,
    delay: u64,
    stop: &AtomicBool,
    mut progress: impl FnMut(i64, usize),
) -> Result<(Vec<Atom>, i64, String)> {
    let _timer = Timer::start();
    let _hooks = Hooks::install(motion)?;
    let origin = Instant::now() + Duration::from_millis(delay);
    let allowed = map
        .bindings
        .values()
        .flatten()
        .chain(&map.extra)
        .filter_map(|c| key_num(c))
        .filter(|n| !exclude.contains(n))
        .collect();
    CAPTURE.with_borrow_mut(|slot| {
        *slot = Some(Capture {
            target: target.clone(),
            origin,
            allowed,
            data: Vec::with_capacity(MAX_EVENTS),
            lost: false,
        })
    });
    let mut last = -100_000;
    let mut started = false;
    let reason = loop {
        unsafe {
            let mut msg: MSG = zeroed();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.message == WM_INPUT {
                    raw_motion(msg.lParam);
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        if !started {
            if stop.load(Ordering::Acquire) || (Instant::now() >= origin && !target.focused()) {
                CAPTURE.with_borrow_mut(|slot| *slot = None);
                return Err(if stop.load(Ordering::Acquire) {
                    "手动停止"
                } else {
                    "倒计时结束时目标窗口未在前台"
                }
                .into());
            }
            if Instant::now() < origin {
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            started = true;
        }
        let (lost, size) = CAPTURE.with_borrow(|c| {
            let c = c.as_ref().unwrap();
            (c.lost, c.data.len())
        });
        let elapsed = origin.elapsed().as_micros() as i64;
        if lost || !target.focused() {
            break "目标窗口失焦";
        }
        if stop.load(Ordering::Acquire) {
            break "手动停止";
        }
        if size >= MAX_EVENTS || elapsed >= MAX_US {
            break "达到录制上限";
        }
        if elapsed - last >= 100_000 {
            last = elapsed;
            progress(elapsed, size);
        }
        thread::sleep(Duration::from_millis(2));
    };
    let duration = (origin.elapsed().as_micros() as i64).min(MAX_US);
    let data = CAPTURE.with_borrow_mut(|c| c.take().unwrap().data);
    let events = data
        .into_iter()
        .enumerate()
        .filter(|(_, p)| p.0 <= duration)
        .map(|(i, (at_us, code, op, x, y))| {
            let mut a = Atom::key(at_us, i as u64 + 1, op, &key_name(code));
            if op == Op::Wheel {
                a.value = x;
            }
            if op == Op::Move {
                a.dx = x;
                a.dy = y;
            }
            a
        })
        .collect();
    Ok((events, duration, reason.into()))
}
