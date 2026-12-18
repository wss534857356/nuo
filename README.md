# Nuo · 面向 Web 和 Windows 的 React 跨端框架

**用一份 React 组件树写界面，在浏览器和 Windows x64 上运行同一个业务包。** Nuo 保留 JSX 和 Hooks，由 Rust 计算 PUI1 布局，C++ 处理场景、拖动和可选的 PTX1 断行。Web 把内核编译成 Wasm，Windows 使用原生 DLL 和 WPF 控件。

[创建应用](./runtime/README.md) · [运行时架构](./TECH.md) · [组件 API](./runtime/packages/components/index.tsx) · [场景协议](./docs/scene-protocol.md) · [文字排版](./docs/text-layout.md)

**Nuo Studio · 纯 Rust 实验**　[应用与构建](./runtime/nuo-renderer/studio/) · [三页实测与内存对照](./benchmarks/flowboard/studio/)。用同一份 Rust 代码实现 200 卡白板、块式富文本编辑器和万条本地信息流。Windows 运行单个原生程序，Web 使用 Wasm 和浏览器平台绑定。

## 试试 10,000 张可编辑卡片

**[打开白板](https://wss534857356.github.io/nuo/)** · [观看 20 秒演示](https://wss534857356.github.io/nuo/video/) · [在线对比 PixiJS](https://wss534857356.github.io/nuo/compare/) · [下载离线版和视频](https://github.com/wss534857356/nuo/releases/tag/whiteboard-10k)

[![在 100 张可见卡片中框选九张卡片，点击播放视频](./benchmarks/flowboard/ten-k/selection.png)](https://wss534857356.github.io/nuo/video/)

双击卡片改名，从空白处拖出选框，再拖动其中一张让整组一起移动。滚轮缩放，按住空格平移，按 Esc 取消选择，Ctrl+Z 撤销。演示使用 WebGL2，修改只保留在当前页面。

白板用 React 管理卡片状态，Rust 负责布局、字形和 GPU 绘制。可在[示例源码和测量报告](./benchmarks/flowboard/ten-k/)中查看 WebGL2、WebGPU 下的拖动、平移、缩放及批量更新数据。

## 更多实验

**Rust 玻璃实验室**　[效果和运行方法](./benchmarks/flowboard/ten-k/MATERIALS.md) · [渲染器接口](./runtime/nuo-renderer/README.md#gpu-背景滤镜毛玻璃与液态玻璃)。在 WebGPU、WebGL2 和 Windows DX12 上切换背景滤镜、毛玻璃与液态玻璃。拖动两块镜片可观察折射、高光和形状融合。

**浮光 · 毛玻璃与动效**　[和 Flutter 拖动对照](./benchmarks/materials/comparison.html) · [样式指南](./docs/styles-and-motion.md) · [示例源码](./runtime/apps/materials/App.tsx)。在 `runtime` 运行 `npm run build:web -- materials`，打开 [Web 主线程](./runtime/dist/materials/index.html) 或 [Worker](./runtime/dist/materials/worker.html)，拖动太阳并切换「画布内」「控件层」「只染色」。Windows 使用同一份 JSX 和 CSS。

**Web 异步渲染**　打开构建产物里的 `worker.html` 或在地址末尾加 `?render=worker`，即可在独立线程运行 React、Wasm 和 CanvasKit。[运行方式与线程分工](./docs/async-render.md) · [主线程与 Worker 响应对照](./benchmarks/async-render/README.md)

## 先试流程白板

下载或克隆仓库后，用浏览器打开 [try.html](./try.html)。拖动「产品方案」，观察连线如何跟随。切换局部更新与原版，再比较挂载全部卡片和仅挂载可见卡片的效果。这个离线对照页包含实验时的两套实现。

要运行当前源码，请按[构建指南](./runtime/README.md#编译)准备 Node.js、Rust 和 Zig，进入 `runtime/` 目录后执行以下命令。

~~~sh
npm ci --ignore-scripts
npm run build:web -- flowboard
npm run flowboard:start
~~~

打开终端打印的本机地址，或直接打开构建生成的 `dist/flowboard/index.html`。在 Windows x64 上运行 `npm run build:windows -- flowboard`，再启动 `dist/flowboard/windows/NuoHost.exe`，保留同目录的依赖文件。

| 示例源码 | 可以试什么 |
| --- | --- |
| [计数器](./runtime/apps/counter/App.tsx) | 只用一个 App.tsx 定义窗口、布局和点击状态 |
| [流程白板](./runtime/apps/flowboard/App.tsx) | 拖动卡片、连线、取消和撤销 |
| [纸间](./runtime/apps/whiteboard/App.tsx) | 在同一页操作两块相互独立的画布 |
| [番茄时光](./runtime/apps/pomodoro/App.tsx) | 暂停、恢复、修改专注时长和查看当日统计 |
| [段落排版](./runtime/apps/typography/App.tsx) | 调整栏宽，观察中英文混排、两端对齐与省略号 |
| [浮光](./runtime/apps/materials/App.tsx) | 编译 CSS、在画布内模糊背景、切换材质、反转工具条动画 |

## 从 Paper 迁移

Nuo 的名字取自「傩舞」的「傩」，与「挪动」的「挪」同音。

已有应用将源码中的 `@paper/components`、`@paper/runtime` 改为 `@nuo/components`、`@nuo/runtime`。这些包由仓库内的 npm workspaces 提供。Windows 启动入口改为 `NuoHost.exe`。新业务包使用 `globalThis.Nuo`，宿主保留 `globalThis.Paper` 兼容旧业务包。[迁移与存档说明](./TECH.md#从-paper-迁移)

## 设计、实验与基准

[最初的五端设计](./SPEC.md)记录了立项时的目标。当前可运行的宿主是 Web 和 Windows x64。历史报告沿用测试时的 Paper 名称和版本。

- [200 张卡片的 CanvasKit 局部重绘](./benchmarks/flowboard/direct/README.md) · [离线交互对照](./benchmarks/flowboard/direct/build/index.html) · [Fiber 重算时的点选反馈](./benchmarks/flowboard/two-hundred/FIBER.md)
- [React DOM、React Native Web、Flutter 与 Paper 性能对照](./benchmarks/flowboard/results/2026-12-14-scale/report.html) · [测试方法与复跑](./benchmarks/flowboard/SCALE.md)
- [拖动时的局部更新](./TECH.md#卡片移动为什么可以跳过-react-和布局) · [移动阶段实测](./benchmarks/flowboard/retained/README.md) · [1,000 图元局部重绘实验](./benchmarks/flowboard/scene/README.md)
- [三种文字引擎实时对照](./benchmarks/typography/index.html) · [Web 与 Windows 六轮结果](./benchmarks/typography/README.md) · [Pretext 数值断行移植](./benchmarks/typography/port/README.md) · [莎士比亚全集阅读器与 535 万字符压力测试](./benchmarks/typography/books/README.md)

## React Fiber 的当前架构与演进

截至 2026 年 12 月 7 日，React 的 npm 稳定版是 **19.3.1**。用户在搜索框里输入一个字，React 可以先显示这个字，稍后再更新结果列表。Fiber 让 React 能够分别决定这轮先计算哪些组件，以及何时把完成的结果显示给用户。双缓冲保存候选树，lanes 选择工作，提交阶段把结果交给 DOM。近期主分支改动尤其关注等待数据或暂时隐藏的区域，解决哪些内容可以先显示、哪些更新必须一起生效的问题。[稳定版发布记录](https://github.com/react/react/releases/tag/v19.3.1) · [React 19.3 发布说明](https://react.dev/blog/2026/09/09/react-19-3) · [12 月 4 日主分支快照](https://github.com/react/react/tree/1b7f0e2940856d3bf7aaf4be97b5f236691feec3)

[三个固定提交的源码入口](#源码阅读入口) · 本地研究工作区另有交互图 `.archify/architecture-react-fiber-20261207-010000/react-fiber.html`。

### 一次输入怎样走到 DOM

搜索框用 `draft` 控制输入框，用 `query` 决定结果列表。假设用户刚打完 A，又输入了 B，输入事件会产生两种优先级的更新。

```jsx
function handleChange(event) {
  const next = event.target.value;
  setDraft(next);
  startTransition(() => setQuery(next));
}
```

1. **记录更新。** `dispatchSetState` 为更新选取 lane。普通输入沿用事件优先级，`startTransition` 内的更新可获得 transition lane。状态更新挂在相应 Hook 的队列上，源 Fiber 的 `lanes` 和祖先的 `childLanes` 标出工作位置，根登记待处理的 lanes。在满足快速路径条件且新旧状态相等时，这次更新可以省去调度。[选 lane](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L812-L881) · [Hook 入队](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js#L3626-L3723) · [向祖先传播](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberConcurrentUpdates.js#L189-L213)
2. **决定先算什么。** `ensureRootIsScheduled` 把有工作的根加入列表，通常用微任务集中处理。`getNextLanes` 会考虑根上正在等待、已被唤醒和正在进行的工作。同步更新可以在根调度器直接刷新，其他工作可映射成 `scheduler` 的回调优先级。lane 决定某轮渲染纳入哪些更新，Scheduler 为回调安排执行机会。[根调度](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberRootScheduler.js#L384-L505) · [lane 选择](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberLane.js#L249-L361) · [同步入口](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberRootScheduler.js#L608-L622)
3. **计算候选界面。** `performUnitOfWork` 调用 `beginWork`，函数组件在这里通过 `renderWithHooks` 运行。协调子节点时，React 在同一父节点下按 key 匹配，再看类型能否复用。列表中已有节点的位置变化可产生 `Placement` 标记。向下无工作时，`completeWork` 完成节点并向上汇总标记，工作循环沿兄弟或父指针继续。若结果列表只接收 `query` 且能复用上次结果，紧急的 `draft` 更新可以先显示输入框的新值。[工作循环](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L3073-L3125) · [子节点匹配](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactChildFiber.js#L842-L880) · [移动判断](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactChildFiber.js#L511-L545) · [跳过子树](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberBeginWork.js#L3826-L3866)
4. **在需要时让出。** 并发 render 可以在工作单元间交还主线程。输入 B 到达后，更紧急的工作可以先执行，React 随后可继续或重新计算低优先级结果。一次已经开始执行的组件函数仍会运行到返回。如果瓶颈是单个组件里长时间同步执行的计算，时间分片的收益取决于 React 多久才能拿回控制权。[同步与并发路径](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L1165-L1182) · [让出检查的位置](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L3055-L3081)
5. **提交给浏览器。** 普通 DOM 提交先运行变更前的工作，然后插入、更新或删除宿主节点。mutation 完成后，`root.current = finishedWork`，接着运行布局阶段的 ref 和 `useLayoutEffect`。`useEffect` 有单独的刷新流程，其相对浏览器绘制的时点取决于更新情形。新挂载的 DOM 节点可以在 render 中提前创建，接入当前页面发生在 commit。View Transition 还会与浏览器的更新回调协调这些阶段。[切换当前树](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L4009-L4056) · [DOM 绑定](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom-bindings/src/client/ReactFiberConfigDOM.js#L999-L1040) · [普通 Effect 时机](https://react.dev/reference/react/useEffect#caveats) · [View Transition 的提交顺序](https://react.dev/reference/react/ViewTransition#how-does-viewtransition-work)

### 树上记录了什么

| 源码对象 | 放了什么 | 对一次更新的意义 |
| --- | --- | --- |
| `FiberRoot` 与 `HostRoot` | 根对象持有宿主容器、`current`、待处理及挂起的 lanes。`current` 指向树顶的 HostRoot Fiber，后者的 `stateNode` 指回根对象。 | 调度器可以决定整棵根接下来做什么。 |
| `Fiber` 与 `alternate` | `child`、`sibling`、`return` 连接树。已经需要更新的节点可按需得到另一份 Fiber，并在后续更新中复用。 | 已提交的树仍可用于当前界面，同时 React 可以计算、放弃或替换候选结果。 |
| `memoizedState` 与 Hook 队列 | 函数组件 Fiber 的 `memoizedState` 指向 Hook 链表。每个状态 Hook 有自己的队列、`baseState` 和 `baseQueue`。 | 某轮可以越过优先级较低的更新，保留可重放的队列，后续按原有顺序算出状态。 |
| `lanes / childLanes` | 本节点及其后代有哪些更新待处理。稳定版用 31 位的位集表示 lane 集合。 | 进入子树前就能检查本轮是否有相关工作，并结合 props 与 context 判断是否可以跳过计算。 |
| `flags / subtreeFlags` | 当前节点与后代需要哪些提交操作，如位置变化、删除或 Effect。 | 完成节点时向上汇总，提交时可跳过没有相关标记的子树。 |

对应实现可依次读 [根和顶层 Fiber 的连接](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberRoot.js#L210-L216)、[双缓冲的分配与复用](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiber.js#L323-L356)、[Hook 链表](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js#L983-L1003)、[跳过更新与保留基础状态](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js#L1384-L1450)、[lane 位集](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberLane.js#L41-L114)、[汇总子树标记](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberCompleteWork.js#L793-L823) 和 [提交时的遍历](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberCommitWork.js#L2046-L2068)。

### 协调器怎样接到不同的渲染器

在 Web 上，`createRoot(container)` 通过协调器创建根，`root.render(<App />)` 调用 `updateContainer` 安排根更新。组件内的 `setState` 从另一个入口进入，两条路径最后都走到根调度与工作循环。这样，首次挂载和后续更新就能共享相同的遍历与提交逻辑。[DOM 的 render 入口](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/client/ReactDOMRoot.js#L107-L136) · [创建根](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/client/ReactDOMRoot.js#L239-L255) · [协调器的根更新](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberReconciler.js#L353-L423)

`react-reconciler` 管理 Fiber、更新队列、调度和提交顺序。渲染器通过宿主配置（Host Config）提供创建、更新和插入节点等操作。React DOM 支持直接修改已有节点。支持持久化的渲染器则可以克隆宿主实例并准备新的子节点集合。同一棵组件树如何遍历由协调器决定，最终改动什么对象由宿主决定。[渲染器能力接口](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/forks/ReactFiberConfig.custom.js#L69-L78) · [两种宿主更新方式](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberCompleteWork.js#L463-L519) · [DOM 的 mutation 能力](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom-bindings/src/client/ReactFiberConfigDOM.js#L889)

### 从 React 16 到 19.3

| 节点 | 架构变化 | 对界面的影响 |
| --- | --- | --- |
| 16.0，2017 | 源码里已能看到树指针和 `alternate`。这一版用 `pendingWorkPriority` 记录工作优先级，以 `firstEffect / nextEffect` 串起待提交的副作用。 | 形成可分解的工作单元，当时正式发布仍以同步渲染为默认路径。[16.0 源码](https://github.com/react/react/blob/5c6ef4044610a2a325780261f41730a33a919f98/src/renderers/shared/fiber/ReactFiber.js) · [16.0 发布说明](https://legacy.reactjs.org/blog/2017/09/26/react-v16.0.html) |
| Lanes，2020 → React 18，2022 | Lanes 的初版从单一过期时间模型转向可组合的工作集合。React 18 提供 `startTransition`、`useDeferredValue` 和结合 Suspense 的流式服务端渲染。 | 交互可以优先显示，较慢的界面更新可以被中断和重新准备。[Lanes 初版 PR](https://github.com/react/react/pull/18796) · [React 18](https://react.dev/blog/2022/03/29/react-v18) |
| 19.0 → 19.2 | `use` 读取 Promise 可以触发 Suspense。`Activity` 则给隐藏子树独立的可见性语义，保留状态，清理 Effects，隐藏期间的更新使用较低优先级。 | 加载中的区域可以暂缓显示，切回隐藏面板时也能够恢复其状态与 Effects。[React 19](https://react.dev/blog/2024/12/05/react-19) · [Activity](https://react.dev/reference/react/Activity) |
| 19.3，2026 | 无关 transition 可以独立推进，同一状态队列中仍待处理的 transition 可以关联处理。`<ViewTransition>` 与 Fragment refs 已稳定。 | 一个缓慢过渡对无关过渡的阻塞减少。符合条件的提交可驱动浏览器动画，Fragment 也能在不添加包装元素的情况下操作一组宿主节点。[19.3 变更](https://react.dev/blog/2026/09/09/react-19-3) · [队列关联](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js#L3867-L3892) |

React Compiler 是同时演进的另一层。它在构建时为组件与 Hook 插入记忆化逻辑，运行时通过 `useMemoCache` 在函数组件 Fiber 上取缓存，更新的优先级与提交仍由协调器处理。服务端另有渲染与传输实现，浏览器使用 `hydrateRoot` 接管预生成的 HTML，协调器在 hydration 过程中匹配已有节点。[React Compiler 1.0](https://react.dev/blog/2025/10/07/react-compiler-1) · [缓存实现](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js#L1181-L1216) · [hydrateRoot](https://react.dev/reference/react-dom/client/hydrateRoot) · [宿主节点匹配](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHydrationContext.js#L461-L484)

### 主分支正在改变什么

**嵌套等待的恢复。** 正文挂起时，内层 Suspense 会尝试显示自己的加载提示。如果这个提示也挂起，外层边界可以显示另一份提示。内层边界未能提交时，原先等待正文的重试信息可能随回退丢失。主分支沿 Fiber 树回退时，把这些等待对象转交给即将处理挂起的外层边界。这样正文先就绪就有机会先显示。[PR #38514](https://github.com/react/react/pull/38514) · [重试队列转交](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/ReactFiberUnwindWork.js#L69-L120)

**隐藏子树重新显示时的一致性。** 同一次 transition 同时更新面板内外，如果面板中途隐藏，旧逻辑可能遗漏子树的待处理 lane，再显示时外面已经是 1，面板里却暂时还是 0。主分支在延后隐藏子树时保留尚未计入 `baseLanes` 的后代更新，重新显示就能带上相应状态。[PR #38513](https://github.com/react/react/pull/38513) · [保留后代 lanes](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/ReactFiberBeginWork.js#L694-L728) · [对应回归用例](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/__tests__/Activity-test.js)

**减少运行时分支。** 主分支已移除 `disableLegacyMode` 及其保护的旧路径。19.3.1 开源构建里的这个开关原本就已开启，因此这项改动主要减少协调器要维护的路径。紧急更新的同步刷新仍有独立入口。[PR #38368](https://github.com/react/react/pull/38368) · [稳定版开关](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/shared/ReactFeatureFlags.js#L205) · [主分支的根调度器](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/ReactFiberRootScheduler.js)

**实验中的方向。** `unstable_startGestureTransition` 已出现在 experimental 导出中，受 `enableGestureTransition = __EXPERIMENTAL__` 控制。它探索让手势时间线参与过渡。当前公开证据支持“已有实验实现”，发布时间仍未知。[实验导出](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react/index.experimental.js#L35-L40) · [构建开关](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/shared/ReactFeatureFlags.js#L103-L109) · [手势入口](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react/src/ReactStartTransition.js#L120-L152)

**我的判断。** 16.0 到今天，显式工作单元和 `alternate` 都保留了下来。19.3 允许无关过渡分开推进，随后又修正了隐藏面板和嵌套加载提示里的更新传播。沿着这条线看，接下来值得观察的是 React 如何识别可以独立显示的区域，又如何为需要一起出现的更新保存足够的依赖信息。这是依据已发布行为和已合并提交作出的判断。[19.3 中独立推进的过渡](https://react.dev/blog/2026/09/09/react-19-3#changelog) · [隐藏子树的一致性修复](https://github.com/react/react/pull/38513)

### 在浏览器里看一次真实差异

使用官方 npm 生产构建，在 Windows 的 Edge 158 中运行同一组组件和两个手动控制的 Promise。先让界面显示初始正文，再触发普通状态更新，使新正文和内层加载提示同时挂起。等外层提示显示 1 秒后只兑现正文的 Promise，在 1.5 秒后读取可见文字，最后兑现内层提示的 Promise。按这个时序连续两次得到相同结果。[官方回归测试](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/__tests__/ReactSuspense-test.internal.js) · [对应测试行](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/__tests__/ReactSuspense-test.internal.js#L717-L758)

| 观察时点 | 19.3.1 | 19.3.0-canary-1b7f0e29-20261204 |
| --- | --- | --- |
| 更新前 | 初始正文 | 初始正文 |
| 两个 Promise 都在等待 | 外层加载提示 | 外层加载提示 |
| **只兑现正文** | **仍是外层加载提示** | **已经显示新正文** |
| 两个都兑现 | 新正文 | 新正文 |

时序会影响结果。在外层提示刚出现就立即兑现正文的另一轮运行中，两版都显示了正文。上表的等待用于区分“已经退回外层并稳定等待”和“仍可能在进行的渲染”，这两个时间窗口也解释了为什么这个问题不一定每次遇到。[修复原因](https://github.com/react/react/pull/38514)

### 源码阅读入口

| 源码 | 固定提交 | 建议先打开 |
| --- | --- | --- |
| React 16.0.0 | `5c6ef4044610a2a325780261f41730a33a919f98` | [早期 Fiber 字段](https://github.com/react/react/blob/5c6ef4044610a2a325780261f41730a33a919f98/src/renderers/shared/fiber/ReactFiber.js) → [当时的调度与提交](https://github.com/react/react/blob/5c6ef4044610a2a325780261f41730a33a919f98/src/renderers/shared/fiber/ReactFiberScheduler.js) |
| React 19.3.1 · 生产稳定版 | `61aa00df822d0eb76d0362eb8b6fdd3527693efe` | [Fiber 字段](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactInternalTypes.js) → [Hook 入队](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberHooks.js) → [选择 lanes](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberLane.js) → [工作循环与提交](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js) |
| main · 2026-12-04 | `1b7f0e2940856d3bf7aaf4be97b5f236691feec3` | [边界如何移交重试](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/ReactFiberUnwindWork.js) → [嵌套挂起测试](https://github.com/react/react/blob/1b7f0e2940856d3bf7aaf4be97b5f236691feec3/packages/react-reconciler/src/__tests__/ReactSuspense-test.internal.js) |

研究时在 `sources/` 下建立了三个共享 Git 对象的稀疏工作树。上表链接指向同一批上游提交，源码副本与 Archify 输出未随框架仓库分发。历史版选取早期 Fiber 目录，稳定版和主分支均含 `react`、`react-reconciler`、`scheduler`、`react-dom`、`react-dom-bindings`、`shared` 六个包及所在目录的上游测试。在本地准备好对应的 React 工作树后，可用下面的命令对照两个版本。

```powershell
git -C sources/react-19.3.1 diff v19.3.1 1b7f0e29 -- packages/react-reconciler/src/ReactFiberUnwindWork.js
git -C sources/react-19.3.1 log --oneline -8 1b7f0e29 -- packages/react-reconciler/src
```

#### 分析依据与覆盖范围

交互图固定到稳定版提交，7 个节点共 21 处源码定位。Archify 原生的 JS/TS 静态扫描用时 12.2 秒，在稳定版协调器 `src` 范围报告 85 个文件有解析错误，完整分析计数为 7。React 源码使用 Flow。我用 React 仓库锁定的 `hermes-parser@0.36.1` 独立复核，两版 `src` 顶层各 82 个 JS 文件均解析成功。按“排除纯类型导入，统计同目录文件间唯一的有向 import 关系”的口径，稳定版有 393 条，主分支有 384 条。例子是 `WorkLoop` 调用 `beginWork`，而 `BeginWork` 也从 `WorkLoop` 导入登记跳过 lane 等函数。由此可见，图中的箭头说明运行时更新路径，模块的静态依赖可以是双向的。浏览器对照验证了上述嵌套 Suspense 场景，未运行 React 的完整测试套件。本地静态扫描记录位于 `.archify/reconciler-atlas/analysis/repo.analysis.html`。[Hermes 依赖版本](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/yarn.lock) · [WorkLoop 的导入](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberWorkLoop.js#L230-L237) · [BeginWork 的导入](https://github.com/react/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/ReactFiberBeginWork.js#L267-L274)
