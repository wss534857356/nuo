# Nuo 示例

## Rust · Nuo Studio

四个页面分别实现相同的 [Page 接口](../runtime/nuo-renderer/studio/src/api.rs)。窗口、输入和 GPU 绘制由 [Studio](../runtime/nuo-renderer/studio/) 提供。

| 示例 | 可以试什么 | Web 参数 | Windows 参数 |
| --- | --- | --- | --- |
| [白板](board/mod.rs) | 双击编辑，拖动连线，Shift 框选一组卡片 | `?all` | `--all` |
| [富文本](document/mod.rs) | 拆分段落，跨块选择，局部加粗，撤销 | `?tab=doc` | `--doc` |
| [动态](feed/mod.rs) | 浏览万条本地动态，发布、回复、收藏 | `?tab=feed` | `--feed` |
| [短视频](short-video/) | 播放三段录屏，拖动进度，切换倍速 | `?tab=video` | `--video` |

按 [Studio 构建说明](../runtime/nuo-renderer/studio/README.md) 准备工具后，在仓库根目录运行以下 PowerShell 命令。

```powershell
.\runtime\nuo-renderer\studio\build.ps1
.\runtime\nuo-renderer\studio\build\nuo-studio.exe --video
```

也可以用浏览器打开生成的 `runtime/nuo-renderer/studio/build/index.html`，在顶部切换页面。

## 独立演示

| 示例 | 入口 |
| --- | --- |
| [万卡白板](ten-k/) | [在线体验](https://wss534857356.github.io/nuo/) · [构建与对照](../benchmarks/flowboard/ten-k/) |
| [毛玻璃与液态玻璃](glass/) | [材质说明](../benchmarks/flowboard/ten-k/MATERIALS.md) |
| [Windows 原生白板和材质](windows/) | [运行原生示例](../runtime/nuo-renderer/) |
| [早期白板对照](legacy-board/try.html) | 下载仓库后直接打开 HTML |

## React

[计数器](react/counter/) · [番茄钟](react/pomodoro/) · [白板](react/whiteboard/) · [流程图](react/flowboard/) · [文字排版](react/typography/) · [材质](react/materials/) · [CPUI 组件库](react-cpui/)

在仓库根目录运行 `npm --prefix runtime ci` 安装依赖，再运行 `npm --prefix runtime run app -- --web` 构建 React 应用。详见 [运行指南](../runtime/README.md) 和 [CPUI 说明](../runtime/packages/react-cpui/)。
