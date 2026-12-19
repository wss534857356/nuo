# Nuo 0.2 开发指南

**Rust 布局与多行输入**　[布局实现与验证](./nuo-renderer/layout/README.md) · [输入控件和编辑器设计](../docs/text-input.md) · [段落排版示例](./dist/typography/index.html)。在「自定义文本」中按 Enter 换行，预览实时更新。

**nuo-renderer**　[独立 Rust crate](./nuo-renderer/README.md) · [WebGPU 白板](../benchmarks/flowboard/cpui/build/index.html) · [Windows DX12 白板](../benchmarks/flowboard/cpui/build/windows.cmd)。两个平台共享场景与 WGSL 着色器，原有应用默认绘制方式保持不变。

**React CPUI**　[37 种组件和接入指南](./packages/react-cpui/README.md) · [离线 WebAssembly](./dist/react-cpui/index.html) · [Windows 原生组件库](./dist/react-cpui/gallery.cmd) · [最小 React 示例](../example/react-cpui/counter.tsx)。独立构建命令为 `npm run cpui:build`。

**浮光 · 样式和动效**　[Web](./dist/materials/index.html) · [Worker](./dist/materials/worker.html) · [Windows](./dist/materials/windows/NuoHost.exe) · [CSS 与 JSX 写法](../docs/styles-and-motion.md) · [Flutter 画面对照](../benchmarks/materials/comparison.html)

**Web Worker 模式**　用同一份应用代码比较 [Worker 双画布](./dist/whiteboard/worker.html) 与 [主线程双画布](./dist/whiteboard/index.html)。HTTP 地址可以加 `?render=worker` 或 `?render=main`。不支持 Worker 的浏览器会在业务代码启动前回退。[线程与输入处理](../docs/async-render.md) · [离线 A/B 实验](../benchmarks/async-render/build/index.html)

从 Paper 更新时，先在本目录运行 `npm ci --ignore-scripts`，把应用的导入路径改为 `@nuo/components` 和 `@nuo/runtime`，再执行 `npm run build`。已编译的 API 1 业务包可以在新宿主运行。Windows 入口为 `NuoHost.exe`。[迁移与存档说明](../TECH.md#从-paper-迁移)

测试可通过 `NUO_BROWSER` 指定浏览器路径。单独构建内核时可通过 `NUO_CORE_OUT` 指定输出目录。为兼容已有脚本，新变量未设置时仍读取 `PAPER_BROWSER` 和 `PAPER_CORE_OUT`。

多行 `Text` 默认使用 Pretext JS。[段落排版示例](./dist/typography/index.html) · [Windows 版](./dist/typography/windows/NuoHost.exe) · [共享 JSX](../example/react/typography/App.tsx) · [文字布局设计与实测](../docs/text-layout.md)

[打开场景增量实验](./dist/scene-lab.html) · [1,000 个图元的示例与像素对照](../benchmarks/flowboard/scene/README.md)。在 runtime 目录执行 `npm run scene:lab` 构建离线实验页，执行 `npm run scene:check` 对照完整快照。

[查看跨框架性能实测](../benchmarks/flowboard/SCALE.md) · [离线交互报告](../benchmarks/flowboard/results/2026-12-14-scale/report.html)

[完整技术设计](../TECH.md) · [最小应用](../example/react/counter/App.tsx) · [番茄时光](../example/react/pomodoro/App.tsx) · [双画布](../example/react/whiteboard/App.tsx)

**[流程白板](./dist/flowboard/index.html)**　直接拖动卡片，已有连线会跟随。从边缘圆点拖到另一张卡片上松开即可建立连线。松在空白处或按 Esc 取消。撤销可退回最近 50 次操作，复位恢复初始示例。当前画布只保存在本次运行中。[Windows 版](./dist/flowboard/windows-x64.zip) · [页面](../example/react/flowboard/App.tsx) · [几何与手势](../example/react/flowboard/graph.ts)

项目采用 npm workspaces。内置应用位于 [example/react](../example/react/)，也可以在 `runtime/apps/` 下新建自己的应用。`packages/` 放可复用的组件、运行时、渲染器、协议、内核和宿主。`node_modules/`、`build/`、`dist/` 都是本地依赖或构建产物。

## 新建应用

在已有构建的机器上，新建 `apps/hello/App.tsx`，默认导出组件即可。

~~~tsx
import { useState } from 'react'
import { Window, Column, Button, Text } from '@nuo/components'

export default function Hello() {
  const [count, setCount] = useState(0)
  return (
    <Window title="你好" background="#F0F4EC">
      <Column flex={1} gap={18} align="center" justify="center">
        <Text fontSize={40} weight={700}>点击了 {count} 次</Text>
        <Button background="#155C53" color="#FFFFFF" radius={12}
                onPress={() => setCount(n => n + 1)}>加一</Button>
      </Column>
    </Window>
  )
}
~~~

在本目录运行 `npm run app -- hello`。已有宿主时不会调用 Rust、Zig 或 .NET。可直接打开 `dist/hello/index.html` 和 `dist/hello/windows/NuoHost.exe`。原生程序要保留所在目录内的全部依赖。修改 TSX 后重新执行同一条命令并重开应用。

`app.json` 和 `assets/` 均可选。清单支持 `id`（与目录名相同）、`title`、`width`、`height`、`minWidth`、`minHeight`、`icon`、`storageKey`、`webStorageKey`。图片路径相对于应用的 `assets/`，例如 `<Image src="mark.png" width={36} height={36} />`。业务包从宿主导入 React、JSX runtime、`@nuo/components` 和 `@nuo/runtime`，无需另装一份 React。只使用两个 JS 引擎都支持的语言能力。应用代码不要调用 DOM、V8 或 Windows 专用 API。

## 编译

从源码开始，在 Windows x64 上使用 Node 24.9 或更新版本，Rust 稳定版（含 wasm32-unknown-unknown 和 x86_64-pc-windows-msvc 目标）、Zig 0.14.1 和 .NET 10 SDK。首次安装依赖需联网。测试还需要 Edge 和可用的桌面会话。

~~~powershell
# 从仓库根目录开始
Set-Location .\runtime
npm ci --ignore-scripts
# 如已配置本地工具链，跳过系统 Rust 的安装步骤
if (!(Test-Path build/cpui-tools/cargo/bin/rustc.exe)) {
  rustup target add wasm32-unknown-unknown x86_64-pc-windows-msvc
}
# 已安装 Zig 0.14.1 时跳过下一行，可用环境变量 ZIG 指向 zig.exe
py -3 -m pip install --only-binary=:all: --no-deps --target build/compiler ziglang==0.14.1
npm run build
npm run verify
npm run package
node tests/unified/release.mjs
~~~

如需指定 .NET 10 SDK，设置 `NATIVEUI_DOTNET` 为 `dotnet.exe` 的完整路径。没有可用 SDK 时，[构建器](./packages/platform-windows/build.mjs)会使用临时缓存的便携版并检查下载摘要。无需替换全局 SDK。非 Windows 机器可单独构建 Web，需可用的 Rust、Zig 和 Node。

| 命令 | 用途 |
| --- | --- |
| `npm run build:hosts` | 只准备通用宿主与两种内核产物 |
| `npm run test:layout` | 在 Windows 下比较 [nuo-layout](./nuo-renderer/layout/README.md) 与迁移前 C++ 的 Wasm 和 DLL 输出 |
| `npm run build` | 重新编译框架并扫描所有含 `App.tsx` 的应用 |
| `npm run build:web -- pomodoro` | 仅输出计时器 Web 版本 |
| `npm run build:windows -- whiteboard` | 仅输出白板 Windows 版本 |
| `npm run flowboard` | 构建交互流程白板，`npm run flowboard:start` 本机预览 |
| `npm run typography` | 构建段落示例，`npm run typography:start` 本机预览 |
| `npm run materials` | 构建毛玻璃示例，`npm run materials:start` 本机预览 |
| `npm run test:materials` | 比较两种 Web 入口的画布像素、滤镜回退、工具条动画、命中和小屏滚动 |
| `npm run typography:sweep` | 比较两端默认 Pretext 的 846 个断行样本，追加 `-- --ptx1` 可复测旧引擎 |
| `npm run app -- counter` | 只重打业务包，缺少宿主时才构建所需宿主 |
| `npm run bundle` | 复用已有宿主重打全部应用，修改框架后应使用完整构建 |
| `npm start -- pomodoro` | 只在本机提供 HTTP 预览，缺省端口 4173，可通过 PORT 修改 |
| `npm run async:demo` | 生成 `../benchmarks/async-render/build/index.html`，对照长任务期间的页面响应 |
| `npm run test:worker` | 运行五个示例的 HTTP 和离线 Worker 验收、启动回退以及位图故障恢复测试 |
| `npm test` | 核心、协议、React 与计时模型测试 |
| `npm run verify` | 类型检查、上述测试、Windows、Web、宿主哈希及同尺寸布局对照 |
| `npm run test:alarm` | 独立实际计时 60 秒，浏览器静音采样 Web Audio |
| `npm run package -- pomodoro` | 为已构建的应用输出并校验 ZIP。省略应用名则打包所有应用 |

每个 `dist/<名称>/` 内有 `windows/`、`web/`、离线 `index.html` 和 `worker.html`。打包后有 `windows-x64.zip`、包含两种入口的 `web.zip`、仅含业务文件的 `application.zip` 和 `SHA256SUMS.txt`。要测试换包，在宿主副本中解压并替换 `app.js`、`app.json` 和应用资源后重新启动。Windows 包为未签名的自包含程序。不要加载不可信的 JS。

## 组件与布局

- 常规控件支持旧属性、`style` 对象和 `.nuo.css` 类。数组靠后项覆盖前项，显式属性优先。用 `material="frosted"` 为普通控件增加背景玻璃。用 `motion` 或 `transition` 给位移和透明度添加动画。[支持的属性](../docs/styles-and-motion.md)
- 在 `SceneView` 的图元之间插入 `BackdropFilter`，可以只模糊已画好的背景，随后绘制清晰的前景。玻璃不加入几何命中。参见[场景例子](../example/react/materials/App.tsx)和[样式表](../example/react/materials/panel.nuo.css)。

- `Window` 是唯一根，默认按列排列并拉伸子元素的横向自动尺寸。`Row`、`Column` 和 `Stack` 分别横排、纵排和叠放。`absolute` 元素的 `left/top` 相对父外框。
- `padding` 接受单值、上下/左右二元组、上右下左四元组。`flex` 分配主轴剩余空间。若要多个元素严格等分，先把主轴宽或高设为零再用相同的 `flex`。`align`、`justify` 支持居中及末端对齐，另有交叉轴 `stretch` 和主轴 `space-between`。
- `Text`、`Button`、`TextInput`、`TextArea`、`Image` 是叶子节点。普通文字沿用单行测量。为 Text 指定 `wrap`、`lineHeight`、`maxLines`、`overflow`、两端对齐或显式换行即可使用原版 Pretext JS。仅在需要旧断行规则时传入 `textEngine="ptx1"`。示例见[排版指南](../docs/text-layout.md)。颜色写 `#RRGGBB` 或 `#RRGGBBAA`。
- `SceneView` 的图元用 `Rect` 声明，ID 在视图中唯一，交互节点同时提供 `label` 和 `onPress`。命中、版本及撤销规则见 [RSC2](../docs/scene-protocol.md)。`useViewport()` 提供视口，`useServices()` 提供本地存储、时钟、声音和唤醒事件。
- `DragArea` 默认以同一个 token 发出按下、移动、抬起或取消事件，坐标相对视口内容原点。`Path` 的路径相对自身左上角，用于连接线和图标，不拦截指针。
- 要让 Core 处理移动预览，在绝对定位的 `Stack` 上设置唯一的 `dragLayer`，在其内部的 `DragArea.preview` 指定相同的 `layer` 和父容器内的移动范围。带连线的图还需要 `preview.routing` 和层外的 `Path.connection`。预览生效时不会派发业务层 move，必须用 up 的坐标结算，保留 move 处理以支持降级。[完整示例](../example/react/flowboard/App.tsx) · [实现与实测](../TECH.md#卡片移动为什么可以跳过-react-和布局)
- Web 启动时加载 `scene.wasm`。首个 `SceneView` 才请求 CanvasKit 脚本与 Wasm，并发视图共享一次加载。静态部署仍须保留这两个文件。离线单文件版仍内嵌资源以支持后续挂载。只改 Web 时，可用 `powershell.exe -NoProfile -File scripts/package.ps1 -WebOnly` 更新 Web ZIP、应用包和摘要，保留已有 Windows ZIP。
- 当前 Windows 与 Web 使用同一份页面和业务脚本。两个宿主仍需分别构建。布局器使用 Rust 实现 PUI1 约束规则，尚不提供完整浏览器排版。

