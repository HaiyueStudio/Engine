# HYA 首帧优化与本机回归 · workspace.25

2026-12-26，Windows 10，i7-7700，GeForce GTX 1070 Ti。对照 [.24](test/evidence/pass24/installed.json)、[本轮编辑器安装包 .25](test/evidence/pass25/installed.json) 和两个官方 Rive WebGL2 版本。各项时间均为毫秒。

## 结论

16 组同轮 HYA 配对中，.25 有 15 组更快。Inventory 两端中位数均缩短 12.7%，仍比 Rive 2.40 慢约 1.6 秒。首次布局实际求解次数减少约 95%，布局耗时减少约 58%。剩余时间集中在播放器创建和首次推进，后续应优先分解核心文档校验、实例化以及遮罩绘制的成本。

Eight Planets 在 Edge 上的首帧中位数少用 317 毫秒。管线编译请求提前后，创建播放器阶段多用约 107 毫秒，首次推进少用约 450 毫秒。首张遮罩的浏览器调用等待大幅下降，整个启动流程只节省其中一部分。

Chrome 上 Eight Planets 中位数少用 89 毫秒，但最慢的一次为 3832 毫秒，其中引擎阶段用了 1905 毫秒，另外三次该阶段为 453–679 毫秒。该样本保留在统计内。现有证据能定位耗时阶段，无法确定这次引擎初始化波动的原因。

## 单播放器冷启动

表中为每组四次的中位数，降幅按未取整的 HYA 耗时计算，正值表示耗时缩短。末列用同一轮的新旧版本逐次比较。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .24 | HYA .25 | 耗时降幅 | 新版更快 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 1968 | 1978 | 4138 | 3614 | 12.7% | 4/4 |
| Inventory | Chrome | 2182 | 2355 | 4299 | 3754 | 12.7% | 4/4 |
| Eight Planets | Edge | 1653 | 1767 | 2429 | 2112 | 13.0% | 4/4 |
| Eight Planets | Chrome | 1679 | 1732 | 2517 | 2428 | 3.5% | 3/4 |

### 分段中位数

箭头从 .24 指向 .25。每一段分别取中位数，分段和可能与整体不同。首次推进包括绑定、状态机、布局、准备绘制和等待资源。

| 素材 | 浏览器 | 导入 | 包 | 引擎 | 创建播放器 | 首次推进 | 提交与等待 GPU |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 204 → 208 | 55 → 61 | 272 → 231 | 1454 → 1556 | 1932 → 1353 | 196 → 202 |
| Inventory | Chrome | 215 → 203 | 61 → 52 | 552 → 425 | 1344 → 1408 | 1902 → 1420 | 199 → 183 |
| Eight Planets | Edge | 196 → 225 | 82 → 86 | 184 → 236 | 864 → 971 | 877 → 427 | 181 → 178 |
| Eight Planets | Chrome | 204 → 218 | 83 → 89 | 411 → 613 | 781 → 835 | 867 → 418 | 186 → 191 |

## 首帧前的工作量

使用[独立插桩结果](test/evidence/pass25/work.json)核对已安装 SDK 的运行路径。Edge 单播放器按旧、新、新、旧顺序各取两次平均值，未计入上表。布局请求包括初始与当前树。实际求解统计布局会话 update 的调用，包括子树测量。文字测量耗时已含在布局耗时内。首个变换统计向量遮罩绘制时第一次调用 Canvas2D setTransform 到返回的时间，包含浏览器内部等待。

| 素材 | 布局请求 | 实际求解 | 文字测量次数 | 布局耗时 | 文字测量耗时 | 遮罩数 | 首个变换耗时 |
|---|---|---|---|---|---|---|---|
| Inventory | 770 → 770 | 437 → 24 | 988 → 988 | 413 → 175 | 194 → 111 | 177 → 177 | 0 → 0 |
| Eight Planets | 1 → 1 | 1 → 1 | 0 → 0 | 7 → 7 | 0 → 0 | 41 → 41 | 553 → 1 |

- [生产播放器](../../extensions/src/animation/production/Player.ts)对已解码的单采样渲染文档，在完整解析前尝试提前请求固定的设备管线。仅对必需的核心部件读取有限数量的自有数据属性，不执行属性 getter。原始字节、字符串、评估模式、区域渲染等沿用原流程。无论是否命中提示都保留完整验证与校验后的管线选择。输入若在后续验证失败，可能已经预编译了可复用的设备管线。

- [流式布局](../../extensions/src/animation/production/CoreFlowLayout.ts)在同一次布局内为相同树结构保留最多四组结果。重新核对各个宽度约束下的文字实测尺寸，再复用布局矩形。每次收集结束后释放。

- [文字测量](../../extensions/src/animation/AnimationTextRasterizer.ts)复用原有换行、字体适配和块尺寸计算，纯尺寸查询省去样式文字的逐字定位与绘制快照复制。完整绘制仍使用原流程。

## 负载和计时口径

Edge 与 Chrome 各使用新浏览器配置，按轮换顺序启动，1280 × 720，DPR 1，时间增量为 0。每次从播放器导入前开始计时，直至官方 WebGL2 finish 返回或 HYA WebGPU 队列完成。计入本机资源读取与初始化，不含离线转换、浏览器进程启动、编辑器外壳、实际屏幕呈现。未清理系统和驱动缓存。

共 64 次单播放器启动及 8 次含独立评估的校验。每次启动前按两秒窗口检查全机 CPU 负载，低于或等于 40% 或等待满 40 秒开始，等待时间在计时外。全部 72 次启动均在等待上限前达到负载条件。测试过程中系统负载仍可变化。样本量有限，无法推断长尾延迟。

| 素材 | 浏览器 | .24 范围 | .25 范围 | 等满仍超限 |
|---|---|---|---|---|
| Inventory | Edge | 3963–4316 | 3558–3630 | 0/18 |
| Inventory | Chrome | 4253–4417 | 3649–3919 | 0/18 |
| Eight Planets | Edge | 2379–2489 | 1963–2318 | 0/18 |
| Eight Planets | Chrome | 2467–2631 | 2253–3832 | 0/18 |

[Inventory 原始数据](test/evidence/pass25/inventory.json) · [Eight Planets 原始数据](test/evidence/pass25/eight-planets.json)

### 含独立评估的校验流程

每个组合仅一对样本。该流程额外创建并推进独立评估实例，不能用它的总耗时衡量用户打开单播放器的速度。

| 素材 | 浏览器 | 总耗时 | 其中独立评估 |
|---|---|---|---|
| Inventory | Edge | 5806 → 4992 | 2069 → 1899 |
| Inventory | Chrome | 5501 → 4888 | 2135 → 1793 |
| Eight Planets | Edge | 4571 → 4248 | 2537 → 2566 |
| Eight Planets | Chrome | 4702 → 4290 | 2688 → 2641 |

## 八份素材画面回归

共 16 个单独首帧和 548 帧完整交互回放，像素哈希全部与保留的 HYA 基线一致。[两份重点素材](test/evidence/pass25/frames.json)还逐项与 .24 的记录核对。[其他六份素材](test/evidence/pass25/other-frames.json)使用 pass22 原始回放作基线。该检查不重新测量相对 Rive 的像素误差、稳态帧率或音频偏移。

| 素材 | Edge 一致帧数 | Chrome 一致帧数 |
|---|---|---|
| inventory-demo-v2 | 34 | 34 |
| eight-planets-grid | 36 | 36 |
| game-menu-ad-police-files | 34 | 34 |
| text-fit | 34 | 34 |
| text-style-background | 34 | 34 |
| double-library-with-image | 34 | 34 |
| grid-placement-bound | 34 | 34 |
| joystick-databound-keyframe | 34 | 34 |

引擎仓库的类型检查、测试、构建、边界与 API 检查通过，其中扩展 1360 项。转换器 370 项测试通过。编辑器的边界检查、类型检查、构建、120 项测试和 10 组浏览器验证通过，已核对安装包与测速 SDK 的文件哈希。

## 本机复测

在工具目录运行[对照脚本](scripts/p4/compare-startup.mjs)及[回放核对](scripts/p4/check-startup-frames.mjs)，输出目录使用新路径。另一份测速素材的 ID 是 official-eight-planets-grid。

~~~powershell
$kit = "artifacts/pass25/release"
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
$env:RIVE_STARTUP_CHECK_LOAD = "1"
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass24/release/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
$ids = (Get-Content "$kit/kit/kit.json" -Raw | ConvertFrom-Json).assets.id
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" @ids
~~~
