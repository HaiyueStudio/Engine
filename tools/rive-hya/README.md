# Rive → HYA 研发工作区

[最新播放对齐与本机复验](RIVE-ALIGNMENT.md)记录字形定位、大面积填充、音频事件时序和播放耗时的实测变化。

[Rive 能力清单与下一轮开发顺序](CAPABILITIES.md) 对照公开 SDK 和候选播放器，列出全部注册类型、属性、双目标转换诊断与独立播放的差距。运行 `npm run capabilities` 生成文档和 JSON，`npm run capabilities:check` 校验清单。

这里维护离线转换器、样本清单和 SDK 消费测试。研发分支为 `feature/rive-development`。公开 Engine 继续执行 ADR 0104 的 `release:no-rive` 检查。

第三、四阶段的[组合回归、脚本交付选择和复跑方法](STAGES-3-4.md)包含候选播放器的新增能力、未覆盖场景及逐文件脚本清单。

[本机问题修复与验收](PLAYBACK-FIXES.md)记录文本与矩形的边缘修复、跨端导出一致性、设备回放观测和全量回归结果。

[播放优化复验](PLAYBACK-OPTIMIZATION.md)记录文字轮廓、Inventory 开场、Joystick 角点和大素材首帧的修复及实测结果。对照数据来自[上轮本机验收](CURRENT-PC.md)。

## 运行

使用 Node.js 22 或更新版本，在本目录执行以下命令。

```sh
npm ci
npm test
npm run convert -- input.riv output-directory --artboard Main
npm run corpus -- /path/to/rive-runtime
```

转换命令要求一个新的输出目录。成功后可读取 `animation.hya`、`manifest.json`、`conversion-report.json` 和素材所需的资源与 sidecar。省略画板名时选第一画板。语料命令使用清单中的画板、动画和状态机，先逐份核对输入长度和 SHA-256，再运行转换。Windows 上本轮验证使用 `D:\HaiyueStudio\.tmp-rive-runtime-g10`。其他机器可按 [八个样本的不可变地址和哈希](test/corpus.json) 准备相同目录结构。第三方素材留在参考工作区。

### 随包交付外置音频

在输入命令中添加 `--assetManifest assets.json`。清单是一个 JSON 数组，每项包含 Rive 的数字 `assetId`、相对于清单目录的 `file`、`mimeType`、`byteLength`、`sha256`、`revision`、`licenseId` 和 `allowedUse`。例如把音频放在清单旁边的 `audio/tone.wav`，将该路径写入 `file`。转换会核验文件并把音频字节与时间轴事件一起封装，播放时可以离线读取。

## 2026-12-03 实施 P0 前的基线

| 项目 | 结果 |
| --- | --- |
| SDK | npm 官方 `@haiyue/animation-spec`、`@haiyue/engine`、`@haiyue/extensions` 均锁定为 0.3.0。转换器依赖 Animation Spec，消费测试使用 Engine 和 Extensions。 |
| 历史来源 | 从 G10 提交 `40926b9eda6aa55d35066aba134b021fa981fad6` 取严格读取器、注册表、转换管线和能力映射。旧构建目录和引擎私有源码导入已移除。 |
| 输入与格式 | 正式样本采用冻结的 Rive 7.3，另允许一份按哈希锁定的 7.0 纵向滚动样本。8/8 个正式样本都生成 HYA 二进制容器 v3，并通过编译器注册的能力校验和二进制回读。原始 Rive 输入、HYA 输出哈希及默认组件的诊断见 [本地实测](artifacts/sdk-corpus.json)。 |
| SDK 默认组件 | Text Style Background、Double Library with Image 两项可由 `Animation2DComponent` 直接加载。Police Files、Inventory、Joystick、Eight Planets、Text Fit 首先报告状态机 v2 未注册，Grid Placement 首先报告数据绑定未注册。加载结果只证明构造和解析。 |
| 画面与行为 | 本轮尚无 0.3.0 同帧像素或交互通过记录。历史 G10 的 Inventory 在 `8a8dab2` 有 0/34 个像素比较通过，Text Fit 在 `402261f` 有 26/34 个通过。两份不同提交的证据分别保留。 |
| 侧车能力 | 私有编译器复用公开 SDK 的布局、状态机、数据、交互、语义和音频校验器。独立的 vector-visual、参数化 rig、sandbox-script 侧车遇到缺少公开校验入口时显式失败。普通可执行矢量组件继续走 HYA 核心校验。 |

同一源文件内的已解析资源字节直接传给转换器，避免再次解析或把资源提取记作官方渲染器验证。内嵌素材无已知权利声明时记为 `NOASSERTION`。冻结样本跑批使用各自清单中的来源和许可。归类账本中的 `native-semantic` 是旧适配器的映射声明，仍需逐条验证。

## 迭代规划

格式兼容见[官方素材复测](test/evidence/format-76.json)。构建后执行 `node scripts/generate-registry-76.mjs <rive-runtime> --check` 核对注册表，再执行 `node scripts/p3/verify-format-76.mjs <rive-runtime>` 重新扫描固定提交。7.4 的文字拟合、7.5 的图片命中与 7.6 的隐藏嵌套画板延迟实例化以文件版本标记在导入报告的 `formatFeatures` 中。常规导入只读取模块入口、文件内顺序及字节。已核验的 GPU Canvas 模块可生成独立绘制计划。格式可读与运行时画面相符分别验收。

### GPU Canvas 与脚本参考

编辑器使用 `convertRive(bytes, {}, [], {sdkTarget:'candidate'})` 转换。用 `playHyaDelivery` 播放时自动绘制。自管 GPU 的宿主可对带有 `gpuCanvas` 的交付结果调用 `createGpuCanvas(delivery, device, signal)`，逐帧调用 `advance(deltaSeconds)` 后采样 `texture`，结束时调用 `dispose()`。每个实例有独立时钟。针对单一固定布局，支持动态网格、图片着色和内嵌子画板三项已核验程序。变更脚本或资源后保留未支持诊断。默认 SDK 目标继续保留原有诊断。

执行 `npm run pack:editor`，再运行 `node scripts/p3/verify-gpu-canvas.mjs <rive-runtime> <Engine>`。从固定的 [官方提交](https://github.com/rive-app/rive-runtime/tree/3e488f072ff3047f61e22b42b398f244978157bb/src/wasm/web) 装配 JavaScript 运行器，用测试宿主记录原始 Wasm 的资源上传和绘制调用。嵌套文件采用同步加载。Chrome WebGPU 独立回放，与 HYA 的 256×256 离屏结果逐通道比较，最终引擎画布另查可见性。详见[验证结果](test/evidence/gpu-canvas.json)。参考侧未构建完整 C++ 播放器，未验证进程隔离。旧版 `shader_module_new` 缺少宿主绑定，空 RSTB 请求返回 0，均不授予绘制能力。

目标是让开发者选定 `.riv` 的画板、动画或状态机，离线生成 HYA，然后在编辑器和游戏里用同一个公开播放器预览、驱动和释放。第一轮以冻结的 Rive 7.3、官方参考播放器 `@rive-app/webgl2@2.40.0` 和海月 SDK 0.3.0 为准。

### P0 · 先让三个样本通过公开播放器实测

实测 Grid Placement、Joystick、Double Library with Image 的 `animation.hya` 都是核心 v3 二进制，直接交给 `parseHyaComposition` 均返回 `E_HYA_COMPOSITION_FORMAT`。另外，Grid Placement 和 Joystick 的转换结果分别保留了 2 条和 4 条源属性描述，数据文档里的 `bindings` 却都是空数组。现有回放会写入测试专用的 `harnessProbe.value`，还需直接观察素材作者绑定的目标。

| 顺序 | 交付 | 验收 |
| --- | --- | --- |
| P0.1 固定官方行为 | 在官方播放器选定与清单一致的画板和实例，记录 Grid、Joystick 的真实源属性、初值、修改值及对应目标；用 Double Library 记录资源引用。 | 改两次值再恢复，保存同一时刻目标与一个无关对照的结果。Grid 是允许透明的结构样本，读取布局位置或尺寸；Joystick 按源文件实际绑定读取姿态或变换。 |
| P0.2 接通组合播放 | 转换器保留核心 `animation.hya`，另生成 SDK 已支持的 `haiyue-composition` 入口。用 `parts` 声明能力及依赖，用 `targets` 连接目标，资源按相对路径和哈希解析。同一扩展只执行一次。 | 独立项目仅安装公开 SDK，用 `createHyaPlayer` 完成求值、WebGPU 渲染和销毁。Double Library 的两个逻辑引用都有效，相同字节只加载一份，销毁后归还资源。 |
| P0.3 转换真实绑定 | 从源对象、属性和目标引用生成可执行 HYA 绑定。遇到未能映射的必要属性，在转换报告中给出对象、属性和原因。 | 在独立消费者重放 P0.1。Grid、Joystick 的目标跟随写入并恢复到参考值，无关目标保持稳定。三个样本各有官方与 HYA 的成对记录，其余五个逐项列明当前结果。 |

### P0 实现与实测

转换包的 `manifest.composition` 指向公开播放器可读取的 `composition.json`，同时交付核心 `animation.hya`。调用方从清单取组合入口，用 `createHyaPlayer` 初始化；调用 `player.data.run` 写入源实例的具名属性，逐帧 `advance`，退出时 `dispose`。图片资源可复用[按哈希校验与共享的资源端口](consumer/package-resources.mjs)。[独立消费者](scripts/p0/sdk-consumer.mjs)展示完整求值、渲染、读回和释放。

| 样本 | 公开 SDK 0.3.0 与官方对照 |
| --- | --- |
| Grid Placement | 写入 `column`、`span`，含负列号与恢复作者初值。官方 2.57.1 的单元格与 HYA 布局逐帧对齐。原画板两边都完全透明；另在哈希固定的副本上追加一个受原单元格裁剪的矩形，实测列起点与宽度。 |
| Joystick | 在 0 秒和 0.25 秒分别改写、恢复 X／Y 的起止端点。官方 2.57.1 与 HYA 的八帧矩形边缘差值最大 1 像素，背景采样保持一致，恢复后各自的整帧哈希回到写入前。范围为作者的数据绑定与线性时钟；完整指针事件回放归入后续交互验证。 |
| Double Library with Image | 两个逻辑图片、同一 SHA-256、各 245 字节。HYA 两处引用均解析，实际读取一次，销毁后资源持有数和缓存条目均为零。首帧官方参考全透明，HYA 有 29 个 alpha 超过 64 的像素，留给 P2 的嵌套图片绘制对照。 |

原参考 2.40.0 可以回读作者字段，Grid 的跨度会变，列位置保持原处；Joystick 的矩形也未跟随端点写入。Windows Chrome 158 原生 D3D11 实测中，两次运行的源文件、核心 v3、组合和 SDK 消费者哈希逐项一致。两份参考运行时独立安装在验收工具目录。八样本门禁继续使用其原参考。[2.40.0 原始结果](artifacts/p0-2.40.0-1796295156903.json) · [2.57.1 对照结果](artifacts/p0-2.57.1-1796295196251.json)

P0 时 Police Files 和 Inventory 分别有 32 和 202 个源绑定缺少可执行映射，Text Fit 和 Text Style Background 待做文字对照。Eight Planets 当时只产出核心 v3，组合触及 `E_HYA_COMPOSITION_LIMIT`。P1 重测时八个组合均可解析，逐项运行结果见下表。

复跑时，第二个参数指向已安装开发依赖的 Engine checkout，提供 Chrome 测试工具与打包器。两次执行各自输出带时间戳的 JSON，含逐帧值、边界、资源及浏览器信息。

```sh
npm ci
npm ci --prefix scripts/p0/reference
npm test
npm run test:p0 -- /path/to/rive-runtime /path/to/Engine 2.40.0
npm run test:p0 -- /path/to/rive-runtime /path/to/Engine 2.57.1
npm run corpus -- /path/to/rive-runtime
```

### P1 · 通用转换与首个分歧

绘制顺序取自画板内的对象顺序，嵌套实例在宿主位置绘制。列表实例和文字从布局样式、模板引用与作者绑定取值。动画、状态转移和悬停监听按源文件中的索引连接到公开 HYA 状态机与交互组件。状态机跨过首段动画的时长后仍可继续绘制、响应输入和更新绑定。遇到无法执行的脚本或无法映射的条件，转换报告会给出源对象及原因。[求值器](scripts/evaluate.mjs) · [状态与交互转换](scripts/source-graph.mjs)

在 Windows Chrome 中，原素材和改名副本分别用官方 WebGL2 2.40.0、海月 WebGPU 0.3.0 播放。每端独立比对 10 个时刻的整帧哈希。另做的 Signal Panel 使用不同的对象层级、椭圆命中区、纵向轨道和状态索引，两端都实测了移动、悬停进入／退出、修改透明度与恢复。这个素材的像素采样在首帧已有差异。

| 冻结素材 | 本次双端回放 |
| --- | --- |
| Grid Placement | 两次回放的透明画板像素采样一致。可见布局探针另见 P0。 |
| Joystick、Eight Planets、Double Library with Image | 两端完成回放，像素通道的首个分歧都在 0 秒。 |
| Police Files、Inventory、Text Fit、Text Style Background | 官方端取得首帧，SDK 渲染端在首帧等待资源就绪超时。该帧依赖的比较均标为阻塞。 |

88 个素材／通道组合中，17 项的已采观测一致，16 项有差异，44 项被首帧阻塞，11 项缺少双端可比观测。复跑 P0 时，2.57.1 的 11 项检查全部通过；2.40.0 复现既有的四项 Grid 与 Joystick 差异。[2.57.1 回归](artifacts/p0-2.57.1-1796300385300.json) · [2.40.0 回归](artifacts/p0-2.40.0-1796300642786.json)

八份输入各转换两次，分别比较核心、归档和转换报告的 SHA-256。诊断按冻结场景执行两次回放、三种视口及 DPR，每个通道保留首个差异、阻塞或缺少观测的位置。像素通道在实际视口上渲染后取 64×64 个点，几何通道比较原生绘制调用。没有公共活跃状态、输入接收者或资源替换目标时，结果标为缺少观测。双机整帧准入属于 P4。[八样本诊断摘要](test/evidence/p1-diagnostic.json) · [采集与复核入口](scripts/p1/verify.mjs)

```sh
npm run test:p1 -- /path/to/rive-runtime /path/to/Engine
```

### P2 · 冻结的八素材实测

Windows 正式回放覆盖 8 份官方素材，每帧比较 64×64 个采样点，预乘 RGBA 各通道容差为 2/255。274/274 对帧通过像素门禁，8/8 份素材通过 P2 保真度判定，销毁后资源均已释放。[正式回放与逐项判定](test/evidence/p2-candidate-replay.json)

默认回放同时检查信号面板、单段与多段绑定文字、字形、文字背景和半透明背景重叠六个探针。27 帧均对照完整分辨率的像素及官方 Canvas 实际提交的作者对象顺序。文字节点内的字形和底色由整帧像素验证。单段文字清空后，画面只剩指示灯；多段文字只清空第一段时，第二段仍参与绘制。重叠对象的反例保留官方像素与顺序，只交换 SDK 记录中的上下层，两个时钟探针都必须检出首帧顺序错误。

Police Files 的多行复用同一模板，Inventory 的绑定颜色也会覆盖用于识别对象的 RGB 标记。诊断在同版本官方 Canvas 播放器中记录实际绘制句柄，用仅修改混合模式的标记副本识别填充和描边，再用模板与屏幕变换匹配具体实例。匹配时不读取 HYA 的绘制先后，得到身份后才对比顺序。若同一位置存在多个候选，或同一绘制句柄跨帧变更归属，该帧不能通过。两份素材各 34 对帧的顺序均完整匹配。

Inventory 的转换器现在把格子和分类图标放回各自列表或占位图形的绘制位置。此前医疗格统一追加在标题之后，重叠时会盖住标题。摇杆样例还覆盖了透明填充：官方原始绘制调用完整保留，比较可见顺序时跳过普通源叠加中透明度为零的绘制。

Eight Planets 的 36 对帧均取得完整绘制顺序。375 ms 的 Vapor 采用渐变填充。同版本官方 Canvas 播放器分别回放原文件和只替换 RGB 的标记副本，逐次核对变换、渐变坐标、色标位置及透明度，再与 HYA 实际提交的作者对象比较。上述素材的正式像素均取自未改动的 WebGL2 回放。

Double Library with Image 只有画板与图片。官方运行时给嵌套画板创建命中代理，原始记录中 `hasListeners()` 为真。两端的 26 次输入请求均记录为无接收者。

Eight Planets 两轮共 36/36 对帧的像素、可见边界和两个根状态层一致或在原容差内。水星眼睑的线宽按所属画板计算。1750 ms 的疤痕曾被过早裁掉，原因是裁剪路径漏掉了源形状下面的子形状。补齐轮廓及其相对变换后，该点与官方逐通道一致。对动态路径，转换器在帧内检查控制点的插值误差，按需补采样。625、875 和 2000 ms 的原超差点现在最大误差均为 1/255。[逐点数据与单变量对照](test/evidence/eight-planets-mercury-input.json)

Inventory 的第二轮桌面、平板都曾出现羽化边缘色差。现在 HYA 消费端和官方端各自管理离屏纹理，跨同一素材的两轮播放器挂载保留纹理，并提高斜向羽化积分的精度。两帧最大通道差均为 2，超差采样点均为 0。可用 `--isolated-target` 复现每轮重置 HYA 纹理时的 32/34 结果。[同一候选四种纹理配置对照](test/evidence/p2-inventory-second-replay.json)

#### 首轮记录

八份冻结素材在 Windows Chrome、NVIDIA Pascal 上完成两次回放，覆盖三种视口与 DPR。官方端固定 WebGL2 2.40.0，海月端使用当前工作区的私有播放器构建。每个素材转换两次并核对核心、归档和报告哈希。首个像素分歧另行重播，保存原分辨率的官方画面、HYA 画面和绝对差分 PNG，逐端核对整帧哈希。

| 素材 | 原像素预算内的帧对 | 已验证的变化和剩余差异 |
| --- | ---: | --- |
| Text Fit | 24 / 34 | 首帧等待和跳转时的文字位图均可完成。拟合使用字体度量，段距只计在段落之间。竖屏可见板外文字的裁剪仍有差异。 |
| Text Style Background | 0 / 34 | 字形和圆角底色均可见。自制双字形素材可分别复现字形边缘和背景覆盖差异。 |
| Police Files | 0 / 34 | 八条案件记录均可见。列表行位置、排版和嵌套交互仍有差异。 |
| Eight Planets | 0 / 36 | 恢复状态机选取的水星初始画面。修复圆头描边共边导致的求交异常，数字输入可写入。嵌套状态、悬停和细节仍待对齐。 |
| Inventory | 0 / 34 | 布局背景按父子绘制顺序合成。物品格、脚本绘制及羽化仍有差异。 |
| Grid Placement、Double Library、Joystick | 34 / 34、22 / 34、0 / 34 | 保留相同输入和采样。Grid 的画板透明，另通过 P0 观察可见布局。 |

严格验收尚未通过。274 个时刻／回放配对中，80 对满足冻结的 64×64 RGBA 采样预算。八份素材的 SDK 资源租约和缓存均归零。活跃状态缺少可比观测或逻辑绘制顺序未经证实时，单独标记。原生 draw call 数用于定位分歧。P0 在官方 2.57.1 的 11 项均通过，冻结 2.40.0 复现既有的四项 Grid／Joystick 差异。[逐素材证据](test/evidence/p2-fidelity.json) · [最小复现与接口评审](test/evidence/p2-api-review.md)

```sh
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine
npm run test:p2 -- /path/to/rive-runtime /path/to/Engine official-text-fit
node scripts/p2/summarize.mjs artifacts/p2-<timestamp>.json test/evidence/p2-fidelity.json
```

第一条使用候选播放器并对差异返回非零退出码，第二条可独立复核已发布 SDK。原始 JSON、PNG 与采样差分 PPM 位于工具目录的 `artifacts/`。

### P3 · AnimationEditor 素材工作流

在 AnimationEditor 的「导入来源」或资源面板选择 Rive 7.0–7.6 文件，选定画板、动画和状态机，再点「转换并保存素材」。同名画板按同名组内序号区分。命令行可用 `--artboardOccurrence 1` 选择同名的第二块画板。外部资源按源 ID 定位到本地文件并填写许可。资源行的 HYA 按钮可以查看转换诊断、预览已保存的包、导出和重新导入。保存工程后可以离线重开，更新时重新选择源文件。

私有 [编辑器工具包](editor-kit/package.json) 的转换入口在 Worker 中运行，编辑器、命令行复用同一个读取器和求值器。游戏只需导出的 HYA 包和播放入口。产品回归覆盖实际画布、保存重开、修改源文件、同 ID 重导入、撤销重做、取消、错误输入、缺资源后重新定位及独立游戏播放。第五阶段的八个官方样本保存重开后均保持原包字节。与 Node 独立转换对照，六份逐字节一致，另外两份存在浮点尾数及相应校验值差异，详见[逐包记录](test/evidence/editor-integration.json)。

第五阶段集成版编辑器将通过校验的 HYA 包单项上限设为 16 MiB，工程内嵌资源总量上限为 40 MiB，普通资源仍采用 5 MiB 的单项及合计限制。提交前检查序列化工程的 64 MiB 上限。参见[主仓集成与设备验收](STAGES-5-6.md)。

从工具目录运行：

```sh
npm run pack:editor -- <包输出目录> <已安装候选SDK的目录>
node scripts/p4/verify-editor-roundtrip.mjs <上游rive-runtime目录> <安装校验.json> <编辑器回归日志> <对照结果.json>
```

编辑器通过版本、锁文件和归档 SHA-256 固定工具包。产品回归入口是 AnimationEditor 的 `node test/run-rive-browser.mjs`，运行前先执行 `npm run build`。

候选版可直接播放签名的 GridBoxLayout。转换时指定 `sdkTarget: 'candidate'`，播放时使用同一候选播放器；通过播放器的数据接口修改 Rows、Columns 后，下一帧即重新布局。

编辑器工具包的 `./playback` 入口还提供两个宿主接口。

- 用 `createArtboardSlot(delivery, playerOptions)` 建立外部画板槽，`await slot.replace(id)` 按交付清单校验并切换画板。默认迁移时钟、速率、暂停／停止状态、兼容标量和列表。候选播放器的 `seekFrom` 可以迁移同构状态机的层及进行中的过渡。已发布的 0.3.0 只能按时钟定位，独立嵌套工厂也按时钟定位。调用 `slot.dispose()` 释放播放器及租约。
- 对未指定初始画板的根级绑定，在宿主数据提交后调用 `await slot.sync(hostPlayer, 'ab')`，其中 `ab` 换成实际属性名。属性填交付清单中注册的资源键，空字符串解绑。同一资源复用原子实例，宿主仍负责挂载和绘制。仅开启 stateful 的槽会跨模型名复制兼容的根属性，不重发触发器。普通槽换资源时从新模型默认值开始。
- 列表按编排时的实例身份迁移。新插入的标量行由目标列表重新创建。候选支持单一行内标量变化触发同一行布尔常量写入，解绑时清理旧行过渡和输入。更复杂的监听组合仍保留诊断。
- 在本目录执行 `npm run build` 后运行 `node scripts/p3/verify-artboard-handoff.mjs <Engine主仓库> <官方assets目录>`。官方文件来自 [rive-runtime 固定提交](https://github.com/rive-app/rive-runtime/tree/3e488f072ff3047f61e22b42b398f244978157bb/tests/unit_tests/assets)，校验[五份源文件哈希](test/fixtures/artboard-handoff.json)。外部与有状态画板检查数据及生命周期，两个列表样本对照官方 WebGL2 与候选 WebGPU 的完整画面，每通道容差 2/255。
- 用 `await createShaderSchedule(delivery, device, draws, target, signal)` 按数组顺序准备着色器绘制，再用 `attachShaderSchedule(scene, schedule, order, signal)` 加入场景。宿主提供每次绘制使用的纹理和采样器，以及与场景一致的颜色格式和采样数。返回的函数可卸载该绘制，取消 signal 也会卸载。

### P2–P4 · 保真度、编辑器与正式准入

| 阶段 | 实施重点 | 完成条件 |
| --- | --- | --- |
| P2 · 按首个分歧修保真度 | 先做 Text Fit 的换行、缩放和字形边缘，以及 Text Style Background 的背景合成；再做 Inventory 的羽化、渐变、裁剪和绘制顺序；最后做 Police Files、Eight Planets 的嵌套时钟、状态切换及悬停。 | 每项先对齐同帧状态与几何，再对齐官方图、HYA 图和像素差分。每次修复都重放已通过的素材，按原像素阈值判定。需要通用 HYA 新能力时，以可独立复现的最小素材提交 API 评审。 |
| P3 · 接入 AnimationEditor | P0 产物格式稳定后即可与 P1、P2 并行。复用现有资产导入流程，提供画板／动画／状态机选择、转换诊断、资源定位与重新导入。预览读取实际保存的 HYA。 | 同一素材走通导入、预览、保存、重开、修改源文件、重导入、撤销和游戏播放。重导入保留稳定资产 ID；缺资源、取消或转换失败时保留上次可用版本。 |
| P4 · 正式准入 | 在同一干净候选上用两台不同的 Windows 10+ 物理机，各跑 Chrome 和 Edge。按[既有回放合同](scripts/oracle/workload-plan.json)比对官方与 HYA，同时核验性能、资源释放、包体及第三方素材授权。 | 八个素材 × 两台设备 × 两个浏览器，共 32 份记录。沿用 11 通道、原视口／DPR、采样数及像素预算；由当前候选记录支持范围，历史结果保留原提交身份。 |

转换器与官方参考运行时留在研发工具链，游戏消费 HYA。增加其他 Rive 格式小版本时，单独固定输入版本、参考运行时与样本。首个可交付版本以 P0 的三个样本为界；完整八样本的兼容声明以 P4 为界。

P4 保留发布版 0.3.0 的[首轮验收](test/evidence/p4-qualification.md)。当前本地修复候选的八个素材均可在 Windows 原生 Chrome／Edge 播放，逐帧像素、GPU 计时和准入缺项见[修复复验](test/evidence/p4-repairs.md)。

目前可用一台 Windows 物理机。日常修复用这台机器的 Chrome 和 Edge 验证，按 8 个素材 × 2 个浏览器分别报告采集和通过数。第二台物理机的 16 组记录留待跨设备验收；本机的像素、输入和生命周期问题可以独立修复和复测。

在本目录运行 `node scripts/p1/physical-input.mjs`，用 Chrome 打开终端显示的本地地址，可验收候选播放器的中文输入法、候选窗定位和手柄焦点往返。完成后记录位于 `artifacts/physical-input/`。如需先检查浏览器入口，运行 `node scripts/p1/physical-input.mjs --smoke`，它用模拟快照检查标准按钮路由与焦点，不生成真机记录。

复现冻结参考的转换可使用以下命令。`--referenceRuntime` 选择 Rive 对绑定关键帧的求值方式。`--sdkTarget candidate` 启用本地新版播放器的指针坐标动作。使用发布版 0.3.0 的项目可保留默认 SDK 目标。独立消费者的 npm 安装目录可作为 `scripts/p4/prepare.mjs` 的第四个参数传入，设备包会记录锁文件、整包 integrity 和浏览器 bundle 的 SHA-256。

```sh
npm run convert -- input.riv new-output --artboard Main --referenceRuntime 2.40.0 --sdkTarget candidate
```

默认按官方 WebGL2 的文字边缘计算覆盖。要匹配 Rive 2.57.1 WebGPU 的四采样边缘，可在转换时选择对应后端。产物记录该选择，后续回放使用同一套采样规则。

```sh
npm run convert -- input.riv webgpu-output --artboard Main --referenceRuntime 2.57.1 --referenceBackend webgpu --sdkTarget candidate
```

### 独立跳转线性动画与逐帧诊断

转换时用 `--animation` 选择线性动画，配合 `--stateMachine` 和 `--sdkTarget candidate` 保留两者的轨道。转换器生成的核心部件名为 `core`。向本地候选播放器提交下面这一帧，线性动画会跳到 0.75 秒，状态机停留在当前时间，下一帧两者各自继续。需要同时推进状态机时，传入该帧实际的 `deltaSeconds`。整段组合跳转仍使用 `player.seek(seconds)`。

```js
const frame = player.advance({
  sequence: 3, deltaSeconds: 0, viewport: [96, 96], dpr: 1,
  animationSeek: { part: 'core', time: 0.75 },
});
```

在创建播放器时传入 `frameTrace: true`，可从成功提交的 `frame.trace` 读取各部件时钟、实例、活动状态、转场进度和参与混合的片段采样时间与权重。渲染模式还记录合批前每个绘制项的部件、实例、节点与视觉对象。诊断默认关闭。读取两份渲染回放时，下列命令报告首次差异的帧、字段及双方对象。

```sh
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine probe-clocks
node scripts/p1/compare-traces.mjs before.json after.json probe-clocks
```

### 文字边缘与羽化的完整画面对照

在本工具目录运行以下两条命令。第一条使用冻结的官方 WebGL2 渲染器，对照字形、圆角底色、半透明底色上的重叠字形，以及内外羽化。第二条换用官方 WebGPU 独立复核羽化。每个素材覆盖 DPR 1、2、3，包含竖屏视口。报告的 `fullPixels` 保存逐帧最大通道差、变化比例和 SSIM，`paintCoverage` 给出本项结论。

```sh
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine paint-probes
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine feather-coverage --compare-webgpu
```

Rive 转换采用候选播放器时会为嵌入文字启用轮廓覆盖，并遵循官方 GPU 对羽化填充的绕向要求。对单独的矩形填充，播放器按局部空间计算高斯覆盖，再对渐变和透明度合成。不同后端的实测差异见[画笔验收](test/evidence/p2-api-review.md#文字与羽化验收)。

候选播放器对非矩形的闭合填充复用轮廓遮罩。局部内羽化将半径和偏移投影到屏幕，沿轮廓分段积分高斯分布，再与原路径覆盖率相乘。该路径限于不超过 128 条命令的非零绕组填充。零模糊位移、世界空间、偶奇填充、形变和 MSAA 沿用原效果路径。

两份官方文字素材的指针、模型和绘制顺序可用下面的命令一并复核。报告中的 `authorPaints` 保存官方原件和颜色标记副本的逐笔记录，`logicalOrder` 保存作者对象顺序，`actionOutcomes` 与 `unexercisedActions` 标明哪些操作找到了真实目标。[Windows 双浏览器实测](test/evidence/p2-api-review.md#两份官方文字素材的绘制顺序与输入观测)

```sh
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine official-text
```

### 形状边缘、文字绑定与脚本绘制

候选播放器按输出像素密度和亚像素位置绘制字形与实色闭合路径。文字颜色和矢量填充色在合成时应用。椭圆、非等宽高的多边形和星形保留作者设置的宽高与原点。以下命令在 Windows Chrome 逐帧对照官方参考，覆盖 Signal Panel、独立字形、文字底色、三角形、多边形、星形，以及绑定文本的替换、清空和恢复。

```sh
npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine drawing-coverage
```

直接模型绑定按所选画板解析数字、字符串、布尔和颜色。支持的目标包括节点透明度和旋转、实色填充和描边颜色、描边宽度，以及文字内容。单样式文字还可绑定字号、字距和颜色。多个文字段分别保留字体样式，绑定其中一段需要 `--sdkTarget candidate`。

嵌套画板的绑定沿根实例的属性路径求值。同一模板创建的两个实例可以独立修改，也可以在运行时替换引用。例如 Inventory 的 `propertyOfTopData.player.value` 与 `propertyOfTopData.mission.value` 分别驱动各自的文本。自定义枚举保留作者的选项顺序和初始值，HYA 使用从零开始的序号。状态机支持模型布尔值的相等／不等比较、数字比较和自定义枚举的相等／不等比较。转换报告会标出未映射的源属性，包括未解析的列表作用域、转换器和条件。

#### 幂函数插值与重新绑定

候选转换器按完整脚本载荷的 SHA-256 识别官方 `curve` 和 `powered` 两种数学表达式。前者初始化为二次曲线，后者在绑定时读取 `power`，未绑定时采用素材设置的参数。转换包不执行 Luau。未知脚本保留诊断，脚本名称相同也不会获得执行能力。

- 状态机的固定二次或三次过渡复用 HYA 三次贝塞尔缓动。数值转换支持节点 X 或 Y、时间插值以及无额外标志的递增范围映射。
- 在 `scripted_interpolator_converter_inputs.riv` 中，使用 `player.data.run(tx => tx.set('Cubic', ['value'], 100))` 设置目标。通过 `player.data.rebind(root.id, 'Quad')` 切换实例，其中 `root` 是 core 文档的根画板节点。重新绑定会重新读取指数并清空旧进度。只写入 power 不会重跑初始化。预热计数只包含正时间步。
- 统一继承曲线的布局通过根画板的 `root.id + '-size'` 实例写入 `width` 或 `height`。子节点与嵌套画板共享同一棵布局树的尺寸变化。暂不转换各层使用不同脚本的布局。

[官方数值断言](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/tests/unit_tests/runtime/scripting/scripting_interpolator_test.cpp)与[本地验收记录](test/evidence/power-curves.json)分开记录数值验证和像素对照。官方浏览器发行版 2.57.1 对这三份脚本素材会线性回退。使用上面提交的 rive-runtime 检出执行以下命令即可复验数值。

```sh
npm run build
node scripts/p3/verify-power-curves.mjs <Engine完整目录> <rive-runtime目录>
```

#### 实时脚本

转换器按签名和程序字节识别脚本。除下文的背包脚本外，两段读取模型布尔值并决定状态转移，一段将指针的画板横坐标写入模型，一段根据布尔输入改变子画板的绘制位置。转换输出使用 HYA 的状态机、数据绑定和矢量节点。指针回写需选 `--sdkTarget candidate`。普通数据条件和受支持的静态子画板绘制也可由已发布的 0.3.0 播放器执行。候选播放器也支持脚本创建带默认状态机的子画板，并从初始姿态独立推进受支持的变换动画。

固定尺寸、起点对齐的列表可以插入、删除、替换和移动已导出的条目。转换器按实例身份关联绘制节点，重排后继续使用同一实例的数据。只有可解析的作者预设会生成备用实例。可转换的列表子状态机监听器按条目身份跟随已提交画面的命中区域。移除条目会释放它的拖动与指针捕获，重插后可重新点击。运行时创建任意模板以及自定义滚动物理仍须逐素材核对。

同一子画板的多个实例可以分别驱动自己的状态层和模型。直接布尔／同域枚举比较、监听器写回布尔／数值常量，以及画板坐标下的双轴绝对跟随和保留抓取偏移，均有双端对照入口。从工具目录运行以下命令，将最后一个参数替换为 `list-hit`（重排后点击、拖动、删除与重插）、`list-mutations`、`model-listener`、`pointer-alignment` 或 `draw-motion` 可检查对应能力。

```sh
npm run test:p2:preview -- --compare-2.57.1 /path/to/rive-runtime /path/to/Engine scoped-machine
```

包含其他自定义脚本的素材可用原始 Rive 运行时实时执行。下面的命令会打印本地预览地址，画布接收实际指针输入。运行目录为 `tools/rive-hya`；首次使用先在 `scripts/p0/reference` 下执行 `npm ci` 安装锁定的参考运行时。

```sh
npm run preview:script-live -- inventory.riv --artboard Inventory --stateMachine "State Machine 1"
```

编辑器包也提供可选入口 `@haiyue-research/rive-editor-kit/live-script`。宿主传入已初始化的 `@rive-app/webgl2` 2.57.1、画布和原始素材，可自行驱动时间、指针和模型。坐标使用画布像素，颜色使用归一化 RGBA。页面卸载时调用 `dispose()`。

```js
import { openLiveSession } from '@haiyue-research/rive-editor-kit/live-script';

const session = await openLiveSession(runtime, canvas, rivBytes, {
  artboard: 'Inventory', stateMachine: 'State Machine 1',
});
session.write('string', ['propertyOfTopData', 'player', 'value'], 'JC');
session.pointer('pointer-move', x, y, pointerId);
session.advance(deltaSeconds);
```

实时入口提供 `session.list(path)`、`session.newItem(model, preset)` 和 `session.scroll(...)`。列表支持按身份插入、移动、替换和删除，条目句柄可读写自身模型属性，并可在移除后重新插入。用毕调用 `dispose()`。失焦或丢失指针捕获时可调用 `session.cancelPointer(id)` 释放当前手势。需要运行完整的五段背包脚本时使用此入口。

Windows 上可用锁定的官方 `inventory_demo_test_v2.riv` 和 `layout/layout_scroll_vertical.riv` 单独复核实时脚本与滚轮。第三个可选参数是解包后的 editor-kit 目录，用于验证实际交付字节。前者比较空闲、两条拖放路径、取消及画板外释放；后者比较相同时钟下有无滚轮输入，并记录每次滚动的命中回执。

```sh
node scripts/p2/verify-live-inventory.mjs /path/to/inventory_demo_test_v2.riv /path/to/Engine
node scripts/p2/verify-live-inventory.mjs /path/to/layout_scroll_vertical.riv /path/to/Engine
```

嵌套子状态机可以读取上级模型的布尔、数值和自定义枚举。候选播放器还支持监听器在两个实例之间复制相同类型的直接绑定；枚举须属于同一枚举定义。`ancestor-enum` 与 `ancestor-copy` 分别对照直接写入和从条目向父模型复制，同时检查动画移走控件后点击旧位置的效果。

#### HYA 原生背包与滚动

候选 SDK 会核对 Inventory 桌面素材和五段签名脚本的字节。首帧有 24 个槽位，第八次更新显示默认的 12 件盾牌。全部 165 个模型实例按作者菜单顺序排列，支持点选分类和写入 `propertyOfMenuGrid.enumCategory`。网格与装备槽引用同一件物品，切换分类后仍保留装备。悬停 0.8 秒后详情在 180 毫秒内渐显，移出关闭。背包的 X4 物品使用 2×2 个格子，所有占位引用同一模型。两件已装备物品交换前先校验双方的落点、分类和占用。越界、多个阻挡物、取消或失焦时，正在拖动的物品回原位。

原生映射的布局与物品工厂限定于这份素材。未知脚本会产生降级诊断，不能直接执行。需要原脚本行为和逐像素画面时，可使用下文的实时交付入口。

在工具目录运行以下命令。编辑器包也可调用 `convertRive(bytes, selection, attachments, {sdkTarget:'candidate'})`，用当前工作区的候选播放器加载导出包。默认目标为已发布的 0.3.0。

```sh
npm run convert -- inventory_demo_test_v2.riv inventory-out --artboard Inventory --stateMachine "State Machine 1" --referenceRuntime 2.57.1 --sdkTarget candidate
```

单轴横向和纵向 ScrollConstraint 复用拖拽、释放减速、取消回位和边界限制。绘制和命中使用同一视口。向播放器传入逻辑坐标和滚轮增量 `{kind:'wheel', consumed:false, point:[x,y], value:[0,dy]}`。视口外的滚轮会被忽略。读取器支持 7.0–7.6 的已知字段，分版拒绝原因见[能力清单](CAPABILITIES.md)。

模型对照使用上面实时入口采集的参考记录，按相同指针和时钟逐帧检查双方的模式、物品和槽位。左右落槽后会临时修改槽内物品名称，检查网格是否同步变化，再恢复原名。WebGPU 验证单独检查局部像素和实际命中，包括滚动 47 个逻辑像素与滚动一整行时的差异。两项检查均在出现分歧时返回非零。

```sh
node scripts/p2/compare-inventory-model.mjs inventory_demo_test_v2.riv artifacts/live-inventory-<timestamp>.json /path/to/Engine
node scripts/p2/verify-scoped-bindings.mjs /path/to/rive-runtime /path/to/Engine
node scripts/p2/verify-native-collections.mjs inventory_demo_test_v2.riv layout_scroll_vertical.riv /path/to/Engine --horizontal layout_scroll_horizontal.riv
```

#### P1 独立绘制对照

以 Rive 2.40.0 为参考，18 组分层检查的 73 帧通过全尺寸 RGBA 对照。8 份官方素材使用原 64×64 采样网格，两轮共 260/274 帧通过，上一轮为 240/274。[边缘绘制复测](test/evidence/p2-edge-repairs.json) 分列了两种口径、逐视口数据和原始报告哈希。

| 素材 | 问题与处理 | 复测结论 |
| --- | --- | --- |
| Police Files | 字形在字体坐标中升阶，曲线端点和控制点分别按 float32 舍入后再求切线，避免近水平边缘的法线方向翻转。 | 34/34 帧通过，超差采样点从 62 降至 0。三个视口首帧的全分辨率诊断仍分别有 43、57、49 个像素超差。 |
| Inventory | 使用原素材的 16×16 CategoryIcon。内发光偏移按画板坐标换算，原轮廓和反向羽化取较小覆盖率，渐变和空槽描边保留抗锯齿。 | 20/34 帧通过。超差采样点从 346 降至 201，含 90 个边缘点和 111 个内部点。内部最大通道差为 3，边缘为 15。 |

[图标与裁剪复测](test/evidence/p2-inventory-icons.json) 保持单通道容差 2。正式网格中，分类栏超差点从 110 降至 2，两次回放均在同一位置，最大通道差为 3。另取竖屏第 7 步的全分辨率画面，12 个盾牌图标区域共从 1,008 个超差像素降至 0，最大通道差为 1。三个视口首帧的分类栏局部区域仍有 152、224、141 个像素超差。

[格子内发光与渐变复测](test/evidence/p2-inventory-slot-paints.json) 使用相同的官方画面与采样网格。两轮背包与医疗格区域的超差点从 629 降至 178，装备格从 56 降至 8。三个视口首帧的全分辨率背包与医疗格区域分别从 10,445、13,030、9,199 降至 3,389、3,637、2,624。区域统计包含重叠绘制，不能把所有残差归因于同一图层。

#### P2 半透明背景与多层合成

Rive 的半透明背景逐层写入 RGBA8，舍入误差会在叠加时累积。候选转换先把渐变色标的透明度量化到 8 位，再插值。WebGL2 参考路径为半透明布局背景和多层填充标记颜色抖动，按自下而上的图集坐标处理预乘 RGB。抖动不改变 alpha，遮罩输出、羽化输入和未标记的普通 HYA 不启用新增路径。

[背景与多层合成复测](test/evidence/p2-inventory-mix-paints.json) 保持单通道容差 2。两轮 34 帧的 RGBA 绝对误差总和从 62,984 降至 32,412。背包和装备格以外的超差点从 386 降至 162，背包与医疗格从 178 降至 176，装备格仍为 8。三个视口首帧的全分辨率超差像素分别从 20,464、26,790、16,952 降至 11,595、12,562、9,342。

#### P2 数字轮廓、面板边线与格子圆角

[Inventory 局部复测](test/evidence/p2-inventory-details.json) 按原单通道容差 2 统计。下表汇总桌面、平板、竖屏各自第一轮首帧的全分辨率像素。区域按位置划分，包含重叠绘制。

| 区域 | 问题与处理 | 超差像素 |
| --- | --- | ---: |
| 数字 | 占位文字与实际数值的字形和宽度不同。用绑定初值和原字体生成字形，保留计数右边界。数值变化时仍按实时绑定更新。 | 1,610 → 426 |
| 面板 | 折叠为线的渐变描边被补出一个单位的厚度。按中心线生成填充范围，静态等距变换下的细线启用轮廓覆盖率。 | 14,927 → 448 |
| 背包与医疗格圆角 | 粗分段的弧线使内发光偏亮。较宽的内发光单独细分积分边界，原剪裁轮廓不变。 | 3,829 → 1,014 |

两轮正式网格的边缘最大通道差从 141 降到 15。其余七份素材的 240 帧哈希保持一致。官方播放器自身两轮桌面首帧有 156 个网格点差值超过 2，平板有 6 个，候选三个视口均为 0。没有从验收中扣除这些点。Inventory 仍有 14 帧未通过，资源替换观测仍有差异。

复测时分别保留修改前后的完整报告，再运行 `node scripts/p1/verify.mjs --p2 --preview /path/to/rive-runtime /path/to/Engine inventory-details` 取得对应的三个视口原始画面。用 `node scripts/p2/compare-inventory-details.mjs before-details.json after-details.json before.json after.json` 核对官方像素、画面哈希和网格字节并输出分区统计。局部诊断不替代正式回放。

#### P0 半透明背景、格子和面板底边

[逐帧证据](test/evidence/p2-inventory-p0.json)沿用原单通道容差 2。半透明饱和色保留正向颜色抖动。格子内发光用有限外矩形减去偏移后的反向路径，独立平头线段补上参考渲染器的半像素端部覆盖。带遮罩的半透明矩形独立保存自身边缘覆盖和遮罩参数，面板底边不再整行偏亮。

Inventory 由 20/34 提升至 30/34。桌面、平板和竖屏首帧的全分辨率超差像素合计从 12,328 降至 6,969，其中面板边线从 448 降至 120。两轮桌面及平板首帧仍未通过，网格最大通道差为 6。八份素材共通过 270/274 帧，73 项整帧探针通过，图片资源替换仍独立记录。

冻结版官方 WebGL2 播放器的共享离屏画布按 256 行分配，短时保留较大尺寸。单变量诊断将抖动高度固定为曾使用的 2,560 行，桌面第二轮超差点从 146 降至 10，首轮却从 6 增至 104。该诊断不计入门禁，生产渲染不依赖上一播放实例的窗口尺寸。

#### Inventory 复合描边与图片替换

货币图标的闭合曲线和独立线段使用同一张覆盖率蒙版。闭合路径保留连接处，开放线段按设备像素计算平头端点的渐变。重复覆盖处只上色一次。三个视口首帧的整图超差像素合计从 6,969 降到 4,099。羽化效果按实际视口计算像素半径和偏移，再按纹理尺寸寻址。正式回放沿用 2/255 单通道容差，两轮桌面和平板首帧仍有超差。运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime> <Engine> inventory-atlas` 可单独对照每帧实际使用的纹理尺寸和裁剪位置。三视口的整图统计、正式回放及这项单变量诊断分别保存在[复测证据](test/evidence/p2-inventory-resources.json)。

用同一入口的 `feather-inset` 模式可对照偏移视口的内外羽化，共四种画法和三组 DPR。用 `node scripts/p2/check-inventory-viewport-alpha.mjs <inventory-atlas 报告>` 可复核两轮全部 139,264 个不透明度采样。恢复旧公式时最大不透明度差为 21，修复后为 1。同尺寸配对下还剩 24 个颜色超差采样，均在边缘，最大差为 5。正式门禁仍按原始画面判断。

排查跨轮颜色变化时可运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime> <Engine> inventory-fixed-surface`。它在两个播放器启动前，用每步的物理视口宽高分别向上取整到 256 像素，给官方 WebGL2 和 HYA WebGPU 分配独立目标。两端均按原视口布局和取样。报告核对实际分配尺寸、同一播放器两轮的逐帧整图 SHA-256，再按原 2/255 容差对照两个播放器。此入口用于区分共享纹理尺寸变化与绘制本身的误差。

修复前，独立目标下每轮有 4 个桌面采样点和 7 个平板采样点超限。[四帧差异定位](test/evidence/p2-inventory-edge-isolation.json)记录了隐藏单个绘制图层的对照及源对象编号。文字居中和右对齐现在保留原始框的小数宽度。面板有偏移、模糊半径为零的内边按路径覆盖率裁剪。在可读取的单采样 RGBA8／BGRA8 目标上，半透明格子先与底色合成，再对结果施加颜色抖动。互不重叠的绘制可共用一个渲染通道。

相同独立目标下，Inventory 两轮共 34/34 帧通过原 2/255 采样容差。正式共享目标回放通过 32/34 帧，剩余两帧都在第二轮使用较大的官方离屏纹理后出现。逐帧复用官方实测的纹理尺寸作对照，通过 33/34 帧，桌面只余一个采样点的红通道相差 3。三种回放的原始报告哈希、逐帧统计和剩余像素见[修复复测](test/evidence/p2-inventory-edge-repair.json)。

在 1280×720 桌面视口，启用底色读取后每帧渲染通道从 8 个增至 33 个，共复制 132 个局部矩形。预热 5 帧后采集 20 帧，渲染通道的 GPU 耗时中位数从 0.33 ms 增至 0.49 ms。这个计时仅覆盖渲染通道，纹理复制耗时另计。

正式资源观测会逐项读取内嵌图片并核对 SHA-256，包括同一份图片字节声明为多个资源的情况。八素材场景的替换动作使用宿主声明的空 blob，记录实际租约的摘要和已提交版本。编辑器实时会话另外支持 `await session.replaceImage(name, encodedBytes, expectedSha256)`，传入原文件里的图片名、编码字节和小写 SHA-256。返回 `applied` 后下一次绘制显示新图，`missing` 和 `integrity-failure` 保留当前图像。对同一图片发起新的请求会取代仍在解码的旧请求。独立运行 `node scripts/p2/verify-live-textures.mjs <Engine> <解包后的编辑器包> <double_library_with_image.riv>` 可验证替换前后、拒绝替换及恢复原图的实际像素。

[本轮矢量覆盖率复测](test/evidence/p1-vector-coverage.json) · [首轮统计](test/evidence/p1-paint-regions.json) · [时序复测](test/evidence/eight-planets-timing.json) · [轮廓与表情复测](test/evidence/eight-planets-contours.json) · [屏幕空间覆盖率复测](test/evidence/eight-planets-coverage.json) · [曲线与渐变复测](test/evidence/eight-planets-patches.json)

Eight Planets 在 375 ms 单独采样动画时，通过嵌套数值输入改变 Solo 子画板。候选转换保留初始分支和可静态解析的采样分支，按可见性推进子层，并把悬停传递至外层布局。先混合四边内边距再计算容纳缩放，移出时结束悬停。两次回放共 36 帧，时序修复使差异采样点由 13,160 降到 772。

此前眼睑遮罩只复制初始变换，静止轴还会覆盖运动轴的缓动。现在遮罩跟随源形状，嘴部等拓扑稳定的路径按状态片段的局部时间采样，填充和描边共用顶点序列。采样保留源关键时刻，每秒最多补 60 帧。拓扑变化或超出预算时保留未映射诊断。裁剪内的渐变使用轮廓覆盖率，细描边保留端帽和连接样式。

旋转、镜像和斜切曾导致局部纹理二次采样。当前按最终屏幕坐标计算覆盖率，逆投影四角并保留显式 UV。圆头描边区分开放端点和闭合接缝，矩形眼睑保留亚像素边缘。几何裁剪使用路径与裁剪的较小覆盖率，普通透明度遮罩仍用乘法。

大面积填充的曲线按最多 16 段分块，各块按曲率选择细分数。描边在参数采样之间补入等转角采样。几何裁剪下的全跨度双色渐变只量化采样位置，保留插值精度，并在输出像素上加微量抖动。透明像素与遮罩写入不加抖动。

单条闭合曲线的静态实色描边按作者设置绘制圆角、斜切或斜接，超过斜接限制时转为斜切。矩形布局的同色不透明填充和描边可合并为一次绘制，保留中心线宽度以计算亚像素覆盖率。双色边框按填充、描边的原顺序绘制。动画、绑定颜色、虚线和渐变描边不参与这项合并。

历史回放中 Eight Planets 的 36 帧都落在容差内。后续核对发现，该回放在 500 ms 将 `Planets` 写到了 JavaScript 包装对象，官方原生状态机没有收到切换。当前入口通过数值输入接口写入并读回实际值。修正后的结果见本页 P2 正式回放。可用 `node scripts/p2/compare-paint-regions.mjs <旧报告> <新报告> official-eight-planets-grid` 复核同一输入下的绘制差异。

在同一参考环境下各运行一次 `npm run test:p2:preview -- /path/to/rive-runtime /path/to/Engine`，保留修改前后两份原始报告。用 `node scripts/p2/compare-paint-regions.mjs before.json after.json` 校验参考、素材、场景、视口和逐帧输入。任一通道相差超过 2 的采样点，若任一画面中该点与上下左右邻点的通道差超过 16，归入边缘，其余归入内部。这项诊断不剔除任何像素。原始对照或分区报告存在像素失败时均返回非零。

#### P2 动态布局与节点对照

候选转换在解析百分比之前保留布局约束。播放器复用 Extensions 布局求解器，把宽高绑定、文字度量和嵌套画板的尺寸变化传到父级与兄弟节点。已有初始布局按相对位移重排，新增的反向换行、RTL 和尺寸约束从首帧求解。画面顺序与布局顺序各自保留。脚本指定固定绘制区域的标签由该区域负责对齐。

在本工具目录执行以下检查。Yoga 3.2.1 只用于测试，第二条命令需要安装过工作区依赖的完整 Engine 检出目录。最后两条命令分别核对同一份报告里两次 SDK 回放的稳定性，以及两份按绘制顺序排列的节点数组。

```sh
npm install --prefix artifacts/flow-oracle --no-save --ignore-scripts --no-audit yoga-layout@3.2.1
node scripts/p2/verify-flow-layout.mjs /path/to/Engine
node scripts/p1/verify.mjs --p2 --preview /path/to/rive-runtime /path/to/Engine flow-width
node scripts/p2/compare-node-geometry.mjs --sdk-replays /path/to/p2-report.json
node scripts/p2/compare-node-geometry.mjs reference-nodes.json candidate-nodes.json
```

每个绘制记录包含 node、局部 bounds（x、y、宽、高）和二维仿射 matrix（a、b、c、d、tx、ty），可附带 part、instance、visual。比较器逐次检查绘制顺序、局部矩形、矩阵及投影后的矩形，默认绝对容差为 0.0001。布局节点单独记录。官方播放器没有暴露的内部节点仍标为未观测。两次 SDK 回放相同只能证明可重复性。

宽度对照使用真实二进制样例，分别检查相邻控件移动和控件自身缩放。宽度按 32、64、12、32 变化，两轮都要通过完整像素检查。单路径参数形状可随布局尺寸调整。任意复合路径变形、运行时替换画板和所有布局属性动画尚未覆盖。

#### 实时脚本交付与 WebGPU 纹理

在上面的转换命令追加 `--includeLiveSource`，或向编辑器包传入 `{sdkTarget:'candidate',includeLiveSource:true}`。此选项将原始 .riv 和画板、状态机名称写入交付包，命令行同时输出 `animation.hyapkg`。适用于资源内嵌、按名称选择画板及状态机的素材。默认转换只输出原生内容。加载实时交付包时会校验清单、逐文件 SHA-256 和源文件身份。

```js
import {openLiveTexture} from '@haiyue-research/rive-editor-kit/delivery';

// runtime 为已初始化的 @rive-app/webgl2 2.57.1，device 使用引擎现有的 GPUDevice。
const view = await openLiveTexture(runtime, device, archiveBytes, 512, 288);
view.pointer('pointer-move', 70, 93, 1);
view.advance(1 / 60);
const textureView = view.texture.createView();
// 逐帧调用 advance，复用 textureView。场景退出时调用 view.dispose()。
```

纹理为固定尺寸的 `rgba8unorm`，使用非预乘 Alpha。每次推进由官方运行时求值，再将画布复制到同一张 GPU 纹理。使用 TypeScript 且标准库缺少 WebGPU 声明时，按引擎项目的配置启用 `@webgpu/types`。受该宿主支持的脚本也可以直接传入原始 .riv 字节作为第三个参数，并在第六个参数传入 `{artboard, stateMachine}`，传 `{}` 使用首个画板和状态机。原始字节入口由调用方负责来源校验。

已有画布的应用可用 `openLiveDelivery(runtime, canvas, archiveBytes)` 手动驱动时间和输入，或通过 `playHyaDelivery(canvas, archiveBytes, signal, onError, runtime)` 自动接收浏览器的指针、滚轮与动画帧。中止信号会移除监听并释放会话。

把解包后的 editor-kit 作为第四个参数传给集合验证，可在同一时钟下对照官方原稿、交付包画布、GPU 纹理和独立 HYA。报告的 `hostedDifferent` 和 `textureDifferent` 按整帧统计任一 RGBA 分量不相等的像素，要求为零。`nativeDifferent` 单独保留原生重绘差异，原生模型、命中和局部绘制另有断言。

```sh
node scripts/p2/verify-native-collections.mjs inventory_demo_test_v2.riv layout_scroll_vertical.riv /path/to/Engine --horizontal layout_scroll_horizontal.riv /path/to/package
node scripts/p2/verify-live-textures.mjs /path/to/Engine /path/to/package script_artboard_test.riv script_paths_opacity_test.riv
```

对于含有嵌入式 `ScriptedDrawable` 的画板，可以导出一段可独立播放的 HYA 动画。在本工具目录执行以下命令，输出目录须为新目录。

```sh
npm run export:script-drawing -- inventory.riv inventory-clip --artboard Inventory --animation "Timeline 1" --stateMachine "State Machine 1" --width 256 --height 160 --fps 8 --frames 17 --engine /path/to/Engine
```

转换时由固定版本的 Rive 执行脚本，按所选视口和时钟生成带边缘留白的图集，输出 `animation.hya`、`composition.json` 及纹理。用 `--inputs recording.json` 可以在指定帧写入模型或派发指针，例如 `[{"frame":1,"data":{"mainColor":[0.2,0.8,0.4,1]}}]`。帧号从零起算，指针坐标使用录制视口。输出限 300 帧、120 FPS，图集限 4096 像素边长和 8,388,608 个像素。

`drawing-report.json` 记录源文件与资源哈希、输入回执、官方逐帧图像哈希和 HYA 回放的全图 RGBA 差值。导出要求出现可见的脚本贡献，并要求 HYA 回放最大通道差不超过 2/255、资源归零。成品使用公开 HYA 播放器即可播放，呈现录制时输入序列对应的画面。

脚本布局也可使用这个入口。官方 `script_layout_test.riv` 的画板为 `LayoutScript`，状态机为 `State Machine 1`。通过 `--inputs` 录制 `Rows` 和 `Columns` 的修改，输出包含每次写入的回执。需要在播放时根据新输入计算布局的项目仍需使用实时脚本路径。

### 交付包中的字体、Blob、外部画板和着色器

打开交付包时可传入 `openHyaDelivery(bytes, {artboards})`。其中 `artboards` 是按调用方 ID 索引的 Map，每项包含子包的 `bytes` 和预期 `sha256`。将交付包的 `dataOptions` 传给公开入口 `createHyaData(document, delivery.dataOptions)` 即可按槽位替换资源。底层运行时也可使用 `resources.dataPort`。字体与 Blob 返回独立字节，画板返回已验证的子交付包。本次候选运行时在替换失败时保留原槽位。

`readManifest(id, signal)` 返回名称表、路径表和可选水印配置。`createShaderModule(id, device, signal)` 编译包内 RSTB 的 WGSL 变体，并返回阶段入口及纹理与采样器的绑定位置。调用方用这些信息创建管线。复测入口为 `node scripts/p3/verify-resource-script.mjs <rive-runtime> <Engine>`。

## 历史工作区与恢复

- G10 的严格读取器、转换器与求值器都在本工具内。差分运行器、像素及行为通道校验器位于 [scripts/oracle](scripts/oracle/)，附有八个样本的输入步骤。运行 `npm test` 会覆盖读取、异常输入、双端重放和差分证据校验；真实画面的进展见上方基线。
- 在本工作区用 `git for-each-ref refs/archive/engine-workspaces-20261203` 可列出 15 个旧工作区的本地历史。用 `git show refs/archive/engine-workspaces-20261203/Engine-g10-feather/head:<仓库内路径>` 可取旧实现。旧审计现场的 79 项改动在 `refs/archive/engine-workspaces-20261203/Engine-audit-fixes-20261125/working`。这些引用与工作区共用本机 Engine 的 Git 对象库。
- 历史构建、未跟踪文件和验收附件归档在 `F:\HaiyueStudioArchives\Workspace\engine-retirement-20261203`。其中 `verified.json` 记录归档 SHA-256 和各工作区文件数。`extract.py` 可按原相对路径恢复单个文件，例如在归档目录运行下列命令（目标文件须尚未创建）。

  ```powershell
  python extract.py Engine-g10-feather artifacts/rive-g10-clean-8a8dab2/inventory/trace.json "$env:TEMP\g10-inventory-trace.json"
  ```
- `.tmp-rive-runtime-g10` 是上游参考副本，提交为 `621f2a2`，与正式 oracle 的源码提交 `5266258` 各自标识。稀疏检出保留八份经哈希核对的样本和渲染参考源码。`git sparse-checkout disable` 可从保留的 Git 对象重新展开。
- G07 的 Cubism 证据按原工作区名归档。G10 更早的 npm 安装目录保存在 `F:\HaiyueStudioArchives\Workspace\rive-workspaces-20261203`，此前十五批差分附件保存在相邻的 `artifact-retention\Engine-g10-feather--artifacts`。

### 候选播放器的动态列表

导出时可用 `convertRive(bytes, selection, attachments, {sdkTarget:'candidate', listCapacity:32})` 指定每个列表同时容纳的最大行数（1–256）。命令行入口接受相同参数，例如 `--sdkTarget candidate --listCapacity 32`。该模式适用于单一画板映射、同构标量字段、固定行尺寸及起点对齐的列表。默认值 0 沿用原有的具名实例模式。

```js
player.data.run(write => write.insert('Default', ['items'], 0, {alpha:0.75}));
```

在下一帧提交后，通过 `player.data.read('Default', ['items'])` 取得新行 ID。可用 `write.set(id, ['alpha'], 1)` 修改它，或用 `write.move`、`write.remove` 操作列表。行被移出所有模型引用后会回收；超出容量或字段类型错误会回滚该笔事务。位置复用同一画板模板，行值和监听器随当前行 ID 绑定。混合行类型及画板值驱动的动态模板仍需要单独适配。

Windows 专项回放命令为 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> dynamic-list`。横向色块同时检验裁剪与遮挡，纵向仪表检验独立的行结构及间距单位。[逐素材结果](test/evidence/p1-dynamic-rows.json)

### 候选播放器的嵌套状态机与混合

使用 `sdkTarget: 'candidate'` 转换时，父画板可通过子实例外露的布尔、数字和触发器输入驱动子状态机。直接混合与一维混合按素材中的子动画顺序作用于姿态；开启重置时，每帧从创作时的初始值求值。退出时间和过渡中途反向都通过画面与活跃状态对照。混合权重支持常量、已映射的状态机数字输入和模型数字输入。`boolean-write-chain` 专项覆盖布尔转换器组嵌套后的监听器回写。

在此目录运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> state-blends`，可用官方 WebGL2 播放器对照候选 HYA 播放器，复测极值、回中、重置、反向与实例间的输入传递。[专项回放结果](test/evidence/p2-state-blends.json)

### 候选播放器的时间轴事件与音频

使用 `sdkTarget: 'candidate'` 转换后，应用可以从 `player.advance(...)` 返回的 `events` 读取事件。`payload.target` 标识实际发出事件的实例，`payload.scope` 标识所属画板，`payload.name` 保留原名（允许为空）。`payload.properties` 提供静态数字、布尔值和字符串。嵌套点击可在本次输入切换父状态，时间轴回调在跨过键时发出，目标监听器在下一次推进时消费。URL 事件仅交给宿主决定如何处理。

把现有 HYA 资源端口和音频宿主传给播放器，并在用户手势中调用 `player.unlockAudio()`。转换器将已解析的 PCM WAV 或 32 位浮点 WAV 打包一次，同一资源可供多个事件使用。G.711 A-law 与 μ-law WAV 也已通过浏览器输出波形检查。其他压缩编码、缺失的外部文件及动态事件属性仍有覆盖缺口。

在此目录可重跑三项检查：

1. `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> event-routing` 记录两份官方素材的主画板和子画板，同时执行原像素检查。将最后一个参数换成 `event-mix` 可验证瞬时切换、定时混合和重入初始状态时每一帧的事件顺序。
2. `node scripts/p3/verify-event-audio.mjs <Engine目录>` 使用浏览器实时音频图和静音输出设备，采集波形、恢复偏移和声音释放记录。可在命令末尾指定 `pcm`、`alaw` 或 `mulaw`。
3. `node scripts/p3/summarize.mjs <第一项原始JSON> <第二项原始JSON> <摘要路径>` 独立核对两次回放的发出者、次数、顺序、模型值、音频检查和候选播放器哈希。每项整页像素结果见[专项记录](test/evidence/p3-timeline-events.json)。

## Inventory 与 Police Files 的标量绑定

按默认主画板复核 106 条原始诊断，Police Files 的 16 条和 Inventory 的 84 条已映射。Inventory 的 4 条 `iconLight` 条件及 `LoadItemB` 的 2 条 `isWarning` 条件在各自的模型链找不到源模型。后两条请求背包模型 29，该装备槽提供模型 11。保留[原始标量绑定复核](test/evidence/scalar-slot-size-and-icons.json)。

Police Files 的悬停、选中、展开、换序和点击，以及 Inventory 独立 ItemDrag 画板的小尺寸 → X4 → 小尺寸，均已与官方播放器逐帧对照。主画板的装备拖放、背包加载和槽位换序另有 `inventory-mounted`、`inventory-storage` 和 `inventory-slot-states` 三组回放，分别记录运行时值、实际占用、绘制顺序与 2/255 像素差异。见[主画板验收记录](test/evidence/inventory-mounted-bindings.json)。在本目录运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> scalar-police-states`，将末项替换为 `scalar-item-size` 可复验 ItemDrag。见[逐帧结果与报告哈希](test/evidence/scalar-police-and-drag.json)。

医疗槽尺寸、装备拖放、背包加载和槽位换序的回放都执行两轮。可按上述四组顺序，将原始 JSON 传给 `node scripts/p2/check-inventory-paint.mjs <输出文件> <医疗槽报告> <装备报告> <背包报告> <换序报告>`。它会核对各组使用的素材、制品和播放器哈希，逐帧比较列表值与槽位占用，并在背包尺寸切换前后比较官方与 HYA 指示点的完整变换矩阵。各组的实际通过帧数、最大通道差及首次绘制顺序问题见[位置与绘制复验](test/evidence/inventory-position-and-paint.json)。

近期的警告与悬停回放在同一命令的输出文件名前加 `--transitions`。它逐笔核对悬停标记、羽化边线与实线的绘制顺序，并从官方提交的固定宽度路径取出两个大装备槽的警告区域。区域差值帮助定位回归，每帧仍按完整 64×64 RGBA 和原 2/255 容差判定。见[警告过渡与悬停换序复验](test/evidence/inventory-warning-and-hover.json)。

使用 `--stroke-spaces` 复核当前 Inventory 回放。它要求四组来自同一转换产物和播放器，每帧通过原像素门禁，并逐帧核对绘制顺序。条目换序还单独检查与预热结束时相比发生变化的采样点。汇总包含每份原始报告的 SHA-256。见[四组逐帧结果](test/evidence/inventory-stroke-spaces.json)。

运行 `node scripts/p2/check-scalar-collections.mjs <rive-runtime>` 可重新生成按源对象分组的清单。用 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime> <Engine> scalar-slot-size` 可复验医疗背包改尺寸、列表换序、继续写入原条目和恢复。将最后一个参数改为 `scalar-icon-light` 可分别检查 Weapon、Shield 和 Tool 的轮廓。两项都使用原有 64×64 采样和每通道 2/255 容差。

## 直线端帽、贴图网格与共享 IK

在本目录运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> rig-coverage`，对照官方 WebGL2 与候选 HYA 播放器。
trim／dash 直线段逐像素比较 alpha 128 的轮廓，同时检查全图 RGBA 和可见边界。每个通道的原容差为 2/255。

贴图使用素材自带的三角索引和 UV；双骨蒙皮示例复用顶点权重求解。当前蒙皮图片要求直接挂在画板下，并使用单位局部变换。共享 IK 支持多个一骨或二骨约束重叠，按骨骼层级及同一骨骼上的作者顺序计算。骨长、缩放与约束强度动画仍需单独适配。[逐素材结果](test/evidence/stroke-mesh-constraints.json)

## 逐顶点关键帧和多骨 IK

候选播放器可在同一贴图网格上独立动画每个顶点的 X 和 Y。位置变化在蒙皮前应用，UV 与三角索引沿用素材。单条三骨以上的 IK 支持移动目标、反向弯曲和静态混合强度，当前覆盖固定骨长、单位骨骼缩放。

运行 `node scripts/p1/verify.mjs --p2 --preview <rive-runtime目录> <Engine目录> rig-motion` 可重放五个专项素材。每个素材通过 `Pose` 状态机从第 0 帧推进到第 60 帧，连续回放两轮。610 对帧全部通过，整图 RGBA 最大误差为 1/255（容差 2/255）。每一帧的 alpha ≥ 128 可见边界与活跃状态均一致，两轮结束后资源均已释放。[逐素材结果与原始记录哈希](test/evidence/rig-motion.json)
# 通用脚本序列

编辑器包的 `./script-runner` 导出 `createScriptRunner` 和 `createHyaScriptHost`。调用方提供模型的 `read`、`write` 和可选的 `emit`，每帧传入经过的秒数。序列支持设置、复制、等待和发出事件，支持标量与 RGBA 颜色。`createHyaScriptHost` 将 HYA 数据端口接入序列，也可使用普通内存模型运行。

序列在执行前验证，运行出错后停止。调用方负责在卸载时调用 `dispose()`。此接口执行显式指令序列，Rive 脚本字节码仍需单独转换或通过实时会话播放。

运行 `node scripts/p4/verify-consumer.mjs` 可验证已打包的编辑器入口和 HYA 交付解析。先运行 `npm run pack:editor` 生成包。
