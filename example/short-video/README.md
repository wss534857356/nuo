# 短视频播放

打开 [Nuo Studio](../../runtime/nuo-renderer/studio/)，点击顶部的「短片」。Web 版也可以在文件地址末尾加 `?tab=video`，Windows 版可用 `nuo-studio.exe --video` 直接进入。

![短片播放器](preview.png)

点击视频或按空格暂停和继续。拖动时间轴可以逐帧预览，左右键跳转一秒，上下键切换短片。点击右下角的倍速按钮可在 1、1.5、2、0.5 倍之间切换。单片结束后自动播放下一段，切离页面或窗口失焦时暂停。

## 一帧怎样显示出来

[播放器](mod.rs) 用实际经过的时间计算帧号。即使关闭界面过渡动画，短片也会按选定的速度播放。进度条拖到新位置时，播放器直接解码对应的 JPEG 帧。[绘制层](../../runtime/nuo-renderer/studio/src/ui.rs) 按帧号复用解码结果，[渲染器](../../runtime/nuo-renderer/src/list.rs) 把新像素写回同一块纹理。

三段素材来自 Nuo 自己的玻璃、万卡白板和 Studio 录屏，各 6 秒，736 × 420 像素，每秒 18 帧。Web 版把素材打包进离线 HTML，Windows 版嵌入程序。示例只处理这些固定规格的无声 Motion JPEG 片段，未接入音频、通用 MP4 解码或网络流。

[三端交互测试](../../benchmarks/flowboard/studio/check-video.mjs) 覆盖 DX12、WebGPU 和 WebGL2。
