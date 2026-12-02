use crate::{
    model::{id, now, Result},
    native::Target,
    results::OcrRead,
    store::err,
};
use image::{
    codecs::png::{CompressionType, FilterType, PngEncoder},
    imageops, DynamicImage, ImageBuffer, ImageEncoder, ImageReader, Limits, RgbaImage,
};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ImageReading {
    pub ocr: Option<OcrRead>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ImageSummary {
    pub info: ImageInfo,
    pub bytes: u64,
    pub reading: ImageReading,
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
#[derive(Serialize, Deserialize)]
pub struct OcrArea {
    pub width: u32,
    pub height: u32,
    pub region: Region,
}

impl Region {
    pub fn for_image(info: &ImageInfo, area: Option<OcrArea>) -> Self {
        let dpi = if (48..=768).contains(&info.dpi) {
            info.dpi
        } else {
            96
        };
        if let Some(area) = area {
            let sx = f64::from(info.width) / f64::from(area.width);
            let sy = f64::from(info.height) / f64::from(area.height);
            if (sx / sy - 1.).abs() < 0.02 {
                let x = (f64::from(area.region.x) * sx).round() as u32;
                let y = (f64::from(area.region.y) * sy).round() as u32;
                let width = (f64::from(area.region.width) * sx).round() as u32;
                let height = (f64::from(area.region.height) * sy).round() as u32;
                if x < info.width
                    && y < info.height
                    && width.min(info.width - x) >= 12
                    && height.min(info.height - y) >= 12
                {
                    return Self {
                        x,
                        y,
                        width: width.min(info.width - x),
                        height: height.min(info.height - y),
                        dpi,
                        ..area.region
                    };
                }
            }
        }
        Self {
            x: 0,
            y: 0,
            width: info.width,
            height: info.height,
            dpi,
            scale: 2,
            language: String::new(),
        }
    }
}
const MAX_DIM: u32 = 8192;
fn decode(bytes: &[u8]) -> Result<DynamicImage> {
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
fn png(mut img: DynamicImage, dpi: u32, source: String) -> Result<(ImageInfo, Vec<u8>)> {
    let info = ImageInfo {
        id: id(),
        width: img.width(),
        height: img.height(),
        dpi,
        source,
        created_at: now(),
        run_id: None,
    };
    let large = u64::from(info.width) * u64::from(info.height) >= 4_000_000;
    if large
        && img
            .as_rgba8()
            .is_some_and(|rgba| rgba.as_raw().iter().skip(3).step_by(4).all(|&a| a == 255))
    {
        img = DynamicImage::ImageRgb8(img.into_rgb8());
    }
    let encode = |compression| -> Result<Vec<u8>> {
        let mut bytes = vec![];
        PngEncoder::new_with_quality(&mut bytes, compression, FilterType::Adaptive)
            .write_image(img.as_bytes(), info.width, info.height, img.color().into())
            .map_err(err)?;
        Ok(bytes)
    };
    let mut bytes = encode(if large {
        CompressionType::Best
    } else {
        CompressionType::Default
    })?;
    if !large && bytes.len() > 3 * 1024 * 1024 {
        let optimized = encode(CompressionType::Best)?;
        if optimized.len() < bytes.len() {
            bytes = optimized;
        }
    }
    Ok((info, bytes))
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
    let is_full_image = r.x == 0 && r.y == 0 && r.width == img.width() && r.height == img.height();
    if is_full_image && img.width() >= 960 && img.height() >= 540 && img.width() > img.height() {
        if let Some(yysls_read) = crate::ocr_yysls::recognize_yysls_full(&img, r.clone())? {
            return Ok(yysls_read);
        }
        return Ok(OcrRead {
            text: "未检测到结算或训练伤害面板".into(),
            engine_language: "zh-Hans-CN".into(),
            region: r,
            damage: None,
            dps: None,
            duration_us: None,
            skills: Vec::new(),
            composition: None,
        });
    }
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
    let (damage, dps, duration_us) = parse(&text);
    if damage.is_none() || dps.is_none() {
        if let Ok(Some(enhanced)) = crate::ocr_yysls::enhance_region_ocr(&img, &r) {
            if enhanced.damage.is_some() || enhanced.dps.is_some() {
                return Ok(enhanced);
            }
        }
    }
    if text.trim().is_empty() {
        return Err("所选区域未识别到文字".into());
    }
    Ok(OcrRead {
        text,
        engine_language: lang,
        region: r,
        damage,
        dps,
        duration_us,
        skills: Vec::new(),
        composition: None,
    })
}
pub fn parse(raw: &str) -> (Option<f64>, Option<f64>, Option<i64>) {
    let text = crate::ocr_yysls::normalize_ocr_text(raw)
        .to_uppercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>();
    let labels = [
        [
            "总伤害",
            "總傷害",
            "伤害总量",
            "傷害總量",
            "伤害总计",
            "傷害總計",
            "总伤",
            "總傷",
            "TOTALDAMAGE",
            "DAMAGE",
        ]
        .as_slice(),
        [
            "DPS",
            "每秒伤害",
            "每秒傷害",
            "平均秒伤",
            "平均秒傷",
            "秒均伤害",
            "秒均傷害",
            "秒伤",
            "秒傷",
        ]
        .as_slice(),
        [
            "统计时长",
            "統計時長",
            "战斗时长",
            "戰鬥時長",
            "总时长",
            "總時長",
            "用时",
            "川时",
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
    for (i, (label_start, start, kind)) in found.iter().enumerate() {
        let chunk = &text[*start..found.get(i + 1).map(|x| x.0).unwrap_or(text.len())];
        let number = chunk.trim_start_matches(|c: char| !c.is_ascii_digit());
        if *kind == 0 {
            let prefix = &text[..*label_start];
            let prefix_has_unit = prefix.ends_with(['万', '萬', '亿', '億']);
            if prefix_has_unit {
                if let Some(val) = trailing_numeric(prefix) {
                    nums[0] = Some(val);
                    continue;
                }
            }
        }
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
    // Fallback for number-first game formats: e.g. "142,455/秒", "854.7万总伤害"
    if nums[1].is_none() {
        for suffix in ["/秒", "/杉", "/秽", "/S"] {
            if let Some(pos) = text.find(suffix) {
                if let Some(val) = trailing_numeric(&text[..pos]) {
                    nums[1] = Some(val);
                    break;
                }
            }
        }
    }
    if nums[0].is_none() {
        for suffix in ["总伤害", "總傷害", "总伤", "總傷"] {
            if let Some(pos) = text.find(suffix) {
                if let Some(val) = trailing_numeric(&text[..pos]) {
                    nums[0] = Some(val);
                    break;
                }
            }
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
fn trailing_numeric(prefix: &str) -> Option<f64> {
    let chars: Vec<char> = prefix.chars().collect();
    if chars.is_empty() {
        return None;
    }
    let mut end = chars.len();
    let unit = match chars.last().copied() {
        Some('亿' | '億') => { end -= 1; 1e8 }
        Some('万' | '萬') => { end -= 1; 1e4 }
        Some('K') => { end -= 1; 1e3 }
        Some('M') => { end -= 1; 1e6 }
        Some('B') => { end -= 1; 1e9 }
        _ => 1.,
    };
    let mut start = end;
    while start > 0 && (chars[start - 1].is_ascii_digit() || matches!(chars[start - 1], '.' | ',')) {
        start -= 1;
    }
    if start == end {
        return None;
    }
    let num: String = chars[start..end].iter().collect();
    let val = num.replace(',', "").parse::<f64>().ok()? * unit;
    val.is_finite().then_some(val)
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

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgba};

    #[test]
    fn large_png_is_smaller_with_identical_pixels() {
        let fixture = ImageBuffer::from_fn(3840, 2160, |x, y| {
            let b = (x / 7 + y / 13) as u8;
            Rgba([b, b.wrapping_mul(7), (y / 5) as u8, 255])
        });
        let img = DynamicImage::ImageRgba8(fixture.clone());
        let mut original = Cursor::new(Vec::new());
        img.write_to(&mut original, ImageFormat::Png).unwrap();
        let (info, bytes) = png(img, 96, "4K fixture".into()).unwrap();
        assert_eq!((info.width, info.height), (3840, 2160));
        assert!(decode(&bytes).unwrap().into_rgba8() == fixture);
        assert!(bytes.len() < original.get_ref().len());
        println!(
            "4K lossless PNG: {} bytes to {} bytes",
            original.get_ref().len(),
            bytes.len()
        );
    }

    #[test]
    fn saved_ocr_area_scales_with_resolution_and_falls_back_on_aspect_change() {
        let mut info = ImageInfo {
            id: "example".into(),
            width: 3840,
            height: 2160,
            dpi: 144,
            source: String::new(),
            created_at: String::new(),
            run_id: None,
        };
        let area = || OcrArea {
            width: 1920,
            height: 1080,
            region: Region {
                x: 1300,
                y: 300,
                width: 450,
                height: 250,
                dpi: 96,
                scale: 2,
                language: "zh-Hans".into(),
            },
        };
        let scaled = Region::for_image(&info, Some(area()));
        assert_eq!(
            (scaled.x, scaled.y, scaled.width, scaled.height, scaled.dpi),
            (2600, 600, 900, 500, 144)
        );
        info.height = 1600;
        let full = Region::for_image(&info, Some(area()));
        assert_eq!(
            (full.x, full.y, full.width, full.height),
            (0, 0, 3840, 1600)
        );
    }

    #[test]
    fn parse_handles_yysls_number_first_and_middle_dot() {
        assert_eq!(
            parse("142,455/秒\n854 · 7 万 总伤害\n用时 01:00"),
            (Some(8_547_000.), Some(142_455.), Some(60_000_000))
        );
        assert_eq!(
            parse("832 · 0 万 总伤害\n138,674/杉\n川时 01:00"),
            (Some(8_320_000.), Some(138_674.), Some(60_000_000))
        );
    }
}
