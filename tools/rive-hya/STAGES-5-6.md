# Rive 转 HYA 的主仓集成和设备验收

## 第五阶段

主仓 Engine 使用前四阶段的 HYA 播放、数据绑定、嵌套状态机、交互、布局、文字、骨骼和动画绘制实现。生成的 WGSL 来自 shader-language，主仓发布产物不依赖 Rive。动画着色器新增 5,045 字节，主仓 ADR 0149 记录了原始预算失败、逐文件测量和新的容量上限。

AnimationEditor 使用固定归档 `0.1.5-workspace.3`。导入工具和预览从归档内的三个公开包读取集成后的 SDK。三个包仍标记为 0.3.0，身份由锁文件与包摘要共同确定。安装检查逐一比对了 engine 的 557 个文件、animation-spec 的 41 个文件和 extensions 的 400 个文件。这是本地私有构建，未发布到 npm。其他编辑器产品保留原有依赖。

导入在 Worker 中完成。可选的原生脚本检查在提交前拒绝未完整映射的回调。普通内嵌资源单项和合计上限保持 5 MiB，通过校验的 HYA 包单项最多 16 MiB，所有内嵌内容合计最多 40 MiB，最终工程最多 64 MiB。重导入的预算按替换后的内容计算。

### 产品实测

AnimationEditor 的 120 项测试、工程合同、构建、架构边界和 10 组浏览器用例通过。浏览器用例覆盖同 ID 重导入、撤销和重做、取消、补齐缺失资源、重复画板名称、独立消费者绘制及释放。

[八份素材的编辑器回归](test/evidence/editor-integration.json)使用同一工程保存和重开，共 48,579,733 字节。重新导出的八份包与保存时的摘要全部相同。另有三份超过旧单项上限的包检查了实际预览画布。

| 大包 | 包字节数 |
|---|---:|
| Police Files | 11,250,681 |
| Inventory | 8,643,107 |
| Eight Planets | 14,185,923 |

独立 Node 转换使用与编辑器相同的 2.57.1 选项。六份包逐字节一致。Inventory 与 Eight Planets 的解码内容存在双精度尾差，最大绝对差分别为 7.11×10⁻¹⁵ 和 1.43×10⁻¹⁴ 以内。逐项转为 Float32 后差异为零。两份包的严格哈希检查仍失败。解码检查另行验证内部文件的长度和摘要，原始证据保留两端的 SHA-256。

### 全库回归

[全库结果](test/evidence/workspace-coverage.json)使用和设备套件相同的 `sdk.js`，对固定上游提交的全部 644 份 .riv 重新转换。614 份进入 Chrome WebGPU，在 128×128、DPR 1 下分别读取第 0 秒和第 1/60 秒的 RGBA，全部完成两帧并释放资源。其余 30 份在转换时拒绝，包括未知对象 13 份、未知属性 7 份、资源许可 8 份和目录表异常 2 份。

614 份中 213 份无诊断，401 份保留诊断。124 份含未映射绑定，31 份含嵌套状态机播放诊断，去重后共 142 份。[脚本覆盖](test/evidence/workspace-script-coverage.json)按源文件统计，无脚本 435 份，未映射 165 份，原生映射 11 份，仅元数据 2 份，部分映射 1 份。双帧检查只验证基本播放和清理，不能证明完整脚本行为或像素等价。

## 第六阶段

设备对照沿用仓库冻结的 `@rive-app/webgl2@2.40.0` 和指定的八个场景。编辑器与设备套件核对了同一份播放器、转换源码、原始输入、画板及状态机选择。两组转换采用不同的参考版本和许可元数据，输出包不可互换为哈希基准。

验收要求两台不同的 Windows 实机，每台各跑 Chrome 和 Edge，共 32 行。当前只有一台 Windows 10 19045，显卡为 GTX 1070 Ti。工作区运行单独标识，禁止作为正式版本准入。正式准入还需干净的候选版本、对应的正式轨迹、所有必需通道及逐帧对照通过。

每个场景回放两遍。全分辨率检查从原始 RGBA 重新计算，单通道最大差须不超过 2/255，超差像素占比上限 0.001，全局 SSIM 下限 0.9995。重复性检查独立比较每一端在相同时刻的画面和采样哈希，不改变跨端判定。Grid Placement 为透明结构用例，像素相符不能证明绘制顺序。

### 整帧与交互结论

[逐行证据](test/evidence/workspace-fidelity.json)记录 Chrome 159.0.8154.113 和 Edge 159.0.4402.72 的实测结果。当前状态为 `blocked`，已采集 16/32 行，正式准入 0/32 行。两浏览器的通过数相同，下表按单个浏览器列出。超差像素列取单帧最大值，通道差按 8 位整数计算。

| 素材 | 采样通过 | 整帧通过 | 单帧最多超差像素 | 最大通道差 |
|---|---:|---:|---:|---:|
| Police Files | 34/34 | 0/34 | 29 | 52 |
| Inventory | 32/34 | 0/34 | 33,390 | 77 |
| Joystick | 34/34 | 28/34 | 2 | 13 |
| Grid Placement | 34/34 | 34/34 | 0 | 0 |
| Eight Planets | 36/36 | 0/36 | 58 | 86 |
| Text Fit | 34/34 | 0/34 | 27 | 69 |
| Text Style Background | 34/34 | 0/34 | 3 | 51 |
| Double Library | 34/34 | 34/34 | 0 | 2 |
| **合计** | **272/274** | **96/274** | | |

两轮回放中，HYA 的 16 行整帧哈希在相同时刻均可复现。官方参考端有六份素材的整帧哈希在两轮间变化。Inventory 的两处采样差异发生在第二轮的 0 和 125 毫秒，参考端在这些时刻的采样也发生变化。现有证据无法将全部偏差归因于单一端。

两个浏览器的观测结论一致。数据值、事件、窗口尺寸和 DPR、语义、资源替换、错误与资源归属各有八组相符。指针、键盘、手柄和焦点这一组通道有三份相符，四份缺少成对的键盘按下结果。Double Library 在 625 毫秒时的指针按下坐标一致，官方端记录已分发，HYA 端记录无接收者。分发记录不证明监听器已被触发。

八份素材都缺少成对的作者对象绘制顺序及活动状态层观测。Police Files 有音频资源，缺少成对调度观测。其他七份没有音频资源，空结果一致无法验证实际发声。需要补齐这些通道与正式轨迹，处理逐帧和交互差异后再执行双机验收。

### 帧时间和生命周期

性能采集单独运行。每个素材和浏览器组合都在官方端及 SDK 端各预热 5 帧，记录 120 帧，其中 30 帧测量 GPU 时间。CPU 计时覆盖更新与绘制提交。GPU 时间取实际绘制通道的计时查询，首帧时间包含加载和初始化。表内均为毫秒，双数值按官方端、HYA 端排列。

| 素材 | Chrome CPU P95 | Edge CPU P95 | Chrome HYA 首帧 | Edge HYA 首帧 |
|---|---:|---:|---:|---:|
| Police Files | 2.90 / 456.17 | 2.12 / 358.82 | 14,334 | 11,135 |
| Inventory | 6.81 / 605.74 | 6.45 / 373.87 | 28,704 | 20,570 |
| Joystick | 1.03 / 2.15 | 0.86 / 1.63 | 1,010 | 663 |
| Grid Placement | 0.49 / 3.07 | 0.49 / 2.77 | 1,340 | 715 |
| Eight Planets | 1.18 / 182.73 | 1.36 / 127.95 | 14,924 | 12,797 |
| Text Fit | 8.30 / 338.80 | 6.10 / 275.66 | 2,380 | 1,724 |
| Text Style Background | 1.05 / 1.28 | 1.10 / 1.09 | 1,551 | 1,007 |
| Double Library | 0.79 / 1.00 | 0.57 / 1.20 | 1,162 | 652 |

两端共 3,840 帧，960 次 GPU 计时。16 组 HYA 回放的资源释放检查通过，性能采集结束时每组资源租约和缓存条目均为零。记录中的内存范围为浏览器 JS 堆，能耗范围为 nvidia-smi 采集的整卡功耗积分。部分时段有并行构建和测试，采集结果用于排查，不能据此作独占设备性能承诺。Inventory、Police Files、Text Fit 和 Eight Planets 的 CPU 耗时均需要优先排查。

### 如何复核

以下命令从 `Engine-rive-development/tools/rive-hya` 运行。Node.js 至少为 22。示例使用本次生成的私有 SDK 安装目录和设备套件。原始输出保留在 `artifacts/integration56`。复跑使用新目录，以免混用不同运行的原始数据。

```powershell
$b = 'artifacts/integration56'
$kit = "$b/kit3"
$sha = 'dc11b2a3d8d6974e4b3cd7c44fac39e41d6ed50c047de22ae78c977a43bedf12'
$repo = '../../../.tmp-rive-runtime-g10'
node scripts/p4/verify-installed-editor.mjs ../../../Editor "$b/sdk2" $kit $sha "$b/installed-check.json"
node scripts/p4/verify-editor-roundtrip.mjs $repo "$b/installed-check.json" "$b/final-large.log" "$b/strict.json"
node scripts/p3/verify-corpus-playback.mjs $repo ../../../Engine --kit $kit $sha
node "$kit/device.mjs" a $sha "$b/recheck-a" $repo
node scripts/p4/full.mjs $kit $sha "$b/recheck-a" $repo
node scripts/p4/workspace-report.mjs $kit $sha "$b/recheck-a" "$b/recheck-summary.json" test/evidence/editor-integration.json
```

编辑器产品回归日志由 Editor 目录下的 `node AnimationEditor/test/run-rive-browser.mjs ../Engine-rive-development/tools/rive-hya/test/corpus.json ../.tmp-rive-runtime-g10` 生成。先构建 AnimationEditor，保存最后一行 JSON。严格对照遇到字节不同时返回非零。需要检查尾差时，对每份不同的素材运行 `node scripts/p4/compare-worker.mjs ../../../Editor ../../../Engine $repo <素材ID>`，用输出的两个目录运行 `node scripts/p4/inspect-archive-drift.mjs "$b/strict.json" <目录一> <目录二>`。

全库命令输出原始目录，随后使用 `node scripts/p3/summarize-corpus-playback.mjs <原始目录>/report.json <新的摘要文件>` 汇总。设备命令在观察缺失或结果不同的情况下返回非零，先检查 `finished.json`，再继续整帧对照。报告生成成功只表示原始证据可校验。

第二台机器使用 `artifacts/integration56/device-b.tar.gz`，归档 SHA-256 为 `36b6f966705b51cbda895bd628ea8e4894a703afc5f40b71b4f6fadb8a3da1c8`。在另一台 Windows 10 或以上、已安装 Node.js、Chrome 和 Edge 的机器上解压运行 `START-P4-DEVICE-B.cmd`。离线可设置 `RIVE_P4_SOURCE` 指向包含固定输入的 rive-runtime。显卡能耗依赖 nvidia-smi。返回包解压后，用 `node scripts/p4/collect.mjs $kit $sha <新矩阵.json> "$b/final-a" <设备B结果目录>` 复核。采集器会拒绝同一机器重复占用两个设备名额。
