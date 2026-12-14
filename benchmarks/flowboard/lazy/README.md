# Flowboard 首屏按需加载 CanvasKit

**2026-12-14 · 5 张卡片、3 条连线 · 同一份业务包 · 8 轮配对**

[原始计时与文件哈希](./results/results.json) · [功能回归记录](./results/checks.json) · [改动前截图](./results/eager.png) · [改动后截图](./results/lazy.png)

这张白板用 DOM 和 SVG 展示卡片及连接线。两版都加载 `scene.wasm`，由它完成布局。将 CanvasKit 推迟到首次提交场景快照后，白板在整个测试期间对 `canvaskit.js` 和 `canvaskit.wasm` 的请求数都是零。压缩响应正文减少 **3,000,581 字节（97.69%）**。在本机这 8 对测试中，按需版每对都更早通过首屏检查。

| 指标 | A · 预加载 | B · 首个场景按需加载 |
| --- | ---: | ---: |
| HTTP 请求数 | 9 | 7 |
| 请求对应的压缩响应正文合计 | 3,071,430 B | 70,849 B |
| 其中 `scene.wasm` | 3,005 B | 3,005 B |
| 其中 CanvasKit JS 和 Wasm | 3,001,234 B | 0 B |
| 导航至首屏检查，中位数 | 381.45 ms | 143.75 ms |
| 最小至最大 | 263.9–600.9 ms | 116.0–240.1 ms |

两组中位数相差 **237.70 ms**。按轮计算 `A − B`，八个差值的中位数为 **169.65 ms**。两种算法回答不同问题。前者比较两组典型用时，后者比较每轮相邻的两次测量，保留了配对关系。

| 轮次 | 先测 | A (ms) | B (ms) | A − B (ms) |
| --- | --- | ---: | ---: | ---: |
| 1 | A | 451.0 | 181.0 | 270.0 |
| 2 | B | 600.9 | 142.6 | 458.3 |
| 3 | A | 373.6 | 198.8 | 174.8 |
| 4 | B | 389.3 | 240.1 | 149.2 |
| 5 | A | 392.7 | 144.9 | 247.8 |
| 6 | B | 304.0 | 139.5 | 164.5 |
| 7 | A | 263.9 | 116.0 | 147.9 |
| 8 | B | 267.0 | 124.8 | 142.2 |

## 改动的边界

- **页面启动。** [Web 宿主](../../../runtime/packages/platform-web/index.ts)加载共享布局内核。只有首个 `SceneView` 的快照通过内核校验并进入绘制准备阶段，才会调用[绘图资源加载器](../../../runtime/packages/platform-web/resources.ts)，并行获取 CanvasKit JS 和 Wasm。各个视图共享一次加载。没有应用名、组件源码扫描或静态功能白名单。
- **画布就绪。** [渲染器](../../../runtime/packages/renderer/index.ts)通过可选的 `preparePresent` 等待绘制资源，返回同步交换画面的方法。资源准备期间显示进度，不能提前启用新回调。Web 资源限时 25 秒，确认等待 30 秒。Windows 仍沿用同步呈现及原协议默认超时。
- **卸载与重试。** 首次加载过程中移除最后一个场景时取消待处理任务。其他场景仍使用时保留该任务。已成功初始化的实例在宿主生命周期内复用。失败的 Promise 不会永久缓存。局部错误可通过对应画布的“重试”重新请求，普通控件继续工作。
- **单文件与 HTTP 包的区别。** [打包器](../../../runtime/scripts/web.mjs)继续把 CanvasKit 文件放入 Web 发布目录。便携 HTML 也保留惰性脚本数据和 Wasm 字节，支持离线条件下由用户稍后打开画布。无场景时浏览器仍需读取这个 HTML 文件，但不会执行其内嵌 CanvasKit JS，也不会解码、实例化对应 Wasm。上表的节省仅针对 HTTP 传输，不能拿来估计离线包大小。

## 怎样取得证据

[构建脚本](./build.mjs)使用 2026-12-14 13:52:18（UTC+8）冻结的生产 Web 目录作为 A。B 重新打包 Web 宿主并复用原版 `app.js`、`scene.wasm`、样式、图片和 CanvasKit 文件。两个构建在服务端仅 `host.js` 和 `index.html` 不同，按需版这两项的 gzip 总长度多 653 字节。`app.js` 的 SHA-256 为 `d3ea98e492c9a6ec58a4467850e868e284097f2c5c8523102de5b1914bcb2a11`。两张首屏 PNG 的 SHA-256 完全相同。

[测试脚本](./run.mjs)在 Windows 10.0.26300、Intel i7-9700K、Node 24.9.0、无头 Edge 159.0.4402.55 上运行，时间为 13:58:31 至 13:58:49（UTC+8）。视口 1140×740、DPR 1。每对轮换先后顺序。共用一个浏览器进程，每次导航都新建隔离上下文，禁用 HTTP 缓存和 Service Worker。[本地 HTTP 服务](./server.mjs)仅绑定 127.0.0.1，内存供给，`Cache-Control: no-store`，gzip 等级 6，PNG 原样传输。按实际请求计入相应响应正文长度，包含两次图标请求，不含响应头和连接成本。每次单独记录了请求路径和页面观察值。

就绪条件沿用原白板对照。检测到中心卡片和 3 条连线后等待字体就绪，再跨两次 `requestAnimationFrame` 检查卡片宽高，读取自导航起的 `performance.now()`。16 次均确认页面初始有 5 张卡片和 3 条线。计时结束后通过鼠标连接 C→E、撤销，拖动 C 的中心从 (570,376) 到 (630,412)，验证连接线改变，再复位并验证坐标及曲线路径。交互检查不纳入首屏耗时。

[功能检查](./check.mjs)另外运行 9 个场景。番茄钟和纸间分别验证 HTTP 与离线画布。流程白板离线页验证 CanvasKit 未执行。动态场景测试通过拦截 `app.js` 注入使用公开组件的最小挂载示例，分别验证 JS/Wasm HTTP 503 后原地重试、挂载两块画布后在加载中卸载全部再重建、仅卸载其一后继续共享加载。此示例从未参与计时。

**局限。** 冷缓存指 HTTP 缓存关闭。浏览器进程、操作系统和服务端内存均已预热，未限速，也未测量真实屏幕呈现。此批绝对时间分散较大，应优先看本批配对数据，不与另一次 React Native Web 测试的绝对耗时直接相减。有真实绘图需求的页面仍承担 CanvasKit 成本，此处没有测量这些页面的启动代价。测试也不说明大规模场景的拖动性能。

## 复跑

在 `E:\work\react` 下使用 Node 24，安装 `runtime` 及 `benchmarks/flowboard` 两个目录各自锁定的依赖。默认使用本机 Edge，可设环境变量 `PAPER_BROWSER` 指向 Chromium 可执行文件。不要与其他压测同时运行。

~~~powershell
Set-Location E:\work\react\runtime
npm ci
Set-Location ..\benchmarks\flowboard
npm ci
node lazy/build.mjs --frozen
node lazy/run.mjs --frozen
~~~

上述命令使用[冻结清单](./fixtures/baseline.json)和压缩的发布文件快照，两个 CanvasKit 文件从锁定的 npm 依赖恢复并校验哈希。输出到 `build/lazy-replay/results/`，不会覆盖这里的原始结果。

如要测量工作区当前源码和功能回归，先保证 `runtime/dist/whiteboard/web` 与 `runtime/dist/pomodoro/web` 中有对应编译产物，再在 `benchmarks/flowboard` 执行下列命令。实验仅读取发布目录，生成的临时应用和结果位于 `build/lazy-candidate/`。

~~~powershell
node lazy/build.mjs --scenes
node lazy/run.mjs
node lazy/check.mjs
~~~

只复测五节点白板时可去掉 `--scenes` 和最后一条命令。届时 B 是当前 Web 宿主，A 仍为本次冻结构建。若当前样式或共享依赖已变化，哈希检查会中断，避免把无关变更误判成加载优化。
