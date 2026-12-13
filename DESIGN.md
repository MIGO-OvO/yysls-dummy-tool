---
name: 砺衡 · 燕云打桩工作台
description: Apple Design (macOS 26 / Liquid Glass) desktop workbench for Where Winds Meet rotation authoring, recording refinement, rapid-tap tolerance, and DPS benchmarking.
colors:
  bg-grouped-light: "#f2f2f7"
  bg-cell-light: "#ffffff"
  bg-grouped-dark: "#000000"
  bg-cell-dark: "#1c1c1e"
  label-light: "#000000"
  label-2-light: "rgba(60, 60, 67, 0.73)"
  label-dark: "#ffffff"
  label-2-dark: "rgba(235, 235, 245, 0.6)"
  accent-light: "#007aff"
  accent-fill-light: "#0071ec"
  accent-text-light: "#0062ce"
  accent-dark: "#0a84ff"
  accent-fill-dark: "#0974df"
  accent-text-dark: "#3f9eff"
  green-text-light: "#1b7a34"
  green-text-dark: "#4ee072"
  red-text-light: "#c9231b"
  red-text-dark: "#ff746d"
  indigo-text-light: "#4442b8"
  indigo-text-dark: "#9a99ff"
  orange-text-light: "#a85300"
  orange-text-dark: "#ffbc57"
---

# Design System: 砺衡 · 燕云打桩工作台 (Apple Design / Liquid Glass)

## Overview

砺衡桌面工作台（`v0.1.13`）采用遵循 **Apple Human Interface Guidelines (macOS 26 / Liquid Glass)** 的双层材质工作台架构，彻底脱离冷雾白 Bento 卡片体系，转向系统级原生浅色 / 深色自适应外观：

- **两层材质纪律（`materials.md › Liquid Glass`）**：
  - **功能浮层（仅此处使用 Liquid Glass）**：`48px` 集成标题栏（含实时遥测 LCD 胶囊）、可折叠 `224px` 左侧 Source-List 边栏（含工作台导航与流派方案库）、文档子工具栏、序列顶部多选浮动批改胶囊、8 向方向盘与速点节拍弹窗（Popover）及全局通知胶囊。
  - **内容层（纯语义不透明表面，禁止玻璃模糊）**：`NavigationSplitView` 三栏排轴区与 0.5px 细分割线（`split-views.md › Desktop (macOS)`）、分组圆角容器（`--bg-cell` 承托于 `--bg-grouped`）、macOS 交替行数据表。
- **顶部遥测 LCD 与上置时间概览（`layout.md › Desktop (macOS)`）**：避免在窗口底边放置关键信息与操作控件，将实时遥测胶囊嵌入集成标题栏，将可折叠多轨时间概览置顶于三栏序列之上。
- **自动浅色 / 深色与无障碍基线（`dark-mode.md › Best practices`、`accessibility.md › Vision`）**：应用内不提供外观手动切换开关，完全跟随系统 `prefers-color-scheme`、减弱透明（`prefers-reduced-transparency`）、减弱动态效果（`prefers-reduced-motion`）与增强对比度（`prefers-contrast: more`）。

## Color & Contrast Verification

所有前景文本与交互背景在浅色与深色模式下均经过 `contrast.mjs` 实测，满足 **WCAG AA ≥ 4.5:1**：

- **浅色核心**：主文本/分组底 `18.82:1`，次级文本/单元格 `4.88:1`，次级文本/分组底 `4.59:1`，占位符 `4.60:1`，强调按钮白字/蓝底 `4.59:1`，着色按钮蓝字 `5.01:1`。
- **深色核心**：主文本/分组底 `21.00:1`，次级文本/单元格 `5.95:1`，次级文本/分组底 `6.36:1`，占位符 `5.92:1`，强调按钮白字/蓝底 `4.59:1`，着色按钮蓝字 `4.58:1`。
- **语义状态（必须图标 + 文本 + 色彩共同表达，不依赖单色）**：
  - 系统绿（待命就绪 / 方向激活 / OCR 已读）：浅色 `#1b7a34`（`5.41:1`），深色 `#4ee072`（`8.74:1`）。
  - 系统靛紫（倒计时 / 有限循环 / 窗口速点容错 / 连点簇折叠）：浅色 `#4442b8`（`7.73:1`），深色 `#9a99ff`（`6.29:1`）。
  - 系统橙（非阻断后摇覆盖提示）：浅色 `#a85300`（`5.38:1`），深色 `#ffbc57`（`8.89:1`）。
  - 系统红（手打录制中 / 负间隔重叠冲突 / 危险删除）：浅色 `#c9231b`（`5.62:1`），深色 `#ff746d`（`6.12:1`）。

## Typography & Layout Rules

- **系统字体栈（`typography.md › Using system fonts`）**：正文采用 `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI Variable Text", system-ui, sans-serif`；所有时刻、按住时长、间隔、速点节拍与微秒调度误差强制 `ui-monospace` + `tabular-nums`。
- **按钮克制（`buttons.md › Style` & `Role`）**：每个主视图仅保留 1 个 `--accent-fill` 主行动按钮；危险确认对话框默认聚焦「取消」，破坏性按钮绝不设为默认主按钮。
