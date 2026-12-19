# Nuo 流程白板的 Web 性能对照

**1,000 / 5,000 / 10,000 张可编辑卡片**　[打开万卡白板](https://wss534857356.github.io/nuo/compare/) · [Nuo 与 PixiJS 四后端对照和复跑方法](./ten-k/README.md)。可切换近景与全图，拖动、平移、缩放并批量改写 10% 的标题和颜色。

**Nuo 与 PixiJS 8.23.0**　[打开可编辑的 200 卡白板](./cpui/build/compare-pixi.html) · [查看配对数据和测试方法](./cpui/PIXI.md)。两种引擎分别在 WebGL2、WebGPU 上测试拖动和改名。

**nuo-renderer 独立渲染器**　[Windows 与 Web 构建指南](../../runtime/nuo-renderer/README.md) · [WebGPU 离线页](./cpui/build/index.html) · [Windows DX12 窗口](./cpui/build/windows.cmd)。选择 wgpu 查看当前设备的实时数据，其余后端保留历史对照表。

**Rust GPU、CPUI 与 CanvasKit**　[200 卡实测与复跑](./cpui/GPU.md) · [打开离线对照页](./cpui/build/index.html) · [早期 CPU 对照](./cpui/README.md)。固定 React 组件、Wasm 布局和拖动轨迹，比较绘制提交、进程 CPU 时间和私有内存。打开「标出重绘范围」可查看 Rust GPU 每步更新的面积和绘制节点。

**200 张卡片的异步渲染实验**包含两组对照。[Fiber 调度](./two-hundred/FIBER.md)测试重算期间的点选反馈。[CanvasKit 局部重绘](./direct/README.md)对比主线程、回传指令、回传位图和 Worker 直绘。[离线白板](./direct/build/index.html)可切换全量与局部重绘，拖动时查看重绘范围和绘制节点数。

**卡片拖动已更新。** [离线体验](../../example/legacy-board/try.html)可以切换 Nuo 局部更新、历史基线和 React Native Web。推荐先选 1,000 张全部挂载，再拖动「产品方案」。按下和松开仍会提交整棵树，移动期间只更新这张卡片和它的连线。[新版五卡片数据、截图和复跑](./retained/README.md)单独记录，下方与页面内的历史报告均保留原结果。

框架现名 Nuo，白板应用仍叫「纸间」。本文与实验室沿用历史测量值；原始文件名、截图和引擎 ID `paper` 维持采集时的版本。重命名没有重新计时。

体验页的五卡片新版直接读取 `runtime/dist/flowboard/web`。千卡片模式使用独立的扩大容量构建，正式 PUI1 的节点上限仍为 4,096。在保有旧基准构建的本工作区，从项目根目录执行 `node benchmarks/flowboard/try.mjs` 重新生成离线页，再执行 `node benchmarks/flowboard/retained/check-try.mjs`。检查覆盖三种运行方式和三种挂载规模，每组核对按住移动时的布局次数、位置、连线和撤销。千卡片模式仅做功能验证。

> **扩展测试已完成。** [打开离线交互报告](./results/2026-12-14-scale/report.html) · [结果和复跑说明](./SCALE.md) · [118 组数据](./results/2026-12-14-scale/matrix.csv)。下方保留早期五卡片基线。后续已实测 Flutter 两个 Web 渲染器，正式 Web 构建已经按需加载 CanvasKit。

2026-12-14 · [本次汇总](./results/2026-12-14/summary.json) · [全部帧和输入记录](./results/2026-12-14/raw.json) · [Nuo 截图](./results/2026-12-14/paper.png) · [React Native Web 截图](./results/2026-12-14/rnw.png)

在 5 张卡片、3 条初始连线的白板上，Nuo Web 和 React Native Web 的帧间隔都接近 60 Hz 的刷新节奏。最明显的差异是早期构建启动时加载了这个页面没用到的 CanvasKit。后续的[按需加载对照](./lazy/README.md)单独记录了这项改动。

## 结果

8 轮交替先后顺序，每轮在同一个无头 Edge 进程中新建隔离的浏览器上下文。表内取各轮指标的中位数。每轮拖动 90 步，两个实现各收到 720 次被测移动，均在帧回调中观察到了对应的位置。

| 指标 | Nuo Web | React Native Web 0.21.4 |
| --- | ---: | ---: |
| 启动请求体量，压缩后响应正文合计 | 3,071,430 B | 107,807 B |
| 导航到可见卡片检查 | 224.75 ms | 151.05 ms |
| 上一项的单轮范围 | 213.0–335.7 ms | 143.3–174.1 ms |
| 拖动窗口内每次移动的主线程任务耗时 | 4.02 ms | 4.65 ms |
| 每次移动的脚本耗时 | 2.08 ms | 3.16 ms |
| 每次移动的样式重算与浏览器布局耗时 | 0.44 ms | 0.15 ms |
| 每轮帧间隔的 P95 | 16.8 ms | 16.8 ms |
| 各轮超过 25 ms 的帧间隔数 | 0 | 0 |

**定位。** 这次测量使用的旧构建同时加载 scene.wasm 和 canvaskit.wasm。[当前启动代码](../../runtime/packages/platform-web/resources.ts)已经改为按需加载。[这份白板](../../example/react/flowboard/App.tsx)走 DOM 和 SVG 路径，仍使用自研 Wasm 内核计算布局。CanvasKit 单个 Wasm 的压缩响应为 2,963,637 B，占早期构建总量的 96.49%，自研 scene.wasm 仅 3,005 B。体积占比不能直接换算成启动时间占比。该次测量中每次移动的脚本开销较低，同时浏览器布局与样式开销较高。

## 可比性与限制

- Windows 10.0.26300，i7-9700K，Node 24.9.0，Edge 159.0.4402.55，1140 × 740，DPR 1。未设置 CPU 或网络限速。HTTP 只监听临时的 127.0.0.1 端口。服务器预加载文件，文本和 Wasm 使用 gzip 6，PNG 原样传输，禁用 HTTP 缓存。按实际请求计数，含 Nuo 图标的两次请求，不含响应头。结果不含真实公网等待。
- 直接使用 Nuo 已构建的发布目录，基准没有更改它。两端共用字节相同的 `app.js`、React 19.3.1、字体栈和图标资源。RNW 用[专门为这张白板编写的适配器](./rn.tsx)，使用 View、Text、Image、Pressable 与 SVG。两个宿主的功能覆盖不同，不能把整个应用体量差异归结为框架本身。初始 5 张卡片及右侧连接点坐标一致。
- 就绪标记是检测到中心卡片和 3 条连线后等待字体就绪，再跨两次 [requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame) 检查卡片的布局。它是测试定义的代理指标，不含从零启动浏览器进程，也不保证屏幕已完成扫描输出。
- 先实际连接 C→E，撤销，再预热 24 步并复位。只有随后拖动 C 的 90 步计入热交互开销。Playwright 依次发出鼠标移动，坐标使用同一正弦轨迹。核对最终位移、连线路径变化和事件数量。无固定 120 Hz 输入发生器。5 个节点不能代表 500 个节点。
- 每次移动成本来自 [CDP Performance.getMetrics](https://chromedevtools.github.io/devtools-protocol/tot/Performance/) 的累计时间差除以实际输入数。TaskDuration 包含采样器和窗口内其他主线程任务，ScriptDuration 与 LayoutDuration 等不能直接相加作为总耗时。采样时读取几何可能触发布局。
- 原始数据另存 `observedP95`，从收到移动事件到帧回调读到对应位置。Nuo 同步提交和 React DOM 批调度的先后次序会使这个值差约一个帧周期，不能将其解释为用户看到画面的延迟。[Event Timing](https://www.w3.org/TR/event-timing/) 排除了连续移动事件，INP 也不适合单独评价拖动。
- 此次未安装或测试 Flutter。加入 Flutter Web 时建议在相同浏览器中用 release 构建单列 CanvasKit 和实际启用的 Skwasm，校验绘制结果，将 DOM 位置采样改成跨框架都可观测的帧标记或图像校验。诊断时参考 [Flutter Web 性能工具](https://docs.flutter.dev/perf/web-performance)。

## 复跑

已存在 `runtime/dist/flowboard/web` 时直接执行下列命令。更新框架后请在 `runtime` 下先执行 `npm run build:web -- flowboard`。

~~~powershell
# 从仓库根目录开始
Set-Location .\benchmarks\flowboard
npm ci --ignore-scripts
npm run build
npm run bench
~~~

默认使用已安装的 Edge。可指定 `NUO_BROWSER` 为浏览器可执行文件路径，`ROUNDS` 为正整数轮数。新结果和截图写入 `build/`，不覆盖本次存档。构建脚本见 [build.mjs](./build.mjs)，测量脚本见 [run.mjs](./run.mjs)。
