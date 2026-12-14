# Nuo 文本排版对照

[莎士比亚全集压力测试](./books/README.md) · [离线阅读器](../../runtime/dist/shakespeare.html)。使用同一套三引擎适配器比较首排、改宽和跳读，另测原版 Pretext 一次准备 535 万字符的内存与耗时。

[打开离线实验室](./index.html) · [可直接导入的浏览器模块](./artifacts/pretext.mjs) · [C++ 移植源码](./port/pretext.cpp) · [Wasm](./artifacts/pretext.wasm) · [Windows x64 DLL](./artifacts/pretext.dll) · [指标和范围](./results/summary.json)

在实验室选择「81 px 版本号」可复现原来的边界条件。切换到「网址断行」能看到 PTX1 与 Pretext 的差异，选择「软连字符」可观察 C 回退到 JS。预览使用真实引擎。下方性能表来自固定样本，调整控件只影响上方预览。

**采用结果**　Nuo 的多行 Text 已默认使用原版 Pretext JS，旧断行规则可通过 `textEngine="ptx1"` 选择。Web 上需要频繁计算长文高度、可见范围或虚拟列表行数时，再评估 Wasm 计行路径。Windows 上调用一次 DLL 仍需穿过 ClearScript 和 .NET 桥，测试中的单次改宽由 JS 完成更快。下方数据来自选型阶段的隔离基准，生产适配器的截断、两端对齐和无障碍验收见[文字排版指南](../../docs/text-layout.md)。

## 三条路径

- **A · PTX1**　直接调用 [Nuo 的 paragraphFor](../../runtime/packages/renderer/paragraph.ts)，使用测量当时发布的 `scene.wasm` 或 `scene.dll`。Web 通过 Canvas 测量，Windows 用原生的 MeasureRuns 批量测量。
- **B · Pretext JS**　使用锁定的 [@chenglou/pretext 1.0.0](https://github.com/chenglou/pretext) 的 `prepareWithSegments` 与 `layoutWithLines`。Windows 的 [适配层](./platform.js) 给 V8 提供最小的 OffscreenCanvas 测量接口。每次缺失的宽度向同一 WPF MeasureRuns 请求，另用本地函数提供 atob。它不模拟浏览器栅格、字体探测和所有 Canvas 字段。
- **C · Pretext 移植版**　沿用 B 的分析和字体测量。用 [C++](./port/pretext.cpp) 计算换行位置、行宽及段内字素游标，同一份源码编译为 WebAssembly 与本机 DLL。段落数值表上传一次，多次改宽复用句柄。JS 仍负责将行范围还原为字符串。复杂规则和超出容量的输入显式回退到 B。详见[移植范围和 ABI](./port/README.md)。

## 六轮结果

2026-12-14，Windows 10.0.26300、Intel Core i7-9700K。Web 为 Edge 159 无头模式，Windows 为真实 WPF 字体测量和 ClearScript V8。每组轮换三种引擎的全部六种顺序，每种引擎每轮使用新页面或新进程。表中为每轮单位操作耗时的中位数。测试覆盖度量、断行、必要的跨语言调用和生成每行文本，单列的计行测试只返回行数。没有测量 React 更新、GPU 绘制、帧率或端到端输入延迟。

| 平台 | 操作 | PTX1 | Pretext JS | 移植版 |
|---|---|---:|---:|---:|
| Web | 首次准备，ms/段 | 0.453 | 0.336 | 0.384 |
| Web | 87 字符改宽，μs/次 | 8.47 | 4.81 | 5.00 |
| Web | 3,696 字符改宽，μs/次 | 115.10 | 85.42 | 85.94 |
| Web | 64 段改宽，ms/批 | 0.504 | 0.283 | 0.288 |
| Web | 同宽缓存，μs/次 | 0.294 | 0.281 | 0.294 |
| Web | 长文只算行数，μs/次 | — | 9.83 | 3.58 |
| Windows | 首次准备，ms/段 | 5.918 | 1.819 | 1.864 |
| Windows | 87 字符改宽，μs/次 | 72.08 | 4.57 | 74.98 |
| Windows | 3,696 字符改宽，μs/次 | 295.90 | 74.17 | 147.86 |
| Windows | 64 段改宽，ms/批 | 4.507 | 0.265 | 4.860 |
| Windows | 同宽缓存，μs/次 | 0.448 | 0.403 | 0.359 |
| Windows | 长文只算行数，μs/次 | — | 10.72 | 39.92 |

Web 长文计行的中位耗时降低约 64%。需要每行文字时，JS 的六轮范围为 81.25–90.63 μs，Wasm 为 81.25–89.58 μs。两者范围重叠，无法从这个实验认定移植版更快。原版计行使用专用循环，移植版仍生成数值范围，但省去 JS 字符串还原和 Windows 返回数组的复制。

[测试负载](./suite.js)先用独立文本热身，计时前清理段落缓存。首次准备包含 32 个不同段落，文本有较多相同词组，允许底层复用测量值。Windows 的 A 为这批段落发起 32 次测宽、32 次字素切分，B 和 C 各发起 210 次单项测宽。宽度变化的测试均预先准备段落，混排改宽 1,600 次、长文 96 次、批量 12 次、同宽命中 18,000 次、只算行数 600 次。计时用例中 C 的回退次数为零。这里没有单独隔离桥接开销，无法把整个时间差归于某一项成本。

富文本另用 Pretext 的 rich-inline 处理 48 个文字片段或行内对象。160 次改宽中每次生成行片段的中位耗时为 Web 22.81 μs、Windows 24.91 μs。A 与 C 没有对应的原生富文本实现，未计入三方比较。

## 一致性与资源

- 每端共 965 组。846 组基础文本覆盖 6 条输入和 80 到 220 的所有整数宽度。80 组压力样本覆盖网址、标点、emoji、连字符、空行和极窄宽度，另有 39 组行数截断。B 和 C 在实验室按硬换行拆段、去掉行尾空格，并用同一层省略处理。A 使用 Nuo 的截断策略。
- 两端各有 **957 组实际使用移植代码**，逐行文案、截断标记与原版一致，宽度差小于 0.000001 逻辑像素。其余 8 组软连字符回退。A 与 B 在 846 组基础样本全部一致，扩展后为 943/965。差异包含网址、不可断空格、零宽断点、软连字符和省略策略。没有将差异默认记为错误。
- [独立游标校验](./results/port-parity.json)还比较了未经实验室格式化的原始游标和文本。浏览器通过 1,209 组，Wasm 与 DLL 各通过 1,238 组度量回放。
- 每次预热后强制 GC，缓存 96 段、每段 4 种宽度，再强制 GC。三次独立运行的 JS 堆增量中位数依 A / B / C 顺序为 Web 629 / 821 / 880 KiB，Windows 904 / 1,206 / 1,347 KiB。Wasm 线性内存、外部缓冲和原生分配要单独看。移植版 Wasm 文件为 2,491 字节，初始线性地址空间约 12.69 MiB，含 8 MiB 的段落缓存区。地址空间与实际常驻内存不同。
- [Web 计时及内存原始数据](./results/web.json) · [Windows 原始数据](./results/windows.json) · [Web 逐行输出](./results/web-cases.json.gz) · [Windows 逐行输出](./results/windows-cases.json.gz) · [原始预检](./results/native-preflight.json) · [原始离线验收](./results/offline.json)

## 直接使用移植版

[pretext.mjs](./artifacts/pretext.mjs) 内含 Wasm、上游准备和文本还原代码以及[许可声明](./port/LICENSE.pretext)，无需另外获取 Wasm。浏览器项目中可直接导入。模块依赖 Canvas 2D 字体测量，字体加载完成后准备文本。普通文本返回 `wasm`，不支持的路径返回 `js`。这个接口保留 Pretext 的原始行文本，包括可能的行尾空格。

~~~js
import { createPretextWasm } from './artifacts/pretext.mjs'

const engine = createPretextWasm()
const font = '400 16px "Segoe UI", "Microsoft YaHei UI", sans-serif'
const text = '项目进度 75% · React 19.3.1'
await document.fonts.load(font, text)
const p = engine.prepare(text, font)
console.log(p.engine, p.layout(81, 21))
console.log(p.layoutWithLines(160, 21).lines)
p.dispose()
engine.dispose()
~~~

字体发生变化时先调用 `engine.clearCache()`，再重新准备段落。已创建的句柄保留原度量。实验室的行数上限与省略号属于 [Nuo 适配层](./engines.js)。原始 Wasm 与 DLL 只接受已准备的数值表，不能直接传一段字符串得到完整排版结果。

## 复跑

只刷新已记录的报告时，在本目录运行 `npm.cmd run report` 和 `npm.cmd run check`。生成脚本从现有离线页中读取当时的测试套件和两份 Wasm，逐一核对原始记录中的 SHA-256。重新测量后，若页面中的版本不匹配，则改用通过同样核验的新构建。最新页面验收写入 `build/offline.json`。

更名后继续保留测试语料里的旧名称、历史宿主文件名和校验值，以免改变字宽、断行或原始记录。当前 Windows 测量程序名为 `NuoHost.exe`。指定浏览器可设置 `NUO_BROWSER`，也兼容旧环境变量 `PAPER_BROWSER`。

先按 [Nuo 开发指南](../../runtime/README.md) 准备 Node 24、Zig、.NET 和 Edge。Windows x64 上从项目根目录运行。性能测试期间尽量避免其他重负载。下列命令会更新本目录的构建产物和结果。

~~~powershell
Set-Location runtime
npm.cmd ci
npm.cmd run typography
Set-Location ..\benchmarks\typography
npm.cmd ci
npm.cmd run build
npm.cmd run parity
npm.cmd run bench
npm.cmd run report
npm.cmd run check
~~~

Windows 仪器化版本从生产源码复制到本目录的 build 下，独立发布。数据摘要会验证两个平台的测量版本和压缩记录哈希。升级 Pretext 时需要重新校验内部准备字段、断行语义、兼容层和许可证。
