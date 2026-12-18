# nuo-layout

PUI1 布局由这个独立 Rust crate 计算。它使用 `no_std`，不分配堆内存，不递归，也不依赖绘制后端。可以只依赖 `nuo-layout`，或通过 `nuo_renderer::layout` 使用同一份 API。协议字段见[共享内核](../../packages/core/README.md)。

## 一次提交

[React 渲染器](../../packages/renderer/layout.ts)把预先测量的文字尺寸和布局约束编码成 PUI1。Rust 校验各节点和父级，按反向顺序建立子节点链并计算自然尺寸，再按照父节点优先的顺序分配空间。内部计算使用 f64，输出为每节点 4 个小端 f32，依次表示 x、y、宽和高。段落若因可用宽度改变而改变高度，宿主再提交一次布局。Pretext 仍负责默认分行。

`Layout::compute(input, output)` 返回写入的字节数。错误码依次为 1 数据帧、2 样式、3 树结构、4 容量。错误不会改变上一次有效输出。默认上限 4,096 个节点，深度 128 层。独立压测启用 `large` 扩展到 16,384 个节点。工作区是固定长度数组，建议静态初始化并复用，避免在小栈上创建副本。

~~~rust
use nuo_layout::{Layout, Error};
use std::sync::Mutex;

static SOLVER: Mutex<Layout> = Mutex::new(Layout::new());
fn layout(packet: &[u8], boxes: &mut [u8]) -> Result<usize, Error> {
    SOLVER.lock().unwrap().compute(packet, boxes)
}
~~~

## 平台集成

[构建脚本](../../packages/core/rust-layout.mjs)用 rustc 编译同一 crate 和[薄封装](../../packages/core/layout-ffi.rs)，将静态库交给 Zig 与场景、拖动和 PTX1 的 C++ 对象一起链接。宿主继续调用 `pui_input`、`pui_output` 和 `pui_layout`，每个模块按顺序使用同一组缓冲区。原生 Windows 宿主加载 `scene.dll`，浏览器和 wgpu 白板的 Node 宿主加载 `scene.wasm`。不需要额外的布局进程或运行时下载。

## 回归验证

从仓库根目录运行。常规构建需要 Rust 2024 edition、wasm32-unknown-unknown 目标和 Zig，Windows DLL 使用 x86_64-pc-windows-msvc 目标。该 crate 不需要单独拉取第三方依赖。

~~~powershell
cargo test --manifest-path runtime/nuo-renderer/Cargo.toml -p nuo-layout --locked
cargo test --manifest-path runtime/nuo-renderer/Cargo.toml -p nuo-layout --features large --locked
node runtime/packages/core/build.mjs
node runtime/packages/core/layout-parity.mjs
node benchmarks/flowboard/core/build.mjs
node benchmarks/flowboard/core/check-layout.mjs
~~~

[差分测试](../../packages/core/layout-parity.mjs)在 Windows 对照原 C++、新 Rust 的 Wasm 和 DLL 四份构建。默认读取 `runtime/build/layout-before`。若没有基线，会从 Git 提交 `46a0236` 提取旧内核及构建脚本，在忽略的输出目录重新编译。浅克隆也可以用 `--before <目录>` 指向原有的两个二进制文件。运行结果写入 `runtime/build/layout-parity.json`。

[本次报告](./parity.json)包含 1,036 个有效输入、91,016 个布局框和 658 个无效输入。新旧实现的所有输出字节与错误码一致。对错误输入共检查了 2,632 次完整输出缓冲区，确认先前结果得到保留。
