# 验证报告

## 0.1.15

- **水墨剑客 LOGO 全端替换**：基于 1024×1024 原图生成并更新 [logo.png](../src/assets/logo.png)（512×512 RGBA）、[128x128.png](../src-tauri/icons/128x128.png)（128×128 RGBA）与 7 帧 [icon.ico](../src-tauri/icons/icon.ico)（`16..256 px`），同步接入 [WindowBar.tsx](../src/WindowBar.tsx) 标题栏徽标与 [index.html](../index.html) Favicon。
- **「玄墨·留白 (Ink & Void)」UI/UX 全面重构**（[style.css](../src/style.css)、[WindowBar.tsx](../src/WindowBar.tsx)、[DESIGN.md](../DESIGN.md)、[ink-wuxia-ui-ux-design.html](ink-wuxia-ui-ux-design.html)）：遵循 60-30-9-1 水墨配比与 `0px / 2px` 刃口几何，取消玻璃模糊与弥散投影，改以五阶墨色明度与 `1px` 细线构筑排轴脊线、3 栏工作台、无斑马纹数据表、宋体品牌题头与朱砂方印「衡」、墨衡遥测舱及 `400×56px` 游戏置顶悬浮窗，完整支持系统浅色（宣纸·昼）与深色（玄墨·夜）自适应。
- **验证**：`npm run build`、`npm test`、`cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --test workbench` 及无头 Edge 桌面 E2E 测试（含 `1440×860`、`1040×680`、浅色与深色双外观视觉检查、标题栏拖动热区、8 向罗盘、速点容错、连招组、F7 问题点排查、OCR 统计及更新弹窗 `v0.1.15 → v0.1.16`）全部通过。

## 0.1.14

- **无边框标题栏窗口拖动修复**（[WindowBar.tsx](../src/WindowBar.tsx)、[style.css](../src/style.css)）：将 `data-tauri-drag-region` 扩展至整条标题栏，移除原仅 16–32 px 的窄占位条，使标题栏左右留白、品牌区域与状态胶囊非交互文字区域均支持左键拖动及双击最大化/还原，同时保持交互控件正常响应。
- **验证**：`npm test`、`npm run build`、`cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --test workbench` 及 [desktop-check.mjs](../scripts/desktop-check.mjs) 标题栏热区与 `startDragging` 回归断言全部通过。

## 0.1.13

- **Apple Design (macOS 26 / Liquid Glass) 视觉与交互全面重构**：采用双层材质架构——功能层 chrome（标题栏、侧边栏 `app-sidebar`、子工具栏 `projectbar`、悬浮弹窗、Toast 与多选浮动工具条）应用半透明渐变折射 Glass 材质，内容层严格保持原生分组背景与不透明表格单元格，支持系统浅色/深色（`prefers-color-scheme: dark`）无缝自适应，同步更新 [DESIGN.md](../DESIGN.md) 与可交互设计稿 [docs/apple-design-redesign.html](apple-design-redesign.html)。
- **工作台空间重构与全量 `0.1.8–0.1.12` 特性无缝继承**：状态遥测舱整合进标题栏 `TelemetryBar`（完整保留 `F10` 自动待命、`暂停监听`、`开启 F10 监听` 与运行中 `标问题 · F7`），侧边栏新增流派方案快捷切换（`Ctrl+\` 收展），时间概览条移至排轴工作区顶部并支持 1×/2×/4× 与招式库/检查器折叠开关；连招组彩色边框与时间轴色带、运行时 `F7` 问题点标记/排查、奇术 5–8 与多维 OCR 统计图表（`StatsCharts.tsx`）全部完整保留并适配深浅双色模式。
- **窗口速点容错 (`RapidTap`)**：支持将动作/录制单键的按下窗口展开为高频连击序列（周期 `5–1000 ms`、单次按住 ≥ `1 ms`），提供三档预设（稳健 60/25、标准 40/20、高频 25/12）、多选批量设置、手打连点簇一键「转为速点窗口」，以及滚轮绑定互斥、蓄力动作/单次窗口诊断提醒。
- **全套验证**：`apple-design` WCAG 对比度与 9 项系统 Token 校验（Light & Dark）、`npm test`、`npm run build`、`cargo test --locked`（单元测试 + `workbench` 集成测试）与无头 Edge 桌面 E2E 测试（含 `1440×860`、`1040×680`、Light/Dark 双色界面视觉检查、速点容错、连招组、问题点标记、`StatsCharts` 与更新弹窗）全部通过。

## 0.1.7

- 全新冷雾白 Bento 工作台视觉体系与单列时间脊线排轴：支持单步 8 向同时方向输入与提前预按、拖拽重排自动顺算、行间间隔批量设为/增减偏移及实时健康诊断。
- 手打录制智能精修：支持三档 WASD 移动录制开关（「不录移动」「吸附方向」「独立移动行」）与 220ms 连点簇折叠精修（可展开点选保留任意一击或拆分，支持保存精修与重置）。
- 全局状态感知：新增主窗口顶部运行遥测舱与可开关的置顶鼠标穿透游戏悬浮窗（`?hud=1`）。
- 高分辨率清晰度与排版优化：Windows 启用 PerMonitorV2 DPI 感知与 HUD DPI 缩放，重构 Windows 原生清晰字体栈（`Segoe UI Variable Text` / `Microsoft YaHei UI` / `Cascadia Mono`）与 6 级整数像素 `rem` 字阶。
- 前端构建、TypeScript 13 项回归、无头 Edge 桌面端界面校验（含 1440×860、1040×680 及软件更新弹窗 `v0.1.7`）与 Rust 回归测试通过；正式安装包由 GitHub Actions `Windows release` 签名构建发布。

## 0.1.6

- 适配公开 GitHub 仓库：移除「软件更新」的只读令牌输入与鉴权请求头，直接读取公开 Release 的签名与安装包下载地址，同时保留 Tauri 签名校验。
- 新增启动自动检查与每隔 10 分钟定时静默检查更新机制（录制/回放/截图期间自动跳过），发现新版本时在标题栏云下载图标显示提示红点并弹出提醒；打开更新弹窗即自动触发检查。
- Rust 16 项、TypeScript 10 项回归及 Windows x64 NSIS 本地构建（`yysls-dummy-tool-0.1.6-windows-x64-setup.exe`）通过。

## 0.1.5

- 标题栏整合 3 项导航页签（释放 50 px 纵向工作区高度），统一方案栏主次按钮层级，全面替换原生 `window.prompt` 为宣纸内嵌弹窗。节点排轴新增技能分组检索、节点时长/动画占用徽章、重叠连线朱砂虚线警示、时序联动图解以及支持 1×/2×/4× 缩放与防碰撞分轨的时间轴。手打录制新增可视化双滑块裁剪轴与事件表筛选；打桩测试新增就绪状态高亮卡与任务进度条；截图与伤害新增历史 OCR 状态徽章、框选指引条（支持 Esc 退出）、失败重试入口与一键复制总伤/秒伤。
- Rust 16 项、TypeScript 10 项回归和无头 Edge 桌面端界面测试（含 1440 × 860 与 1040 × 680 布局、软件更新弹窗及框选指引校验）全部通过。
- 本地 Windows x64 NSIS 构建通过（`yysls-dummy-tool-0.1.5-windows-x64-setup.exe`、`input-check.exe` 与 `SHA256SUMS.txt` 已输出至 `delivery`）。

## 工作台整合（2026-11-27）

- 录制和打桩在工作页顶部并排显示，目标窗口位于方案栏，画布使用下方整行宽度。移除了排轴大标题、重复快捷键和底部说明。原来的录制页、打桩页状态可恢复到该工作页。
- TypeScript 10 项测试及生产前端构建通过。秒与微秒转换保留已有精度，0.001 s 输入写入 1000 μs。
- 无头 Edge 使用 IPC 夹具验证固定节点位置、禁用画布缩放、48 节点长轴滚动、1040 × 680 和 1440 × 860 布局，以及时间编辑、录制转轴、A/B 任务、自动保存和截图 OCR 流程。两种窗口尺寸均检查录制、执行按钮位于画布上方。
- 本次未验证真实游戏输入、全局快捷键和安装器启动。

[整合后的工作台](evidence/workspace.png)

## 0.1.3

- Rust 15 项、TypeScript 9 项回归和无头 Edge 测试通过。旧录制轴的组合键、移动和滚轮换武可按当前键位回放。Edge 界面测试核对了切轴、重开和打桩快照使用的键位。
- Windows x64 NSIS 构建通过，应用文件中的管理员权限清单和交付附件的 SHA-256 已核对。安装启动和游戏内回放待前台验收。

## 0.1.2

- Rust 14 项和 TypeScript 9 项回归通过。SQLite 重开测试核对了方案、键位预设、视口、未填完的武学字段和工作区设置。Windows OCR 读取测试结算图，得到总伤 1,234,567、秒伤 10,288，历史页读取同一份截图和 OCR 结果。
- 无头 Edge 使用 IPC 夹具操作了流派与键位预设切换、快捷键冲突和修正、关窗保存、目标窗口匹配、录制和 A/B 任务恢复、自动截图、框选识别和历史回看。
- 3840 × 2160 合成图的 PNG 从 452,062 字节压到 34,839 字节。解码后的尺寸和 RGBA 像素逐一相同。OCR 区域在 1080p 与 4K 之间按比例换算，画幅变化时回到整图。
- Windows x64 NSIS 构建通过。直接从应用 EXE 提取了 `requireAdministrator` 权限清单，交付附件通过 SHA-256 校验。安装启动、实际快捷键和游戏内结算时机待前台验收。

[设置自动保存](evidence/autosave.png) · [截图历史与 OCR](evidence/screenshots.png)

## 0.1.1

- 无窗口界面测试操作了批量时长与间隔、自动排版、连线选中与 Delete 删除、端点重接，以及独立打桩快捷键的准备流程。
- Rust 回归覆盖断线草稿的保存和执行校验、旧热键配置迁移、两套键位、键盘移动与鼠标视角的录制数据往返。武学归属测试从第二套武学起手，包含滚轮切弓、滚轮换武、易武技的长按重复输入和裁剪。
- 安装包为 Windows x64 NSIS 构建。Windows 前台标题栏行为、真实快捷键触发、游戏内录制与回放待前台验收。

[排轴工作台](evidence/editor.png) · [录制页](evidence/recording.png) · [打桩快捷键](evidence/test.png) · [结算页](evidence/results.png)

## 0.1.0

验证日期为 2026-11-27，使用 Windows x64（系统内部版本 26200）、AMD Ryzen 7 5700X3D、Rust 1.98.0 和 Node.js 24.14.0。

| 项目 | 结果 |
|---|---|
| 时间编辑 | 650 → 700 ms 后，推动模式 B 为 1820 ms，原间隔 120 ms。锁定模式 B 为 1770 ms，新间隔 70 ms。小数微调与负间隔通过回归。 |
| 录制数据往返 | 录制夹具经转换、SQLite 重开、编译后的相对时刻与同刻顺位一致。测试包含跨动作长按、切武器、Ctrl 组合键、快速两次点击、滚轮、相对位移、长等待、重复按下和截断补松开。 |
| 节点、模板与释放 | 四套模板均通过编译和录制转换测试。移动布局不改变发送事件。相邻循环先松开再按下。替代接收后端验证了停止、失焦、发送失败和正常完成时的按键释放。 |
| OCR | Windows OCR（`zh-Hans-CN`）实际处理了 [测试结算图](../examples/ocr-settlement.png) 的指定像素区域，解析为 1,234,567 总伤害、10,288 DPS、120 秒。SQLite 同时保留 10,288 的识别值、10,289 的人工确认值和原图。 |
| 统计和 CSV | A/B 交替队列、时长容差排除、有效样本数、均值、中位数、区间、基准达标率和 CSV 转义通过回归。修改模板后轮次历史保留原快照。 |
| 界面 | 无窗口 Edge 渲染生产前端并操作时间输入、保存、布局整理、录制预览、A/B 就绪和结算。界面测试使用 IPC 夹具，Rust 回归单独连接 SQLite 并调用 Windows OCR。 |
| 安装包 | 构建 Windows x64 NSIS 安装包，发布同时提供输入验收工具和 SHA-256。安装向导与首次启动仍待前台核验。 |

## 120 秒调度

Rust 使用一个单调时钟起点和绝对截止时刻，向本地替代后端执行 240 个事件。Windows 机器正常运行其他进程，未施加定量压力，也未采集 CPU 或游戏负载。记录的整轮耗时为 **120.001026 秒**。

| 指标 | 实测 |
|---|---:|
| P50 | 0.004 ms |
| P95 | 4.703 ms |
| 最大偏差 | 7.422 ms |
| 末次相对首次漂移 | −0.007 ms |

[完整的 240 事件调度日志](evidence/scheduler-120s.json)

该数据覆盖 Rust 调度与后端调用。交互式接收器未取得前台焦点，回放在发送前停止。真实 `SendInput` 时延、低级钩子实录、游戏内技能实际释放及真实结算截图识别仍需在允许使用前台窗口后复测。

## 前台验收

1. 安装并启动应用，核对 Windows 的管理员权限提示。游戏已开启时，确认目标窗口默认选中游戏。创建裂石·钧空轴，加入技能、等待、切武器、循环和蓄力。切轴后再重开，核对布局、按键和时序。另选鸣金·虹、鸣金·影、破竹·风分别准备一轮。
2. 在游戏或接收窗口手打。输入片段应含蓄力、切武器、Ctrl 组合、快速连点和长等待。分别测试鼠标位移开关、F8/F9、结束时仍按住键、窗口失焦。确认控制键与注入输入未混入原始录制。
3. 生成轴，核对相对时间、同刻顺位和补松开标记。修改蓄力和间隔后保存重开，回放前确认起手武器并保持鼠标在目标窗口内。
4. 在「打桩测试」确认就绪，点「准备 F10 启动」，切到目标窗口后按 F10。分别在倒计时和蓄力回放中按 F11，确认回放停止并释放已按下的键。一轮准备只执行一次。
5. 在空闲窗口测试接收器。启动后 20 秒内点击接收器客户区，把鼠标留在里面。分别用 `stop`、`focus` 和 `failure` 模式验收释放，用 `long` 模式验证至少 120 秒真实发送。
6. 在游戏里核对技能释放和结算出现时机。完成一轮后，打开「截图与伤害」查看自动截图，检查总伤和秒伤。用「框选识别」框住两项标签和数值，再跑一轮核对识别区域的复用。切换窗口分辨率后，检查历史原图尺寸和 OCR 数值。

```powershell
.\delivery\input-check.exe short .\input-short.json 3
.\delivery\input-check.exe stop .\input-stop.json
.\delivery\input-check.exe focus .\input-focus.json
.\delivery\input-check.exe failure .\input-failure.json
.\delivery\input-check.exe long .\input-120s.json 120
```
