# Engine 技术债现状

## 2026-12-15 · Rive 转 HYA 列表与标量绑定复审

本轮审查 Police Files、Inventory 和它们共用的候选播放器路径。复现并修复了四个缺陷。F57 会让合法素材无法转换；F58、F59 会让仍存在的物品错位或消失；F60 会推迟对过量模板节点的拒绝。下表按修复优先级排列。

转换器在离线阶段解析 Rive 的模型、列表和画板引用，生成 HYA 数据模型及可展开的视觉模板。播放时，集合运行时依据已提交的行顺序和视口计算位置，输入命中读取实际展示的姿态。因而转换端需要区分共享的数据实例和每行的显示身份，播放端需要在行数或顺序变化时同步更新布局。

| ID | 类别 | 位置 | 严重度 | 工作量 | 复现、修复与状态 |
|---|---|---|---|---|---|
| F57 | 转换正确性 | [nested-bindings.mjs:161](tools/rive-hya/scripts/nested-bindings.mjs#L161) | 高 | S | 两个混合列表引用同一个含空列表的已声明实例时，原转换器生成重复行 ID，数据校验器拒绝整份素材。各列表项现分配独立包装 ID，共享同一底层实例，每次分配都核对实例上限。RESOLVED。 |
| F58 | 布局与输入 | [CollectionRuntime.ts:602](extensions/src/animation/production/CollectionRuntime.ts#L602) | 中 | S | 列表从空恢复时跳过排列更新，第三个物品成为首项后仍留在旧位置。现在同时比较长度与次序，只在变化时复制顺序。RESOLVED。 |
| F59 | 滚动与可见性 | [CollectionRuntime.ts:433](extensions/src/animation/production/CollectionRuntime.ts#L433) | 中 | S | 手动滚到底部后删至一项，剩余项仍在视口外。列表缩短且无滚动捕获时将偏移限制在新下界。RESOLVED。 |
| F60 | 资源上限 | [CollectionRuntime.ts:140](extensions/src/animation/production/CollectionRuntime.ts#L140) | 中 | S | 旧计数只覆盖模板前面的基础节点；同样的节点换个顺序即可让展开函数返回 16,385 个节点。现先计全部基础节点，再逐模板累计。16,384 个可通过，多一个即拒绝。RESOLVED。 |

**已落地的回归检查**

- [x] 实际转换混合列表并通过公开数据接口，从两个不同的行包装读写同一子模型。[转换测试](tools/rive-hya/test/mixed-list.test.mjs)
- [x] 验证空列表恢复后的坐标和悬停、列表缩短后的可见性，以及展开节点数的边界。[集合运行时测试](tools/rive-hya/test/collection-runtime.test.mjs)

**审查后保留的行为。** 已声明子模型可以被多个列表项共享，分别深拷贝会破坏跨列表写入的语义。滚动捕获期间允许短暂越界，以保留拖拽回弹；列表缩短后的修复仅作用于空闲的越界偏移。[实例归属](tools/rive-hya/scripts/nested-bindings.mjs#L114) · [拖拽处理](extensions/src/animation/production/CollectionRuntime.ts#L465)

**覆盖与边界。** 审查沿转换、数据实例化、模板展开、滚动、命中和正式回放入口展开。四个新增用例都已在修复前观察到失败。npm 官方依赖检查在该工具锁文件上报告 0 条已知漏洞。本次没有需要维护者裁决的行为。根目录采用稀疏检出，本轮验收以转换工具、候选 Extensions 类型和 Windows 两份素材的逐帧回放为范围。

**修复后验证。** 转换工具 224/224 项测试通过，候选 Extensions 的 522 份 TypeScript 源码类型检查为零诊断。两份真实素材的本批绑定诊断仍为零。Windows 上与官方 WebGL2 播放器的六组回放共 238/238 帧通过，沿用每帧 64×64 预乘 RGBA 采样和 2/255 通道容差，六组均通过可见边界、绘制顺序及资源清理检查。[inventory-mounted 44 帧](tools/rive-hya/artifacts/p2-1797331426622-ec3f81f5.json)、[inventory-storage 48 帧](tools/rive-hya/artifacts/p2-1797331588447-b77cd933.json)、[inventory-slot-states 46 帧](tools/rive-hya/artifacts/p2-1797331775824-08ee7ba8.json)、[scalar-slot-size 44 帧](tools/rive-hya/artifacts/p2-1797331934828-46079ac8.json)、[scalar-police-states 30 帧](tools/rive-hya/artifacts/p2-1797332139509-662c8421.json)、[police-portraits 26 帧](tools/rive-hya/artifacts/p2-1797332299485-7b3a00f0.json)。

## F43–F56 修复结果

| 范围 | 修复结论 | 回归依据 |
|---|---|---|
| F43–F44 · HYA 音频 | 状态机与时间线共用缓冲资源管理逻辑，构造失败可回滚并重试。第五段声音进入播放区间后可在任一解码槽释放时启动，等待期间销毁会注销回调，永久失败只计一次。 | 默认、buffer、stream 均实际调用播放后端一次。五份不同 WAV 覆盖默认并发 4、等待中销毁及解码中销毁。[公开入口测试](extensions/test/animation-audio-admission.test.mjs) |
| F45–F46 · 导航和 Tiled | 高度场平滑按真实端点检查途经网格及拐角。图集的垂直方向标记贯穿直接导入、克隆和后绑定。 | 2×2 障碍的正反向路径均保留转角；Windows 原生 WebGPU 读到地砖顶部 RGB(136,196,157)、底部 RGB(42,59,73)，与源图一致。[导航测试](engine/test/navmesh.test.mjs) · [像素门禁](scripts/verify-terrain-camera-inspection.mjs) |
| F47–F50 · 播放、瓦片和行为树 | 程序化光栅支持越过第 36,000 帧及双向跳转；视觉属性更新保留碰撞实体；绘制异常按所有权关闭 pass；高优先级探测失败可继续原动作，交接异常会清理双方。 | 覆盖远跳后回跳、碰撞实体身份、自有与借用 pass、双重取消异常。[Worker](extensions/test/procedural-raster.test.mjs) · [瓦片](extensions/test/tiled-room-camera.test.mjs) · [行为树](extensions/test/behavior-tree.test.mjs) |
| F51–F53 · GUI 和格式 | Tree 绘制与点击共用展开符位置；Select 在读取和重绘时解析当前选项；HYA 编码按资源字段解释 data URI。 | 覆盖自定义内边距与嵌套行、选项原位替换和删除、对白与媒体同文及无效媒体。[GUI](engine/test/gui-button-tree-visual.test.mjs) · [二进制往返](animation-spec/test/resource-container.test.mjs) |
| F54–F56 · 生命周期 | 空 BVH 诊断返回零次三角形测试；销毁相机 Director 会释放相机、跟随目标与镜头；已取消帧在光照上传前被拒绝。 | 覆盖三种空几何、持有 Director 时的弱引用回收、关闭帧零上传及销毁后零 GPU 残留。[BVH](engine/test/raycast-bvh-inspector.test.mjs) · [相机](extensions/test/tiled-room-camera.test.mjs) · [光照](extensions/test/lighting2d.test.mjs) |

全仓类型检查、3,188 项测试和 116 个示例构建通过。四个 npm 包重复打包、实际安装和 70 个消费者检查通过。Extensions 首次出包为 655,245 B。启用布尔字面量压缩后，最终修复版为 **653,975／655,000 B**，余量 1,025 B。新 Tiled 像素回归已接入 `verify:engine-render`。本轮结果对应当前工作树，正式发布仍需绑定冻结候选。[全仓测试](artifacts/tech-debt-audit/20261130/tests-final.log) · [四包报告](artifacts/tech-debt-audit/20261130/verified/public-packages.json)

## 2026-11-30 发布前复审

审计对象为 Engine 的 `master` 工作树，基准提交 `b6c23f096ff6`。包含尚未提交的地形、相机、诊断、网格寻路、照明、行为树及出包改动。F01–F42 沿用已归档的修复结论。以下 NEW 表示本轮首次登记，其中也有既有实现的问题。

### 修复前的发布判断

- **建议冻结候选前修 F43–F46。** 默认音频能使状态机逐帧抛错，时间线上第五个独立音效可能永远无声，高度场会交付穿墙路径，Tiled 导入会画反非对称图块。四项均有正常业务输入的确定性复现。
- **长篇 HYA 若采用程序化画面，追加 F47。** 当前二进制合法的 601 秒素材在 60 FPS 下跨过第 36,000 帧后失效。修复前可选择拆分素材，验收时应明确支持的播放长度。
- 其余问题按影响列于下表。F48 和 F51 在编辑器、换肤和实时地图场景尤其容易遇到。工时按熟悉模块的开发者估算，S 约半天以内，M 约 1–2 人日，含定向回归。

### 架构与检查范围

Engine 核心拥有 ECS、导航和 WebGPU 帧的提交生命周期。Extensions 经公开入口接入格式、播放、GUI 和 2D 渲染。HYA 文档可以依次经过 animation-spec 的 JSON 校验、二进制转换、Extensions 的时间线或状态机以及独立 Worker。同一份素材能经过多条入口，单测覆盖其中一条，不能保证其余入口给出相同结果。

本轮统计了四个包的 `src` 中 1,269 个实现文件、192,031 行，排除了生成、vendor、dist 目录及声明文件。按大小与近六个月提交频率分别取前 20，两份名单交集为 HYA 的 binary、validation、Animation2DRuntime、Animation2DRenderSystem，以及 Engine 的 GuiSystem、Render3DSystem。结合本轮差异重点检查跨模块数据传递、失败后的资源归属、用户输入与绘制的一致性，另审查发布入口、依赖和测试覆盖。这是风险导向的抽查。

### 修复前的复现与验收条件

| ID | 类别 | 源码位置 | 严重度 | 工作量 | 已复现的触发与影响 | 建议与验收条件 |
|---|---|---|---|---|---|---|
| **F43 NEW** | HYA 状态机／生命周期 | [VisualRuntime:33](extensions/src/animation/Animation2DStateMachineVisualRuntime.ts#L33) · [AudioClip:31](extensions/src/animation/AnimationAudioClip.ts#L31) · [挂载:199](extensions/src/animation/Animation2DRuntime.ts#L199) | High | M | 一个状态、一段音效即可复现。默认及显式 `buffer` 下，两次 `World.update()` 都抛出缺少共享音频资源的错误，宿主的子节点数从 1 增至 2。改为 `stream` 后两次更新均成功，子节点始终为 1。 | 状态机与时间线共用音频资源管理逻辑。构造成功再挂树，或在构造失败时回滚。覆盖默认、显式 buffer、stream、失败重试及借用资源销毁。 |
| **F44 NEW** | HYA 时间线／解码调度 | [预取:269](extensions/src/animation/Animation2DRuntime.ts#L269) · [并发拒绝:28](extensions/src/animation/AnimationAudioResources.ts#L28) · [一次性获取:9](extensions/src/animation/AnimationBufferedAudioClip.ts#L9) | High | M | 六秒内顺序播放五个各不相同的 46 B WAV。并发 4 时只解码四个，队列清空后跳到第五段，播放启动次数为 0，组件失败计数也为 0。同输入、并发 5 时第五段启动一次。 | 让尚未到期的 clip 延迟申请，或使用有界等待队列。保留并发 4，验证第五段可播、等待可取消、销毁后不会迟到启动，永久错误能在组件上查询。 |
| **F45 NEW** | 高度场导航／几何 | [通行判定:398](engine/src/navigation/HeightfieldNavBackend.ts#L398) · [写入实际端点:428](engine/src/navigation/HeightfieldNavBackend.ts#L428) | High | M | 2×2 平地、行优先通行掩码 `[1,1,1,0]`、半径 0。从 `[1.75,0,.75]` 到 `[.5,0,1.5]` 返回仅含两点的 `complete`。线段中点 `[1.125,0,1.125]` 被同一 NavMesh 判为禁行。此例走既有高度场后端。 | 按实际起终点校验穿过的每一格和跨角条件，捷径不通就保留转角。对端点偏离格心、贴角、反向和半径约束做回归。 |
| **F46 NEW** | Tiled 图集／渲染 | [导入:68](extensions/src/tilemap/TiledMap.ts#L68) · [归一化:31](extensions/src/tilemap/TilemapState.ts#L31) · [生成 UV:42](extensions/src/tilemap/TilemapGeometry.ts#L42) | High | S | 导入器给出 `flipY:true`，归一化丢弃该字段。对 4×4 单图块，直接导入、克隆、稍后绑定纹理时，实际上传的底／顶 V 都为 `0.125/0.875`，与显式关闭翻转相同。预期为 `0.875/0.125`。非对称美术会与按 Tiled 坐标导入的碰撞错位。 | 在归一化时保留该布尔值。对三条入口加顶点断言，再用上下双色图块做一次原生像素对照。 |
| **F47 NEW** | HYA 程序化光栅／协议 | [文档准入:189](animation-spec/src/validation.ts#L189) · [主线程:35](extensions/src/animation/AnimationProceduralRaster.ts#L35) · [Worker:30](extensions/src/animation/AnimationProceduralRasterWorker.ts#L30) | Medium | M | 官方 2×2 素材改为 601 秒、60 FPS，可编码和解码。真实 WASM 执行到 600 秒正常，跳到 600.02 秒触发 `E_PROCEDURAL_PROTOCOL`，再跳回 0 仍失败。 | 对齐组件、编码和 Worker 的合法帧范围。在维持上限的方案中，导入时标出越界组件及其可播放范围。覆盖第 36,000／36,001 帧以及无光栅节点的长片。 |
| **F48 NEW** | Tilemap／物理失效范围 | [调色板:178](extensions/src/tilemap/Tilemap2DComponent.ts#L178) · [广播:39](extensions/src/tilemap/TilemapState.ts#L39) · [碰撞同步:59](extensions/src/tilemap/TileCollision.ts#L59) | Medium | M | 只换调色板，两个静态碰撞体 ID 从 `[1,2]` 变为 `[3,4]`，ECS 结构版本增加 4。该分支释放全部刚体并遍历全图。单格擦除的对照保留另一刚体。 | 区分图像与碰撞几何的失效通知。换色、换图集时断言刚体身份和世界结构版本稳定，格值或尺寸变化仍更新相应碰撞。 |
| **F49 NEW** | Tilemap／渲染异常清理 | [开启和绘制:29](extensions/src/tilemap/Tilemap2DRenderSystem.ts#L29) · [结束:38](extensions/src/tilemap/Tilemap2DRenderSystem.ts#L38) · [纹理校验:64](extensions/src/tilemap/Tilemap2DRenderer.ts#L64) | Medium | S | 4×4 图集描述绑定 2×2 纹理，尺寸校验按预期抛错。捕获后取消帧，审计设备仍记录 1 次开启、0 次结束；规格正确的新帧为 1／1。 | 对系统自己开启的 pass 用 `finally` 结束，借用的 pass 继续由调用者结束。分别覆盖两种所有权的异常路径。 |
| **F50 NEW** | 实验行为树／动作交接 | [动作执行:66](extensions/src/experimental-behavior-tree.ts#L66) · [取消:73](extensions/src/experimental-behavior-tree.ts#L73) · [父节点决策:82](extensions/src/experimental-behavior-tree.ts#L82) | Medium | M | 高优先序列中动作成功、后续条件失败，连续两帧最终都选巡逻。第二帧巡逻仍收到 `cancel → tick`。另一个对照中，旧动作的取消回调抛错，已启动的新动作资源在 reset 后仍未释放。 | 到最终运行分支确定时交接活动动作，异常路径保留已启动候选的清理责任。连续选同一动作时应零取消，交接抛错后资源应归零。 |
| **F51 NEW** | GUI Tree／自定义样式 | [点击区域:136](engine/src/gui/components/GuiTree.ts#L136) · [画符号:233](engine/src/gui/components/GuiTree.ts#L233) | Medium | S | 左内边距 0 时点击绘制出的加号中心 `(13,14)` 正常展开。设为 28 后，中心移至 `(41,14)`，点击只选中该行。现有测试检查加减号的笔画中心。 | 由同一函数产生局部展开按钮矩形，绘制和点击共同使用。覆盖自定义 inset、嵌套行和两个展开状态。 |
| **F52 NEW** | GUI Select／缓存一致性 | [公开选项:65](engine/src/gui/components/GuiSelect.ts#L65) · [缓存:91](engine/src/gui/components/GuiSelect.ts#L91) · [绘制:231](engine/src/gui/components/GuiSelect.ts#L231) | Medium | S | 读出当前选项 A 后，在公开数组中原位替换为同值标签 A2，再移除。两次 `displayText` 都读出 A。换为新数组才显示占位文本。 | 先保证现有可变数组的可观察语义，替换／删除后读取和重绘都应取当前选项。若提供显式替换 API，保留对既有调用方的兼容测试。 |
| **F53 NEW** | HYA 二进制／文本合同 | [字符串表:149](animation-spec/src/binary.ts#L149) · [资源打包:16](animation-spec/src/binary-resources.ts#L16) | Medium | M | 合法文档名 `data:text/plain;base64,abc` 可经 JSON 解析，转 v3 时普通名称被当作媒体解码并抛 `E_ANIMATION_INVALID_FORMAT`。 | 仅在已知资源字段解释媒体字节。覆盖普通名称、对白文本、真实资源以及文本与 URI 同文的复用场景。 |
| **F54 NEW** | BVH／诊断一致性 | [空树快照:68](engine/src/math/RaycastBVHInspector.ts#L68) · [诊断:90](engine/src/math/RaycastBVHInspector.ts#L90) · [生产查询:279](engine/src/math/Ray.ts#L279) | Low | S | 空几何、单顶点或空索引的生产查询返回无命中；同一射线在 Inspector 中抛出快照与追踪不匹配。 | 空树提前结束遍历。断言生产／诊断均无命中、零次三角形测试、所有诊断步骤均能映射到快照。 |
| **F55 NEW** | 2D 相机／销毁 | [镜头表:21](extensions/src/camera2d/CameraShots.ts#L21) · [目标回调:34](extensions/src/camera2d/CameraShots.ts#L34) · [销毁:61](extensions/src/camera2d/CameraShots.ts#L61) | Medium | S | 调用方继续持有已销毁 Director 时，相机实体与目标回调捕获对象在 Node 的 10 轮 GC／事件循环后仍可访问。同条件下，单独使用底层 Controller，两对象可回收。 | 由 Director 自己幂等释放镜头表、活动镜头、相机和回调。若需在销毁后查询最后状态，只留值快照。 |
| **F56 NEW** | 2D 光照／异常租约 | [租约登记:39](extensions/src/tilemap/TilemapGpuOwner.ts#L39) · [帧检查:188](engine/src/core/RenderCommandContext.ts#L188) · [上传:66](extensions/src/lighting2d.ts#L66) | Low | S | 首次向已取消帧录制时，先上传再登记租约，回调注册抛错。销毁光照层和目标后，两张纹理仍剩一张。正常录制后取消或提交，两组都归零。 | 尽早拒绝关闭的帧，注册中断时回滚租约，让后续销毁可回收已分配资源。 |

### 审计时的设计与基线

- Extensions 正式安装包为 **654,726／655,000 B**，剩余 **274 B**；这是发布余量风险。四包重复打包和实际安装、70 个消费者检查已通过。仅凭这个数字无法判断功能代码重复，下一候选应按正式出包方式复测。[包体策略](config/engine-package-budget.json#L91) · [同日出包报告](artifacts/night-watch/verified-packages/public-packages.json)
- LOD／GUI 的按需诊断每个读取者最多保留 32 条记录；本轮观察支持继续使用现有上限。行为树单列实验入口符合当前首个消费者的成熟度。[记录上限](engine/src/core/InspectionTrace.ts#L24) · [ADR 0147](docs/for-ai/adr/0147-grid-lighting-behavior-entries.md#L7)
- 2D 灯光的静态帧可复用纹理。既有原生像素报告验证了移灯、开门和 HUD 常亮；光场发生变化时的 CPU 整图重算仍是公开说明的成本。此次没有持续移动多灯的性能数据。[指南](docs/engine-guide/night-watch.md) · [像素记录](artifacts/night-watch/pixels.json)

### 验证与证据边界

- 本轮运行 25 项相关回归、32 项文档与归档测试、公共 API、612 个核心模块边界、职责边界和同步 prepare 检查，均通过。npm 官方 audit 对当前锁文件报告 0 条已知漏洞。项目未配置统一覆盖率，未计算覆盖率百分比。
- 对前四项均通过实际构建产物做了 A/B 或几何反例。音频并发使用注入的确定性 WebAudio 上下文，瓦片读取审计 GPU 的实际顶点上传，GUI 读取绘制指令再向其中心分派点击。光栅使用真实 WASM 和 Node Worker 的浏览器消息适配。专项探针成功结束表示复现过程完成。[可重新执行的主要探针](artifacts/tech-debt-audit/20261130/reproduce.mjs) · [原始输出](artifacts/tech-debt-audit/20261130/observations.txt)
- 同日上轮 Engine 全仓 typecheck、3,174 项测试、116 个示例构建已通过。正式包报告标记工作树为 dirty。本次审计沿用这些结果作为背景，未重跑正式压力、Mac／iPhone 或发布演练；候选冻结后仍需绑定最终提交与包哈希。

## 2026-11-28 修复记录 · F01–F42

2026-11-28。本轮按 F33 → F36 → F37 → F38 → F39 → F40 → F41 → F42 顺序修复。此前 F01–F32、F34–F35 的修复继续保留。本轮未调整公共 API、依赖、生产着色器族配置、基线或预算，未提交、推送或发布。

## 问题、方法、结论

| 项目 | 原问题 | 修复方法与结论 |
| --- | --- | --- |
| **F33 RESOLVED** | specialization 第三个 formatter 遗漏，合法 `1e21` 默认值／override 仍生成非法 WGSL。 | [specialization](D:/HaiyueStudio/Engine/shader-language/src/specialization.ts:71)复用已有浮点 formatter；普通整数输出保持。5 项新增回归及 10 组原生编译通过，原两后端修复保留。 |
| **F36 RESOLVED** | Spine 分页加载失败、取消或 runtime 初始化失败，纹理／缓冲没有 owner。 | [GPU owner](D:/HaiyueStudio/Engine/extensions/src/spine/Spine2DGpuRenderer.ts:141)在交付前负责 atlas 与缓冲，失败逐项回滚；图片取消会移除监听并结算请求，返回后检查 renderer 身份。11 项回归通过；原生上传后的失败、取消与成功销毁均回到初始资源计数。 |
| **F37 RESOLVED** | 创建 action 中途 binding 冲突，保留前面成功 retain 的引用。 | [Mixer](D:/HaiyueStudio/Engine/extensions/src/animation3d/runtime/mixer/Mixer.ts:90)逆序退还本次成功 retain，失败 action 不进入索引；3 项回归覆盖新 binding、共享引用、合法重试和最后释放。 |
| **F38 RESOLVED** | QR／Notification 同步 invalidation 回调销毁 owner 后，仍发布候选资源。 | [QR](D:/HaiyueStudio/Engine/extensions/src/gui-assets/QRCode.ts:17)在通知前登记候选 lease，保留旧 committed lease，通知后核验请求身份并回滚；[Notification](D:/HaiyueStudio/Engine/extensions/src/gui-overlays/notification.ts:18)在挂树前登记 entry，处理取消、同 key 重入和定时器结算。9 项新增回归与原生生命周期对照通过；租约精确释放，借用内容可再次使用。 |
| **F39 RESOLVED** | 卸载／destroy 抛错，跳过其余 owner，留下无法重试的半销毁状态。 | [Scene](D:/HaiyueStudio/Engine/engine/src/scene/Scene.ts:137)、[Engine](D:/HaiyueStudio/Engine/engine/src/core/Engine.ts:396)、World、PluginHost、SceneAssets、Entity 与 SceneFlow 先失效、逐项清理、完成解绑后报告错误；私有 Cleanup 仅异常时分配错误数组。5 项新增回归覆盖插件、共享 System、层级组件、世界资源和保留场景。单个错误原样保留，多项错误聚合；借用 target 不扩大释放范围。 |
| **F40 RESOLVED** | IR 接受越界 i32／u32／f32；合法 i32 最小值却生成非法 WGSL。 | [共享数值准入](D:/HaiyueStudio/Engine/shader-language/src/numericValue.ts:1)贯穿 IR 标量／向量、外部 IR、Graph 和 specialization；f32 保持既有舍入口径，越界拒绝。WGSL 下界采用等价合法表达式，不拒绝合法值。17 项新增回归和含 F33 的 21 组原生编译通过。 |
| **F41 RESOLVED** | payload 覆盖内部 version／id／type，回包与 pending 身份不一致。 | [WorkerChannel](D:/HaiyueStudio/Engine/engine/src/async/WorkerChannel.ts:136)最后写入协议字段；2 项新增回归证明请求可完成、可取消、可销毁，无 pending 残留，调用方 payload 不变。未知迟到回包继续丢弃。 |
| **F42 RESOLVED** | 在结构、未知字段和聚合限额检查前完整 structuredClone。 | [parser](D:/HaiyueStudio/Engine/animation-spec/src/state-machine-v2/parser.ts:28)先只读准入，之后复制并复核实际快照，复用同一校验器避免两套规则漂移。5 项新增回归证明超额普通 JSON、4,096 channels、16 MiB 未知字段及跨 clip track 超额都在 clone 前拒绝；合法文档复制一次，调用方不被冻结，输出保持隔离并深度冻结。 |

## 验证

- 完整类型检查、**3,067 项测试（新增 57）**、全量构建通过；116 个示例目标已重建。Spine 最后职责调整另经 Extensions 完整类型检查复核。
- 原 Shader Language 静态／生成检查与 **Stage 14 全部 25 节点**通过，双后端像素差 **0,0,0,0**；另补 21 组原生 WGSL、8 组原生 GLSL 边界编译。
- 原生生命周期 8 项通过；GUI 的深色、浅色、日历和 Tour 四组原有像素／交互门禁通过，像素预算保持。
- 正式四包重复打包 SHA-256、实际安装消费者、类型／Node／CLI／浏览器 bundle 与原包体预算通过，共 68 个消费者。开发目录原始 pack 的 sourcemap 诊断失败单独保留，不替代正式 staging 结果。
- 公共 API、602 模块依赖、职责边界和同步 prepare 检查通过；93 份生成文件逐项哈希不变。


本轮共新增 **57 项回归**。原生资源对照使用实际 Chrome WebGPU 和 HTMLImageElement，故障只在图片完成／错误与取消时机注入；共享审计 GPU 的单元计数仍与原生证据分别保存。Shader 原生验证是编译正确性，不是新性能基线。

F42 使用同一只读校验器在复制前准入、复制后验证快照，以防宿主／可执行输入在两次读取之间改变。没有据此宣称合法文档解析更快、峰值堆内存下降或常态 FPS 提升。

完整命令、输入哈希、原失败与限制见 [修复证据](artifacts/tech-debt-audit/20261128/f33-f42/completion.json)。修复前的独立复现见 [复审证据](artifacts/tech-debt-audit/20261128/re-audit-02/completion.json)；其中探针 exit 0 代表成功复现原缺陷，不能解释为修复通过。

## 保留的设计与开放问题

- List 呈现／绑定分离、布局与交互可见性分工、GPU 录制快照、latest-wins 的取消与身份检查均保持。
- 满额 Worker 队列仍先执行背压，不改成优先替换旧请求；这一优先级尚无明确合同，继续作为开放问题，不并入 F41 修复。
- 历史发布记录保留当时的版本和身份。Mac／iPhone、正式压力测试与发布资格不在本次修复验证范围。

## 历史资料

- [F33 残留及 F36–F42 修复前审计原文](review/archive/tech-debt-audit-findings-f36-f42-20261128.zip)／[逐文件 SHA-256](review/archive/tech-debt-audit-findings-f36-f42-20261128.json)：20,315 B 原字节已压缩并回读验证。
- [F01–F35 修复至本轮复审前的完整原文](review/archive/tech-debt-audit-through-f35-20261128.zip)／[校验清单](review/archive/tech-debt-audit-through-f35-20261128.json)。F33 的旧完成判定以后续残留及本轮补修结论为准，不删除旧记录。
- [更早 F01–F26 原文及清单](review/archive/tech-debt-audit-through-20261126.json)；[F27–F29](artifacts/tech-debt-audit/20261128/f27-f29/completion.json)、[F30–F32](artifacts/tech-debt-audit/20261128/f30-f32/completion.json)、[F33 两后端及 F34–F35](artifacts/tech-debt-audit/20261128/f33-f35/completion.json)的原修复证据保持原路径。
