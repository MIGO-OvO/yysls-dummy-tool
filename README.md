# 砺衡 · 燕云打桩工作台

在 Windows 上为《燕云十六声》编排输出轴、录制和回放打桩操作。测试结束后可自动截取结算，用 Windows OCR 读取总伤和秒伤。内置裂石·钧、鸣金·虹、鸣金·影和破竹·风。

## 安装和运行

面向 Windows 10/11 x64。下载最新 Release 中的 `yysls-dummy-tool-<版本>-windows-x64-setup.exe`，安装后从开始菜单打开砺衡。启动时 Windows 会请求管理员权限。安装器会在缺少 WebView2 时安装运行时。安装包可用 `SHA256SUMS.txt` 核对，程序内更新另会校验安装包签名。

- [GitHub 最新发行版](https://github.com/MIGO-OvO/yysls-dummy-tool/releases/latest)
- [数据格式](docs/data-format.md)
- [验证报告与前台验收步骤](docs/verification.md)

从 v0.1.4 起，点击标题栏的云下载图标打开「软件更新」。仓库是私有的，请使用可访问此仓库、权限为 `Contents: Read-only` 的 GitHub 细粒度令牌。令牌在关闭更新窗口后清除。程序读取 GitHub 最新正式 Release 的版本标签，发现新版后可选择下载并安装。安装前会保存工作台改动，完成后重新打开程序。v0.1.3 及更早版本需先手动安装新版。

## 做一轮标准测试

1. 在「键位与流派」选择对应模板，套用「惯用键鼠」或「惯用侧键」。填写游戏客户端版本，核对两把武器的槽位、起始武器、动作绑定和全局快捷键。内置示例轴的时间参数可按实机表现标定。
2. 在「排轴与打桩」打开示例或新建空轴。左栏插入技能、等待、组合输入或有限循环。节点按轴顺序固定排列，连线显示前后关系；长轴可上下滚动查看。选中节点后，用参数栏底部的「前移节点」「后移节点」调整顺序。时间以秒输入，方向键每次调整 0.001 s。
3. 按住 Shift 或 Ctrl 多选，也可在空白处拖动框选。多选后可批量填写时长、间隔和动画占用。「推动后续节点」整体平移后续时刻。「锁定后续时刻」保留后续时刻，直接设置间隔时反推当前时长。间隔为负表示重叠。选中连线可按 Delete 删除，拖动端点可以重接，断线草稿可以保存。
4. 在同页「手打录制」选择本次起手武学。录制和打桩共用目标窗口，程序优先恢复上次手选窗口，或自动查找「燕云十六声」「YYSLS」「WWM」「Where Winds Meet」。准备录制后切到目标窗口，按 F8 开始或停止，F9 停止录制。录制包含角色移动键，鼠标视角可单独开启。展开「录制库与裁剪」，可裁剪原始录制并生成可编辑轴。
5. 在同页「打桩测试」确认本轮已就绪。点击「执行一轮」，或点击「准备 F10 启动」后切回目标窗口按 F10。F11 可中断倒计时或回放。鼠标按键和滚轮发送前，指针需位于目标窗口内。「测试设置与装备」中可调整统计时长、结算截图延时、装备和测试条件，也可设置多轮或 A/B 任务。统计时长与轴结束时刻一致时会随排轴调整，手动设定的其他时长保留。
6. 回放成功后，程序按「结算截图延时」截取前台目标窗口，默认等 1.2 秒。到「截图与伤害」回看原图、总伤和秒伤，也可单独截取窗口或导入图片。点击「框选识别」，框住结算里的标签和数值。后续同宽高比的截图会沿用该区域，画幅变化时先识别整图。

## 自动保存

改动会写入本机 SQLite。在「键位与流派」改键后，同流派的排轴和新测试会使用当前键位。旧录制轴中能识别的动作也会跟随改键，手动填写的原子事件按原键码回放。每个方案分别保存武学和节点，显示布局随可用宽度自动排列。程序也记住上次打开的页面和方案、全局快捷键、录制设置、各方案的打桩草稿以及最后查看的截图。关闭前会写完待保存的改动。「保存方案」可立即保存或重试。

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
