# Nuo 文字排版 · Pretext JS

**Web 与 Windows 的多行 `Text` 默认使用 `@chenglou/pretext@1.0.0`。** [共享渲染器](../runtime/packages/renderer/pretext.ts)直接使用上游包的公开接口。应用不需要安装依赖，也无需给现有段落增加属性。

[共享 JSX](../example/react/typography/App.tsx) · [构建与复跑](#复跑) · [三引擎对照](../benchmarks/typography/index.html)

构建示例后，从 `runtime/dist/typography/` 打开 Web 单文件 `index.html` 或 Windows 应用 `windows/NuoHost.exe`。

点「窄栏」，正文高度和下方控件的位置会跟着变化。点「两端」查看字间距，开启「最多显示两行」查看省略效果。也可以输入自己的文字。

![Windows 原生的窄栏和两端对齐](./typography-windows.png)

## 应用接口

~~~tsx
import { Text } from '@nuo/components'

<Text wrap fontSize={16} lineHeight={24}
      maxLines={3} overflow="ellipsis" textAlign="justify">
  清晨 06:45，潮水刚退。沿着海边的木栈道往北走，白鹭从礁石背后飞起。
</Text>
~~~

| 属性 | 行为 |
| --- | --- |
| `textEngine` | 默认为 `"pretext"`。要复用原来的 C++ 规则，可在单个 Text 上指定 `"ptx1"`。 |
| `wrap` | 允许按容器宽度自动换行。显式设为 false 时仍保留手动换行。 |
| `lineHeight` | 每行的逻辑高度，默认向上取整至字号的 1.3 倍。 |
| `maxLines` | 正整数，省略时由段落自行展开。 |
| `overflow` | 默认 `clip`。选择 `ellipsis` 时为完整省略号预留宽度，实际高度限制也参与计算。 |
| `textAlign` | 支持 `left`、`center`、`right` 和 `justify`。两端对齐只展开有可分配间隔的非末尾软换行。 |

指定 `wrap`、`lineHeight`、`maxLines`、`overflow`、`textEngine`，使用两端对齐或包含换行符时进入段落模式。普通单行标签和按钮沿用宿主测量。TextInput 继续由平台输入框负责光标、选区与输入法。截断仅影响展示，无障碍名称保留原文或调用方指定的 label。

## 从 JSX 到像素

1. [共享段落缓存](../runtime/packages/renderer/paragraph.ts)将连续空格与制表符折叠，归一化换行符，保留显式空行与结尾换行。每个宿主的每种引擎最多缓存 128 段，缓存键累计不超过 65,536 个 UTF-16 码元，每段保留 4 个布局结果。
2. [Pretext](https://github.com/chenglou/pretext) 用 `prepareWithSegments` 分析文本并取得度量。Web 使用浏览器的 Canvas 2D，Windows 用 [esbuild 注入的测量适配器](../runtime/packages/platform-windows/pretext-env.ts)调用 WPF。适配器只提供 Pretext 所需的测量与解码能力，不向应用注册全局 Canvas。依赖随两个宿主的 `host.js` 一起分发，许可随包保存。
3. `measureNaturalWidth` 提供自然宽度。[PUI1](../runtime/nuo-renderer/layout/src/lib.rs) 按父容器、内边距、最小和最大尺寸分配实际宽度。共享渲染器用 `layoutNextLineRange` 依次取行，传递完整的段号和字素游标，再由 `materializeLineRange` 生成可见文字。行数受限时只多读取一个行范围来判断是否截断。
4. Nuo 去掉断行处悬挂的普通空格，保留不换行空格。省略时在字素边界裁剪并测量带省略号的前缀。两端对齐沿用 Pretext 的分段边界，避免把连字和标点强行拆开。对于段内截断或复杂方向文字，保留整行绘制。
5. 自动高度改变时 PUI1 额外执行一次，更新父容器及其后控件。[Web](../runtime/packages/platform-web/widgets.ts) 定位各行 span，[Windows](../runtime/packages/platform-windows/ParagraphView.cs) 按行使用 FormattedText。浏览器字体加载、字体族、语言、屏幕倍率及 Windows DPI 变化都会使缓存失效。

旧引擎由 [PTX1](../runtime/packages/core/text.cpp) 在 Wasm 或 DLL 内断行，单段最多 16,384 个字素簇。[Pretext 的实验性 C++ 移植](../benchmarks/typography/port/README.md)仅用于实验。正式默认路径不加载实验版 Wasm 或 DLL。

## 为什么选择原版 JS

[三引擎对照](../benchmarks/typography/README.md)分别测量计行和生成每行文字的耗时。在本机的 [莎士比亚全书测试](../benchmarks/typography/books/README.md)中，原版 JS 在两个平台上逐块首排耗时最低。不同排版规则仍可能影响网址、软连字符、标点和截断位置。较长文档宜分块加载，避免一次产生几万行展示控件。

### 81 px 与全书回放

字号 16、字重 400、行高 21 时，Edge 报告 `75% · React` 宽度为 81，WPF 约为 81.00333。两端的默认应用均显示如下三行。

~~~text
项目进度
75% · React
19.3.1
~~~

[默认 Pretext](./pretext-sweep.json) 与 [显式 PTX1](./text-sweep.json) 分别对照 6 条文本在 80 至 220 之间的所有整数宽度。各有 846 组跨端分行匹配。Windows 的默认路径调用了 97 次字体测量、0 次 PTX1 断行。PTX1 路径批量测量 6 次，每次测多段文字。

[生产适配器回放](../benchmarks/typography/books/results/production.json)使用莎士比亚全集 1,863 块正文和 640、320 两种宽度。在 Web 与 Windows 上分别对照同一平台此前的 Pretext JS 基准，分行和行宽签名均匹配。跨平台比较时，320 px 下仍有 9 块的分行不同。[差异记录](../benchmarks/typography/books/results/replay.json)说明同一算法会受字体度量影响。两端字形、颜色、复杂连字和双向文字的视觉顺序仍可能有差别。

## 复跑

按[开发指南](../runtime/README.md)准备构建环境。在 Windows 上从项目根目录执行。

~~~powershell
Set-Location runtime
npm.cmd run typography
npm.cmd run typography:sweep
npm.cmd run typography:sweep -- --ptx1
~~~

[逐宽比较](../runtime/tests/unified/text-sweep.mjs)在独立的应用副本上运行。默认与 PTX1 结果分别保存在 `build/unified/text-sweep/` 和 `build/unified/text-sweep-ptx1/`。运行所有应用测试时，先执行 `npm.cmd run build`，再执行 `npm.cmd run verify`。
