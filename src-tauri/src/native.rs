use crate::{engine::Input, model::*};
use serde::{Deserialize, Serialize};
use std::{
    mem::{size_of, zeroed},
    ptr::null_mut,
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
pub fn send(a: &Atom) -> Result<()> {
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
    unsafe {
        let hwnd = hwnd as HWND;
        if hwnd.is_null() {
            return;
        }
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
        let flags = SWP_NOACTIVATE
            | if visible {
                SWP_SHOWWINDOW
            } else {
                SWP_HIDEWINDOW
            };
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, hud_w, hud_h, flags);
    }
}
