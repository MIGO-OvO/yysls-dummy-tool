---
name: 砺衡 · 燕云打桩工作台
description: Ink & Void (玄墨·留白) Neo-Chinese precision desktop workbench for Where Winds Meet rotation authoring, recording refinement, rapid-tap tolerance, and DPS benchmarking.
colors:
  bg-void-light: "#ffffff"
  bg-paper-light: "#f7f6f2"
  bg-void-dark: "#0d0d0d"
  bg-paper-dark: "#151514"
  ink-obsidian-light: "#0d0d0d"
  ink-smoke-light: "#5a5a5a"
  ink-obsidian-dark: "#f2f1ec"
  ink-smoke-dark: "#a3a29c"
  accent-cinnabar-light: "#b93a32"
  accent-cinnabar-dark: "#e06259"
  accent-bamboo-light: "#2f5747"
  accent-bamboo-dark: "#7bc2a6"
  accent-indigo-light: "#2c4a5c"
  accent-indigo-dark: "#8ab8d4"
  accent-ochre-light: "#7d5025"
  accent-ochre-dark: "#e0ae7a"
---

# Design System: 砺衡 · 燕云打桩工作台 (玄墨·留白 Ink & Void)

## Overview

砺衡桌面工作台（`v0.1.15`）采用与水墨剑客 LOGO 视觉一脉相承的 **「玄墨·留白 (Ink & Void)」** 极简新中式高精度工作台架构，彻底脱离毛玻璃材质与高饱和弥散投影，遵循 **60-30-9-1** 水墨比例与 **0px / 2px 刃口几何**，并完整自适应系统浅色（宣纸·昼）与深色（玄墨·夜）外观：

- **60-30-9-1 墨色配比与五阶墨色层级**：
  - **60% 留白 (`--bg`)**：昼 `#ffffff` / 夜 `#0d0d0d`，用于排轴序列主画布、数据面板与标题栏底色，与纯白宣底水墨侠客徽标无缝相融。
  - **30% 宣纸 (`--bg-paper`)**：昼 `#f7f6f2` / 夜 `#151514`，用于 224px 可折叠左侧导航边栏、招式库、右侧精修检查器、时间概览区及表头底色。
  - **9% 焦墨 (`--ink-cta`)**：昼 `#0d0d0d` / 夜 `#f2f1ec`，锚定主行动按钮、选中步骤 1px 聚焦边框、分段控制器高亮态与浮动提示。
  - **≤1% 传统矿物点睛**：严格保留给状态指示与核心标记——朱砂（录制 / 负间隔重叠 / 危险 / 品牌印章「衡」）、竹青（待命就绪 / 8 向方向输入 / OCR 通过）、石青（打桩执行 / 选中步 / 统计基准线）、墨靛（连点簇折叠 / 速点容错）、赭石（非阻断等待 / 后摇提醒）。
- **刃口几何与飞白动效（零玻璃模糊、零弥散阴影）**：
  - 所有容器、面板、排轴步骤行与弹窗使用 `0px` 锐角与 `1px` 清墨分割线（`#d8d7d2` / `#2b2b29`）；按钮、输入框、分段控制器与徽标采用 `2px` 极微圆角。
  - 交互过渡采用快出慢收的飞白曲线（`cubic-bezier(0.16, 1, 0.3, 1)`），无多余弹性或弥散阴影。
- **自动浅色 / 深色与无障碍基线**：完全跟随系统 `prefers-color-scheme`、`prefers-reduced-motion` 与 `prefers-contrast: more`，所有文本与语义控件均满足 **WCAG AA ≥ 4.5:1**（核心焦墨/留白对比度达 `19.4:1`）。

## Color & Contrast Verification

- **宣纸·昼（Light）**：焦墨 `#0d0d0d` / 留白 `#ffffff` `19.4:1`，重墨 `#5a5a5a` / 留白 `6.9:1`，淡墨 `#6b6b6b` / 宣纸 `#f7f6f2` `4.9:1`，朱砂 `#a32e27` / 微底 `#fbf1f0` `6.1:1`，竹青 `#2f5747` / 微底 `#eff5f2` `7.4:1`，石青 `#2c4a5c` / 微底 `#eef3f6` `8.1:1`。
- **玄墨·夜（Dark）**：宣白 `#f2f1ec` / 玄墨 `#0d0d0d` `17.3:1`，次文 `#a3a29c` / 墨纸 `#151514` `7.2:1`，朱砂亮 `#f07c73` / 深微底 `#241514` `6.2:1`，竹青亮 `#7bc2a6` / 深微底 `#131e1a` `7.9:1`，石青亮 `#8ab8d4` / 深微底 `#131b20` `7.6:1`。

## Typography & Layout Rules

- **字体分工**：品牌名「砺衡」、印章「衡」及面板主标题使用衬线栈（`"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif`）确立江湖气象；操作按钮、导航、表格表单使用系统无衬线；所有时刻、按住时长、微秒误差、速点节拍与 DPS 强制 `"Cascadia Mono", ui-monospace` + `tabular-nums`。
- **操作克制**：每个主视图仅保留 1 个 `--ink-cta` 主行动按钮；集成标题栏与游戏内 `400×56px` 穿透悬浮窗保持紧凑尺寸，保证拖动热区与全屏游戏叠加零遮挡。
