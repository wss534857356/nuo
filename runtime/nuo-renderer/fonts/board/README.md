# Nuo Board SemiBold

[Board.ttf](Board.ttf) 为白板的可编辑标题提供静态 TrueType 字形。它由 Google Fonts 的 Noto Sans SC 2.004-H2 派生，固定字重 600，保留 `glyf` 轮廓和水平字距。每 em 为 1,000 单位。文件为 6,183,056 字节，约 5.90 MiB。

## 来源和许可

字体使用 [SIL Open Font License 1.1](OFL.txt)。原作者保留名称 `Source`。派生字体已改名为 Nuo Board SemiBold，保留作者与版权信息，字体的 `name` 表第 13 项也包含完整许可。发布时请随字体附上原始 [OFL.txt](OFL.txt)。

Google Fonts 修订为 [a85815a42757630ce188fdad368c2dfc444d4773](https://github.com/google/fonts/tree/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc)。

| 文件 | SHA-256 |
| --- | --- |
| [NotoSansSC&#91;wght&#93;.ttf](https://raw.githubusercontent.com/google/fonts/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf) | `a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da` |
| [上游 OFL.txt](https://raw.githubusercontent.com/google/fonts/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc/OFL.txt) | `1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9` |
| [Unicode 17.0.0 Unihan.zip](https://www.unicode.org/Public/17.0.0/ucd/Unihan.zip) | `f7a48b2b545acfaa77b2d607ae28747404ce02baefee16396c5d2d7a8ef34b5e` |
| 生成的 Board.ttf | `bffbbc3cdc4418205fe9bf69b1ee6813cdd33c17d3f3066231a0264a88205848` |

## 覆盖范围

[构建脚本](build.py) 读取 [Unihan 字符映射](https://www.unicode.org/reports/tr38/#kTGH) 中的 `kTGH`、`kGB0`、`kGB1`、`kBigFive` 并取并集，共 16,207 个汉字，含《通用规范汉字表》全部 8,105 字。它也保留源字体在 U+0000–33FF、U+F900–1FFFF 中已有的映射，包括可打印 ASCII、Latin-1、中文标点、全角字符和常用符号。

最终覆盖 19,317 个码位，含 18,867 个字形。空白字形覆盖 U+0020、U+00A0、U+2002、U+2003、U+3000。部分生僻字和 emoji 缺字，可用 U+25A1（□）或第 0 号字形提示，编辑时保留原文。

## 复现

在仓库根目录使用 Python 3.11 与 FontTools 4.69.1。以下命令把依赖和下载缓存放在忽略的 `runtime/build/board-font` 目录中。

```powershell
uv.exe pip install --python python.exe --target runtime/build/board-font/tools fonttools==4.69.1
$env:PYTHONPATH = 'runtime/build/board-font/tools'
python.exe runtime/nuo-renderer/fonts/board/build.py
```

脚本验证三个输入的 SHA-256，裁剪字符、移除提示指令和竖排表，固定 `wght` 轴并保留上游时间戳。输出写入本目录。已有字体可直接用于构建，运行白板无需联网。
