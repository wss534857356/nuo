# Nuo 文本输入与编辑器边界

[Web 试用](../runtime/dist/typography/index.html) · [Worker 试用](../runtime/dist/typography/worker.html) · [Windows 试用](../runtime/dist/typography/windows/NuoHost.exe) · [示例源码](../runtime/apps/typography/App.tsx)

## 已实现的输入能力

单行使用 `TextInput` 或它的别名 `TextField`，数字提示使用 `numeric`。多行使用 `TextArea`，也可以给 `TextInput` 传入 `multiline`。两者都是受控组件。

~~~tsx
import { useState } from 'react'
import { TextArea } from '@nuo/components'

export function Notes() {
  const [text, setText] = useState('')
  return (
    <TextArea label="便笺" value={text} onChangeText={setText}
      placeholder="可输入多段文字" width={320} height={128} />
  )
}
~~~

- [Rust 布局](../runtime/nuo-renderer/layout/README.md)给编辑框分配矩形。没有显式尺寸时，多行输入的本征尺寸为 240 × 104，单行宽度为 160、高度至少为 40。布局仍会应用内边距和父节点约束。输入框内部换行、滚动和光标由平台处理，长文本不会撑高输入框。
- [Web](../runtime/packages/platform-web/widgets.ts)使用 HTML input 和 textarea。[Windows](../runtime/packages/platform-windows/WidgetHost.cs)使用 WPF TextBox。普通回车在多行框内换行，空格保留给控件，组合输入结束后才通知 React。同值回写会保留当前编辑状态。Worker 模式的编辑控件也驻留在网页主线程。
- 对应用统一使用 LF。WPF 控件内保留 CRLF，选择位置按本地文本计算。控件的 `maxLength` 仍由平台执行，带换行的内容在长度边界可能有差异。需要精确业务限制时，在提交处统一校验。
- 段落排版示例将输入内容交给独立的只读 `Text` 预览，用 Pretext 实际分行。预览的栏宽、字体和省略号设置不会修改输入值。

[React CPUI](../runtime/packages/react-cpui/README.md) 是另一套宿主，已有自己的单行、多行、密码和只读属性。

## 200 张可编辑卡片

[Web 试用](../benchmarks/flowboard/cpui/build/index.html) · [Windows 试用](../benchmarks/flowboard/cpui/build/windows.cmd) · [编辑验收](../benchmarks/flowboard/cpui/edit-checks.json)

![只编辑当前卡片](../benchmarks/flowboard/cpui/editing.png)

白板平时只显示画布。[Rust 字形模块](../runtime/nuo-renderer/glyphs/src/lib.rs)读取[内嵌字体](../runtime/nuo-renderer/fonts/board/README.md)，按字号和字形 ID 缓存轮廓光栅化后的灰度遮罩。[白板适配器](../benchmarks/flowboard/cpui/board-text.js)复用文字测量结果和标题贴图。拖动只改变位置和路径，旧的标题资源会在完整提交时成批回收。

双击卡片后，[Web](../benchmarks/flowboard/cpui/client.js) 在画布上方临时创建一个 input，[Windows](../runtime/nuo-renderer/examples/flowboard/editor.rs) 创建一个 Win32 EDIT 子窗口。两端都按命中卡片的位置缩放并限制编辑框边界。输入、选区和输入法合成只发生在当前编辑框中。回车或失焦提交一次改名，Esc 丢弃草稿。退出编辑后销毁控件，重新使用画布渲染。

标题、位置和连线共享 [React 图数据及最近 50 次撤销记录](../runtime/apps/flowboard/graph.ts)。标题最多 80 个 UTF-16 码元，忽略空白改名，长标题在卡片中显示省略号，编辑时读取原文。Web 切换绘制后端和视口保留当前会话，刷新页面或关闭窗口会丢失改动。该功能只在 200 卡白板示例中启用。

这是单行编辑。自绘字体覆盖常用中文和拉丁文，缺失字符簇使用替代符。输入时的系统字体和提交后的字形可能稍有不同。当前未实现复杂文字塑形、彩色 emoji、富文本格式或跨会话保存。

## 富文本方案建议

富文本编辑器适合单独的可选组件。工具栏、只读视图和输入控件可以各自演进，布局器只处理它们的几何约束。以下是后续设计，尚未实现。

| 层次 | 职责 |
| --- | --- |
| React | 显示格式工具栏和选中状态，发出加粗、插入链接等命令，管理文档会话 |
| 编辑器核心 | 保存段落、文本片段及格式标记，定义文档版本、编辑操作、选区和撤销重做历史 |
| 平台宿主 | 对接输入法合成、键盘、候选窗定位、剪贴板、光标、辅助技术和焦点 |
| Rust 布局与绘制 | 给编辑器安排位置，输出非编辑状态下的文本、选区与装饰几何 |

当需要选中一段文字加粗、插入链接或跨段粘贴时，再接入共享的富文本文档模型。建议用带版本号的增量操作同步编辑，限制撤销历史的归属，避免 React 的旧快照打断输入法。长文档编辑还需要可见段落排版和位置映射。仅靠静态段落的断行结果无法实现这些编辑语义。
