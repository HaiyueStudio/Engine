# Rive 转 HYA 的画面与音频复验

2026-12-25，编辑器工作区包 `0.1.5-workspace.15`，正式参考运行时 Rive WebGL2 2.40.0。[本机验收](test/evidence/pass18/acceptance.json)通过 **8/16**，与[上轮](RIVE-PLAYBACK-17.md)相同。Chrome、Edge 各通过采样 274/274 帧、全分辨率 154/274 帧和资源清理 8/8。每个通道容差仍为 2/255，任一像素超差即判该帧失败。

## 逐像素结果

每款浏览器独立统计，两款浏览器结果相同。逐帧累计超差像素从 1,692 降到 792，减少 53.2%。Inventory 仍占 66.7%。[回放对比](test/evidence/pass18/replay-delta.json)同时统计了参考帧哈希不变的子集。Chrome 有 272/274 帧参考字节相同，Edge 有 273/274 帧相同。两端的 Inventory 参考帧全部相同。Edge 的 Eight Planets 在 35 帧同参考子集上从 166 降到 122。

| 素材 | 达标帧 | 上轮超差像素 | 本轮超差像素 | 最大通道差变化 | 原峰值处现差值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inventory | 0/34 | 1,384 | 528 | 9 → 4 | 1 |
| Eight Planets | 4/36 | 168 | 124 | 86 → 26 | 0 |
| Police Files | 0/34 | 106 | 106 | 8 → 8 | 8 |
| Text Fit | 14/34 | 34 | 34 | 6 → 6 | 6 |

[原峰值复查和新峰值](test/evidence/pass18/surfaces.json)使用相同重放序号、时间、分辨率和像素坐标核对。两款浏览器的旧峰值参考颜色均未改变。

- **Inventory** 的 125 毫秒画面 (139, 783) 已达标。剩余峰值出现在首帧 1280×720 的 (1167, 183)。每轮前两帧分别有 44、25 个超差像素，随后每帧为 13 个。圆角的锚点与控制点先在局部坐标中按单精度舍入。静态路径保留世界矩阵与形状逆矩阵的计算，九宫格变形在世界、切片局部和形状局部坐标之间逐步舍入。
- **Eight Planets** 的 875 毫秒画面 (916, 1105) 已逐通道相同。GPU 处理独立圆头线段时分别求正反切线，线身沿中线拆开，与端帽共享接点。圆角连接使用 Rive 对极角的近似算法决定段数，顶点沿实际转角分布。剩余峰值位于 750 毫秒、1170×2532 的 (1028, 1590)，不在原来的接缝处。
- 对照的 Rive 代码为 `3e488f072ff3047f61e22b42b398f244978157bb` 下的 `src/shapes/path.cpp`、`src/math/n_slicer_helpers.cpp`、`renderer/src/draw.cpp`、`include/rive/math/simd.hpp` 和 `renderer/src/shaders/draw_path_common.glsl`。运行时与转换器均未按素材名称、帧号或像素坐标分支。

## 输入音频

已准备好的即时事件从最新的混音帧播放，保留音源起点。解码未完成、显式时间、时间轴以及从挂起队列恢复的事件仍走原来的迟到策略。回归覆盖了时钟前进 512 帧时即时触发与显式时间的不同语义。

在 `scripts/p4/probe-audio-mix.mjs` 加 `--clock-step`，仅在独立浏览器测试页内阻塞事件调度的第一次读钟，等待真实音频时钟前进至少 512 帧。未改写播放节点的参数。48 kHz 下本次各次前进 512 帧，约 10.67 毫秒。

| 第 3、5、11、17 步点击 | 跳过的源采样数 | 对齐参考队列后的立体声相关系数 |
| --- | --- | ---: |
| [上轮包 Chrome](test/evidence/pass18/previous-load.json) | 823、470、470、470 | 0.0235 |
| [最终包 Chrome](test/evidence/pass18/mix-load.json) | 0、0、0、0 | 0.9315 |
| [最终包 Edge](test/evidence/pass18/edge-mix-load.json) | 0、0、0、0 | 0.9315 |

[Chrome 常规混音](test/evidence/pass18/mix.json)和 [Edge 常规混音](test/evidence/pass18/edge-mix.json)也通过。四次起播记录与当前混音帧的差均为 0，音量、速率、停止时间和重叠混音通过检查。Rive 回调相对离线重放的起音偏移为 1、2,049、2,049、2,049 个输出采样。未经队列对齐的相关系数约为 −0.0045。未给播放器增加固定延迟，未测量扬声器的物理延迟。Police Files 的正式场景仍未观测到 `audioSchedule`，补充测试没有改变其验收结论。

## 性能和覆盖范围

[正式采集](test/evidence/pass18/fidelity.json)使用毫秒。首帧取整，播放 CPU P95 保留两位小数。这是两次本机采集的结果，未设绝对时延门槛。Edge 的两份重点素材和 Chrome 的 Text Fit 均出现耗时上升。

| 浏览器 | 素材 | 首帧 | 播放 CPU P95 |
| --- | --- | ---: | ---: |
| Chrome | Inventory | 6137 → 6077 | 42.79 → 42.71 |
| Edge | Inventory | 6213 → 6658 | 45.72 → 49.34 |
| Chrome | Eight Planets | 6091 → 6128 | 32.16 → 31.84 |
| Edge | Eight Planets | 6234 → 6580 | 30.23 → 36.53 |
| Chrome | Text Fit | 1379 → 2042 | 38.92 → 64.76 |
| Edge | Text Fit | 1132 → 1205 | 39.43 → 44.94 |
| Chrome | Police Files | 3204 → 2877 | 16.13 → 14.61 |
| Edge | Police Files | 2972 → 3216 | 14.29 → 17.08 |

[开发版](test/evidence/phase-coverage.json)与[安装包](test/evidence/pass18/coverage.json)各扫描 644 份素材，通过 614/614 份可转换素材的首帧与推进回放。另有 8 份授权不满足、13 份含未知对象、7 份含未知属性、2 份目录表无效。可回放素材中仍有 118 份报告缺失绑定，29 份报告状态机不完整，两者可重叠。

[编辑器往返](test/evidence/pass18/editor.json)的 8 份导出与独立转换逐字节相同。编辑器的 10 项浏览器测试、架构边界检查、类型检查、测试与构建通过。Engine 根项目类型检查、测试和构建通过，包含 1,341 项扩展测试。转换器 363 项测试及能力清单核验通过。

[参考版本对比](test/evidence/pass18/versions.json)中，Chrome 的 274 帧 HYA 哈希全部保持一致。改用 Rive 2.57.1 作参考后，68/274 帧达到全分辨率要求。另一次[模型与布局核对](test/evidence/pass18/compare.json)中，2.57.1 下 75 帧的模型和姿态一致，仍有 1 帧布局画面超差 15 个像素。
