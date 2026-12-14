# Windows x64 宿主

运行 `node packages/platform-windows/build.mjs` 一次，在 `build/unified/windows` 生成自包含的 .NET 10 发布目录。保留所有文件，打包器将它们复制进各应用，并加入下列产物。

| 文件 | 作用 |
| --- | --- |
| `PaperHost.exe` 和 `PaperHost.dll` | 共用的 WPF 窗口、控件、输入、Skia 图形表面和 ClearScript V8 |
| `scene.dll` | PUI1 布局、RSC2 场景、PDG1 拖动和可选的 PTX1 断行 |
| `host.js` | React 单例、协调器、原版 Pretext JS、公共组件和宿主绑定 |
| `app.json` | 应用 ID、标题、首选与最小窗口尺寸、可选图标和存储键 |
| `app.js` | 通过宿主公开模块声明窗口的应用代码 |
| `assets/` | 当前应用的本地图像 |

从发布目录启动时无需 Node、浏览器或外部 .NET 安装。Windows 10 2004 及以后、x64。构建时可设置 `NATIVEUI_DOTNET` 指向 .NET 10 的可执行文件。脚本会寻找本机和缓存 SDK，必要时下载并校验微软的 ZIP，解压到临时目录。NuGet 依赖使用 `packages.lock.json`。仅装载受信任的本地 JS，此宿主不提供第三方脚本隔离。

## 一次更新

1. 读取清单，创建 WPF 窗口。V8 依次执行宿主和应用脚本。客户区尺寸以 DIP 表示。
2. `RuntimeHost.Measure` 使用 WPF 文字度量。布局数据以 `Uint8Array` 进入 `pui_layout`，成功后才向 JS 输出视图写入矩形。
3. `Mount` 接收 [HostFrame](../protocol/host.ts)。`WidgetHost` 按 token 复用原生控件，按已算好的绝对坐标绘制，不在 C# 层重排业务页面。对话框显示时禁用外层交互，限制焦点范围并在关闭后恢复。
4. `Present` 接收已校验的图形快照，准备成功后切换 Skia 图像与对应的无障碍操作。坐标逆变换和绘图共用等比居中的映射。按下和释放必须属于同一快照，两个坐标一起交给 JS 和内核判定。键盘和 UI Automation 调用使用节点 ID。
5. 应用会话数据在 `%LOCALAPPDATA%\{storageKey 或 id}\session.json`，每次保存用临时文件替换。定时器、挂起任务和输入由同一 Dispatcher 串行调度，提示音在后台线程合成和播放。当前采用软件光栅，尚未验证大规模场景的帧率。

## 段落与文字测量

默认段落由宿主中的 Pretext 1.0.0 计算行边界。构建时仅向 Windows 宿主注入 [Canvas 字体测量接口和 atob](./pretext-env.ts)，不向应用暴露新的全局对象。每当 Pretext 需要新的宽度，测量接口就向 `MeasureRuns` 请求当前字号、字重下的一条度量。再次改宽可以复用 JS 中的准备结果。指定 `textEngine="ptx1"` 时才调用 `TextLayout`。

`MeasureRuns` 每批接收一个字符串数组，使用与段落绘制相同的 WPF 字体、字重、DPI 和字形回退，返回含尾随空格的小数宽度。`Graphemes` 通过 .NET `StringInfo.ParseCombiningCharacters` 拆分字素。`TextLayout` 校验 PTX1 输入、输出缓冲区长度及 16,384 个单元的上限，只有原生布局成功才写回行记录。显示器 DPI 改变时更新文字缓存版本。

`ParagraphView` 按公共渲染器给定的行坐标直接绘制。只有分配额外字间距时才分段定位，同一行的各段共用基线。UI Automation 保留原始正文。移除段落样式后恢复原有单行 TextBlock。原生文本输入仍使用 TextBox。

在验收数据 `states[].nodes` 中，`paragraph.lines` 是公共排版结果，`visibleLines` 是交给 WPF 的绘制记录。后者包含每行的实际前进宽度和基线，各段的 `x` 相对行首，`localX` 相对整个文字控件。宽度单位为 DIP，不能直接当作截图中着色像素的数量。

## 路径与拖动

- `path` 使用节点左上角作为原点，支持 `M L C Z` 路径、圆角描边与可选填充。路径和 `box.grid` 点阵均允许鼠标命中下层控件。
- `drag` 在按下时记录 token，并由窗口捕获鼠标。经过 DPI 和滚动变换后，回调收到整张 Layer 上的 DIP 坐标。拖过其他节点或触发 React 重排时，事件仍发往同一个 token。释放产生 `up`，按 Escape、失焦或系统撤销捕获产生一次 `cancel`。
- 声明拖动预览时，`DragBegin` 接收 PDG1 快照。宿主检查魔数、边数和输入长度 `52 + 28 × count`，最多 4,096 条边。每次 `DragMove` 接收指针坐标并写入精确长度为 `8 + 96 × count` 的输出视图。失败或 `DragEnd` 后需重新开始手势。
- `PatchDrag` 先验证 token 和路径，再原位更新 WPF 的 `TranslateTransform` 与 `DrawingVisual`。位移基于最近的完整布局，未列出的节点维持原样。下一次完整 `Mount` 会先清除全部临时效果，取消拖动时即使传入与原来相同的帧也会复位。

## 验收

应用打包完成后，从 `runtime/` 执行 `node tests/native-host/check.mjs`。测试的业务样例和断言位于 [tests/native-host](../../tests/native-host/)，宿主只知道通用操作。命令 `PaperHost.exe --verify 输出目录 步骤.json` 屏幕外启动同一份发布程序，隔离数据并禁用声音播放。

每次运行记录视口、关键节点矩形、输入和事件、原生截图、测量与布局调用次数。测试通过 UI Automation、Win32 窗口消息、WPF 组合输入路由以及可控时钟验证。拖动测试向本进程窗口发送按下、移动和释放消息，在移动之间让 React 完成提交。测试模式不占用用户桌面的鼠标捕获。四档离屏缩放检查采样像素和逆映射误差。物理鼠标移出窗口、输入法候选框、讲述人、物理跨屏和扬声器仍需设备验证。

每个 `drag` 的记录都写入 `verification.json` 的 `dragTraces`。比较按下后的 `start`、四个 `moves` 和释放后的 `end`。传入 `retained: true` 可断言每次移动只增加一次补丁，未重新调用完整布局或挂载，控件实例、捕获 token 与实际视觉坐标保持一致。传入 `preview` 截图名可在最后一次移动后、释放前采集窗口。
