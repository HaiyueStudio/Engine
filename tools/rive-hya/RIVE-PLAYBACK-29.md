# HYA 首帧优化与本机回归 · workspace.29

2026-12-27，Windows 10，i7-7700，GeForce GTX 1070 Ti。对照 [.28](test/evidence/pass28/installed.json)、[本轮编辑器安装包 .29](test/evidence/pass29/installed.json) 和两个官方 Rive WebGL2 版本。各项时间均为毫秒。

## 结论

Inventory 在 Edge 和 Chrome 上分别缩短约 201 和 264 毫秒。八次新版单播放器启动均超过 3 秒，中位数距离目标仍差 192 和 323 毫秒。相对 Rive 2.40.0，仍慢约 1.13 和 1.04 秒。最大的两段开销是播放器创建和首次推进，下一轮优先拆分文档编译、视觉对象创建和首轮状态计算。

独立诊断中，Inventory 的文字布局从 964 次降到 140 次，遮罩光栅化从 177 次降到 100 次，同步读回画布的耗时降至约 3 毫秒。索引绘制次数保持 195 次。对同一画面的重复工作减少，仍需处理的首次绑定和绘制没有省略。

Eight Planets 在 Edge 的四轮中均有改善。Chrome 中位数缩短 6.7%，但仅两轮更快，最慢一次从 2183 增至 2229 毫秒。两种浏览器的首次推进和包含独立评估的校验总耗时均有增加，不能据此认定每个阶段都有改善。

## 单播放器冷启动

表中为每组四次的中位数，降幅按未取整的 HYA 耗时计算，正值表示耗时缩短。末列用同一轮的新旧版本逐次比较。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .28 | HYA .29 | 耗时降幅 | 新版更快 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 2061 | 2166 | 3393 | 3192 | 5.9% | 4/4 |
| Inventory | Chrome | 2286 | 2298 | 3587 | 3323 | 7.3% | 3/4 |
| Eight Planets | Edge | 1737 | 1775 | 2096 | 1884 | 10.1% | 4/4 |
| Eight Planets | Chrome | 1825 | 1948 | 2095 | 1955 | 6.7% | 2/4 |

### 分段中位数

箭头从 .28 指向 .29。每一段分别取中位数，分段和可能与整体不同。首次推进包括绑定、状态机、布局、准备绘制和等待资源。

| 素材 | 浏览器 | 导入 | 包 | 引擎 | 创建播放器 | 首次推进 | 提交与等待 GPU |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 208 → 206 | 69 → 56 | 203 → 180 | 1545 → 1516 | 1131 → 1045 | 228 → 171 |
| Inventory | Chrome | 216 → 215 | 61 → 56 | 424 → 491 | 1339 → 1323 | 1259 → 1091 | 208 → 120 |
| Eight Planets | Edge | 236 → 217 | 86 → 93 | 210 → 143 | 954 → 856 | 353 → 378 | 199 → 191 |
| Eight Planets | Chrome | 242 → 228 | 86 → 82 | 514 → 421 | 768 → 714 | 255 → 264 | 212 → 251 |

## 首帧前的工作量

使用[独立诊断](test/evidence/pass29/work.json)记录实际 SDK 的函数调用。Edge 和 Chrome 分别按旧、新、新、旧顺序采样，每版两次取平均并四舍五入。阶段计时包含子函数，不可相加。16 次诊断未纳入正式测速。文字布局次数统计实际进入布局计算的次数，含同帧的初始和实时约束。

| 素材 | 浏览器 | 文档编译 | 复制文档 | 混合姿态 | 布局求解 | 文字测量 | 文字布局次数 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 547 → 498 | 96 → 77 | 369 → 255 | 201 → 112 | 130 → 52 | 964 → 140 |
| Inventory | Chrome | 459 → 436 | 82 → 60 | 445 → 350 | 252 → 154 | 158 → 70 | 964 → 140 |
| Eight Planets | Edge | 612 → 529 | 136 → 87 | 34 → 35 | 6 → 7 | 0 → 0 | 0 → 0 |
| Eight Planets | Chrome | 482 → 437 | 119 → 71 | 37 → 32 | 7 → 6 | 0 → 0 | 0 → 0 |

| 素材 | 浏览器 | 遮罩请求 | 实际光栅化 | 外部纹理复制次数 | 按 RGBA8 估算复制字节 | 画布读回耗时 |
|---|---|---|---|---|---|---|
| Inventory | Edge | 177 → 177 | 177 → 100 | 190 → 113 | 18297324 → 13285852 | 223 → 3 |
| Inventory | Chrome | 177 → 177 | 177 → 100 | 190 → 113 | 18297324 → 13285852 | 117 → 3 |
| Eight Planets | Edge | 41 → 41 | 41 → 36 | 41 → 36 | 6848000 → 4682320 | 116 → 4 |
| Eight Planets | Chrome | 41 → 41 | 41 → 36 | 41 → 36 | 6848000 → 4682320 | 122 → 3 |

| 素材 | 浏览器 | 新建纹理 | 新建缓冲区 | 写入缓冲区 | 渲染通道 | 非索引绘制 | 索引绘制 | 队列提交 |
|---|---|---|---|---|---|---|---|---|
| Inventory | Edge | 203 → 126 | 589 → 589 | 586 → 586 | 40 → 40 | 2 → 2 | 195 → 195 | 2 → 2 |
| Inventory | Chrome | 203 → 126 | 589 → 589 | 586 → 586 | 40 → 40 | 2 → 2 | 195 → 195 | 2 → 2 |
| Eight Planets | Edge | 58 → 53 | 133 → 133 | 130 → 130 | 16 → 16 | 0 → 0 | 43 → 43 | 2 → 2 |
| Eight Planets | Chrome | 58 → 53 | 133 → 133 | 130 → 130 | 16 → 16 | 0 → 0 | 43 → 43 | 2 → 2 |

以上为浏览器 WebGPU 接口的调用计数。外部纹理复制字节按宽高乘四估算，不含步长对齐和驱动内部开销。画布读回耗时统计 Canvas 2D 的 getImageData。提交与等待阶段还包括渲染记录、上传及主机等待，不能直接解释为 GPU 执行时间。

## 实现与保护措施

- [文档复制](../../extensions/src/animation/text/PlainTextData.ts)在已校验的文档复制过程中累计 JSON 字节、节点和深度。对转义和多字节字符串使用实际编码长度。超限时仍由原检查定位错误。

- [文字测量](../../extensions/src/animation/AnimationTextRasterizer.ts)在[单轮布局](../../extensions/src/animation/production/CoreFlowLayout.ts)内按字体对象、组件、解析后的文档、约束及测量模式复用尺寸。字体回退、预排版字形、表达式和动态样式不跨实例复用。缓存限 256 项，键总长度上限为 512 KiB。

- [遮罩复用](../../extensions/src/animation/AnimationVectorCoverage.ts)按坐标、输出像素相位、描边、羽化与填充参数精确匹配。[绘制准备](../../extensions/src/animation/production/CoreCompositionVisual.ts)结束即丢弃查找表，单次最多 256 项。各实例保持独立的四边形，共享位图由实例和快照共同持有，最后一次释放时关闭。

- [GUI 字体图集](../../engine/src/gui/GuiFontOwner.ts)对需要扫描彩色字形的内建浏览器画布，在[首次获取上下文](../../engine/src/font/BitmapFontBuilder.ts)时启用 willReadFrequently。外部画布工厂和普通位图字体构建保持原路径。

## 负载和计时口径

Edge 与 Chrome 各使用新浏览器配置，按轮换顺序启动，1280 × 720，DPR 1，时间增量为 0。每次从播放器导入前开始计时，直至官方 WebGL2 finish 返回或 HYA WebGPU 队列完成。计入本机资源读取与初始化，不含离线转换、浏览器进程启动、编辑器外壳、实际屏幕呈现。未清理系统和驱动缓存。

共 64 次单播放器启动及 8 次含独立评估的校验。每次启动前按两秒窗口检查全机 CPU 负载，低于或等于 40% 或等待满 40 秒开始，等待时间在计时外。72 次启动均在等待上限内满足负载条件。测试过程中系统负载仍可变化。样本量有限，无法推断长尾延迟。

| 素材 | 浏览器 | .28 范围 | .29 范围 | 等满仍超限 |
|---|---|---|---|---|
| Inventory | Edge | 3378–3608 | 3148–3250 | 0/18 |
| Inventory | Chrome | 3327–3806 | 3235–3447 | 0/18 |
| Eight Planets | Edge | 1905–2200 | 1851–1928 | 0/18 |
| Eight Planets | Chrome | 1793–2183 | 1891–2229 | 0/18 |

[Inventory 原始数据](test/evidence/pass29/inventory.json) · [Eight Planets 原始数据](test/evidence/pass29/eight-planets.json)

### 含独立评估的校验流程

每个组合仅一对样本。该流程额外创建并推进独立评估实例，不能用它的总耗时衡量用户打开单播放器的速度。

| 素材 | 浏览器 | 总耗时 | 其中独立评估 |
|---|---|---|---|
| Inventory | Edge | 4980 → 4881 | 1918 → 1984 |
| Inventory | Chrome | 4559 → 4500 | 1864 → 1714 |
| Eight Planets | Edge | 4638 → 4654 | 2743 → 2875 |
| Eight Planets | Chrome | 4130 → 4375 | 2657 → 2924 |

## 八份素材画面回归

共 16 个单独首帧和 548 帧完整交互回放，像素哈希全部与保留的 HYA 基线一致。[两份重点素材](test/evidence/pass29/frames.json)和[其他六份素材](test/evidence/pass29/other-frames.json)同时核对了 pass22 原始回放和 .28 的逐帧哈希。该检查不重新测量相对 Rive 的像素误差、稳态帧率或音频偏移。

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

## 交付与验证

已核对[编辑器实际安装内容](test/evidence/pass29/installed.json)与测速 SDK。安装包 SHA-256 为 `e54ab15e33daa6e8aebac071237901fb94a20eff1361a79a6b353f9e73b0192b`。引擎仓库 3322 项、转换工具 370 项、编辑器 120 项和 10 组浏览器验证均通过。仓库构建、类型、API、职责与边界检查通过。[编辑器大项目测试](test/evidence/pass29/editor.json)中拖动 P95 为 21.3 毫秒，低于 50 毫秒门槛。

[检查记录](test/evidence/pass29/checks.json)保留两次初验失败及复测结果。转换器测试加载器现解析实际文字测量模块，遮罩测试只模拟光栅化并检查快照延迟释放。字节预算测试增加了单独的补充平面字符，并用 5000 组随机文档比对实际 UTF-8 长度。未放宽限制或调整验收阈值。

编辑器构建仍报告 harfbuzzjs 引用的 `module` 被作为外部依赖处理，浏览器验证通过。本轮未复测此前未通过的[旧版 Lottie 小素材解析性能](test/evidence/pass26/legacy-offline.json)。

## 本机复测

在工具目录运行[对照脚本](scripts/p4/compare-startup.mjs)及[回放核对](scripts/p4/check-startup-frames.mjs)，输出目录使用新路径。另一份测速素材的 ID 是 official-eight-planets-grid。

~~~powershell
$kit = "artifacts/pass29/release"
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
$env:RIVE_STARTUP_CHECK_LOAD = "1"
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass28/release/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
$ids = (Get-Content "$kit/kit/kit.json" -Raw | ConvertFrom-Json).assets.id
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" @ids
~~~
