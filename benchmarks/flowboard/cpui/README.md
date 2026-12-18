# 200 卡白板 · CPUI 与 CanvasKit

**当前示例支持编辑。** [打开白板](./build/index.html)，双击卡片改名，回车或点击空白处提交。普通显示由 Rust 生成文字，整个画布最多出现一个临时编辑框。[设计与限制](../../../docs/text-input.md) · [验收记录](./edit-checks.json)。下文中的时延和内存来自旧版字体路径，不能直接套用到可编辑版本。

[Windows DX12 与浏览器 WebGPU 已跑通](../../../runtime/nuo-renderer/README.md)。历史版本记录见 [Rust GPU 后端与四组对照](./GPU.md)。[离线页](./build/index.html)默认选中 wgpu，可手动切换到 Rust GPU（WebGL2）。下方保留首次 CPU 对照的测量和截图，旧数据对应提交 `88c2244`。

[打开离线对照页](./build/index.html) · [32 次拖动的原始数据](./results.json) · [画面与 Wasm 校验](./checks.json) · [React CPUI 组件库](../../../runtime/packages/react-cpui/README.md)

**在这台机器上，CPUI 的优势最稳定地体现在渲染进程私有内存。** 两种视口下均为 63–66 MiB 左右，CanvasKit 为 211–216 MiB 左右。全览时 CPUI 移动提交更快，近景与按下、松开阶段则是 WebGL2 更快。建议把 CPUI 作为低内存绘制选项，保留 WebGL2。仅凭这里的结果，还无法预测 Windows 原生应用的总内存。

![在 Edge 中拖动同一组白板卡片的三个绘制后端](./preview.png)

## 本机实测

移动、P95、按下、松开和 CPU 用时均为毫秒。内存为预热后的渲染进程私有提交量，单位 MiB。CPU 为连续 24 步的折算累计值。对照页中可切换绘制方式，取消「显示全部 200 张」可查看近景。表格使用预先实测的数值，画布下方显示本次操作的单步提交用时。

| 视口 | 绘制方式 | 移动 | 移动 P95 | CPU / 24 步 | 内存 | 按下 | 松开 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 200 张全览 | CPUI CPU | 1.70 | 2.40 | 65.1 | 65.4 | 48.80 | 42.45 |
| 200 张全览 | CanvasKit CPU 区域提交 | 5.90 | 6.80 | 190.1 | 210.8 | 86.30 | 73.15 |
| 200 张全览 | CanvasKit WebGL2 | 2.10 | 3.20 | 114.6 | 214.6 | 43.65 | 34.55 |
| 15 张近景 | CPUI CPU | 3.98 | 4.70 | 151.0 | 63.0 | 32.40 | 28.95 |
| 15 张近景 | CanvasKit CPU 区域提交 | 11.85 | 13.20 | 328.1 | 211.0 | 56.50 | 48.10 |
| 15 张近景 | CanvasKit WebGL2 | 1.93 | 2.80 | 117.2 | 216.3 | 26.20 | 20.70 |

### 为什么两种视口的结果不同

全览时卡片更小，近景时同一张卡和三条线覆盖更多像素。移动过程中全览每步典型重画 1,604 个可见绘制节点中的 91 个，近景重画 136 个中的 61 个。节点数、重画面积和像素采样成本会同时变化。按下和松开仍走 React 更新、Wasm 布局和整板绘制，不能根据单步移动时间判断整个手势是否流畅。

### 快照恢复和内存

- 原先的 CanvasKit CPU 路径每步把缓存快照贴回更新区域之外并提交整张画布。全览移动中位数为 68.68 ms，近景为 56.85 ms。本实验额外测了只向持久画布提交变化区域的版本，分别降至 5.90 和 11.85 ms。表中采用改进版本。旧方式保留在原始记录的 `legacy` 组。
- 本次 CPUI 绘制模块为 1,434,916 字节，CanvasKit 为 7,317,345 字节。[校验脚本](./verify.mjs)读取两个 Wasm 文件的内存段，声明的最小线性内存分别为 1.5 MiB 和 128 MiB。构建配置可能解释一部分内存差距。线性内存可以增长，进程私有提交量还会受浏览器和图形缓冲区影响。不能将这组数字推及其他发行版本。

## 对照方法

[白板入口](../direct/host.js)与[200 卡应用](../two-hundred/fixture.mjs)共用一份 React 组件树、Wasm 布局、PDG1 拖动补丁、三条曲线和系统字体生成的文字贴图。三种绘制方式都运行在网页主线程。CPUI 使用 [cpui-render 0.4.0 适配器](../../../runtime/nuo-renderer/src/lib.rs)，页面传入已布局的节点，移动时只传受影响的 token、位移和曲线路径。CanvasKit 使用[原有绘制代码](../direct/paint.js)。这里分离了绘制层，不包含 React CPUI 组件库的独立布局、Windows 双进程或原生窗口开销。

- **CPUI** 在 Rust/Wasm 内维护 CPU 像素缓冲区。重画时把受影响的描边、圆角和曲线完整纳入内部区域，避免裁剪边界改变抗锯齿。只把需要更新的矩形转成 RGBA 并提交到 2D 画布。
- **CanvasKit CPU** 在持久的 2D 画布上使用区域提交。移动范围合并按下位置、上一步和当前步，软件光栅化保持原始裁剪范围，最后调用 `surface.flush(dirty)`。原有全画布快照恢复方式作为第四组 `legacy` 单独测量，白板链接加 `?mode=skcpu&legacy` 可切到该对照。仍需传递整张位图的旧实验保持原行为。
- **CanvasKit WebGL2** 复用按下时的画面快照，裁剪并重画局部区域。测量结束于提交确认，GPU 可能仍在执行。

[截图检查](./check.mjs)在实际浏览器里等合成画面稳定后，读取 1140 × 740 的画布。两种视口都检查首帧、小数位移、重叠、反向折返、拖动、松开、无连线卡片和边角。48 组局部与全量结果在各自后端内逐像素吻合，另验证撤销、取消和连线。不同后端的描边、采样和抗锯齿存在差别。32 组跨后端对照中，RGB 通道平均绝对差最大为 3.39（取值 0 至 255）。控件数量和位移轨迹逐步核对。

## 测量口径

Windows x64，Intel Core i7-9700K，Edge 159.0.4402.55 无头模式，WebGL2 探测到 RTX 2070 SUPER，DPR 1。浏览器视口为 1440 × 900。全览把 4160 × 1760 的逻辑区域等比缩小到固定画布。近景按 1140 × 740 原尺寸绘制，两种视口均挂载 200 张卡。全览未测原生 4160 × 1760 像素填充。

1. 每个条件跑四轮，轮换绘制顺序和视口顺序，每次启动一个新的浏览器。计时页面从临时本地 HTTP 服务只加载所测后端。交互演示页为了离线切换内嵌了所有库，其内存占用会不同。
2. 预热拖动 8 步，松开并撤销，请求 JS 垃圾回收，等待两帧。用 CDP User Timing 标记锁定实际渲染进程，再用 [Windows 进程计数器](./memory.mjs)读取 PrivateUsage。私有提交内存包括页面、JS 和 Wasm 等，不等于活跃物理内存或整个浏览器的占用。GPU 进程和显存未计入。
3. 按下「产品方案」，沿同一轨迹往返 3 段，每段 24 个真实指针移动。整段不插入页面查询。每个条件共 288 步，总共 2,304 步。校验每一步移动卡和三条线，确认移动不触发整板布局，松开提交坐标正确，撤销回到原点。
4. 移动和按下、松开延迟从页面收到指针事件算到绘制提交返回，不含派发前排队、最终合成或屏幕刷新。移动先取每轮中位数，再取四轮中位数。P95 合并 288 个样本。
5. CPU 时间是 72 步前后渲染进程所有线程的内核和用户时间差除以 3，再对四轮取中位数。Windows 计数粒度在本机约 15.625 ms，包含浏览器处理输入等工作。GPU 运行时间另计。原始文件同时保留墙钟时间、主线程任务时间、样本范围和文件哈希。

## 复现

从仓库根目录运行。需要 Node 24.9+、`runtime` 和 `benchmarks/flowboard` 的依赖、[React CPUI 构建工具](../../../runtime/packages/react-cpui/README.md)、Windows x64 和 Edge。若已有对应的 `runtime/dist/flowboard/web` 产物，可以跳过第一行。

~~~powershell
npm.cmd --prefix runtime run build:web -- flowboard
Set-Location benchmarks/flowboard/cpui
node build.mjs
node check.mjs
node bench.mjs
node build.mjs --bundle-only
node gpu-controls.mjs
node verify.mjs
~~~

只体验时构建一次即可。冒烟测试使用 `node bench.mjs --smoke`。当前基准用 Rust GPU 替换了旧的快照恢复对照，保留其余三组，输出为 `gpu-results.json` 和 `gpu-checks.json`。原三组及快照恢复的 `results.json` 和 `checks.json` 仍可查阅。Rust 单元测试在已配置 Rust 的环境运行 `cargo test --locked --manifest-path ../../../runtime/nuo-renderer/Cargo.toml --lib`。输出在忽略的 build 目录，CPUI 初始化所需的 Inter 字体沿用[字体许可](../../../runtime/packages/react-cpui/fonts/Inter-LICENSE.txt)。
