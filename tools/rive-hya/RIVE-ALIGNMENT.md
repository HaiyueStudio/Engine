# Rive 播放对齐与本机复验

2026-12-23 使用工作区包 `0.1.5-workspace.12` 在 Windows 10.0.19045、NVIDIA GeForce GTX 1070 Ti、Chrome 159.0.8154.113 和 Edge 159.0.4402.78 上重新采集。正式参考端仍为 Rive WebGL2 2.40.0。每个 RGBA 通道容差仍为 2/255，任一像素超差即判该帧失败。

[本机验收](test/evidence/align16/acceptance.json) **8/16，未通过**。两个浏览器各通过采样 274/274 帧、全分辨率 136/274 帧，均完成 8/8 份资源清理。Joystick、Grid Placement、Text Style Background、Double Library With Image 通过。其余四份均有整帧差异，Police Files 另有音频调度未观测。

## 画面对照

[逐帧比较](test/evidence/align16/replay-delta.json)以[上轮验收](INVENTORY-FIDELITY.md)为基准。下表为每款浏览器各自的累计超差像素和单通道最大绝对差，两端数值相同。

| 素材 | 超差像素变化 | 最大通道差变化 | 整帧通过 |
| --- | ---: | ---: | ---: |
| Inventory | 1,624 → 1,384 | 38 → 9 | 0/34 |
| Eight Planets | 1,242 → 218 | 86 → 86 | 0/36 |
| Police Files | 506 → 506 | 52 → 52 | 0/34 |
| Text Fit | 344 → 344 | 15 → 15 | 0/34 |
| 全部八份 | 3,716 → 2,452 | 86 → 86 | 136/274 |

Chrome 的参考帧全部与上轮相同。Edge 上 Eight Planets 有 5 帧的参考哈希发生变化。只统计其余 31 帧，超差像素从 1,062 降至 173。Police Files 和 Text Fit 的 HYA 回放像素哈希在两端均保持不变。[局部像素分析](test/evidence/align16/surfaces.json)显示剩余超差点均邻近参考画面的颜色变化。该统计不能单独确定成因。

对照本地 Rive 源码版本 `3e488f072ff3047f61e22b42b398f244978157bb` 和浏览器提交的轮廓数据，完成两处调整。

- Inventory 的计数文字先在行内坐标生成字形，再由画布施加水平对齐偏移，保留各样式段的相对位置。提前合并偏移会改变单精度控制点及近水平切线。缺少平移接口的画布沿用定位坐标。
- 参照 `renderer/src/gpu.cpp` 的外侧曲线补片，对满足原有大面积判定的非羽化填充，把抗锯齿带拆为内外两半。路径中央的权重为 0.5，内部扇形三角形落在原始路径上。Eight Planets 外框的超差点显著减少，局部描边仍有大误差。

## 帧耗时

[原始数据](test/evidence/align16/fidelity.json)的播放 CPU P95 和首帧耗时均以毫秒计。首帧按最接近的整数列出，数值越小越好。单次同机复验不能隔离系统负载带来的波动。

| 素材 | Chrome P95 | Edge P95 | Chrome 首帧 | Edge 首帧 |
| --- | ---: | ---: | ---: | ---: |
| Inventory | 56.83 → 54.26 | 59.07 → 49.46 | 6,819 → 7,910 | 7,068 → 7,771 |
| Eight Planets | 43.55 → 29.03 | 49.81 → 35.86 | 6,224 → 6,164 | 6,032 → 6,475 |
| Text Fit | 57.48 → 39.28 | 56.78 → 39.17 | 1,524 → 1,579 | 1,318 → 1,234 |
| Police Files | 16.28 → 17.99 | 19.36 → 16.34 | 3,501 → 3,739 | 3,404 → 3,490 |

无转换器且与上下文无关的绑定在稳定帧复用读值。写入、重新绑定、状态动作和布局回写会使缓存失效。触发器消费和失败重试有单独测试。核心文字的不可变位图由上传端持有独立引用，直接上传并在设备恢复时重建。自定义宿主、直通透明度模式和普通图像保留原有路径。Inventory 首帧在两端均变慢，Chrome 上 Police Files 的 P95 也有回退。Inventory 的参考端 P95 分别为 5.64 和 4.40 毫秒，播放性能仍有差距。

## 音频事件

Rive 的 `src/animation/state_machine_instance.cpp` 在下一次推进时投递此前上报的事件，`src/audio_event.cpp` 在播放时读取混音器的帧时钟。HYA 曾在状态转移当帧播放事件音效。现在从上一帧已提交的事件批次取出音效，跳转时丢弃旧批次，直接输入和显式播放命令保持原来的处理时机。

[修复前](test/evidence/align16/clicks-before.json)和[修复后](test/evidence/align16/clicks.json)使用同一组 Police Files 点击步骤。以零为起点，四条独立音效的启动步骤从 2、4、10、16 调整为 3、5、11、17，与 Rive 的输出步骤及资源一致。复跑方式为 `node scripts/p4/probe-audio.mjs <kit> <kitSha256> <rive-runtime> <Engine> <output.json> --clicks`。

补充测试在独立页面逐步读取 Rive 混音回调的 PCM，用归一化相关性识别独立音效，与 HYA 启动的音频缓冲区比较。它会排空短音效，无法验证真实时钟、增益和重叠播放。[正式 17 步脚本](test/evidence/align16/audio.json)没有采集到可配对的调度记录，仍保留 `audioSchedule` 未观测。

## 回归范围

- [开发版](test/evidence/phase-coverage.json)和[安装版](test/evidence/align16/coverage.json)均扫描 644 份素材，各回放通过 614/614 份。另有 8 份资源授权不满足、13 份未知对象、7 份未知属性、2 份目录表无效，均未纳入回放通过数。回放在 128×128 下检查首帧和 1/60 秒。614 份中有 220 份无转换诊断，394 份仍带有诊断，其中 118 份报告绑定缺失，29 份报告状态机不完整，类别可重叠。
- [编辑器往返](test/evidence/align16/editor.json) 8/8 份导出与独立转换逐字节一致。编辑器类型检查、测试、构建、架构边界、10 项浏览器用例通过。Engine 根项目类型检查、测试和构建通过，其中扩展测试 1,337 项全部通过。转换器 359 项测试及能力清单核验通过。
- [嵌套模型和布局](test/evidence/align16/compare.json)共 75 帧。Rive 2.57.1 对照未见模型值或姿态差异，布局仍有 1 帧 15 个超差像素。2.40.0 对照有 10 帧模型值和 3 帧画面差异，无姿态差异。
- [正式素材换用 Rive 2.57.1 复核](test/evidence/align16/versions.json)时，Chrome 中 274 帧 HYA 像素哈希均未改变，参考端整帧通过数由 136/274 降至 68/274。Inventory 与该版本的累计超差像素为 3,049。复核不影响正式评分。
