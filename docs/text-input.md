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

[React CPUI](../runtime/packages/react-cpui/README.md) 是另一套宿主，已有自己的单行、多行、密码和只读属性。当前 wgpu 白板只绘制文字贴图，尚无可直接编辑的文字节点。

## 富文本方案建议

富文本编辑器适合单独的可选组件。工具栏、只读视图和输入控件可以各自演进，布局器只处理它们的几何约束。以下是后续设计，尚未实现。

| 层次 | 职责 |
| --- | --- |
| React | 显示格式工具栏和选中状态，发出加粗、插入链接等命令，管理文档会话 |
| 编辑器核心 | 保存段落、文本片段及格式标记，定义文档版本、编辑操作、选区和撤销重做历史 |
| 平台宿主 | 对接输入法合成、键盘、候选窗定位、剪贴板、光标、辅助技术和焦点 |
| Rust 布局与绘制 | 给编辑器安排位置，输出非编辑状态下的文本、选区与装饰几何 |

第一步可在白板双击卡片时按布局矩形覆盖一个平台原生文本框。进入编辑时复制文本和选区，输入法合成阶段保留本地草稿。确认后提交一次白板编辑，取消时恢复原内容。拖动、缩放和失焦需要明确约定何时提交与重定位。

当需要选中一段文字加粗、插入链接或跨段粘贴时，再接入共享的富文本文档模型。建议用带版本号的增量操作同步编辑，限制撤销历史的归属，避免 React 的旧快照打断输入法。长文档编辑还需要可见段落排版和位置映射。仅靠静态段落的断行结果无法实现这些编辑语义。
