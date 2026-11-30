---
name: 砺衡 · 燕云打桩工作台
description: Glacial mist Bento desktop workbench for Where Winds Meet rotation authoring, recording refinement, and DPS benchmarking.
colors:
  glacial-mist: "#F2F6FA"
  pure-surface: "#FFFFFF"
  recessed-mist: "#F6F9FC"
  elevated-mist: "#EDF3F9"
  hairline-border: "#E2EAF2"
  border-strong: "#C9D6E4"
  faint-divider: "#EEF3F8"
  obsidian-ink: "#10141A"
  muted-slate: "#424D5F"
  quiet-slate: "#566478"
  obsidian-cta: "#111418"
  obsidian-hover: "#232933"
  cerulean-azure: "#2F95E6"
  azure-deep: "#1E7AD0"
  azure-text: "#166AB8"
  azure-tint: "#ECF6FE"
  azure-line: "#B5DCFB"
  botanical-matcha: "#8AA62C"
  matcha-text: "#4A630D"
  matcha-tint: "#F1F7E1"
  matcha-line: "#C7DC8B"
  matcha-bright: "#CEE05B"
  matcha-ink: "#1D2905"
  cobalt-iris: "#585CE5"
  iris-text: "#4547C2"
  iris-tint: "#F0F1FE"
  iris-line: "#C5C7FA"
  crisp-coral: "#E0464E"
  coral-text: "#C22733"
  coral-tint: "#FFF1F2"
  coral-line: "#F8B7BC"
  hud-glass: "#111418"
typography:
  display:
    fontFamily: "\"Cascadia Mono\", \"Consolas\", \"Segoe UI Mono\", monospace"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "\"Cascadia Mono\", \"Consolas\", \"Segoe UI Mono\", monospace"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "\"Segoe UI Variable Text\", \"Segoe UI\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "\"Segoe UI Variable Text\", \"Segoe UI\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "\"Segoe UI Variable Text\", \"Segoe UI\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.35
  caption:
    fontFamily: "\"Segoe UI Variable Text\", \"Segoe UI\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.35
  mono:
    fontFamily: "\"Cascadia Mono\", \"Consolas\", \"Segoe UI Mono\", monospace"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  sm: "10px"
  card: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
components:
  button-primary:
    backgroundColor: "{colors.obsidian-cta}"
    textColor: "{colors.pure-surface}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 13px"
  button-primary-hover:
    backgroundColor: "{colors.obsidian-hover}"
    textColor: "{colors.pure-surface}"
  button-accent:
    backgroundColor: "{colors.azure-tint}"
    textColor: "{colors.azure-text}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 13px"
  button-danger:
    backgroundColor: "{colors.coral-tint}"
    textColor: "{colors.coral-text}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 13px"
  card-bento:
    backgroundColor: "{colors.pure-surface}"
    textColor: "{colors.obsidian-ink}"
    rounded: "{rounded.card}"
    padding: "14px"
  input-field:
    backgroundColor: "{colors.pure-surface}"
    textColor: "{colors.obsidian-ink}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  rail-item-active:
    backgroundColor: "{colors.botanical-matcha}"
    textColor: "{colors.pure-surface}"
    rounded: "{rounded.pill}"
    size: "40px"
  telemetry-playing:
    backgroundColor: "{colors.cerulean-azure}"
    textColor: "{colors.pure-surface}"
    rounded: "{rounded.card}"
    padding: "8px 16px"
---

# Design System: 砺衡 · 燕云打桩工作台

## Overview

**Creative North Star: "Glacial Bento Precision Bench"**

砺衡桌面工作台采用明亮通透的瑞士编辑式 Bento 轻盈架构，专为高频切换游戏窗口与桌面排轴的玩家打造。冷雾白画布承托纯白圆角 Bento 卡片、极细纯白左侧图标导航栏与高反差曜石黑胶囊主操作，将复杂的微秒级排轴表、连点折叠精修与多轮秒伤对比收敛为一目了然的冷静仪表台。

本视觉体系彻底摒弃传统工具常见的暗藏青底色与琥珀黄高光，转而以曜石黑锚定操作重心、晴空蓝表达选中与实时执行状态、植萃抹茶绿承担导航激活与正向就绪反馈、钴紫承载非阻断提示、珊瑚红严格保留给录制与危险操作。

**Key Characteristics:**
- 冷雾白画布与纯白 Bento 浮卡形成低噪、高扫描效率的明亮操作场。
- 曜石黑胶囊按钮与底部浮动批改条建立果断的视觉锚点。
- 晴空蓝、植萃抹茶绿、钴紫、珊瑚红各司其职，完全杜绝琥珀黄与暗藏青。
- 所有时间、秒伤与调度误差强制等宽对齐（tabular-nums），数字层级清晰。

## Colors

以极净冷雾白和纯白为基底，用曜石黑锁定主交互，并用晴空蓝、植萃抹茶绿、钴紫与珊瑚红构建清晰的无歧义状态语义。

### Primary
- **Obsidian CTA** (`#111418`, hover `#232933`): 主行动胶囊按钮（保存方案、倒计时录制、生成可编辑轴）、激活态分段开关以及底部浮动多选批改条，提供最高反差的操作重心。
- **Cerulean Azure** (`#2F95E6`, text `#166AB8`, tint `#ECF6FE`): 单列排轴行/间隔选中态、连接线高亮、秒伤数值强调，以及打桩执行期间顶部晴空蓝渐变英雄遥测条。

### Secondary
- **Botanical Matcha** (`#8AA62C`, text `#4A630D`, tint `#F1F7E1`): 左侧导航栏圆形激活徽章、待命就绪状态条、单步 8 向同时方向胶囊（如 `↖ W+A`）、总伤指标与正向增幅标签。

### Tertiary
- **Cobalt Iris** (`#585CE5`, text `#4547C2`, tint `#F0F1FE`): 录制与打桩倒计时、循环节点徽章、连点折叠标记以及非阻断诊断提示，彻底取代琥珀黄。
- **Crisp Coral** (`#E0464E`, text `#C22733`, tint `#FFF1F2`): 正在手打录制状态灯、永久删除确认与重叠报错。

### Neutral
- **Glacial Mist** (`#F2F6FA`): 全局画布与窗口冷启动底色。
- **Pure Surface** (`#FFFFFF`): Bento 卡片、纯白左侧导航栏、标题栏与输入框底色。
- **Recessed Mist** (`#F6F9FC`) & **Elevated Mist** (`#EDF3F9`): 表头、分组底色与悬停态。
- **Hairline Border** (`#E2EAF2`) & **Faint Divider** (`#EEF3F8`): 卡片外框与表格分割线。
- **Obsidian Ink** (`#10141A`), **Muted Slate** (`#424D5F`), **Quiet Slate** (`#566478`): 三级文字层级，正文、次级标签与辅助说明在纯白与冷雾底上均满足 WCAG AA（≥ 4.5:1）。
- **HUD Glass** (`#111418`): 仅用于游戏内置顶穿透悬浮窗（`?hud=1`），确保叠加在 3D 游戏画面上具备稳定可读性。

### Named Rules
**The Zero-Amber-Zero-Navy Rule.** 全站禁止出现暗藏青背景与琥珀黄/金黄色点缀；任何警示或连点提示均改由钴紫或珊瑚红表达。
**The Ink-First Contrast Rule.** 彩色文字在浅色表面一律使用深调文本色令牌（如 `#166AB8`、`#4A630D`、`#4547C2`、`#C22733`），不直接将高明度填充色用于小号文字。

## Typography

**Display Font:** Cascadia Mono (with Consolas, Segoe UI Mono, monospace fallback) — 用于总伤、秒伤与核心 KPI 数字。
**Body Font:** Segoe UI Variable Text (with Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif fallback) — 基于 Windows 原生 ClearType 栅格渲染的西文与中文界面排版，确保高 DPI 下笔画锐利不发虚。
**Label/Mono Font:** Cascadia Mono (with Consolas, Segoe UI Mono, monospace fallback) — 用于触发时刻、持续时长、热键徽标与微秒误差。

**Character:** 理性、清晰、无装饰的桌面工具排版；全面采用 6 级整数像素对应的 `rem` 固定字阶（根字号 `100%` / `16px`，杜绝 12px 以下微字、小数像素及 550/650/750 非标准字重合成模糊），核心度量数据全部使用等宽对齐数字（`tabular-nums`）避免跳动。

### Hierarchy
- **Display** (`1.75rem` / `28px`, 700 weight, line-height 1.15, tracking -0.02em): 结算总伤与秒伤核心 KPI 数值。
- **Headline** (`1.5rem` / `24px`, 700 weight, line-height 1.2, tracking -0.02em): A/B 组平均秒伤与中位秒伤统计卡主数字。
- **Title** (`1rem` / `16px`, 700 weight, line-height 1.35, tracking -0.01em): Bento 面板标题与窗口品牌标题。
- **Body** (`0.875rem` / `14px`, 400–600 weight, line-height 1.5): 正文文案、表单输入、步骤名称与表格主体。
- **Label** (`0.8125rem` / `13px`, 500–600 weight, line-height 1.35): 字段标签、胶囊按钮与紧凑数值框。
- **Caption / Mono** (`0.75rem` / `12px`, 500–600 weight, line-height 1.35): 次级注解、热键徽标、连接线间隔、时间刻度与微秒调度指标。

### Named Rules
**The Tabular Numerals Rule.** 所有时间轴刻度、触发时刻、按住时长、间隔胶囊与伤害数字必须开启 `tabular-nums`，保证列对齐与实时跳变不抖动。

## Layout

工作台采用固定全屏视口（`100dvh`，最小宽度 `960px` / Tauri `minWidth: 1040px`）的三段式外框：顶部 `40px` 无边框标题栏 + 浮动 Bento 遥测状态条 + 左侧 `78px` 纯白图标导航栏与右侧弹性工作区（Windows 端启用 PerMonitorV2 DPI 感知确保高分辨率下点对点清晰）。

- **排轴编辑页**：3 列 Bento 网格（`minmax(210px, 242px) minmax(420px, 1fr) minmax(260px, 304px)`）+ 底部可折叠时间概览条，网格间距统一为 `10px`。
- **录制与截图页**：左右分栏（`minmax(236px, 286px) minmax(0, 1fr)`），列表与精修区独立滚动。
- **窄屏适配（`≤ 1240px`）**：侧栏收窄至 `68px`（圆形徽章 `36px`），排轴 3 列网格调整为 `200px minmax(360px, 1fr) 244px`，紧凑数值框与序列列宽按比例压缩，保证无横向裁切。

## Elevation & Depth

采用「冷雾底色 + 纯白 Bento 卡片 + 极轻扩散阴影」的柔和悬浮层次，避免厚重投影或硬偏移边框；仅在多选浮动批改条、方向盘弹层与模态框上提升阴影深度。

### Shadow Vocabulary
- **Card Ambient** (`box-shadow: 0 2px 12px rgba(16, 24, 40, 0.045), 0 1px 2px rgba(16, 24, 40, 0.03)`): 常规纯白 Bento 面板、顶部遥测条与方案栏。
- **Float High** (`box-shadow: 0 12px 32px rgba(16, 24, 40, 0.14), 0 2px 6px rgba(16, 24, 40, 0.08)`): 底部曜石黑多选批改条与全局通知胶囊。
- **Popover Elevated** (`box-shadow: 0 14px 36px rgba(16, 24, 40, 0.16), 0 2px 8px rgba(16, 24, 40, 0.06)`): 8 向同时方向弹层与确认对话框。

### Named Rules
**The Soft-Diffusion Rule.** 所有阴影必须具备垂直偏移与柔和模糊半径，禁止零模糊硬阴影或发光彩色外晕。

## Shapes

以圆润亲和的胶囊与 Bento 圆角统一整体几何语言：
- **Bento 卡片与顶栏**：`16px` 大圆角配合 `1px` 细描边（`#E2EAF2`），头部与内容区仅用 `1px` 极淡分割线（`#EEF3F8`）过渡。
- **操作行、输入框与方向格**：`10px–12px` 中圆角，兼顾密集编辑密度与柔和触感。
- **按钮、分段开关、筛选框与状态徽章**：`999px` 全胶囊圆角；侧栏激活图标为 `40×40px` 正圆抹茶绿徽章。

## Components

所有组件均强调清晰的默认/悬停/聚焦/激活四态，以高反差纯色填充表达主次，不堆砌多余装饰线。

### Buttons
- **Shape:** 全胶囊圆角（`999px`），常规高度 `30px`，水平内边距 `13px`；图标按钮为 `28px–30px` 正圆且 `padding: 0`。
- **Primary:** 曜石黑底（`#111418`）配纯白字与轻投影，悬停转为 `#232933`。
- **Hover / Focus:** `150ms` 平滑过渡，键盘焦点统一使用 `2px` 晴空蓝外轮廓（`outline-offset: 2px`）。
- **Secondary / Accent / Danger:** 次按钮白底细描边；强调按钮浅晴空蓝底（`#ECF6FE`）配深蓝字；危险按钮浅珊瑚底（`#FFF1F2`）配深红字。

### Chips
- **Style:** `999px` 胶囊标签，搭配同色系浅底、细描边与深调文字（如方向胶囊 `↖ W+A` 使用抹茶绿体系，连点折叠 `连点 ×3` 使用钴紫体系，间隔连接线胶囊白底细边）。
- **State:** 间隔胶囊选中后转为实心晴空蓝底配白字；重叠异常转为珊瑚红警告胶囊。

### Cards / Containers
- **Corner Style:** `16px` 圆角（对话框 `20px`）。
- **Background:** 纯白（`#FFFFFF`），不嵌套深色厚边子卡片。
- **Shadow Strategy:** 统一应用 Card Ambient 轻扩散阴影。
- **Border:** `1px solid #E2EAF2`。
- **Internal Padding:** 标题栏 `7px 14px`，正文区 `12px–14px`。

### Inputs / Fields
- **Style:** 纯白底、`1px solid #E2EAF2` 描边、`10px` 圆角（筛选框与下拉选择器采用 `999px` 胶囊），内边距 `6px 10px`。
- **Focus:** 边框切换为晴空蓝（`#2F95E6`）并叠加 `3px` 淡蓝光环（`rgba(47, 149, 230, 0.14)`）。
- **Error / Disabled:** 禁用态透明度 `0.44`；内联报错使用珊瑚红浅底圆角条。

### Navigation
- 左侧 `78px` 纯白窄栏，图标置于 `40×40px` 圆形容器内，下方配 `12px` 中文标签。悬停显示冷雾圆底，激活项切换为实心植萃抹茶绿正圆（`#8AA62C`）+ 纯白图标 + 加粗曜石黑标签。

### Telemetry Hero Bar & In-Game HUD
- 顶部浮动 Bento 遥测条随运行态切换色彩语义：空闲纯白、待命浅抹茶、倒计时浅钴紫、录制浅珊瑚、**打桩执行态切换为晴空蓝渐变英雄条配亮抹茶进度条与白底停止胶囊**。
- 游戏内置顶悬浮窗（`?hud=1`）保持深曜石玻璃底（`#111418`），使用高对比亮晴空蓝 / 亮抹茶 / 亮钴紫 / 亮珊瑚状态灯，避免在暗色游戏画面中刺眼或失焦。

## Do's and Don'ts

### Do:
- **Do** 在纯白 Bento 卡片上用曜石黑胶囊承接核心主按钮，用冷雾白画布拉开卡片层次。
- **Do** 严格遵守语义分工：晴空蓝负责选中与打桩执行、抹茶绿负责导航激活与就绪/方向、钴紫负责倒计时与连点折叠、珊瑚红负责录制与危险操作。
- **Do** 对所有时间、秒伤与微秒误差使用等宽数字（`tabular-nums`），并确保正文与次级文案对比度 ≥ 4.5:1。
- **Do** 让图标按钮保持 `padding: 0` 与居中 SVG，避免被通用按钮内边距挤压变形。

### Don't:
- **Don't** 使用暗藏青背景或任何琥珀黄 / 金黄色高亮。
- **Don't** 在圆角卡片一侧加粗竖条边框，或在面板内多层嵌套带重边框的子卡片。
- **Don't** 将低对比浅灰文字直接放在彩色或晴空蓝英雄背景上。
- **Don't** 在常规浅色界面使用硬偏移零模糊阴影或装饰性渐变文字。
