use crate::{engine::Input, model::*};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    mem::{size_of, zeroed},
    ptr::null_mut,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::ClientToScreen,
    UI::{HiDpi::GetDpiForWindow, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
pub const MARK: usize = 0x59445354;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Target {
    pub hwnd: isize,
    pub pid: u32,
    pub title: String,
}
impl Target {
    pub fn valid(&self) -> bool {
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(self.hwnd as HWND, &mut pid);
            pid == self.pid && pid != 0 && IsWindow(self.hwnd as HWND) != 0
        }
    }
    pub fn focused(&self) -> bool {
        unsafe { GetForegroundWindow() as isize == self.hwnd && self.valid() }
    }
    pub fn rect(&self) -> Result<(i32, i32, i32, i32, u32)> {
        unsafe {
            if !self.valid() {
                return Err("窗口已关闭，请重新选择".into());
            }
            let mut r: RECT = zeroed();
            let mut origin: POINT = zeroed();
            if GetClientRect(self.hwnd as HWND, &mut r) == 0
                || ClientToScreen(self.hwnd as HWND, &mut origin) == 0
                || r.right <= 0
                || r.bottom <= 0
            {
                return Err("无法取得窗口客户区".into());
            }
            Ok((
                origin.x,
                origin.y,
                r.right,
                r.bottom,
                GetDpiForWindow(self.hwnd as HWND),
            ))
        }
    }
}
unsafe extern "system" fn each(hwnd: HWND, arg: LPARAM) -> BOOL_T {
    if IsWindowVisible(hwnd) != 0
        && GetWindowTextLengthW(hwnd) > 0
        && GetAncestor(hwnd, GA_ROOT) == hwnd
    {
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), 512);
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if len > 0 && pid != std::process::id() {
            (*(arg as *mut Vec<Target>)).push(Target {
                hwnd: hwnd as isize,
                pid,
                title: String::from_utf16_lossy(&buf[..len as usize]),
            });
        }
    }
    1
}
#[allow(non_camel_case_types)]
type BOOL_T = i32;
pub fn targets() -> Vec<Target> {
    let mut v = vec![];
    unsafe { EnumWindows(Some(each), &mut v as *mut _ as isize) };
    v
}
pub struct Native(pub Target);
impl Input for Native {
    fn foreground(&self) -> bool {
        self.0.focused()
    }
    fn send(&mut self, a: &Atom) -> Result<()> {
        if vk(&a.code).is_none() && matches!(a.op, Op::Down | Op::Wheel) {
            unsafe {
                let mut point: POINT = zeroed();
                if GetCursorPos(&mut point) == 0
                    || GetAncestor(WindowFromPoint(point), GA_ROOT) as isize != self.0.hwnd
                {
                    return Err("鼠标指针不在目标窗口内".into());
                }
            }
        }
        send(a)
    }
    fn release(&mut self, a: &Atom) -> Result<()> {
        send(a)
    }
}

pub fn is_modifier_code(code: &str) -> bool {
    matches!(code, "K160" | "K161" | "K162" | "K163" | "K164" | "K165")
}

pub fn chord_pacing_delay(
    is_mod: bool,
    op: Op,
    since_mod_down: Option<Duration>,
    since_key_up: Option<Duration>,
) -> Duration {
    const MOD_DOWN_LEAD: Duration = Duration::from_millis(10);
    const MOD_UP_TRAIL: Duration = Duration::from_millis(6);
    if !is_mod && op == Op::Down {
        if let Some(elapsed) = since_mod_down {
            if elapsed < MOD_DOWN_LEAD {
                return MOD_DOWN_LEAD - elapsed;
            }
        }
    } else if is_mod && op == Op::Up {
        if let Some(elapsed) = since_key_up {
            if elapsed < MOD_UP_TRAIL {
                return MOD_UP_TRAIL - elapsed;
            }
        }
    }
    Duration::ZERO
}

pub fn wait_key_released(vk_code: u32, max_ms: u64, stop: &AtomicBool) {
    let deadline = Instant::now() + Duration::from_millis(max_ms);
    loop {
        if stop.load(Ordering::Acquire) {
            return;
        }
        let down = unsafe { GetAsyncKeyState(vk_code as i32) < 0 };
        if !down || Instant::now() >= deadline {
            return;
        }
        thread::sleep(Duration::from_millis(2));
    }
}

pub struct PreparedNative {
    target: Target,
    cached: HashMap<(u8, String, i32, i32, i32), INPUT>,
    last_mod_down: Option<Instant>,
    last_key_up: Option<Instant>,
}

fn op_key(op: Op) -> u8 {
    match op {
        Op::Down => 0,
        Op::Up => 1,
        Op::Wheel => 2,
        Op::Move => 3,
    }
}

impl PreparedNative {
    pub fn new(target: Target, plan: &Plan) -> Result<Self> {
        let mut cached = HashMap::with_capacity(plan.events.len().min(512));
        for a in &plan.events {
            let key = (op_key(a.op), a.code.clone(), a.value, a.dx, a.dy);
            if !cached.contains_key(&key) {
                cached.insert(key, build_input(a)?);
            }
        }
        Ok(Self {
            target,
            cached,
            last_mod_down: None,
            last_key_up: None,
        })
    }

    fn send_prepared(&mut self, a: &Atom) -> Result<()> {
        let is_mod = is_modifier_code(&a.code);
        let delay = chord_pacing_delay(
            is_mod,
            a.op,
            self.last_mod_down.map(|t| t.elapsed()),
            self.last_key_up.map(|t| t.elapsed()),
        );
        if !delay.is_zero() {
            let until = Instant::now() + delay;
            while Instant::now() < until {
                std::hint::spin_loop();
            }
        }
        let key = (op_key(a.op), a.code.clone(), a.value, a.dx, a.dy);
        let input = match self.cached.get(&key) {
            Some(inp) => *inp,
            None => build_input(a)?,
        };
        unsafe {
            if SendInput(1, &input, size_of::<INPUT>() as i32) != 1 {
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
        let now = Instant::now();
        if is_mod && a.op == Op::Down {
            self.last_mod_down = Some(now);
        } else if !is_mod && a.op == Op::Up {
            self.last_key_up = Some(now);
        }
        Ok(())
    }
}

impl Input for PreparedNative {
    fn foreground(&self) -> bool {
        self.target.focused()
    }
    fn send(&mut self, a: &Atom) -> Result<()> {
        if vk(&a.code).is_none() && matches!(a.op, Op::Down | Op::Wheel) {
            unsafe {
                let mut point: POINT = zeroed();
                if GetCursorPos(&mut point) == 0
                    || GetAncestor(WindowFromPoint(point), GA_ROOT) as isize != self.target.hwnd
                {
                    return Err("鼠标指针不在目标窗口内".into());
                }
            }
        }
        self.send_prepared(a)
    }
    fn release(&mut self, a: &Atom) -> Result<()> {
        self.send_prepared(a)
    }
}

pub fn build_input(a: &Atom) -> Result<INPUT> {
    unsafe {
        let mut input: INPUT = zeroed();
        if let Some(key) = vk(&a.code) {
            input.r#type = INPUT_KEYBOARD;
            let scan = MapVirtualKeyW(u32::from(key), MAPVK_VK_TO_VSC_EX);
            let mut flags = if a.op == Op::Up { KEYEVENTF_KEYUP } else { 0 };
            let (w_vk, w_scan) = if scan != 0 && key != VK_PAUSE {
                flags |= KEYEVENTF_SCANCODE;
                if scan & 0xff00 == 0xe000 {
                    flags |= KEYEVENTF_EXTENDEDKEY
                };
                (0, (scan & 255) as u16)
            } else {
                (key, 0)
            };
            input.Anonymous.ki = KEYBDINPUT {
                wVk: w_vk,
                wScan: w_scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: MARK,
            };
        } else {
            input.r#type = INPUT_MOUSE;
            let down = a.op == Op::Down;
            let (flags, data) = match a.code.as_str() {
                "M1" => (
                    if down {
                        MOUSEEVENTF_LEFTDOWN
                    } else {
                        MOUSEEVENTF_LEFTUP
                    },
                    0,
                ),
                "M2" => (
                    if down {
                        MOUSEEVENTF_RIGHTDOWN
                    } else {
                        MOUSEEVENTF_RIGHTUP
                    },
                    0,
                ),
                "M3" => (
                    if down {
                        MOUSEEVENTF_MIDDLEDOWN
                    } else {
                        MOUSEEVENTF_MIDDLEUP
                    },
                    0,
                ),
                "M4" | "M5" => (
                    if down {
                        MOUSEEVENTF_XDOWN
                    } else {
                        MOUSEEVENTF_XUP
                    },
                    if a.code == "M4" { 1 } else { 2 },
                ),
                "WheelDown" | "WheelUp" => (MOUSEEVENTF_WHEEL, a.value as u32),
                "WheelLeft" | "WheelRight" => (MOUSEEVENTF_HWHEEL, a.value as u32),
                "Move" => (MOUSEEVENTF_MOVE | MOUSEEVENTF_MOVE_NOCOALESCE, 0),
                _ => return Err("不支持的鼠标输入".into()),
            };
            input.Anonymous.mi = MOUSEINPUT {
                dx: a.dx,
                dy: a.dy,
                mouseData: data,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: MARK,
            };
        }
        Ok(input)
    }
}
pub fn send(a: &Atom) -> Result<()> {
    let input = build_input(a)?;
    unsafe {
        if SendInput(1, &input, size_of::<INPUT>() as i32) != 1 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }
}
pub fn environment(target: &Target) -> Result<serde_json::Value> {
    let (_, _, width, height, dpi) = target.rect()?;
    let mut speed = 0u32;
    let mut accel = [0i32; 3];
    unsafe {
        SystemParametersInfoW(SPI_GETMOUSESPEED, 0, &mut speed as *mut _ as _, 0);
        SystemParametersInfoW(SPI_GETMOUSE, 0, accel.as_mut_ptr() as _, 0);
    }
    Ok(
        serde_json::json!({"width":width,"height":height,"dpi":dpi,"mouse_speed":speed,"mouse_acceleration":accel,"motion":"WM_INPUT relative counts"}),
    )
}
pub fn module() -> HINSTANCE {
    unsafe { windows_sys::Win32::System::LibraryLoader::GetModuleHandleW(null_mut()) }
}
pub fn configure_hud(hwnd: isize, visible: bool, anchor: &str, target: Option<&Target>) {
    static STYLED_HWND: OnceLock<Mutex<Option<isize>>> = OnceLock::new();
    static LAST_POS: OnceLock<Mutex<Option<(isize, bool, String, i32, i32, i32, i32)>>> =
        OnceLock::new();
    unsafe {
        let raw_hwnd = hwnd;
        let hwnd = hwnd as HWND;
        if hwnd.is_null() {
            return;
        }
        let need_style = {
            let mut guard = STYLED_HWND.get_or_init(|| Mutex::new(None)).lock().unwrap();
            if *guard != Some(raw_hwnd) {
                *guard = Some(raw_hwnd);
                true
            } else {
                false
            }
        };
        if need_style {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let desired = ex
                | (WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW) as isize;
            if ex != desired {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
            }
            SetLayeredWindowAttributes(hwnd, 0, 236, LWA_ALPHA);
            let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        }

        let target_rect = target.and_then(|t| t.rect().ok());
        let win_dpi = GetDpiForWindow(hwnd);
        let dpi = target_rect
            .map(|(_, _, _, _, d)| d)
            .filter(|&d| d > 0)
            .unwrap_or(if win_dpi > 0 { win_dpi } else { 96 });
        let scale = |logical: i32| ((logical as i64 * dpi as i64 + 48) / 96) as i32;
        let hud_w = scale(400);
        let hud_h = scale(56);
        let margin = scale(18);
        let (ax, ay, aw, ah) = if let Some((x, y, w, h, _)) = target_rect {
            (x, y, w, h)
        } else {
            let mut work: RECT = zeroed();
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut work as *mut _ as _, 0) != 0 {
                (
                    work.left,
                    work.top,
                    work.right - work.left,
                    work.bottom - work.top,
                )
            } else {
                (0, 0, 1920, 1080)
            }
        };
        let (x, y) = match anchor {
            "top-left" => (ax + margin, ay + margin),
            "top-center" => (ax + (aw - hud_w) / 2, ay + margin),
            "bottom-right" => (ax + aw - hud_w - margin, ay + ah - hud_h - margin),
            _ => (ax + aw - hud_w - margin, ay + margin),
        };
        let next_pos = (raw_hwnd, visible, anchor.to_string(), x, y, hud_w, hud_h);
        {
            let mut guard = LAST_POS.get_or_init(|| Mutex::new(None)).lock().unwrap();
            if guard.as_ref() == Some(&next_pos) {
                return;
            }
            *guard = Some(next_pos);
        }
        let flags = SWP_NOACTIVATE
            | if visible {
                SWP_SHOWWINDOW
            } else {
                SWP_HIDEWINDOW
            };
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, hud_w, hud_h, flags);
    }
}
