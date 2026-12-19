# Nuo Studio · 纯 Rust 应用验证

[应用源码与构建](../../../runtime/nuo-renderer/studio/README.md) · [Windows 交互](./native-checks.json) · [浏览器交互](./web-checks.json) · [首帧内存采样](./memory-results.json)

## 200 卡全览的 Windows 内存

以下内存数据采自加入短片页之前的版本，未测量视频解码或播放时的内存。

2026-12-19，Core i7-9700K，GeForce RTX 2070 SUPER，DX12，1140 × 740 物理像素。两组各启动三次独立的隐藏窗口，交替顺序。首帧呈现确认后等待 3 秒，再间隔 500 ms 采样三次。先取每轮中位数，再取三轮中位数。测量阶段不回读像素。

| MiB | React + Node + Rust | Nuo Studio |
| --- | ---: | ---: |
| Rust 进程私有提交量 | 138.92 | 135.28 |
| Node 进程私有提交量 | 128.44 | 无此进程 |
| 同一时刻私有提交量之和 | 267.36 | 135.28 |
| Rust 工作集 | 104.70 | 107.65 |
| Rust 专用显存 | 43.63 | 43.61 |
| Rust 共享 GPU 内存 | 41.62 | 30.62 |

**合计私有提交量下降约 49.4%**，专用显存基本持平。私有提交量包含可能未驻留的内存，不能当作工作集。Node 仅用于启动测试和采样，Studio 的统计只计原生进程。旧版计入实际承载应用的 Node 进程。

旧版使用 [200 卡 React 样例](../two-hundred/fixture.mjs) 和独立 Rust 渲染进程。新版的白板使用同样数量的卡片、三条初始连线、中文字体及同一系列 DX12 绘制后端，同时保留文档和动态模型。视口布局、工具条、字形缓存、绘制指令和应用实现有差异。该实验测量两个完整实现的内存差异，无法从中单独分离 React 或 V8 的开销。

![Studio 白板](./native-board.png)

## 交互和画面

[动效检查](./check-motion.mjs) · [三端记录](./motion-checks.json) · [操作录像脚本](./record-motion.mjs)

固定以 60 Hz 驱动三端相同的交互序列，验证按钮悬停、连续导航、镜头反向、任务进度、列表滚动、快速点赞取消、撰写面板以及中途关闭动效。测试对照过渡的中间值、最终状态和静止后的帧数。Edge 还用真实帧回调验证系统减弱动态效果开关与中间画面。Windows 系统设置由 Win32 读取，自动验证使用隐藏 DX12 窗口与模拟的偏好参数，没有改动系统设置。

Rust 逻辑单测覆盖白板、文档、动态和短片。原生探针在隐藏窗口中给共享逻辑投递输入、读取 DX12 纹理，并校验存档往返。浏览器脚本在离线 Edge 中通过鼠标、键盘、Chromium 输入法组合接口及模拟粘贴事件操作页面。分别验证 WebGPU 与 WebGL2，并重载检查本地存储。没有接入公网。

两种 Web 后端与 DX12 的三个首页在本机这一组测试中的 RGB 平均绝对差均为 0。比较使用实际 1140 × 740 画面，剔除网页外框四角各 20 × 20 区域。窗口系统的真实输入法候选框、系统剪贴板和不同显示缩放仍需设备验证。

[短片播放检查](./check-video.mjs) 在 DX12、WebGPU 和 WebGL2 上验证暂停、跳转和自动切片。浏览器还对比跳转前后的视频区域像素，检查两轮拖动后纹理条目数保持稳定。[播放器与录屏素材](../../../example/short-video/)

![Studio 文档](./native-document.png)

![Studio 动态](./native-feed.png)

## 显示密度验证

在 Edge 上分别使用 1、1.25、1.5、2、3 倍设备像素比测试 WebGPU 和 WebGL2。画布的逻辑大小不变，两倍密度时实际绘制 2280 × 1480 像素。测试覆盖缩小与恢复窗口、选区保留、文字替换、切换动态页和白板缩放。[验证记录](./dpi-checks.json) 中 intermediateFraction 是指定正文区域内中间覆盖度像素占有墨迹像素的比例，仅用于比较相同字体、内容和显示密度的截图。此前的内存数据为一倍分辨率下的历史测量。

两倍密度下的原版与新版截图如下。

![原版文字](./text-before.png)

![按设备像素绘制的文字](./text-after.png)

## 复跑

先构建 Studio，并按旧版 [Windows 构建说明](../../../runtime/nuo-renderer/README.md)准备 Flowboard 的程序和 Node 宿主。自动化使用 Node 24.9+、runtime 目录内锁定的依赖及本机 Edge。

~~~powershell
# 仓库根目录，系统 PATH 应包含 Rust
cargo test --manifest-path runtime/nuo-renderer/studio/Cargo.toml --locked --lib --no-default-features --features desktop
node benchmarks/flowboard/studio/check-native.mjs
node benchmarks/flowboard/studio/check-web.mjs
node benchmarks/flowboard/studio/check-video.mjs
node benchmarks/flowboard/studio/check-motion.mjs
node benchmarks/flowboard/studio/check-dpi.mjs
node benchmarks/flowboard/studio/memory.mjs
node benchmarks/flowboard/studio/memory.mjs --verify
~~~

录制可另运行 `node benchmarks/flowboard/studio/record-motion.mjs`，需要 Edge、FFmpeg 和 ffprobe。录制程序驱动离线 WebGPU 页面，按固定帧间隔捕获实际应用画面并叠加指针。视频帧率不能用来估算实时绘制性能。首帧内存表保留此前的测量结果，本轮重构没有重新测量内存。

先跑原生测试，浏览器测试需要它产生的实际画面作为对照。可通过环境变量 `NUO_STUDIO_EXE` 指定原生测试程序的绝对路径。交互记录与截图输出到 `build/`，本目录顶层保留本次归档。若要重现清晰度对比，将旧版 HTML 保存到本目录下的 `build/pre-dpi.html`，再给 `check-dpi.mjs` 追加 `--compare`。内存脚本会覆盖 `memory-results.json`，只复核数据可直接运行最后一行。
