# 砺衡 · 燕云打桩工作台

在 Windows 上为《燕云十六声》的木桩练习编排输出轴、录制输入、回放和比较结算。内置裂石·钧、鸣金·虹、鸣金·影和破竹·风。使用 Rust、Tauri 2、React、TypeScript 和 React Flow，测试数据存于本机 SQLite。

## 安装和运行

面向 Windows 10/11 x64。运行发行页的 `yysls-dummy-tool-0.1.0-windows-x64-setup.exe`。安装器会在缺少 WebView2 时安装运行时。0.1.0 安装包为未签名的 NSIS 构建，可用附带的 `SHA256SUMS.txt` 核对文件完整性。

- [GitHub 发行页](https://github.com/MIGO-OvO/yysls-dummy-tool/releases/tag/v0.1.0)
- [数据格式](docs/data-format.md)
- [验证报告与前台验收步骤](docs/verification.md)

## 做一轮标准测试

1. 在「键位与流派」选择对应模板。填写游戏客户端版本，核对两把武器的槽位、起始武器、动作绑定和停止键。内置键位和时长供试编辑，使用前按游戏设置和实机表现标定。
2. 在「节点排轴」打开示例或新建空轴。左栏插入技能、等待、组合输入或有限循环。右栏输入毫秒数，焦点在时间字段时可用方向键按 1 ms 调整。按住 Shift 或 Ctrl 可多选，空白处拖动可框选，中键拖动可平移。
3. 「推动后续节点」整体平移后续开始时刻。「锁定后续时刻」保持后续节点时间，重新显示间隔。锁定模式下直接改间隔会调整当前输入的按住时长。间隔为负表示重叠。动画占用只作标注。
4. 手打时进入「手打录制」，选择目标窗口、当前键位和起始武器。准备好热键后，切到游戏窗口按 F8 开始或停止。F9 默认立即停止当前操作。打开预览后可按毫秒裁剪，再生成可编辑副本。录制 JSON 的原始事件和截断标记随会话保存。
5. 保存方案。到「打桩测试」填写装备、词条、心法、木桩条件、计时规则、目标统计时长和容差。确认装备、起始武器与资源状态，开始倒计时并切回目标窗口。鼠标按键和滚轮事件发送前，指针需位于该窗口内。
6. 在「结果对比」选择本轮，填写总伤害、DPS 和结算实际时长。可载入结算原图，或倒计时截取前台目标窗口客户区。拖动框选数字与对应标签，可展开填写像素范围、DPI、放大倍数及语言。识别后检查并修正数值，再保存结算。识别所用语言需有 Windows 文字识别组件。
7. 多轮或 A/B 测试先保存任务。A/B 默认交替执行 A、B 各 5 轮。每轮手动换装并确认，继续前需处理上一轮结算。同流派装备对比固定轴、键位、武学与心法，跨流派为 B 组选对应的已保存轴。同一任务按同一协议统计并可导出 CSV。

输出达标率按实际平均 DPS 除以同流派同协议的基准 DPS 计算，再乘以 100%。基准来源随轮次保存。装备毕业率记录自己的计算口径和版本。失焦、停止、发送失败和超时的轮次保留日志，时长越界可按实际结算备注显式复核，其他异常可填写排除原因。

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
cargo test --locked --release --manifest-path src-tauri/Cargo.toml --test workbench
npm run test:desktop
```

`npm run test:desktop` 使用无窗口 Edge 渲染生产前端，默认将界面截图写入 `.work/screenshots`。需要先构建前端。本机数据库位于 `%LOCALAPPDATA%\io.github.migo-ovo.yysls-dummy-tool\workbench.sqlite`。关闭应用后可备份整个目录。

## 官方资料

裂石·钧的武学名与技能名来自官方前瞻、唐横刀介绍和武学调整资料。各内置方案的时间参数标为待实机标定。[裂石·钧前瞻](https://www.yysls.cn/news/official/20250722/37780_1249067.html) · [唐横刀招式与搭配](https://www.yysls.cn/news/official/20250813/37780_1253522.html) · [9 月武学调整](https://www.yysls.cn/news/official/20260911/37780_1313677.html)

鸣金·虹、鸣金·影和破竹·风的两套武学搭配来自官方平衡资料。[6 月武学调整](https://www.yysls.cn/news/official/20260612/37780_1304101.html) · [粟子游尘资料](https://www.yysls.cn/news/official/20241222/37780_1201655.html)
