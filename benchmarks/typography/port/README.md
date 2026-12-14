# Pretext 1.0.0 简单断行路径的 C++ 移植

[pretext.cpp](./pretext.cpp) 移植了 `@chenglou/pretext@1.0.0` 的 `dist/line-break.js` 中两个部分，分别是 `stepPreparedSimpleLineGeometry` 和 `walkPreparedLinesRaw` 在 `simpleLineWalkFastPath` 为真时的循环。同一份 C++ 分别编译为无宿主导入的 Wasm 和 Windows x64 DLL。

**范围**　原版 JS 的 `prepareWithSegments` 负责分词、字体测量及行首行尾调整量。C++ 按可用宽度计算每一行的宽度与起止游标。JS 通过原版 `materializeLineRange` 生成文本，保留空白、零宽断点、字素簇和原始游标行为。收集性能数据时，应将准备、上传、断行和文本物化分别解释。

## 使用

~~~js
import { prepareWithSegments, layoutWithLines } from '@chenglou/pretext'
import { compileLines, resetBridge } from './port/index.js'

const prepared = prepareWithSegments(text, font)
const walk = compileLines(prepared, bridge)
const lines = walk ? walk(width) : layoutWithLines(prepared, width, 21).lines
const count = walk?.count(width)
walk?.dispose()
// 页面或实例退出时再统一释放仍由模块持有的槽位。
resetBridge(bridge)
~~~

- 浏览器传入 `WebAssembly.Instance.exports`。ClearScript 传入 `globalThis.native`，不会在该环境构造 Wasm 实例。
- 只处理单个简单文本块的普通文本、可折叠空格和零宽断点。复杂断行、软连字符、带字距的文本、需要保留的换行或制表符、富文本对象、缺少 segments 或超限的准备结果会返回 `null`，调用方显式使用原版。若调用方将换行拆成多个独立段落，应另行说明该预处理。
- `walk.count(width)` 运行同一份几何算法并写出行范围，跳过 JS 文本物化。Windows 实现 `PretextCount` 时还可省去结果拷贝。原版 `layout()` 另有专门计数循环，因此两者的内部工作量有差别。
- 依赖了固定版本的内部准备字段和 `getEngineProfile().lineFitEpsilon`。导入位置为本目录上级的已安装包，升级时应重新核对源码及下方测试。

## 接口与缓存

数字采用小端字节序，宽度、调整量和逐字素前进量均为双精度。每实例一次处理一个调用。

| C 入口 | 行为 |
| --- | --- |
| `pt_input()` | 输入缓冲上限 1,835,032 字节 |
| `pt_prepare(length)` | 校验后复制到 8 MiB 环形区，返回非零 u32 句柄，失败为 0 |
| `pt_walk(handle, width)` | 返回行数，−1 表示句柄失效，−2 表示越过结果容量 |
| `pt_output()` | 最多 81,920 条行记录。下次 walk 会覆盖结果 |
| `pt_release(handle)`、`pt_reset()` | 释放指定句柄或重置该实例全部句柄 |

输入含 24 字节头，字段为 `PTB1`、段数 S、前进量数 G、是否有溢出行尾修剪量（均为 u32）及 f64 的容差。上限为 S ≤ 16,384，G ≤ 65,536。随后每段 48 字节，依次存四个 u32（种类、前进量起始索引、长度、保留零）与四个 f64（段宽、行首增量、行尾修剪量、溢出行尾修剪量）。最后每个前进量占 16 字节，存前进量与其行首增量。每条输出占 24 字节，依次为 f64 行宽与四个 u32 游标字段（起始段、段内字素、结束段、段内字素）。

最多保留 128 个句柄。大段落可能先触发字节容量淘汰。每个 JS 闭包保留一次编码的准备数据，失效时自动上传一次并重试。句柄单调分配，重置时不复用旧值，迟到的释放不会误删新条目。显式释放后若再次调用同一个闭包也会重新上传。调用方仍须在页面退出时解除对闭包与原始文本的引用。

## 验证

在 `benchmarks/typography` 执行。需要已安装的固定 npm 包、仓库 runtime 的 Playwright 和 Koffi、Edge 以及 Zig 0.14.1。可用 `ZIG` 和 `NUO_BROWSER` 分别指定编译器与浏览器。仍支持旧环境变量 `PAPER_BROWSER`。

~~~sh
node port/build.mjs
node port/parity.mjs
~~~

产物及 `parity.json` 位于 `build/port/`。两条命令都可追加 `--web` 跳过 DLL。测试用真实浏览器准备数据，对照未修改的 npm 包，逐项校验行数、文本、双精度宽度和游标。另用相同浏览器度量独立回放 Wasm 与 DLL，测试超限、缓存淘汰及重置。DLL 回放使用 Koffi，与 Windows 宿主自身的字体测量验收分开。

## 归属

移植依据 [Pretext](https://github.com/chenglou/pretext) 的 npm 1.0.0 版。Copyright (c) 2026 Pretext contributors。采用 MIT 许可。[LICENSE.pretext](./LICENSE.pretext) 是 npm 包内许可证和第三方声明的完整副本，构建时校验其内容。
