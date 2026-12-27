# 本机播放优化复验

2026 年 12 月 23 日。Windows 10.0.19045，NVIDIA GeForce GTX 1070 Ti，Chrome/159.0.8154.113 和 Edge/159.0.4402.78。与[上一轮本机报告](CURRENT-PC.md)比较，套件运行在同一台机器，采用相同的八份素材、场景脚本、测量参数与冻结的 WebGL2 2.40.0。

**本机综合验收未通过，通过 0/16 组。** 每组包含 11 类观测、采样点、整帧、HYA 重复性、资源回收和性能采集完整性。缺少观测的要求仍计为未通过。该判定不代替双机发布验收。

- Chrome 完成 274/274 对整帧对比。整帧通过数从 102 增至 132，采样点通过数从 272 变为 274。资源回收通过 8/8，性能记录完整 8/8。
- Edge 完成 274/274 对整帧对比。整帧通过数从 102 增至 132，采样点通过数从 272 变为 274。资源回收通过 8/8，性能记录完整 8/8。

## 性能

表中为 HYA 在本机前后两次独立计时的实测值，单位为毫秒。首帧含首次加载与初始化。每个场景预热 5 次，CPU 记录 120 帧，GPU 记录 30 次。P95 衡量 CPU 耗时，不能单独用来推算最终帧率。无另设的性能合格线。

| 素材 | Chrome CPU P95 | Edge CPU P95 | Chrome 首帧 | Edge 首帧 |
|---|---:|---:|---:|---:|
| Police Files | 33.33 → 18.08 | 17.05 → 17.06 | 10596 → 3847 | 7783 → 3978 |
| Inventory | 79.13 → 54.64 | 76.91 → 59.92 | 16497 → 7637 | 15747 → 8049 |
| Joystick | 16.28 → 1.95 | 14.54 → 2.23 | 1229 → 940 | 1008 → 616 |
| Grid Placement | 1.61 → 1.62 | 1.75 → 2.26 | 931 → 968 | 589 → 564 |
| Eight Planets | 65.73 → 44.27 | 54.16 → 43.64 | 12118 → 6314 | 11660 → 6553 |
| Text Fit | 81.41 → 78.66 | 76.22 → 77.53 | 1693 → 1559 | 1393 → 1336 |
| Text Style Background | 0.72 → 0.73 | 1.00 → 0.90 | 1327 → 1280 | 950 → 966 |
| Double Library | 1.32 → 0.70 | 0.79 → 0.65 | 1057 → 1055 | 647 → 635 |

生产播放器首次收到输出视口后才生成矢量覆盖纹理，避免创建默认分辨率的中间位图。折叠到零尺寸的初始姿态仍会生成可供快照使用的纹理。对 JSON 字节预算中的纯 ASCII 片段直接计数，其他内容继续按 UTF-8 编码。

Joystick 的实心矩形在片元着色器中直接计算两个底角的覆盖率。适用路径为顺时针、无描边、无羽化且无合成裁剪的矩形。原来的图像裁切和复杂轮廓路径保留。

Joystick 的 CPU P95 分别下降 88.0% 和 84.6%，整帧保持 34/34。三个大场景的首帧耗时下降约 44%～64%，Inventory 仍需约 7.6～8.0 秒。Text Fit 仍需约 78 毫秒，Edge 的 CPU P95 从 76.22 增至 77.53 毫秒。Edge 的 Grid Placement 从 1.75 增至 2.26 毫秒。单次实测未区分小幅波动与持续性退化。

## 全分辨率画面

每组回放两遍，RGBA 单通道差不得超过 2/255，超差像素占比上限 0.001，全局 SSIM 下限 0.9995。箭头左侧为上轮，右侧为本轮。

| 素材 | 每浏览器帧对数 | Chrome 通过 | Edge 通过 | 单帧最多超差像素（Chrome / Edge） | 最大通道差（Chrome / Edge） |
|---|---:|---:|---:|---:|---:|
| Police Files | 34 | 0 → 0 | 0 → 0 | 29 / 29 | 52 / 52 |
| Inventory | 34 | 0 → 0 | 0 → 0 | 357 / 357 | 77 / 77 |
| Joystick | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 2 / 2 |
| Grid Placement | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 0 / 0 |
| Eight Planets | 36 | 0 → 0 | 0 → 0 | 56 / 56 | 86 / 86 |
| Text Fit | 34 | 0 → 0 | 0 → 0 | 25 / 25 | 69 / 69 |
| Text Style Background | 34 | 0 → 30 | 0 → 30 | 2 / 2 | 51 / 51 |
| Double Library | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 2 / 2 |

字形拟合与带背景的文本先在字体局部坐标升阶二次曲线，再以单精度缩放和平移。相邻圆角间长度为零的线段按正 X 方向构造连接，修正了竖屏背景描边的覆盖偏差。

### 区分参考端变化与播放器变化

上轮参考端的共享 WebGL 图集会保留之前的尺寸。Inventory 第二轮首帧的图集高度为 2560，首轮只有 768。本轮画面对照为每轮参考端创建独立浏览器环境，仍加载相同的官方 JS、WASM 与输入，保留所有时刻及像素阈值。计时和 HYA 输出不使用参考图集。

下表只统计前后两次官方整帧 SHA-256 完全一致的时刻。超差像素为这些帧对中任一通道差超过 2 的像素累计数，同位置跨帧会重复计数。正式结果仍包含所有帧对。

| 素材 | 参考帧相同（Chrome / Edge） | Chrome 累计超差像素 | Edge 累计超差像素 | HYA 帧相同（Chrome / Edge） |
|---|---:|---:|---:|---:|
| Police Files | 32 / 32 | 835 → 835 | 835 → 835 | 34 / 34 |
| Inventory | 32 / 32 | 9560 → 9560 | 9560 → 9560 | 34 / 34 |
| Joystick | 32 / 32 | 0 → 0 | 0 → 0 | 30 / 30 |
| Grid Placement | 34 / 34 | 0 → 0 | 0 → 0 | 34 / 34 |
| Eight Planets | 34 / 33 | 1246 → 1158 | 1207 → 1122 | 8 / 8 |
| Text Fit | 31 / 32 | 642 → 538 | 661 → 555 | 0 / 0 |
| Text Style Background | 32 / 32 | 35 → 3 | 35 → 3 | 0 / 0 |
| Double Library | 34 / 34 | 0 → 0 | 0 → 0 | 34 / 34 |

Inventory 两轮开场的图集高度都从 768 开始，采样均通过。两款浏览器上，34 帧 HYA 输出与上轮逐字节一致，单帧最多超差像素由 33,390 降至 357，变化来自参考端隔离。对齐同一参考帧后，两次的累计超差像素数均为 9,560。该素材的绘制偏差仍待修复。

Text Style Background 新通过 30 帧。剩余两轮各有两个时刻超差，分别为起始帧的两个像素和 125 毫秒处的一个像素，后者坐标为 (489, 88)。Text Fit 在相同参考画面下的累计超差像素减少约 16%，但所有帧仍超过单通道上限。Police Files、Inventory、Eight Planets 仍无整帧通过。

本轮 16 组 HYA 的两轮回放在相同时刻的整帧哈希和采样哈希均一致。部分官方参考画面在两轮间仍有细微变化，未从验收中排除。

## 验收缺口

两端都缺少作者对象绘制顺序和活动状态层的成对观测，16 组无法达到综合通过要求。每款浏览器还有四个场景缺少成对的键盘按下结果。Double Library 在 625 毫秒时指针按下的坐标一致，参考端记录已分发，HYA 记录无接收者。Police Files 有音频资源但缺少成对的调度观测。

## 回归与安装版本

主仓使用 shader-language 生成着色器。类型检查、构建、架构边界、API、发布产物检查均通过。主仓全量测试首次遇到临时符号链接权限错误，获准在本机重跑后 3,281 项全部通过。转换工具 347 项测试和能力清单校验通过。AnimationEditor 的 120 项测试、构建、架构边界及 10 组 WebGPU 用例通过。

私有包 `0.1.5-workspace.5` 的 SHA-256 为 `451891b4b65420269d738cb2d65db7e7e948b63246e89ac3e402475504d7ce4a`。安装后 998 个公开文件与设备套件一致。编辑器项目保存、重开及重新导出 8/8 通过。使用 2.57.1 选项独立转换后，6/8 份字节完全相同。Inventory 和 Eight Planets 存在双精度尾差，转为 Float32 后差异为零，严格摘要仍未通过。

预览版和安装版分别重新转换全部 644 份输入。614 份均通过 Chrome WebGPU 的 128×128、DPR 1 双帧播放与资源释放检查，213 份无诊断。其余 30 份因未知对象 13 份、未知属性 7 份、资源许可 8 份、目录表异常 2 份而拒绝。双帧检查只验证基本播放。

## 证据和复核

[本机判定](test/evidence/playback-optimization/acceptance.json)、[逐场景设备记录](test/evidence/playback-optimization/fidelity.json)、[同一参考画面下的差异](test/evidence/playback-optimization/replay-delta.json)、[安装版回归](test/evidence/playback-optimization/coverage.json)、[预览版回归](test/evidence/playback-optimization/preview.json)、[编辑器导出](test/evidence/playback-optimization/editor.json)。

在本目录中用本机原始证据重算。验收程序在存在缺口时返回非零，仍会写入判定和输入摘要。

```powershell
$p = 'artifacts/perf8'
$sha = '9019b47dda06f4c168ab3ad82552912d461f79447a65ec54c47847321c87b982'
$out = 'test/evidence/playback-optimization'
$before = 'test/evidence/current-pc/fidelity.json'
node scripts/p4/current-pc.mjs "$p/kit" $sha "$p/current-a" $out $before
node scripts/p4/replay-delta.mjs $before artifacts/perf7/current-a $out "$p/current-a"
```

重新采集时改用新的空目录。设备采集结束并写入 finished.json 后，再执行整帧对照。用新目录替换前面两条复核命令的本轮原始目录。

```powershell
$source = '../../../.tmp-rive-runtime-g10'
node "$p/kit/device.mjs" a $sha "$p/recheck-a" $source
node scripts/p4/full.mjs "$p/kit" $sha "$p/recheck-a" $source
```
