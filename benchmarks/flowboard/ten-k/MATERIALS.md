# Nuo 玻璃实验室

[浏览器交互页](./build/materials.html) · [Windows DX12 程序](./build/nuo-materials.exe) · [Rust 接口](../../../runtime/nuo-renderer/README.md#gpu-背景滤镜毛玻璃与液态玻璃)

在浏览器打开本地构建的 `materials.html`。拖动两块镜片让它们分离或靠近，移动指针改变高光，切换「查看原图」观察同一处的背景。选「万卡白板」后可点「查看全图」或用滚轮缩放、拖动空白处平移。该页使用真实 10,000 张卡片的数据与图集，专门用于测试材质和相机，编辑操作仍在[白板示例](./README.md)里。两个页面的 GPU 绑定分别构建，原先的性能报告没有计入玻璃合成。

![Nuo 的 WebGPU 液态双镜片](./materials-web.png)

Web 以 [materials.js](./materials.js) 驱动 Rust 的 `setMaterials` 与 `presentMaterials`。彩色波纹来自一张未经滤镜处理的离屏图形贴图。万卡背景复用 [PUI1 布局](./model.js) 和 [Rust 文字贴图](./skins.js)。两张背景都用同一个 GPU 渲染器合成。可用查询参数 `?mode=rustgpu` 指定 WebGL2，`?mode=wgpu` 指定 WebGPU，`?scene=board&material=frosted` 打开毛玻璃白板。

Windows 直接运行 [Rust + Winit 示例](../../../runtime/nuo-renderer/examples/materials.rs)，用 1、2、3 切换背景滤镜、毛玻璃和液态玻璃。按 M 切换第二块镜片，拖动两块镜片改变融合程度，Esc 退出。原生示例使用几何测试场景。

![Windows DX12 双镜片融合](./materials-windows.png)

## 内存和显存

在已经构建的 Windows 工作区，双击 [实时占用.cmd](./实时占用.cmd)。会启动一个独立的 Edge 窗口，Windows 每秒采样约两次。点 **演示占用**，在同一页面依次查看原图、背景滤镜、磨砂玻璃、液态双镜片、镜片融合、关闭效果、释放缓存、万卡近景和全览。手动操作或点停止即可中断。重播不会清空已加载的字形和白板数据，查看冷启动需新开窗口。关闭窗口后监控退出，无需服务器。

直接打开 [materials.html](./build/materials.html) 可离线查看当前渲染器分配。点 **实测明细** 切换 WebGPU、WebGL2 和 Windows DX12 的历史数据。普通文件页隐藏系统实时指标，无法读取的计数器显示横线。各指标有重合，不能直接相加。

| 读数 | 如何理解 |
| --- | --- |
| 进程私有内存 | Windows PrivateUsage，进程的私有提交量，可能包含未驻留的页面 |
| 工作集 | WorkingSetSize，当前驻留的进程内存，包含部分共享页 |
| 专用显存、共享 GPU 内存 | Windows 的 GPU Process Memory 计数器，按 PID 匹配后跨适配器求和。Web 取该独立 Edge 的 GPU 进程，包含合成与驱动等开销。DX12 取示例进程 |
| 渲染器 Wasm 容量 | 当前绘制后端的线性内存容量，包含可复用空间，不含 JS、布局和字形模块 |
| Nuo GPU 资源 | Rust 中底图、图集、两张可选的玻璃纹理和显式 GPU 缓冲区的总字节数。详见[统计接口](../../../runtime/nuo-renderer/README.md#查看-gpu-资源与释放缓存) |
| 其中玻璃纹理 | 两张 RGBA8，1140 × 740 时共 6.44 MiB，1080 × 660 时共 5.44 MiB。查看原图会保留它们，点 **释放玻璃缓存** 可回收，驱动计数可能稍后才下降 |

Web 在页面进程中写入一次性标记，通过 CDP 定位其 PID。另用浏览器进程列表锁定 GPU 进程，控制器只允许一个 GPU PID。原生模式以 `--memory` 启动隐藏的 DX12 窗口，不执行画面回读。采样使用 [Win32 进程计数](./memory-host.mjs) 和 [PDH](./gpu-memory.mjs)。[微软记录了部分 Windows 版本的进程级 GPU 计数偏差](https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/gpu-process-memory-counters-report-wrong-value)。应结合渲染器实际分配和相同测试过程判断，单凭进程显存的变化无法推断泄漏或材质自身成本。

### 2026-12-18 · 本机结果

NVIDIA GeForce RTX 2070 SUPER，Edge 159.0.4402.55。三轮共启动 9 个独立进程实例，正式采集 225 组读数。单位为 MiB，进程私有列的范围是三个单轮中位数的最小值至最大值。

- WebGPU 万卡全览的进程私有内存在 85.73 至 129.83 MiB 之间，Nuo GPU 资源三轮都是 21.66 MiB。场景切换时没有人为触发垃圾回收。
- 原生 DX12 释放后，Nuo GPU 资源从 16.41 降到 10.97 MiB，进程专用显存仍约 313.67 MiB。进程级统计不能用来逐笔核对纹理释放。
- 预留 10 秒后浏览器仍可能在回收启动资源，尤其是测试序列前几项。对比玻璃本身的额外分配时看「玻璃纹理」和「Nuo GPU」列。

| 后端 | 场景 | 进程私有 | 私有范围 | 工作集 | 专用显存 | 共享 GPU | Nuo GPU | 玻璃纹理 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WebGPU | 原图 | 66.11 | 64.17–66.35 | 116.03 | 159.19 | 39.54 | 11.28 | 0.00 |
| WebGPU | 背景滤镜 | 64.71 | 64.37–65.02 | 114.96 | 161.11 | 39.72 | 17.72 | 6.44 |
| WebGPU | 毛玻璃 | 64.74 | 64.53–65.18 | 115.06 | 145.77 | 39.61 | 17.72 | 6.44 |
| WebGPU | 液态双镜片 | 64.79 | 64.59–65.22 | 115.14 | 145.09 | 39.75 | 17.72 | 6.44 |
| WebGPU | 镜片融合 | 64.84 | 64.63–65.27 | 115.23 | 141.83 | 39.80 | 17.72 | 6.44 |
| WebGPU | 关闭效果 | 64.88 | 64.66–65.30 | 115.29 | 141.58 | 39.84 | 17.72 | 6.44 |
| WebGPU | 释放缓存 | 64.89 | 64.80–65.45 | 115.41 | 141.58 | 39.73 | 11.28 | 0.00 |
| WebGPU | 万卡近景 | 114.95 | 114.24–117.33 | 148.02 | 151.20 | 39.90 | 17.72 | 6.44 |
| WebGPU | 万卡全览 | 127.06 | 85.73–129.83 | 160.81 | 151.20 | 39.78 | 21.66 | 6.44 |
| WebGL2 | 原图 | 62.43 | 61.42–64.62 | 111.37 | 145.21 | 18.23 | 11.22 | 0.00 |
| WebGL2 | 背景滤镜 | 62.68 | 61.68–64.88 | 111.85 | 167.61 | 21.23 | 17.65 | 6.44 |
| WebGL2 | 毛玻璃 | 61.22 | 60.22–63.41 | 110.50 | 138.74 | 21.17 | 17.65 | 6.44 |
| WebGL2 | 液态双镜片 | 61.25 | 60.26–63.44 | 110.62 | 135.42 | 21.34 | 17.65 | 6.44 |
| WebGL2 | 镜片融合 | 61.41 | 60.41–63.60 | 110.76 | 125.79 | 18.08 | 17.65 | 6.44 |
| WebGL2 | 关闭效果 | 61.44 | 60.45–63.63 | 110.80 | 126.78 | 18.05 | 17.65 | 6.44 |
| WebGL2 | 释放缓存 | 61.46 | 60.46–63.64 | 110.86 | 125.58 | 14.78 | 11.22 | 0.00 |
| WebGL2 | 万卡近景 | 113.75 | 112.88–115.28 | 145.50 | 130.47 | 19.79 | 17.67 | 6.44 |
| WebGL2 | 万卡全览 | 124.42 | 122.54–127.48 | 155.94 | 130.48 | 23.23 | 20.10 | 6.44 |
| DX12 | 原图 | 455.10 | 454.57–455.43 | 151.48 | 313.66 | 91.02 | 10.97 | 0.00 |
| DX12 | 背景滤镜 | 462.75 | 462.65–463.75 | 155.56 | 313.66 | 93.02 | 16.41 | 5.44 |
| DX12 | 毛玻璃 | 464.13 | 464.03–465.13 | 157.09 | 313.66 | 94.02 | 16.41 | 5.44 |
| DX12 | 液态双镜片 | 464.46 | 464.35–465.45 | 157.51 | 313.67 | 94.02 | 16.41 | 5.44 |
| DX12 | 镜片融合 | 464.46 | 464.35–465.45 | 157.51 | 313.67 | 94.02 | 16.41 | 5.44 |
| DX12 | 关闭效果 | 464.46 | 464.35–465.45 | 157.51 | 313.67 | 94.02 | 16.41 | 5.44 |
| DX12 | 释放缓存 | 464.46 | 464.35–465.45 | 157.54 | 313.67 | 94.02 | 10.97 | 0.00 |

### 重测

在完成下方构建准备后，可从仓库根目录执行这些命令。

~~~powershell
npm.cmd --prefix benchmarks/flowboard run glass:live
npm.cmd --prefix benchmarks/flowboard run glass:measure
node benchmarks/flowboard/ten-k/measure-memory.mjs --verify
node benchmarks/flowboard/ten-k/memory-host.mjs --record
~~~

第一条启动系统监控。第二条会重新构建并替换 [memory-results.json](./memory-results.json)，随后把汇总嵌入离线页。第三条仅复核原始数据。第四条需 FFmpeg，另起一次演示并录制到 `build/nuo-memory.mp4`。录像每秒约取两张画面，录制与正式采样分开。

[测量脚本](./measure-memory.mjs)轮换后端顺序，每种后端启动三个新进程。启动后的首次取样单独保存，等待 10 秒再开始场景序列。每个阶段等待 850 ms，随后间隔 500 ms 读取三次，每轮取中位数，再取三轮中位数。Web 使用无头 Edge，原生使用几何图形示例。Web 私有内存只统计页面渲染进程，原生使用整个示例进程。两端内容、分辨率和进程边界均不同。系统计数还会随缓存回收和驱动调度变化。没有强制垃圾回收。

## 构建与验证

准备好 [Rust、Wasm、Zig 及 Windows 工具链](../../../runtime/README.md#编译)，安装 `runtime` 和 `benchmarks/flowboard` 各自的 npm 依赖。从仓库根目录运行以下命令。

~~~powershell
npm.cmd --prefix benchmarks/flowboard run glass:build
npm.cmd --prefix benchmarks/flowboard run glass:check
npm.cmd --prefix benchmarks/flowboard run glass:windows
~~~

- Web 构建将两种 Rust Wasm 后端、字体和布局一起打进 `build/materials.html`。只改页面时可用 `node benchmarks/flowboard/ten-k/build-materials.mjs --bundle-only`。默认优先 WebGPU，初始化失败会尝试 WebGL2。指定后端时不会自动切换。
- [Web 验证](./check-materials.mjs)用离线 Edge 在 1140 × 740、DPR 1 下读取实际画面，校验中性参数、灰度、模糊、折射、光照、双镜片融合、错误输入、越界裁剪、局部重绘和原图恢复。另检查 10,000 卡全览、拖动镜片期间底图提交次数、跨后端切换和窄屏布局。[本次记录](./materials-web.json)中的 differences 是整张画面与 WebGPU 参考图的 RGB 平均绝对偏差，通道范围 0–255。
- Windows 构建输出 `build/nuo-materials.exe`，然后通过隐藏的原生窗口执行 `--check`，把 DX12 合成画面和检查结果写入 `build/windows-check`。[本次记录](./materials-windows.json)包含镜外像素、融合区域、光照变化、移开和清空后的恢复检查。
