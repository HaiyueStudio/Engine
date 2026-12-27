# HYA 首帧优化与本机回归 · workspace.28

2026-12-27，Windows 10，i7-7700，GeForce GTX 1070 Ti。对照 [.26](test/evidence/pass26/installed.json)、[本轮编辑器安装包 .28](test/evidence/pass28/installed.json) 和两个官方 Rive WebGL2 版本。各项时间均为毫秒。

## 结论

四组首帧中位数均下降，16 组同轮配对中有 13 组更快。Inventory 在 Edge 和 Chrome 上分别为 3480 和 3521 毫秒，两端最快样本也超过 3 秒。相比 Rive 2.40.0 仍慢约 1.41 和 1.28 秒。Eight Planets 两端中位数均低于 2 秒。

主要收益来自首次推进。Inventory 的首次推进分别缩短约 110 和 135 毫秒。独立诊断显示填充网格生成由 2024 次降至 62 次，构建视觉对象分别少用约 52 和 38 毫秒。首次姿态的样式写入仍为 926 次，耗时仅缩短约 25 和 26 毫秒。Eight Planets 的样式写入由 536 次降至 138 次。

播放器创建的总体耗时没有普遍下降。Edge 上 Inventory 和 Eight Planets 分别多用约 18 和 66 毫秒，Inventory 提交与等待 GPU 的中位数也由 215 增至 343 毫秒。下一步应分别测量文档编译、首次布局的文字测量和 GPU 提交等待。每组仅四次单播放器样本，无法据此推断长尾。

### 调整 GPU 初始化顺序

[中间版 .27 的独立对照](test/evidence/pass28/intermediate-inventory.json)中，先预热 WebGPU 管线、再在文档验证后创建 WebGL2 上下文，Inventory 在 Edge 的首帧从 3583 增至 4083 毫秒，在 Chrome 从 3803 增至 4002 毫秒。发现回退后中止了该版本后续的 Eight Planets 测速。[顺序诊断](test/evidence/pass28/ordering.json)中，Edge 的一次轮廓表面初始化从 1070 降至 9 毫秒。这组单次插桩数据只用于定位问题，不能当作端到端收益。.28 采用先准备轮廓程序、再预热 WebGPU 管线的顺序，以下重新与 .26 对照。基础引擎和动画规范沿用 .26 的安装包。

## 单播放器冷启动

表中为每组四次的中位数，降幅按未取整的 HYA 耗时计算，正值表示耗时缩短。末列用同一轮的新旧版本逐次比较。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .26 | HYA .28 | 耗时降幅 | 新版更快 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 2072 | 2111 | 3581 | 3480 | 2.8% | 3/4 |
| Inventory | Chrome | 2238 | 2340 | 3724 | 3521 | 5.4% | 3/4 |
| Eight Planets | Edge | 1699 | 1697 | 2007 | 1905 | 5.1% | 3/4 |
| Eight Planets | Chrome | 1672 | 1863 | 2148 | 1942 | 9.6% | 4/4 |

### 分段中位数

箭头从 .26 指向 .28。每一段分别取中位数，分段和可能与整体不同。首次推进包括绑定、状态机、布局、准备绘制和等待资源。

| 素材 | 浏览器 | 导入 | 包 | 引擎 | 创建播放器 | 首次推进 | 提交与等待 GPU |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 221 → 196 | 59 → 63 | 189 → 181 | 1530 → 1548 | 1329 → 1219 | 215 → 343 |
| Inventory | Chrome | 218 → 205 | 57 → 59 | 472 → 458 | 1339 → 1328 | 1405 → 1270 | 186 → 192 |
| Eight Planets | Edge | 192 → 198 | 82 → 83 | 196 → 198 | 838 → 904 | 540 → 344 | 161 → 197 |
| Eight Planets | Chrome | 214 → 205 | 81 → 96 | 473 → 406 | 724 → 724 | 414 → 281 | 207 → 207 |

## 首帧前的工作量

使用[独立诊断](test/evidence/pass28/work.json)记录相同 SDK 的函数调用。Edge 和 Chrome 分别按旧、新、新、旧顺序采样，每版两次取平均。阶段计时包含子函数，不可相加。网格调用次数含首次姿态更新，羽化统计仅含内羽化函数。以下 16 次诊断与正式测速分开。

| 素材 | 浏览器 | 文档编译 | 视觉对象创建 | 填充网格次数 | 描边网格次数 | 羽化次数 | 羽化耗时 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 487 → 579 | 240 → 188 | 2024 → 62 | 60 → 60 | 28 → 28 | 159 → 144 |
| Inventory | Chrome | 454 → 450 | 231 → 193 | 2024 → 62 | 60 → 60 | 28 → 28 | 133 → 128 |
| Eight Planets | Edge | 523 → 562 | 76 → 71 | 100 → 23 | 6 → 6 | 0 → 0 | 0 → 0 |
| Eight Planets | Chrome | 478 → 491 | 64 → 56 | 100 → 23 | 6 → 6 | 0 → 0 | 0 → 0 |

| 素材 | 浏览器 | 引擎阶段 | 适配器请求 | 设备请求 | 覆盖绘制 | 获取轮廓表面 |
|---|---|---|---|---|---|---|
| Inventory | Edge | 215 → 192 | 168 → 145 | 27 → 26 | 692 → 580 | 281 → 119 |
| Inventory | Chrome | 556 → 506 | 519 → 295 | 22 → 195 | 672 → 467 | 244 → 112 |
| Eight Planets | Edge | 199 → 155 | 90 → 103 | 91 → 28 | 331 → 151 | 233 → 28 |
| Eight Planets | Chrome | 505 → 429 | 465 → 303 | 23 → 110 | 298 → 148 | 202 → 27 |

| 素材 | 浏览器 | 首次混合姿态耗时 | 样式更新次数 | 请求重建几何次数 | 轮廓预编译提交 | 获取轮廓表面 | 首张遮罩变换 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 349 → 324 | 926 → 926 | 926 → 926 | 0 → 7 | 281 → 119 | 0 → 0 |
| Inventory | Chrome | 450 → 424 | 926 → 926 | 926 → 926 | 0 → 6 | 244 → 112 | 0 → 0 |
| Eight Planets | Edge | 56 → 41 | 536 → 138 | 536 → 137 | 0 → 61 | 233 → 28 | 100 → 131 |
| Eight Planets | Chrome | 47 → 32 | 536 → 138 | 536 → 137 | 0 → 6 | 202 → 27 | 1 → 1 |

旧版未单独提交轮廓预编译，记为 0。获取轮廓表面为整帧累计调用时间。新版将部分工作移至播放器创建，需结合创建和首次推进的总时间判断。姿态耗时包括流式布局及其文字测量，不等于单独的状态机求值时间。

## 实现与保护措施

- [播放器实例化](../../extensions/src/animation/Animation2DRuntime.ts)在较大的生产场景构建期间复用局部填充网格，按路径命令、原始浮点位、填充规则和容差区分。每个实例独立持有可写数组。每次构建最多保存 256 项，键和网格数组共用 2 MiB 预算，构建结束释放。未绘制的[矢量遮罩](../../extensions/src/animation/AnimationVectorCoverage.ts)只准备坐标和边界，实际需要时再解码命令。

- [首次姿态更新](../../extensions/src/animation/production/ProductionCoreStateVisualRuntime.ts)参考 Rive 的 Artboard::updateComponents 按需更新思路，索引受管理的节点和组件，保留曾被覆盖的槽位以便恢复。首次采样省去没有历史写入的恢复操作，纯填充改色保留原几何。状态机混合、布局和交互仍正常执行。

- [GPU 资源准备](../../extensions/src/animation/AnimationOutlineSurface.ts)在[渲染播放器](../../extensions/src/animation/production/Player.ts)读取有界的自有属性描述符后，若检测到轮廓和合成标记，先批量提交四个固定轮廓程序的编译和链接，再预热 WebGPU 管线。预热不执行素材代码，不影响正式文档验证。缺少提示时仍在首次绘制时申请。首次使用时再检查链接状态、定位参数。按文档共享，取消、失败和销毁时回收。CPU 评估不申请该资源。

## 负载和计时口径

Edge 与 Chrome 各使用新浏览器配置，按轮换顺序启动，1280 × 720，DPR 1，时间增量为 0。每次从播放器导入前开始计时，直至官方 WebGL2 finish 返回或 HYA WebGPU 队列完成。计入本机资源读取与初始化，不含离线转换、浏览器进程启动、编辑器外壳、实际屏幕呈现。未清理系统和驱动缓存。

共 64 次单播放器启动及 8 次含独立评估的校验。每次启动前按两秒窗口检查全机 CPU 负载，低于或等于 40% 或等待满 40 秒开始，等待时间在计时外。达到上限且仍高负载的 0 次同样计入统计。测试过程中系统负载仍可变化。样本量有限，无法推断长尾延迟。

| 素材 | 浏览器 | .26 范围 | .28 范围 | 等满仍超限 |
|---|---|---|---|---|
| Inventory | Edge | 3531–3728 | 3426–3630 | 0/18 |
| Inventory | Chrome | 3581–3866 | 3328–3856 | 0/18 |
| Eight Planets | Edge | 1981–2159 | 1867–2018 | 0/18 |
| Eight Planets | Chrome | 1956–2259 | 1897–1968 | 0/18 |

[Inventory 原始数据](test/evidence/pass28/inventory.json) · [Eight Planets 原始数据](test/evidence/pass28/eight-planets.json)

### 含独立评估的校验流程

每个组合仅一对样本。该流程额外创建并推进独立评估实例，不能用它的总耗时衡量用户打开单播放器的速度。

| 素材 | 浏览器 | 总耗时 | 其中独立评估 |
|---|---|---|---|
| Inventory | Edge | 5313 → 4987 | 2029 → 1933 |
| Inventory | Chrome | 4910 → 4575 | 2029 → 1701 |
| Eight Planets | Edge | 4508 → 4171 | 2625 → 2594 |
| Eight Planets | Chrome | 4428 → 4122 | 2867 → 2620 |

## 八份素材画面回归

共 16 个单独首帧和 548 帧完整交互回放，像素哈希全部与保留的 HYA 基线一致。[两份重点素材](test/evidence/pass28/frames.json)和[其他六份素材](test/evidence/pass28/other-frames.json)同时核对了 pass22 原始回放和 .26 的逐帧哈希。该检查不重新测量相对 Rive 的像素误差、稳态帧率或音频偏移。

| 素材 | Edge 一致帧数 | Chrome 一致帧数 |
|---|---|---|
| inventory-demo-v2 | 34 | 34 |
| eight-planets-grid | 36 | 36 |
| game-menu-ad-police-files | 34 | 34 |
| joystick-databound-keyframe | 34 | 34 |
| grid-placement-bound | 34 | 34 |
| text-fit | 34 | 34 |
| text-style-background | 34 | 34 |
| double-library-with-image | 34 | 34 |

## 工程检查

本轮在 .27 完成 Engine 全仓类型检查、3318 项测试和构建。调整初始化顺序后，.28 重新通过扩展类型检查、构建和全部 1365 项测试，另有 37 项针对性测试、API 与边界检查、转换器 370 项测试、编辑器类型检查、构建、120 项测试和 10 组浏览器验证。已校验编辑器安装文件和设备测试包的一致性。

[编辑器大项目测试](test/evidence/pass28/editor.json)在 .27 并行构建期间出现一次拖动 P95 为 60.6 毫秒，超过 50 毫秒门槛。独立复测 .27 为 18.2 毫秒、.28 为 20.6 毫秒，均通过。未修改门槛。本轮没有重新测量上轮未通过的[旧版 Lottie 小素材解析性能](test/evidence/pass26/legacy-offline.json)。

## 本机复测

在工具目录运行[对照脚本](scripts/p4/compare-startup.mjs)及[回放核对](scripts/p4/check-startup-frames.mjs)，输出目录使用新路径。另一份测速素材的 ID 是 official-eight-planets-grid。

~~~powershell
$kit = "artifacts/pass28/release"
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
$env:RIVE_STARTUP_CHECK_LOAD = "1"
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass26/release/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
$ids = (Get-Content "$kit/kit/kit.json" -Raw | ConvertFrom-Json).assets.id
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" @ids
~~~
