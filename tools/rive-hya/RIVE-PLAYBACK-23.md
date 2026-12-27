# Rive 与 HYA 首帧冷启动对照

2026-12-26，Windows 10.0.19045，GeForce GTX 1070 Ti。旧版为 `0.1.5-workspace.20`，新版为 [Editor 安装包 .23](test/evidence/pass23/installed.json)。本轮针对上次耗时最长的 Inventory 和 Eight Planets。

## 结果

下表为一次只创建一个播放器时的首帧中位数，单位为毫秒。每个组合启动四次。最后一列只比较两个 HYA 版本，使用未取整值。

| 素材 | 浏览器 | Rive WebGL2 2.40.0 | Rive WebGL2 2.57.1 | HYA .20 | HYA .23 | 耗时降幅 |
|---|---|---:|---:|---:|---:|---:|
| Inventory | Edge | 2032 | 2026 | 5508 | 4676 | 15.1% |
| Inventory | Chrome | 2333 | 2509 | 5616 | 4757 | 15.3% |
| Eight Planets | Edge | 1630 | 1833 | 2951 | 2676 | 9.3% |
| Eight Planets | Chrome | 1966 | 2075 | 3147 | 2706 | 14.0% |

新版 HYA 的 16 次单播放器启动均比对应的旧版配对更快。Inventory 在 Edge 上仍比 Rive 2.40.0 多用 2.64 秒。四次样本用于本机方向判断，不能推断其他设备的长尾延迟。[Inventory 原始数据](test/evidence/pass23/inventory.json)和 [Eight Planets 原始数据](test/evidence/pass23/eight-planets.json)包含启动顺序、版本、摘要和每次分段时间。

### 上轮为什么有 7 秒以上的记录

[上次完整验收](test/evidence/pass23/previous-gate.json)中，Edge 的 Inventory 为 7577 毫秒，Eight Planets 为 7973 毫秒。旧流程会创建独立的 CPU 评估播放器，推进到资源就绪，记录轨迹并销毁，然后再初始化渲染引擎和正式播放器。独立评估用于交叉验证。单播放器诊断只创建实际渲染实例，保留文档检查、资源加载、绑定、状态机和首帧绘制。带时间轴跳转、绑定探针和列表比对的工作负载仍保留评估实例。

保留原先的独立评估步骤，另做一次首帧复核。每个版本每个组合各一次，单位为毫秒。两条路径的 JIT 热身和缓存状态不同，不能直接用总耗时减去评估时间推断单播放器耗时。

| 素材 | 浏览器 | .20 含评估总耗时 | .23 含评估总耗时 | .23 其中独立评估 |
|---|---|---:|---:|---:|
| Inventory | Edge | 7568 | 6696 | 2655 |
| Inventory | Chrome | 7688 | 6450 | 2779 |
| Eight Planets | Edge | 8347 | 7642 | 5500 |
| Eight Planets | Chrome | 8131 | 7466 | 5480 |

## 优化和剩余耗时

对照 Rive 源码 `3e488f072ff3047f61e22b42b398f244978157bb` 的 `renderer/src/gl/render_context_gl_impl.cpp`，其中 `tryStartAsyncUbershaderCreation` 在设备支持时提前安排管线编译并复用已存在的变体。此处用于理解设计，两个官方包的耗时均来自直接运行发布的 WebGL2 版本。

- HYA 对单采样的抖色与羽化或遮罩组合，使用实际渲染的描述符和设备缓存提前请求管线。仅新增变体时提交空命令列表，让浏览器尽早处理待编译工作，未提交绘制或等待栅栏。实际绘制仍根据当前目标和深度格式查找管线。纯评估不访问 GPU。
- 元数据在复制时验证属性描述符，减少重复遍历。严格模式仍拒绝访问器、隐藏属性、原型键、符号和稀疏数组。完整覆盖且不需要圆角或连接校正的内羽化区域跳过冗余计算。
- 提前创建管线本身会把一部分等待移到首次推进。最终版以总耗时作为判断依据，未把末端等待缩短量全部算作首帧收益。

各阶段分别取中位数，单位为毫秒。各列中位数之和可能与整体中位数不同。

| .23 实际渲染 | 载入代码 | 读包和解析等 | 初始化引擎和场景 | 创建播放器 | 首次推进到就绪 | 录制与等待 GPU |
|---|---:|---:|---:|---:|---:|---:|
| Inventory Edge | 217 | 55 | 236 | 1797 | 2089 | 215 |
| Inventory Chrome | 230 | 65 | 652 | 1834 | 1781 | 176 |
| Eight Planets Edge | 211 | 91 | 308 | 1180 | 691 | 174 |
| Eight Planets Chrome | 250 | 95 | 436 | 1007 | 692 | 215 |

下一步优先剖析 Inventory 创建时的文档校验与实例化、首次布局、路径覆盖和遮罩生成。首次推进也包括资源等待与 GPU 同步，不能将整个阶段归为状态机计算。Eight Planets 的 CPU 评估仍值得作为单独问题处理。

## 方法与验证范围

- Edge 159 和 Chrome 159，每次启动独立浏览器配置目录，本机 HTTP 提供相同源素材和冻结的转换包。1280 × 720，DPR 1，时间增量为 0。四种播放器轮换顺序，每种在每个位置各出现一次。共 64 次单播放器和 8 次带独立评估的冷启动。
- 从导入播放器代码前计时，包括本机加载、官方 WASM 初始化或 HYA 引擎初始化、资源就绪和实际绘制。官方以 WebGL2 的 `finish()` 返回为终点，HYA 以 WebGPU 队列完成为终点。两者使用各自的原生后端。浏览器进程启动、离线转换、编辑器外壳、外网传输和显示器实际呈现均不在计时内。未清除操作系统与驱动缓存。
- [画面核对](test/evidence/pass23/frames.json)在计时外读取实际单播放器首帧，并比较原交互流程的完整帧。两款浏览器分别核对 Inventory 34 帧、Eight Planets 36 帧，合计 140 帧全部与 .20 的 HYA 像素哈希一致。原有 Rive 画面精度缺口仍在。本轮没有重新执行八份素材的完整正式验收。
- 最终包通过扩展类型检查、构建、1356 项测试、边界和 API 检查，转换器 370 项、编辑器 120 项测试以及 10 组浏览器验证通过。引擎仓库级类型检查、测试和构建在增加最后一次空列表提交前已通过。最终变更后重跑了受影响的扩展、编辑器和转换器验证。

复测入口为 [冷启动对比](scripts/p4/compare-startup.mjs)和[首帧与回放核对](scripts/p4/check-startup-frames.mjs)。在本目录运行，输出目录需为新目录。将下列素材 ID 替换为 `official-eight-planets-grid` 可复测另一份素材。

```powershell
$kit = 'artifacts/pass23/release'
$sha = (Get-FileHash "$kit/kit/kit.json").Hash.ToLowerInvariant()
node scripts/p4/compare-startup.mjs "$kit/kit" $sha ../../../Engine ../../../.tmp-rive-runtime-g10 artifacts/pass22/sdk "$kit/sdk" "$kit/new-study" official-inventory-demo-v2
node scripts/p4/check-startup-frames.mjs "$kit/kit" $sha artifacts/pass22/current-a ../../../.tmp-rive-runtime-g10 "$kit/new-frames" official-inventory-demo-v2 official-eight-planets-grid
```
