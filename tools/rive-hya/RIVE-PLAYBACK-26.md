# HYA 首帧优化与本机回归 · workspace.26

2026-12-26，Windows 10，i7-7700，GeForce GTX 1070 Ti。对照 [.25](test/evidence/pass25/installed.json)、[本轮编辑器安装包 .26](test/evidence/pass26/installed.json) 和两个官方 Rive WebGL2 版本。各项时间均为毫秒。

## 结论

四个组合的首帧中位数均有下降，16 组同轮配对中有 11 组更快。Inventory 在 Edge 和 Chrome 上分别缩短约 97 和 175 毫秒，仍比 Rive 2.40 多用约 1.57 秒。两端都未达到 3 秒。样本分布有重叠，尤其是 Inventory 在 Edge 上仅 2 组更快。

Eight Planets 在 Edge 上 4 组均更快。创建阶段缩短约 185 毫秒，首次推进增加约 135 毫秒。独立诊断的两次首张遮罩变换等待由 1、44 毫秒变为 107、89 毫秒，说明部分等待出现在更靠后的阶段。浏览器调用耗时包含底层同步，现有数据不能确定等待的具体原因。

本轮 .26 单播放器引擎阶段最长约 611 毫秒。Chrome 诊断中，Inventory 两次适配器请求分别为 335、415 毫秒，设备请求分别为 197、25 毫秒。没有复现上轮的 1.9 秒极值，仍需更多样本判断长尾。为控制对照条件，基础引擎使用与 .25 相同的安装包，重新构建了动画规范和扩展。

## 单播放器冷启动

表中为每组四次的中位数，降幅按未取整的 HYA 耗时计算，正值表示耗时缩短。末列用同一轮的新旧版本逐次比较。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .25 | HYA .26 | 耗时降幅 | 新版更快 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 1950 | 2064 | 3617 | 3520 | 2.7% | 2/4 |
| Inventory | Chrome | 2166 | 2301 | 3919 | 3744 | 4.5% | 3/4 |
| Eight Planets | Edge | 1644 | 1693 | 2170 | 2010 | 7.4% | 4/4 |
| Eight Planets | Chrome | 1848 | 1699 | 2181 | 2149 | 1.5% | 2/4 |

### 分段中位数

箭头从 .25 指向 .26。每一段分别取中位数，分段和可能与整体不同。首次推进包括绑定、状态机、布局、准备绘制和等待资源。

| 素材 | 浏览器 | 导入 | 包 | 引擎 | 创建播放器 | 首次推进 | 提交与等待 GPU |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 199 → 216 | 56 → 60 | 181 → 224 | 1554 → 1472 | 1386 → 1300 | 198 → 233 |
| Inventory | Chrome | 236 → 216 | 56 → 61 | 592 → 484 | 1465 → 1328 | 1377 → 1372 | 184 → 261 |
| Eight Planets | Edge | 260 → 207 | 86 → 88 | 208 → 245 | 1013 → 828 | 376 → 511 | 217 → 161 |
| Eight Planets | Chrome | 202 → 210 | 91 → 92 | 462 → 498 | 806 → 706 | 416 → 398 | 193 → 217 |

## 首帧前的工作量

使用[独立诊断](test/evidence/pass26/work.json)记录相同 SDK 的函数调用。Edge 和 Chrome 分别按旧、新、新、旧顺序采样，每版两次取平均。阶段计时包含子函数，不可相加。网格调用次数含首次姿态更新，羽化统计仅含内羽化函数。以下 16 次诊断与正式测速分开。

| 素材 | 浏览器 | 文档编译 | 视觉对象创建 | 填充网格次数 | 描边网格次数 | 羽化次数 | 羽化耗时 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 609 → 474 | 272 → 242 | 4083 → 2024 | 663 → 60 | 54 → 28 | 277 → 134 |
| Inventory | Chrome | 471 → 462 | 269 → 215 | 4083 → 2024 | 663 → 60 | 54 → 28 | 267 → 141 |
| Eight Planets | Edge | 585 → 539 | 163 → 73 | 309 → 100 | 136 → 6 | 0 → 0 | 0 → 0 |
| Eight Planets | Chrome | 521 → 458 | 141 → 61 | 309 → 100 | 136 → 6 | 0 → 0 | 0 → 0 |

| 素材 | 浏览器 | 引擎阶段 | 适配器请求 | 设备请求 | 覆盖绘制 | 获取轮廓表面 |
|---|---|---|---|---|---|---|
| Inventory | Edge | 245 → 248 | 194 → 196 | 30 → 30 | 841 → 607 | 253 → 247 |
| Inventory | Chrome | 506 → 503 | 235 → 375 | 256 → 111 | 675 → 635 | 239 → 249 |
| Eight Planets | Edge | 153 → 158 | 101 → 103 | 30 → 30 | 363 → 380 | 213 → 224 |
| Eight Planets | Chrome | 582 → 331 | 542 → 291 | 25 → 23 | 341 → 332 | 216 → 219 |

- [组合文档解析](../../animation-spec/src/composition/json.ts)在验证每一项自有数据属性时构造独立副本。先按输入顺序检查，再对对象键排序并冻结。保留总字节、节点、深度、稠密数组和保留键检查，避免整份文档重新编码为文本再解析。对外编码器保持原有规范化格式。

- [场景实例化](../../extensions/src/animation/Animation2DRuntime.ts)按需构建静态路径网格。矩形检测和无覆盖遮罩的情况仍生成原网格。过长路径、变形、修饰器、虚线和独立评估沿用提前生成路径，保留曲线细分上限。

- [羽化计算](../../extensions/src/animation/AnimationFeatherCoverage.ts)每张图只读取一次所需的像素循环变换参数，逐行复用不变项。只在没有圆角和接缝修正、残差必定量化为零时省去剩余计算。

- [逆遮罩复用](../../extensions/src/animation/AnimationOutlineCoverage.ts)仅用于完全不透明、尚未按具体路径裁剪的内羽化输入。缓存键含路径、仿射矩阵、裁剪窗口和羽化参数。每个轮廓表面最多保留 64 项，像素与键合计预算 2 MiB。

## 负载和计时口径

Edge 与 Chrome 各使用新浏览器配置，按轮换顺序启动，1280 × 720，DPR 1，时间增量为 0。每次从播放器导入前开始计时，直至官方 WebGL2 finish 返回或 HYA WebGPU 队列完成。计入本机资源读取与初始化，不含离线转换、浏览器进程启动、编辑器外壳、实际屏幕呈现。未清理系统和驱动缓存。

共 64 次单播放器启动及 8 次含独立评估的校验。每次启动前按两秒窗口检查全机 CPU 负载，低于或等于 40% 或等待满 40 秒开始，等待时间在计时外。全部 72 次启动均达到负载条件。测试过程中系统负载仍可变化。样本量有限，无法推断长尾延迟。

| 素材 | 浏览器 | .25 范围 | .26 范围 | 等满仍超限 |
|---|---|---|---|---|
| Inventory | Edge | 3446–3834 | 3340–3744 | 0/18 |
| Inventory | Chrome | 3588–4093 | 3692–3820 | 0/18 |
| Eight Planets | Edge | 2092–2211 | 1931–2143 | 0/18 |
| Eight Planets | Chrome | 2062–2302 | 1993–2266 | 0/18 |

[Inventory 原始数据](test/evidence/pass26/inventory.json) · [Eight Planets 原始数据](test/evidence/pass26/eight-planets.json)

### 含独立评估的校验流程

每个组合仅一对样本。该流程额外创建并推进独立评估实例，不能用它的总耗时衡量用户打开单播放器的速度。

| 素材 | 浏览器 | 总耗时 | 其中独立评估 |
|---|---|---|---|
| Inventory | Edge | 4981 → 5345 | 1843 → 1996 |
| Inventory | Chrome | 4974 → 4532 | 1825 → 1689 |
| Eight Planets | Edge | 4297 → 4251 | 2585 → 2561 |
| Eight Planets | Chrome | 4325 → 4398 | 2686 → 2704 |

## 八份素材画面回归

共 16 个单独首帧和 548 帧完整交互回放，像素哈希全部与保留的 HYA 基线一致。[两份重点素材](test/evidence/pass26/frames.json)和[其他六份素材](test/evidence/pass26/other-frames.json)同时核对了 pass22 原始回放和 .25 的逐帧哈希。该检查不重新测量相对 Rive 的像素误差、稳态帧率或音频偏移。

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

## 工程验证

引擎全仓类型检查、测试、构建、边界和 API 检查通过，包含动画规范 170 项及扩展 1362 项测试。转换器 370 项测试、编辑器 120 项测试及 10 组浏览器验证通过。已核对编辑器安装文件与测速 SDK 的哈希。

[旧版 Lottie 语料离线检查](test/evidence/pass26/legacy-offline.json)未通过。64 份缓存素材中，小素材组的最低解析加速比中位数在并行构建时为 1.130 倍，单独复测为 1.154 倍，均低于 1.25 倍门槛。该项比较独立 HYA 二进制的 `parseAnimation` 与 `convertLottie`，未覆盖本轮改动的 Rive 组合文档解析。验收门槛和正式基线均未修改。

## 本机复测

在工具目录运行[对照脚本](scripts/p4/compare-startup.mjs)及[回放核对](scripts/p4/check-startup-frames.mjs)，输出目录使用新路径。另一份测速素材的 ID 是 official-eight-planets-grid。

~~~powershell
$kit = "artifacts/pass26/release"
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
$env:RIVE_STARTUP_CHECK_LOAD = "1"
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass25/release/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
$ids = (Get-Content "$kit/kit/kit.json" -Raw | ConvertFrom-Json).assets.id
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" @ids
~~~
