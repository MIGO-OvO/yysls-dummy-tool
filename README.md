# 砺衡 · 燕云打桩工作台

在 Windows 上为《燕云十六声》的木桩练习编排输出轴、录制输入、回放和比较结算。内置裂石·钧、鸣金·虹、鸣金·影和破竹·风。使用 Rust、Tauri 2、React、TypeScript 和 React Flow，测试数据存于本机 SQLite。

## 安装和运行

面向 Windows 10/11 x64。运行发行页的 `yysls-dummy-tool-0.1.1-windows-x64-setup.exe`。安装器会在缺少 WebView2 时安装运行时。安装包为未签名的 NSIS 构建，可用附带的 `SHA256SUMS.txt` 核对文件完整性。

- [GitHub 发行页](https://github.com/MIGO-OvO/yysls-dummy-tool/releases/tag/v0.1.1)
- [数据格式](docs/data-format.md)
- [验证报告与前台验收步骤](docs/verification.md)

## 做一轮标准测试

1. 在「键位与流派」选择对应模板，套用「惯用键鼠」或「惯用侧键」。填写游戏客户端版本，核对两把武器的槽位、起始武器、动作绑定和全局快捷键。内置示例轴的时间参数可按实机表现标定。
2. 在「节点排轴」打开示例或新建空轴。左栏插入技能、等待、组合输入或有限循环。右栏输入毫秒数，焦点在时间字段时可用方向键按 1 ms 调整。按住 Shift 或 Ctrl 可多选，空白处拖动可框选，中键拖动可平移。
3. 多选后可批量填写时长、间隔和动画占用。「推动后续节点」整体平移后续时刻。「锁定后续时刻」保留后续时刻，直接设置间隔时反推当前时长。间隔为负表示重叠。选中连线可按 Delete 删除，拖动端点可以重接，断线草稿可以保存。工具栏的「自动排版」整理画布坐标。
4. 到「手打录制」选择窗口和本次起手武学。准备好热键后，切到目标窗口按 F8 开始或停止，F9 停止录制。角色移动键随按住时间记录，勾选「同时录制鼠标视角」可保留相对位移。预览按易武技和滚轮换武更新当前武学，裁剪后可生成可编辑副本。
5. 保存方案。在「打桩测试」填写装备、条件和计时规则，确认本轮已就绪。可点击「执行一轮」，或点击「准备 F10 启动」，切回目标窗口后按 F10。F11 可中断倒计时或回放。鼠标按键和滚轮发送前，指针需位于目标窗口内。
6. 在「结果对比」选择本轮，填写总伤害、DPS 和结算实际时长。可载入结算原图，或倒计时截取前台目标窗口客户区。拖动框选数字与对应标签，可展开填写像素范围、DPI、放大倍数及语言。识别后检查并修正数值，再保存结算。识别所用语言需有 Windows 文字识别组件。
7. 多轮或 A/B 测试先保存任务。A/B 默认交替执行 A、B 各 5 轮。每轮手动换装并确认，继续前需处理上一轮结算。同流派装备对比固定轴、键位、武学与心法，跨流派为 B 组选对应的已保存轴。同一任务按同一协议统计并可导出 CSV。

输出达标率按实际平均 DPS 除以同流派同协议的基准 DPS 计算，再乘以 100%。基准来源随轮次保存。装备毕业率记录自己的计算口径和版本。失焦、停止、发送失败和超时的轮次保留日志，时长越界可按实际结算备注显式复核，其他异常可填写排除原因。

## 内置键位

两套预设按游戏 PC 动作模式配置。「惯用键鼠」对应游戏菜单的「标准键鼠」。已有方案可手动套用预设再保存。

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

安装 Node.js 22.12+、Rust Windows x64 MSVC 工具链、Visual Studio C++ Build Tools 和 WebView2。用 PowerShell 执行以下命令。开发环境启动会创建应用窗口。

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

## 官方资料

裂石·钧的武学名与技能名来自官方前瞻、唐横刀介绍和武学调整资料。各内置方案的时间参数标为待实机标定。[裂石·钧前瞻](https://www.yysls.cn/news/official/20250722/37780_1249067.html) · [唐横刀招式与搭配](https://www.yysls.cn/news/official/20250813/37780_1253522.html) · [9 月武学调整](https://www.yysls.cn/news/official/20260911/37780_1313677.html)

鸣金·虹、鸣金·影和破竹·风的两套武学搭配来自官方平衡资料。[6 月武学调整](https://www.yysls.cn/news/official/20260612/37780_1304101.html) · [粟子游尘资料](https://www.yysls.cn/news/official/20241222/37780_1201655.html)
