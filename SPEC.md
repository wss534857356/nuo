# Nuo · React 跨端运行时原始设计规格

**v0.1 评审稿  ·  2026-12-14  ·  Web、Windows、macOS、Android、iOS**

> 这份评审稿记录立项时的五端目标。[Nuo 0.2 技术文档](./TECH.md)说明当前实现。Web 和 Windows x64 已共用 JSX、PUI1 布局和 RSC2 场景。macOS、Android 和 iOS 仍是设计目标。第 2 节示例使用现行的 `@nuo/components` 导入路径。

[原始架构图](./docs/react-runtime.svg) · [场景协议](./docs/scene-protocol.md) · [点击原型与复现步骤](./cross-runtime-lab/README.md) · [当前开发指南](./runtime/README.md)

## 1. 要做成什么

写一次 React 页面，五个平台都能打开、输入中文、操作同一份图形数据。应用开发者写 TypeScript、JSX 和 Hooks，框架负责窗口、输入、绘制和打包差异。普通页面可以只用常规控件。需要白板、图表或编辑器时，在页面中加入一块可自绘的区域。

**建议首版交付一份业务源码、一套场景协议、五个可独立构建的应用。** 框架团队给四个原生端提供预编译库，浏览器加载 Wasm。应用团队日常改 JSX 时可以复用已编译的内核。打包、签名和设备验证仍按目标平台进行。

![React 业务组件一条路径交给宿主控件，另一条路径通过场景渲染器向共享 C++ 内核提交场景，内核按版本返回命中结果。](./docs/react-runtime.svg)

图中“原型”指已能演示的矩形点击链路，“拟建”是目标。现有演示用 SVG 显示，Wasm 校验查询版本后返回命中 ID 或状态码。原型还没有异步输入事件、CanvasKit 或原生绘图视图。

| 需要作出的选择 | 本稿建议 | 什么时候值得改变 |
| --- | --- | --- |
| 是否保留 React | 保留 React 和 JS 引擎。只替换场景子树的渲染方式 | 只有放弃现有 Hooks 和生态兼容目标，才重估语言运行时 |
| 是否做标准二进制层 | 先规定场景、事件和版本的含义，并提供一种可回放的二进制编码 | 出现独立发布的第三方内核时再冻结公共 ABI |
| 是否全端跑同一份 Wasm | Web 用 Wasm，四个原生端把同一份 C++ 分别编译 | 有独立分发需求的纯计算插件先试共享 Wasm 文件 |
| 是否固定为双进程 | 默认在应用内调用，异步任务可进入工作线程 | 桌面端出现明确的故障隔离需求时，再为相应任务启用进程间通信 |
| 是否全部自绘 | 使用宿主输入框、列表、按钮及无障碍能力，自绘集中在场景里 | 产品需要统一控件像素表现且能承担输入法、排版、读屏成本时再扩展 |

## 2. 应用开发者写什么

第一款验收应用是一页可以改标题、移动图形、复位的编辑器。选它是因为在同一个页面就能同时检验普通控件、图形交互和跨端打包。下面保留原始场景，入口和组件名采用当前约定。完整应用见[纸间](./example/react/whiteboard/App.tsx)。

~~~tsx
import { useState } from 'react'
import { Window, Column, TextInput, Button, SceneView, Rect } from '@nuo/components'

export default function Editor() {
  const [title, setTitle] = useState('第一页')
  const [moved, setMoved] = useState(false)

  return (
    <Window title="纸间">
      <Column gap={12}>
        <TextInput label="标题" value={title} onChangeText={setTitle} />
        <SceneView width={320} height={160} viewBox={[0, 0, 80, 40]}>
          <Rect id={7} x={0} y={0} width={40} height={40} fill="#A4DAC4" />
          <Rect id={9} x={moved ? 60 : 10} y={10} width={20} height={20}
                fill="#FFB564" label="移动橙色方块"
                onPress={() => setMoved(v => !v)} />
        </SceneView>
        <Button onPress={() => setMoved(false)}>复位</Button>
      </Column>
    </Window>
  )
}
~~~

验收时把标题改成“会议草图”，连续点击场景坐标 `(15, 15)`。第一次命中上层的 9，橙色方块移到右侧。第二次命中下层的 7，它没有点击回调，画面保持不变。点“复位”后标题不丢失，再点同一位置能重新命中 9。键盘和读屏用户可以通过“移动橙色方块”执行同一个动作。

业务代码只依赖公共组件和能力接口。页面中不应出现 `Platform.OS`、`window`、JNI 或原生指针。依赖浏览器 DOM 的 npm 控件需要 Web 适配或替代实现。跨端兼容范围以公共组件行为为准，允许各端使用自己的光标、字形、菜单和焦点表现。

## 3. 一次点击怎样变成下一帧

| 步骤 | 谁负责 | 必须保持的行为 |
| --- | --- | --- |
| ① 采集输入 | 平台视图 | 将鼠标、触控或笔的位置转成场景坐标，附上当前交互版本 |
| ② 找到图形 | 场景内核 | 按绘制次序从前往后查找，返回图形 ID。由适配层把结果与本次输入版本关联 |
| ③ 执行回调 | JS 事件分发器 | 按会话、视图、版本、图形查找回调。闭包留在 JS，失效事件不得误触发新节点 |
| ④ 计算新界面 | React | `setState` 触发候选树计算。挂起、重试或被放弃的树不能改变内核可见状态 |
| ⑤ 提交场景 | 自定义渲染器 | 在一次宿主变更完成后排入一批数据，同时保存对应版本的回调表。JS 不同步等待进程回复 |
| ⑥ 应用与显示 | 内核及平台视图 | 先整批校验，再生成新场景。宿主切换绘制数据和命中快照后才启用相应版本的事件 |

**三个时间点要分开。** React 已提交，只表示 JS 侧完成本次更新。内核已应用，表示它接受了这版数据。宿主启用该帧，表示绘制与输入使用同一版。屏幕实际显示时间只能由支持相应观测的平台报告。在 [React 19.3.1 的提交顺序](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L4038-L4125)和[异步管道实验](./cross-runtime-lab/test.mjs#L92-L114)中可以看到，`useLayoutEffect` 不能用来判断远端是否已确认。

**连续操作走更短的路径。** 拖动时，宿主采样并让内核更新临时位移，随屏幕刷新绘制。业务回调只接收一次拖动结束及最终坐标。业务拒绝、手势取消或对象已删除时清掉预览。抬笔产生的文档操作必须有序保留，允许合并的是尚未显示的中间预览。首版先验证点击，拖动属于下一阶段。

## 4. 代码和状态放在哪里

| 模块 | 拥有的数据及责任 | 边界 |
| --- | --- | --- |
| 应用与 `ui` | 页面状态、导航、标题、业务操作和常规组件 | 接受统一的 props 与事件 |
| `scene-renderer` | 场景子树、稳定 ID、版本化回调表 | 唯一直接依赖 `react-reconciler` 的自建包 |
| `scene-protocol` | 版本协商、消息编解码、错误码、一致性样本 | 不依赖 React、操作系统或 GPU |
| `scene-core` | C++ 场景快照、空间查询、绘制顺序、临时交互 | 分视图保存状态，不持有 JS 对象 |
| `host-web` 和四个原生宿主 | 加载内核、挂载视图、刷新、系统能力与资源释放 | 各端只实现所需的绑定、绘图和系统适配 |

**文档只有一个写入方。** 示例中 React 拥有位置，内核存放可重建的投影。大文档可以由独立文档模型拥有，React 通过 [useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore) 读取缓存的不可变快照。选区与标题等小状态按需订阅。两种模式都避免 JS 和 C++ 各自修改同一份业务数据。

**场景根有明确生命周期。** 主页面由 React DOM 或 React Native 渲染。`SceneView` 取得真实绘图区域后建立独立的 React 根，显式传递主题、语言和业务上下文。调整大小时同步更新坐标变换。卸载先停收事件、取消未完成请求，再释放根、表面和资源。重复挂载不能残留监听器。自定义渲染器使用[实验性的协调器接口](https://github.com/react/react/blob/main/packages/react-reconciler/README.md)，须固定兼容的 React 版本，并随升级重跑测试。

## 5. 五个平台如何组合

“宿主”是承载 JS、创建窗口和接入系统能力的程序。每个宿主都提供绘图表面、输入坐标、刷新时机和可访问性接口。以下是拟采用的首选路线。

| 目标 | 页面与控件 | 场景内核与绘制 | 首个必须验证的风险 |
| --- | --- | --- | --- |
| Web | React DOM，浏览器 JS 引擎 | C++ 编译为 Wasm，CanvasKit 绘图 | 模块冷启动、资源失败重试、缩放后命中 |
| Windows | [React Native Windows](https://github.com/microsoft/react-native-windows)，WinAppSDK 宿主 | 本机库、Skia、原生视图 | 多屏 DPI、鼠标捕获、中文输入 |
| macOS | [React Native macOS](https://github.com/microsoft/react-native-macos)，AppKit | 本机库、Skia、NSView | 宿主版本匹配、触控板、窗口销毁重建 |
| Android | React Native、Hermes、Fabric 原生视图 | NDK 编译原生库、Skia | 触控取消、输入法遮挡、切后台后重建 |
| iOS | React Native、Hermes、UIKit | C++ 链接入应用、Skia | 中文组合输入、VoiceOver、前后台切换 |

移动端用 [Fabric 组件](https://reactnative.dev/docs/native-platform)承载绘图表面，通过 [JSI 或 C++ 模块](https://reactnative.dev/docs/the-new-architecture/pure-cxx-modules)接入共用逻辑。系统能力按需添加，例如文件选择和剪贴板。桌面两套宿主单独锁定版本，先验证自定义视图的最小发布构建。若某个移植版本不兼容，允许替换该端的视图适配，不改变业务 API 或场景协议。

**线程与进程单独选择。** UI 线程处理平台视图，JS 执行组件和业务回调。每块画布通过有序队列修改内核。短操作可以直接调用，耗时工作移到工作线程，Web 可选 Worker。JSI 只处理进程内交互。桌面若要隔离导出或解码，通过消息和资源句柄连接辅助进程，窗口、焦点和输入保留在宿主。[普通 iOS 应用不能自行派生子进程](https://developer.apple.com/forums/thread/747499)，[Android 可按组件配置独立进程](https://developer.android.com/guide/components/processes-and-threads)。因此辅助进程始终是可选配置。

## 6. 哪些东西只需生成一份

| 对象 | v0.1 的交付约定 |
| --- | --- |
| TypeScript API 与业务源码 | 一份。平台差异集中在适配包 |
| 场景协议 | 一份规范和跨端测试数据。跨进程用字节编码，同进程允许直调并验证等价性 |
| 引擎产物 | 框架按平台、CPU 架构和适配版本预编译。Web 的计算模块为 `.wasm` |
| JS 包和安装包 | 每个宿主独立生成。平台依赖、资源处理、引擎字节码和签名可能不同 |
| 同一份业务二进制 | 后续兼容性实验，尚未列入 v0.1 发布承诺 |

借鉴 [Unity Web 的编译分工](https://docs.unity3d.com/6000.0/Documentation/Manual/webgl-native-plugins-with-emscripten.html)，共享的 C++ 内核针对 Web 生成 Wasm。React 应用继续由 JS 引擎执行，保留 Hooks、组件库和调试工具。[Wasm 依赖宿主提供系统接口](https://webassembly.org/docs/portability/)，窗口和输入仍需适配。Web 端把[绘图用的 CanvasKit](https://skia.org/docs/user/modules/canvaskit/)与场景计算模块分别计量，原型的 Wasm 大小不能代表最终下载量。

**一次构建的后续实验**

1. 构建器把 `react`、JSX 运行库、`@nuo/components` 和 `@nuo/runtime` 交给宿主提供。业务文件只包含组件和业务逻辑。此方案计划在清单中声明入口、资源哈希、所需 API 主版本、场景协议版本和必需能力。
2. 宿主先检查清单，然后调用 `createApp({ React, jsxRuntime, ui, scene, resolveAsset })` 取得根组件。构建器将外部导入绑定到这组参数。应用与两个渲染器必须使用兼容版本，并在这个宿主内共享同一个 React 实例。资源通过逻辑 ID 解析。
3. 把同一个业务文件随五个宿主分别打包。校验入口和资源哈希一致、交互脚本通过、缺少能力时在启动前给出明确错误，才能宣布这个包可复用。若业务依赖了[按平台解析的文件](https://reactnative.dev/docs/platform-specific-code)，仍按端构建。

## 7. 标准二进制层如何落地

第一版只规定跨环境真正会交换的数据。最小集合包括完整场景、应用结果、启用版本和点击事件。函数、Fiber、GPU 对象和内存地址不进入消息。具体字节布局、负坐标、回调表切换、拒包和断线处理见[场景协议草案](./docs/scene-protocol.md)。

举例说，应用已提交第 12 版，画布仍在显示第 11 版。手指此时按下，点击必须按第 11 版定位。若第 12 版校验失败，保留第 11 版的绘制数据和有效回调。若目标已卸载，丢弃该事件。不得按新数据重新命中并触发另一个按钮。

当前实验在收到确认前就替换了回调表，这是扩展成异步宿主时**最先要修正的正确性问题**。当前内核还使用全局单场景状态。两块画布同时存在前，必须把状态改为每个视图独立持有。

## 8. 现有证据与交付顺序

| 阶段 | 交付物 | 通过条件 |
| --- | --- | --- |
| P0 · 已验证 | [矩形原型](./cross-runtime-lab/web.mjs)和 [3 项集成测试](./cross-runtime-lab/test.mjs) | Wasm、Windows DLL、独立 C++ 进程命中一致。挂起时无候选树泄漏，异步测试观察到发送、layout effect、确认的顺序 |
| P1 · 协议与宿主 | 两块画布、协议 v2、五端最小窗口 | 通过协议附录全部用例。五端分别挂载、卸载场景，展示两个矩形并接收输入。先确认桌面移植版本可用 |
| P2 · 首个可用版本 | 第 2 节的完整编辑器 | Web、Windows、macOS、Android、iOS 各有可运行发布构建。在真实目标上验证中文、缩放、焦点、读屏和恢复，记录系统及依赖版本 |
| P3 · 高交互场景 | 本地拖动预览、按需增量更新 | 在相同工作负载下比较直调、工作线程和桌面 IPC，保留有实测收益的配置 |
| P4 · 独立分发 | 相同业务包及单个 Wasm 画笔插件 | 分别验证同一文件哈希、版本不兼容、缺失能力和失败回退。插件失败时已有文档仍可打开 |

**性能目标是建议值，尚未测量。** P3 选定并记录每端参考设备，在 60 Hz、发布构建、1,000 个矩形中拖动一个，预热后测 3 轮，每轮 30 秒。记录输入到包含该位移的帧提交耗时、帧间隔、每帧传输字节和峰值内存。建议每轮 p95 输入到帧提交不高于 33.4 ms，统计 p99 和最终位置误差。平台能观测实际呈现时另报该指标。无论速度如何，松手后不得丢失最终位置。

**立项原型的验证范围。** [演示](./cross-runtime-lab/web.mjs#L15-L43)使用 SVG 和 Wasm。[原型渲染器](./cross-runtime-lab/renderer.mjs#L34-L43)每次发送完整场景，[原型内核](./cross-runtime-lab/scene.cpp#L1-L47)最多存 32 个矩形。[原型构建脚本](./cross-runtime-lab/build.mjs#L21-L31)只为 Android、iOS 和 macOS 生成了 ARM64 目标文件。当时尚无 Windows 原生窗口。当前版本已支持 Windows WPF，最新验证范围见[技术文档](./TECH.md)。

## 9. 本轮评审建议

建议先通过两个边界。第一，首个产品支持标准控件和局部自绘，保留 React 运行时。第二，优先稳定场景交互语义，暂不冻结通用插件 ABI。若最看重的是第三方开发者只发一个包，可以把 P4 的相同文件验证提前到 P1，与最小窗口一起完成。
