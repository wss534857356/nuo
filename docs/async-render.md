# Nuo Web 的异步渲染

构建同一个应用会生成两个入口。默认的 `index.html` 在主线程执行应用，`worker.html` 在一个专用 Worker 中执行应用、布局和画布绘制。也可以在任一入口使用 `?render=worker` 或 `?render=main` 覆盖选择。两个入口共用相同字节的 `app.js`、`host.js` 和 Wasm 文件，Windows 宿主继续走原有路径。

## 试用

在 `runtime/` 下运行以下命令，可以在本机比较两种模式。

~~~sh
npm run build:web -- whiteboard
npm start -- whiteboard
~~~

打开终端给出的地址，在地址末尾加 `worker.html`。也可以直接双击 `runtime/dist/whiteboard/worker.html`。双画布示例支持点击方块、切换第二块画布和编辑标题。使用其他示例时，把两条命令里的 `whiteboard` 换成 `counter`、`flowboard`、`pomodoro` 或 `typography`。

在开发者工具的主页面执行以下表达式查看实际运行模式和启动回退原因。

~~~js
const {render, workerFallback} = document.getElementById('app').dataset
console.log(render, workerFallback)
~~~

如果浏览器缺少 Worker、OffscreenCanvas 或位图能力，或在业务代码开始前无法创建 Worker、初始化布局内核，入口会自动使用主线程。业务脚本开始执行后，运行故障走错误提示，防止自动重跑副作用。此时可在 URL 上指定 `?render=main`。HTTP 版本要求站点允许加载同源的 Worker 和脚本。单文件版还使用 Blob 与内嵌资源。按需加载 CanvasKit 发生在第一次提交 SceneView 时。

## 线程分工

~~~text
浏览器主线程                                    nuo-ui Worker
DOM / 输入法 / 焦点 / 音频 / 存储                React / Hooks / 自定义协调器
        ├─ 输入事件、视口、字体、DPR ──────────▶ Pretext、PUI1、PDG1、RSC2
        ◀──────── 控件树或拖动位置更新 ─────────┤
        │                                      CanvasKit + OffscreenCanvas
        ◀──────── 图元包、语义、ImageBitmap ────┤
        └─ 确认位图已展示 ─────────────────────▶ 切换命中版本与事件回调
~~~

- [入口](../runtime/packages/platform-web/main.ts)只在选中的线程执行应用。旧的自行加载 `host.js` 再加载 `app.js` 的页面仍可用主线程。离线 Worker 在自己的作用域创建和释放业务脚本的 Blob URL。
- [主线程](../runtime/packages/platform-web/worker-client.ts)用同一套 DOM 控件处理输入、焦点、读屏、图片、存档和 Web Audio。输入事件带序号，旧帧无法覆盖尚未确认的文字。拖动期间最多保留一个已发送的移动和一个最新待发位置，抬起或取消直接发送。存档在启动时读取一次，随后按消息顺序写回。
- [Worker](../runtime/packages/platform-web/worker.ts)持有 React 根、闭包、计时器和独立 Wasm 内存。普通文字通过 OffscreenCanvas 取得度量。浏览器传入字体栈、语言、倍率与缓存版本。页面单独注册的自定义字体没有自动复制到 Worker，使用这些字体时要验证实际字宽。
- [场景调度](../runtime/packages/platform-web/worker-scenes.ts)复用 RSC2 的单个在途版本和最新目标。Worker 先暂存候选几何，再[局部重绘](../runtime/packages/platform-web/worker-raster.ts)，用 `createImageBitmap` 复制当前画面，保留用于下一次重绘的画布。UI 层接收的是完整位图和增量或完整图元包。72 字节的增量包只描述图元，不含像素、语义或控件树。
- [展示端](../runtime/packages/platform-web/scene.ts)检查视图、会话、版本与语义匹配，更新画面和辅助控件，回复确认并释放位图。新画面的点击在同一消息通道中排在确认之后。提交失败保留原画面，显式重试用新会话的完整快照恢复。尺寸变化可重新绘制同一版本的内容。

## 怎样让应用内的输入也及时响应

Worker 可以让主线程继续处理浏览器事件。一个同步任务仍会占用它所在的 Worker。如果一个交互会触发大量 React 组件更新，立即保存输入，用 `startTransition` 调度依赖该输入的耗时视图。

~~~tsx
import { memo, startTransition, useState } from 'react'
import { Column, TextInput, Window } from '@nuo/components'
import Results from './Results'

const DeferredResults = memo(Results)

export default function Search() {
  const [value, setValue] = useState('')
  const [query, setQuery] = useState('')
  return (
    <Window title="搜索">
      <Column align="stretch">
        <TextInput value={value} onChangeText={text => {
          setValue(text)
          startTransition(() => setQuery(text))
        }} />
        <DeferredResults query={query} />
      </Column>
    </Window>
  )
}
~~~

让每个子组件承担一小段纯计算。React 可以在组件之间暂停、重算或丢弃低优先级工作。放在回调内的一次大型排序、一次长时间运行的 Wasm 调用和一整段同步绘制仍会阻塞该线程。主线程创建大量 DOM 元素也会占用页面时间。宿主没有替应用自动改变所有更新的优先级。

业务代码通过组件、`useViewport` 和 `useServices` 访问平台能力。Worker 中不能直接访问 window、document、localStorage 或 DOM 样式。与 CSS 实验集成时，建议使用可序列化的样式和约束，避免让 Worker 的同步布局等待主线程读取 DOM。

存档请求由 Worker 异步发给主页面。输入后立即关页或刷新时，尚未送达主线程的最后一次更新可能来不及保存。需要展示保存状态的应用，应等持久化确认后再向用户显示保存成功。当前 Worker 入口没有提供业务级保存回执。

## 验证

- `npm run test:worker` 验证五个应用的 HTTP 和离线手机模式、启动回退、输入及图像交付故障，要求已经构建 Web 版本。[交互测试](../runtime/tests/browser-host/worker.mjs) · [交付与恢复测试](../runtime/tests/browser-host/worker-lifecycle.mjs)
- `npm run async:demo` 构建[离线对照实验](../benchmarks/async-render/build/index.html)与[紧急更新演示](../benchmarks/async-render/build/transition.html)。[四组 A/B 与三轮 transition 实验](../benchmarks/async-render/README.md)分别记录外层页面响应与 Nuo 内部更新。数据来自合成负载，动画回调次数并不代表 GPU 实际显示帧数。
