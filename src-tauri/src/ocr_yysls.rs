use crate::{
    model::Result,
    results::{HitComposition, OcrRead, SkillBreakdown},
    screenshot::Region,
    store::err,
};
use image::{DynamicImage, GrayImage, Luma, RgbImage};
use windows::core::HSTRING;
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;

#[derive(Clone, Debug)]
pub(crate) struct OcrWordBox {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Clone, Debug)]
pub(crate) struct OcrLineBox {
    pub text: String,
    pub words: Vec<OcrWordBox>,
    pub y_center: f32,
}

pub(crate) struct OcrEngines {
    pub zh: OcrEngine,
    pub en: Option<OcrEngine>,
    pub lang_tag: String,
}

impl OcrEngines {
    pub fn open(preferred: &str) -> Result<Self> {
        let zh = if !preferred.is_empty() {
            OcrEngine::TryCreateFromLanguage(
                &Language::CreateLanguage(&HSTRING::from(preferred)).map_err(err)?,
            )
        } else {
            ["zh-Hans-CN", "zh-Hans", "zh-CN"]
                .into_iter()
                .find_map(|tag| {
                    Language::CreateLanguage(&HSTRING::from(tag))
                        .ok()
                        .and_then(|l| OcrEngine::TryCreateFromLanguage(&l).ok())
                })
                .map(Ok)
                .unwrap_or_else(OcrEngine::TryCreateFromUserProfileLanguages)
        }
        .map_err(|e| format!("无法启动 Windows OCR。请安装所选语言的文字识别组件。{e}"))?;

        let lang_tag = zh
            .RecognizerLanguage()
            .and_then(|l| l.LanguageTag())
            .map_err(err)?
            .to_string();

        let en = if preferred.to_ascii_lowercase().starts_with("en") {
            None
        } else {
            ["en-US", "en-GB"]
                .into_iter()
                .find_map(|tag| {
                    Language::CreateLanguage(&HSTRING::from(tag))
                        .ok()
                        .and_then(|l| OcrEngine::TryCreateFromLanguage(&l).ok())
                })
                .or_else(|| {
                    OcrEngine::AvailableRecognizerLanguages()
                        .ok()
                        .and_then(|langs| {
                            langs.into_iter().find(|l| {
                                l.LanguageTag()
                                    .is_ok_and(|t| t.to_string().to_ascii_lowercase().starts_with("en"))
                            })
                        })
                        .and_then(|l| OcrEngine::TryCreateFromLanguage(&l).ok())
                })
        };

        Ok(Self { zh, en, lang_tag })
    }

    pub fn en_or_zh(&self) -> &OcrEngine {
        self.en.as_ref().unwrap_or(&self.zh)
    }
}

pub(crate) fn recognize_gray_lines(engine: &OcrEngine, img: &GrayImage) -> Result<Vec<OcrLineBox>> {
    let writer = DataWriter::new().map_err(err)?;
    writer.WriteBytes(img.as_raw()).map_err(err)?;
    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &writer.DetachBuffer().map_err(err)?,
        BitmapPixelFormat::Gray8,
        img.width() as i32,
        img.height() as i32,
        BitmapAlphaMode::Ignore,
    )
    .map_err(err)?;
    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(err)?
        .join()
        .map_err(err)?;
    let lines = result.Lines().map_err(err)?;
    let mut out = Vec::with_capacity(lines.Size().unwrap_or(0) as usize);
    for line in lines {
        let text = line.Text().map_err(err)?.to_string();
        let mut words = Vec::new();
        let mut y_sum = 0.0f32;
        let mut count = 0usize;
        if let Ok(wlist) = line.Words() {
            for word in wlist {
                if let (Ok(wt), Ok(rect)) = (word.Text(), word.BoundingRect()) {
                    y_sum += rect.Y + rect.Height * 0.5;
                    count += 1;
                    words.push(OcrWordBox {
                        text: wt.to_string(),
                        x: rect.X,
                        y: rect.Y,
                        w: rect.Width,
                        h: rect.Height,
                    });
                }
            }
        }
        let y_center = if count > 0 { y_sum / count as f32 } else { 0.0 };
        out.push(OcrLineBox {
            text,
            words,
            y_center,
        });
    }
    Ok(out)
}

#[derive(Clone, Copy)]
struct NormRect {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

impl NormRect {
    fn to_pixels(self, w: u32, h: u32) -> (u32, u32, u32, u32) {
        let px0 = ((self.x0 * w as f64).floor() as u32).min(w.saturating_sub(1));
        let py0 = ((self.y0 * h as f64).floor() as u32).min(h.saturating_sub(1));
        let px1 = ((self.x1 * w as f64).ceil() as u32).clamp(px0 + 1, w);
        let py1 = ((self.y1 * h as f64).ceil() as u32).clamp(py0 + 1, h);
        (px0, py0, px1 - px0, py1 - py0)
    }
}

fn mean_luma_roi(rgb: &RgbImage, roi: NormRect) -> f64 {
    let (rx, ry, rw, rh) = roi.to_pixels(rgb.width(), rgb.height());
    let mut sum = 0u64;
    let mut cnt = 0u64;
    for y in (ry..ry + rh).step_by(2) {
        for x in (rx..rx + rw).step_by(2) {
            let p = rgb.get_pixel(x, y).0;
            sum += (u64::from(p[0]) * 299 + u64::from(p[1]) * 587 + u64::from(p[2]) * 114) / 1000;
            cnt += 1;
        }
    }
    if cnt == 0 {
        255.0
    } else {
        sum as f64 / cnt as f64
    }
}

/// Bilinear crop + resize + horizontal unslant transform for right-leaning italic text.
fn warp_crop_rgb(rgb: &RgbImage, rx: u32, ry: u32, rw: u32, rh: u32, scale: f64, unslant: f64) -> RgbImage {
    let out_w = ((rw as f64 * scale).round() as u32).max(16);
    let out_h = ((rh as f64 * scale).round() as u32).max(16);
    let max_x = (rgb.width() - 1) as f64;
    let max_y = (rgb.height() - 1) as f64;
    let mut out = RgbImage::new(out_w, out_h);
    let h_f = out_h as f64;
    let x_min = rx as f64;
    let x_max = (rx + rw - 1) as f64;
    let y_min = ry as f64;
    let y_max = (ry + rh - 1) as f64;

    for oy in 0..out_h {
        let sy = (y_min + (oy as f64 + 0.5) / scale - 0.5).clamp(0.0, max_y).clamp(y_min, y_max);
        let y0 = sy.floor() as u32;
        let y1 = (y0 + 1).min(rgb.height() - 1);
        let fy = sy - y0 as f64;
        // Top leans right: shift top left in dst -> sample further right at top (smaller oy)
        let shear_shift = unslant * (h_f - oy as f64) / scale;
        for ox in 0..out_w {
            let sx = (x_min + ox as f64 / scale + shear_shift - unslant * h_f * 0.5 / scale)
                .clamp(0.0, max_x);
            // Keep within crop bounds cleanly by clamping to ROI edges
            let sx = sx.clamp(x_min, x_max);
            let x0 = sx.floor() as u32;
            let x1 = (x0 + 1).min(rgb.width() - 1);
            let fx = sx - x0 as f64;

            let p00 = rgb.get_pixel(x0, y0).0;
            let p10 = rgb.get_pixel(x1, y0).0;
            let p01 = rgb.get_pixel(x0, y1).0;
            let p11 = rgb.get_pixel(x1, y1).0;
            let mut dst = [0u8; 3];
            for c in 0..3 {
                let top = f64::from(p00[c]) * (1.0 - fx) + f64::from(p10[c]) * fx;
                let bot = f64::from(p01[c]) * (1.0 - fx) + f64::from(p11[c]) * fx;
                dst[c] = (top * (1.0 - fy) + bot * fy).round().clamp(0.0, 255.0) as u8;
            }
            out.put_pixel(ox, oy, image::Rgb(dst));
        }
    }
    out
}

const MARGIN: u32 = 20;

fn pad_white_margin(gray: &GrayImage) -> GrayImage {
    let w = gray.width() + MARGIN * 2;
    let h = gray.height() + MARGIN * 2;
    let mut out = GrayImage::from_pixel(w, h, Luma([255]));
    for y in 0..gray.height() {
        for x in 0..gray.width() {
            out.put_pixel(x + MARGIN, y + MARGIN, *gray.get_pixel(x, y));
        }
    }
    out
}

pub(crate) fn prep_panel_gray(rgb: &RgbImage, rx: u32, ry: u32, rw: u32, rh: u32, scale: f64, unslant: f64) -> GrayImage {
    let warped = warp_crop_rgb(rgb, rx, ry, rw, rh, scale, unslant);
    let w = warped.width();
    let h = warped.height();
    let mut vals = Vec::with_capacity((w * h) as usize);
    let mut hist = [0u32; 256];
    for p in warped.pixels() {
        let m = p.0[0].max(p.0[1]).max(p.0[2]);
        vals.push(m);
        hist[m as usize] += 1;
    }
    let total = u64::from(vals.len() as u32);
    let mut acc = 0u64;
    let (mut p10, mut p25, mut p50, mut p99) = (0u8, 0u8, 0u8, 255u8);
    for (i, &c) in hist.iter().enumerate() {
        acc += u64::from(c);
        let idx = i as u8;
        if acc <= total / 10 {
            p10 = idx;
        }
        if acc <= total / 4 {
            p25 = idx;
        }
        if acc <= total / 2 {
            p50 = idx;
        }
        if acc * 1000 <= total * 992 {
            p99 = idx;
        }
    }
    let mut out = GrayImage::new(w, h);
    if p50 <= 150 {
        let low = p25.max(p10.saturating_add(10)).max(25);
        let high = p99.max(low.saturating_add(35));
        let span = f64::from(high - low);
        let mut lut = [0u8; 256];
        for (i, slot) in lut.iter_mut().enumerate() {
            let v = i as u8;
            *slot = if v <= low {
                255
            } else if v >= high {
                0
            } else {
                (255.0 * f64::from(high - v) / span).round() as u8
            };
        }
        for (i, &v) in vals.iter().enumerate() {
            out.put_pixel(i as u32 % w, i as u32 / w, Luma([lut[v as usize]]));
        }
    } else {
        let low = p10;
        let high = p99.max(low.saturating_add(40));
        let span = f64::from(high - low);
        for (i, &v) in vals.iter().enumerate() {
            let mapped = if v <= low {
                0
            } else if v >= high {
                255
            } else {
                (255.0 * f64::from(v - low) / span).round() as u8
            };
            out.put_pixel(i as u32 % w, i as u32 / w, Luma([mapped]));
        }
    }
    pad_white_margin(&out)
}

fn prep_hud_gray(rgb: &RgbImage, rx: u32, ry: u32, rw: u32, rh: u32, scale: f64, unslant: f64) -> GrayImage {
    let warped = warp_crop_rgb(rgb, rx, ry, rw, rh, scale, unslant);
    let w = warped.width() as usize;
    let h = warped.height() as usize;
    let mut white = vec![0i32; w * h];
    for y in 0..h {
        for x in 0..w {
            let p = warped.get_pixel(x as u32, y as u32).0;
            let mn = i32::from(p[0].min(p[1]).min(p[2]));
            let mx = i32::from(p[0].max(p[1]).max(p[2]));
            white[y * w + x] = (mn - (mx - mn) / 2).max(0);
        }
    }
    // 2D integral image for O(1) box blur (radius = 10)
    let stride = w + 1;
    let mut sat = vec![0i64; (h + 1) * stride];
    for y in 0..h {
        let mut row_sum = 0i64;
        for x in 0..w {
            row_sum += i64::from(white[y * w + x]);
            sat[(y + 1) * stride + x + 1] = sat[y * stride + x + 1] + row_sum;
        }
    }
    let rad = 10usize;
    let mut out = GrayImage::new(w as u32, h as u32);
    for y in 0..h {
        let y0 = y.saturating_sub(rad);
        let y1 = (y + rad + 1).min(h);
        for x in 0..w {
            let x0 = x.saturating_sub(rad);
            let x1 = (x + rad + 1).min(w);
            let area = ((y1 - y0) * (x1 - x0)) as i64;
            let sum = sat[y1 * stride + x1] - sat[y0 * stride + x1] - sat[y1 * stride + x0]
                + sat[y0 * stride + x0];
            let bg = (sum / area) as i32;
            let wv = white[y * w + x];
            let enh = ((wv - bg) * 3 + (wv - 175).max(0) * 2).clamp(0, 255);
            let inv = if enh <= 55 {
                255
            } else if enh >= 170 {
                0
            } else {
                (255 * (170 - enh) / 115) as u8
            };
            out.put_pixel(x as u32, y as u32, Luma([inv]));
        }
    }
    pad_white_margin(&out)
}

pub(crate) fn normalize_ocr_text(raw: &str) -> String {
    let mapped: Vec<char> = raw
        .chars()
        .map(|c| match c {
            '０'..='９' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
            '：' => ':',
            '，' => ',',
            '．' | '。' => '.',
            '％' => '%',
            '／' => '/',
            _ => c,
        })
        .collect();
    let mut out = String::with_capacity(raw.len());
    for (i, &c) in mapped.iter().enumerate() {
        let prev = i.checked_sub(1).and_then(|j| mapped.get(j)).copied();
        let next = mapped.get(i + 1).copied();
        // Convert middle-dot separators between digits (ignoring spaces) into decimal point
        if matches!(c, '·' | '•' | '∙' | '⋅' | '‧') {
            let p_dig = mapped[..i].iter().rev().find(|ch| !ch.is_whitespace()).is_some_and(|ch| ch.is_ascii_digit());
            let n_dig = mapped[i + 1..].iter().find(|ch| !ch.is_whitespace()).is_some_and(|ch| ch.is_ascii_digit());
            if p_dig && n_dig {
                out.push('.');
                continue;
            }
        }
        // I/l/| near digits/separators -> "1" (e.g. "774.IT" -> "774.1T", "I,032,076" -> "1,032,076")
        if matches!(c, 'I' | 'l' | '|' | '!')
            && (prev.is_none_or(|p| p.is_whitespace() || matches!(p, ',' | ':' | '.'))
                || next.is_some_and(|n| matches!(n, ',' | '.' | 'T') || n.is_ascii_digit()))
        {
            out.push('1');
            continue;
        }
        // "84L4" -> "841.4"
        if c == 'L' && prev.is_some_and(|p| p.is_ascii_digit()) && next.is_some_and(|n| n.is_ascii_digit()) {
            out.push('1');
            out.push('.');
            continue;
        }
        out.push(c);
    }
    out
}

fn clean_compact_num_str(s: &str) -> String {
    let mut out = String::new();
    for c in normalize_ocr_text(s).chars() {
        if c.is_whitespace() {
            continue;
        }
        out.push(c);
    }
    out
}

fn extract_number_with_unit(s: &str) -> Option<(f64, bool)> {
    let compact = clean_compact_num_str(s);
    let chars: Vec<char> = compact.chars().collect();
    let start = chars.iter().position(|c| c.is_ascii_digit())?;
    let mut end = start;
    while end < chars.len() && (chars[end].is_ascii_digit() || matches!(chars[end], '.' | ',')) {
        end += 1;
    }
    let num_raw: String = chars[start..end].iter().collect();
    let trimmed = num_raw.trim_matches(|c| c == '.' || c == ',');
    if trimmed.is_empty() {
        return None;
    }
    let val = trimmed.replace(',', "").parse::<f64>().ok()?;
    let unit_char = chars.get(end).copied();
    let (mult, has_wan_or_yi) = match unit_char {
        Some('亿' | '億') => (1e8, true),
        Some('万' | '萬') => (1e4, true),
        Some('K' | 'k') => (1e3, false),
        Some('M' | 'm') => (1e6, false),
        Some('B' | 'b') => (1e9, false),
        _ => (1.0, false),
    };
    let out = val * mult;
    (out.is_finite() && out >= 0.0).then_some((out, has_wan_or_yi))
}

fn canonical_skill_name(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| {
            matches!(
                c,
                '`' | '\''
                    | '"'
                    | '《'
                    | '》'
                    | '·'
                    | '-'
                    | '、'
                    | '～'
                    | '~'
                    | '，'
                    | '/'
                    | '\\'
                    | '／'
                    | ' '
                    | '\t'
            )
        })
        .replace('…', "")
        .replace("...", "")
        .replace('，', "")
        .replace(['/', '\\', '／'], "")
        .replace(' ', "");
    if trimmed.is_empty() {
        return String::new();
    }
    let rules: &[(&[&str], &str)] = &[
        (&["拨雪寻春", "披雪寻春", "拔雪寻春", "雪寻春"], "拨雪寻春"),
        (&["横刀安西军", "横刃安西军", "横刀安", "横刃安"], "横刀安西军"),
        (&["陌刀安西军", "陌刃安西军", "陌安西军", "陌刀安", "陌刃安"], "陌刀安西军"),
        (&["冢上霜", "家上霜", "豕上霜", "蒙上霜"], "冢上霜"),
        (&["千灯一月", "干灯一月", "灯一月", "千灯"], "千灯一月"),
        (&["衍九矢", "行九矢", "街九矢"], "衍九矢"),
        (&["箫吟千浪", "箫吟于浪", "笑吟千浪", "箫吟"], "箫吟千浪"),
        (&["荡八荒·极", "荡八荒", "八荒·极", "八荒", "八芒"], "荡八荒·极"),
        (&["白刃杀将·斩", "白刃杀将斩"], "白刃杀将·斩"),
        (&["白刃杀将"], "白刃杀将"),
        (&["飞鸿踏雪"], "飞鸿踏雪"),
        (&["泉下冻"], "泉下冻"),
        (&["燃此魂"], "燃此魂"),
        (&["唤千军"], "唤千军"),
        (&["焚此心"], "焚此心"),
        (&["退亦有方"], "退亦有方"),
        (&["无以为家"], "无以为家"),
        (&["万军破"], "万军破"),
        (&["次三衡径数"], "次三衡径数"),
        (&["纵横剑"], "纵横剑"),
        (&["痴障"], "痴障"),
        (&["贪祸"], "贪祸"),
        (&["牵绳引刃"], "牵绳引刃"),
        (&["安西军"], "安西军"),
    ];
    for (patterns, canon) in rules {
        if patterns.iter().any(|p| trimmed.contains(p)) {
            return (*canon).to_string();
        }
    }
    // Single-character difference match against common known skills (>=3 chars)
    let known = [
        "拨雪寻春", "横刀安西军", "陌刀安西军", "冢上霜", "千灯一月", "衍九矢",
        "箫吟千浪", "荡八荒·极", "白刃杀将·斩", "白刃杀将", "飞鸿踏雪", "泉下冻",
        "燃此魂", "唤千军", "焚此心", "退亦有方", "无以为家", "万军破",
        "次三衡径数", "纵横剑", "痴障", "贪祸", "牵绳引刃",
    ];
    let t_chars: Vec<char> = trimmed.chars().collect();
    for cand in known {
        let c_chars: Vec<char> = cand.chars().collect();
        if t_chars.len() == c_chars.len() && t_chars.len() >= 3 {
            let diff = t_chars.iter().zip(&c_chars).filter(|(a, b)| a != b).count();
            if diff <= 1 {
                return cand.to_string();
            }
        }
    }
    trimmed
}

fn parse_clock_seconds(raw: &str) -> Option<f64> {
    let norm = normalize_ocr_text(raw);
    let compact: String = norm
        .chars()
        .filter(|c| c.is_ascii_digit() || matches!(c, ':' | '.'))
        .collect();
    if let Some((m_s, s_s)) = compact.split_once(':') {
        let m = m_s.trim_matches('.').parse::<u32>().ok()?;
        let s_digits: String = s_s.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect();
        let s = s_digits.parse::<f64>().ok()?;
        if m <= 60 && s < 60.0 {
            return Some(f64::from(m) * 60.0 + s);
        }
    }
    None
}

fn parse_percent_token(raw: &str) -> Option<f64> {
    let norm = normalize_ocr_text(raw).replace("0/0", "%").replace("0/o", "%").replace("0/O", "%");
    let compact: String = norm.chars().filter(|c| !c.is_whitespace()).collect();
    let num_part: String = compact
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    if num_part.is_empty() {
        return None;
    }
    let v = num_part.parse::<f64>().ok()?;
    (0.0..=100.0).contains(&v).then_some(v)
}

fn extract_hud(
    rgb: &RgbImage,
    engines: &OcrEngines,
    scale: f64,
) -> (Vec<f64>, Vec<f64>, Vec<(String, f64)>, Vec<String>) {
    let mut dmg_cands = Vec::new();
    let mut dps_cands = Vec::new();
    let mut hud_skills = Vec::new();
    let mut notes = Vec::new();

    // 1. HUD headline (DPS & Total Damage)
    let head_roi = NormRect { x0: 0.010, y0: 0.042, x1: 0.178, y1: 0.168 };
    let (hx, hy, hw, hh) = head_roi.to_pixels(rgb.width(), rgb.height());
    let head_gray = prep_hud_gray(rgb, hx, hy, hw, hh, scale.max(2.0), 0.0);
    let zh_head = recognize_gray_lines(&engines.zh, &head_gray).unwrap_or_default();
    let en_head = engines
        .en
        .as_ref()
        .and_then(|e| recognize_gray_lines(e, &head_gray).ok())
        .unwrap_or_default();

    let mut has_hud_dps_line = false;
    for line in &zh_head {
        let t = clean_compact_num_str(&line.text);
        if t.contains("训练设置") || t.contains("设置") {
            continue;
        }
        notes.push(format!("[HUD-H] {}", line.text));
        if t.contains("/秒") || t.contains("/杉") || t.contains("/秽") || t.contains("/禾") || t.contains("/S") {
            has_hud_dps_line = true;
            if let Some((v, false)) = extract_number_with_unit(&t) {
                if v >= 10_000.0 {
                    dps_cands.push(v);
                }
            }
        } else if t.contains("总伤") || t.contains("伤") || t.contains('万') || t.contains('亿') {
            if let Some((v, has_unit)) = extract_number_with_unit(&t) {
                if has_unit {
                    dmg_cands.push(v);
                }
            }
        }
    }
    for line in &en_head {
        let t = clean_compact_num_str(&line.text);
        if let Some((v, _)) = extract_number_with_unit(&t) {
            if has_hud_dps_line && t.contains(',') && !t.contains('.') && v >= 10_000.0 && v < 1_000_000.0 {
                dps_cands.push(v);
            } else if t.contains('.') && (t.ends_with('T') || t.ends_with('7') || t.len() <= 7) && (10.0..=50_000.0).contains(&v) {
                // e.g. "856.8T" where T is 万
                if t.ends_with('T') {
                    dmg_cands.push(v * 1e4);
                } else if let Some(stripped) = t.strip_suffix('7') {
                    if let Some((sv, _)) = extract_number_with_unit(stripped) {
                        if stripped.contains('.') {
                            dmg_cands.push(sv * 1e4);
                        }
                    }
                } else {
                    dmg_cands.push(v * 1e4);
                }
            }
        }
    }

    // 2. HUD top-3 skills bar (upright ZH names + unslanted EN exact integer damages)
    let bar_roi = NormRect { x0: 0.010, y0: 0.115, x1: 0.178, y1: 0.285 };
    let (bx, by, bw, bh) = bar_roi.to_pixels(rgb.width(), rgb.height());
    let bar_up = prep_hud_gray(rgb, bx, by, bw, bh, scale, 0.0);
    let bar_it = prep_hud_gray(rgb, bx, by, bw, bh, scale, 0.16);
    let zh_bar = recognize_gray_lines(&engines.zh, &bar_up).unwrap_or_default();
    let en_bar = recognize_gray_lines(engines.en_or_zh(), &bar_it).unwrap_or_default();

    let left_limit = bar_up.width() as f32 * 0.56;
    let right_floor = bar_up.width() as f32 * 0.42;

    let mut names: Vec<(f32, String)> = Vec::new();
    for line in &zh_bar {
        let left_words: String = line
            .words
            .iter()
            .filter(|w| w.x < left_limit)
            .map(|w| w.text.as_str())
            .collect();
        let name = canonical_skill_name(&left_words);
        let han_count = name
            .chars()
            .filter(|c| ('\u{4e00}'..='\u{9fff}').contains(c))
            .count();
        if han_count >= 2
            && !["训练", "总伤", "伤害", "重置", "统计"].iter().any(|k| name.contains(k))
        {
            names.push((line.y_center, name));
        }
    }

    let mut nums: Vec<(f32, f64)> = Vec::new();
    for line in &en_bar {
        let right_words: String = line
            .words
            .iter()
            .filter(|w| w.x > right_floor)
            .map(|w| w.text.as_str())
            .collect();
        let candidate = if right_words.is_empty() {
            line.text.as_str()
        } else {
            right_words.as_str()
        };
        let compact = clean_compact_num_str(candidate);
        if compact.contains(',') && !compact.contains('.') {
            if let Some((v, false)) = extract_number_with_unit(&compact) {
                if v >= 1_000.0 {
                    nums.push((line.y_center, v));
                }
            }
        }
    }
    // Fallback from upright zh right side if en missed any
    if nums.len() < names.len() {
        for line in &zh_bar {
            let right_words: String = line
                .words
                .iter()
                .filter(|w| w.x > right_floor)
                .map(|w| w.text.as_str())
                .collect();
            let compact = clean_compact_num_str(&right_words);
            if compact.contains(',') {
                if let Some((v, false)) = extract_number_with_unit(&compact) {
                    if v >= 10_000.0 && nums.iter().all(|(y, _)| (y - line.y_center).abs() > 16.0) {
                        nums.push((line.y_center, v));
                    }
                }
            }
        }
    }

    let y_tol = 28.0 * scale as f32;
    for (ny, name) in names {
        if let Some((_, val)) = nums
            .iter()
            .filter(|(vy, _)| (vy - ny).abs() <= y_tol)
            .min_by(|a, b| (a.0 - ny).abs().total_cmp(&(b.0 - ny).abs()))
        {
            if !hud_skills.iter().any(|(n, _)| n == &name) {
                let mut fixed = *val;
                if let Some((_, prev)) = hud_skills.last() {
                    if fixed > *prev {
                        let s = format!("{}", fixed.round() as u64);
                        if let Some(rest) = s.strip_prefix('7') {
                            if let Ok(cand) = format!("1{rest}").parse::<f64>() {
                                if cand <= *prev {
                                    fixed = cand;
                                }
                            }
                        }
                    }
                }
                hud_skills.push((name, fixed));
            }
        }
    }

    (dmg_cands, dps_cands, hud_skills, notes)
}

fn extract_right_header(
    rgb: &RgbImage,
    engines: &OcrEngines,
    scale: f64,
) -> (Vec<f64>, Vec<f64>, Vec<f64>, Vec<String>) {
    let mut dmg_cands = Vec::new();
    let mut dps_cands = Vec::new();
    let mut dur_cands = Vec::new();
    let mut notes = Vec::new();

    // 1. Duration zone: top-right "用时01:00" (below bright banner glow)
    let dur_roi = NormRect { x0: 0.880, y0: 0.238, x1: 0.992, y1: 0.282 };
    let (dx, dy, dw, dh) = dur_roi.to_pixels(rgb.width(), rgb.height());
    let dur_up = prep_panel_gray(rgb, dx, dy, dw, dh, scale * 1.2, 0.0);
    let dur_it = prep_panel_gray(rgb, dx, dy, dw, dh, scale * 1.4, 0.16);
    for line in recognize_gray_lines(&engines.zh, &dur_up).unwrap_or_default() {
        notes.push(format!("[RP-DUR] {}", line.text));
        if let Some(sec) = parse_clock_seconds(&line.text) {
            dur_cands.push(sec);
        }
    }
    for line in recognize_gray_lines(engines.en_or_zh(), &dur_it).unwrap_or_default() {
        if let Some(sec) = parse_clock_seconds(&line.text) {
            dur_cands.push(sec);
        } else {
            // Handle "01.00" or "1•.00" recognized with dot instead of colon
            let c = clean_compact_num_str(&line.text).replace('•', "");
            if let Some((a, b)) = c.split_once('.') {
                if !a.is_empty() && a.len() <= 2 && b.len() == 2 {
                    if let (Ok(m), Ok(s)) = (a.parse::<u32>(), b.parse::<u32>()) {
                        if m <= 60 && s < 60 {
                            dur_cands.push(f64::from(m * 60 + s));
                        }
                    }
                }
            }
        }
    }

    // 2. Headline DPS & Total Damage (strictly left of ring chart x < 0.892)
    let head_roi = NormRect { x0: 0.722, y0: 0.305, x1: 0.892, y1: 0.445 };
    let (hx, hy, hw, hh) = head_roi.to_pixels(rgb.width(), rgb.height());
    let head_up = prep_panel_gray(rgb, hx, hy, hw, hh, scale, 0.0);
    let head_it = prep_panel_gray(rgb, hx, hy, hw, hh, scale * 1.25, 0.16);
    let zh_lines = recognize_gray_lines(&engines.zh, &head_up).unwrap_or_default();
    let en_lines = recognize_gray_lines(engines.en_or_zh(), &head_it).unwrap_or_default();

    let h_mid = head_up.height() as f32 * 0.56;
    for line in &zh_lines {
        notes.push(format!("[RP-HEAD-ZH] {}", line.text));
        let t = clean_compact_num_str(&line.text);
        if t.contains("/秒") || t.contains("/杉") || (line.y_center < h_mid && t.contains(',')) {
            if let Some((v, false)) = extract_number_with_unit(&t) {
                if v >= 100.0 {
                    dps_cands.push(v);
                }
            }
        } else if t.contains("总") || t.contains("伤") || t.contains('万') || t.contains('亿') {
            if let Some((v, has_unit)) = extract_number_with_unit(&t) {
                dmg_cands.push(if has_unit { v } else { v * 1e4 });
            }
        }
    }
    let en_mid = head_it.height() as f32 * 0.56;
    for line in &en_lines {
        notes.push(format!("[RP-HEAD-EN] {}", line.text));
        let t = clean_compact_num_str(&line.text);
        if line.y_center < en_mid {
            if let Some((v, false)) = extract_number_with_unit(&t) {
                if v >= 1_000.0 && v < 1_000_000.0 {
                    dps_cands.push(v);
                } else if v >= 1_000_000.0 {
                    // Comma occasionally misread as '1' -> e.g. 1401636 -> 140636
                    let digits: String = t.chars().filter(|c| c.is_ascii_digit()).collect();
                    if digits.len() == 7 && digits.as_bytes()[3] == b'1' {
                        if let Ok(fixed) = format!("{}{}", &digits[..3], &digits[4..]).parse::<f64>() {
                            dps_cands.push(fixed);
                        }
                    }
                }
            }
        } else {
            let trimmed = t.trim_end_matches(|c: char| matches!(c, 'T' | '7' | '+' | '*'));
            if let Some((v, _)) = extract_number_with_unit(trimmed) {
                if (10.0..=50_000.0).contains(&v) {
                    dmg_cands.push(v * 1e4);
                }
            }
        }
    }

    (dmg_cands, dps_cands, dur_cands, notes)
}

fn parse_count_word(raw: &str) -> Option<u32> {
    let norm = normalize_ocr_text(raw).replace("IO", "10").replace("lO", "10").replace("I0", "10");
    let digits: String = norm.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 5 {
        return None;
    }
    digits.parse::<u32>().ok().filter(|&v| v > 0 && v < 10_000)
}

fn parse_skill_dmg_token(raw: &str, has_wan_hint: bool) -> Option<f64> {
    let norm = clean_compact_num_str(raw);
    let cleaned = norm.trim_end_matches(|c: char| matches!(c, 'T' | 't' | '+' | '/' | '*'));
    if let Some((v, has_unit)) = extract_number_with_unit(cleaned) {
        if has_unit {
            return Some(v);
        }
        if has_wan_hint || norm.ends_with('T') {
            // e.g. "347.3T" -> 347.3 * 1e4; or "347.37" where trailing '7' is misread '万'
            if let Some((before_dot, after_dot)) = cleaned.split_once('.') {
                if after_dot.len() == 2 && after_dot.ends_with('7') {
                    if let Ok(fixed) = format!("{before_dot}.{}", &after_dot[..1]).parse::<f64>() {
                        return Some(fixed * 1e4);
                    }
                }
            }
            return Some(v * 1e4);
        }
        if v >= 1_000.0 {
            return Some(v);
        }
    }
    None
}

fn extract_right_skills(
    rgb: &RgbImage,
    engines: &OcrEngines,
    scale: f64,
    total_damage: Option<f64>,
) -> (Vec<SkillBreakdown>, Vec<String>) {
    let mut notes = Vec::new();
    let name_roi = NormRect { x0: 0.722, y0: 0.585, x1: 0.824, y1: 0.920 };
    let num_roi = NormRect { x0: 0.818, y0: 0.585, x1: 0.985, y1: 0.920 };

    let (nx, ny, nw, nh) = name_roi.to_pixels(rgb.width(), rgb.height());
    let name_gray = prep_panel_gray(rgb, nx, ny, nw, nh, scale, 0.0);
    let name_lines = recognize_gray_lines(&engines.zh, &name_gray).unwrap_or_default();

    let (mx, my, mw, mh) = num_roi.to_pixels(rgb.width(), rgb.height());
    let num_it = prep_panel_gray(rgb, mx, my, mw, mh, scale * 1.15, 0.17);
    let num_up = prep_panel_gray(rgb, mx, my, mw, mh, scale, 0.0);
    let en_lines = recognize_gray_lines(engines.en_or_zh(), &num_it).unwrap_or_default();
    let zh_lines = recognize_gray_lines(&engines.zh, &num_up).unwrap_or_default();

    // Collect word-level cells normalized to [0..1] in Y so name/num crops align precisely
    let norm_y = |y: f32, img_h: u32| -> f32 {
        (y - MARGIN as f32) / (img_h.saturating_sub(MARGIN * 2)).max(1) as f32
    };
    let norm_x = |x: f32, img_w: u32| -> f32 {
        (x - MARGIN as f32) / (img_w.saturating_sub(MARGIN * 2)).max(1) as f32
    };

    let mut skill_rows: Vec<(f32, String)> = Vec::new();
    for line in &name_lines {
        let yr = norm_y(line.y_center, name_gray.height());
        if yr < 0.14 || yr > 0.95 {
            continue;
        }
        let canon = canonical_skill_name(&line.text);
        let han_count = canon.chars().filter(|c| ('\u{4e00}'..='\u{9fff}').contains(c)).count();
        if han_count >= 2 && !["技能", "次数", "总伤", "占比", "概览", "详情"].contains(&canon.as_str()) {
            notes.push(format!("[TBL-NAME] {canon}"));
            skill_rows.push((yr, canon));
        }
    }

    #[derive(Default)]
    struct RowCells {
        counts: Vec<u32>,
        en_dmgs: Vec<(f64, bool)>,
        zh_dmgs: Vec<f64>,
        shares: Vec<f64>,
    }

    let mut cells: Vec<RowCells> = (0..skill_rows.len()).map(|_| RowCells::default()).collect();
    let y_tol = 0.065f32;

    for line in &en_lines {
        for word in &line.words {
            let yr = norm_y(word.y + word.h * 0.5, num_it.height());
            let xr = norm_x(word.x + word.w * 0.5, num_it.width());
            let Some((idx, _)) = skill_rows
                .iter()
                .enumerate()
                .filter(|(_, (ry, _))| (*ry - yr).abs() <= y_tol)
                .min_by(|a, b| (a.1 .0 - yr).abs().total_cmp(&(b.1 .0 - yr).abs()))
            else {
                continue;
            };
            if xr < 0.34 {
                if let Some(c) = parse_count_word(&word.text) {
                    cells[idx].counts.push(c);
                }
            } else if xr < 0.71 {
                let has_t = word.text.ends_with('T') || word.text.ends_with('t');
                if let Some(d) = parse_skill_dmg_token(&word.text, true) {
                    cells[idx].en_dmgs.push((d, has_t));
                }
            } else if let Some(p) = parse_percent_token(&word.text) {
                if p <= 100.0 {
                    cells[idx].shares.push(p);
                }
            }
        }
    }

    for line in &zh_lines {
        for word in &line.words {
            let yr = norm_y(word.y + word.h * 0.5, num_up.height());
            let xr = norm_x(word.x + word.w * 0.5, num_up.width());
            let Some((idx, _)) = skill_rows
                .iter()
                .enumerate()
                .filter(|(_, (ry, _))| (*ry - yr).abs() <= y_tol)
                .min_by(|a, b| (a.1 .0 - yr).abs().total_cmp(&(b.1 .0 - yr).abs()))
            else {
                continue;
            };
            if xr < 0.34 {
                if cells[idx].counts.is_empty() {
                    if let Some(c) = parse_count_word(&word.text) {
                        cells[idx].counts.push(c);
                    }
                }
            } else if xr < 0.71 {
                if let Some(d) = parse_skill_dmg_token(&word.text, true) {
                    cells[idx].zh_dmgs.push(d);
                }
            } else if cells[idx].shares.is_empty() {
                if let Some(p) = parse_percent_token(&word.text) {
                    if p <= 100.0 {
                        cells[idx].shares.push(p);
                    }
                }
            }
        }
    }

    let mut out = Vec::new();
    for ((row_y, name), row) in skill_rows.into_iter().zip(cells) {
        let count = row.counts.first().copied();
        let raw_share = row.shares.first().copied();
        if row_y > 0.87 && count.is_none() && raw_share.is_none() {
            continue;
        }
        let Some((damage, share_pct)) =
            resolve_skill_row_metrics(&row.en_dmgs, &row.zh_dmgs, raw_share, total_damage)
        else {
            continue;
        };

        out.push(SkillBreakdown {
            name,
            count,
            damage,
            share_pct,
        });
    }

    (out, notes)
}

fn reconcile_skill_share(
    damage: f64,
    raw_share: Option<f64>,
    total_damage: Option<f64>,
) -> Option<f64> {
    if let Some(tot) = total_damage.filter(|t| *t > 0.0) {
        let implied = (damage / tot * 1000.0).round() / 10.0;
        if implied <= 100.5 && raw_share.is_none_or(|p| (p - implied).abs() > 1.5) {
            return Some(implied.min(100.0));
        }
    }
    raw_share
}

fn resolve_skill_row_metrics(
    en_dmgs: &[(f64, bool)],
    zh_dmgs: &[f64],
    raw_share: Option<f64>,
    total_damage: Option<f64>,
) -> Option<(f64, Option<f64>)> {
    let expected = total_damage.zip(raw_share).map(|(tot, pct)| tot * pct / 100.0);
    let primary = en_dmgs
        .iter()
        .map(|(v, _)| *v)
        .chain(zh_dmgs.iter().copied())
        .find(|v| *v > 0.0);

    let damage = if let Some(prim) = primary {
        if let Some(exp) = expected {
            let direct = en_dmgs
                .iter()
                .map(|(v, _)| *v)
                .chain(zh_dmgs.iter().copied())
                .filter(|v| *v > 0.0)
                .min_by(|a, b| (*a - exp).abs().total_cmp(&(*b - exp).abs()))
                .filter(|best| (*best - exp).abs() <= exp * 0.25 + 5_000.0);

            if let Some(best) = direct {
                best
            } else {
                // Italic '1' occasionally misreads as '7' (e.g. 137.4万 -> 737.4万); try flipping each '7'.
                let fixed_7 = en_dmgs
                    .iter()
                    .map(|(v, _)| *v)
                    .chain(zh_dmgs.iter().copied())
                    .flat_map(|v| {
                        let s = format!("{:.1}", v / 1e4);
                        s.match_indices('7')
                            .filter_map(|(idx, _)| {
                                let mut cand = s.clone();
                                cand.replace_range(idx..=idx, "1");
                                cand.parse::<f64>().ok().map(|f| f * 1e4)
                            })
                            .collect::<Vec<_>>()
                    })
                    .min_by(|a, b| (*a - exp).abs().total_cmp(&(*b - exp).abs()))
                    .filter(|best| (*best - exp).abs() <= exp * 0.20 + 5_000.0);

                if let Some(best) = fixed_7 {
                    best
                } else if total_damage.is_none_or(|t| prim <= t * 1.05) {
                    // Measured damage differs sharply from OCR % (e.g. "40.6%" truncated to "7.0%"):
                    // trust the measured damage and recompute share_pct below.
                    prim
                } else {
                    (exp / 1000.0).round() * 1000.0
                }
            }
        } else {
            prim
        }
    } else if let Some(exp) = expected {
        (exp / 1000.0).round() * 1000.0
    } else {
        return None;
    };

    let share_pct = reconcile_skill_share(damage, raw_share, total_damage);
    Some((damage, share_pct))
}

fn extract_composition(rgb: &RgbImage, engines: &OcrEngines, scale: f64) -> Option<HitComposition> {
    let roi = NormRect { x0: 0.525, y0: 0.310, x1: 0.712, y1: 0.665 };
    if mean_luma_roi(rgb, roi) > 105.0 {
        return None;
    }
    let (rx, ry, rw, rh) = roi.to_pixels(rgb.width(), rgb.height());
    let gray = prep_panel_gray(rgb, rx, ry, rw, rh, scale.max(2.0), 0.0);
    let zh_lines = recognize_gray_lines(&engines.zh, &gray).unwrap_or_default();
    let has_labels = zh_lines.iter().any(|l| {
        let c = clean_compact_num_str(&l.text);
        c.contains("会心") || c.contains("会意")
    });
    if !has_labels {
        return None;
    }

    let pct_roi = NormRect { x0: 0.530, y0: 0.310, x1: 0.608, y1: 0.665 };
    let (px, py, pw, ph) = pct_roi.to_pixels(rgb.width(), rgb.height());
    let pct_up = prep_panel_gray(rgb, px, py, pw, ph, scale.max(2.0), 0.0);
    let pct_it = prep_panel_gray(rgb, px, py, pw, ph, scale.max(2.0) * 1.1, 0.16);
    let norm_y = |y: f32, img_h: u32| -> f32 {
        (y - MARGIN as f32) / (img_h.saturating_sub(MARGIN * 2)).max(1) as f32
    };
    let mut pct_points: Vec<(f32, f64)> = Vec::new();
    for pimg in [&pct_it, &pct_up] {
        for l in recognize_gray_lines(engines.en_or_zh(), pimg).unwrap_or_default() {
            if let Some(p) = parse_percent_token(&l.text) {
                pct_points.push((norm_y(l.y_center, pimg.height()), p));
            }
        }
    }
    for l in &zh_lines {
        if let Some(p) = parse_percent_token(&l.text) {
            pct_points.push((norm_y(l.y_center, gray.height()), p));
        }
    }

    let mut comp = HitComposition::default();
    for line in &zh_lines {
        let compact = clean_compact_num_str(&line.text);
        let ly = norm_y(line.y_center, gray.height());
        let pct = parse_percent_token(&compact).or_else(|| {
            pct_points
                .iter()
                .filter(|(py, _)| {
                    let dy = *py - ly;
                    (-0.06..=0.13).contains(&dy)
                })
                .min_by(|a, b| (a.0 - ly).abs().total_cmp(&(b.0 - ly).abs()))
                .map(|x| x.1)
        });
        if compact.contains("会心") && !compact.contains("显示") {
            comp.crit_pct = pct.or(comp.crit_pct);
        } else if compact.contains("会意") && !compact.contains("显示") {
            comp.affinity_pct = pct.or(comp.affinity_pct);
        } else if compact.contains("普通") && !compact.contains("显示") {
            comp.normal_pct = pct.or(comp.normal_pct);
        } else if compact.contains("擦伤") && !compact.contains("显示") {
            comp.abrasion_pct = pct.or(comp.abrasion_pct);
        }
    }

    let sum: f64 = [comp.crit_pct, comp.affinity_pct, comp.normal_pct, comp.abrasion_pct]
        .into_iter()
        .flatten()
        .sum();
    let present = [comp.crit_pct, comp.affinity_pct, comp.normal_pct, comp.abrasion_pct]
        .into_iter()
        .flatten()
        .count();
    if present >= 2 && (92.0..=106.0).contains(&sum) {
        Some(comp)
    } else {
        None
    }
}

fn expand_17_variants(val: f64, is_int: bool) -> Vec<f64> {
    let s = if is_int {
        format!("{}", val.round() as u64)
    } else {
        format!("{val:.1}")
    };
    let mut out = vec![val];
    if s.contains('7') {
        if let Ok(v) = s.replace('7', "1").parse::<f64>() {
            out.push(v);
        }
        for (i, ch) in s.char_indices() {
            if ch == '7' {
                let mut mutated = s.clone();
                mutated.replace_range(i..i + 1, "1");
                if let Ok(v) = mutated.parse::<f64>() {
                    out.push(v);
                }
            }
        }
    }
    if s.contains('1') {
        for (i, ch) in s.char_indices() {
            if ch == '1' {
                let mut mutated = s.clone();
                mutated.replace_range(i..i + 1, "7");
                if let Ok(v) = mutated.parse::<f64>() {
                    out.push(v);
                }
            }
        }
    }
    out
}

fn reconcile_metrics(
    dmg_cands: &[f64],
    dps_cands: &[f64],
    dur_cands: &[f64],
) -> (Option<f64>, Option<f64>, Option<i64>) {
    let mut dmgs = Vec::new();
    for &d in dmg_cands {
        if d > 0.0 && d.is_finite() {
            dmgs.push(d);
            for v in expand_17_variants(d / 1e4, false) {
                dmgs.push(v * 1e4);
            }
            // Handle missed decimal point in 万 (e.g. 8320万 -> 832.0万, 8730万 -> 873.0万 -> 813.0万)
            if d >= 20_000_000.0 && (d / 1e4).fract().abs() < 1e-6 {
                let shifted = d / 10.0;
                dmgs.push(shifted);
                for v in expand_17_variants(shifted / 1e4, false) {
                    dmgs.push(v * 1e4);
                }
            }
        }
    }
    let mut dpss = Vec::new();
    for &p in dps_cands {
        if p > 0.0 && p.is_finite() {
            for v in expand_17_variants(p, true) {
                dpss.push(v);
            }
        }
    }
    let mut durs = Vec::new();
    for &t in dur_cands {
        if (1.0..=3600.0).contains(&t) {
            durs.push(t);
            // Fix 07:00 (420s) <-> 01:00 (60s)
            if (t - 420.0).abs() < 1.0 {
                durs.push(60.0);
            }
        }
    }

    // Score triples (dmg, dps, dur) by consistency dmg ≈ dps * dur AND frequency in raw cands
    if !dmgs.is_empty() && !dpss.is_empty() {
        let dur_pool = if durs.is_empty() { vec![60.0] } else { durs.clone() };
        let mut best: Option<(f64, f64, f64, Option<f64>)> = None;
        for &d in &dmgs {
            for &p in &dpss {
                for &t in &dur_pool {
                    let expected = p * t;
                    let rel_err = (d - expected).abs() / d.max(1.0);
                    let raw_bonus = usize::from(dmg_cands.iter().any(|x| (*x - d).abs() < 2_000.0)) as f64 * 0.004
                        + usize::from(dps_cands.iter().any(|x| (*x - p).abs() < 5.0)) as f64 * 0.005
                        + usize::from(dur_cands.iter().any(|x| (*x - t).abs() < 1.0)) as f64 * 0.002;
                    let score = rel_err - raw_bonus;
                    if best.is_none_or(|b| score < b.0) {
                        let actual_t = if durs.is_empty() {
                            if rel_err < 0.02 { Some(t) } else { Some((d / p).round().clamp(1.0, 3600.0)) }
                        } else {
                            Some(t)
                        };
                        best = Some((score, d, p, actual_t));
                    }
                }
            }
        }
        if let Some((score, d, p, t)) = best {
            if durs.is_empty() && score > 0.03 && d >= 5_000_000.0 && p < 90_000.0 {
                return (Some(d), None, None);
            }
            if score < 0.15 {
                return (Some(d), Some(p), t.map(|s| (s * 1e6).round() as i64));
            }
            if !durs.is_empty() && d >= 5_000_000.0 && p < 90_000.0 {
                let dur_s = if (durs[0] - 420.0).abs() < 1.0 && durs.iter().any(|&x| (x - 60.0).abs() < 1.0) {
                    60.0
                } else {
                    durs[0]
                };
                // Prefer original candidate dmg_cands[0] when dps was corrupted
                let best_dmg = dmg_cands.first().copied().unwrap_or(d);
                return (Some(best_dmg), Some((best_dmg / dur_s).round()), Some((dur_s * 1e6).round() as i64));
            }
        }
    }

    let final_dmg = dmg_cands.first().copied();
    let final_dps = dps_cands.first().copied();
    let final_dur = dur_cands.first().copied().map(|s| (s * 1e6).round() as i64);
    (final_dmg, final_dps, final_dur)
}

fn merge_hud_and_table_skills(
    hud_skills: Vec<(String, f64)>,
    mut table_skills: Vec<SkillBreakdown>,
    total_damage: Option<f64>,
) -> Vec<SkillBreakdown> {
    if table_skills.is_empty() {
        return hud_skills
            .into_iter()
            .map(|(name, dmg)| SkillBreakdown {
                name,
                count: None,
                damage: dmg,
                share_pct: total_damage
                    .filter(|t| *t > 0.0)
                    .map(|t| (dmg / t * 1000.0).round() / 10.0),
            })
            .collect();
    }
    for (hname, hdmg) in hud_skills {
        if let Some(row) = table_skills.iter_mut().find(|r| {
            r.name == hname
                || r.name.starts_with(&hname)
                || hname.starts_with(&r.name)
                || (r.damage - hdmg).abs() <= hdmg * 0.02 + 2_000.0
        }) {
            if hname.chars().count() >= row.name.chars().count() {
                row.name = hname;
            }
            // HUD provides exact integer damage down to 1 digit
            if (row.damage - hdmg).abs() <= hdmg * 0.05 + 5_000.0 {
                row.damage = hdmg;
                row.share_pct = reconcile_skill_share(row.damage, row.share_pct, total_damage);
            }
        }
    }
    table_skills
}

pub(crate) fn recognize_yysls_full(img: &DynamicImage, r: Region) -> Result<Option<OcrRead>> {
    let rgb = img.to_rgb8();
    let engines = OcrEngines::open(&r.language)?;
    let scale = if rgb.width() <= 2560 { 2.0 } else { 1.5 };

    let (hud_dmgs, hud_dpss, hud_skills, mut notes) = extract_hud(&rgb, &engines, scale);

    let right_panel_open = mean_luma_roi(
        &rgb,
        NormRect { x0: 0.74, y0: 0.28, x1: 0.97, y1: 0.82 },
    ) < 88.0;

    let mut all_dmgs = Vec::new();
    let mut all_dpss = Vec::new();
    let mut all_durs = Vec::new();

    if right_panel_open {
        let (rp_dmgs, rp_dpss, rp_durs, rp_notes) = extract_right_header(&rgb, &engines, scale);
        all_dmgs.extend(rp_dmgs);
        all_dpss.extend(rp_dpss);
        all_durs.extend(rp_durs);
        notes.extend(rp_notes);
    }
    all_dmgs.extend(hud_dmgs);
    all_dpss.extend(hud_dpss);

    let (damage, dps, duration_us) = reconcile_metrics(&all_dmgs, &all_dpss, &all_durs);

    let table_skills = if right_panel_open {
        let (skills, tbl_notes) = extract_right_skills(&rgb, &engines, scale, damage);
        notes.extend(tbl_notes);
        skills
    } else {
        Vec::new()
    };

    let skills = merge_hud_and_table_skills(hud_skills, table_skills, damage);
    let composition = extract_composition(&rgb, &engines, scale);

    if damage.is_none() && dps.is_none() && skills.is_empty() {
        return Ok(None);
    }

    let mut summary = Vec::new();
    if let Some(d) = damage {
        summary.push(format!("总伤害 {d:.0}"));
    }
    if let Some(p) = dps {
        summary.push(format!("秒伤 {p:.0}/秒"));
    }
    if let Some(du) = duration_us {
        let sec = du / 1_000_000;
        summary.push(format!("用时 {:02}:{:02}", sec / 60, sec % 60));
    }
    if let Some(c) = &composition {
        summary.push(format!(
            "伤害构成 会心{}% 会意{}% 普通{}% 擦伤{}%",
            c.crit_pct.map(|v| format!("{v:.0}")).unwrap_or_else(|| "-".into()),
            c.affinity_pct.map(|v| format!("{v:.0}")).unwrap_or_else(|| "-".into()),
            c.normal_pct.map(|v| format!("{v:.0}")).unwrap_or_else(|| "-".into()),
            c.abrasion_pct.map(|v| format!("{v:.0}")).unwrap_or_else(|| "-".into()),
        ));
    }
    for sk in &skills {
        let cnt = sk.count.map(|c| format!(" ×{c}")).unwrap_or_default();
        let pct = sk.share_pct.map(|p| format!(" ({p:.1}%)")).unwrap_or_default();
        summary.push(format!("{}{}: {:.0}{}", sk.name, cnt, sk.damage, pct));
    }
    if !notes.is_empty() {
        summary.push(format!("---\n{}", notes.join("\n")));
    }

    Ok(Some(OcrRead {
        text: summary.join("\n"),
        engine_language: engines.lang_tag,
        region: r,
        damage,
        dps,
        duration_us,
        skills,
        composition,
    }))
}

pub(crate) fn enhance_region_ocr(img: &DynamicImage, r: &Region) -> Result<Option<OcrRead>> {
    let rgb = img.to_rgb8();
    let engines = OcrEngines::open(&r.language)?;
    let scale = f64::from(r.scale).max(2.0) * 96.0 / f64::from(r.dpi.max(48));
    let scale = scale.clamp(1.2, 4.0);

    let up = prep_panel_gray(&rgb, r.x, r.y, r.width, r.height, scale, 0.0);
    let it = prep_panel_gray(&rgb, r.x, r.y, r.width, r.height, scale, 0.16);
    let zh_lines = recognize_gray_lines(&engines.zh, &up).unwrap_or_default();
    let en_lines = recognize_gray_lines(engines.en_or_zh(), &it).unwrap_or_default();

    let zh_text: String = zh_lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
    let en_text: String = en_lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
    let combined = format!("{zh_text}\n{en_text}");
    let (mut damage, mut dps, mut duration_us) = crate::screenshot::parse(&combined);

    // Fallback for bare number crops (e.g. user dragged box tightly over "142,455" or "854.7万")
    if damage.is_none() && dps.is_none() {
        let mut bare_dmgs = Vec::new();
        let mut bare_dpss = Vec::new();
        for text in [&en_text, &zh_text] {
            for line in text.lines() {
                let t = clean_compact_num_str(line);
                if let Some((v, has_unit)) = extract_number_with_unit(&t) {
                    if has_unit || v >= 1_000_000.0 {
                        bare_dmgs.push(v);
                    } else if v >= 100.0 {
                        bare_dpss.push(v);
                    }
                }
            }
        }
        damage = bare_dmgs.first().copied();
        dps = bare_dpss.first().copied();
        if duration_us.is_none() {
            duration_us = parse_clock_seconds(&combined).map(|s| (s * 1e6).round() as i64);
        }
    }

    if damage.is_none() && dps.is_none() && duration_us.is_none() {
        return Ok(None);
    }
    Ok(Some(OcrRead {
        text: zh_text.trim().is_empty().then_some(en_text).unwrap_or(zh_text),
        engine_language: engines.lang_tag,
        region: r.clone(),
        damage,
        dps,
        duration_us,
        skills: Vec::new(),
        composition: None,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_strips_slash_noise_for_hud_filtering() {
        let cleaned = canonical_skill_name("过/");
        assert_eq!(cleaned, "过");
        let han_count = cleaned
            .chars()
            .filter(|c| ('\u{4e00}'..='\u{9fff}').contains(c))
            .count();
        assert!(han_count < 2);
        assert_eq!(canonical_skill_name("披雪寻春/"), "拨雪寻春");
    }

    #[test]
    fn resolve_skill_row_fixes_truncated_share_pct() {
        let (dmg, pct) = resolve_skill_row_metrics(
            &[(3_473_000.0, true)],
            &[],
            Some(7.0),
            Some(8_547_000.0),
        )
        .expect("should resolve row");
        assert!((dmg - 3_473_000.0).abs() < 1.0);
        assert_eq!(pct, Some(40.6));
    }

    #[test]
    fn resolve_skill_row_keeps_seven_to_one_correction() {
        let (dmg, pct) = resolve_skill_row_metrics(
            &[(7_374_000.0, true)],
            &[],
            Some(16.1),
            Some(8_547_000.0),
        )
        .expect("should resolve row");
        assert!((dmg - 1_374_000.0).abs() < 1.0);
        assert_eq!(pct, Some(16.1));
    }
}
