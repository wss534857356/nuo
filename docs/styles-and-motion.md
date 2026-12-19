# Nuo 样式、毛玻璃和动效

[实时画布](../runtime/dist/materials/index.html) · [Worker 版](../runtime/dist/materials/worker.html) · [Windows 版](../runtime/dist/materials/windows/NuoHost.exe) · [Nuo 与 Flutter 实测对照](../benchmarks/materials/comparison.html) · [示例 JSX](../example/react/materials/App.tsx) · [示例 CSS](../example/react/materials/panel.nuo.css)

**在画布内画玻璃，选 `BackdropFilter`。在普通控件上放玻璃，选 `material`。** 两者都能使用同一套样式描述，取样的画面不同。

| Web，背景玻璃与字标都在画布内 | Windows，月色场景上再叠加可点击的工具条 |
| --- | --- |
| ![Web 落日和毛玻璃，白色字标在过滤后绘制](../benchmarks/materials/web-scene.png) | ![Windows 渲染月色场景，工具条移动后焦点仍在按钮上](../benchmarks/materials/windows-raised.png) |

在 `runtime` 目录执行 `npm run materials` 可构建 Web 和 Windows，单独构建 Web 用 `npm run build:web -- materials`。首次使用按[开发指南](../runtime/README.md)准备依赖。示例可以离线打开。实时页可拖动太阳、切换落日和月色、调节模糊强度。点击「上移工具条」后，工具条成为另一块玻璃，点击「放回工具条」或在弹簧中途反向，检查按钮是否跟随画面。

## 一份样式，两个取样位置

下面是完整的最小应用。创建 `apps/glass/App.tsx`，将样式放在同目录的 `panel.nuo.css` 中。左右两块底色的分界穿过玻璃，白色竖线保持清晰。下方按钮同时带动整行控件。

~~~tsx
import { useState } from 'react'
import {
  Window, Column, Row, Button, Text, SceneView, Rect, BackdropFilter, spring
} from '@nuo/components'
import css from './panel.nuo.css'

export default function Glass() {
  const [raised, setRaised] = useState(false)
  return (
    <Window title="Nuo 玻璃" background="#E6E8EF" align="center" justify="center">
      <Column width={280} gap={12}>
        <SceneView width={280} height={180} viewBox={[0, 0, 280, 180]}>
          <Rect id={1} x={0} y={0} width={280} height={180} fill="#352C64" />
          <Rect id={2} x={0} y={0} width={135} height={180} fill="#FF9860" />
          <BackdropFilter x={28} y={35} width={224} height={100} style={css.glass} />
          <Rect id={3} x={136} y={64} width={8} height={42} fill="#FFFFFF" />
        </SceneView>
        <Row width={280} height={56} radius={16} material="frosted"
             align="center" justify="center" gap={18}
             style={[css.bar, raised && css.up]}
             motion={{ translateY: spring({ stiffness: 340, dampingRatio: 0.7 }) }}>
          <Text>工具条</Text>
          <Button onPress={() => setRaised(v => !v)}>{raised ? '放回' : '上移'}</Button>
        </Row>
      </Column>
    </Window>
  )
}
~~~

~~~css
.glass {
  border-radius: 18px;
  background-color: rgb(22 20 57 / 44%);
  backdrop-filter: blur(12px) saturate(118%);
  -nuo-fallback: #404059;
}
.bar {
  transition: transform 340ms cubic-bezier(.2, 0, .2, 1);
}
.up {
  transform: translateY(-67px);
}
~~~

运行 `npm run app -- glass`。框架源码变动后应先重新构建宿主。移除上例的 `motion` 属性，即可从弹簧切换到 CSS 缓动。初次挂载直接显示目标位置，随后改变目标才产生动画。

### 画布内的合成顺序

`SceneView` 按 JSX 顺序绘制。首先绘制两块底图，接着 `BackdropFilter` 在指定圆角区域过滤先前的画面、调整饱和度并叠加底色，最后绘制不受模糊影响的前景。几何、圆角和 σ 使用 viewBox 单位。玻璃没有交互 ID，不改变下方图元的命中结果。需要可点击的前景时，在其后绘制带 `label` 和 `onPress` 的 `Rect`。

| 目标 | 场景中的 BackdropFilter | 普通控件上的 material 或 backdrop |
| --- | --- | --- |
| Web 主线程 | [CanvasKit](../runtime/packages/platform-web/backdrop.ts) 使用带背景滤镜的 `saveLayer` | 浏览器对独立控件使用 `backdrop-filter` |
| Web Worker | [OffscreenCanvas](../runtime/packages/platform-web/worker-raster.ts) 复用相同绘制代码，通过 ImageBitmap 展示 | Worker 提交样式，文档端负责合成 |
| Windows | [SkiaSharp](../runtime/packages/platform-windows/Materials.cs) 使用 `SKCanvasSaveLayerRec.Backdrop` | [WPF 采样先前控件](../runtime/packages/platform-windows/WidgetBackdrop.cs)，在有界区域内用 SkiaSharp 过滤 |

普通控件使用逻辑像素 / DIP。透明控件可以放在下层画布上。画布内的滤镜只能读取自己那张表面里先前的内容。画在上面的原生输入框、辅助操作、调试编号和另一个独立表面，都不在它的输入里。请勿将 `filter: blur(...)` 写在包含文字的控件上来实现背景玻璃。该属性作用于自身，Nuo 的样式编译器会将其报告为不支持的属性。

### 样式入口和优先级

在编译阶段，[CSS Tree](../runtime/scripts/styles.mjs) 解析 `.nuo.css`。构建器把每个类编译为可序列化的数据常量，放进两个平台共用的 `app.js`。编译器和 CSS 文件无需随应用加载。保持旧 props 用法，也可以复用 TypeScript 对象。

~~~tsx
import { defineStyle, blur, saturate, timing, cubicBezier } from '@nuo/components'

const glass = defineStyle({
  radius: 18,
  background: '#16143970',
  backdrop: [blur({ sigma: 12 }), saturate(1.18)],
  fallback: '#404059'
})
const slide = defineStyle({
  transition: { transform: timing(340, cubicBezier(.2, 0, .2, 1)) }
})
~~~

- `style` 接收对象或一维数组。按从左到右覆盖，忽略 false、null 和 undefined 项。最后应用显式 props。事件、子组件和原生对象不可作为样式传入。
- `material="frosted"` 使用浅色预设，`"frosted-dark"` 使用深色预设。两种预设均采用 σ 12 和饱和度 1.2。显式 `background` 可替换染色。普通控件用 `material="none"` 关闭预设。画布中需要完全移除玻璃时，直接条件渲染 `BackdropFilter`。
- `backdrop` 提供数值控制，支持先 `blur` 后可选的 `saturate`。σ 支持 0 至 128，饱和度支持 0 至 4。不要同时提供 `material` 和 `backdrop`。显式滤镜默认不染色。底色可用 `#RRGGBBAA`，`fallback` 要求不透明的 `#RRGGBB`。
- 只使用 `BackdropFilter` 时，默认使用普通浅色毛玻璃。其样式限于 `radius`、`material`、`backdrop`、`background`、`fallback` 和矩形区域。动画属性当前用于控件。在画布中可通过 React 更新玻璃位置或强度。
- Web 在减少透明度或强制配色时使用实色。浏览器缺少 CSS 背景滤镜时普通控件也使用实色，画布仍能自行过滤。Windows 在高对比度下用实色。整个交互层仍然存在。

| CSS 子集 | 支持的形式 |
| --- | --- |
| 类 | 单一 `.class`、逗号分隔的单类、同类的后续覆盖。样式表以默认导出对象导入 |
| 尺寸与位置 | width、height、min/max-width、min/max-height、top、left、padding、gap、flex-grow、position。长度为 px 或零，位置取 static / absolute |
| 容器 | align-items、justify-content。主轴方向由 Row / Column / Stack 定义 |
| 绘制 | background 或 background-color、color、border、border-width、border-color、border-radius、opacity。颜色支持十六进制、rgb、rgba 和 transparent，边框支持单值 solid |
| 字体 | font-size、font-weight、text-align |
| 背景 | backdrop-filter、-nuo-material、-nuo-fallback |
| 动效 | translate、translateX、translateY 形式的 transform。transition 支持 transform / opacity、ms / s、linear、ease 系列和 cubic-bezier |

不支持的选择器、单位、滤镜顺序、动态变量和其他语法在构建期给出文件与位置。没有 DOM 后代选择器、继承、伪类或完整浏览器级联。颜色和数字也可用现有 props 传入。

## 动画与输入如何同步

[动画器](../runtime/packages/renderer/motion.ts)把已提交目标和当前展示值分开。支持 `motion.translateX`、`motion.translateY`、`motion.opacity`，每个属性可用 `spring` 或 `timing` 覆盖 `transition` 的默认值。弹簧采用质量、刚度与阻尼比，按单调时间求解。反向时保留当前位移和速度。无关的 React 提交不会重新启动同一目标的动画。

平移作用于该节点和已提交子树，透明度沿用旧控件的本地语义。重叠子控件的组透明度、缩放、旋转和通用关键帧暂未实现。Web 通过独立的 CSS translate 合成动画与 PDG1 拖动。Windows 将两者相加到 WPF RenderTransform。按钮命中和焦点随原生控件移动。

Web 两种模式都让文档端按 `requestAnimationFrame` 采样工具条，Worker 传一次目标与成员信息。Windows 使用 WPF 的 `CompositionTarget.Rendering`。中间帧只更改展示属性，不重复提交 React 或 PUI1 布局。减少动效时直接到达目标。用 `Window scrollable` 让过高的页面在 Web 上能纵向滚动，Windows 使用既有的滚动容器。

## 代价与适用范围

每版场景最多携带 64 个按绘制顺序排列的效果，随 [RSC2 展示数据](./scene-protocol.md) 同版提交。它们不进入矩形二进制记录，也不进入 C++ 命中内核。记录和回放如果只保留 RSC2 字节会丢失玻璃，需一并保存语义表和效果表。纯矩形仍可局部重绘。有玻璃的场景发生变化或移除玻璃时，当前实现保守地重绘该 SceneView，避免遗漏滤镜采样区或留下残影。静态画面上移动独立工具条无须重画场景。

Windows 控件玻璃采集本应用内之前绘制的相交控件，范围扩到约 3σ，大半径时降低中间采样分辨率，长边上限 2048。适合少量浮层。任意外部视频表面、独立窗口、没有通知宿主的外部像素更新不在保证范围内。帧率、功耗和跨 GPU 一致性未在本实验中测定。

## 核对与复跑

- 在 `runtime` 执行 `npm run build` 和 `npm run verify`。单独跑 `npm run test:materials` 会检查两个 Web 入口、主线程和 Worker 原始像素、透明度回退、工具条命中、键鼠及触控。Windows 用 `node tests/native-host/check.mjs materials`。本地证据在 `build/unified/check-web/materials` 和 `build/unified/check-windows/materials`。
- [Flutter 对照实验](../benchmarks/materials/README.md)记录绘制过程与差异，含可复跑的 Dart 源码。Flutter [BackdropFilter](https://api.flutter.dev/flutter/widgets/BackdropFilter-class.html) 使用先前绘制的内容，子内容随后绘制。此处借鉴它的图层边界。
- [Android、iOS 调研与原生示例](./native-motion-and-materials.md)保留了最初设计推导。现阶段产品宿主是 Web 和 Windows，移动浏览器测试不能替代原生宿主。
