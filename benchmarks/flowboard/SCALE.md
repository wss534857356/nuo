# Nuo 0.2 白板与渲染基准

本页沿用采集时的实验结果。归档报告、CSV、截图与脚本参数中的 `paper` 是 Nuo 改名前的引擎 ID。新构建使用 `@nuo/` 包和 `globalThis.Nuo`。

[打开交互报告](./results/2026-12-14-scale/report.html) · [118 行 CSV](./results/2026-12-14-scale/matrix.csv) · [逐步原始数据](./results/2026-12-14-scale/main/raw.json) · [开发指南](../../runtime/README.md)

**优先消除不可见工作。** 一千张复杂卡片只有十五张可见时，保留一千份状态、只挂载可见卡片，比在两种 React 宿主之间切换节省的时间大得多。CanvasKit 已在正式 Web 宿主改为按需加载。视口裁剪、DOM 浅比较和 16,384 容量都是独立实验。

## 真实白板

两端共用相同的业务文件，保留标题、图标、文字、拖动区与三条连线。缩放规模时扩展了初始数据和坐标范围。每档各 3 轮，每轮 30 个真实移动事件，逐条等待浏览器响应。表内为平均每步主线程任务时间的轮间中位数，单位毫秒。

| 数据量 | 全量挂载的 Nuo 控件数 | Nuo DOM | React Native Web |
| ---: | ---: | ---: | ---: |
| 100 张 | 1,417 | 27.13 | 37.99 |
| 500 张 | 7,017 | 116.64 | 165.16 |
| 1,000 张 | 14,017 | 243.00 | 359.74 |
| 1,000 张，仅挂载可见的 15 张 | 227 | 6.35 | 7.89 |

全部 540 个基线输入和 180 个裁剪输入均可关联到实际位置。裁剪前后核对了最终几何、三条边和首帧画布像素。原图中 1,000 张全量挂载的两个实现每秒只观察到约 4 次和 2.7 次位置变化。单纯统计帧回调频率会漏掉连续多帧位置不变的现象。更复杂的平移、缩放和大量可见连线尚待验证。Flutter 没有运行这组现有 React 业务代码。[原始卡片实验](./cards/README.md)

## 同输入绘制

在同一台 Windows 机器上使用 Edge 159.0.4402.55 无头模式，i7-9700K、RTX 2070 SUPER、1000 × 600、DPR 1。React 19.3.1、RNW 0.21.4、Flutter 3.50.3 / Dart 3.14.3。Flutter 两个 release 版本分别校验了网络请求、实际引擎对象和采样像素，未使用跨源资源，Skwasm 强制单线程。浏览器报告 D3D11 设备，Nuo 的 CanvasKit 使用软件表面。各条路径的 GPU 与合成成本不同。

以下是 **1,000 个简单矩形** 的主线程任务时间，单位毫秒。每轮按 CDP TaskDuration 增量除以操作数，取 3 轮中位数。“创建并清空”按一对动作计一轮操作。移动一个矩形是用相同位置序列驱动的测试，不包含鼠标、端口或连线逻辑。

| 实现 | 创建并清空 | 改 1% 颜色 | 移动一个 | 全部移动 |
| --- | ---: | ---: | ---: | ---: |
| Nuo DOM | 36.02 | 11.09 | 12.71 | 20.74 |
| React DOM | 13.97 | 2.74 | 4.08 | 8.72 |
| React Native Web | 26.94 | 11.80 | 13.36 | 17.91 |
| Flutter CanvasKit · 控件 | 13.03 | 7.59 | 7.32 | 7.43 |
| Flutter Skwasm · 控件 | 6.81 | 3.83 | 3.50 | 4.05 |
| Nuo Skia · 场景 | 9.34 | 8.05 | 7.75 | 8.20 |
| Flutter CanvasKit · CustomPainter | 10.24 | 6.88 | 6.41 | 6.53 |
| Flutter Skwasm · CustomPainter | 4.06 | 2.83 | 2.78 | 2.91 |

1,000 个矩形全部移动时，Nuo DOM 完成约 45.7 步/秒，Nuo Skia 约 60.0 步/秒。这里的步数受刷新节奏和框架确认约束。单个移动时，两条路径都接近每秒 60 步，不能据此声称用户感知延迟相差相同倍数。

**方法与限制**

- [驱动器](./scale/driver.mjs)预先生成同一格式的 Int32Array。控件使用定位矩形，画布分别使用 RSC2 和 CustomPainter。基准把 React 的同步提交入口暴露给测试，使用与实际输入相同的同步边界。浏览器与 Flutter 的框架提交确认时机不同。每步同时等待一次帧回调和一次框架确认，才允许下一步。间隔按两个条件均完成的时间算，无法代表真实屏幕呈现延迟。[Flutter 帧回调说明](https://api.flutter.dev/flutter/scheduler/SchedulerBinding/addPostFrameCallback.html) · [浏览器帧回调说明](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)
- 338 轮主测试汇总为 118 组，采样 19,503 个像素，单独记录初始化和校验，预热不计入计时。矩形创建/清空、嵌套布局、内存测试的主线程时间包含一对动作，间隔百分位只看非空步骤，其他负载每次更新算一步。每组移动和动画各有 192 个非空样本。万矩形创建仅 9 个非空样本，其尾百分位近似最大值。不同场景的样本量可在报告中查看。
- 5,000 条线使用一条包含 5,000 段的路径，未测 5,000 个独立可交互连接。嵌套布局交替 10/50/100 层行列，每层增加左、上各一像素内边距。100 次创建/清空的内存诊断每端仅做一轮，前后请求 GC。浏览器 DOM 节点差值为 0，不能据此证明没有泄漏。
- 500 和 1,000 张完整卡片、10,000 个简单矩形，Nuo 使用隔离的扩容版本。生产版仍限制为每棵布局树 4,096 个 UI 节点，每个场景 4,096 个 Rect。[C++ 调用与扩容](./core/README.md) · [Flutter 源码及环境](./flutter/README.md)

## 瓶颈与实验

1. **启动。** 同一版五卡片白板，移除 CanvasKit 的首屏预加载，HTTP 压缩正文从 3,071,430 降至 70,849 字节，八对中均更早就绪。[加载 A/B](./lazy/README.md)的两组就绪中位数为 381.45 与 143.75 ms。另一次独立的[新版五卡片复测](./results/2026-12-14-scale/five/summary.json)中，Nuo 与 RN Web 分别为 114.65 和 141.55 ms。绝对值会受运行时机器负载影响。单文件 HTML 仍内嵌 CanvasKit，静态 ZIP 也保留这些资源。
2. **界面更新。** [分段探针](./results/2026-12-14-scale/phases/breakdown.json)在 1,000 个矩形中移动一个时，平均每步从提交到宿主确认 9.31 ms。其中调用 Wasm 布局 0.053 ms，写入控件 7.37 ms。与 CDP 总体结果分开解释。以[独立四轮对照](./results/2026-12-14-scale/diff/summary.json)验证浅比较，跳过未变化的控件写入后，单个移动由 12.73 降到 5.97 ms，1% 换色由 11.61 降到 4.88 ms，全部移动为 21.03 和 21.09 ms。这个变体只在基准打包时注入。
3. **跨语言。** 相同的 100,000 次命中查询，逐条 Wasm 调用 10.50 ms，分 25 批 4.87 ms。单次直接调用更低。DLL 用 Koffi，不能直接推断 WPF 性能。当前没有证据建议把所有能力都改成二进制消息。

## 复跑

从项目根目录安装 `runtime` 和 `benchmarks/flowboard` 各自的锁定依赖。基准与业务工程隔离。依赖 Node 24、Zig 0.14.1、Windows x64、Edge 和可移植 Flutter SDK。测量期间避免其他构建任务。Flutter SDK 的缓存、脚本和包留在 `.tools`，不会修改全局 PATH。

~~~powershell
Set-Location E:\work\react\runtime
npm ci --ignore-scripts
# 若本机没有 Zig，可用以下命令准备本地副本
py -3 -m pip install --only-binary=:all: --no-deps --target build/compiler ziglang==0.14.1
node packages/core/build.mjs
npm run build:web
Set-Location E:\work\react\benchmarks\flowboard
npm ci --ignore-scripts
# 已有本机 SDK 时跳过下载，详见 flutter/README.md
powershell.exe -NoProfile -File flutter/sdk.ps1
powershell.exe -NoProfile -File flutter/build.ps1
node flutter/verify.mjs
npm run build:scale
node core/run.mjs
node build.mjs
node run.mjs
node cards/build.mjs
node cards/run.mjs
node cards/summarize.mjs
node cards/build.mjs --culled
node cards/run.mjs --culled
node cards/summarize.mjs --culled
node lazy/build.mjs --frozen
node lazy/run.mjs --frozen
node scale/run.mjs --smoke
npm run bench:scale
npm run bench:phases
npm run report
~~~

复跑会生成新结果。要留存本次数据，请先备份 `cards`、`core` 和 `results` 中的 JSON。运行 `node scale/run.mjs` 时可设置 `TARGETS=paper,rnw,react` 和 `CASES=drag1000,animation` 做快速定位。只运行子集时使用独立 `LABEL`，全量报告要求矩阵完整。
