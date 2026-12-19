# Nuo

Nuo 是一个跨端 UI 实验。它让 Windows 和浏览器共用一套界面逻辑，从处理输入到绘制像素，都可以用 Rust 完成。

[在线试试万卡白板](https://wss534857356.github.io/nuo/) · [观看 20 秒演示](https://wss534857356.github.io/nuo/video/) · [浏览全部示例](./example/)

## 拖动一张卡片时，发生了什么？

1. **接收输入**。窗口或浏览器把指针位置换算到画布坐标。白板根据这个位置找到卡片，更新它的位置和相连的线。
2. **描述画面**。界面把可见内容写成一组绘制指令，描述矩形、线条、文字和图片。渲染器可以复用已经生成的字形和图片。
3. **更新像素**。Studio 比较前后两帧的绘制指令，把卡片原来和现在覆盖的范围一起交给 GPU 重绘。这样旧位置会被擦干净，其余区域可以沿用上一帧。

## 为什么同一份界面能跨端？

同一份 Rust 源码可以编译成 Windows 本机程序，也可以编译成供浏览器运行的 WebAssembly。两端共用状态、布局和绘制逻辑。窗口、输入法、剪贴板等能力由各自的宿主提供。

[Studio](./runtime/nuo-renderer/studio/) 直接用 Rust 编写应用。仓库也保留了 [React 路线](./example/react/)，可以用 JSX 和 Hooks 描述界面，再由自定义渲染器生成场景。

[白板](./example/board/) · [富文本](./example/document/) · [信息流](./example/feed/) · [短视频](./example/short-video/)
