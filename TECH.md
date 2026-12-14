# Paper 0.2 · 一份 React 页面，Windows 和 Web 共用布局内核

[七个框架包](./runtime/packages/)　·　[应用源码](./runtime/apps/)　·　[最小示例](./runtime/apps/counter/App.tsx)　·　[构建命令](./runtime/README.md)　·　[原始设计](./SPEC.md)

**应用开发者只需在 `runtime/apps/<名称>/App.tsx` 默认导出一个 React 组件。** 一份 JSX 定义页面结构、样式、交互和响应式规则。每个应用只生成一个 `app.js`，Windows 与 Web 加载相同的字节。React、渲染器和平台绑定由各自的宿主提供。改变业务代码时可以跳过 .NET 和 C++ 编译。

## 1. 从同一份源码运行

| 应用 | 页面定义 | Web 单文件 | Windows x64 | 可移植业务包 |
| --- | --- | --- | --- | --- |
| 段落排版 | [App.tsx](./runtime/apps/typography/App.tsx) | [离线运行](./runtime/dist/typography/index.html) | [直接运行](./runtime/dist/typography/windows/PaperHost.exe) · [ZIP](./runtime/dist/typography/windows-x64.zip) | [application.zip](./runtime/dist/typography/application.zip) |
| 流程白板 | [App.tsx](./runtime/apps/flowboard/App.tsx) | [离线运行](./runtime/dist/flowboard/index.html) | [直接运行](./runtime/dist/flowboard/windows/PaperHost.exe) · [ZIP](./runtime/dist/flowboard/windows-x64.zip) | [application.zip](./runtime/dist/flowboard/application.zip) |
| 番茄时光 | [App.tsx](./runtime/apps/pomodoro/App.tsx) | [离线运行](./runtime/dist/pomodoro/index.html) | [直接运行](./runtime/dist/pomodoro/windows/PaperHost.exe) · [ZIP](./runtime/dist/pomodoro/windows-x64.zip) | [application.zip](./runtime/dist/pomodoro/application.zip) |
| 纸间 | [App.tsx](./runtime/apps/whiteboard/App.tsx) | [离线运行](./runtime/dist/whiteboard/index.html) | [直接运行](./runtime/dist/whiteboard/windows/PaperHost.exe) · [ZIP](./runtime/dist/whiteboard/windows-x64.zip) | [application.zip](./runtime/dist/whiteboard/application.zip) |
| 计数器 | [唯一源码](./runtime/apps/counter/App.tsx) | [离线运行](./runtime/dist/counter/index.html) | [直接运行](./runtime/dist/counter/windows/PaperHost.exe) · [ZIP](./runtime/dist/counter/windows-x64.zip) | [application.zip](./runtime/dist/counter/application.zip) |

Windows ZIP 需完整解压。Web 静态网站包分别为[段落排版](./runtime/dist/typography/web.zip)、[流程白板](./runtime/dist/flowboard/web.zip)、[番茄时光](./runtime/dist/pomodoro/web.zip)、[双画布](./runtime/dist/whiteboard/web.zip)、[计数器](./runtime/dist/counter/web.zip)。`application.zip` 只含 JS、清单和所需素材，运行时需要匹配的宿主。五套 Windows 发布目录都使用同一个 `PaperHost.exe`。

![Windows 实际运行的番茄时光](./runtime/build/unified/check-windows/pomodoro/first.png)

## 2. 为什么现在可以共用布局

旧版在 `Face` 处分叉。浏览器写一遍 HTML 和 CSS，Windows 再写一遍 XAML 和位置计算。新版把分叉点下移到了**已经完成布局的控件**。例子中的“开始专注”按钮由应用定义一次。父容器声明横排、居中、间距及左右按钮，内核计算每个控件的全局矩形，宿主只创建和更新平台按钮。

~~~text
                apps/<name>/App.tsx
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
     C++ 排版 → 全局矩形              C++ 校验、切换、命中
     └───────────┬───────────────────┘
                 │ 平台控件与绘图表面
         ┌───────┴────────┐
    浏览器 DOM         WPF 原生控件
    Wasm + CanvasKit   DLL + SkiaSharp
~~~

- **真正共享的内容**包括 React 业务代码、页面结构、布局约束、事件处理、场景协议和 C++ 算法。弹窗、按钮排序、窄屏切换、倒计时状态也在应用 JSX 中。浏览器由统一的自定义渲染器驱动 DOM。
- **需要分端的内容**包括窗口、输入法、焦点、无障碍、字体测量、存档和铃声。浏览器使用本地 JS 引擎，Windows 使用 ClearScript V8。宿主适配器读取最终位置，不含应用名称判断、控件排列模板或专用页面。
- **跨边界数据**包括 PUI1 布局树、RSC2 场景快照与增量、PDG1 拖动数据和可选的 PTX1 段落度量。Pretext 在宿主 JS 中计算分行。普通控件的颜色、文字行及无障碍名称交给展示层，Windows 的控件列表通过 JSON 传给 WPF。事件按 token 回到 JS，函数和 Fiber 留在 JS。

### 多行文本如何参与布局

[三种引擎的实时对照](./benchmarks/typography/index.html)与[性能和一致性结果](./benchmarks/typography/README.md)使用隔离的构建。Pretext 移植版让 C++ 保存数值化段落并计算每行边界。Web 编译为 Wasm，Windows 编译为 DLL。准备文本和生成行字符串仍在 JS 端执行。

多行 `Text` 默认使用原版 `@chenglou/pretext@1.0.0`。两个宿主都把它编入 `host.js`。Web 用浏览器 Canvas 取得字体宽度，Windows 在 ClearScript V8 中通过测量适配器调用 WPF。PUI1 按容器约束分配宽度，Pretext 计算行边界，Paper 处理对齐和截断。自动高度改变时，PUI1 再排一次容器和后续控件。若页面需要复用原有 C++ 规则，可以显式指定 `textEngine="ptx1"`。[生产适配器与验证记录](./docs/text-layout.md)

### 卡片移动为什么可以跳过 React 和布局

借鉴 Flutter [Flow 的绘制阶段位移](https://api.flutter.dev/flutter/widgets/Flow-class.html)和 [RenderObject 的局部重绘](https://api.flutter.dev/flutter/rendering/RenderObject/markNeedsPaint.html)，Paper 把位置预览和持久状态提交分开。组件和业务逻辑仍由 JavaScript 执行，C++ 同源编译到 Wasm 与 Windows DLL。这个机制也能用于没有连线的可拖动容器。

| 阶段 | 运行时执行的工作 |
| --- | --- |
| 按下 | React 提交选中样式和层级，执行一次 PUI1。渲染器在已提交树中找到 `Stack.dragLayer` 的所有控件和相关 `Path.connection`，将初始坐标、边界、端点一次传给 `pdg_begin`。 |
| 移动 | 输入直接调用 `pdg_move(x,y)`。Core 相对起点计算受限位移和相关曲线。JS 只格式化这些路径，Web 修改 CSS transform 和 SVG 路径，Windows 修改 WPF RenderTransform 和路径几何。命中区域随控件一起移动。 |
| 松开 | 清理临时状态，React 按抬起坐标提交最终位置。达到移动阈值的拖动只占一次撤销记录。 |
| 取消或失效 | 取消用原图恢复。新的全帧提交、窗口尺寸变化、卸载均释放预览。缺少宿主能力或预览失败时走原有的 onDrag 更新。 |

PDG1 保留一次拖动的几何与节点引用。每个内核实例支持一次活动拖动。连接点拉出新线时仍由 React 处理命中反馈与提示文字。常规控件继续使用 PUI1，Web 流程白板仍使用 DOM 与 SVG。下文的 RSC2 增量机制针对自绘的 SceneView。

**验证结果**　[原始对照与截图](./benchmarks/flowboard/retained/README.md)记录五张卡片的连续 60 步移动，整树布局从 60 次降到 0 次。四对测试中，每轮平均主线程任务耗时的中位数从 3.870 降到 1.676 ms/步。该窗口不含按下、松开和启动。Windows 的 [dragTraces](./runtime/build/unified/check-windows/flowboard/verification.json) 记录横屏移动、竖屏取消时每步的命中、位移、路径和布局次数。

[应用声明](./runtime/apps/flowboard/App.tsx) · [输入分派](./runtime/packages/renderer/index.ts) · [节点绑定](./runtime/packages/renderer/drag.ts) · [二进制编解码](./runtime/packages/protocol/drag.ts) · [共享 C++](./runtime/packages/core/drag.cpp) · [离线对照页](./try.html)

## 3. 源码职责

| npm workspace | 从这里开始读 | 职责 |
| --- | --- | --- |
| `@paper/components` | [组件 API](./runtime/packages/components/index.tsx) | Window、Row、Column、Stack、Spacer、Text、Button、TextInput、Image、Path、DragArea、SceneView 和 Rect |
| `@paper/runtime` | [启动与注入](./runtime/packages/runtime/boot.ts) · [Hooks](./runtime/packages/runtime/index.tsx) | 单例 React、尺寸订阅、唤醒、时钟、存储、声音和生命周期 |
| `@paper/renderer` | [协调器](./runtime/packages/renderer/reconciler.ts) · [树与布局](./runtime/packages/renderer/layout.ts) · [提交](./runtime/packages/renderer/index.ts) | 挂载、插入、排序、隐藏和删除嵌套子节点，校验场景、分派事件 |
| `@paper/protocol` | [PUI1 编码](./runtime/packages/protocol/layout.ts) · [RSC2 控制器](./runtime/packages/protocol/controller.ts) · [宿主契约](./runtime/packages/protocol/host.ts) | 帧格式、版本、限流、激活、失败及恢复 |
| `@paper/core` | [布局](./runtime/packages/core/layout.cpp) · [场景](./runtime/packages/core/scene.cpp) · [Wasm 绑定](./runtime/packages/core/wasm.ts) | 同源 C++17 编译出 `scene.wasm` 和 `scene.dll` |
| `@paper/platform-web` | [浏览器宿主](./runtime/packages/platform-web/index.ts) · [控件映射](./runtime/packages/platform-web/widgets.ts) | DOM 原生输入、CanvasKit、页面恢复、音频、浏览器存储 |
| `@paper/platform-windows` | [宿主桥接](./runtime/packages/platform-windows/main.ts) · [运行时](./runtime/packages/platform-windows/RuntimeHost.cs) · [控件映射](./runtime/packages/platform-windows/WidgetHost.cs) | WPF、Dispatcher、V8、SkiaSharp、DPI 与 UI Automation |

这些包通过 [npm workspaces](./runtime/package.json) 在本地关联。TypeScript 源码由项目构建器消费，包当前均为私有。旧版源码保存在 [archive/paper-0.1](./archive/paper-0.1/)，不在 workspace 依赖图内。

## 4. 布局、提交与事件

**PUI1。** [C++ 接口](./runtime/packages/core/layout.h)接收一个 16 字节头及每节点 88 字节的父索引、容器种类、尺寸约束、排列选项和本征尺寸。父节点排在子节点之前。先自底向上求自然尺寸，再自顶向下分配剩余空间，返回每节点 4 个 f32 的全局 `x, y, width, height`。所有位置使用逻辑单位。宿主负责转换为屏幕像素。[完整字段](./runtime/packages/core/README.md)

**React。** 渲染阶段只构造候选节点，提交完成才交给布局器。更新已存在控件时保持 token，避免重建输入框。缩放窗口时，即使 React 组件经 `memo` 跳过重渲染，也会重新排版。模态窗口激活时，背景控件和场景的输入受到限制。异步启动期间关闭页面，迟到的宿主只执行释放。

### SceneView 的保留场景与增量更新

每个 SceneView 拥有独立会话和图元 ID 空间。JS 保留声明式树，C++ 保留按 ID 查找的矩形记录、绘制顺序和命中状态。普通控件的层级、属性、事件绑定和视口都没变时，渲染器跳过 PUI1 和宿主控件提交。只变更 Rect 时无需重新排版整页。

1. [React 渲染器](./runtime/packages/renderer/index.ts)在提交后生成当前视图的目标。控制器保留最后启用的场景及最新请求，在发送前才决定用哪种编码。
2. [差异计算](./runtime/packages/protocol/mutation.ts)按 ID 比较。顺序变化时保留仍按原序排列的最长子序列。新增、移动、更新各用一条写入记录，删除只传 ID。首次打开、重连、改变 viewBox、差异过大或双方未协商增量时发送完整帧。
3. [C++ 内核](./runtime/packages/core/scene.cpp)暂存变更。位置不变的写入直接指向原记录槽，结构变化才重排索引。准备失败释放候选，只有启用时才改变命中版本与 ID 历史。Suspense 恢复时沿用原有的新会话规则。
4. [Web](./runtime/packages/platform-web/raster.ts)把旧位置和新位置都计入重绘范围，按原顺序重绘所有相交图元。带编号的调试画布、尺寸变化或重绘区域过大时允许全画布重画。[Windows](./runtime/packages/platform-windows/SceneView.cs)裁剪 Skia 绘制范围，再向 WPF 提交图像。回调留在 JS，宿主每次接收完整语义表。

现阶段支持每个 SceneView 内的一层有序 Rect。JS 仍遍历目标列表，局部重绘也会扫描相交项。协议节省的字节不能直接换算成帧率。流程白板用 DOM 与 SVG 绘制卡片，沿用 PDG1 拖动预览。这条场景更新路径用于双画布、番茄图案和[千图元实验](./benchmarks/flowboard/scene/README.md)。详细字段见[场景协议](./docs/scene-protocol.md)。

**跨端存档。** 番茄钟沿用原 Windows `TomatoTime` 目录及 Web `paper.tomato.v1` 键。浏览器按来源隔离存储，本地文件换路径后可能不能读取旧值。计时恢复以截止时间结算。要在到点时听到铃声，需保留应用或标签页运行。应用之间、设备之间不自动同步。

## 5. 验收证据

| 测试 | 结果 |
| --- | --- |
| 只新增一个文件 | 干净目录先构建白板与番茄钟，再加入 `apps/counter/App.tsx`，把 Zig、.NET 路径置为不可用。通过两端验收，6 个宿主与内核文件的摘要和修改时间均未变化。[记录](./runtime/build/unified/clean-build.json) |
| 包是否共享 | 对每个应用比对两个目标的 `app.js`、`app.json`、资源。跨应用比对两端宿主、原生程序集、DLL、Wasm 和网页模板。[检查代码](./runtime/tests/unified/parity.mjs) |
| 更换业务包 | 解压计数器的两端宿主，依次换入各应用的 `application.zip`，检查宿主哈希并运行交互测试。[换包测试](./runtime/tests/unified/release.mjs) · [结果](./runtime/build/unified/release.json) |
| 首帧布局 | 相同客户区下比较 60 个带测试 ID 的控件，五个应用最大差小于 0.016 逻辑像素。[逐节点结果](./runtime/build/unified/parity.json) |
| 内核与 React | 97 项测试覆盖二进制协议、布局、段落、场景、交互、挂起与恢复、拒包、计时和白板。[验证日志](./runtime/build/unified/pretext-verify.log) |
| 段落 | 6 条文本在 80 至 220 逻辑像素间逐宽比较，两种引擎分别通过 846 组跨端分行对照。[Pretext 结果](./docs/pretext-sweep.json) · [PTX1 结果](./docs/text-sweep.json) · [交互对照](./runtime/build/unified/text-parity.json) |
| 平台功能 | 五个 Windows 原生程序和 17 个浏览器场景，包含换行、离线、触摸模拟、拖放与取消、中文输入、键盘、统计、四轮长休及失败重试。[Windows 验收脚本](./runtime/tests/native-host/cases.mjs) · [Web 验收脚本](./runtime/tests/browser-host/check.mjs) |
| 实际计时 | 浏览器真实运行一分钟并静音采样 Web Audio。完成一次，采到四个音符。[录测结果](./runtime/build/unified/check-web/pomodoro/alarm.json) |

**现阶段限制。** 内核支持自有布局子集，最大 4,096 个 UI 节点、128 层。只有自动宽度段落及其可收窄的容器参与负空间压缩。段落暂限单一文字样式和从左至右的排版。每端使用系统字体，字形和实际光栅像素可能不同。当前绘图走软件光栅。尚未交付 macOS、Android、iOS，手机视口只用于测试响应式布局。测试没有替代真实讲述人、物理跨屏移动或扬声器试听。业务包按可信本地代码运行，尚无外部插件沙箱或代码签名。
