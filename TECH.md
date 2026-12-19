# Nuo 0.2 · Web 与 Windows 共用的 React 运行时

[七个框架包](./runtime/packages/)　·　[应用源码](./example/react/)　·　[最小示例](./example/react/counter/App.tsx)　·　[构建命令](./runtime/README.md)　·　[原始设计](./SPEC.md)

**应用开发者只需在 `example/react/<名称>/App.tsx` 默认导出一个 React 组件。** 一份 JSX 定义页面结构、样式、交互和响应式规则。每个应用只生成一个 `app.js`，Windows 与 Web 加载相同的字节。React、渲染器和平台绑定由各自的宿主提供。改变业务代码时可以跳过 .NET、Rust 和 C++ 编译。

## 1. 从同一份源码运行

按[开发指南](./runtime/README.md#编译)准备工具并安装依赖。在 `runtime/` 目录运行下表中的命令。Windows x64 上默认构建 Windows 和 Web 两个版本。若只需 Web，把命令中的 `build` 换成 `build:web`。

| 应用源码 | 构建命令 | 本地输出目录 |
| --- | --- | --- |
| [段落排版](./example/react/typography/App.tsx) | `npm run build -- typography` | `dist/typography/` |
| [流程白板](./example/react/flowboard/App.tsx) | `npm run build -- flowboard` | `dist/flowboard/` |
| [番茄时光](./example/react/pomodoro/App.tsx) | `npm run build -- pomodoro` | `dist/pomodoro/` |
| [纸间](./example/react/whiteboard/App.tsx) | `npm run build -- whiteboard` | `dist/whiteboard/` |
| [计数器](./example/react/counter/App.tsx) | `npm run build -- counter` | `dist/counter/` |

离线运行 Web 版时，打开对应目录的 `index.html` 使用主线程，打开 `worker.html` 使用独立 UI Worker。Windows 版运行 `windows/NuoHost.exe`，须保留整个目录。完成双端构建后，用 `npm run package -- flowboard` 为流程白板打包。输出包括静态网站 `web.zip`、完整 Windows 目录 `windows-x64.zip` 和仅含 JS、清单与素材的 `application.zip`。业务包需要匹配的宿主。

### 从 Paper 迁移

- 在**应用源码**中，将 `@paper/components` 和 `@paper/runtime` 改为 `@nuo/components` 和 `@nuo/runtime`。切换到新版本后，在 `runtime/` 运行 `npm ci --ignore-scripts` 重新关联工作区包，再执行 `npm run build` 让宿主和应用一起更新。
- 对**已构建的业务包**，[宿主](./runtime/packages/runtime/boot.ts)保留 `globalThis.Paper` 别名，兼容原有的 API 1 入口。[构建器](./runtime/scripts/build.mjs)将新业务包的导入绑定到 `globalThis.Nuo`。应用组件直接从工作区包导入，无需访问全局对象。
- 将 **Windows 启动脚本和快捷方式**指向 `NuoHost.exe`。同时更新 `NuoHost.dll`、`NuoHost.deps.json`、`NuoHost.runtimeconfig.json` 和其余运行文件。建议将完整新包解压到独立目录，避免混入旧版程序集。
- 要继续使用**已有存档**，请保留应用 ID 和存储键。Web 继续沿用 `paper.` 默认前缀，番茄时光保留 `paper.tomato.v1`，Windows 仍读写 `TomatoTime` 目录。

历史报告、对照页和旧测试数据保留了当时的名称。阅读性能结果时，请以对应实验的版本、工作负载和机器信息为准。

## 2. 为什么现在可以共用布局

旧版在 `Face` 处分叉。浏览器写一遍 HTML 和 CSS，Windows 再写一遍 XAML 和位置计算。新版把分叉点下移到了**已经完成布局的控件**。例子中的“开始专注”按钮由应用定义一次。父容器声明横排、居中、间距及左右按钮，内核计算每个控件的全局矩形，宿主只创建和更新平台按钮。

~~~text
                example/react/<name>/App.tsx
                 │ esbuild，编译一次
                 ▼
            app.js + app.json + assets
                 │ 从宿主获取 React、JSX 和公共组件
                 ▼
       React → 自定义 reconciler → 有父子关系的 UI 树
                 │
          测量需要自然尺寸的文本
                 │
     ┌───────────┴───────────────────┐
     │ PUI1 布局树                    │ RSC2 快照或增量
     │ 行、列、叠放、叶子             │ SceneView 中的 Rect
     ▼                               ▼
     Rust 布局 → 全局矩形             C++ 校验、切换、命中
     └───────────┬───────────────────┘
                 │ 平台控件与绘图表面
         ┌───────┴────────┐
    浏览器 DOM         WPF 原生控件
    Wasm + CanvasKit   DLL + SkiaSharp
~~~

- **真正共享的内容**包括 React 业务代码、页面结构、布局约束、事件处理、场景协议、Rust 布局和 C++ 场景算法。弹窗、按钮排序、窄屏切换、倒计时状态也在应用 JSX 中。浏览器由统一的自定义渲染器驱动 DOM。
- **需要分端的内容**包括窗口、输入法、焦点、无障碍、字体测量、存档和铃声。浏览器使用本地 JS 引擎，Windows 使用 ClearScript V8。宿主适配器读取最终位置，不含应用名称判断、控件排列模板或专用页面。
- **跨边界数据**包括 PUI1 布局树、RSC2 场景快照与增量、PDG1 拖动数据和可选的 PTX1 段落度量。Pretext 在宿主 JS 中计算分行。普通控件的颜色、文字行及无障碍名称交给展示层，Windows 的控件列表通过 JSON 传给 WPF。事件按 token 回到 JS，函数和 Fiber 留在 JS。

### Web 可以把哪些工作移出主线程

默认入口使用主线程。选择 `worker.html` 或 `?render=worker` 时，[文档端](./runtime/packages/platform-web/worker-client.ts)管理 DOM、输入、焦点、无障碍、音频和存储，[专用 Worker](./runtime/packages/platform-web/worker.ts)管理 React、Pretext、Wasm、命中和 CanvasKit。两者通过[类型化消息](./runtime/packages/platform-web/worker-protocol.ts)交换事件、控件、局部位移、图元包与可转移的位图。绘制完成后主线程先展示，再回复确认，Worker 才切换 RSC2 命中版本。

同一 Worker 里的一段同步计算仍可能让应用自己的回调排队。应用可以用 `startTransition` 降低重型视图更新的优先级，同时保留紧急输入。[异步渲染设计](./docs/async-render.md) · [两类输入的实测](./benchmarks/async-render/README.md)

### 样式、动效和玻璃怎样进入画面

构建时 [CSS 编译器](./runtime/scripts/styles.mjs) 把 `.nuo.css` 的单类映射成数据，与类型化样式和现有 JSX 属性合并。布局属性进入 PUI1。普通控件的材质由浏览器或 WPF 合成。场景内的 `BackdropFilter` 则在 CanvasKit 和 SkiaSharp 内部采样已经绘制的像素。主体代码见[样式与动效指南](./docs/styles-and-motion.md)和[实测对照](./benchmarks/materials/README.md)。

动画器记录相对于基准布局的目标位移和时间参数。Worker 在提交时下发目标和子树成员，文档端按屏幕刷新更新展示位置。Windows 使用同一套插值器和 WPF 刷新回调。工具条和按钮在同一帧移动，实际命中区域随控件移动。动画中间帧不需要重新执行 React 或调用布局内核。

### 多行文本如何参与布局

[三种引擎的实时对照](./benchmarks/typography/index.html)与[性能和一致性结果](./benchmarks/typography/README.md)使用隔离的构建。Pretext 移植版让 C++ 保存数值化段落并计算每行边界。Web 编译为 Wasm，Windows 编译为 DLL。准备文本和生成行字符串仍在 JS 端执行。

多行 `Text` 默认使用原版 `@chenglou/pretext@1.0.0`。两个宿主都把它编入 `host.js`。Web 用浏览器 Canvas 取得字体宽度，Windows 在 ClearScript V8 中通过测量适配器调用 WPF。PUI1 按容器约束分配宽度，Pretext 计算行边界，Nuo 处理对齐和截断。自动高度改变时，PUI1 再排一次容器和后续控件。若页面需要复用原有 C++ 规则，可以显式指定 `textEngine="ptx1"`。[生产适配器与验证记录](./docs/text-layout.md)

### 卡片移动为什么可以跳过 React 和布局

借鉴 Flutter [Flow 的绘制阶段位移](https://api.flutter.dev/flutter/widgets/Flow-class.html)和 [RenderObject 的局部重绘](https://api.flutter.dev/flutter/rendering/RenderObject/markNeedsPaint.html)，Nuo 把位置预览和持久状态提交分开。组件和业务逻辑仍由 JavaScript 执行，C++ 同源编译到 Wasm 与 Windows DLL。这个机制也能用于没有连线的可拖动容器。

| 阶段 | 运行时执行的工作 |
| --- | --- |
| 按下 | React 提交选中样式和层级，执行一次 PUI1。渲染器在已提交树中找到 `Stack.dragLayer` 的所有控件和相关 `Path.connection`，将初始坐标、边界、端点一次传给 `pdg_begin`。 |
| 移动 | 输入直接调用 `pdg_move(x,y)`。Core 相对起点计算受限位移和相关曲线。JS 只格式化这些路径，Web 修改 CSS transform 和 SVG 路径，Windows 修改 WPF RenderTransform 和路径几何。命中区域随控件一起移动。 |
| 松开 | 清理临时状态，React 按抬起坐标提交最终位置。达到移动阈值的拖动只占一次撤销记录。 |
| 取消或失效 | 取消用原图恢复。新的全帧提交、窗口尺寸变化、卸载均释放预览。缺少宿主能力或预览失败时走原有的 onDrag 更新。 |

PDG1 保留一次拖动的几何与节点引用。每个内核实例支持一次活动拖动。连接点拉出新线时仍由 React 处理命中反馈与提示文字。常规控件继续使用 PUI1，Web 流程白板仍使用 DOM 与 SVG。下文的 RSC2 增量机制针对自绘的 SceneView。

**验证结果**　[原始对照与截图](./benchmarks/flowboard/retained/README.md)记录五张卡片的连续 60 步移动，整树布局从 60 次降到 0 次。四对测试中，每轮平均主线程任务耗时的中位数从 3.870 降到 1.676 ms/步。该窗口不含按下、松开和启动。Windows 的[验收脚本](./runtime/tests/native-host/check.mjs)生成 `verification.json`，其中的 `dragTraces` 记录横屏移动、竖屏取消时每步的命中、位移、路径和布局次数。

[应用声明](./example/react/flowboard/App.tsx) · [输入分派](./runtime/packages/renderer/index.ts) · [节点绑定](./runtime/packages/renderer/drag.ts) · [二进制编解码](./runtime/packages/protocol/drag.ts) · [共享 C++](./runtime/packages/core/drag.cpp) · [离线对照页](./example/legacy-board/try.html)

## 3. 源码职责

| npm workspace | 从这里开始读 | 职责 |
| --- | --- | --- |
| `@nuo/components` | [组件 API](./runtime/packages/components/index.tsx) | Window、Row、Column、Stack、Spacer、Text、Button、TextInput、Image、Path、DragArea、SceneView 和 Rect |
| `@nuo/runtime` | [启动与注入](./runtime/packages/runtime/boot.ts) · [Hooks](./runtime/packages/runtime/index.tsx) | 单例 React、尺寸订阅、唤醒、时钟、存储、声音和生命周期 |
| `@nuo/renderer` | [协调器](./runtime/packages/renderer/reconciler.ts) · [树与布局](./runtime/packages/renderer/layout.ts) · [提交](./runtime/packages/renderer/index.ts) | 挂载、插入、排序、隐藏和删除嵌套子节点，校验场景、分派事件 |
| `@nuo/protocol` | [PUI1 编码](./runtime/packages/protocol/layout.ts) · [RSC2 控制器](./runtime/packages/protocol/controller.ts) · [宿主契约](./runtime/packages/protocol/host.ts) | 帧格式、版本、限流、激活、失败及恢复 |
| `@nuo/core` | [Rust 布局](./runtime/nuo-renderer/layout/src/lib.rs) · [场景](./runtime/packages/core/scene.cpp) · [Wasm 绑定](./runtime/packages/core/wasm.ts) | 链接 Rust 与 C++17 生成 `scene.wasm` 和 `scene.dll` |
| `@nuo/platform-web` | [浏览器宿主](./runtime/packages/platform-web/index.ts) · [控件映射](./runtime/packages/platform-web/widgets.ts) | DOM 原生输入、CanvasKit、页面恢复、音频、浏览器存储 |
| `@nuo/platform-windows` | [宿主桥接](./runtime/packages/platform-windows/main.ts) · [运行时](./runtime/packages/platform-windows/RuntimeHost.cs) · [控件映射](./runtime/packages/platform-windows/WidgetHost.cs) | WPF、Dispatcher、V8、SkiaSharp、DPI 与 UI Automation |

这些包通过 [npm workspaces](./runtime/package.json) 在本地关联。构建器读取工作区内的 TypeScript 源码，所有包都设置了 `private: true`。历史工作区中的 `archive/paper-0.1/` 独立于当前依赖图。

## 4. 布局、提交与事件

**PUI1。** [C ABI](./runtime/packages/core/layout.h)接收一个 16 字节头及每节点 88 字节的父索引、容器种类、尺寸约束、排列选项和本征尺寸。父节点排在子节点之前。先自底向上求自然尺寸，再自顶向下分配剩余空间，返回每节点 4 个 f32 的全局 `x, y, width, height`。所有位置使用逻辑单位。宿主负责转换为屏幕像素。[完整字段](./runtime/packages/core/README.md)

**React。** 渲染阶段只构造候选节点，提交完成才交给布局器。更新已存在控件时保持 token，避免重建输入框。缩放窗口时，即使 React 组件经 `memo` 跳过重渲染，也会重新排版。模态窗口激活时，背景控件和场景的输入受到限制。异步启动期间关闭页面，迟到的宿主只执行释放。

### SceneView 的保留场景与增量更新

每个 SceneView 拥有独立会话和图元 ID 空间。JS 保留声明式树，C++ 保留按 ID 查找的矩形记录、绘制顺序和命中状态。普通控件的层级、属性、事件绑定和视口都没变时，渲染器跳过 PUI1 和宿主控件提交。只变更 Rect 时无需重新排版整页。

1. [React 渲染器](./runtime/packages/renderer/index.ts)在提交后生成当前视图的目标。控制器保留最后启用的场景及最新请求，在发送前才决定用哪种编码。
2. [差异计算](./runtime/packages/protocol/mutation.ts)按 ID 比较。顺序变化时保留仍按原序排列的最长子序列。新增、移动、更新各用一条写入记录，删除只传 ID。首次打开、重连、改变 viewBox、差异过大或双方未协商增量时发送完整帧。
3. [C++ 内核](./runtime/packages/core/scene.cpp)暂存变更。位置不变的写入直接指向原记录槽，结构变化才重排索引。准备失败释放候选，只有启用时才改变命中版本与 ID 历史。Suspense 恢复时沿用原有的新会话规则。
4. [Web](./runtime/packages/platform-web/raster.ts)把旧位置和新位置都计入重绘范围，按原顺序重绘所有相交图元。带编号的调试画布、尺寸变化或重绘区域过大时允许全画布重画。[Windows](./runtime/packages/platform-windows/SceneView.cs)裁剪 Skia 绘制范围，再向 WPF 提交图像。回调留在 JS，宿主每次接收完整语义表。

每个 SceneView 支持有序 Rect 和插在其中的背景滤镜。含滤镜的场景变更或移除滤镜时保守地重新绘制该表面，避免局部更新遗漏滤镜输入。纯矩形仍走原有增量路径。JS 仍遍历目标列表，局部重绘也会扫描相交项。协议节省的字节不能直接换算成帧率。流程白板用 DOM 与 SVG 绘制卡片，沿用 PDG1 拖动预览。这条场景更新路径用于双画布、番茄图案和[千图元实验](./benchmarks/flowboard/scene/README.md)。详细字段见[场景协议](./docs/scene-protocol.md)。

**跨端存档。** 番茄钟沿用原 Windows `TomatoTime` 目录及 Web `paper.tomato.v1` 键。浏览器按来源隔离存储，本地文件换路径后可能不能读取旧值。计时恢复以截止时间结算。要在到点时听到铃声，需保留应用或标签页运行。应用之间、设备之间不自动同步。

## 5. 验收证据

下表记录 0.2 开发期间的验证。报告中的数字对应当时的构建。本地日志路径相对于 `runtime/`，可通过[验证命令](./runtime/README.md)和测试源码核对。

| 测试 | 结果 |
| --- | --- |
| 只新增一个文件 | 干净目录先构建白板与番茄钟，再加入 `example/react/counter/App.tsx`，把 Zig、.NET 路径置为不可用。通过两端验收，6 个宿主与内核文件的摘要和修改时间均未变化。本地记录为 `build/unified/clean-build.json`。 |
| 包是否共享 | 对每个应用比对两个目标的 `app.js`、`app.json`、资源。跨应用比对两端宿主、原生程序集、DLL、Wasm 和网页模板。[检查代码](./runtime/tests/unified/parity.mjs) |
| 更换业务包 | 解压计数器的两端宿主，依次换入各应用的 `application.zip`，检查宿主哈希并运行交互测试。[换包测试](./runtime/tests/unified/release.mjs) · `build/unified/release.json` |
| 首帧布局 | 相同客户区下比较 81 个带测试 ID 的控件，六个应用最大差小于 0.016 逻辑像素。浮光的 21 个控件首帧最大差为 0。参见[逐节点对照脚本](./runtime/tests/unified/parity.mjs)。 |
| 内核与 React | 107 项测试覆盖二进制协议、布局、段落、场景、异步提交、交互、挂起与恢复、拒包、计时、白板、样式和动效。[内核测试](./runtime/packages/core/) · [集成测试](./runtime/tests/unified/) |
| 毛玻璃 | [浮光四组 Web 检查](./runtime/tests/browser-host/materials.mjs)覆盖两种入口、两种设备像素比、四档模糊强度，另有 [Flutter 画面对照](./benchmarks/materials/README.md)。 |
| Web Worker | 五个示例的 HTTP 与离线手机视口共 10 组，另含 1 组启动回退。额外注入加载失败、延迟确认、位图展示失败和过期交付。[交互测试](./runtime/tests/browser-host/worker.mjs) · [故障测试](./runtime/tests/browser-host/worker-lifecycle.mjs) |
| 段落 | 6 条文本在 80 至 220 逻辑像素间逐宽比较，两种引擎分别通过 846 组跨端分行对照。[Pretext 结果](./docs/pretext-sweep.json) · [PTX1 结果](./docs/text-sweep.json) · [交互对照](./runtime/tests/browser-host/typography.mjs) |
| 平台功能 | 六个 Windows 原生程序和 17 个常规浏览器场景，包含换行、离线、触摸模拟、拖放与取消、中文输入、键盘、统计、四轮长休及失败重试。[Windows 验收脚本](./runtime/tests/native-host/cases.mjs) · [Web 验收脚本](./runtime/tests/browser-host/check.mjs) |
| 实际计时 | 浏览器真实运行一分钟并静音采样 Web Audio。完成一次，采到四个音符。[录测脚本](./runtime/tests/browser-host/check-alarm.mjs) |

**现阶段限制。** 内核支持自有布局子集，最大 4,096 个 UI 节点、128 层。只有自动宽度段落及其可收窄的容器参与负空间压缩。段落暂限单一文字样式和从左至右的排版。每端使用系统字体，字形和实际光栅像素可能不同。当前绘图走软件光栅。尚未交付 macOS、Android、iOS，手机视口只用于测试响应式布局。测试没有替代真实讲述人、物理跨屏移动或扬声器试听。业务包按可信本地代码运行，尚无外部插件沙箱或代码签名。
