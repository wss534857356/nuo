# Nuo 玻璃实验室

[浏览器交互页](./build/materials.html) · [Windows DX12 程序](./build/nuo-materials.exe) · [Rust 接口](../../../runtime/nuo-renderer/README.md#gpu-背景滤镜毛玻璃与液态玻璃)

在浏览器打开本地构建的 `materials.html`。拖动两块镜片让它们分离或靠近，移动指针改变高光，切换「查看原图」观察同一处的背景。选「万卡白板」后可点「查看全图」或用滚轮缩放、拖动空白处平移。该页使用真实 10,000 张卡片的数据与图集，专门用于测试材质和相机，编辑操作仍在[白板示例](./README.md)里。两个页面的 GPU 绑定分别构建，原先的性能报告没有计入玻璃合成。

![Nuo 的 WebGPU 液态双镜片](./materials-web.png)

Web 以 [materials.js](./materials.js) 驱动 Rust 的 `setMaterials` 与 `presentMaterials`。彩色波纹来自一张未经滤镜处理的离屏图形贴图。万卡背景复用 [PUI1 布局](./model.js) 和 [Rust 文字贴图](./skins.js)。两张背景都用同一个 GPU 渲染器合成。可用查询参数 `?mode=rustgpu` 指定 WebGL2，`?mode=wgpu` 指定 WebGPU，`?scene=board&material=frosted` 打开毛玻璃白板。

Windows 直接运行 [Rust + Winit 示例](../../../runtime/nuo-renderer/examples/materials.rs)，用 1、2、3 切换背景滤镜、毛玻璃和液态玻璃。按 M 切换第二块镜片，拖动两块镜片改变融合程度，Esc 退出。原生示例使用几何测试场景。

![Windows DX12 双镜片融合](./materials-windows.png)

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
