# Nuo Studio

[打开离线 Web 版](./build/index.html) · [启动 Windows 应用](./build/nuo-studio.exe) · [交互验证及内存对照](../../../benchmarks/flowboard/studio/README.md)

这是一份独立的纯 Rust 应用原型。白板、文档、动态和短片共用 [Studio](./src/lib.rs)、[事件接口](./src/api.rs)、[绘制工具](./src/ui.rs) 和 [GPU 批处理](../src/list.rs)。它不需要 React、Node、WebView 或内嵌 JS 引擎。Windows 直接执行本机代码。Web 把业务与绘制编译进 Wasm，由浏览器运行少量[平台绑定](./host.js)，负责初始化、帧回调、鼠标与键盘、输入法、剪贴板及本地存储。

## 使用

顶部「动效」开关控制全局过渡，并随本地工作区保存。浏览器启用 `prefers-reduced-motion` 或 Windows 关闭客户端动画时，界面显示「减弱」，优先遵循系统偏好，直接显示最终状态。

在顶部点击页面名称，或在原生窗口按 Ctrl+1、2、3、4 切换。浏览器可能保留这些快捷键，请使用顶部导航。

- **白板**　拖动卡片，从端口拖向另一张卡片建立连接。双击卡片改名，回车确认，Esc 取消。Shift 拖动框选，拖动选中卡片移动整组。空白处平移，滚轮以指针为中心缩放，点击全览显示全部 200 张。Ctrl+Z 撤销，Ctrl+Y 重做。
- **文档**　点正文输入文字，拖动选中范围。顶栏可切换正文、标题、列表、待办和引用。粗体、斜体、高亮支持局部文本，快捷键为 Ctrl+B、Ctrl+I、Ctrl+H。回车拆块，在块首按退格合并。点左侧大纲跳转。支持跨块选择、纯文本粘贴与撤销重做。
- **动态**　浏览 10,000 条本地示例，点击动态进入对话，点右上角发动态。Enter 发布到本地，Shift+Enter 换行。支持回复、关注、点赞、收藏、话题和筛选，Home / End 跳到首尾。没有账号服务、联网发布或云同步。
- **[短片](../../../example/short-video/)**　空格播放或暂停，左右方向键跳转一秒，上下方向键切片。可拖动进度条、点击倍速、选择不同的本地短片。

Web 在浏览器 localStorage 中使用键 `nuo.studio.1`。文件访问权限和浏览器设置会影响持久化。Windows 数据写在 `%LOCALAPPDATA%\Nuo\Studio\workspace-v1.json`。两端的存档独立。Web URL 可加 `?tab=doc`、`?tab=feed`、`?tab=video`、`?all`、`?temporary` 或 `?mode=webgl2`。Windows 可分别用 `--doc`、`--feed`、`--video`、`--all`、`--temporary` 启动。

## 动效与组件

白板、文档、动态和短片共用 [Rust 动效实现](./src/motion.rs) 和 [导航与交互组件](./src/controls.rs)。界面参考 Apple 的[动效](https://developer.apple.com/design/human-interface-guidelines/motion)与[材质](https://developer.apple.com/design/human-interface-guidelines/materials)设计指南，保留 Nuo 自己的图形和桌面交互方式。使用自绘渐变、半透明浮层与柔和阴影，未调用 Apple 系统组件或系统 Liquid Glass。

- 分段导航的选中背景可以中途改向。松开按钮后回弹，内容切换时短距离移动并淡入。
- 白板在移动时直接跟随指针，抬起和落下改变阴影与大小。撤销和重做让卡片与连线一起归位。滚轮围绕指针缩放，拖动可接管镜头。
- 文档大纲、格式选择、进度条、任务勾选和删除线有独立过渡。光标移动与输入保持即时。滚轮平滑滚动，按下鼠标可打断。
- 动态页支持筛选高亮、点赞脉冲、收藏抬起、关注按钮变换、对话切换、回复提示和发帖浮层。向下拖动发帖浮层顶端的短横条，短距离松手会回弹，下拉超过 125 点会收起面板，再次打开发帖可继续本次会话的草稿。列表只为当前可见的组件保留动画轨道。

Web 通过浏览器帧回调传入时间，Windows 通过 Winit 请求重绘。Rust 根据经过的毫秒数推进动画。目标达到后停止申请帧。动画状态独立于业务数据，切换效果设置不会改动撤销记录。固定步长只用于回归验证和演示录制。

## 构建

使用 Windows x64、MSVC、Rust stable、`wasm32-unknown-unknown` 和 wasm-bindgen CLI 0.2.130。脚本优先使用工作区本地 Rust 工具，也可以使用 PATH 上已安装的版本。构建这两个产物不需要 npm 或 Node。

~~~powershell
# 仓库根目录
.\runtime\nuo-renderer\studio\build.ps1
# 单独构建
.\runtime\nuo-renderer\studio\build.ps1 -Target windows
.\runtime\nuo-renderer\studio\build.ps1 -Target web
~~~

Windows 生成单个 `build/nuo-studio.exe`，使用 Winit 和 wgpu DX12。Web 生成单页 `build/index.html`，内嵌字体及 WebGPU 和 WebGL2 两种 Wasm，默认优先 WebGPU。分发时一并保留 [OFL 字体声明](../fonts/board/OFL.txt) 和 [JPEG 解码器许可](../../../example/short-video/jpeg-decoder-LICENSE.txt)。

## 边界

- 一个 UI 事件循环持有页面模型。输入在 Rust 中更新模型，由下一次帧回调重建当前可见的绘制指令。比较前后两帧公共前缀和后缀，只重绘变化范围内相交的内容。业务层与渲染器直接交换类型化数据，不经 JSON 序列化。存档及测试探针仍使用 JSON。
- 四页共用 1140 × 740 的逻辑坐标。Web 按页面可见尺寸和设备像素比生成绘制目标，Windows 跟随窗口实际像素。最高使用三倍分辨率。字形按最终像素大小栅格化，窗口缩放不会改变文本选区。窄屏使用横向滚动。自绘文字以中英文为主，按字素定位和编辑，暂未实现复杂文字塑形、系统级富文本剪贴板、屏幕阅读器语义树或多人协作。
- [白板](../../../example/board/mod.rs)使用同一份图模型切换镜头。[文档](../../../example/document/mod.rs)的局部样式随块持久化，最多 2,048 块、256 KiB 正文。[动态](../../../example/feed/mod.rs)只索引条目 ID 和偏移，按可见范围生成示例文本及绘制图形。示例文案会重复，个人帖子和回复分别限 240、100 个字素。
- 这是直接用 Rust 实现四类界面的验证工程。尚未引入通用 JSX 编译器、声明式宏或移动端宿主。
