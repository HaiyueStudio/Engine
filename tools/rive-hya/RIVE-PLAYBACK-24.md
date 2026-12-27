# Rive 与 HYA 首帧复测 · workspace.24

2026-12-26，Windows 10，i7-7700，GeForce GTX 1070 Ti。比较 [Editor 已安装的 .24](test/evidence/pass24/installed.json) 与 [.23](test/evidence/pass23/installed.json)。测试覆盖 Inventory 和 Eight Planets。每轮均按相同顺序轮换四种版本，每个素材和浏览器组合各 4 次独立启动，另对两个 HYA 版本各做 1 次带独立 CPU 评估的启动。两轮合计 144 次。

## 结论

**Inventory 创建播放器的时间缩短了，首次可见画面仍需约 4.7 至 4.9 秒。** 复测中 Edge 首帧中位数减少 302 毫秒，Chrome 减少 217 毫秒。Edge 只有一组配对更快，样本区间重叠，暂不能认定为稳定加速。复测的 Rive 2.40 两端均约 2.38 秒。剖析指向首次布局求解、轮廓遮罩和内羽化，优先检查首次布局里重复测量的来源。

**Eight Planets 独立 CPU 评估的重复描边成本下降，单播放器的收益不稳定。** 复测中 Edge 单播放器慢了 121 毫秒，Chrome 快了 51 毫秒。两端创建播放器都省了超过 220 毫秒，首次推进却增加了 250 毫秒以上。按本次结果保留 Edge 首帧回退为待解决问题。

## 复测的单播放器首帧

下表为中位数，单位为毫秒。降幅按未取整的 HYA 首帧中位数计算，负数表示变慢。末列按同一轮中两个 HYA 版本的相同采样序号配对。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .23 | HYA .24 | 耗时降幅 | 新版更快 |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 2385 | 2150 | 5153 | 4851 | 5.9% | 1/4 |
| Inventory | Chrome | 2384 | 2514 | 4946 | 4729 | 4.4% | 3/4 |
| Eight Planets | Edge | 1690 | 1810 | 2447 | 2568 | -4.9% | 1/4 |
| Eight Planets | Chrome | 2217 | 2264 | 2859 | 2808 | 1.8% | 2/4 |

### 分段中位数

箭头从 .23 指向 .24。各列中位数单独计算，不能相加还原整体中位数。首次推进包含布局、状态机、绘制准备和等待资源就绪。

| 素材 | 浏览器 | 导入 | 包 | 引擎 | 创建播放器 | 首次推进 | 提交与等待 GPU |
|---|---|---|---|---|---|---|---|
| Inventory | Edge | 315 → 301 | 65 → 80 | 205 → 283 | 1908 → 1623 | 2281 → 2153 | 240 → 353 |
| Inventory | Chrome | 244 → 238 | 71 → 66 | 510 → 584 | 1922 → 1540 | 1943 → 2072 | 224 → 211 |
| Eight Planets | Edge | 215 → 255 | 102 → 106 | 130 → 143 | 1185 → 957 | 682 → 936 | 159 → 206 |
| Eight Planets | Chrome | 226 → 249 | 96 → 90 | 459 → 448 | 1113 → 860 | 699 → 1016 | 223 → 215 |

### Eight Planets 首次推进的额外剖析

在上述计时结束后另做 [Edge CPU 采样与遮罩分段测试](test/evidence/pass24/planet-profile.json)。这些诊断开启了采样或插桩，不混入冷启动表。每版各三次 CPU 采样，播放器创建的采样中位数从 1161 降至 855 毫秒，首次推进从 635 增至 852 毫秒。各调用树含子调用，不能相加。

另用两组交错对照拆解绘制。每次均准备 41 张遮罩，输出合计 1,712,000 像素。创建输出面、复制和转移位图合计约 8 至 9 毫秒。第一张遮罩为 414,720 像素，取得 2D 上下文仅需约 0.3 毫秒。主要等待出现在 [首次设置画布变换](../../extensions/src/animation/AnimationVectorCoverage.ts)时，旧版两次为 225 和 278 毫秒，新版为 475 和 522 毫秒。后续轮廓绘制分别为 164、233 和 193、168 毫秒。这里测的是浏览器调用返回前的墙钟时间，不能据此将等待归因于矩阵计算。需要进一步区分浏览器延迟分配画布和等待前面已提交的 GPU 工作。

对临时诊断副本增加 `willReadFrequently` 提示后，首次变换等待仍为 561 和 532 毫秒，同组默认设置为 583 和 534 毫秒。首次推进也没有稳定缩短，因此未将该提示加入安装包。

### 负载记录

复测在打开每个浏览器配置前，按 2 秒窗口读取全机 CPU 使用率，降至 40% 及以下或等满 40 秒即开始。等待时间不计入首帧。达到等待上限仍未达标的 8 次也计入统计。每次的 cpu.fixturePercent 包括浏览器进程启动及清理，不能解释成播放器线程占用。后台应用在测试期间仍可运行。

| 素材 | 浏览器 | 等满仍超限 | 新版首帧范围 | 旧版首帧范围 |
|---|---|---|---|---|
| Inventory | Edge | 2/18 | 4275–6151 | 4262–5673 |
| Inventory | Chrome | 2/18 | 4387–4948 | 4676–5344 |
| Eight Planets | Edge | 0/18 | 2489–3226 | 2413–2673 |
| Eight Planets | Chrome | 4/18 | 2740–3235 | 2650–3111 |

[复测 Inventory](test/evidence/pass24/inventory.json) · [复测 Eight Planets](test/evidence/pass24/eight-planets.json)

## 首轮单播放器结果

首轮未设置 CPU 启动条件，期间观察到其他浏览器任务并行。保留全部记录，两轮分别报告。

| 素材 | 浏览器 | Rive 2.40.0 | Rive 2.57.1 | HYA .23 | HYA .24 | 耗时降幅 |
|---|---|---|---|---|---|---|
| Inventory | Edge | 2477 | 2723 | 6234 | 6121 | 1.8% |
| Inventory | Chrome | 2928 | 2964 | 5334 | 5305 | 0.6% |
| Eight Planets | Edge | 1931 | 2247 | 2996 | 2707 | 9.6% |
| Eight Planets | Chrome | 2321 | 2131 | 3142 | 3246 | -3.3% |

[首轮 Inventory](test/evidence/pass24/inventory-initial.json) · [首轮 Eight Planets](test/evidence/pass24/eight-planets-initial.json)

## 含独立评估的校验流程

这一流程会额外创建并推进一个独立播放器。表格按 .23 → .24 展示，每轮每格为一次配对，不能将评估耗时的下降等同于单播放器提速。

| 素材 | 浏览器 | 首轮总耗时 | 首轮其中评估 | 复测总耗时 | 复测其中评估 |
|---|---|---|---|---|---|
| Inventory | Edge | 9719 → 8900 | 4014 → 2988 | 7571 → 6976 | 3186 → 2202 |
| Inventory | Chrome | 6735 → 7838 | 2625 → 2756 | 6474 → 6790 | 2741 → 2484 |
| Eight Planets | Edge | 10647 → 6324 | 7334 → 3533 | 8392 → 6604 | 5799 → 3631 |
| Eight Planets | Chrome | 11587 → 7575 | 8438 → 4109 | 7972 → 4740 | 5977 → 2736 |

## 实现和验证

- [组合文档](../../extensions/src/animation/production/SourceComposition.ts)沿用格式协商完成的内置状态机和数据绑定验证。[不可变快照](../../extensions/src/animation/text/PlainTextData.ts)只对内部产生的冻结副本复用预算统计，仍累计字节、深度和节点数。超限时走逐项检查，保留错误定位。外部对象不享受这条快捷路径。

- [运行时节点](../../extensions/src/animation/Animation2DRuntime.ts)在生产路径的零锚点且无扩展注册表时省去一层实体。[流式布局](../../extensions/src/animation/production/CoreFlowLayout.ts)允许在同一轮比较初始和当前树，检查拓扑、样式、尺寸、约束和文字测量结果。羽化积分跳过权重为零的贡献。

- [描边网格](../../extensions/src/animation/AnimationPathTessellator.ts)由确定性的生产覆盖实现显式开启共享。缓存键保留原始路径、容差、连接和虚线参数，区分正负零，不含颜色。每端口最多 512 项，键和数组预算 4 MiB。命中返回可写副本，避免动画或回滚串改。只缓存 CPU 数组，不持有 GPU 对象。

- 引擎全仓类型检查、测试、构建、边界和 API 检查通过，其中扩展 1358 项。转换器 370 项，编辑器 120 项及 10 组浏览器验证通过。编辑器离线安装后核对包文件和测试 SDK 哈希。

- [复测画面](test/evidence/pass24/frames.json)与[上一版](test/evidence/pass23/frames.json)的四个首帧哈希和 140 个交互回放哈希逐一相同。该检查保护既有画面，未重新评估与官方的像素误差，也未重跑八份素材的完整验收。

## 计时与复现

Edge 和 Chrome 159，1280 × 720，DPR 1，时间增量 0。每次使用全新浏览器配置。同一台电脑的 HTTP 服务提供原始 .riv 和冻结转换包。从导入播放器前开始，到 Rive WebGL2 finish 或 HYA WebGPU 队列完成。包含代码加载、初始化、资源就绪和绘制，不含浏览器进程启动、离线转换、编辑器外壳和屏幕呈现。未清理系统和驱动缓存。四个样本适合本机方向判断，无法估计长尾或其他设备表现。

[本机对照脚本](scripts/p4/compare-startup.mjs)和[画面核对脚本](scripts/p4/check-startup-frames.mjs)。在本目录下执行，输出使用新目录。将素材 ID 替换为 official-eight-planets-grid 并更换输出目录即可复测另一份。省略 RIVE_STARTUP_CHECK_LOAD 环境变量可复现首轮流程。

~~~powershell
$kit = "artifacts/pass24/release"
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
$env:RIVE_STARTUP_CHECK_LOAD = "1"
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass23/release/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" official-inventory-demo-v2 official-eight-planets-grid
~~~
