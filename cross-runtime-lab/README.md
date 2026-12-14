# 保留 React，给五个平台共用一个场景内核

[打开离线实验](./build/demo.html) · [组件](./Board.mjs) · [React 宿主配置](./renderer.mjs) · [C++ 内核](./scene.cpp) · [三种调用方式](./transports.mjs) · [集成测试](./test.mjs)

**建议采用两层运行逻辑，允许每个宿主选择进程数。** 业务开发者写标准 React 函数组件。JS 引擎执行组件、Hooks 和事件回调。场景内核接收已经提交的数据，负责持续交互。桌面端可以把内核放进另一个进程，手机上优先把它链接进应用。只有执行 React 的一侧需要 JS 引擎。

这里把白板当作检验跨端设计的例子。假设目标还包括表单、列表、编辑器和系统交互，优先复用现成控件。如果目标是整套自绘 UI 框架，文末列出了需要自己补齐的能力。

## 从一个组件分开两条路径

~~~tsx
function Editor() {
  const [selection, select] = useState<string | null>(null)
  const [title, rename] = useState('未命名')
  return (
    <Screen>
      <Toolbar selectedId={selection} />
      <SceneView documentId="page-1" onSelect={select} />
      <TextField value={title} onChangeText={rename} />
    </Screen>
  )
}
~~~

这是 API 草图。`Screen`、`Toolbar` 和 `TextField` 在 Web 上使用 DOM，在原生端用 React Native 或平台控件。`SceneView` 是一个拥有绘制区域的宿主组件。它暴露稳定的属性和事件，隐藏不同平台获取窗口、触摸和绘图表面的方式。

~~~text
React 组件、Hooks、调度、业务回调                   JS 引擎
    ├─ 常规控件 → React DOM / React Native Fabric → 系统输入、焦点、读屏
    └─ SceneView
         ├─ 传入文档句柄与配置                 现成宿主组件即可
         └─ 如果需要用 JSX 描述场景节点          一个专用的 React renderer
                ↓ 提交批次                         ↑ 带版本的语义事件
         同进程函数调用 / 进程内队列 / IPC / Wasm 导出函数
                ↓                                 ↑
         共享 C++ 内核 → 场景、命中测试、局部动画、绘制
                ↕
         平台适配 → 屏幕刷新、字体、输入法、无障碍、生命周期
~~~

**什么时候值得写自己的 renderer？** 如果组件只传 `documentId`、缩放设置和回调，一个原生视图就够了。如果希望业务直接用 `<Layer><Path /></Layer>` 描述场景，才需要把 JSX 子树翻译成图元。这个实验专门验证后一种情况。主应用仍可使用已有的 renderer。单独的 React 根需要显式传递上下文和主题。

React 的 [react-reconciler](https://github.com/react/react/blob/main/packages/react-reconciler/README.md) 属于实验包，版本与 React 分开。把对 Host Config 的依赖集中到一个包，固定配对版本，升级时跑集成测试。可以对照 [React Native Skia 的场景根](https://github.com/wcandillon/react-native-skia/blob/main/packages/skia/src/sksg/Reconciler.ts) 和 [Fabric 的渲染流程](https://reactnative.dev/architecture/render-pipeline)。

## 每个平台需要写到哪一层

| 目标 | React 和 UI | 共享内核怎样接入 | 本次证据 |
| --- | --- | --- | --- |
| Web | 浏览器 JS、React DOM、绘图区域 | C++ 编译成 Wasm，重计算可交给 Worker。示例由 SVG 绘制 | Edge 离线交互通过 |
| Windows | 可用 [React Native Windows](https://github.com/microsoft/react-native-windows) 或 WinUI 宿主 | 链接原生库，也可以启动独立进程，通过管道收发 | Node 调用 DLL、启动 C++ 进程并通过管道收发均通过 |
| macOS | 可用 [React Native macOS](https://github.com/microsoft/react-native-macos) 或 AppKit 宿主 | 优先直连原生库，需要隔离时评估 [XPC](https://developer.apple.com/documentation/xpc) | ARM64 Mach-O 目标文件 |
| Android | React Native、Hermes、平台视图 | 用 [NDK](https://developer.android.com/ndk/guides) 编译原生库，平台入口负责视图注册、触控和生命周期 | 面向 Android 的 ARM64 ELF 目标文件 |
| iOS | React Native、Hermes、UIKit | C++ 链接入应用，用 Objective-C++ 接平台层。需要分发库时可用 [XCFramework](https://developer.apple.com/documentation/xcode/creating-a-multiplatform-binary-framework-bundle) | ARM64 Mach-O 目标文件 |

目标文件只说明纯计算部分能编译。没有链接 Apple 或 Android SDK，也没有构建这三个平台的 App。桌面 React Native 由独立项目维护，先验证所需版本、原生组件和第三方模块的兼容性。

[Apple 技术支持](https://developer.apple.com/forums/thread/747499)说明普通 iOS 应用无法自行派生子进程。[系统扩展](https://developer.apple.com/documentation/technologyoverviews/app-extensions)有特定用途和生命周期。[Android](https://developer.android.com/guide/components/processes-and-threads) 允许单独配置组件进程，但默认同进程即可。Web Worker 也不能当成由应用控制的独立 OS 进程。

## Bridge 里真正值得统一的内容

1. **调用语义**。例如 `submit(surface, baseRevision, revision, changes)`、`measure(id, revision)`、`onSelect(id, revision)`。ID 有作用域，回调函数和 Fiber 指针留在 JS。版本、资源生命周期、取消和错误行为都要明确。
2. **调用方式**。同进程可以直接调用 C++，大块数据可以交给有明确所有权的缓冲区。跨线程需要排队和明确线程归属。跨进程用可序列化消息、句柄或受控共享内存。JSI 是 JS 与 C++ 的进程内接口，跨进程时仍要做 IPC。生产实现不必给每次进程内调用都套上字节编解码。
3. **系统能力**。键盘、剪贴板、输入法、辅助功能、窗口、文件授权需要调用真实平台 API。先复用已有组件和模块，新增能力再做平台适配。[React Native Codegen](https://reactnative.dev/docs/the-new-architecture/what-is-codegen) 能从规格生成部分绑定，[纯 C++ 模块](https://reactnative.dev/docs/the-new-architecture/pure-cxx-modules) 可在 Android 和 iOS 共用实现。原生绘图区域仍需原生视图承载。

Wasm 是一种可执行产物。它可以作为浏览器里的计算内核，手机和桌面则把同一份源码分别编译成本机库。若必须在所有平台运行完全相同的 Wasm 文件，每个原生宿主还要提供 Wasm 执行环境和导入的系统函数。这个选择主要适用于可移植插件等明确需求。[Emscripten](https://emscripten.org/docs/introducing_emscripten/about_emscripten.html) 和 [CanvasKit](https://skia.org/docs/user/modules/canvaskit/) 展示了 C++ 在 Web 上的路线。

## 一次操作谁说了算

**点一下**。宿主按照当前可交互版本命中图形 9，回传 ID 和版本。JS 找到回调，执行 `setState`。React 完成一次提交，向内核发送一批更新。实验里同一个点随后命中图形 7。闭包从未离开 JS。

**拖一笔**。让宿主在本地采样触点、处理压感、更新预览并跟随屏幕刷新。抬笔时发出一次包含笔画句柄或数据块的文档操作。工具栏需要的选中项、撤销栈状态等按需通知 React。大文档由一个文档模型拥有，React 读取小份的[不可变快照](https://react.dev/reference/react/useSyncExternalStore)。不要在 JS 与 C++ 两边各维护一套可独立修改的文档。

**提交和上屏**。React 的并发 render 可能挂起或被放弃，`createInstance` 只创建局部候选对象。这个示例在 `resetAfterCommit` 汇总本批宿主变更。本地 [ReactFiberWorkLoop.js](../sources/react-19.3.1/packages/react-reconciler/src/ReactFiberWorkLoop.js#L4038) 中，之后还会切换当前树并执行 layout effects。实测异步管道的顺序是发送、执行 `useLayoutEffect`、JS 收到内核确认。内核确认只表示接收成功。真正的屏幕显示需要宿主另行报告。跨进程测量采用带版本的缓存或异步返回，避免在主线程同步等待回复。

**慢消费者或进程重启**。独立完整快照可以只保留最新一版。相互依赖的增量必须按序应用，缺少基线时请求完整快照。给每个视图和运行会话独立编号，忽略旧会话回复。笔画采样和文档操作要保持正确顺序，允许合并的是可替换的预览。需要隔离故障时，让 UI、输入和绘图表面留在宿主侧，优先拆出解码、导出等耗时任务。

## 如何复现实验

当前目录已有本机产物。直接打开 [demo.html](./build/demo.html)，不需要网络或服务。运行 `npm test` 可以复测三条调用路径。测试不会启动常驻服务。

本次使用 Node 24.9.0、React 19.3.1、react-reconciler 0.34.0、Zig 0.14.1 提供的 C++ 编译器。干净目录在 Windows PowerShell 中可以这样构建。已有 Zig 0.14.1 在 PATH 时，跳过中间三行。

~~~powershell
npm ci --ignore-scripts
$tools = Join-Path $env:TEMP 'react-bridge-probe-20261213'
py -3 -m pip install --no-deps --target "$tools\compiler" ziglang==0.14.1
$env:ZIG = Join-Path $tools 'compiler\ziglang\zig.exe'
npm run build
npm test
~~~

- 两个矩形的示例快照为 52 字节，含 3 个头字段及每个图形 5 个 32 位字段。这个数字只对应此例，不含传输帧头。演示采用全量快照，限制 32 个矩形、单场景、串行调用。测试适配器使用 Koffi，生产框架不依赖它。
- 三条路径均验证命中、状态更新、过期版本拒绝、坏包无副作用、卸载。另起一个子进程验证完整快照恢复，另测挂起期间不发布候选树和异步确认顺序。
- 尚未验证原生图形绘制、手机触控延迟、GPU、输入法、读屏和多窗口。这个测试不提供性能排名。

## 建议的首个产品切片

先用同一个编辑页面验证工具栏、一个可缩放的画布和一个能中文输入的标题。优先在 Android 和 iOS 上跑通中文组合输入、粘贴、焦点、键盘遮挡、TalkBack 和 VoiceOver、切后台再恢复。桌面同步覆盖键鼠、快捷键、缩放和多窗口。若这些常规控件都改成自绘，还需自己提供文本排版、选区、光标、无障碍语义树与焦点导航。这部分往往比接上 React 更耗时。

在同一台设备上比较直接调用、工作队列和独立进程。记录输入到显示的 p95 / p99 延迟、掉帧、每帧跨边界字节数、内存与恢复时间。只有明确的故障隔离、权限隔离或性能收益才值得承担双进程的复杂度。
