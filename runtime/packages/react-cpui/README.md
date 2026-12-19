# React CPUI

用 React 19 和 TypeScript 写应用，由 Rust 的 [CPUI](https://github.com/DEEIX-AI/cpui) 处理布局、输入和 CPU 绘制。这里是 Nuo 工作区内的独立渲染器，包名为 `react-cpui`，尚未发布到 npm。应用可以同时生成 Windows 原生窗口和离线 WebAssembly 页面。

[离线组件库](../../dist/react-cpui/index.html) · [Windows 组件库](../../dist/react-cpui/gallery.cmd) · [专注计划源码](../../../example/react-cpui/demo.tsx) · [全部 37 种组件示例](../../../example/react-cpui/gallery.tsx)

![React CPUI 组件库在 Edge 中的实测画面](./preview.png)

## 从一个计数器开始

在 `runtime` 工作区创建一个文件，默认导出 React 组件即可。可直接运行[完整示例](../../../example/react-cpui/counter.tsx)。

```tsx
import { useState } from 'react'
import { Button, Column, Text } from 'react-cpui'

export default function Counter() {
  const [n, setN] = useState(0)
  return (
    <Column width="fill" padding={24} gap={12}>
      <Text>Count {n}</Text>
      <Button variant="primary" onClick={() => setN(x => x + 1)}>
        Add one
      </Button>
    </Column>
  )
}
```

在仓库根目录打开 PowerShell，执行以下命令。已有构建时可以直接双击对应入口。

~~~powershell
Set-Location runtime
npm.cmd run cpui:build -- --app ../example/react-cpui/counter.tsx
node dist/react-cpui-app/windows.cjs
~~~

- 自有应用写到 `dist/react-cpui-app`。每次构建会替换这里的上一个自有应用。Web 入口是 `index.html`，Windows 入口是 `start.cmd`。
- 运行 `npm.cmd run cpui:build` 生成两个内置示例到 `dist/react-cpui`。Windows 通过 `gallery.cmd` 或 `planner.cmd` 启动。也可以执行 `npm.cmd run cpui:start -- --gallery`。单独构建使用 `cpui:web` 或 `cpui:windows`。
- Windows 运行时需要 Node.js。将生成的启动脚本、`windows.cjs` 和 `react-cpui.exe` 放在一起。Rust 可执行文件从标准输入读取首个 React 提交，直接双击它会等候数据。
- Web 入口是一个内嵌 JS、Wasm 和字体的 HTML 文件，可在 Edge 离线打开。组件页分为 Controls、Inputs、Feedback、Layout。切换到 Planner 可以设置专注时长、次数和休息间隔，保存的预设只在当前规划器挂载期间保留。

## 构建环境

使用仓库的 Node 24.9+ 和 npm 依赖，首次在 `runtime` 执行 `npm.cmd ci --ignore-scripts`。Windows 使用 Rust 的 MSVC 工具链和包含 Windows SDK 的 C++ Build Tools。Web 还需要 `wasm32-unknown-unknown` 与 `native/Cargo.lock` 对应版本的 wasm-bindgen CLI。此版本测试使用 Rust 1.100.1、wasm-bindgen 0.2.130、CPUI 0.4.0。已有工具链时可直接使用。

~~~powershell
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm.cmd run cpui:build
~~~

[构建脚本](./build.mjs)也支持此工作区的局部工具链 `runtime/build/cpui-tools`。Rust 中间产物写到 `runtime/build/cpui-target`。本机局部工具链没有改动全局 PATH。

## 已接入的组件

| 类别 | JSX 组件 |
| --- | --- |
| 布局 | Column、Row、Card、Flow、Grid、Stack、Scroll、Separator、Spacer、LineBreak |
| 文本 | Text、Heading、Title、Kbd |
| 表单 | Button、Checkbox、Switch、Toggle、TextInput、Textarea、NumberInput、Slider、RangeSlider |
| 选择与导航 | RadioGroup、Segmented、Tabs、Select、Pagination、Collapsible |
| 反馈与展示 | Badge、Alert、Progress、Spinner、Skeleton、Avatar、AvatarGroup、Empty |

具体属性见 [components.tsx](./components.tsx)。容器接受 `gap`、`padding`、`width="fill"` 等布局属性。输入使用受控的 `value` 与 `onChange(value)`，按钮使用 `onClick`。选择项可以是字符串，或带有 `label` 和字符串或数字 `value` 的对象。分页从 0 开始，进度为 0 到 1。这里覆盖 [CPUI 官方目录](https://cpui.io/components/) 的一个子集，暂未接入表格、日历、菜单、对话框等复杂组件。没有实现任意 DOM 标签、CSS 样式表或 React Portal。

## 运行原理

1. [React 入口](./index.ts)复用 Nuo 的 [React reconciler](../renderer/reconciler.ts)。React 只在提交后发布已确认的控件树。节点 token 用作稳定 ID，函数留在 JS 中，跨边界仅携带回调是否存在。
2. [Rust 映射](./native/src/widgets.rs)按 ID 在 `ui.key` 中声明 CPUI 控件。CPUI 可反复调用 `App::ui`，在本地维护焦点、光标和命中区域。这条路径使用 CPUI 自己的布局与绘制，Nuo 原有 C++ Core、DOM 和 CanvasKit 路径保持独立。
3. [Windows](./node.ts) 使用 Node 和一个 [Rust 窗口进程](./native/src/main.rs)，标准输入输出传输逐行 JSON。JS 写入阻塞时只保留最新完整快照。Web 通过 [wasm-bindgen](./native/src/web.rs) 连接同一套 Rust 控件，在一个 Canvas 中绘制。网页顶部的示例切换器由 HTML 提供，画布内控件均由 CPUI 创建。
4. 控件产生的事件按批次回送。React 找到仍挂载的回调并处理状态变更。[输入同步](./native/src/lib.rs)保留尚未确认的编辑，旧提交无法覆盖刚输入的文字。受控组件拒绝输入时，JS 也会确认旧值。

本版每次提交序列化完整快照。高频拖动、大列表和跨进程吞吐量还没有基准结果。Web 属于实验目标，见 [CPUI 官方的设计说明](https://cpui.io/guides/design/)。示例使用 840 × 620 的桌面画布，每页一个 Web 事件循环。Web 内嵌的 [Inter 字体](./fonts/Inter-LICENSE.txt)来自[上游示例](https://github.com/DEEIX-AI/cpui/tree/e8edd7a956eecd9c3a9337678973c05d7eb5bd41/assets/fonts)，未内嵌完整中日韩字库。原生端使用系统字体。移动端未接入。

## 验证

先执行 `npm.cmd run cpui:build`，再在 `runtime` 下运行以下命令。

~~~powershell
npm.cmd run typecheck
npm.cmd run cpui:test
npm.cmd run cpui:test:windows
~~~

- [通用测试](./test.mjs)检查 React 的事件绑定、禁用与卸载、Rust 的 8 项测试、无网络 Edge 中的 37 种控件、打字和光标位置、滑杆、分页、预设，以及独立入口的计数器。
- [Windows 测试](./check-windows.mjs)在 Windows x64 的隔离桌面上启动真实窗口，用系统 UI Automation 调用加一及复位，校验 React 提交和客户区像素，并等待两个进程正常退出。该测试需要 Windows PowerShell。它不移动当前桌面的鼠标。
- 测试输出在 `runtime/build/react-cpui`。下图是原生窗口中专注次数增加到 5 后的截图。

![Windows 原生 CPUI 窗口](./windows.png)
