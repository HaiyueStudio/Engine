# Rive 字形、描边、Inventory 和音频复验

2026-12-25 在本机使用编辑器工作区包 `0.1.5-workspace.13`、Rive WebGL2 2.40.0 和上一轮相同的两款浏览器。[正式验收](test/evidence/model17/acceptance.json)结果为 **8/16，未通过**。每通道容差仍为 2/255，画面只要有一个像素超差就无法通过。

Chrome 采样 274/274，全分辨率从 136 提高到 154/274，资源清理 8/8。累计超差像素从 2452 降到 1692。所有参考帧与上轮逐字节相同。

Edge 采样 274/274，全分辨率从 136 提高到 154/274，资源清理 8/8。累计超差像素从 2452 降到 1692。其中 270 帧的参考图像与上轮逐字节相同，这部分的超差像素从 2409 变为 1657。

## 全分辨率

[逐帧统计](test/evidence/model17/replay-delta.json)与[上轮结果](RIVE-ALIGNMENT.md)对照。像素数为逐帧累加，同一位置跨帧重复计算。最大差指单个颜色或透明度通道的最大绝对误差。

| 浏览器 | 素材 | 通过帧 | 超差像素 | 最大差 | 未通过项 |
| --- | --- | --- | --- | --- | --- |
| Chrome 和 Edge | Police Files | 0/34 | 506 → 106 | 52 → 8 | full-resolution、audioSchedule |
| Chrome 和 Edge | Inventory | 0/34 | 1384 → 1384 | 9 → 9 | full-resolution |
| Chrome 和 Edge | Eight Planets | 4/36 | 218 → 168 | 86 → 86 | full-resolution |
| Chrome 和 Edge | Text Fit | 14/34 | 344 → 34 | 15 → 6 | full-resolution |

对照本地 Rive 源码 `3e488f072ff3047f61e22b42b398f244978157bb`。字形读取参考 `src/text/font_hb.cpp`，先取字体设计单位，再以单精度倒数归一化。参考 `renderer/src/gl/pls_impl_webgl.cpp` 只在设备支持相干像素本地存储且扩展接口为五参数时启用半精度绕数累加。正反面分开绘制，其他设备保留原来的浮点混合或 CPU 路径。

Eight Planets 中已经通过整圈切线连续检查的描边跳过零长度连接线产生的两个多余斜接。普通路径仍保留原有接角。[局部像素统计](test/evidence/model17/surfaces.json)给出了每份素材首个最大误差点的时间、坐标和双方 RGBA 值。全部超差像素都邻近参考图像的颜色变化处，尚不能仅凭这一点确定具体原因。

- Eight Planets 在 1170×2532 画面的 875 毫秒处，坐标 (916, 1105) 的参考 RGB 为 (255, 232, 186)，播放器为 (169, 155, 126)。这一处最大通道差仍有 86。
- Text Fit 的 34 个超差像素中有 30 个透明度超差。Police Files 的最大差出现在 1600×1200 画面的 125 毫秒处，坐标 (458, 312) 的灰度由参考值 146 变为 154。
- Inventory 仍占全部超差像素的 81.8%。最大差位于 1600×1200 画面的 125 毫秒处，坐标 (139, 783) 的绿色通道从 10 变为 19。

## 启动与播放

[正式采集](test/evidence/model17/fidelity.json)中的首帧和播放 CPU P95 均以毫秒计。首帧取整，P95 保留两位小数。数值越低越好。两次测量的系统负载可能不同。

| 浏览器 | 素材 | 首帧 | 播放 CPU P95 | Rive CPU P95 |
| --- | --- | --- | --- | --- |
| Chrome | Police Files | 3739 → 3204 | 17.99 → 16.13 | 2.53 |
| Chrome | Inventory | 7910 → 6137 | 54.26 → 42.79 | 4.35 |
| Chrome | Eight Planets | 6164 → 6091 | 29.03 → 32.16 | 0.89 |
| Chrome | Text Fit | 1579 → 1379 | 39.28 → 38.92 | 4.85 |
| Edge | Police Files | 3490 → 2972 | 16.34 → 14.29 | 2.59 |
| Edge | Inventory | 7771 → 6213 | 49.46 → 45.72 | 4.55 |
| Edge | Eight Planets | 6475 → 6234 | 35.86 → 30.23 | 1.45 |
| Edge | Text Fit | 1234 → 1132 | 39.17 → 39.43 | 5.74 |

Inventory 的首帧两端均缩短约两成，播放 CPU P95 仍接近同机 Rive 的十倍。Chrome 上 Eight Planets 的 P95 增加 3.13 毫秒，Edge 上 Text Fit 增加 0.26 毫秒。

Inventory 的生产路径在确定输出密度后统一绘制文字，读取位图和等待就绪时也会完成待绘制内容。同一轮布局中，只有结构、约束、样式和实际文本测量结果相同的小型布局树才复用矩形。绑定元数据和变换比较缓存减少稳定帧的分配。

## 音频

原始 17 步场景中，[Chrome](test/evidence/model17/audio.json) 和 [Edge](test/evidence/model17/edge-audio.json) 都没有配对的播放启动事件。正式 `audioSchedule` 仍未观测。补充场景按零起点记录 20 步点击，[Chrome 独立音效](test/evidence/model17/clicks.json)和[Edge 独立音效](test/evidence/model17/edge-clicks.json)用于核实资源与启动步骤。

[Chrome 混音对照](test/evidence/model17/mix.json)中，Rive 与 HYA 的四条音效均在步骤 3、5、11、17 启动，增益分别为 0.9、1.3、0.8、0.7，速率为 1，偏移为 0。HYA 启动时钟偏差最大 0 个输出采样，计划时长误差最大 0.456 个采样。Rive 混音与 HYA 离线重放分别覆盖 6192 和 6193 个重叠采样，各自与独立音轨之和的最大差为 0 和 0。

在 48 kHz 下，Rive 回调相对 HYA 离线重放的最佳对齐偏移依次为 1、2049、2049、2049 个采样。两端混音的原始相关系数为 -0.0045，按各音效实测偏移对齐后为 0.9315。

[Edge 混音对照](test/evidence/model17/edge-mix.json)得到相同的音效顺序、增益、偏移和相关系数。

**并行负载下的例外**

一次 [Chrome 并行测试](test/evidence/model17/mix-load.json)未通过零偏移断言。第一条音效的播放偏移为 470 个源采样，开头约 10.66 毫秒未播放，对应的计划播放时间也缩短了约 512 个输出采样。该行为与素材的 `lateDecodePolicy=catch-up` 策略一致。单独复跑通过，不能据此排除负载下重现。未修改调度策略或放宽断言。

参考 `src/audio_event.cpp` 和 `src/audio/audio_engine.cpp`，Rive 用混音器当前采样时钟启动音效。补充测试在临时副本中把四个经唯一性校验的音量字段改成 1，以实际 PCM 比值测得原始增益。Rive 由其 WASM 混音回调输出，HYA 的实际 Web Audio 启停、增益、采样率和播放速度单独记录，再在共同时钟下离线重放。一个 2,048 采样的回调块约为 42.67 毫秒。对齐后的相关性不能证明两端原始波形同步，也没有测量扬声器输出延迟。

复跑补充测试可设置 `CHROME_PATH` 指向相应浏览器，执行 `node scripts/p4/probe-audio-mix.mjs <kit> <kitSha256> <rive-runtime> <Engine> <output.json>`。

## 回归范围

[开发版](test/evidence/phase-coverage.json)和[安装版](test/evidence/model17/coverage.json)分别扫描 644 份，各通过 614/614 份可转换素材的首帧与推进 1/60 秒回放。30 份未进入回放，包含资源授权不满足 8 份、未知对象 13 份、未知属性 7 份、目录表无效 2 份。614 份可回放素材中仍有 118 份报告绑定缺失、29 份报告状态机不完整，两者可重叠。回放通过仅说明该场景能完成加载、推进、回读和释放。

[编辑器往返](test/evidence/model17/editor.json)的 8 份导出与独立转换逐字节一致。Engine 根项目类型检查、测试和构建通过，包括 1,340 项扩展测试。转换器 359 项测试、能力核验，以及编辑器类型检查、测试、构建、架构边界和 10 项浏览器用例均通过。

[模型和布局对照](test/evidence/model17/compare.json)使用同一批转换产物。75 帧中，2.57.1 有 1 帧布局画面超差 15 个像素，模型值与姿态一致。2.40.0 仍有 10 帧模型值差异和 3 帧画面差异。

[替换参考版本](test/evidence/model17/versions.json)时，Chrome 的 274 帧 HYA 哈希均保持不变。Rive 2.57.1 与 2.40.0 之间只有 68 帧参考哈希相同，换用 2.57.1 时全分辨率通过 68/274 帧。正式判定仍使用 2.40.0。
