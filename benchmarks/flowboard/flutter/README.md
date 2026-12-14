# Flutter Web 绘制对照

两份 release 共用 [同一份 Dart 页面](lib/main.dart)，入口是 `globalThis.renderBench(seq, kind, depth, data)`，数据类型为 `Int32Array`。浏览器通过首个空白帧的回调拿到入口。每次提交覆盖整个场景，第五个整数为颜色索引，长度为零时清屏。

| kind | 实现 | 单条数据 |
| --- | --- | --- |
| 0 | 一棵 Stack，每个矩形一个 Positioned 和一个 ColoredBox | x、y、宽、高、色号 |
| 1 | 一个 CustomPaint，将所有线段装入一个 Path 后绘制一次，2 像素实线，统一使用色号 0 | 起点 x、y、终点 x、y、忽略色号 |
| 2 | depth 层交替 Row 和 Column，首层 Row，每层左上各加 1 像素 Padding，末端是 16 × 16 色块 | 取首条数据中的色号 |
| 3 | 一个 CustomPaint，逐个调用 Canvas.drawRect | 同 0 |

等 `window.__benchDone(seq)` 后再发下一帧，回调前保持传入数据不变。[JSInt32Array.toDart](https://api.dart.dev/dart-js_interop/JSInt32ArrayToInt32List/toDart.html) 的转换开销包含在内。[addPostFrameCallback](https://api.flutter.dev/flutter/scheduler/SchedulerBinding/addPostFrameCallback.html) 对应框架提交完成，GPU 呈现和物理屏幕刷新另计。

## SDK

本次使用 [Flutter 官方 Windows 发行清单](https://storage.googleapis.com/flutter_infra_release/releases/releases_windows.json) 中的 [3.50.3 stable x64](https://storage.googleapis.com/flutter_infra_release/releases/stable/windows/flutter_windows_3.50.3-stable.zip)。SDK 归档大小为 1,872,481,611 字节。分段下载经 Google Storage 与 [Flutter 中国镜像](https://docs.flutter.dev/community/china) 获得，合并后与官方清单核对 SHA-256。

- Dart 3.14.3
- Flutter revision `493b58a7f990b9f69491a0116208c713946ece77`
- Engine revision `95122026668d749d712dbdb069255e7385e5029f`
- SDK ZIP SHA-256 `83e0f5179acbef95a2f01db609753820296834fb7b4e15907a425726fb9963b3`

## 复跑

从 `benchmarks/flowboard` 目录在 Windows PowerShell 运行。已安装 SDK 可以跳过第一行。脚本将 SDK、Pub 包、工具设置、临时用户目录和两份构建工作区隔离到 `.tools/`，不修改系统 PATH。Node 脚本使用当前基准项目已安装的 Playwright Core 和 Edge。

~~~powershell
powershell.exe -NoProfile -File .\flutter\sdk.ps1
powershell.exe -NoProfile -File .\flutter\build.ps1
node .\flutter\verify.mjs
~~~

可指定 `build.ps1 -Variant ck` 或 `-Variant sw`。CanvasKit 使用 `flutter build web --release --no-web-resources-cdn --no-wasm-dry-run`，Skwasm 使用 `flutter build web --release --no-web-resources-cdn --wasm`。公共参数和离线依赖恢复见 [build.ps1](build.ps1)。页面不画文字，但 Flutter 引擎初始化时需要默认字体。两份产物均使用 SDK 自带 Roboto-Regular.ttf，启动时的本地字体请求计入传输量。

本机的命令行启动脚本依赖用户目录，所以构建器用 SDK 自带的 `dart.exe` 直接启动 `bin/cache/flutter_tools.snapshot`，无需更改系统启动配置。应用依赖由 [pubspec.lock](pubspec.lock) 和 SDK 的预装包离线恢复。首次启动时 Flutter 工具本身可能访问公开软件包源以准备工具依赖。

## 部署和验证

分别以 `build/flutter-ck/` 和 `build/flutter-sw/` 为 HTTP 根目录。设置 `.wasm` 为 `application/wasm`，`.js` 和 `.mjs` 为 `text/javascript`。受控比较不配置 COOP 与 COEP，启动器指定 [单线程 Skwasm](https://docs.flutter.dev/platform-integration/web/wasm)，并拒绝静默回退。实际执行的渲染器由引擎对象、网络请求和截图共同确认。

[功能验证脚本](verify.mjs) 只监听本机回环地址，阻止外部请求，使用 1000 × 600、DPR 1 的无头 Edge。在 10,000 个矩形、5,000 条线段、深度 100、批量矩形与清屏场景中核对回调顺序及实际像素，结果位于 `.tools/flutter-check/verification.json`。这是独立的正确性检查。

## 已复核的产物

2026-12-14 在 Windows x64、Edge 159.0.4402.55 的独立上下文中验证。两个构建使用的 `lib/main.dart` SHA-256 均为 `bbf46794e7089e80faa37530c341db5cf5f84cbffaa6630051cc752fc9e02168`。

| 产物 | 实测引擎对象 | 已请求的关键文件 | 本地请求总数 | 正确性 |
| --- | --- | --- | ---: | --- |
| flutter-ck | `window.flutterCanvasKit` | `main.dart.js`、`canvaskit/chromium/canvaskit.js` 和同名 Wasm | 7 | 5 次回调、17 个像素样本通过 |
| flutter-sw | `window._flutter_skwasmInstance.wasmExports` | `main.dart.mjs`、`main.dart.wasm`、`canvaskit/skwasm.js` 和同名 Wasm | 8 | 5 次回调、17 个像素样本通过 |

两边都请求了首页、`flutter_bootstrap.js`、`assets/FontManifest.json` 和 `assets/fonts/Roboto-Regular.ttf`。字体原始文件为 171,676 字节。两次均无跨站请求，`crossOriginIsolated` 为 false。Skwasm 构建目录中保留了 SDK 输出的 JS 备选文件，实际运行未请求它。
