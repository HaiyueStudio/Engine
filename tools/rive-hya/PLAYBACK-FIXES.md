# Rive 转 HYA 本机复验

2026 年 12 月 23 日，Windows 10.0.19045，NVIDIA GeForce GTX 1070 Ti，Chrome 159.0.8154.113 和 Edge 159.0.4402.78。

**本机未通过整体验收，合格组数从 0/16 增至 8/16。** 两款浏览器均通过 Joystick、Grid Placement、Text Style Background 和 Double Library。每款浏览器 274/274 对采样帧通过，整帧从 132/274 增至 136/274。资源回收和性能记录完整性均为 8/8。每款浏览器的 88 项通道检查中 87 项匹配。

[本机判定](test/evidence/playback-fixes/acceptance.json)依据[双浏览器数据](test/evidence/playback-fixes/fidelity.json)计算。未通过的四份素材都有整帧差异，Police Files 还缺少音频调度观测。没有用采样结果替代整帧结果。

## 复验范围

本轮沿用[前次验收](PLAYBACK-OPTIMIZATION.md)的工作负载、WebGL2 2.40.0 参考实现和整帧阈值。每份素材回放两轮。逐帧检查全部像素，每通道允许相差 2/255。单台设备复验不具备双机发布资格。

## 整帧画面

下表按 Chrome / Edge 的顺序列出单帧最坏值。箭头左侧为上轮，右侧为本轮。

| 素材 | 每浏览器帧对 | Chrome 通过 | Edge 通过 | 单帧最多超差像素 | 最大通道差 |
|---|---:|---:|---:|---:|---:|
| Police Files | 34 | 0 → 0 | 0 → 0 | 29 / 29 | 52 / 52 |
| Inventory | 34 | 0 → 0 | 0 → 0 | 357 / 357 | 77 / 77 |
| Joystick | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 2 / 2 |
| Grid Placement | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 0 / 0 |
| Eight Planets | 36 | 0 → 0 | 0 → 0 | 56 / 56 | 86 / 86 |
| Text Fit | 34 | 0 → 0 | 0 → 0 | 25 / 25 | 69 / 69 |
| Text Style Background | 34 | 30 → 34 | 30 → 34 | 0 / 0 | 2 / 2 |
| Double Library | 34 | 34 → 34 | 34 → 34 | 0 / 0 | 2 / 2 |

[对齐参考画面后](test/evidence/playback-fixes/replay-delta.json)，Text Style Background 的两轮合计超差像素由每个浏览器 6 个降至 0 个。Eight Planets 在参考图像完全相同的帧中，每个浏览器的累计超差像素增加 2 个。Police Files、Inventory 和 Text Fit 的对应累计值没有变化。Chrome 的 Eight Planets 有 4 帧、Text Fit 有 7 帧参考字节变化，均保留在正式判定中。

## 性能

单位为毫秒，每组预热 5 次，采集 CPU 120 帧与 GPU 30 次。首帧含加载和初始化。验收只要求计时数据完整，未设置绝对延迟门槛。

| 素材 | Chrome CPU P95 | Edge CPU P95 | Chrome 首帧 | Edge 首帧 |
|---|---:|---:|---:|---:|
| Police Files | 18.08 → 23.88 | 17.06 → 16.74 | 3847 → 3458 | 3978 → 3994 |
| Inventory | 54.64 → 63.03 | 59.92 → 80.63 | 7637 → 6952 | 8049 → 8121 |
| Joystick | 1.95 → 1.26 | 2.23 → 1.86 | 940 → 1107 | 616 → 811 |
| Grid Placement | 1.62 → 1.70 | 2.26 → 2.23 | 968 → 968 | 564 → 738 |
| Eight Planets | 44.27 → 48.28 | 43.64 → 91.20 | 6314 → 6626 | 6553 → 9628 |
| Text Fit | 78.66 → 60.70 | 77.53 → 55.86 | 1559 → 1631 | 1336 → 1365 |
| Text Style Background | 0.73 → 0.84 | 0.90 → 1.14 | 1280 → 1320 | 966 → 905 |
| Double Library | 0.70 → 0.66 | 0.65 → 0.82 | 1055 → 1092 | 635 → 838 |

Text Fit 的 CPU P95 分别降低约 23% 和 28%。Inventory 在 Chrome 的首帧缩短了 685 毫秒，两款浏览器的连续播放耗时均上升。Eight Planets 在 Edge 上的单次实测由 43.64 升到 91.20 毫秒。

### 新旧版本交替复测

为了核实单轮波动，用[独立脚本](scripts/p4/compare-sdk-timing.mjs)对三个耗时较长的场景按旧版、新版、新版、旧版的顺序各测四次。表中为 [24 次复测](test/evidence/playback-fixes/interleaved.json)的 CPU P95，单位为毫秒。每次使用同一素材、同一场景和相同的帧数，未覆盖正式数据。

| 场景 | 浏览器 | 旧版第一次 | 新版第一次 | 新版第二次 | 旧版第二次 |
|---|---|---:|---:|---:|---:|
| Text Fit | Chrome | 81.84 | 56.90 | 57.50 | 78.04 |
| Text Fit | Edge | 75.92 | 51.16 | 53.95 | 72.41 |
| Inventory | Chrome | 60.05 | 57.27 | 58.84 | 55.67 |
| Inventory | Edge | 56.67 | 59.80 | 60.96 | 67.04 |
| Eight Planets | Chrome | 43.05 | 45.23 | 44.93 | 43.34 |
| Eight Planets | Edge | 48.15 | 46.45 | 44.02 | 46.34 |

Text Fit 在两个浏览器中均有改善。Inventory 新版数据落在旧版两次记录之间。Eight Planets 在 Edge 的 91.20 毫秒未复现，Chrome 两次均比旧版慢约 2 毫秒。样本量不足以推断长期波动范围。

## 修复与证据边界

- 绑定计划复用构造时的节点索引。每条通道仍单独校验，合并后仍检查目标冲突。
- Text Fit 按实际字体、字号、字距、宽度、文本和分段范围缓存换行。字号搜索会重新计算当前行高与段间距，内容或字距变化会使缓存失效。
- 单轮廓的文本背景沿用字形的 GPU 边缘计算。多个轮廓继续按奇偶规则保留孔洞。圆角控制点采用单精度计算，零长度连接保留边界覆盖。
- 矩形快速路径限于中心在原点的正方形。其他矩形按各条边的切线计算轮廓，以保留列表、布局与焦点框的边缘。
- 转换器使用统一的角度归约与多项式计算路径方向。圆角控制距离由单位边向量求出。导出验证仍逐包比较 SHA-256。
- 设备套件单独运行状态层、标记绘制和图片顺序探针。顺序探针使用同版本 Canvas 或重着色图片。计时、主参考回放与整帧捕获仍使用原始输入。
- 键盘、手柄和焦点检查区分指针监听器与可接收命令的控件。两侧都没有接收者只能证明本次输入没有路由目标。Grid Placement 的空绘制序列和透明画面也不能证明可见布局渲染。
- Police Files 含音频资源。冻结版 WASM 未提供可逐帧读取的调度记录，音频调度仍记为未观测。

## 全量播放和编辑器

[预览版](test/evidence/playback-fixes/preview.json)与[安装版](test/evidence/playback-fixes/coverage.json)分别处理相同的 644 份输入。两次均有 614 份通过 Chrome WebGPU 双帧播放和资源释放检查，视口 128×128，DPR 1。213 份无转换诊断。30 份拒绝输入包括未知对象 13 份、未知属性 7 份、许可问题 8 份和目录表异常 2 份。

双帧通过仅表示能够播放。124 份仍有缺失绑定诊断，31 份仍有嵌套状态机不完整诊断，两类可能重叠。另有 10 个[绑定边界场景](test/evidence/phase-edges.json)按 256×256 逐像素检查，30/30 帧对通过。这组专项检查使用 2.57.1 参考实现。

中间版本的一次并行回归中，electrified_button_simple.riv 在资源就绪阶段超时。最终两版均在独立的全量运行中通过，随后用各自的原始转换产物在新浏览器进程[各复测三次](test/evidence/playback-fixes/repeat.json)。六次都播放了两帧，残留租约和缓存均为零。未调整 12 秒等待上限。

[编辑器候选包](test/evidence/playback-fixes/editor.json)为 0.1.5-workspace.7。与验收套件逐文件核对了 998 个 SDK 文件。使用 2.57.1 选项保存、重开并重新导出八份素材。与独立 Node 转换逐包比较，SHA-256 完全相同的结果从 6/8 提高到 8/8。

## 本机复核

运行下列命令，可根据保留的原始记录重建判定。只要还有未通过项，第一条 Node 命令就会在写入结果后返回非零。第二条命令只统计前后参考帧相同的像素变化。

```powershell
$p = 'artifacts/perf11'
$sha = 'f71e55b00f1a0fad190858462a760c33a31fcff37817adc34ab65f19887d4bcc'
$out = 'test/evidence/playback-fixes'
$before = 'test/evidence/playback-optimization/fidelity.json'
node scripts/p4/current-pc.mjs "$p/kit" $sha "$p/current-a" $out $before
node scripts/p4/replay-delta.mjs $before artifacts/perf8/current-a $out "$p/current-a"
```
