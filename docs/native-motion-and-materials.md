# Nuo 的样式与动效设计调研

> 本文保留最初的调研和提案。后续已经接入 Web 主线程、Worker 和 Windows。现行接口与限制见[实现指南](./styles-and-motion.md)，另有[可直接打开的 Flutter 画面对照](../benchmarks/materials/comparison.html)。

2026-12-14 · 以 Android、iOS 上的白板浮动工具条为例 · 代码基线 [Nuo 0.2](../TECH.md) `6dc4738`

**建议先把毛玻璃定义成背景材质，把动效定义成属性随时间或手势的变化。** 一条固定在屏幕上的工具条，下方卡片移动时，工具条自己的位置、颜色和模糊强度都可以保持不变。只要正确读取当前背景，毛玻璃就会跟着动。按下、拖动、回弹才需要另一套时间和输入规则。

[打开离线交互实验](../benchmarks/materials/index.html) · [两项复测的源代码](../benchmarks/materials/check.mjs) · [本次结果与构建指纹](../benchmarks/materials/results.json)

| 同一块白板，白底不透明度均为 62% | 只切换提示底板的滤镜 |
| --- | --- |
| ![下层卡片文字和提示重叠](../benchmarks/materials/board-zero.png) | ![卡片文字柔化，提示文字仍然清楚](../benchmarks/materials/board-glass.png) |
| `blur(0px) saturate(1)`，能读到两层文字 | `blur(12px) saturate(1.2)`，前景保持清晰 |

这两张图由 Edge 在 Nuo 流程白板上实拍。测试把原本在画布底部的提示临时移到卡片上方，统一文字颜色和字重。交互页另用纯 Web 实验展示效果。Android 已核对 SDK 和 AOSP，两个 Java 示例已编译。iOS 根据 Apple 公开资料评估，两段 Swift 示例通过语法树解析，未用 Apple SDK 编译。两端尚无 Nuo 真机效果或帧率数据。下文标为“提案”的写法尚未进入框架。

快速查阅　[动效执行](#motion) · [Android 版本与实现](#android) · [iOS 系统材质](#ios) · [当前 Nuo](#nuo) · [样式写法提案](#style) · [实测](#evidence)

## 1. 先选对要处理的画面

设画面按顺序绘制白板、工具条底板、工具条文字。玻璃生效时，下层文字会柔化，工具条文字、焦点环和按钮仍然清晰。

~~~text
卡片、连线和背景   ──┬── 保留原图，供玻璃以外的区域显示
                    └── 获取之前画好的区域 → 模糊 → 可选饱和度
                       → 限制到圆角形状 → 叠加半透明底色和边线
                       → 最后绘制清晰的图标、文字和交互反馈
~~~

| 需求 | Web | Android | iOS |
| --- | --- | --- | --- |
| 让一张照片失焦 | `filter: blur(…)` | `View.setRenderEffect` 或 `Modifier.blur` | SwiftUI `.blur(radius:)` |
| 同窗工具条只模糊身后的内容 | `backdrop-filter` | 37.2 起可用 `View.setBackdropRenderEffect`，早期系统显式提供背景 | `UIVisualEffectView` + `UIBlurEffect` 或 SwiftUI `Material` |
| 在弹窗下面压暗或模糊整页 | 单独画遮罩和背景滤镜 | 同窗口可单独处理内容层。独立浮窗可用跨窗口 blur behind | 同一应用内在内容与弹窗之间加材质或遮罩 |
| 模糊自己绘制的指定像素 | CanvasKit、WebGL 等处理已有表面 | Skia、RenderNode 或离屏纹理 | Metal / MPS 或已有 Skia 表面 |

**“标准”有两个可检验的含义。** 跟随系统风格时，要求浅色、深色、前景可读性和无障碍行为符合平台习惯。视觉规范指定具体模糊值时，需要统一输入像素、单位、边缘采样、颜色空间、滤镜顺序和取样区域。iOS 系统材质只提供风格选择，两种需求应当分别声明。

<a id="motion"></a>

## 2. 动效的执行过程

一次应用状态变更可以触发几百毫秒的连续画面。下面以工具条从当前位置上移，用户中途又按下按钮让它返回为例。

| 阶段 | Android View / Compose | iOS UIKit / SwiftUI | 对 Nuo 的启发 |
| --- | --- | --- | --- |
| 声明目标 | View 修改 `translationY`，Compose 从状态得到目标值 | UIKit 在动画块写目标 `transform`，SwiftUI 根据状态给出 `offset` | React 提交一次新目标。不要在组件求值期间启动动画 |
| 决定何时采样 | 平台动画调度与 Choreographer 同步，Compose 动画使用帧时钟 | UIKit / Core Animation 管理常规动画，SwiftUI 用事务传递动画参数 | 优先让展示端执行已知曲线。自绘或交互联动时按刷新回调采样 |
| 计算当前位置 | 时间曲线、属性求值器或弹簧积分 | 时间函数、弹簧或 `Animatable` 插值 | 维护目标值、当前展示值、速度和版本 |
| 中途反向 | 弹簧可换目标，Compose `Animatable` 可中断 | `UIViewPropertyAnimator` 可暂停、反转或设进度，SwiftUI 弹簧可衔接速度 | 取当前展示位置作为起点。弹簧尽量携带当前速度 |
| 合成与输入 | 更新 RenderNode/图形层，必要时重新绘制 | Core Animation 合成图层，视图处理交互 | 位移、绘制、可点击区域、焦点和读屏框应同时移动 |

### Android 的两套入口

- **View。** [属性动画](https://developer.android.com/develop/ui/views/animations/prop-animation)中，`ValueAnimator` 产生每帧的值，`ObjectAnimator` 会把结果写给目标属性。`view.animate()` 适合同时改位移、旋转、缩放等视图属性。跟手时直接写位移，松开后让 [SpringAnimation](https://developer.android.com/develop/ui/views/animations/spring-animation) 接手速度和目标点。拖动阶段再叠加每次 200 毫秒的缓动会让工具条落后于手指。
- **Compose。** 单个状态用 `animate*AsState`，一组属性随同一状态变化用 `updateTransition`，手势打断、衰减和回弹用 [Animatable](https://developer.android.com/reference/kotlin/androidx/compose/animation/core/Animatable)。在 [graphicsLayer 的 lambda](https://developer.android.com/develop/ui/compose/animation/quick-guide) 内读取动画值，可以让单纯图层变化跳过组合和布局。改变实际占位仍要重新布局。[值动画指南](https://developer.android.com/develop/ui/compose/animation/value-based)
- **底层。** 在 Android 17 QPR2 的 [AnimationHandler](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/core/java/android/animation/AnimationHandler.java#488) 和 [Choreographer](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/core/java/android/view/Choreographer.java#1282) 里能看到帧回调，以及输入、动画、遍历的相对顺序。硬件加速的 View 树能复用[绘图指令列表](https://developer.android.com/develop/ui/views/graphics/hardware-accel)。[UI 线程与 RenderThread](https://developer.android.com/topic/performance/issues/render) 仍可能分别阻塞。绕过 React 只能省下部分工作。对框架自定义时钟，也要处理 [ValueAnimator.areAnimatorsEnabled](https://developer.android.com/reference/android/animation/ValueAnimator#areAnimatorsEnabled()) 报告的禁用状态。

~~~kotlin
// Compose 示意。局部变量持有 State，延迟到图层阶段读取。
val y = animateDpAsState(
    targetValue = if (raised) (-96).dp else 0.dp,
    animationSpec = spring(dampingRatio = 0.82f, stiffness = 420f),
    label = "toolbarY"
)
Box(Modifier.graphicsLayer { translationY = y.value.toPx() }) {
    ToolbarContent()
}
~~~

### iOS 的两套入口

- **UIKit。** 普通过渡用 `UIView.animate`，能交互的过渡用 [UIViewPropertyAnimator](https://developer.apple.com/documentation/uikit/uiviewpropertyanimator)。比如拖到半程，暂停动画、把 [fractionComplete](https://developer.apple.com/documentation/uikit/uiviewanimating/fractioncomplete) 设到 0.5，松手时根据速度和方向选择继续或反转。这个进度描述时间线，无法作为物理模糊半径。
- **Core Animation。** [模型层保存目标，展示层反映当前画面](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/CoreAnimation_guide/CoreAnimationBasics/CoreAnimationBasics.html)。手写显式动画要更新模型终值，否则移除动画后可能跳回。中断时可读取 [presentation()](https://developer.apple.com/documentation/quartzcore/calayer/presentation%28%29) 的近似显示值。自绘按 [CADisplayLink](https://developer.apple.com/documentation/quartzcore/cadisplaylink) 的时间戳推进，屏幕刷新率会变化。
- **SwiftUI。** `withAnimation` 或 `.animation(_:value:)` 通过 [Transaction](https://developer.apple.com/documentation/swiftui/transaction) 影响这次更新。[Animatable](https://developer.apple.com/documentation/swiftui/animatable) 定义哪些数值能插值。多阶段编排可用 [KeyframeAnimator](https://developer.apple.com/documentation/swiftui/keyframeanimator)。[连续更换弹簧目标](https://developer.apple.com/documentation/swiftui/animation/spring%28response%3Adampingfraction%3Ablendduration%3A%29)可保留速度。[WWDC 对渲染和动画的分解](https://developer.apple.com/videos/play/wwdc2023/10156/)

~~~swift
// iOS 15+。这段也给出了普通毛玻璃的 SwiftUI 写法。
import SwiftUI

struct FloatingBar: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @State private var raised = false

    var body: some View {
        Button(raised ? "放回工具条" : "移开工具条") { raised.toggle() }
            .padding(.horizontal, 24).padding(.vertical, 14)
            .background {
                if reduceTransparency {
                    Capsule().fill(Color(uiColor: .systemBackground))
                } else {
                    Capsule().fill(.regularMaterial)
                }
            }
            .offset(y: raised ? -96 : 0)
            .animation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.82),
                       value: raised)
    }
}
~~~

**跨端参数要带单位。** 一段缓动可以约定时长和三次贝塞尔控制点。弹簧可用质量 `m`、刚度 `k`、阻尼比 `ζ`、初速和静止阈值描述，阻尼系数为 `2ζ√(km)`。Android 的刚度和阻尼比、[UIKit 的质量和阻尼系数](https://developer.apple.com/documentation/uikit/uispringtimingparameters)、SwiftUI 的 response、dampingFraction 或 bounce 不能简单逐项复制。要求同轨迹时可由共享求解器按单调时间算出采样值。允许平台手感时，分别调参并比较到达时间、过冲和反向衔接。

<a id="android"></a>

## 3. Android 毛玻璃取决于背景在哪里

| 画面归属 | 可用实现 | 限制与降级 |
| --- | --- | --- |
| 普通同窗 View，SDK 37.2 及以上 | 给工具条底板调用 [View.setBackdropRenderEffect](https://developer.android.com/reference/android/view/View#setBackdropRenderEffect(android.graphics.RenderEffect)) 或 [RenderNode.setBackdropRenderEffect](https://developer.android.com/reference/android/graphics/RenderNode#setBackdropRenderEffect(android.graphics.RenderEffect)) | 优先在已附着的硬件加速视图上用。限制可见范围，底色应允许背景透出 |
| 普通同窗 View，API 31 至 37.1 | 显式记录背景源，在玻璃位置重放一份经过 [RenderEffect](https://developer.android.com/reference/android/graphics/RenderEffect) 过滤的副本 | `setRenderEffect` 处理目标自身。直接设置在带字的工具条上会把字也弄糊 |
| 较老系统或无法取得背景 | 自己持有的图片可预处理，自绘画面可走已有渲染后端。动态混合控件优先用不透明底色 | 谨慎选择是否为少量玻璃引入额外纹理、每帧抓图或软件模糊 |
| 独立的半透明浮窗，从 API 31 起 | [Window.setBackgroundBlurRadius](https://developer.android.com/reference/android/view/Window#setBackgroundBlurRadius(int)) 在窗口轮廓内模糊。整窗后方景深用 `FLAG_BLUR_BEHIND` 与 `setBlurBehindRadius` | 背景模糊要求 floating、translucent 和相应背景形状。监听跨窗模糊可用性，关闭时加厚底色或加深遮罩 |
| `SurfaceView` 自己的视频或绘图表面，API 37 起 | [SurfaceView.setBlurRegions](https://developer.android.com/reference/android/view/SurfaceView#setBlurRegions(java.util.Collection%3Candroid.view.BlurRegion%3E)) 指定该表面内容的模糊区域 | 坐标相对该表面，移动和调整大小时重算。无法用它自动合成所有兄弟 View |

### 新版系统的原生实现

[Google 的 QPR2 公告](https://developer.android.com/blog/posts/android-17-qpr-2-is-live-in-aosp)说明了普通节点直接采样已绘制背景的新能力。这里存在小版本差异。编译需要含 **37.2** 接口的 SDK。运行时要先确认系统达到 Android 16 再读取 `SDK_INT_FULL`，再与 [CINNAMON_BUN_2](https://developer.android.com/reference/android/os/Build.VERSION_CODES_FULL#CINNAMON_BUN_2) 比较。只看 `SDK_INT >= 37` 会把 37.0 和 37.1 算进去。

[FrostedPlate.java](../benchmarks/materials/android/FrostedPlate.java) 是本次按 37.2 SDK 编译的完整亮色底板。下面摘出核心调用。调用方在视图附着后传入减少透明度的偏好。这里刻意给旧版本选择可读的实色，以单独验证新版入口。实际宿主可在实色之前尝试下一节的背景源方案。

~~~java
// 已附着的底板。完整的版本保护、圆角和颜色回退在 FrostedPlate.java 中。
FrostedPlate.apply(plate, reduceTransparency);

// 给整组设置位移，toolbarGroup 同时包含底板和可点击的前景。
float endY = raised ? -96f * plate.getResources().getDisplayMetrics().density : 0f;
toolbarGroup.animate().translationY(endY).setDuration(240).start();
~~~

#### 为什么示例中有 0.57735

[CSS 的 `blur()`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/filter-function/blur) 按高斯标准差 σ 解释长度。[Android 17 QPR2 的 RenderEffect JNI](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/libs/hwui/jni/RenderEffect.cpp#39) 先调用 [Blur::convertRadiusToSigma](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/libs/hwui/utils/Blur.cpp#27) 再传给 Skia。对正半径，这份实现是 `σ = 0.57735 × radius + 0.5`。假设一个 Nuo 单位在 Android 对应 1 dp，密度 3，目标 σ 为 12 个逻辑单位，则物理 σ 是 36，示例的 RenderEffect 半径约为 61.5 像素。小于等于 0.5 的目标在示例里视作关闭。

这是针对特定实现的**校准起点**。不能将该常量套到跨窗模糊、iOS 系统材质或所有未来系统。需要用相同的黑白边缘、色块、透明边界和设备密度做对照，即使标准差对齐，边缘处理和混色仍可能不同。

#### 追到真正绘制的一层

1. [AOSP 的 BackdropBlurActivity](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/tests/graphics/HwAccelerationTest/src/com/android/test/hwui/BackdropBlurActivity.java#127) 把 blur 接到饱和度滤镜，裁出形状。触摸时改变缩放和位移。这和白板工具条要解决的问题很接近。
2. [View](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/core/java/android/view/View.java#24390) 把效果交给 RenderNode 并触发失效。[BackdropFilterDrawable](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/libs/hwui/pipeline/skia/BackdropFilterDrawable.cpp#39) 应用视图变换、裁剪和边界，再通过 Skia 的带 backdrop 的图层处理先前画面。
3. [RenderNode::prepareTreeImpl](https://android.googlesource.com/platform/frameworks/base/+/008444ab4b0b846a884dcbe6de97d8d5cd4e7451/libs/hwui/RenderNode.cpp#280) 对带背景滤镜的节点主动标记重绘。背景变化本身就可能使玻璃失效，即使工具条的 props 完全没变。这也解释了 Nuo 自绘端为何要改脏区计算。

#### 正式 SDK 的交叉核对

读取 [Google 平台包清单](https://dl.google.com/android/repository/repository2-4.xml)，核对下载包摘要，再检查 `android.jar` 和 `api-versions.xml`。用 Eclipse 编译器 ECJ 3.26.0、Java 8 目标、各包 `android.jar` 作为 bootclasspath。另一个最小类只调用 `SurfaceView.setBlurRegions(Collection<BlurRegion>)`。

| 平台包 | 上面的 FrostedPlate | SurfaceView 小样 |
| --- | --- | --- |
| `platform-37.0_r02` | 预期编译失败，缺新常量和方法 | 通过 |
| `platform-37.1_r01` | 同上 | 通过 |
| `platform-37.2_r02` | 通过 | 通过 |

公告把 SurfaceView 功能也列入 QPR2。正式 SDK 的类文件、API 元数据和 [BlurRegion 文档](https://developer.android.com/reference/android/view/BlurRegion)显示这项接口在 37.0 已公开。上表反映编译期可见性，设备端的驱动、合成效果和可用性仍需测试。

### 兼容路径怎样拿背景

可把页面划成可复用的背景和其上方的浮层。先记录白板绘制指令，正常画白板。在目标底板的位置，用相对变换将背景映射进玻璃坐标系，再对**这份副本**应用内容模糊、裁剪并加色。最后绘制文字和按钮。背景源不能包含消费者自己，否则可能形成反馈或重复绘制。滚动、嵌套变换、裁剪、源内容更新和屏幕密度变化都要使对应缓存失效。优先复用图形层，避免每帧把整窗像素读回 CPU。

[BoardLens.java](../benchmarks/materials/android/BoardLens.java) 是用 API 31 和 37.2 均编译通过的示例。它要求宿主能提供坐标原点一致、独立且不透明的白板 [RenderNode](https://developer.android.com/reference/android/graphics/RenderNode)，且在硬件加速的 [Canvas](https://developer.android.com/reference/android/graphics/Canvas#drawRenderNode(android.graphics.RenderNode)) 上绘制。下方是宿主的调用顺序。

~~~java
// lens = new BoardLens(density)，按底板复用。由外层先检查 SDK 和硬件能力。
canvas.drawRenderNode(board);
lens.drawPlate(canvas, board, toolbarRect, reduceTransparency);
drawToolbarContent(canvas);
~~~

示例从白板记录一块带余量的区域，局部原点平移后在副本上设置 `setRenderEffect`，再按玻璃轮廓裁剪输出。它不会自动捕获普通 View 树。生产版应复用稳定记录，源或变换变动时请求重绘，卸载时释放。非硬件画布不能执行上面第一行，需按原路径绘制白板再加实色底。

- **View 可参考** [BlurView 的 BlurTarget](https://github.com/Dimezis/BlurView)。它把背景和模糊目标显式分开。
- **Compose 可参考** [GraphicsLayer 的 record / drawLayer](https://developer.android.com/develop/ui/compose/graphics/draw/modifiers) 和 [Haze 2.2 的 Backdrop / Sources 取舍](https://chrisbanes.github.io/haze/2.2.0/performance/)。[Modifier.blur](https://developer.android.com/develop/ui/compose/graphics/blur/overview) 作用在自身绘制结果，渐变模糊也一样。可变半径解决的是各位置多模糊，背景来源是另一个问题。
- **着色器同样需要输入。** Android 13+ 的 [AGSL RuntimeShader](https://developer.android.com/develop/ui/views/graphics/agsl/using-agsl) 可以做折射、噪声和光泽。首先要取得符合预期的纹理。兼容实现可以先做普通毛玻璃，避免把复杂折射当作必要条件。
- **跨窗支持单独探测。** 查询 `WindowManager.isCrossWindowBlurEnabled`，在挂载和卸载时成对注册与移除监听。省电、设备能力及系统状态会改变结果。这个开关不能替代同窗背景采样检测。[AOSP 的窗口模糊指南](https://source.android.com/docs/core/display/window-blurs)

<a id="ios"></a>

## 4. iOS 把毛玻璃作为系统材质提供

[UIBlurEffect](https://developer.apple.com/documentation/uikit/uiblureffect) 和 [UIVisualEffectView](https://developer.apple.com/documentation/uikit/uivisualeffectview) 从 iOS 8 可用。[systemMaterial](https://developer.apple.com/documentation/uikit/uiblureffect/style/systemmaterial) 从 iOS 13 起提供常规自适应材质。SwiftUI 的 [Material](https://developer.apple.com/documentation/swiftui/material) 从 iOS 15 起可以直接放进背景，最短的写法是 `.background(.regularMaterial, in: Capsule())`。它处理本应用内的背景。把 [`.blur(radius:)`](https://developer.apple.com/documentation/swiftui/view/blur%28radius%3Aopaque%3A%29) 放在工具条上会连前景一起影响。

### UIKit 宿主可以直接从一块底板开始

~~~swift
import UIKit

// iOS 13+。由宿主放在白板之上，位置和大小由布局结果提供。
@MainActor
func configure(_ plate: UIVisualEffectView, frame: CGRect) {
    plate.frame = frame
    plate.layer.cornerRadius = 20
    plate.clipsToBounds = true
    plate.alpha = 1
    if UIAccessibility.isReduceTransparencyEnabled {
        plate.effect = nil
        plate.backgroundColor = .systemBackground
    } else {
        plate.backgroundColor = .clear
        plate.effect = UIBlurEffect(style: .systemMaterial)
    }
}
~~~

- UIKit 原生容器把子控件加到 `plate.contentView`。Nuo 若维持扁平宿主列表，底板可以单独禁用点击，交互控件作为后绘制的兄弟节点。要使用材质配套的 vibrancy，则按 UIKit 要求建立相应内容层。
- **避免把整块效果视图或父视图的 alpha 降到 1 以下。** Apple 明确提示这可能使效果异常或消失。要改变染色强弱，就在前景下方单独加一层颜色，只改颜色的 alpha。若有遮罩，直接加在效果视图上。给其祖先设置 mask 可能抛异常。截图时应捕获完整宿主窗口或屏幕。[UIVisualEffectView 的 alpha、遮罩与截图说明](https://developer.apple.com/documentation/uikit/uivisualeffectview)
- **让位移和材质独立。** 动画块修改 `transform` 或独立颜色层，保持 blur 风格稳定。交互动画只需把位移进度交给动画器。系统材质由样式枚举控制，不能通过公开的 `UIBlurEffect` 接口精确设置“高斯 σ = 12”。[CALayer.backgroundFilters](https://developer.apple.com/documentation/quartzcore/calayer/backgroundfilters) 在 iOS 不受支持。
- **用户设置优先。** 启动和偏好变化时分别处理[减少透明度](https://developer.apple.com/documentation/uikit/uiaccessibility/isreducetransparencyenabled)、[减少动态效果](https://developer.apple.com/documentation/uikit/uiaccessibility/isreducemotionenabled)。[透明度设置变化通知](https://developer.apple.com/documentation/uikit/uiaccessibility/reducetransparencystatusdidchangenotification)可触发宿主更新。前者可切到实色，后者可取消回弹，保留直接跟手。SwiftUI 示例已分别读取两个环境值。

### 毛玻璃、Liquid Glass 和精确滤镜

| 目的 | 选择 | 代价与边界 |
| --- | --- | --- |
| 让内容区域与其下方的图形有层次 | 普通 Material，按可读性选 thin、regular 或 thick | 系统决定实际模糊与混色。先从 regular 开始 |
| 让导航或控件有系统的折射、浮动和交互反馈 | iOS 26+ 的 [UIGlassEffect](https://developer.apple.com/documentation/uikit/uiglasseffect) 或 SwiftUI [glassEffect](https://developer.apple.com/documentation/swiftui/applying-liquid-glass-to-custom-views) | 多块玻璃需要融合或形变时再用 `GlassEffectContainer`。普通毛玻璃不应偷偷变成这套外观 |
| 指定可调 σ、局部强度、噪点或多次滤镜 | 对已有纹理用 [MPSImageGaussianBlur](https://developer.apple.com/documentation/metalperformanceshaders/mpsimagegaussianblur)、Metal 或 Skia | 需要真正拥有输入表面。GPU 内部的模糊本身无法读取任意外部 UIKit 兄弟视图 |

Apple 的[材质设计指南](https://developer.apple.com/design/human-interface-guidelines/materials)把普通材质和用于控件、导航的 Liquid Glass 分开。Nuo 如果以后需要 Liquid Glass，可以单独声明平台偏好并写明回退，不宜把 `frosted` 的含义绑定到新系统的外观变化。

<a id="nuo"></a>

## 5. 放回现有 Nuo 架构

本地会话《设计基于 React 的 WASM 跨端架构》里，有三项决定会直接限制样式设计。一份 JSX 定义页面和布局，Web 使用 Wasm，原生平台编译共享 C++，连续拖动尽量只更新展示。当前生产路径见 [TECH](../TECH.md) 和 [项目原始规格](../SPEC.md)。现有宿主是 Web、Windows，Android 和 iOS 仍待接入。原来计划的 Fabric 或具体 JS 引擎选择不构成当前实现前提。

| 核对位置 | 实际情况 | 接入影响 |
| --- | --- | --- |
| [组件 Style / Layout](../runtime/packages/components/index.tsx#L8-L24) | 样式直接写在 props 里，例如 `background`、`radius`、`opacity` | 保留旧写法，将静态 CSS 和对象语法规范化成同一组属性 |
| [Renderer 的 published 与 compute](../runtime/packages/renderer/layout.ts#L59-L120) | 现有发布列表只接收字符串、布尔值和有限数。PUI1 的父索引供布局使用 | 不能直接把任意嵌套样式对象塞进 published。解析后分发给布局、绘制和动画字段 |
| [Paint / Widget / HostFrame](../runtime/packages/protocol/host.ts#L15-L80) | 宿主收到按绘制顺序排列、使用绝对坐标的控件列表。容器 box 主要画底色和边框 | 给单个底板加背景效果可先走 Paint 扩展。整组位移和蒙版需要额外的成员关系 |
| [Web 控件映射](../runtime/packages/platform-web/widgets.ts#L225-L259) 与 [Windows Mount](../runtime/packages/platform-windows/MainWindow.xaml.cs#L199-L230) | DOM 与 WPF 的常规控件按层平铺。Web 另有 modal 根。Windows 通过 [JSON](../runtime/packages/platform-windows/main.ts#L68) 传递控件帧 | 不要假定 JSX 父子关系就是物理视图层级。CSS 后代选择器、整组透明度和裁剪都需明确定义 |
| [拖动成员收集](../runtime/packages/renderer/drag.ts#L8-L50) 与 [提交路径](../runtime/packages/renderer/index.ts#L84-L144) | PDG1 拿到一组 token，移动时直接修改这些控件和连线。完整提交会结束临时预览 | 沿用成员收集，新增动画时要协调临时位移和基准位置，避免彼此覆盖 |
| [RSC2](./scene-protocol.md) 与 [自绘入口](../runtime/packages/renderer/index.ts#L40-L59) | SceneView 目前只收 Rect。Web 使用 [CanvasKit 软件表面](../runtime/packages/platform-web/raster.ts#L51-L64)，Windows 使用 [SkiaSharp](../runtime/packages/platform-windows/SceneView.cs#L26-L54) | 一条普通工具栏不必变更矩形协议。场景内效果可以另立后续能力 |

**一个容易误判的地方。** [流程白板](../example/react/flowboard/App.tsx#L91-L113) 的卡片和连线使用普通控件与 Path。给 SceneView 加上 Skia blur 不能使这块白板上的浮动提示获得背景。反过来，Web 宿主只需在正确层位的 `box` 上设置 `backdrop-filter`，文字自然由后面的兄弟节点绘制。即使 JSX 结构相同，给 box 设置 `transform` 也只能移动底板。

### Web、Windows 与自绘分别如何处理

- **Web。** 在底板上设置 `backdrop-filter: blur(12px) saturate(1.2)`，叠加 `rgb(255 255 255 / 62%)`，圆角裁剪。用 [CSS 支持检测和背景根规则](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter)检验实际宿主。在透明度小于 1、遮罩、别的滤镜或模态层附近需专门复测。最近的 backdrop root 会限制取样范围。[Filter Effects 2](https://drafts.csswg.org/filter-effects-2/) 仍是草案，尤其要实测边缘和嵌套。按需适配 [减少透明度](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-transparency)与[减少动效](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion)。
- **Windows。** 当前宿主是 WPF。[BlurEffect](https://learn.microsoft.com/en-us/dotnet/api/system.windows.media.effects.blureffect?view=windowsdesktop-10.0) 处理目标纹理。可把白板明确分成独立的源 Visual 与浮层，用 [VisualBrush](https://learn.microsoft.com/en-us/dotnet/api/system.windows.media.visualbrush?view=windowsdesktop-10.0) 映射源区域，模糊副本并裁剪。避免源包含浮层自身。[WinUI 3 的应用内 Acrylic](https://learn.microsoft.com/en-us/windows/apps/develop/ui/in-app-acrylic) 不能直接当作 WPF 控件属性。该路径有待原型验证，未验证时用实色。
- **自绘。** 已经在同个目标上绘制的内容，可通过 [SkCanvas::SaveLayerRec 的 fBackdrop](https://api.skia.org/structSkCanvas_1_1SaveLayerRec.html) 处理。先限制输出范围，再合成背景、颜色层和前景。这个表面看不到随后的 DOM、原生输入框或独立视频表面。Flutter 的 [BackdropFilter](https://api.flutter.dev/flutter/widgets/BackdropFilter-class.html) 与 [ImageFiltered](https://api.flutter.dev/flutter/widgets/ImageFiltered-class.html) 也是两种不同输入。共享背景结果时要避免把相互覆盖、需要依次取样的玻璃错误合并。

<a id="style"></a>

## 6. 新样式写法提案

**推荐两个入口，内部只保留一种属性语义。** 样式表适合可复用的静态规则。TS 对象可以组合类型安全的材质、状态、手势、主题和物理参数。两个入口都应在 React 提交后得到相同的目标值。业务组件不需要判断平台。

### 最短路径，表达想要的结果

~~~tsx
// 提案。现有 Nuo 尚无 material、style 和 motion 属性。
<Row radius={20} padding={[12, 20]}
     material="frosted"
     style={{ translateY: raised ? -96 : 0 }}
     motion={{ translateY: spring({ stiffness: 420, dampingRatio: 0.82 }) }}>
  <Text>卡片位移</Text>
  <Button onPress={toggle}>切换</Button>
</Row>
~~~

`material="frosted"` 表示普通自适应毛玻璃。iOS 首选系统材质。Web 与 Android 使用经过设计校准的预设。宿主无法取得背景时选主题中高对比度的实色底板，保留边线、尺寸、按钮、焦点顺序。无须在业务 JSX 中写系统分支。

### 在浏览器里直接试的标准 CSS

这个亮色示例可以单独用于 Web。把 `.glass` 放在有图案或文字的背景上。默认使用实色底色，浏览器支持滤镜时再启用透明度。移除滤镜时也要同步恢复实色。

~~~css
.glass {
  color: #102d2a;
  background: #f4f8f6;
  border-radius: 20px;
  border: 1px solid rgb(150 178 168 / 50%);
}

@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass {
    background: rgb(255 255 255 / 62%);
    -webkit-backdrop-filter: blur(12px) saturate(1.2);
    backdrop-filter: blur(12px) saturate(1.2);
  }
}

@media (prefers-reduced-transparency: reduce) {
  .glass {
    background: #f4f8f6;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
~~~

按 8 位 sRGB 通道估算，白色底板不透明度 62% 叠在纯黑上约为 `#9E9E9E`。`#102D2A` 文字与之对比度约 5.48∶1。这个算例解释了为什么底色和文字需要一起选。实际混色、饱和度和字重仍需测量。

### 需要控制参数时，写静态 CSS 或等价的类型化样式（提案）

~~~css
/* toolbar.nuo.css，编译期子集提案 */
.bar {
  border-radius: 20px;
  padding: 12px 20px;
  background-color: rgb(255 255 255 / 62%);
  backdrop-filter: blur(12px) saturate(1.2);
  transition: transform 240ms cubic-bezier(.2, 0, .2, 1);
}
.raised { transform: translateY(-96px); }
~~~

~~~tsx
// 两种入口选择其一。示意同一底板及状态的两种写法。
import sheet from './toolbar.nuo.css'

const fromCSS = <Row style={[sheet.bar, raised && sheet.raised]}>{children}</Row>

const bar = defineStyle({
  radius: 20, padding: [12, 20], background: '#FFFFFF9E',
  backdrop: [blur({ sigma: 12 }), saturate(1.2)],
  transition: { transform: timing(240, cubicBezier(.2, 0, .2, 1)) }
})
const fromTS = <Row style={[bar, { translateY: raised ? -96 : 0 }]}>{children}</Row>
~~~

| 需要统一的语义 | 第一版建议 |
| --- | --- |
| CSS 的位置 | 在 [compileApp](../runtime/scripts/build.mjs#L24-L43) 增加 `.nuo.css` 加载器，把单类规则编成 JS 中的常量表。使用 CSS 解析器，未知属性和不支持的单位给出文件、行列和原因。既有页面继续使用 props |
| 层叠 | 主题默认值 → 样式数组从左到右 → 显式 props。同一阶段后写覆盖前写，忽略 false 和空项。几何变换和滤镜保留函数顺序。首版不依赖 DOM 选择器、后代规则或浏览器隐式继承 |
| 单位 | CSS px 是框架逻辑长度。Android 宿主按密度转物理像素，iOS 先用点，纹理路径再按实际 render scale 换算。颜色入口统一成现有 RGBA 格式。上例 62% 量化到 8 位为 158 |
| 背景和自身 | `filter` 处理自身或一个实际合成组。`backdrop-filter` 只处理先前可见的合成结果。v1 可只开放后者与明确的 `blur → saturate` 组合。全组自身模糊需要真实分组 |
| 材质和滤镜 | 同一底板只允许一种来源，`material` 与显式 `backdrop` 冲突时报错。前者按平台风格，后者要求数值控制。iOS 若只有系统风格，显式滤镜应按声明的回退策略处理，向调试器报告实际选择 |
| 动画和状态 | `transition` 处理两次目标变化。TS 额外支持 spring、手势进度、可中断的多个属性联动。按下或聚焦等状态可由宿主切换事先编译好的变体。支持的值和单位有限，拒绝未经定义的自动插值 |
| 宿主能力 | 主机可报告 `systemMaterial`、`viewBackdrop`、`sourceBlur`、`surfaceRegions`、`windowBlur` 等独立能力。再按节点的实际背景来源、设备设置和分配结果决策。缺失能力时先向旧宿主下发可读实色，避免旧宿主只忽略新属性而留下透明底板 |

这里无需规定新二进制包。第一步可用带版本的可序列化效果表，按宿主 token 关联。内含材质或滤镜、主题回退、动画目标与时序，禁止 JS 闭包、原生对象和 GPU 指针进入消息。没有相关能力的宿主仍能接收旧控件帧。后续如有跨进程或回放需求，再稳定编码。

### 让动效不依赖 React 每帧重算

~~~text
CSS 静态表 / TS 对象 / 旧 props
        ↓  解析、合并、校验，在提交时对比目标值
        ├─ 尺寸和排版 → PUI1 / Pretext → 基准坐标
        ├─ 填色和材质 → Widget / 效果表 → 宿主选择背景
        └─ 位移和时序 → 动画器或手势 → 展示变换 → 绘制、输入、无障碍
~~~

1. **布局和视觉更新分开。** 宽度、内边距或字号变化要考虑布局与断行。位移、缩放、旋转和底色强度通常只改展示。背景模糊即使不触发布局，也会增加采样和合成成本。初版固定 σ，优先移动浮层或调整染色。
2. **只启动已提交的目标。** 给动画记录 `token + 挂载代次 + 属性 + 提交序号`。丢弃的 React 候选树不能创建动画。无关的重新提交、对象引用变化不得重启动画。节点删除后取消时钟和回调，过期完成通知不能影响新节点。
3. **展示值与目标值分开。** 原生支持且只涉及单一视图时可以下发一次目标。Web 可用 [Web Animations API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Animations_API)，移动端可用前述动画器。需要同轨迹的多控件和连线才由共享求解器一次计算、批量提交。Wasm 本身不提供刷新时钟，也不会自动把同步调用移到别的线程。
4. **把一条工具栏当作一组。** 可先在布局遍历时记录 `group → memberTokens`。纯平移先逐成员应用同一增量，保留现有命中。旋转、缩放要有共同原点。组透明度、复杂裁剪和组合滤镜要有实际的合成层，逐个成员乘 alpha 会使重叠区域变色。
5. **只有一个写入方。** [Web 的样式更新](../runtime/packages/platform-web/widgets.ts#L32-L39)会清空 transform，[拖动补丁](../runtime/packages/platform-web/widgets.ts#L225-L241)又会写入 transform。将基准位置、动画位移和手势增量统一合成。按下时捕获当前展示值，手势接管同一属性，松手时平滑交给弹簧或落到新基准。不要把一段位移应用两次。
6. **背景按实际画面更新。** 只有 RSC2 图元变化时，[当前渲染器会跳过整页提交](../runtime/packages/renderer/index.ts#L89-L98)。若自绘画布是玻璃的源，不能只在 `host.render` 刷新玻璃。源启用、PDG1 移动、滚动或玻璃自身移动都可能触发更新。手工命中按当前展示矩阵做逆变换，原生已完成坐标转换的事件不再重复转换。

<a id="evidence"></a>

## 7. 两个会改变实现选择的实验

### 现有白板上的背景模糊

使用 Edge 159.0.4402.55，离线 1120 × 720，DPR 1。把底板、图标和提示文本这三个独立节点上移 312 个 CSS px，提示框尺寸为 456 × 40。在同一版白板内切换样式，直接比较截图的 RGB 像素。

| 检查 | 本次观察 |
| --- | --- |
| `blur(0px) saturate(1)` 切换到 `blur(12px) saturate(1.2)` | 提示框内 18,240 个像素中有 13,046 个变化。框外 788,160 个像素均相同 |
| 从提示条正中按下，横拖 0、60、120、180 px | 四个采样点都命中 `card-c`。卡片 x 从 449.5 到 629.5，提示文字的位置和尺寸不变 |
| 仅观察提示框内不含文字的固定 227 × 6 样带 | 三段移动分别改变 1,357、1,362、1,234 个像素。底板采样了正在变化的画面 |
| 松手并撤销 | 卡片回到起点。提示框内与拖动前逐像素相同 |

直接从 `none` 切到玻璃时，框外也有像素变化，集中在文字等边缘。改用零模糊滤镜作为对照后消失。这里保留两种结果，不能据此断言某个浏览器内部合成机制。测试比较的是整套样式变化，包含饱和度调整。只验证了无交互提示的穿透命中，工具条上的实际按钮需要独立测试。

### CanvasKit 自绘的失效范围

使用当前依赖 `canvaskit-wasm@0.42.0`，在 Node 中创建 320 × 164 的软件表面。白底上的黑色竖条宽 18 像素，从 x=132 移到 156。圆角玻璃覆盖 (40, 22) 起的 240 × 120 区域，前景另画 30 × 16 的不透明绿块。每个状态从头绘制，再比较两帧。新旧黑条的最小外接框为横向 [132, 174)，贯穿整个高度。

| σ，物理像素 | 两帧变化像素 | 外接框以外仍在变化的像素 |
| ---: | ---: | ---: |
| 0 | 5,536 | 0 |
| 4 | 8,544 | 2,384 |
| 8 | 10,704 | 4,544 |
| 12 | 13,104 | 6,944 |
| 16 | 15,504 | 9,344 |

所有样本的绿色前景 480 个像素均保持目标值。若只重绘对象新旧位置的外接框，σ=8 这一组会遗漏 4,544 个变化像素。现有 [raster.ts](../runtime/packages/platform-web/raster.ts#L7-L46) 的 2 像素抗锯齿余量无法覆盖这种依赖。这是给**未来场景内玻璃**的证据，现有 Rect 协议没有玻璃操作。

建议第一轮遇到源变化就重算受影响的整块玻璃，并与全量绘制比对。下一轮再做局部优化。可用 `输出脏区 ≈ 玻璃可见区 ∩ 扩张(源脏区, 采样范围)` 估计受影响范围。重绘时还要为这片输出准备足够的输入像素，避免在裁片边缘制造接缝。玻璃移动还需恢复旧位置并绘制新位置。多层效果按实际依赖顺序传播。此次五组样本在 3σ 外无差异，它只是该实验观察，不能作为跨后端保证。遇到无法证明边界的滤镜，应扩大范围或完整重画。

### 复跑与后续验收

已有 Nuo Web 白板产物和 runtime 依赖时，在仓库根目录执行下列命令。缺少构建产物时先按[开发指南](../runtime/README.md)构建 flowboard。脚本复用 runtime 的 Playwright 和 CanvasKit，默认使用 Edge，可由 `NUO_BROWSER` 指定 Chromium 可执行文件。输出写入 `runtime/build/glass-research/check/`，保留文档引用的样本。

~~~powershell
node benchmarks/materials/check.mjs
~~~

[交互页](../benchmarks/materials/index.html)可直接从本地打开。用鼠标或手指横拖，或聚焦位置滑条后用方向键控制。选择弹簧，连续两次点移动按钮可观察中途改变目标。浏览器模拟检查包括 320 至 1920 px 的十种宽度、横拖后立即点击、竖向滚动、反向、深色和系统偏好回退。此页不模拟原生平台渲染器。

| 接下来要判断的事 | 验证方法 |
| --- | --- |
| 背景来源是否正确 | 同一张黑白斜线、文字、照片及透明边缘测试图。分别让背景移动、玻璃移动、两者同时移动。增加同窗控件、独立表面、模态视图、嵌套和圆角，各自验收 |
| 内容是否好读 | 浅深色和最亮、最暗背景下检查文字与焦点。普通文字对比度可采用 [WCAG 2.2 的 4.5∶1](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 作为产品标准，不能仅对设计稿中的底色计算。检查无障碍偏好在运行中切换 |
| 输入与动画是否一致 | 中途反向、回弹中再次按下、取消、页面卸载、恢复和切换 DPI。实际按钮、输入框、触控及读屏框对齐。记录 React 提交、PUI1 和文字测量次数，单纯位移动画中间帧以三者均不增加为目标 |
| 真机是否流畅 | 发布构建，对比实色、只染色、固定模糊、动态 σ 四组。建议相同轨迹预热后各跑 3 次 × 30 秒，比较 p50/p95/p99、卡顿、CPU/GPU、内存和温升。分别测一条、多个不重叠及多个重叠工具条 |
| 在哪里花了时间 | Android 用 [Macrobenchmark FrameTimingMetric](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-metrics) 与系统追踪，iOS 用 [Instruments 的卡顿分析](https://developer.apple.com/documentation/xcode/understanding-hitches-in-your-app) 区分提交和渲染。60 / 120 Hz 的刷新间隔约 16.7 / 8.3 ms。不要把 JS 耗时或 Activated 回执当作实际呈现延迟 |

**建议下一次实现的顺序**是先让普通 Row 支持 `material="frosted"` 和主题回退，拿当前白板验证静止提示与移动背景。再加一组有真实按钮的可中断位移动画，检查拖动和命中。随后把静态 CSS 编译到这一套已经验证过的属性。最后单独评估 SceneView 内部的滤镜和脏区传播。这样每一步都有可以看见、可以测量的结果。
