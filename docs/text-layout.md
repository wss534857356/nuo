# Paper 的文字排版

[长文本复测](../benchmarks/typography/books/README.md)覆盖 535 万字符。原有 846 组样本中的一致性未覆盖所有字体度量边界。在 320 px 的莎士比亚原行测试里，1,863 块中有 3 块的 PTX1 分行在 Web 与 Windows 上不同。[定位到具体行](../benchmarks/typography/books/results/replay.json)

**后续实验**　[对照页](../benchmarks/typography/index.html)可切换 81 px、网址、软连字符和自定义文本，比较当前 PTX1、Pretext 1.0.0 JS 与其数值断行移植版。[Web 与 Windows 基准](../benchmarks/typography/README.md)分别统计了计行和输出逐行文字的成本。实验项目单独安装 Pretext，正式运行时继续使用 PTX1。

[打开 Web 示例](../runtime/dist/typography/index.html) · [打开 Windows 示例](../runtime/dist/typography/windows/PaperHost.exe) · [下载 Windows 包](../runtime/dist/typography/windows-x64.zip) · [共享 JSX](../runtime/apps/typography/App.tsx)

在示例里点「窄栏」，正文高度会随着行数变化，下方的短横线和对照卡片会一起移动。点「两端」查看字间距，打开「最多显示两行」查看省略效果。也可以输入一段自己的文字。

![Windows 原生的窄栏和两端对齐](./typography-windows.png)

## 应用接口

~~~tsx
<Text wrap fontSize={16} lineHeight={24}
      maxLines={3} overflow="ellipsis" textAlign="justify">
  清晨 06:45，潮水刚退。沿着海边的木栈道往北走，白鹭从礁石背后飞起。
</Text>
~~~

| 属性 | 行为 |
| --- | --- |
| `wrap` | 启用宽度约束下的自动换行。显式设为 false 时仍保留手工换行。 |
| `lineHeight` | 每行的逻辑高度，默认向上取整至字号的 1.3 倍。 |
| `maxLines` | 正整数，省略时由段落自行展开。 |
| `overflow` | 默认 `clip`。选择 `ellipsis` 时，为完整的省略号预留宽度，实际高度限制也参与计算。 |
| `textAlign` | 支持 `left`、`center`、`right` 和 `justify`。两端对齐只展开自动换行的非末行。 |

指定上述前三个属性之一、指定 overflow、选择两端对齐或包含换行符时，Text 进入段落模式。普通单行标签沿用现有测量。TextInput 仍由原生输入框处理光标、选区、组合输入和输入法。屏幕阅读器可以访问截断前的完整文本。

## 从 Pretext 借鉴了什么

阅读了 Pretext 的 [layout.ts](https://github.com/chenglou/pretext/blob/main/src/layout.ts)、[analysis.ts](https://github.com/chenglou/pretext/blob/main/src/analysis.ts)、[measurement.ts](https://github.com/chenglou/pretext/blob/main/src/measurement.ts) 和 [line-break.ts](https://github.com/chenglou/pretext/blob/main/src/line-break.ts)。它的 [公开接口](https://github.com/chenglou/pretext) 将文字准备与给定宽度的排版分开。Paper 没有引入这个 npm 包，分别为浏览器和 ClearScript 宿主实现了测量适配，断行使用独立的 C++ 实现。

| 源码中的思路 | Paper 如何处理 |
| --- | --- |
| 预处理空白和断点 | 共享 JS 归一化换行，将连续空格和制表符合并为一个空格。宿主提供扩展字素簇。共享层为标点、东亚文字、空白、连字符和斜线标记断点。 |
| 分段测量与缓存 | 每段先去重，再一次批量测量词组、组成词组的字素和省略号。正常词宽使用整词测量值，超长词内部以单字素宽度按比例近似。 |
| 热路径使用数值做行适配 | PTX1 向 Core 传入宽度、字素度量和断点标志。Core 返回每行的字素范围、横向偏移、对齐间距及省略状态。 |
| 针对浏览器引擎的特殊补偿 | 首版只处理可复现的微小度量误差。未移植针对不同浏览器的全部 CSS、语言和连字特例。 |

[Unicode UAX #14](https://www.unicode.org/reports/tr14/) 区分允许换行的位置与可用宽度下的具体选行。Paper 同样把这两项职责分开。当前实现覆盖常见中文、英文和 emoji 的左到右混排场景，使用有限的标点策略。尚未实现完整 UAX #14、双向文字、自动断词、富文本或统一字体整形。不同机器的字体回退、复杂连字和 Unicode 数据版本可能影响结果。

## 一次宽度变化的路径

1. [准备和缓存](../runtime/packages/renderer/paragraph.ts)按宿主隔离，以归一化文字、字号和字重为键。每个宿主最多保留 128 段，缓存键累计不超过 65,536 个 UTF-16 码元。每段保留最近计算的 4 份排版结果。改色或移动不改变度量。浏览器字体加载、字体族变化以及 Windows DPI 变化会使测量缓存失效。
2. [PUI1](../runtime/packages/core/layout.cpp) 将段落视为可收窄的叶子节点。Row 内优先保留固定控件与最小宽度，剩余空间按可收窄容量分配。显式宽度继续受应用控制。
3. [渲染器](../runtime/packages/renderer/layout.ts) 用分配宽度减去左右内边距，把已有度量交给 [PTX1 编解码器](../runtime/packages/protocol/text.ts) 和 [C++ 断行器](../runtime/packages/core/text.cpp)。宽度首次出现时仍会传输数值表。缓存命中时可复用整个段落。PTX1 每段最多 16,384 个字素簇，[二进制字段](../runtime/packages/core/README.md#ptx1-段落断行)。
4. 自动高度若发生变化，渲染器将行数乘以行高回填，额外执行一次 PUI1。横向分配独立于高度，所以无须反复迭代。若 flex、固定高度或 maxHeight 限制了最终可见区域，再按实际高度决定截断位置。
5. [Web](../runtime/packages/platform-web/widgets.ts) 定位每行的 span，[WPF](../runtime/packages/platform-windows/ParagraphView.cs) 以 FormattedText 显式绘制各行。正常行保留整行绘制，仅在需要拉开间距时切成多个片段。

## 为什么是 81 个逻辑像素

同一台 Windows 电脑上，字号 16、字重 400、行高 21 时，Edge 计算的 `75% · React` 宽度为 81，WPF 约为 81.00333。原生自动换行曾让这段话分别占三行和四行。PTX1 给正宽度保留固定 1/64 逻辑像素的容差，不随栏宽增大。零宽度保持严格比较。两端在本次测试中均得到以下三行。

~~~text
项目进度
75% · React
19.3.1
~~~

[本次结果](./text-sweep.json)覆盖 6 条文本和 80 到 220 的每个整数宽度。脚本把同一份测试应用分别交给 Edge 和 Windows，读取 DOM 行文本与 WPF 绘制记录。846 组分行全部相同，Windows 共进行了 6 次段落批量测量。每批会测量多个词和字素。这个对照检验了每行包含的字符。两端的像素、字形和 emoji 颜色仍由系统字体及绘制引擎决定。

[示例验收](../runtime/tests/unified/parity.mjs)另对照 8 个交互状态中的 3 个段落，覆盖窄栏、两端对齐、截断、编辑与手机宽度。[缓存与边界测试](../runtime/tests/unified/paragraph.test.ts)校验重复改宽、换色、加载新字体、空行、组合字符、超长单词及高度限制。

## 本机复跑

按[开发指南](../runtime/README.md)准备构建环境。在 Windows 上从项目根目录执行。

~~~powershell
Set-Location runtime
npm.cmd run typography
npm.cmd run typography:sweep
~~~

[逐宽度对照脚本](../runtime/tests/unified/text-sweep.mjs)使用临时宿主副本，结果写到 `runtime/build/unified/text-sweep/results.json`。直接双击 `runtime/dist/typography/index.html` 可离线使用。要跑全部应用的验收，先执行 `npm.cmd run build`，再执行 `npm.cmd run verify`。
