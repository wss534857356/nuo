# 同一张毛玻璃，三条 Web 绘制路径

[拖动分割线看实测图](./comparison.html) · [运行 Nuo](../../runtime/dist/materials/index.html) · [Worker 版](../../runtime/dist/materials/worker.html) · [样式用法与限制](../../docs/styles-and-motion.md) · [原始结果](./flutter/results.json)

[Nuo 本次构建记录](./verification.json)包含四组 Web 画布校验、Windows 采样与动画状态、各平台业务包摘要和归档校验值。业务包 `app.js` 的 SHA-256 与两端构建、换包测试及 Flutter 对照实验记录中的 Nuo 入口一致。工具条上移时，Windows 记录到 60 次动画回调、1 次用于新目标的布局，场景版本保持不变。实际回调次数取决于刷新速度和调度。

比较对象为 Nuo CanvasKit 软件画布和 Flutter 3.50.3 Web 的 CanvasKit、Skwasm 两种发布构建。使用 Edge 159.0.4402.55，DPR 1，图像为 640 × 400。Nuo 取自画布原始 RGBA，先强制关闭页面上的 CSS 滤镜。Flutter 在同尺寸、没有 HTML 控件覆盖的视口截取最终画面。对比脚本核实加载到的引擎、JS 和 Wasm 资源，阻止请求本机测试之外的资源。

## 输入与绘制

[导出脚本](./flutter/generate.mjs)调用 Nuo 的[山景绘制代码](../../example/react/materials/landscape.ts)，把落日、天空、水面、树木和字标的每个矩形按绘制顺序导出为 Dart 常量。玻璃的 tint、σ 和饱和度来自同一个 [panel.nuo.css](../../example/react/materials/panel.nuo.css)。三个版本都先画 1,605 个背景矩形，按圆角矩形过滤前面的内容，再画 48 个清晰的前景矩形。

| 参数 | 取值 |
| --- | --- |
| 玻璃区域 | 左上角 (162, 138)，宽 316，高 124，圆角 26 |
| 背景滤镜 | Gaussian σ = 12，边缘镜像，饱和度 1.18 |
| 玻璃底色 | `#16143970`，RGBA |
| 原图 | 移除玻璃，保留前景 |
| 只染色 | 只绘制圆角底色 |
| 毛玻璃 | 模糊背景并增强饱和度，叠加底色后再画前景 |

Nuo 在 [CanvasKit 绘制入口](../../runtime/packages/platform-web/backdrop.ts) 调用 `saveLayer`。Flutter [示例](./flutter/main.dart)用 `ClipRRect`、[BackdropFilter](https://api.flutter.dev/flutter/widgets/BackdropFilter-class.html) 和 `CustomPaint`。本机 Flutter SDK 的 `engine/src/flutter/lib/web_ui/lib/src/engine/layer/layer_visitor.dart` 中，`visitBackdropFilter` 保存带背景滤镜的图层，绘制子内容，再恢复。两种 Web 引擎的 `saveLayerWithFilter` 可分别在 `canvaskit/canvas.dart` 与 `skwasm/skwasm_impl/canvas.dart` 找到。

## 样本观察

| 同一画面 | RGB 有变化的像素 | 任何通道差值大于 8 | 最大通道差值 | 全图通道平均绝对差 |
| --- | ---: | ---: | ---: | ---: |
| Nuo 原图与 Flutter 原图 | 5,539 | 0 | 2 | 0.0089 |
| Nuo 毛玻璃与 Flutter CanvasKit | 30,029 | 57 | 29 | 0.0613 |
| Nuo 毛玻璃与 Flutter Skwasm | 30,029 | 57 | 29 | 0.0613 |
| Flutter CanvasKit 与 Flutter Skwasm 毛玻璃 | 0 | 0 | 0 | 0 |

对比通道取值范围为 0 至 255，共 256,000 个像素。数值 8 仅用于把色差的大小分组。**只有最后一行在这次测试中逐像素相同。** 原图也存在细小差异，不能把所有差值归因于模糊算法。云层、抗锯齿、颜色舍入、图像读回和渲染后端都可能影响结果。没有用这次静帧比较推断帧率、功耗、首帧代价或各设备一致性。

还有两个对照可以识别是否误用了前景滤镜。

- 与各自的只染色版本相比，Nuo 有 34,525 个像素改变，两个 Flutter 版本各有 34,519 个改变，玻璃矩形外变化均为 0。三者在前景字标的采样值都是纯白。
- [Nuo 交互检查](../../runtime/tests/browser-host/materials.mjs) 中，关闭 CSS 滤镜后，单画布模式的原始 RGBA 数据与玻璃区域的截图逐像素一致。改为浏览器控件夹在两张画布之间，可见画面的变化约为 13.49%。检查时把设备分辨率与源画布对齐。Edge 模拟手机的静止页面上，整幅画面最外层 CSS 圆角的抗锯齿会出现细微波动。脚本单列外框弧线周围 2 个设备像素以内的差异，本次两种窄屏入口各观测到 2 个变化像素。这个区域远离中央玻璃，原始画布哈希比较始终包含整个画面。

## 复跑

1. 按[开发指南](../../runtime/README.md)安装依赖，在 `runtime` 下运行 `npm run materials` 和 `npm run test:materials`。后者输出到 `runtime/build/unified/check-web/materials/`。
2. 准备好[白板实验](../flowboard/flutter/README.md)固定的 Flutter 3.50.3 SDK 与隔离缓存。回到仓库根目录，运行以下命令。

~~~powershell
powershell.exe -NoProfile -File benchmarks/materials/flutter/build.ps1
node benchmarks/materials/flutter/compare.mjs
node benchmarks/materials/flutter/report.mjs
~~~

[构建脚本](./flutter/build.ps1)复用现有 SDK 和启动模板，使用独立的 `staging/materials` 目录，不会覆盖原白板实验。[检查脚本](./flutter/compare.mjs)保存九张截图与统计信息。[报告生成器](./flutter/report.mjs)把对照页用到的截图嵌入 HTML。输出在 `benchmarks/materials/build/comparison/`。仓库中保留的报告和实验结果不会被复跑覆盖。

## 先前的控件实验

[早期交互页](./index.html)单独对照 CSS 自身模糊、背景模糊、染色与实色回退。运行 `node benchmarks/materials/check.mjs` 可复测流程白板的临时 CSS 和 CanvasKit 脏区传播放大效应。[历史记录](./results.json)对应当时的业务构建，包含哈希。Android 示例和 iOS 公开 API 见[原生调研](../../docs/native-motion-and-materials.md)。
