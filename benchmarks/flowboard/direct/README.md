# 200 张卡片，Worker 直接绘制能快多少？

[打开离线白板](./build/index.html) · [逐轮结果](./results.json) · [合成画面校验](./checks.json) · [Fiber 点选对照](../two-hundred/FIBER.md)

**这次测试中，Worker 直绘让网页主线程空出了时间，拖动响应没有变快。** 200 张卡片全部可见时，测量 16 次移动期间，网页主线程任务累计用时的中位数从 225.0 ms 降至 24.1 ms。移动一步的提交确认中位数从 12.45 ms 变为 13.18 ms，P95 从 14.0 ms 变为 19.4 ms。回传位图也能释放大部分主线程时间。

![离线对照页](./preview.png)

按住「产品方案」拖动，或从卡片两侧的小圆点拉线。勾选「显示全部 200 张」会把整板缩放到同一块画布中。切换方式会重建画布并复位。右上角可查看另一项独立实验，比较主线程和 Worker 在批量更新过程中响应点选的速度。

## 如何隔离绘制位置

[实验宿主](./host.js)复用 Nuo 的 React 入口、renderer、Wasm 布局、拖动预览和[已有的 200 卡应用](../two-hundred/fixture.mjs)。四组都用[同一份 CanvasKit 绘图代码](./paint.js)。[网页](./client.js)只采集指针和管理实验。所有组都在 React 所在的线程按命中区域查找卡片，收到按下或松开时提交整板，移动时由 PDG1 更新卡片位置与三条曲线。

| 方式 | React 与 Wasm | CanvasKit | 需要从 Worker 返回的显示内容 |
| --- | --- | --- | --- |
| 主线程 | 主线程 | 主线程 | 无 |
| 回传指令 | Worker | 主线程 | 完整控件树或拖动补丁 |
| 回传位图 | Worker | Worker | 每次一张可转移的 ImageBitmap |
| Worker 直绘 | Worker | Worker | 无。启动时一次性移交可见画布，随后仅返回测量和流控消息 |

主线程、回传指令和直绘组对同样的 HTML 画布调用 `transferControlToOffscreen()`。直绘组把控制权交给 Worker。位图组用独立 OffscreenCanvas，画完后通过 `transferToImageBitmap()` 和 `bitmaprenderer` 交付。CanvasKit 缓存图标路径与系统字体生成的文字图片。四组每步都重绘可见画面，只有布局和几何更新走增量路径。

这是独立的 Web 实验宿主，仅实现白板需要的控件和手势。它没有实现生产宿主的完整无障碍树、输入法、场景事务或响应式重新布局。生产 DOM 白板与 SceneView 的位图交付方式都保持原样。此处的位图组和指令组控制了绘制后端，数据不能直接套用到生产实现。

## 本机结果

下表单位为毫秒。按下、移动、松开都从页面接到对应指针事件开始，到页面观察到本次绘制提交为止。主线程组在 CanvasKit flush 返回后记录，指令组在网页完成回放后记录，位图组在网页接收图像后记录，直绘组在收到 Worker 提交回执后记录。这些时点不包含事件派发前排队和最终屏幕显示。WebGL 提交也不保证 GPU 已经执行完毕。

| 可见卡数 | 方式 | 按下 | 移动一步 | 移动 P95 | 松开 | 16 步累计主线程任务 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 15 | 主线程 | 18.85 | 2.85 | 3.70 | 17.85 | 70.99 |
| 15 | 回传指令 | 25.00 | 3.25 | 4.30 | 24.60 | 72.89 |
| 15 | 回传位图 | 19.45 | 3.35 | 5.60 | 20.25 | 27.26 |
| 15 | Worker 直绘 | 19.00 | 3.78 | 7.90 | 19.45 | 24.68 |
| 200 | 主线程 | 28.95 | 12.45 | 14.00 | 28.05 | 225.03 |
| 200 | 回传指令 | 36.15 | 12.70 | 14.00 | 34.80 | 226.21 |
| 200 | 回传位图 | 32.60 | 12.60 | 17.10 | 28.45 | 26.12 |
| 200 | Worker 直绘 | 33.00 | 13.18 | 19.40 | 29.35 | 24.08 |

- [计时脚本](./bench.mjs)使用 Windows、无头 Edge 159.0.4402.55、i7-9700K、WebGL2。校验时 WebGL 报告 ANGLE / RTX 2070 SUPER / D3D11。浏览器视口 1440 × 900，DPR 1，画布像素 1140 × 740。两个逻辑视口为 1140 × 740 和 4160 × 1760，均挂载 200 张卡片。全览模式使用缩放，不能推断 4160 × 1760 原生分辨率的耗时。
- 每种条件四轮，轮换模式和视口顺序。预热 3 步，正式 16 步逐步等待回执。表中取四轮中位数，移动一步先取每轮中位数，P95 合并每组 64 个移动样本。主线程任务通过 CDP 的 TaskDuration 差值测量，含自动化开销，不含 Worker 和 GPU 时间，不能推算总 CPU 或 FPS。
- 每轮额外连续输入 24 步，不逐步等待回执。每种条件共派发 96 个移动事件，均提交 96 次，没有发生应用层合并。完整记录包含 Wasm 调用次数、消息类型和测量输入的 SHA-256。
- [功能检查](./check.mjs)等浏览器合成图像稳定后再做 RGBA 哈希。两种视口下，四组的初始、拖动中、松开后三个状态逐像素相同。另测了撤销、取消、连线、离线资源、窄屏及强制 CPU 直绘启动。

## 复现

需要 Node 24.9+、Edge、已有的 runtime 与 benchmarks/flowboard npm 依赖和 Nuo Web 构建环境。已有对应的 `runtime/dist/flowboard/web` 时可跳过第一行。从仓库根目录运行下列命令。

~~~powershell
npm --prefix runtime run build:web -- flowboard
node benchmarks/flowboard/direct/build.mjs
node benchmarks/flowboard/direct/check.mjs
~~~

生成的单文件为 `benchmarks/flowboard/direct/build/index.html`，可直接用 Edge 打开。验证截图和校验记录写在同一个 build 目录。链接加 `?all` 可直接进入全览，加 `?cpu` 可强制软件绘制。默认使用 WebGL2，创建不了 WebGL2 上下文时选择软件绘制。

完整复测会覆盖 `fiber.json` 和 `results.json`。第一次构建准备页面，第二次构建嵌入新结果。只做冒烟测试可使用 `node benchmarks/flowboard/direct/bench.mjs --smoke`。

~~~powershell
node benchmarks/flowboard/two-hundred/fiber.mjs
node benchmarks/flowboard/direct/build.mjs
node benchmarks/flowboard/direct/bench.mjs
node benchmarks/flowboard/direct/build.mjs
node benchmarks/flowboard/direct/check.mjs
~~~
