# 砺衡 · 燕云打桩工作台

在 Windows 上为《燕云十六声》编排输出轴、录制和回放打桩操作。测试结束后可自动截取结算，用 Windows OCR 读取总伤和秒伤。内置裂石·钧、鸣金·虹、鸣金·影和破竹·风。

## 安装和运行

面向 Windows 10/11 x64。下载最新 Release 中的 `yysls-dummy-tool-<版本>-windows-x64-setup.exe`，安装后从开始菜单打开砺衡。启动时 Windows 会请求管理员权限。安装器会在缺少 WebView2 时安装运行时。安装包可用 `SHA256SUMS.txt` 核对，程序内更新另会校验安装包签名。

- [GitHub 最新发行版](https://github.com/MIGO-OvO/yysls-dummy-tool/releases/latest)
- [数据格式](docs/data-format.md)
- [验证报告与前台验收步骤](docs/verification.md)

从 v0.1.6 起，仓库已公开，应用内更新不再需要 GitHub 权限令牌。程序会在启动时及每隔 10 分钟自动静默检查 GitHub 最新正式 Release；发现新版时会在标题栏云下载图标显示提示红点，也可随时点击该图标手动检查并一键下载安装。安装前会保存工作台改动并校验发行版签名，完成后重新打开程序。v0.1.3 及更早版本需先手动安装新版。

## 做一轮标准测试

1. **状态感知与游戏悬浮窗**：顶部全局遥测舱实时显示「空闲就绪 / F8 录制待命 / 录制倒计时 / 录制中 / F10 打桩待命 / 打桩倒计时 / 正在打桩（当前步骤与进度）/ 结算截图」。切入全屏或无边框游戏时，可开启右上角「游戏悬浮窗」，以置顶鼠标穿透且不被截图捕获的迷你状态条实时查看运行状态。
2. **键位与流派**：在「键位流派」选择流派模板并套用「惯用键鼠」或「惯用侧键」，填写游戏客户端版本，核对两套武学、起始武器、动作绑定与全局快捷键（F1–F24）。
3. **单列表格序列排轴**：在「序列排轴」打开示例或新建空轴。左栏按武学与分组插入技能、等待、组合输入或有限循环。中栏采用单列表格 + 垂直时间脊线连接间隔展示操作顺序：
   - 鼠标按住行首拖拽手柄可直接调整操作顺序，并自动携带按下时长与间隔重算时刻；
   - 点击或双击行间「间隔」胶囊可直接调整或 `Ctrl`/`Shift` 多选，多选行或间隔后通过底部浮动批处理栏统一设固定值（`=`）或增减偏移（`±`），支持「推动后续节点」与「锁定后续时刻」；
   - 点击任意招式的「方向」微标可打开 8 向罗盘设置同时方向输入（如飞鸿踏雪 `W+A` / `W+D` 斜放）及方向预按提前量（默认 20 ms）；未选中行时右栏显示实时排轴健康检查。
4. **手打录制与智能精修**：在「手打录制」选择起手武学、倒计时和 **WASD 移动录制开关**（「不录移动」默认防污染 /「吸附方向」自动将按住的 WASD 绑定为招式同时方向 /「独立移动行」），支持开启鼠标视角。录制完成后可在右侧直接调整裁剪区间、蓄力阈值与连点合并窗口（默认 220 ms 折叠技能连点并采用末次触发，普攻默认不吞并），展开「连点 ×N」点选保留哪一下或拆分为独立操作，单步启用/禁用、改招式/时刻/方向并持久化保存，再一键「生成可编辑轴」。
5. **打桩测试**：在「打桩测试」确认目标窗口与准备状态，支持单轮、多轮重复与 A/B 交替任务（含任务管理与删除），点击「执行一轮」或「准备 F10 启动」后切回游戏按 F10，F11 可随时急停。
6. **伤害与统计**：在「伤害统计」回看结算截图与 Windows OCR 识别的总伤/秒伤（支持框选识别、删除截图），也可切换到「打桩轮次与统计对比」查看每轮调度误差（P50 / P95 / 最大偏差 / 漂移）、A/B 组秒伤均值/中位数/极值对比、手工修正结算并导出 CSV 报表。

## 自动保存

改动实时写入本机 SQLite，并支持方案、录制记录、测试任务、打桩轮次与截图的完整删除与清理。在「键位流派」改键后，同流派排轴与新测试自动跟随当前键位；旧录制轴中已识别动作也会跟随改键，手动填写的原子事件按原键码回放。关闭应用前会写完待保存改动并清理悬浮窗。

截图按原始像素保存。高分辨率图片使用更高的 PNG 压缩级别。OCR 使用 Windows 文字识别组件。

## 内置键位

两套预设按游戏 PC 动作模式配置。「惯用键鼠」对应游戏菜单的「标准键鼠」。切回预设时会恢复该流派上次使用这套预设的绑定。

| 动作 | 惯用键鼠 | 惯用侧键 |
|---|---|---|
| 轻击 | 鼠标左键 | 鼠标左键 |
| 重击 / 蓄力 | R | Mouse5 |
| 防御 | 鼠标右键 | Mouse4 |
| 卸势 | E | 鼠标右键 |
| 武学技 / 特殊技 | Q / ~ | Q / E |
| 易武技 / 切换武器 | Tab / 滚轮向下 | Tab / 滚轮向下 |
| 移动 / 闪避与疾跑 / 跳跃 | WASD / Shift / 空格 | WASD / Shift / 空格 |

滚轮向上对应弓箭，双武学槽位按原来的武学继续标注。侧键编号按 Windows 的 Mouse4 和 Mouse5，使用前可在游戏键鼠面板核对。 [客户端键位方案菜单](https://grab-img-50.7723img.com/game_brief/img/3/202506/04/0668e59d5e1f2d13f5ed3a62ee800734pWUX8z.png) · [标准键鼠教学图](https://img1.gamersky.com/image2024/12/20241227_syj_380_6/10.jpg) · [客户端滚轮方向](https://truth.bahamut.com.tw/s01/202511/forum/75703/d8491f0f1b2d45c0c1270af8fbefcb21.JPG) · [惯用侧键使用记录](https://forum.gamer.com.tw/C.php?bsn=75703&snA=1736)

## 从源码构建

安装 Node.js 22.12+、Rust Windows x64 MSVC 工具链、Visual Studio C++ Build Tools 和 WebView2。通过管理员 PowerShell 启动桌面开发环境。

```powershell
npm ci
npm run tauri dev
```

仅构建和验证可执行以下命令。安装包、输入接收器及 SHA-256 清单输出到 `delivery`。

```powershell
.\scripts\Build-Windows.ps1
npm test
cargo test --locked --release --manifest-path src-tauri/Cargo.toml --lib --test workbench
npm run test:desktop
```

`npm run test:desktop` 使用无窗口 Edge 渲染生产前端，默认将界面截图写入 `.work/screenshots`。需要先构建前端。本机数据库位于 `%LOCALAPPDATA%\io.github.migo-ovo.yysls-dummy-tool\workbench.sqlite`。关闭应用后可备份整个目录。

发布时同步修改 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 的版本号，再推送对应的 `vX.Y.Z` 标签。GitHub Actions 构建 Windows x64 安装包，用仓库 Secret `TAURI_SIGNING_PRIVATE_KEY` 签名，上传安装包和 `.sig` 后发布 Release。后续版本须沿用同一签名密钥，才能让已安装版本验签。

## 官方资料

裂石·钧的武学名与技能名来自官方前瞻、唐横刀介绍和武学调整资料。各内置方案的时间参数标为待实机标定。[裂石·钧前瞻](https://www.yysls.cn/news/official/20250722/37780_1249067.html) · [唐横刀招式与搭配](https://www.yysls.cn/news/official/20250813/37780_1253522.html) · [9 月武学调整](https://www.yysls.cn/news/official/20260911/37780_1313677.html)

鸣金·虹、鸣金·影和破竹·风的两套武学搭配来自官方平衡资料。[6 月武学调整](https://www.yysls.cn/news/official/20260612/37780_1304101.html) · [粟子游尘资料](https://www.yysls.cn/news/official/20241222/37780_1201655.html)
