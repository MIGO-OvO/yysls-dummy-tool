# 数据格式

JSON 交换和 SQLite 记录使用 `schema_version = 1`。ID 为字符串，软件创建的 ID 为 UUID。时间戳是带时区的 RFC 3339 字符串，事件时刻为自整轮起点起算的整数微秒。

| 实体 | 保存内容 |
|---|---|
| Keymap | 名称、语义动作到有序物理键位组合的映射、额外录制键位 |
| BuildPreset | 流派 ID、名称、两套武学、两组动作名和资料 URL |
| Project / Rotation | 游戏和模板版本、创建和修改时间、键位、流派、起始武器槽位、校准状态、有序节点与独立布局 |
| RecordingSession | 原始项目快照、窗口、环境、结束原因、录制时长、原始事件、截断键码 |
| Task | 固定的 A/B 变体、每组次数、轮间等待和共同的测试协议 |
| TestRun | 配置与轴的完整快照、实际执行计划、发送日志、调度误差及旧版结算 |
| Screenshot | 无损 PNG、尺寸、DPI、来源、创建时间、可选的关联轮次、OCR 读数 |

## 轴 JSON

模板示例见 [presets.json](../templates/presets.json)。完整轴文件是一个 Project。键位和流派也可单独导入导出，独立文件以 `schema_version`、`kind`、`value` 和版本及日期字段包装，`kind` 为 `keymap` 或 `build`。

- `rotation.nodes` 按执行顺序排列，所有节点始终首尾相连（`next` 指向下一项，结束节点为 `null`）。节点类型为 `start`、`action`、`wait`、`combo`、`loop` 或 `end`。
- `start_us` 是开始时刻，`duration_us` 为持续时间，`animation_us` 是独立的占用标注。`direction` 可保存单步同时方向动作列表（最多 2 项且互不对立，如 `["move_forward", "move_left"]`），`dir_lead_us` 为方向预按提前量（0–200,000 µs，默认 20,000 µs）；编译时会自动合并相邻或重叠的同方向按键区间以避免冲突。循环的 `body` 使用相对片段起点的时刻，`count` 为 1–256，`gap_us` 是每两次片段之间的空隙。
- `rotation.layout.positions` 和 `viewport` 保留为旧版兼容性字段；界面采用单列表格与时间脊线间隔连接展示，不依赖画布坐标。编译读取有序节点和微秒时刻。
- 界面的时间单位为秒，输入步长为 0.001 s；存储和执行仍使用整数微秒。录制倒计时、执行倒计时、截图延时和轮间等待的接口仍使用整数毫秒。
- `keymap` 是随方案保存的键位。工作区按流派记住当前键位及 `keymap_profiles`，打开方案时采用该流派的设置。导出的轴和测试快照包含当时使用的键位。
- 动作使用 `action` 查找当前 Keymap。已识别的录制组合输入同时保存 `action`、`recorded_chord` 和 `atoms`，回放时根据原组合键生成当前输入。手动编辑原子事件后，节点按填写的键码回放。原子事件包含 `down`、`up`、`wheel`、`move`，按时刻及 `order` 排序。有效轴要求按键配对。触发相邻循环的边界事件时，上一段松开先于下一段首次按下。
- 物理键 `K69` 等记录 Win32 虚拟键码，`K160`、`K162` 等区分左右修饰键。鼠标键用 `M1` 至 `M5`，滚轮用 `WheelUp`、`WheelDown`、`WheelLeft`、`WheelRight`，`value` 保存带方向的滚动量。相对位移用 `Move` 和整数 `dx`、`dy`。

## 录制和结算

[录制样例](../examples/recording-sample.json) 包含蓄力、重复按下、组合键、切武器、快速连点、长等待、滚轮、位移和末尾截断。原始事件按采集顺位保存。生成轴时消除重复按下，在裁剪边界和截断处用 `repaired` 标记补齐事件。预览中可给录制改名，改名写入独立元数据。

录制快照用 `project.rotation.starting_weapon` 保存本次起手武学的零基槽位，`movement_mode` 记录采集时的移动模式（`off` / `attach` / `full`）。`switch` 和 `switch_scroll` 分别是易武技与滚轮换武。`rotation.nodes[].weapon` 可保存动作录制时归属的双武学槽位，供显示使用。非破坏性精修结果保存在 SQLite `entries` 表的 `kind = "recording_edits"` 下（包含识别参数 `options` 与可编辑操作序列 `ops`，其中 `mash_burst` 记录连点簇候选时刻），不改动原始 `recording` 原子事件流。方向移动绑定使用 `move_forward`、`move_left`、`move_back` 和 `move_right`。

SQLite 中 `entries` 使用 `(kind, id)` 为主键保存结构化 JSON。`project` 存储方案，`recording` 存储原始录制，`recording_edits` 存储录制精修，`workspace_v1` 按设置项或表单存储最近页面、方案选择、录制设置、HUD 配置（`settings/hud`）和测试草稿。`settings/controls` 保存已注册的快捷键。`screenshots` 保存 PNG 和元数据。`image_ocr` 按截图 ID 保存 OCR 原文、引擎语言、区域、总伤和秒伤。`settings/ocr_area` 保存最近一次成功框选的比例换算基准。

截图与 OCR 读数分别入库。4 百万像素及以上的截图使用最高 PNG 压缩级别。全不透明的 RGBA 图可去除恒为 255 的 alpha 通道，解码成 RGBA 后像素一致。历史页也会读取旧版结算关联的截图和 OCR。

调度的 P50、P95 和最大偏差按发送误差的绝对值统计，百分位采用 nearest rank。长轴漂移为最后一个有效事件的有符号误差减去第一个事件的误差。报告记录 `SendInput` 的调用结果，游戏内技能效果由观察记录或录像单独核对。
