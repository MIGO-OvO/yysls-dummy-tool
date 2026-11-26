use crate::{
    model::{id, now, Result},
    native::Target,
    results::OcrRead,
    store::err,
};
use image::{imageops, DynamicImage, ImageBuffer, ImageFormat, ImageReader, Limits, RgbaImage};
use serde::{Deserialize, Serialize};
use std::{
    io::Cursor,
    mem::{size_of, zeroed},
    path::Path,
    ptr::null_mut,
};
use windows::core::HSTRING;
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;
use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
use windows_sys::Win32::Graphics::Gdi::*;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ImageInfo {
    pub id: String,
    pub width: u32,
    pub height: u32,
    pub dpi: u32,
    pub source: String,
    pub created_at: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Region {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub dpi: u32,
    pub scale: u32,
    pub language: String,
}
const MAX_DIM: u32 = 8192;
fn decode(bytes: &[u8]) -> Result<DynamicImage> {
    if bytes.len() > 48 * 1024 * 1024 {
        return Err("截图文件超过 48 MB".into());
    }
    let mut r = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(err)?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIM);
    limits.max_image_height = Some(MAX_DIM);
    limits.max_alloc = Some(256 * 1024 * 1024);
    r.limits(limits);
    r.decode().map_err(err)
}
fn png(img: DynamicImage, dpi: u32, source: String) -> Result<(ImageInfo, Vec<u8>)> {
    let info = ImageInfo {
        id: id(),
        width: img.width(),
        height: img.height(),
        dpi,
        source,
        created_at: now(),
    };
    let mut bytes = Cursor::new(vec![]);
    img.write_to(&mut bytes, ImageFormat::Png).map_err(err)?;
    Ok((info, bytes.into_inner()))
}
pub fn import(path: &Path, dpi: u32) -> Result<(ImageInfo, Vec<u8>)> {
    if !(48..=768).contains(&dpi) {
        return Err("截图 DPI 应为 48–768".into());
    }
    if std::fs::metadata(path).map_err(err)?.len() > 48 * 1024 * 1024 {
        return Err("截图文件超过 48 MB".into());
    }
    let img = decode(&std::fs::read(path).map_err(err)?)?;
    png(
        img,
        dpi,
        path.file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
    )
}
pub fn capture(target: &Target) -> Result<(ImageInfo, Vec<u8>)> {
    if !target.focused() {
        return Err("截图时目标窗口须在前台".into());
    }
    let (x, y, w, h, dpi) = target.rect()?;
    if w > MAX_DIM as i32 || h > MAX_DIM as i32 {
        return Err("窗口尺寸超出截图上限".into());
    }
    let rgba = unsafe {
        let dc = GetDC(null_mut());
        if dc.is_null() {
            return Err("无法获取屏幕设备上下文".into());
        }
        let mem = CreateCompatibleDC(dc);
        let bmp = CreateCompatibleBitmap(dc, w, h);
        let result = (|| -> Result<RgbaImage> {
            if mem.is_null() || bmp.is_null() {
                return Err("无法创建截图缓冲区".into());
            }
            let old = SelectObject(mem, bmp);
            let copied = BitBlt(mem, 0, 0, w, h, dc, x, y, SRCCOPY | CAPTUREBLT);
            SelectObject(mem, old);
            if copied == 0 {
                return Err("截取窗口失败".into());
            }
            let mut info: BITMAPINFO = zeroed();
            info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = w;
            info.bmiHeader.biHeight = -h;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut bytes = vec![0; (w * h * 4) as usize];
            if GetDIBits(
                mem,
                bmp,
                0,
                h as u32,
                bytes.as_mut_ptr() as _,
                &mut info,
                DIB_RGB_COLORS,
            ) != h
            {
                return Err("读取截图像素失败".into());
            }
            for p in bytes.chunks_exact_mut(4) {
                p.swap(0, 2);
                p[3] = 255;
            }
            ImageBuffer::from_raw(w as u32, h as u32, bytes)
                .ok_or_else(|| "截图像素尺寸无效".into())
        })();
        if !bmp.is_null() {
            DeleteObject(bmp);
        }
        if !mem.is_null() {
            DeleteDC(mem);
        }
        ReleaseDC(null_mut(), dc);
        result?
    };
    png(DynamicImage::ImageRgba8(rgba), dpi, target.title.clone())
}
struct WinRt;
impl WinRt {
    fn start() -> Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(err)?;
        Ok(Self)
    }
}
impl Drop for WinRt {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}
pub fn recognize(bytes: &[u8], r: Region) -> Result<OcrRead> {
    let img = decode(bytes)?;
    if r.width < 12
        || r.height < 12
        || r.x.saturating_add(r.width) > img.width()
        || r.y.saturating_add(r.height) > img.height()
        || !(48..=768).contains(&r.dpi)
        || !(1..=4).contains(&r.scale)
        || r.language.len() > 24
    {
        return Err("OCR 区域、DPI 或放大倍数无效".into());
    }
    let _rt = WinRt::start()?;
    let engine = if r.language.is_empty() {
        OcrEngine::TryCreateFromUserProfileLanguages()
    } else {
        OcrEngine::TryCreateFromLanguage(
            &Language::CreateLanguage(&HSTRING::from(&r.language)).map_err(err)?,
        )
    }
    .map_err(|e| format!("无法启动 Windows OCR。请安装所选语言的文字识别组件。{e}"))?;
    let lang = engine
        .RecognizerLanguage()
        .and_then(|l| l.LanguageTag())
        .map_err(err)?
        .to_string();
    let max = OcrEngine::MaxImageDimension().map_err(err)?;
    let sample_scale =
        (r.scale as f64 * 96. / r.dpi as f64).min(max as f64 / r.width.max(r.height) as f64);
    let (w, h) = (
        ((r.width as f64 * sample_scale).round() as u32).max(12),
        ((r.height as f64 * sample_scale).round() as u32).max(12),
    );
    let cropped = img.crop_imm(r.x, r.y, r.width, r.height).to_luma8();
    let pixels = imageops::resize(&cropped, w, h, imageops::FilterType::Triangle).into_raw();
    let writer = DataWriter::new().map_err(err)?;
    writer.WriteBytes(&pixels).map_err(err)?;
    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &writer.DetachBuffer().map_err(err)?,
        BitmapPixelFormat::Gray8,
        w as i32,
        h as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(err)?;
    let results = engine
        .RecognizeAsync(&bitmap)
        .map_err(err)?
        .join()
        .map_err(err)?;
    let text = results
        .Lines()
        .map_err(err)?
        .into_iter()
        .map(|l| l.Text().map(|s| s.to_string()).map_err(err))
        .collect::<Result<Vec<_>>>()?
        .join("\n");
    if text.trim().is_empty() {
        return Err("所选区域未识别到文字".into());
    }
    let (damage, dps, duration_us) = parse(&text);
    Ok(OcrRead {
        text,
        engine_language: lang,
        region: r,
        damage,
        dps,
        duration_us,
    })
}
pub fn parse(raw: &str) -> (Option<f64>, Option<f64>, Option<i64>) {
    let text = raw
        .to_uppercase()
        .chars()
        .map(|c| match c {
            '０'..='９' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            '：' => ':',
            '，' => ',',
            '．' => '.',
            _ => c,
        })
        .filter(|c| !c.is_whitespace())
        .collect::<String>();
    let labels = [
        [
            "总伤害",
            "總傷害",
            "伤害总量",
            "傷害總量",
            "TOTALDAMAGE",
            "DAMAGE",
        ]
        .as_slice(),
        ["DPS", "每秒伤害", "每秒傷害"].as_slice(),
        [
            "统计时长",
            "統計時長",
            "战斗时长",
            "戰鬥時長",
            "总时长",
            "總時長",
            "用时",
            "耗时",
            "DURATION",
            "TIME",
            "时长",
            "時間",
            "时间",
        ]
        .as_slice(),
    ];
    let mut found = vec![];
    for (i, keys) in labels.into_iter().enumerate() {
        for key in keys {
            for (start, _) in text.match_indices(key) {
                found.push((start, start + key.len(), i));
            }
        }
    }
    found.sort_by_key(|(a, b, _)| (*a, std::cmp::Reverse(*b)));
    let mut end = 0;
    found.retain(|(a, b, _)| {
        if *a < end {
            false
        } else {
            end = *b;
            true
        }
    });
    let mut nums = [None; 3];
    for (i, (_, start, kind)) in found.iter().enumerate() {
        let chunk = &text[*start..found.get(i + 1).map(|x| x.0).unwrap_or(text.len())];
        let number = chunk.trim_start_matches(|c: char| !c.is_ascii_digit());
        if *kind == 2 {
            let clock: Vec<_> = number
                .split(':')
                .take(3)
                .map(|n| {
                    n.chars()
                        .take_while(|c| c.is_ascii_digit() || *c == '.')
                        .collect::<String>()
                        .parse::<f64>()
                })
                .collect();
            let duration = if clock.len() > 1 && clock.iter().all(|x| x.is_ok()) {
                Some(clock.iter().fold(0., |n, x| n * 60. + x.as_ref().unwrap()))
            } else if let Some((m, s)) = number.split_once('分') {
                numeric(m).map(|m| m * 60. + numeric(s).unwrap_or(0.))
            } else {
                numeric(number)
            };
            nums[2] = duration.or(nums[2]);
        } else if let Some(val) = numeric(number) {
            nums[*kind] = Some(val);
        }
    }
    (
        nums[0],
        nums[1],
        nums[2]
            .filter(|s| (0.000001..=3600.).contains(s))
            .map(|s| (s * 1e6).round() as i64),
    )
}
fn numeric(s: &str) -> Option<f64> {
    let n: String = s
        .chars()
        .take_while(|c| c.is_ascii_digit() || matches!(c, '.' | ','))
        .collect();
    let number = n.replace(',', "").parse::<f64>().ok()?;
    let unit = match s[n.len()..].chars().next() {
        Some('亿' | '億') => 1e8,
        Some('万' | '萬') => 1e4,
        Some('K') => 1e3,
        Some('M') => 1e6,
        Some('B') => 1e9,
        _ => 1.,
    };
    let val = number * unit;
    val.is_finite().then_some(val)
}
