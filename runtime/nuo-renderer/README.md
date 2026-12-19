# nuo-renderer

布局算法位于独立的 [nuo-layout](./layout/README.md) crate，Rust 宿主也可以从 `nuo_renderer::layout` 调用。布局、文字测量和绘制各自有独立入口。

独立 Rust crate。接收已经布局的控件树和移动补丁，保留场景、计算变化范围并绘制。仓库中的 [@nuo/renderer](../packages/renderer/) 负责 React 协调、布局和输入，Rust 层可由其他宿主独立调用。库本身不读取白板源码或依赖 Node.js。

[WebGPU 白板](../../benchmarks/flowboard/cpui/build/index.html) · [Windows 启动脚本](../../benchmarks/flowboard/cpui/build/windows.cmd) · [跨端校验数据](../../benchmarks/flowboard/cpui/platform-checks.json)

![Edge 中的 WebGPU 白板及局部重绘区域](../../benchmarks/flowboard/cpui/wgpu-web.png)

## 库的入口

| Cargo 特性 | 绘制后端 | 初始化 |
| --- | --- | --- |
| 默认 | CPUI 软件绘制 | `Raster::new`，通过 `ptr()` 读取 RGBA |
| `gpu` | WebGL2 | `Raster::new`，传入 WebGL2 上下文 |
| `wgpu` | 浏览器 WebGPU 或 Windows DX12 | Web 绑定 `Raster.forCanvas` 或 Rust `Raster::for_surface` |
| `desktop` | wgpu 和 Winit 窗口 | `Raster::for_window`，传入 `Arc<Window>` |

每次构建选择一个后端。启用 `wgpu` 时优先使用 [portable.rs](./src/portable.rs)。Winit 示例使用 Cargo 的 `desktop` 特性。将库接入另一个 Rust 工作区时可使用本地路径依赖，以下路径以本仓库根目录为例。

~~~toml
[dependencies]
nuo-renderer = { path = "runtime/nuo-renderer", features = ["desktop"] }
winit = "0.30.13"
~~~

以下是窗口事件循环创建好 `Arc<Window>` 后的最小流程。应用负责输入和布局，窗口重绘事件可以直接调用 `redraw`。

~~~rust
use nuo_renderer::Raster;
use std::sync::Arc;
use winit::window::Window;

async fn mount(window: Arc<Window>) -> Result<Raster, String> {
    let size = window.inner_size();
    let mut view = Raster::for_window(
        window, size.width, size.height, 800.0, 600.0, true
    ).await?;
    view.draw(r##"{"nodes":[{"kind":"box","token":1,"x":80,"y":80,
        "width":180,"height":90,"radius":16,"background":"#145C50"}]}"##, "")?;
    view.draw("", r#"{"tokens":[1],"dx":20,"dy":12,"paths":[]}"#)?;
    Ok(view)
}
~~~

- `asset(id, width, height, rgba)` 注册唯一的正整数 ID 和连续的直通道 RGBA8 贴图。DX12 初始绑定 1 × 1 占位纹理，首次上传时创建 2048 × 1024 图集。Web 仍预分配完整图集。调用 `clear_assets()` 重置图集内的可用空间，保留已创建的纹理供后续场景复用。
- `draw(frame, "")` 使用 JSON 完整替换场景，节点按绘制顺序排列。非空字符串 `frame` 的结构为 `{"nodes":[...]}`。字段和支持范围见 [Widget 和 Paint](./src/lib.rs)。
- `draw("", patch)` 根据 token 位移并替换指定路径，位移相对于最后一次完整提交。传两个空字符串可撤销临时位移。返回 JSON 统计量，包括更新矩形、绘制节点数和实例上传量。
- `capture()` 在原生 wgpu 上从保留纹理同步读回 RGBA，供测试用。常规绘制不需要读回。画布物理尺寸改变时需要重建渲染器。

### 大量贴图的 GPU 提交

[万卡白板](../../benchmarks/flowboard/ten-k/) 使用 `gpu` 和 `wgpu` 的 `drawSprites(data, left, top, right, bottom)`。Rust 入口是 [Raster::draw_sprites](./src/batch.rs)。这个实验接口复用资源图集和绘制目标，调用方负责布局、层级、相机变换和裁剪。

每行是六个连续的 `f32`，依次为贴图 ID、左、上、宽、高和不透明度，坐标单位是目标物理像素。正整数 ID 对应已注册的图像。当前另有两条白板专用指令，`-1` 画浅色背景矩形，`0` 将中间四个数视为线段的两个端点并绘制 2 px 连线。每次最多提交 1,048,576 行。

四个边界全为零时重画整面。其余情况传入画布内整数边界，右和下为开区间。调用方须按顺序提交所有与更新区域相交的内容。首次绘制使用整面。切回控件树 `draw` 时会完整恢复控件场景。

### GPU 背景滤镜、毛玻璃与液态玻璃

[玻璃实验室](../../benchmarks/flowboard/ten-k/MATERIALS.md)提供可拖动的 Web 和 Windows 示例。WebGPU 和 Windows DX12 共用 [WGSL](./src/material.wgsl)，WebGL2 使用配套的 [GLSL](./src/gl_material.frag)。材质合成适用于 `draw` 和 `drawSprites` 两条路径。

~~~js
// raster 已有一张基础画面。所有位置、圆角和滤镜距离都使用目标物理像素。
raster.setMaterials(JSON.stringify([{
  kind: 'liquid', x: 144, y: 168, width: 340, height: 200, radius: 75,
  sigma: 1, saturation: 1.1, refraction: 24, light: [-0.6, -0.8], press: 0,
  secondary: {x: 500, y: 186, width: 154, height: 154, radius: 77}, merge: 80
}]))
raster.presentMaterials()
~~~

Rust 对应 `set_materials(&str)` 和 `present_materials()`。更换材质后，下一次场景提交会自动合成。只移动镜片或改变光向时，单独调用 `present_materials()` 即可。先前的底图完整保留。传入 `[]` 后再次呈现可恢复原图。配置解析失败时保留上一次有效设置。原生 `capture()` 读取已提交的合成结果。

每层必填 `kind`、`x`、`y`、`width`、`height`。可选项及默认值如下，详情见[参数校验与范围计算](./src/material.rs)。

| kind | 圆角 radius | 高斯 σ | 饱和度 | tint 染色 | 效果 |
| --- | ---: | ---: | ---: | --- | --- |
| `filter` | 0 | 8 | 1 | `#00000000` | 自定义背景模糊与饱和度 |
| `frosted` | 24 | 12 | 1.2 | `#f5fbff5c` | 染色毛玻璃预设 |
| `liquid` | 48 | 2 | 1.12 | `#effaff19` | 边缘折射和方向性高光 |

- `sigma` 范围 0–24，0 跳过模糊。`saturation` 范围 0–4，0 为灰度。`tint` 支持 `#rrggbb` 与 `#rrggbbaa`。
- 仅 `liquid` 支持 `refraction`（0–64，默认 18）、`light`（两个分量各 −1 至 1）和 `press`（0–1）。可用 `secondary` 增加第二个圆角矩形，`merge` 设定平滑融合宽度（0–160，默认 48）。
- 最多 16 层，输入 JSON 上限 32 KiB。各层取样同一张未加效果的保留底图，后面的材质覆盖前面的材质。首次启用时按需分配两张与目标同尺寸的 RGBA8 纹理，后续复用。合成先复制底图，再按区域做横向和纵向滤波。没有全屏 CPU 回读。既有场景统计中的 draws 和 uploadedBytes 只计算底图的批次与资源。
- 当前实现为最上层的 GPU 材质合成。它只读取当前渲染面的底图，不会采样外部 DOM 或原生窗口。应用控制镜片位置、命中和光向。原有 CanvasKit / SkiaSharp 的 `BackdropFilter` 仍走原有路径。液态效果为 Nuo 自绘，尚未接入 Apple 系统材质。

### 查看 GPU 资源与释放缓存

Web 使用 `JSON.parse(raster.resourceStats())`，Rust 使用 `raster.resource_stats()?` 读取同一个 JSON。查询只读取该渲染器实际保留的资源尺寸，无需把像素传回 CPU。

| 字段 | 口径 |
| --- | --- |
| `width`、`height` | 当前目标的物理像素宽高 |
| `atlasBytes`、`atlasEntries` | 当前 RGBA8 图集的逻辑字节数及已注册资源数。DX12 第一次上传前为 4 字节，完整图集为 8 MiB |
| `backingBytes` | 未加材质的保留底图，宽 × 高 × 4 |
| `materialBytes`、`materialCount` | 两张中间纹理的已分配字节总数，以及配置的材质层数。一个融合对算一层 |
| `bufferBytes` | 显式 GPU 缓冲区总容量。wgpu 读取实例、分辨率及材质参数缓冲区大小，WebGL2 记录最后一次指定的实例缓冲区大小 |

前述四个字节字段相加得到 Nuo 直接管理的 GPU 资源大小。它不包括驱动分配对齐、暂存、交换链、管线、浏览器及其他进程。GPU 进程专用显存等系统读数可从[资源面板](../../benchmarks/flowboard/ten-k/MATERIALS.md#内存和显存)另行查看。

~~~js
raster.setMaterials('[]')
raster.presentMaterials()       // 恢复未过滤画面，纹理继续保留
raster.releaseMaterialCache()   // 需要回收时释放额外材质资源
~~~

Rust 对应 `release_material_cache()?`。当仍配置有材质或当前展示的画面仍需要它时，调用会报错。释放后允许重复调用，下次使用材质时重新创建资源。底图、图集和普通实例缓冲区不受影响。驱动何时归还物理内存由系统决定。

### Windows 的分配策略

[DX12 设备初始化](./src/dx12.rs)使用 `MemoryHints::MemoryUsage` 和 4,096 个并存的非采样器绑定槽位。场景实例共用少量绑定组，卡片数量不受该槽位数限制。WebGPU 的设备配置保持不变。以后若大量创建独立绑定组，应复核同时存活的描述符数量。

原生 `Raster::allocator_stats()` 从 wgpu 读取分配器的活跃字节数、预留字节数及块大小。后端没有提供报告时返回 JSON null。分配器报告不包含交换链、描述符堆和驱动的全部分配。`wait_idle()` 仅供检查使用，交互绘制不会逐帧等待 GPU 空闲。常规部署使用 `desktop` 特性，只有[诊断构建](../../benchmarks/flowboard/ten-k/DX12.md)额外启用 `dx12-probe`。

## 两端共享什么

[批次生成](./src/batch.rs)把圆角矩形、阴影、描边、路径线段和文字贴图变成 64 字节实例。[批次着色器](./src/batch.wgsl)绘制到保留的 RGBA8 纹理。移动时只更新合并后的变化区域，先覆盖原内容，再按层级重画相交节点。[呈现着色器](./src/present.wgsl)用一个全屏三角形输出到当前交换链纹理。白板因此有一次图元绘制和一次呈现绘制。

Windows 的 [Winit 示例](../../example/windows/flowboard.rs)由 [Node 宿主](../../benchmarks/flowboard/cpui/windows-host.js)启动。Node 运行 React、布局 Wasm、命中测试和文字贴图生成，Rust 进程接收标准输入中的逐行 JSON，返回窗口输入事件和呈现确认。一个提交等待确认期间合并相邻的移动事件。浏览器由 [Wasm 适配器](../../benchmarks/flowboard/cpui/raster.js)把 OffscreenCanvas 交给同一个 Rust 后端。两端都复用 200 卡 React 应用与布局 Wasm，两端的文字测量和标题贴图都由 [nuo-glyphs](./glyphs/src/lib.rs) 与同一份[中文字体](./fonts/board/README.md)生成。双击卡片改名时，临时创建一个原生输入框，退出编辑就销毁。[交互说明](../../docs/text-input.md)

## 试用与复测

构建环境需要 Node.js 24.9+、Rust、wasm32-unknown-unknown、与锁文件匹配的 wasm-bindgen CLI 0.2.130。Windows x64 需要 MSVC 和 Windows SDK。可使用当前工作区的局部工具链，见 [React CPUI 构建环境](../packages/react-cpui/README.md)。首次检出后在 runtime 和 benchmarks/flowboard 分别执行 npm ci 安装依赖。

在仓库根目录打开 PowerShell，已有对应的 Flowboard Web 构建时可跳过第一行。这里复用它的 `scene.wasm` 和静态资源。

~~~powershell
npm.cmd --prefix runtime run build:web -- flowboard
npm.cmd --prefix benchmarks/flowboard run wgpu:web
npm.cmd --prefix benchmarks/flowboard run wgpu:windows
npm.cmd --prefix benchmarks/flowboard run wgpu:check
npm.cmd --prefix benchmarks/flowboard run wgpu:edit
npm.cmd --prefix benchmarks/flowboard run wgpu:start
~~~

- Web 离线入口为 `benchmarks/flowboard/cpui/build/index.html`。使用支持 WebGPU 的浏览器。选中「标出重绘范围」并拖动「产品方案」可看到更新区域。不支持 WebGPU 时会显示原因，可手动切换 WebGL2 或 CPU。
- Windows 双击 `benchmarks/flowboard/cpui/build/windows.cmd`，或使用上面的启动命令。追加 `-- --all` 进入全览，追加 `-- --full` 禁用局部重绘。运行时保留 Node.js 和同目录的 windows.cjs、nuo-flowboard.exe、Board.ttf、Board-OFL.txt、glyphs.cjs、glyphs.wasm，直接运行 Rust 的 exe 会等待宿主发送场景。
- [Web 验收](../../benchmarks/flowboard/cpui/check-wgpu.mjs)截取浏览器合成画面并检查 WebGPU 提交。[Windows 验收](../../benchmarks/flowboard/cpui/check-windows.mjs)创建隐藏窗口并从 GPU 保留纹理读回。两端各 16 组全量和局部画面逐像素相同。[跨端验收](../../benchmarks/flowboard/cpui/check-platforms.mjs)核对 32 个状态的应用和布局哈希、位置、连线、图元数及像素差。两端使用同一字形模块，跨端坐标最大差约 0.00012 个逻辑像素。完整输出在 `benchmarks/flowboard/cpui/build`。
- 可在此 crate 下运行 `cargo test --lib --locked` 和 `cargo test --lib --locked --features desktop` 分别检查 CPU 和 GPU 共享几何。

当前示例固定为 1140 × 740 物理像素。支持的是白板所需的控件子集，通用 SVG 填充、动态扩容图集、移动端和设备丢失后的透明恢复还未实现。此处为功能验证，其他后端页面展示的历史性能表不包含 wgpu，也不代表 Windows 的帧率。

![Windows DX12 从 GPU 读回的拖动画面](../../benchmarks/flowboard/cpui/wgpu-windows.png)
